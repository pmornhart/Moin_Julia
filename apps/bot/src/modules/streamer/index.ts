import type { Redis } from 'ioredis';
import { loadGuildSecrets, loadStreamAccounts, type LoadedStreamAccount } from '@moin/db';
import {
  normalizeMoinBeatsUrl,
  parseStreamerConfig,
  STREAMER_KICK_CHANNEL,
  streamerStatusKey,
  streamerModLogKey,
  streamerEventLogKey,
  streamerSongRequestsKey,
  fillSpotifyPlaceholders,
  type SongRequestLogEntry,
  STREAM_EVENT_KINDS,
  type StreamEvent,
  type StreamEventKind,
  type StreamEventLogEntry,
  type StreamModLogEntry,
  type KickWebhookEvent,
  type StreamChatMessage,
  type StreamerConfig,
  type StreamerPlatformStatus,
  type StreamerStatus,
  type StreamCommand,
  type StreamPlatformId,
  targetMatches,
  fillStreamPlaceholders,
} from '@moin/shared';
import type { BotContext, BotModule } from '../../core/types.js';
import {
  appCreds,
  kickBan,
  kickDeleteMessage,
  kickEnsureSubscriptions,
  kickSend,
  kickStreamInfo,
  StreamAuthError,
  twitchBan,
  twitchDeleteMessage,
  twitchSend,
  twitchStreamInfo,
  twitchSubscribe,
  type AppCreds,
  type StreamInfo,
} from './api.js';
import { handleChatCommand, timerDue, type QuoteStore, type TimerState } from './commands.js';
import { fromKick, fromTwitch } from './logic.js';
import { checkChatMessage, decideAction, warnText, type ModDecision } from './moderation.js';
import { activeViewers, handleGiveawayKeyword, intervalPoints, type GiveawayPort, type OpenGiveaway, type PendingDuel, type PointsStore, type ViewerRef } from './economy.js';
import { cheerFromChat, fromKickEvent, fromTwitchFollow, fromTwitchNotification, isRepeatFollow, KICK_EVENT_TYPES, planEvent, testEvent, type TwitchChatNotification } from './events.js';
import { SongRequestBook } from './spotify.js';
import { moinbeatsPort, type MoinBeatsPort } from './moinbeats.js';
import { spotifyCreds, spotifyPort, type SpotifyPort } from './spotify-api.js';
import { TwitchEventSocket } from './twitch-ws.js';

/**
 * Streamer-Modus (S2, Vorbild BotRix): Julia sitzt mit einem eigenen Bot-Account im Twitch- und Kick-Chat.
 * Twitch: EventSub-WebSocket (channel.chat.message), Senden über Helix.
 * Kick: Webhooks kommen beim Dashboard an (Signatur geprüft) und per Redis hierher; Senden über die Public API.
 */

const KICK_EVENTS = ['chat.message.sent'];

interface PlatformConn {
  bot: LoadedStreamAccount;
  channel: LoadedStreamAccount;
  creds: AppCreds;
  socket?: TwitchEventSocket;
  /** S6: zweite Verbindung mit dem Token des Streamers (Follows brauchen seine Rechte) */
  eventSocket?: TwitchEventSocket;
}

interface GuildConn {
  signature: string;
  config: StreamerConfig;
  twitch?: PlatformConn;
  kick?: PlatformConn;
  status: StreamerStatus;
  cooldowns: Map<string, number>;
  /** Timer-Zustand je „Timername:Plattform“ */
  timers: Map<string, TimerState>;
  streamCache: Map<StreamPlatformId, { at: number; info: StreamInfo | null }>;
  /** !permit: „plattform:login“ → bis wann */
  permits: Map<string, number>;
  /** Letzter Verstoß je „plattform:userId“ */
  strikes: Map<string, number>;
  /** S5: wer zuletzt geschrieben hat (für Punkte fürs Dabeisein) */
  seen: Map<string, { platform: StreamPlatformId; viewer: ViewerRef; isSub: boolean; at: number }>;
  /** S5: wann jemand zuletzt Punkte für eine Nachricht bekam */
  earned: Map<string, number>;
  duels: Map<string, PendingDuel>;
  lastPointsAt: number;
  giveawayCache?: { at: number; value: OpenGiveaway | null };
  /** S6: schon bedankte Follows */
  follows: Map<string, number>;
  /** S7: Spotify des Streamers (null = nicht verbunden) */
  spotify: SpotifyPort | null;
  /** MoinBeats (null = aus) */
  moinbeats: MoinBeatsPort | null;
  songs: SongRequestBook;
  /** Zuletzt gesehener Song (für die Ansage und erledigte Wünsche) */
  lastTrackId?: string;
}

const STREAM_CACHE_MS = 60_000;

class StreamerRuntime {
  private readonly guilds = new Map<string, GuildConn>();
  private subscriber: Redis | null = null;
  private statusTimer: NodeJS.Timeout | null = null;
  private timerLoop: NodeJS.Timeout | null = null;

