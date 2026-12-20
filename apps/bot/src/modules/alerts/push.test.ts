import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotContext } from '../../core/types.js';
import { alertsRound, handleAlertsPush } from './index.js';
import { forgetTokens } from './platforms.js';
import { ensurePushSubscriptions } from './push.js';

const GUILD = '100000000000000001';
const CHANNEL = '100000000000000022';

function world(feedData: Record<string, unknown>, platform = 'twitch', settings: { key: string; value: string }[] = []) {
  const row = { id: 'f1', guildId: GUILD, platform, channelKey: String(feedData.channelKey), data: { platform, discordChannelId: CHANNEL, ...feedData }, state: {} as unknown, lastError: null as string | null };
  const messages = new Map<string, { id: string; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; payload: unknown }>();
  const channel = {
    isSendable: () => true,
    isTextBased: () => true,
    send: vi.fn(async (payload: unknown) => {
      const msg = { id: `m${messages.size + 1}`, payload, edit: vi.fn(async () => msg), delete: vi.fn(async () => undefined) };
      messages.set(msg.id, msg);
      return msg;
    }),
    messages: { fetch: vi.fn(async (id: string) => messages.get(id) ?? null) },
  };
  const guild = { id: GUILD, roles: { cache: new Map() }, channels: { cache: new Map([[CHANNEL, channel]]) }, members: { fetch: vi.fn(async () => null) } };
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    mget: vi.fn(async (...keys: string[]) => keys.map((k) => store.get(k) ?? null)),
    set: vi.fn(async (k: string, v: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(k)) return null;
      store.set(k, v);
      return 'OK';
    }),
  };
  const bot = {
    prisma: {
      socialFeed: {
        findMany: vi.fn(async () => [row]),
        findUnique: vi.fn(async () => row),
        updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => (Object.assign(row, data), { count: 1 })),
      },
      appSetting: { findMany: vi.fn(async () => settings) },
      guildSecret: { findUnique: vi.fn(async () => null) },
    },
    redis,
    logger: { warn: vi.fn(), info: vi.fn() },
    client: { guilds: { cache: new Map([[GUILD, guild]]) } },
    modules: { locale: async () => 'de', isEnabled: async () => true },
  } as unknown as BotContext;
  return { bot, row, channel, messages, store };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Social Media: Sofort-Meldungen (Push)', () => {
  beforeEach(() => {
    forgetTokens();
    process.env.TWITCH_CLIENT_ID = 'test-client';
    process.env.TWITCH_CLIENT_SECRET = 'test-secret';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TWITCH_CLIENT_ID;
    delete process.env.TWITCH_CLIENT_SECRET;
    delete process.env.DASHBOARD_URL;
  });

  it('Twitch-Push: sofort posten, auch wenn die Stream-Liste den Stream noch nicht kennt – und nicht gleich wieder beenden', async () => {
    let listed = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/oauth2/token')) return json({ access_token: 'tok', expires_in: 3600 });
        if (u.includes('/streams')) return json({ data: listed ? [{ id: 's9', user_id: '42', user_login: 'moin', user_name: 'Moin', game_name: 'Minecraft', title: 'Bauen!', viewer_count: 3, started_at: new Date().toISOString(), thumbnail_url: 'https://t/{width}x{height}.jpg', type: 'live' }] : [] });
        if (u.includes('/channels')) return json({ data: [{ title: 'Bauen!', game_name: 'Minecraft', broadcaster_name: 'Moin' }] });
        if (u.includes('/users')) return json({ data: [] });
        return json({}, 404);
      }),
    );
    const w = world({ channelKey: 'moin', displayName: 'Moin' });
    await handleAlertsPush(w.bot, { type: 'alerts-push', platform: 'twitch', login: 'moin', userId: '42', streamId: 's9', startedAt: new Date().toISOString() });
    expect(w.channel.send).toHaveBeenCalledTimes(1);
    const sent = w.channel.send.mock.calls[0]?.[0] as { embeds: { data: { title?: string } }[] };
    expect(sent.embeds[0]?.data.title).toBe('Bauen!');
    expect(w.row.state).toMatchObject({ live: { streamId: 's9' } });

    // Zweimal Push (Twitch schickt manchmal doppelt) → keine zweite Meldung
    await handleAlertsPush(w.bot, { type: 'alerts-push', platform: 'twitch', login: 'moin', userId: '42', streamId: 's9', startedAt: new Date().toISOString() });
    // Abfragen, bei denen die Liste noch hinkt → nicht beenden
    await alertsRound(w.bot);
    await alertsRound(w.bot);
    await alertsRound(w.bot);
    expect(w.channel.send).toHaveBeenCalledTimes(1);
    expect(w.messages.get('m1')?.edit).not.toHaveBeenCalled();
    expect(w.row.state).toMatchObject({ live: { streamId: 's9' } });

    // Liste kennt ihn jetzt → gleicher Stream, keine neue Meldung
    listed = true;
    await alertsRound(w.bot);
    expect(w.channel.send).toHaveBeenCalledTimes(1);
  });

  it('YouTube-Push: neues Video aus der Meldung sofort posten (nur wenn der Feed schon bekannt ist)', async () => {
    const id = 'UCaaaaaaaaaaaaaaaaaaaaaa';
    const feedXml = `<feed><title>Kanal</title><entry><yt:videoId>old11111111</yt:videoId><title>Alt</title><published>${new Date().toISOString()}</published></entry></feed>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes('/feeds/videos.xml')) return new Response(feedXml);
        if (u.includes('/watch')) return new Response('<html>"isLiveNow":false</html>');
        if (u.includes('/shorts/')) return new Response(null, { status: 303 });
        return new Response('', { status: 404 });
      }),
    );
    const w = world({ channelKey: id, displayName: 'Kanal', notifyVideos: true }, 'youtube');
    const push = `<feed><title>YouTube video feed</title><entry><yt:videoId>new22222222</yt:videoId><yt:channelId>${id}</yt:channelId><title>Neu!</title><published>${new Date().toISOString()}</published><author><name>Kanal</name></author></entry></feed>`;
    // vor der ersten Abfrage: nichts posten (sonst käme eine Flut alter Videos)
    await handleAlertsPush(w.bot, { type: 'alerts-push', platform: 'youtube', channelId: id, xml: push });
    expect(w.channel.send).not.toHaveBeenCalled();
    await alertsRound(w.bot); // merkt sich die vorhandenen Videos
    await handleAlertsPush(w.bot, { type: 'alerts-push', platform: 'youtube', channelId: id, xml: push });
    expect(w.channel.send).toHaveBeenCalledTimes(1);
    expect(String((w.channel.send.mock.calls[0]?.[0] as { content: string }).content)).toContain('new22222222');
    // nochmal dieselbe Meldung → nicht doppelt
    await handleAlertsPush(w.bot, { type: 'alerts-push', platform: 'youtube', channelId: id, xml: push });
    expect(w.channel.send).toHaveBeenCalledTimes(1);
  });

  it('Abos: ohne öffentliche https-Adresse aus, mit Adresse bei Twitch und YouTube angelegt', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        calls.push(`${init?.method ?? 'GET'} ${u}`);
        if (u.includes('/oauth2/token')) return json({ access_token: 'tok', expires_in: 3600 });
        if (u.includes('/eventsub/subscriptions') && (init?.method ?? 'GET') === 'GET') return json({ data: [] });
        if (u.includes('/eventsub/subscriptions')) return json({ data: [{}] }, 202);
        if (u.includes('/users')) return json({ data: [{ id: '42' }] });
        if (u.includes('pubsubhubbub')) return new Response(null, { status: 202 });
        return json({}, 404);
      }),
    );
    const off = world({ channelKey: 'moin' });
    process.env.DASHBOARD_URL = 'http://192.168.1.5:3000';
    expect((await ensurePushSubscriptions(off.bot)).twitch).toMatch(/https/);
    expect(calls).toHaveLength(0);

    process.env.DASHBOARD_URL = 'https://bot.example.de';
    const on = world({ channelKey: 'moin' });
    const status = await ensurePushSubscriptions(on.bot);
    expect(status.twitch).toMatch(/aktiv \(1 Kanal\)/);
    expect(calls.some((c) => c.startsWith('POST') && c.includes('/eventsub/subscriptions'))).toBe(true);
    expect(on.store.get('moin:alerts:push-secret')).toMatch(/^[0-9a-f]{64}$/);
  });
});
