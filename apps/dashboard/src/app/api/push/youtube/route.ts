import { NextResponse, type NextRequest } from 'next/server';
import { youtubePushChannel } from '@moin/shared';
import { db } from '@/lib/db';
import { pushSecret, websubSignatureOk } from '@/lib/push';
import { publishConfig } from '@/lib/redis';

export const dynamic = 'force-dynamic';

const MAX_BODY = 64_000;

/** Nur Kanäle bestätigen, die hier wirklich als YouTube-Feed eingetragen sind */
async function knownChannel(channelId: string): Promise<boolean> {
  const count = await db().socialFeed.count({ where: { platform: 'youtube', channelKey: channelId } }).catch(() => 0);
  return count > 0;
}

/** YouTube-Hub (WebSub) bestätigt das Abo: Herausforderung zurückgeben */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const channelId = youtubePushChannel(p.get('hub.topic') ?? '');
  const challenge = p.get('hub.challenge') ?? '';
  const mode = p.get('hub.mode');
  if (!challenge || !channelId) return new NextResponse('Unbekannt', { status: 404 });
  // Abmelden immer bestätigen, Anmelden nur für bekannte Kanäle
  if (mode !== 'unsubscribe' && !(await knownChannel(channelId))) return new NextResponse('Unbekannt', { status: 404 });
  return new NextResponse(challenge, { status: 200, headers: { 'content-type': 'text/plain' } });
}

/** YouTube-Hub meldet ein neues (oder geändertes) Video → Bot prüft diesen Kanal sofort */
export async function POST(req: NextRequest) {
  const body = await req.text();
  if (body.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  const secret = await pushSecret();
  const signature = req.headers.get('x-hub-signature') ?? '';
  // Der Hub erwartet 2xx auch bei ungültiger Signatur – die Meldung wird dann nur ignoriert
  if (!secret || !websubSignatureOk(secret, body, signature)) return new NextResponse(null, { status: 202 });
  const channelId = youtubePushChannel(body);
  if (channelId) await publishConfig({ type: 'alerts-push', platform: 'youtube', channelId, xml: body });
  return new NextResponse(null, { status: 204 });
}
