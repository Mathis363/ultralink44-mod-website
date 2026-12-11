# 𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website

A small, curated shelf for **Ultralink44** mods, tools and community builds.

- 100% static site (HTML / CSS / JS, no build step) → **GitHub Pages**
- Curated **Mods** & **Tools** shelves, plus a separate **Yours** community shelf
- Catalog lives in `data/mods.json`
- **Mods** and **Tools** are admin-only (creator + Discord server admins)
- **Yours** is open to everyone: **one upload per day per account**
- Built-in **admin panel**: edit footer links, remove anyone's release, ban accounts
- Community uploads and owner tools → **`server/` on Render** (see [`server/README.md`](server/README.md))
- Without the API (`apiBase: ""`) the site runs in **local mode**: browsing, search, detail pages, and uploads stored in this browser (the owner is signed in automatically).

```
ultralink44-mod-website/
├── index.html               → the site
├── 404.html                 → GitHub Pages error page
├── data/mods.json           → public catalog
├── mods/                    → .zip / .dll / .jar files served statically
├── assets/
│   ├── css/style.css        → dark pink design
│   └── js/
│       ├── config.js        → THE config file (shelves, API URL, owner IDs)
│       ├── store.js         → local storage (no-bot mode + daily upload log)
│       ├── api.js           → shelf API client + local fallback
│       └── app.js           → rendering, search, uploads, dialogs
├── server/                  → zero-dependency Node API (Render)
│   ├── server.js
│   └── README.md
├── render.yaml              → Render blueprint
└── docs/discord-bot.md      → API contract notes
```

---

## 1. Test locally

`fetch` does not work when you open `index.html` directly: run a tiny server.

```bash
python -m http.server 8080
# or
npx serve .
```

Then open <http://localhost:8080>.

---

## 2. Add a release by hand (no bot)

1. Copy your file into `mods/`, for example `mods/ultra-movement-1.4.0.zip`.
2. Add an entry to `data/mods.json`:

```json
{
  "id": "ultra-movement",
  "category": "mods",
  "name": "Ultra Movement",
  "author": "ultralink44",
  "game": "Gorilla Tag",
  "version": "1.4.0",
  "summary": "Faster movement and wall-runs.",
  "description": "Full description…",
  "tags": ["Movement", "Gameplay"],
  "emoji": "⚡",
  "accent": "#ff2d87",
  "file": { "name": "ultra-movement-1.4.0.zip", "size": 1835008, "url": "ultra-movement-1.4.0.zip" },
  "install": ["Step 1", "Step 2"],
  "changelog": [{ "version": "1.4.0", "notes": "First release." }],
  "downloads": 0,
  "createdAt": "2026-12-07T12:00:00.000Z",
  "updatedAt": "2026-12-07T12:00:00.000Z"
}
```

`category` must be one of `mods`, `tools`, `yours`. Releases in `yours` are shown in their own section on the page, never mixed with the curated catalog.

`file.url` can be:

- a plain file name → looked up in `mods/`;
- a relative path (`mods/…`, `files/…`);
- a full URL (`https://…`).

3. Delete the sample entries (the ones with `"sample": true`) once you have real releases.

> GitHub caps files at 100 MB, and the site accepts uploads up to **800 MB** (including `.apk`). Bigger files go through the shelf API (GitHub release assets, 2 GB per asset) — see [`server/README.md`](server/README.md).

---

## 3. Upload permissions and the daily limit

Configured in `assets/js/config.js`:

```js
categories: [
  { id: "mods",  label: "Mods",  adminOnly: true,  dailyLimit: 0, … },
  { id: "tools", label: "Tools", adminOnly: true,  dailyLimit: 0, … },
  { id: "yours", label: "Yours", adminOnly: false, dailyLimit: 1, … }
]
```

- **Mods / Tools**: only owners (`ownerDiscordIds`) and publisher roles (`publisherRoleIds`) can post.
- **Yours**: any signed-in member can post **one file per day**. The counter resets at local midnight.
- Admins are exempt from the daily limit.
- The interface enforces the rule, **but the bot must enforce it again** — a static site is not a security boundary.

In local mode the upload log is stored in `localStorage` per browser. When the bot is connected, the bot should return `uploadsToday` in `/api/me`.

---

## 4. Admin panel

