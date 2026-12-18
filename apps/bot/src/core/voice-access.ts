import { Routes, type GuildBasedChannel } from 'discord.js';
import { VOICE_ACCESS_CHANNEL_TYPES, planVoiceAccess, type PermOverwrite } from '@moin/shared';

/**
 * Julia/der Bot kommt in jeden Sprachkanal (0.80.0): fehlen dem Bot in einem Sprach-/Bühnenkanal
 * Verbinden, Sprechen, Sprachaktivierung oder der Sprach-Chat, setzt er sich selbst eine Ausnahme –
 * nur für sich, die Rechte anderer bleiben unberührt. Wirft nie (auch bei Test-Attrappen nicht).
 */
export type VoiceAccessResult = 'ok' | 'fixed' | 'blocked' | 'skipped';

export function isVoiceAccessChannel(channel: { type?: number } | null | undefined): boolean {
  return !!channel && (VOICE_ACCESS_CHANNEL_TYPES as readonly number[]).includes(channel.type ?? -1);
}

export async function ensureVoiceAccess(channel: GuildBasedChannel | { [k: string]: unknown }, reason = 'Julia: Zugang zum Sprachkanal'): Promise<VoiceAccessResult> {
  try {
    const c = channel as GuildBasedChannel;
    if (!isVoiceAccessChannel(c) || !('permissionOverwrites' in c) || !c.permissionOverwrites?.cache) return 'skipped';
    const me = c.guild?.members?.me;
    if (!me) return 'skipped';
    const overwrites: PermOverwrite[] = [...c.permissionOverwrites.cache.values()].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() }));
    const plan = planVoiceAccess(c.guild.id, me.permissions.bitfield, me.id, [...me.roles.cache.keys()], overwrites);
    if (plan.status !== 'fix' || !plan.overwrite) return plan.status === 'ok' ? 'ok' : 'blocked';
    await c.client.rest.put(Routes.channelPermission(c.id, me.id), { body: { type: 1, allow: plan.overwrite.allow, deny: plan.overwrite.deny }, reason });
    return 'fixed';
  } catch {
    return 'blocked';
  }
}
