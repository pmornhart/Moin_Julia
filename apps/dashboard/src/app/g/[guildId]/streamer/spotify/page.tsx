import { loadGuildSecrets } from '@moin/db';
import { parseStreamerConfig, streamerSongRequestsKey, type SongRequestLogEntry } from '@moin/shared';
import { ModuleHeader } from '@/components/ModuleHeader';
import { StreamSpotifyEditor } from '@/components/StreamerSpotify';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { getJsonList } from '@/lib/redis';
import { spotifyApp, spotifyCallbackUrl } from '@/lib/spotify';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Streamer-Modus – Spotify' };

export default async function StreamSpotifyPage({ params, searchParams }: { params: Promise<{ guildId: string }>; searchParams: Promise<{ ok?: string; fehler?: string }> }) {
  const { guildId } = await params;
  const notice = await searchParams;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'streamer');
  const config = parseStreamerConfig(row.config);
  // Nur Anzeige-Daten: Tokens und Secret verlassen den Server nie
  const [account, app, own, callback, log] = await Promise.all([
    db().streamAccount.findFirst({ where: { guildId, platform: 'spotify' }, select: { displayName: true, login: true } }),
    spotifyApp(guildId),
    loadGuildSecrets(db(), guildId).catch(() => null),
    spotifyCallbackUrl(),
    getJsonList<SongRequestLogEntry>(streamerSongRequestsKey(guildId)),
  ]);
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <h2 className="mb-4 font-display text-xl font-semibold">Spotify</h2>
      {notice.ok && <p className="mb-6 rounded-xl border border-sea-400/40 bg-sea-400/10 px-4 py-3 text-sm">✅ {notice.ok}</p>}
      {notice.fehler && <p className="mb-6 rounded-xl border border-danger-500/40 bg-danger-500/10 px-4 py-3 text-sm">⚠️ {notice.fehler}</p>}
      <StreamSpotifyEditor
        guildId={guildId}
        canEdit={canEdit}
        spotify={config.spotify}
        prefix={config.prefix}
        pointsName={config.points.enabled ? config.points.name : null}
        app={{ source: app?.source ?? null, clientId: own?.spotifyClientId ?? null, hasSecret: !!own?.spotifyClientSecret }}
        account={account ? { name: account.displayName, premium: account.login === 'premium' } : null}
        callbackUrl={callback}
        log={log}
        moinbeats={config.moinbeats}
        hasMoinBeatsToken={!!own?.moinbeatsToken}
      />
    </>
  );
}
