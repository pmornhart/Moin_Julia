'use client';

import { useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';

const KEY = 'moin:flirty-setup';

/**
 * „🪄 Flirt-Ton komplett einrichten“ (0.86.1): nach Erfolg die Seite mit neuem Schlüssel laden, damit das
 * Formular darunter die neuen Werte (Rolle, Kanal, Flirt-Ton an) zeigt – die Meldung bleibt dabei stehen.
 */
export function FlirtySetupButton({ label, run, disabled }: { label: string; run: () => Promise<{ ok: boolean; message?: string }>; disabled?: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message?: string } | null>(null);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(KEY);
      if (saved) {
        sessionStorage.removeItem(KEY);
        setResult(JSON.parse(saved) as { ok: boolean; message?: string });
      }
    } catch {
      // Speicher gesperrt – dann eben ohne Meldung nach dem Neuladen
    }
  }, []);
  const go = () =>
    start(async () => {
      const res = await run();
      setResult(res);
      if (!res.ok) return;
      try {
        sessionStorage.setItem(KEY, JSON.stringify(res));
      } catch {
        // egal
      }
      router.replace(`${path}?flirty=${Date.now()}`);
    });
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button type="button" className="btn-primary" disabled={disabled || pending} onClick={go}>
        {pending ? '…' : label}
      </button>
      {result?.message && <span className={`text-sm ${result.ok ? 'text-sea-400' : 'text-danger-500'}`}>{result.message}</span>}
    </span>
  );
}
