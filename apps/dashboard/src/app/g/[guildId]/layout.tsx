import Link from 'next/link';
import { GROUP_DUMMIES, moduleLabel, MODULES, parseStreamerConfig, type ModuleCategory } from '@moin/shared';
import { ModeArea, ModeSwitch } from '@/components/AppMode';
import { dummiesUi } from '@/lib/ui-style';
import { DummiesRewriter } from '@/components/DummiesRewriter';
import { BotStatus } from '@/components/BotStatus';
import { Logo } from '@/components/Logo';
import { NavGroup, NavLink } from '@/components/NavLink';
import { SidebarShell } from '@/components/SidebarShell';
import { UserMenu } from '@/components/UserMenu';
import { ACCESS_LABELS, operatorGrant, requireGuildAccess } from '@/lib/access';
import { supportScopesText, supportUntilText } from '@moin/shared';
import { appSettings } from '@/lib/config';
import { db } from '@/lib/db';
import { guildIconUrl } from '@/lib/discord';

/** Gruppen der Seitenleiste – wie bei GalaxyBot: Verwaltung und Community, dazu Julia */
const GROUPS: { title: string; categories: ModuleCategory[] }[] = [
  { title: 'Verwaltung', categories: ['verwaltung'] },
  { title: 'Community', categories: ['community'] },
  { title: 'Julia KI', categories: ['ki'] },
];

