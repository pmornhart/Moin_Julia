import { NextResponse, type NextRequest } from 'next/server';
import { parseTwitchOnline, twitchTimestampFresh } from '@moin/shared';
import { firstTime, pushSecret, twitchSignatureOk } from '@/lib/push';
import { publishConfig } from '@/lib/redis';

export const dynamic = 'force-dynamic';

/**
 * Twitch EventSub: Twitch meldet „Stream gestartet“ direkt hierher – der Bot postet die Live-Meldung
 * dann sofort statt erst bei der nächsten Abfrage. Ohne gültige Signatur wird nichts angenommen.
 */
export async function POST(req: NextRequest) {
  const body = await req.text();
  const id = req.headers.get('twitch-eventsub-message-id') ?? '';
  const timestamp = req.headers.get('twitch-eventsub-message-timestamp') ?? '';
  const signature = req.headers.get('twitch-eventsub-message-signature') ?? '';
  const kind = req.headers.get('twitch-eventsub-message-type') ?? '';
  const secret = await pushSecret();
  if (!secret || !id || !twitchSignatureOk(secret, id, timestamp, body, signature)) return new NextResponse('Signatur ungültig', { status: 403 });
  if (!twitchTimestampFresh(timestamp)) return new NextResponse('Zu alt', { status: 403 });
  let json: { challenge?: string };
  try {
    json = JSON.parse(body) as { challenge?: string };
  } catch {
    return new NextResponse('Kein JSON', { status: 400 });
  }
  // Twitch prüft beim Anlegen des Abos, ob wir die Adresse wirklich betreiben
  if (kind === 'webhook_callback_verification') return new NextResponse(json.challenge ?? '', { status: 200, headers: { 'content-type': 'text/plain' } });
  if (kind === 'notification' && (await firstTime(id))) {
    const online = parseTwitchOnline(json);
    if (online) await publishConfig({ type: 'alerts-push', platform: 'twitch', ...online });
  }
  return new NextResponse(null, { status: 204 });
}
