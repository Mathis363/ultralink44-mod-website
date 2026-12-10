/* ============================================================
   STORE — local storage (works without the bot)
   - mod metadata: localStorage
   - files: IndexedDB (blobs don't fit in localStorage)
   - daily upload log: localStorage, per account
   ============================================================ */
window.Store = (function () {
  "use strict";

  const LS_MODS = "ultralink.localMods";
  const LS_UPLOADS = "ultralink.uploadLog";
  const LS_SETTINGS = "ultralink.settings";
  const LS_BANS = "ultralink.bannedUsers";
  const LS_HIDDEN = "ultralink.hiddenMods";
  const DB_NAME = "ultralink";
  const DB_STORE = "files";
  let dbPromise = null;

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      const value = raw ? JSON.parse(raw) : fallback;
      return value == null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
    });
    return dbPromise;
  }

  async function putFile(id, blob) {
    const db = await openDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(blob, id);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  async function getFile(id) {
    const db = await openDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      const req = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(id);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { resolve(null); };
    });
  }

  async function deleteFile(id) {
    const db = await openDb();
    if (!db) return;
    return new Promise(function (resolve) {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { resolve(); };
    });
  }

  /* ---------- metadata ---------- */

  function localMods() {
    try {
      const raw = localStorage.getItem(LS_MODS);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function saveLocalMods(list) {
    try {
      localStorage.setItem(LS_MODS, JSON.stringify(list));
      return true;
    } catch (err) {
      return false;
    }
  }

  async function addMod(mod, file) {
    const list = localMods().filter(function (m) { return m.id !== mod.id; });
    list.unshift(mod);
    if (!saveLocalMods(list)) return false;
    if (file) await putFile(mod.id, file);
    return true;
  }

  async function removeMod(id) {
    saveLocalMods(localMods().filter(function (m) { return m.id !== id; }));
    await deleteFile(id);
  }

  async function updateDownloadCount(id, delta) {
    const list = localMods();
    const mod = list.find(function (m) { return m.id === id; });
    if (!mod) return;
    mod.downloads = (Number(mod.downloads) || 0) + delta;
    saveLocalMods(list);
  }

  /* ---------- daily upload log ---------- */

  function dateKey(date) {
    const d = date || new Date();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + month + "-" + day;
  }

  function readUploadLog() {
    try {
      const raw = localStorage.getItem(LS_UPLOADS);
      const log = raw ? JSON.parse(raw) : {};
      return log && typeof log === "object" ? log : {};
    } catch (err) {
      return {};
    }
  }

  function writeUploadLog(log) {
    try {
      // Keep only the last 14 days so storage never grows forever.
      const keys = Object.keys(log).sort();
      while (keys.length > 14) delete log[keys.shift()];
      localStorage.setItem(LS_UPLOADS, JSON.stringify(log));
      return true;
    } catch (err) {
      return false;
    }
  }

  function uploadsToday(userId) {
    const id = String(userId || "local");
    const log = readUploadLog();
    const today = log[dateKey()] || {};
    return Number(today[id]) || 0;
  }

  function recordUpload(userId) {
    const id = String(userId || "local");
    const log = readUploadLog();
    const key = dateKey();
    if (!log[key]) log[key] = {};
    log[key][id] = (Number(log[key][id]) || 0) + 1;
    writeUploadLog(log);
  }

  function lastUploadAt(userId) {
    const id = String(userId || "local");
    const dates = Object.keys(readUploadLog()).sort().reverse();
    for (let i = 0; i < dates.length; i += 1) {
      const day = readUploadLog()[dates[i]] || {};
      if (day[id]) {
        // Return local midnight for that date.
        const parts = dates[i].split("-");
        return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 0, 0, 0);
      }
    }
    return null;
  }

  /* ---------- site settings (footer links, etc.) ---------- */

  function settings() {
    const value = readJson(LS_SETTINGS, {});
    return value && typeof value === "object" ? value : {};
  }

  function saveSettings(patch) {
    const next = Object.assign({}, settings(), patch || {});
    writeJson(LS_SETTINGS, next);
    return next;
  }

  /* ---------- bans ---------- */

  function bannedUsers() {
    const list = readJson(LS_BANS, []);
    return Array.isArray(list) ? list : [];
  }

  function isBanned(user) {
    if (!user) return false;
    const id = String(user.id || "");
    const names = [user.username, user.globalName].filter(Boolean).map(String);
    return bannedUsers().some(function (entry) {
      if (!entry) return false;
      if (entry.id && id && String(entry.id) === id) return true;
      return Boolean(entry.name && names.indexOf(String(entry.name)) !== -1);
    });
  }

  function banUser(entry) {
    const list = bannedUsers();
    const id = String((entry && entry.id) || "").trim();
    const name = String((entry && entry.name) || "").trim();
    if (!id && !name) return false;
    const exists = list.some(function (b) {
      return (id && String(b.id || "") === id) || (name && String(b.name || "").toLowerCase() === name.toLowerCase());
    });
    if (exists) return false;
    list.push({ id: id, name: name, at: new Date().toISOString() });
    writeJson(LS_BANS, list);
    return true;
  }

  function unbanUser(index) {
    const list = bannedUsers();
    if (index < 0 || index >= list.length) return false;
    list.splice(index, 1);
    writeJson(LS_BANS, list);
    return true;
  }

  /* ---------- hidden static releases ---------- */

  function hiddenMods() {
    const list = readJson(LS_HIDDEN, []);
    return Array.isArray(list) ? list : [];
  }

  function hideMod(id) {
    if (!id) return false;
    const list = hiddenMods();
    if (list.indexOf(id) === -1) list.push(id);
    writeJson(LS_HIDDEN, list);
    return true;
  }

  function isHidden(id) {
    return hiddenMods().indexOf(id) !== -1;
  }

  return {
    localMods: localMods,
    addMod: addMod,
    removeMod: removeMod,
    getFile: getFile,
    updateDownloadCount: updateDownloadCount,
    uploadsToday: uploadsToday,
    recordUpload: recordUpload,
    lastUploadAt: lastUploadAt,
    settings: settings,
    saveSettings: saveSettings,
    bannedUsers: bannedUsers,
    isBanned: isBanned,
    banUser: banUser,
    unbanUser: unbanUser,
    hiddenMods: hiddenMods,
    hideMod: hideMod,
    isHidden: isHidden
  };
})();
