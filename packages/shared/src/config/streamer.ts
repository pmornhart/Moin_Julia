import { z } from 'zod';

/**
 * Streamer-Modus (Wunsch Philip 06.12.2026, Vorbild BotRix): Julia als Chat-Bot für Twitch und Kick.
 * Baustein S2: Verbindung (eigener Bot-Account + Kanal des Streamers), Präfix und eingebaute Befehle.
 */

export const STREAM_PLATFORMS = ['twitch', 'kick'] as const;
export type StreamPlatformId = (typeof STREAM_PLATFORMS)[number];
export const STREAM_ROLES = ['bot', 'broadcaster'] as const;
export type StreamRoleId = (typeof STREAM_ROLES)[number];

export const STREAM_PLATFORM_LABELS: Record<StreamPlatformId, string> = { twitch: 'Twitch', kick: 'Kick' };
export const STREAM_ROLE_LABELS: Record<StreamRoleId, string> = { bot: 'Bot-Account', broadcaster: 'Dein Kanal' };

/**
 * Rechte, die beim Verbinden abgefragt werden.
 * Twitch: Der Bot liest per EventSub-WebSocket (user:read:chat) und schreibt über Helix (user:write:chat);
 * der Streamer erlaubt dem Bot seinen Kanal (channel:bot) und gibt Events frei (Follows, Subs, Bits).
 * Kick: Senden über die Public API (chat:write), Empfangen per Webhook (events:subscribe beim Streamer).
 */
export const STREAM_SCOPES: Record<StreamPlatformId, Record<StreamRoleId, readonly string[]>> = {
  twitch: {
    bot: ['user:read:chat', 'user:write:chat', 'user:bot', 'moderator:manage:banned_users', 'moderator:manage:chat_messages'],
    broadcaster: ['channel:bot', 'moderator:read:followers', 'channel:read:subscriptions', 'bits:read', 'channel:read:redemptions'],
  },
  kick: {
    bot: ['user:read', 'chat:write', 'moderation:ban', 'moderation:chat_message:manage'],
    broadcaster: ['user:read', 'channel:read', 'events:subscribe'],
  },
};

/** Redis: Kick-Webhooks (Dashboard nimmt sie an, prüft die Signatur und reicht sie an den Bot weiter) */
export const STREAMER_KICK_CHANNEL = 'moin:streamer:kick';
/** Redis: Zustand der Chat-Verbindungen eines Servers (schreibt der Bot, liest das Dashboard) */
export const streamerStatusKey = (guildId: string) => `moin:streamer:status:${guildId}`;
/** Redis: OAuth-Vorgang (state → Daten), 10 Minuten gültig */
export const streamerOauthKey = (state: string) => `moin:streamer:oauth:${state}`;

export interface StreamerPlatformStatus {
  state: 'off' | 'missing-bot' | 'missing-channel' | 'connecting' | 'connected' | 'error';
  error?: string;
  /** Letzte Chat-Nachricht, die angekommen ist (ISO) */
  lastMessageAt?: string;
  /** S6: Ereignisse (Follows, Subs …) gehen nicht – Chat läuft trotzdem */
  eventsError?: string;
  updatedAt: string;
}
export type StreamerStatus = Partial<Record<StreamPlatformId, StreamerPlatformStatus>>;

/** Weitergereichtes Kick-Webhook-Ereignis */
export interface KickWebhookEvent {
  type: string;
  version: string;
  messageId: string;
  body: unknown;
}

/** Wer einen Befehl benutzen darf (aufsteigend) */
export const STREAM_PERMISSIONS = ['everyone', 'sub', 'vip', 'mod', 'broadcaster'] as const;
export type StreamPermission = (typeof STREAM_PERMISSIONS)[number];
export const STREAM_PERMISSION_LABELS: Record<StreamPermission, string> = {
  everyone: 'Alle',
  sub: 'Subs',
  vip: 'VIPs',
  mod: 'Mods',
  broadcaster: 'Nur du',
};

/** Auf welcher Plattform ein Befehl/Timer gilt */
export const STREAM_TARGETS = ['both', 'twitch', 'kick'] as const;
export type StreamTarget = (typeof STREAM_TARGETS)[number];

const commandName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[\p{L}\p{N}_-]{1,30}$/u, 'nur Buchstaben, Zahlen, _ und -');

