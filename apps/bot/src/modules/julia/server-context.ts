import { ChannelType, PermissionFlagsBits, type Guild, type GuildBasedChannel, type GuildMember, type Message } from 'discord.js';
import {
  buildServerContext,
  isTeamRank,
  memberRank,
  parseFeedState,
  PLATFORM_LABELS,
  type JuliaConfig,
  type MemberRank,
  type Platform,
  type ServerActivityItem,
  type ServerContextInput,
} from '@moin/shared';
import type { BotContext } from '../../core/types.js';

/**
 * Server-Wissen (0.86.0): Julia sieht den ganzen Server, antwortet aber nur mit dem, was die fragende Person
 * selbst sehen darf. Aktivität aus anderen Kanälen liegt 48 h in Redis (höchstens 300 Nachrichten je Server).
 */

const ACTIVITY_MAX = 300;
const ACTIVITY_TTL_S = 48 * 3600;
const ACTIVITY_WINDOW_MS = 24 * 3600_000;
const EVENTS_CACHE_MS = 5 * 60_000;
const MOD_CASE_WINDOW_MS = 14 * 24 * 3600_000;

export const activityKey = (guildId: string) => `moin:julia:activity:${guildId}`;

interface StoredActivity {
  c: string;
  a: string;
  t: string;
  at: number;
}

/** Darf diese Nachricht ins Server-Gedächtnis? Keine 18+-Kanäle, keine privaten Threads, keine ausgeschlossenen Kanäle */
export function shouldRecord(message: Message<true>, config: JuliaConfig): boolean {
  const sk = config.serverKnowledge;
  if (!sk.enabled || !sk.activity) return false;
  const ch = message.channel;
  if (ch.type === ChannelType.PrivateThread) return false;
  const parent = 'parent' in ch && ch.isThread() ? ch.parent : null;
  const nsfw = ('nsfw' in ch && ch.nsfw === true) || (parent && 'nsfw' in parent && parent.nsfw === true);
  if (nsfw) return false;
  if (sk.excludedChannelIds.includes(ch.id) || (parent && sk.excludedChannelIds.includes(parent.id))) return false;
  if (parent?.parentId && sk.excludedChannelIds.includes(parent.parentId)) return false;
  if ('parentId' in ch && ch.parentId && !ch.isThread() && sk.excludedChannelIds.includes(ch.parentId)) return false;
  return true;
}

export async function recordActivity(bot: BotContext, message: Message<true>, config: JuliaConfig): Promise<void> {
  if (!shouldRecord(message, config)) return;
  const text = message.cleanContent.trim() || (message.attachments.size ? '[Bild/Datei]' : message.stickers.size ? '[Sticker]' : '');
  if (!text) return;
  const item: StoredActivity = { c: message.channelId, a: (message.member?.displayName ?? message.author.globalName ?? message.author.username).slice(0, 40), t: text.slice(0, 300), at: message.createdTimestamp };
  const key = activityKey(message.guildId);
  await bot.redis.multi().lpush(key, JSON.stringify(item)).ltrim(key, 0, ACTIVITY_MAX - 1).expire(key, ACTIVITY_TTL_S).exec();
}

const canSee = (ch: GuildBasedChannel | undefined, member: GuildMember) => !!ch && !!ch.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel);

export function rankOf(member: GuildMember, instanceOwnerId: string | null): MemberRank {
  const p = member.permissions;
  const rank = memberRank({
    isOwner: member.guild?.ownerId === member.id,
    admin: p?.has(PermissionFlagsBits.Administrator) ?? false,
    manageGuild: p?.has(PermissionFlagsBits.ManageGuild) ?? false,
    moderate: !!p?.any?.([PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageMessages]),
  });
  return rank === 'mitglied' && instanceOwnerId === member.id ? 'admin' : rank;
}

type CachedEvent = ServerContextInput['events'][number] & { channelId: string | null };
const eventsCache = new Map<string, { at: number; list: CachedEvent[] }>();

async function scheduledEvents(guild: Guild, member: GuildMember): Promise<ServerContextInput['events']> {
  const cached = eventsCache.get(guild.id);
  let list = cached && Date.now() - cached.at < EVENTS_CACHE_MS ? cached.list : null;
  if (!list) {
    const events = await guild.scheduledEvents.fetch().catch(() => guild.scheduledEvents.cache);
    list = [...events.values()]
      .filter((e) => e.scheduledStartAt)
      .map((e) => ({ name: e.name, at: e.scheduledStartAt as Date, channel: e.channel?.name ?? e.entityMetadata?.location ?? null, channelId: e.channelId }));
    eventsCache.set(guild.id, { at: Date.now(), list });
  }
  // Events in Kanälen, die die Person nicht sieht, bleiben draußen
  return list.filter((e) => !e.channelId || canSee(guild.channels.cache.get(e.channelId), member)).map(({ name, at, channel }) => ({ name, at, channel }));
}

