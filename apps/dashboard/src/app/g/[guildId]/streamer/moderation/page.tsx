import { parseStreamerConfig, streamerModLogKey, type StreamModLogEntry } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { StreamModerationEditor } from '@/components/StreamerModeration';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { getJsonList } from '@/lib/redis';
import { streamerTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Moderation' };

export default async function StreamModerationPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const [quotes, log] = await Promise.all([db().streamQuote.count({ where: { guildId } }), getJsonList<StreamModLogEntry>(streamerModLogKey(guildId))]);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="moderation" tabs={streamerTabs(guildId, { commands: config.commands.length, timers: config.timers.length, quotes })} />
      <StreamModerationEditor guildId={guildId} canEdit={canEdit} moderation={config.moderation} prefix={config.prefix} log={log} />
    </>
  );
}
