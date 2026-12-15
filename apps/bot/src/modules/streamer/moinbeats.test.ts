import { describe, expect, it } from 'vitest';
import { normalizeMoinBeatsUrl, parseStreamerConfig, type StreamChatMessage } from '@moin/shared';
import { handleChatCommand, type ChatDeps } from './commands.js';
import { moinbeatsPort, moinbeatsRole, type MoinBeatsPort } from './moinbeats.js';

const msg = (text: string, over: Partial<StreamChatMessage> = {}): StreamChatMessage => ({
  platform: 'twitch',
  channelId: '1',
  messageId: 'm',
  userId: 'u1',
  login: 'max',
  displayName: 'Max',
  text,
  isBroadcaster: false,
  isMod: false,
  isVip: false,
  isSub: false,
  ...over,
});

const base = (moinbeats: MoinBeatsPort | null): ChatDeps => ({
  config: parseStreamerConfig({}),
  channelName: 'Philip',
  cooldowns: new Map(),
  permits: new Map(),
  quotes: { random: async () => null, get: async () => null, add: async () => 1, remove: async () => false },
  editor: { save: async () => undefined },
  stream: async () => null,
  count: async () => 0,
  points: async () => 0,
  moinbeats,
});

describe('MoinBeats-Anbindung', () => {
  it('reicht Musik-Befehle weiter und nimmt die Antwort', async () => {
    const seen: string[] = [];
    const port: MoinBeatsPort = {
      chat: async (m) => {
        seen.push(m.text);
        return m.text.startsWith('!sr') ? { handled: true, reply: '✅ Bürolied ist auf Platz 2.' } : { handled: false, reply: null };
      },
    };
    expect(await handleChatCommand(msg('!sr bürolied'), base(port))).toBe('✅ Bürolied ist auf Platz 2.');
    expect(await handleChatCommand(msg('!ping'), base(port))).toContain('Pong');
    expect(seen).toEqual(['!sr bürolied']);
  });

  it('MoinBeats nicht erreichbar: kein Absturz, keine Antwort', async () => {
    const port: MoinBeatsPort = { chat: async () => Promise.reject(new Error('weg')) };
    expect(await handleChatCommand(msg('!song'), base(port))).toBeNull();
  });

  it('schickt Rolle, Name und Schlüssel richtig', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ handled: true, reply: 'ok' }));
    }) as unknown as typeof fetch;
    const answer = await moinbeatsPort('http://mb:3100', 'mb_geheim', fake).chat(msg('!skip', { isMod: true, platform: 'kick' }));
    expect(answer).toEqual({ handled: true, reply: 'ok' });
    expect(calls[0]?.url).toBe('http://mb:3100/api/ext/chat');
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer mb_geheim');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ platform: 'kick', user: 'Max', role: 'mod', text: '!skip' });
    expect(moinbeatsRole(msg('x', { isSub: true, isVip: true }))).toBe('vip');
    expect(moinbeatsRole(msg('x', { isBroadcaster: true }))).toBe('broadcaster');
  });

  it('Adresse prüfen', () => {
    expect(normalizeMoinBeatsUrl(' https://musik.example.de/ ')).toBe('https://musik.example.de');
    expect(normalizeMoinBeatsUrl('192.168.1.60:3100')).toBeNull();
    expect(normalizeMoinBeatsUrl('javascript:alert(1)')).toBeNull();
    expect(parseStreamerConfig({}).moinbeats).toEqual({ enabled: false, url: '' });
  });
});
