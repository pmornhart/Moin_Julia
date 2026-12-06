import { parseStreamerConfig, type StreamGiveawayWinner } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamGiveaways } from '@/components/StreamerGiveaways';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Chatbot – Giveaways' };

const HISTORY = 10;

export default async function StreamGiveawaysPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const rows = await db().streamGiveaway.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY,
    include: { entries: { orderBy: { createdAt: 'asc' }, select: { platform: true, displayName: true } } },
  });
  const list = rows.map((g) => ({
    id: g.id,
    title: g.title,
    keyword: g.keyword,
    cost: g.cost,
    open: g.open,
    createdAt: g.createdAt.toISOString(),
    winners: (Array.isArray(g.winners) ? g.winners : []) as unknown as StreamGiveawayWinner[],
    entries: g.entries,
  }));
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Giveaways</h2>
      <StreamGiveaways guildId={guildId} canEdit={canEdit} pointsName={config.points.enabled ? config.points.name : null} giveaways={list} />
    </>
  );
}
