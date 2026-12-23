import { z } from 'zod';

/**
 * Julia-Werkzeuge (Issue #4, „Tool Calling“): Julia kann Aktionen VORSCHLAGEN – jemandem eine
 * Privatnachricht schicken, jemanden timeouten, einen Kanal oder eine Rolle anlegen. Ausgeführt wird nur, wenn
 *  1. der Server es eingeschaltet hat (Standard: aus),
 *  2. die fragende Person die passenden Discord-Rechte hat (geprüft im Code, nicht vom Modell) und
 *  3. sie den Bestätigungs-Knopf drückt.
 * Ziele (Personen) müssen in der Nachricht erwähnt sein – Julia kann sich niemanden „ausdenken“.
 */
export const JULIA_TOOLS = ['dm', 'timeout', 'kanal', 'rolle', 'warn', 'untimeout', 'kick', 'ban', 'loeschen'] as const;
export type JuliaTool = (typeof JULIA_TOOLS)[number];

/** Nötiges Discord-Recht pro Werkzeug (Name wie in PermissionFlagsBits) */
export type JuliaToolPermission = 'ModerateMembers' | 'ManageChannels' | 'ManageRoles' | 'KickMembers' | 'BanMembers' | 'ManageMessages';
export const JULIA_TOOL_PERMISSION: Record<JuliaTool, JuliaToolPermission> = {
  dm: 'ModerateMembers',
  timeout: 'ModerateMembers',
  kanal: 'ManageChannels',
  rolle: 'ManageRoles',
  warn: 'ModerateMembers',
  untimeout: 'ModerateMembers',
  kick: 'KickMembers',
  ban: 'BanMembers',
  loeschen: 'ManageMessages',
};

/** Discord-Recht lesbar (für das Dashboard) */
export const JULIA_PERMISSION_LABELS: Record<JuliaToolPermission, string> = {
  ModerateMembers: 'Mitglieder im Timeout',
  ManageChannels: 'Kanäle verwalten',
  ManageRoles: 'Rollen verwalten',
  KickMembers: 'Mitglieder kicken',
  BanMembers: 'Mitglieder bannen',
  ManageMessages: 'Nachrichten verwalten',
};

/** Mod-Werkzeuge (0.89.0) – laufen über die Moderation: Fall-Nummer, Mod-Log, Privatnachricht an die Person */
export const JULIA_MOD_TOOLS: readonly JuliaTool[] = ['warn', 'timeout', 'untimeout', 'kick', 'ban', 'loeschen'];

export const JULIA_TOOL_LABELS: Record<JuliaTool, string> = {
  dm: 'Privatnachricht an eine Person schicken',
  timeout: 'Person timeouten',
  kanal: 'Kanal anlegen',
  rolle: 'Rolle anlegen (Administrator-Rollen nur für Server-Owner/Instanz-Admin)',
  warn: 'Person verwarnen (mit Fall-Nummer)',
  untimeout: 'Timeout aufheben',
  kick: 'Person kicken',
  ban: 'Person bannen',
  loeschen: 'Nachrichten im Kanal löschen (bis 100, auch nur von einer Person)',
};

/** Rechte-Paket einer neuen Rolle: keine Rechte, Moderation oder Administrator (Owner-/Admin-Rolle) */
export const ROLE_RIGHTS = ['keine', 'mod', 'admin'] as const;
export type RoleRights = (typeof ROLE_RIGHTS)[number];
export const ROLE_RIGHTS_LABELS: Record<RoleRights, string> = { keine: 'ohne Rechte', mod: 'Moderations-Rechte', admin: '⚠️ Administrator (darf alles)' };

const OLD_TOOLS = ['dm', 'timeout', 'kanal', 'rolle'];
export const juliaToolsSchema = z
  .object({
    enabled: z.boolean().default(false),
    // Wer vor 0.89.0 alle Werkzeuge erlaubt hatte, bekommt die neuen Mod-Werkzeuge automatisch dazu
    allowed: z.preprocess(
      (v) => (Array.isArray(v) && OLD_TOOLS.every((x) => v.includes(x)) && !v.includes('warn') ? [...new Set([...v, ...JULIA_TOOLS])] : v),
      z.array(z.enum(JULIA_TOOLS)).max(JULIA_TOOLS.length).default([...JULIA_TOOLS]),
    ),
    /** false = Julia führt Aktionen sofort aus, ohne Bestätigungs-Klick (Rechte werden trotzdem geprüft) */
    confirm: z.boolean().default(true),
  })
  .default({ enabled: false, allowed: [...JULIA_TOOLS], confirm: true });
