# API contract — Ultralink44 Discord bot

> The bundled [`server/`](../server/README.md) already implements this
> contract on Render (uploads, owner key, optional Discord OAuth). This page
> documents the wire format, not a separate service.

This document describes exactly what the site expects from the bot. If the bot follows this contract, you only need to fill in its URL in `assets/js/config.js` (`apiBase`) to turn on Discord sign-in, publishing and protected downloads.

---

## 1. Overview

```
Browser ──(1) /auth/discord ──► Bot ──(2) OAuth2 ──► Discord
     ▲                             │
     └──(3) redirect with #session ┘
Browser ──(4) /api/mods ──────► Bot ──► storage (KV / R2 / GitHub / VPS)
Browser ──(5) POST /api/mods ─► Bot ──► checks role + guild + file
```

The bot does two things:

1. **Authentication**: Discord OAuth2, checks that the user is a member of the server, issues a session token.
2. **Mod management**: reads the catalog, publishes (restricted), deletes, serves downloads.

The site is static: it holds no secrets. Everything sensitive stays on the bot.

---

## 2. Bot environment variables

```env
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...          # never in the browser
DISCORD_REDIRECT_URI=https://bot.example.com/auth/callback
DISCORD_GUILD_ID=...               # the server you must be a member of
DISCORD_TOKEN=...                  # bot token if you also run a real Discord bot
PUBLISHER_ROLE_IDS=123,456         # roles allowed to publish to Mods & Tools
OWNER_DISCORD_IDS=123456789012345  # creator + server owner
ADMIN_CATEGORIES=mods,tools        # shelves reserved for admins
COMMUNITY_CATEGORY=yours           # shelf open to every member
COMMUNITY_UPLOADS_PER_DAY=1        # per-account limit (0 = unlimited)
BANNED_DISCORD_IDS=                # optional initial ban list (comma separated)
ALLOWED_ORIGIN=https://mathis363.github.io
SESSION_SECRET=...                 # token signing
STORAGE=...                        # local folder, R2, S3, GitHub…
```

### OAuth2 flow

1. `GET /auth/discord?return=https://mathis363.github.io/ultralink44-mod-website/`
2. Redirect to Discord (`scope=identify guilds` or `identify guilds.members.read`).
3. Discord calls back `/auth/callback?code=…&state=…`.
4. The bot exchanges the `code`, fetches the user, and checks guild membership (or uses `GET /guilds/{guild.id}/members/{user.id}` with the bot token).
5. The bot redirects to:

```
{return}#session=TOKEN
```

The site reads `#session=…` (or `?session=…`), stores it in `localStorage` and cleans the URL.
The token must be opaque or signed, with an expiry (7 to 30 days recommended).

---

## 3. Routes

All `/api/*` routes accept the header:

```
Authorization: Bearer <session>
```

and return JSON. On error:

```json
{ "error": "readable message" }
```

with the correct HTTP code (`400`, `401`, `403`, `404`, `413`, `429`, `500`).

### `GET /api/me`

```json
{
  "user": {
    "id": "123456789012345678",
    "username": "ultralink44",
    "globalName": "Ultralink44",
    "avatar": "https://cdn.discordapp.com/avatars/.../....png",
    "roles": ["111", "222"],
    "isMember": true,
    "canPublish": true,
    "isOwner": true,
    "banned": false,
    "uploadsToday": 0
  }
}
```

- `isMember`: present on the Discord server.
- `canPublish`: owner **or** a role listed in `PUBLISHER_ROLE_IDS`. Allows writing to `mods` and `tools`.
- `isOwner`: site creator or server owner. Exempt from the daily limit.
- `banned`: the account is banned from uploading and downloading. The site still lets them browse.
- `uploadsToday`: number of uploads by the account today (all categories). Used to display the limit in the UI.
- `avatar`: absolute URL (the site shows it as-is) or `null`.
- `401` if the token is invalid/expired.

### `GET /api/mods`

```json
{
  "mods": [
    {
      "id": "ultra-movement",
      "category": "mods",
      "name": "Ultra Movement",
      "author": "Ultralink44",
      "authorId": "123456789012345678",
      "authorAvatar": "https://…",
      "game": "Gorilla Tag",
      "version": "1.4.0",
      "summary": "Faster movement and wall-runs.",
      "description": "Long text…",
      "tags": ["Movement", "Gameplay"],
      "emoji": "⚡",
      "accent": "#ff2d87",
      "cover": null,
      "screenshots": ["https://…/shot1.jpg"],
      "file": { "name": "UltraMovement-1.4.0.zip", "size": 1835008, "url": null },
      "install": ["Step 1", "Step 2"],
      "changelog": [{ "version": "1.4.0", "notes": "…" }],
      "downloads": 412,
      "createdAt": "2026-10-02T18:20:00.000Z",
      "updatedAt": "2026-12-01T09:10:00.000Z"
    }
  ]
}
```

> `file.url` may stay `null`: the site will then use `POST /api/mods/:id/download` to get a URL. If `file.url` is set, it must be public (otherwise set it to `null`).
>
> Community uploads (`category: "yours"`) are rendered in their own section on the site, separate from the curated Mods & Tools catalog. Keep returning them in the same list; the front end splits them.

