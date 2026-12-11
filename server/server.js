/* ============================================================
   𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website — shelf API
   Zero-dependency Node server for Render.

   - Discord OAuth2 sign-in (identify + guilds)
   - Community uploads stored as GitHub release assets
   - Metadata committed to mods.json in the public shelf repo
   - Owner / Discord admins can delete any upload

   Env vars: see server/README.md
   ============================================================ */
"use strict";

const http = require("http");
const https = require("https");
const crypto = require("crypto");
const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");
const { pipeline } = require("stream/promises");

/* ---------------- config ---------------- */

const PORT = Number(process.env.PORT || 10000);
const SITE_ORIGIN = stripSlash(process.env.SITE_ORIGIN || "https://mathis363.github.io");
const SELF_URL = stripSlash(process.env.SELF_URL || process.env.RENDER_EXTERNAL_URL || "");
const DATA_REPO = process.env.DATA_REPO || "Mathis363/ultralink44-shelf";
const DATA_PATH = process.env.DATA_PATH || "mods.json";
const DATA_BRANCH = process.env.DATA_BRANCH || "main";
const FILES_REPO = process.env.FILES_REPO || "Mathis363/ultralink44-shelf";
const SHELF_TAG = process.env.SHELF_TAG || "shelf";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || "";
const DISCORD_TOKEN = process.env.DISCORD_TOKEN || "";
const GUILD_ID = (process.env.GUILD_ID || "").trim();

const OWNER_IDS = splitIds(process.env.OWNER_IDS || "1363298175024234667");
const OWNER_NAME = process.env.OWNER_NAME || "ultralink44";
const PUBLISHER_ROLE_IDS = splitIds(process.env.PUBLISHER_ROLE_IDS || "");
// Optional shared secret that unlocks owner tools without Discord OAuth.
// Enter it once on the site; it stays in that browser.
const OWNER_KEY = String(process.env.OWNER_KEY || "").trim();

const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 800 * 1024 * 1024);
const CHUNK_SIZE = 8 * 1024 * 1024;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_TTL = 30 * 24 * 3600;
const TMP_ROOT = path.join(os.tmpdir(), "ultralink-uploads");

// Guests can upload to Yours when nobody has set up Discord sign-in yet, so
// the community shelf works out of the box. Set OPEN_UPLOADS=0 to require a
// Discord session for every upload.
const OPEN_UPLOADS = String(process.env.OPEN_UPLOADS || "1") !== "0";
const DISCORD_AUTH = Boolean(DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET);

const CATEGORIES = {
  mods: { label: "Mods", adminOnly: true, dailyLimit: 0 },
  tools: { label: "Tools", adminOnly: true, dailyLimit: 0 },
  yours: { label: "Yours", adminOnly: false, dailyLimit: 1 }
};

/* ---------------- helpers ---------------- */

function stripSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}
function splitIds(value) {
  return String(value || "")
    .split(/[\s,]+/)
    .map(function (id) { return id.trim(); })
    .filter(Boolean);
}
function digest(value) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(String(value)).digest("hex");
}
function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
}
function ownerKeyOk(req) {
  if (!OWNER_KEY) return false;
  const given = String(req.headers["x-owner-key"] || "");
  if (!given || given.length !== OWNER_KEY.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(OWNER_KEY));
  } catch (err) {
    return false;
  }
}
function nowIso() {
  return new Date().toISOString();
}
function log() {
  console.log.apply(console, ["[shelf]", new Date().toISOString()].concat(Array.prototype.slice.call(arguments)));
}
function dayStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).getTime();
}
function originAllowed(origin) {
  if (!origin) return false;
  if (origin === SITE_ORIGIN) return true;
  if (SELF_URL && origin === SELF_URL) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || origin === "null";
}
function safeName(name) {
  const base = String(name || "file").replace(/^.*[\\/]/, "");
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (clean || "file").slice(-80);
}
function cleanText(value, max) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
}
function cleanList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value
    .map(function (item) { return cleanText(item, maxLength); })
    .filter(Boolean)
    .slice(0, maxItems);
}

/* ---------------- tiny http client ---------------- */

