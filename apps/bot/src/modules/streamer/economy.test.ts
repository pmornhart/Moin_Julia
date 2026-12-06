import { describe, expect, it } from 'vitest';
import { parseStreamerConfig, fillStreamPlaceholders, type StreamChatMessage } from '@moin/shared';
import { activeViewers, handleEconomyCommand, handleGiveawayKeyword, intervalPoints, parseBet, spinSlots, type EconomyDeps, type GiveawayPort, type PointsStore } from './economy.js';

const msg = (text: string, over: Partial<StreamChatMessage> = {}): StreamChatMessage => ({
  platform: 'twitch',
  channelId: '1',
  messageId: 'm',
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

function memoryStore(initial: Record<string, number> = {}) {
  const rows = new Map<string, { userId: string; login: string; displayName: string; points: number }>();
  for (const [login, points] of Object.entries(initial)) rows.set(`u-${login}`, { userId: `u-${login}`, login, displayName: login[0]!.toUpperCase() + login.slice(1), points });
  const store: PointsStore = {
    balance: async (_p, id) => rows.get(id)?.points ?? 0,
    findByLogin: async (_p, login) => [...rows.values()].find((r) => r.login === login) ?? null,
    add: async (_p, v, delta) => {
      const r = rows.get(v.userId) ?? { ...v, points: 0 };
      r.points = Math.max(0, r.points + delta);
      rows.set(v.userId, r);
      return r.points;
    },
    trySpend: async (_p, id, amount) => {
      const r = rows.get(id);
      if (!r || r.points < amount) return false;
      r.points -= amount;
      return true;
    },
    top: async (_p, n) => [...rows.values()].filter((r) => r.points > 0).sort((a, b) => b.points - a.points).slice(0, n),
  };
  return { store, rows };
}

const cfg = (over: Record<string, unknown> = {}) => parseStreamerConfig({ points: { enabled: true }, ...over });
const deps = (store: PointsStore, over: Partial<EconomyDeps> = {}): EconomyDeps => ({ config: cfg(), points: store, duels: new Map(), cooldowns: new Map(), now: 1_000_000, random: () => 0.99, ...over });
const run = (text: string, d: EconomyDeps, over: Partial<StreamChatMessage> = {}) => {
  const m = msg(text, over);
  const [name, ...args] = text.slice(1).split(' ');
  return handleEconomyCommand(m, { name: name!, args }, d);
};

describe('Punkte', () => {
  it('Einsatz lesen', () => {
    expect(parseBet('100', 500)).toBe(100);
    expect(parseBet('all', 500)).toBe(500);
    expect(parseBet('alles', 500)).toBe(500);
    expect(parseBet('50%', 501)).toBe(250);
    expect(parseBet('abc', 500)).toBeNull();
    expect(parseBet(undefined, 500)).toBeNull();
  });
  it('!points, !punkte für andere, !top, aus = still, fremde Befehle = nicht zuständig', async () => {
    const { store } = memoryStore({ max: 120, lisa: 300 });
    const d = deps(store);
    expect(await run('!points', d, { userId: 'u-max' })).toBe('@Max du hast 120 Punkte.');
    expect(await run('!punkte @Lisa', d, { userId: 'u-max' })).toBe('Lisa hat 300 Punkte.');
    expect(await run('!top', d)).toBe('🏆 Top 2: 1. Lisa (300) · 2. Max (120)');
    expect(await run('!points', deps(store, { config: parseStreamerConfig({}) }))).toBeNull();
    expect(await run('!discord', d)).toBeUndefined();
  });
  it('!give und !addpoints (nur Mods)', async () => {
    const { store, rows } = memoryStore({ max: 100, lisa: 0 });
    const d = deps(store);
    expect(await run('!give lisa 30', d, { userId: 'u-max' })).toBe('🎁 Max schenkt Lisa 30 Punkte.');
    expect(rows.get('u-lisa')!.points).toBe(30);
    expect(await run('!give lisa 500', d, { userId: 'u-max' })).toContain('nicht');
    expect(await run('!addpoints lisa 70', d)).toBeNull();
    expect(await run('!addpoints lisa 70', d, { isMod: true })).toBe('✅ Lisa hat jetzt 100 Punkte.');
    expect(await run('!addpoints lisa -500', d, { isMod: true })).toBe('✅ Lisa hat jetzt 0 Punkte.');
  });
  it('Punkte fürs Dabeisein mit Sub-Bonus, nur aktive', () => {
    const p = cfg().points;
    expect(intervalPoints(p, false)).toBe(10);
    expect(intervalPoints(p, true)).toBe(15);
    const seen = new Map([
      ['a', { at: 1_000_000 }],
      ['b', { at: 1_000_000 - 20 * 60_000 }],
    ]);
    expect(activeViewers(seen, 15, 1_000_000)).toHaveLength(1);
  });
  it('Platzhalter {points}', async () => {
    expect(await fillStreamPlaceholders('Du hast {points}', { user: 'Max', args: [], channel: 'P', platform: 'twitch' }, { points: async () => 42 })).toBe('Du hast 42');
  });
});

describe('Spiele', () => {
  it('!gamble gewinnt bei hohem Wurf, verliert bei niedrigem, Pause, Limits', async () => {
    const { store, rows } = memoryStore({ max: 200 });
    const win = deps(store, { random: () => 0.99 });
    expect(await run('!gamble 100', win, { userId: 'u-max' })).toBe('🎲 Max würfelt 100 und gewinnt 100 Punkte! Jetzt: 300');
    expect(await run('!gamble 100', win, { userId: 'u-max' })).toBeNull(); // Pause
    const lose = deps(store, { random: () => 0 });
    expect(await run('!gamble all', lose, { userId: 'u-max' })).toBe('🎲 Max würfelt 1 und verliert 300 Punkte. Jetzt: 0');
    expect(rows.get('u-max')!.points).toBe(0);
    expect(await run('!gamble 5', deps(store), { userId: 'u-max' })).toContain('Mindesteinsatz');
    expect(await run('!gamble 50', deps(store), { userId: 'u-max' })).toContain('nur 0');
  });
  it('Slots: drei gleiche, zwei gleiche, nichts', async () => {
    expect(spinSlots(() => 0.99)).toEqual({ reels: ['7️⃣', '7️⃣', '7️⃣'], factor: 25 });
    const seq = [0, 0, 0.5];
    expect(spinSlots(() => seq.shift()!).factor).toBe(1.5);
    const seq2 = [0, 0.2, 0.5];
    expect(spinSlots(() => seq2.shift()!).factor).toBe(0);
    const { store } = memoryStore({ max: 100 });
    expect(await run('!slots 10', deps(store, { random: () => 0.99 }), { userId: 'u-max' })).toBe('🎰 [ 7️⃣ | 7️⃣ | 7️⃣ ] Max gewinnt 240 Punkte. Jetzt: 340');
  });
  it('Duell: fordern, annehmen, Gewinner bekommt beide Einsätze; ablehnen', async () => {
    const { store, rows } = memoryStore({ max: 100, lisa: 100 });
    const d = deps(store, { random: () => 0.1 });
    expect(await run('!duel @lisa 50', d, { userId: 'u-max' })).toContain('fordert Lisa zum Duell um 50 Punkte');
    expect(await run('!accept', d, { userId: 'u-lisa', login: 'lisa', displayName: 'Lisa' })).toBe('⚔️ Max besiegt Lisa und gewinnt 50 Punkte!');
    expect([rows.get('u-max')!.points, rows.get('u-lisa')!.points]).toEqual([150, 50]);
    expect(await run('!accept', d, { userId: 'u-lisa', login: 'lisa', displayName: 'Lisa' })).toBeNull();
    d.cooldowns.clear();
    await run('!duel lisa 10', d, { userId: 'u-max' });
    expect(await run('!deny', d, { userId: 'u-lisa', login: 'lisa', displayName: 'Lisa' })).toBe('🏳️ Lisa lehnt das Duell von Max ab.');
  });
});

describe('Giveaways', () => {
  function port(cost = 0) {
    const entries = new Set<string>();
    const g: GiveawayPort = {
      current: async () => ({ id: 'g1', title: 'Steam-Key', keyword: '!join', cost, permission: 'everyone', target: 'both' }),
      enter: async (_id, p, v) => (entries.has(`${p}:${v.userId}`) ? false : (entries.add(`${p}:${v.userId}`), true)),
      count: async () => entries.size,
    };
    return { g, entries };
  }
  it('Stichwort trägt ein, andere Nachrichten nicht; !giveaway zeigt Infos', async () => {
    const { store } = memoryStore({ max: 100 });
    const { g, entries } = port();
    const d = deps(store, { giveaway: g });
    expect(await handleGiveawayKeyword(msg('hallo'), d)).toBeUndefined();
    expect(await handleGiveawayKeyword(msg('!JOIN '), d)).toBeNull();
    expect(entries.size).toBe(1);
    expect(await run('!giveaway', d)).toBe('🎁 Giveaway: Steam-Key – mitmachen mit „!join“. Schon 1 dabei.');
  });
  it('mit Kosten: zieht Punkte ab, doppelt = Punkte zurück, zu wenig = Hinweis', async () => {
    const { store, rows } = memoryStore({ max: 100 });
    const { g } = port(40);
    const d = deps(store, { giveaway: g });
    await handleGiveawayKeyword(msg('!join', { userId: 'u-max' }), d);
    await handleGiveawayKeyword(msg('!join', { userId: 'u-max' }), d);
    expect(rows.get('u-max')!.points).toBe(60);
    expect(await handleGiveawayKeyword(msg('!join', { userId: 'u-neu', login: 'neu', displayName: 'Neu' }), d)).toBe('@Neu dafür brauchst du 40 Punkte.');
  });
});
