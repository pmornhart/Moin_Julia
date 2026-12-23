import { MODULES } from '../modules.js';
import { isRestrictedSettingField } from './instance-fields.js';

/**
 * Julia kennt das Dashboard (Wunsch Philip, 13.10.): Sie weiß, wo was eingestellt wird (mit Link),
 * und ändert auf Bitte selbst Einstellungen – Server-Owner, Admins und Instanz-Admin überall, Mods (seit 0.87.0) in den freigegebenen Bereichen.
 * Heikle Bereiche (Schutz, Moderation, Owner) nur mit Bestätigungs-Knopf, alles andere sofort mit „Rückgängig“.
 */

/** Seiten außerhalb der Modul-Liste */
export const DASHBOARD_EXTRA_PAGES: { path: string; name: string; what: string }[] = [
  { path: 'mitglieder', name: 'Mitglieder', what: 'alle Mitglieder, Rollen vergeben' },
  { path: 'raenge', name: 'Ränge', what: 'Ränge bauen (Emoji, Farbe, Rechte), Reihenfolge sortieren' },
  { path: 'vorlagen', name: 'Vorlagen', what: 'Export/Import, Sicherungen, Übernahme von anderen Bots' },
  { path: 'vorlagen/profile', name: 'Server-Profile', what: 'ganzen Server per Klick einrichten' },
  { path: 'einstellungen', name: 'Einstellungen', what: 'Sprache, Bot-Name und -Bild auf diesem Server, Admin-Rollen' },
];

/** Diese Bereiche ändert Julia nur nach Klick auf den Bestätigungs-Knopf */
export const SENSITIVE_MODULES: readonly string[] = ['schutz', 'moderation', 'owner', 'kern'];

/** Diese Bereiche gibt es für Mods nie (Owner-Bereich, Grundeinstellungen) */
export const NEVER_FOR_MODS: readonly string[] = ['owner', 'kern', 'allgemein'];

/**
 * Welche Module darf diese Person Julia ändern lassen? (0.87.0, Wunsch Philip: „Julia stellt auch für Mods ein“)
 * 'all' = Owner/Admins/Instanz-Admin, Liste = Mods (vom Owner im Dashboard gewählt), null = gar nicht.
 */
export function settingsAccess(rank: 'owner' | 'admin' | 'mod' | 'mitglied', mods: { enabled: boolean; modules: readonly string[] }): 'all' | string[] | null {
  if (rank === 'owner' || rank === 'admin') return 'all';
  if (rank !== 'mod' || !mods.enabled) return null;
  const list = [...new Set(mods.modules)].filter((m) => !NEVER_FOR_MODS.includes(m));
  return list.length ? list : null;
}

export function accessIncludes(access: 'all' | readonly string[] | null, moduleId: string): boolean {
  return access === 'all' || (!!access && access.includes(moduleId));
}

/** Fragt die Nachricht nach Einstellungen/dem Dashboard? (nur dann kommt der Wegweiser in den Prompt) */
export function wantsDashboardHelp(text: string): boolean {
  return /(?<![\p{L}])(dashboard|einstell\p{L}*|setz\p{L}*|trag\p{L}*|füg\p{L}*|hinzufüg\p{L}*|entfern\p{L}*|erhöh\p{L}*|verringer\p{L}*|kanal (für|als)|rolle (für|als)|stell\p{L}* \p{L}+ (an|aus|ein|um)|wo (kann|stell|find|änder)\p{L}*|änder\p{L}*|aktivier\p{L}*|deaktivier\p{L}*|einschalt\p{L}*|ausschalt\p{L}*|schalt\p{L}*|modul\p{L}*|lautstärke|setting\p{L}*)(?![\p{L}])/iu.test(text);
}

/** Link-Basis zur Server-Seite im Dashboard */
export function dashboardLink(base: string | null | undefined, guildId: string, path = ''): string | null {
  const b = base?.trim().replace(/\/+$/, '');
  if (!b) return null;
  return `${b}/g/${guildId}${path ? `/${path}` : ''}`;
}

/** Wegweiser für den System-Prompt: welche Seite wofür, mit Link */
export function dashboardGuide(base: string | null | undefined, guildId: string): string {
  const root = dashboardLink(base, guildId);
  const pages = [
    ...MODULES.filter((m) => m.hasSettings && m.status === 'available').map((m) => ({ path: m.id, name: `${m.icon} ${m.name.de}`, what: m.description.de })),
    ...DASHBOARD_EXTRA_PAGES,
  ];
  const lines = pages.map((p) => `  • ${p.name}: ${root ? `${root}/${p.path}` : `/${p.path}`} – ${p.what.slice(0, 110)}`);
  return [
    `- Du kennst das Dashboard von Moin_Julia${root ? ` (${root})` : ''}. Fragt jemand, wo man etwas einstellt, nenn die passende Seite mit Link:`,
    ...lines,
  ].join('\n');
}

export type SettingValueType = 'boolean' | 'number' | 'string' | 'channel' | 'role' | 'channels' | 'roles';

