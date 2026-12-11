/* ============================================================
   API — talks to the Discord bot, with a local fallback
   Full contract: docs/discord-bot.md
   ============================================================ */
window.API = (function () {
  "use strict";

  const CFG = window.ULTRALINK_CONFIG || {};
  const BASE = String(CFG.apiBase || "").replace(/\/+$/, "");
  const TOKEN_KEY = "ultralink.token";
  const DEMO_KEY = "ultralink.demoSession";
  const OWNER_KEY_STORE = "ultralink.ownerKey";

  let token = readToken();
  let user = null;
  let demo = readDemo();
  let openUploads = false;
  let discordAuth = false;
  let shelfOnline = false;
  let ownerKey = readOwnerKey();

  function readToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (err) { return ""; }
  }
  function writeToken(value) {
    token = value || "";
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (err) { /* storage unavailable */ }
  }
  function readDemo() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) { return null; }
  }
  function readOwnerKey() {
    try { return localStorage.getItem(OWNER_KEY_STORE) || ""; } catch (err) { return ""; }
  }
  function writeOwnerKey(value) {
    ownerKey = value || "";
    try {
      if (ownerKey) localStorage.setItem(OWNER_KEY_STORE, ownerKey);
      else localStorage.removeItem(OWNER_KEY_STORE);
    } catch (err) { /* storage unavailable */ }
  }
  function writeDemo(value) {
    demo = value || null;
    try {
      if (demo) localStorage.setItem(DEMO_KEY, JSON.stringify(demo));
      else localStorage.removeItem(DEMO_KEY);
    } catch (err) { /* storage unavailable */ }
  }

  // Local mode: the owner from ownerDiscordIds is signed in automatically.
  // It is a browser-local preview — nothing is shared with other visitors.
  function ownerSession() {
    const ids = Array.isArray(CFG.ownerDiscordIds) ? CFG.ownerDiscordIds : [];
    const id = String(ids[0] || "").trim();
    if (!id) return null;
    const name = CFG.ownerName || CFG.shortName || "Owner";
    return {
      id: id,
      username: name,
      globalName: name,
      avatar: CFG.ownerAvatar || null,
      roles: [],
      isMember: true,
      canPublish: true,
      isOwner: true,
      uploadsToday: 0,
      demo: true
    };
  }

  function isConfigured() {
    return Boolean(BASE);
  }

  function isDemo() {
    return !BASE && Boolean(demo);
  }

  function currentUser() {
    if (BASE) return user;
    return demo;
  }

  /* ---------- requests ---------- */

  async function request(path, options) {
    const opts = Object.assign({ headers: {} }, options || {});
    if (token) opts.headers.Authorization = "Bearer " + token;
    if (ownerKey) opts.headers["X-Owner-Key"] = ownerKey;
    if (opts.body && !(opts.body instanceof FormData)) {
      opts.headers["Content-Type"] = "application/json";
    }
    const res = await fetch(BASE + path, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || "Request failed (" + res.status + ")";
      const error = new Error(msg);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  /* ---------- session ---------- */

  async function init() {
    // The bot sends the user back with ?session=TOKEN (or #session=TOKEN).
    // We store the token, then clean the URL.
    try {
      const url = new URL(window.location.href);
      const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
      const fromQuery = url.searchParams.get("session");
      const fromHash = hash.get("session");
      const incoming = fromQuery || fromHash;
      if (incoming) {
        writeToken(incoming);
        url.searchParams.delete("session");
        hash.delete("session");
        const cleanHash = hash.toString();
        url.hash = cleanHash ? "#" + cleanHash : "";
        window.history.replaceState({}, "", url.toString());
      }
    } catch (err) { /* invalid URL, ignore */ }

    if (!BASE) {
      // No bot configured: the owner is signed in automatically (also after a
      // sign-out + reload), so Mods & Tools and the admin panel just work.
      // "local-admin" was the old test session and is upgraded in place.
      if (!demo || demo.id === "local-admin") {
        const owner = ownerSession();
        if (owner) writeDemo(owner);
      }
      return currentUser();
    }

    if (token || ownerKey) {
      try {
        const data = await request("/api/me");
        user = data && data.user ? data.user : null;
        if (!user) {
          writeToken("");
          writeOwnerKey("");
        } else if (user.ownerKey) {
          writeToken("");
        }
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          writeToken("");
          writeOwnerKey("");
        }
      }
    }
    return currentUser();
  }

  function login(returnUrl, role) {
    if (!BASE) {
      // Local mode: browser-only preview. The owner is signed in automatically;
      // this creates the visitor session used after signing out.
      // role "admin" stays accepted for older links but no longer exists.
      writeDemo({
        id: "local-member",
        username: "Local member",
        globalName: "Local member",
        avatar: null,
        roles: [],
        isMember: true,
        canPublish: false,
        isOwner: false,
        uploadsToday: 0,
        demo: true
      });
      return true;
    }
    const target = returnUrl || window.location.href.split("#")[0];
    window.location.href = BASE + "/auth/discord?return=" + encodeURIComponent(target);
    return false;
  }

  function logout() {
    writeToken("");
    writeOwnerKey("");
    writeDemo(null);
    user = null;
  }

  // The owner can unlock Mods, Tools and delete rights with a shared key set on
  // the shelf server. It is stored in this browser only.
  async function loginOwnerKey(value) {
    const key = String(value || "").trim();
    if (!key) throw new Error("Enter your owner key.");
    const previous = ownerKey;
    writeOwnerKey(key);
    try {
      const data = await request("/api/me");
      if (!data || !data.user || !data.user.ownerKey) {
        throw new Error("That key did not work.");
      }
      user = data.user;
      return user;
    } catch (err) {
      writeOwnerKey(previous);
      if (err && err.message === "Request failed (401)") {
        throw new Error("That key did not work.");
      }
      throw err;
    }
  }

  /* ---------- mods ---------- */

  async function staticMods() {
    try {
      const res = await fetch(CFG.dataUrl || "data/mods.json", { cache: "no-cache" });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : (data.mods || []);
    } catch (err) {
      return [];
    }
  }

  async function listMods() {
    const catalog = await staticMods();
    if (!BASE) return catalog;

    // The static catalog lives on GitHub Pages; community uploads live on the
    // shelf API. Merge them, with the API entry winning on the same id.
    let shelf = [];
    try {
      const data = await request("/api/mods");
      shelf = (data && data.mods) || [];
      openUploads = Boolean(data && data.open);
      discordAuth = Boolean(data && data.discordAuth);
      shelfOnline = true;
    } catch (err) {
      // Keep the catalog visible while the shelf is waking up or offline.
      shelfOnline = false;
      err.catalogOnly = true;
      if (!catalog.length) throw err;
    }
    const byId = new Map();
    catalog.forEach(function (mod) { if (mod && mod.id) byId.set(mod.id, mod); });
    shelf.forEach(function (mod) { if (mod && mod.id) byId.set(mod.id, mod); });
    return Array.from(byId.values());
  }

  // Uploads go through the shelf API in chunks, so large APKs survive
  // Render's proxy and can be stored as a release asset on GitHub.
  async function createMod(formData, onProgress) {
    const file = formData.get("file");
    if (!file || typeof file.size !== "number") {
      throw new Error("Choose a file to upload.");
    }
    const meta = {
      category: formData.get("category") || "yours",
      name: formData.get("name") || "",
      game: formData.get("game") || "",
      version: formData.get("version") || "",
      summary: formData.get("summary") || "",
      description: formData.get("description") || "",
      tags: parseField(formData.get("tags")),
      install: parseField(formData.get("install")),
      screenshots: parseField(formData.get("screenshots")),
      file: { name: file.name, size: file.size }
    };

    const start = await request("/api/mods", { method: "POST", body: JSON.stringify(meta) });
    const id = start && start.id;
    if (!id) throw new Error("The shelf did not accept the upload.");
    const uploadToken = start.token || "";
    const chunkSize = Number(start.chunkSize) || 8 * 1024 * 1024;
    const total = Math.max(1, Math.ceil(file.size / chunkSize));

    let sent = 0;
    for (let index = 0; index < total; index += 1) {
      const begin = index * chunkSize;
      const end = Math.min(begin + chunkSize, file.size);
      const blob = file.slice(begin, end);
      const headers = { "Content-Type": "application/octet-stream" };
      if (token) headers.Authorization = "Bearer " + token;
      if (uploadToken) headers["X-Upload-Token"] = uploadToken;
      const res = await fetch(BASE + "/api/mods/" + encodeURIComponent(id) + "/chunk/" + index, {
        method: "PUT",
        headers: headers,
        body: blob
      });
      if (!res.ok) {
        const text = await res.text();
        let message = "Upload failed (" + res.status + ")";
        try { message = JSON.parse(text).error || message; } catch (err) { /* keep default */ }
        throw new Error(message);
      }
      sent = end;
      if (typeof onProgress === "function") onProgress(sent, file.size);
    }

    const requestHeaders = {};
    if (uploadToken) requestHeaders["X-Upload-Token"] = uploadToken;
    const done = await request("/api/mods/" + encodeURIComponent(id) + "/finish", {
      method: "POST",
      headers: requestHeaders
    });
    if (uploadToken) rememberDeleteToken(id, uploadToken);
    return done && done.mod ? done.mod : done;
  }

  // Guest uploads cannot sign back in, so the API hands out a one-time token
  // that lets this browser delete its own post later. It stays local.
  const DELETE_KEY = "ultralink.deleteTokens";
  function readDeleteTokens() {
    try {
      const raw = localStorage.getItem(DELETE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (err) { return {}; }
  }
  function rememberDeleteToken(id, value) {
    try {
      const map = readDeleteTokens();
      map[id] = value;
      localStorage.setItem(DELETE_KEY, JSON.stringify(map));
    } catch (err) { /* storage unavailable */ }
  }
  function forgetDeleteToken(id) {
    try {
      const map = readDeleteTokens();
      delete map[id];
      localStorage.setItem(DELETE_KEY, JSON.stringify(map));
    } catch (err) { /* storage unavailable */ }
  }

  function parseField(value) {
    if (Array.isArray(value)) return value;
    if (!value) return [];
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return String(value).split(/[\n,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    }
  }

  async function updateMod(id, payload) {
    const data = await request("/api/mods/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    return data && data.mod ? data.mod : data;
  }

  async function deleteMod(id) {
    const map = readDeleteTokens();
    const headers = {};
    if (map[id]) headers["X-Delete-Token"] = map[id];
    await request("/api/mods/" + encodeURIComponent(id), { method: "DELETE", headers: headers });
    forgetDeleteToken(id);
  }

  async function getDownloadUrl(id) {
    const data = await request("/api/mods/" + encodeURIComponent(id) + "/download", { method: "POST" });
    return (data && (data.url || data.downloadUrl)) || null;
  }

  function staticFileUrl(mod) {
    if (!mod || !mod.file || !mod.file.url) return null;
    const url = String(mod.file.url).trim();
    if (!url) return null;
    if (/^https?:\/\//i.test(url) || url.indexOf("/") !== -1) return url;
    return String(CFG.filesBase || "mods/") + url.replace(/^\/+/, "");
  }

  return {
    isConfigured: isConfigured,
    isDemo: isDemo,
    canUploadAsGuest: function () { return Boolean(BASE) && openUploads; },
    hasDiscordAuth: function () { return Boolean(BASE) && discordAuth; },
    shelfOnline: function () { return shelfOnline; },
    ownsUpload: function (id) { return Boolean(id && readDeleteTokens()[id]); },
    init: init,
    login: login,
    loginOwnerKey: loginOwnerKey,
    logout: logout,
    user: currentUser,
    listMods: listMods,
    createMod: createMod,
    updateMod: updateMod,
    deleteMod: deleteMod,
    getDownloadUrl: getDownloadUrl,
    staticFileUrl: staticFileUrl
  };
})();
