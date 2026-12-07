import { describe, expect, it } from 'vitest';
import { parseStreamerConfig, type SongRequestLogEntry, type SpotifyTrack, type StreamChatMessage } from '@moin/shared';
import type { PointsStore } from './economy.js';
import { blockedReason, handleSpotifyCommand, SongRequestBook, trackIdFrom, type SpotifyDeps } from './spotify.js';
import { SpotifyError, toTrack, type SpotifyPort } from './spotify-api.js';

const ID = '4cOdK2wGLETKBW3PvgPWqT';
const OTHER_ID = '7GhIk7Il098yCjg4BQjzvb';
const MINUTE = 60_000;
const SONG_MINUTES = 3;
const LONG_MINUTES = 12;
const SONG_MS = SONG_MINUTES * MINUTE;
const LONG_MS = LONG_MINUTES * MINUTE;
const COST = 50;
const RICH = 1000;
const POOR = 10;
const VOLUME = 40;
const TOO_LOUD = 140;
const T0 = 1_000_000;
/** Standard-Pause bei !sr ist 60 Sek. */
const COOLDOWN_MS = 61_000;
const AFTER_COOLDOWN = T0 + COOLDOWN_MS;
/** Wünsche verfallen nach 3 Std. */
const EXPIRED_MS = 240 * MINUTE;

const track = (over: Partial<SpotifyTrack> = {}): SpotifyTrack => ({ id: ID, name: 'Never Gonna Give You Up', artists: 'Rick Astley', url: `https://open.spotify.com/track/${ID}`, durationMs: SONG_MS, explicit: false, ...over });

function fakeSpotify(found: SpotifyTrack | null = track()): SpotifyPort & { queued: SpotifyTrack[]; calls: string[] } {
  const queued: SpotifyTrack[] = [];
  const calls: string[] = [];
  return {
    queued,
    calls,
    current: async () => ({ track: track(), playing: true }),
    search: async () => found,
    track: async (id) => (found && id === found.id ? found : null),
    queue: async (t) => void queued.push(t),
    upcoming: async () => [track(), track({ id: OTHER_ID, name: 'Zweiter', artists: 'B' })],
    skip: async () => void calls.push('skip'),
    pause: async () => void calls.push('pause'),
    play: async () => void calls.push('play'),
    volume: async (v) => void calls.push(`volume ${v}`),
  };
}

function memoryPoints(start: number): PointsStore & { balanceOf: () => number } {
  let balance = start;
  return {
    balanceOf: () => balance,
    balance: async () => balance,
    findByLogin: async () => null,
    add: async (_p, _v, delta) => (balance += delta),
    trySpend: async (_p, _u, amount) => {
      if (balance < amount) return false;
      balance -= amount;
      return true;
    },
    top: async () => [],
  };
}

const viewer: StreamChatMessage = { platform: 'twitch', channelId: '1', messageId: 'm', userId: '42', login: 'anna', displayName: 'Anna', text: '', isBroadcaster: false, isMod: false, isVip: false, isSub: false };
const mod: StreamChatMessage = { ...viewer, userId: '7', login: 'mod', displayName: 'Mod', isMod: true };

function deps(over: Partial<SpotifyDeps> & { raw?: object } = {}): SpotifyDeps {
  const { raw, ...rest } = over;
  return { config: parseStreamerConfig({ spotify: { enabled: true }, ...raw }), spotify: fakeSpotify(), book: new SongRequestBook(), cooldowns: new Map(), now: T0, ...rest };
}

const run = (msg: StreamChatMessage, line: string, d: SpotifyDeps) => {
  const [name = '', ...args] = line.split(' ');
  return handleSpotifyCommand(msg, { name, args }, d);
};

describe('trackIdFrom', () => {
  it('liest Links und URIs, aber keine Alben', () => {
    expect(trackIdFrom(`https://open.spotify.com/intl-de/track/${ID}?si=abc`)).toBe(ID);
    expect(trackIdFrom(`spotify:track:${ID}`)).toBe(ID);
    expect(trackIdFrom(`https://open.spotify.com/album/${ID}`)).toBeNull();
    expect(trackIdFrom('Never gonna give you up')).toBeNull();
  });
});

