import type { Redis } from 'ioredis';
import { loadStreamAccounts, type LoadedStreamAccount } from '@moin/db';
import {
  parseStreamerConfig,
  STREAMER_KICK_CHANNEL,
  streamerStatusKey,
  streamerModLogKey,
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
    this.timerLoop = setInterval(() => void this.runTimers().catch((e: unknown) => this.bot.logger.warn({ err: e }, 'Streamer-Timer fehlgeschlagen')), 30_000);
  }

  async stop(): Promise<void> {
    if (this.statusTimer) clearInterval(this.statusTimer);
    if (this.timerLoop) clearInterval(this.timerLoop);
    for (const conn of this.guilds.values()) conn.twitch?.socket?.stop();
    this.guilds.clear();
    await this.subscriber?.quit().catch(() => undefined);
  }

  /** Verbindungen eines Servers an Einstellungen und Accounts anpassen */
  async sync(guildId: string): Promise<void> {
    const enabled = await this.bot.modules.isEnabled(guildId, 'streamer');
    const config = await this.bot.modules.config(guildId, 'streamer', parseStreamerConfig);
    const accounts = enabled ? await loadStreamAccounts(this.bot.prisma, guildId) : [];
    const signature = JSON.stringify([enabled, config.platforms, accounts.map((a) => [a.platform, a.role, a.platformUserId, a.id])]);
    const existing = this.guilds.get(guildId);
    if (existing?.signature === signature) {
      existing.config = config;
      return;
    }
    existing?.twitch?.socket?.stop();
    this.guilds.delete(guildId);
    if (!enabled) {
      await this.bot.redis.del(streamerStatusKey(guildId)).catch(() => undefined);
      return;
    }
    const conn: GuildConn = { signature, config, status: {}, cooldowns: new Map(), timers: existing?.timers ?? new Map(), streamCache: new Map(), permits: existing?.permits ?? new Map(), strikes: existing?.strikes ?? new Map() };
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
      if (platform === 'twitch') this.connectTwitch(guildId, conn.twitch!);
      else await this.connectKick(guildId, conn.kick!);
    }
    await this.writeStatus(guildId);
  }

  private connectTwitch(guildId: string, pc: PlatformConn): void {
    const socket = new TwitchEventSocket({
      onWelcome: (sessionId) => twitchSubscribe(this.bot.prisma, pc.bot, pc.creds, sessionId, 'channel.chat.message', '1', { broadcaster_user_id: pc.channel.platformUserId, user_id: pc.bot.platformUserId }),
      onNotification: (type, event) => {
        if (type !== 'channel.chat.message') return;
        void this.onChat(guildId, fromTwitch(event as Parameters<typeof fromTwitch>[0]));
      },
      onRevoked: (_type, status) => this.setStatus(guildId, 'twitch', { state: 'error', error: `Twitch hat das Abo beendet (${status}) – bitte neu verbinden.` }, true),
      onStatus: (state, error) => this.setStatus(guildId, 'twitch', { state, ...(error ? { error } : {}) }, true),
    });
    pc.socket = socket;
    socket.start();
  }

  private async connectKick(guildId: string, pc: PlatformConn): Promise<void> {
    try {
      await kickEnsureSubscriptions(this.bot.prisma, pc.channel, pc.creds, KICK_EVENTS);
      this.setStatus(guildId, 'kick', { state: 'connected' });
    } catch (error) {
      this.setStatus(guildId, 'kick', { state: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  }

  private onKick(raw: string): void {
    let event: KickWebhookEvent;
    try {
      event = JSON.parse(raw) as KickWebhookEvent;
    } catch {
      return;
    }
    if (event.type !== 'chat.message.sent') return;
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
    const verdict = checkChatMessage(msg, conn.config.moderation, conn.permits);
    if (verdict) {
      await this.moderate(guildId, msg, decideAction(verdict, msg, conn.config.moderation, conn.strikes));
      return;
    }
    const reply = await handleChatCommand(msg, {
      config: conn.config,
      channelName: pc.channel.displayName,
      cooldowns: conn.cooldowns,
      permits: conn.permits,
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
    conn.status[platform] = { ...s, lastMessageAt: conn.status[platform]?.lastMessageAt, updatedAt: new Date().toISOString() };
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
    const [kind, platform] = action.split(':');
    if (kind !== 'test' || (platform !== 'twitch' && platform !== 'kick')) return;
    await runtime?.send(guildId, platform, '👋 Julia ist da! (Test aus dem Dashboard)').catch((e: unknown) => bot.logger.warn({ err: e, guildId }, 'Streamer-Test fehlgeschlagen'));
  },
  async onShutdown() {
    await runtime?.stop();
    runtime = null;
  },
};
