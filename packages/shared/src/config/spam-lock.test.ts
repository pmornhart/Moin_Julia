import { describe, expect, it } from 'vitest';
import { lockKey, parseSchutzConfig, spamEscalation } from './schutz.js';
import { parseModerationConfig } from './moderation.js';

describe('Spam-Sperre (0.82.0)', () => {
  it('hat sinnvolle Standardwerte und ist aus', () => {
    const c = parseSchutzConfig({});
    expect(c.spamLock).toEqual({ enabled: false, messages: 40, seconds: 10, minUsers: 4, slowmodeSeconds: 15, durationMin: 10, pauseInvites: true });
    expect(lockKey('1')).toBe('moin:schutz:lock-until:1');
  });

  it('alte Einstellungen ohne spamLock bleiben gültig', () => {
    const c = parseSchutzConfig({ antiRaid: { enabled: true } });
    expect(c.antiRaid.enabled).toBe(true);
    expect(c.spamLock.enabled).toBe(false);
  });

  it('Stufen: Verwarnung → Timeout → länger → noch länger (max. 28 Tage)', () => {
    expect(spamEscalation(1, 10)).toEqual({ type: 'WARN', minutes: 0, step: 1 });
    expect(spamEscalation(2, 10)).toEqual({ type: 'TIMEOUT', minutes: 10, step: 2 });
    expect(spamEscalation(3, 10)).toEqual({ type: 'TIMEOUT', minutes: 60, step: 3 });
    expect(spamEscalation(7, 10)).toEqual({ type: 'TIMEOUT', minutes: 240, step: 4 });
    expect(spamEscalation(5, 1440).minutes).toBe(34_560);
    expect(spamEscalation(4, 2000).minutes).toBe(40_320);
  });

  it('Moderation: Stufen sind standardmäßig an', () => {
    expect(parseModerationConfig({}).automod.spam.escalate).toBe(true);
  });
});
