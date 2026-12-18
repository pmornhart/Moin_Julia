'use client';

import { useState, useTransition } from 'react';
import type { VoiceAccessReport } from '@/lib/voice-access';

type Run = (fix: boolean) => Promise<{ ok: boolean; message?: string; report?: VoiceAccessReport }>;

const ICON = { ok: '✅', fixed: '🛠️', blocked: '⚠️', error: '❌' } as const;

/**
 * Julia → „Zugang zu allen Sprachkanälen“ (0.80.0): prüft jeden Sprach-/Bühnenkanal und gibt dem Bot dort
 * Verbinden, Sprechen, Sprachaktivierung und den Sprach-Chat frei. Schalter für neue Kanäle.
 */
export function VoiceAccessCard({ canEdit, auto, run, setAuto, reinviteUrl }: { canEdit: boolean; auto: boolean; run: Run; setAuto: (on: boolean) => Promise<{ ok: boolean; message?: string }>; reinviteUrl: string | null }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message?: string; report?: VoiceAccessReport } | null>(null);
  const [autoOn, setAutoOn] = useState(auto);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);
  const go = (fix: boolean) => start(async () => setResult(await run(fix)));
  const rows = result?.report?.rows ?? [];
  const missingGuild = result?.report?.missingGuild ?? [];
  return (
    <section className="card grid gap-3 p-5 text-sm" data-testid="voice-access">
      <p className="font-display text-lg font-semibold">🔊 Zugang zu allen Sprachkanälen</p>
      <p className="text-fog-300">
        Damit Julia in <b>jeden</b> Sprachkanal kommt, dort sprechen und im Sprach-Chat schreiben kann. Der Bot bekommt dafür pro Kanal eine eigene Ausnahme – die Rechte eurer Mitglieder bleiben, wie sie sind.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={!canEdit || pending} onClick={() => go(true)}>
          {pending ? '…' : '🪄 Jetzt einrichten'}
        </button>
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => go(false)}>
          Nur prüfen
        </button>
        {result && <span className={result.ok ? 'text-sea-400' : 'text-sun-400'}>{result.message}</span>}
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={autoOn}
          disabled={!canEdit}
          onChange={(e) => {
            const on = e.target.checked;
            setAutoOn(on);
            start(async () => setAutoMsg((await setAuto(on)).message ?? null));
          }}
        />
        Neue Sprachkanäle automatisch freigeben
        {autoMsg && <span className="text-xs text-sea-400">{autoMsg}</span>}
      </label>
      {missingGuild.length > 0 && (
        <p className="rounded-xl border border-sun-400/40 bg-sun-400/10 px-4 py-3">
          Dem Bot fehlen server-weit: <b>{missingGuild.join(', ')}</b>.{' '}
          {reinviteUrl ? (
            <a href={reinviteUrl} className="font-semibold text-sea-400 underline" target="_blank" rel="noreferrer">
              Bot-Rechte erneuern
            </a>
          ) : (
            'Bitte den Bot mit dem Einladungs-Link erneut einladen.'
          )}{' '}
          (nichts geht verloren, Discord fragt nur die Rechte neu ab).
        </p>
      )}
      {rows.length > 0 && (
        <ul className="grid gap-1" aria-label="Sprachkanäle">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap gap-2">
              <span aria-hidden>{ICON[r.status]}</span>
              <span className="font-semibold">{r.name}</span>
              {r.detail && <span className="text-fog-400">{r.status === 'fixed' ? `freigegeben: ${r.detail}` : r.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
