/* ============================================================
   SITE CONFIG
   This is the only file you need to edit to connect the Discord bot.
   ============================================================ */
window.ULTRALINK_CONFIG = {
  // Shown in the tab title, footer and shared links.
  siteName: "𝔘𝔩𝔱𝔯𝔞𝔩𝔦𝔫𝔨4̈́̿4̵̄́̚̚  mod website",

  // Short name used in navigation and default author labels.
  shortName: "ultralink44",

  // Discord server invite (leave empty until you have one).
  discordInvite: "",

  // ------------------------------------------------------------------
  // URL of the Discord bot (Cloudflare Worker, VPS, etc.).
  // Leave empty for "local mode": everything works except real Discord
  // sign-in and protected downloads.
  // Example: "https://ultralink-bot.your-account.workers.dev"
  // ------------------------------------------------------------------
  apiBase: "",

  // Public catalog file (static).
  dataUrl: "data/mods.json",

  // Discord IDs allowed to publish to Mods & Tools (server owner included).
  // Fill these in when the bot is online.
  ownerDiscordIds: [],

  // Discord roles allowed to publish to Mods & Tools, in addition to the IDs above.
  publisherRoleIds: [],

  // When the bot is connected: must you be a Discord member to download?
  requireDiscordForDownload: true,

  // Default footer links. Admins can edit these from the site (Admin panel).
  // URL "discord" opens the Discord invite; a "#section" value scrolls the page.
  footerLinks: [
    { label: "Catalog", url: "#catalog" },
    { label: "Discord", url: "discord" },
    { label: "GitHub", url: "https://github.com/Mathis363/ultralink44-mod-website" }
  ],

  // Folder used for hand-published files.
  filesBase: "mods/",

  // ------------------------------------------------------------------
  // Shelves. "adminOnly" shelves can only be filled by owners/publishers.
  // "dailyLimit" is per Discord account (0 = no limit).
  // ------------------------------------------------------------------
  categories: [
    {
      id: "mods",
      label: "Mods",
      emoji: "⚡",
      accent: "#ff2d87",
      adminOnly: true,
      dailyLimit: 0,
      blurb: "Hand-picked game mods from Ultralink44 and the server admins."
    },
    {
      id: "tools",
      label: "Tools",
      emoji: "🛠",
      accent: "#c24bff",
      adminOnly: true,
      dailyLimit: 0,
      blurb: "Utilities that make modding, recording and debugging less painful."
    },
    {
      id: "yours",
      label: "Yours",
      emoji: "🌸",
      accent: "#ff7ab2",
      adminOnly: false,
      dailyLimit: 1,
      // "separate" keeps community uploads in their own section, away from
      // the curated Mods & Tools catalog. They never mix.
      separate: true,
      blurb: "Community shelf. Anyone with Discord can drop one upload per day."
    }
  ],

  // Upload rules.
  maxFileBytes: 800 * 1024 * 1024, // 800 MB (APKs included)
  maxUploadsPerDay: 1              // community limit for "Yours"
};
