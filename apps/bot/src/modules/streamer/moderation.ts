import { hasStreamPermission, type StreamChatMessage, type StreamModAction, type StreamModeration, type StreamModFilter } from '@moin/shared';

/**
 * Streamer-Modus S4: Chat-Moderation wie bei BotRix (Wortfilter, Links mit !permit, Caps, Sonderzeichen,
 * Wiederholungen, Länge). Reine Logik ohne Netzwerk – der Bot führt die Strafe danach aus.
 */

export interface ModVerdict {
  filter: StreamModFilter;
  reason: string;
}

export interface ModDecision extends ModVerdict {
  /** warn = nur löschen und Hinweis (erster Verstoß) */
  action: StreamModAction | 'warn';
  timeoutSec: number;
}

const MS_PER_SEC = 1000;
const SEC_PER_MIN = 60;
const SEC_PER_HOUR = 3600;
const SEC_PER_DAY = 86_400;
const PERCENT = 100;
/** Caps-Filter: mindestens so viele Buchstaben wie die halbe Mindestlänge, sonst zählt es nicht (z. B. „!!!! OK !!!!“) */
const CAPS_MIN_LETTER_SHARE = 2;
/** Erster Verstoß in diesem Zeitraum = Warnung */
const STRIKE_WINDOW_MIN = 10;
const STRIKE_WINDOW_MS = STRIKE_WINDOW_MIN * SEC_PER_MIN * MS_PER_SEC;

/** Gängige Endungen – damit „z.B.“ oder „hallo.du“ nicht als Link gelten, aber „seite.de“ schon */
const TLDS =
  'com|net|org|de|at|ch|eu|io|tv|gg|me|co|uk|info|xyz|ly|app|dev|live|be|nl|fr|it|es|pl|ru|tk|ml|ga|cf|gq|to|link|click|shop|store|online|site|ws|cc|biz|us|ca|sh|gl|ai|fm|lol|win|bet|cash|top|vip|pro|club|fun|space|website|tech|stream|games|chat|social|tiktok|ink|one|cloud|email|money';
/**
 * Link mit oder ohne https:// und www.; Gruppe 1 ist der Host.
 * Matches: "schau auf https://www.seite.de/x" (Host seite.de), "discord.gg/abc". Rejects: "z.B. so", "hallo.du".
 */
const LINK = new RegExp(`(?:https?:\\/\\/)?(?:www\\.)?((?:[a-z0-9-]+\\.)+(?:${TLDS}))(?![a-z0-9-])(?::\\d+)?(?:\\/\\S*)?`, 'gi');
/** Alles außer Buchstaben/Ziffern. Matches: "!". Rejects: "a". */
const SYMBOL = /[^\p{L}\p{N}]/u;
/** Emoji (zählen nicht als Sonderzeichen). Matches: "😀". Rejects: "!". */
const EMOJI = /\p{Extended_Pictographic}/u;
/** Ein Buchstabe in jeder Schrift. Matches: "Ä". Rejects: "1". */
const LETTER = /\p{L}/u;
/** Unsichtbare Emoji-Verbinder (Zero-Width-Joiner, Variation Selector) */
const EMOJI_GLUE = new Set(['‍', '️']);
/** Regex-Sonderzeichen zum Maskieren. Matches: "." in "a.b". Rejects: "a". */
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
/** Leerraum aller Art. Matches: "  " in "a  b". Rejects: "ab". */
const WHITESPACE = /\s+/g;

/** Alle Hosts in einem Text (klein geschrieben, ohne www.) */
export function findLinkHosts(text: string): string[] {
  return [...text.matchAll(LINK)].map((m) => m[1]!.toLowerCase());
}

const hostAllowed = (host: string, allow: readonly string[]) => allow.some((d) => host === d || host.endsWith(`.${d}`));

const escapeRegex = (s: string) => s.replace(REGEX_SPECIAL, '\\$&');

/**
 * Wortfilter-Eintrag → Regex für ganze Wörter, „*“ steht für beliebige Buchstaben im Wort.
 * Eintrag "idiot*": matches "Idioten", rejects "Kidioten". Eintrag "spast": matches "Spast!", rejects "Spaste".
 */
export function wordPattern(entry: string): RegExp {
  const body = entry.split('*').map(escapeRegex).join('[\\p{L}\\p{N}]*');
  // Ganzes Wort: matches "du idiot!", rejects "idiotisch" (bei Eintrag "idiot")
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Führendes @ am Namen. Matches: "@max". Rejects: "max". */
const AT_PREFIX = /^@/;
const permitKey = (platform: StreamChatMessage['platform'], login: string) => `${platform}:${login.replace(AT_PREFIX, '').toLowerCase()}`;

/** !permit vormerken */
export function grantPermit(permits: Map<string, number>, platform: StreamChatMessage['platform'], login: string, seconds: number, now = Date.now()): void {
  permits.set(permitKey(platform, login), now + seconds * MS_PER_SEC);
}

/** Gleiches Zeichen n-mal hintereinander. Bei n = 4: matches "aaaa", rejects "aaa". */
const charRun = (n: number) => new RegExp(`(.)\\1{${n - 1},}`, 'u');

/** Häufigstes Wort einer Nachricht (wie oft) */
function maxWordRepeat(text: string): number {
  const counts = text
    .toLowerCase()
    .split(WHITESPACE)
    .reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map<string, number>());
  return Math.max(0, ...counts.values());
}

