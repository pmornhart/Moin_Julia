import { describe, expect, it } from 'vitest';
import { clampChatText, kickBadgeFlags, parseChatCommand, parseStreamerConfig, twitchBadgeFlags } from './streamer.js';

describe('Streamer-Modus', () => {
  it('Standard-Einstellungen', () => {
    const c = parseStreamerConfig(undefined);
    expect(c.prefix).toBe('!');
    expect(c.platforms).toEqual({ twitch: true, kick: true });
    expect(c.builtins.ping).toBe(true);
    expect(parseStreamerConfig({ prefix: '' }).prefix).toBe('!');
  });
  it('erkennt Befehle', () => {
    expect(parseChatCommand('!Ping', '!')).toEqual({ name: 'ping', args: [] });
    expect(parseChatCommand('  !sr  Never Gonna  ', '!')).toEqual({ name: 'sr', args: ['Never', 'Gonna'] });
    expect(parseChatCommand('hallo !ping', '!')).toBeNull();
    expect(parseChatCommand('!', '!')).toBeNull();
    expect(parseChatCommand('?? hi', '??')).toEqual({ name: 'hi', args: [] });
  });
  it('Abzeichen', () => {
    expect(twitchBadgeFlags([{ set_id: 'broadcaster' }])).toEqual({ isBroadcaster: true, isMod: true, isVip: false, isSub: false });
    expect(twitchBadgeFlags([{ set_id: 'moderator' }, { set_id: 'subscriber' }])).toMatchObject({ isMod: true, isSub: true, isBroadcaster: false });
    expect(kickBadgeFlags([{ type: 'moderator' }], false)).toMatchObject({ isMod: true, isBroadcaster: false });
    expect(kickBadgeFlags([], true)).toMatchObject({ isMod: true, isBroadcaster: true });
  });
  it('kürzt lange Texte', () => {
    expect(clampChatText('a  b')).toBe('a b');
    expect(clampChatText('x'.repeat(600))).toHaveLength(500);
  });
});

import { fillStreamPlaceholders, findStreamCommand, formatUptime, hasStreamPermission, streamCommandSchema, STREAM_BUILTIN_NAMES } from './streamer.js';

describe('Streamer-Modus: Befehle', () => {
  const base = { isBroadcaster: false, isMod: false, isVip: false, isSub: false };
  it('Rechte steigen auf', () => {
    expect(hasStreamPermission(base, 'everyone')).toBe(true);
    expect(hasStreamPermission(base, 'sub')).toBe(false);
    expect(hasStreamPermission({ ...base, isVip: true }, 'sub')).toBe(true);
    expect(hasStreamPermission({ ...base, isMod: true }, 'vip')).toBe(true);
    expect(hasStreamPermission({ ...base, isMod: true }, 'broadcaster')).toBe(false);
    expect(hasStreamPermission({ ...base, isBroadcaster: true }, 'mod')).toBe(true);
  });
  it('findet Name und Alias, achtet auf Plattform und An/Aus', () => {
    const cmds = [
      streamCommandSchema.parse({ name: 'Discord', aliases: ['dc'], response: 'x' }),
      streamCommandSchema.parse({ name: 'kickonly', response: 'y', target: 'kick' }),
      streamCommandSchema.parse({ name: 'aus', response: 'z', enabled: false }),
    ];
    expect(findStreamCommand(cmds, 'DC', 'twitch')?.name).toBe('discord');
    expect(findStreamCommand(cmds, 'kickonly', 'twitch')).toBeNull();
    expect(findStreamCommand(cmds, 'kickonly', 'kick')?.name).toBe('kickonly');
    expect(findStreamCommand(cmds, 'aus', 'kick')).toBeNull();
    expect(() => streamCommandSchema.parse({ name: 'mit leer', response: 'x' })).toThrow();
    expect(streamCommandSchema.parse({ name: 'grüße', response: 'x' }).name).toBe('grüße');
  });
  it('Uptime', () => {
    const now = Date.parse('2026-12-06T20:00:00Z');
    expect(formatUptime('2026-12-06T19:55:00Z', now)).toBe('5 Min.');
    expect(formatUptime('2026-12-06T17:00:00Z', now)).toBe('3 Std.');
    expect(formatUptime('2026-12-06T17:48:00Z', now)).toBe('2 Std. 12 Min.');
  });
  it('Platzhalter', async () => {
    const ctx = { user: 'Max', args: ['@Lisa', 'zwei'], channel: 'Philip', platform: 'kick' as const, random: () => 0.5, now: new Date('2026-12-06T20:00:00Z') };
    let counter = 0;
    const out = await fillStreamPlaceholders('{user} grüßt {touser}: {args} | {2} | {3}| {platform} {channel} | {random:1-10} {pick:a|b|c} | {count:tode} {count:tode} {getcount:tode} | {time} {date} | {unbekannt}', ctx, {
      count: async (_n, inc) => (inc ? ++counter : counter),
    });
    expect(out).toBe('Max grüßt Lisa: @Lisa zwei | zwei | | Kick Philip | 6 b | 1 2 2 | 21:00 6.12.2026 | {unbekannt}');
  });
  it('Stream-Infos, offline', async () => {
    const ctx = { user: 'Max', args: [], channel: 'P', platform: 'twitch' as const, now: new Date('2026-12-06T20:00:00Z') };
    const calls: number[] = [];
    const live = await fillStreamPlaceholders('{title} – {game} – {uptime} – {viewers}', ctx, {
      stream: async () => {
        calls.push(1);
        return { title: 'Moin', game: 'Minecraft', startedAt: '2026-12-06T19:00:00Z', viewers: 12 };
      },
    });
    expect(live).toBe('Moin – Minecraft – 1 Std. – 12');
    expect(calls).toHaveLength(1);
    expect(await fillStreamPlaceholders('{uptime}', ctx, { stream: async () => null })).toBe('offline');
    expect(await fillStreamPlaceholders('{touser}', ctx)).toBe('Max');
  });
});