Sign in as an admin, open the user menu and choose **Admin panel**. In local mode the owner listed in `ownerDiscordIds` is signed in automatically.

From there an admin can:

- **Edit the footer links** — add, rename, remove or reset them. A URL starting with `#` scrolls the page; the value `discord` opens the server invite. Links are saved in the browser in local mode.
- **Remove any release** — including community uploads in Yours. With the bot connected this calls `DELETE /api/mods/:id`; in local mode static entries are hidden in this browser.
- **Ban accounts** — by Discord ID or display name. Banned accounts can still browse, but uploads and downloads are locked. Unban from the same list.

The ban list and footer links in local mode are demo-only: when the bot is online, mirror the bans server-side (see the admin routes in [`docs/discord-bot.md`](docs/discord-bot.md)) so they apply to every visitor.

---

## 5. Put the site on GitHub Pages

The repository already exists: <https://github.com/Mathis363/ultralink44-mod-website>

Push an update:

```bash
git add .
git commit -m "Update catalog"
git push
```

Enable Pages (once):

**Settings → Pages → Build and deployment**
- **Source**: `Deploy from a branch`
- **Branch**: `main` · **Folder**: `/ (root)`
- **Save**

The site goes live at <https://mathis363.github.io/ultralink44-mod-website/> after about a minute.

---

## 6. Connect the shelf API (Render)

The site itself is static. Community uploads and owner tools need the tiny
Node server in [`server/`](server/README.md); it stores files as assets on the
public `Mathis363/ultralink44-shelf` repo, so every visitor sees the same
**Yours** shelf.

1. Push this repository (the blueprint is `render.yaml` at the root).
2. Open **<https://render.com/deploy?repo=https://github.com/Mathis363/ultralink44-mod-website>**
   and approve it. The service is named `ultralink44-shelf`, which gives
   `https://ultralink44-shelf.onrender.com`.
3. In Render, set `GITHUB_TOKEN` (repo + releases access on
   `Mathis363/ultralink44-shelf`) and optionally `OWNER_KEY`.

Then in `assets/js/config.js`:

```js
window.ULTRALINK_CONFIG = {
  apiBase: "https://ultralink44-shelf.onrender.com",
  ownerDiscordIds: ["1363298175024234667"],
  …
};
```

With the API connected:

| Local mode (`apiBase: ""`) | Shelf connected |
| --- | --- |
| Uploads stored in this browser | Uploads visible to everyone |
| The owner is signed in automatically | Owner unlocks tools with the owner key (or Discord) |
| Downloads open | Downloads open; the shelf link is public |

`OWNER_KEY` is the fast path: set it on Render, then use **Sign in → Owner
key** once per browser. Mods, Tools, delete rights and the admin panel unlock.
Discord OAuth is optional — set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`,
`DISCORD_TOKEN` and `GUILD_ID` to let members sign in and server admins delete
any release. The full contract (routes, JSON, env vars) is in
[`server/README.md`](server/README.md).

> **Important**: a static site cannot keep a secret. The Discord
> `client_secret`, `GITHUB_TOKEN`, `SESSION_SECRET` and `OWNER_KEY` live
> **only** on Render, never in `assets/js/`.

---

## 7. Customize

- **Colors / fonts / spacing**: variables at the top of `assets/css/style.css`.
- **Site name, Discord invite, IDs, shelves, upload limit, default footer links**: `assets/js/config.js` (the full site name also appears in `<title>` of `index.html` and `404.html`).
- **Footer links**: admins can edit them live from the Admin panel; `config.js` holds the defaults.
- **Homepage copy**: directly in `index.html`.
- **Icon**: the data-URI favicon in `<head>` (swap it for a real `favicon.svg` if you prefer).

---

## 8. Security — read this

- Local mode **is not** authentication; it only tests the interface.
- Files placed in `mods/` are public. If a release must be member-only, the bot must serve the file after checking access (short-lived signed URL).
- Never commit a Discord/GitHub token.
- The site checks permissions in the interface, but **the bot must check them again** on every API call.
- Daily upload limits must be enforced server-side by the bot, not only in the browser.
- The admin ban list must be enforced server-side too: a browser-only ban is a demo.

---

## 9. Credits

Design and code: dependency-free static site, hosted on GitHub Pages.
Name: **𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website**.
