/* ============================================================
   API — dialogue avec le bot Discord (et repli en mode local)
   Contrat complet : docs/discord-bot.md
   ============================================================ */
window.API = (function () {
  "use strict";

  const CFG = window.ULTRALINK_CONFIG || {};
  const BASE = String(CFG.apiBase || "").replace(/\/+$/, "");
  const TOKEN_KEY = "ultralink.token";
  const DEMO_KEY = "ultralink.demoSession";

  let token = readToken();
  let user = null;
  let demo = readDemo();

  function readToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (err) { return ""; }
  }
  function writeToken(value) {
    token = value || "";
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (err) { /* stockage indisponible */ }
  }
  function readDemo() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) { return null; }
  }
  function writeDemo(value) {
    demo = value || null;
    try {
      if (demo) localStorage.setItem(DEMO_KEY, JSON.stringify(demo));
      else localStorage.removeItem(DEMO_KEY);
    } catch (err) { /* stockage indisponible */ }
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

  /* ---------- requêtes ---------- */

  async function request(path, options) {
    const opts = Object.assign({ headers: {} }, options || {});
    if (token) opts.headers.Authorization = "Bearer " + token;
    if (opts.body && !(opts.body instanceof FormData)) {
      opts.headers["Content-Type"] = "application/json";
    }
    const res = await fetch(BASE + path, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || "Erreur " + res.status;
      const error = new Error(msg);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  /* ---------- session ---------- */

  async function init() {
    // Le bot renvoie l'utilisateur sur le site avec ?session=TOKEN
    // (ou #session=TOKEN). On récupère le jeton puis on nettoie l'URL.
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
    } catch (err) { /* URL invalide, on ignore */ }

    if (!BASE) return currentUser();

    if (token) {
      try {
        const data = await request("/api/me");
        user = data && data.user ? data.user : null;
        if (!user) writeToken("");
      } catch (err) {
        if (err.status === 401 || err.status === 403) writeToken("");
      }
    }
    return currentUser();
  }

  function login(returnUrl) {
    if (!BASE) {
      // Mode local : session de test, clairement identifiée.
      writeDemo({
        id: "local",
        username: "Mode local",
        globalName: "Mode local",
        avatar: null,
        roles: [],
        isMember: true,
        canPublish: true,
        isOwner: true,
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
    writeDemo(null);
    user = null;
  }

  /* ---------- mods ---------- */

  async function listMods() {
    if (!BASE) {
      const res = await fetch(CFG.dataUrl || "data/mods.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("Catalogue introuvable (" + res.status + ")");
      const data = await res.json();
      return Array.isArray(data) ? data : (data.mods || []);
    }
    const data = await request("/api/mods");
    return (data && data.mods) || [];
  }

  async function createMod(formData) {
    const data = await request("/api/mods", { method: "POST", body: formData });
    return data && data.mod ? data.mod : data;
  }

  async function updateMod(id, payload) {
    const data = await request("/api/mods/" + encodeURIComponent(id), {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    return data && data.mod ? data.mod : data;
  }

  async function deleteMod(id) {
    await request("/api/mods/" + encodeURIComponent(id), { method: "DELETE" });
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
    init: init,
    login: login,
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
