'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import type { AutoChannelKey } from '@moin/shared';
import { createChannelFromPreset } from '@/app/g/[guildId]/kanal-actions';

/**
 * „✨ Erstellen“ neben einer Kanal-Auswahl (0.83.0): legt den passenden Kanal im Ordner an,
 * wählt ihn in der Auswahl aus und speichert das Formular gleich mit.
 */
export function CreateChannelButton({
  guildId,
  preset,
  selectId,
  label,
  autoStart = false,
}: {
  guildId: string;
  preset: AutoChannelKey;
  selectId: string;
  label?: string;
  /** Gleich beim Erscheinen loslegen (z. B. nach „Eigenen Kanal erstellen“ auf der Level-Seite) */
  autoStart?: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const run = () =>
    start(async () => {
      const res = await createChannelFromPreset(guildId, preset);
      setResult(res);
      if (!res.ok || !res.channel) return;
      const select = document.getElementById(selectId) as HTMLSelectElement | null;
      if (!select) return;
      if (![...select.options].some((o) => o.value === res.channel!.id)) {
        const option = document.createElement('option');
        option.value = res.channel.id;
        option.textContent = `# ${res.channel.name}`;
        select.append(option);
      }
      select.value = res.channel.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      // Gleich speichern, damit der neue Kanal nicht verloren geht
      select.form?.requestSubmit();
    });

  const started = useRef(false);
  useEffect(() => {
    if (autoStart && !started.current) {
      started.current = true;
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn-ghost whitespace-nowrap px-3 py-1.5 text-sm"
        onClick={run}
        disabled={pending}
        title="Passenden Kanal automatisch im Ordner anlegen und eintragen"
        aria-label={label ? `Kanal erstellen: ${label}` : 'Kanal erstellen'}
      >
        {pending ? '…' : '✨ Erstellen'}
      </button>
      {result && (
        <span role="status" className={`text-xs ${result.ok ? 'text-sea-400' : 'text-danger-500'}`}>
          {result.message}
        </span>
      )}
    </span>
  );
}