function httpJson(options, payload) {
  return new Promise(function (resolve, reject) {
    const body = payload == null ? null : Buffer.from(JSON.stringify(payload));
    const req = https.request(
      {
        hostname: options.hostname,
        path: options.path,
        method: options.method || "GET",
        headers: Object.assign(
          {
            "User-Agent": "ultralink-shelf",
            Accept: "application/vnd.github+json",
            Authorization: options.token
          },
          body ? { "Content-Type": "application/json", "Content-Length": body.length } : {}
        )
      },
      function (res) {
        let text = "";
        res.on("data", function (chunk) { text += chunk; });
        res.on("end", function () {
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
          resolve({ status: res.statusCode, headers: res.headers, data: data, text: text });
        });
      }
    );
    req.setTimeout(30000, function () {
      req.destroy(new Error("timeout"));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function github(method, apiPath, payload) {
  if (!GITHUB_TOKEN) throw new Error("GITHUB_TOKEN is not set");
  const res = await httpJson(
    {
      hostname: "api.github.com",
      path: apiPath,
      method: method,
      token: "Bearer " + GITHUB_TOKEN
    },
    payload
  );
  return res;
}

/* ---------------- metadata (shelf repo) ---------------- */

let shelfCache = { at: 0, list: [], sha: null };

async function readShelf(force) {
  if (!force && shelfCache.sha && Date.now() - shelfCache.at < 15000) return shelfCache;
  const res = await github("GET", "/repos/" + DATA_REPO + "/contents/" + encodeURI(DATA_PATH).replace(/%2F/g, "/"));
  if (res.status === 404) {
    shelfCache = { at: Date.now(), list: [], sha: null };
    return shelfCache;
  }
  if (res.status !== 200 || !res.data) {
    throw new Error("GitHub read failed (" + res.status + ")");
  }
  let list = [];
  try {
    list = JSON.parse(Buffer.from(res.data.content || "", "base64").toString("utf8"));
  } catch (err) {
    list = [];
  }
  shelfCache = { at: Date.now(), list: Array.isArray(list) ? list : [], sha: res.data.sha };
  return shelfCache;
}

async function writeShelf(list, message, sha) {
  // Use the sha we already know when we can. Re-reading the file can return a
  // briefly stale copy right after a write, which would 409 the PUT.
  const known = typeof sha === "string" ? sha : (shelfCache.sha || (await readShelf(true)).sha);
  const body = {
    message: message,
    content: Buffer.from(JSON.stringify(list, null, 2) + "\n").toString("base64"),
    branch: DATA_BRANCH
  };
  if (known) body.sha = known;
  const res = await github("PUT", "/repos/" + DATA_REPO + "/contents/" + encodeURI(DATA_PATH).replace(/%2F/g, "/"), body);
  if (res.status !== 200 && res.status !== 201) {
    return { ok: false, status: res.status };
  }
  shelfCache = { at: Date.now(), list: list, sha: res.data && res.data.content ? res.data.content.sha : known };
  return { ok: true, status: res.status };
}

let shelfWriteChain = Promise.resolve();
function shelfWrite(task) {
  const next = shelfWriteChain.then(task, task);
  shelfWriteChain = next.then(function () {}, function () {});
  return next;
}

async function addShelfEntry(entry) {
  return shelfWrite(async function () {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = attempt === 0 ? await readShelf(false) : await readShelf(true);
      const list = [entry].concat(current.list.filter(function (m) { return m && m.id !== entry.id; }));
      const written = await writeShelf(list, "Publish " + (entry.name || entry.id), current.sha);
      if (written.ok) return true;
    }
    return false;
  });
}

async function removeShelfEntry(id) {
  return shelfWrite(async function () {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = attempt === 0 ? await readShelf(false) : await readShelf(true);
      const entry = current.list.filter(function (m) { return m && m.id === id; })[0];
      if (!entry) return null;
      const list = current.list.filter(function (m) { return m && m.id !== id; });
      const written = await writeShelf(list, "Remove " + (entry.name || id), current.sha);
      if (written.ok) return entry;
    }
    throw new Error("Could not update the shelf");
  });
}

/* ---------------- files (GitHub release assets) ---------------- */

let releaseCache = { at: 0, id: null };

async function releaseId() {
  if (releaseCache.id && Date.now() - releaseCache.at < 3600000) return releaseCache.id;
  const res = await github("GET", "/repos/" + FILES_REPO + "/releases/tags/" + encodeURIComponent(SHELF_TAG));
  if (res.status === 200 && res.data && res.data.id) {
    releaseCache = { at: Date.now(), id: res.data.id };
    return res.data.id;
  }
  const created = await github("POST", "/repos/" + FILES_REPO + "/releases", {
    tag_name: SHELF_TAG,
    name: "Shelf files",
    body: "Files uploaded from the Ultralink44 mod website.",
    draft: false,
    prerelease: false
  });
  if (created.status !== 201 || !created.data || !created.data.id) {
    throw new Error("Could not open the release (" + created.status + ")");
  }
  releaseCache = { at: Date.now(), id: created.data.id };
  return created.data.id;
}

function uploadAsset(assetName, filePath, size) {
  return new Promise(async function (resolve, reject) {
    let id;
    try {
      id = await releaseId();
    } catch (err) {
      reject(err);
      return;
    }
    const search = "?name=" + encodeURIComponent(assetName);
    const req = https.request(
      {
        hostname: "uploads.github.com",
        path: "/repos/" + FILES_REPO + "/releases/" + id + "/assets" + search,
        method: "POST",
        headers: {
          "User-Agent": "ultralink-shelf",
          Authorization: "Bearer " + GITHUB_TOKEN,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/octet-stream",
          "Content-Length": size
        }
      },
      function (res) {
        let text = "";
        res.on("data", function (chunk) { text += chunk; });
        res.on("end", function () {
          let data = null;
          try { data = JSON.parse(text); } catch (err) { data = null; }
          if (res.statusCode === 201 && data && data.browser_download_url) resolve(data);
          else reject(new Error("Upload failed (" + res.statusCode + ") " + text.slice(0, 200)));
        });
      }
    );
    req.setTimeout(30 * 60 * 1000, function () {
      req.destroy(new Error("upload timeout"));
    });
    req.on("error", reject);
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.pipe(req);
  });
}

async function deleteAsset(assetId) {
  if (!assetId) return;
  const res = await github("DELETE", "/repos/" + FILES_REPO + "/releases/assets/" + encodeURIComponent(assetId));
  if (res.status !== 204 && res.status !== 404) {
    log("asset delete failed", assetId, res.status);
  }
}

/* ---------------- Discord ---------------- */

const memberCache = new Map();
const guildCache = { at: 0, guild: null, adminRoles: [] };

async function discordApi(apiPath) {
  if (!DISCORD_TOKEN) throw new Error("DISCORD_TOKEN is not set");
  const res = await httpJson({
    hostname: "discord.com",
    path: "/api/v10" + apiPath,
    method: "GET",
    token: "Bot " + DISCORD_TOKEN
  });
  if (res.status !== 200 || !res.data) throw new Error("Discord API " + res.status);
  return res.data;
}

async function guildInfo() {
  if (!GUILD_ID || !DISCORD_TOKEN) return null;
  if (guildCache.guild && Date.now() - guildCache.at < 10 * 60 * 1000) return guildCache;
  try {
    const guild = await discordApi("/guilds/" + GUILD_ID);
    const roles = await discordApi("/guilds/" + GUILD_ID + "/roles");
    const adminRoles = (Array.isArray(roles) ? roles : [])
      .filter(function (role) {
        try {
          const bits = BigInt(role.permissions || "0");
          return (bits & 8n) === 8n || (bits & 32n) === 32n;
        } catch (err) {
          return false;
        }
      })
      .map(function (role) { return String(role.id); });
    guildCache.at = Date.now();
    guildCache.guild = guild;
    guildCache.adminRoles = adminRoles;
    return guildCache;
  } catch (err) {
    log("guild lookup failed:", err.message);
    return null;
  }
}

async function identityFor(uid) {
  const cached = memberCache.get(uid);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.value;

  let isMember = !GUILD_ID;
  let isAdmin = OWNER_IDS.indexOf(String(uid)) !== -1;
  let roles = [];

  const guild = await guildInfo();
  if (guild && guild.guild) {
    try {
      const member = await discordApi("/guilds/" + GUILD_ID + "/members/" + encodeURIComponent(uid));
      isMember = true;
      roles = (member.roles || []).map(String);
      isAdmin = isAdmin || String(guild.guild.owner_id) === String(uid) ||
        roles.some(function (role) { return guild.adminRoles.indexOf(role) !== -1; });
    } catch (err) {
      isMember = false;
    }
  }

  const canPublish = isAdmin || roles.some(function (role) { return PUBLISHER_ROLE_IDS.indexOf(role) !== -1; });
  const value = { isMember: isMember, isOwner: OWNER_IDS.indexOf(String(uid)) !== -1, isAdmin: isAdmin, canPublish: canPublish };
  memberCache.set(uid, { at: Date.now(), value: value });
  return value;
}

/* ---------------- sessions ---------------- */

function b64url(buffer) {
  return Buffer.from(buffer).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function sign(data) {
  return b64url(crypto.createHmac("sha256", SESSION_SECRET).update(data).digest());
}
function signSession(user) {
  const payload = b64url(JSON.stringify({
    u: user.id,
    n: user.username || "",
    g: user.globalName || "",
    a: user.avatar || "",
    e: Math.floor(Date.now() / 1000) + SESSION_TTL
  }));
  return payload + "." + sign(payload);
}
function verifySession(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return null;
  if (sign(parts[0]) !== parts[1]) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!data || !data.u || Number(data.e) < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch (err) {
    return null;
  }
}
function avatarUrl(id, hash) {
  if (!hash) return null;
  const ext = String(hash).indexOf("a_") === 0 ? "gif" : "png";
  return "https://cdn.discordapp.com/avatars/" + id + "/" + hash + "." + ext + "?size=128";
}
function publicUser(session, extras) {
  return Object.assign(
    {
      id: session.u,
      username: session.n,
      globalName: session.g || session.n,
      avatar: avatarUrl(session.u, session.a)
    },
    extras || {}
  );
}
function bearer(req) {
  const header = String(req.headers.authorization || "");
  if (header.indexOf("Bearer ") === 0) return header.slice(7).trim();
  try {
    return new URL(req.url, "http://local").searchParams.get("session") || "";
  } catch (err) {
    return "";
  }
}
// A chunk/finish request is valid when it comes from the signed-in owner of
// the upload, or carries the one-time token handed out at POST /api/mods.
function ownsUpload(req, session, meta) {
  if (ownerKeyOk(req)) return true;
  if (session && meta.owner && String(meta.owner) === String(session.u)) return true;
  const token = String(req.headers["x-upload-token"] || "");
  if (!token || !meta.tokenHash) return false;
  return digest(token) === meta.tokenHash;
}

/* ---------------- HTTP plumbing ---------------- */

function applyCors(req, res) {
  const origin = String(req.headers.origin || "");
  if (originAllowed(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Upload-Token, X-Delete-Token, X-Owner-Key");
  res.setHeader("Access-Control-Max-Age", "86400");
}
function send(res, status, data) {
  const body = data == null ? "" : JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}
function readJson(req, limit) {
  return new Promise(function (resolve, reject) {
    const max = limit || 64 * 1024;
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on("data", function (chunk) {
      size += chunk.length;
      if (size > max) { tooBig = true; return; }
      chunks.push(chunk);
    });
    req.on("end", function () {
      if (tooBig) { reject(Object.assign(new Error("Body too large"), { status: 413 })); return; }
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch (err) {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

/* ---------------- rate limit ---------------- */

const seen = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (seen.get(ip) || []).filter(function (t) { return now - t < 3600000; });
  if (list.length >= 12) return true;
  list.push(now);
  seen.set(ip, list);
  return false;
}

/* ---------------- routes ---------------- */

const server = http.createServer(async function (req, res) {
  applyCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  let url;
  try {
    url = new URL(req.url, "http://local");
  } catch (err) {
    send(res, 400, { error: "Bad request" });
    return;
  }
  const p = url.pathname;

  try {
    if (p === "/" || p === "/health") {
      send(res, 200, { status: "ok", service: "ultralink44 shelf" });
      return;
    }

    /* ---------- Discord OAuth ---------- */

    if (p === "/auth/discord" && req.method === "GET") {
      if (!DISCORD_CLIENT_ID || !SELF_URL) {
        send(res, 503, { error: "Discord sign-in is not configured yet." });
        return;
      }
      const target = safeReturn(url.searchParams.get("return"));
      const state = sign(JSON.stringify({ r: target, e: Math.floor(Date.now() / 1000) + 600, n: crypto.randomBytes(8).toString("hex") }));
      const redirect = SELF_URL + "/auth/callback";
      const auth = new URL("https://discord.com/api/oauth2/authorize");
      auth.searchParams.set("client_id", DISCORD_CLIENT_ID);
      auth.searchParams.set("redirect_uri", redirect);
      auth.searchParams.set("response_type", "code");
      auth.searchParams.set("scope", "identify guilds");
      auth.searchParams.set("state", state);
      res.writeHead(302, { Location: auth.toString() });
      res.end();
      return;
    }

    if (p === "/auth/callback" && req.method === "GET") {
      const state = url.searchParams.get("state") || "";
      let parsed = null;
      try {
        const raw = JSON.parse(Buffer.from(state.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
        if (state.split(".").length !== 2 || sign(state.split(".")[0]) !== state.split(".")[1]) throw new Error("bad state");
        if (Number(raw.e) < Math.floor(Date.now() / 1000)) throw new Error("expired");
        parsed = raw;
      } catch (err) {
        send(res, 400, { error: "This sign-in link expired. Try again from the site." });
        return;
      }

      const code = url.searchParams.get("code");
      if (!code) {
        send(res, 400, { error: "Discord did not send a code." });
        return;
      }
      if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
        send(res, 503, { error: "Discord sign-in is not configured yet." });
        return;
      }

      const form = new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: code,
        redirect_uri: SELF_URL + "/auth/callback"
      });
      // httpJson only sends JSON, so exchange the code with a small dedicated request.
      const exchanged = await new Promise(function (resolve, reject) {
        const body = Buffer.from(form.toString());
        const r = https.request(
          {
            hostname: "discord.com",
            path: "/api/oauth2/token",
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "Content-Length": body.length,
              "User-Agent": "ultralink-shelf"
            }
          },
          function (response) {
            let text = "";
            response.on("data", function (chunk) { text += chunk; });
            response.on("end", function () {
              try { resolve(JSON.parse(text)); } catch (err) { reject(new Error("Discord token failed")); }
            });
          }
        );
        r.setTimeout(20000, function () { r.destroy(new Error("timeout")); });
        r.on("error", reject);
        r.write(body);
        r.end();
      }).catch(function (err) { log("token exchange:", err.message); return null; });

      if (!exchanged || !exchanged.access_token) {
        send(res, 502, { error: "Discord sign-in failed. Try again." });
        return;
      }

      const meRes = await new Promise(function (resolve, reject) {
        const r = https.request(
          {
            hostname: "discord.com",
            path: "/api/v10/users/@me",
            method: "GET",
            headers: { Authorization: "Bearer " + exchanged.access_token, "User-Agent": "ultralink-shelf" }
          },
          function (response) {
            let text = "";
            response.on("data", function (chunk) { text += chunk; });
            response.on("end", function () {
              try { resolve(JSON.parse(text)); } catch (err) { reject(new Error("Discord profile failed")); }
            });
          }
        );
        r.setTimeout(20000, function () { r.destroy(new Error("timeout")); });
        r.on("error", reject);
        r.end();
      }).catch(function (err) { log("profile:", err.message); return null; });

      if (!meRes || !meRes.id) {
        send(res, 502, { error: "Discord sign-in failed. Try again." });
        return;
      }

      const session = signSession({
        id: String(meRes.id),
        username: meRes.username,
        globalName: meRes.global_name || meRes.username,
        avatar: meRes.avatar
      });
      const target = safeReturn(parsed.r);
      const back = new URL(target);
      back.searchParams.set("session", session);
      res.writeHead(302, { Location: back.toString() });
      res.end();
      return;
    }

    /* ---------- session ---------- */

    if (p === "/api/me" && req.method === "GET") {
      // The owner can sign in with a key instead of Discord.
      if (ownerKeyOk(req)) {
        const ownerId = OWNER_IDS[0] || "owner";
        let uploadsToday = 0;
        try {
          const shelf = await readShelf(false);
          const since = dayStart();
          uploadsToday = shelf.list.filter(function (mod) {
            return mod && String(mod.authorId) === String(ownerId) && new Date(mod.createdAt || 0).getTime() >= since;
          }).length;
        } catch (err) {
          log("uploadsToday:", err.message);
        }
        send(res, 200, {
          user: {
            id: ownerId,
            username: OWNER_NAME,
            globalName: OWNER_NAME,
            avatar: null,
            isMember: true,
            isOwner: true,
            isAdmin: true,
            canPublish: true,
            uploadsToday: uploadsToday,
            ownerKey: true
          }
        });
        return;
      }
      const session = verifySession(bearer(req));
      if (!session) {
        send(res, 200, { user: null });
        return;
      }
      const who = await identityFor(session.u);
      let uploadsToday = 0;
      try {
        const shelf = await readShelf(false);
        const since = dayStart();
        uploadsToday = shelf.list.filter(function (mod) {
          return mod && String(mod.authorId) === String(session.u) && new Date(mod.createdAt || 0).getTime() >= since;
        }).length;
      } catch (err) {
        log("uploadsToday:", err.message);
      }
      send(res, 200, {
        user: publicUser(session, {
          isMember: who.isMember,
          isOwner: who.isOwner,
          isAdmin: who.isAdmin,
          canPublish: who.canPublish,
          uploadsToday: uploadsToday
        })
      });
      return;
    }

    /* ---------- read the shelf ---------- */

    if (p === "/api/mods" && req.method === "GET") {
      const shelf = await readShelf(false);
      send(res, 200, { mods: shelf.list, open: OPEN_UPLOADS, discordAuth: DISCORD_AUTH });
      return;
    }

    /* ---------- create a pending upload ---------- */

    if (p === "/api/mods" && req.method === "POST") {
      const session = verifySession(bearer(req));
      const ip = clientIp(req);
      if (rateLimited(ip)) { send(res, 429, { error: "Too many uploads from this connection. Try later." }); return; }

      const body = await readJson(req, 96 * 1024);
      const cat = CATEGORIES[body.category];
      if (!cat) { send(res, 400, { error: "Unknown category." }); return; }

      let who = null;
      let authorName = "Guest";
      let authorAvatar = null;
      let ownerId = null;
      let guestKey = null;
      const owner = ownerKeyOk(req);

      if (owner) {
        who = { isMember: true, isOwner: true, isAdmin: true, canPublish: true };
        ownerId = OWNER_IDS[0] || "owner";
        authorName = OWNER_NAME;
      } else if (session) {
        who = await identityFor(session.u);
        ownerId = String(session.u);
        authorName = session.g || session.n || "Member";
        authorAvatar = avatarUrl(session.u, session.a);
        if (!who.isMember && !who.isOwner) {
          send(res, 403, { error: "Join the Discord server before uploading." });
          return;
        }
      } else {
        if (!OPEN_UPLOADS) { send(res, 401, { error: "Sign in to upload." }); return; }
        guestKey = digest("ip:" + ip);
      }

      if (cat.adminOnly && !(who && who.canPublish)) {
        send(res, 403, { error: "Only the creator and admins can post to " + cat.label + "." });
        return;
      }

      const name = cleanText(body.name, 80);
      const game = cleanText(body.game, 80);
      const version = cleanText(body.version, 24);
      const summary = cleanText(body.summary, 180);
      const description = String(body.description || "").trim().slice(0, 5000);
      if (!name || !game || !version || !summary) {
        send(res, 400, { error: "Name, game, version and summary are required." });
        return;
      }

      const file = body.file && typeof body.file === "object" ? body.file : {};
      const size = Number(file.size) || 0;
      const fileName = safeName(file.name);
      if (!size || size < 1) { send(res, 400, { error: "Add a file." }); return; }
      if (size > MAX_UPLOAD_BYTES) { send(res, 413, { error: "File is too big (max 800 MB)." }); return; }

      if (cat.dailyLimit && !(who && who.isAdmin)) {
        const shelf = await readShelf(false);
        const since = dayStart();
        const used = shelf.list.filter(function (mod) {
          if (!mod || new Date(mod.createdAt || 0).getTime() < since) return false;
          if (session) return mod.authorId && String(mod.authorId) === ownerId;
          return mod.guestKey && mod.guestKey === guestKey;
        }).length;
        if (used >= cat.dailyLimit) {
          send(res, 429, { error: "Daily limit reached. Try again tomorrow." });
          return;
        }
      }

      const id = "y-" + Date.now().toString(36) + "-" + crypto.randomBytes(3).toString("hex");
      const uploadToken = crypto.randomBytes(24).toString("hex");
      const dir = path.join(TMP_ROOT, id);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(
        path.join(dir, "meta.json"),
        JSON.stringify({
          id: id,
          owner: ownerId,
          tokenHash: digest(uploadToken),
          guestKey: guestKey,
          category: body.category,
          name: name,
          game: game,
          version: version,
          summary: summary,
          description: description,
          tags: cleanList(body.tags, 8, 24),
          install: cleanList(body.install, 20, 200),
          screenshots: cleanList(body.screenshots, 6, 500).filter(function (u) { return /^https?:\/\//i.test(u); }),
          file: { name: fileName, size: size },
          author: authorName,
          authorAvatar: authorAvatar
        })
      );

      send(res, 201, { id: id, chunkSize: CHUNK_SIZE, token: uploadToken });
      return;
    }

    /* ---------- upload one chunk ---------- */

    const chunkMatch = /^\/api\/mods\/([a-z0-9-]+)\/chunk\/(\d+)$/.exec(p);
    if (chunkMatch && req.method === "PUT") {
      const session = verifySession(bearer(req));
      const id = chunkMatch[1];
      const index = Number(chunkMatch[2]);
      const dir = path.join(TMP_ROOT, id);
      let meta;
      try {
        meta = JSON.parse(await fsp.readFile(path.join(dir, "meta.json"), "utf8"));
      } catch (err) {
        send(res, 404, { error: "Upload session expired. Start again." });
        return;
      }
      if (!ownsUpload(req, session, meta)) { send(res, 403, { error: "Not your upload." }); return; }
      if (!Number.isInteger(index) || index < 0 || index > 200) { send(res, 400, { error: "Bad chunk." }); return; }

      const target = path.join(dir, "part-" + String(index).padStart(4, "0"));
      const declared = Number(req.headers["content-length"] || 0);
      if (declared > CHUNK_SIZE + 1024 * 1024) { send(res, 413, { error: "Chunk is too big." }); return; }
      let written = 0;
      let tooBig = false;
      const out = fs.createWriteStream(target);
      try {
        await new Promise(function (resolve) {
          const stop = function () {
            if (tooBig) return;
            tooBig = true;
            req.unpipe(out);
            out.destroy();
            req.resume();
            resolve();
          };
          req.on("data", function (chunk) {
            written += chunk.length;
            if (written > CHUNK_SIZE + 1024 * 1024 || written + index * CHUNK_SIZE > meta.file.size) stop();
          });
          req.pipe(out);
          out.on("finish", resolve);
          out.on("error", stop);
          req.on("error", function () { resolve(); });
        });
      } catch (err) {
        await fsp.unlink(target).catch(function () {});
        send(res, 500, { error: "Could not store the chunk." });
        return;
      }
      if (tooBig || written > CHUNK_SIZE + 1024 * 1024) {
        await fsp.unlink(target).catch(function () {});
        send(res, 413, { error: "Chunk is too big." });
        return;
      }
      send(res, 200, { ok: true, size: written });
      return;
    }

    /* ---------- finish the upload ---------- */

    const finishMatch = /^\/api\/mods\/([a-z0-9-]+)\/finish$/.exec(p);
    if (finishMatch && req.method === "POST") {
      const session = verifySession(bearer(req));
      const id = finishMatch[1];
      const dir = path.join(TMP_ROOT, id);
      let meta;
      try {
        meta = JSON.parse(await fsp.readFile(path.join(dir, "meta.json"), "utf8"));
      } catch (err) {
        send(res, 404, { error: "Upload session expired. Start again." });
        return;
      }
      if (!ownsUpload(req, session, meta)) { send(res, 403, { error: "Not your upload." }); return; }

      // Check the daily limit again at the finish line, so two uploads started
      // at the same time cannot both get in.
      const cat = CATEGORIES[meta.category] || {};
      if (cat.dailyLimit) {
        let isAdmin = ownerKeyOk(req);
        if (!isAdmin && session) {
          try {
            const who = await identityFor(session.u);
            isAdmin = Boolean(who.isAdmin);
          } catch (err) { /* ignore */ }
        }
        if (!isAdmin) {
          const shelf = await readShelf(false);
          const since = dayStart();
          const used = shelf.list.filter(function (mod) {
            if (!mod || mod.id === id || new Date(mod.createdAt || 0).getTime() < since) return false;
            if (session) return mod.authorId && String(mod.authorId) === String(session.u);
            return meta.guestKey && mod.guestKey === meta.guestKey;
          }).length;
          if (used >= cat.dailyLimit) {
            await fsp.rm(dir, { recursive: true, force: true }).catch(function () {});
            send(res, 429, { error: "Daily limit reached. Try again tomorrow." });
            return;
          }
        }
      }

      const count = Math.ceil(meta.file.size / CHUNK_SIZE);
      let total = 0;
      const parts = [];
      for (let i = 0; i < count; i += 1) {
        const part = path.join(dir, "part-" + String(i).padStart(4, "0"));
        let stat;
        try { stat = await fsp.stat(part); } catch (err) { stat = null; }
        if (!stat) { send(res, 400, { error: "Upload is incomplete. Try again." }); return; }
        total += stat.size;
        parts.push(part);
      }
      if (total !== meta.file.size) {
        send(res, 400, { error: "Upload size mismatch. Try again." });
        return;
      }

      // Append the parts into the first part instead of copying everything
      // again, keeping peak disk use at the file size (important on Render).
      const assembled = parts[0];
      try {
        for (let i = 1; i < parts.length; i += 1) {
          await pipeline(fs.createReadStream(parts[i]), fs.createWriteStream(assembled, { flags: "a" }));
        }
      } catch (err) {
        log("assemble:", err.message);
        send(res, 500, { error: "Could not prepare the file." });
        return;
      }

      const assetName = id + "-" + safeName(meta.file.name);
      let asset;
      try {
        asset = await uploadAsset(assetName, assembled, meta.file.size);
      } catch (err) {
        log("asset upload:", err.message);
        send(res, 502, { error: "Storage is unavailable. Try again in a minute." });
        return;
      }

      const entry = {
        id: id,
        category: meta.category,
        name: meta.name,
        author: meta.author,
        authorId: meta.owner,
        authorAvatar: meta.authorAvatar || null,
        game: meta.game,
        version: meta.version,
        summary: meta.summary,
        description: meta.description,
        tags: meta.tags,
        install: meta.install,
        screenshots: meta.screenshots,
        emoji: "",
        file: {
          name: meta.file.name,
          size: meta.file.size,
          url: asset.browser_download_url,
          assetId: asset.id
        },
        downloads: 0,
        guestKey: meta.guestKey || null,
        tokenHash: meta.tokenHash || null,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };

      const saved = await addShelfEntry(entry).catch(function (err) {
        log("metadata:", err.message);
        return false;
      });
      if (!saved) {
        await deleteAsset(asset.id).catch(function () {});
        send(res, 502, { error: "Could not publish the entry. Try again." });
        return;
      }

      await fsp.rm(dir, { recursive: true, force: true }).catch(function () {});
      send(res, 201, { mod: entry });
      return;
    }

    /* ---------- delete ---------- */

    const deleteMatch = /^\/api\/mods\/([a-z0-9-]+)$/.exec(p);
    if (deleteMatch && req.method === "DELETE") {
      const session = verifySession(bearer(req));
      const shelf = await readShelf(false);
      const entry = shelf.list.filter(function (mod) { return mod && mod.id === deleteMatch[1]; })[0];
      if (!entry) { send(res, 404, { error: "Release not found." }); return; }

      let allowed = ownerKeyOk(req);
      if (!allowed && session) {
        const who = await identityFor(session.u);
        allowed = who.isAdmin || String(entry.authorId || "") === String(session.u);
      }
      const token = String(req.headers["x-delete-token"] || "");
      if (!allowed && token && entry.tokenHash && digest(token) === entry.tokenHash) {
        allowed = true;
      }
      if (!allowed) { send(res, 403, { error: "You cannot delete this release." }); return; }

      try {
        await removeShelfEntry(entry.id);
      } catch (err) {
        send(res, 502, { error: "Could not update the shelf." });
        return;
      }
      await deleteAsset(entry.file && entry.file.assetId).catch(function () {});
      send(res, 200, { ok: true });
      return;
    }

    /* ---------- download link ---------- */

    const downloadMatch = /^\/api\/mods\/([a-z0-9-]+)\/download$/.exec(p);
    if (downloadMatch && req.method === "POST") {
      const shelf = await readShelf(false);
      const entry = shelf.list.filter(function (mod) { return mod && mod.id === downloadMatch[1]; })[0];
      if (!entry || !entry.file || !entry.file.url) { send(res, 404, { error: "File not found." }); return; }
      send(res, 200, { url: entry.file.url });
      return;
    }

    send(res, 404, { error: "Not found" });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    if (status >= 500) log("request failed:", p, err && err.message);
    send(res, status, { error: status >= 500 ? "Server error. Try again." : err.message });
  }
});

function safeReturn(value) {
  const fallback = SITE_ORIGIN + "/ultralink44-mod-website/";
  const target = String(value || "").trim();
  if (!target) return fallback;
  try {
    const u = new URL(target);
    if (u.origin === SITE_ORIGIN || (SELF_URL && u.origin === SELF_URL)) return u.toString();
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.origin)) return u.toString();
  } catch (err) {
    return fallback;
  }
  return fallback;
}

/* ---------------- housekeeping ---------------- */

fsp.mkdir(TMP_ROOT, { recursive: true }).catch(function () {});
setInterval(function () {
  fsp.readdir(TMP_ROOT).then(function (names) {
    const cutoff = Date.now() - 6 * 3600 * 1000;
    return Promise.all(names.map(function (name) {
      const dir = path.join(TMP_ROOT, name);
      return fsp.stat(dir).then(function (stat) {
        if (stat.mtimeMs < cutoff) return fsp.rm(dir, { recursive: true, force: true });
        return null;
      }).catch(function () { return null; });
    }));
  }).catch(function () {});
}, 3600 * 1000).unref();

server.listen(PORT, "0.0.0.0", function () {
  log("listening on", PORT, "| site:", SITE_ORIGIN, "| data:", DATA_REPO + "/" + DATA_PATH, "| files:", FILES_REPO);
});

module.exports = { signSession: signSession, verifySession: verifySession, server: server };
