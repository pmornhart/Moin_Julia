import { parseStreamerConfig } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { StreamTimersEditor } from '@/components/StreamerEditors';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { streamerTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Timer' };

export default async function StreamTimersPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const quotes = await db().streamQuote.count({ where: { guildId } });
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="timers" tabs={streamerTabs(guildId, { commands: config.commands.length, timers: config.timers.length, quotes })} />
      <StreamTimersEditor guildId={guildId} canEdit={canEdit} timers={config.timers} />
    </>
  );
}
