import { describe, expect, it } from 'vitest';
import { HedgeTimeout, hedged } from './hedge.js';

const after = <T>(ms: number, value: T, fail = false) => new Promise<T>((resolve, reject) => setTimeout(() => (fail ? reject(new Error(String(value))) : resolve(value)), ms));

describe('Julia: schnellste Antwort gewinnt', () => {
  it('erstes Modell schnell → nur das eine', async () => {
    const started: string[] = [];
    const r = await hedged(['a', 'b'], (m) => (started.push(m), after(5, m)), { hedgeMs: 50, deadlineMs: 500 });
    expect(r).toEqual({ value: 'a', item: 'a' });
    expect(started).toEqual(['a']);
  });

  it('erstes Modell hängt → zweites startet parallel und gewinnt', async () => {
    const t0 = Date.now();
    const r = await hedged(['lahm', 'flott'], (m) => (m === 'lahm' ? after(1000, m) : after(10, m)), { hedgeMs: 30, deadlineMs: 2000 });
    expect(r.item).toBe('flott');
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('Fehler → sofort das nächste, ohne auf die Wartezeit zu warten', async () => {
    const t0 = Date.now();
    const r = await hedged(['kaputt', 'gut'], (m) => (m === 'kaputt' ? after(5, m, true) : after(5, m)), { hedgeMs: 1000, deadlineMs: 3000 });
    expect(r.item).toBe('gut');
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('harte Obergrenze: keine Antwort Minuten später', async () => {
    await expect(hedged(['a', 'b'], (m) => after(1000, m), { hedgeMs: 10, deadlineMs: 60 })).rejects.toBeInstanceOf(HedgeTimeout);
  });

  it('alle scheitern → letzter Fehler; „aufgeben“ stoppt sofort', async () => {
    await expect(hedged(['a', 'b'], (m) => after(5, m, true), { hedgeMs: 100, deadlineMs: 1000 })).rejects.toThrow('b');
    const started: string[] = [];
    await expect(hedged(['a', 'b'], (m) => (started.push(m), after(5, m, true)), { hedgeMs: 100, deadlineMs: 1000, onError: () => false })).rejects.toThrow('a');
    expect(started).toEqual(['a']);
  });
});
