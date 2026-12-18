import { describe, expect, it } from 'vitest';
import { levelRoleColor, levelRoleName, levelRolePositions, mergeLevelRewards, parseLevelList, planLevelRoles } from './level-roles.js';

describe('Level-Rollen', () => {
  it('liest Level-Listen', () => {
    expect(parseLevelList('10, 5 20;5 0 999 abc 30')).toEqual([5, 10, 20, 30]);
    expect(parseLevelList('')).toEqual([]);
    expect(parseLevelList(Array.from({ length: 40 }, (_, i) => i + 1).join(','))).toHaveLength(25);
  });

  it('baut Namen aus der Vorlage', () => {
    expect(levelRoleName('Level {level}', 5)).toBe('Level 5');
    expect(levelRoleName('⭐ Stufe', 10)).toBe('⭐ Stufe 10');
    expect(levelRoleName('  ', 3)).toBe('Level 3');
    expect(levelRoleName('x'.repeat(200) + '{level}', 1)).toHaveLength(100);
  });

  it('Farbverlauf von grün nach gold', () => {
    expect(levelRoleColor(0, 4)).toBe(0x2ecc71);
    expect(levelRoleColor(3, 4)).toBe(0xf1c40f);
    expect(levelRoleColor(0, 1)).toBe(0xf1c40f);
    const mid = levelRoleColor(1, 3);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThanOrEqual(0xffffff);
  });

  it('plant neu/wiederverwenden, höchstes Level zuerst', () => {
    const plan = planLevelRoles([10, 5, 20], 'Level {level}', [{ id: '111', name: 'level 10' }, { id: '222', name: 'Level 5', managed: true }]);
    expect(plan.map((p) => p.level)).toEqual([20, 10, 5]);
    expect(plan[1]!.existingId).toBe('111');
    expect(plan[2]!.existingId).toBeUndefined();
  });

  it('übernimmt Belohnungen und ersetzt gleiche Level', () => {
    const out = mergeLevelRewards([{ level: 5, roleId: '1'.repeat(18) }, { level: 7, roleId: '2'.repeat(18) }], [{ level: 5, roleId: '3'.repeat(18) }, { level: 1, roleId: '4'.repeat(18) }]);
    expect(out).toEqual([{ level: 1, roleId: '4'.repeat(18) }, { level: 5, roleId: '3'.repeat(18) }, { level: 7, roleId: '2'.repeat(18) }]);
  });

  it('sortiert höhere Level nach oben, andere Rollen bleiben', () => {
    const roles = [{ id: 'a', position: 5 }, { id: 'x', position: 4 }, { id: 'b', position: 3 }, { id: 'c', position: 1 }];
    const lv = new Map([['a', 5], ['b', 20], ['c', 10]]);
    expect(levelRolePositions(roles, lv)).toEqual([{ id: 'b', position: 5 }, { id: 'c', position: 3 }, { id: 'a', position: 1 }]);
    expect(levelRolePositions([{ id: 'b', position: 2 }, { id: 'a', position: 1 }], lv)).toEqual([]);
  });
});

describe('Chat- und Voice-Level (0.81.0)', () => {
  it('Meldung mit {art}/{symbol} und eigene Rollen je Art', async () => {
    const { fillLevelText, trackRewardRoles, DEFAULT_TRACK_LEVEL_UP_TEXT, parseLevelConfig } = await import('./level.js');
    expect(fillLevelText(DEFAULT_TRACK_LEVEL_UP_TEXT, { user: '@a', name: 'A', level: 3, server: 'S', track: 'voice' })).toBe('🎙️ GG @a, du bist jetzt **Voice-Level 3**!');
    expect(fillLevelText('{art}', { user: '', name: '', level: 1, server: '' })).toBe('Gesamt');
    const c = parseLevelConfig({ rewards: [{ level: 1, roleId: '1'.repeat(18) }], textRewards: [{ level: 2, roleId: '2'.repeat(18) }] });
    expect(trackRewardRoles(c, 'text', 2).give).toEqual(['2'.repeat(18)]);
    expect(trackRewardRoles(c, 'voice', 9)).toEqual({ give: [], take: [] });
    expect(trackRewardRoles(c, 'total', 1).give).toEqual(['1'.repeat(18)]);
  });
});