export const streamCommandSchema = z.object({
  name: commandName,
  aliases: z.array(commandName).max(5).default([]),
  /** Antwort mit Platzhaltern, z. B. „Hallo {user}!“ */
  response: z.string().trim().min(1).max(500),
  permission: z.enum(STREAM_PERMISSIONS).default('everyone'),
  /** Abklingzeit für alle (Sekunden) */
  cooldownSec: z.number().int().min(0).max(3600).default(5),
  /** Abklingzeit pro Person (Sekunden) */
  userCooldownSec: z.number().int().min(0).max(3600).default(0),
  target: z.enum(STREAM_TARGETS).default('both'),
  enabled: z.boolean().default(true),
});
export type StreamCommand = z.infer<typeof streamCommandSchema>;

export const streamTimerSchema = z.object({
  name: z.string().trim().min(1).max(40),
  /** Werden der Reihe nach gesendet */
  messages: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
  intervalMin: z.number().int().min(1).max(240).default(15),
  /** Mindestens so viele Chat-Nachrichten seit dem letzten Mal (gegen Selbstgespräche im leeren Chat) */
  minLines: z.number().int().min(0).max(200).default(5),
  /** Nur senden, wenn der Stream läuft */
  onlyLive: z.boolean().default(true),
  target: z.enum(STREAM_TARGETS).default('both'),
  enabled: z.boolean().default(true),
});
export type StreamTimer = z.infer<typeof streamTimerSchema>;

/** Chat-Moderation (S4): was bei einem Verstoß passiert */
export const STREAM_MOD_ACTIONS = ['delete', 'timeout', 'ban'] as const;
export type StreamModAction = (typeof STREAM_MOD_ACTIONS)[number];
export const STREAM_MOD_ACTION_LABELS: Record<StreamModAction, string> = { delete: 'Nachricht löschen', timeout: 'Timeout', ban: 'Bannen' };
/** Ab dieser Stufe greift die Moderation nicht (Mods und du sind immer ausgenommen) */
export const STREAM_MOD_EXEMPT = ['everyone', 'sub', 'vip', 'mod'] as const;
export const STREAM_MOD_EXEMPT_LABELS: Record<(typeof STREAM_MOD_EXEMPT)[number], string> = {
  everyone: 'Niemand (alle werden geprüft)',
  sub: 'Subs, VIPs und Mods',
  vip: 'VIPs und Mods',
  mod: 'nur Mods',
};
export const STREAM_MOD_FILTERS = ['words', 'links', 'caps', 'symbols', 'repeat', 'length'] as const;
export type StreamModFilter = (typeof STREAM_MOD_FILTERS)[number];
export const STREAM_MOD_FILTER_LABELS: Record<StreamModFilter, string> = {
  words: 'Verbotene Wörter',
  links: 'Links',
  caps: 'GROSSBUCHSTABEN',
  symbols: 'Sonderzeichen',
  repeat: 'Wiederholungen (Spam)',
  length: 'Lange Nachrichten',
};

const modBase = (enabled: boolean, action: StreamModAction) => ({
  enabled: z.boolean().default(enabled),
  action: z.enum(STREAM_MOD_ACTIONS).default(action),
  /** Dauer bei „Timeout“ in Sekunden (Kick rechnet in Minuten, mindestens 1) */
  timeoutSec: z.number().int().min(1).max(1_209_600).default(60),
});

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .transform((d) => d.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
  .pipe(z.string().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/, 'keine gültige Domain'));

export const streamModerationSchema = z
  .object({
    enabled: z.boolean().default(false),
    exempt: z.enum(STREAM_MOD_EXEMPT).default('vip'),
    /** Erster Verstoß (in 10 Minuten): nur löschen und Hinweis, erst danach die eingestellte Strafe */
    warnFirst: z.boolean().default(true),
    /** Hinweis im Chat, {user} und {reason} werden ersetzt; leer = still */
    warnMessage: z.string().trim().max(300).default('@{user} ⚠️ {reason}'),
    /** So lange gilt !permit (Sekunden) */
    permitSec: z.number().int().min(10).max(600).default(60),
    words: z.object({ ...modBase(true, 'timeout'), list: z.array(z.string().trim().toLowerCase().min(1).max(50)).max(300).default([]) }).prefault({}),
    links: z.object({ ...modBase(true, 'delete'), allow: z.array(domain).max(100).default(['twitch.tv', 'kick.com', 'youtube.com', 'youtu.be']) }).prefault({}),
    caps: z.object({ ...modBase(true, 'delete'), minLength: z.number().int().min(5).max(200).default(15), percent: z.number().int().min(30).max(100).default(70) }).prefault({}),
    symbols: z.object({ ...modBase(false, 'delete'), minLength: z.number().int().min(5).max(200).default(15), percent: z.number().int().min(20).max(100).default(50) }).prefault({}),
    repeat: z.object({ ...modBase(true, 'delete'),
      /** Gleiches Zeichen so oft hintereinander, z. B. „aaaaaaaa…“ */
      chars: z.number().int().min(3).max(100).default(15),
      /** Gleiches Wort so oft in einer Nachricht */
      words: z.number().int().min(2).max(50).default(8),
    }).prefault({}),
    length: z.object({ ...modBase(false, 'delete'), max: z.number().int().min(20).max(500).default(300) }).prefault({}),
  })
  .prefault({});
