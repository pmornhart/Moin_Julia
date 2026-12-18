'use server';

import { isAutoChannelKey } from '@moin/shared';
import { requireGuildAccess } from '@/lib/access';
import { createAutoChannel } from '@/lib/auto-channel';

export interface AutoChannelActionResult {
  ok: boolean;
  message: string;
  channel?: { id: string; name: string };
}

/** „✨ Erstellen“ neben einer Kanal-Auswahl (0.83.0) */
export async function createChannelFromPreset(guildId: string, key: string): Promise<AutoChannelActionResult> {
  const { session, canEdit } = await requireGuildAccess(guildId);
  if (!canEdit) return { ok: false, message: 'Nur Owner und Admins dürfen Kanäle anlegen.' };
  if (!isAutoChannelKey(key)) return { ok: false, message: 'Unbekannte Kanal-Vorlage.' };
  try {
    const result = await createAutoChannel(guildId, key, session.username);
    return {
      ok: true,
      channel: { id: result.id, name: result.name },
      message: result.reused
        ? `#${result.name} gab es schon – eingetragen und gespeichert.`
        : `#${result.name} erstellt${result.category ? ` im Ordner „${result.category}“` : ''} – eingetragen und gespeichert.`,
    };
  } catch (error) {
    const text = error instanceof Error ? error.message : 'Discord nicht erreichbar.';
    return { ok: false, message: /Recht/.test(text) ? 'Dem Bot fehlt das Recht „Kanäle verwalten“.' : text };
  }
}