const isIdList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Welcher Typ hat ein Feld? Kanal-/Rollen-Felder erkennt Julia am Namen (…ChannelId, …RoleIds) – 0.87.0 */
function fieldType(key: string, v: unknown): SettingValueType | null {
  if (/(channel|category)ids$/i.test(key) && isIdList(v)) return 'channels';
  if (/roleids$/i.test(key) && isIdList(v)) return 'roles';
  if (/(channelid|categoryid)$/i.test(key) && typeof v === 'string') return 'channel';
  if (/roleid$/i.test(key) && typeof v === 'string') return 'role';
  if (typeof v === 'boolean' || typeof v === 'number') return typeof v as SettingValueType;
  if (typeof v === 'string' && v.length <= 200) return 'string';
  return null;
}

/** Einfache Einstellungen eines Moduls (oberste Ebene: an/aus, Zahlen, kurze Texte, Kanäle, Rollen) */
export function settingFields(config: unknown, moduleId = ''): { key: string; type: SettingValueType }[] {
  if (!config || typeof config !== 'object') return [];
  return Object.entries(config as Record<string, unknown>)
    .filter(([key]) => !isRestrictedSettingField(moduleId, key))
    .flatMap(([key, v]) => {
      const type = fieldType(key, v);
      return type ? [{ key, type }] : [];
    });
}

/** Verweis auf Kanal/Rolle aus Julias Wert: <#id>, <@&id>, reine ID, „#name“ oder Name; „aus“/„keiner“ = leeren */
export type IdRef = { id: string } | { name: string } | { clear: true };
export function parseIdRef(raw: string): IdRef | null {
  const v = raw.trim();
  if (/^(aus|keine[nrs]?|leer|-|none|null|entfernen)$/i.test(v)) return { clear: true };
  const id = v.match(/^<(?:#|@&)(\d{17,20})>$/)?.[1] ?? v.match(/^(\d{17,20})$/)?.[1];
  if (id) return { id };
  const name = v.replace(/^[#@]/, '').trim();
  return name ? { name: name.slice(0, 100) } : null;
}

/** Listen-Änderung: „+ #a“ dazu, „- #a“ weg, sonst ersetzen (mehrere mit Komma) */
export function parseIdListChange(raw: string): { op: 'add' | 'remove' | 'set'; refs: IdRef[] } | null {
  const v = raw.trim();
  const op = v.startsWith('+') ? 'add' : v.startsWith('-') && v.length > 1 ? 'remove' : 'set';
  const body = op === 'set' ? v : v.slice(1);
  if (op === 'set' && /^(aus|keine[nrs]?|leer|none)$/i.test(body.trim())) return { op, refs: [] };
  const refs = body.split(/[,;\s]+(?=<|#|@|\d{17})|,|;/).map((x) => parseIdRef(x)).filter((r): r is IdRef => !!r && !('clear' in r));
  return refs.length ? { op, refs } : null;
}

/** Text → Wert passend zum Typ (null = passt nicht). Kanäle/Rollen löst der Bot selbst auf (parseIdRef). */
export function coerceSetting(type: 'boolean' | 'number' | 'string', raw: string): boolean | number | string | null {
  const v = raw.trim();
  if (type === 'boolean') {
    if (/^(an|ein|ja|true|on|aktiv)$/i.test(v)) return true;
    if (/^(aus|nein|false|off|inaktiv)$/i.test(v)) return false;
    return null;
  }
  if (type === 'number') {
    const n = Number(v.replace(',', '.').replace(/%$/, ''));
    return Number.isFinite(n) ? n : null;
  }
  return v.slice(0, 200);
}

/** Werkzeug-Anleitung für den Prompt (nur für Owner/Admins/Instanz-Admin) */
const TYPE_HINT: Record<SettingValueType, string> = { boolean: 'an/aus', number: 'Zahl', string: 'Text', channel: 'Kanal', role: 'Rolle', channels: 'Kanäle', roles: 'Rollen' };

export function settingsToolPrompt(catalog: { moduleId: string; enabled: boolean; fields: { key: string; type: SettingValueType }[] }[], asMod = false): string {
  const mods = catalog
    .map((c) => `  • ${c.moduleId} (${c.enabled ? 'an' : 'aus'})${c.fields.length ? `: ${c.fields.map((f) => `${f.key}=${TYPE_HINT[f.type]}`).join(', ')}` : ''}`)
    .join('\n');
  return [
    '- Diese Person darf Einstellungen ändern lassen. Nur wenn sie ausdrücklich darum bittet, hänge am Ende eine Markierung an (Modul-ID und Feldname genau wie unten):',
    '  • Modul an/aus: [[aktion: einstellung | modul | an]] oder [[aktion: einstellung | modul | aus]]',
    '  • Feld ändern: [[aktion: einstellung | modul | feld | wert]]',
    '  Kanal/Rolle als Wert: so wie in der Nachricht (<#id>, <@&id>) oder der Name; „aus“ leert das Feld. Listen (Kanäle/Rollen): „+ #kanal“ fügt hinzu, „- #kanal“ entfernt, sonst wird die Liste ersetzt.',
    '  Mehrere Änderungen = mehrere Markierungen. Schutz, Moderation und Owner-Bereich ändert erst ein Bestätigungs-Knopf; alles andere sofort (mit „Rückgängig“). Lange Texte mit Platzhaltern, Embeds und Panels lieber per Link aufs Dashboard.',
    ...(asMod ? ['  Diese Person ist Mod: Sie darf nur die Bereiche unten ändern lassen. Fragt sie nach anderen, sag freundlich, dass das nur Owner/Admins dürfen.'] : []),
    '  Module und Felder:',
    mods,
  ].join('\n');
}
