import { describe, expect, it } from 'vitest';
import { parseStreamerConfig, type StreamChatMessage } from '@moin/shared';
import { cheerFromChat, FOLLOW_DEDUPE_MS, fromKickEvent, fromTwitchFollow, fromTwitchNotification, isRepeatFollow, planEvent, testEvent, twitchTier } from './events.js';

const BROADCASTER = '111';
const MONTHS = 7;
const GIFT_TOTAL = 10;
const ANON_GIFTS = 3;
const RAID_VIEWERS = 77;
const BITS = 100;
const KICK_BROADCASTER = 222;
const FAN_ID = 3;
const RENEW_MONTHS = 6;
const TWO_GIFTEES = 2;
const KICKS = 500;
const SOON_MS = 1000;
const HIGH_MIN = 500;
const LOW_MIN = 10;
/** 5 Test-Geschenke × 50 Punkte */
const GIFT_POINTS = 250;

const chatter = { broadcaster_user_id: BROADCASTER, chatter_user_id: '42', chatter_user_login: 'anna', chatter_user_name: 'Anna' };

describe('Twitch-Ereignisse', () => {
  it('erkennt Abo, Verlängerung und Prime', () => {
    expect(fromTwitchNotification({ ...chatter, notice_type: 'sub', sub: { sub_tier: '2000' } })).toMatchObject({ kind: 'sub', tier: '2', displayName: 'Anna' });
    expect(fromTwitchNotification({ ...chatter, notice_type: 'resub', resub: { cumulative_months: MONTHS, is_prime: true } })).toMatchObject({ kind: 'resub', months: MONTHS, tier: 'Prime' });
  });

  it('zählt Sammel-Geschenke einmal und überspringt deren Einzel-Hinweise', () => {
    expect(fromTwitchNotification({ ...chatter, notice_type: 'community_sub_gift', community_sub_gift: { total: GIFT_TOTAL, sub_tier: '1000' } })).toMatchObject({ kind: 'giftsub', amount: GIFT_TOTAL });
    expect(fromTwitchNotification({ ...chatter, notice_type: 'sub_gift', sub_gift: { community_gift_id: 'x', recipient_user_name: 'Bob' } })).toBeNull();
    expect(fromTwitchNotification({ ...chatter, notice_type: 'sub_gift', sub_gift: { recipient_user_name: 'Bob' } })).toMatchObject({ kind: 'giftsub', amount: 1, recipient: 'Bob' });
  });

  it('anonyme Geschenke ohne Person', () => {
    expect(fromTwitchNotification({ broadcaster_user_id: BROADCASTER, chatter_is_anonymous: true, notice_type: 'community_sub_gift', community_sub_gift: { total: ANON_GIFTS } })).toMatchObject({ userId: '', displayName: 'Jemand' });
  });

  it('Raid nimmt den Raider und die Zuschauerzahl', () => {
    expect(fromTwitchNotification({ ...chatter, notice_type: 'raid', raid: { user_id: '9', user_login: 'raider', user_name: 'Raider', viewer_count: RAID_VIEWERS } })).toMatchObject({ kind: 'raid', displayName: 'Raider', amount: RAID_VIEWERS });
  });

  it('ignoriert Unbekanntes und liest Follows und Bits', () => {
    expect(fromTwitchNotification({ ...chatter, notice_type: 'announcement' })).toBeNull();
    expect(fromTwitchFollow({ broadcaster_user_id: BROADCASTER, user_id: '5', user_login: 'neu', user_name: 'Neu' })).toMatchObject({ kind: 'follow', displayName: 'Neu' });
    const msg = { platform: 'twitch', channelId: BROADCASTER, messageId: 'm', userId: '42', login: 'anna', displayName: 'Anna', text: 'Cheer100', isBroadcaster: false, isMod: false, isVip: false, isSub: false, bits: BITS } satisfies StreamChatMessage;
    expect(cheerFromChat(msg)).toMatchObject({ kind: 'cheer', amount: BITS });
    expect(cheerFromChat({ ...msg, bits: undefined })).toBeNull();
    expect(twitchTier(undefined)).toBe('1');
  });
});

