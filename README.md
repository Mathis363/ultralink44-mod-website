# 𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website

Le hub des mods d'**Ultralink44** : le créateur et le owner du serveur Discord publient les mods, la communauté les parcourt et les installe.

- Site 100 % statique (HTML / CSS / JS, aucun build) → **GitHub Pages**
- Catalogue dans `data/mods.json`
- Publication et téléchargements protégés → **bot Discord** (à brancher, voir [`docs/discord-bot.md`](docs/discord-bot.md))
- Tant que le bot n'est pas en ligne, le site tourne en **mode local** : navigation, recherche, fiches, et même publication de test dans le navigateur.

```
ultralink44-mod-website/
├── index.html               → le site
├── 404.html                 → page d'erreur GitHub Pages
├── data/mods.json           → catalogue public des mods
├── mods/                    → fichiers .zip / .dll / .jar servis en statique
├── assets/
│   ├── css/style.css        → design
│   └── js/
│       ├── config.js        → LA config à modifier (Discord, URL du bot)
│       ├── store.js         → stockage local (mode sans bot)
│       ├── api.js           → appels au bot + repli local
│       └── app.js           → rendu, recherche, publication, modales
└── docs/discord-bot.md      → contrat d'API du futur bot
```

---

## 1. Tester en local

`fetch` ne fonctionne pas en ouvrant `index.html` directement : il faut un petit serveur.

```bash
# Python
python -m http.server 8080

# ou Node
npx serve .
```

Puis <http://localhost:8080>.

---

## 2. Ajouter un mod à la main (sans bot)

1. Copie ton fichier dans `mods/`, par exemple `mods/ultra-movement-1.4.0.zip`.
2. Ouvre `data/mods.json` et ajoute une entrée dans `mods` :

```json
{
  "id": "ultra-movement",
  "name": "Ultra Movement",
  "author": "Ultralink44",
  "game": "Gorilla Tag",
  "version": "1.4.0",
  "summary": "Déplacements plus rapides et wall-run.",
  "description": "Description complète…",
  "tags": ["Mouvement", "Gameplay"],
  "emoji": "⚡",
  "accent": "#7c5cff",
  "file": { "name": "ultra-movement-1.4.0.zip", "size": 1835008, "url": "ultra-movement-1.4.0.zip" },
  "install": ["Étape 1", "Étape 2"],
  "changelog": [{ "version": "1.4.0", "notes": "Première version." }],
  "downloads": 0,
  "createdAt": "2026-12-07T12:00:00.000Z",
  "updatedAt": "2026-12-07T12:00:00.000Z"
}
```

`file.url` peut être :

- un simple nom de fichier → il sera cherché dans `mods/` ;
- un chemin relatif (`mods/…`, `files/…`) ;
- une URL complète (`https://…`).

3. Supprime les 3 mods d'exemple (ceux avec `"sample": true`) quand tu as tes propres mods.

> Les fichiers de plus de 100 Mo ne passent pas sur GitHub. Pour de gros mods, utilise les *releases* GitHub ou le stockage de ton bot (R2, S3…).

---

## 3. Mettre le site sur GitHub Pages

Le dépôt existe déjà : <https://github.com/Mathis363/ultralink44-mod-website>

Pour pousser une mise à jour :

```bash
git add .
git commit -m "Mise à jour du catalogue"
git push
```

Activer Pages (une seule fois) :

**Settings → Pages → Build and deployment**
- **Source** : `Deploy from a branch`
- **Branch** : `main` · **Folder** : `/ (root)`
- **Save**

Le site sera en ligne sur <https://mathis363.github.io/ultralink44-mod-website/> après une minute.

---

## 4. Brancher le bot Discord (plus tard)

Tout se règle dans `assets/js/config.js` :

```js
window.ULTRALINK_CONFIG = {
  discordInvite: "https://discord.gg/ton-invitation",
  apiBase: "https://ultralink-bot.ton-compte.workers.dev", // URL du bot
  ownerDiscordIds: ["TON_ID_DISCORD"],
  publisherRoleIds: [],
  requireDiscordForDownload: true,
  ...
};
```

Dès que `apiBase` est rempli :

| Avant (mode local) | Après (bot branché) |
| --- | --- |
| « Connexion Discord » ouvre une session de test | Redirection OAuth2 Discord + vérification du serveur |
| Téléchargements ouverts (mods d'exemple) | Téléchargement réservé aux membres vérifiés |
| Publication stockée dans le navigateur | Publication envoyée au bot, visible par tout le monde |

Le contrat complet (routes, JSON, OAuth, stockage) est dans [`docs/discord-bot.md`](docs/discord-bot.md).

> **Important** : un site statique ne peut pas garder un secret. Le `client_secret` Discord et le token du bot vivent **uniquement** côté bot/serveur, jamais dans `assets/js/`.

---

## 5. Personnaliser

- **Couleurs / polices / espacements** : variables en haut de `assets/css/style.css`.
- **Nom, invitation Discord, IDs** : `assets/js/config.js` (le nom complet du site est aussi dans `<title>` d'`index.html` et `404.html`).
- **Textes de la page d'accueil** : directement dans `index.html`.
- **Icône** : le `favicon` en data-URI dans `<head>` (remplace-le par un vrai `favicon.svg` si tu préfères).

---

## 6. Sécurité — à lire

- Le mode local **n'est pas** une authentification : il sert à tester l'interface.
- Les fichiers placés dans `mods/` sont publics. Si un mod doit être réservé aux membres, c'est le bot qui doit servir le fichier après vérification (URL signée temporaire).
- Ne mets jamais de token Discord/GitHub dans le dépôt.
- Le site vérifie les permissions côté interface, mais **c'est le bot qui doit vérifier à nouveau** à chaque appel d'API.

---

## 7. Crédits

Design et code : site statique sans dépendance, hébergé sur GitHub Pages.
Nom : **𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website**.
