'use server';

import { revalidatePath } from 'next/cache';
import { LEVEL_TRACK_LABELS, type LevelTrack, levelConfigSchema, levelFromXp, levelRewardsInputSchema, levelRolePositions, mergeLevelRewards, parseLevelConfig, parseLevelList, planLevelRoles } from '@moin/shared';
import { DEMO_GUILD_ID } from '@/lib/demo';
import { botApi, botRest, createGuildRole } from '@/lib/discord';
import { botTopPosition } from '@/lib/members';
import { cacheDel } from '@/lib/redis';
import { requireGuildAccess } from '@/lib/access';
import { db } from '@/lib/db';
import { formBool, formIds, formString, getModuleRow, saveModuleConfig, sendModuleAction } from '@/lib/modules';
import type { ActionResult } from '../actions';

const done = (guildId: string) => {
  revalidatePath(`/g/${guildId}/level`);
  revalidatePath(`/rangliste/${guildId}`);
};

function num(form: FormData, key: string, fallback: number): number {
  const raw = formString(form, key);
  const value = Number(raw);
  return raw !== null && Number.isFinite(value) ? Math.round(value) : fallback;
}

async function currentConfig(guildId: string) {
  return parseLevelConfig((await getModuleRow(guildId, 'level')).config);
}

function invalid(error: { issues: { path: PropertyKey[]; message: string }[] }): ActionResult {
  const issue = error.issues[0];
  return { ok: false, message: `Ungültige Eingabe bei „${issue?.path.join('.')}“: ${issue?.message}` };
}

export async function saveLevelSettings(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Einstellungen ändern.' };
  const current = await currentConfig(guildId);
  const parsed = levelConfigSchema.safeParse({
    ...current,
    textXp: formBool(form, 'textXp'),
    textXpMin: num(form, 'textXpMin', current.textXpMin),
    textXpMax: num(form, 'textXpMax', current.textXpMax),
    cooldownSeconds: num(form, 'cooldownSeconds', current.cooldownSeconds),
    voiceXp: formBool(form, 'voiceXp'),
    voiceXpPerMinute: num(form, 'voiceXpPerMinute', current.voiceXpPerMinute),
    voiceNeedsCompany: formBool(form, 'voiceNeedsCompany'),
    ignoredChannelIds: formIds(form, 'ignoredChannelIds'),
    ignoredRoleIds: formIds(form, 'ignoredRoleIds'),
    levelUpMode: formString(form, 'levelUpMode') ?? current.levelUpMode,
    // Felder, die gerade ausgeblendet sind (z. B. Modus „aus“), fehlen im Formular – dann den alten Wert behalten
    // (die leere Kanal-Auswahl schickt nichts mit – bei „fester Kanal“ zählt das als „kein Kanal“)
    levelUpChannelId:
      form.has('levelUpChannelId') || formString(form, 'levelUpMode') === 'channel' ? (formString(form, 'levelUpChannelId') ?? '') : current.levelUpChannelId,
    levelUpText: form.has('levelUpText') ? (formString(form, 'levelUpText') ?? '') : current.levelUpText,
    trackLevelUp: formBool(form, 'trackLevelUp'),
    trackLevelUpText: form.has('trackLevelUpText') ? (formString(form, 'trackLevelUpText') ?? '') : current.trackLevelUpText,
    cardStyle: formString(form, 'cardStyle') ?? current.cardStyle,
    publicLeaderboard: formBool(form, 'publicLeaderboard'),
  });
  if (!parsed.success) return invalid(parsed.error);
  if (parsed.data.levelUpMode === 'channel' && !parsed.data.levelUpChannelId) return { ok: false, message: 'Bitte einen Kanal für die Level-up-Meldung wählen.' };
  const delivered = await saveModuleConfig(guildId, 'level', parsed.data, session.userId);
  done(guildId);
  return { ok: true, message: delivered ? 'Gespeichert – gilt ab sofort.' : 'Gespeichert – der Bot übernimmt es beim nächsten Neustart.' };
}

/** Belohnungsrollen + XP-Bonus (JSON aus dem Editor); danach gleicht der Bot die Rollen aller Mitglieder ab */
export async function saveLevelRewards(guildId: string, json: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, message: 'Die Eingaben konnten nicht gelesen werden.' };
  }
  const parsed = levelRewardsInputSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error);
  for (const [list, name] of [[parsed.data.rewards, ''], [parsed.data.textRewards, 'Chat-'], [parsed.data.voiceRewards, 'Voice-']] as const) {
    const levels = list.map((r) => r.level);
    if (new Set(levels).size !== levels.length) return { ok: false, message: `Jedes ${name}Level darf nur eine Belohnung haben.` };
  }
  const sorted = (l: { level: number; roleId: string }[]) => [...l].sort((a, b) => a.level - b.level);
  const config = { ...(await currentConfig(guildId)), ...parsed.data, rewards: sorted(parsed.data.rewards), textRewards: sorted(parsed.data.textRewards), voiceRewards: sorted(parsed.data.voiceRewards) };
  const delivered = await saveModuleConfig(guildId, 'level', config, session.userId);
  if (delivered) await sendModuleAction(guildId, 'level', 'sync-roles', session.userId);
  done(guildId);
  return { ok: true, message: delivered ? 'Gespeichert – der Bot gleicht die Rollen jetzt bei allen ab.' : 'Gespeichert – die Rollen werden beim nächsten Aufstieg angepasst.' };
}

