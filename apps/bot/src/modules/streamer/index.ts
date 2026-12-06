import type { Redis } from 'ioredis';
import { loadStreamAccounts, type LoadedStreamAccount } from '@moin/db';
import {
  parseStreamerConfig,
  STREAMER_KICK_CHANNEL,
  streamerStatusKey,
  type KickWebhookEvent,
  type StreamChatMessage,
  type StreamerConfig,
  type StreamerPlatformStatus,
  type StreamerStatus,
  type StreamPlatformId,
} from '@moin/shared';
import type { BotContext, BotModule } from '../../core/types.js';
import { appCreds, kickEnsureSubscriptions, kickSend, StreamAuthError, twitchSend, twitchSubscribe, type AppCreds } from './api.js';
import { builtinReply, fromKick, fromTwitch } from './logic.js';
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
}

class StreamerRuntime {
  private readonly guilds = new Map<string, GuildConn>();
  private subscriber: Redis | null = null;
  private statusTimer: NodeJS.Timeout | null = null;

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
  }

  async stop(): Promise<void> {
    if (this.statusTimer) clearInterval(this.statusTimer);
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
    const conn: GuildConn = { signature, config, status: {} };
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
    const reply = builtinReply(msg, conn.config);
    if (reply) await this.send(guildId, msg.platform, reply, msg.messageId);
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
