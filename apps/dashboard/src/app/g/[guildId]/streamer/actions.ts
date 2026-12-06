'use server';

import { revalidatePath } from 'next/cache';
import { loadStreamAccounts } from '@moin/db';
import { STREAM_PLATFORMS, STREAM_ROLES, streamerConfigSchema, type StreamPlatformId, type StreamRoleId } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { formBool, formString, saveModuleConfig, sendModuleAction } from '@/lib/modules';
import { publishConfig } from '@/lib/redis';
import { revokeToken, streamerCreds } from '@/lib/streamer';
import type { ActionResult } from '../actions';

export async function saveStreamerSettings(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Einstellungen ändern.' };
  const parsed = streamerConfigSchema.safeParse({
    prefix: formString(form, 'prefix') ?? '!',
    platforms: { twitch: formBool(form, 'platforms.twitch'), kick: formBool(form, 'platforms.kick') },
    builtins: { ping: formBool(form, 'builtins.ping') },
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `Ungültige Eingabe bei „${issue?.path.join('.')}“: ${issue?.message}` };
  }
  if (/\s/.test(parsed.data.prefix)) return { ok: false, message: 'Das Präfix darf keine Leerzeichen enthalten.' };
  const delivered = await saveModuleConfig(guildId, 'streamer', parsed.data, session.userId);
  return { ok: true, message: delivered ? 'Gespeichert – gilt ab sofort.' : 'Gespeichert – der Bot übernimmt es beim nächsten Neustart.' };
}

/** Account trennen: Token bei Twitch/Kick zurückziehen und löschen */
export async function disconnectStreamAccount(guildId: string, platform: StreamPlatformId, role: StreamRoleId): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!STREAM_PLATFORMS.includes(platform) || !STREAM_ROLES.includes(role)) return { ok: false, message: 'Unbekannte Verbindung.' };
  const account = (await loadStreamAccounts(db(), guildId)).find((a) => a.platform === platform && a.role === role);
  const creds = await streamerCreds(guildId, platform);
  if (account && creds) await revokeToken(platform, account.accessToken, creds);
  await db().streamAccount.deleteMany({ where: { guildId, platform, role } });
  await publishConfig({ type: 'module-config', guildId, moduleId: 'streamer' });
  revalidatePath(`/g/${guildId}/streamer`);
  return { ok: true, message: 'Getrennt.' };
}

/** Test-Nachricht in den Chat schicken lassen */
export async function sendStreamTest(guildId: string, platform: StreamPlatformId): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!STREAM_PLATFORMS.includes(platform)) return { ok: false, message: 'Unbekannte Plattform.' };
  const sent = await sendModuleAction(guildId, 'streamer', `test:${platform}`, session.userId);
  return sent ? { ok: true, message: 'Geschickt – schau in deinen Chat.' } : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}
