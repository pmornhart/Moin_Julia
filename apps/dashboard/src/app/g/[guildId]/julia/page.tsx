import { loadGuildSecrets } from '@moin/db';
import { COMPAT_PROVIDERS, parseRoyal, formatUsd, isCompatProvider, parseJuliaConfig, usageMonth, parseOllamaEndpoints } from '@moin/shared';
import { JuliaForm, JuliaTest } from '@/components/JuliaForm';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { RoyalSettings } from '@/components/RoyalSettings';
import { VoiceSettings } from '@/components/VoiceSettings';
import { ActionButton } from '@/components/ActionButton';
import { VoiceAccessCard } from '@/components/VoiceAccessCard';
import { FlirtySetupButton } from '@/components/FlirtySetupButton';
import { resetChannelMode, runJuliaVoiceAccess, setJuliaVoiceAccessAuto, setupFlirty } from './actions';
import { requireGuildAccess } from '@/lib/access';
import { appSettings, oauthRedirectUri } from '@/lib/config';
import { db } from '@/lib/db';
import { fetchGuildChannels, fetchGuildRoles, inviteUrl, memberNames, type ChannelOption, type DiscordRole } from '@/lib/discord';
import { getModuleRow } from '@/lib/modules';
import { juliaTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Julia (KI-Chat)' };

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;

export default async function JuliaPage({ params, searchParams }: { params: Promise<{ guildId: string }>; searchParams: Promise<{ flirty?: string }> }) {
  // Nach „Flirt-Ton komplett einrichten“ das Formular neu aufbauen (zeigt dann die neue Rolle und Flirt-Ton an)
  const flirtyKey = (await searchParams).flirty ?? 'form';
  const { guildId } = await params;
  const { canEdit, session } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'julia');
  const config = parseJuliaConfig(row.config);
  const [settings, usage, own] = await Promise.all([
    appSettings(),
    db().juliaUsage.findMany({ where: { guildId }, orderBy: { month: 'desc' }, take: 6 }),
    loadGuildSecrets(db(), guildId).catch(() => null),
  ]);
  const royal = parseRoyal(settings.juliaRoyal);
  const flirtyConsents = await db().juliaProfile.count({ where: { guildId, flirtyOptIn: true, underage: false } });
  const [blockedPeople, allowedPeople] = await Promise.all([memberNames(guildId, config.blockedUserIds).catch(() => null), memberNames(guildId, config.allowUserIds).catch(() => null)]);
  // Kanäle mit anderem Modus: dort gilt die Standard-Persona nicht (häufiger Grund für „Änderung wirkt nicht“)
  const otherModes = (await db().juliaChannelMode.findMany({ where: { guildId, NOT: { modeId: '' } }, take: 20 })).filter((m) => config.modes.some((x) => x.id === m.modeId));
  let channels: ChannelOption[] = [];
  let roles: DiscordRole[] = [];
  let loadError = false;
  try {
    [channels, roles] = await Promise.all([fetchGuildChannels(guildId), fetchGuildRoles(guildId)]);
  } catch {
    loadError = true;
  }
  const now = usage.find((u) => u.month === usageMonth(new Date()));
  const spent = now?.costMicroUsd ?? 0;
  const budget = config.monthlyBudgetUsd * 1_000_000;
  const percent = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;
  const max = Math.max(1, ...usage.map((u) => u.costMicroUsd));

  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="settings" tabs={juliaTabs(guildId)} />
      {loadError && <p className="mb-6 rounded-xl border border-danger-500/40 bg-danger-500/10 px-4 py-3 text-sm">Kanäle oder Rollen konnten nicht geladen werden. Speichern ist gesperrt, damit nichts Gespeichertes verloren geht.</p>}
      <div className="mb-6 grid max-w-4xl gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="card grid content-start gap-3 p-5 text-sm">
          <p className="font-display text-lg font-semibold">Verbrauch diesen Monat</p>
          {config.provider === 'ollama' ? (
            <p className="text-fog-300">
              Ollama läuft lokal – <b className="text-sea-400">kostenlos</b>. {now?.requests ?? 0} Antworten diesen Monat.
            </p>
          ) : isCompatProvider(config.provider) ? (
            <p className="text-fog-300">
              {COMPAT_PROVIDERS[config.provider].label} rechnet direkt mit euch ab (eigener Schlüssel). {now?.requests ?? 0} Antworten ·{' '}
              {((now?.inputTokens ?? 0) + (now?.outputTokens ?? 0)).toLocaleString('de-DE')} Tokens diesen Monat.
            </p>
          ) : (
            <>
              <p className="tabular-nums">
                <span className="font-display text-2xl font-bold">{formatUsd(spent)}</span> <span className="text-fog-500">von {formatUsd(budget)}</span>
              </p>
              <div className="h-2.5 overflow-hidden rounded-full bg-ink-800" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Budget">
                <div className={`h-full rounded-full ${percent >= 100 ? 'bg-danger-500' : percent >= config.warnAtPercent ? 'bg-sun-400' : 'bg-sea-500'}`} style={{ width: `${percent}%` }} />
              </div>
              <p className="text-xs text-fog-500">
                {now?.requests ?? 0} Antworten · {(now?.inputTokens ?? 0).toLocaleString('de-DE')} Tokens rein · {(now?.outputTokens ?? 0).toLocaleString('de-DE')} raus
                {now?.cacheRead ? ` · ${now.cacheRead.toLocaleString('de-DE')} aus dem Cache (90 % günstiger)` : ''}
              </p>
            </>
          )}
          {usage.length > 1 && (
            <div className="mt-1 flex h-16 items-end gap-2" aria-label="Kosten der letzten Monate">
              {[...usage].reverse().map((u) => (
                <div key={u.month} className="grid flex-1 justify-items-center gap-1">
                  <div className="w-full rounded-t bg-coral-500/70" style={{ height: `${Math.max(4, (u.costMicroUsd / max) * 44)}px` }} title={formatUsd(u.costMicroUsd)} />
                  <span className="text-[10px] text-fog-500">{monthLabel(u.month)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <JuliaTest guildId={guildId} canEdit={canEdit} />
      </div>
      {otherModes.length > 0 && (
        <div className="mb-6 grid max-w-4xl gap-2 rounded-xl border border-sun-400/40 bg-sun-400/10 px-4 py-3 text-sm">
          <p>
            <b>Hinweis:</b> In diesen Kanälen ist gerade ein anderer Modus aktiv – dort gilt die Persona unten erst nach „zurück auf Standard“:
          </p>
          <ul className="flex flex-wrap items-center gap-2">
            {otherModes.map((m) => (
              <li key={m.channelId} className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-1">
                <span>
                  # {channels.find((c) => c.id === m.channelId)?.name ?? m.channelId} · {config.modes.find((x) => x.id === m.modeId)?.name}
                </span>
                {canEdit && <ActionButton label="Zurück auf Standard" run={resetChannelMode.bind(null, guildId, m.channelId)} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      <section className="card mb-6 grid max-w-4xl gap-3 p-5 text-sm" data-testid="flirty-setup">
        <div>
          <h2 className="text-lg font-bold">😉 Flirt-Ton per Knopf</h2>
          <p className="text-sm text-fog-400">
            Legt alles an: Rolle „🔞 18+“, den altersbeschränkten Kanal #flirt-ecke (nur mit der Rolle sichtbar, Julia antwortet dort auf jede Nachricht), einen Knopf „Ich bin 18+“ in #rollen zum Abholen der Rolle – und schaltet den Flirt-Ton in Julia ein. Vorhandenes wird übernommen. Zustimmen muss jede Person beim ersten Mal selbst.
          </p>
        </div>
        <div>
          <FlirtySetupButton label={config.flirty.enabled && config.flirty.adultRoleId ? '🪄 Flirt-Ton neu einrichten' : '🪄 Flirt-Ton komplett einrichten'} run={setupFlirty.bind(null, guildId)} disabled={!canEdit || !!loadError} />
        </div>
      </section>
      <JuliaForm
        key={flirtyKey}
        guildId={guildId}
        canEdit={canEdit && !loadError}
        config={config}
        channels={channels}
        roles={roles.map(({ id, name, color }) => ({ id, name, color }))}
        people={blockedPeople && allowedPeople ? { blocked: blockedPeople, allowed: allowedPeople } : undefined}
        flirtyInfo={{ nsfwChannels: channels.filter((c) => c.nsfw).map((c) => c.name).slice(0, 10), consents: flirtyConsents }}
        connected={{ anthropic: !!settings.anthropicApiKey || !!own?.anthropicApiKey, serverKeys: Object.entries(own ?? {}).filter(([, v]) => !!v).map(([k]) => k.replace(/ApiKey$/, '')), ollama: parseOllamaEndpoints(settings.ollamaEndpoints, { url: settings.ollamaUrl, model: settings.ollamaModel }).map(({ id, name, model }) => ({ id, name, model })) }}
      />
      <div className="mt-6 max-w-4xl">
        <VoiceAccessCard
          canEdit={canEdit}
          auto={config.voiceAccessAuto}
          run={runJuliaVoiceAccess.bind(null, guildId)}
          setAuto={setJuliaVoiceAccessAuto.bind(null, guildId)}
          reinviteUrl={settings.discordClientId ? inviteUrl(settings.discordClientId, guildId, await oauthRedirectUri()) : null}
        />
      </div>
      <div className="mt-6 max-w-4xl">
        <VoiceSettings
          guildId={guildId}
          canEdit={canEdit}
          initial={config.voice}
          hasOpenaiKey={!!own?.openaiApiKey}
          hasElevenlabsKey={!!own?.elevenlabsApiKey}
          isInstanceAdmin={!!settings.instanceOwnerId && settings.instanceOwnerId === session.userId}
          ttsUrl={settings.ttsUrl ?? ''}
        />
      </div>
      <div className="mt-6 max-w-4xl">
        <RoyalSettings
          guildId={guildId}
          isAdmin={!!settings.instanceOwnerId && settings.instanceOwnerId === session.userId}
          royal={royal}
          ownerLabel={royal.ownerName || (settings.instanceOwnerId === session.userId ? session.username : 'Instanz-Admin')}
        />
      </div>
    </>
  );
}
