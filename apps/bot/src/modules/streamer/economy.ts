import { hasStreamPermission, targetMatches, type StreamChatMessage, type StreamerConfig, type StreamPermission, type StreamPlatformId, type StreamTarget } from '@moin/shared';

/**
 * Streamer-Modus S5: Punkte, Chat-Spiele und Giveaways wie bei BotRix. Reine Logik, Datenbank und Zufall
 * kommen von außen (testbar ohne Netzwerk).
 */

export interface ViewerRef {
  userId: string;
  login: string;
  displayName: string;
}

export interface PointsStore {
  balance(platform: StreamPlatformId, userId: string): Promise<number>;
  /** Person per Name suchen (ohne @, klein) */
  findByLogin(platform: StreamPlatformId, login: string): Promise<(ViewerRef & { points: number }) | null>;
  /** Punkte gutschreiben (auch negativ, nie unter 0); legt die Person an; gibt den neuen Stand zurück */
  add(platform: StreamPlatformId, viewer: ViewerRef, delta: number): Promise<number>;
  /** Abziehen nur, wenn genug da ist (in einem Schritt) */
  trySpend(platform: StreamPlatformId, userId: string, amount: number): Promise<boolean>;
  top(platform: StreamPlatformId, limit: number): Promise<{ displayName: string; points: number }[]>;
}

export interface OpenGiveaway {
  id: string;
  title: string;
  keyword: string;
  cost: number;
  permission: StreamPermission;
  target: StreamTarget;
}

export interface GiveawayPort {
  current(): Promise<OpenGiveaway | null>;
  /** false = schon dabei */
  enter(giveawayId: string, platform: StreamPlatformId, viewer: ViewerRef): Promise<boolean>;
  count(giveawayId: string): Promise<number>;
}

export interface PendingDuel {
  challenger: ViewerRef;
  amount: number;
  expiresAt: number;
}

export interface EconomyDeps {
  config: StreamerConfig;
  points: PointsStore;
  giveaway?: GiveawayPort;
  /** „plattform:login des Herausgeforderten“ → offenes Duell */
  duels: Map<string, PendingDuel>;
  /** Spiel-Pausen: „spiel:plattform:userId“ → bis wann */
  cooldowns: Map<string, number>;
  now?: number;
  random?: () => number;
}

const MS_PER_SEC = 1000;
const PERCENT = 100;
const SEC_PER_MIN = 60;
/** Duell: Gewinner bekommt beide Einsätze, Münzwurf 50:50 */
const DUEL_POT = 2;
const COIN = 0.5;
const TOP_LIMIT = 5;
const DICE_SIDES = 100;
const SLOT_REELS = 3;
const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'] as const;
/** Auszahlung (Vielfaches des Einsatzes) bei drei gleichen; zwei gleiche = 1,5-fach */
const PAY_FRUIT = 5;
const PAY_GRAPE = 8;
const PAY_BELL = 10;
const PAY_DIAMOND = 20;
const PAY_SEVEN = 25;
const SLOT_TRIPLE: Record<(typeof SLOT_SYMBOLS)[number], number> = { '🍒': PAY_FRUIT, '🍋': PAY_FRUIT, '🍇': PAY_GRAPE, '🔔': PAY_BELL, '💎': PAY_DIAMOND, '7️⃣': PAY_SEVEN };
const SLOT_PAIR_NUM = 3;
const SLOT_PAIR_DEN = 2;
/** Führendes @ am Namen. Matches: "@max". Rejects: "max". https://regex101.com/?regex=%5E%40&testString=%40max%0Amax */
const AT_PREFIX = /^@/;
/** Prozentangabe als Einsatz. Matches: "50%". Rejects: "50", "%". https://regex101.com/?regex=%5E(%5Cd%7B1%2C3%7D)%25%24&testString=50%25%0A50 */
const PERCENT_BET = /^(\d{1,3})%$/;
/** Ganze Zahl. Matches: "250". Rejects: "2.5", "abc". https://regex101.com/?regex=%5E%5Cd%2B%24&testString=250%0A2.5 */
const WHOLE_NUMBER = /^\d+$/;

const fmt = (n: number) => n.toLocaleString('de-DE');
const cleanLogin = (s: string | undefined) => (s ?? '').replace(AT_PREFIX, '').toLowerCase();
const viewerOf = (msg: StreamChatMessage): ViewerRef => ({ userId: msg.userId, login: msg.login, displayName: msg.displayName });

