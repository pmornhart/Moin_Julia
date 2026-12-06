import { fillEventPlaceholders, type StreamEvent, type StreamEventKind, type StreamEvents, type StreamChatMessage } from '@moin/shared';

/**
 * S6: Ereignisse im Chat (Vorbild BotRix „Events“) – Follows, Abos, Geschenk-Abos, Bits, Raids, Kicks.
 * Reine Logik ohne Netzwerk: Twitch-/Kick-Daten in eine gemeinsame Form bringen und entscheiden, was Julia schreibt.
 */

/** Gleicher Follow innerhalb dieser Zeit wird nur einmal bedankt (Follow-Spam, Ent- und Wieder-Folgen) */
const DAY_MS = 86_400_000;
export const FOLLOW_DEDUPE_MS = DAY_MS;
/** So viele gemerkte Follows reichen; ältere fallen raus */
const FOLLOW_MEMORY = 5_000;

/** Twitch-Abostufe „1000“ → „1“; Prime extra */
const TWITCH_TIERS: Record<string, string> = { '1000': '1', '2000': '2', '3000': '3' };

export function twitchTier(subTier: string | undefined, isPrime?: boolean): string {
  if (isPrime) return 'Prime';
  return TWITCH_TIERS[subTier ?? ''] ?? '1';
}

interface TwitchUserFields {
  chatter_user_id?: string;
  chatter_user_login?: string;
  chatter_user_name?: string;
  chatter_is_anonymous?: boolean;
}

/** Twitch: channel.chat.notification (Abos, Geschenke, Raids) */
export interface TwitchChatNotification extends TwitchUserFields {
  broadcaster_user_id: string;
  notice_type: string;
  sub?: { sub_tier?: string; is_prime?: boolean; duration_months?: number } | null;
  resub?: { cumulative_months?: number; sub_tier?: string; is_prime?: boolean; is_gift?: boolean } | null;
  sub_gift?: { recipient_user_name?: string; sub_tier?: string; community_gift_id?: string | null; duration_months?: number } | null;
  community_sub_gift?: { total?: number; sub_tier?: string } | null;
  raid?: { user_id?: string; user_login?: string; user_name?: string; viewer_count?: number } | null;
}

type Base = Omit<StreamEvent, 'kind' | 'amount' | 'months' | 'tier'>;

function twitchBase(n: TwitchChatNotification): Base {
  const anonymous = n.chatter_is_anonymous || !n.chatter_user_id;
  return {
    platform: 'twitch',
    channelId: n.broadcaster_user_id,
    userId: anonymous ? '' : (n.chatter_user_id ?? ''),
    login: anonymous ? '' : (n.chatter_user_login ?? ''),
    displayName: anonymous ? 'Jemand' : (n.chatter_user_name ?? n.chatter_user_login ?? 'Jemand'),
  };
}

type TwitchMapper = (n: TwitchChatNotification, base: Base) => StreamEvent | null;

const TWITCH_NOTICES: Record<string, TwitchMapper> = {
  sub: (n, base) => ({ ...base, kind: 'sub', amount: 1, months: 1, tier: twitchTier(n.sub?.sub_tier, n.sub?.is_prime) }),
  resub: (n, base) => ({ ...base, kind: 'resub', amount: 1, months: n.resub?.cumulative_months ?? 1, tier: twitchTier(n.resub?.sub_tier, n.resub?.is_prime) }),
  // Einzelne Geschenke einer Sammel-Aktion kommen zusätzlich – die zählt schon community_sub_gift
  sub_gift: (n, base) =>
    n.sub_gift?.community_gift_id ? null : { ...base, kind: 'giftsub', amount: 1, months: n.sub_gift?.duration_months ?? 1, tier: twitchTier(n.sub_gift?.sub_tier), recipient: n.sub_gift?.recipient_user_name },
  community_sub_gift: (n, base) => ({ ...base, kind: 'giftsub', amount: n.community_sub_gift?.total ?? 1, months: 1, tier: twitchTier(n.community_sub_gift?.sub_tier) }),
  raid: (n, base) => ({
    ...base,
    userId: n.raid?.user_id ?? base.userId,
    login: n.raid?.user_login ?? base.login,
    displayName: n.raid?.user_name ?? base.displayName,
    kind: 'raid',
    amount: n.raid?.viewer_count ?? 0,
    months: 0,
    tier: '',
  }),
};

export function fromTwitchNotification(n: TwitchChatNotification): StreamEvent | null {
  const map = TWITCH_NOTICES[n.notice_type];
  return map ? map(n, twitchBase(n)) : null;
}

/** Twitch: channel.follow (v2) */
export function fromTwitchFollow(e: { broadcaster_user_id: string; user_id: string; user_login: string; user_name: string }): StreamEvent {
  return { platform: 'twitch', channelId: e.broadcaster_user_id, userId: e.user_id, login: e.user_login, displayName: e.user_name, kind: 'follow', amount: 1, months: 0, tier: '' };
}

