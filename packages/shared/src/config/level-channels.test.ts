import { describe, expect, it } from 'vitest';
import { LEVEL_CATEGORY_NAME, levelOverwrites, planLevelChannels } from './level-channels.js';

const rewards = [
  { level: 5, roleId: 'r5' },
  { level: 10, roleId: 'r10' },
  { level: 20, roleId: 'r20' },
];

describe('Level-Kanäle', () => {
  it('Kanal ab Level 10: @everyone gesperrt, Level 10 und höher frei, Level 5 nicht', () => {
    const ow = levelOverwrites(10, 'text', 'g', 'bot', rewards);
    const ids = ow.map((o) => o.id);
    expect(ow[0]).toMatchObject({ id: 'g', allow: '0' });
    expect(BigInt(ow[0]!.deny) > 0n).toBe(true);
    expect(ids).toContain('r10');
    expect(ids).toContain('r20');
    expect(ids).not.toContain('r5');
    expect(ow.at(-1)).toMatchObject({ id: 'bot', type: 1 });
  });

  it('plant Text + Sprache je Level und nutzt vorhandenen Ordner und Kanal', () => {
    const plan = planLevelChannels({
      levels: [10, 5, 7],
      text: true,
      voice: true,
      guildId: 'g',
      botId: 'bot',
      rewards,
      channels: [
        { id: 'cat', name: LEVEL_CATEGORY_NAME, type: 4 },
        { id: 'old', name: 'Level-5-Chat', type: 0 },
      ],
    });
    expect(plan.category).toEqual({ id: 'cat' });
    expect(plan.items.map((i) => `${i.level}:${i.kind}`)).toEqual(['5:text', '5:voice', '10:text', '10:voice']);
    expect(plan.items[0]!.existingId).toBe('old');
    expect(plan.items[1]!.existingId).toBeNull();
    expect(plan.missingRoles).toEqual([7]);
  });

  it('legt den Ordner an, wenn er fehlt', () => {
    const plan = planLevelChannels({ levels: [20], text: true, voice: false, guildId: 'g', botId: 'bot', rewards, channels: [] });
    expect('create' in plan.category && plan.category.create.name).toBe(LEVEL_CATEGORY_NAME);
    expect(plan.items).toHaveLength(1);
  });
});
