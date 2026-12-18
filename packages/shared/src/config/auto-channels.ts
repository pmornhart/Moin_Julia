/**
 * Kanäle per Knopf anlegen (0.83.0, Wunsch Philip): Jede Kanal-Auswahl im Dashboard kann
 * den passenden Kanal selbst erstellen – in einem Ordner (Discord-Kategorie).
 * Öffentliche Kanäle kommen in „🤖 Moin Julia“, Team-Kanäle in „🛡️ Team“ (nur fürs Team sichtbar).
 */

export type AutoChannelKind = 'public' | 'readonly' | 'staff';

export interface AutoChannelPreset {
  name: string;
  kind: AutoChannelKind;
  topic: string;
}

export const AUTO_CHANNEL_CATEGORIES: Record<'public' | 'staff', string> = {
  public: '🤖 Moin Julia',
  staff: '🛡️ Team',
};

export const AUTO_CHANNELS = {
  levelUp: { name: 'level-ups', kind: 'readonly', topic: 'Hier meldet Moin_Julia neue Level.' },
  welcome: { name: 'willkommen', kind: 'readonly', topic: 'Willkommen auf dem Server!' },
  leave: { name: 'auf-wiedersehen', kind: 'readonly', topic: 'Wer den Server verlässt.' },
  verify: { name: 'verifizierung', kind: 'readonly', topic: 'Hier bestätigst du, dass du ein Mensch bist.' },
  rolePanel: { name: 'rollen', kind: 'readonly', topic: 'Hol dir deine Rollen per Knopf.' },
  ticketPanel: { name: 'support', kind: 'readonly', topic: 'Hier öffnest du ein Ticket.' },
  teamPanel: { name: 'bewerbungen', kind: 'readonly', topic: 'Bewirb dich fürs Team.' },
  birthdays: { name: 'geburtstage', kind: 'readonly', topic: 'Alles Gute zum Geburtstag! 🎂' },
  counting: { name: 'zählen', kind: 'public', topic: 'Zählt gemeinsam hoch – immer nur eine Zahl.' },
  suggestions: { name: 'vorschläge', kind: 'public', topic: 'Deine Ideen für den Server.' },
  suggestionResults: { name: 'vorschläge-ergebnisse', kind: 'readonly', topic: 'Angenommene und abgelehnte Vorschläge.' },
  starboard: { name: 'starboard', kind: 'readonly', topic: 'Die besten Nachrichten des Servers ⭐' },
  polls: { name: 'umfragen', kind: 'readonly', topic: 'Umfragen der Community.' },
  giveaways: { name: 'gewinnspiele', kind: 'readonly', topic: 'Gewinnspiele 🎉' },
  modLog: { name: 'mod-log', kind: 'staff', topic: 'Moderations-Fälle (nur fürs Team).' },
  serverLog: { name: 'server-log', kind: 'staff', topic: 'Server-Log (nur fürs Team).' },
  alerts: { name: 'schutz-alarme', kind: 'staff', topic: 'Raid-, Nuke- und Spam-Alarme (nur fürs Team).' },
  ticketLog: { name: 'ticket-log', kind: 'staff', topic: 'Ticket-Verläufe (nur fürs Team).' },
  teamLog: { name: 'team-log', kind: 'staff', topic: 'Bewerbungen und Team-Änderungen (nur fürs Team).' },
  suggestionsStaff: { name: 'vorschläge-team', kind: 'staff', topic: 'Vorschläge prüfen (nur fürs Team).' },
  juliaLog: { name: 'julia-log', kind: 'staff', topic: 'Hinweise von Julia (nur fürs Team).' },
} as const satisfies Record<string, AutoChannelPreset>;

export type AutoChannelKey = keyof typeof AUTO_CHANNELS;

export function isAutoChannelKey(value: unknown): value is AutoChannelKey {
  return typeof value === 'string' && Object.hasOwn(AUTO_CHANNELS, value);
}

/** Discord-Rechte-Bits, die hier gebraucht werden */
export const AUTO_PERM = {
  VIEW: 1n << 10n,
  SEND: 1n << 11n,
  EMBED: 1n << 14n,
  ATTACH: 1n << 15n,
  HISTORY: 1n << 16n,
  ADD_REACTIONS: 1n << 6n,
  MANAGE_CHANNELS: 1n << 4n,
  ADMIN: 1n << 3n,
  KICK: 1n << 1n,
  BAN: 1n << 2n,
  MANAGE_MESSAGES: 1n << 13n,
  MODERATE: 1n << 40n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_IN_THREADS: 1n << 38n,
} as const;

