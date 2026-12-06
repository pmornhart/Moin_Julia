import { parseStreamerConfig } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { StreamQuotesList } from '@/components/StreamerEditors';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { streamerTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Zitate & Zähler' };

export default async function StreamQuotesPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const [quotes, counters] = await Promise.all([
    db().streamQuote.findMany({ where: { guildId }, orderBy: { number: 'asc' }, take: 1000 }),
    db().streamCounter.findMany({ where: { guildId }, orderBy: { name: 'asc' } }),
  ]);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="quotes" tabs={streamerTabs(guildId, { commands: config.commands.length, timers: config.timers.length, quotes: quotes.length })} />
      <StreamQuotesList
        guildId={guildId}
        canEdit={canEdit}
        prefix={config.prefix}
        quotes={quotes.map((q) => ({ number: q.number, text: q.text, addedBy: q.addedBy, platform: q.platform, createdAt: q.createdAt.toISOString() }))}
        counters={counters.map((c) => ({ name: c.name, value: c.value }))}
      />
    </>
  );
}
