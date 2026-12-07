# Contrat d'API — bot Discord d'Ultralink44

Ce document décrit exactement ce que le site attend du bot. Si le bot respecte ce contrat, il suffit de renseigner son URL dans `assets/js/config.js` (`apiBase`) pour que la connexion Discord, la publication et les téléchargements protégés s'activent.

---

## 1. Vue d'ensemble

```
Navigateur ──(1) /auth/discord ──► Bot ──(2) OAuth2 ──► Discord
     ▲                               │
     └──(3) retour avec #session ────┘
Navigateur ──(4) /api/mods ───────► Bot ──► stockage (KV / R2 / GitHub / VPS)
Navigateur ──(5) POST /api/mods ──► Bot ──► vérifie rôle + serveur + fichier
```

Le bot fait deux choses :

1. **Authentification** : OAuth2 Discord, vérification que l'utilisateur est bien membre du serveur, émission d'un jeton de session.
2. **Gestion des mods** : lecture du catalogue, publication (réservée), suppression, téléchargements.

Le site est statique : il ne possède aucun secret. Tout ce qui est sensible est côté bot.

---

## 2. Variables d'environnement du bot

```env
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...          # jamais côté navigateur
DISCORD_REDIRECT_URI=https://bot.exemple.com/auth/callback
DISCORD_GUILD_ID=...               # le serveur dont il faut être membre
DISCORD_TOKEN=...                  # token du bot si tu fais aussi un vrai bot Discord
PUBLISHER_ROLE_IDS=123,456         # rôles autorisés à publier
OWNER_DISCORD_IDS=123456789012345  # créateur + owner du serveur
ALLOWED_ORIGIN=https://mathis363.github.io
SESSION_SECRET=...                 # signature des jetons
STORAGE=...                        # dossier local, R2, S3, GitHub…
```

### Flux OAuth2

1. `GET /auth/discord?return=https://mathis363.github.io/ultralink44-mod-website/`
2. Redirection vers Discord (`scope=identify guilds` ou `identify guilds.members.read`).
3. Discord rappelle `/auth/callback?code=…&state=…`.
4. Le bot échange le `code`, récupère l'utilisateur et vérifie son appartenance au serveur (ou utilise l'API `GET /guilds/{guild.id}/members/{user.id}` avec le token du bot).
5. Le bot redirige vers :

```
{return}#session=JETON
```

Le site lit `#session=…` (ou `?session=…`), le stocke dans `localStorage` et nettoie l'URL.
Le jeton doit être opaque ou signé, avec une expiration (7 à 30 jours conseillés).

---

## 3. Routes

Toutes les routes `/api/*` acceptent l'en-tête :

```
Authorization: Bearer <session>
```

et renvoient du JSON. En cas d'erreur :

```json
{ "error": "message lisible" }
```

avec un code HTTP correct (`400`, `401`, `403`, `404`, `413`, `429`, `500`).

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
    "isOwner": true
  }
}
```

- `isMember` : présent sur le serveur Discord.
- `canPublish` : owner **ou** rôle listé dans `PUBLISHER_ROLE_IDS`.
- `avatar` : URL absolue (le site l'affiche tel quel) ou `null`.
- `401` si le jeton est invalide/expiré.

### `GET /api/mods`

```json
{
  "mods": [
    {
      "id": "ultra-movement",
      "name": "Ultra Movement",
      "author": "Ultralink44",
      "authorId": "123456789012345678",
      "authorAvatar": "https://…",
      "game": "Gorilla Tag",
      "version": "1.4.0",
      "summary": "Déplacements plus rapides et wall-run.",
      "description": "Texte long…",
      "tags": ["Mouvement", "Gameplay"],
      "emoji": "⚡",
      "accent": "#7c5cff",
      "cover": null,
      "screenshots": ["https://…/shot1.jpg"],
      "file": { "name": "UltraMovement-1.4.0.zip", "size": 1835008, "url": null },
      "install": ["Étape 1", "Étape 2"],
      "changelog": [{ "version": "1.4.0", "notes": "…" }],
      "downloads": 412,
      "createdAt": "2026-10-02T18:20:00.000Z",
      "updatedAt": "2026-12-01T09:10:00.000Z"
    }
  ]
}
```

> `file.url` peut rester `null` : le site utilisera alors `POST /api/mods/:id/download` pour obtenir une URL. Si `file.url` est renseigné, il doit être public (sinon mets `null`).

### `POST /api/mods` — publication

`multipart/form-data` :

| Champ | Type | Obligatoire |
| --- | --- | --- |
| `name` | texte (60) | oui |
| `game` | texte (40) | oui |
| `version` | texte (20) | oui |
| `summary` | texte (140) | oui |
| `description` | texte (4000) | non |
| `tags` | JSON `["a","b"]` | non |
| `install` | JSON `["étape 1","étape 2"]` | non |
| `screenshots` | JSON `["url"]` | non |
| `emoji` | texte (4) | non |
| `accent` | `#rrggbb` | non |
| `file` | fichier (≤ 200 Mo) | oui |