  constructor(private readonly bot: BotContext) {}

  async start(): Promise<void> {
    const ids = await this.bot.prisma.streamAccount.findMany({ distinct: ['guildId'], select: { guildId: true } });
    for (const { guildId } of ids) await this.sync(guildId).catch((e: unknown) => this.bot.logger.warn({ err: e, guildId }, 'Streamer-Modus: Start fehlgeschlagen'));
    this.subscriber = this.bot.redis.duplicate();
    this.subscriber.on('message', (_c, raw) => this.onKick(raw));
    this.subscriber.on('error', () => undefined);
    await this.subscriber.subscribe(STREAMER_KICK_CHANNEL);
    // Zustand regelmäßig erneuern (läuft sonst nach 15 Minuten ab → Dashboard zeigt „aus“, wenn der Bot weg ist)
    this.statusTimer = setInterval(() => {
      for (const guildId of this.guilds.keys()) void this.writeStatus(guildId);
    }, 5 * 60_000);
    this.timerLoop = setInterval(() => {
      void this.runTimers().catch((e: unknown) => this.bot.logger.warn({ err: e }, 'Streamer-Timer fehlgeschlagen'));
      void this.runPoints().catch((e: unknown) => this.bot.logger.warn({ err: e }, 'Streamer-Punkte fehlgeschlagen'));
      void this.runSpotify().catch((e: unknown) => this.bot.logger.warn({ err: e }, 'Streamer-Spotify fehlgeschlagen'));
    }, 30_000);
  }

  async stop(): Promise<void> {
    if (this.statusTimer) clearInterval(this.statusTimer);
    if (this.timerLoop) clearInterval(this.timerLoop);
    for (const conn of this.guilds.values()) {
      conn.twitch?.socket?.stop();
      conn.twitch?.eventSocket?.stop();
    }
    this.guilds.clear();
    await this.subscriber?.quit().catch(() => undefined);
  }

  /** Verbindungen eines Servers an Einstellungen und Accounts anpassen */
  async sync(guildId: string): Promise<void> {
    const enabled = await this.bot.modules.isEnabled(guildId, 'streamer');
    const config = await this.bot.modules.config(guildId, 'streamer', parseStreamerConfig);
    const all = enabled ? await loadStreamAccounts(this.bot.prisma, guildId) : [];
    const accounts = all.filter((a) => a.platform !== 'spotify');
    const spotifyAccount = all.find((a) => a.platform === 'spotify');
    const spotifyAppCreds = spotifyAccount && config.spotify.enabled ? await spotifyCreds(this.bot.prisma, guildId) : null;
    const spotify = spotifyAccount && spotifyAppCreds ? spotifyPort(this.bot.prisma, spotifyAccount, spotifyAppCreds) : null;
    const moinbeats = enabled ? await this.moinbeats(guildId, config) : null;
    const signature = JSON.stringify([enabled, config.platforms, config.events.enabled, accounts.map((a) => [a.platform, a.role, a.platformUserId, a.id])]);
    const existing = this.guilds.get(guildId);
    if (existing?.signature === signature) {
      existing.config = config;
      existing.spotify = spotify;
      existing.moinbeats = moinbeats;
      return;
    }
    existing?.twitch?.socket?.stop();
    existing?.twitch?.eventSocket?.stop();
    this.guilds.delete(guildId);
    if (!enabled) {
      await this.bot.redis.del(streamerStatusKey(guildId)).catch(() => undefined);
      return;
    }
    const conn: GuildConn = { signature, config, status: {}, cooldowns: new Map(), timers: existing?.timers ?? new Map(), streamCache: new Map(), permits: existing?.permits ?? new Map(), strikes: existing?.strikes ?? new Map(), seen: existing?.seen ?? new Map(), earned: existing?.earned ?? new Map(), duels: existing?.duels ?? new Map(), lastPointsAt: existing?.lastPointsAt ?? Date.now(), follows: existing?.follows ?? new Map(), spotify, moinbeats, songs: existing?.songs ?? new SongRequestBook(), lastTrackId: existing?.lastTrackId };
    this.guilds.set(guildId, conn);
    for (const platform of ['twitch', 'kick'] as const) {
      if (!config.platforms[platform]) {
        this.setStatus(guildId, platform, { state: 'off' });
        continue;
      }
      const bot = accounts.find((a) => a.platform === platform && a.role === 'bot');
      const channel = accounts.find((a) => a.platform === platform && a.role === 'broadcaster');
      if (!bot && !channel) continue;
      if (!bot) {
        this.setStatus(guildId, platform, { state: 'missing-bot' });
        continue;
      }
      if (!channel) {
        this.setStatus(guildId, platform, { state: 'missing-channel' });
        continue;
      }
      const creds = await appCreds(this.bot.prisma, guildId, platform);
      if (!creds) {
        this.setStatus(guildId, platform, { state: 'error', error: 'App-Zugangsdaten fehlen (Social Media → Verbindungen).' });
        continue;
      }
      conn[platform] = { bot, channel, creds };
      if (platform === 'twitch') this.connectTwitch(guildId, conn.twitch!, config.events.enabled);
      else await this.connectKick(guildId, conn.kick!, config.events.enabled);
    }
    await this.writeStatus(guildId);
  }