describe('Streamer-Moderation: Einstellungen', () => {
  it('Standard: aus, Links/Caps/Wiederholung/Wörter vorbereitet, Domains bereinigt', () => {
    const m = parseStreamerConfig({}).moderation;
    expect(m.enabled).toBe(false);
    expect([m.links.enabled, m.caps.enabled, m.repeat.enabled, m.words.enabled, m.symbols.enabled, m.length.enabled]).toEqual([true, true, true, true, false, false]);
    expect(m.words.action).toBe('timeout');
    const parsed = parseStreamerConfig({ moderation: { links: { allow: ['https://www.Discord.gg/abc', 'Twitter.com'] } } }).moderation.links.allow;
    expect(parsed).toEqual(['discord.gg', 'twitter.com']);
    expect(STREAM_BUILTIN_NAMES).toContain('permit');
  });
});

describe('Streamer-Punkte und Spiele: Einstellungen', () => {
  it('Standard: aus, Spiele an, Giveaway-Stichwort klein und ohne Leerzeichen', async () => {
    const { streamGiveawayInputSchema } = await import('./streamer.js');
    const c = parseStreamerConfig({});
    expect(c.points).toMatchObject({ enabled: false, name: 'Punkte', perMessage: 1, perInterval: 10, intervalMin: 5 });
    expect(c.games.gamble).toMatchObject({ enabled: true, winChance: 45, min: 10 });
    expect(c.games.duel.acceptSec).toBe(60);
    expect(streamGiveawayInputSchema.parse({ title: 'Key', keyword: '!JOIN' }).keyword).toBe('!join');
    expect(streamGiveawayInputSchema.safeParse({ title: 'Key', keyword: 'zwei worte' }).success).toBe(false);
    expect(STREAM_BUILTIN_NAMES).toEqual(expect.arrayContaining(['gamble', 'giveaway', 'top']));
  });
});

import { fillEventPlaceholders, STREAM_EVENT_KINDS, STREAM_EVENT_PLATFORMS } from './streamer.js';

describe('Streamer-Events: Einstellungen', () => {
  it('sind aus, aber jedes Ereignis hat eine Nachricht', () => {
    const { events } = parseStreamerConfig({});
    expect(events.enabled).toBe(false);
    expect(STREAM_EVENT_KINDS.every((k) => events[k].message.length > 0 && events[k].min >= 1)).toBe(true);
  });

  it('jedes Ereignis gibt es auf mindestens einer Plattform', () => {
    expect(STREAM_EVENT_KINDS.every((k) => STREAM_EVENT_PLATFORMS[k].length > 0)).toBe(true);
  });

  it('füllt nur die Ereignis-Platzhalter, der Rest bleibt', () => {
    const text = fillEventPlaceholders('{user}: {amount} · {Months} · {tier} · {recipient} · {uptime}', { amount: 1500, months: 3, tier: 'Prime', recipient: 'Bob' });
    expect(text).toBe('{user}: 1.500 · 3 · Prime · Bob · {uptime}');
  });
});

import { fillSpotifyPlaceholders } from './streamer.js';

describe('Streamer-Spotify: Einstellungen', () => {
  it('ist aus, Wünsche und Steuerung sind vorbereitet', () => {
    const { spotify } = parseStreamerConfig({});
    expect(spotify.enabled).toBe(false);
    expect(spotify.requests.permission).toBe('everyone');
    expect(spotify.control.permission).toBe('mod');
    expect(spotify.announce.enabled).toBe(false);
  });

  it('füllt Song-Platzhalter, ohne Wünschende bleibt kein Loch', () => {
    const t = { name: 'Song', artists: 'A, B', url: 'https://open.spotify.com/track/x' };
    expect(fillSpotifyPlaceholders('{song} – {artist} {requester} {link}', t)).toBe('Song – A, B https://open.spotify.com/track/x');
    expect(fillSpotifyPlaceholders('{Song} {requester}', t, 'Anna')).toBe('Song (gewünscht von Anna)');
  });
});
