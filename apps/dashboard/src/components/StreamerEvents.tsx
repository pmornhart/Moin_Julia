'use client';

import { useActionState } from 'react';
import {
  STREAM_EVENT_KINDS,
  STREAM_EVENT_LABELS,
  STREAM_EVENT_PLACEHOLDERS,
  STREAM_EVENT_PLATFORMS,
  STREAM_PLATFORM_LABELS,
  type StreamEventKind,
  type StreamEventLogEntry,
  type StreamEvents,
  type StreamPlatformId,
} from '@moin/shared';
import { saveStreamEvents, sendStreamEventTest } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { NumberField, SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

const MAX_POINTS = 1_000_000;

/** Was die Schwelle bei welchem Ereignis bedeutet (ohne Eintrag: keine Schwelle) */
const MIN_LABELS: Partial<Record<StreamEventKind, { label: string; suffix: string }>> = {
  giftsub: { label: 'Ab', suffix: 'Abos' },
  cheer: { label: 'Ab', suffix: 'Bits' },
  raid: { label: 'Ab', suffix: 'Zuschauern' },
  kicks: { label: 'Ab', suffix: 'Kicks' },
};

const HINTS: Record<StreamEventKind, string> = {
  follow: 'Wer innerhalb von 24 Stunden ent- und wieder folgt, wird nur einmal bedankt.',
  sub: 'Erstes Abo (auch Prime).',
  resub: 'Wenn jemand die Verlängerung im Chat teilt.',
  giftsub: 'Sammel-Geschenke zählen als ein Ereignis. Punkte gibt es je verschenktem Abo.',
  cheer: 'Bits kommen mit einer Chat-Nachricht.',
  raid: 'Ein anderer Kanal schickt seine Zuschauer zu dir.',
  kicks: 'Kicks sind die Spenden-Währung von Kick.',
};

export interface EventProblem {
  platform: StreamPlatformId;
  error: string;
}

function EventCard({ guildId, kind, cfg, canEdit, pointsName }: { guildId: string; kind: StreamEventKind; cfg: StreamEvents[StreamEventKind]; canEdit: boolean; pointsName: string | null }) {
  const min = MIN_LABELS[kind];
  const platforms = STREAM_EVENT_PLATFORMS[kind];
  return (
    <SectionCard title={STREAM_EVENT_LABELS[kind]} description={`${HINTS[kind]} Gibt es auf ${platforms.map((p) => STREAM_PLATFORM_LABELS[p]).join(' und ')}.`}>
      <ToggleRow name={`${kind}.enabled`} label="Danke sagen" defaultChecked={cfg.enabled}>
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="text-fog-300">Nachricht</span>
            <textarea name={`${kind}.message`} defaultValue={cfg.message} maxLength={500} rows={2} required className="input" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {min && <NumberField name={`${kind}.min`} label={min.label} defaultValue={cfg.min} min={1} max={MAX_POINTS} suffix={min.suffix} />}
            {pointsName ? (
              <NumberField name={`${kind}.points`} label={`Belohnung (${pointsName})`} defaultValue={cfg.points} min={0} max={MAX_POINTS} />
            ) : (
              <input type="hidden" name={`${kind}.points`} value={cfg.points} />
            )}
          </div>
        </div>
      </ToggleRow>
      <div className="flex flex-wrap gap-3">
        {platforms.map((p) => (
          <ActionButton key={p} label={`Test auf ${STREAM_PLATFORM_LABELS[p]}`} disabled={!canEdit} run={() => sendStreamEventTest(guildId, kind, p)} />
        ))}
      </div>
    </SectionCard>
  );
}

function EventLog({ log }: { log: StreamEventLogEntry[] }) {
  return (
    <SectionCard title="Zuletzt passiert" description="Die letzten 50 Events der vergangenen 7 Tage.">
      {log.length === 0 ? (
        <p className="text-sm text-fog-500">Noch nichts – sobald jemand folgt oder abonniert, steht es hier.</p>
      ) : (
        <ul className="grid gap-2 text-sm">
          {log.map((e) => (
            <li key={`${e.at}-${e.kind}-${e.user}`} className="grid gap-0.5 rounded-xl border border-ink-700 px-3 py-2">
              <span>
                <b>{e.user}</b> · {STREAM_EVENT_LABELS[e.kind]}
                {e.amount > 1 && ` · ${e.amount.toLocaleString('de-DE')}`}
                <span className="text-fog-500">
                  {' '}
                  · {STREAM_PLATFORM_LABELS[e.platform]} · {new Date(e.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                  {e.test && ' · Test'}
                </span>
              </span>
              <span className="text-fog-500">{e.reply ? `Julia: ${e.reply}` : 'Julia hat nichts geschrieben (aus oder unter der Schwelle).'}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** S6: Danke-Nachrichten für Follows, Abos, Raids, Bits und Kicks (Vorbild BotRix) */
export function StreamEventsEditor({
  guildId,
  canEdit,
  events,
  pointsName,
  log,
  problems,
}: {
  guildId: string;
  canEdit: boolean;
  events: StreamEvents;
  pointsName: string | null;
  log: StreamEventLogEntry[];
  problems: EventProblem[];
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamEvents(guildId, form), null);
  return (
    <div className="grid max-w-4xl gap-6">
      {problems.map((p) => (
        <p key={p.platform} role="alert" className="rounded-xl border border-danger-500/40 bg-danger-500/10 px-4 py-3 text-sm">
          <b>{STREAM_PLATFORM_LABELS[p.platform]}:</b> {p.error} Der Chat läuft trotzdem weiter.
        </p>
      ))}
      <KeepForm action={action} className="grid gap-6">
        <fieldset disabled={!canEdit || pending} className="grid gap-4">
          <SectionCard
            title="Events"
            description={
              <>
                Platzhalter: {STREAM_EVENT_PLACEHOLDERS.map((p) => p.token).join(' ')} – dazu alle aus den Befehlen (z. B. {'{points}'}, {'{uptime}'}).
              </>
            }
          >
            <ToggleRow name="enabled" label="Events an" description="Julia bedankt sich im Chat. Nach dem Einschalten verbindet sich der Bot neu (ein paar Sekunden)." defaultChecked={events.enabled} />
          </SectionCard>
          {STREAM_EVENT_KINDS.map((k) => (
            <EventCard key={k} guildId={guildId} kind={k} cfg={events[k]} canEdit={canEdit} pointsName={pointsName} />
          ))}
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
          {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
        </div>
      </KeepForm>
      <EventLog log={log} />
    </div>
  );
}
