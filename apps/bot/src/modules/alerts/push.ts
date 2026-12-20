import { randomBytes } from 'node:crypto';
import { loadGuildSecrets, loadSettings } from '@moin/db';
import {
  feedSchema,
  parseFeedState,
  PUSH_SECRET_KEY,
  PUSH_STATUS_KEY,
  type PushStatus,
  pushCallbackUrl,
  TWITCH_PUSH_PATH,
  WEBSUB_LEASE_SECONDS,
  WEBSUB_RENEW_SECONDS,
  websubKey,
  YOUTUBE_PUSH_PATH,
  youtubeTopic,
} from '@moin/shared';
import type { BotContext } from '../../core/types.js';
import { twitchEventSubCreate, twitchEventSubDelete, twitchEventSubList, twitchUserId, youtubeSubscribe } from './platforms.js';

/**
 * Push-Abos pflegen: Twitch (EventSub „stream.online“) und YouTube (WebSub) sollen sich selbst beim
 * Dashboard melden. Läuft alle 30 Minuten; ohne öffentliche https-Adresse passiert nichts (dann bleibt
 * es bei der normalen, schnellen Abfrage). Den Stand liest das Dashboard aus Redis.
 */

type Creds = { clientId: string; secret: string };

/** Geheimnis holen bzw. einmalig anlegen; `fresh` = gerade neu (alte Abos sind dann ungültig) */
async function secret(bot: Pick<BotContext, 'redis'>): Promise<{ value: string; fresh: boolean }> {
  const created = randomBytes(32).toString('hex');
  const ok = await bot.redis.set(PUSH_SECRET_KEY, created, 'NX');
  if (ok === 'OK') return { value: created, fresh: true };
  return { value: (await bot.redis.get(PUSH_SECRET_KEY)) ?? created, fresh: false };
}

/** YouTube-Kanäle, deren Push-Abo gerade gilt */
export async function youtubePushActive(bot: Pick<BotContext, 'redis'>, channelIds: string[]): Promise<Set<string>> {
  const active = new Set<string>();
  if (!channelIds.length) return active;
  let values: (string | null)[] = [];
  try {
    values = await bot.redis.mget(...channelIds.map(websubKey));
  } catch {
    return active; // ohne Redis: normale Abfrage-Takte
  }
  channelIds.forEach((id, i) => {
    if (values[i]) active.add(id);
  });
  return active;
}

async function setupTwitch(bot: BotContext, callback: string, key: { value: string; fresh: boolean }, rows: { guildId: string; channelKey: string; broadcasterId: string }[]): Promise<string> {
  if (!rows.length) return 'keine Twitch-Kanäle';
  const settings = await loadSettings(bot.prisma);
  const instance = settings.twitchClientId && settings.twitchClientSecret ? { clientId: settings.twitchClientId, secret: settings.twitchClientSecret } : null;
  // Nach Zugangsdaten gruppieren (Server können eigene haben)
  const groups = new Map<string, { creds: Creds; rows: typeof rows }>();
  for (const row of rows) {
    const own = await loadGuildSecrets(bot.prisma, row.guildId).catch(() => null);
    const creds = own?.twitchClientId && own.twitchClientSecret ? { clientId: own.twitchClientId, secret: own.twitchClientSecret } : instance;
    if (!creds) continue;
    const group = groups.get(creds.clientId) ?? { creds, rows: [] };
    group.rows.push(row);
    groups.set(creds.clientId, group);
  }
  if (!groups.size) return 'Twitch ist nicht verbunden';
  let active = 0;
  const problems: string[] = [];
  for (const { creds, rows: list } of groups.values()) {
    try {
      const existing = (await twitchEventSubList(creds)).filter((s) => s.callback === callback);
      const wanted = new Set<string>();
      for (const row of list) {
        const id = row.broadcasterId || (await twitchUserId(row.channelKey, creds).catch(() => null)) || '';
        if (id) wanted.add(id);
      }
      for (const sub of existing) {
        // Kaputte Abos, nicht mehr gebrauchte und (bei neuem Geheimnis) alte weg
        const broken = sub.status !== 'enabled' && sub.status !== 'webhook_callback_verification_pending';
        if (broken || key.fresh || !wanted.has(sub.userId)) await twitchEventSubDelete(sub.id, creds).catch(() => undefined);
        else {
          wanted.delete(sub.userId);
          active++;
        }
      }
      for (const id of wanted) {
        await twitchEventSubCreate(id, callback, key.value, creds);
        active++;
      }
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (problems.length) return problems[0]!.slice(0, 200);
  return `aktiv (${active} Kanal${active === 1 ? '' : 'e'})`;
}

async function setupYoutube(bot: BotContext, callback: string, key: { value: string; fresh: boolean }, channelIds: string[]): Promise<string> {
  if (!channelIds.length) return 'keine YouTube-Kanäle';
  let ok = 0;
  let problem = '';
  for (const id of channelIds) {
    // Abo noch gültig und für dieselbe Adresse → nichts zu tun
    if (!key.fresh && (await bot.redis.get(websubKey(id))) === callback) {
      ok++;
      continue;
    }
    try {
      await youtubeSubscribe(youtubeTopic(id), callback, key.value, WEBSUB_LEASE_SECONDS);
      await bot.redis.set(websubKey(id), callback, 'EX', WEBSUB_RENEW_SECONDS);
      ok++;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  return problem && !ok ? problem.slice(0, 200) : `aktiv (${ok} Kanal${ok === 1 ? '' : 'e'})`;
}

export async function ensurePushSubscriptions(bot: BotContext): Promise<PushStatus> {
  const settings = await loadSettings(bot.prisma);
  const twitchCallback = pushCallbackUrl(settings.dashboardUrl, TWITCH_PUSH_PATH);
  const youtubeCallback = pushCallbackUrl(settings.dashboardUrl, YOUTUBE_PUSH_PATH);
  const off = 'aus – braucht eine öffentliche https-Dashboard-Adresse (System → Dashboard-URL)';
  const status: PushStatus = { at: new Date().toISOString(), callback: twitchCallback, twitch: off, youtube: off };
  if (twitchCallback && youtubeCallback) {
    const rows = await bot.prisma.socialFeed.findMany({ select: { guildId: true, platform: true, channelKey: true, data: true, state: true } });
    const twitch: { guildId: string; channelKey: string; broadcasterId: string }[] = [];
    const youtube = new Set<string>();
    for (const row of rows) {
      if (!bot.client.guilds.cache.has(row.guildId)) continue;
      const data = feedSchema.safeParse(row.data);
      if (!data.success || data.data.paused) continue;
      if (row.platform === 'twitch') twitch.push({ guildId: row.guildId, channelKey: data.data.channelKey.toLowerCase(), broadcasterId: parseFeedState(row.state).managed.broadcasterId });
      if (row.platform === 'youtube') youtube.add(data.data.channelKey);
    }
    const key = await secret(bot);
    status.twitch = await setupTwitch(bot, twitchCallback, key, twitch).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    status.youtube = await setupYoutube(bot, youtubeCallback, key, [...youtube]).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  }
  await bot.redis.set(PUSH_STATUS_KEY, JSON.stringify(status)).catch(() => undefined);
  return status;
}
