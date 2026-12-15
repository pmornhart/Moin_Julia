'use server';

import { randomInt } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { loadGuildSecrets, loadStreamAccounts, saveGuildSecret } from '@moin/db';
import {
  parseStreamerConfig,
  STREAM_BUILTIN_NAMES,
  STREAM_EVENT_KINDS,
  STREAM_EVENT_PLATFORMS,
  type StreamEventKind,
  STREAM_MOD_ACTIONS,
  STREAM_MOD_EXEMPT,
  STREAM_MOD_FILTERS,
  STREAM_PERMISSIONS,
  STREAM_PLATFORMS,
  STREAM_ROLES,
  STREAM_TARGETS,
  streamerConfigSchema,
  streamGiveawayInputSchema,
  type StreamGiveawayWinner,
  type StreamerConfig,
  type StreamPlatformId,
  type StreamRoleId,
  normalizeMoinBeatsUrl,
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

// ── S7: Spotify ──────────────────────────────────────────────────────────────

/** Eigene Spotify-App des Servers (Client-ID + Secret); leeres Secret behält das alte */
export async function saveSpotifyApp(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const clientId = formString(form, 'clientId') ?? '';
  const secret = formString(form, 'secret') ?? '';
  // Matches: "0123456789abcdef0123456789abcdef" · Rejects: "abc", "0123456789ABCDEF…" – https://regex101.com/?regex=%5E%5Ba-f0-9%5D%7B32%7D%24
  if (!/^[a-f0-9]{32}$/.test(clientId)) return { ok: false, message: 'Die Client-ID hat 32 Zeichen (0–9, a–f).' };
  const own = await loadGuildSecrets(db(), guildId);
  const useSecret = secret || own.spotifyClientSecret || '';
  if (!/^[a-f0-9]{32}$/.test(useSecret)) return { ok: false, message: 'Das Client-Secret hat 32 Zeichen (0–9, a–f).' };
  await saveGuildSecret(db(), guildId, 'spotifyClientId', clientId, session.userId);
  await saveGuildSecret(db(), guildId, 'spotifyClientSecret', useSecret, session.userId);
  revalidatePath(`/g/${guildId}/streamer/spotify`);
  return { ok: true, message: 'Gespeichert. Jetzt das Spotify-Konto verbinden.' };
}

export async function clearSpotifyApp(guildId: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  await saveGuildSecret(db(), guildId, 'spotifyClientId', null, session.userId);
  await saveGuildSecret(db(), guildId, 'spotifyClientSecret', null, session.userId);
  revalidatePath(`/g/${guildId}/streamer/spotify`);
  return { ok: true, message: 'Entfernt.' };
}

/** MoinBeats-Anbindung speichern: Adresse in den Einstellungen, Schlüssel verschlüsselt */
export async function saveMoinBeats(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const enabled = formBool(form, 'moinbeats.enabled');
  const rawUrl = formString(form, 'url') ?? '';
  const token = formString(form, 'token') ?? '';
  const url = rawUrl ? (normalizeMoinBeatsUrl(rawUrl) ?? '') : '';
  if (rawUrl && !url) return { ok: false, message: 'Die Adresse muss mit http:// oder https:// beginnen, z. B. http://192.168.1.50:3100' };
  const own = await loadGuildSecrets(db(), guildId);
  const useToken = token || own.moinbeatsToken || '';
  if (enabled && !url) return { ok: false, message: 'Zum Einschalten fehlt die Adresse von MoinBeats.' };
  if (enabled && !useToken) return { ok: false, message: 'Zum Einschalten fehlt der Schlüssel aus MoinBeats (Chat & Befehle → Moin_Julia).' };
  if (token) await saveGuildSecret(db(), guildId, 'moinbeatsToken', token, session.userId);
  const result = await savePart(guildId, session.userId, { moinbeats: { enabled, url } });
  if (!result.ok) return result;
  revalidatePath(`/g/${guildId}/streamer/spotify`);
  return { ok: true, message: enabled ? 'Gespeichert. Musik-Befehle laufen jetzt über MoinBeats.' : 'Gespeichert (aus).' };
}

/** Verbindung zu MoinBeats prüfen und Version + laufenden Song melden */
export async function testMoinBeats(guildId: string): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const { url } = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config).moinbeats;
  const own = await loadGuildSecrets(db(), guildId);
  if (!url || !own.moinbeatsToken) return { ok: false, message: 'Erst Adresse und Schlüssel speichern.' };
  try {
    const response = await fetch(`${url}/api/ext/status`, {
      headers: { authorization: `Bearer ${own.moinbeatsToken}` },
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    if (response.status === 401) return { ok: false, message: 'MoinBeats lehnt den Schlüssel ab. Ist die Anbindung dort an und der Schlüssel aktuell?' };
    if (!response.ok) return { ok: false, message: `MoinBeats antwortet mit Fehler ${response.status}.` };
    const status = (await response.json()) as { version?: string; now?: { title?: string; artist?: string } | null };
    const playing = status.now?.title ? ` Läuft gerade: ${status.now.title}${status.now.artist ? ` – ${status.now.artist}` : ''}.` : ' Gerade läuft nichts.';
    return { ok: true, message: `Verbunden mit MoinBeats ${status.version ?? ''}.${playing}` };
  } catch {
    return { ok: false, message: 'MoinBeats ist nicht erreichbar. Stimmt die Adresse und läuft MoinBeats?' };
  }
}

/** Spotify-Konto trennen (Spotify kennt kein Zurückziehen per API – in den Kontoeinstellungen geht es zusätzlich) */
export async function disconnectSpotify(guildId: string): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  await db().streamAccount.deleteMany({ where: { guildId, platform: 'spotify' } });
  await publishConfig({ type: 'module-config', guildId, moduleId: 'streamer' });
  revalidatePath(`/g/${guildId}/streamer/spotify`);
  return { ok: true, message: 'Getrennt.' };
}

