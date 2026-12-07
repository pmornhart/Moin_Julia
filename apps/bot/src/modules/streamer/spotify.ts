import {
  clampChatText,
  fillSpotifyPlaceholders,
  hasStreamPermission,
  type SongRequestLogEntry,
  type SpotifyTrack,
  type StreamChatMessage,
  type StreamerConfig,
  type StreamPlatformId,
} from '@moin/shared';
import type { PointsStore } from './economy.js';
import { SpotifyError, type SpotifyPort } from './spotify-api.js';

/**
 * S7: Spotify im Chat (Vorbild BotRix) – !song, !sr (Song-Wünsche), !queue und für Mods !skip, !pause, !play, !volume.
 * Reine Logik: Spotify, Punkte und Verlauf werden eingesteckt.
 */

const MS_PER_SEC = 1000;
const MS_PER_MIN = 60_000;
/** Wünsche, die so lange nicht gespielt wurden, zählen nicht mehr als offen */
const REQUEST_TTL_HOURS = 3;
const MIN_PER_HOUR = 60;
const REQUEST_TTL_MS = REQUEST_TTL_HOURS * MIN_PER_HOUR * MS_PER_MIN;
const MAX_VOLUME = 100;

const SPOTIFY_COMMANDS = new Set(['song', 'sr', 'queue', 'skip', 'pause', 'play', 'volume']);

/**
 * Spotify-Track-ID aus Link oder URI.
 * Matches: "https://open.spotify.com/intl-de/track/4cOdK2wGLETKBW3PvgPWqT?si=x", "spotify:track:4cOdK2wGLETKBW3PvgPWqT"
 * Rejects: "https://open.spotify.com/album/4cOdK2wGLETKBW3PvgPWqT", "Never gonna give you up"
 * https://regex101.com/?regex=(%3F%3Aopen%5C.spotify%5C.com%2F(%3F%3A%5B%5Cw-%5D%2B%2F)%3Ftrack%2F%7Cspotify%3Atrack%3A)(%5BA-Za-z0-9%5D%7B22%7D)
 */
