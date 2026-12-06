import { parseStreamerConfig } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamPointsEditor } from '@/components/StreamerPoints';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Chatbot – Punkte & Spiele' };

const LEADERBOARD_SIZE = 50;

export default async function StreamPointsPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  const board = async (platform: 'twitch' | 'kick') =>
    db().streamViewer.findMany({
      where: { guildId, platform },
      orderBy: [{ points: 'desc' }, { messages: 'desc' }],
      take: LEADERBOARD_SIZE,
      select: { id: true, displayName: true, points: true, messages: true },
    });
  const [twitch, kick] = await Promise.all([board('twitch'), board('kick')]);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Punkte & Spiele</h2>
      <StreamPointsEditor guildId={guildId} canEdit={canEdit} prefix={config.prefix} points={config.points} games={config.games} boards={{ twitch, kick }} />
    </>
  );
}