const CHANNEL_KINDS: Partial<Record<ChannelType, ServerContextInput['channels'][number]['kind']>> = {
  [ChannelType.GuildText]: 'text',
  [ChannelType.GuildAnnouncement]: 'news',
  [ChannelType.GuildVoice]: 'voice',
  [ChannelType.GuildStageVoice]: 'stage',
  [ChannelType.GuildForum]: 'forum',
  [ChannelType.GuildMedia]: 'forum',
};
const channelKind = (ch: GuildBasedChannel) => CHANNEL_KINDS[ch.type] ?? null;

/** Liest die gespeicherte Aktivität und filtert auf das, was die Person sehen darf */
export function visibleActivity(raw: string[], guild: Guild, member: GuildMember, excludeIds: string[], config: JuliaConfig, now = Date.now()): ServerActivityItem[] {
  const out: ServerActivityItem[] = [];
  for (const line of raw) {
    let item: StoredActivity;
    try {
      item = JSON.parse(line) as StoredActivity;
    } catch {
      continue;
    }
    if (!item?.c || now - item.at > ACTIVITY_WINDOW_MS || excludeIds.includes(item.c) || config.serverKnowledge.excludedChannelIds.includes(item.c)) continue;
    const ch = guild.channels.cache.get(item.c);
    if (!canSee(ch, member)) continue;
    out.push({ channel: ch!.name, author: item.a, text: item.t, at: item.at });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Baut den Block „SERVER-WISSEN“ für genau diese Person – leer, wenn ausgeschaltet oder etwas schiefgeht */
export async function gatherServerContext(bot: BotContext, guild: Guild, member: GuildMember, currentChannelIds: string[], config: JuliaConfig, instanceOwnerId: string | null): Promise<string> {
  if (!config.serverKnowledge.enabled) return '';
  try {
    const rank = rankOf(member, instanceOwnerId);
    const team = isTeamRank(rank);
    const everyone = guild.roles.everyone;
    const visible = [...guild.channels.cache.values()].filter((ch) => channelKind(ch) && canSee(ch, member));
    visible.sort((a, b) => {
      const pa = 'parent' in a && a.parent ? a.parent.rawPosition : -1;
      const pb = 'parent' in b && b.parent ? b.parent.rawPosition : -1;
      return pa - pb || ('rawPosition' in a && 'rawPosition' in b ? a.rawPosition - b.rawPosition : 0);
    });
    const channels = visible.map((ch) => ({
      category: 'parent' in ch && ch.parent ? ch.parent.name : null,
      name: ch.name,
      kind: channelKind(ch)!,
      team: !ch.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel),
    }));
    const voice = visible
      .filter((ch) => ch.isVoiceBased())
      .map((ch) => ({ channel: ch.name, members: ch.isVoiceBased() ? [...ch.members.values()].filter((m) => !m.user.bot).map((m) => m.displayName) : [] }));
    const roles = [...guild.roles.cache.values()]
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => r.name);

    const [feeds, cases, rawActivity, events] = await Promise.all([
      bot.prisma.socialFeed.findMany({ where: { guildId: guild.id }, orderBy: { createdAt: 'asc' }, take: 10 }).catch(() => []),
      team
        ? bot.prisma.modCase.findMany({ where: { guildId: guild.id, createdAt: { gte: new Date(Date.now() - MOD_CASE_WINDOW_MS) } }, orderBy: { createdAt: 'desc' }, take: 8 }).catch(() => [])
        : Promise.resolve([]),
      config.serverKnowledge.activity ? bot.redis.lrange(activityKey(guild.id), 0, ACTIVITY_MAX - 1).catch(() => [] as string[]) : Promise.resolve([] as string[]),
      scheduledEvents(guild, member),
    ]);

    const streams = feeds.map((f) => {
      const state = parseFeedState(f.state);
      const data = (f.data ?? {}) as { displayName?: unknown };
      const name = typeof data.displayName === 'string' && data.displayName ? data.displayName : f.channelKey;
      return {
        platform: PLATFORM_LABELS[f.platform as Platform] ?? f.platform,
        name,
        live: state.live ? { startedAt: state.live.startedAt, title: state.live.title, game: state.live.game, viewers: state.live.viewers } : null,
        lastLive: state.lastLive,
      };
    });

    return buildServerContext({
      now: new Date(),
      rank,
      speaker: member.displayName,
      guild: {
        name: guild.name,
        memberCount: guild.memberCount,
        createdAt: guild.createdAt,
        ownerName: guild.members.cache.get(guild.ownerId)?.displayName ?? null,
        boosts: guild.premiumSubscriptionCount ?? 0,
        boostTier: guild.premiumTier,
        description: guild.description,
      },
      channels,
      roles,
      voice,
      streams,
      events,
      activity: visibleActivity(rawActivity, guild, member, currentChannelIds, config),
      modCases: cases.map((m) => ({ number: m.number, type: m.type, user: m.userTag, moderator: m.moderatorTag, reason: m.reason, at: m.createdAt })),
    });
  } catch (error) {
    bot.logger.warn({ err: error, guildId: guild.id }, 'Julia: Server-Wissen konnte nicht gesammelt werden');
    return '';
  }
}