export type StreamModeration = z.infer<typeof streamModerationSchema>;

/** Redis: letzte Eingriffe der Moderation (schreibt der Bot, zeigt das Dashboard) */
export const streamerModLogKey = (guildId: string) => `moin:streamer:modlog:${guildId}`;
export interface StreamModLogEntry {
  at: string;
  platform: StreamPlatformId;
  user: string;
  filter: StreamModFilter;
  action: StreamModAction | 'warn';
  text: string;
  error?: string;
}

/** S5: Treuepunkte wie bei BotRix (je Plattform getrennt) */
export const streamPointsSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Wie die Punkte im Chat heißen, z. B. „Kekse“ */
    name: z.string().trim().min(1).max(20).default('Punkte'),
    /** Pro Chat-Nachricht (höchstens einmal je Pause) */
    perMessage: z.number().int().min(0).max(1000).default(1),
    messageCooldownSec: z.number().int().min(0).max(3600).default(60),
    /** Fürs Dabeisein: alle, die in den letzten „activeMin“ Minuten geschrieben haben */
    perInterval: z.number().int().min(0).max(10_000).default(10),
    intervalMin: z.number().int().min(1).max(60).default(5),
    activeMin: z.number().int().min(1).max(120).default(15),
    onlyLive: z.boolean().default(true),
    /** Extra für Subs in Prozent (50 = anderthalbfach) */
    subBonusPercent: z.number().int().min(0).max(500).default(50),
    /** !give Name Anzahl: Punkte verschenken */
    give: z.boolean().default(true),
  })
  .prefault({});
export type StreamPoints = z.infer<typeof streamPointsSchema>;

const gameBase = () => ({
  enabled: z.boolean().default(true),
  min: z.number().int().min(1).max(1_000_000).default(10),
  max: z.number().int().min(1).max(10_000_000).default(10_000),
  /** Pause pro Person (Sekunden) */
  cooldownSec: z.number().int().min(0).max(3600).default(30),
});

/** S5: Chat-Spiele mit Punkten */
export const streamGamesSchema = z
  .object({
    /** !gamble 100 | all | 50%: Gewinn = Einsatz */
    gamble: z.object({ ...gameBase(), winChance: z.number().int().min(1).max(99).default(45) }).prefault({}),
    /** !slots 100: drei Walzen */
    slots: z.object(gameBase()).prefault({}),
    /** !duel @Name 100 → !accept / !deny */
    duel: z.object({ ...gameBase(), acceptSec: z.number().int().min(10).max(600).default(60) }).prefault({}),
  })
  .prefault({});
export type StreamGames = z.infer<typeof streamGamesSchema>;

/** Giveaway-Teilnahme: Stichwort im Chat */
export const streamGiveawayInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  keyword: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^\S{1,30}$/, 'ein Wort ohne Leerzeichen'),
  cost: z.number().int().min(0).max(1_000_000).default(0),
  permission: z.enum(STREAM_PERMISSIONS).default('everyone'),
  target: z.enum(STREAM_TARGETS).default('both'),
});
export type StreamGiveawayInput = z.infer<typeof streamGiveawayInputSchema>;
export interface StreamGiveawayWinner {
  platform: StreamPlatformId;
  userId: string;
  displayName: string;
  at: string;
}

