import { NextResponse, type NextRequest } from 'next/server';
import { saveStreamAccount } from '@moin/db';
import { SPOTIFY_SCOPES } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { dashboardUrl } from '@/lib/config';
import { db } from '@/lib/db';
import { cacheDel, cacheGet, publishConfig } from '@/lib/redis';
import { requireSession } from '@/lib/session';
import { spotifyApp, spotifyCallbackUrl, spotifyExchange, spotifyMe, spotifyOauthKey, type SpotifyPending } from '@/lib/spotify';

export const dynamic = 'force-dynamic';

/** Rückkehr von Spotify: Code gegen Token tauschen, Konto speichern, Bot benachrichtigen */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const base = await dashboardUrl();
  const state = q.get('state') ?? '';
  const pending = state ? await cacheGet<SpotifyPending>(spotifyOauthKey(state)) : null;
  if (!pending) return NextResponse.redirect(new URL('/servers', base));
  await cacheDel(spotifyOauthKey(state));

  const back = new URL(`/g/${pending.guildId}/streamer/spotify`, base);
  const fail = (message: string) => {
    back.searchParams.set('fehler', message);
    return NextResponse.redirect(back);
  };
  // Nur wer den Vorgang gestartet hat, darf ihn abschließen
  const session = await requireSession();
  if (session.userId !== pending.userId) return fail('Die Anmeldung gehört zu einem anderen Dashboard-Login.');
  const { canEdit } = await requireGuildAccess(pending.guildId);
  if (!canEdit) return fail('Nur Owner und Admins dürfen verbinden.');

  const code = q.get('code');
  if (!code) return fail(q.get('error') === 'access_denied' ? 'Bei Spotify abgebrochen.' : 'Spotify hat keinen Code geschickt.');
  const app = await spotifyApp(pending.guildId);
  if (!app) return fail('Die Spotify-App ist nicht mehr eingetragen.');

  try {
    const tokens = await spotifyExchange(app, code, pending.verifier, await spotifyCallbackUrl());
    const missing = SPOTIFY_SCOPES.filter((s) => tokens.scopes.length && !tokens.scopes.includes(s));
    if (missing.length) return fail(`Spotify hat nicht alle Rechte erteilt (fehlt: ${missing.join(', ')}).`);
    const me = await spotifyMe(tokens.accessToken);
    await saveStreamAccount(db(), { guildId: pending.guildId, platform: 'spotify', role: 'broadcaster', platformUserId: me.id, login: me.premium ? 'premium' : 'free', displayName: me.displayName, ...tokens }, session.userId);
    await publishConfig({ type: 'module-config', guildId: pending.guildId, moduleId: 'streamer' });
    back.searchParams.set('ok', me.premium ? `Spotify: ${me.displayName} verbunden.` : `Spotify: ${me.displayName} verbunden – ohne Premium gehen nur !song und die Ansage.`);
    return NextResponse.redirect(back);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Verbinden mit Spotify fehlgeschlagen.');
  }
}