export interface AutoOverwrite {
  id: string;
  type: 0 | 1;
  allow: string;
  deny: string;
}

export interface AutoRole {
  id: string;
  permissions: string;
  managed?: boolean;
}

export interface AutoExistingChannel {
  id: string;
  name: string;
  type: number;
  parent_id?: string | null;
}

/** Team-Rollen: alles mit Admin oder Moderations-Rechten (keine Bot-/Integrationsrollen, nicht @everyone) */
export function staffRoleIds(guildId: string, roles: AutoRole[]): string[] {
  const mod = AUTO_PERM.ADMIN | AUTO_PERM.KICK | AUTO_PERM.BAN | AUTO_PERM.MANAGE_MESSAGES | AUTO_PERM.MODERATE;
  return roles.filter((r) => r.id !== guildId && !r.managed && (BigInt(r.permissions || '0') & mod) !== 0n).map((r) => r.id);
}

/** Rechte für Kanal bzw. Kategorie */
export function autoOverwrites(kind: AutoChannelKind, guildId: string, botId: string, staffRoles: string[]): AutoOverwrite[] {
  const P = AUTO_PERM;
  const botAllow = P.VIEW | P.SEND | P.EMBED | P.ATTACH | P.HISTORY | P.ADD_REACTIONS | P.MANAGE_CHANNELS;
  const bot: AutoOverwrite = { id: botId, type: 1, allow: String(botAllow), deny: '0' };
  if (kind === 'staff') {
    return [
      { id: guildId, type: 0, allow: '0', deny: String(P.VIEW) },
      ...staffRoles.map((id) => ({ id, type: 0 as const, allow: String(P.VIEW | P.SEND | P.HISTORY), deny: '0' })),
      bot,
    ];
  }
  if (kind === 'readonly') {
    const noWrite = P.SEND | P.CREATE_PUBLIC_THREADS | P.CREATE_PRIVATE_THREADS | P.SEND_IN_THREADS;
    return [{ id: guildId, type: 0, allow: '0', deny: String(noWrite) }, ...staffRoles.map((id) => ({ id, type: 0 as const, allow: String(P.SEND), deny: '0' })), bot];
  }
  return [bot];
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export type AutoChannelPlan =
  | { reuse: { id: string; name: string } }
  | {
      category: { id: string } | { create: { name: string; type: 4; permission_overwrites: AutoOverwrite[] } };
      channel: { name: string; type: 0; topic: string; permission_overwrites: AutoOverwrite[] };
    };

/**
 * Plant das Anlegen: Gibt es schon einen Textkanal mit dem Namen (egal wo), wird er genommen.
 * Sonst kommt er in den passenden Ordner (vorhandene Kategorie mit dem Namen oder neu).
 */
export function planAutoChannel(key: AutoChannelKey, ctx: { guildId: string; botId: string; channels: AutoExistingChannel[]; roles: AutoRole[] }): AutoChannelPlan {
  const preset: AutoChannelPreset = AUTO_CHANNELS[key];
  const existing = ctx.channels.find((c) => (c.type === 0 || c.type === 5) && norm(c.name) === norm(preset.name));
  if (existing) return { reuse: { id: existing.id, name: existing.name } };
  const staff = staffRoleIds(ctx.guildId, ctx.roles);
  const catKind = preset.kind === 'staff' ? 'staff' : 'public';
  const catName = AUTO_CHANNEL_CATEGORIES[catKind];
  const cat = ctx.channels.find((c) => c.type === 4 && norm(c.name) === norm(catName));
  return {
    category: cat ? { id: cat.id } : { create: { name: catName, type: 4, permission_overwrites: autoOverwrites(catKind === 'staff' ? 'staff' : 'public', ctx.guildId, ctx.botId, staff) } },
    channel: { name: preset.name, type: 0, topic: preset.topic, permission_overwrites: autoOverwrites(preset.kind, ctx.guildId, ctx.botId, staff) },
  };
}
