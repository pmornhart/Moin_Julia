import { describe, expect, it } from 'vitest';
import { AUTO_PERM } from './auto-channels.js';
import { FLIRTY_CHANNEL_NAME, findAdultRole, flirtyChannelOverwrites, planFlirtySetup } from './flirty-setup.js';

describe('Flirt-Ton per Knopf', () => {
  it('findet vorhandene 18+-Rollen', () => {
    expect(findAdultRole([{ id: '1', name: 'Mitglied' }, { id: '2', name: '🔞 18+' }])).toBe('2');
    expect(findAdultRole([{ id: '3', name: 'Ü18' }])).toBe('3');
    expect(findAdultRole([{ id: '4', name: 'Level 18' }])).toBeNull();
    expect(findAdultRole([{ id: '5', name: '18+', managed: true }])).toBeNull();
  });

  it('legt Rolle, Ordner und Kanal an, wenn nichts da ist', () => {
    const plan = planFlirtySetup({ currentRoleId: '', roles: [], channels: [] });
    expect('create' in plan.role).toBe(true);
    expect('create' in plan.category).toBe(true);
    expect(plan.channel).toEqual({ create: true });
  });

  it('übernimmt gewählte Rolle, vorhandenen Ordner und Kanal', () => {
    const plan = planFlirtySetup({
      currentRoleId: '9',
      roles: [{ id: '9', name: 'Erwachsene' }],
      channels: [
        { id: 'c', name: '🤖 Moin Julia', type: 4 },
        { id: 'f', name: FLIRTY_CHANNEL_NAME, type: 0 },
      ],
    });
    expect(plan).toEqual({ role: { id: '9' }, category: { id: 'c' }, channel: { id: 'f', fix: true } });
  });

  it('Kanal: @everyone sieht nichts, 18+-Rolle und Bot schon', () => {
    const ow = flirtyChannelOverwrites('g', 'bot', 'r');
    expect(BigInt(ow[0]!.deny) & AUTO_PERM.VIEW).toBe(AUTO_PERM.VIEW);
    expect(BigInt(ow[1]!.allow) & AUTO_PERM.SEND).toBe(AUTO_PERM.SEND);
    expect(ow[2]).toMatchObject({ id: 'bot', type: 1 });
  });
});