  private connectTwitch(guildId: string, pc: PlatformConn, events: boolean): void {
    const chatCondition = { broadcaster_user_id: pc.channel.platformUserId, user_id: pc.bot.platformUserId };
    const socket = new TwitchEventSocket({
      onWelcome: async (sessionId) => {
        await twitchSubscribe(this.bot.prisma, pc.bot, pc.creds, sessionId, 'channel.chat.message', '1', chatCondition);
        // S6: Abos, Geschenke und Raids kommen als Chat-Hinweis – gleiche Rechte wie der Chat
        if (events) await twitchSubscribe(this.bot.prisma, pc.bot, pc.creds, sessionId, 'channel.chat.notification', '1', chatCondition).catch((e: unknown) => this.setEventsError(guildId, 'twitch', e));
      },
      onNotification: (type, event) => {
        if (type === 'channel.chat.notification') {
          const e = fromTwitchNotification(event as TwitchChatNotification);
          if (e) void this.onEvent(guildId, e);
          return;
        }
        if (type !== 'channel.chat.message') return;
        void this.onChat(guildId, fromTwitch(event as Parameters<typeof fromTwitch>[0]));
      },
      onRevoked: (_type, status) => this.setStatus(guildId, 'twitch', { state: 'error', error: `Twitch hat das Abo beendet (${status}) – bitte neu verbinden.` }, true),
      onStatus: (state, error) => this.setStatus(guildId, 'twitch', { state, ...(error ? { error } : {}) }, true),
    });
    pc.socket = socket;
    socket.start();
    if (events) this.connectTwitchFollows(guildId, pc);
  }

  /** Follows: Twitch verlangt dafür einen Mod des Kanals – wir nehmen den Streamer selbst */
  private connectTwitchFollows(guildId: string, pc: PlatformConn): void {
    const broadcaster = pc.channel.platformUserId;
    const socket = new TwitchEventSocket({
      onWelcome: async (sessionId) => {
        try {
          await twitchSubscribe(this.bot.prisma, pc.channel, pc.creds, sessionId, 'channel.follow', '2', { broadcaster_user_id: broadcaster, moderator_user_id: broadcaster });
        } catch (error) {
          throw error instanceof StreamAuthError ? new Error('Twitch gibt die Follows nicht frei – bitte „Dein Kanal“ neu verbinden.') : error;
        }
      },
      onNotification: (type, event) => {
        if (type === 'channel.follow') void this.onEvent(guildId, fromTwitchFollow(event as Parameters<typeof fromTwitchFollow>[0]));
      },
      onRevoked: (_type, status) => this.setEventsError(guildId, 'twitch', new Error(`Twitch hat das Follow-Abo beendet (${status}).`)),
      onStatus: (state, error) => {
        if (state === 'error') this.setEventsError(guildId, 'twitch', new Error(error ?? 'Follows nicht verfügbar'));
        else if (state === 'connected') this.setEventsError(guildId, 'twitch', null);
      },
    });
    pc.eventSocket = socket;
    socket.start();
  }

  private setEventsError(guildId: string, platform: StreamPlatformId, error: unknown): void {
    const st = this.guilds.get(guildId)?.status[platform];
    if (!st) return;
    const message = error ? (error instanceof Error ? error.message : String(error)) : undefined;
    if (st.eventsError === message) return;
    st.eventsError = message;
    if (message) this.bot.logger.warn({ guildId, platform, err: message }, 'Streamer-Events: Abo fehlgeschlagen');
    void this.writeStatus(guildId);
  }

  private async connectKick(guildId: string, pc: PlatformConn, events: boolean): Promise<void> {
    try {
      await kickEnsureSubscriptions(this.bot.prisma, pc.channel, pc.creds, KICK_EVENTS);
      this.setStatus(guildId, 'kick', { state: 'connected' });
    } catch (error) {
      this.setStatus(guildId, 'kick', { state: 'error', error: error instanceof Error ? error.message : String(error) });
      return;
    }
    // S6: getrennt, damit ein abgelehntes Ereignis den Chat nicht lahmlegt
    if (events) await kickEnsureSubscriptions(this.bot.prisma, pc.channel, pc.creds, KICK_EVENT_TYPES).catch((e: unknown) => this.setEventsError(guildId, 'kick', e));
  }

