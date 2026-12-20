'use client';

import { useState, useTransition } from 'react';
import { DEFAULT_LEVEL_ROLE_LEVELS, LEVEL_CATEGORY_NAME, levelTextName, levelVoiceName, parseLevelList } from '@moin/shared';

/**
 * Level → Belohnungen: „🔓 Level-Kanäle erstellen“ (0.85.1, Wunsch Philip): pro Level ein Text-Chat und ein
 * Sprachkanal, die nur ab diesem Level sichtbar sind. Fehlende Rollen „Level N“ legt der Knopf gleich mit an.
 */
export function LevelChannelsWizard({
  canEdit,
  initialLevels,
  autoOpen,
  run,
}: {
  canEdit: boolean;
  initialLevels: number[];
  autoOpen?: boolean;
  run: (input: { levels: string; text: boolean; voice: boolean }) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [open, setOpen] = useState(!!autoOpen);
  const [levels, setLevels] = useState((initialLevels.length ? initialLevels : [...DEFAULT_LEVEL_ROLE_LEVELS]).join(', '));
  const [text, setText] = useState(true);
  const [voice, setVoice] = useState(true);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const list = parseLevelList(levels);
  const count = list.length * ((text ? 1 : 0) + (voice ? 1 : 0));
  return (
    <section className="card mb-6 grid max-w-2xl gap-3 p-5 text-sm" data-testid="level-channels-wizard">
      <p className="font-display text-lg font-semibold">🔓 Level-Kanäle erstellen</p>
      <p className="text-fog-300">
        Pro Level ein eigener Text-Chat und Sprachkanal im Ordner „{LEVEL_CATEGORY_NAME}“. Sehen und nutzen können ihn nur Mitglieder mit der Rolle dieses Levels oder einer höheren – alle Rechte werden
        passend gesetzt. Fehlende Rollen „Level 5“, „Level 10“ … werden gleich mit angelegt.
      </p>
      {!open ? (
        <div>
          <button type="button" className="btn-primary" disabled={!canEdit} onClick={() => setOpen(true)}>
            🔓 Level-Kanäle erstellen
          </button>
        </div>
      ) : (
        <>
          <label className="grid gap-1">
            <span className="text-fog-300">Level (mit Komma getrennt)</span>
            <input className="input" value={levels} onChange={(e) => setLevels(e.target.value)} aria-label="Level für die Kanäle" />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={text} onChange={(e) => setText(e.target.checked)} aria-label="Text-Chat je Level" />
              💬 Text-Chat
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} aria-label="Sprachkanal je Level" />
              🔊 Sprachkanal
            </label>
          </div>
          {count > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Vorschau der Level-Kanäle">
              {list.flatMap((l) => [text ? levelTextName(l) : null, voice ? levelVoiceName(l) : null].filter(Boolean).map((n) => (
                <li key={n} className="rounded-full border border-ink-700 px-3 py-1">
                  {n?.startsWith('🔊') ? n : `# ${n}`}
                </li>
              )))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn-primary"
              disabled={!canEdit || pending || count === 0}
              onClick={() =>
                start(async () => {
                  setResult(await run({ levels, text, voice }));
                })
              }
            >
              {pending ? '…' : `${count} Kanäle erstellen`}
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
