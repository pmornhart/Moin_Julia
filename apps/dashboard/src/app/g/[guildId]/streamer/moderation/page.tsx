import { parseStreamerConfig, streamerModLogKey, type StreamModLogEntry } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamModerationEditor } from '@/components/StreamerModeration';
import { requireGuildAccess } from '@/lib/access';
import { getModuleRow } from '@/lib/modules';
import { getJsonList } from '@/lib/redis';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Moderation' };

export default async function StreamModerationPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const log = await getJsonList<StreamModLogEntry>(streamerModLogKey(guildId));
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Chat-Moderation</h2>
      <StreamModerationEditor guildId={guildId} canEdit={canEdit} moderation={config.moderation} prefix={config.prefix} log={log} />
    </>
  );
}