/** Einsatz lesen: Zahl, „all“/„alles“ oder „50%“; null = ungültig */
export function parseBet(arg: string | undefined, balance: number): number | null {
  const a = (arg ?? '').toLowerCase();
  if (a === 'all' || a === 'alles') return balance;
  const pct = PERCENT_BET.exec(a);
  if (pct) return Math.floor((balance * Math.min(PERCENT, Number(pct[1]))) / PERCENT);
  return WHOLE_NUMBER.test(a) ? Number(a) : null;
}

/** Slots drehen: Walzen und Gewinn-Faktor (0 = verloren) */
export function spinSlots(random: () => number): { reels: string[]; factor: number } {
  const reels = Array.from({ length: SLOT_REELS }, () => SLOT_SYMBOLS[Math.floor(random() * SLOT_SYMBOLS.length)]!);
  const counts = reels.reduce((m, r) => m.set(r, (m.get(r) ?? 0) + 1), new Map<(typeof SLOT_SYMBOLS)[number], number>());
  const [best, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  if (n === SLOT_REELS) return { reels, factor: SLOT_TRIPLE[best] };
  return { reels, factor: n === SLOT_REELS - 1 ? SLOT_PAIR_NUM / SLOT_PAIR_DEN : 0 };
}

const ECONOMY_COMMANDS = new Set(['points', 'punkte', 'top', 'give', 'addpoints', 'gamble', 'slots', 'duel', 'accept', 'deny', 'giveaway']);

/**
 * Befehle rund um Punkte, Spiele und Giveaways. undefined = nicht zuständig (weiter mit anderen Befehlen),
 * null = zuständig, aber still bleiben.
 */
export async function handleEconomyCommand(msg: StreamChatMessage, cmd: { name: string; args: string[] }, deps: EconomyDeps): Promise<string | null | undefined> {
  if (!ECONOMY_COMMANDS.has(cmd.name)) return undefined;
  if (cmd.name === 'giveaway') return giveawayInfo(msg, deps);
  const { points: p } = deps.config;
  if (!p.enabled) return null;
  const handler = HANDLERS[cmd.name];
  return handler ? handler(msg, cmd.args, deps) : null;
}

type Handler = (msg: StreamChatMessage, args: string[], deps: EconomyDeps) => Promise<string | null>;

const unit = (deps: EconomyDeps) => deps.config.points.name;

/** Spiel-Pause prüfen und setzen (Mods sind nicht ausgenommen, sonst spielen sie endlos) */
function onCooldown(game: string, msg: StreamChatMessage, seconds: number, deps: EconomyDeps): boolean {
  const now = deps.now ?? Date.now();
  const key = `${game}:${msg.platform}:${msg.userId}`;
  if ((deps.cooldowns.get(key) ?? 0) > now) return true;
  if (seconds) deps.cooldowns.set(key, now + seconds * MS_PER_SEC);
  return false;
}

/** Einsatz prüfen; Fehlertext oder Betrag */
async function readBet(msg: StreamChatMessage, arg: string | undefined, limits: { min: number; max: number }, deps: EconomyDeps): Promise<number | string> {
  const balance = await deps.points.balance(msg.platform, msg.userId);
  const bet = parseBet(arg, balance);
  if (bet === null) return `@${msg.displayName} Einsatz fehlt, z. B. 100, 50% oder all.`;
  if (bet < limits.min) return `@${msg.displayName} Mindesteinsatz: ${fmt(limits.min)} ${unit(deps)}.`;
  if (bet > limits.max) return `@${msg.displayName} Höchsteinsatz: ${fmt(limits.max)} ${unit(deps)}.`;
  if (bet > balance) return `@${msg.displayName} Du hast nur ${fmt(balance)} ${unit(deps)}.`;
  return bet;
}

const HANDLERS: Record<string, Handler> = {
  points: async (msg, args, deps) => {
    const who = cleanLogin(args[0]);
    if (who && who !== msg.login) {
      const other = await deps.points.findByLogin(msg.platform, who);
      return other ? `${other.displayName} hat ${fmt(other.points)} ${unit(deps)}.` : `${args[0]} kenne ich noch nicht.`;
    }
    return `@${msg.displayName} du hast ${fmt(await deps.points.balance(msg.platform, msg.userId))} ${unit(deps)}.`;
  },
  punkte: (msg, args, deps) => HANDLERS.points!(msg, args, deps),
  top: async (msg, _args, deps) => {
    const list = await deps.points.top(msg.platform, TOP_LIMIT);
    if (!list.length) return `Noch niemand hat ${unit(deps)}.`;
    return `🏆 Top ${list.length}: ${list.map((v, i) => `${i + 1}. ${v.displayName} (${fmt(v.points)})`).join(' · ')}`;
  },
  give: async (msg, args, deps) => {
    if (!deps.config.points.give) return null;
    const who = cleanLogin(args[0]);
    const amount = WHOLE_NUMBER.test(args[1] ?? '') ? Number(args[1]) : 0;
    if (!who || amount < 1) return `So geht's: ${deps.config.prefix}give Name Anzahl`;
    if (who === msg.login) return `@${msg.displayName} an dich selbst geht nicht. 😄`;
    const target = await deps.points.findByLogin(msg.platform, who);
    if (!target) return `${args[0]} kenne ich noch nicht – erst einmal im Chat schreiben.`;
    if (!(await deps.points.trySpend(msg.platform, msg.userId, amount))) return `@${msg.displayName} so viele ${unit(deps)} hast du nicht.`;
    await deps.points.add(msg.platform, target, amount);
    return `🎁 ${msg.displayName} schenkt ${target.displayName} ${fmt(amount)} ${unit(deps)}.`;
  },
  addpoints: async (msg, args, deps) => {
    if (!msg.isMod && !msg.isBroadcaster) return null;
    const who = cleanLogin(args[0]);
    const amount = Number(args[1]);
    if (!who || !Number.isInteger(amount) || amount === 0) return `So geht's: ${deps.config.prefix}addpoints Name Anzahl (auch minus)`;
    const target = await deps.points.findByLogin(msg.platform, who);
    if (!target) return `${args[0]} kenne ich noch nicht.`;
    const now = await deps.points.add(msg.platform, target, amount);
    return `✅ ${target.displayName} hat jetzt ${fmt(now)} ${unit(deps)}.`;
  },
  gamble: async (msg, args, deps) => {
    const g = deps.config.games.gamble;
    if (!g.enabled || onCooldown('gamble', msg, g.cooldownSec, deps)) return null;
    const bet = await readBet(msg, args[0], g, deps);
    if (typeof bet === 'string') return bet;
    const roll = 1 + Math.floor((deps.random ?? Math.random)() * DICE_SIDES);
    const win = roll > DICE_SIDES - g.winChance;
    const now = await deps.points.add(msg.platform, viewerOf(msg), win ? bet : -bet);
    return win
      ? `🎲 ${msg.displayName} würfelt ${roll} und gewinnt ${fmt(bet)} ${unit(deps)}! Jetzt: ${fmt(now)}`
      : `🎲 ${msg.displayName} würfelt ${roll} und verliert ${fmt(bet)} ${unit(deps)}. Jetzt: ${fmt(now)}`;
  },
  slots: async (msg, args, deps) => {
    const g = deps.config.games.slots;
    if (!g.enabled || onCooldown('slots', msg, g.cooldownSec, deps)) return null;
    const bet = await readBet(msg, args[0], g, deps);
    if (typeof bet === 'string') return bet;
    const { reels, factor } = spinSlots(deps.random ?? Math.random);
    const delta = Math.floor(bet * factor) - bet;
    const now = await deps.points.add(msg.platform, viewerOf(msg), delta);
    const result = [
      { when: delta > 0, text: `gewinnt ${fmt(delta)}` },
      { when: delta === 0, text: 'bekommt den Einsatz zurück' },
      { when: true, text: `verliert ${fmt(-delta)}` },
    ].find((r) => r.when)!.text;
    return `🎰 [ ${reels.join(' | ')} ] ${msg.displayName} ${result} ${unit(deps)}. Jetzt: ${fmt(now)}`;
  },
  duel: async (msg, args, deps) => {
    const g = deps.config.games.duel;
    if (!g.enabled) return null;
    const who = cleanLogin(args[0]);
    if (!who || who === msg.login) return `So geht's: ${deps.config.prefix}duel Name Einsatz`;
    if (onCooldown('duel', msg, g.cooldownSec, deps)) return null;
    const bet = await readBet(msg, args[1], g, deps);
    if (typeof bet === 'string') return bet;
    const target = await deps.points.findByLogin(msg.platform, who);
    if (!target) return `${args[0]} kenne ich noch nicht.`;
    const now = deps.now ?? Date.now();
    deps.duels.set(`${msg.platform}:${target.login}`, { challenger: viewerOf(msg), amount: bet, expiresAt: now + g.acceptSec * MS_PER_SEC });
    return `⚔️ ${msg.displayName} fordert ${target.displayName} zum Duell um ${fmt(bet)} ${unit(deps)}! ${deps.config.prefix}accept oder ${deps.config.prefix}deny (${g.acceptSec} Sek.)`;
  },
  accept: async (msg, _args, deps) => {
    const key = `${msg.platform}:${msg.login}`;
    const duel = deps.duels.get(key);
    deps.duels.delete(key);
    if (!duel || duel.expiresAt < (deps.now ?? Date.now())) return null;
    const { challenger, amount } = duel;
    if (!(await deps.points.trySpend(msg.platform, msg.userId, amount))) return `@${msg.displayName} dafür hast du nicht genug ${unit(deps)}.`;
    if (!(await deps.points.trySpend(msg.platform, challenger.userId, amount))) {
      await deps.points.add(msg.platform, viewerOf(msg), amount);
      return `${challenger.displayName} hat nicht mehr genug ${unit(deps)} – Duell abgesagt.`;
    }
    const winner = (deps.random ?? Math.random)() < COIN ? challenger : viewerOf(msg);
    const loser = winner.userId === challenger.userId ? viewerOf(msg) : challenger;
    await deps.points.add(msg.platform, winner, amount * DUEL_POT);
    return `⚔️ ${winner.displayName} besiegt ${loser.displayName} und gewinnt ${fmt(amount)} ${unit(deps)}!`;
  },
  deny: async (msg, _args, deps) => {
    const key = `${msg.platform}:${msg.login}`;
    const duel = deps.duels.get(key);
    if (!duel) return null;
    deps.duels.delete(key);
    return `🏳️ ${msg.displayName} lehnt das Duell von ${duel.challenger.displayName} ab.`;
  },
};

async function giveawayInfo(msg: StreamChatMessage, deps: EconomyDeps): Promise<string | null> {
  const g = await deps.giveaway?.current();
  if (!g || !targetMatches(g.target, msg.platform)) return '🎁 Gerade läuft kein Giveaway.';
  const n = await deps.giveaway!.count(g.id);
  const cost = g.cost ? ` (kostet ${fmt(g.cost)} ${unit(deps)})` : '';
  return `🎁 Giveaway: ${g.title} – mitmachen mit „${g.keyword}“${cost}. Schon ${n} dabei.`;
}

/** Stichwort für ein offenes Giveaway? undefined = kein Stichwort, null = still dabei, Text = Hinweis */
export async function handleGiveawayKeyword(msg: StreamChatMessage, deps: EconomyDeps): Promise<string | null | undefined> {
  const g = await deps.giveaway?.current();
  if (!g || msg.text.trim().toLowerCase() !== g.keyword || !targetMatches(g.target, msg.platform)) return undefined;
  if (!hasStreamPermission(msg, g.permission)) return null;
  if (g.cost && deps.config.points.enabled) {
    if (!(await deps.points.trySpend(msg.platform, msg.userId, g.cost))) return `@${msg.displayName} dafür brauchst du ${fmt(g.cost)} ${unit(deps)}.`;
    const entered = await deps.giveaway!.enter(g.id, msg.platform, viewerOf(msg));
    if (!entered) await deps.points.add(msg.platform, viewerOf(msg), g.cost);
    return null;
  }
  await deps.giveaway!.enter(g.id, msg.platform, viewerOf(msg));
  return null;
}

/** Wer bekommt Punkte fürs Dabeisein? Alle, die in den letzten activeMin Minuten geschrieben haben */
export function activeViewers<T extends { at: number }>(seen: Map<string, T>, activeMin: number, now: number): T[] {
  return [...seen.values()].filter((v) => now - v.at <= activeMin * SEC_PER_MIN * MS_PER_SEC);
}

/** Punkte fürs Dabeisein inkl. Sub-Bonus */
export function intervalPoints(points: StreamerConfig['points'], isSub: boolean): number {
  return isSub ? Math.floor((points.perInterval * (PERCENT + points.subBonusPercent)) / PERCENT) : points.perInterval;
}
