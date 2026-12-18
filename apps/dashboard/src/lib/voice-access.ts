import 'server-only';
import { VOICE_ACCESS_CHANNEL_TYPES, basePermissions, missingGuildVoicePerms, permLabels, planVoiceAccess, type PermOverwrite } from '@moin/shared';
import { DEMO_GUILD_ID } from './demo';
import { botApi, botRest } from './discord';
import { cacheDel } from './redis';

/**
 * Zugang des Bots zu allen Sprachkanälen prüfen und reparieren (0.80.0).
 * Setzt pro Kanal eine Ausnahme NUR für den Bot (Mitglied-Ausnahme) – Rechte anderer bleiben unberührt.
 */
export interface VoiceAccessRow {
  id: string;
  name: string;
  status: 'ok' | 'fixed' | 'blocked' | 'error';
  detail?: string;
}

export interface VoiceAccessReport {
  rows: VoiceAccessRow[];
  /** Rechte, die dem Bot server-weit fehlen (Namen) */
  missingGuild: string[];
}

interface RawChannel { id: string; name: string; type: number; permission_overwrites?: PermOverwrite[] }

let botId: string | null = null;

async function botContext(guildId: string) {
  botId ??= (await botApi<{ id: string }>('/users/@me')).id;
  const [roles, member, channels] = await Promise.all([
    botApi<{ id: string; permissions: string }[]>(`/guilds/${guildId}/roles`),
    botApi<{ roles: string[] }>(`/guilds/${guildId}/members/${botId}`),
    botApi<RawChannel[]>(`/guilds/${guildId}/channels`),
  ]);
  const base = basePermissions(guildId, roles, member.roles);
  return { botId, base, botRoles: member.roles, voice: channels.filter((c) => (VOICE_ACCESS_CHANNEL_TYPES as readonly number[]).includes(c.type)) };
}

const DEMO: VoiceAccessReport = {
  rows: [
    { id: '100000000000000020', name: '🔊 Gaming', status: 'ok' },
    { id: '100000000000000021', name: '🔊 Chillen', status: 'fixed', detail: 'Sprechen, Nachrichten senden (Sprach-Chat)' },
    { id: '100000000000000022', name: '🔒 Team-Talk', status: 'blocked', detail: 'Kanal ist für den Bot versteckt – in Discord die Bot-Rolle im Kanal erlauben (oder Administrator geben).' },
  ],
  missingGuild: [],
};

/** fix = false: nur prüfen */
export async function runVoiceAccess(guildId: string, fix: boolean): Promise<VoiceAccessReport> {
  if (guildId === DEMO_GUILD_ID) return fix ? DEMO : { ...DEMO, rows: DEMO.rows.map((r) => (r.status === 'fixed' ? { ...r, status: 'blocked' as const, detail: `fehlt: ${r.detail}` } : r)) };
  const ctx = await botContext(guildId);
  const rows: VoiceAccessRow[] = [];
  for (const c of ctx.voice) {
    const plan = planVoiceAccess(guildId, ctx.base, ctx.botId, ctx.botRoles, c.permission_overwrites ?? []);
    if (plan.status === 'ok') {
      rows.push({ id: c.id, name: c.name, status: 'ok' });
      continue;
    }
    if (plan.status === 'blocked' || !fix) {
      rows.push({ id: c.id, name: c.name, status: 'blocked', detail: plan.reason ?? `fehlt: ${permLabels(plan.missing).join(', ')}` });
      continue;
    }
    try {
      await botRest('PUT', `/channels/${c.id}/permissions/${ctx.botId}`, { type: 1, allow: plan.overwrite!.allow, deny: plan.overwrite!.deny }, 'Julia: Zugang zum Sprachkanal (Dashboard)');
      const rest = plan.notGrantable ? ` – noch offen: ${permLabels(plan.notGrantable).join(', ')}` : '';
      rows.push({ id: c.id, name: c.name, status: 'fixed', detail: permLabels(plan.missing & ~plan.notGrantable).join(', ') + rest });
    } catch (e) {
      rows.push({ id: c.id, name: c.name, status: 'error', detail: e instanceof Error ? e.message : 'Fehler' });
    }
  }
  if (fix) await cacheDel(`moin:dash:channels:${guildId}`).catch(() => undefined);
  return { rows, missingGuild: permLabels(missingGuildVoicePerms(ctx.base)) };
}
