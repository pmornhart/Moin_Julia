import { parseStreamerConfig, streamerEventLogKey, streamerStatusKey, type StreamEventLogEntry, type StreamerStatus } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamEventsEditor } from '@/components/StreamerEvents';
import { requireGuildAccess } from '@/lib/access';
import { getModuleRow } from '@/lib/modules';
import { cacheGet, getJsonList } from '@/lib/redis';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Events' };

export default async function StreamEventsPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const [log, status] = await Promise.all([getJsonList<StreamEventLogEntry>(streamerEventLogKey(guildId)), cacheGet<StreamerStatus>(streamerStatusKey(guildId))]);
  const problems = (['twitch', 'kick'] as const).flatMap((p) => (status?.[p]?.eventsError ? [{ platform: p, error: status[p]!.eventsError! }] : []));
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Events im Chat</h2>
      <StreamEventsEditor guildId={guildId} canEdit={canEdit} events={config.events} pointsName={config.points.enabled ? config.points.name : null} log={log} problems={problems} />
    </>
  );
}