### `POST /api/mods` — publish

`multipart/form-data`:

| Field | Type | Required |
| --- | --- | --- |
| `category` | `mods` \| `tools` \| `yours` | yes |
| `name` | text (60) | yes |
| `game` | text (40) | yes |
| `version` | text (20) | yes |
| `summary` | text (140) | yes |
| `description` | text (4000) | no |
| `tags` | JSON `["a","b"]` | no |
| `install` | JSON `["step 1","step 2"]` | no |
| `screenshots` | JSON `["url"]` | no |
| `emoji` | text (4) | no |
| `accent` | `#rrggbb` | no |
| `file` | file (≤ 800 MB) | yes |

The bot must:

1. check the token;
2. reject banned accounts (`403`);
3. check the category:
   - `mods` / `tools` → `canPublish` required (`403` otherwise);
   - `yours` → verified member, then enforce `COMMUNITY_UPLOADS_PER_DAY` (`429` if exceeded). Owners are exempt;
4. validate the real file type (not just the extension). `.apk` files are ZIP archives: check the ZIP signature and an `AndroidManifest.xml` entry before accepting;
5. store the file (R2/S3/disk) with a clean name;
6. create the entry in `data/mods.json` (or a database) with `category`;
7. reply:

```json
{ "mod": { "id": "…", "name": "…" } }
```

Useful codes: `413` file too large, `415` type refused, `429` too many uploads.

### `PATCH /api/mods/:id` — edit

Same fields as publishing (the file does not have to be resent). Allowed for the mod author, the owner, and publisher roles.

### `DELETE /api/mods/:id` — delete

Allowed for the author, the owner, and publisher roles. Reply `204`.

This is the route the site's admin panel uses to remove any release, including community uploads.

### `POST /api/mods/:id/download` — protected download

Checks `isMember` (if `requireDiscordForDownload` is on) and that the account is not banned, increments the counter, then:

```json
{ "url": "https://…/file.zip?exp=…&sig=…" }
```

Short-lived signed URL (5–15 min). The browser opens it directly. If the file is public, the bot can simply return its permanent URL.

### Admin routes (recommended)

The admin panel in the browser can edit footer links, remove releases and ban accounts. In local mode those bans live in `localStorage`. Once the bot is online, mirror them server-side so they apply everywhere:

- `GET /api/bans` → `{ "bans": [{ "id": "…", "name": "…" }] }`
- `POST /api/bans` → `{ "id": "…", "name": "…" }` (admin only)
- `DELETE /api/bans/:id` → `204` (admin only)

Banned accounts must get `banned: true` in `/api/me`, and both `POST /api/mods` and `POST /api/mods/:id/download` must reject them with `403`.

### Optional routes

- `POST /api/mods/:id/report` → report a release.
- `GET /api/stats` → global counters.

---

## 4. Possible storage

| Option | Pros | Cons |
| --- | --- | --- |
| **Cloudflare Worker + R2 + KV** | Free, fast, no server to manage, native signed URLs | Cloudflare account |
| **Small Node server (VPS/Render/Railway)** | Easy to write, local disk | Uptime/cost, backups needed |
| **GitHub API** | Versioned catalog, everything in the repo | 100 MB/file limit, slow commits for big mods |
| **Supabase / Firebase** | Auth + storage + database | External dependency, quotas |

Recommendation: **Cloudflare Worker + R2** for files + **KV** for sessions and the catalog. The site stays on GitHub Pages.

---

## 5. CORS

The site is served from `https://mathis363.github.io`. The bot must reply:

```
Access-Control-Allow-Origin: https://mathis363.github.io
Access-Control-Allow-Headers: Authorization, Content-Type
Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS
Vary: Origin
```

And answer `204` to `OPTIONS` (preflight).

For local testing, add `http://localhost:8080`.

---

## 6. Security — checklist

- [ ] `DISCORD_CLIENT_SECRET` and tokens server-side only.
- [ ] Guild membership checked **on every** sign-in, not just the first login.
- [ ] Publisher role checked **on every** write.
- [ ] `mods` / `tools` reserved for admins; `yours` open to members.
- [ ] Daily upload limit counted server-side (per Discord account), not only in the browser.
- [ ] Banned accounts rejected on upload and download, checked server-side.
- [ ] Max size and real file type validated (magic bytes).
- [ ] File names generated server-side (no `../`).
- [ ] Signed session tokens, with expiry, revocable.
- [ ] Rate limiting on `/api/mods` and `/api/mods/:id/download`.
- [ ] Signed, expiring download URLs if mods are restricted.
- [ ] No secrets in the Git repository.

---

## 7. Turn the bot on in the site

When the bot is deployed and its URL responds:

```js
// assets/js/config.js
apiBase: "https://ultralink-bot.your-account.workers.dev",
discordInvite: "https://discord.gg/…",
ownerDiscordIds: ["YOUR_DISCORD_ID"],
publisherRoleIds: ["PUBLISHER_ROLE_ID"],
```

Then `git commit` + `git push`. GitHub Pages redeploys and the "Continue with Discord" button starts the real OAuth flow.
