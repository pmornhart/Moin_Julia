/**
 * Schnellste Antwort gewinnt (0.84.2, Rückmeldung Philip: „bricht ab und 10 Minuten später kommt die
 * Nachricht“): Julia startet das erste Modell; kommt nach `hedgeMs` noch nichts – oder scheitert es –,
 * läuft das nächste Modell parallel los. Die erste brauchbare Antwort zählt, spätere werden verworfen.
 * Nach `deadlineMs` ist ganz Schluss – keine Antwort, die Minuten später noch auftaucht.
 */

export class HedgeTimeout extends Error {
  constructor(public readonly deadlineMs: number) {
    super(`Keine Antwort innerhalb von ${Math.round(deadlineMs / 1000)} s`);
    this.name = 'HedgeTimeout';
  }
}

export interface HedgeOptions {
  /** Wartezeit, bevor das nächste Modell zusätzlich startet */
  hedgeMs: number;
  /** Harte Obergrenze für alles zusammen */
  deadlineMs: number;
  /** Fehler eines Modells: `false` = sofort aufgeben (z. B. falscher Schlüssel) */
  onError?: (item: string, error: unknown) => boolean;
}

export function hedged<T>(items: readonly string[], run: (item: string, index: number) => Promise<T>, opts: HedgeOptions): Promise<{ value: T; item: string }> {
  return new Promise((resolve, reject) => {
    if (!items.length) return reject(new Error('Kein Modell zum Probieren'));
    let next = 0;
    let running = 0;
    let done = false;
    let lastError: unknown = null;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      clearTimeout(deadline);
      fn();
    };
    const deadline = setTimeout(() => finish(() => reject(lastError ?? new HedgeTimeout(opts.deadlineMs))), opts.deadlineMs);
    const scheduleHedge = () => {
      if (hedgeTimer) clearTimeout(hedgeTimer);
      hedgeTimer = next < items.length ? setTimeout(launch, opts.hedgeMs) : null;
    };
    function launch() {
      if (done || next >= items.length) return;
      const index = next++;
      const item = items[index]!;
      running++;
      scheduleHedge();
      run(item, index).then(
        (value) => finish(() => resolve({ value, item })),
        (error: unknown) => {
          running--;
          if (done) return;
          lastError = error;
          if (opts.onError && !opts.onError(item, error)) return finish(() => reject(error));
          if (next < items.length) launch(); // gescheitert → sofort das nächste
          else if (running === 0) finish(() => reject(error));
        },
      );
    }
    launch();
  });
}
