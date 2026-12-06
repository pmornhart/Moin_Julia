import { parseStreamerConfig } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamCommandsEditor } from '@/components/StreamerEditors';
import { requireGuildAccess } from '@/lib/access';
import { getModuleRow } from '@/lib/modules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Befehle' };

export default async function StreamCommandsPage({ params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Eigene Befehle</h2>
      <StreamCommandsEditor guildId={guildId} canEdit={canEdit} prefix={config.prefix} commands={config.commands} />
    </>
  );
}
