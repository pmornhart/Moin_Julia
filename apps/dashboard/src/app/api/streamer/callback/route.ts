import { NextResponse, type NextRequest } from 'next/server';
import { saveStreamAccount } from '@moin/db';
import { STREAM_PLATFORM_LABELS, STREAM_SCOPES, streamerOauthKey } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { dashboardUrl } from '@/lib/config';
import { db } from '@/lib/db';
import { cacheDel, cacheGet, publishConfig } from '@/lib/redis';
import { requireSession } from '@/lib/session';
import { exchangeCode, fetchIdentity, streamerCallbackUrl, streamerCreds, type OauthPending } from '@/lib/streamer';

export const dynamic = 'force-dynamic';

/** Rückkehr von Twitch/Kick: Code gegen Token tauschen, Account speichern, Bot benachrichtigen */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const base = await dashboardUrl();
  const state = q.get('state') ?? '';
  const pending = state ? await cacheGet<OauthPending>(streamerOauthKey(state)) : null;
  if (!pending) return NextResponse.redirect(new URL('/servers', base));
  await cacheDel(streamerOauthKey(state));

  const back = new URL(`/g/${pending.guildId}/streamer`, base);
  const fail = (message: string) => {
    back.searchParams.set('fehler', message);
    return NextResponse.redirect(back);
  };
  // Nur wer den Vorgang gestartet hat, darf ihn abschließen (sonst könnte man fremde Accounts unterschieben)
  const session = await requireSession();
  if (session.userId !== pending.userId) return fail('Die Anmeldung gehört zu einem anderen Dashboard-Login.');
  const { canEdit } = await requireGuildAccess(pending.guildId);
  if (!canEdit) return fail('Nur Owner und Admins dürfen verbinden.');

  const label = STREAM_PLATFORM_LABELS[pending.platform];
  const code = q.get('code');
  if (!code) return fail(q.get('error') === 'access_denied' ? `Bei ${label} abgebrochen.` : `${label} hat keinen Code geschickt.`);
  const creds = await streamerCreds(pending.guildId, pending.platform);
  if (!creds) return fail(`Die ${label}-App ist nicht mehr eingetragen.`);

  try {
    const tokens = await exchangeCode(pending.platform, code, pending.verifier, creds, await streamerCallbackUrl());
    const missing = STREAM_SCOPES[pending.platform][pending.role].filter((s) => tokens.scopes.length && !tokens.scopes.includes(s));
    if (missing.length) return fail(`${label} hat nicht alle Rechte erteilt (fehlt: ${missing.join(', ')}).`);
    const who = await fetchIdentity(pending.platform, tokens.accessToken, creds);
    await saveStreamAccount(
      db(),
      { guildId: pending.guildId, platform: pending.platform, role: pending.role, platformUserId: who.id, login: who.login, displayName: who.displayName, ...tokens },
      session.userId,
    );
    await publishConfig({ type: 'module-config', guildId: pending.guildId, moduleId: 'streamer' });
    back.searchParams.set('ok', `${label}: ${who.displayName} verbunden.`);
    return NextResponse.redirect(back);
  } catch (error) {
    return fail(error instanceof Error ? error.message : `Verbinden mit ${label} fehlgeschlagen.`);
  }
}
