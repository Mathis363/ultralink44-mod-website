/* ============================================================
   STORE — stockage local (mode sans bot)
   - métadonnées des mods publiés en local : localStorage
   - fichiers : IndexedDB (les blobs ne tiennent pas dans localStorage)
   ============================================================ */
window.Store = (function () {
  "use strict";

  const LS_MODS = "ultralink.localMods";
  const DB_NAME = "ultralink";
  const DB_STORE = "files";
  let dbPromise = null;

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

  /* ---------- métadonnées ---------- */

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

  return {
    localMods: localMods,
    addMod: addMod,
    removeMod: removeMod,
    getFile: getFile,
    updateDownloadCount: updateDownloadCount
  };
})();
