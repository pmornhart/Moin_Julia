import { AUTO_CHANNELS, planAutoChannel, type AutoChannelKey, type AutoExistingChannel, type AutoRole } from '@moin/shared';
import { botRest, botUserId } from './discord';
import { cacheSet } from './redis';
import { DEMO_CHANNELS, DEMO_GUILD_ID } from './demo';

export interface AutoChannelResult {
  id: string;
  name: string;
  /** true = es gab den Kanal schon */
  reused: boolean;
  /** Name des Ordners (Kategorie), in den er kam */
  category: string | null;
}

/** Kanal nach Vorlage anlegen – im passenden Ordner, mit passenden Rechten (0.83.0). */
export async function createAutoChannel(guildId: string, key: AutoChannelKey, username: string): Promise<AutoChannelResult> {
  const preset = AUTO_CHANNELS[key];
  if (guildId === DEMO_GUILD_ID) {
    // Demo: vorhandene Demo-Kanäle erkennen wie auf einem echten Server, sonst erfundene ID
    const demoPlan = planAutoChannel(key, { guildId, botId: '1', channels: DEMO_CHANNELS.map((c) => ({ id: c.id, name: c.name, type: c.type })), roles: [] });
    if ('reuse' in demoPlan) return { ...demoPlan.reuse, reused: true, category: null };
    const id = `7${Date.now()}`.padEnd(18, '0').slice(0, 18);
    return { id, name: preset.name, reused: false, category: preset.kind === 'staff' ? '🛡️ Team' : '🤖 Moin Julia' };
  }
  const [channels, roles, botId] = await Promise.all([
    botRest<AutoExistingChannel[]>('GET', `/guilds/${guildId}/channels`),
    botRest<AutoRole[]>('GET', `/guilds/${guildId}/roles`),
    botUserId(),
  ]);
  const plan = planAutoChannel(key, { guildId, botId, channels: channels ?? [], roles: roles ?? [] });
  if ('reuse' in plan) return { ...plan.reuse, reused: true, category: null };
  const reason = `Kanal per Knopf im Dashboard (${username})`.slice(0, 200);
  let categoryId: string;
  let categoryName: string;
  if ('id' in plan.category) {
    categoryId = plan.category.id;
    categoryName = channels?.find((c) => c.id === categoryId)?.name ?? '';
  } else {
    const cat = await botRest<{ id: string; name: string }>('POST', `/guilds/${guildId}/channels`, plan.category.create, reason);
    categoryId = cat!.id;
    categoryName = cat!.name;
  }
  const created = await botRest<{ id: string; name: string }>('POST', `/guilds/${guildId}/channels`, { ...plan.channel, parent_id: categoryId }, reason);
  await cacheSet(`moin:dash:channels:${guildId}`, null, 1).catch(() => undefined);
  return { id: created!.id, name: created!.name, reused: false, category: categoryName };
}