/** XP eines Mitglieds setzen (z. B. Übernahme vom alten Bot oder Korrektur) */
export async function setMemberXp(guildId: string, userId: string, xp: number): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (!Number.isInteger(xp) || xp < 0 || xp > 100_000_000) return { ok: false, message: 'Bitte eine ganze Zahl zwischen 0 und 100.000.000.' };
  const row = await db().memberXp.findUnique({ where: { guildId_userId: { guildId, userId } } });
  if (!row) return { ok: false, message: 'Dieses Mitglied hat noch keinen Eintrag.' };
  const { level } = levelFromXp(xp);
  await db().memberXp.update({ where: { id: row.id }, data: { xp, level } });
  await sendModuleAction(guildId, 'level', 'sync-roles', session.userId);
  done(guildId);
  return { ok: true, message: `XP gesetzt – jetzt Level ${level}.` };
}

export async function resetAllXp(guildId: string, confirm: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  if (confirm.trim().toUpperCase() !== 'ZURÜCKSETZEN') return { ok: false, message: 'Bitte zur Bestätigung ZURÜCKSETZEN eintippen.' };
  const { count } = await db().memberXp.deleteMany({ where: { guildId } });
  await sendModuleAction(guildId, 'level', 'sync-roles', session.userId);
  done(guildId);
  return { ok: true, message: `${count} Einträge gelöscht – alle starten wieder bei Level 0.` };
}

/**
 * 🪄 Level-Rollen automatisch erstellen (0.80.0): legt Rollen für die Level an (oder nimmt gleichnamige),
 * sortiert sie (höheres Level weiter oben) und trägt sie als Belohnung ein.
 */
export async function createLevelRoles(guildId: string, input: { levels: string; template: string; hoist: boolean; track?: LevelTrack }): Promise<ActionResult> {
  const track: LevelTrack = input.track === 'text' || input.track === 'voice' ? input.track : 'total';
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const levels = parseLevelList(input.levels);
  if (!levels.length) return { ok: false, message: 'Bitte mindestens ein Level eintragen (z. B. 5, 10, 20).' };
  const template = input.template.slice(0, 90);
  const warnings: string[] = [];
  let created = 0;
  let reused = 0;
  const added: { level: number; roleId: string }[] = [];
  try {
    if (guildId === DEMO_GUILD_ID) {
      for (const item of planLevelRoles(levels, template, [])) {
        added.push({ level: item.level, roleId: await createGuildRole(guildId, item.name) });
        created++;
      }
    } else {
      const roles = await botApi<{ id: string; name: string; position: number; managed: boolean; permissions: string }[]>(`/guilds/${guildId}/roles`);
      const botTop = await botTopPosition(guildId, roles.map((r) => ({ ...r, permissions: r.permissions ?? '0' })));
      for (const item of planLevelRoles(levels, template, roles)) {
        if (item.existingId) {
          const pos = roles.find((r) => r.id === item.existingId)?.position ?? 0;
          if (pos >= botTop) warnings.push(`„${item.name}“ steht über der Bot-Rolle – bitte in Discord darunter ziehen.`);
          added.push({ level: item.level, roleId: item.existingId });
          reused++;
          continue;
        }
        const role = await botRest<{ id: string }>('POST', `/guilds/${guildId}/roles`, { name: item.name, color: item.color, permissions: '0', hoist: input.hoist, mentionable: false }, 'Level-Rollen (Dashboard)');
        if (role) {
          added.push({ level: item.level, roleId: role.id });
          created++;
        }
      }
      // Reihenfolge: höheres Level weiter oben (nur Rollen unter dem Bot lassen sich verschieben)
      try {
        const fresh = await botApi<{ id: string; position: number }[]>(`/guilds/${guildId}/roles`);
        const movable = fresh.filter((r) => r.position < botTop);
        const positions = levelRolePositions(movable, new Map(added.map((a) => [a.roleId, a.level])));
        if (positions.length) await botRest('PATCH', `/guilds/${guildId}/roles`, positions, 'Level-Rollen sortieren (Dashboard)');
      } catch {
        warnings.push('Die Reihenfolge konnte nicht angepasst werden – bitte in Discord prüfen.');
      }
      await cacheDel(`moin:dash:roles:${guildId}`).catch(() => undefined);
      await cacheDel(`moin:dash:rawroles:${guildId}`).catch(() => undefined);
    }
  } catch (e) {
    if (!added.length) return { ok: false, message: e instanceof Error ? e.message : 'Rollen konnten nicht angelegt werden.' };
    warnings.push(e instanceof Error ? e.message : 'Nicht alle Rollen konnten angelegt werden.');
  }
  const current = await currentConfig(guildId);
  const key = track === 'text' ? 'textRewards' : track === 'voice' ? 'voiceRewards' : 'rewards';
  const config = { ...current, [key]: mergeLevelRewards(current[key], added) };
  const delivered = await saveModuleConfig(guildId, 'level', config, session.userId);
  if (delivered) await sendModuleAction(guildId, 'level', 'sync-roles', session.userId);
  done(guildId);
  revalidatePath(`/g/${guildId}/level/belohnungen`);
  const parts = [`${created} Rolle(n) angelegt`, reused ? `${reused} vorhandene übernommen` : '', track === 'total' ? 'als Belohnung eingetragen' : `als ${LEVEL_TRACK_LABELS[track]}-Level-Rollen eingetragen`].filter(Boolean).join(', ');
  return { ok: warnings.length === 0, message: `${parts}.${warnings.length ? ' ' + warnings.join(' ') : ''}` };
}
