import { describe, expect, it } from 'vitest';
import { ChannelType } from 'discord.js';
import { parseJuliaConfig } from '@moin/shared';
import { rankOf, shouldRecord, visibleActivity } from './server-context.js';

const now = Date.now();
const config = parseJuliaConfig({});
// Kanal „team“ sieht nur das Team, „chat“ alle
const channel = (id: string, name: string, teamOnly: boolean) => ({ id, name, permissionsFor: (m: { team: boolean }) => ({ has: () => !teamOnly || m.team }) });
const guild = { channels: { cache: new Map([['1', channel('1', 'chat', false)], ['2', channel('2', 'team', true)], ['3', channel('3', 'hier', false)]]) } };
const raw = [
  JSON.stringify({ c: '1', a: 'Tom', t: 'Hallo zusammen', at: now - 1000 }),
  JSON.stringify({ c: '2', a: 'Mod', t: 'Wir bannen Max morgen', at: now - 500 }),
  JSON.stringify({ c: '3', a: 'Anna', t: 'steht schon im Verlauf', at: now - 100 }),
  JSON.stringify({ c: '1', a: 'Alt', t: 'zu alt', at: now - 25 * 3600_000 }),
  'kaputt',
];

describe('Server-Wissen im Bot', () => {
  it('Mitglied sieht nur öffentliche Kanäle, ohne den aktuellen und ohne Altes', () => {
    const out = visibleActivity(raw, guild as never, { team: false } as never, ['3'], config, now);
    expect(out.map((a) => a.text)).toEqual(['Hallo zusammen']);
  });

  it('Team sieht auch Team-Kanäle', () => {
    const out = visibleActivity(raw, guild as never, { team: true } as never, ['3'], config, now);
    expect(out.map((a) => a.channel)).toEqual(['chat', 'team']);
  });

  it('ausgeschlossene Kanäle bleiben draußen', () => {
    const c = parseJuliaConfig({ serverKnowledge: { excludedChannelIds: ['100000000000000001'] } });
    const g = { channels: { cache: new Map([['100000000000000001', channel('100000000000000001', 'privat', false)]]) } };
    expect(visibleActivity([JSON.stringify({ c: '100000000000000001', a: 'A', t: 'x', at: now })], g as never, { team: false } as never, [], c, now)).toEqual([]);
  });

  it('merkt sich nichts aus 18+-Kanälen, privaten Threads oder wenn ausgeschaltet', () => {
    const msg = (ch: object) => ({ channel: { id: '5', isThread: () => false, ...ch } }) as never;
    expect(shouldRecord(msg({ type: ChannelType.GuildText, nsfw: false }), config)).toBe(true);
    expect(shouldRecord(msg({ type: ChannelType.GuildText, nsfw: true }), config)).toBe(false);
    expect(shouldRecord(msg({ type: ChannelType.PrivateThread }), config)).toBe(false);
    expect(shouldRecord(msg({ type: ChannelType.GuildText }), parseJuliaConfig({ serverKnowledge: { activity: false } }))).toBe(false);
  });

  it('Rang: Mod-Rechte → mod, Instanz-Admin mindestens admin', () => {
    const member = (perms: bigint[], id = 'u') => ({ id, guild: { ownerId: 'o' }, permissions: { has: (p: bigint) => perms.includes(p), any: (ps: bigint[]) => ps.some((p) => perms.includes(p)) } }) as never;
    expect(rankOf(member([]), null)).toBe('mitglied');
    expect(rankOf(member([1n << 40n]), null)).toBe('mod');
    expect(rankOf(member([], 'boss'), 'boss')).toBe('admin');
  });
});
