'use client';

import { useActionState } from 'react';
import { STREAM_PERMISSION_LABELS, STREAM_PERMISSIONS, type StreamGiveawayWinner } from '@moin/shared';
import { drawStreamGiveaway, endStreamGiveaway, startStreamGiveaway } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { NumberField, SectionCard } from './FormParts';
import { KeepForm } from './KeepForm';

const TARGET_LABELS = { both: 'Twitch + Kick', twitch: 'nur Twitch', kick: 'nur Kick' } as const;
const PLATFORM = { twitch: 'Twitch', kick: 'Kick' } as const;
const MAX_COST = 1_000_000;

export interface GiveawayView {
  id: string;
  title: string;
  keyword: string;
  cost: number;
  open: boolean;
  createdAt: string;
  winners: StreamGiveawayWinner[];
  entries: { platform: string; displayName: string }[];
}

const platformName = (p: string) => PLATFORM[p as keyof typeof PLATFORM] ?? p;

function Winners({ winners }: { winners: StreamGiveawayWinner[] }) {
  if (!winners.length) return null;
  return (
    <p className="text-sm">
      🎉 Gewonnen:{' '}
      {winners.map((w, i) => (
        <span key={`${w.platform}-${w.userId}`}>
          {i > 0 && ', '}
          <b>{w.displayName}</b> <span className="text-fog-500">({platformName(w.platform)})</span>
        </span>
      ))}
    </p>
  );
}

function StartForm({ guildId, canEdit, pointsName }: { guildId: string; canEdit: boolean; pointsName: string | null }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => startStreamGiveaway(guildId, form), null);
  return (
    <KeepForm action={action} className="grid gap-4">
      <SectionCard title="Neues Giveaway" description="Julia sagt es im Chat an. Wer das Stichwort schreibt, ist dabei. Gezogen wird hier mit einem Klick.">
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="text-fog-300">Was gibt es zu gewinnen?</span>
            <input name="title" required maxLength={100} placeholder="Steam-Key für …" className="input" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Stichwort im Chat</span>
              <input name="keyword" required maxLength={30} defaultValue="!join" className="input" />
            </label>
            {pointsName ? (
              <NumberField name="cost" label={`Kostet (${pointsName})`} defaultValue={0} min={0} max={MAX_COST} />
            ) : (
              <p className="self-end text-sm text-fog-500">Mit Punkten (unter Punkte & Spiele) kann die Teilnahme auch etwas kosten.</p>
            )}
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Wer darf mitmachen</span>
              <select name="permission" defaultValue="everyone" className="input">
                {STREAM_PERMISSIONS.map((p) => (
                  <option key={p} value={p}>
                    {STREAM_PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Wo</span>
              <select name="target" defaultValue="both" className="input">
                {Object.entries(TARGET_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary w-fit" disabled={!canEdit || pending}>
            {pending ? 'Starte …' : 'Giveaway starten'}
          </button>
          {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
        </div>
      </SectionCard>
    </KeepForm>
  );
}

/** S5: Giveaways im Chat – starten, Gewinner ziehen, beenden */
export function StreamGiveaways({ guildId, canEdit, pointsName, giveaways }: { guildId: string; canEdit: boolean; pointsName: string | null; giveaways: GiveawayView[] }) {
  const open = giveaways.find((g) => g.open);
  const past = giveaways.filter((g) => !g.open);
  return (
    <div className="grid max-w-4xl gap-6">
      {open ? (
        <SectionCard title={`🎁 Läuft: ${open.title}`} description={`Stichwort „${open.keyword}“${open.cost ? ` · kostet ${open.cost.toLocaleString('de-DE')} ${pointsName ?? 'Punkte'}` : ''}. Im Chat zeigt !giveaway den Stand.`}>
          <p className="text-sm">
            <b>{open.entries.length}</b> {open.entries.length === 1 ? 'Person macht' : 'Personen machen'} mit
            {open.entries.length > 0 && <span className="text-fog-500">: {open.entries.map((e) => `${e.displayName} (${platformName(e.platform)})`).join(', ')}</span>}
          </p>
          <Winners winners={open.winners} />
          <div className="flex flex-wrap gap-3">
            <ActionButton label={open.winners.length ? 'Noch einen Gewinner ziehen' : 'Gewinner ziehen'} disabled={!canEdit} run={() => drawStreamGiveaway(guildId, open.id)} />
            <ActionButton label="Beenden" confirm="Giveaway beenden? Danach kann niemand mehr mitmachen." disabled={!canEdit} run={() => endStreamGiveaway(guildId, open.id)} />
          </div>
        </SectionCard>
      ) : (
        <StartForm guildId={guildId} canEdit={canEdit} pointsName={pointsName} />
      )}
      <SectionCard title="Frühere Giveaways" description="Die letzten zehn.">
        {past.length === 0 ? (
          <p className="text-sm text-fog-500">Noch keine.</p>
        ) : (
          <ul className="grid gap-3">
            {past.map((g) => (
              <li key={g.id} className="grid gap-1 rounded-xl border border-ink-700 px-4 py-3 text-sm">
                <span>
                  <b>{g.title}</b> <span className="text-fog-500">· {new Date(g.createdAt).toLocaleDateString('de-DE')} · {g.entries.length} dabei</span>
                </span>
                {g.winners.length ? <Winners winners={g.winners} /> : <span className="text-fog-500">Kein Gewinner gezogen.</span>}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
