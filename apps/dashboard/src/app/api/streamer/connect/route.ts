import { NextResponse, type NextRequest } from 'next/server';
import { STREAM_PLATFORMS, STREAM_ROLES, streamerOauthKey, type StreamPlatformId, type StreamRoleId } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { dashboardUrl } from '@/lib/config';
import { cacheSet } from '@/lib/redis';
import { authorizeUrl, newOauthState, streamerCallbackUrl, streamerCreds, type OauthPending } from '@/lib/streamer';

export const dynamic = 'force-dynamic';

/** „Verbinden“-Knopf: prüft Rechte, merkt sich den Vorgang 10 Minuten und schickt zu Twitch/Kick */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const guildId = q.get('guild') ?? '';
  const platform = q.get('platform') as StreamPlatformId;
  const role = q.get('role') as StreamRoleId;
  const base = await dashboardUrl();
  if (!/^\d{15,22}$/.test(guildId) || !STREAM_PLATFORMS.includes(platform) || !STREAM_ROLES.includes(role)) {
    return NextResponse.redirect(new URL('/servers', base));
  }
  const { session, canEdit } = await requireGuildAccess(guildId);
  const back = new URL(`/g/${guildId}/streamer`, base);
  if (!canEdit || session.demo) {
    back.searchParams.set('fehler', session.demo ? 'Im Demo-Modus geht das Verbinden nicht.' : 'Nur Owner und Admins dürfen verbinden.');
    return NextResponse.redirect(back);
  }
  const creds = await streamerCreds(guildId, platform);
  if (!creds) {
    back.searchParams.set('fehler', `Erst unter Social Media → Verbindungen die ${platform === 'twitch' ? 'Twitch' : 'Kick'}-App eintragen.`);
    return NextResponse.redirect(back);
  }
  const { state, verifier, challenge } = newOauthState();
  const pending: OauthPending = { guildId, platform, role, userId: session.userId, verifier };
  await cacheSet(streamerOauthKey(state), pending, 600);
  return NextResponse.redirect(authorizeUrl(platform, role, creds, await streamerCallbackUrl(), state, challenge));
}
