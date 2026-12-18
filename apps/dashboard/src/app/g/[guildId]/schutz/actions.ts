'use server';

import { revalidatePath } from 'next/cache';
import { parseSchutzConfig, schutzConfigSchema } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { setChannelReadOnly } from '@/lib/discord';
import { formBool, formIds, formString, getModuleRow, saveModuleConfig, sendModuleAction } from '@/lib/modules';
import type { ActionResult } from '../actions';

function num(form: FormData, key: string, fallback: number): number {
  const value = Number(formString(form, key));
  return Number.isFinite(value) && formString(form, key) !== null ? Math.round(value) : fallback;
}

export async function saveSchutzSettings(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Einstellungen ändern.' };

  const parsed = schutzConfigSchema.safeParse({
    alertChannelId: formString(form, 'alertChannelId'),
    alertRoleId: formString(form, 'alertRoleId'),
    permWarnings: formBool(form, 'permWarnings'),
    antiRaid: {
      enabled: formBool(form, 'antiRaid.enabled'),
      joins: num(form, 'antiRaid.joins', 10),
      seconds: num(form, 'antiRaid.seconds', 10),
      action: formString(form, 'antiRaid.action') ?? 'pause',
      durationMin: num(form, 'antiRaid.durationMin', 15),
    },
    spamLock: {
      enabled: formBool(form, 'spamLock.enabled'),
      messages: num(form, 'spamLock.messages', 40),
      seconds: num(form, 'spamLock.seconds', 10),
      minUsers: num(form, 'spamLock.minUsers', 4),
      slowmodeSeconds: num(form, 'spamLock.slowmodeSeconds', 15),
      durationMin: num(form, 'spamLock.durationMin', 10),
      pauseInvites: formBool(form, 'spamLock.pauseInvites'),
    },
    antiNuke: {
      enabled: formBool(form, 'antiNuke.enabled'),
      threshold: num(form, 'antiNuke.threshold', 3),
      seconds: num(form, 'antiNuke.seconds', 15),
      punishment: formString(form, 'antiNuke.punishment') ?? 'strip_roles',
      watch: {
        channelDelete: formBool(form, 'watch.channelDelete'),
        roleDelete: formBool(form, 'watch.roleDelete'),
        ban: formBool(form, 'watch.ban'),
        kick: formBool(form, 'watch.kick'),
        webhookCreate: formBool(form, 'watch.webhookCreate'),
        adminGrant: formBool(form, 'watch.adminGrant'),
      },
      whitelistUserIds: (formString(form, 'antiNuke.whitelistUserIds') ?? '').split(/[\s,]+/).filter(Boolean),
      whitelistRoleIds: formIds(form, 'antiNuke.whitelistRoleIds'),
    },
    verification: {
      enabled: formBool(form, 'verification.enabled'),
      roleId: formString(form, 'verification.roleId'),
      removeRoleIds: formIds(form, 'verification.removeRoleIds'),
      channelId: formString(form, 'verification.channelId'),
      mode: formString(form, 'verification.mode') ?? 'button',
      title: formString(form, 'verification.title') ?? undefined,
      message: formString(form, 'verification.message') ?? undefined,
    },
    accountAge: {
      enabled: formBool(form, 'accountAge.enabled'),
      minDays: num(form, 'accountAge.minDays', 7),
      action: formString(form, 'accountAge.action') ?? 'alert',
    },
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `Ungültige Eingabe bei „${issue?.path.join('.')}“: ${issue?.message}` };
  }
  const delivered = await saveModuleConfig(guildId, 'schutz', parsed.data, session.userId);
  return { ok: true, message: delivered ? 'Gespeichert – gilt ab sofort.' : 'Gespeichert – der Bot übernimmt es beim nächsten Neustart.' };
}

export async function postVerifyPanel(guildId: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const config = parseSchutzConfig((await getModuleRow(guildId, 'schutz')).config);
  if (!config.verification.channelId || (!config.verification.roleId && !config.verification.removeRoleIds.length)) {
    return { ok: false, message: 'Erst Kanal und eine Rolle zum Geben oder Entziehen wählen und speichern.' };
  }
  const sent = await sendModuleAction(guildId, 'schutz', 'post-verify-panel', session.userId);
  return sent ? { ok: true, message: 'Panel wird gesendet – schau in den Kanal.' } : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}

export async function endRaid(guildId: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const sent = await sendModuleAction(guildId, 'schutz', 'end-raid', session.userId);
  revalidatePath(`/g/${guildId}/schutz`);
  return sent ? { ok: true, message: 'Raid-Modus wird beendet.' } : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}

/** Notfall-Knopf: Server sperren (Langsam-Modus überall + Einladungen pausieren) – 0.82.0 */
export async function startLock(guildId: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const sent = await sendModuleAction(guildId, 'schutz', 'lockdown-on', session.userId);
  revalidatePath(`/g/${guildId}/schutz`);
  return sent
    ? { ok: true, message: 'Server wird gesperrt – Langsam-Modus kommt in allen Kanälen. Seite in ein paar Sekunden neu laden.' }
    : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}

export async function endLock(guildId: string): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins.' };
  const sent = await sendModuleAction(guildId, 'schutz', 'lockdown-off', session.userId);
  revalidatePath(`/g/${guildId}/schutz`);
  return sent ? { ok: true, message: 'Sperre wird aufgehoben – der Langsam-Modus wird wie vorher eingestellt.' } : { ok: false, message: 'Der Bot ist gerade nicht erreichbar.' };
}

/** „Nur lesen“ für einen Kanal an/aus (Rechte-Check, Issue #5) */
export async function toggleChannelReadOnly(guildId: string, channelId: string, on: boolean): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Rechte ändern.' };
  if (!/^\d{15,22}$/.test(channelId)) return { ok: false, message: 'Ungültiger Kanal.' };
  try {
    await setChannelReadOnly(guildId, channelId, on, session.username);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Discord nicht erreichbar.' };
  }
  revalidatePath(`/g/${guildId}/schutz`);
  return { ok: true, message: on ? 'Nur lesen: Mitglieder können hier nicht mehr schreiben.' : 'Mitglieder können hier wieder schreiben.' };
}
