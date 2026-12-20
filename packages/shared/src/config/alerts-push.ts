/**
 * Schnelle Social-Media-Meldungen per „Push“: Twitch (EventSub) und YouTube (WebSub) melden sich selbst
 * beim Dashboard, sobald etwas passiert – der Bot muss nicht erst bei der nächsten Abfrage darauf stoßen.
 * Hier nur reine Logik (ohne Netzwerk/Krypto), damit Bot und Dashboard sie teilen und testen können.
 */

/** Gemeinsames Geheimnis für die Signaturen (legt der Bot einmalig an, das Dashboard liest es) */
export const PUSH_SECRET_KEY = 'moin:alerts:push-secret';
/** Stand der Push-Abos (schreibt der Bot, zeigt das Dashboard) */
export const PUSH_STATUS_KEY = 'moin:alerts:push-status';

export interface PushStatus {
  at: string;
  callback: string | null;
  twitch: string;
  youtube: string;
}
/** Schon verarbeitete Twitch-Nachrichten (Twitch schickt bei Zweifel doppelt) */
export const pushSeenKey = (messageId: string) => `moin:alerts:push-seen:${messageId}`;
/** YouTube-Abo noch gültig (läuft vor dem Ablauf der Hub-Frist aus → wird erneuert) */
export const websubKey = (channelId: string) => `moin:alerts:websub:${channelId}`;

export const TWITCH_PUSH_PATH = '/api/push/twitch';
export const YOUTUBE_PUSH_PATH = '/api/push/youtube';
const DAY_SECONDS = 86_400;
const MINUTE_MS = 60_000;
const LEASE_DAYS = 5;
const RENEW_DAYS = 4;
const GRACE_MINUTES = 3;
const MAX_AGE_MINUTES = 10;
/** YouTube-Abo: 5 Tage beim Hub, nach 4 Tagen erneuern */
export const WEBSUB_LEASE_SECONDS = LEASE_DAYS * DAY_SECONDS;
export const WEBSUB_RENEW_SECONDS = RENEW_DAYS * DAY_SECONDS;
/** So lange nach einer Push-Meldung zählt „Twitch-API kennt den Stream noch nicht“ nicht als offline */
export const PUSH_GRACE_MS = GRACE_MINUTES * MINUTE_MS;
/** Twitch lehnt Nachrichten ab, die älter als 10 Minuten sind (Schutz vor Wiederholung) */
export const TWITCH_MAX_AGE_MS = MAX_AGE_MINUTES * MINUTE_MS;

/** Schrägstriche am Ende: passt auf "https://a.de//" (→ "https://a.de"), nicht auf "https://a.de/x" */
const TRAILING_SLASHES = /\/+$/;
/** Private/lokale IP-Adressen: passt auf "192.168.1.5", "10.0.0.2", "::1"; nicht auf "8.8.8.8" */
const PRIVATE_HOST = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$|\[?f[cd])/;
/** Kanal-ID im WebSub-XML: passt auf "<yt:channelId>UCabc…</yt:channelId>", nicht auf "<yt:videoId>…" */
const XML_CHANNEL = /<yt:channelId>(UC[\w-]{20,24})<\/yt:channelId>/;
/** Kanal-ID im Abo-Thema: passt auf "…videos.xml?channel_id=UCabc…", nicht auf "?user=abc" */
const TOPIC_CHANNEL = /[?&]channel_id=(UC[\w-]{20,24})/;

/**
 * Öffentliche Rückruf-Adresse – nur mit https und ohne lokale Adresse, sonst kann Twitch/YouTube nicht
 * anklopfen (dann bleibt es bei der normalen Abfrage).
 */
export function pushCallbackUrl(dashboardUrl: string | null | undefined, path: string): string | null {
  const raw = (dashboardUrl ?? '').trim().replace(TRAILING_SLASHES, '');
  if (!raw) return null;
  // https://host[:port][/pfad] – z. B. „https://bot.example.de/dash“ ja, „http://192.168.1.5:3000“ nein
  const m = raw.match(/^https:\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d+))?(\/[^?#]*)?$/i);
  if (!m) return null;
  const host = (m[1] ?? '').toLowerCase();
  const port = m[2];
  if (port && port !== '443') return null; // Twitch verlangt Port 443
  if (host === 'localhost' || !host.includes('.') || /\.(local|lan|home|internal)$/.test(host)) return null;
  // Private/lokale IPv4-Adressen erreicht Twitch/YouTube nicht
  if (PRIVATE_HOST.test(host)) return null;
  return `https://${host}${(m[3] ?? '').replace(TRAILING_SLASHES, '')}${path}`;
}

export interface TwitchOnline {
  login: string;
  userId: string;
  streamId: string;
  startedAt: string;
}

/** Twitch „stream.online“ aus dem Nachrichtentext lesen (nur echte Live-Streams, keine Wiederholungen) */
export function parseTwitchOnline(body: unknown): TwitchOnline | null {
  const b = body as { subscription?: { type?: string }; event?: { id?: string; broadcaster_user_login?: string; broadcaster_user_id?: string; type?: string; started_at?: string } };
  if (b?.subscription?.type !== 'stream.online') return null;
  const e = b.event;
  if (!e?.broadcaster_user_login || (e.type && e.type !== 'live')) return null;
  return { login: e.broadcaster_user_login.toLowerCase(), userId: e.broadcaster_user_id ?? '', streamId: e.id ?? '', startedAt: e.started_at ?? new Date().toISOString() };
}

/** Kanal-ID aus einer YouTube-WebSub-Meldung bzw. aus dem Thema (topic) eines Abos */
export function youtubePushChannel(xmlOrTopic: string): string | null {
  const fromXml = xmlOrTopic.match(XML_CHANNEL)?.[1];
  if (fromXml) return fromXml;
  return xmlOrTopic.match(TOPIC_CHANNEL)?.[1] ?? null;
}

export const youtubeTopic = (channelId: string) => `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;

/** Twitch: Zeitstempel frisch genug? */
export function twitchTimestampFresh(timestamp: string | null, now = Date.now()): boolean {
  const at = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(at) && Math.abs(now - at) <= TWITCH_MAX_AGE_MS;
}
