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
    })
    .prefault({}),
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
export const STREAM_BUILTIN_NAMES = ['ping', 'befehle', 'commands', 'quote', 'zitat', 'addquote', 'delquote', 'addcom', 'editcom', 'delcom'] as const;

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
