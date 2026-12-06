'use client';

import { useActionState } from 'react';
import {
  STREAM_MOD_ACTION_LABELS,
  STREAM_MOD_ACTIONS,
  STREAM_MOD_EXEMPT,
  STREAM_MOD_EXEMPT_LABELS,
  STREAM_MOD_FILTER_LABELS,
  STREAM_PLATFORM_LABELS,
  type StreamModeration,
  type StreamModFilter,
  type StreamModLogEntry,
} from '@moin/shared';
import { saveStreamModeration } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { NumberField, SectionCard, ToggleRow } from './FormParts';
import { KeepForm } from './KeepForm';

const MAX_TIMEOUT_SEC = 1_209_600;
const LOG_ACTION_LABELS: Record<StreamModLogEntry['action'], string> = { warn: 'Verwarnt', ...STREAM_MOD_ACTION_LABELS };

const FILTER_HELP: Record<StreamModFilter, string> = {
  words: 'Ganze Wörter, ein * steht für beliebige Buchstaben (z. B. idiot* trifft auch „Idioten“).',
  links: 'Links sind nur mit Erlaubnis erlaubt. Mods geben sie mit !permit Name für eine Weile frei.',
  caps: 'Nachrichten, die größtenteils in Großbuchstaben geschrieben sind.',
  symbols: 'Viele Zeichen wie #+*~ in einer Nachricht. Emojis zählen nicht mit.',
  repeat: 'Gleiches Zeichen sehr oft hintereinander („heyyyyyyyy“) oder dasselbe Wort immer wieder.',
  length: 'Sehr lange Nachrichten.',
};

/** Strafe + Dauer, für jeden Filter gleich */
function ActionFields({ filter, value }: { filter: StreamModFilter; value: StreamModeration[StreamModFilter] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">
        <span className="text-fog-300">Strafe</span>
        <select name={`${filter}.action`} defaultValue={value.action} className="input">
          {STREAM_MOD_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {STREAM_MOD_ACTION_LABELS[a]}
            </option>
          ))}
        </select>
      </label>
      <NumberField name={`${filter}.timeoutSec`} label="Dauer bei Timeout" defaultValue={value.timeoutSec} min={1} max={MAX_TIMEOUT_SEC} suffix="Sek." />
    </div>
  );
}

function FilterCard({ filter, mod, children }: { filter: StreamModFilter; mod: StreamModeration; children?: React.ReactNode }) {
  return (
    <SectionCard title={STREAM_MOD_FILTER_LABELS[filter]}>
      <ToggleRow name={`${filter}.enabled`} label="An" description={FILTER_HELP[filter]} defaultChecked={mod[filter].enabled}>
        <div className="grid gap-3">
          {children}
          <ActionFields filter={filter} value={mod[filter]} />
        </div>
      </ToggleRow>
    </SectionCard>
  );
}

