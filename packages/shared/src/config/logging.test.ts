import { describe, expect, it } from 'vitest';
import { LOG_CATEGORIES, logTarget, loggingConfigSchema, parseLoggingConfig } from './logging.js';

describe('Logging-Konfiguration', () => {
  it('liefert vollständige Standardwerte für eine leere Konfiguration', () => {
    const config = parseLoggingConfig({});
    expect(config.defaultChannelId).toBeNull();
    expect(config.ignoreBots).toBe(true);
    expect(Object.keys(config.categories)).toEqual([...LOG_CATEGORIES]);
    expect(config.categories.voice).toEqual({ enabled: true, channelId: null, events: {} });
  });

  it('fällt bei kaputten Daten auf Standardwerte zurück', () => {
    expect(parseLoggingConfig({ defaultChannelId: 'kein-snowflake' }).defaultChannelId).toBeNull();
    expect(parseLoggingConfig(null).ignoredChannelIds).toEqual([]);
  });

  it('ergänzt fehlende Kategorien bei Teil-Konfigurationen', () => {
    const config = parseLoggingConfig({ categories: { voice: { enabled: false } } });
    expect(config.categories.voice.enabled).toBe(false);
    expect(config.categories.messages.enabled).toBe(true);
  });

  it('Zielkanal: eigener Kanal vor Standard-Kanal, aus = null', () => {
    const config = loggingConfigSchema.parse({
      defaultChannelId: '100000000000000001',
      categories: { messages: { channelId: '100000000000000002' }, voice: { enabled: false } },
    });
    expect(logTarget(config, 'messages')).toBe('100000000000000002');
    expect(logTarget(config, 'members')).toBe('100000000000000001');
    expect(logTarget(config, 'voice')).toBeNull();
  });

  it('ohne Standard-Kanal wird nichts gesendet', () => {
    expect(logTarget(parseLoggingConfig({}), 'messages')).toBeNull();
  });
});

describe('Logging: einzelne Ereignisse und Ausnahmen (0.85.0)', () => {
  it('Ereignis aus, Rest an; Kategorie aus → alles aus', async () => {
    const { parseLoggingConfig, logEventEnabled } = await import('./logging.js');
    const cfg = parseLoggingConfig({ categories: { messages: { events: { edited: false } } } });
    expect(logEventEnabled(cfg, 'messages', 'deleted')).toBe(true);
    expect(logEventEnabled(cfg, 'messages', 'edited')).toBe(false);
    const off = parseLoggingConfig({ categories: { messages: { enabled: false } } });
    expect(logEventEnabled(off, 'messages', 'deleted')).toBe(false);
  });

  it('Rollen und Mitglieder ausnehmen', async () => {
    const { parseLoggingConfig, logIgnoresMember } = await import('./logging.js');
    const cfg = parseLoggingConfig({ ignoredRoleIds: ['100000000000000005'], ignoredUserIds: ['100000000000000300'] });
    expect(logIgnoresMember(cfg, '100000000000000300')).toBe(true);
    expect(logIgnoresMember(cfg, '100000000000000301', ['100000000000000005'])).toBe(true);
    expect(logIgnoresMember(cfg, '100000000000000301', ['100000000000000006'])).toBe(false);
    expect(logIgnoresMember(cfg, null)).toBe(false);
  });

  it('alte gespeicherte Einstellungen bleiben gültig (alles an)', async () => {
    const { parseLoggingConfig, LOG_EVENTS, logEventEnabled } = await import('./logging.js');
    const cfg = parseLoggingConfig({ defaultChannelId: '100000000000000022', categories: { voice: { enabled: true, channelId: null } } });
    for (const e of Object.keys(LOG_EVENTS.voice)) expect(logEventEnabled(cfg, 'voice', e)).toBe(true);
    expect(cfg.ignoredRoleIds).toEqual([]);
  });
});
