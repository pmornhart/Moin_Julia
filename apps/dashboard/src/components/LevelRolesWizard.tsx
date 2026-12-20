'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { DEFAULT_LEVEL_ROLE_LEVELS, DEFAULT_LEVEL_ROLE_NAME, LEVEL_TRACKS, LEVEL_TRACK_ICONS, LEVEL_TRACK_LABELS, levelRoleColor, levelRoleName, parseLevelList, type LevelTrack } from '@moin/shared';

/**
 * Level → Belohnungen: „🪄 Level-Rollen automatisch erstellen“ (0.80.0).
 * Ein Knopf legt die Rollen an, sortiert sie und trägt sie als Belohnung ein.
 */
export function LevelRolesWizard({ canEdit, run, initialTrack }: { canEdit: boolean; initialTrack?: LevelTrack; run: (input: { levels: string; template: string; hoist: boolean; track: LevelTrack }) => Promise<{ ok: boolean; message?: string }> }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(!!initialTrack);
  const [levels, setLevels] = useState(DEFAULT_LEVEL_ROLE_LEVELS.join(', '));
  const [template, setTemplate] = useState(initialTrack && initialTrack !== 'total' ? `${LEVEL_TRACK_LABELS[initialTrack]}-Level {level}` : DEFAULT_LEVEL_ROLE_NAME);
  const [hoist, setHoist] = useState(false);
  const [track, setTrack] = useState<LevelTrack>(initialTrack ?? 'total');
  const defaultName = (t: LevelTrack) => (t === 'total' ? DEFAULT_LEVEL_ROLE_NAME : `${LEVEL_TRACK_LABELS[t]}-Level {level}`);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const list = parseLevelList(levels);
  const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
  return (
    <section className="card mb-6 grid max-w-2xl gap-3 p-5 text-sm" data-testid="level-roles-wizard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-display text-lg font-semibold">🪄 Level-Rollen automatisch erstellen</p>
      </div>
      {!open && (
        // Alle drei Arten direkt sichtbar (Rückmeldung Philip: „Voice steht da nicht“)
        <div className="flex flex-wrap gap-2" data-testid="level-roles-tracks">
          {LEVEL_TRACKS.map((t) => (
            <button
              key={t}
              type="button"
              className={t === 'total' ? 'btn-primary' : 'btn-ghost'}
              disabled={!canEdit}
              onClick={() => {
                setTrack(t);
                setTemplate(defaultName(t));
                setOpen(true);
              }}
            >
              {LEVEL_TRACK_ICONS[t]} {LEVEL_TRACK_LABELS[t]}-Level-Rollen erstellen
            </button>
          ))}
        </div>
      )}
      <p className="text-fog-300">Legt für jedes Level eine Rolle an (Farbverlauf, ohne Rechte), sortiert sie richtig und trägt sie unten als Belohnung ein – fürs Gesamt-, Chat- oder Voice-Level. Gleichnamige Rollen werden übernommen statt doppelt angelegt.</p>
      {open && (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Für welches Level">
            {LEVEL_TRACKS.map((t) => (
              <label key={t} className={`cursor-pointer rounded-full border px-3 py-1 ${track === t ? 'border-coral-500 text-coral-400' : 'border-ink-700'}`}>
                <input
                  type="radio"
                  name="level-track"
                  className="sr-only"
                  checked={track === t}
                  onChange={() => {
                    // Name mitwechseln, solange er noch der Standard der alten Art ist
                    if (template === defaultName(track)) setTemplate(defaultName(t));
                    setTrack(t);
                  }}
                />
                {LEVEL_TRACK_ICONS[t]} {LEVEL_TRACK_LABELS[t]}
              </label>
            ))}
          </div>
          <label className="grid gap-1">
            <span className="text-fog-300">Level (mit Komma getrennt)</span>
            <input className="input" value={levels} onChange={(e) => setLevels(e.target.value)} aria-label="Level für die Rollen" />
          </label>
          <label className="grid gap-1">
            <span className="text-fog-300">Name der Rollen – {'{level}'} wird zur Zahl</span>
            <input className="input" value={template} maxLength={90} onChange={(e) => setTemplate(e.target.value)} aria-label="Name der Level-Rollen" />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={hoist} onChange={(e) => setHoist(e.target.checked)} />
            In der Mitgliederliste getrennt anzeigen
          </label>
          {list.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Vorschau">
              {list.map((l, i) => (
                <li key={l} className="rounded-full border border-ink-700 px-3 py-1" style={{ color: hex(levelRoleColor(i, list.length)) }}>
                  {levelRoleName(template, l)}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn-primary"
              disabled={!canEdit || pending || !list.length}
              onClick={() =>
                start(async () => {
                  const res = await run({ levels, template, hoist, track });
                  setResult(res);
                  // Neue Belohnungen ins Formular holen (Seite baut den Editor dann frisch auf)
                  router.replace(`${pathname}?neu=${Date.now()}`, { scroll: false });
                })
              }
            >
              {pending ? '…' : `${list.length} Rolle(n) erstellen`}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              Abbrechen
            </button>
          </div>
        </>
      )}
      {result?.message && <p className={result.ok ? 'text-sea-400' : 'text-sun-400'}>{result.message}</p>}
    </section>
  );
}