/** S6: Ereignisse im Chat (Follows, Subs, Raids …) */
export const STREAM_EVENT_KINDS = ['follow', 'sub', 'resub', 'giftsub', 'cheer', 'raid', 'kicks'] as const;
export type StreamEventKind = (typeof STREAM_EVENT_KINDS)[number];
export const STREAM_EVENT_LABELS: Record<StreamEventKind, string> = {
  follow: 'Neuer Follower',
  sub: 'Neues Abo',
  resub: 'Abo verlängert',
  giftsub: 'Abos verschenkt',
  cheer: 'Bits (Twitch)',
  raid: 'Raid (Twitch)',
  kicks: 'Kicks (Kick)',
};
/** Auf welchen Plattformen es das Ereignis gibt */
export const STREAM_EVENT_PLATFORMS: Record<StreamEventKind, readonly StreamPlatformId[]> = {
  follow: ['twitch', 'kick'],
  sub: ['twitch', 'kick'],
  resub: ['twitch', 'kick'],
  giftsub: ['twitch', 'kick'],
  cheer: ['twitch'],
  raid: ['twitch'],
  kicks: ['kick'],
};

const eventBase = (message: string, points: number, min = 1) => ({
  enabled: z.boolean().default(true),
  message: z.string().trim().min(1).max(500).default(message),
  /** Punkte für die Person (nur wenn Punkte an sind); bei Geschenk-Abos je Abo */
  points: z.number().int().min(0).max(1_000_000).default(points),
  /** Ab wie vielen Bits/Zuschauern/Kicks/Abos (1 = immer) */
  min: z.number().int().min(1).max(1_000_000).default(min),
});

export const streamEventsSchema = z
  .object({
    enabled: z.boolean().default(false),
    follow: z.object(eventBase('💜 Danke fürs Folgen, {user}!', 0)).prefault({}),
    sub: z.object(eventBase('🎉 {user} hat abonniert – danke und willkommen!', 100)).prefault({}),
    resub: z.object(eventBase('🎉 {user} ist seit {months} Monaten dabei – danke!', 100)).prefault({}),
    giftsub: z.object(eventBase('🎁 {user} verschenkt {amount} Abo(s) – vielen Dank!', 50)).prefault({}),
    cheer: z.object(eventBase('💎 {user} schickt {amount} Bits – danke!', 0)).prefault({}),
    raid: z.object(eventBase('🚀 {user} raidet mit {amount} Leuten – herzlich willkommen!', 0)).prefault({}),
    kicks: z.object(eventBase('💚 {user} schickt {amount} Kicks – danke!', 0)).prefault({}),
  })
  .prefault({});
export type StreamEvents = z.infer<typeof streamEventsSchema>;

/** Ein Ereignis in gemeinsamer Form (Twitch und Kick) */
export interface StreamEvent {
  platform: StreamPlatformId;
  channelId: string;
  kind: StreamEventKind;
  /** Wer es ausgelöst hat (leer bei anonymen Geschenken) */
  userId: string;
  login: string;
  displayName: string;
  /** Bits, Zuschauer, Kicks, Anzahl Geschenk-Abos oder Monate (je nach Art) */
  amount: number;
  months: number;
  tier: string;
  recipient?: string;
}

/** Redis: letzte Ereignisse fürs Dashboard */
export const streamerEventLogKey = (guildId: string) => `moin:streamer:events:${guildId}`;
export interface StreamEventLogEntry {
  at: string;
  platform: StreamPlatformId;
  kind: StreamEventKind;
  user: string;
  amount: number;
  /** Was Julia geschrieben hat (leer = nichts) */
  reply: string;
  test?: boolean;
}

/** Platzhalter nur für Ereignisse */
export const STREAM_EVENT_PLACEHOLDERS: readonly { token: string; help: string }[] = [
  { token: '{user}', help: 'wer es ausgelöst hat' },
  { token: '{amount}', help: 'Bits, Raid-Zuschauer, Kicks oder Anzahl Geschenk-Abos' },
  { token: '{months}', help: 'Monate (bei Abos)' },
  { token: '{tier}', help: 'Abo-Stufe (1, 2, 3 oder Prime)' },
  { token: '{recipient}', help: 'wer ein einzelnes Abo geschenkt bekommt' },
];

