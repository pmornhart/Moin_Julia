import 'server-only';
import { loadGuildSecrets } from '@moin/db';
import { SPOTIFY_SCOPES } from '@moin/shared';
import { appSettings, dashboardUrl } from './config';
import { db } from './db';

/**
 * Streamer-Modus S7: Spotify-Konto des Streamers verbinden (Authorization Code mit PKCE).
 * Die App (Client-ID/Secret) legt der Streamer im Spotify-Entwickler-Bereich an – pro Server, sonst die der Instanz.
 */

const SPOTIFY_ACCOUNTS = process.env.SPOTIFY_ACCOUNTS_URL ?? 'https://accounts.spotify.com';
const SPOTIFY_API = process.env.SPOTIFY_API_URL ?? 'https://api.spotify.com/v1';
const MS_PER_SEC = 1000;

export interface SpotifyApp {
  clientId: string;
  secret: string;
  source: 'server' | 'instance';
}

export async function spotifyApp(guildId: string): Promise<SpotifyApp | null> {
  const own = await loadGuildSecrets(db(), guildId).catch(() => null);
  if (own?.spotifyClientId && own.spotifyClientSecret) return { clientId: own.spotifyClientId, secret: own.spotifyClientSecret, source: 'server' };
  const s = await appSettings();
  return s.spotifyClientId && s.spotifyClientSecret ? { clientId: s.spotifyClientId, secret: s.spotifyClientSecret, source: 'instance' } : null;
}

export async function spotifyCallbackUrl(): Promise<string> {
  return `${await dashboardUrl()}/api/streamer/spotify/callback`;
}

/** Redis-Schlüssel für einen laufenden Verbinden-Vorgang */
export const spotifyOauthKey = (state: string) => `moin:streamer:spotify-oauth:${state}`;

export interface SpotifyPending {
  guildId: string;
  userId: string;
  verifier: string;
}

export function spotifyAuthorizeUrl(app: SpotifyApp, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: app.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES.join(' '),
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    show_dialog: 'true',
  });
  return `${SPOTIFY_ACCOUNTS}/authorize?${q}`;
}

export async function spotifyExchange(app: SpotifyApp, code: string, verifier: string, redirectUri: string, f: typeof fetch = fetch) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
  const basic = Buffer.from(`${app.clientId}:${app.secret}`).toString('base64');
  const res = await f(`${SPOTIFY_ACCOUNTS}/api/token`, { method: 'POST', body, headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' } });
  if (!res.ok) throw new Error(`Anmeldung bei Spotify fehlgeschlagen (HTTP ${res.status}).`);
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * MS_PER_SEC) : null,
    scopes: (data.scope ?? '').split(' ').filter(Boolean),
  };
}

export async function spotifyMe(accessToken: string, f: typeof fetch = fetch): Promise<{ id: string; displayName: string; premium: boolean }> {
  const res = await f(`${SPOTIFY_API}/me`, { headers: { authorization: `Bearer ${accessToken}` } });
  // 403: Konto ist in der Spotify-App (Entwicklermodus) nicht als Nutzer eingetragen
  if (res.status === 403) throw new Error('Spotify lässt das Konto nicht zu – trag es in deiner Spotify-App unter „User Management“ ein.');
  if (!res.ok) throw new Error(`Spotify kennt das Konto nicht (HTTP ${res.status}).`);
  const me = (await res.json()) as { id: string; display_name?: string | null; product?: string };
  return { id: me.id, displayName: me.display_name || me.id, premium: me.product === 'premium' };
}
