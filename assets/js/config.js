/* ============================================================
   CONFIGURATION DU SITE
   Modifie uniquement ce fichier pour brancher le bot Discord.
   ============================================================ */
window.ULTRALINK_CONFIG = {
  // Nom affiché partout (onglet, pied de page, partages).
  siteName: "𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website",

  // Nom court utilisé dans la navigation.
  shortName: "Ultralink44",

  // Invitation du serveur Discord (laisse vide tant qu'elle n'existe pas).
  discordInvite: "",

  // ------------------------------------------------------------------
  // URL du bot Discord (Cloudflare Worker, VPS, etc.).
  // Laisse vide pour le "mode local" : tout fonctionne sauf la vraie
  // connexion Discord et les téléchargements protégés.
  // Exemple : "https://ultralink-bot.mon-compte.workers.dev"
  // ------------------------------------------------------------------
  apiBase: "",

  // Catalogue public des mods (fichier statique).
  dataUrl: "data/mods.json",

  // Identifiants Discord autorisés à publier (owner du serveur inclus).
  // Renseigne-les quand le bot sera en ligne.
  ownerDiscordIds: [],

  // Rôles Discord autorisés à publier en plus des ownerDiscordIds.
  publisherRoleIds: [],

  // Quand le bot est branché : faut-il être membre du Discord pour télécharger ?
  requireDiscordForDownload: true,

  // Dossier où sont stockés les fichiers si tu publies "à la main".
  filesBase: "mods/"
};
