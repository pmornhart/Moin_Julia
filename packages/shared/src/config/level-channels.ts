import { AUTO_PERM, type AutoExistingChannel, type AutoOverwrite } from './auto-channels.js';

/**
 * Freischalt-Kanäle je Level (0.85.1, Wunsch Philip): pro Level ein Text-Chat und ein Sprachkanal, die nur
 * Mitglieder mit der passenden Level-Rolle (oder einer höheren) sehen. Alles in einem Ordner „🔓 Level-Bereiche“.
 * Vorhandene Kanäle gleichen Namens werden übernommen und bekommen die richtigen Rechte.
 */

export const LEVEL_CATEGORY_NAME = '🔓 Level-Bereiche';
export const levelTextName = (level: number) => `level-${level}-chat`;
export const levelVoiceName = (level: number) => `🔊 Level ${level}`;

const P = AUTO_PERM;
const SPEAK = 1n << 21n;
const CONNECT = 1n << 20n;
const STREAM = 1n << 9n;
const USE_VAD = 1n << 25n;

/** Was Mitglieder mit der Level-Rolle dürfen */
const MEMBER_TEXT = P.VIEW | P.SEND | P.EMBED | P.ATTACH | P.HISTORY | P.ADD_REACTIONS | P.SEND_IN_THREADS;
const MEMBER_VOICE = P.VIEW | CONNECT | SPEAK | STREAM | USE_VAD | P.SEND | P.HISTORY;
const BOT = P.VIEW | P.SEND | P.EMBED | P.HISTORY | CONNECT | SPEAK | P.MANAGE_CHANNELS;

export interface LevelChannelItem {
  level: number;
  kind: 'text' | 'voice';
  name: string;
  /** vorhandener Kanal, der übernommen wird */
  existingId: string | null;
  permission_overwrites: AutoOverwrite[];
}

export interface LevelChannelPlan {
  category: { id: string } | { create: { name: string; type: 4; permission_overwrites: AutoOverwrite[] } };
  items: LevelChannelItem[];
  /** Level ohne Rolle – dafür gibt es keine Kanäle */
  missingRoles: number[];
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Rechte eines Level-Kanals: alle sehen nichts, Rolle dieses Levels und aller höheren sehen/dürfen alles */
export function levelOverwrites(level: number, kind: 'text' | 'voice', guildId: string, botId: string, rewards: readonly { level: number; roleId: string }[]): AutoOverwrite[] {
  const allow = String(kind === 'text' ? MEMBER_TEXT : MEMBER_VOICE);
  const roles = [...new Set(rewards.filter((r) => r.level >= level).map((r) => r.roleId))];
  return [
    { id: guildId, type: 0, allow: '0', deny: String(P.VIEW | CONNECT) },
    ...roles.map((id): AutoOverwrite => ({ id, type: 0, allow, deny: '0' })),
    { id: botId, type: 1, allow: String(BOT), deny: '0' },
  ];
}

export function planLevelChannels(input: {
  levels: readonly number[];
  text: boolean;
  voice: boolean;
  guildId: string;
  botId: string;
  rewards: readonly { level: number; roleId: string }[];
  channels: readonly AutoExistingChannel[];
}): LevelChannelPlan {
  const { guildId, botId, rewards } = input;
  const levels = [...new Set(input.levels)].filter((l) => l > 0).sort((a, b) => a - b);
  const withRole = levels.filter((l) => rewards.some((r) => r.level === l));
  const existingCat = input.channels.find((c) => c.type === 4 && norm(c.name) === norm(LEVEL_CATEGORY_NAME));
  const minLevel = withRole[0] ?? 0;
  const category: LevelChannelPlan['category'] = existingCat
    ? { id: existingCat.id }
    : { create: { name: LEVEL_CATEGORY_NAME, type: 4, permission_overwrites: levelOverwrites(minLevel, 'text', guildId, botId, rewards).map((o) => (o.type === 0 && o.id !== guildId ? { ...o, allow: String(P.VIEW) } : o)) } };
  const find = (name: string, types: number[]) => input.channels.find((c) => types.includes(c.type) && norm(c.name) === norm(name))?.id ?? null;
  const items: LevelChannelItem[] = [];
  for (const level of withRole) {
    if (input.text) items.push({ level, kind: 'text', name: levelTextName(level), existingId: find(levelTextName(level), [0, 5]), permission_overwrites: levelOverwrites(level, 'text', guildId, botId, rewards) });
    if (input.voice) items.push({ level, kind: 'voice', name: levelVoiceName(level), existingId: find(levelVoiceName(level), [2, 13]), permission_overwrites: levelOverwrites(level, 'voice', guildId, botId, rewards) });
  }
  return { category, items, missingRoles: levels.filter((l) => !withRole.includes(l)) };
}
