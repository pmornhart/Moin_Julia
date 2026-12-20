'use server';

import { LOG_CATEGORIES, LOG_EVENTS, loggingConfigSchema } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { formBool, formIds, formString, saveModuleConfig } from '@/lib/modules';
import type { ActionResult } from '../actions';

export async function saveLoggingSettings(guildId: string, form: FormData): Promise<ActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Einstellungen ändern.' };

  const parsed = loggingConfigSchema.safeParse({
    defaultChannelId: formString(form, 'defaultChannelId'),
    categories: Object.fromEntries(
      LOG_CATEGORIES.map((c) => [
        c,
        {
          enabled: formBool(form, `cat.${c}.enabled`),
          channelId: formString(form, `cat.${c}.channelId`),
          // Einzelne Ereignisse (0.85.0): nur die ausgeschalteten merken
          events: Object.fromEntries(Object.keys(LOG_EVENTS[c]).filter((e) => !formBool(form, `cat.${c}.ev.${e}`)).map((e) => [e, false])),
        },
      ]),
    ),
    ignoredChannelIds: formIds(form, 'ignoredChannelIds'),
    ignoreBots: formBool(form, 'ignoreBots'),
    ignoredRoleIds: formIds(form, 'ignoredRoleIds'),
    // Nutzer-IDs aus dem Textfeld (mit Komma, Leerzeichen oder Zeilen getrennt; auch <@123> geht)
    ignoredUserIds: [...new Set((formString(form, 'ignoredUserIds') ?? '').match(/\d{15,22}/g) ?? [])],
  });
  if (!parsed.success) return { ok: false, message: 'Ungültige Eingabe – bitte Seite neu laden und nochmal versuchen.' };

  const delivered = await saveModuleConfig(guildId, 'logging', parsed.data, session.userId);
  return { ok: true, message: delivered ? 'Gespeichert – gilt ab sofort.' : 'Gespeichert – der Bot übernimmt es beim nächsten Neustart.' };
}
