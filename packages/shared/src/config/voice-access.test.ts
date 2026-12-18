import { describe, expect, it } from 'vitest';
import { VOICE_ACCESS_BITS, VOICE_PERM as P, basePermissions, channelPermissions, missingGuildVoicePerms, permLabels, planVoiceAccess } from './voice-access.js';

const G = '100000000000000001';
const BOT = '200000000000000002';
const BOTROLE = '300000000000000003';
const MOD = '400000000000000004';
const full = (VOICE_ACCESS_BITS | P.ManageRoles).toString();
const roles = [{ id: G, permissions: '0' }, { id: BOTROLE, permissions: full }];

describe('Sprachkanal-Zugang', () => {
  it('rechnet Grundrechte zusammen', () => {
    expect(basePermissions(G, roles, [BOTROLE])).toBe(VOICE_ACCESS_BITS | P.ManageRoles);
    expect(basePermissions(G, roles, [])).toBe(0n);
  });

  it('Kanal-Ausnahmen: @everyone, Rolle, Mitglied', () => {
    const base = VOICE_ACCESS_BITS | P.ManageRoles;
    const ow = [
      { id: G, type: 0, allow: '0', deny: P.Speak.toString() },
      { id: BOTROLE, type: 0, allow: '0', deny: P.Connect.toString() },
      { id: BOT, type: 1, allow: P.Connect.toString(), deny: '0' },
    ];
    const eff = channelPermissions(G, base, BOT, [BOTROLE], ow);
    expect(eff & P.Speak).toBe(0n);
    expect(eff & P.Connect).toBe(P.Connect);
    expect(channelPermissions(G, base, BOT, [BOTROLE], [{ id: G, type: 0, allow: '0', deny: P.ViewChannel.toString() }])).toBe(0n);
  });

  it('alles da → ok, Administrator → ok', () => {
    expect(planVoiceAccess(G, VOICE_ACCESS_BITS | P.ManageRoles, BOT, [BOTROLE], []).status).toBe('ok');
    expect(planVoiceAccess(G, P.Administrator, BOT, [], [{ id: G, type: 0, allow: '0', deny: P.ViewChannel.toString() }]).status).toBe('ok');
  });

  it('fehlende Rechte → Ausnahme für den Bot, vorhandene Verbote werden aufgehoben', () => {
    const base = VOICE_ACCESS_BITS | P.ManageRoles;
    const ow = [
      { id: G, type: 0, allow: '0', deny: (P.Speak | P.SendMessages).toString() },
      { id: BOT, type: 1, allow: '0', deny: P.Speak.toString() },
    ];
    const plan = planVoiceAccess(G, base, BOT, [BOTROLE], ow);
    expect(plan.status).toBe('fix');
    expect(plan.missing).toBe(P.Speak | P.SendMessages);
    expect(BigInt(plan.overwrite!.allow)).toBe(P.Speak | P.SendMessages);
    expect(BigInt(plan.overwrite!.deny)).toBe(0n);
    // nach der Reparatur passt alles
    const after = ow.map((o) => (o.id === BOT ? { ...o, ...plan.overwrite! } : o));
    expect(planVoiceAccess(G, base, BOT, [BOTROLE], after).status).toBe('ok');
  });

  it('versteckt / ohne „Rollen verwalten“ / server-weit fehlend → blockiert', () => {
    const base = VOICE_ACCESS_BITS | P.ManageRoles;
    expect(planVoiceAccess(G, base, BOT, [BOTROLE], [{ id: BOTROLE, type: 0, allow: '0', deny: P.ViewChannel.toString() }]).status).toBe('blocked');
    const noManage = planVoiceAccess(G, base, BOT, [BOTROLE], [{ id: G, type: 0, allow: '0', deny: (P.ManageRoles | P.Speak).toString() }]);
    expect(noManage.status).toBe('blocked');
    const noVad = planVoiceAccess(G, base & ~P.UseVAD, BOT, [BOTROLE], []);
    expect(noVad.status).toBe('blocked');
    expect(noVad.notGrantable).toBe(P.UseVAD);
  });

  it('teilweise reparierbar: nur server-weit vorhandene Rechte werden erlaubt', () => {
    const base = (VOICE_ACCESS_BITS | P.ManageRoles) & ~P.UseVAD;
    const plan = planVoiceAccess(G, base, BOT, [], [{ id: G, type: 0, allow: '0', deny: P.Connect.toString() }, { id: MOD, type: 0, allow: '0', deny: '0' }]);
    expect(plan.status).toBe('fix');
    expect(BigInt(plan.overwrite!.allow)).toBe(P.Connect);
    expect(plan.notGrantable).toBe(P.UseVAD);
  });

  it('server-weit fehlende Rechte und Namen', () => {
    expect(missingGuildVoicePerms(P.Administrator)).toBe(0n);
    expect(permLabels(missingGuildVoicePerms(VOICE_ACCESS_BITS))).toEqual(['Rollen verwalten']);
  });
});