/** Ereignis-Platzhalter ersetzen; der Rest läuft danach über fillStreamPlaceholders */
export function fillEventPlaceholders(template: string, e: Pick<StreamEvent, 'amount' | 'months' | 'tier' | 'recipient'>): string {
  const values: Record<string, string> = {
    amount: e.amount.toLocaleString('de-DE'),
    months: String(e.months),
    tier: e.tier,
    recipient: e.recipient ?? '',
  };
  // Matches: "{amount}", "{Months}" · Rejects: "{amountx}", "{count:a}" – https://regex101.com/?regex=%5C%7B(amount%7Cmonths%7Ctier%7Crecipient)%5C%7D&flags=gi
  return template.replace(/\{(amount|months|tier|recipient)\}/gi, (_m, key: string) => values[key.toLowerCase()] ?? '');
}

/** S7: Spotify (Konto des Streamers) – !song, Song-Wünsche, Steuerung im Chat */
export const SPOTIFY_SCOPES = ['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state'] as const;

export const streamSpotifySchema = z
  .object({
    enabled: z.boolean().default(false),
    /** !song: was läuft gerade */
    song: z
      .object({
        enabled: z.boolean().default(true),
        message: z.string().trim().min(1).max(300).default('🎵 Gerade läuft: {song} – {artist} {link}'),
      })
      .prefault({}),
    /** !sr Titel oder Spotify-Link: Wunsch in die Warteschlange (braucht Spotify Premium) */
    requests: z
      .object({
        enabled: z.boolean().default(true),
        permission: z.enum(STREAM_PERMISSIONS).default('everyone'),
        /** Kosten in Punkten (nur wenn Punkte an sind) */
        cost: z.number().int().min(0).max(1_000_000).default(0),
        cooldownSec: z.number().int().min(0).max(3600).default(60),
        /** Längere Songs werden abgelehnt */
        maxMinutes: z.number().int().min(1).max(60).default(10),
        /** Offene Wünsche pro Person */
        maxPerUser: z.number().int().min(1).max(20).default(3),
        blockExplicit: z.boolean().default(false),
        /** Gesperrt: Spotify-Links/IDs oder Wörter in Titel/Künstler */
        blocked: z.array(z.string().trim().min(1).max(100)).max(200).default([]),
      })
      .prefault({}),
    /** !skip, !pause, !play, !volume */
    control: z
      .object({
        enabled: z.boolean().default(true),
        permission: z.enum(STREAM_PERMISSIONS).default('mod'),
      })
      .prefault({}),
    /** Bei jedem neuen Song im Chat ansagen (nur wenn du live bist) */
    announce: z
      .object({
        enabled: z.boolean().default(false),
        message: z.string().trim().min(1).max(300).default('🎵 Jetzt läuft: {song} – {artist}'),
      })
      .prefault({}),
  })
  .prefault({});
export type StreamSpotify = z.infer<typeof streamSpotifySchema>;

/** Platzhalter für Spotify-Nachrichten */
export const SPOTIFY_PLACEHOLDERS: readonly { token: string; help: string }[] = [
  { token: '{song}', help: 'Titel' },
  { token: '{artist}', help: 'Künstler' },
  { token: '{link}', help: 'Spotify-Link' },
  { token: '{requester}', help: '„gewünscht von …“, wenn es ein Wunsch war' },
];

export interface SpotifyTrack {
  id: string;
  name: string;
  artists: string;
  url: string;
  durationMs: number;
  explicit: boolean;
}

/** Redis: Song-Wünsche fürs Dashboard (neueste zuerst) */
export const streamerSongRequestsKey = (guildId: string) => `moin:streamer:sr:${guildId}`;
export interface SongRequestLogEntry {
  at: string;
  platform: StreamPlatformId;
  user: string;
  track: string;
  url: string;
  /** added = in der Warteschlange, sonst der Grund für die Ablehnung */
  result: 'added' | 'rejected';
  reason?: string;
}

/** Spotify-Platzhalter ersetzen; der Rest läuft danach über fillStreamPlaceholders */
export function fillSpotifyPlaceholders(template: string, track: Pick<SpotifyTrack, 'name' | 'artists' | 'url'>, requester?: string): string {
  const values: Record<string, string> = {
    song: track.name,
    artist: track.artists,
    link: track.url,
    requester: requester ? `(gewünscht von ${requester})` : '',
  };
  // Matches: "{song}", "{Artist}" · Rejects: "{songs}", "{count:a}" – https://regex101.com/?regex=%5C%7B(song%7Cartist%7Clink%7Crequester)%5C%7D&flags=gi
  return template
    .replace(/\{(song|artist|link|requester)\}/gi, (_m, key: string) => values[key.toLowerCase()] ?? '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Anbindung an MoinBeats (eigene Musik-Webseite für Streamer): Musik-Befehle wie !sr, !song, !queue
 * gehen dorthin, MoinBeats antwortet, Julia schreibt die Antwort in den Chat. Der Schlüssel liegt verschlüsselt bei den Server-Schlüsseln.
 */
export const streamMoinBeatsSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Adresse von MoinBeats, z. B. http://192.168.1.60:3100 */
    url: z.string().trim().max(300).default(''),
  })
  .prefault({});