Le bot doit :

1. vérifier le jeton **et** `canPublish` (403 sinon) ;
2. valider le type réel du fichier (pas seulement l'extension) ;
3. stocker le fichier (R2/S3/disque) avec un nom propre ;
4. créer l'entrée dans `data/mods.json` (ou en base) ;
5. répondre :

```json
{ "mod": { "id": "…", "name": "…" } }
```

Codes utiles : `413` fichier trop gros, `415` type refusé, `429` trop de publications.

### `PATCH /api/mods/:id` — modification

Même champs que la publication (sans obligation de renvoyer le fichier). Autorisé à l'auteur du mod, au owner, aux rôles publisher.

### `DELETE /api/mods/:id` — suppression

Autorisé à l'auteur, au owner, aux rôles publisher. Réponse `204`.

### `POST /api/mods/:id/download` — téléchargement protégé

Vérifie `isMember` (si `requireDiscordForDownload` est actif), incrémente le compteur, puis :

```json
{ "url": "https://…/fichier.zip?exp=…&sig=…" }
```

URL signée courte durée (5–15 min). Le navigateur l'ouvre directement. Si le fichier est public, le bot peut simplement renvoyer son URL permanente.

### Routes facultatives

- `POST /api/mods/:id/report` → signalement.
- `GET /api/stats` → compteurs globaux.

---

## 4. Stockage possible

| Option | Avantages | Inconvénients |
| --- | --- | --- |
| **Cloudflare Worker + R2 + KV** | Gratuit, rapide, pas de serveur à gérer, URL signées natives | Compte Cloudflare |
| **Petit serveur Node (VPS/Render/Railway)** | Simple à écrire, disque local | Veille/coût, sauvegardes à prévoir |
| **GitHub API** | Catalogue versionné, tout dans le dépôt | Limite 100 Mo/fichier, commits lents pour les gros mods |
| **Supabase / Firebase** | Auth + stockage + base | Dépendance externe, quotas |

Recommandation : **Cloudflare Worker + R2** pour les fichiers + **KV** pour les sessions et le catalogue. Le site reste sur GitHub Pages.

---

## 5. CORS

Le site est servi depuis `https://mathis363.github.io`. Le bot doit répondre :

```
Access-Control-Allow-Origin: https://mathis363.github.io
Access-Control-Allow-Headers: Authorization, Content-Type
Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS
Vary: Origin
```

Et répondre `204` aux `OPTIONS` (preflight).

Pour tester en local, ajoute `http://localhost:8080`.

---

## 6. Sécurité — checklist

- [ ] `DISCORD_CLIENT_SECRET` et tokens uniquement côté serveur.
- [ ] Vérification du serveur **à chaque** connexion, pas seulement au premier login.
- [ ] Vérification du rôle de publication **à chaque** écriture.
- [ ] Taille max et type réel des fichiers contrôlés (magic bytes).
- [ ] Noms de fichiers générés côté serveur (pas de `../`).
- [ ] Jetons de session signés, avec expiration, révocables.
- [ ] Rate limiting sur `/api/mods` et `/api/mods/:id/download`.
- [ ] URL de téléchargement signées et expirantes si les mods sont réservés.
- [ ] Aucun secret dans le dépôt Git.

---

## 7. Activer le bot sur le site

Quand le bot est déployé et que son URL répond :

```js
// assets/js/config.js
apiBase: "https://ultralink-bot.ton-compte.workers.dev",
discordInvite: "https://discord.gg/…",
ownerDiscordIds: ["TON_ID_DISCORD"],
publisherRoleIds: ["ID_DU_ROLE_PUBLISHER"],
```

Puis `git commit` + `git push`. GitHub Pages redéploie, et le bouton « Connexion Discord » lance le vrai flux OAuth.
