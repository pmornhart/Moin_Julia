import { NextResponse, type NextRequest } from 'next/server';
import { requireGuildAccess } from '@/lib/access';
import { dashboardUrl } from '@/lib/config';
import { cacheSet } from '@/lib/redis';
import { newOauthState } from '@/lib/streamer';
import { spotifyApp, spotifyAuthorizeUrl, spotifyCallbackUrl, spotifyOauthKey, type SpotifyPending } from '@/lib/spotify';

export const dynamic = 'force-dynamic';

const PENDING_SEC = 600;

/** „Mit Spotify verbinden“: Rechte prüfen, Vorgang 10 Minuten merken, zu Spotify schicken */
export async function GET(request: NextRequest) {
  const guildId = request.nextUrl.searchParams.get('guild') ?? '';
  const base = await dashboardUrl();
  if (!/^\d{15,22}$/.test(guildId)) return NextResponse.redirect(new URL('/servers', base));
  const { session, canEdit } = await requireGuildAccess(guildId);
  const back = new URL(`/g/${guildId}/streamer/spotify`, base);
  if (!canEdit || session.demo) {
    back.searchParams.set('fehler', session.demo ? 'Im Demo-Modus geht das Verbinden nicht.' : 'Nur Owner und Admins dürfen verbinden.');
    return NextResponse.redirect(back);
  }
  const app = await spotifyApp(guildId);
  if (!app) {
    back.searchParams.set('fehler', 'Erst oben die Spotify-App eintragen.');
    return NextResponse.redirect(back);
  }
  const { state, verifier, challenge } = newOauthState();
  const pending: SpotifyPending = { guildId, userId: session.userId, verifier };
  await cacheSet(spotifyOauthKey(state), pending, PENDING_SEC);
  return NextResponse.redirect(spotifyAuthorizeUrl(app, await spotifyCallbackUrl(), state, challenge));
}
