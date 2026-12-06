import { NextResponse, type NextRequest } from 'next/server';
import { STREAMER_KICK_CHANNEL, type KickWebhookEvent } from '@moin/shared';
import { cacheGet, cacheSet, publishRaw } from '@/lib/redis';
import { checkKickWebhook } from '@/lib/streamer';

export const dynamic = 'force-dynamic';

/**
 * Kick-Webhook (in der Kick-App als Webhook-URL eintragen): Signatur prüfen, doppelte Zustellungen
 * aussortieren und das Ereignis per Redis an den Bot geben. Antwortet immer schnell mit 200,
 * damit Kick das Abo nicht wegen Zeitüberschreitung beendet.
 */
export async function POST(request: NextRequest) {
  const body = await request.text();
  if (body.length > 64_000) return new NextResponse('zu groß', { status: 413 });
  const h = request.headers;
  const messageId = h.get('kick-event-message-id') ?? '';
  const timestamp = h.get('kick-event-message-timestamp') ?? '';
  const signature = h.get('kick-event-signature') ?? '';
  const type = h.get('kick-event-type') ?? '';
  const version = h.get('kick-event-version') ?? '1';
  if (!messageId || !timestamp || !signature || !type) return new NextResponse('fehlende Kopfzeilen', { status: 400 });

  // Alte Zustellungen (mehr als 10 Minuten) nicht annehmen – gegen Wiederholungsangriffe
  const at = Date.parse(timestamp);
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 600_000) return new NextResponse('veraltet', { status: 400 });

  let valid = false;
  try {
    valid = await checkKickWebhook(messageId, timestamp, body, signature);
  } catch {
    return new NextResponse('Schlüssel nicht abrufbar', { status: 503 });
  }
  if (!valid) return new NextResponse('Signatur ungültig', { status: 401 });

  const seenKey = `moin:streamer:kick:seen:${messageId}`;
  if (await cacheGet<number>(seenKey)) return new NextResponse('ok');
  await cacheSet(seenKey, 1, 3600);

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return new NextResponse('kein JSON', { status: 400 });
  }
  const event: KickWebhookEvent = { type, version, messageId, body: parsed };
  await publishRaw(STREAMER_KICK_CHANNEL, JSON.stringify(event));
  return new NextResponse('ok');
}
