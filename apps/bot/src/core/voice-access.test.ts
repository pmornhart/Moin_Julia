import { describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits as F } from 'discord.js';
import { ensureVoiceAccess, isVoiceAccessChannel } from './voice-access.js';

const G = '100000000000000001';
const ME = '200000000000000002';

function fakeChannel(everyoneDeny: bigint, base: bigint) {
  const put = vi.fn(async () => undefined);
  const ow = new Map([[G, { id: G, type: 0, allow: { bitfield: 0n }, deny: { bitfield: everyoneDeny } }]]);
  return {
    put,
    channel: {
      id: '300000000000000003',
      type: 2,
      permissionOverwrites: { cache: ow },
      guild: { id: G, members: { me: { id: ME, permissions: { bitfield: base }, roles: { cache: new Map() } } } },
      client: { rest: { put } },
    },
  };
}

const ALL = F.ViewChannel | F.Connect | F.Speak | F.UseVAD | F.SendMessages | F.EmbedLinks | F.AttachFiles | F.ReadMessageHistory | F.ManageRoles;

describe('Sprachkanal-Zugang (Bot)', () => {
  it('erkennt Sprach- und Bühnenkanäle', () => {
    expect(isVoiceAccessChannel({ type: 2 })).toBe(true);
    expect(isVoiceAccessChannel({ type: 13 })).toBe(true);
    expect(isVoiceAccessChannel({ type: 0 })).toBe(false);
  });

  it('setzt eine Ausnahme nur für den Bot, wenn Sprechen verboten ist', async () => {
    const { channel, put } = fakeChannel(F.Speak, ALL);
    expect(await ensureVoiceAccess(channel)).toBe('fixed');
    expect(put).toHaveBeenCalledOnce();
    const [route, opts] = put.mock.calls[0] as unknown as [string, { body: { type: number; allow: string } }];
    expect(route).toContain(ME);
    expect(opts.body.type).toBe(1);
    expect(BigInt(opts.body.allow) & F.Speak).toBe(F.Speak);
  });

  it('nichts zu tun / Attrappe ohne Daten → kein Aufruf, kein Fehler', async () => {
    const { channel, put } = fakeChannel(0n, ALL);
    expect(await ensureVoiceAccess(channel)).toBe('ok');
    expect(put).not.toHaveBeenCalled();
    expect(await ensureVoiceAccess({ id: 'x', type: 2 })).toBe('skipped');
  });
});
