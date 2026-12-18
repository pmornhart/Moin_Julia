/**
 * Julia/der Bot soll in JEDEN Sprachkanal kommen und den Text-Chat im Sprachkanal nutzen können
 * (Wunsch Philip, 18.12.). Hier steckt die Rechnung: effektive Rechte des Bots in einem Kanal
 * (Rollen + Kanal-Ausnahmen wie bei Discord) und was als Ausnahme für den Bot gesetzt werden muss.
 */

export const VOICE_PERM = {
  Administrator: 1n << 3n,
  ViewChannel: 1n << 10n,
  SendMessages: 1n << 11n,
  EmbedLinks: 1n << 14n,
  AttachFiles: 1n << 15n,
  ReadMessageHistory: 1n << 16n,
  Connect: 1n << 20n,
  Speak: 1n << 21n,
  UseVAD: 1n << 25n,
  ManageRoles: 1n << 28n,
} as const;

/** Was der Bot in jedem Sprachkanal braucht */
export const VOICE_ACCESS_BITS =
  VOICE_PERM.ViewChannel | VOICE_PERM.Connect | VOICE_PERM.Speak | VOICE_PERM.UseVAD |
  VOICE_PERM.SendMessages | VOICE_PERM.EmbedLinks | VOICE_PERM.AttachFiles | VOICE_PERM.ReadMessageHistory;

export const VOICE_ACCESS_LABELS: [bigint, string][] = [
  [VOICE_PERM.ViewChannel, 'Kanal sehen'],
  [VOICE_PERM.Connect, 'Verbinden'],
  [VOICE_PERM.Speak, 'Sprechen'],
  [VOICE_PERM.UseVAD, 'Sprachaktivierung'],
  [VOICE_PERM.SendMessages, 'Nachrichten senden (Sprach-Chat)'],
  [VOICE_PERM.EmbedLinks, 'Links einbetten'],
  [VOICE_PERM.AttachFiles, 'Dateien anhängen'],
  [VOICE_PERM.ReadMessageHistory, 'Verlauf lesen'],
  [VOICE_PERM.ManageRoles, 'Rollen verwalten'],
];

export function permLabels(bits: bigint): string[] {
  return VOICE_ACCESS_LABELS.filter(([b]) => (bits & b) !== 0n).map(([, l]) => l);
}

export const VOICE_ACCESS_CHANNEL_TYPES = [2, 13] as const; // Sprachkanal, Bühne

export interface PermOverwrite { id: string; type: number; allow: string; deny: string }

const big = (v: string | undefined | null) => { try { return BigInt(v ?? '0'); } catch { return 0n; } };

/** Server-weite Rechte aus @everyone + eigenen Rollen (Administrator = alles) */
export function basePermissions(guildId: string, roles: readonly { id: string; permissions: string }[], memberRoleIds: readonly string[]): bigint {
  const ids = new Set([guildId, ...memberRoleIds]);
  let p = 0n;
  for (const r of roles) if (ids.has(r.id)) p |= big(r.permissions);
  return p;
}

/** Effektive Rechte in einem Kanal – Reihenfolge wie bei Discord: @everyone, Rollen, Mitglied */
export function channelPermissions(guildId: string, base: bigint, memberId: string, memberRoleIds: readonly string[], overwrites: readonly PermOverwrite[]): bigint {
  if (base & VOICE_PERM.Administrator) return ~0n & ((1n << 53n) - 1n);
  let p = base;
  const ev = overwrites.find((o) => o.id === guildId);
  if (ev) p = (p & ~big(ev.deny)) | big(ev.allow);
  let allow = 0n;
  let deny = 0n;
  const roleSet = new Set(memberRoleIds);
  for (const o of overwrites) if (o.type === 0 && o.id !== guildId && roleSet.has(o.id)) { allow |= big(o.allow); deny |= big(o.deny); }
  p = (p & ~deny) | allow;
  const mem = overwrites.find((o) => o.type === 1 && o.id === memberId);
  if (mem) p = (p & ~big(mem.deny)) | big(mem.allow);
  if (!(p & VOICE_PERM.ViewChannel)) return 0n;
  return p;
}

export type VoiceAccessStatus = 'ok' | 'fix' | 'blocked';

export interface VoiceAccessPlan {
  status: VoiceAccessStatus;
  /** fehlende Rechte (vor der Reparatur) */
  missing: bigint;
  /** Rechte, die der Bot server-weit nicht hat – nur per „Bot-Rechte erneuern“ lösbar */
  notGrantable: bigint;
  /** neue Ausnahme für den Bot (nur bei status 'fix') */
  overwrite?: { allow: string; deny: string };
  reason?: string;
}

/** Was ist in diesem Kanal für den Bot zu tun? */
export function planVoiceAccess(guildId: string, base: bigint, botId: string, botRoleIds: readonly string[], overwrites: readonly PermOverwrite[]): VoiceAccessPlan {
  if (base & VOICE_PERM.Administrator) return { status: 'ok', missing: 0n, notGrantable: 0n };
  const eff = channelPermissions(guildId, base, botId, botRoleIds, overwrites);
  const missing = VOICE_ACCESS_BITS & ~eff;
  if (!missing) return { status: 'ok', missing: 0n, notGrantable: 0n };
  const grantable = missing & base;
  const notGrantable = missing & ~base;
  if (!(eff & VOICE_PERM.ViewChannel)) {
    return { status: 'blocked', missing, notGrantable, reason: 'Kanal ist für den Bot versteckt – in Discord die Bot-Rolle im Kanal erlauben (oder Administrator geben).' };
  }
  if (!(eff & VOICE_PERM.ManageRoles)) {
    return { status: 'blocked', missing, notGrantable, reason: 'Dem Bot fehlt hier „Rollen verwalten“ (Berechtigungen bearbeiten).' };
  }
  if (!grantable) {
    return { status: 'blocked', missing, notGrantable, reason: 'Der Bot hat diese Rechte server-weit nicht – „Bot-Rechte erneuern“ nutzen.' };
  }
  const mem = overwrites.find((o) => o.type === 1 && o.id === botId);
  const allow = big(mem?.allow) | grantable;
  const deny = big(mem?.deny) & ~grantable;
  return { status: 'fix', missing, notGrantable, overwrite: { allow: allow.toString(), deny: deny.toString() } };
}

/** Server-weite Rechte, die für Sprachkanäle fehlen (inkl. „Rollen verwalten“ zum Reparieren) */
export function missingGuildVoicePerms(base: bigint): bigint {
  if (base & VOICE_PERM.Administrator) return 0n;
  return (VOICE_ACCESS_BITS | VOICE_PERM.ManageRoles) & ~base;
}