  private onKick(raw: string): void {
    let event: KickWebhookEvent;
    try {
      event = JSON.parse(raw) as KickWebhookEvent;
    } catch {
      return;
    }
    if (event.type !== 'chat.message.sent') {
      const e = fromKickEvent(event.type, event.body);
      if (!e) return;
      for (const [guildId, conn] of this.guilds) {
        if (conn.kick?.channel.platformUserId === e.channelId) void this.onEvent(guildId, e);
      }
      return;
    }
    const msg = fromKick(event.body);
    if (!msg) return;
    // Ein Kick-Kanal kann auf mehreren Servern verbunden sein
    for (const [guildId, conn] of this.guilds) {
      if (conn.kick?.channel.platformUserId === msg.channelId) void this.onChat(guildId, msg);
    }
  }

  private async onChat(guildId: string, msg: StreamChatMessage): Promise<void> {
    const conn = this.guilds.get(guildId);
    const pc = conn?.[msg.platform];
    if (!conn || !pc) return;
    if (msg.userId === pc.bot.platformUserId) return; // eigene Nachrichten
    const st = conn.status[msg.platform];
    if (st) st.lastMessageAt = new Date().toISOString();
    for (const [key, t] of conn.timers) if (key.endsWith(`:${msg.platform}`)) t.linesSince++;
    const cheer = cheerFromChat(msg);
    if (cheer) void this.onEvent(guildId, cheer);
    const verdict = checkChatMessage(msg, conn.config.moderation, conn.permits);
    if (verdict) {
      await this.moderate(guildId, msg, decideAction(verdict, msg, conn.config.moderation, conn.strikes));
      return;
    }
    await this.earnForMessage(guildId, conn, msg).catch((e: unknown) => this.bot.logger.warn({ err: e, guildId }, 'Streamer-Punkte fehlgeschlagen'));
    const points = this.pointsStore(guildId);
    const giveaway = this.giveawayPort(guildId);
    const joined = await handleGiveawayKeyword(msg, { config: conn.config, points, giveaway, duels: conn.duels, cooldowns: conn.cooldowns }).catch(() => null);
    if (joined !== undefined) {
      if (joined) await this.send(guildId, msg.platform, joined).catch(() => undefined);
      return;
    }
    const reply = await handleChatCommand(msg, {
      config: conn.config,
      channelName: pc.channel.displayName,
      cooldowns: conn.cooldowns,
      permits: conn.permits,
      pointsStore: points,
      giveaway,
      duels: conn.duels,
      spotify: { port: conn.spotify, book: conn.songs, log: (entry) => this.logSongRequest(guildId, entry) },
      moinbeats: conn.moinbeats,
      points: () => points.balance(msg.platform, msg.userId),
      quotes: this.quotes(guildId, msg.platform),
      editor: { save: (commands) => this.saveCommands(guildId, commands) },
      stream: () => this.streamInfo(guildId, msg.platform),
      count: (name, inc) => this.count(guildId, name, inc),
    }).catch((error: unknown) => {
      this.bot.logger.warn({ err: error, guildId }, 'Streamer-Befehl fehlgeschlagen');
      return null;
    });
    if (reply) await this.send(guildId, msg.platform, reply, msg.messageId).catch(() => undefined);
  }

  /** MoinBeats-Anbindung: Adresse aus den Einstellungen, Schlüssel aus den Server-Schlüsseln */
  private async moinbeats(guildId: string, config: StreamerConfig): Promise<MoinBeatsPort | null> {
    if (!config.moinbeats.enabled) return null;
    const url = normalizeMoinBeatsUrl(config.moinbeats.url);
    const token = (await loadGuildSecrets(this.bot.prisma, guildId).catch(() => null))?.moinbeatsToken;
    return url && token ? moinbeatsPort(url, token) : null;
  }

  // ── S7: Spotify ───────────────────────────────────────────────────────────

  private async logSongRequest(guildId: string, entry: SongRequestLogEntry): Promise<void> {
    const key = streamerSongRequestsKey(guildId);
    await this.bot.redis
      .multi()
      .lpush(key, JSON.stringify(entry))
      .ltrim(key, 0, 49)
      .expire(key, 7 * 86_400)
      .exec()
      .catch(() => undefined);
  }

  /** Alle 30 Sekunden: neuer Song? → Wunsch als erledigt merken und auf Wunsch im Chat ansagen */
  private async runSpotify(): Promise<void> {
    for (const [guildId, conn] of this.guilds) {
      const sp = conn.config.spotify;
      if (!conn.spotify || !sp.enabled || (!sp.announce.enabled && conn.songs.size === 0)) continue;
      const now = await conn.spotify.current().catch(() => null);
      if (!now || now.track.id === conn.lastTrackId) continue;
      const first = conn.lastTrackId === undefined;
      conn.lastTrackId = now.track.id;
      const by = conn.songs.nowPlaying(now.track.id);
      if (first || !now.playing || !sp.announce.enabled) continue;
      for (const platform of ['twitch', 'kick'] as const) {
        if (!conn[platform] || conn.status[platform]?.state !== 'connected') continue;
        if (!(await this.streamInfo(guildId, platform).catch(() => null))) continue;
        await this.send(guildId, platform, fillSpotifyPlaceholders(sp.announce.message, now.track, by?.displayName)).catch(() => undefined);
      }
    }
  }

