'use server';

import { revalidatePath } from 'next/cache';
import { loadStreamAccounts } from '@moin/db';
import {
  parseStreamerConfig,
  STREAM_BUILTIN_NAMES,
  STREAM_MOD_ACTIONS,
  STREAM_MOD_EXEMPT,
  STREAM_MOD_FILTERS,
  STREAM_PERMISSIONS,
  STREAM_PLATFORMS,
  STREAM_ROLES,
  STREAM_TARGETS,
  streamerConfigSchema,
  type StreamerConfig,
  type StreamPlatformId,
  type StreamRoleId,
} from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { formBool, formString, getModuleRow, saveModuleConfig, sendModuleAction } from '@/lib/modules';
import { publishConfig } from '@/lib/redis';
import { revokeToken, streamerCreds } from '@/lib/streamer';
import type { ActionResult } from '../actions';

export async function saveStreamerSettings(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Einstellungen ändern.' };
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config);
  const parsed = streamerConfigSchema.safeParse({
    ...current,
    prefix: formString(form, 'prefix') ?? '!',
    platforms: { twitch: formBool(form, 'platforms.twitch'), kick: formBool(form, 'platforms.kick') },
    builtins: {
      ping: formBool(form, 'builtins.ping'),
      commandList: formBool(form, 'builtins.commandList'),
      quotes: formBool(form, 'builtins.quotes'),
      chatEditing: formBool(form, 'builtins.chatEditing'),
      permit: formBool(form, 'builtins.permit'),
    },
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

function num(form: FormData, key: string, fallback: number): number {
  const raw = formString(form, key);
  const value = Number(raw);
  return raw !== null && Number.isFinite(value) ? Math.round(value) : fallback;
}

const invalid = (issue: { path: PropertyKey[]; message: string } | undefined) => ({ ok: false, message: `Ungültige Eingabe bei „${issue?.path.join('.')}“: ${issue?.message}` });

/** Teil der Einstellungen ersetzen, Rest unverändert lassen */
async function savePart(guildId: string, userId: string, part: Partial<StreamerConfig>): Promise<ActionResult> {
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config);
  const parsed = streamerConfigSchema.safeParse({ ...current, ...part });
  if (!parsed.success) return invalid(parsed.error.issues[0]);
  const delivered = await saveModuleConfig(guildId, 'streamer', parsed.data, userId);
  return { ok: true, message: delivered ? 'Gespeichert – gilt ab sofort.' : 'Gespeichert – der Bot übernimmt es beim nächsten Neustart.' };
}

export async function saveStreamCommands(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Befehle ändern.' };
  const commands = [];
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    const rawName = formString(form, `cmd.${i}.name`);
    if (rawName === null && !form.has(`cmd.${i}.response`)) continue;
    const name = (rawName ?? '').replace(/^[!?#.]+/, '').toLowerCase();
    const aliases = (formString(form, `cmd.${i}.aliases`) ?? '')
      .split(/[,\s]+/)
      .map((a) => a.replace(/^[!?#.]+/, '').toLowerCase())
      .filter(Boolean);
    for (const n of [name, ...aliases]) {
      if (!n) return { ok: false, message: `Befehl ${i + 1}: Name fehlt.` };
      if ((STREAM_BUILTIN_NAMES as readonly string[]).includes(n)) return { ok: false, message: `„${n}“ ist ein eingebauter Befehl.` };
      if (seen.has(n)) return { ok: false, message: `„${n}“ kommt doppelt vor.` };
      seen.add(n);
    }
    const permission = formString(form, `cmd.${i}.permission`) ?? 'everyone';
    const target = formString(form, `cmd.${i}.target`) ?? 'both';
    commands.push({
      name,
      aliases,
      response: formString(form, `cmd.${i}.response`) ?? '',
      permission: (STREAM_PERMISSIONS as readonly string[]).includes(permission) ? permission : 'everyone',
      cooldownSec: num(form, `cmd.${i}.cooldownSec`, 5),
      userCooldownSec: num(form, `cmd.${i}.userCooldownSec`, 0),
      target: (STREAM_TARGETS as readonly string[]).includes(target) ? target : 'both',
      enabled: formBool(form, `cmd.${i}.enabled`),
    });
  }
  return savePart(guildId, session.userId, { commands } as Partial<StreamerConfig>);
}

export async function saveStreamTimers(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Timer ändern.' };
  const timers = [];
  const names = new Set<string>();
  for (let i = 0; i < 30; i++) {
    const name = formString(form, `timer.${i}.name`);
    if (name === null && !form.has(`timer.${i}.messages`)) continue;
    if (!name) return { ok: false, message: `Timer ${i + 1}: Name fehlt.` };
    if (names.has(name)) return { ok: false, message: `Timer „${name}“ kommt doppelt vor.` };
    names.add(name);
    const target = formString(form, `timer.${i}.target`) ?? 'both';
    timers.push({
      name,
      messages: (formString(form, `timer.${i}.messages`) ?? '')
        .split('\n')
        .map((m) => m.trim())
        .filter(Boolean),
      intervalMin: num(form, `timer.${i}.intervalMin`, 15),
      minLines: num(form, `timer.${i}.minLines`, 5),
      onlyLive: formBool(form, `timer.${i}.onlyLive`),
      target: (STREAM_TARGETS as readonly string[]).includes(target) ? target : 'both',
      enabled: formBool(form, `timer.${i}.enabled`),
    });
  }
  return savePart(guildId, session.userId, { timers } as Partial<StreamerConfig>);
}

export async function deleteStreamQuote(guildId: string, number: number): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  await db().streamQuote.deleteMany({ where: { guildId, number } });
  revalidatePath(`/g/${guildId}/streamer/zitate`);
  return { ok: true, message: 'Gelöscht.' };
}

export async function setStreamCounter(guildId: string, name: string, value: number): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const key = name.trim().toLowerCase().slice(0, 40);
  if (!key || !Number.isInteger(value) || value < 0 || value > 1_000_000_000) return { ok: false, message: 'Ungültiger Wert.' };
  await db().streamCounter.upsert({ where: { guildId_name: { guildId, name: key } }, create: { guildId, name: key, value }, update: { value } });
  revalidatePath(`/g/${guildId}/streamer/zitate`);
  return { ok: true, message: 'Gespeichert.' };
}

export async function deleteStreamCounter(guildId: string, name: string): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  await db().streamCounter.deleteMany({ where: { guildId, name } });
  revalidatePath(`/g/${guildId}/streamer/zitate`);
  return { ok: true, message: 'Gelöscht.' };
}

const pick = <T extends string>(form: FormData, key: string, allowed: readonly T[], fallback: T): T => {
  const v = formString(form, key);
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
};
const lines = (form: FormData, key: string) =>
  String(form.get(key) ?? '')
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);

/** S4: Chat-Moderation speichern */
export async function saveStreamModeration(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen die Moderation ändern.' };
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config).moderation;
  const filters = Object.fromEntries(
    STREAM_MOD_FILTERS.map((f) => [
      f,
      {
        ...current[f],
        enabled: formBool(form, `${f}.enabled`),
        action: pick(form, `${f}.action`, STREAM_MOD_ACTIONS, current[f].action),
        timeoutSec: num(form, `${f}.timeoutSec`, current[f].timeoutSec),
      },
    ]),
  ) as unknown as Record<(typeof STREAM_MOD_FILTERS)[number], Record<string, unknown>>;
  filters.words!.list = lines(form, 'words.list');
  filters.links!.allow = lines(form, 'links.allow');
  for (const f of ['caps', 'symbols'] as const) {
    filters[f]!.minLength = num(form, `${f}.minLength`, current[f].minLength);
    filters[f]!.percent = num(form, `${f}.percent`, current[f].percent);
  }
  filters.repeat!.chars = num(form, 'repeat.chars', current.repeat.chars);
  filters.repeat!.words = num(form, 'repeat.words', current.repeat.words);
  filters.length!.max = num(form, 'length.max', current.length.max);
  const moderation = {
    enabled: formBool(form, 'enabled'),
    exempt: pick(form, 'exempt', STREAM_MOD_EXEMPT, current.exempt),
    warnFirst: formBool(form, 'warnFirst'),
    warnMessage: String(form.get('warnMessage') ?? '').trim(),
    permitSec: num(form, 'permitSec', current.permitSec),
    ...filters,
  };
  return savePart(guildId, session.userId, { moderation } as unknown as Partial<StreamerConfig>);
}