type Check = (text: string, visible: string[], msg: StreamChatMessage, mod: StreamModeration, permits: Map<string, number>, now: number) => ModVerdict | null;

/** Die Filter in ihrer Reihenfolge: das Schwerste zuerst */
const CHECKS: Check[] = [
  (text, _v, _m, mod) => (mod.words.enabled && mod.words.list.some((w) => wordPattern(w).test(text)) ? { filter: 'words', reason: 'Dieses Wort ist hier nicht erlaubt.' } : null),
  (text, _v, msg, mod, permits, now) => {
    if (!mod.links.enabled || !findLinkHosts(text).some((h) => !hostAllowed(h, mod.links.allow))) return null;
    const key = permitKey(msg.platform, msg.login);
    if ((permits.get(key) ?? 0) <= now) return { filter: 'links', reason: 'Links nur mit Erlaubnis eines Mods (!permit).' };
    permits.delete(key); // !permit gilt für einen Link
    return null;
  },
  (_t, visible, _m, mod) => {
    if (!mod.caps.enabled || visible.length < mod.caps.minLength) return null;
    const letters = visible.filter((c) => LETTER.test(c));
    const upper = letters.filter((c) => c !== c.toLowerCase() && c === c.toUpperCase());
    const enoughLetters = letters.length >= mod.caps.minLength / CAPS_MIN_LETTER_SHARE;
    return enoughLetters && (upper.length / letters.length) * PERCENT >= mod.caps.percent ? { filter: 'caps', reason: 'Bitte nicht so viel in GROSSBUCHSTABEN.' } : null;
  },
  (_t, visible, _m, mod) => {
    if (!mod.symbols.enabled || visible.length < mod.symbols.minLength) return null;
    const symbols = visible.filter((c) => SYMBOL.test(c) && !EMOJI.test(c) && !EMOJI_GLUE.has(c));
    return (symbols.length / visible.length) * PERCENT >= mod.symbols.percent ? { filter: 'symbols', reason: 'Bitte weniger Sonderzeichen.' } : null;
  },
  (text, _v, _m, mod) =>
    mod.repeat.enabled && (charRun(mod.repeat.chars).test(text) || maxWordRepeat(text) >= mod.repeat.words) ? { filter: 'repeat', reason: 'Bitte kein Spam.' } : null,
  (text, _v, _m, mod) => (mod.length.enabled && [...text].length > mod.length.max ? { filter: 'length', reason: `Nachrichten bitte kürzer als ${mod.length.max} Zeichen.` } : null),
];

/** Verstößt die Nachricht gegen einen Filter? */
export function checkChatMessage(msg: StreamChatMessage, mod: StreamModeration, permits: Map<string, number>, now = Date.now()): ModVerdict | null {
  if (!mod.enabled || msg.isMod || msg.isBroadcaster) return null;
  if (mod.exempt !== 'everyone' && hasStreamPermission(msg, mod.exempt)) return null;
  const text = msg.text.trim();
  if (!text) return null;
  const visible = [...text.replace(WHITESPACE, '')];
  return CHECKS.reduce<ModVerdict | null>((found, check) => found ?? check(text, visible, msg, mod, permits, now), null);
}

/** Strafe festlegen: erster Verstoß in 10 Minuten nur Warnung (wenn eingestellt), danach die Filter-Strafe */
export function decideAction(verdict: ModVerdict, msg: Pick<StreamChatMessage, 'platform' | 'userId'>, mod: StreamModeration, strikes: Map<string, number>, now = Date.now()): ModDecision {
  const f = mod[verdict.filter];
  const key = `${msg.platform}:${msg.userId}`;
  const recent = (strikes.get(key) ?? 0) > now - STRIKE_WINDOW_MS;
  strikes.set(key, now);
  const action = mod.warnFirst && !recent && f.action !== 'delete' ? 'warn' : f.action;
  return { ...verdict, action, timeoutSec: f.timeoutSec };
}

const ACTION_SUFFIX: Record<ModDecision['action'], (sec: number) => string> = {
  warn: () => '',
  delete: () => '',
  timeout: (sec) => ` (Timeout ${formatDuration(sec)})`,
  ban: () => ' (gebannt)',
};

/** Hinweis im Chat ({user}, {reason}); leer = keiner */
export function warnText(mod: StreamModeration, decision: ModDecision, user: string): string {
  if (!mod.warnMessage) return '';
  return mod.warnMessage.replaceAll('{user}', user).replaceAll('{reason}', decision.reason + ACTION_SUFFIX[decision.action](decision.timeoutSec));
}

const DURATION_UNITS: readonly { below: number; per: number; unit: string }[] = [
  { below: SEC_PER_MIN, per: 1, unit: 'Sek.' },
  { below: SEC_PER_HOUR, per: SEC_PER_MIN, unit: 'Min.' },
  { below: SEC_PER_DAY, per: SEC_PER_HOUR, unit: 'Std.' },
  { below: Number.POSITIVE_INFINITY, per: SEC_PER_DAY, unit: 'Tage' },
];

export function formatDuration(sec: number): string {
  const u = DURATION_UNITS.find((d) => sec < d.below)!;
  return `${Math.round(sec / u.per)} ${u.unit}`;
}
