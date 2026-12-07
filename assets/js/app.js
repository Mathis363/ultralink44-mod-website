/* ============================================================
   APP — rendu du catalogue, dialogs, publication
   ============================================================ */
(function () {
  "use strict";

  const CFG = window.ULTRALINK_CONFIG || {};
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  const state = {
    mods: [],
    me: null,
    query: "",
    game: "all",
    sort: "recent",
    loading: true,
    error: null,
    pendingFile: null,
    openModId: null
  };

  const DEFAULT_ACCENT = "#7c5cff";

  /* ---------------- utilitaires ---------------- */

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtNum(n) {
    return new Intl.NumberFormat("fr-FR").format(Number(n) || 0);
  }

  function fmtBytes(bytes) {
    const n = Number(bytes);
    if (!n || n < 0) return "";
    const units = ["o", "Ko", "Mo", "Go"];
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
      const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
      for (let i = 0; i < steps.length; i += 1) {
        if (Math.abs(seconds) >= steps[i][0]) {
          return rtf.format(Math.round(seconds / steps[i][0]), steps[i][1]);
        }
      }
    } catch (err) { /* navigateur ancien */ }
    return "récemment";
  }

  function initials(name) {
    const clean = String(name || "?").trim();
    if (!clean) return "?";
    const parts = clean.split(/\s+/).slice(0, 2);
    return parts.map(function (p) { return p.charAt(0).toUpperCase(); }).join("");
  }

  function accentOf(mod) {
    const value = mod && mod.accent ? String(mod.accent) : "";
    return /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_ACCENT;
  }

  function emojiOf(mod) {
    if (mod && mod.emoji) return String(mod.emoji).slice(0, 4);
    return String((mod && mod.name) || "?").charAt(0).toUpperCase();
  }

  function accentStyle(mod) {
    const accent = accentOf(mod);
    return 'style="--accent:' + accent + ";--accent-soft:" + accent + '73"';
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

  function isOwnerLike() {
    return Boolean(state.me && (state.me.isOwner || state.me.canPublish));
  }

  function canManage(mod) {
    if (!state.me) return false;
    if (mod.local) return true;
    return Boolean(state.me.isOwner || (mod.authorId && mod.authorId === state.me.id));
  }

  /* ---------------- chargement ---------------- */

  async function loadMods() {
    state.loading = true;
    state.error = null;
    render();
    try {
      const remote = await API.listMods();
      const local = API.isConfigured() ? [] : Store.localMods();
      state.mods = local.concat(remote);
    } catch (err) {
      state.error = err;
      state.mods = API.isConfigured() ? [] : Store.localMods();
    }
    state.loading = false;
    render();
  }

  function games() {
    const seen = new Set();
    state.mods.forEach(function (m) { if (m.game) seen.add(m.game); });
    return Array.from(seen).sort(function (a, b) { return a.localeCompare(b, "fr"); });
  }

  function visibleMods() {
    const q = state.query.trim().toLowerCase();
    let list = state.mods.filter(function (m) {
      if (state.game !== "all" && m.game !== state.game) return false;
      if (!q) return true;
      const haystack = [m.name, m.summary, m.description, m.game, m.author]
        .concat(Array.isArray(m.tags) ? m.tags : [])
        .join(" ").toLowerCase();
      return haystack.indexOf(q) !== -1;
    });

    list = list.slice().sort(function (a, b) {
      if (state.sort === "downloads") return (Number(b.downloads) || 0) - (Number(a.downloads) || 0);
      if (state.sort === "name") return String(a.name || "").localeCompare(String(b.name || ""), "fr");
      return new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0);
    });
    return list;
  }

  /* ---------------- rendu ---------------- */

  function coverMarkup(mod) {
    const badges = [];
    if (mod.game) badges.push('<span class="chip chip-game">' + esc(mod.game) + "</span>");
    if (mod.sample) badges.push('<span class="chip chip-sample">exemple</span>');
    if (mod.local) badges.push('<span class="chip chip-local">local</span>');

    return (
      '<div class="cover" ' + accentStyle(mod) + ">" +
        '<span class="cover-glow" aria-hidden="true"></span>' +
        '<span class="cover-lines" aria-hidden="true"></span>' +
        (mod.cover ? '<img class="cover-img" src="' + esc(mod.cover) + '" alt="" loading="lazy">' : "") +
        '<span class="cover-emoji" aria-hidden="true">' + esc(emojiOf(mod)) + "</span>" +
        '<span class="cover-badges">' + badges.join("") + "</span>" +
      "</div>"
    );
  }

  function authorMarkup(mod) {
    const name = mod.author || CFG.shortName || "Ultralink44";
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
    return (
      '<article class="card" data-id="' + esc(mod.id) + '">' +
        coverMarkup(mod) +
        '<div class="card-body">' +
          '<div class="card-top">' +
            "<h3>" + esc(mod.name || "Sans titre") + "</h3>" +
            '<span class="version">v' + esc(mod.version || "1.0") + "</span>" +
          "</div>" +
          '<p class="card-desc">' + esc(mod.summary || "") + "</p>" +
          (tags.length ? '<div class="tags">' + tags.map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
          '<div class="card-meta">' +
            authorMarkup(mod) +
            '<span class="stats">' +
              '<span title="Téléchargements">↓ ' + fmtNum(mod.downloads) + "</span>" +
              (size ? "<span>" + size + "</span>" : "") +
            "</span>" +
          "</div>" +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="install">' + (mod.sample ? "Exemple" : "Installer") + "</button>" +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="details">Détails</button>' +
            '<button type="button" class="btn btn-icon" data-action="copy" title="Copier le lien" aria-label="Copier le lien">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>' +
            "</button>" +
          "</div>" +
        "</div>" +
      "</article>"
    );
  }

  function skeletonMarkup() {
    let out = "";
    for (let i = 0; i < 6; i += 1) {
      out += '<div class="card card-skeleton"><span class="skeleton skeleton-cover"></span>' +
        '<div class="card-body"><span class="skeleton skeleton-line"></span>' +
        '<span class="skeleton skeleton-line short"></span>' +
        '<span class="skeleton skeleton-line tiny"></span></div></div>';
    }
    return out;
  }

  function renderFilters() {
    const host = $("#gameFilters");
    if (!host) return;
    const list = games();
    if (!list.length) { host.innerHTML = ""; return; }
    const all = '<button type="button" class="pill' + (state.game === "all" ? " active" : "") + '" data-game="all">Tous</button>';
    host.innerHTML = all + list.map(function (game) {
      return '<button type="button" class="pill' + (state.game === game ? " active" : "") + '" data-game="' + esc(game) + '">' + esc(game) + "</button>";
    }).join("");
  }

  function renderStats() {
    const downloads = state.mods.reduce(function (sum, m) { return sum + (Number(m.downloads) || 0); }, 0);
    const authors = new Set(state.mods.map(function (m) { return m.author || CFG.shortName; }));
    const set = function (id, value) { const node = $(id); if (node) node.textContent = value; };
    set("#statMods", fmtNum(state.mods.length));
    set("#statDownloads", fmtNum(downloads));
    set("#statAuthors", fmtNum(authors.size));
  }

  function renderFeatured() {
    const host = $("#featured");
    if (!host) return;
    if (state.loading) {
      host.innerHTML = '<div class="featured-loading"><span class="skeleton skeleton-cover"></span>' +
        '<span class="skeleton skeleton-line"></span><span class="skeleton skeleton-line short"></span></div>';
      return;
    }
    const featured = state.mods.filter(function (m) { return !m.sample; })[0] || state.mods[0];
    if (!featured) {
      host.innerHTML = '<div class="featured-empty"><span>🚀</span><h2>Aucun mod pour l’instant</h2>' +
        "<p>Le premier mod publié apparaîtra ici.</p></div>";
      return;
    }
    host.innerHTML =
      '<div class="featured-cover" ' + accentStyle(featured) + ">" +
        '<span class="cover-glow" aria-hidden="true"></span>' +
        '<span class="cover-lines" aria-hidden="true"></span>' +
        '<span class="cover-emoji" aria-hidden="true">' + esc(emojiOf(featured)) + "</span>" +
        '<span class="chip chip-game">' + esc(featured.game || "Mod") + "</span>" +
      "</div>" +
      '<div class="featured-body">' +
        '<div class="featured-meta"><span>v' + esc(featured.version || "1.0") + "</span><span>·</span><span>" + esc(relDate(featured.updatedAt || featured.createdAt)) + "</span></div>" +
        "<h2>" + esc(featured.name || "Sans titre") + "</h2>" +
        '<p>' + esc(featured.summary || "") + "</p>" +
        '<button type="button" class="btn btn-soft btn-sm" data-featured="' + esc(featured.id) + '">Voir la fiche →</button>' +
      "</div>";
  }

  function render() {
    const grid = $("#grid");
    if (!grid) return;

    renderStats();
    renderFilters();
    renderFeatured();

    const count = $("#catalogCount");
    if (count) {
      count.textContent = state.loading
        ? "Chargement du catalogue…"
        : fmtNum(visibleMods().length) + " mod" + (visibleMods().length > 1 ? "s" : "") +
          (state.game !== "all" ? " · " + state.game : "");
    }

    if (state.loading) {
      grid.innerHTML = skeletonMarkup();
      grid.setAttribute("aria-busy", "true");
      $("#emptyState").hidden = true;
      return;
    }

    const list = visibleMods();
    grid.setAttribute("aria-busy", "false");
    grid.innerHTML = list.map(cardMarkup).join("");

    const empty = $("#emptyState");
    if (!list.length) {
      empty.hidden = false;
      if (state.error) {
        $("#emptyTitle").textContent = "Catalogue indisponible";
        $("#emptyText").textContent = "Impossible de charger data/mods.json. En local, lance un petit serveur (python -m http.server) plutôt que d’ouvrir le fichier directement.";
      } else if (state.mods.length) {
        $("#emptyTitle").textContent = "Aucun mod ne correspond";
        $("#emptyText").textContent = "Essaie un autre mot-clé, un autre jeu ou réinitialise les filtres.";
      } else {
        $("#emptyTitle").textContent = "Le catalogue est vide";
        $("#emptyText").textContent = "Connecte-toi puis publie le premier mod.";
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
      host.innerHTML = '<button type="button" class="btn btn-ghost btn-sm" id="loginBtn">' +
        '<span class="discord-dot" aria-hidden="true"></span> Connexion Discord</button>';
      return;
    }

    const name = me.globalName || me.username || "Compte";
    const avatar = me.avatar
      ? '<img src="' + esc(me.avatar) + '" alt="" loading="lazy">'
      : esc(initials(name));

    host.innerHTML =
      '<div class="user">' +
        '<button type="button" class="user-btn" id="userBtn" aria-haspopup="true" aria-expanded="false">' +
          '<span class="avatar">' + avatar + "</span>" +
          '<span class="user-name">' + esc(name) + "</span>" +
          (me.demo ? '<span class="chip chip-local">local</span>' : "") +
        "</button>" +
        '<div class="user-menu" id="userMenu" hidden>' +
          '<p class="user-menu-head">' + esc(name) + "<small>" +
            (me.demo ? "Session de test" : (isOwnerLike() ? "Publication autorisée" : "Membre du Discord")) +
          "</small></p>" +
          (isOwnerLike() ? '<button type="button" class="user-menu-item" data-open-publish>Publier un mod</button>' : "") +
          '<button type="button" class="user-menu-item danger" id="logoutBtn">Se déconnecter</button>' +
        "</div>" +
      "</div>";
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

    if (title && reason) title.textContent = "Connexion Discord";

    if (me) {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<div class="auth-card">' +
          '<span class="avatar avatar-lg">' + (me.avatar ? '<img src="' + esc(me.avatar) + '" alt="">' : esc(initials(me.globalName || me.username))) + "</span>" +
          "<div><strong>" + esc(me.globalName || me.username || "Compte") + "</strong>" +
          "<small>" + (me.demo ? "Session locale (test)" : "Compte Discord vérifié") + "</small></div>" +
        "</div>" +
        '<p class="auth-note">' + (isOwnerLike()
          ? "Tu peux publier des mods depuis ce compte."
          : "Ton compte est connecté mais n’a pas le rôle de publication.") + "</p>" +
        '<div class="auth-actions">' +
          (isOwnerLike() ? '<button type="button" class="btn btn-primary" data-open-publish>Publier un mod</button>' : "") +
          '<button type="button" class="btn btn-ghost" id="authLogout">Se déconnecter</button>' +
        "</div>";
      openDialog($("#authDialog"));
      return;
    }

    if (API.isConfigured()) {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<p class="auth-note">Tu vas être redirigé vers Discord. Le bot vérifie que tu fais partie du serveur avant de te renvoyer ici.</p>' +
        '<div class="auth-actions"><button type="button" class="btn btn-primary" id="discordLogin">' +
          '<span class="discord-dot" aria-hidden="true"></span> Se connecter avec Discord</button></div>' +
        '<p class="auth-fine">Aucun mot de passe n’est demandé sur ce site : tout passe par Discord.</p>';
    } else {
      body.innerHTML =
        (reason ? '<p class="auth-reason">' + esc(reason) + "</p>" : "") +
        '<div class="notice"><strong>Le bot Discord arrive.</strong><p>La connexion réelle et les téléchargements protégés seront activés dès que le bot du serveur sera en ligne. En attendant, tu peux tester le site en mode local.</p></div>' +
        '<div class="auth-actions">' +
          '<button type="button" class="btn btn-primary" id="localLogin">Continuer en mode local</button>' +
          (CFG.discordInvite ? '<button type="button" class="btn btn-ghost" id="joinDiscord">Rejoindre le Discord</button>' : "") +
        "</div>" +
        '<p class="auth-fine">Le mode local ne vérifie pas ton compte Discord : tes mods restent dans ce navigateur uniquement.</p>';
    }
    openDialog($("#authDialog"));
  }

  function detailHtml(mod) {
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
      '<div class="detail-cover" ' + accentStyle(mod) + ">" +
        '<span class="cover-glow" aria-hidden="true"></span>' +
        '<span class="cover-lines" aria-hidden="true"></span>' +
        (mod.cover ? '<img class="cover-img" src="' + esc(mod.cover) + '" alt="">' : "") +
        '<span class="detail-emoji" aria-hidden="true">' + esc(emojiOf(mod)) + "</span>" +
        '<div class="detail-cover-badges">' +
          (mod.game ? '<span class="chip chip-game">' + esc(mod.game) + "</span>" : "") +
          (mod.sample ? '<span class="chip chip-sample">exemple</span>' : "") +
          (mod.local ? '<span class="chip chip-local">local</span>' : "") +
        "</div>" +
      "</div>" +
      '<div class="detail-body">' +
        '<div class="detail-head">' +
          "<div><h2 id=\"modDialogTitle\">" + esc(mod.name || "Sans titre") + "</h2>" +
            '<p class="detail-byline">par <strong>' + esc(mod.author || CFG.shortName) + "</strong> · mis à jour " +
            esc(relDate(mod.updatedAt || mod.createdAt)) + "</p></div>" +
          '<span class="version-pill">v' + esc(mod.version || "1.0") + "</span>" +
        "</div>" +
        '<p class="detail-summary">' + esc(mod.summary || "") + "</p>" +
        (tags.length ? '<div class="tags detail-tags">' + tags.map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
        '<div class="detail-actions">' +
          '<button type="button" class="btn btn-primary" data-action="install">' +
            (mod.sample ? "Fichier bientôt disponible" : "Télécharger" + (size ? " · " + size : "")) + "</button>" +
          '<button type="button" class="btn btn-ghost" data-action="copy">Copier le lien</button>' +
          (canManage(mod) ? '<button type="button" class="btn btn-danger" data-action="delete">Supprimer</button>' : "") +
        "</div>" +
        (mod.sample ? '<p class="detail-warning">Ce mod est un exemple fourni avec le site : son fichier n’est pas encore disponible. Remplace-le par un vrai mod dans <code>data/mods.json</code>.</p>' : "") +
        (desc ? '<div class="detail-section"><h3>À propos</h3>' + desc + "</div>" : "") +
        (install.length ? '<div class="detail-section"><h3>Installation</h3><ol class="install-steps">' +
          install.map(function (step) { return "<li>" + esc(step) + "</li>"; }).join("") + "</ol></div>" : "") +
        (screenshots.length ? '<div class="detail-section"><h3>Captures</h3><div class="shots">' +
          screenshots.map(function (src) { return '<img src="' + esc(src) + '" alt="Capture du mod" loading="lazy">'; }).join("") + "</div></div>" : "") +
        (changelog.length ? '<div class="detail-section"><h3>Changements</h3><ul class="changelog">' +
          changelog.map(function (entry) {
            if (typeof entry === "string") return "<li><span>" + esc(entry) + "</span></li>";
            return "<li><span class=\"cl-version\">v" + esc(entry.version || "?") + "</span><span class=\"cl-notes\">" + esc(entry.notes || "") + "</span></li>";
          }).join("") + "</ul></div>" : "") +
        '<dl class="detail-meta">' +
          "<div><dt>Version</dt><dd>v" + esc(mod.version || "1.0") + "</dd></div>" +
          "<div><dt>Taille</dt><dd>" + (size || "—") + "</dd></div>" +
          "<div><dt>Téléchargements</dt><dd>" + fmtNum(mod.downloads) + "</dd></div>" +
          "<div><dt>Ajouté</dt><dd>" + esc(relDate(mod.createdAt)) + "</dd></div>" +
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

  /* ---------------- publication ---------------- */

  function openPublish() {
    if (!state.me) {
      openAuth("Connecte-toi avec Discord pour publier un mod.");
      return;
    }
    if (!isOwnerLike()) {
      openAuth("Ce compte n’a pas la permission de publier. Seuls le créateur et le owner du serveur peuvent ajouter des mods.");
      return;
    }
    const note = $("#formNote");
    if (note) {
      note.textContent = API.isConfigured()
        ? "Ton mod sera envoyé au bot Discord puis publié pour tout le monde."
        : "Mode local : le mod est enregistré dans ce navigateur uniquement. Il sera publié pour tout le monde quand le bot sera branché.";
    }
    openDialog($("#publishDialog"));
  }

  function resetForm() {
    const form = $("#publishForm");
    if (!form) return;
    form.reset();
    state.pendingFile = null;
    const label = $("#dropLabel");
    const hint = $("#dropHint");
    if (label) label.textContent = "Glisse ton fichier ici ou clique pour choisir";
    if (hint) hint.textContent = ".zip, .dll, .pak, .jar… — 200 Mo max";
    const error = $("#formError");
    if (error) { error.hidden = true; error.textContent = ""; }
    const color = form.querySelector('input[name="accent"]');
    if (color) color.value = DEFAULT_ACCENT;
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

    if (!name || !game || !version || !summary) return showFormError("Remplis au minimum le nom, le jeu, la version et le résumé.");
    if (!file || !file.size) return showFormError("Ajoute le fichier du mod.");
    if (file.size > 200 * 1024 * 1024) return showFormError("Le fichier dépasse 200 Mo.");

    const tags = String(data.get("tags") || "").split(",").map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8);
    const install = String(data.get("install") || "").split("\n").map(function (t) { return t.trim(); }).filter(Boolean);
    const screenshots = String(data.get("screenshots") || "").split("\n").map(function (t) { return t.trim(); }).filter(Boolean);

    const submit = $("#submitMod");
    if (submit) { submit.disabled = true; submit.textContent = "Publication…"; }

    try {
      if (API.isConfigured()) {
        const payload = new FormData();
        payload.append("name", name);
        payload.append("game", game);
        payload.append("version", version);
        payload.append("summary", summary);
        payload.append("description", String(data.get("description") || ""));
        payload.append("tags", JSON.stringify(tags));
        payload.append("install", JSON.stringify(install));
        payload.append("screenshots", JSON.stringify(screenshots));
        payload.append("emoji", String(data.get("emoji") || ""));
        payload.append("accent", String(data.get("accent") || DEFAULT_ACCENT));
        payload.append("file", file, file.name);
        await API.createMod(payload);
        toast("Mod publié. Il est en ligne pour tout le monde.", "success");
      } else {
        const now = new Date().toISOString();
        const mod = {
          id: "local-" + Date.now().toString(36),
          name: name,
          author: state.me.globalName || state.me.username || "Mode local",
          authorId: state.me.id,
          authorAvatar: state.me.avatar || null,
          game: game,
          version: version,
          summary: summary,
          description: String(data.get("description") || ""),
          tags: tags,
          install: install,
          screenshots: screenshots,
          emoji: String(data.get("emoji") || ""),
          accent: accentOf({ accent: String(data.get("accent") || "") }),
          file: { name: file.name, size: file.size, url: null },
          downloads: 0,
          createdAt: now,
          updatedAt: now,
          local: true
        };
        const saved = await Store.addMod(mod, file);
        if (!saved) throw new Error("Stockage local plein ou indisponible.");
        toast("Mod enregistré en local. Il n’est visible que dans ce navigateur.", "info");
      }

      closeDialog($("#publishDialog"));
      resetForm();
      await loadMods();
    } catch (err) {
      showFormError(err && err.message ? err.message : "La publication a échoué.");
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = "Publier le mod"; }
    }
  }

  /* ---------------- téléchargement ---------------- */

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "mod";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  async function installMod(mod) {
    if (!mod) return;

    if (mod.sample) {
      toast("Mod d’exemple : remplace les entrées de data/mods.json par tes vrais mods.", "info");
      return;
    }

    if (mod.local) {
      const blob = await Store.getFile(mod.id);
      if (!blob) { toast("Fichier local introuvable (stockage du navigateur vidé ?).", "error"); return; }
      saveBlob(blob, mod.file && mod.file.name);
      Store.updateDownloadCount(mod.id, 1);
      bumpDownload(mod);
      toast("Téléchargement lancé.", "success");
      return;
    }

    if (API.isConfigured() && CFG.requireDiscordForDownload && !state.me) {
      openAuth("Connecte-toi avec Discord pour télécharger ce mod.");
      return;
    }

    let url = API.staticFileUrl(mod);
    if (API.isConfigured() && state.me) {
      try {
        const signed = await API.getDownloadUrl(mod.id);
        if (signed) url = signed;
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          openAuth("Ta session a expiré. Reconnecte-toi pour télécharger.");
          return;
        }
      }
    }

    if (!url) { toast("Aucun fichier n’est associé à ce mod.", "error"); return; }
    window.open(url, "_blank", "noopener");
    bumpDownload(mod);
    toast("Téléchargement lancé.", "success");
  }

  function bumpDownload(mod) {
    mod.downloads = (Number(mod.downloads) || 0) + 1;
    renderStats();
    const cards = $$(".card[data-id]");
    for (let i = 0; i < cards.length; i += 1) {
      if (cards[i].getAttribute("data-id") !== mod.id) continue;
      const stats = $(".stats", cards[i]);
      if (stats) {
        stats.innerHTML = '<span title="Téléchargements">↓ ' + fmtNum(mod.downloads) + "</span>" +
          (mod.file && mod.file.size ? "<span>" + fmtBytes(mod.file.size) + "</span>" : "");
      }
      break;
    }
    const dialogCount = $$("#modDialogBody .detail-meta dd");
    if (dialogCount.length >= 3) dialogCount[2].textContent = fmtNum(mod.downloads);
  }

  async function removeMod(mod) {
    if (!mod) return;
    const ok = window.confirm("Supprimer « " + (mod.name || "ce mod") + " » ? Cette action est définitive.");
    if (!ok) return;
    try {
      if (mod.local) await Store.removeMod(mod.id);
      else await API.deleteMod(mod.id);
      closeDialog($("#modDialog"));
      toast("Mod supprimé.", "success");
      await loadMods();
    } catch (err) {
      toast("Suppression impossible : " + (err.message || "erreur inconnue"), "error");
    }
  }

  /* ---------------- événements ---------------- */

  function bind() {
    const nav = $("#nav");
    const burger = $("#burger");

    if (burger && nav) {
      burger.addEventListener("click", function () {
        const open = nav.classList.toggle("menu-open");
        burger.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }

    if (nav) {
      window.addEventListener("scroll", function () {
        nav.classList.toggle("scrolled", window.scrollY > 12);
      }, { passive: true });
    }

    $$(".nav-links a, .footer-links a").forEach(function (link) {
      link.addEventListener("click", function () {
        if (nav) nav.classList.remove("menu-open");
        if (burger) burger.setAttribute("aria-expanded", "false");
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

    const reset = $("#resetFilters");
    if (reset) {
      reset.addEventListener("click", function () {
        state.query = "";
        state.game = "all";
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
        toast("Catalogue actualisé.", "info");
      });
    }

    const grid = $("#grid");
    if (grid) {
      grid.addEventListener("click", function (event) {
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
    }

    const featured = $("#featured");
    if (featured) {
      featured.addEventListener("click", function (event) {
        const btn = event.target.closest("[data-featured]");
        if (btn) openMod(btn.getAttribute("data-featured"));
      });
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

    const publishBtn = $("#publishBtn");
    if (publishBtn) publishBtn.addEventListener("click", openPublish);
    const ctaPublish = $("#ctaPublish");
    if (ctaPublish) ctaPublish.addEventListener("click", openPublish);

    document.addEventListener("click", function (event) {
      const target = event.target;

      if (target.closest("[data-open-publish]")) {
        closeDialog($("#authDialog"));
        openPublish();
        return;
      }

      if (target.closest("#loginBtn")) { openAuth(""); return; }
      if (target.closest("#localLogin")) {
        API.login();
        state.me = API.user();
        renderUser();
        closeDialog($("#authDialog"));
        toast("Session locale activée. Tu peux publier des mods de test.", "info");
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
        toast("Déconnecté.", "info");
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

    ["modDialog", "publishDialog", "authDialog"].forEach(function (id) {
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

    const form = $("#publishForm");
    if (form) {
      form.addEventListener("submit", submitPublish);
      const fileInput = $("#fileInput");
      if (fileInput) fileInput.addEventListener("change", function () { setPendingFile(fileInput.files[0] || null); });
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
        } catch (err) { /* navigateur restrictif */ }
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
      if (label) label.textContent = "Glisse ton fichier ici ou clique pour choisir";
      if (hint) hint.textContent = ".zip, .dll, .pak, .jar… — 200 Mo max";
      return;
    }
    if (label) label.textContent = file.name;
    if (hint) hint.textContent = fmtBytes(file.size) + " · prêt à être publié";
  }

  function openDiscord() {
    if (CFG.discordInvite) {
      window.open(CFG.discordInvite, "_blank", "noopener");
      return;
    }
    toast("Le lien du Discord n’est pas encore configuré (assets/js/config.js).", "info");
  }

  async function copyLink(mod) {
    const link = modLink(mod.id);
    try {
      await navigator.clipboard.writeText(link);
      toast("Lien copié.", "success");
    } catch (err) {
      window.prompt("Copie ce lien :", link);
    }
  }

  function openFromHash() {
    const match = /^#mod=(.+)$/.exec(window.location.hash || "");
    if (!match) return;
    const id = decodeURIComponent(match[1]);
    if (!state.loading) openMod(id);
  }

  async function boot() {
    const year = $("#year");
    if (year) year.textContent = String(new Date().getFullYear());

    bind();
    render();

    state.me = await API.init();
    renderUser();

    await loadMods();
    renderUser();

    const datalist = $("#gameList");
    if (datalist) {
      datalist.innerHTML = games().map(function (g) {
        return '<option value="' + esc(g) + '"></option>';
      }).join("");
    }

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
