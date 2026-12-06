import { describe, expect, it } from 'vitest';
import { clampChatText, kickBadgeFlags, parseChatCommand, parseStreamerConfig, twitchBadgeFlags } from './streamer.js';

describe('Streamer-Modus', () => {
  it('Standard-Einstellungen', () => {
    const c = parseStreamerConfig(undefined);
    expect(c.prefix).toBe('!');
    expect(c.platforms).toEqual({ twitch: true, kick: true });
    expect(c.builtins.ping).toBe(true);
    expect(parseStreamerConfig({ prefix: '' }).prefix).toBe('!');
  });
  it('erkennt Befehle', () => {
    expect(parseChatCommand('!Ping', '!')).toEqual({ name: 'ping', args: [] });
    expect(parseChatCommand('  !sr  Never Gonna  ', '!')).toEqual({ name: 'sr', args: ['Never', 'Gonna'] });
    expect(parseChatCommand('hallo !ping', '!')).toBeNull();
    expect(parseChatCommand('!', '!')).toBeNull();
    expect(parseChatCommand('?? hi', '??')).toEqual({ name: 'hi', args: [] });
  });
  it('Abzeichen', () => {
    expect(twitchBadgeFlags([{ set_id: 'broadcaster' }])).toEqual({ isBroadcaster: true, isMod: true, isVip: false, isSub: false });
    expect(twitchBadgeFlags([{ set_id: 'moderator' }, { set_id: 'subscriber' }])).toMatchObject({ isMod: true, isSub: true, isBroadcaster: false });
    expect(kickBadgeFlags([{ type: 'moderator' }], false)).toMatchObject({ isMod: true, isBroadcaster: false });
    expect(kickBadgeFlags([], true)).toMatchObject({ isMod: true, isBroadcaster: true });
  });
  it('kürzt lange Texte', () => {
    expect(clampChatText('a  b')).toBe('a b');
    expect(clampChatText('x'.repeat(600))).toHaveLength(500);
  });
});
