import type { BaseLocale } from './i18n.js';

/** Stand eines Moduls im Bauplan. `planned` = Kachel sichtbar, aber noch ohne Funktion. */
export type ModuleStatus = 'available' | 'planned';

/** Wie bei GalaxyBot: Verwaltung (Admin-Werkzeuge) und Community, dazu Julia */
/** chatbot = eigener Modus (Twitch/Kick), erscheint nicht im Discord-Menü */
export type ModuleCategory = 'verwaltung' | 'community' | 'ki' | 'chatbot';

export interface ModuleMeta {
  id: string;
  /** Position im Bauplan (Phase 3), 0 = Grundgerüst */
  order: number;
  icon: string;
  category: ModuleCategory;
  status: ModuleStatus;
  defaultEnabled: boolean;
  /** Hat eine eigene Einstellungsseite im Dashboard unter /g/<server>/<id> */
  hasSettings: boolean;
  /** Nur für den Server-Owner sichtbar und schaltbar (nicht für Admins) */
  ownerOnly?: boolean;
  name: Record<BaseLocale, string>;
  description: Record<BaseLocale, string>;
}

export const MODULES: readonly ModuleMeta[] = [
  {
    id: 'allgemein',
    order: 0,
    icon: '⚓',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: true,
    hasSettings: false,
    name: { de: 'Allgemein', en: 'General' },
    description: {
      de: 'Grundbefehle wie /ping – der Beweis, dass Bot, Datenbank und Dashboard zusammenspielen.',
      en: 'Basic commands like /ping – proof that bot, database and dashboard work together.',
    },
  },
  {
    id: 'logging',
    order: 1,
    icon: '📜',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Logging', en: 'Logging' },
    description: {
      de: 'Protokolliert gelöschte und bearbeitete Nachrichten, Joins, Rollen- und Kanaländerungen.',
      en: 'Logs deleted and edited messages, joins, role and channel changes.',
    },
  },
  {
    id: 'moderation',
    order: 2,
    icon: '🔨',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Moderation', en: 'Moderation' },
    description: {
      de: 'Ban, Kick, Timeout und Warns mit Fall-Nummern, Mod-Log und Automod.',
      en: 'Ban, kick, timeout and warns with case numbers, mod log and automod.',
    },
  },
  {
    id: 'schutz',
    order: 3,
    icon: '🛡️',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Server-Schutz', en: 'Server protection' },
    description: {
      de: 'Anti-Raid, Anti-Nuke, Join-Verifizierung und Account-Alter-Filter.',
      en: 'Anti-raid, anti-nuke, join verification and account age filter.',
    },
  },
  {
    id: 'willkommen',
    order: 4,
    icon: '👋',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Willkommen & Rollen', en: 'Welcome & roles' },
    description: {
      de: 'Begrüßung mit Bild, Auto-Rollen, Button-Rollen und Embed-Builder.',
      en: 'Welcome images, auto roles, button roles and embed builder.',
    },
  },
  {
    id: 'tempvoice',
    order: 4.5,
    icon: '🎙️',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Eigene Sprachkanäle', en: 'Custom voice' },
    description: {
      de: 'Einem „➕ Kanal erstellen“-Kanal beitreten → eigener Sprachkanal mit Bedienfeld. Leere Kanäle verschwinden von selbst.',
      en: 'Join a “➕ Create channel” channel → your own voice channel with a control panel. Empty channels clean themselves up.',
    },
  },
  {
    id: 'tickets',
    order: 5,
    icon: '🎫',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Tickets', en: 'Tickets' },
    description: {
      de: 'Ticket-Panels mit Formular-Fragen, Übernehmen, Transcripts, Bewertung und automatischem Schließen.',
      en: 'Ticket panels with form questions, claiming, transcripts, ratings and auto-close.',
    },
  },
  {
    id: 'team',
    order: 6,
    icon: '🧭',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Teams', en: 'Teams' },
    description: {
      de: 'Bewerbungssystem wie bei GalaxyBot: Stellen, Bewerbungsseite, Posteingang, Annehmen mit Rollen und Probezeit.',
      en: 'Application system like GalaxyBot: positions, application page, inbox, accept with roles and probation.',
    },
  },
  {
    id: 'alerts',
    order: 7,
    icon: '🔴',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Social Media', en: 'Social media' },
    description: {
      de: 'Twitch, YouTube und Kick: Live-Meldungen, neue Videos und Shorts, Rollen-Ping, Live-Rolle und „war live“ nach dem Stream.',
      en: 'Twitch, YouTube and Kick: live alerts, new videos and shorts, role pings, live role and “was live” after the stream.',
    },
  },
  {
    id: 'streamer',
    order: 7.5,
    icon: '🎮',
    category: 'chatbot',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Streamer-Modus', en: 'Streamer mode' },
    description: {
      de: 'Julia als Chat-Bot für Twitch und Kick: eigener Bot-Account, Befehle, Moderation, Punkte, Spotify und Overlays für OBS.',
      en: 'Julia as a chat bot for Twitch and Kick: own bot account, commands, moderation, points, Spotify and overlays for OBS.',
    },
  },
  {
    id: 'level',
    order: 8,
    icon: '⭐',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Level & XP', en: 'Levels & XP' },
    description: {
      de: 'XP für Nachrichten und Sprachkanal, Level-Rollen, Level-up-Meldung, Rangkarte (/rang) und Bestenliste.',
      en: 'XP for messages and voice, level roles, level-up message, rank card (/rank) and leaderboard.',
    },
  },
  {
    id: 'community',
    order: 9,
    icon: '🎉',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Community', en: 'Community' },
    description: {
      de: 'Geburtstage, Zähl-Kanal, Vorschläge, Starboard, Umfragen, Giveaways und Erinnerungen.',
      en: 'Birthdays, counting, suggestions, starboard, polls, giveaways and reminders.',
    },
  },
  {
    id: 'julia',
    order: 10,
    icon: '💬',
    category: 'ki',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Julia (KI-Chat)', en: 'Julia (AI chat)' },
    description: {
      de: 'KI-Chat mit eigener Persona: antwortet auf @Julia, in Chat-Kanälen und mit /julia – mit Budget-Grenze. Claude oder Ollama (lokal, kostenlos).',
      en: 'AI chat with its own persona: replies to @Julia, in chat channels and via /julia – with a budget limit. Claude or Ollama (local, free).',
    },
  },
  {
    id: 'statistiken',
    order: 12,
    icon: '📊',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Server-Statistiken', en: 'Server stats' },
    description: {
      de: 'Wachstum, Aktivität, aktivste Mitglieder und Kanäle als Diagramme – und Statistik-Kanäle wie „👥 Mitglieder: 1.284“.',
      en: 'Growth, activity, most active members and stats channels.',
    },
  },
  {
    id: 'musik',
    order: 13,
    icon: '🎵',
    category: 'community',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    name: { de: 'Musik', en: 'Music' },
    description: {
      de: 'Musik wie Euphony: Internet-Radio, Audio-Links und (auf Wunsch) YouTube & Co. – Effekte, Autoplay, 24/7, Playlists, Liedtexte, Steuer-Panel.',
      en: 'Music like Euphony: internet radio, audio links and (optionally) YouTube & co. – effects, autoplay, 24/7, playlists, lyrics, control panel.',
    },
  },
  {
    id: 'owner',
    order: 14,
    icon: '🔒',
    category: 'verwaltung',
    status: 'available',
    defaultEnabled: false,
    hasSettings: true,
    ownerOnly: true,
    name: { de: 'Owner-Bereich', en: 'Owner area' },
    description: {
      de: 'Kanäle nur für dich und die Bots – Moin_Julia hält die Sperre aufrecht und zeigt, wer über „Administrator“ trotzdem alles sieht.',
      en: 'Channels only for you and the bots – Moin_Julia keeps them locked and shows who still sees everything via “Administrator”.',
    },
  },
];

export function getModule(id: string): ModuleMeta | undefined {
  return MODULES.find((m) => m.id === id);
}

export const CATEGORY_LABELS: Record<ModuleCategory, Record<BaseLocale, string>> = {
  verwaltung: { de: 'Verwaltung', en: 'Admin' },
  community: { de: 'Community', en: 'Community' },
  ki: { de: 'Julia KI', en: 'Julia AI' },
  chatbot: { de: 'Chatbot', en: 'Chatbot' },
};
