import { loadGuildSecrets, loadSettings, updateStreamTokens, type LoadedStreamAccount, type PrismaClient } from '@moin/db';
import { clampChatText, type StreamPlatformId } from '@moin/shared';
import { needsRefresh } from './logic.js';

/** Netzwerk-Aufrufe für Twitch (Helix/EventSub) und Kick (Public API) im Streamer-Modus */

type Fetch = typeof fetch;

const TWITCH_ID = process.env.TWITCH_ID_URL ?? 'https://id.twitch.tv';
const TWITCH_API = process.env.TWITCH_API_URL ?? 'https://api.twitch.tv/helix';
const KICK_ID = process.env.KICK_ID_URL ?? 'https://id.kick.com';
const KICK_API = process.env.KICK_API_URL ?? 'https://api.kick.com/public/v1';

export interface AppCreds {
  clientId: string;
  secret: string;
}

/** App-Zugangsdaten: die des Servers, sonst die der Instanz */
export async function appCreds(prisma: PrismaClient, guildId: string, platform: StreamPlatformId): Promise<AppCreds | null> {
  const own = await loadGuildSecrets(prisma, guildId).catch(() => null);
  const id = platform === 'twitch' ? own?.twitchClientId : own?.kickClientId;
  const secret = platform === 'twitch' ? own?.twitchClientSecret : own?.kickClientSecret;
  if (id && secret) return { clientId: id, secret };
  const s = await loadSettings(prisma);
  const iid = platform === 'twitch' ? s.twitchClientId : s.kickClientId;
  const isecret = platform === 'twitch' ? s.twitchClientSecret : s.kickClientSecret;
  return iid && isecret ? { clientId: iid, secret: isecret } : null;
}

export class StreamAuthError extends Error {}

/** Token erneuern und speichern. Wirft StreamAuthError, wenn die Verbindung neu hergestellt werden muss. */
export async function refreshAccount(prisma: PrismaClient, account: LoadedStreamAccount, creds: AppCreds, f: Fetch = fetch): Promise<void> {
  if (!account.refreshToken) throw new StreamAuthError('Anmeldung abgelaufen – bitte im Dashboard neu verbinden.');
  const body = new URLSearchParams({ client_id: creds.clientId, client_secret: creds.secret, grant_type: 'refresh_token', refresh_token: account.refreshToken });
  const url = account.platform === 'twitch' ? `${TWITCH_ID}/oauth2/token` : `${KICK_ID}/oauth/token`;
  const res = await f(url, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (res.status === 400 || res.status === 401) throw new StreamAuthError('Anmeldung ungültig – bitte im Dashboard neu verbinden.');
  if (!res.ok) throw new Error(`Token-Erneuerung fehlgeschlagen (HTTP ${res.status})`);
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string[] | string };
  account.accessToken = data.access_token;
  account.refreshToken = data.refresh_token ?? account.refreshToken;
  account.expiresAt = data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null;
  if (data.scope) account.scopes = Array.isArray(data.scope) ? data.scope : data.scope.split(' ').filter(Boolean);
  await updateStreamTokens(prisma, account.id, account);
}

/** Aufruf mit gültigem Token: erneuert vorher (läuft bald ab) bzw. einmal nach 401 */
export async function withToken(prisma: PrismaClient, account: LoadedStreamAccount, creds: AppCreds, call: (token: string) => Promise<Response>, f: Fetch = fetch): Promise<Response> {
  if (needsRefresh(account.expiresAt)) await refreshAccount(prisma, account, creds, f);
  let res = await call(account.accessToken);
  if (res.status === 401) {
    await refreshAccount(prisma, account, creds, f);
    res = await call(account.accessToken);
  }
  return res;
}

// ── Twitch ───────────────────────────────────────────────────────────────────

export async function twitchSubscribe(
  prisma: PrismaClient,
  bot: LoadedStreamAccount,
  creds: AppCreds,
  sessionId: string,
  type: string,
  version: string,
  condition: Record<string, string>,
  f: Fetch = fetch,
): Promise<void> {
  const res = await withToken(
    prisma,
    bot,
    creds,
    (token) =>
      f(`${TWITCH_API}/eventsub/subscriptions`, {
        method: 'POST',
        headers: { 'client-id': creds.clientId, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ type, version, condition, transport: { method: 'websocket', session_id: sessionId } }),
      }),
    f,
  );
  if (res.status === 409) return; // gibt es schon
  if (res.status === 403) throw new StreamAuthError('Twitch verweigert den Chat – ist dein Kanal mit „channel:bot“ verbunden?');
  if (!res.ok) throw new Error(`Twitch-Abo ${type} fehlgeschlagen (HTTP ${res.status})`);
}

