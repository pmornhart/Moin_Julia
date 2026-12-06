import { describe, expect, it, vi } from 'vitest';
import { parseStreamerConfig, type StreamChatMessage } from '@moin/shared';
import { handleChatCommand } from './commands.js';
import { checkChatMessage, decideAction, findLinkHosts, formatDuration, grantPermit, warnText, wordPattern } from './moderation.js';

vi.mock('@moin/db', () => ({ updateStreamTokens: vi.fn(async () => undefined), loadGuildSecrets: vi.fn(), loadSettings: vi.fn() }));
const { kickBan, kickDeleteMessage, twitchBan, twitchDeleteMessage } = await import('./api.js');

const msg = (text: string, over: Partial<StreamChatMessage> = {}): StreamChatMessage => ({
  platform: 'twitch',
  channelId: '1',
  messageId: 'm1',
  userId: 'u1',
  login: 'max',
  displayName: 'Max',
  text,
  isBroadcaster: false,
  isMod: false,
  isVip: false,
  isSub: false,
  ...over,
});
const mod = (over: Record<string, unknown> = {}) => parseStreamerConfig({ moderation: { enabled: true, ...over } }).moderation;
const NOW = 1_000_000;

describe('Streamer-Moderation: Filter', () => {
  it('aus = nichts passiert', () => {
    expect(checkChatMessage(msg('www.boese.de'), parseStreamerConfig({}).moderation, new Map(), NOW)).toBeNull();
  });
  it('Links erkennen, erlaubte Domains durchlassen, „z.B.“ ist kein Link', () => {
    expect(findLinkHosts('schau https://www.Seite.DE/x und discord.gg/abc')).toEqual(['seite.de', 'discord.gg']);
    expect(findLinkHosts('z.B. so, hallo.du, 1.5 Liter')).toEqual([]);
    expect(checkChatMessage(msg('komm auf discord.gg/abc'), mod(), new Map(), NOW)?.filter).toBe('links');
    expect(checkChatMessage(msg('clip: https://clips.twitch.tv/xyz'), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('www.twitch.tv/philip'), mod(), new Map(), NOW)).toBeNull();
  });
  it('!permit erlaubt genau einen Link, nur innerhalb der Zeit', () => {
    const permits = new Map<string, number>();
    grantPermit(permits, 'twitch', '@Max', 60, NOW);
    expect(checkChatMessage(msg('discord.gg/abc'), mod(), permits, NOW + 1000)).toBeNull();
    expect(checkChatMessage(msg('discord.gg/abc'), mod(), permits, NOW + 2000)?.filter).toBe('links');
    grantPermit(permits, 'twitch', 'max', 60, NOW);
    expect(checkChatMessage(msg('discord.gg/abc'), mod(), permits, NOW + 61_000)?.filter).toBe('links');
  });
  it('Mods, Streamer und Ausnahmen werden nicht geprüft', () => {
    expect(checkChatMessage(msg('discord.gg/x', { isMod: true }), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('discord.gg/x', { isBroadcaster: true }), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('discord.gg/x', { isVip: true }), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('discord.gg/x', { isSub: true }), mod(), new Map(), NOW)?.filter).toBe('links');
    expect(checkChatMessage(msg('discord.gg/x', { isVip: true }), mod({ exempt: 'everyone' }), new Map(), NOW)?.filter).toBe('links');
  });
  it('Wortfilter mit ganzen Wörtern und *', () => {
    expect(wordPattern('idiot*').test('Du Idioten!')).toBe(true);
    expect(wordPattern('idiot*').test('Kidioten')).toBe(false);
    expect(wordPattern('spast').test('spaste')).toBe(false);
    const m = mod({ words: { list: ['doof'] } });
    expect(checkChatMessage(msg('du bist DOOF'), m, new Map(), NOW)).toMatchObject({ filter: 'words' });
    expect(checkChatMessage(msg('doofus'), m, new Map(), NOW)).toBeNull();
  });
  it('Caps ab Mindestlänge und Anteil', () => {
    expect(checkChatMessage(msg('HALLO ICH BIN DER MAX'), mod(), new Map(), NOW)?.filter).toBe('caps');
    expect(checkChatMessage(msg('HALLO MAX'), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('Hallo ich bin der Max aus Hamburg'), mod(), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('!!!!!!!!!!!!!!!!!!!! OK'), mod({ repeat: { enabled: false } }), new Map(), NOW)).toBeNull();
  });
  it('Sonderzeichen (Emoji zählen nicht), Wiederholung, Länge', () => {
    const m = mod({ symbols: { enabled: true }, length: { enabled: true, max: 30 } });
    expect(checkChatMessage(msg('#+#+#+#+#+#+#+#+ hallo'), m, new Map(), NOW)?.filter).toBe('symbols');
    expect(checkChatMessage(msg('😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀 hey'), mod({ symbols: { enabled: true }, repeat: { enabled: false } }), new Map(), NOW)).toBeNull();
    expect(checkChatMessage(msg('heyyyyyyyyyyyyyyyyyyyyy'), m, new Map(), NOW)?.filter).toBe('repeat');
    expect(checkChatMessage(msg('lol lol lol lol lol lol lol lol'), m, new Map(), NOW)?.filter).toBe('repeat');
    expect(checkChatMessage(msg('das ist eine ziemlich lange nachricht hier'), m, new Map(), NOW)?.filter).toBe('length');
  });
});