export async function saveStreamSpotify(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Spotify einstellen.' };
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config).spotify;
  const spotify = {
    enabled: formBool(form, 'enabled'),
    song: { enabled: formBool(form, 'song.enabled'), message: formString(form, 'song.message') ?? current.song.message },
    requests: {
      enabled: formBool(form, 'requests.enabled'),
      permission: pick(form, 'requests.permission', STREAM_PERMISSIONS, current.requests.permission),
      cost: num(form, 'requests.cost', current.requests.cost),
      cooldownSec: num(form, 'requests.cooldownSec', current.requests.cooldownSec),
      maxMinutes: num(form, 'requests.maxMinutes', current.requests.maxMinutes),
      maxPerUser: num(form, 'requests.maxPerUser', current.requests.maxPerUser),
      blockExplicit: formBool(form, 'requests.blockExplicit'),
      blocked: lines(form, 'requests.blocked'),
    },
    control: { enabled: formBool(form, 'control.enabled'), permission: pick(form, 'control.permission', STREAM_PERMISSIONS, current.control.permission) },
    announce: { enabled: formBool(form, 'announce.enabled'), message: formString(form, 'announce.message') ?? current.announce.message },
  };
  return savePart(guildId, session.userId, { spotify } as unknown as Partial<StreamerConfig>);
}

// ── S6: Ereignisse ───────────────────────────────────────────────────────────

export async function saveStreamEvents(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Events einstellen.' };
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config).events;
  const kinds = Object.fromEntries(
    STREAM_EVENT_KINDS.map((k) => [
      k,
      {
        enabled: formBool(form, `${k}.enabled`),
        message: formString(form, `${k}.message`) ?? current[k].message,
        points: num(form, `${k}.points`, current[k].points),
        min: num(form, `${k}.min`, current[k].min),
      },
    ]),
  );
  return savePart(guildId, session.userId, { events: { enabled: formBool(form, 'enabled'), ...kinds } } as unknown as Partial<StreamerConfig>);
}

/** Beispiel-Ereignis durchspielen lassen (Julia schreibt wirklich in den Chat) */
export async function sendStreamEventTest(guildId: string, kind: StreamEventKind, platform: StreamPlatformId): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!STREAM_EVENT_KINDS.includes(kind) || !STREAM_EVENT_PLATFORMS[kind].includes(platform)) return { ok: false, message: 'Gibt es auf dieser Plattform nicht.' };
  const config = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config).events;
  if (!config.enabled || !config[kind].enabled) return { ok: false, message: 'Erst einschalten und speichern.' };
  const sent = await sendModuleAction(guildId, 'streamer', `event:${kind}:${platform}`, session.userId);
  revalidatePath(`/g/${guildId}/streamer/events`);
  return sent ? { ok: true, message: 'Geschickt – schau in deinen Chat.' } : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}

// ── S5: Punkte, Spiele, Giveaways ────────────────────────────────────────────