  // ── S6: Ereignisse ────────────────────────────────────────────────────────

  /** Follow, Abo, Raid …: Danke im Chat, Punkte gutschreiben, fürs Dashboard merken */
  async onEvent(guildId: string, e: StreamEvent, test = false): Promise<void> {
    const conn = this.guilds.get(guildId);
    const pc = conn?.[e.platform];
    if (!conn || !pc) return;
    if (!test && e.kind === 'follow' && isRepeatFollow(conn.follows, e)) return;
    const plan = planEvent(e, conn.config.events, conn.config.points.enabled);
    let reply = '';
    if (plan) {
      if (plan.points > 0) await this.pointsStore(guildId).add(e.platform, { userId: e.userId, login: e.login, displayName: e.displayName }, plan.points).catch(() => undefined);
      reply = await fillStreamPlaceholders(plan.template, { user: e.displayName, args: [], channel: pc.channel.displayName, platform: e.platform }, {
        stream: () => this.streamInfo(guildId, e.platform),
        count: (name, inc) => this.count(guildId, name, inc),
        points: () => (e.userId ? this.pointsStore(guildId).balance(e.platform, e.userId) : Promise.resolve(0)),
      });
      await this.send(guildId, e.platform, reply).catch(() => undefined);
    }
    const entry: StreamEventLogEntry = { at: new Date().toISOString(), platform: e.platform, kind: e.kind, user: e.displayName, amount: e.amount, reply, ...(test ? { test } : {}) };
    const key = streamerEventLogKey(guildId);
    await this.bot.redis
      .multi()
      .lpush(key, JSON.stringify(entry))
      .ltrim(key, 0, 49)
      .expire(key, 7 * 86_400)
      .exec()
      .catch(() => undefined);
  }

  /** Test-Knopf im Dashboard: event:<art>:<plattform> */
  async testEvent(guildId: string, kind: StreamEventKind, platform: StreamPlatformId): Promise<void> {
    const pc = this.guilds.get(guildId)?.[platform];
    if (!pc) return;
    await this.onEvent(guildId, testEvent(kind, platform, pc.channel.platformUserId), true);
  }

  // ── S5: Punkte und Giveaways ──────────────────────────────────────────────

  private pointsStore(guildId: string): PointsStore {
    const prisma = this.bot.prisma;
    const where = (platform: StreamPlatformId, userId: string) => ({ guildId_platform_userId: { guildId, platform, userId } });
    return {
      balance: async (platform, userId) => (await prisma.streamViewer.findUnique({ where: where(platform, userId), select: { points: true } }))?.points ?? 0,
      findByLogin: async (platform, login) => prisma.streamViewer.findFirst({ where: { guildId, platform, login }, select: { userId: true, login: true, displayName: true, points: true } }),
      add: async (platform, v, delta) => {
        const row = await prisma.streamViewer.upsert({
          where: where(platform, v.userId),
          create: { guildId, platform, userId: v.userId, login: v.login, displayName: v.displayName, points: Math.max(0, delta) },
          update: { points: { increment: delta }, login: v.login, displayName: v.displayName },
          select: { points: true },
        });
        if (row.points >= 0) return row.points;
        await prisma.streamViewer.update({ where: where(platform, v.userId), data: { points: 0 } });
        return 0;
      },
      trySpend: async (platform, userId, amount) =>
        (await prisma.streamViewer.updateMany({ where: { guildId, platform, userId, points: { gte: amount } }, data: { points: { decrement: amount } } })).count === 1,
      top: async (platform, limit) => prisma.streamViewer.findMany({ where: { guildId, platform, points: { gt: 0 } }, orderBy: { points: 'desc' }, take: limit, select: { displayName: true, points: true } }),
    };
  }

  private giveawayPort(guildId: string): GiveawayPort {
    const prisma = this.bot.prisma;
    return {
      current: async () => {
        const conn = this.guilds.get(guildId);
        if (conn?.giveawayCache && Date.now() - conn.giveawayCache.at < 10_000) return conn.giveawayCache.value;
        const row = await prisma.streamGiveaway.findFirst({ where: { guildId, open: true }, orderBy: { createdAt: 'desc' } });
        const value = row ? ({ id: row.id, title: row.title, keyword: row.keyword, cost: row.cost, permission: row.permission, target: row.target } as OpenGiveaway) : null;
        if (conn) conn.giveawayCache = { at: Date.now(), value };
        return value;
      },
      enter: async (giveawayId, platform, v) => {
        try {
          await prisma.streamGiveawayEntry.create({ data: { giveawayId, platform, userId: v.userId, displayName: v.displayName } });
          return true;
        } catch {
          return false; // schon dabei
        }
      },
      count: (giveawayId) => prisma.streamGiveawayEntry.count({ where: { giveawayId } }),
    };
  }