export type StreamMoinBeats = z.infer<typeof streamMoinBeatsSchema>;

/*
 * Adresse von MoinBeats (http/https, ohne Pfad-Schrägstrich am Ende).
 * Matches: "http://192.168.1.60:3100", "https://musik.example.de/"
 * Rejects: "ftp://x", "192.168.1.60:3100", "javascript:alert(1)"
 * https://regex101.com/?regex=%5Ehttps%3F%3A%5C%2F%5C%2F%5B%5E%5Cs%2F%3F%23%5D%2B(%3F%3A%5C%2F%5B%5E%5Cs%3F%23%5D*)%3F%24
 */
const MOINBEATS_URL = /^https?:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/;

/*
 * Schrägstriche am Ende.
 * Matches: "http://x/" (das "/"), "http://x//"
 * Rejects: "http://x"
 * https://regex101.com/?regex=%5C%2F%2B%24
 */
const TRAILING_SLASHES = /\/+$/;

/** Prüft und vereinheitlicht die MoinBeats-Adresse (null = ungültig) */
export function normalizeMoinBeatsUrl(raw: string): string | null {
  const url = raw.trim().replace(TRAILING_SLASHES, '');
  return MOINBEATS_URL.test(url) ? url : null;
}

export const streamerConfigSchema = z.object({
  /** Zeichen vor Befehlen im Chat, z. B. „!“ */
  prefix: z.string().trim().min(1).max(3).default('!'),
  platforms: z
    .object({
      twitch: z.boolean().default(true),
      kick: z.boolean().default(true),
    })
    .prefault({}),
  /** Eingebaute Befehle */
  builtins: z
    .object({
      ping: z.boolean().default(true),
      /** !befehle / !commands: Liste der eigenen Befehle */
      commandList: z.boolean().default(true),
      /** !quote, !addquote, !delquote */
      quotes: z.boolean().default(true),
      /** !addcom, !editcom, !delcom für Mods */
      chatEditing: z.boolean().default(true),
      /** !permit Name: darf kurz einen Link schicken (Mods) */
      permit: z.boolean().default(true),
    })
    .prefault({}),
  moderation: streamModerationSchema,
  points: streamPointsSchema,
  games: streamGamesSchema,
  events: streamEventsSchema,
  spotify: streamSpotifySchema,
  moinbeats: streamMoinBeatsSchema,
  commands: z.array(streamCommandSchema).max(300).default([]),
  timers: z.array(streamTimerSchema).max(30).default([]),
});

export type StreamerConfig = z.infer<typeof streamerConfigSchema>;

export function parseStreamerConfig(raw: unknown): StreamerConfig {
  const parsed = streamerConfigSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : streamerConfigSchema.parse({});
}

/** Eine Chat-Nachricht von Twitch oder Kick, auf ein gemeinsames Format gebracht */
export interface StreamChatMessage {
  platform: StreamPlatformId;
  /** Plattform-ID des Kanals, in dem geschrieben wurde */
  channelId: string;
  messageId: string;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  isBroadcaster: boolean;
  isMod: boolean;
  isVip: boolean;
  isSub: boolean;
  /** Twitch: Bits in dieser Nachricht (Cheer) */
  bits?: number;
}

/** „!befehl arg1 arg2“ → { name: 'befehl', args: [...] }; null, wenn es kein Befehl ist */
export function parseChatCommand(text: string, prefix: string): { name: string; args: string[] } | null {
  const trimmed = text.trim();
  if (!prefix || !trimmed.startsWith(prefix)) return null;
  const [name, ...args] = trimmed.slice(prefix.length).split(/\s+/).filter(Boolean);
  if (!name) return null;
  return { name: name.toLowerCase(), args };
}