export async function saveStreamPoints(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Punkte einstellen.' };
  const current = parseStreamerConfig((await getModuleRow(guildId, 'streamer')).config);
  const points = {
    enabled: formBool(form, 'points.enabled'),
    name: formString(form, 'points.name') ?? 'Punkte',
    perMessage: num(form, 'points.perMessage', current.points.perMessage),
    messageCooldownSec: num(form, 'points.messageCooldownSec', current.points.messageCooldownSec),
    perInterval: num(form, 'points.perInterval', current.points.perInterval),
    intervalMin: num(form, 'points.intervalMin', current.points.intervalMin),
    activeMin: num(form, 'points.activeMin', current.points.activeMin),
    onlyLive: formBool(form, 'points.onlyLive'),
    subBonusPercent: num(form, 'points.subBonusPercent', current.points.subBonusPercent),
    give: formBool(form, 'points.give'),
  };
  const game = (g: 'gamble' | 'slots' | 'duel') => ({
    ...current.games[g],
    enabled: formBool(form, `${g}.enabled`),
    min: num(form, `${g}.min`, current.games[g].min),
    max: num(form, `${g}.max`, current.games[g].max),
    cooldownSec: num(form, `${g}.cooldownSec`, current.games[g].cooldownSec),
  });
  const games = {
    gamble: { ...game('gamble'), winChance: num(form, 'gamble.winChance', current.games.gamble.winChance) },
    slots: game('slots'),
    duel: { ...game('duel'), acceptSec: num(form, 'duel.acceptSec', current.games.duel.acceptSec) },
  };
  for (const [k, g] of Object.entries(games)) if (g.min > g.max) return { ok: false, message: `${k}: Der Mindesteinsatz ist größer als der Höchsteinsatz.` };
  return savePart(guildId, session.userId, { points, games } as unknown as Partial<StreamerConfig>);
}

export async function setViewerPoints(guildId: string, id: string, value: number): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000_000) return { ok: false, message: 'Ungültiger Wert.' };
  await db().streamViewer.updateMany({ where: { id, guildId }, data: { points: value } });
  revalidatePath(`/g/${guildId}/streamer/punkte`);
  return { ok: true, message: 'Gespeichert.' };
}

export async function resetStreamPoints(guildId: string, platform: StreamPlatformId): Promise<ActionResult> {
  const { canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!STREAM_PLATFORMS.includes(platform)) return { ok: false, message: 'Unbekannte Plattform.' };
  const { count } = await db().streamViewer.updateMany({ where: { guildId, platform }, data: { points: 0 } });
  revalidatePath(`/g/${guildId}/streamer/punkte`);
  return { ok: true, message: `Punkte von ${count} Personen auf 0 gesetzt.` };
}

export async function startStreamGiveaway(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Giveaways starten.' };
  const parsed = streamGiveawayInputSchema.safeParse({
    title: formString(form, 'title') ?? '',
    keyword: formString(form, 'keyword') ?? '!join',
    cost: num(form, 'cost', 0),
    permission: formString(form, 'permission') ?? 'everyone',
    target: formString(form, 'target') ?? 'both',
  });
  if (!parsed.success) return invalid(parsed.error.issues[0]);
  if (await db().streamGiveaway.count({ where: { guildId, open: true } })) return { ok: false, message: 'Es läuft schon ein Giveaway – erst beenden.' };
  const g = await db().streamGiveaway.create({ data: { guildId, ...parsed.data } });
  await sendModuleAction(guildId, 'streamer', `giveaway:${g.id}:start`, session.userId);
  revalidatePath(`/g/${guildId}/streamer/giveaways`);
  return { ok: true, message: 'Gestartet – Julia sagt es im Chat an.' };
}

export async function drawStreamGiveaway(guildId: string, id: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const g = await db().streamGiveaway.findFirst({ where: { id, guildId }, include: { entries: true } });
  if (!g) return { ok: false, message: 'Giveaway nicht gefunden.' };
  const winners = (Array.isArray(g.winners) ? g.winners : []) as unknown as StreamGiveawayWinner[];
  const taken = new Set(winners.map((w) => `${w.platform}:${w.userId}`));
  const pool = g.entries.filter((e) => !taken.has(`${e.platform}:${e.userId}`));
  if (!pool.length) return { ok: false, message: winners.length ? 'Alle Teilnehmer haben schon gewonnen.' : 'Noch niemand macht mit.' };
  const e = pool[randomInt(pool.length)]!;
  const winner: StreamGiveawayWinner = { platform: e.platform as StreamPlatformId, userId: e.userId, displayName: e.displayName, at: new Date().toISOString() };
  await db().streamGiveaway.update({ where: { id }, data: { winners: [...winners, winner] as never } });
  await sendModuleAction(guildId, 'streamer', `giveaway:${id}:winner`, session.userId);
  revalidatePath(`/g/${guildId}/streamer/giveaways`);
  return { ok: true, message: `🎉 Gewonnen hat ${e.displayName} (${e.platform === 'twitch' ? 'Twitch' : 'Kick'}).` };
}

export async function endStreamGiveaway(guildId: string, id: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const { count } = await db().streamGiveaway.updateMany({ where: { id, guildId, open: true }, data: { open: false, closedAt: new Date() } });
  if (count) await sendModuleAction(guildId, 'streamer', `giveaway:${id}:end`, session.userId);
  revalidatePath(`/g/${guildId}/streamer/giveaways`);
  return { ok: true, message: 'Beendet.' };
}
