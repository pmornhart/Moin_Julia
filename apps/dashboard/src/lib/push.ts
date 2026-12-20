import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Redis } from 'ioredis';
import { PUSH_SECRET_KEY, PUSH_STATUS_KEY, pushSeenKey, type PushStatus } from '@moin/shared';

/**
 * Push von Twitch/YouTube: Signatur prüfen und doppelte Nachrichten aussortieren.
 * Das Geheimnis legt der Bot an (Redis), Twitch/YouTube signieren damit jede Meldung.
 */

const globalForPush = globalThis as unknown as { pushRedis?: Redis };

function redis(): Redis {
  if (!globalForPush.pushRedis) {
    const client = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 1, lazyConnect: true });
    client.on('error', () => undefined);
    globalForPush.pushRedis = client;
  }
  return globalForPush.pushRedis;
}

export async function pushSecret(): Promise<string | null> {
  return redis().get(PUSH_SECRET_KEY).catch(() => null);
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Twitch: sha256=HMAC(Geheimnis, Nachrichten-ID + Zeitstempel + Text) */
export function twitchSignatureOk(secret: string, messageId: string, timestamp: string, body: string, signature: string): boolean {
  const expected = `sha256=${createHmac('sha256', secret).update(messageId + timestamp + body).digest('hex')}`;
  return safeEqual(expected, signature);
}

/** YouTube-Hub: sha1=HMAC(Geheimnis, Text) (der Hub kennt nur SHA-1) */
export function websubSignatureOk(secret: string, body: string, signature: string): boolean {
  const [algo, hex] = signature.split('=');
  if (!hex || !algo || !['sha1', 'sha256'].includes(algo)) return false;
  const expected = createHmac(algo, secret).update(body).digest('hex');
  return safeEqual(expected, hex);
}

/** true, wenn die Nachricht neu ist (merkt sie sich 15 Minuten) */
export async function firstTime(messageId: string): Promise<boolean> {
  const ok = await redis().set(pushSeenKey(messageId), '1', 'EX', 900, 'NX').catch(() => 'OK');
  return ok === 'OK';
}

/** Stand der Sofort-Meldungen (Push) für die Social-Media-Seite */
export async function pushStatus(): Promise<PushStatus | null> {
  const raw = await redis().get(PUSH_STATUS_KEY).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PushStatus;
  } catch {
    return null;
  }
}