export async function twitchSend(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, text: string, replyTo?: string, f: Fetch = fetch): Promise<void> {
  const body: Record<string, string> = { broadcaster_id: broadcasterId, sender_id: bot.platformUserId, message: clampChatText(text) };
  if (replyTo) body.reply_parent_message_id = replyTo;
  const res = await withToken(
    prisma,
    bot,
    creds,
    (token) => f(`${TWITCH_API}/chat/messages`, { method: 'POST', headers: { 'client-id': creds.clientId, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    f,
  );
  if (!res.ok) throw new Error(`Twitch nimmt die Nachricht nicht an (HTTP ${res.status})`);
  const { data } = (await res.json()) as { data: { is_sent: boolean; drop_reason?: { message?: string } | null }[] };
  if (data[0] && !data[0].is_sent) throw new Error(`Twitch hat die Nachricht verworfen: ${data[0].drop_reason?.message ?? 'unbekannt'}`);
}

// ── Kick ─────────────────────────────────────────────────────────────────────

export async function kickSend(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, text: string, replyTo?: string, f: Fetch = fetch): Promise<void> {
  const body: Record<string, unknown> = { content: clampChatText(text), type: 'user', broadcaster_user_id: Number(broadcasterId) };
  if (replyTo) body.reply_to_message_id = replyTo;
  const res = await withToken(
    prisma,
    bot,
    creds,
    (token) => f(`${KICK_API}/chat`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }),
    f,
  );
  if (!res.ok) throw new Error(`Kick nimmt die Nachricht nicht an (HTTP ${res.status})`);
}

/** Webhook-Abos des Streamers sicherstellen (fehlende werden angelegt) */
export async function kickEnsureSubscriptions(prisma: PrismaClient, broadcaster: LoadedStreamAccount, creds: AppCreds, events: string[], f: Fetch = fetch): Promise<void> {
  const headers = (token: string) => ({ authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' });
  const list = await withToken(prisma, broadcaster, creds, (token) => f(`${KICK_API}/events/subscriptions`, { headers: headers(token) }), f);
  if (!list.ok) throw new Error(`Kick-Abos nicht lesbar (HTTP ${list.status})`);
  const { data } = (await list.json()) as { data: { event: string; method?: string }[] | null };
  const have = new Set((data ?? []).map((s) => s.event));
  const missing = events.filter((e) => !have.has(e));
  if (!missing.length) return;
  const res = await withToken(
    prisma,
    broadcaster,
    creds,
    (token) => f(`${KICK_API}/events/subscriptions`, { method: 'POST', headers: headers(token), body: JSON.stringify({ events: missing.map((name) => ({ name, version: 1 })), method: 'webhook' }) }),
    f,
  );
  if (!res.ok) throw new Error(`Kick-Abo fehlgeschlagen (HTTP ${res.status})`);
}

export interface StreamInfo {
  title: string;
  game: string;
  startedAt: string | null;
  viewers: number | null;
}

/** Läuft der Stream gerade? (null = offline) – Twitch mit dem Token des Bots */
export async function twitchStreamInfo(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, f: Fetch = fetch): Promise<StreamInfo | null> {
  const res = await withToken(prisma, bot, creds, (token) => f(`${TWITCH_API}/streams?user_id=${encodeURIComponent(broadcasterId)}`, { headers: { 'client-id': creds.clientId, authorization: `Bearer ${token}` } }), f);
  if (!res.ok) throw new Error(`Twitch antwortet mit HTTP ${res.status}`);
  const { data } = (await res.json()) as { data: { title: string; game_name: string; started_at: string; viewer_count: number; type: string }[] };
  const s = data[0];
  if (!s || (s.type && s.type !== 'live')) return null;
  return { title: s.title, game: s.game_name, startedAt: s.started_at, viewers: s.viewer_count };
}

/** Kick: Kanal des Streamers (mit seinem Token) */
export async function kickStreamInfo(prisma: PrismaClient, broadcaster: LoadedStreamAccount, creds: AppCreds, f: Fetch = fetch): Promise<StreamInfo | null> {
  const res = await withToken(prisma, broadcaster, creds, (token) => f(`${KICK_API}/channels?broadcaster_user_id=${encodeURIComponent(broadcaster.platformUserId)}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }), f);
  if (!res.ok) throw new Error(`Kick antwortet mit HTTP ${res.status}`);
  const { data } = (await res.json()) as { data: { stream_title?: string; category?: { name?: string }; stream?: { is_live?: boolean; start_time?: string; viewer_count?: number } }[] };
  const c = data[0];
  if (!c?.stream?.is_live) return null;
  return { title: c.stream_title ?? '', game: c.category?.name ?? '', startedAt: c.stream.start_time ?? null, viewers: c.stream.viewer_count ?? null };
}

// ── Moderation (S4): der Bot-Account muss Mod im Kanal sein ────────────────────

const NOT_MOD = 'Der Bot-Account ist in deinem Kanal kein Mod.';
/** Kick rechnet Timeouts in Minuten (1 bis 7 Tage) */
const KICK_MAX_TIMEOUT_MIN = 10_080;

/** Twitch: einzelne Nachricht löschen */
export async function twitchDeleteMessage(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, messageId: string, f: Fetch = fetch): Promise<void> {
  const q = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: bot.platformUserId, message_id: messageId });
  const res = await withToken(prisma, bot, creds, (token) => f(`${TWITCH_API}/moderation/chat?${q}`, { method: 'DELETE', headers: { 'client-id': creds.clientId, authorization: `Bearer ${token}` } }), f);
  if (res.status === 403) throw new Error(NOT_MOD);
  if (!res.ok && res.status !== 404) throw new Error(`Twitch: Löschen fehlgeschlagen (HTTP ${res.status})`);
}

/** Twitch: Timeout (Sekunden) oder Bann (ohne Dauer) */
export async function twitchBan(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, userId: string, durationSec: number | null, reason: string, f: Fetch = fetch): Promise<void> {
  const q = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: bot.platformUserId });
  const data: Record<string, unknown> = { user_id: userId, reason: reason.slice(0, 500) };
  if (durationSec) data.duration = Math.min(1_209_600, Math.max(1, durationSec));
  const res = await withToken(
    prisma,
    bot,
    creds,
    (token) => f(`${TWITCH_API}/moderation/bans?${q}`, { method: 'POST', headers: { 'client-id': creds.clientId, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ data }) }),
    f,
  );
  if (res.status === 403) throw new Error(NOT_MOD);
  if (!res.ok) throw new Error(`Twitch: ${durationSec ? 'Timeout' : 'Bann'} fehlgeschlagen (HTTP ${res.status})`);
}

/** Kick: einzelne Nachricht löschen */
export async function kickDeleteMessage(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, messageId: string, f: Fetch = fetch): Promise<void> {
  const res = await withToken(prisma, bot, creds, (token) => f(`${KICK_API}/chat/${encodeURIComponent(messageId)}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }), f);
  if (res.status === 403) throw new Error(NOT_MOD);
  if (!res.ok && res.status !== 404) throw new Error(`Kick: Löschen fehlgeschlagen (HTTP ${res.status})`);
}

/** Kick: Timeout (wird auf ganze Minuten aufgerundet) oder Bann */
export async function kickBan(prisma: PrismaClient, bot: LoadedStreamAccount, creds: AppCreds, broadcasterId: string, userId: string, durationSec: number | null, reason: string, f: Fetch = fetch): Promise<void> {
  const body: Record<string, unknown> = { broadcaster_user_id: Number(broadcasterId), user_id: Number(userId), reason: reason.slice(0, 100) };
  if (durationSec) body.duration = Math.min(KICK_MAX_TIMEOUT_MIN, Math.max(1, Math.ceil(durationSec / 60)));
  const res = await withToken(
    prisma,
    bot,
    creds,
    (token) => f(`${KICK_API}/moderation/bans`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }),
    f,
  );
  if (res.status === 403) throw new Error(NOT_MOD);
  if (!res.ok) throw new Error(`Kick: ${durationSec ? 'Timeout' : 'Bann'} fehlgeschlagen (HTTP ${res.status})`);
}
