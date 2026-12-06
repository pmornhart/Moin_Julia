import { parseStreamerConfig } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamTimersEditor } from '@/components/StreamerEditors';
import { requireGuildAccess } from '@/lib/access';
import { getModuleRow } from '@/lib/modules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Timer' };

export default async function StreamTimersPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Timer</h2>
      <StreamTimersEditor guildId={guildId} canEdit={canEdit} timers={config.timers} />
    </>
  );
}
