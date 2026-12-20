import { parseLevelConfig, LEVEL_TRACKS, type LevelTrack } from '@moin/shared';
import { LevelRewardsEditor } from '@/components/LevelRewardsEditor';
import { LevelRolesWizard } from '@/components/LevelRolesWizard';
import { LevelChannelsWizard } from '@/components/LevelChannelsWizard';
import { createLevelRoles, createLevelChannels } from '../actions';
import { ModuleHeader } from '@/components/ModuleHeader';
import { ModuleTabs } from '@/components/ModuleTabs';
import { requireGuildAccess } from '@/lib/access';
import { fetchGuildRoles, type DiscordRole } from '@/lib/discord';
import { getModuleRow } from '@/lib/modules';
import { levelTabs } from '@/lib/tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Level & XP – Belohnungen' };

export default async function LevelRewardsPage({ params, searchParams }: { params: Promise<{ guildId: string }>; searchParams: Promise<{ neu?: string; rollen?: string; kanaele?: string }> }) {
  const { guildId } = await params;
  const { neu, rollen, kanaele } = await searchParams;
  const initialTrack = (LEVEL_TRACKS as readonly string[]).includes(rollen ?? '') ? (rollen as LevelTrack) : undefined;
  const { canEdit } = await requireGuildAccess(guildId);
  const row = await getModuleRow(guildId, 'level');
  const config = parseLevelConfig(row.config);
  let roles: DiscordRole[] = [];
  let loadError = false;
  try {
    roles = (await fetchGuildRoles(guildId)).filter((r) => !r.managed);
  } catch {
    loadError = true;
  }
  return (
    <>
      <ModuleHeader guildId={guildId} meta={row.meta} enabled={row.enabled} canEdit={canEdit} />
      <ModuleTabs active="rewards" tabs={levelTabs(guildId)} />
      {loadError && <p className="mb-6 rounded-xl border border-danger-500/40 bg-danger-500/10 px-4 py-3 text-sm">Rollen konnten nicht geladen werden. Speichern ist gesperrt, damit nichts Gespeichertes verloren geht.</p>}
      <p className="mb-4 max-w-2xl text-sm text-fog-300">Tipp: Die Rolle von Moin_Julia muss in den Server-Einstellungen über den Belohnungsrollen stehen, sonst darf der Bot sie nicht vergeben.</p>
      <LevelRolesWizard canEdit={canEdit && !loadError} initialTrack={initialTrack} run={createLevelRoles.bind(null, guildId)} />
      <LevelChannelsWizard canEdit={canEdit && !loadError} initialLevels={config.rewards.map((r) => r.level)} autoOpen={kanaele === '1'} run={createLevelChannels.bind(null, guildId)} />
      <LevelRewardsEditor
        // Neu aufbauen nur nach „Level-Rollen automatisch erstellen“ (?neu=…) – nicht nach normalem Speichern,
        // sonst verschwindet die Meldung „Gespeichert“ (0.83.2)
        key={`rewards-${neu ?? '0'}`}
        guildId={guildId}
        canEdit={canEdit && !loadError}
        initial={{ rewards: config.rewards, textRewards: config.textRewards, voiceRewards: config.voiceRewards, rewardsReplace: config.rewardsReplace, boosts: config.boosts }}
        roles={roles.map(({ id, name }) => ({ id, name }))}
      />
    </>
  );
}