describe('Streamer-Moderation: Strafen', () => {
  it('erster Verstoß nur Warnung, zweiter in 10 Min. die Strafe, danach wieder Warnung', () => {
    const m = mod();
    const strikes = new Map<string, number>();
    const v = { filter: 'words' as const, reason: 'x' };
    expect(decideAction(v, msg(''), m, strikes, NOW).action).toBe('warn');
    expect(decideAction(v, msg(''), m, strikes, NOW + 1000)).toMatchObject({ action: 'timeout', timeoutSec: 60 });
    expect(decideAction(v, msg(''), m, strikes, NOW + 1000 + 11 * 60_000).action).toBe('warn');
    expect(decideAction(v, msg(''), mod({ warnFirst: false }), new Map(), NOW).action).toBe('timeout');
    expect(decideAction({ filter: 'links', reason: 'x' }, msg(''), m, new Map(), NOW).action).toBe('delete');
  });
  it('Hinweistext', () => {
    const m = mod();
    expect(warnText(m, { filter: 'words', reason: 'Nicht nett.', action: 'timeout', timeoutSec: 600 }, 'Max')).toBe('@Max ⚠️ Nicht nett. (Timeout 10 Min.)');
    expect(warnText(mod({ warnMessage: '' }), { filter: 'words', reason: 'x', action: 'warn', timeoutSec: 1 }, 'Max')).toBe('');
    expect(formatDuration(30)).toBe('30 Sek.');
    expect(formatDuration(7200)).toBe('2 Std.');
    expect(formatDuration(172_800)).toBe('2 Tage');
  });
  it('!permit nur für Mods', async () => {
    const config = parseStreamerConfig({ moderation: { enabled: true } });
    const permits = new Map<string, number>();
    const base = { config, channelName: 'P', cooldowns: new Map(), permits, now: NOW, quotes: {} as never, editor: {} as never };
    expect(await handleChatCommand(msg('!permit @Lisa'), base)).toBeNull();
    expect(await handleChatCommand(msg('!permit @Lisa', { isMod: true }), base)).toBe('✅ @Lisa darf in den nächsten 60 Sek. einen Link schicken.');
    expect(permits.get('twitch:lisa')).toBe(NOW + 60_000);
  });
});

describe('Streamer-Moderation: Schnittstellen', () => {
  const account = { id: 'a', guildId: 'g', platform: 'twitch', role: 'bot', platformUserId: '42', login: 'b', displayName: 'B', accessToken: 't', refreshToken: 'r', expiresAt: new Date(Date.now() + 3_600_000), scopes: [] } as never;
  const creds = { clientId: 'cid', secret: 's' };
  it('Twitch: löschen und Timeout', async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    await twitchDeleteMessage({} as never, account, creds, '1', 'm1', f);
    expect(String(f.mock.calls[0]![0])).toContain('/moderation/chat?broadcaster_id=1&moderator_id=42&message_id=m1');
    const g = vi.fn(async () => new Response('{}', { status: 200 }));
    await twitchBan({} as never, account, creds, '1', 'u1', 600, 'Spam', g);
    const [, init] = g.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ data: { user_id: 'u1', reason: 'Spam', duration: 600 } });
    const h = vi.fn(async () => new Response('{}', { status: 403 }));
    await expect(twitchBan({} as never, account, creds, '1', 'u1', null, 'x', h)).rejects.toThrow('kein Mod');
  });
  it('Kick: Timeout in Minuten, Bann ohne Dauer, Löschen', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    await kickBan({} as never, account, creds, '5', '9', 90, 'Spam', f);
    await kickBan({} as never, account, creds, '5', '9', null, 'Spam', f);
    const bodies = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    expect(bodies[0]).toEqual({ broadcaster_user_id: 5, user_id: 9, reason: 'Spam', duration: 2 });
    expect(bodies[1]).toEqual({ broadcaster_user_id: 5, user_id: 9, reason: 'Spam' });
    const d = vi.fn(async () => new Response(null, { status: 204 }));
    await kickDeleteMessage({} as never, account, creds, 'abc', d);
    expect(String(d.mock.calls[0]![0])).toMatch(/\/chat\/abc$/);
    expect(((d.mock.calls[0] as unknown as [string, RequestInit])[1]).method).toBe('DELETE');
  });
});