export type JuliaToolsConfig = z.infer<typeof juliaToolsSchema>;

/** Höchstens 28 Tage (Discord-Grenze) */
export const MAX_TIMEOUT_MINUTES = 28 * 24 * 60;

export type JuliaAction =
  | { kind: 'dm'; userId: string; text: string }
  | { kind: 'timeout'; userId: string; minutes: number; reason: string }
  | { kind: 'kanal'; name: string; voice: boolean }
  | { kind: 'rolle'; name: string; rights: RoleRights; color: number | null }
  | { kind: 'warn'; userId: string; reason: string }
  | { kind: 'kick'; userId: string; reason: string }
  | { kind: 'ban'; userId: string; reason: string }
  | { kind: 'untimeout'; userId: string; reason: string }
  /** Nachrichten im aktuellen Kanal löschen (1–100), optional nur von einer Person */
  | { kind: 'loeschen'; count: number; userId: string | null }
  /** Einstellung im Dashboard ändern (Julia kennt das Dashboard): Modul an/aus (field null) oder ein Feld */
  | { kind: 'einstellung'; moduleId: string; field: string | null; value: string };

/** Welche Werkzeuge darf diese Person nutzen? `has` prüft ein Discord-Recht. */
export function toolsFor(tools: JuliaToolsConfig, has: (permission: (typeof JULIA_TOOL_PERMISSION)[JuliaTool]) => boolean): JuliaTool[] {
  if (!tools.enabled) return [];
  return JULIA_TOOLS.filter((tool) => tools.allowed.includes(tool) && has(JULIA_TOOL_PERMISSION[tool]));
}

