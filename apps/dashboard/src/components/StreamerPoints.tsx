'use client';

import { useActionState, useState } from 'react';
import type { StreamGames, StreamPoints } from '@moin/shared';
import { resetStreamPoints, saveStreamPoints, setViewerPoints } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { NumberField, SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

const MAX_BET = 10_000_000;
const MAX_POINTS = 1_000_000_000;

type BoardRow = { id: string; displayName: string; points: number; messages: number };

function GameLimits({ name, game }: { name: 'gamble' | 'slots' | 'duel'; game: StreamGames['gamble' | 'slots' | 'duel'] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <NumberField name={`${name}.min`} label="Mindesteinsatz" defaultValue={game.min} min={1} max={MAX_BET} />
      <NumberField name={`${name}.max`} label="Höchsteinsatz" defaultValue={game.max} min={1} max={MAX_BET} />
      <NumberField name={`${name}.cooldownSec`} label="Pause pro Person" defaultValue={game.cooldownSec} min={0} max={3600} suffix="Sek." />
    </div>
  );
}

function Leaderboard({ guildId, canEdit, platform, rows, unit }: { guildId: string; canEdit: boolean; platform: 'twitch' | 'kick'; rows: BoardRow[]; unit: string }) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(rows.map((r) => [r.id, String(r.points)])));
  const label = platform === 'twitch' ? 'Twitch' : 'Kick';
  return (
    <SectionCard title={`Bestenliste ${label}`} description={`Die 50 mit den meisten ${unit}. Twitch und Kick zählen getrennt.`}>
      {rows.length === 0 ? (
        <p className="text-sm text-fog-500">Noch niemand.</p>
      ) : (
        <ol className="grid gap-2 text-sm">
          {rows.map((r, i) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3">
              <span className="w-8 text-right font-semibold text-fog-500">{i + 1}.</span>
              <span className="min-w-32 flex-1 font-semibold">{r.displayName}</span>
              <span className="text-xs text-fog-500">{r.messages.toLocaleString('de-DE')} Nachrichten</span>
              <input
                type="number"
                min={0}
                max={MAX_POINTS}
                className="input w-32"
                aria-label={`${unit} von ${r.displayName}`}
                value={values[r.id] ?? ''}
                disabled={!canEdit}
                onChange={(e) => setValues({ ...values, [r.id]: e.target.value })}
              />
              <ActionButton label="Setzen" disabled={!canEdit} run={() => setViewerPoints(guildId, r.id, Number(values[r.id]))} />
            </li>
          ))}
        </ol>
      )}
      {rows.length > 0 && (
        <ActionButton label={`Alle ${label}-${unit} auf 0`} confirm={`Wirklich alle ${unit} auf ${label} auf 0 setzen?`} disabled={!canEdit} run={() => resetStreamPoints(guildId, platform)} />
      )}
    </SectionCard>
  );
}

/** S5: Treuepunkte und Chat-Spiele wie bei BotRix */
export function StreamPointsEditor({
  guildId,
  canEdit,
  prefix,
  points: p,
  games: g,
  boards,
}: {
  guildId: string;
  canEdit: boolean;
  prefix: string;
  points: StreamPoints;
  games: StreamGames;
  boards: { twitch: BoardRow[]; kick: BoardRow[] };
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamPoints(guildId, form), null);
  return (
    <div className="grid max-w-4xl gap-6">
      <KeepForm action={action} className="grid gap-6">
        <fieldset disabled={!canEdit || pending} className="grid gap-4">
          <SectionCard title="Punkte">
            <ToggleRow
              name="points.enabled"
              label="Punkte an"
              description={`Zuschauer sammeln Punkte im Chat. ${prefix}points zeigt den Stand, ${prefix}top die Besten, Mods ändern ihn mit ${prefix}addpoints Name Anzahl.`}
              defaultChecked={p.enabled}
            />
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">So heißen sie im Chat</span>
              <input name="points.name" defaultValue={p.name} maxLength={20} required className="input max-w-xs" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField name="points.perMessage" label="Pro Chat-Nachricht" defaultValue={p.perMessage} min={0} max={1000} />
              <NumberField name="points.messageCooldownSec" label="Höchstens alle" defaultValue={p.messageCooldownSec} min={0} max={3600} suffix="Sek." />
              <NumberField name="points.perInterval" label="Fürs Dabeisein" defaultValue={p.perInterval} min={0} max={10_000} />
              <NumberField name="points.intervalMin" label="Alle" defaultValue={p.intervalMin} min={1} max={60} suffix="Min." />
              <NumberField name="points.activeMin" label="Zählt als dabei, wer geschrieben hat in den letzten" defaultValue={p.activeMin} min={1} max={120} suffix="Min." />
              <NumberField name="points.subBonusPercent" label="Extra für Subs" defaultValue={p.subBonusPercent} min={0} max={500} suffix="%" />
            </div>
            <ToggleRow name="points.onlyLive" label="Nur wenn du live bist" description="Punkte fürs Dabeisein gibt es nur während des Streams." defaultChecked={p.onlyLive} />
            <ToggleRow name="points.give" label={`${prefix}give`} description={`Zuschauer können Punkte verschenken: ${prefix}give Name Anzahl.`} defaultChecked={p.give} />
          </SectionCard>
          <SectionCard title="Glücksspiel">
            <ToggleRow name="gamble.enabled" label={`${prefix}gamble`} description={`${prefix}gamble 100, ${prefix}gamble 50% oder ${prefix}gamble all. Wer gewinnt, verdoppelt den Einsatz.`} defaultChecked={g.gamble.enabled}>
              <div className="grid gap-3">
                <NumberField name="gamble.winChance" label="Gewinnchance" defaultValue={g.gamble.winChance} min={1} max={99} suffix="%" />
                <GameLimits name="gamble" game={g.gamble} />
              </div>
            </ToggleRow>
          </SectionCard>
          <SectionCard title="Slots">
            <ToggleRow name="slots.enabled" label={`${prefix}slots`} description="Drei Walzen: drei gleiche zahlen das 5- bis 25-Fache, zwei gleiche das 1,5-Fache." defaultChecked={g.slots.enabled}>
              <GameLimits name="slots" game={g.slots} />
            </ToggleRow>
          </SectionCard>
          <SectionCard title="Duell">
            <ToggleRow
              name="duel.enabled"
              label={`${prefix}duel`}
              description={`${prefix}duel Name 100 fordert jemanden heraus, der mit ${prefix}accept annimmt oder mit ${prefix}deny ablehnt. Der Gewinner bekommt beide Einsätze.`}
              defaultChecked={g.duel.enabled}
            >
              <div className="grid gap-3">
                <NumberField name="duel.acceptSec" label="Zeit zum Annehmen" defaultValue={g.duel.acceptSec} min={10} max={600} suffix="Sek." />
                <GameLimits name="duel" game={g.duel} />
              </div>
            </ToggleRow>
          </SectionCard>
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
          {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
        </div>
      </KeepForm>
      <Leaderboard guildId={guildId} canEdit={canEdit} platform="twitch" rows={boards.twitch} unit={p.name} />
      <Leaderboard guildId={guildId} canEdit={canEdit} platform="kick" rows={boards.kick} unit={p.name} />
    </div>
  );
}
