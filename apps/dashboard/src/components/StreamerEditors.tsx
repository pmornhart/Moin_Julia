'use client';

import { useActionState, useState } from 'react';
import { STREAM_PERMISSION_LABELS, STREAM_PERMISSIONS, STREAM_PLACEHOLDERS, type StreamCommand, type StreamTimer } from '@moin/shared';
import { deleteStreamCounter, deleteStreamQuote, saveStreamCommands, saveStreamTimers, setStreamCounter } from '@/app/g/[guildId]/streamer/actions';
import type { ActionResult } from '@/app/g/[guildId]/actions';
import { ActionButton } from './ActionButton';
import { NumberField, SectionCard } from './FormParts';
import { KeepForm } from './KeepForm';

const TARGET_LABELS = { both: 'Twitch + Kick', twitch: 'nur Twitch', kick: 'nur Kick' } as const;

function SaveBar({ canEdit, pending, state }: { canEdit: boolean; pending: boolean; state: ActionResult | null }) {
  return (
    <div className="flex items-center gap-4">
      <button type="submit" className="btn-primary" disabled={!canEdit || pending}>
        {pending ? 'Speichere …' : 'Speichern'}
      </button>
      {state?.message && <p className={`text-sm ${state.ok ? 'text-sea-400' : 'text-danger-500'}`}>{state.message}</p>}
    </div>
  );
}