const TRACK_REF = /(?:open\.spotify\.com\/(?:[\w-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/;

export function trackIdFrom(text: string): string | null {
  return TRACK_REF.exec(text)?.[1] ?? null;
}

export interface PendingRequest {
  platform: StreamPlatformId;
  userId: string;
  displayName: string;
  at: number;
}

/** Offene Wünsche (Track-ID → wer) und der zuletzt gespielte Wunsch */
export class SongRequestBook {
  private readonly pending = new Map<string, PendingRequest>();
  private playing: { trackId: string; by: PendingRequest } | null = null;

  add(trackId: string, by: PendingRequest): void {
    this.pending.set(trackId, by);
  }

  has(trackId: string, now = Date.now()): boolean {
    this.prune(now);
    return this.pending.has(trackId);
  }

  openFor(platform: StreamPlatformId, userId: string, now = Date.now()): number {
    this.prune(now);
    return [...this.pending.values()].filter((r) => r.platform === platform && r.userId === userId).length;
  }

  get size(): number {
    return this.pending.size;
  }

  /** Neuer Song läuft: war er ein Wunsch, ist er jetzt erledigt */
  nowPlaying(trackId: string): PendingRequest | null {
    if (this.playing?.trackId === trackId) return this.playing.by;
    const by = this.pending.get(trackId) ?? null;
    this.pending.delete(trackId);
    this.playing = by ? { trackId, by } : null;
    return by;
  }

  private prune(now: number): void {
    [...this.pending].filter(([, r]) => now - r.at > REQUEST_TTL_MS).forEach(([id]) => this.pending.delete(id));
  }
}

export interface SpotifyDeps {
  config: StreamerConfig;
  /** null = kein Spotify verbunden */
  spotify: SpotifyPort | null;
  book: SongRequestBook;
  cooldowns: Map<string, number>;
  points?: PointsStore;
  log?: (entry: SongRequestLogEntry) => Promise<void>;
  now?: number;
}

/** Ist ein Song gesperrt? (ID/Link oder Wort in Titel/Künstler) */
export function blockedReason(track: SpotifyTrack, blocked: readonly string[], blockExplicit: boolean): string | null {
  if (blockExplicit && track.explicit) return 'Songs mit „Explicit“ sind hier aus.';
  const haystack = `${track.name} ${track.artists}`.toLowerCase();
  const hit = blocked.find((b) => trackIdFrom(b) === track.id || b === track.id || haystack.includes(b.toLowerCase()));
  return hit ? 'Dieser Song ist gesperrt.' : null;
}

const formatTrack = (t: SpotifyTrack) => `„${t.name}“ von ${t.artists}`;

/** undefined = nicht zuständig (andere Befehle/eigene Befehle dürfen weiter) */
export async function handleSpotifyCommand(msg: StreamChatMessage, cmd: { name: string; args: string[] }, deps: SpotifyDeps): Promise<string | null | undefined> {
  const sp = deps.config.spotify;
  if (!sp.enabled || !SPOTIFY_COMMANDS.has(cmd.name)) return undefined;
  if (!deps.spotify) return null;
  const handler = HANDLERS[cmd.name];
  if (!handler) return undefined;
  try {
    return await handler(msg, cmd.args, deps, deps.spotify);
  } catch (error) {
    if (error instanceof SpotifyError) return `⚠️ ${error.message}`;
    throw error;
  }
}

type Handler = (msg: StreamChatMessage, args: string[], deps: SpotifyDeps, spotify: SpotifyPort) => Promise<string | null | undefined>;

const canControl = (msg: StreamChatMessage, deps: SpotifyDeps) => deps.config.spotify.control.enabled && hasStreamPermission(msg, deps.config.spotify.control.permission);

const HANDLERS: Record<string, Handler> = {
  song: async (_msg, _args, deps, spotify) => {
    const sp = deps.config.spotify;
    if (!sp.song.enabled) return undefined;
    const now = await spotify.current();
    if (!now) return '🎵 Gerade läuft nichts.';
    const by = deps.book.nowPlaying(now.track.id);
    return clampChatText(fillSpotifyPlaceholders(sp.song.message, now.track, by?.displayName));
  },
  sr: (msg, args, deps, spotify) => songRequest(msg, args, deps, spotify),
  queue: async (_msg, _args, deps, spotify) => {
    if (!deps.config.spotify.requests.enabled) return undefined;
    const next = await spotify.upcoming();
    if (!next.length) return '🎵 Die Warteschlange ist leer.';
    return clampChatText(`🎵 Als Nächstes: ${next.map((t, i) => `${i + 1}. ${t.name} – ${t.artists}`).join(' · ')}`);
  },
  skip: async (msg, _args, deps, spotify) => {
    if (!canControl(msg, deps)) return null;
    await spotify.skip();
    return '⏭️ Übersprungen.';
  },
  pause: async (msg, _args, deps, spotify) => {
    if (!canControl(msg, deps)) return null;
    await spotify.pause();
    return '⏸️ Pause.';
  },
  play: async (msg, _args, deps, spotify) => {
    if (!canControl(msg, deps)) return null;
    await spotify.play();
    return '▶️ Weiter geht’s.';
  },
  volume: async (msg, args, deps, spotify) => {
    if (!canControl(msg, deps)) return null;
    const v = Number(args[0]?.replace('%', ''));
    if (!args[0] || !Number.isInteger(v) || v < 0 || v > MAX_VOLUME) return `So geht's: ${deps.config.prefix}volume 0–100`;
    await spotify.volume(v);
    return `🔊 Lautstärke ${v} %.`;
  },
};

async function songRequest(msg: StreamChatMessage, args: string[], deps: SpotifyDeps, spotify: SpotifyPort): Promise<string | null | undefined> {
  const r = deps.config.spotify.requests;
  if (!r.enabled) return undefined;
  const p = deps.config.prefix;
  const now = deps.now ?? Date.now();
  if (!hasStreamPermission(msg, r.permission)) return null;
  const query = args.join(' ').trim();
  if (!query) return `So geht's: ${p}sr Titel Künstler oder ein Spotify-Link`;
  const isMod = msg.isMod || msg.isBroadcaster;
  const cdKey = `sr:${msg.platform}:${msg.userId}`;
  const until = deps.cooldowns.get(cdKey) ?? 0;
  if (!isMod && until > now) return `@${msg.displayName} noch ${Math.ceil((until - now) / MS_PER_SEC)} Sek. bis zum nächsten Wunsch.`;

  const id = trackIdFrom(query);
  const track = id ? await spotify.track(id) : await spotify.search(query);
  if (!track) return `@${msg.displayName} dazu habe ich bei Spotify nichts gefunden.`;

  const reject = async (reason: string) => {
    await deps.log?.({ at: new Date(now).toISOString(), platform: msg.platform, user: msg.displayName, track: `${track.name} – ${track.artists}`, url: track.url, result: 'rejected', reason });
    return `@${msg.displayName} ${reason}`;
  };
  if (track.durationMs > r.maxMinutes * MS_PER_MIN) return reject(`Der Song ist länger als ${r.maxMinutes} Min.`);
  const blocked = blockedReason(track, r.blocked, r.blockExplicit);
  if (blocked) return reject(blocked);
  if (deps.book.has(track.id, now)) return reject(`${formatTrack(track)} ist schon gewünscht.`);
  if (!isMod && deps.book.openFor(msg.platform, msg.userId, now) >= r.maxPerUser) return reject(`Du hast schon ${r.maxPerUser} offene Wünsche.`);

  const cost = deps.config.points.enabled && deps.points && !isMod ? r.cost : 0;
  if (cost && !(await deps.points!.trySpend(msg.platform, msg.userId, cost))) return `@${msg.displayName} ein Wunsch kostet ${cost.toLocaleString('de-DE')} ${deps.config.points.name}.`;
  try {
    await spotify.queue(track);
  } catch (error) {
    if (cost) await deps.points!.add(msg.platform, { userId: msg.userId, login: msg.login, displayName: msg.displayName }, cost);
    throw error;
  }
  deps.book.add(track.id, { platform: msg.platform, userId: msg.userId, displayName: msg.displayName, at: now });
  if (r.cooldownSec) deps.cooldowns.set(cdKey, now + r.cooldownSec * MS_PER_SEC);
  await deps.log?.({ at: new Date(now).toISOString(), platform: msg.platform, user: msg.displayName, track: `${track.name} – ${track.artists}`, url: track.url, result: 'added' });
  return clampChatText(`✅ @${msg.displayName} ${formatTrack(track)} ist in der Warteschlange.`);
}
