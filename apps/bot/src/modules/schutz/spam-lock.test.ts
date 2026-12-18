import { describe, expect, it, vi } from 'vitest';
import type { BotContext, ModuleSetup } from '../../core/types.js';
import { schutzModule } from './index.js';
import { FloodDetector } from './logic.js';
import { OffenseTracker } from '../moderation/logic.js';

const ALERT = '100000000000000500';

/** Kleines Redis im Speicher – genug für die Spam-Sperre */
function memRedis() {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  return {
    kv,
    hashes,
    set: vi.fn(async (k: string, v: string, ...rest: unknown[]) => {
      if (rest.includes('NX') && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    }),
    get: vi.fn(async (k: string) => kv.get(k) ?? null),
    del: vi.fn(async (k: string) => Number(kv.delete(k) || hashes.delete(k))),
    exists: vi.fn(async (...keys: string[]) => keys.filter((k) => kv.has(k) || hashes.has(k)).length),
    hsetnx: vi.fn(async (k: string, f: string, v: string) => {
      const h = hashes.get(k) ?? new Map<string, string>();
      if (h.has(f)) return 0;
      h.set(f, v);
      hashes.set(k, h);
      return 1;
    }),
    hgetall: vi.fn(async (k: string) => Object.fromEntries(hashes.get(k) ?? [])),
    expire: vi.fn(async () => 1),
  };
}

function slowChannel(id: string, type: number, rate: number) {
  const c = { id, type, rateLimitPerUser: rate, setRateLimitPerUser: vi.fn(async (s: number) => void (c.rateLimitPerUser = s)) };
  return c;
}

function fakeGuild(id: string) {
  const alertChannel = { id: ALERT, type: 99, isTextBased: () => true, send: vi.fn(async () => ({})) };
  const general = slowChannel('100000000000000010', 0, 0);
  const memes = slowChannel('100000000000000011', 0, 30); // hatte schon 30 s – bleibt
  const voice = slowChannel('100000000000000012', 2, 0);
  const guild = {
    id,
    name: 'Moin',
    features: [] as string[],
    channels: { cache: new Map<string, unknown>([[ALERT, alertChannel], [general.id, general], [memes.id, memes], [voice.id, voice]]) },
    members: { me: { id: '100000000000000999', permissions: { has: () => true } } },
    disableInvites: vi.fn(async () => undefined),
  };
  return { guild, alertChannel, general, memes, voice };
}

function setup(config: unknown, guild: unknown) {
  const redis = memRedis();
  const bot = {
    modules: { config: async (_g: string, _m: string, parse: (r: unknown) => unknown) => parse(config), locale: async () => 'de' },
    redis,
    logger: { warn: vi.fn(), error: vi.fn() },
    client: { guilds: { cache: new Map([[(guild as { id: string }).id, guild]]) } },
  } as unknown as BotContext;
  const handlers = new Map<string, (...a: unknown[]) => Promise<void>>();
  schutzModule.setup!({ bot, on: (event: string, _g: unknown, h: (...a: unknown[]) => Promise<void>) => handlers.set(event, h) } as unknown as ModuleSetup);
  return { bot, handlers, redis };
}

function msg(guild: { id: string }, channelId: string, userId: string, mod = false) {
  return {
    guildId: guild.id,
    guild,
    channelId,
    channel: { isThread: () => false },
    author: { id: userId, bot: false },
    member: { permissions: { has: () => mod } },
    webhookId: null,
    inGuild: () => true,
  };
}

describe('FloodDetector', () => {
  const opts = { messages: 5, windowMs: 10_000, minUsers: 3 };

  it('löst erst bei genug Nachrichten von genug verschiedenen Leuten aus – und nur einmal', () => {
    const f = new FloodDetector();
    for (let i = 0; i < 4; i++) expect(f.hit('g', 'c', `u${i % 3}`, 1000 + i, opts)).toBeNull();
    expect(f.hit('g', 'c', 'u1', 1005, opts)).toEqual({ count: 5, users: 3 });
    expect(f.isLocked('g', 1006)).toBe(true);
    expect(f.hit('g', 'c', 'u2', 1007, opts)).toBeNull();
  });

  it('eine einzelne Person (normaler Spam) löst die Sperre nicht aus', () => {
    const f = new FloodDetector();
    for (let i = 0; i < 20; i++) expect(f.hit('g', 'c', 'u1', 1000 + i, opts)).toBeNull();
  });

  it('alte Nachrichten außerhalb des Fensters zählen nicht', () => {
    const f = new FloodDetector();
    for (let i = 0; i < 4; i++) f.hit('g', 'c', `u${i}`, i * 5000, opts);
    expect(f.hit('g', 'c', 'u9', 20_000, opts)).toBeNull();
  });
});

describe('OffenseTracker', () => {
  it('zählt Verstöße der letzten Stunde', () => {
    const o = new OffenseTracker();
    expect(o.add('g:u', 0)).toBe(1);
    expect(o.add('g:u', 1000)).toBe(2);
    // 0 ist nach einer Stunde raus, 1000 noch drin
    expect(o.add('g:u', 3_600_500)).toBe(2);
  });
});

describe('Spam-Sperre (Ablauf)', () => {
  it('Flut → Langsam-Modus überall, Einladungen pausiert, Alarm; Aufheben stellt alles wieder her', async () => {
    const { guild, alertChannel, general, memes, voice } = fakeGuild('100000000000000101');
    const config = { alertChannelId: ALERT, spamLock: { enabled: true, messages: 10, seconds: 10, minUsers: 3, slowmodeSeconds: 15 } };
    const { bot, handlers, redis } = setup(config, guild);
    for (let i = 0; i < 10; i++) await handlers.get('messageCreate')!(msg(guild, general.id, `10000000000000020${i % 4}`));

    expect(general.setRateLimitPerUser).toHaveBeenCalledWith(15, expect.any(String));
    expect(voice.setRateLimitPerUser).toHaveBeenCalledWith(15, expect.any(String));
    expect(memes.setRateLimitPerUser).not.toHaveBeenCalled();
    expect(guild.disableInvites).toHaveBeenCalledWith(true);
    expect(redis.kv.get('moin:schutz:lock-until:100000000000000101')).toBeTruthy();
    const alertMsg = alertChannel.send.mock.calls[0]![0] as unknown as { embeds: { title: string; description: string }[] };
    expect(alertMsg.embeds[0]!.title).toContain('Spam-Sperre');
    expect(alertMsg.embeds[0]!.description).toContain('10 Nachrichten');

    await schutzModule.onAction!(bot, guild.id, 'lockdown-off');
    expect(general.rateLimitPerUser).toBe(0);
    expect(voice.rateLimitPerUser).toBe(0);
    expect(memes.rateLimitPerUser).toBe(30);
    expect(guild.disableInvites).toHaveBeenLastCalledWith(false);
    expect(redis.kv.has('moin:schutz:lock-until:100000000000000101')).toBe(false);
  });

  it('Moderatoren und Sperre aus → nichts passiert', async () => {
    const { guild, general } = fakeGuild('100000000000000102');
    const { handlers } = setup({ spamLock: { enabled: true, messages: 10, minUsers: 2 } }, guild);
    for (let i = 0; i < 30; i++) await handlers.get('messageCreate')!(msg(guild, general.id, `10000000000000020${i % 4}`, true));
    expect(general.setRateLimitPerUser).not.toHaveBeenCalled();

    const off = fakeGuild('100000000000000103');
    const second = setup({ spamLock: { enabled: false } }, off.guild);
    for (let i = 0; i < 60; i++) await second.handlers.get('messageCreate')!(msg(off.guild, off.general.id, `10000000000000020${i % 5}`));
    expect(off.general.setRateLimitPerUser).not.toHaveBeenCalled();
  });

  it('Notfall-Knopf sperrt sofort – auch wenn die Automatik aus ist – und läuft während eines Raids weiter', async () => {
    const { guild, general } = fakeGuild('100000000000000104');
    const config = { spamLock: { enabled: false, pauseInvites: false } };
    const { bot, redis } = setup(config, guild);
    await schutzModule.onAction!(bot, guild.id, 'lockdown-on');
    expect(general.rateLimitPerUser).toBe(15);
    // Von Hand: Einladungen werden immer pausiert
    expect(guild.disableInvites).toHaveBeenCalledWith(true);
    // Raid läuft parallel → beim Aufheben der Sperre bleiben Einladungen pausiert
    redis.kv.set('moin:raid:100000000000000104', new Date(Date.now() + 60_000).toISOString());
    await schutzModule.onAction!(bot, guild.id, 'lockdown-off');
    expect(general.rateLimitPerUser).toBe(0);
    expect(guild.disableInvites).not.toHaveBeenCalledWith(false);
  });
});
