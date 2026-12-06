import { describe, expect, it } from 'vitest';
import { parseStreamerConfig, type StreamChatMessage, type StreamCommand } from '@moin/shared';
import { handleChatCommand, timerDue, type ChatDeps } from './commands.js';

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

function deps(config: unknown = {}, over: Partial<ChatDeps> = {}): ChatDeps & { saved: StreamCommand[][]; quotes: ChatDeps['quotes'] & { list: { number: number; text: string }[] } } {
  const list: { number: number; text: string }[] = [];
  const saved: StreamCommand[][] = [];
  const d = {
    config: parseStreamerConfig(config),
    channelName: 'Philip',
    cooldowns: new Map<string, number>(),
    permits: new Map<string, number>(),
    now: 1_000_000,
    quotes: {
      list,
      random: async () => list[0] ?? null,
      get: async (n: number) => list.find((q) => q.number === n) ?? null,
      add: async (text: string) => {
        list.push({ number: list.length + 1, text });
        return list.length;
      },
      remove: async (n: number) => {
        const i = list.findIndex((q) => q.number === n);
        if (i < 0) return false;
        list.splice(i, 1);
        return true;
      },
    },
    editor: { save: async (c: StreamCommand[]) => void saved.push(c) },
    saved,
    ...over,
  };
  return d as never;
}

describe('Streamer-Modus: Befehle im Chat', () => {
  it('eigener Befehl mit Platzhaltern, Rechten und Plattform', async () => {
    const d = deps({ commands: [{ name: 'hug', response: '{user} umarmt {touser} 🤗' }, { name: 'mods', response: 'nur Mods', permission: 'mod' }, { name: 'k', response: 'kick', target: 'kick' }] });
    expect(await handleChatCommand(msg('!hug @Lisa'), d)).toBe('Max umarmt Lisa 🤗');
    expect(await handleChatCommand(msg('!mods'), d)).toBeNull();
    expect(await handleChatCommand(msg('!mods', { isMod: true }), d)).toBe('nur Mods');
    expect(await handleChatCommand(msg('!k'), d)).toBeNull();
    expect(await handleChatCommand(msg('!k', { platform: 'kick' }), d)).toBe('kick');
    expect(await handleChatCommand(msg('kein befehl'), d)).toBeNull();
  });

  it('Abklingzeit für alle und pro Person, Mods ausgenommen', async () => {
    const d = deps({ commands: [{ name: 'dc', response: 'discord.gg/x', cooldownSec: 30, userCooldownSec: 60 }] });
    expect(await handleChatCommand(msg('!dc'), d)).toBe('discord.gg/x');
    expect(await handleChatCommand(msg('!dc', { userId: 'u2' }), d)).toBeNull();
    expect(await handleChatCommand(msg('!dc', { isMod: true }), d)).toBe('discord.gg/x');
    d.now = 1_000_000 + 31_000;
    expect(await handleChatCommand(msg('!dc', { userId: 'u2' }), d)).toBe('discord.gg/x');
    d.now = 1_000_000 + 62_000;
    expect(await handleChatCommand(msg('!dc'), d)).toBe('discord.gg/x');
  });

  it('!befehle zeigt nur, was man darf', async () => {
    const d = deps({ commands: [{ name: 'a', response: 'x' }, { name: 'b', response: 'x', permission: 'mod' }] });
    expect(await handleChatCommand(msg('!befehle'), d)).toBe('📋 Befehle: !a');
    expect(await handleChatCommand(msg('!commands', { isBroadcaster: true }), d)).toBe('📋 Befehle: !a, !b');
  });

  it('Zitate: speichern nur Mods, abrufen alle', async () => {
    const d = deps();
    expect(await handleChatCommand(msg('!quote'), d)).toContain('Noch keine Zitate');
    expect(await handleChatCommand(msg('!addquote Hallo Welt'), d)).toBeNull();
    expect(await handleChatCommand(msg('!addquote Hallo Welt', { isMod: true }), d)).toBe('💾 Zitat #1 gespeichert.');
    expect(await handleChatCommand(msg('!quote 1'), d)).toBe('💬 #1: Hallo Welt');
    expect(await handleChatCommand(msg('!zitat 5'), d)).toBe('Zitat #5 gibt es nicht.');
    expect(await handleChatCommand(msg('!delquote 1', { isMod: true }), d)).toBe('🗑️ Zitat #1 gelöscht.');
  });

  it('!addcom / !editcom / !delcom für Mods', async () => {
    const d = deps({ commands: [{ name: 'alt', response: 'x' }] });
    expect(await handleChatCommand(msg('!addcom !neu Hallo {user}'), d)).toBeNull();
    expect(await handleChatCommand(msg('!addcom !neu Hallo {user}', { isMod: true }), d)).toBe('✅ !neu angelegt.');
    expect(d.saved.at(-1)?.map((c) => c.name)).toEqual(['alt', 'neu']);
    expect(await handleChatCommand(msg('!addcom alt doppelt', { isMod: true }), d)).toContain('gibt es schon');
    expect(await handleChatCommand(msg('!editcom !alt neu', { isMod: true }), d)).toBe('✅ !alt geändert.');
    expect(d.saved.at(-1)?.[0]?.response).toBe('neu');
    expect(await handleChatCommand(msg('!addcom !ping x', { isMod: true }), d)).toBe('!ping ist ein eingebauter Befehl.');
    expect(await handleChatCommand(msg('!delcom !alt', { isBroadcaster: true }), d)).toBe('🗑️ !alt gelöscht.');
    expect(await handleChatCommand(msg('!delcom !weg', { isMod: true }), d)).toBe('!weg gibt es nicht.');
  });

  it('eingebaute Befehle lassen sich abschalten', async () => {
    const d = deps({ builtins: { ping: false, quotes: false, commandList: false, chatEditing: false } });
    for (const t of ['!ping', '!quote', '!befehle']) expect(await handleChatCommand(msg(t), d)).toBeNull();
    expect(await handleChatCommand(msg('!addcom !x y', { isMod: true }), d)).toBeNull();
  });

  it('Timer: Zeit und Chat-Zeilen', () => {
    const t = { intervalMin: 10, minLines: 3 };
    expect(timerDue(t, { lastSentAt: 0, linesSince: 5, nextMessage: 0 }, 9 * 60_000)).toBe(false);
    expect(timerDue(t, { lastSentAt: 0, linesSince: 2, nextMessage: 0 }, 11 * 60_000)).toBe(false);
    expect(timerDue(t, { lastSentAt: 0, linesSince: 3, nextMessage: 0 }, 10 * 60_000)).toBe(true);
  });
});