  /** Punkte für eine Chat-Nachricht (mit Pause) und „zuletzt gesehen“ merken */
  private async earnForMessage(guildId: string, conn: GuildConn, msg: StreamChatMessage): Promise<void> {
    const p = conn.config.points;
    if (!p.enabled) return;
    const key = `${msg.platform}:${msg.userId}`;
    const viewer = { userId: msg.userId, login: msg.login, displayName: msg.displayName };
    const now = Date.now();
    conn.seen.set(key, { platform: msg.platform, viewer, isSub: msg.isSub, at: now });
    const earn = p.perMessage > 0 && (conn.earned.get(key) ?? 0) + p.messageCooldownSec * 1000 <= now;
    if (earn) conn.earned.set(key, now);
    await this.bot.prisma.streamViewer.upsert({
      where: { guildId_platform_userId: { guildId, platform: msg.platform, userId: msg.userId } },
      create: { guildId, platform: msg.platform, userId: msg.userId, login: msg.login, displayName: msg.displayName, points: earn ? p.perMessage : 0, messages: 1 },
      update: { login: msg.login, displayName: msg.displayName, messages: { increment: 1 }, lastSeenAt: new Date(), ...(earn ? { points: { increment: p.perMessage } } : {}) },
    });
  }

  /** Punkte fürs Dabeisein: alle intervalMin Minuten an alle, die zuletzt geschrieben haben */
  private async runPoints(): Promise<void> {
    const now = Date.now();
    for (const [guildId, conn] of this.guilds) {
      const p = conn.config.points;
      if (!p.enabled || p.perInterval <= 0 || now - conn.lastPointsAt < p.intervalMin * 60_000) continue;
      conn.lastPointsAt = now;
      // Alte Einträge vergessen
      for (const [key, v] of conn.seen) if (now - v.at > p.activeMin * 60_000) conn.seen.delete(key);
      const store = this.pointsStore(guildId);
      for (const platform of ['twitch', 'kick'] as const) {
        if (!conn[platform]) continue;
        if (p.onlyLive && !(await this.streamInfo(guildId, platform).catch(() => null))) continue;
        const viewers = activeViewers(conn.seen, p.activeMin, now).filter((v) => v.platform === platform);
        for (const v of viewers) await store.add(platform, v.viewer, intervalPoints(p, v.isSub)).catch(() => undefined);
      }
    }
  }

  /** Nachricht an alle verbundenen Plattformen (je nach Ziel) */
  async broadcast(guildId: string, target: 'both' | StreamPlatformId, text: string): Promise<void> {
    const conn = this.guilds.get(guildId);
    if (!conn) return;
    for (const platform of ['twitch', 'kick'] as const) {
      if (conn[platform] && targetMatches(target, platform)) await this.send(guildId, platform, text).catch(() => undefined);
    }
  }

  /** Ansage aus dem Dashboard: giveaway:<id>:start|winner|end */
  async announceGiveaway(guildId: string, id: string, kind: string): Promise<void> {
    const conn = this.guilds.get(guildId);
    if (conn) conn.giveawayCache = undefined;
    const g = await this.bot.prisma.streamGiveaway.findFirst({ where: { id, guildId } });
    if (!g || !conn) return;
    const unit = conn.config.points.name;
    const target = g.target as 'both' | StreamPlatformId;
    if (kind === 'start') {
      const cost = g.cost ? ` Kostet ${g.cost.toLocaleString('de-DE')} ${unit}.` : '';
      await this.broadcast(guildId, target, `🎁 Giveaway: ${g.title}! Schreib „${g.keyword}“ in den Chat, um mitzumachen.${cost}`);
    } else if (kind === 'winner') {
      const winners = (Array.isArray(g.winners) ? g.winners : []) as { platform: StreamPlatformId; displayName: string }[];
      const w = winners.at(-1);
      if (w) await this.send(guildId, w.platform, `🎉 Gewinner von „${g.title}“: @${w.displayName}! Herzlichen Glückwunsch!`).catch(() => undefined);
      const other = w?.platform === 'twitch' ? 'kick' : 'twitch';
      if (w && targetMatches(target, other)) await this.send(guildId, other, `🎉 Gewinner von „${g.title}“: ${w.displayName} (auf ${w.platform === 'twitch' ? 'Twitch' : 'Kick'})!`).catch(() => undefined);
    } else if (kind === 'end') {
      await this.broadcast(guildId, target, `🎁 Das Giveaway „${g.title}“ ist beendet – danke fürs Mitmachen!`);
    }
  }

