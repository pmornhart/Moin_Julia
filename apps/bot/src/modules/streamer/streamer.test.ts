import { describe, expect, it, vi } from 'vitest';
import { parseStreamerConfig } from '@moin/shared';
import { builtinReply, fromKick, fromTwitch, needsRefresh } from './logic.js';

vi.mock('@moin/db', () => ({ updateStreamTokens: vi.fn(async () => undefined), loadGuildSecrets: vi.fn(), loadSettings: vi.fn() }));
const { kickSend, twitchSend, withToken, StreamAuthError, kickEnsureSubscriptions } = await import('./api.js');

const account = (over: Record<string, unknown> = {}) =>
  ({
    id: 'a1',
    guildId: 'g',
    platform: 'twitch',
    role: 'bot',
    platformUserId: '42',
    login: 'moinjulia',
    displayName: 'MoinJulia',
    accessToken: 'alt',
    refreshToken: 'r1',
    expiresAt: new Date(Date.now() + 3_600_000),
    scopes: [],
    ...over,
  }) as never;
const creds = { clientId: 'cid', secret: 'sec' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Streamer-Modus: Nachrichten', () => {
  it('Twitch → gemeinsames Format', () => {
    const msg = fromTwitch({
      broadcaster_user_id: '1',
      chatter_user_id: '7',
      chatter_user_login: 'max',
      chatter_user_name: 'Max',
      message_id: 'm1',
      message: { text: '!ping' },
      badges: [{ set_id: 'moderator' }],
    });
    expect(msg).toMatchObject({ platform: 'twitch', channelId: '1', userId: '7', displayName: 'Max', text: '!ping', isMod: true, isBroadcaster: false });
  });
  it('Kick → gemeinsames Format, Streamer an der eigenen ID erkannt', () => {
    const body = { message_id: 'k1', broadcaster: { user_id: 5, username: 'Philip' }, sender: { user_id: 5, username: 'Philip', identity: null }, content: 'hi' };
    expect(fromKick(body)).toMatchObject({ platform: 'kick', channelId: '5', userId: '5', login: 'philip', isBroadcaster: true, isMod: true });
    expect(fromKick({ foo: 1 })).toBeNull();
    expect(fromKick(null)).toBeNull();
  });
  it('!ping antwortet nur, wenn an', () => {
    const msg = fromTwitch({ broadcaster_user_id: '1', chatter_user_id: '7', chatter_user_login: 'max', chatter_user_name: 'Max', message_id: 'm', message: { text: '!PING' } });
    expect(builtinReply(msg, parseStreamerConfig({}))).toBe('🏓 Pong, @Max!');
    expect(builtinReply(msg, parseStreamerConfig({ builtins: { ping: false } }))).toBeNull();
    expect(builtinReply({ ...msg, text: 'hallo' }, parseStreamerConfig({}))).toBeNull();
    expect(builtinReply(msg, parseStreamerConfig({ prefix: '?' }))).toBeNull();
  });
  it('Token-Erneuerung kurz vor Ablauf', () => {
    expect(needsRefresh(null)).toBe(false);
    expect(needsRefresh(new Date(Date.now() + 60_000))).toBe(true);
    expect(needsRefresh(new Date(Date.now() + 3_600_000))).toBe(false);
  });
});

describe('Streamer-Modus: Schnittstellen', () => {
  it('erneuert nach 401 einmal und wiederholt', async () => {
    const acc = account();
    const f = vi.fn(async (url: string | URL | Request) => (String(url).includes('oauth2/token') ? json(200, { access_token: 'neu', refresh_token: 'r2', expires_in: 3600 }) : json(200, {})));
    let calls = 0;
    const res = await withToken({} as never, acc, creds, async (token) => (++calls === 1 ? json(401, {}) : json(200, { token })), f as never);
    expect(await res.json()).toEqual({ token: 'neu' });
    expect((acc as { refreshToken: string }).refreshToken).toBe('r2');
  });
  it('ohne Refresh-Token → neu verbinden', async () => {
    await expect(withToken({} as never, account({ refreshToken: null }), creds, async () => json(401, {}), fetch)).rejects.toBeInstanceOf(StreamAuthError);
  });
  it('Twitch: verworfene Nachricht ist ein Fehler, Text wird gekürzt', async () => {
    const bodies: string[] = [];
    const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return json(200, { data: [{ message_id: 'x', is_sent: false, drop_reason: { message: 'automod' } }] });
    });
    await expect(twitchSend({} as never, account(), creds, '1', 'x'.repeat(800), undefined, f as never)).rejects.toThrow('automod');
    expect(JSON.parse(bodies[0]!)).toMatchObject({ broadcaster_id: '1', sender_id: '42' });
    expect(JSON.parse(bodies[0]!).message).toHaveLength(500);
  });
  it('Kick: sendet als Bot-Account in den Kanal (Zahl-ID)', async () => {
    let body: Record<string, unknown> = {};
    const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return json(200, { data: {} });
    });
    await kickSend({} as never, account({ platform: 'kick' }), creds, '99', 'Hallo', 'm1', f as never);
    expect(body).toEqual({ content: 'Hallo', type: 'user', broadcaster_user_id: 99, reply_to_message_id: 'm1' });
  });
  it('Kick: legt nur fehlende Webhook-Abos an', async () => {
    const posts: unknown[] = [];
    const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json(200, {});
      }
      return json(200, { data: [{ event: 'chat.message.sent' }] });
    });
    await kickEnsureSubscriptions({} as never, account({ platform: 'kick', role: 'broadcaster' }), creds, ['chat.message.sent'], f as never);
    expect(posts).toHaveLength(0);
    await kickEnsureSubscriptions({} as never, account({ platform: 'kick', role: 'broadcaster' }), creds, ['chat.message.sent', 'channel.followed'], f as never);
    expect(posts).toEqual([{ events: [{ name: 'channel.followed', version: 1 }], method: 'webhook' }]);
  });
});