function Placeholders() {
  return (
    <details className="rounded-2xl border border-ink-700 px-5 py-4 text-sm">
      <summary className="cursor-pointer font-semibold text-fog-300">Platzhalter für Antworten</summary>
      <dl className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {STREAM_PLACEHOLDERS.map((p) => (
          <div key={p.token} className="contents">
            <dt>
              <code>{p.token}</code>
            </dt>
            <dd className="text-fog-500">{p.help}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

type CommandRow = StreamCommand & { uid: number };

/** Eigene Chat-Befehle wie bei BotRix: Name, Aliase, Antwort mit Platzhaltern, Rechte, Abklingzeiten, Plattform */
export function StreamCommandsEditor({ guildId, canEdit, prefix, commands }: { guildId: string; canEdit: boolean; prefix: string; commands: StreamCommand[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamCommands(guildId, form), null);
  const [rows, setRows] = useState<CommandRow[]>(commands.map((c, i) => ({ ...c, uid: i })));
  const [nextUid, setNextUid] = useState(commands.length);
  const [filter, setFilter] = useState('');
  const shown = (r: CommandRow) => !filter || r.name.includes(filter.toLowerCase()) || r.response.toLowerCase().includes(filter.toLowerCase());

  return (
    <KeepForm action={action} className="grid max-w-4xl gap-6">
      <Placeholders />
      <fieldset disabled={!canEdit || pending} className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <input className="input max-w-xs" placeholder="Befehle durchsuchen …" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Befehle durchsuchen" />
          <button
            type="button"
            className="btn-ghost"
            disabled={rows.length >= 300}
            onClick={() => {
              setRows([{ uid: nextUid, name: '', aliases: [], response: '', permission: 'everyone', cooldownSec: 5, userCooldownSec: 0, target: 'both', enabled: true }, ...rows]);
              setNextUid(nextUid + 1);
              setFilter('');
            }}
          >
            + Befehl
          </button>
          <span className="text-sm text-fog-500">{rows.length} / 300</span>
        </div>
        {rows.length === 0 && <p className="text-sm text-fog-500">Noch keine eigenen Befehle. Mods können sie auch im Chat anlegen: {prefix}addcom {prefix}discord Unser Discord: …</p>}
        {rows.map((r, i) => (
          <div key={r.uid} className={`grid gap-3 rounded-xl border border-ink-700 p-4 ${shown(r) ? '' : 'hidden'}`}>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Befehl</span>
                <span className="flex items-center gap-1">
                  <span className="text-fog-500">{prefix}</span>
                  <input name={`cmd.${i}.name`} defaultValue={r.name} maxLength={30} required className="input" placeholder="discord" />
                </span>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Weitere Namen</span>
                <input name={`cmd.${i}.aliases`} defaultValue={r.aliases.join(', ')} className="input" placeholder="dc, server" />
              </label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name={`cmd.${i}.enabled`} defaultChecked={r.enabled} className="size-4 accent-coral-500" />
                an
              </label>
            </div>
            <label className="grid gap-1.5 text-sm">
              <span className="font-semibold">Antwort</span>
              <textarea name={`cmd.${i}.response`} defaultValue={r.response} maxLength={500} required rows={2} className="input" placeholder="Hey {user}, unser Discord: …" />
            </label>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Wer darf</span>
                <select name={`cmd.${i}.permission`} defaultValue={r.permission} className="input">
                  {STREAM_PERMISSIONS.map((p) => (
                    <option key={p} value={p}>
                      {STREAM_PERMISSION_LABELS[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Wo</span>
                <select name={`cmd.${i}.target`} defaultValue={r.target} className="input">
                  {Object.entries(TARGET_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <NumberField name={`cmd.${i}.cooldownSec`} label="Pause für alle" defaultValue={r.cooldownSec} min={0} max={3600} suffix="Sek." />
              <NumberField name={`cmd.${i}.userCooldownSec`} label="Pause pro Person" defaultValue={r.userCooldownSec} min={0} max={3600} suffix="Sek." />
            </div>
            <button type="button" className="w-fit text-sm text-fog-500 hover:text-danger-500" onClick={() => setRows(rows.filter((x) => x.uid !== r.uid))}>
              Entfernen
            </button>
          </div>
        ))}
      </fieldset>
      <SaveBar canEdit={canEdit} pending={pending} state={state} />
    </KeepForm>
  );
}

type TimerRow = StreamTimer & { uid: number };

/** Timer: Nachrichten, die regelmäßig im Chat erscheinen */
export function StreamTimersEditor({ guildId, canEdit, timers }: { guildId: string; canEdit: boolean; timers: StreamTimer[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, form) => saveStreamTimers(guildId, form), null);
  const [rows, setRows] = useState<TimerRow[]>(timers.map((t, i) => ({ ...t, uid: i })));
  const [nextUid, setNextUid] = useState(timers.length);

  return (
    <KeepForm action={action} className="grid max-w-4xl gap-6">
      <Placeholders />
      <fieldset disabled={!canEdit || pending} className="grid gap-4">
        {rows.length === 0 && <p className="text-sm text-fog-500">Noch keine Timer – z. B. alle 20 Minuten „Folgt mir auf Discord: …“.</p>}
        {rows.map((t, i) => (
          <SectionCard key={t.uid} title={t.name || 'Neuer Timer'}>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Name</span>
                <input name={`timer.${i}.name`} defaultValue={t.name} maxLength={40} required className="input" placeholder="Discord" />
              </label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" name={`timer.${i}.enabled`} defaultChecked={t.enabled} className="size-4 accent-coral-500" />
                an
              </label>
            </div>
            <label className="grid gap-1.5 text-sm">
              <span className="font-semibold">Nachrichten (eine pro Zeile, werden der Reihe nach gesendet)</span>
              <textarea name={`timer.${i}.messages`} defaultValue={t.messages.join('\n')} rows={3} required className="input" />
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumberField name={`timer.${i}.intervalMin`} label="Alle" defaultValue={t.intervalMin} min={1} max={240} suffix="Min." />
              <NumberField name={`timer.${i}.minLines`} label="Mindestens Chat-Nachrichten dazwischen" defaultValue={t.minLines} min={0} max={200} />
              <label className="grid gap-1.5 text-sm">
                <span className="font-semibold">Wo</span>
                <select name={`timer.${i}.target`} defaultValue={t.target} className="input">
                  {Object.entries(TARGET_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name={`timer.${i}.onlyLive`} defaultChecked={t.onlyLive} className="size-4 accent-coral-500" />
                Nur senden, wenn du live bist
              </label>
              <button type="button" className="text-sm text-fog-500 hover:text-danger-500" onClick={() => setRows(rows.filter((x) => x.uid !== t.uid))}>
                Entfernen
              </button>
            </div>
          </SectionCard>
        ))}
        {rows.length < 30 && (
          <button
            type="button"
            className="btn-ghost w-fit"
            onClick={() => {
              setRows([...rows, { uid: nextUid, name: '', messages: [''], intervalMin: 15, minLines: 5, onlyLive: true, target: 'both', enabled: true }]);
              setNextUid(nextUid + 1);
            }}
          >
            + Timer
          </button>
        )}
      </fieldset>
      <SaveBar canEdit={canEdit} pending={pending} state={state} />
    </KeepForm>
  );
}

/** Zitate (aus dem Chat gespeichert) und Zähler ({count:name}) ansehen, ändern, löschen */
export function StreamQuotesList({
  guildId,
  canEdit,
  prefix,
  quotes,
  counters,
}: {
  guildId: string;
  canEdit: boolean;
  prefix: string;
  quotes: { number: number; text: string; addedBy: string; platform: string; createdAt: string }[];
  counters: { name: string; value: number }[];
}) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(counters.map((c) => [c.name, String(c.value)])));
  return (
    <div className="grid max-w-4xl gap-6">
      <SectionCard title="Zähler" description={`Werden mit {count:name} in Befehlen hochgezählt, z. B. ${prefix}tod → „{count:tode}. Tod 💀“.`}>
        {counters.length === 0 && <p className="text-sm text-fog-500">Noch keine Zähler.</p>}
        {counters.map((c) => (
          <div key={c.name} className="flex flex-wrap items-center gap-3 text-sm">
            <code className="min-w-24">{c.name}</code>
            <input
              type="number"
              min={0}
              className="input w-32"
              aria-label={`Wert von ${c.name}`}
              value={values[c.name] ?? ''}
              disabled={!canEdit}
              onChange={(e) => setValues({ ...values, [c.name]: e.target.value })}
            />
            <ActionButton label="Setzen" disabled={!canEdit} run={() => setStreamCounter(guildId, c.name, Number(values[c.name]))} />
            <ActionButton label="Löschen" confirm={`Zähler „${c.name}“ löschen?`} disabled={!canEdit} run={() => deleteStreamCounter(guildId, c.name)} />
          </div>
        ))}
      </SectionCard>
      <SectionCard title={`Zitate (${quotes.length})`} description={`Mods speichern sie im Chat mit ${prefix}addquote Text, alle rufen sie mit ${prefix}quote oder ${prefix}quote Nummer ab.`}>
        {quotes.length === 0 && <p className="text-sm text-fog-500">Noch keine Zitate.</p>}
        <ul className="grid gap-2">
          {quotes.map((q) => (
            <li key={q.number} className="flex flex-wrap items-start gap-3 rounded-xl border border-ink-700 px-4 py-3 text-sm">
              <span className="font-semibold text-coral-400">#{q.number}</span>
              <span className="min-w-0 flex-1 break-words">{q.text}</span>
              <span className="text-xs text-fog-500">
                {q.addedBy} · {q.platform === 'twitch' ? 'Twitch' : 'Kick'} · {new Date(q.createdAt).toLocaleDateString('de-DE')}
              </span>
              <ActionButton label="Löschen" confirm={`Zitat #${q.number} löschen?`} disabled={!canEdit} run={() => deleteStreamQuote(guildId, q.number)} />
            </li>
          ))}
        </ul>
      </SectionCard>
    </div>
  );
}