/** Twitch-Abzeichen → Rechte */
export function twitchBadgeFlags(badges: readonly { set_id: string }[]): Pick<StreamChatMessage, 'isBroadcaster' | 'isMod' | 'isVip' | 'isSub'> {
  const ids = new Set(badges.map((b) => b.set_id));
  return {
    isBroadcaster: ids.has('broadcaster'),
    isMod: ids.has('moderator') || ids.has('broadcaster'),
    isVip: ids.has('vip'),
    isSub: ids.has('subscriber') || ids.has('founder'),
  };
}

/** Kick-Abzeichen → Rechte (Streamer erkennt man an der eigenen User-ID, Kick schickt dafür kein Abzeichen) */
export function kickBadgeFlags(badges: readonly { type: string }[], isBroadcaster: boolean): Pick<StreamChatMessage, 'isBroadcaster' | 'isMod' | 'isVip' | 'isSub'> {
  const types = new Set(badges.map((b) => b.type));
  return {
    isBroadcaster,
    isMod: isBroadcaster || types.has('moderator') || types.has('broadcaster'),
    isVip: types.has('vip') || types.has('og'),
    isSub: types.has('subscriber') || types.has('founder'),
  };
}

/** Kick erlaubt höchstens 500 Zeichen, Twitch 500 – längere Antworten werden gekürzt */
export function clampChatText(text: string, max = 500): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/** Darf diese Person einen Befehl mit dieser Stufe benutzen? */
export function hasStreamPermission(msg: Pick<StreamChatMessage, 'isBroadcaster' | 'isMod' | 'isVip' | 'isSub'>, needed: StreamPermission): boolean {
  switch (needed) {
    case 'everyone':
      return true;
    case 'sub':
      return msg.isSub || msg.isVip || msg.isMod || msg.isBroadcaster;
    case 'vip':
      return msg.isVip || msg.isMod || msg.isBroadcaster;
    case 'mod':
      return msg.isMod || msg.isBroadcaster;
    case 'broadcaster':
      return msg.isBroadcaster;
  }
}

export function targetMatches(target: StreamTarget, platform: StreamPlatformId): boolean {
  return target === 'both' || target === platform;
}

/** Befehl nach Name oder Alias suchen (nur eingeschaltete) */
export function findStreamCommand(commands: readonly StreamCommand[], name: string, platform: StreamPlatformId): StreamCommand | null {
  const n = name.toLowerCase();
  return commands.find((c) => c.enabled && targetMatches(c.target, platform) && (c.name === n || c.aliases.includes(n))) ?? null;
}

/** Eingebaute Befehlsnamen – eigene Befehle dürfen nicht so heißen */
export const STREAM_BUILTIN_NAMES = ['ping', 'befehle', 'commands', 'quote', 'zitat', 'addquote', 'delquote', 'addcom', 'editcom', 'delcom', 'permit', 'points', 'punkte', 'top', 'give', 'addpoints', 'gamble', 'slots', 'duel', 'accept', 'deny', 'giveaway', 'song', 'sr', 'queue', 'skip', 'pause', 'play', 'volume'] as const;

/** Platzhalter für die Hilfe im Dashboard (Syntax in geschweiften Klammern) */
export const STREAM_PLACEHOLDERS: readonly { token: string; help: string }[] = [
  { token: '{user}', help: 'Name der Person, die den Befehl schreibt' },
  { token: '{touser}', help: 'erstes Wort nach dem Befehl (ohne @), sonst die Person selbst' },
  { token: '{args}', help: 'alles nach dem Befehl' },
  { token: '{1} {2} …', help: 'einzelne Wörter nach dem Befehl' },
  { token: '{channel}', help: 'Name deines Kanals' },
  { token: '{platform}', help: 'Twitch oder Kick' },
  { token: '{title}', help: 'Stream-Titel' },
  { token: '{game}', help: 'Kategorie/Spiel' },
  { token: '{uptime}', help: 'wie lange du schon live bist' },
  { token: '{viewers}', help: 'Zuschauer gerade' },
  { token: '{points}', help: 'Punkte der Person (Punkte & Spiele)' },
  { token: '{random:1-100}', help: 'Zufallszahl im Bereich' },
  { token: '{pick:a|b|c}', help: 'zufällig eins davon' },
  { token: '{count:name}', help: 'Zähler „name“ um 1 erhöhen und anzeigen' },
  { token: '{getcount:name}', help: 'Zähler „name“ nur anzeigen' },
  { token: '{time}', help: 'Uhrzeit (Deutschland)' },
  { token: '{date}', help: 'Datum (Deutschland)' },
];

