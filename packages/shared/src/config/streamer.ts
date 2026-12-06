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

export const streamerConfigSchema = z.object({
  /** Zeichen vor Befehlen im Chat, z. B. „!“ */
  prefix: z.string().trim().min(1).max(3).default('!'),
  platforms: z
    .object({
      twitch: z.boolean().default(true),
      kick: z.boolean().default(true),
    })
    .prefault({}),
  /** Eingebaute Befehle (S2: !ping zum Testen) */
  builtins: z
    .object({
      ping: z.boolean().default(true),
    })
    .prefault({}),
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
