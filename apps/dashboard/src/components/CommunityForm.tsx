'use client';

import type { AutoChannelKey } from '@moin/shared';

import { useActionState, useState } from 'react';
import type { CommunityConfig } from '@moin/shared';
import { resetCounting, saveCommunitySettings } from '@/app/g/[guildId]/community/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import type { ChannelOption } from '@/lib/discord';
import { ActionButton } from './ActionButton';
import { ChannelSelect } from './ChannelSelect';
import { VoteChannelButton } from './VoteChannelButton';
import { ChipPicker, NumberField, RoleSelect, SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

function Check({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-4 accent-coral-500" />
      {label}
    </label>
  );
}

/** Community → Einstellungen: jede Funktion einzeln an/aus */
export function CommunityForm({
  guildId,
  canEdit,
  config,
  channels,
  roles,
  counting,
}: {
  guildId: string;
  canEdit: boolean;
  config: CommunityConfig;
  channels: ChannelOption[];
  roles: { id: string; name: string; color: number }[];
  counting: { current: number; record: number };
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveCommunitySettings(guildId, form), null);
  const [voteChannelId, setVoteChannelId] = useState(config.suggestions.voteChannelId);
  const roleChips =roles.map((r) => ({ id: r.id, label: r.name, color: r.color }));
  const channelPick = (name: string, value: string, label = 'Kanal', preset?: AutoChannelKey) => <ChannelSelect id={name} name={name} create={preset ? { guildId, preset } : undefined} channels={channels} defaultValue={value || null} emptyLabel="— Kanal wählen —" className="max-w-md" label={label} />;

  return (
    <KeepForm action={action} className="grid max-w-4xl gap-6">
      <fieldset disabled={!canEdit || pending} className="grid gap-6">
        <SectionCard title="🎂 Geburtstage" description="Mitglieder tragen sich mit /geburtstag setzen ein (Jahr freiwillig). Platzhalter: {user} {name} {age} {server}">
          <ToggleRow name="birthdays.enabled" label="Geburtstage an" defaultChecked={config.birthdays.enabled}>
            <div className="grid gap-4">
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Glückwünsche in</span>
                {channelPick('birthdays.channelId', config.birthdays.channelId, 'Geburtstags-Kanal', 'birthdays')}
              </label>
              <div className="flex flex-wrap items-end gap-4">
                <label className="grid gap-1.5 text-sm">
                  <span className="font-semibold">Geburtstagsrolle (für den ganzen Tag)</span>
                  <RoleSelect id="birthdays.roleId" name="birthdays.roleId" roles={roles} defaultValue={config.birthdays.roleId || null} emptyLabel="— keine —" />
                </label>
                <NumberField name="birthdays.hour" label="Uhrzeit" defaultValue={config.birthdays.hour} min={0} max={23} suffix="Uhr" />
              </div>
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Text</span>
                <textarea name="birthdays.text" defaultValue={config.birthdays.text} maxLength={1000} rows={2} className="input" />
              </label>
            </div>
          </ToggleRow>
        </SectionCard>

        <SectionCard title="🔢 Zähl-Kanal" description={`Alle zählen gemeinsam hoch – jede Nachricht muss die nächste Zahl sein. Stand: ${counting.current} · Rekord: ${counting.record}`}>
          <ToggleRow name="counting.enabled" label="Zählen an" defaultChecked={config.counting.enabled}>
            <div className="grid gap-3">
              {channelPick('counting.channelId', config.counting.channelId, 'Zähl-Kanal', 'counting')}
              <Check name="counting.resetOnFail" label="Bei Fehler wieder bei 1 anfangen" defaultChecked={config.counting.resetOnFail} />
              <Check name="counting.allowDouble" label="Dieselbe Person darf zweimal hintereinander zählen" defaultChecked={config.counting.allowDouble} />
              <Check name="counting.deleteWrong" label="Falsche Nachrichten und Text ohne Zahl löschen (statt ❌)" defaultChecked={config.counting.deleteWrong} />
              <div>
                <ActionButton label="Zähler auf 0 setzen" confirm="Zähler wirklich zurücksetzen?" run={() => resetCounting(guildId)} disabled={!canEdit} />
              </div>
            </div>
          </ToggleRow>
        </SectionCard>

        <SectionCard
          title="💡 Vorschläge"
          description="Wie bei GalaxyBot: Mitglieder schlagen per Knopf im Kanal oder mit /vorschlag etwas vor, alle stimmen mit 👍/👎 ab, das Team entscheidet direkt in Discord. Weitere Bereiche und den Knopf „Vorschlag einreichen“ gibt es im Reiter „Vorschläge“."
        >
          <ToggleRow name="suggestions.enabled" label="Vorschläge an" defaultChecked={config.suggestions.enabled}>
            <div className="grid gap-3">
              <label className="grid max-w-md gap-1.5 text-sm">
                <span className="font-semibold">Name des Hauptbereichs</span>
                <input name="suggestions.name" defaultValue={config.suggestions.name} maxLength={40} className="input" />
              </label>
              {channelPick('suggestions.channelId', config.suggestions.channelId, 'Vorschlags-Kanal', 'suggestions')}
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Team-Kanal zum Entscheiden (optional)</span>
                <ChannelSelect id="suggestions.staffChannelId" create={{ guildId, preset: 'suggestionsStaff' }} name="suggestions.staffChannelId" channels={channels} defaultValue={config.suggestions.staffChannelId || null} emptyLabel="— keiner: Knöpfe direkt unter dem Vorschlag —" className="max-w-md" label="Team-Kanal" />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Ergebnis-Kanal für angenommene/abgelehnte Vorschläge (optional)</span>
                <ChannelSelect id="suggestions.resultChannelId" create={{ guildId, preset: 'suggestionResults' }} name="suggestions.resultChannelId" channels={channels} defaultValue={config.suggestions.resultChannelId || null} emptyLabel="— keiner —" className="max-w-md" label="Ergebnis-Kanal" />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Abstimmungs-Kanal (optional)</span>
                <span className="text-xs text-fog-500">Vorschläge mit 👍/👎 landen hier – der Knopf „Vorschlag einreichen“ bleibt im Vorschlags-Kanal. Leer = alles im Vorschlags-Kanal.</span>
                {/* key: nach „Abstimmungs-Kanal anlegen“ neu aufbauen – sonst stünde noch der alte Wert drin und „Speichern“ würde den neuen Kanal wieder austragen */}
                <ChannelSelect
                  key={`${voteChannelId}:${channels.some((c) => c.id === voteChannelId)}`}
                  id="suggestions.voteChannelId"
                  name="suggestions.voteChannelId"
                  channels={channels}
                  defaultValue={voteChannelId || null}
                  emptyLabel="— im Vorschlags-Kanal —"
                  className="max-w-md"
                  label="Abstimmungs-Kanal"
                />
              </label>
              {config.suggestions.channelId && <VoteChannelButton guildId={guildId} boardId="main" disabled={!canEdit} onCreated={setVoteChannelId} />}
              <Check name="suggestions.threads" label="Zu jedem Vorschlag einen Thread zum Diskutieren" defaultChecked={config.suggestions.threads} />
              <Check name="suggestions.anonymous" label="Einreichende Person nicht anzeigen (anonym)" defaultChecked={config.suggestions.anonymous} />
              <div className="grid gap-1.5 text-sm">
                <span className="font-semibold">Diese Rollen dürfen entscheiden (Admins immer)</span>
                <ChipPicker name="suggestions.staffRoleIds" options={roleChips} selected={config.suggestions.staffRoleIds} />
              </div>
            </div>
          </ToggleRow>
        </SectionCard>

        <SectionCard title="⭐ Starboard" description="Nachrichten mit genug Reaktionen landen im Starboard-Kanal – die Highlights des Servers.">
          <ToggleRow name="starboard.enabled" label="Starboard an" defaultChecked={config.starboard.enabled}>
            <div className="grid gap-4">
              {channelPick('starboard.channelId', config.starboard.channelId, 'Starboard-Kanal', 'starboard')}
              <div className="flex flex-wrap items-end gap-4">
                <label className="grid gap-1 text-sm">
                  <span className="text-fog-300">Emoji</span>
                  <input name="starboard.emoji" defaultValue={config.starboard.emoji} maxLength={60} className="input w-28 text-center" />
                </label>
                <NumberField name="starboard.threshold" label="Ab" defaultValue={config.starboard.threshold} min={1} max={100} suffix="Reaktionen" />
              </div>
              <Check name="starboard.selfStar" label="Eigene Reaktion zählt mit" defaultChecked={config.starboard.selfStar} />
              <div className="grid gap-1.5 text-sm">
                <span className="font-semibold">Diese Kanäle nicht ins Starboard</span>
                <ChipPicker
                  name="starboard.ignoredChannelIds"
                  options={channels.filter((c) => c.type === 0 || c.type === 5).map((c) => ({ id: c.id, label: `# ${c.name}` }))}
                  selected={config.starboard.ignoredChannelIds}
                />
              </div>
            </div>
          </ToggleRow>
        </SectionCard>

        <SectionCard title="🎉 Giveaways & 📊 Umfragen" description="Starten mit /giveaway start und /umfrage (oder Giveaways hier im Dashboard). Erlaubt für „Server verwalten“ und diese Rollen.">
          <ChipPicker name="managerRoleIds" options={roleChips} selected={config.managerRoleIds} />
          <label className="grid gap-1.5 text-sm">
            <span className="font-semibold">Umfragen immer in diesem Kanal (optional)</span>
            <span className="text-xs text-fog-500">/umfrage postet dann dort – egal, wo der Befehl eingegeben wird. Leer = im selben Kanal.</span>
            <ChannelSelect id="polls.channelId" create={{ guildId, preset: 'polls' }} name="polls.channelId" channels={channels} defaultValue={config.polls.channelId || null} emptyLabel="— wo der Befehl kommt —" className="max-w-md" label="Umfrage-Kanal" />
          </label>
          <p className="text-xs text-fog-500">/erinnerung kann jedes Mitglied nutzen – die Erinnerung kommt per DM.</p>
        </SectionCard>
      </fieldset>

      <div className="flex items-center gap-4">
        <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
          {pending ? 'Speichere …' : 'Speichern'}
        </button>
        {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
      </div>
    </KeepForm>
  );
}
