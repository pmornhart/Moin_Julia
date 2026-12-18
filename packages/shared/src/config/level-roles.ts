/**
 * Level-Rollen automatisch erstellen (Wunsch Philip, 18.12.): ein Knopf unter Level → Belohnungen legt für
 * eine Liste von Leveln Rollen an (Farbverlauf, keine Rechte), sortiert sie (höheres Level weiter oben)
 * und trägt sie als Belohnung ein. Gleichnamige Rollen werden wiederverwendet statt doppelt angelegt.
 */
import type { LevelReward } from './level.js';

export const DEFAULT_LEVEL_ROLE_LEVELS = [5, 10, 20, 30, 50] as const;
export const DEFAULT_LEVEL_ROLE_NAME = 'Level {level}';
export const MAX_LEVEL_ROLES = 25;

/** "5, 10 20;30" → [5, 10, 20, 30] (sortiert, ohne Doppelte, 1–500, höchstens 25) */
export function parseLevelList(text: string): number[] {
  const nums = (text.match(/\d+/g) ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 500);
  return [...new Set(nums)].sort((a, b) => a - b).slice(0, MAX_LEVEL_ROLES);
}

/** Rollenname aus der Vorlage – ohne {level} wird die Zahl angehängt, Discord erlaubt höchstens 100 Zeichen */
export function levelRoleName(template: string, level: number): string {
  const t = template.trim() || DEFAULT_LEVEL_ROLE_NAME;
  const name = t.includes('{level}') ? t.replaceAll('{level}', String(level)) : `${t} ${level}`;
  return name.slice(0, 100);
}

/** Farbverlauf grün → blau → lila → gold (niedriges → hohes Level) */
const COLOR_STOPS = [0x2ecc71, 0x3498db, 0x9b59b6, 0xf1c40f] as const;

export function levelRoleColor(index: number, count: number): number {
  if (count <= 1) return COLOR_STOPS[COLOR_STOPS.length - 1]!;
  const t = Math.min(1, Math.max(0, index / (count - 1))) * (COLOR_STOPS.length - 1);
  const i = Math.min(COLOR_STOPS.length - 2, Math.floor(t));
  const f = t - i;
  const a = COLOR_STOPS[i]!;
  const b = COLOR_STOPS[i + 1]!;
  const ch = (shift: number) => Math.round(((a >> shift) & 0xff) * (1 - f) + ((b >> shift) & 0xff) * f);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export interface LevelRolePlanItem {
  level: number;
  name: string;
  color: number;
  /** vorhandene Rolle mit gleichem Namen (wird wiederverwendet) */
  existingId?: string;
}

/**
 * Plan: welche Rollen neu angelegt und welche wiederverwendet werden.
 * Reihenfolge absteigend (höchstes Level zuerst) – neue Rollen landen bei Discord ganz unten,
 * so stehen sie nach dem Anlegen schon richtig herum.
 */
export function planLevelRoles(levels: readonly number[], template: string, existing: readonly { id: string; name: string; managed?: boolean }[]): LevelRolePlanItem[] {
  const sorted = [...new Set(levels)].sort((a, b) => a - b);
  const byName = new Map<string, string>();
  for (const r of existing) if (!r.managed && !byName.has(r.name.toLowerCase())) byName.set(r.name.toLowerCase(), r.id);
  return sorted
    .map((level, i) => {
      const name = levelRoleName(template, level);
      const existingId = byName.get(name.toLowerCase());
      return { level, name, color: levelRoleColor(i, sorted.length), ...(existingId ? { existingId } : {}) };
    })
    .reverse();
}

/** Neue Zuordnungen in die Belohnungen übernehmen: gleiches Level wird ersetzt, sortiert, höchstens 50 */
export function mergeLevelRewards(current: readonly LevelReward[], added: readonly LevelReward[]): LevelReward[] {
  const map = new Map<number, string>();
  for (const r of current) map.set(r.level, r.roleId);
  for (const r of added) map.set(r.level, r.roleId);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).slice(0, 50).map(([level, roleId]) => ({ level, roleId }));
}

/**
 * Neue Positionen, damit höhere Level über niedrigeren stehen. Es werden nur die Plätze getauscht,
 * die die Level-Rollen schon haben – andere Rollen bleiben, wo sie sind.
 */
export function levelRolePositions(roles: readonly { id: string; position: number }[], levelByRole: ReadonlyMap<string, number>): { id: string; position: number }[] {
  const subset = roles.filter((r) => levelByRole.has(r.id));
  const slots = subset.map((r) => r.position).sort((a, b) => b - a);
  const order = [...subset].sort((a, b) => levelByRole.get(b.id)! - levelByRole.get(a.id)!);
  const pos = new Map(subset.map((r) => [r.id, r.position]));
  return order.map((r, i) => ({ id: r.id, position: slots[i]! })).filter((p) => pos.get(p.id) !== p.position);
}