/** Twitch: Bits kommen als normale Chat-Nachricht mit „cheer“ */
export function cheerFromChat(msg: StreamChatMessage): StreamEvent | null {
  if (msg.platform !== 'twitch' || !msg.bits) return null;
  return { platform: 'twitch', channelId: msg.channelId, userId: msg.userId, login: msg.login, displayName: msg.displayName, kind: 'cheer', amount: msg.bits, months: 0, tier: '' };
}

interface KickUser {
  user_id?: number | string | null;
  username?: string | null;
  is_anonymous?: boolean;
}

interface KickEventBody {
  broadcaster?: KickUser;
  follower?: KickUser;
  subscriber?: KickUser;
  gifter?: KickUser;
  sender?: KickUser;
  giftees?: KickUser[];
  duration?: number;
  gift?: { amount?: number; name?: string };
}

function kickPerson(u: KickUser | undefined): Pick<StreamEvent, 'userId' | 'login' | 'displayName'> {
  if (!u || u.is_anonymous || !u.username) return { userId: '', login: '', displayName: 'Jemand' };
  return { userId: String(u.user_id ?? ''), login: u.username.toLowerCase(), displayName: u.username };
}

type KickMapper = (b: KickEventBody) => Omit<StreamEvent, 'platform' | 'channelId'>;

const KICK_EVENTS: Record<string, KickMapper> = {
  'channel.followed': (b) => ({ ...kickPerson(b.follower), kind: 'follow', amount: 1, months: 0, tier: '' }),
  'channel.subscription.new': (b) => ({ ...kickPerson(b.subscriber), kind: 'sub', amount: 1, months: b.duration ?? 1, tier: '1' }),
  'channel.subscription.renewal': (b) => ({ ...kickPerson(b.subscriber), kind: 'resub', amount: 1, months: b.duration ?? 1, tier: '1' }),
  'channel.subscription.gifts': (b) => {
    const giftees = b.giftees ?? [];
    const recipient = giftees.length === 1 ? (giftees[0]?.username ?? undefined) : undefined;
    return { ...kickPerson(b.gifter), kind: 'giftsub', amount: Math.max(1, giftees.length), months: 1, tier: '1', recipient };
  },
  'kicks.gifted': (b) => ({ ...kickPerson(b.sender), kind: 'kicks', amount: b.gift?.amount ?? 0, months: 0, tier: '' }),
};

/** Kick-Webhook-Arten, die Julia für Ereignisse abonniert */
export const KICK_EVENT_TYPES = Object.keys(KICK_EVENTS);

export function fromKickEvent(type: string, body: unknown): StreamEvent | null {
  const map = KICK_EVENTS[type];
  const b = body as KickEventBody | null;
  if (!map || !b?.broadcaster?.user_id) return null;
  return { platform: 'kick', channelId: String(b.broadcaster.user_id), ...map(b) };
}

/** Merkt sich Follows, damit Ent- und Wieder-Folgen nicht jedes Mal bedankt wird */
export function isRepeatFollow(seen: Map<string, number>, e: StreamEvent, now = Date.now()): boolean {
  const key = `${e.platform}:${e.userId || e.login}`;
  const last = seen.get(key);
  if (last !== undefined && now - last < FOLLOW_DEDUPE_MS) return true;
  seen.set(key, now);
  if (seen.size > FOLLOW_MEMORY) {
    const oldest = seen.keys().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  return false;
}

/** Was mit einem Ereignis passiert: Vorlage für den Chat (Platzhalter für Ereignisse schon ersetzt) und Punkte */
export interface EventPlan {
  kind: StreamEventKind;
  template: string;
  points: number;
}

/** null = nichts tun (aus, unter der Schwelle) */
export function planEvent(e: StreamEvent, events: StreamEvents, pointsEnabled: boolean): EventPlan | null {
  if (!events.enabled) return null;
  const cfg = events[e.kind];
  if (!cfg.enabled || e.amount < cfg.min) return null;
  // Geschenk-Abos: Punkte je verschenktem Abo; sonst einmal
  const perUnit = e.kind === 'giftsub' ? e.amount : 1;
  const points = pointsEnabled && e.userId ? cfg.points * perUnit : 0;
  return { kind: e.kind, template: fillEventPlaceholders(cfg.message, e), points };
}

/** Beispiel-Ereignisse für den Test-Knopf im Dashboard */
const TEST_AMOUNTS: Record<StreamEventKind, number> = { follow: 1, sub: 1, resub: 1, giftsub: 5, cheer: 100, raid: 42, kicks: 100 };
const TEST_RESUB_MONTHS = 12;

export function testEvent(kind: StreamEventKind, platform: StreamEvent['platform'], channelId: string): StreamEvent {
  const months = kind === 'resub' ? TEST_RESUB_MONTHS : 1;
  return { platform, channelId, kind, userId: '', login: 'testperson', displayName: 'Testperson', amount: TEST_AMOUNTS[kind], months, tier: '1' };
}