  /** Strafe ausführen, Hinweis senden, im Verlauf fürs Dashboard merken */
  private async moderate(guildId: string, msg: StreamChatMessage, d: ModDecision): Promise<void> {
    const conn = this.guilds.get(guildId);
    const pc = conn?.[msg.platform];
    if (!conn || !pc) return;
    const { prisma } = this.bot;
    const broadcaster = pc.channel.platformUserId;
    const reason = `Moin_Julia: ${d.reason}`;
    let error: string | undefined;
    try {
      if (d.action === 'delete' || d.action === 'warn') {
        if (msg.platform === 'twitch') await twitchDeleteMessage(prisma, pc.bot, pc.creds, broadcaster, msg.messageId);
        else await kickDeleteMessage(prisma, pc.bot, pc.creds, msg.messageId);
      } else {
        const duration = d.action === 'timeout' ? d.timeoutSec : null;
        if (msg.platform === 'twitch') await twitchBan(prisma, pc.bot, pc.creds, broadcaster, msg.userId, duration, reason);
        else await kickBan(prisma, pc.bot, pc.creds, broadcaster, msg.userId, duration, reason);
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      this.bot.logger.warn({ guildId, platform: msg.platform, err: error }, 'Streamer-Moderation fehlgeschlagen');
    }
    const text = warnText(conn.config.moderation, d, msg.displayName);
    if (text) await this.send(guildId, msg.platform, text).catch(() => undefined);
    const entry: StreamModLogEntry = { at: new Date().toISOString(), platform: msg.platform, user: msg.displayName, filter: d.filter, action: d.action, text: msg.text.slice(0, 200), error };
    const key = streamerModLogKey(guildId);
    await this.bot.redis
      .multi()
      .lpush(key, JSON.stringify(entry))
      .ltrim(key, 0, 49)
      .expire(key, 7 * 86_400)
      .exec()
      .catch(() => undefined);
  }

  private quotes(guildId: string, platform: StreamPlatformId): QuoteStore {
    const prisma = this.bot.prisma;
    return {
      random: async () => {
        const total = await prisma.streamQuote.count({ where: { guildId } });
        if (!total) return null;
        return prisma.streamQuote.findFirst({ where: { guildId }, skip: Math.floor(Math.random() * total), select: { number: true, text: true } });
      },
      get: (n) => prisma.streamQuote.findUnique({ where: { guildId_number: { guildId, number: n } }, select: { number: true, text: true } }),
      add: async (text, by) => {
        // Nummer fortlaufend; bei gleichzeitigem Speichern einfach nochmal versuchen
        for (let attempt = 0; attempt < 3; attempt++) {
          const last = await prisma.streamQuote.findFirst({ where: { guildId }, orderBy: { number: 'desc' }, select: { number: true } });
          const number = (last?.number ?? 0) + 1;
          try {
            await prisma.streamQuote.create({ data: { guildId, number, text, addedBy: by, platform } });
            return number;
          } catch {
            // Nummer schon vergeben
          }
        }
        throw new Error('Zitat konnte nicht gespeichert werden.');
      },
      remove: async (n) => (await prisma.streamQuote.deleteMany({ where: { guildId, number: n } })).count > 0,
    };
  }

  private async count(guildId: string, name: string, increment: boolean): Promise<number> {
    const key = name.slice(0, 40);
    if (!increment) return (await this.bot.prisma.streamCounter.findUnique({ where: { guildId_name: { guildId, name: key } } }))?.value ?? 0;
    const row = await this.bot.prisma.streamCounter.upsert({ where: { guildId_name: { guildId, name: key } }, create: { guildId, name: key, value: 1 }, update: { value: { increment: 1 } } });
    return row.value;
  }

  /** Befehle aus dem Chat (!addcom …) speichern – wie im Dashboard, in den Modul-Einstellungen */
  private async saveCommands(guildId: string, commands: StreamCommand[]): Promise<void> {
    const row = await this.bot.prisma.guildModule.findUnique({ where: { guildId_moduleId: { guildId, moduleId: 'streamer' } } });
    const config = { ...parseStreamerConfig(row?.config), commands };
    await this.bot.prisma.guildModule.upsert({
      where: { guildId_moduleId: { guildId, moduleId: 'streamer' } },
      create: { guildId, moduleId: 'streamer', enabled: true, config, updatedBy: 'chat' },
      update: { config },
    });
    this.bot.modules.invalidate(guildId);
    const conn = this.guilds.get(guildId);
    if (conn) conn.config = config;
  }

  private async streamInfo(guildId: string, platform: StreamPlatformId): Promise<StreamInfo | null> {
    const conn = this.guilds.get(guildId);
    const pc = conn?.[platform];
    if (!conn || !pc) return null;
    const cached = conn.streamCache.get(platform);
    if (cached && Date.now() - cached.at < STREAM_CACHE_MS) return cached.info;
    const info = platform === 'twitch' ? await twitchStreamInfo(this.bot.prisma, pc.bot, pc.creds, pc.channel.platformUserId) : await kickStreamInfo(this.bot.prisma, pc.channel, pc.creds);
    conn.streamCache.set(platform, { at: Date.now(), info });
    return info;
  }

  /** Alle 30 Sekunden: fällige Timer senden (der Reihe nach durch ihre Nachrichten) */
  private async runTimers(): Promise<void> {
    const now = Date.now();
    for (const [guildId, conn] of this.guilds) {
      for (const timer of conn.config.timers) {
        if (!timer.enabled) continue;
        for (const platform of ['twitch', 'kick'] as const) {
          const pc = conn[platform];
          if (!pc || !targetMatches(timer.target, platform) || conn.status[platform]?.state !== 'connected') continue;
          const key = `${timer.name}:${platform}`;
          let state = conn.timers.get(key);
          if (!state) {
            // Erster Lauf: nicht sofort losschreiben, sondern ein Intervall abwarten
            state = { lastSentAt: now, linesSince: 0, nextMessage: 0 };
            conn.timers.set(key, state);
            continue;
          }
          if (!timerDue(timer, state, now)) continue;
          if (timer.onlyLive && !(await this.streamInfo(guildId, platform).catch(() => null))) continue;
          const template = timer.messages[state.nextMessage % timer.messages.length]!;
          state.nextMessage = (state.nextMessage + 1) % timer.messages.length;
          state.lastSentAt = now;
          state.linesSince = 0;
          const text = await fillStreamPlaceholders(template, { user: pc.channel.displayName, args: [], channel: pc.channel.displayName, platform }, {
            stream: () => this.streamInfo(guildId, platform),
            count: (name, inc) => this.count(guildId, name, inc),
          });
          await this.send(guildId, platform, text).catch(() => undefined);
        }
      }
      // Gelöschte Timer vergessen
      const names = new Set(conn.config.timers.map((t) => t.name));
      for (const key of conn.timers.keys()) if (!names.has(key.slice(0, key.lastIndexOf(':')))) conn.timers.delete(key);
    }
  }

  async send(guildId: string, platform: StreamPlatformId, text: string, replyTo?: string): Promise<void> {
    const pc = this.guilds.get(guildId)?.[platform];
    if (!pc) throw new Error('Nicht verbunden.');
    try {
      if (platform === 'twitch') await twitchSend(this.bot.prisma, pc.bot, pc.creds, pc.channel.platformUserId, text, replyTo);
      else await kickSend(this.bot.prisma, pc.bot, pc.creds, pc.channel.platformUserId, text, replyTo);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.bot.logger.warn({ guildId, platform, err: message }, 'Streamer-Modus: Senden fehlgeschlagen');
      if (error instanceof StreamAuthError) this.setStatus(guildId, platform, { state: 'error', error: message }, true);
      throw error;
    }
  }

  private setStatus(guildId: string, platform: StreamPlatformId, s: Omit<StreamerPlatformStatus, 'updatedAt'>, write = false): void {
    const conn = this.guilds.get(guildId);
    if (!conn) return;
    const prev = conn.status[platform];
    conn.status[platform] = { eventsError: prev?.eventsError, ...s, lastMessageAt: prev?.lastMessageAt, updatedAt: new Date().toISOString() };
    if (write) void this.writeStatus(guildId);
  }

  private async writeStatus(guildId: string): Promise<void> {
    const conn = this.guilds.get(guildId);
    if (!conn) return;
    await this.bot.redis.set(streamerStatusKey(guildId), JSON.stringify(conn.status), 'EX', 15 * 60).catch(() => undefined);
  }
}

let runtime: StreamerRuntime | null = null;

export const streamerModule: BotModule = {
  id: 'streamer',
  async onReady(bot) {
    runtime = new StreamerRuntime(bot);
    await runtime.start();
  },
  async onConfigChange(_bot, guildId) {
    await runtime?.sync(guildId);
  },
  async onAction(bot, guildId, action) {
    const [kind, platform, sub] = action.split(':');
    if (kind === 'event' && STREAM_EVENT_KINDS.includes(platform as StreamEventKind) && (sub === 'twitch' || sub === 'kick')) {
      await runtime?.testEvent(guildId, platform as StreamEventKind, sub).catch((e: unknown) => bot.logger.warn({ err: e, guildId }, 'Event-Test fehlgeschlagen'));
      return;
    }
    if (kind === 'giveaway' && platform && sub) {
      await runtime?.announceGiveaway(guildId, platform, sub).catch((e: unknown) => bot.logger.warn({ err: e, guildId }, 'Giveaway-Ansage fehlgeschlagen'));
      return;
    }
    if (kind !== 'test' || (platform !== 'twitch' && platform !== 'kick')) return;
    await runtime?.send(guildId, platform, '👋 Julia ist da! (Test aus dem Dashboard)').catch((e: unknown) => bot.logger.warn({ err: e, guildId }, 'Streamer-Test fehlgeschlagen'));
  },
  async onShutdown() {
    await runtime?.stop();
    runtime = null;
  },
};