/** Kanalname wie Discord ihn für Textkanäle will: klein, Bindestriche, keine Sonderzeichen */
export function channelSlug(name: string, voice = false): string {
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 100);
  if (voice) return trimmed.replace(/[@#<>`]/g, '').trim();
  return trimmed
    .toLowerCase()
    .replace(/\s/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

const cleanText = (s: string, max: number) => s.replace(/\s+/g, ' ').replaceAll('@everyone', '@​everyone').replaceAll('@here', '@​here').trim().slice(0, max);

/** Eine Markierung „aktion: timeout | 123… | 10 | Grund“ lesen (ohne die eckigen Klammern) */
export function parseAction(body: string): JuliaAction | null {
  const [kindRaw = '', ...rest] = body.split('|').map((p) => p.trim());
  const kind = kindRaw.toLowerCase();
  const userId = (rest[0] ?? '').replace(/[<@!>]/g, '');
  if (kind === 'dm' || kind === 'nachricht') {
    const text = cleanText(rest.slice(1).join(' | '), 1000);
    return /^\d{15,22}$/.test(userId) && text ? { kind: 'dm', userId, text } : null;
  }
  if (kind === 'timeout') {
    const minutes = Math.round(Number((rest[1] ?? '').replace(',', '.')));
    if (!/^\d{15,22}$/.test(userId) || !Number.isFinite(minutes) || minutes < 1) return null;
    return { kind: 'timeout', userId, minutes: Math.min(minutes, MAX_TIMEOUT_MINUTES), reason: cleanText(rest.slice(2).join(' | '), 300) };
  }
  if (kind === 'warn' || kind === 'verwarnen' || kind === 'kick' || kind === 'kicken' || kind === 'ban' || kind === 'bannen' || kind === 'untimeout' || kind === 'entstummen') {
    const k: 'warn' | 'kick' | 'ban' | 'untimeout' = kind.startsWith('warn') || kind === 'verwarnen' ? 'warn' : kind.startsWith('kick') ? 'kick' : kind.startsWith('ban') ? 'ban' : 'untimeout';
    return /^\d{15,22}$/.test(userId) ? { kind: k, userId, reason: cleanText(rest.slice(1).join(' | '), 300) } : null;
  }
  if (kind === 'loeschen' || kind === 'löschen' || kind === 'purge' || kind === 'clear') {
    const count = Math.round(Number(rest[0]));
    if (!Number.isFinite(count) || count < 1) return null;
    const who = (rest[1] ?? '').replace(/[<@!>]/g, '');
    return { kind: 'loeschen', count: Math.min(count, 100), userId: /^\d{15,22}$/.test(who) ? who : null };
  }
  if (kind === 'einstellung' || kind === 'setting') {
    const moduleId = (rest[0] ?? '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 30);
    if (!moduleId) return null;
    if (rest.length <= 2) {
      const v = (rest[1] ?? '').toLowerCase();
      return /^(an|ein|aus|on|off)$/.test(v) ? { kind: 'einstellung', moduleId, field: null, value: /^(an|ein|on)$/.test(v) ? 'an' : 'aus' } : null;
    }
    const field = (rest[1] ?? '').replace(/[^\w]/g, '').slice(0, 40);
    const value = cleanText(rest.slice(2).join(' | '), 200);
    return field && value ? { kind: 'einstellung', moduleId, field, value } : null;
  }
  if (kind === 'rolle' || kind === 'role') {
    const name = cleanText((rest[0] ?? '').replace(/[@#<>`]/g, ''), 100);
    const rawRights = (rest[1] ?? '').toLowerCase();
    const rights: RoleRights = /admin|owner|besitzer|inhaber/.test(rawRights) ? 'admin' : /mod|team/.test(rawRights) ? 'mod' : 'keine';
    const hex = (rest[2] ?? '').match(/#?([0-9a-f]{6})\b/i);
    return name ? { kind: 'rolle', name, rights, color: hex ? parseInt(hex[1]!, 16) : null } : null;
  }
  if (kind === 'kanal' || kind === 'channel') {
    const voice = /^(sprache|voice|sprachkanal)$/i.test(rest[1] ?? '');
    const name = channelSlug(rest[0] ?? '', voice);
    return name ? { kind: 'kanal', name, voice } : null;
  }
  return null;
}

/** „[[aktion: …]]“ aus der Antwort ziehen (höchstens 3 pro Antwort) */
export function extractActions(text: string): { text: string; actions: JuliaAction[] } {
  const actions: JuliaAction[] = [];
  const clean = text
    .replace(/\[\[\s*aktion\s*:\s*([^\]]{1,1200})\]\]/gi, (_m, body: string) => {
      const action = parseAction(body);
      if (action) actions.push(action);
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text: clean, actions: actions.slice(0, 3) };
}

/**
 * Darf diese Aktion vorgeschlagen werden? Werkzeug erlaubt + Ziel in der Nachricht erwähnt.
 * (Rangfolge, Bot-Rechte usw. prüft der Bot erst beim Ausführen.)
 */
export function actionAllowed(action: JuliaAction, tools: readonly JuliaTool[], targetIds: readonly string[], opts: { canAdmin?: boolean; canConfigure?: boolean } = {}): boolean {
  // Einstellungen: unabhängig von den Werkzeugen – nur Owner/Admins/Instanz-Admin
  if (action.kind === 'einstellung') return !!opts.canConfigure;
  if (!tools.includes(action.kind)) return false;
  if (action.kind === 'kanal') return true;
  if (action.kind === 'rolle') return action.rights !== 'admin' || !!opts.canAdmin;
  if (action.kind === 'loeschen') return action.userId === null || targetIds.includes(action.userId);
  return targetIds.includes(action.userId);
}

/** Zusatz für den System-Prompt – nur wenn die Person mindestens ein Werkzeug nutzen darf */
export function actionsPrompt(tools: readonly JuliaTool[], targets: readonly { id: string; name: string }[], canAdmin = false, confirm = true): string {
  if (!tools.length) return '';
  const clean = (s: string) => s.replace(/[[\]\n|"]/g, '').slice(0, 40);
  const lines = [
    confirm
      ? '- Diese Person darf dich um Aktionen bitten (Ausnahme zur Regel „du kannst nur schreiben“). Du schlägst sie mit einer Markierung am Ende deiner Antwort vor, die Person bestätigt dann per Knopf. Nur wenn sie ausdrücklich darum bittet, nie von dir aus. Sag in deiner Antwort kurz, was du vorschlägst.'
      : '- Diese Person gehört zum Team und darf dir Aufträge geben (Ausnahme zur Regel „du kannst nur schreiben“). Du führst sie selbst aus: Hänge die Markierung am Ende deiner Antwort an – sie wird sofort ausgeführt, die Rechte prüft der Bot. Nur wenn sie ausdrücklich darum bittet, nie von dir aus. Sag kurz, was du tust.',
  ];
  if (tools.includes('dm')) lines.push('  • Privatnachricht: [[aktion: dm | <ID> | Text der Nachricht]]');
  if (tools.includes('timeout')) lines.push('  • Timeout: [[aktion: timeout | <ID> | Minuten | Grund]]');
  if (tools.includes('warn')) lines.push('  • Verwarnen: [[aktion: warn | <ID> | Grund]]');
  if (tools.includes('untimeout')) lines.push('  • Timeout aufheben: [[aktion: untimeout | <ID>]]');
  if (tools.includes('kick')) lines.push('  • Kicken: [[aktion: kick | <ID> | Grund]]');
  if (tools.includes('ban')) lines.push('  • Bannen: [[aktion: ban | <ID> | Grund]]');
  if (tools.includes('loeschen')) lines.push('  • Nachrichten in diesem Kanal löschen: [[aktion: loeschen | Anzahl 1–100]] oder nur von einer Person: [[aktion: loeschen | Anzahl | <ID>]]');
  if (tools.includes('kanal')) lines.push('  • Kanal anlegen: [[aktion: kanal | name | text]] oder [[aktion: kanal | Name | sprache]]');
  if (tools.includes('rolle')) {
    lines.push(
      `  • Rolle anlegen: [[aktion: rolle | Name | keine oder mod${canAdmin ? ' oder admin' : ''} | #farbe]] (keine = ohne Rechte, mod = Moderations-Rechte${canAdmin ? ', admin = Administrator für Owner-/Admin-Rollen – nur wenn ausdrücklich gewünscht' : '. Administrator-/Owner-Rollen legst du nur auf Bitte des Server-Owners an – sag das freundlich'})`,
    );
  }
  if (tools.some((x) => x !== 'kanal' && x !== 'rolle')) {
    lines.push(
      targets.length
        ? `  Personen (nur diese, mit genau dieser ID): ${targets.map((t) => `${clean(t.name)} = ${t.id}`).join(', ')}`
        : '  Personen-Aktionen gehen nur, wenn die Person in der Nachricht mit @ erwähnt wird – bitte sonst darum.',
    );
  }
  return lines.join('\n');
}

/** Lesbare Beschreibung für die Bestätigungs-Nachricht */
export function describeAction(action: JuliaAction): string {
  if (action.kind === 'dm') return `📨 Privatnachricht an <@${action.userId}>:\n> ${action.text.slice(0, 500)}`;
  if (action.kind === 'timeout') {
    const d = action.minutes >= 1440 && action.minutes % 1440 === 0 ? `${action.minutes / 1440} Tag(e)` : action.minutes >= 60 && action.minutes % 60 === 0 ? `${action.minutes / 60} Stunde(n)` : `${action.minutes} Minute(n)`;
    return `⏳ Timeout für <@${action.userId}>: ${d}${action.reason ? ` – Grund: ${action.reason}` : ''}`;
  }
  if (action.kind === 'warn') return `⚠️ Verwarnung für <@${action.userId}>${action.reason ? ` – Grund: ${action.reason}` : ''}`;
  if (action.kind === 'untimeout') return `🔊 Timeout aufheben für <@${action.userId}>`;
  if (action.kind === 'kick') return `👢 <@${action.userId}> kicken${action.reason ? ` – Grund: ${action.reason}` : ''}`;
  if (action.kind === 'ban') return `🔨 <@${action.userId}> bannen${action.reason ? ` – Grund: ${action.reason}` : ''}`;
  if (action.kind === 'loeschen') return `🧹 ${action.count} Nachricht(en) in diesem Kanal löschen${action.userId ? ` (nur von <@${action.userId}>)` : ''}`;
  if (action.kind === 'einstellung') {
    return action.field === null
      ? `⚙️ Modul **${action.moduleId}** ${action.value === 'an' ? 'einschalten' : 'ausschalten'}`
      : `⚙️ Einstellung **${action.moduleId}** → ${action.field} = ${action.value.slice(0, 120)}`;
  }
  if (action.kind === 'rolle') return `🎭 Rolle anlegen: **${action.name}** – ${ROLE_RIGHTS_LABELS[action.rights]}${action.color !== null ? ` · Farbe #${action.color.toString(16).padStart(6, '0')}` : ''}`;
  return `${action.voice ? '🔊 Sprachkanal' : '💬 Textkanal'} anlegen: **${action.name}**`;
}
