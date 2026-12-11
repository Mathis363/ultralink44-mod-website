/* ============================================================
   APP — catalog rendering, dialogs, uploads, downloads
   ============================================================ */
(function () {
  "use strict";

  const CFG = window.ULTRALINK_CONFIG || {};
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  const CATEGORIES = Array.isArray(CFG.categories) && CFG.categories.length
    ? CFG.categories
    : [{ id: "mods", label: "Mods", emoji: "⚡", accent: "#ff2d87", adminOnly: true, dailyLimit: 0 }];

  // "separate" shelves live in their own section, away from the curated catalog.
  const SHELF_CATEGORIES = CATEGORIES.filter(function (cat) { return !cat.separate; });
  const SEPARATE_CATEGORIES = CATEGORIES.filter(function (cat) { return cat.separate; });

  const state = {
    mods: [],
    me: null,
    category: "all",
    query: "",
    game: "all",
    sort: "recent",
    loading: true,
    error: null,
    pendingFile: null,
    openModId: null
  };

  /* ---------------- helpers ---------------- */

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtNum(n) {
    return new Intl.NumberFormat("en-US").format(Number(n) || 0);
  }

  function fmtBytes(bytes) {
    const n = Number(bytes);
    if (!n || n < 0) return "";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    return (i === 0 ? Math.round(v) : v.toFixed(v >= 10 ? 0 : 1)) + " " + units[i];
  }

  function relDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    const steps = [
      [31536000, "year"], [2592000, "month"], [604800, "week"],
      [86400, "day"], [3600, "hour"], [60, "minute"]
    ];
    try {
      const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
      for (let i = 0; i < steps.length; i += 1) {
        if (Math.abs(seconds) >= steps[i][0]) {
          return rtf.format(Math.round(seconds / steps[i][0]), steps[i][1]);
        }
      }
    } catch (err) { /* old browser */ }
    return "just now";
  }

  function initials(name) {
    const clean = String(name || "?").trim();
    if (!clean) return "?";
    const parts = clean.split(/\s+/).slice(0, 2);
    return parts.map(function (p) { return p.charAt(0).toUpperCase(); }).join("");
  }

  function categoryOf(mod) {
    const id = mod && mod.category ? String(mod.category) : "mods";
    return CATEGORIES.filter(function (c) { return c.id === id; })[0] || CATEGORIES[0];
  }

  function categoryById(id) {
    return CATEGORIES.filter(function (c) { return c.id === id; })[0] || null;
  }

  function fileExt(mod) {
    const name = mod && mod.file && mod.file.name ? String(mod.file.name) : "";
    const match = /\.([a-z0-9]{1,7})$/i.exec(name);
    if (match) return "." + match[1].toUpperCase();
    const cat = categoryOf(mod);
    if (cat.id === "tools") return ".TOOL";
    if (cat.id === "assets") return ".ASSET";
    if (cat.id === "yours") return ".USER";
    return ".MOD";
  }

  function modLink(id) {
    return window.location.href.split("#")[0] + "#mod=" + encodeURIComponent(id);
  }

  function toast(message, type) {
    const host = $("#toasts");
    if (!host) return;
    const node = document.createElement("div");
    node.className = "toast" + (type ? " toast-" + type : "");
    node.innerHTML = '<span class="toast-dot"></span><span>' + esc(message) + "</span>";
    host.appendChild(node);
    window.setTimeout(function () {
      node.classList.add("out");
      window.setTimeout(function () { node.remove(); }, 320);
    }, 4200);
  }

  function isOwnerId(id) {
    const ids = Array.isArray(CFG.ownerDiscordIds) ? CFG.ownerDiscordIds.map(String) : [];
    return Boolean(id) && ids.indexOf(String(id)) !== -1;
  }

  function isAdmin() {
    if (!state.me) return false;
    return Boolean(state.me.isOwner || state.me.canPublish || state.me.admin || isOwnerId(state.me.id));
  }

  function isBannedUser() {
    if (!state.me) return false;
    return Store.isBanned(state.me);
  }

  function canManage(mod) {
    if (state.me) {
      if (isAdmin()) return true;
      if (mod.local) return true;
      if (mod.authorId && mod.authorId === state.me.id) return true;
    }
    // Guests keep a local delete token for the posts they uploaded.
    if (!API.isConfigured() || !mod || !mod.id) return false;
    return API.ownsUpload ? API.ownsUpload(mod.id) : false;
  }

  function uploadsToday() {
    if (!state.me) return 0;
    if (API.isConfigured()) return Number(state.me.uploadsToday) || 0;
    return Store.uploadsToday(state.me.id);
  }

  function limitStatus(cat) {
    const limit = Number(cat && cat.dailyLimit) || 0;
    if (!limit) return null;
    if (isAdmin()) return { limit: limit, used: 0, remaining: limit, reached: false, exempt: true };
    const used = uploadsToday();
    return {
      limit: limit,
      used: used,
      remaining: Math.max(0, limit - used),
      reached: used >= limit,
      exempt: false
    };
  }

  /* ---------------- loading ---------------- */

  async function loadMods() {
    state.loading = true;
    state.error = null;
    render();
    try {
      const remote = await API.listMods();
      const local = API.isConfigured() ? [] : Store.localMods();
      state.mods = filterHidden(local.concat(remote));
    } catch (err) {
      state.error = err;
      state.mods = filterHidden(API.isConfigured() ? [] : Store.localMods());
    }
    state.loading = false;
    render();
    fillGameList();
    // The free Render instance sleeps. When it wakes up, fill in the shelf
    // without making the visitor reload the page.
    if (API.isConfigured() && !API.shelfOnline()) retryShelf();
  }

  let shelfRetry = null;
  function retryShelf() {
    if (shelfRetry) return;
    let tries = 0;
    const tick = async function () {
      shelfRetry = null;
      tries += 1;
      try {
        const remote = await API.listMods();
        state.mods = filterHidden((API.isConfigured() ? [] : Store.localMods()).concat(remote));
        state.error = null;
        render();
        fillGameList();
      } catch (err) {
        if (tries < 3) shelfRetry = window.setTimeout(tick, tries === 1 ? 8000 : 20000);
      }
    };
    shelfRetry = window.setTimeout(tick, 8000);
  }

  function filterHidden(list) {
    const hidden = Store.hiddenMods();
    return list.filter(function (mod) { return hidden.indexOf(mod.id) === -1; });
  }

  function games() {
    const seen = new Set();
    state.mods.forEach(function (m) { if (m.game) seen.add(m.game); });
    return Array.from(seen).sort(function (a, b) { return a.localeCompare(b, "en"); });
  }

  function visibleMods(scope) {
    const q = state.query.trim().toLowerCase();
    const onlySeparate = scope === "yours";
    let list = state.mods.filter(function (m) {
      const cat = categoryOf(m);
      const separate = Boolean(cat.separate);
      if (onlySeparate !== separate) return false;
      if (!onlySeparate && state.category !== "all" && cat.id !== state.category) return false;
      if (state.game !== "all" && m.game !== state.game) return false;
      if (!q) return true;
      const haystack = [m.name, m.summary, m.description, m.game, m.author]
        .concat(Array.isArray(m.tags) ? m.tags : [])
        .join(" ").toLowerCase();
      return haystack.indexOf(q) !== -1;
    });

    list = list.slice().sort(function (a, b) {
      if (state.sort === "downloads") return (Number(b.downloads) || 0) - (Number(a.downloads) || 0);
      if (state.sort === "name") return String(a.name || "").localeCompare(String(b.name || ""), "en");
      return new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0);
    });
    return list;
  }

  /* ---------------- rendering ---------------- */

  function coverMarkup(mod) {
    const cat = categoryOf(mod);
    return (
      '<div class="cover" data-cat="' + esc(cat.id) + '">' +
        (mod.cover ? '<img class="cover-img" src="' + esc(mod.cover) + '" alt="" loading="lazy">' : "") +
        '<span class="sticker" data-cat="' + esc(cat.id) + '">' + esc(cat.label) + "</span>" +
        '<span class="cover-ext" aria-hidden="true">' + esc(fileExt(mod)) + "</span>" +
        (mod.game ? '<span class="cover-game">' + esc(mod.game) + "</span>" : "") +
      "</div>"
    );
  }

  function authorMarkup(mod) {
    const name = mod.author || CFG.shortName || "ultralink44";
    const avatar = mod.authorAvatar
      ? '<img src="' + esc(mod.authorAvatar) + '" alt="" loading="lazy">'
      : esc(initials(name));
    return (
      '<span class="author">' +
        '<span class="avatar">' + avatar + "</span>" +
        '<span class="author-name">' + esc(name) + "</span>" +
      "</span>"
    );
  }

  function cardMarkup(mod) {
    const tags = (Array.isArray(mod.tags) ? mod.tags : []).slice(0, 3);
    const size = mod.file ? fmtBytes(mod.file.size) : "";
    const cat = categoryOf(mod);
    return (
      '<article class="card" data-id="' + esc(mod.id) + '">' +
        coverMarkup(mod) +
        '<div class="card-body">' +
          '<div class="card-top">' +
            "<h3>" + esc(mod.name || "Untitled") + "</h3>" +
            '<span class="version">v' + esc(mod.version || "1.0") + "</span>" +
          "</div>" +
          '<p class="card-desc">' + esc(mod.summary || "") + "</p>" +
          (tags.length ? '<div class="tags">' + tags.map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
          '<div class="card-meta">' +
            authorMarkup(mod) +
            '<span class="stats">' +
              '<span title="Downloads">↓ ' + fmtNum(mod.downloads) + "</span>" +
              (size ? "<span>" + size + "</span>" : "") +
            "</span>" +
          "</div>" +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-pink" data-action="install">' +
              (mod.sample ? "Sample" : "Install") +
            "</button>" +
            '<button type="button" class="btn btn-outline" data-action="details">Details</button>' +
            '<button type="button" class="copy-btn" data-action="copy" title="Copy link" aria-label="Copy link">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>' +
            "</button>" +
          "</div>" +
        "</div>" +
      "</article>"
    );
  }

  function dropCardMarkup() {
    return (
      '<article class="card card-drop" data-drop="yours" tabindex="0" role="button">' +
        '<span class="drop-plus" aria-hidden="true">+</span>' +
        "<h3>Drop yours</h3>" +
        "<p>One upload a day. Show the shelf what you built.</p>" +
        '<span class="btn btn-pink">Upload a file</span>' +
      "</article>"
    );
  }

  function skeletonMarkup(count) {
    let out = "";
    const total = count || 6;
    for (let i = 0; i < total; i += 1) {
      out += '<div class="card card-skeleton"><span class="skeleton skeleton-cover"></span>' +
        '<div class="card-body"><span class="skeleton skeleton-line"></span>' +
        '<span class="skeleton skeleton-line short"></span>' +
        '<span class="skeleton skeleton-line tiny"></span></div></div>';
    }
    return out;
  }

  function renderTabs() {
    const host = $("#categoryTabs");
    if (!host) return;
    const all = state.mods.filter(function (m) { return !categoryOf(m).separate; }).length;
    const tabs = [
      { id: "all", label: "All", count: all }
    ].concat(SHELF_CATEGORIES.map(function (c) {
      return {
        id: c.id,
        label: c.label,
        count: state.mods.filter(function (m) { return categoryOf(m).id === c.id; }).length
      };
    }));

    host.innerHTML = tabs.map(function (tab) {
      return '<button type="button" class="tab' + (state.category === tab.id ? " active" : "") +
        '" data-category="' + esc(tab.id) + '"' +
        (state.category === tab.id ? ' aria-pressed="true"' : ' aria-pressed="false"') + ">" +
        esc(tab.label) + '<span class="tab-count">' + fmtNum(tab.count) + "</span></button>";
    }).join("");
  }

  function renderFilters() {
    const host = $("#gameFilters");
    if (!host) return;
    const list = games();
    if (!list.length) { host.innerHTML = ""; return; }
    const all = '<button type="button" class="pill' + (state.game === "all" ? " active" : "") + '" data-game="all">All games</button>';
    host.innerHTML = all + list.map(function (game) {
      return '<button type="button" class="pill' + (state.game === game ? " active" : "") + '" data-game="' + esc(game) + '">' + esc(game) + "</button>";
    }).join("");
  }

  function renderFeatured() {
    const host = $("#featured");
    if (!host) return;
    host.removeAttribute("data-featured-id");

    if (state.loading) {
      host.innerHTML =
        '<div class="featured-loading">' +
          '<span class="skeleton skeleton-cover"></span>' +
          '<span class="skeleton skeleton-line"></span>' +
          '<span class="skeleton skeleton-line short"></span>' +
        "</div>";
      return;
    }

    const latest = state.mods
      .filter(function (m) { return !categoryOf(m).separate; })
      .sort(function (a, b) {
        return new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0);
      })[0];

    if (!latest) {
      host.innerHTML =
        '<div class="featured-empty">' +
          '<span aria-hidden="true">✦</span>' +
          "<h2>The shelf is empty</h2>" +
        "</div>";
      return;
    }

    const cat = categoryOf(latest);
    host.setAttribute("data-featured-id", latest.id);
    host.innerHTML =
      '<div class="featured-cover" data-cat="' + esc(cat.id) + '">' +
        (latest.cover ? '<img class="cover-img" src="' + esc(latest.cover) + '" alt="" loading="lazy">' : "") +
        '<span class="sticker" data-cat="' + esc(cat.id) + '">' + esc(cat.label) + "</span>" +
        '<span class="cover-ext" aria-hidden="true">' + esc(fileExt(latest)) + "</span>" +
      "</div>" +
      '<div class="featured-body">' +
        '<div class="featured-meta">' +
          "<span>" + esc(cat.label) + "</span>" +
          "<span>v" + esc(latest.version || "1.0") + "</span>" +
          "<span>" + esc(latest.game || "Any game") + "</span>" +
        "</div>" +
        "<h2>" + esc(latest.name || "Untitled") + "</h2>" +
        "<p>" + esc(latest.summary || "") + "</p>" +
        '<button type="button" class="btn btn-primary btn-sm" data-featured-open="' + esc(latest.id) + '">Open release</button>' +
      "</div>";
  }

  function renderYours() {
    const host = $("#yoursGrid");
    if (!host) return;
    const list = visibleMods("yours");
    const count = $("#yoursCount");
    if (count) {
      count.textContent = state.loading
        ? "Loading…"
        : fmtNum(list.length) + (list.length === 1 ? " upload" : " uploads");
    }
    host.setAttribute("aria-busy", state.loading ? "true" : "false");
    if (state.loading) {
      host.innerHTML = skeletonMarkup(3);
      return;
    }
    host.innerHTML = dropCardMarkup() + list.map(cardMarkup).join("");
  }

  function render() {
    const grid = $("#grid");
    if (!grid) return;

    renderTabs();
    renderFilters();
    renderFeatured();

    const count = $("#catalogCount");
    const list = visibleMods("shelf");
    if (count) {
      const catLabel = state.category === "all" ? "" : " · " + (categoryById(state.category) || {}).label;
      count.textContent = state.loading
        ? "Loading…"
        : fmtNum(list.length) + (list.length === 1 ? " release" : " releases") +
          (state.game !== "all" ? " · " + state.game : "") + catLabel;
    }

    grid.setAttribute("aria-busy", state.loading ? "true" : "false");

    if (state.loading) {
      grid.innerHTML = skeletonMarkup();
      $("#emptyState").hidden = true;
      renderYours();
      return;
    }

    grid.innerHTML = list.map(cardMarkup).join("");
    renderYours();

    const empty = $("#emptyState");
    if (!list.length) {
      empty.hidden = false;
      if (state.error) {
        $("#emptyTitle").textContent = "Catalog unavailable";
        $("#emptyText").textContent = "Could not load data/mods.json.";
      } else if (state.mods.length) {
        $("#emptyTitle").textContent = "No match on this shelf";
        $("#emptyText").textContent = "Try another keyword or reset the filters.";
      } else {
        $("#emptyTitle").textContent = "This shelf is empty";
        $("#emptyText").textContent = "Drop the first release.";
      }
    } else {
      empty.hidden = true;
    }
  }

  function renderUser() {
    const host = $("#userArea");
    if (!host) return;
    const me = state.me;

    if (!me) {
      host.innerHTML = '<button type="button" class="btn btn-outline btn-sm" id="loginBtn">Sign in</button>';
      return;
    }

    const name = me.globalName || me.username || "Account";
    const avatar = me.avatar
      ? '<img src="' + esc(me.avatar) + '" alt="" loading="lazy">'
      : esc(initials(name));

    host.innerHTML =
      '<div class="user">' +
        '<button type="button" class="user-btn" id="userBtn" aria-haspopup="true" aria-expanded="false">' +
          '<span class="avatar">' + avatar + "</span>" +
          '<span class="user-name">' + esc(name) + "</span>" +
          (isBannedUser() ? '<span class="chip chip-banned">banned</span>' : "") +
          (me.demo ? '<span class="chip chip-local">local</span>' : "") +
        "</button>" +
        '<div class="user-menu" id="userMenu" hidden>' +
          '<p class="user-menu-head">' + esc(name) + "<small>" +
            (isBannedUser() ? "Banned · uploads and downloads locked"
              : isAdmin() ? (me.demo ? "Owner · local preview" : "Admin · can post anywhere")
              : "Member · one upload a day") +
          "</small></p>" +
          '<button type="button" class="user-menu-item" data-open-publish>Upload a file</button>' +
          (isAdmin() ? '<button type="button" class="user-menu-item" data-open-admin>Admin panel</button>' : "") +
          '<button type="button" class="user-menu-item danger" id="logoutBtn">Sign out</button>' +
        "</div>" +
      "</div>";
  }

  function fillGameList() {
    const datalist = $("#gameList");
    if (!datalist) return;
    datalist.innerHTML = games().map(function (g) {
      return '<option value="' + esc(g) + '"></option>';
    }).join("");
  }

  function footerLinks() {
    const saved = Store.settings().footerLinks;
    if (Array.isArray(saved)) return saved;
    return Array.isArray(CFG.footerLinks) ? CFG.footerLinks : [];
  }

  function renderFooter() {
    const host = $("#footerLinks");
    if (!host) return;
    host.innerHTML = footerLinks().map(function (link) {
      const url = String((link && link.url) || "").trim();
      if (!url) return "";
      const label = String((link && link.label) || url);
      const href = url.indexOf("#") === 0 || /^https?:\/\//i.test(url) || url === "discord"
        ? (url === "discord" ? "#" : url)
        : url;
      return '<a href="' + esc(href) + '" data-footer-url="' + esc(url) + '"' +
        (/^https?:\/\//i.test(url) ? ' target="_blank" rel="noopener"' : "") + ">" +
        esc(label) + "</a>";
    }).join("");
  }

  /* ---------------- dialogs ---------------- */

  function openDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    document.body.classList.add("modal-open");
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
    if (!$$("dialog[open]").length) document.body.classList.remove("modal-open");
  }

  function openAuth(reason) {
    const body = $("#authBody");
    const title = $("#authTitle");
    if (!body) return;
    const me = state.me;

    if (title) title.textContent = "Sign in";

    if (me) {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<div class="auth-card">' +
          '<span class="avatar avatar-lg">' + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : esc(initials(me.globalName || me.username))) + "</span>" +
          "<div><strong>" + esc(me.globalName || me.username || "Account") + "</strong>" +
          "<small>" + (me.demo ? "Local preview" : "Discord") + "</small></div>" +
        "</div>" +
        '<div class="auth-actions">' +
          '<button type="button" class="btn btn-ink" data-open-publish>Upload a file</button>' +
          '<button type="button" class="btn btn-outline" id="authLogout">Sign out</button>' +
        "</div>";
      openDialog($("#authDialog"));
      return;
    }

    if (API.isConfigured()) {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<p class="auth-fine">Community uploads are open. Sign in to manage the shelves:'
        + (API.hasDiscordAuth() ? " Discord or an owner key." : " paste the owner key.") + "</p>" +
        (API.hasDiscordAuth() ? '<div class="auth-actions"><button type="button" class="btn btn-ink" id="discordLogin">Continue with Discord</button></div>' : "") +
        '<form class="auth-key" id="ownerKeyForm">' +
          '<div class="field"><span>Owner key</span>' +
            '<input type="password" id="ownerKeyInput" name="key" autocomplete="current-password" placeholder="Owner key">' +
          "</div>" +
          '<button type="submit" class="btn btn-outline">Unlock owner tools</button>' +
          '<p class="auth-fine" id="ownerKeyError" hidden></p>' +
        "</form>";
    } else {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<p class="auth-fine">No bot connected. Local preview.</p>' +
        '<div class="auth-actions">' +
          '<button type="button" class="btn btn-ink" id="localLoginMember">Continue as member</button>' +
          (CFG.discordInvite ? '<button type="button" class="btn btn-outline" id="joinDiscord">Join the Discord</button>' : "") +
        "</div>";
    }
    openDialog($("#authDialog"));
  }

  function detailHtml(mod) {
    const cat = categoryOf(mod);
    const install = Array.isArray(mod.install) ? mod.install : String(mod.install || "").split("\n").filter(Boolean);
    const screenshots = Array.isArray(mod.screenshots) ? mod.screenshots.filter(Boolean).slice(0, 6) : [];
    const changelog = Array.isArray(mod.changelog) ? mod.changelog : [];
    const tags = Array.isArray(mod.tags) ? mod.tags : [];
    const size = mod.file ? fmtBytes(mod.file.size) : "";

    const desc = String(mod.description || "").trim()
      ? String(mod.description).split(/\n{2,}/).map(function (p) {
          return "<p>" + esc(p).replace(/\n/g, "<br>") + "</p>";
        }).join("")
      : "";

    return (
      '<div class="detail-cover" data-cat="' + esc(cat.id) + '">' +
        (mod.cover ? '<img class="cover-img" src="' + esc(mod.cover) + '" alt="">' : "") +
        '<span class="sticker" data-cat="' + esc(cat.id) + '">' + esc(cat.label) + "</span>" +
        '<span class="detail-ext" aria-hidden="true">' + esc(fileExt(mod)) + "</span>" +
      "</div>" +
      '<div class="detail-body">' +
        '<div class="detail-head">' +
          '<div><h2 id="modDialogTitle">' + esc(mod.name || "Untitled") + "</h2>" +
            '<p class="detail-byline">by <strong>' + esc(mod.author || CFG.shortName) + "</strong> · updated " +
            esc(relDate(mod.updatedAt || mod.createdAt)) + "</p></div>" +
          '<span class="version-pill">v' + esc(mod.version || "1.0") + "</span>" +
        "</div>" +
        '<p class="detail-summary">' + esc(mod.summary || "") + "</p>" +
        (tags.length ? '<div class="tags detail-tags">' + tags.map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
        '<div class="detail-actions">' +
          '<button type="button" class="btn btn-pink" data-action="install">' +
            (mod.sample ? "File coming soon" : "Download" + (size ? " · " + size : "")) + "</button>" +
          '<button type="button" class="btn btn-outline" data-action="copy">Copy link</button>' +
          (canManage(mod) ? '<button type="button" class="btn btn-outline" data-action="delete">Delete</button>' : "") +
        "</div>" +
        (desc ? '<div class="detail-section"><h3>About</h3>' + desc + "</div>" : "") +
        (install.length ? '<div class="detail-section"><h3>Install</h3><ol class="install-steps">' +
          install.map(function (step) { return "<li>" + esc(step) + "</li>"; }).join("") + "</ol></div>" : "") +
        (screenshots.length ? '<div class="detail-section"><h3>Screenshots</h3><div class="shots">' +
          screenshots.map(function (src) { return '<img src="' + esc(src) + '" alt="Mod screenshot" loading="lazy">'; }).join("") + "</div></div>" : "") +
        (changelog.length ? '<div class="detail-section"><h3>Changelog</h3><ul class="changelog">' +
          changelog.map(function (entry) {
            if (typeof entry === "string") return "<li><span>" + esc(entry) + "</span></li>";
            return '<li><span class="cl-version">v' + esc(entry.version || "?") + '</span><span class="cl-notes">' + esc(entry.notes || "") + "</span></li>";
          }).join("") + "</ul></div>" : "") +
        '<dl class="detail-meta">' +
          "<div><dt>Shelf</dt><dd>" + esc(cat.label) + "</dd></div>" +
          "<div><dt>Size</dt><dd>" + (size || "—") + "</dd></div>" +
          "<div><dt>Downloads</dt><dd>" + fmtNum(mod.downloads) + "</dd></div>" +
          "<div><dt>Added</dt><dd>" + esc(relDate(mod.createdAt)) + "</dd></div>" +
        "</dl>" +
      "</div>"
    );
  }

  function openMod(id) {
    const mod = state.mods.filter(function (m) { return m.id === id; })[0];
    if (!mod) return;
    const body = $("#modDialogBody");
    if (!body) return;
    body.innerHTML = detailHtml(mod);
    state.openModId = mod.id;
    openDialog($("#modDialog"));
    try { window.history.replaceState(null, "", "#mod=" + encodeURIComponent(id)); } catch (err) { /* ignore */ }
  }

  /* ---------------- uploads ---------------- */

  function allowedCategories() {
    return CATEGORIES.filter(function (cat) {
      return !cat.adminOnly || isAdmin();
    });
  }

  function openPublish(preset) {
    const guestOk = API.isConfigured() && API.canUploadAsGuest();
    if (!state.me && !guestOk) {
      openAuth("Sign in to upload a file.");
      return;
    }
    if (isBannedUser()) {
      toast("Banned: uploads and downloads locked.", "error");
      return;
    }

    const allowed = allowedCategories();
    if (!allowed.length) {
      openAuth("Only the creator and the server admins can post to Mods and Tools.");
      return;
    }

    const select = $("#categorySelect");
    if (select) {
      select.innerHTML = allowed.map(function (cat) {
        return '<option value="' + esc(cat.id) + '">' + esc(cat.label) + "</option>";
      }).join("");
      let preferred = preset || (state.category !== "all" ? state.category : "");
      if (!allowed.some(function (c) { return c.id === preferred; })) preferred = allowed[0].id;
      select.value = preferred;
    }

    syncCategoryUI();
    openDialog($("#publishDialog"));
  }

  function syncCategoryUI() {
    const select = $("#categorySelect");
    const limitNote = $("#limitNotice");
    const submit = $("#submitMod");
    if (!select) return;

    const cat = categoryById(select.value) || CATEGORIES[0];
    const status = limitStatus(cat);

    if (limitNote) {
      if (status && status.reached) {
        limitNote.hidden = false;
        limitNote.textContent = "You already used your upload for today (" + status.limit + "/" + status.limit + "). Come back after midnight — the counter resets at 00:00 local time.";
      } else if (status && !status.exempt && status.limit > 1) {
        limitNote.hidden = false;
        limitNote.textContent = status.remaining + " of " + status.limit + " uploads left today.";
      } else if (status && !status.exempt && !state.me) {
        limitNote.hidden = false;
        limitNote.textContent = "One upload per day. The limit is checked by the shelf.";
      } else {
        limitNote.hidden = true;
        limitNote.textContent = "";
      }
    }

    if (submit) submit.disabled = Boolean(status && status.reached);
  }

  function resetForm() {
    const form = $("#publishForm");
    if (!form) return;
    form.reset();
    state.pendingFile = null;
    const label = $("#dropLabel");
    const hint = $("#dropHint");
    if (label) label.textContent = "Drop your file here or click to browse";
    if (hint) hint.textContent = ".zip, .dll, .pak, .jar, .apk · 800 MB max";
    const error = $("#formError");
    if (error) { error.hidden = true; error.textContent = ""; }
    const limitNote = $("#limitNotice");
    if (limitNote) { limitNote.hidden = true; limitNote.textContent = ""; }
    const submit = $("#submitMod");
    if (submit) submit.disabled = false;
  }

  function showFormError(message) {
    const box = $("#formError");
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
    box.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function submitPublish(event) {
    event.preventDefault();
    const form = $("#publishForm");
    if (!form) return;

    const data = new FormData(form);
    const file = state.pendingFile || (data.get("file") instanceof File ? data.get("file") : null);
    const name = String(data.get("name") || "").trim();
    const game = String(data.get("game") || "").trim();
    const version = String(data.get("version") || "").trim();
    const summary = String(data.get("summary") || "").trim();
    const cat = categoryById(String(data.get("category") || "")) || CATEGORIES[0];

    if (!name || !game || !version || !summary) {
      return showFormError("Fill in at least the name, game/app, version and short pitch.");
    }
    if (!allowedCategories().some(function (c) { return c.id === cat.id; })) {
      return showFormError("This account cannot post to " + cat.label + ".");
    }
    const status = limitStatus(cat);
    if (status && status.reached) {
      return showFormError("Daily limit reached: " + status.limit + " upload per day. Try again tomorrow.");
    }
    if (!file || !file.size) return showFormError("Add the file you want to share.");
    const maxBytes = Number(CFG.maxFileBytes) || 800 * 1024 * 1024;
    if (file.size > maxBytes) return showFormError("File is too big (max " + fmtBytes(maxBytes) + ").");

    const tags = String(data.get("tags") || "").split(",").map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8);
    const install = String(data.get("install") || "").split("\n").map(function (t) { return t.trim(); }).filter(Boolean);
    const screenshots = String(data.get("screenshots") || "").split("\n").map(function (t) { return t.trim(); }).filter(Boolean);
    const accent = cat.accent || "#ff2d87";

    const submit = $("#submitMod");
    if (submit) { submit.disabled = true; submit.textContent = "Publishing…"; }

    try {
      if (API.isConfigured()) {
        const payload = new FormData();
        payload.append("name", name);
        payload.append("category", cat.id);
        payload.append("game", game);
        payload.append("version", version);
        payload.append("summary", summary);
        payload.append("description", String(data.get("description") || ""));
        payload.append("tags", JSON.stringify(tags));
        payload.append("install", JSON.stringify(install));
        payload.append("screenshots", JSON.stringify(screenshots));
        payload.append("emoji", "");
        payload.append("accent", accent);
        payload.append("file", file, file.name);
        await API.createMod(payload, function (sent, total) {
          if (!submit) return;
          const pct = total ? Math.min(100, Math.round((sent / total) * 100)) : 0;
          submit.textContent = pct < 100 ? "Uploading " + pct + "%" : "Publishing…";
        });
        if (state.me) state.me.uploadsToday = uploadsToday() + 1;
        toast("Published.", "success");
      } else {
        if (!state.me) throw new Error("Sign in to upload here.");
        const now = new Date().toISOString();
        const mod = {
          id: "local-" + Date.now().toString(36),
          category: cat.id,
          name: name,
          author: state.me.globalName || state.me.username || "Local mode",
          authorId: state.me.id,
          authorAvatar: state.me.avatar || null,
          game: game,
          version: version,
          summary: summary,
          description: String(data.get("description") || ""),
          tags: tags,
          install: install,
          screenshots: screenshots,
          emoji: String(data.get("emoji") || "") || cat.emoji,
          accent: accent,
          file: { name: file.name, size: file.size, url: null },
          downloads: 0,
          createdAt: now,
          updatedAt: now,
          local: true
        };
        const saved = await Store.addMod(mod, file);
        if (!saved) throw new Error("Local storage is full or unavailable.");
        Store.recordUpload(state.me.id);
        toast("Saved locally.", "info");
      }

      closeDialog($("#publishDialog"));
      resetForm();
      await loadMods();
      if (state.category !== "all" && state.category !== cat.id) {
        state.category = cat.id;
        render();
      }
    } catch (err) {
      showFormError(err && err.message ? err.message : "Upload failed.");
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = "Publish"; }
    }
  }

  /* ---------------- downloads ---------------- */

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "download";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  async function installMod(mod) {
    if (!mod) return;

    if (isBannedUser()) {
      toast("Banned: downloads locked.", "error");
      return;
    }

    if (mod.sample) {
      toast("Sample file missing.", "info");
      return;
    }

    if (mod.local) {
      const blob = await Store.getFile(mod.id);
      if (!blob) { toast("Local file not found (browser storage cleared?).", "error"); return; }
      saveBlob(blob, mod.file && mod.file.name);
      Store.updateDownloadCount(mod.id, 1);
      bumpDownload(mod);
      toast("Download started.", "success");
      return;
    }

    // Community files live on public GitHub assets, so anyone can download
    // them. Only ask for sign-in when the file is not a direct link.
    const direct = mod.file && /^https?:\/\//i.test(String(mod.file.url || ""));
    if (!direct && API.isConfigured() && CFG.requireDiscordForDownload && !state.me) {
      openAuth("Sign in with Discord to download this file.");
      return;
    }

    let url = API.staticFileUrl(mod);
    if (API.isConfigured() && state.me) {
      try {
        const signed = await API.getDownloadUrl(mod.id);
        if (signed) url = signed;
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          openAuth("Your session expired. Sign in again to download.");
          return;
        }
      }
    }

    if (!url) { toast("No file attached yet.", "error"); return; }
    window.open(url, "_blank", "noopener");
    bumpDownload(mod);
    toast("Download started.", "success");
  }

  function bumpDownload(mod) {
    mod.downloads = (Number(mod.downloads) || 0) + 1;
    const cards = $$(".card[data-id]");
    for (let i = 0; i < cards.length; i += 1) {
      if (cards[i].getAttribute("data-id") !== mod.id) continue;
      const stats = $(".stats", cards[i]);
      if (stats) {
        stats.innerHTML = '<span title="Downloads">↓ ' + fmtNum(mod.downloads) + "</span>" +
          (mod.file && mod.file.size ? "<span>" + fmtBytes(mod.file.size) + "</span>" : "");
      }
      break;
    }
    const dialogCount = $$("#modDialogBody .detail-meta dd");
    if (dialogCount.length >= 3) dialogCount[2].textContent = fmtNum(mod.downloads);
  }

  async function removeMod(mod) {
    if (!mod) return;
    const ok = window.confirm('Remove "' + (mod.name || "this release") + '"? It disappears from the site.');
    if (!ok) return;
    try {
      if (mod.local) {
        await Store.removeMod(mod.id);
      } else if (API.isConfigured()) {
        await API.deleteMod(mod.id);
      } else {
        // Static catalog entry with no bot: hide it for this browser.
        Store.hideMod(mod.id);
        state.mods = state.mods.filter(function (m) { return m.id !== mod.id; });
      }
      closeDialog($("#modDialog"));
      toast("Release removed.", "success");
      await loadMods();
      renderAdmin();
    } catch (err) {
      toast("Delete failed: " + (err.message || "unknown error"), "error");
    }
  }

  /* ---------------- admin panel ---------------- */

  function openAdmin() {
    if (!state.me) {
      openAuth("Sign in as an admin to open the panel.");
      return;
    }
    if (!isAdmin()) {
      toast("Admins only.", "error");
      return;
    }
    renderAdmin();
    openDialog($("#adminDialog"));
  }

  function renderAdmin() {
    const linkRows = $("#footerLinkRows");
    if (linkRows) {
      const links = footerLinks();
      linkRows.innerHTML = links.map(function (link, index) {
        return '<div class="admin-row" data-link-row="' + index + '">' +
          '<input type="text" data-link-label value="' + esc(link.label || "") + '" placeholder="Label" aria-label="Link label">' +
          '<input type="text" data-link-url value="' + esc(link.url || "") + '" placeholder="#catalog or https://…" aria-label="Link URL">' +
          '<button type="button" class="admin-x" data-remove-link="' + index + '" aria-label="Remove link">×</button>' +
        "</div>";
      }).join("") || '<p class="admin-note">No links.</p>';
    }

    const modList = $("#adminModList");
    if (modList) {
      if (state.loading) {
        modList.innerHTML = '<p class="admin-note">Loading…</p>';
      } else if (!state.mods.length) {
        modList.innerHTML = '<p class="admin-note">No releases.</p>';
      } else {
        modList.innerHTML = state.mods.map(function (mod) {
          const cat = categoryOf(mod);
          return '<div class="admin-item">' +
            '<div class="admin-item-main">' +
              "<strong>" + esc(mod.name || "Untitled") + "</strong>" +
              "<small>" + esc(cat.label) + " · by " + esc(mod.author || "unknown") +
                (mod.sample ? " · sample" : "") + "</small>" +
            "</div>" +
            '<button type="button" class="btn btn-danger btn-sm" data-remove-mod="' + esc(mod.id) + '">Remove</button>' +
          "</div>";
        }).join("");
      }
    }

    const banList = $("#banList");
    if (banList) {
      const list = Store.bannedUsers();
      banList.innerHTML = list.length
        ? list.map(function (entry, index) {
            return '<div class="admin-item">' +
              '<div class="admin-item-main">' +
                "<strong>" + esc(entry.name || entry.id || "Account") + "</strong>" +
                "<small>" + (entry.id ? "ID " + esc(entry.id) : "banned by name") + "</small>" +
              "</div>" +
              '<button type="button" class="btn btn-ghost btn-sm" data-unban="' + index + '">Unban</button>' +
            "</div>";
          }).join("")
        : '<p class="admin-note">No bans.</p>';
    }
  }

  function readFooterRows() {
    const host = $("#footerLinkRows");
    if (!host) return [];
    return $$("[data-link-row]", host).map(function (row) {
      return {
        label: String(($("[data-link-label]", row) || {}).value || "").trim(),
        url: String(($("[data-link-url]", row) || {}).value || "").trim()
      };
    }).filter(function (link) { return link.label && link.url; });
  }

  /* ---------------- events ---------------- */

  function bind() {
    const nav = $("#nav");
    const burger = $("#burger");

    if (burger && nav) {
      burger.addEventListener("click", function () {
        const open = nav.classList.toggle("menu-open");
        burger.setAttribute("aria-expanded", open ? "true" : "false");
        burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      });
    }

    $$(".nav-links a, .footer-links a").forEach(function (link) {
      link.addEventListener("click", function () {
        if (nav) nav.classList.remove("menu-open");
        if (burger) burger.setAttribute("aria-expanded", "false");
        const jump = link.getAttribute("data-category-jump");
        if (jump) {
          state.category = jump;
          state.game = "all";
          render();
        }
      });
    });

    const search = $("#searchInput");
    if (search) {
      search.addEventListener("input", function () {
        state.query = search.value;
        render();
      });
    }

    document.addEventListener("keydown", function (event) {
      if (event.key === "/" && document.activeElement !== search && !/input|textarea|select/i.test((document.activeElement && document.activeElement.tagName) || "")) {
        event.preventDefault();
        if (search) search.focus();
      }
    });

    const sort = $("#sortSelect");
    if (sort) {
      sort.addEventListener("change", function () {
        state.sort = sort.value;
        render();
      });
    }

    const filters = $("#gameFilters");
    if (filters) {
      filters.addEventListener("click", function (event) {
        const btn = event.target.closest("[data-game]");
        if (!btn) return;
        state.game = btn.getAttribute("data-game");
        render();
      });
    }

    const tabs = $("#categoryTabs");
    if (tabs) {
      tabs.addEventListener("click", function (event) {
        const btn = event.target.closest("[data-category]");
        if (!btn) return;
        state.category = btn.getAttribute("data-category");
        state.game = "all";
        render();
      });
    }

    const reset = $("#resetFilters");
    if (reset) {
      reset.addEventListener("click", function () {
        state.query = "";
        state.game = "all";
        state.category = "all";
        state.sort = "recent";
        if (search) search.value = "";
        if (sort) sort.value = "recent";
        render();
      });
    }

    const refresh = $("#refreshBtn");
    if (refresh) {
      refresh.addEventListener("click", function () {
        loadMods();
        toast("Catalog refreshed.", "info");
      });
    }

    const grids = [$("#grid"), $("#yoursGrid")].filter(Boolean);
    grids.forEach(function (grid) {
      grid.addEventListener("click", function (event) {
        const drop = event.target.closest("[data-drop]");
        if (drop) {
          event.preventDefault();
          openPublish(drop.getAttribute("data-drop"));
          return;
        }
        const card = event.target.closest("[data-id]");
        if (!card) return;
        const mod = state.mods.filter(function (m) { return m.id === card.getAttribute("data-id"); })[0];
        if (!mod) return;
        const action = event.target.closest("[data-action]");
        const type = action ? action.getAttribute("data-action") : "details";
        if (type === "install") installMod(mod);
        else if (type === "copy") copyLink(mod);
        else openMod(mod.id);
      });
      grid.addEventListener("keydown", function (event) {
        const drop = event.target.closest("[data-drop]");
        if (!drop) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openPublish(drop.getAttribute("data-drop"));
      });
    });

    const featured = $("#featured");
    if (featured) {
      const openFeatured = function (event) {
        const id = featured.getAttribute("data-featured-id");
        if (!id) return;
        if (event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openMod(id);
      };
      featured.addEventListener("click", openFeatured);
      featured.addEventListener("keydown", openFeatured);
    }

    const dialogBody = $("#modDialogBody");
    if (dialogBody) {
      dialogBody.addEventListener("click", function (event) {
        const action = event.target.closest("[data-action]");
        if (!action) return;
        const dialog = $("#modDialog");
        const mod = state.mods.filter(function (m) { return m.id === state.openModId; })[0];
        if (!mod) return;
        const type = action.getAttribute("data-action");
        if (type === "install") { closeDialog(dialog); installMod(mod); }
        else if (type === "copy") copyLink(mod);
        else if (type === "delete") removeMod(mod);
      });
    }

    document.addEventListener("submit", async function (event) {
      const form = event.target;
      if (!form || form.id !== "ownerKeyForm") return;
      event.preventDefault();
      const input = document.getElementById("ownerKeyInput");
      const errorBox = document.getElementById("ownerKeyError");
      const button = form.querySelector('button[type="submit"]');
      if (errorBox) { errorBox.hidden = true; errorBox.textContent = ""; }
      if (button) { button.disabled = true; button.textContent = "Checking…"; }
      try {
        const me = await API.loginOwnerKey(input ? input.value : "");
        state.me = me;
        renderUser();
        render();
        renderAdmin();
        closeDialog($("#authDialog"));
        toast("Owner tools unlocked.", "success");
      } catch (err) {
        if (errorBox) {
          errorBox.hidden = false;
          errorBox.textContent = err && err.message ? err.message : "That key did not work.";
        }
      } finally {
        if (button) { button.disabled = false; button.textContent = "Unlock owner tools"; }
      }
    });

    document.addEventListener("click", function (event) {
      const target = event.target;

      const publishTrigger = target.closest("[data-open-publish]");
      if (publishTrigger) {
        event.preventDefault();
        closeDialog($("#authDialog"));
        const menu = $("#userMenu");
        if (menu) menu.hidden = true;
        openPublish(publishTrigger.getAttribute("data-open-publish") || "");
        return;
      }

      if (target.closest("[data-open-admin]")) {
        event.preventDefault();
        const menu = $("#userMenu");
        if (menu) menu.hidden = true;
        openAdmin();
        return;
      }

      const footerLink = target.closest("[data-footer-url]");
      if (footerLink) {
        const url = footerLink.getAttribute("data-footer-url");
        if (url === "discord") {
          event.preventDefault();
          openDiscord();
          return;
        }
      }

      const removeLink = target.closest("[data-remove-link]");
      if (removeLink) {
        const row = removeLink.closest("[data-link-row]");
        if (row) row.remove();
        return;
      }

      const removeModBtn = target.closest("[data-remove-mod]");
      if (removeModBtn) {
        const id = removeModBtn.getAttribute("data-remove-mod");
        const mod = state.mods.filter(function (m) { return m.id === id; })[0];
        if (mod) removeMod(mod);
        return;
      }

      const unbanBtn = target.closest("[data-unban]");
      if (unbanBtn) {
        const index = Number(unbanBtn.getAttribute("data-unban"));
        if (Store.unbanUser(index)) {
          toast("Account unbanned.", "success");
          renderAdmin();
          renderUser();
        }
        return;
      }

      if (target.closest("#addFooterLink")) {
        const host = $("#footerLinkRows");
        if (host) {
          const note = $(".admin-note", host);
          if (note) note.remove();
          const row = document.createElement("div");
          row.className = "admin-row";
          row.setAttribute("data-link-row", String(host.children.length));
          row.innerHTML =
            '<input type="text" data-link-label placeholder="Label" aria-label="Link label">' +
            '<input type="text" data-link-url placeholder="#catalog or https://…" aria-label="Link URL">' +
            '<button type="button" class="admin-x" data-remove-link aria-label="Remove link">×</button>';
          host.appendChild(row);
          const first = $("input", row);
          if (first) first.focus();
        }
        return;
      }

      if (target.closest("#saveFooterLinks")) {
        const links = readFooterRows();
        Store.saveSettings({ footerLinks: links });
        renderFooter();
        renderAdmin();
        const note = $("#footerLinkNote");
        if (note) note.textContent = "Saved. The new links are live in the footer.";
        toast("Footer links saved.", "success");
        return;
      }

      if (target.closest("#resetFooterLinks")) {
        Store.saveSettings({ footerLinks: CFG.footerLinks || [] });
        renderFooter();
        renderAdmin();
        toast("Footer links reset.", "info");
        return;
      }

      if (target.closest("#loginBtn")) { openAuth(""); return; }
      if (target.closest("#localLogin") || target.closest("#localLoginMember")) {
        API.login(null, "member");
        state.me = API.user();
        renderUser();
        closeDialog($("#authDialog"));
        toast("Signed in. Local member.", "info");
        return;
      }
      if (target.closest("#discordLogin")) {
        closeDialog($("#authDialog"));
        API.login();
        return;
      }
      if (target.closest("#authLogout") || target.closest("#logoutBtn")) {
        API.logout();
        state.me = null;
        renderUser();
        closeDialog($("#authDialog"));
        toast("Signed out.", "info");
        return;
      }
      if (target.closest("#joinDiscord")) {
        closeDialog($("#authDialog"));
        openDiscord();
        return;
      }

      if (target.closest("[data-discord]")) {
        event.preventDefault();
        openDiscord();
        return;
      }

      if (target.closest("[data-close]")) {
        const dialog = target.closest("dialog");
        closeDialog(dialog);
        return;
      }

      const userBtn = target.closest("#userBtn");
      const menu = $("#userMenu");
      if (userBtn && menu) {
        const open = menu.hidden;
        menu.hidden = !open;
        userBtn.setAttribute("aria-expanded", open ? "true" : "false");
        return;
      }
      if (menu && !target.closest("#userMenu")) {
        menu.hidden = true;
        const btn = $("#userBtn");
        if (btn) btn.setAttribute("aria-expanded", "false");
      }
    });

    ["modDialog", "publishDialog", "authDialog", "adminDialog"].forEach(function (id) {
      const dialog = $("#" + id);
      if (!dialog) return;
      dialog.addEventListener("click", function (event) {
        if (event.target === dialog) closeDialog(dialog);
      });
      dialog.addEventListener("close", function () {
        if (!$$("dialog[open]").length) document.body.classList.remove("modal-open");
        if (id === "publishDialog") resetForm();
        if (id === "modDialog") {
          try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (err) { /* ignore */ }
        }
      });
    });

    const publishDialog = $("#publishDialog");
    if (publishDialog) {
      publishDialog.addEventListener("cancel", function (event) { event.preventDefault(); closeDialog(publishDialog); });
    }

    const adminDialog = $("#adminDialog");
    if (adminDialog) {
      adminDialog.addEventListener("cancel", function (event) { event.preventDefault(); closeDialog(adminDialog); });
    }

    const banForm = $("#banForm");
    if (banForm) {
      banForm.addEventListener("submit", function (event) {
        event.preventDefault();
        const id = String(($("#banId") || {}).value || "").trim();
        const name = String(($("#banName") || {}).value || "").trim();
        if (!id && !name) {
          toast("Enter a Discord ID or a display name.", "error");
          return;
        }
        if (!Store.banUser({ id: id, name: name })) {
          toast("That account is already banned.", "info");
          return;
        }
        banForm.reset();
        renderAdmin();
        renderUser();
        toast("Account banned: uploads and downloads locked.", "success");
      });
    }

    const form = $("#publishForm");
    if (form) {
      form.addEventListener("submit", submitPublish);
      const fileInput = $("#fileInput");
      if (fileInput) fileInput.addEventListener("change", function () { setPendingFile(fileInput.files[0] || null); });
      const categorySelect = $("#categorySelect");
      if (categorySelect) categorySelect.addEventListener("change", syncCategoryUI);
    }

    const drop = $("#dropZone");
    if (drop) {
      ["dragenter", "dragover"].forEach(function (type) {
        drop.addEventListener(type, function (event) { event.preventDefault(); drop.classList.add("drag"); });
      });
      ["dragleave", "drop"].forEach(function (type) {
        drop.addEventListener(type, function (event) { event.preventDefault(); drop.classList.remove("drag"); });
      });
      drop.addEventListener("drop", function (event) {
        const file = event.dataTransfer && event.dataTransfer.files ? event.dataTransfer.files[0] : null;
        if (!file) return;
        const input = $("#fileInput");
        try {
          const dt = new DataTransfer();
          dt.items.add(file);
          input.files = dt.files;
        } catch (err) { /* restrictive browser */ }
        setPendingFile(file);
      });
    }

    window.addEventListener("hashchange", function () { openFromHash(); });
  }

  function setPendingFile(file) {
    state.pendingFile = file;
    const label = $("#dropLabel");
    const hint = $("#dropHint");
    if (!file) {
      if (label) label.textContent = "Drop your file here or click to browse";
      if (hint) hint.textContent = ".zip, .dll, .pak, .jar, .apk · 800 MB max";
      return;
    }
    if (label) label.textContent = file.name;
    if (hint) hint.textContent = fmtBytes(file.size) + " · ready to publish";
  }

  function openDiscord() {
    if (CFG.discordInvite) {
      window.open(CFG.discordInvite, "_blank", "noopener");
      return;
    }
    toast("Discord invite not set.", "info");
  }

  async function copyLink(mod) {
    const link = modLink(mod.id);
    try {
      await navigator.clipboard.writeText(link);
      toast("Link copied.", "success");
    } catch (err) {
      window.prompt("Copy this link:", link);
    }
  }

  function openFromHash() {
    const match = /^#mod=(.+)$/.exec(window.location.hash || "");
    if (!match) return;
    const id = decodeURIComponent(match[1]);
    if (!state.loading) openMod(id);
  }

  async function boot() {
    bind();
    renderFooter();
    render();

    state.me = await API.init();
    renderUser();

    await loadMods();
    renderUser();

    if (!API.isConfigured()) {
      document.documentElement.classList.add("no-api");
    }

    openFromHash();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
