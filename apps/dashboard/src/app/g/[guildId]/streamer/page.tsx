import { parseStreamerConfig, STREAM_PLATFORMS, streamerStatusKey, type StreamerStatus } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { StreamerPanel, type StreamAccountView } from '@/components/StreamerPanel';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { cacheGet } from '@/lib/redis';
import { kickWebhookUrl, streamerCallbackUrl, streamerCreds } from '@/lib/streamer';
import { streamerTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus' };

export default async function StreamerPage({ params, searchParams }: { params: Promise<{ guildId: string }>; searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const { guildId } = await params;
  const notice = await searchParams;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  // Nur die Anzeige-Daten – Tokens verlassen den Server nie
  const config = parseStreamerConfig(row.config);
  const [accounts, status, callback, webhook, twitchApp, kickApp, quotes] = await Promise.all([
    db().streamAccount.findMany({ where: { guildId }, select: { platform: true, role: true, login: true, displayName: true, updatedAt: true } }),
    cacheGet<StreamerStatus>(streamerStatusKey(guildId)),
    streamerCallbackUrl(),
    kickWebhookUrl(),
    streamerCreds(guildId, 'twitch'),
    streamerCreds(guildId, 'kick'),
    db().streamQuote.count({ where: { guildId } }),
  ]);
  const views: StreamAccountView[] = accounts.map((a) => ({ platform: a.platform as StreamAccountView['platform'], role: a.role as StreamAccountView['role'], login: a.login, displayName: a.displayName }));

  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="connect" tabs={streamerTabs(guildId, { commands: config.commands.length, timers: config.timers.length, quotes })} />
      {!row.enabled && (
        <p className="mb-6 rounded-xl border border-sun-400/40 bg-sun-400/10 px-4 py-3 text-sm">
          Das Modul ist aus – du kannst schon alles verbinden, Julia geht in den Chat, sobald du es oben einschaltest.
        </p>
      )}
      {notice.ok && <p className="mb-6 rounded-xl border border-sea-400/40 bg-sea-400/10 px-4 py-3 text-sm">✅ {notice.ok}</p>}
      {notice.fehler && <p className="mb-6 rounded-xl border border-danger-500/40 bg-danger-500/10 px-4 py-3 text-sm">⚠️ {notice.fehler}</p>}
      <StreamerPanel
        guildId={guildId}
        canEdit={canEdit}
        config={config}
        accounts={views}
        status={status ?? {}}
        apps={Object.fromEntries(STREAM_PLATFORMS.map((p) => [p, p === 'twitch' ? !!twitchApp : !!kickApp])) as Record<'twitch' | 'kick', boolean>}
        callbackUrl={callback}
        webhookUrl={webhook}
      />
    </>
  );
}