/** Dauer seit Start als „2 Std. 5 Min.“ */
export function formatUptime(startedAt: string | Date, now = Date.now()): string {
  const ms = Math.max(0, now - new Date(startedAt).getTime());
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} Min.`;
  return m ? `${h} Std. ${m} Min.` : `${h} Std.`;
}

export interface PlaceholderContext {
  user: string;
  args: string[];
  channel: string;
  platform: StreamPlatformId;
  now?: Date;
  random?: () => number;
}

/** Was nur mit Netzwerk/Datenbank geht – der Bot liefert es nach */
export interface PlaceholderResolvers {
  stream?: () => Promise<{ title: string; game: string; startedAt: string | null; viewers: number | null } | null>;
  count?: (name: string, increment: boolean) => Promise<number>;
  /** Punkte der Person, die schreibt */
  points?: () => Promise<number>;
}

const TOKEN = /\{([a-z]+|\d)(?::([^{}]*))?\}/gi;

/** Platzhalter füllen. Unbekannte bleiben stehen, damit Tippfehler auffallen. */
export async function fillStreamPlaceholders(template: string, ctx: PlaceholderContext, resolvers: PlaceholderResolvers = {}): Promise<string> {
  const rnd = ctx.random ?? Math.random;
  const now = ctx.now ?? new Date();
  // Einmal abfragen, auch wenn mehrere Platzhalter die Stream-Infos brauchen
  let streamInfo: ReturnType<NonNullable<PlaceholderResolvers['stream']>> | undefined;
  const stream = () => (streamInfo ??= resolvers.stream ? resolvers.stream().catch(() => null) : Promise.resolve(null));
  const parts: (string | (() => Promise<string>))[] = [];
  let last = 0;
  const matches = [...template.matchAll(TOKEN)];
  const replace = async (name: string, arg: string | undefined, raw: string): Promise<string> => {
    const key = name.toLowerCase();
    if (/^\d$/.test(key)) return ctx.args[Number(key) - 1] ?? '';
    switch (key) {
      case 'user':
        return ctx.user;
      case 'touser':
        return (ctx.args[0] ?? ctx.user).replace(/^@/, '');
      case 'args':
        return ctx.args.join(' ');
      case 'channel':
        return ctx.channel;
      case 'platform':
        return ctx.platform === 'twitch' ? 'Twitch' : 'Kick';
      case 'title':
        return (await stream())?.title ?? '';
      case 'game':
        return (await stream())?.game ?? '';
      case 'viewers': {
        const v = (await stream())?.viewers;
        return v === null || v === undefined ? '0' : String(v);
      }
      case 'uptime': {
        const s = await stream();
        return s?.startedAt ? formatUptime(s.startedAt, now.getTime()) : 'offline';
      }
      case 'random': {
        const m = /^(-?\d+)-(-?\d+)$/.exec(arg ?? '');
        const lo = m ? Number(m[1]) : 1;
        const hi = m ? Number(m[2]) : 100;
        const [a, b] = lo <= hi ? [lo, hi] : [hi, lo];
        return String(a + Math.floor(rnd() * (b - a + 1)));
      }
      case 'pick': {
        const options = (arg ?? '').split('|').map((x) => x.trim()).filter(Boolean);
        return options.length ? options[Math.floor(rnd() * options.length)]! : '';
      }
      case 'count':
      case 'getcount': {
        const counter = (arg ?? '').trim().toLowerCase();
        if (!counter || !resolvers.count) return '0';
        return String(await resolvers.count(counter, key === 'count'));
      }
      case 'points':
        return String(resolvers.points ? await resolvers.points().catch(() => 0) : 0);
      case 'time':
        return now.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
      case 'date':
        return now.toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
      default:
        return raw;
    }
  };
  for (const m of matches) {
    parts.push(template.slice(last, m.index));
    const [raw, name, arg] = [m[0], m[1]!, m[2]];
    parts.push(() => replace(name, arg, raw));
    last = m.index! + m[0].length;
  }
  parts.push(template.slice(last));
  // Nacheinander, damit {count:x} zweimal im selben Text auch zweimal zählt
  let out = '';
  for (const p of parts) out += typeof p === 'string' ? p : await p();
  return out;
}
