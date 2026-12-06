import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { loadGuildSecrets, verifyKickSignature } from '@moin/db';
import { STREAM_SCOPES, type StreamPlatformId, type StreamRoleId } from '@moin/shared';
import { appSettings, dashboardUrl } from './config';
import { db } from './db';

/**
 * Streamer-Modus (S2): Verbinden von Bot-Account und Kanal über OAuth bei Twitch bzw. Kick,
 * dazu die Prüfung der Kick-Webhook-Signatur. Zugangsdaten der App: die des Servers, sonst die der Instanz
 * (dieselben wie bei Social Media → Verbindungen).
 */

const TWITCH_ID = process.env.TWITCH_ID_URL ?? 'https://id.twitch.tv';
const TWITCH_API = process.env.TWITCH_API_URL ?? 'https://api.twitch.tv/helix';
const KICK_ID = process.env.KICK_ID_URL ?? 'https://id.kick.com';
const KICK_API = process.env.KICK_API_URL ?? 'https://api.kick.com/public/v1';

export interface AppCreds {
  clientId: string;
  secret: string;
  source: 'server' | 'instance';
}

export async function streamerCreds(guildId: string, platform: StreamPlatformId): Promise<AppCreds | null> {
  const own = await loadGuildSecrets(db(), guildId).catch(() => null);
  const ownId = platform === 'twitch' ? own?.twitchClientId : own?.kickClientId;
  const ownSecret = platform === 'twitch' ? own?.twitchClientSecret : own?.kickClientSecret;
  if (ownId && ownSecret) return { clientId: ownId, secret: ownSecret, source: 'server' };
  const s = await appSettings();
  const id = platform === 'twitch' ? s.twitchClientId : s.kickClientId;
  const secret = platform === 'twitch' ? s.twitchClientSecret : s.kickClientSecret;
  return id && secret ? { clientId: id, secret, source: 'instance' } : null;
}

export async function streamerCallbackUrl(): Promise<string> {
  return `${await dashboardUrl()}/api/streamer/callback`;
}

export async function kickWebhookUrl(): Promise<string> {
  return `${await dashboardUrl()}/api/streamer/kick`;
}

/** Was zwischen „Verbinden“ und der Rückkehr von Twitch/Kick in Redis liegt */
export interface OauthPending {
  guildId: string;
  platform: StreamPlatformId;
  role: StreamRoleId;
  userId: string;
  verifier: string;
}

export function newOauthState(): { state: string; verifier: string; challenge: string } {
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { state, verifier, challenge };
}

export function authorizeUrl(platform: StreamPlatformId, role: StreamRoleId, creds: AppCreds, redirectUri: string, state: string, challenge: string): string {
  const scope = STREAM_SCOPES[platform][role].join(' ');
  if (platform === 'twitch') {
    const q = new URLSearchParams({ client_id: creds.clientId, redirect_uri: redirectUri, response_type: 'code', scope, state, force_verify: 'true' });
    return `${TWITCH_ID}/oauth2/authorize?${q}`;
  }
  const q = new URLSearchParams({ client_id: creds.clientId, redirect_uri: redirectUri, response_type: 'code', scope, state, code_challenge: challenge, code_challenge_method: 'S256' });
  return `${KICK_ID}/oauth/authorize?${q}`;
}

export interface TokenResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export async function exchangeCode(platform: StreamPlatformId, code: string, verifier: string, creds: AppCreds, redirectUri: string, f: typeof fetch = fetch): Promise<TokenResult> {
  const body = new URLSearchParams({ client_id: creds.clientId, client_secret: creds.secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri });
  if (platform === 'kick') body.set('code_verifier', verifier);
  const url = platform === 'twitch' ? `${TWITCH_ID}/oauth2/token` : `${KICK_ID}/oauth/token`;
  const res = await f(url, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (!res.ok) throw new Error(`Anmeldung bei ${platform === 'twitch' ? 'Twitch' : 'Kick'} fehlgeschlagen (HTTP ${res.status}).`);
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string[] | string };
  const scopes = Array.isArray(data.scope) ? data.scope : (data.scope ?? '').split(' ').filter(Boolean);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
    scopes,
  };
}

export interface Identity {
  id: string;
  login: string;
  displayName: string;
}

export async function fetchIdentity(platform: StreamPlatformId, accessToken: string, creds: AppCreds, f: typeof fetch = fetch): Promise<Identity> {
  if (platform === 'twitch') {
    const res = await f(`${TWITCH_API}/users`, { headers: { 'client-id': creds.clientId, authorization: `Bearer ${accessToken}` } });
    if (!res.ok) throw new Error(`Twitch kennt den Account nicht (HTTP ${res.status}).`);
    const { data } = (await res.json()) as { data: { id: string; login: string; display_name: string }[] };
    const u = data[0];
    if (!u) throw new Error('Twitch hat keinen Account geliefert.');
    return { id: u.id, login: u.login, displayName: u.display_name };
  }
  const res = await f(`${KICK_API}/users`, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } });
  if (!res.ok) throw new Error(`Kick kennt den Account nicht (HTTP ${res.status}).`);
  const { data } = (await res.json()) as { data: { user_id: number | string; name: string }[] };
  const u = data[0];
  if (!u) throw new Error('Kick hat keinen Account geliefert.');
  return { id: String(u.user_id), login: u.name.toLowerCase(), displayName: u.name };
}

/** Token bei Twitch/Kick zurückziehen (beim Trennen). Fehler sind egal – gelöscht wird trotzdem. */
export async function revokeToken(platform: StreamPlatformId, token: string, creds: AppCreds, f: typeof fetch = fetch): Promise<void> {
  const url = platform === 'twitch' ? `${TWITCH_ID}/oauth2/revoke` : `${KICK_ID}/oauth/revoke`;
  const body = platform === 'twitch' ? new URLSearchParams({ client_id: creds.clientId, token }) : new URLSearchParams({ token, token_hint_type: 'access_token' });
  await f(url, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } }).catch(() => undefined);
}

// ── Kick-Webhooks ────────────────────────────────────────────────────────────

const keyCache = globalThis as unknown as { kickKey?: { pem: string; at: number } };

async function kickPublicKey(f: typeof fetch, fresh = false): Promise<string> {
  const cached = keyCache.kickKey;
  if (!fresh && cached && Date.now() - cached.at < 3_600_000) return cached.pem;
  const res = await f(`${KICK_API}/public-key`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Kick-Schlüssel nicht abrufbar (HTTP ${res.status})`);
  const { data } = (await res.json()) as { data: { public_key: string } };
  keyCache.kickKey = { pem: data.public_key, at: Date.now() };
  return data.public_key;
}

/** Mit zwischengespeichertem Schlüssel prüfen; schlägt es fehl, einmal mit frischem Schlüssel (Kick kann ihn wechseln) */
export async function checkKickWebhook(messageId: string, timestamp: string, body: string, signature: string, f: typeof fetch = fetch): Promise<boolean> {
  if (verifyKickSignature(await kickPublicKey(f), messageId, timestamp, body, signature)) return true;
  return verifyKickSignature(await kickPublicKey(f, true), messageId, timestamp, body, signature);
}
