import { describe, expect, it } from 'vitest';
import { parseTwitchOnline, pushCallbackUrl, twitchTimestampFresh, youtubePushChannel, youtubeTopic, TWITCH_PUSH_PATH } from './alerts-push.js';

describe('Sofort-Meldungen (Push)', () => {
  it('Rückruf-Adresse nur öffentlich mit https', () => {
    expect(pushCallbackUrl('https://moinjulia.morncloud.de/', TWITCH_PUSH_PATH)).toBe('https://moinjulia.morncloud.de/api/push/twitch');
    expect(pushCallbackUrl('https://bot.example.de/dash/', TWITCH_PUSH_PATH)).toBe('https://bot.example.de/dash/api/push/twitch');
    expect(pushCallbackUrl('https://bot.example.de:443', TWITCH_PUSH_PATH)).toBe('https://bot.example.de/api/push/twitch');
    expect(pushCallbackUrl('http://bot.example.de', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl('https://bot.example.de:3000', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl('https://192.168.1.5', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl('https://localhost', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl('https://nas.local', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl('', TWITCH_PUSH_PATH)).toBeNull();
    expect(pushCallbackUrl(undefined, TWITCH_PUSH_PATH)).toBeNull();
  });

  it('Twitch „stream.online“ lesen, Wiederholungen ignorieren', () => {
    const body = { subscription: { type: 'stream.online' }, event: { id: 's1', broadcaster_user_login: 'Moin', broadcaster_user_id: '42', type: 'live', started_at: '2026-12-20T10:00:00Z' } };
    expect(parseTwitchOnline(body)).toEqual({ login: 'moin', userId: '42', streamId: 's1', startedAt: '2026-12-20T10:00:00Z' });
    expect(parseTwitchOnline({ ...body, event: { ...body.event, type: 'rerun' } })).toBeNull();
    expect(parseTwitchOnline({ subscription: { type: 'channel.follow' }, event: body.event })).toBeNull();
    expect(parseTwitchOnline(null)).toBeNull();
  });

  it('YouTube-Kanal aus Meldung und Thema', () => {
    const id = 'UCaaaaaaaaaaaaaaaaaaaaaa';
    expect(youtubePushChannel(`<entry><yt:channelId>${id}</yt:channelId></entry>`)).toBe(id);
    expect(youtubePushChannel(youtubeTopic(id))).toBe(id);
    expect(youtubePushChannel('https://www.youtube.com/xml/feeds/videos.xml?user=abc')).toBeNull();
  });

  it('Twitch-Zeitstempel: höchstens 10 Minuten alt', () => {
    const now = Date.parse('2026-12-20T10:00:00Z');
    expect(twitchTimestampFresh('2026-12-20T09:55:00Z', now)).toBe(true);
    expect(twitchTimestampFresh('2026-12-20T09:45:00Z', now)).toBe(false);
    expect(twitchTimestampFresh(null, now)).toBe(false);
  });
});
