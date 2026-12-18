import { describe, expect, it } from 'vitest';
import { AUTO_CHANNELS, AUTO_PERM, autoOverwrites, isAutoChannelKey, planAutoChannel, staffRoleIds } from './auto-channels.js';

const G = '100000000000000001';
const BOT = '100000000000000999';
const roles = [
  { id: G, permissions: '1024' },
  { id: '100000000000000010', permissions: String(AUTO_PERM.ADMIN) },
  { id: '100000000000000011', permissions: String(AUTO_PERM.MANAGE_MESSAGES) },
  { id: '100000000000000012', permissions: '0' },
  { id: '100000000000000013', permissions: String(AUTO_PERM.ADMIN), managed: true },
];

describe('Kanäle per Knopf (0.83.0)', () => {
  it('nur bekannte Vorlagen sind erlaubt', () => {
    expect(isAutoChannelKey('levelUp')).toBe(true);
    expect(isAutoChannelKey('toString')).toBe(false);
    expect(isAutoChannelKey('../x')).toBe(false);
  });

  it('Team-Rollen: Admin und Moderatoren, keine Bot-Rollen, nicht @everyone', () => {
    expect(staffRoleIds(G, roles)).toEqual(['100000000000000010', '100000000000000011']);
  });

  it('vorhandener Kanal mit gleichem Namen wird genommen (auch mit Emoji/Großschreibung)', () => {
    const plan = planAutoChannel('levelUp', { guildId: G, botId: BOT, roles, channels: [{ id: '5', name: '⭐・Level-Ups', type: 0 }] });
    expect(plan).toEqual({ reuse: { id: '5', name: '⭐・Level-Ups' } });
  });

  it('neuer öffentlicher Kanal: Ordner „🤖 Moin Julia“ wird angelegt, Kanal nur lesbar', () => {
    const plan = planAutoChannel('levelUp', { guildId: G, botId: BOT, roles, channels: [] });
    if ('reuse' in plan) throw new Error('erwartet: neu');
    expect(plan.category).toMatchObject({ create: { name: '🤖 Moin Julia', type: 4 } });
    expect(plan.channel.name).toBe('level-ups');
    const everyone = plan.channel.permission_overwrites.find((o) => o.id === G)!;
    expect(BigInt(everyone.deny) & AUTO_PERM.SEND).toBe(AUTO_PERM.SEND);
    expect(BigInt(everyone.deny) & AUTO_PERM.VIEW).toBe(0n);
    expect(plan.channel.permission_overwrites.find((o) => o.id === BOT)!.type).toBe(1);
  });

  it('Team-Kanal: vorhandener Ordner „🛡️ Team“ wird genutzt, @everyone sieht nichts, Team schon', () => {
    const plan = planAutoChannel('modLog', { guildId: G, botId: BOT, roles, channels: [{ id: '77', name: '🛡️ team', type: 4 }] });
    if ('reuse' in plan) throw new Error('erwartet: neu');
    expect(plan.category).toEqual({ id: '77' });
    const ow = plan.channel.permission_overwrites;
    expect(BigInt(ow.find((o) => o.id === G)!.deny) & AUTO_PERM.VIEW).toBe(AUTO_PERM.VIEW);
    expect(ow.filter((o) => o.type === 0 && o.id !== G).map((o) => o.id)).toEqual(['100000000000000010', '100000000000000011']);
  });

  it('jede Vorlage hat einen gültigen Discord-Kanalnamen', () => {
    for (const p of Object.values(AUTO_CHANNELS)) expect(p.name).toMatch(/^[\p{Ll}\p{N}-]{2,100}$/u);
    expect(autoOverwrites('public', G, BOT, [])).toHaveLength(1);
  });
});
