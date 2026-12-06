import 'server-only';
import { Redis } from 'ioredis';
import { BOT_HEARTBEAT_KEY, CONFIG_CHANNEL, SELF_HEAL_KEY, type BotHeartbeat, type ConfigEvent, type HealEvent } from '@moin/shared';

const globalForRedis = globalThis as unknown as { redis?: Redis };

function redis(): Redis {
  if (!globalForRedis.redis) {
    const client = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    client.on('error', () => {
      // Fehler werden bei den einzelnen Aufrufen behandelt; hier nur das Absturz-Event abfangen.
    });
    globalForRedis.redis = client;
  }
  return globalForRedis.redis;
}

/** Meldet dem Bot eine Änderung, damit sie ohne Neustart greift. */
export async function publishConfig(event: ConfigEvent): Promise<boolean> {
  try {
    await redis().publish(CONFIG_CHANNEL, JSON.stringify(event));
    return true;
  } catch {
    return false;
  }
}

/** Nachricht auf einem beliebigen Redis-Kanal veröffentlichen (z. B. Kick-Webhooks an den Bot) */
export async function publishRaw(channel: string, message: string): Promise<boolean> {
  try {
    await redis().publish(channel, message);
    return true;
  } catch {
    return false;
  }
}

export async function getBotHeartbeat(): Promise<BotHeartbeat | null> {
  try {
    const raw = await redis().get(BOT_HEARTBEAT_KEY);
    return raw ? (JSON.parse(raw) as BotHeartbeat) : null;
  } catch {
    return null;
  }
}

/** Letzte Selbstheilungen des Bots (neueste zuerst) */
export async function getHealEvents(limit = 20): Promise<HealEvent[]> {
  try {
    const raw = await redis().lrange(SELF_HEAL_KEY, 0, limit - 1);
    return raw.flatMap((x) => {
      try {
        return [JSON.parse(x) as HealEvent];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** Redis-Liste als JSON-Einträge lesen (neueste zuerst, kaputte Einträge überspringen) */
export async function getJsonList<T>(key: string, limit = 50): Promise<T[]> {
  try {
    const raw = await redis().lrange(key, 0, limit - 1);
    return raw.flatMap((x) => {
      try {
        return [JSON.parse(x) as T];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis().get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  try {
    await redis().set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    // Cache ist optional
  }
}

export async function cacheDel(key: string): Promise<void> {
  try {
    await redis().del(key);
  } catch {
    // Cache ist optional
  }
}

/** Rohwert lesen (kein JSON), z. B. Ende eines Raid-Modus */
export async function getRaw(key: string): Promise<string | null> {
  try {
    return await redis().get(key);
  } catch {
    return null;
  }
}

/** Kurze Sperre (z. B. gegen Doppelklick): true = bekommen, false = läuft schon. Ohne Redis: true. */
export async function acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
  try {
    return (await redis().set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  } catch {
    return true;
  }
}

export async function releaseLock(key: string): Promise<void> {
  try {
    await redis().del(key);
  } catch {
    // egal
  }
}

/** Wichtigen Zustand speichern (kein Cache): ohne Ablauf, wenn ttlSeconds 0 – Fehler werden geworfen */
export async function storeJson(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
  if (ttlSeconds > 0) await redis().set(key, JSON.stringify(value), 'EX', ttlSeconds);
  else await redis().set(key, JSON.stringify(value));
}
