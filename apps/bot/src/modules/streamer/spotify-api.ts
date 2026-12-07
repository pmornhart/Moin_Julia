import { loadGuildSecrets, loadSettings, updateStreamTokens, type LoadedStreamAccount, type PrismaClient, type StreamTokens } from '@moin/db';
import type { SpotifyTrack } from '@moin/shared';
import type { AppCreds } from './api.js';
import { needsRefresh } from './logic.js';

/** S7: Spotify Web API mit dem Konto des Streamers (Token wird bei Bedarf erneuert und gespeichert) */

type Fetch = typeof fetch;

const SPOTIFY_ACCOUNTS = process.env.SPOTIFY_ACCOUNTS_URL ?? 'https://accounts.spotify.com';
const SPOTIFY_API = process.env.SPOTIFY_API_URL ?? 'https://api.spotify.com/v1';
const MS_PER_SEC = 1000;
const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;
const QUEUE_PREVIEW = 3;

/** Fehler mit einem Text, den Julia so in den Chat schreiben kann */
export class SpotifyError extends Error {}

/** App-Zugangsdaten: die des Servers, sonst die der Instanz */
export async function spotifyCreds(prisma: PrismaClient, guildId: string): Promise<AppCreds | null> {
  const own = await loadGuildSecrets(prisma, guildId).catch(() => null);
  if (own?.spotifyClientId && own.spotifyClientSecret) return { clientId: own.spotifyClientId, secret: own.spotifyClientSecret };
  const s = await loadSettings(prisma);
  return s.spotifyClientId && s.spotifyClientSecret ? { clientId: s.spotifyClientId, secret: s.spotifyClientSecret } : null;
}

interface RawTrack {
  id: string;
  name: string;
  artists?: { name: string }[];
  external_urls?: { spotify?: string };
  duration_ms?: number;
  explicit?: boolean;
  type?: string;
}

export function toTrack(t: RawTrack): SpotifyTrack {
  return {
    id: t.id,
    name: t.name,
    artists: (t.artists ?? []).map((a) => a.name).join(', '),
    url: t.external_urls?.spotify ?? `https://open.spotify.com/track/${t.id}`,
    durationMs: t.duration_ms ?? 0,
    explicit: !!t.explicit,
  };
}

/** Was Julia mit Spotify machen kann – im Test durch eine Attrappe ersetzt */
export interface SpotifyPort {
  current(): Promise<{ track: SpotifyTrack; playing: boolean } | null>;
  search(query: string): Promise<SpotifyTrack | null>;
  track(id: string): Promise<SpotifyTrack | null>;
  queue(track: SpotifyTrack): Promise<void>;
  upcoming(): Promise<SpotifyTrack[]>;
  skip(): Promise<void>;
  pause(): Promise<void>;
  play(): Promise<void>;
  volume(percent: number): Promise<void>;
}

/** Neues Token holen und speichern; gibt die neuen Tokens zurück */
async function refresh(prisma: PrismaClient, accountId: string, current: StreamTokens, creds: AppCreds, f: Fetch): Promise<StreamTokens> {
  if (!current.refreshToken) throw new SpotifyError('Spotify-Anmeldung abgelaufen – bitte im Dashboard neu verbinden.');
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: current.refreshToken });
  const basic = Buffer.from(`${creds.clientId}:${creds.secret}`).toString('base64');
  const res = await f(`${SPOTIFY_ACCOUNTS}/api/token`, { method: 'POST', body, headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' } });
  if (res.status === HTTP_BAD_REQUEST || res.status === HTTP_UNAUTHORIZED) throw new SpotifyError('Spotify-Anmeldung ungültig – bitte im Dashboard neu verbinden.');
  if (!res.ok) throw new Error(`Spotify-Token-Erneuerung fehlgeschlagen (HTTP ${res.status})`);
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  const next: StreamTokens = {
    accessToken: data.access_token,
    // Spotify schickt nicht immer ein neues Refresh-Token
    refreshToken: data.refresh_token ?? current.refreshToken,
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * MS_PER_SEC) : null,
    scopes: data.scope ? data.scope.split(' ').filter(Boolean) : current.scopes,
  };
  await updateStreamTokens(prisma, accountId, next);
  return next;
}

/** Fehlercodes von Spotify in Chat-Sätze übersetzen */
function explain(status: number): SpotifyError {
  const texts: Record<number, string> = {
    [HTTP_FORBIDDEN]: 'Das geht nur mit Spotify Premium.',
    [HTTP_NOT_FOUND]: 'Spotify läuft gerade auf keinem Gerät – starte kurz einen Song.',
    [HTTP_TOO_MANY]: 'Spotify bremst gerade – gleich nochmal versuchen.',
  };
  return new SpotifyError(texts[status] ?? `Spotify antwortet mit Fehler ${status}.`);
}

export function spotifyPort(prisma: PrismaClient, account: LoadedStreamAccount, creds: AppCreds, f: Fetch = fetch): SpotifyPort {
  let tokens: StreamTokens = { accessToken: account.accessToken, refreshToken: account.refreshToken, expiresAt: account.expiresAt, scopes: account.scopes };
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    if (needsRefresh(tokens.expiresAt)) tokens = await refresh(prisma, account.id, tokens, creds, f);
    const go = () => f(`${SPOTIFY_API}${path}`, { ...init, headers: { authorization: `Bearer ${tokens.accessToken}`, 'content-type': 'application/json', ...init.headers } });
    const first = await go();
    if (first.status !== HTTP_UNAUTHORIZED) return first;
    tokens = await refresh(prisma, account.id, tokens, creds, f);
    return go();
  };
  const command = async (path: string, method: string): Promise<void> => {
    const res = await call(path, { method });
    if (!res.ok) throw explain(res.status);
  };
  return {
    async current() {
      const res = await call('/me/player/currently-playing');
      if (res.status === HTTP_NO_CONTENT) return null;
      if (!res.ok) throw explain(res.status);
      const data = (await res.json()) as { is_playing?: boolean; item?: RawTrack | null };
      if (!data.item || (data.item.type && data.item.type !== 'track')) return null;
      return { track: toTrack(data.item), playing: !!data.is_playing };
    },
    async search(query) {
      const q = new URLSearchParams({ q: query, type: 'track', limit: '1', market: 'from_token' });
      const res = await call(`/search?${q}`);
      if (!res.ok) throw explain(res.status);
      const data = (await res.json()) as { tracks?: { items?: RawTrack[] } };
      const first = data.tracks?.items?.[0];
      return first ? toTrack(first) : null;
    },
    async track(id) {
      const res = await call(`/tracks/${encodeURIComponent(id)}?market=from_token`);
      if (res.status === HTTP_NOT_FOUND || res.status === HTTP_BAD_REQUEST) return null;
      if (!res.ok) throw explain(res.status);
      return toTrack((await res.json()) as RawTrack);
    },
    queue: (track) => command(`/me/player/queue?uri=${encodeURIComponent(`spotify:track:${track.id}`)}`, 'POST'),
    async upcoming() {
      const res = await call('/me/player/queue');
      if (!res.ok) throw explain(res.status);
      const data = (await res.json()) as { queue?: RawTrack[] };
      return (data.queue ?? []).filter((t) => !t.type || t.type === 'track').slice(0, QUEUE_PREVIEW).map(toTrack);
    },
    skip: () => command('/me/player/next', 'POST'),
    pause: () => command('/me/player/pause', 'PUT'),
    play: () => command('/me/player/play', 'PUT'),
    volume: (percent) => command(`/me/player/volume?volume_percent=${percent}`, 'PUT'),
  };
}