describe('Kick-Ereignisse', () => {
  const broadcaster = { user_id: KICK_BROADCASTER, username: 'Streamer' };
  it('Follow, Abo, Verlängerung, Geschenke und Kicks', () => {
    expect(fromKickEvent('channel.followed', { broadcaster, follower: { user_id: FAN_ID, username: 'Fan' } })).toMatchObject({ platform: 'kick', channelId: '222', kind: 'follow', login: 'fan' });
    expect(fromKickEvent('channel.subscription.new', { broadcaster, subscriber: { user_id: FAN_ID, username: 'Fan' }, duration: 1 })).toMatchObject({ kind: 'sub' });
    expect(fromKickEvent('channel.subscription.renewal', { broadcaster, subscriber: { user_id: FAN_ID, username: 'Fan' }, duration: RENEW_MONTHS })).toMatchObject({ kind: 'resub', months: RENEW_MONTHS });
    expect(fromKickEvent('channel.subscription.gifts', { broadcaster, gifter: { is_anonymous: true }, giftees: [{ username: 'a' }, { username: 'b' }] })).toMatchObject({ kind: 'giftsub', amount: TWO_GIFTEES, displayName: 'Jemand' });
    expect(fromKickEvent('kicks.gifted', { broadcaster, sender: { user_id: FAN_ID, username: 'Fan' }, gift: { amount: KICKS } })).toMatchObject({ kind: 'kicks', amount: KICKS });
  });

  it('ignoriert Unbekanntes und Kaputtes', () => {
    expect(fromKickEvent('livestream.status.updated', { broadcaster })).toBeNull();
    expect(fromKickEvent('channel.followed', null)).toBeNull();
  });
});

describe('Follow-Sperre', () => {
  it('bedankt denselben Follow nur einmal am Tag', () => {
    const seen = new Map<string, number>();
    const e = fromTwitchFollow({ broadcaster_user_id: BROADCASTER, user_id: '5', user_login: 'neu', user_name: 'Neu' });
    expect(isRepeatFollow(seen, e, 0)).toBe(false);
    expect(isRepeatFollow(seen, e, SOON_MS)).toBe(true);
    expect(isRepeatFollow(seen, e, FOLLOW_DEDUPE_MS + 1)).toBe(false);
  });
});

describe('planEvent', () => {
  const config = (raw: object) => parseStreamerConfig({ events: { enabled: true, ...raw } }).events;

  it('nichts, solange Ereignisse aus sind', () => {
    expect(planEvent(testEvent('follow', 'twitch', BROADCASTER), parseStreamerConfig({}).events, true)).toBeNull();
  });

  it('füllt die Ereignis-Platzhalter', () => {
    const plan = planEvent(testEvent('resub', 'twitch', BROADCASTER), config({}), false);
    expect(plan?.template).toContain('12 Monaten');
    expect(plan?.points).toBe(0);
  });

  it('beachtet die Schwelle', () => {
    expect(planEvent(testEvent('cheer', 'twitch', BROADCASTER), config({ cheer: { min: HIGH_MIN } }), true)).toBeNull();
    expect(planEvent(testEvent('raid', 'twitch', BROADCASTER), config({ raid: { min: LOW_MIN } }), true)).not.toBeNull();
  });

  it('Punkte nur mit Person und eingeschalteten Punkten, bei Geschenken je Abo', () => {
    const gift = { ...testEvent('giftsub', 'kick', '1'), userId: '7' };
    expect(planEvent(gift, config({}), true)?.points).toBe(GIFT_POINTS);
    expect(planEvent(gift, config({}), false)?.points).toBe(0);
    expect(planEvent({ ...gift, userId: '' }, config({}), true)?.points).toBe(0);
    expect(planEvent(gift, config({ giftsub: { enabled: false } }), true)).toBeNull();
  });
});