function ModLog({ log }: { log: StreamModLogEntry[] }) {
  return (
    <SectionCard title="Letzte Eingriffe" description="Die letzten 50 Eingriffe der vergangenen 7 Tage.">
      {log.length === 0 ? (
        <p className="text-sm text-fog-500">Noch nichts passiert.</p>
      ) : (
        <ul className="grid gap-2 text-sm">
          {log.map((e) => (
            <li key={`${e.at}-${e.user}`} className="grid gap-0.5 border-b border-ink-700 pb-2 last:border-0">
              <span>
                <b>{e.user}</b> · {STREAM_PLATFORM_LABELS[e.platform]} · {STREAM_MOD_FILTER_LABELS[e.filter]} → {LOG_ACTION_LABELS[e.action]}{' '}
                <span className="text-fog-500">{new Date(e.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })}</span>
              </span>
              <span className="break-all text-fog-500">„{e.text}“</span>
              {e.error && <span className="text-danger-500">Fehler: {e.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** S4: Chat-Moderation wie bei BotRix */
export function StreamModerationEditor({ guildId, canEdit, moderation: mod, prefix, log }: { guildId: string; canEdit: boolean; moderation: StreamModeration; prefix: string; log: StreamModLogEntry[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamModeration(guildId, form), null);
  return (
    <div className="grid max-w-4xl gap-6">
      <p className="rounded-2xl border border-ink-700 px-5 py-4 text-sm text-fog-300">
        Damit Julia löschen und Timeouts geben kann, muss der <b>Bot-Account Mod in deinem Kanal</b> sein. Twitch: im Chat <code>/mod NameDesBots</code>. Kick: im Creator-Dashboard unter
        Moderatoren. Mods und du werden nie bestraft.
      </p>
      <KeepForm action={action} className="grid gap-6">
        <fieldset disabled={!canEdit || pending} className="grid gap-4">
          <SectionCard title="Allgemein">
            <ToggleRow name="enabled" label="Moderation an" description="Julia prüft jede Nachricht im Twitch- und Kick-Chat." defaultChecked={mod.enabled} />
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Nicht geprüft werden</span>
              <select name="exempt" defaultValue={mod.exempt} className="input max-w-sm">
                {STREAM_MOD_EXEMPT.map((x) => (
                  <option key={x} value={x}>
                    {STREAM_MOD_EXEMPT_LABELS[x]}
                  </option>
                ))}
              </select>
            </label>
            <ToggleRow
              name="warnFirst"
              label="Erst verwarnen"
              description="Beim ersten Verstoß innerhalb von 10 Minuten wird nur die Nachricht gelöscht und ein Hinweis geschrieben. Erst danach gibt es Timeout oder Bann."
              defaultChecked={mod.warnFirst}
            />
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Hinweis im Chat ({'{user}'} = Name, {'{reason}'} = Grund; leer = kein Hinweis)</span>
              <input name="warnMessage" defaultValue={mod.warnMessage} maxLength={300} className="input" />
            </label>
            <NumberField name="permitSec" label={`${prefix}permit gilt`} defaultValue={mod.permitSec} min={10} max={600} suffix="Sek." />
          </SectionCard>
          <FilterCard filter="words" mod={mod}>
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Verbotene Wörter (eins pro Zeile)</span>
              <textarea name="words.list" defaultValue={mod.words.list.join('\n')} rows={4} className="input" />
            </label>
          </FilterCard>
          <FilterCard filter="links" mod={mod}>
            <label className="grid gap-1 text-sm">
              <span className="text-fog-300">Immer erlaubte Seiten (eine pro Zeile, Unterseiten zählen mit)</span>
              <textarea name="links.allow" defaultValue={mod.links.allow.join('\n')} rows={3} className="input" />
            </label>
          </FilterCard>
          <FilterCard filter="caps" mod={mod}>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField name="caps.minLength" label="Ab Länge" defaultValue={mod.caps.minLength} min={5} max={200} suffix="Zeichen" />
              <NumberField name="caps.percent" label="Ab Anteil Großbuchstaben" defaultValue={mod.caps.percent} min={30} max={100} suffix="%" />
            </div>
          </FilterCard>
          <FilterCard filter="symbols" mod={mod}>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField name="symbols.minLength" label="Ab Länge" defaultValue={mod.symbols.minLength} min={5} max={200} suffix="Zeichen" />
              <NumberField name="symbols.percent" label="Ab Anteil Sonderzeichen" defaultValue={mod.symbols.percent} min={20} max={100} suffix="%" />
            </div>
          </FilterCard>
          <FilterCard filter="repeat" mod={mod}>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField name="repeat.chars" label="Gleiches Zeichen hintereinander ab" defaultValue={mod.repeat.chars} min={3} max={100} suffix="×" />
              <NumberField name="repeat.words" label="Gleiches Wort ab" defaultValue={mod.repeat.words} min={2} max={50} suffix="×" />
            </div>
          </FilterCard>
          <FilterCard filter="length" mod={mod}>
            <NumberField name="length.max" label="Höchstens" defaultValue={mod.length.max} min={20} max={500} suffix="Zeichen" />
          </FilterCard>
        </fieldset>
        <div className="flex items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
            {pending ? 'Speichere …' : 'Speichern'}
          </button>
          {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
        </div>
      </KeepForm>
      <ModLog log={log} />
    </div>
  );
}
