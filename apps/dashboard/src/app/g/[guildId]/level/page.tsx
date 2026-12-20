import Link from 'next/link';
import { parseLevelConfig } from '@moin/shared';
import { Leaderboard } from '@/components/Leaderboard';
import { LevelTrackTabs, parseTrack, TRACK_FIELD } from '@/components/LevelTrackTabs';
import { ResetXp, XpEditButton } from '@/components/LevelTools';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { getModuleRow } from '@/lib/modules';
import { levelTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Level & XP' };

const PER_PAGE = 50;

export default async function LevelPage({ params, searchParams }: { params: Promise<{ guildId: string }>; searchParams: Promise<{ seite?: string | string[]; q?: string | string[]; art?: string | string[] }> }) {
  const { guildId } = await params;
  const sp = await searchParams;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'level');
  const config = parseLevelConfig(row.config);
  // Adresszeile ist frei veränderbar: mehrfache Parameter und Riesenzahlen abfangen
  const q = typeof sp.q === 'string' ? sp.q.trim().slice(0, 50) : '';
  const page = Math.min(10_000, Math.max(1, Math.floor(Number(typeof sp.seite === 'string' ? sp.seite : '')) || 1));
  const track = parseTrack(sp.art);
  const field = TRACK_FIELD[track];
  const where = { guildId, [field]: { gt: 0 }, ...(q ? { OR: [{ userTag: { contains: q, mode: 'insensitive' as const } }, { userId: q }] } : {}) };
  const [rows, total, sum] = await Promise.all([
    db().memberXp.findMany({ where, orderBy: [{ [field]: 'desc' }, { userId: 'asc' }], skip: (page - 1) * PER_PAGE, take: PER_PAGE }),
    db().memberXp.count({ where }),
    db().memberXp.aggregate({ where: { guildId }, _sum: { messages: true, voiceMinutes: true } }),
  ]);
  // Bei Suche: echter Platz statt Listenposition
  const places = q ? await Promise.all(rows.map(async (r) => (await db().memberXp.count({ where: { guildId, [field]: { gt: r[field] } } })) + 1)) : null;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const pageHref = (n: number) => `?seite=${n}${q ? `&q=${encodeURIComponent(q)}` : ''}${track !== 'total' ? `&art=${track}` : ''}`;

  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="board" tabs={levelTabs(guildId)} />
      {canEdit && (
        <div className="card mb-5 flex flex-wrap items-center gap-2 p-4 text-sm" data-testid="level-roles-shortcuts">
          <span className="mr-1 font-semibold">🪄 Level-Rollen per Knopf:</span>
          <Link href={`/g/${guildId}/level/belohnungen?rollen=total`} className="btn-ghost">⭐ Gesamt-Rollen</Link>
          <Link href={`/g/${guildId}/level/belohnungen?rollen=text`} className="btn-ghost">💬 Chat-Rollen</Link>
          <Link href={`/g/${guildId}/level/belohnungen?rollen=voice`} className="btn-ghost">🎙️ Voice-Rollen</Link>
        </div>
      )}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs text-fog-500">Mitglieder mit XP</p>
          <p className="font-display text-2xl font-bold tabular-nums">{total.toLocaleString('de-DE')}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-fog-500">Nachrichten gezählt</p>
          <p className="font-display text-2xl font-bold tabular-nums">{(sum._sum.messages ?? 0).toLocaleString('de-DE')}</p>
        </div>
        <div className="card col-span-2 p-4 sm:col-span-1">
          <p className="text-xs text-fog-500">Stunden im Sprachkanal</p>
          <p className="font-display text-2xl font-bold tabular-nums">{Math.round((sum._sum.voiceMinutes ?? 0) / 60).toLocaleString('de-DE')}</p>
        </div>
      </div>
      <LevelTrackTabs active={track} href={(t) => (t === 'total' ? '?' : `?art=${t}`) + (q ? `${t === 'total' ? '' : '&'}q=${encodeURIComponent(q)}` : '')} />
      <form className="mb-4 flex flex-wrap items-center gap-3" method="get">
        {track !== 'total' && <input type="hidden" name="art" value={track} />}
        <input name="q" defaultValue={q} placeholder="Mitglied suchen (Name oder ID)" className="input max-w-xs" />
        <button type="submit" className="btn-ghost">
          Suchen
        </button>
        {config.publicLeaderboard ? (
          <a href={`/rangliste/${guildId}`} target="_blank" rel="noopener" className="text-sm text-coral-400 underline">
            Öffentliche Rangliste ↗
          </a>
        ) : (
          <span className="text-xs text-fog-500">Öffentliche Rangliste ist aus (Einstellungen).</span>
        )}
      </form>
      {rows.length === 0 ? (
        <div className="card p-8 text-fog-300">{q ? 'Niemand gefunden.' : row.enabled ? 'Noch hat niemand XP gesammelt – sobald geschrieben oder geredet wird, geht es los.' : 'Schalte das Modul oben ein, dann sammeln alle XP.'}</div>
      ) : (
        <Leaderboard track={track} rows={rows} places={places ?? undefined} startPlace={(page - 1) * PER_PAGE + 1} extra={canEdit ? (x) => <XpEditButton guildId={guildId} userId={x.userId} xp={x.xp} /> : undefined} />
      )}
      {pages > 1 && (
        <nav className="mt-4 flex items-center gap-3 text-sm" aria-label="Seiten">
          {page > 1 && <Link href={pageHref(page - 1)} className="btn-ghost">← zurück</Link>}
          <span className="text-fog-500">
            Seite {page} von {pages}
          </span>
          {page < pages && <Link href={pageHref(page + 1)} className="btn-ghost">weiter →</Link>}
        </nav>
      )}
      {canEdit && total > 0 && (
        <div className="mt-8 max-w-2xl">
          <ResetXp guildId={guildId} />
        </div>
      )}
    </>
  );
}