export default async function GuildLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ guildId: string }>;
}) {
  const { guildId } = await params;
  const { session, guild, level, viaMaster } = await requireGuildAccess(guildId);
  const base = `/g/${guildId}`;
  const settings = await appSettings();
  const isAdmin = !settings.instanceOwnerId || settings.instanceOwnerId === session.userId;
  const dummies = await dummiesUi();
  const groupTitle = (title: string) => (dummies ? (GROUP_DUMMIES[title] ?? title) : title);
  const stored = await db().guildModule.findMany({ where: { guildId }, select: { moduleId: true, enabled: true } });
  const enabled = (id: string) => stored.find((s) => s.moduleId === id)?.enabled ?? MODULES.find((m) => m.id === id)?.defaultEnabled ?? false;
  const icon = guildIconUrl({ id: guild.id, icon: guild.icon });
  const grant = await operatorGrant(guildId);
  // Chatbot-Modus: Zahlen fürs Menü
  const [streamerRow, quoteCount] = await Promise.all([
    db().guildModule.findUnique({ where: { guildId_moduleId: { guildId, moduleId: 'streamer' } }, select: { config: true } }),
    db().streamQuote.count({ where: { guildId } }),
  ]);
  const streamer = parseStreamerConfig(streamerRow?.config);
  const sb = `${base}/streamer`;

  return (
    <div className="mx-auto flex min-h-dvh max-w-[90rem] flex-col lg:flex-row" data-dummies-root={dummies ? "" : undefined}>
      {dummies && <DummiesRewriter />}
      <SidebarShell
        top={
          <Link href="/servers" aria-label="Zur Server-Auswahl">
            <Logo />
          </Link>
        }
      >
        <Link href="/servers" aria-label="Zur Server-Auswahl" className="block w-fit pr-12 lg:pr-0">
          <Logo />
        </Link>

        <Link
          href="/servers"
          className="lift mt-5 flex items-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/80 p-2.5 hover:border-ink-600"
        >
          {icon ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={icon} alt="" className="size-10 rounded-xl" />
          ) : (
            <span className="grid size-10 place-items-center rounded-xl bg-ink-700 text-sm font-bold">{guild.name.slice(0, 2).toUpperCase()}</span>
          )}
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{guild.name}</span>
            <span className="block text-xs text-fog-500">{viaMaster ? '🔑 Betreiber-Zugang' : ACCESS_LABELS[level]} · wechseln ⇄</span>
          </span>
        </Link>

        <ModeSwitch base={base} />

        <ModeArea base={base} mode="chatbot">
          <nav className="mt-3 grid gap-0.5" aria-label="Chatbot-Navigation">
            <NavGroup title="Twitch & Kick">
              <NavLink href={sb} exact icon="🔌" state={enabled('streamer') ? 'on' : 'off'}>
                Verbindung
              </NavLink>
              <NavLink href={`${sb}/befehle`} icon="💬">
                {`Befehle (${streamer.commands.length})`}
              </NavLink>
              <NavLink href={`${sb}/timer`} icon="⏰">
                {`Timer (${streamer.timers.length})`}
              </NavLink>
              <NavLink href={`${sb}/moderation`} icon="🛡️" state={streamer.moderation.enabled ? 'on' : 'off'}>
                Moderation
              </NavLink>
              <NavLink href={`${sb}/zitate`} icon="💾">
                {`Zitate & Zähler (${quoteCount})`}
              </NavLink>
              <NavLink href={`${sb}/punkte`} icon="🎰" state={streamer.points.enabled ? 'on' : 'off'}>
                Punkte & Spiele
              </NavLink>
              <NavLink href={`${sb}/giveaways`} icon="🎁">
                Giveaways
              </NavLink>
              <NavLink href={`${sb}/events`} icon="🎉" state={streamer.events.enabled ? 'on' : 'off'}>
                Events
              </NavLink>
              <NavLink href={`${sb}/spotify`} icon="🎵" state={streamer.spotify.enabled ? 'on' : 'off'}>
                Spotify
              </NavLink>
            </NavGroup>
            <NavGroup title="Kommt noch">
              <NavLink href="#" icon="🖼️" soon>
                Overlays
              </NavLink>
              <NavLink href="#" icon="📥" soon>
                BotRix-Import
              </NavLink>
            </NavGroup>
            <NavGroup title="Werkzeuge">
              <NavLink href="/bauprotokoll" icon="🛠️">
                Bauprotokoll
              </NavLink>
            </NavGroup>
          </nav>
        </ModeArea>

        <ModeArea base={base} mode="discord">
        <nav className="mt-3 grid gap-0.5" aria-label="Server-Navigation">
          <NavGroup>
            <NavLink href={base} exact icon="🧭">
              Übersicht
            </NavLink>
          </NavGroup>
          {GROUPS.map((group) => {
            const mods = MODULES.filter((m) => group.categories.includes(m.category) && (m.hasSettings || m.status === 'planned') && (!m.ownerOnly || level === 'owner')).sort((a, b) => a.order - b.order);
            if (!mods.length) return null;
            return (
              <NavGroup key={group.title} title={groupTitle(group.title)}>
                {mods.map((m) =>
                  m.status === 'planned' ? (
                    <NavLink key={m.id} href="#" icon={m.icon} soon>
                      {moduleLabel(m, dummies).name}
                    </NavLink>
                  ) : (
                    <NavLink key={m.id} href={`${base}/${m.id}`} icon={m.icon} state={enabled(m.id) ? 'on' : 'off'}>
                      {moduleLabel(m, dummies).name}
                    </NavLink>
                  ),
                )}
              </NavGroup>
            );
          })}
          <NavGroup title={groupTitle('Werkzeuge')}>
            <NavLink href={`${base}/mitglieder`} icon="👥">
              Mitglieder
            </NavLink>
            <NavLink href={`${base}/raenge`} icon="🎖️">
              Ränge
            </NavLink>
            <NavLink href={`${base}/befehle`} icon="📖">
              Befehle
            </NavLink>
            <NavLink href={`${base}/vorlagen`} icon="📦">
              Vorlagen
            </NavLink>
            <NavLink href={`${base}/einstellungen`} icon="⚙️">
              Einstellungen
            </NavLink>
            <NavLink href="/bauprotokoll" icon="🛠️">
              Bauprotokoll
            </NavLink>
          </NavGroup>
        </nav>
        </ModeArea>

        <div className="mt-auto grid gap-3 pt-6">
          <BotStatus compact />
          <div className="lg:hidden">
            <UserMenu session={session} isAdmin={isAdmin} />
          </div>
        </div>
      </SidebarShell>

      <div className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:py-8">
        <div className="mb-6 hidden justify-end lg:flex">
          <UserMenu session={session} isAdmin={isAdmin} />
        </div>
        {grant && (
          <p role="note" className="mb-6 rounded-xl border border-sun-400/40 bg-sun-400/10 px-4 py-3 text-sm" aria-label="Betreiber-Zugang aktiv">
            🔑 <b>Der Bot-Betreiber hat Zugang</b> zu diesem Server: {supportScopesText(grant)}, {supportUntilText(grant)} (erlaubt von {grant.byName})
            {grant.reason ? <> · Begründung: „{grant.reason}“</> : null}
            {(level === 'owner' || level === 'admin') && !viaMaster ? (
              <>
                {' '}
                ·{' '}
                <Link href={`${base}/einstellungen#betreiber`} className="underline">
                  verwalten
                </Link>
              </>
            ) : null}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