describe('Spotify-Befehle', () => {
  it('sind nicht zuständig, solange Spotify aus ist (eigene Befehle gehen vor)', async () => {
    expect(await run(viewer, 'song', deps({ raw: { spotify: { enabled: false } } }))).toBeUndefined();
    expect(await run(viewer, 'ping', deps())).toBeUndefined();
  });

  it('!song nennt Titel, Künstler und Wünschende', async () => {
    const d = deps();
    d.book.add(ID, { platform: 'twitch', userId: '42', displayName: 'Anna', at: T0 });
    expect(await run(viewer, 'song', d)).toBe(`🎵 Gerade läuft: Never Gonna Give You Up – Rick Astley https://open.spotify.com/track/${ID}`);
    const custom = deps({ raw: { spotify: { enabled: true, song: { message: '{song} {requester}' } } } });
    custom.book.add(ID, { platform: 'twitch', userId: '42', displayName: 'Anna', at: T0 });
    expect(await run(viewer, 'song', custom)).toBe('Never Gonna Give You Up (gewünscht von Anna)');
  });

  it('!sr per Suche und per Link, mit Pause', async () => {
    const sp = fakeSpotify();
    const log: SongRequestLogEntry[] = [];
    const d = deps({ spotify: sp, log: async (e) => void log.push(e) });
    expect(await run(viewer, 'sr rick astley', d)).toContain('ist in der Warteschlange');
    expect(sp.queued).toHaveLength(1);
    expect(log[0]?.result).toBe('added');
    // Matches: "noch 60 Sek." · Rejects: "noch Sek." – https://regex101.com/?regex=noch%20%5Cd%2B%20Sek%5C.
    expect(await run(viewer, `sr https://open.spotify.com/track/${ID}`, d)).toMatch(/noch \d+ Sek\./);
    expect(await run(viewer, `sr https://open.spotify.com/track/${ID}`, { ...d, now: AFTER_COOLDOWN })).toContain('schon gewünscht');
    expect(log.at(-1)?.result).toBe('rejected');
  });

  it('!sr lehnt zu lange, gesperrte und nicht gefundene Songs ab', async () => {
    expect(await run(viewer, 'sr x', deps({ spotify: fakeSpotify(track({ durationMs: LONG_MS })) }))).toContain('länger als 10 Min.');
    expect(await run(viewer, 'sr x', deps({ spotify: fakeSpotify(track({ explicit: true })), raw: { spotify: { enabled: true, requests: { blockExplicit: true } } } }))).toContain('Explicit');
    expect(await run(viewer, 'sr x', deps({ raw: { spotify: { enabled: true, requests: { blocked: ['astley'] } } } }))).toContain('gesperrt');
    expect(await run(viewer, 'sr x', deps({ spotify: fakeSpotify(null) }))).toContain('nichts gefunden');
    expect(await run(viewer, 'sr', deps())).toContain('So geht');
  });

  it('!sr kostet Punkte und gibt sie zurück, wenn Spotify ablehnt', async () => {
    const raw = { points: { enabled: true }, spotify: { enabled: true, requests: { cost: COST } } };
    expect(await run(viewer, 'sr x', deps({ raw, points: memoryPoints(POOR) }))).toContain(`kostet ${COST} Punkte`);
    const rich = memoryPoints(RICH);
    await run(viewer, 'sr x', deps({ raw, points: rich }));
    expect(rich.balanceOf()).toBe(RICH - COST);
    const broken = { ...fakeSpotify(), queue: async () => Promise.reject(new SpotifyError('Das geht nur mit Spotify Premium.')) };
    const refund = memoryPoints(RICH);
    expect(await run(viewer, 'sr x', deps({ raw, points: refund, spotify: broken }))).toBe('⚠️ Das geht nur mit Spotify Premium.');
    expect(refund.balanceOf()).toBe(RICH);
  });

  it('Grenze offener Wünsche pro Person (Mods ausgenommen)', async () => {
    const d = deps({ raw: { spotify: { enabled: true, requests: { maxPerUser: 1, cooldownSec: 0 } } } });
    d.book.add(OTHER_ID, { platform: 'twitch', userId: '42', displayName: 'Anna', at: T0 });
    expect(await run(viewer, 'sr x', d)).toContain('1 offene Wünsche');
    expect(await run(mod, 'sr x', d)).toContain('Warteschlange');
  });

  it('Steuerung nur für Mods, Lautstärke geprüft', async () => {
    const sp = fakeSpotify();
    const d = deps({ spotify: sp });
    expect(await run(viewer, 'skip', d)).toBeNull();
    expect(await run(mod, 'skip', d)).toBe('⏭️ Übersprungen.');
    expect(await run(mod, `volume ${VOLUME}`, d)).toBe(`🔊 Lautstärke ${VOLUME} %.`);
    expect(await run(mod, `volume ${TOO_LOUD}`, d)).toContain('0–100');
    expect(sp.calls).toEqual(['skip', `volume ${VOLUME}`]);
  });

  it('!queue zeigt die nächsten Songs; ohne Verbindung schweigt Julia', async () => {
    expect(await run(viewer, 'queue', deps())).toContain('2. Zweiter – B');
    expect(await run(viewer, 'song', deps({ spotify: null }))).toBeNull();
  });
});

describe('SongRequestBook', () => {
  it('merkt sich den gespielten Wunsch und vergisst alte', () => {
    const book = new SongRequestBook();
    book.add(ID, { platform: 'kick', userId: '1', displayName: 'K', at: T0 });
    expect(book.openFor('kick', '1', T0)).toBe(1);
    expect(book.nowPlaying(ID)?.displayName).toBe('K');
    expect(book.nowPlaying(ID)?.displayName).toBe('K');
    expect(book.size).toBe(0);
    book.add(OTHER_ID, { platform: 'kick', userId: '1', displayName: 'K', at: T0 });
    expect(book.has(OTHER_ID, T0 + EXPIRED_MS)).toBe(false);
  });
});

describe('Sperrliste und Track-Daten', () => {
  it('sperrt per Link, ID oder Wort', () => {
    expect(blockedReason(track(), [`https://open.spotify.com/track/${ID}`], false)).not.toBeNull();
    expect(blockedReason(track(), [ID], false)).not.toBeNull();
    expect(blockedReason(track(), ['RICK'], false)).not.toBeNull();
    expect(blockedReason(track(), ['metallica'], false)).toBeNull();
  });

  it('wandelt Spotify-Daten um', () => {
    expect(toTrack({ id: ID, name: 'A', artists: [{ name: 'X' }, { name: 'Y' }], duration_ms: SONG_MS })).toMatchObject({ artists: 'X, Y', url: `https://open.spotify.com/track/${ID}`, explicit: false });
  });
});
