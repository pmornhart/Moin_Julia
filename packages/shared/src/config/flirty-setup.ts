import { AUTO_CHANNEL_CATEGORIES, AUTO_PERM, type AutoExistingChannel, type AutoOverwrite } from './auto-channels.js';

/**
 * Flirt-Ton per Knopf (0.86.1, Wunsch Philip): 18+-Rolle, altersbeschränkter Kanal nur für diese Rolle,
 * Panel zum Abholen der Rolle und die Julia-Einstellungen – alles auf einmal. Vorhandenes wird übernommen.
 */
export const FLIRTY_ROLE_NAME = '🔞 18+';
export const FLIRTY_ROLE_COLOR = 0xec4899;
export const FLIRTY_CHANNEL_NAME = 'flirt-ecke';
export const FLIRTY_PANEL_NAME = '🔞 18+-Rolle';

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Typische Namen für eine 18+-Rolle („18+“, „🔞 18+“, „Ü18“, „Ab 18“, „NSFW“) */
const ADULT_NAMES = new Set(['18', '18plus', 'ab18', 'ü18', 'ue18', 'u18plus', 'nsfw', 'adult', 'volljährig']);

export function findAdultRole(roles: readonly { id: string; name: string; managed?: boolean }[]): string | null {
  return roles.find((r) => !r.managed && ADULT_NAMES.has(norm(r.name)))?.id ?? null;
}

/** @everyone sieht nichts, die 18+-Rolle darf schreiben, der Bot alles Nötige */
export function flirtyChannelOverwrites(guildId: string, botId: string, roleId: string): AutoOverwrite[] {
  const P = AUTO_PERM;
  return [
    { id: guildId, type: 0, allow: '0', deny: String(P.VIEW) },
    { id: roleId, type: 0, allow: String(P.VIEW | P.SEND | P.HISTORY | P.EMBED | P.ATTACH | P.ADD_REACTIONS), deny: '0' },
    { id: botId, type: 1, allow: String(P.VIEW | P.SEND | P.HISTORY | P.EMBED | P.ATTACH | P.ADD_REACTIONS | P.MANAGE_CHANNELS), deny: '0' },
  ];
}

export interface FlirtyPlan {
  role: { id: string } | { create: { name: string; color: number; permissions: '0'; mentionable: false } };
  category: { id: string } | { create: { name: string; type: 4 } };
  channel: { id: string; fix: true } | { create: true };
}

export function planFlirtySetup(input: { currentRoleId: string; roles: readonly { id: string; name: string; managed?: boolean }[]; channels: readonly AutoExistingChannel[] }): FlirtyPlan {
  const keepRole = input.currentRoleId && input.roles.some((r) => r.id === input.currentRoleId) ? input.currentRoleId : null;
  const roleId = keepRole ?? findAdultRole(input.roles);
  const catName = AUTO_CHANNEL_CATEGORIES.public;
  const cat = input.channels.find((c) => c.type === 4 && norm(c.name) === norm(catName));
  const existing = input.channels.find((c) => c.type === 0 && norm(c.name) === norm(FLIRTY_CHANNEL_NAME));
  return {
    role: roleId ? { id: roleId } : { create: { name: FLIRTY_ROLE_NAME, color: FLIRTY_ROLE_COLOR, permissions: '0', mentionable: false } },
    category: cat ? { id: cat.id } : { create: { name: catName, type: 4 } },
    channel: existing ? { id: existing.id, fix: true } : { create: true },
  };
}

/** Text des Panels zum Abholen der Rolle */
export const FLIRTY_PANEL_TEXT = {
  title: '🔞 Ab 18',
  description:
    'Nur wenn du **mindestens 18 Jahre alt** bist: Klick auf den Knopf, dann siehst du den Kanal #flirt-ecke. Dort darf Julia mit dir flirten – verspielt und charmant, nie explizit, und erst nachdem du selbst zugestimmt hast.\n\nNochmal klicken gibt die Rolle wieder ab.',
};
