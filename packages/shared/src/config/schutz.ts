import { z } from 'zod';

const snowflake = z.string().regex(/^\d{15,22}$/);

/** Was Anti-Nuke beobachtet (jeweils gezählt pro auslösender Person) */
export const NUKE_KINDS = ['channelDelete', 'roleDelete', 'ban', 'kick', 'webhookCreate', 'adminGrant'] as const;
export type NukeKind = (typeof NUKE_KINDS)[number];

export const schutzConfigSchema = z.object({
  /** Kanal für Schutz-Alarme (Raid, Nuke, verdächtige Accounts) */
  alertChannelId: snowflake.nullable().default(null),
  /** Rolle, die bei Alarmen angepingt wird (z. B. Moderatoren) */
  alertRoleId: snowflake.nullable().default(null),
  /** Sofort warnen, wenn @everyone (alle Mitglieder) gefährliche Rechte bekommt – Rechte-Check, Issue #5 */
  permWarnings: z.boolean().default(true),

  antiRaid: z
    .object({
      enabled: z.boolean().default(false),
      joins: z.number().int().min(3).max(100).default(10),
      seconds: z.number().int().min(3).max(300).default(10),
      /** pause = Einladungen pausieren; pause_kick = zusätzlich alle Neuen während des Raids kicken */
      action: z.enum(['pause', 'pause_kick']).default('pause'),
      durationMin: z.number().int().min(1).max(1440).default(15),
    })
    .prefault({}),

  /** Spam-Sperre: Nachrichten-Flut von mehreren Leuten → Langsam-Modus + Einladungen pausieren (0.82.0) */
  spamLock: z
    .object({
      enabled: z.boolean().default(false),
      /** So viele Nachrichten in einem Kanal … */
      messages: z.number().int().min(10).max(500).default(40),
      /** … in so vielen Sekunden … */
      seconds: z.number().int().min(3).max(120).default(10),
      /** … von mindestens so vielen verschiedenen Mitgliedern lösen die Sperre aus */
      minUsers: z.number().int().min(2).max(50).default(4),
      /** Langsam-Modus in Sekunden während der Sperre */
      slowmodeSeconds: z.number().int().min(2).max(21600).default(15),
      durationMin: z.number().int().min(1).max(1440).default(10),
      /** Während der Sperre auch Einladungen pausieren (keine neuen Beitritte) */
      pauseInvites: z.boolean().default(true),
    })
    .prefault({}),

  antiNuke: z
    .object({
      enabled: z.boolean().default(false),
      /** So viele gleichartige Aktionen … */
      threshold: z.number().int().min(1).max(50).default(3),
      /** … in so vielen Sekunden lösen aus */
      seconds: z.number().int().min(3).max(600).default(15),
      punishment: z.enum(['strip_roles', 'kick', 'ban']).default('strip_roles'),
      watch: z
        .object({
          channelDelete: z.boolean().default(true),
          roleDelete: z.boolean().default(true),
          ban: z.boolean().default(true),
          kick: z.boolean().default(true),
          webhookCreate: z.boolean().default(true),
          adminGrant: z.boolean().default(true),
        })
        .prefault({}),
      whitelistUserIds: z.array(snowflake).max(25).default([]),
      whitelistRoleIds: z.array(snowflake).max(25).default([]),
    })
    .prefault({}),

  verification: z
    .object({
      enabled: z.boolean().default(false),
      /** Diese Rolle bekommt man nach der Verifizierung */
      roleId: snowflake.nullable().default(null),
      /** Diese Rollen werden nach der Verifizierung entzogen (z. B. „Unverifiziert“) */
      removeRoleIds: z.array(snowflake).max(10).default([]),
      /** Kanal, in den das Panel gesendet wird */
      channelId: snowflake.nullable().default(null),
      mode: z.enum(['button', 'captcha']).default('button'),
      title: z.string().min(1).max(100).default('Willkommen! 👋'),
      message: z
        .string()
        .min(1)
        .max(1500)
        .default('Bitte bestätige kurz, dass du ein Mensch bist – danach siehst du alle Kanäle.'),
    })
    .prefault({}),

  accountAge: z
    .object({
      enabled: z.boolean().default(false),
      minDays: z.number().int().min(1).max(365).default(7),
      action: z.enum(['alert', 'timeout', 'kick']).default('alert'),
    })
    .prefault({}),
});

export type SchutzConfig = z.infer<typeof schutzConfigSchema>;

export function parseSchutzConfig(raw: unknown): SchutzConfig {
  const result = schutzConfigSchema.safeParse(raw ?? {});
  return result.success ? result.data : schutzConfigSchema.parse({});
}

/** Redis-Schlüssel für einen laufenden Raid-Modus (Wert: Ende als ISO-Zeit) */
export function raidKey(guildId: string): string {
  return `moin:raid:${guildId}`;
}

/** Redis-Schlüssel für eine laufende Spam-Sperre (Wert: Ende als ISO-Zeit) */
export function lockKey(guildId: string): string {
  return `moin:schutz:lock-until:${guildId}`;
}

/** Langsam-Modus-Werte, die Discord im Menü anbietet (Sekunden) */
export const SLOWMODE_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600] as const;

/**
 * Stufen für Spammer (0.82.0): wie oft jemand in der letzten Stunde schon aufgefallen ist
 * → was passiert. 1. Mal Verwarnung, 2. Mal Timeout, 3. Mal 6× so lang, danach 24× (max. 28 Tage).
 */
export function spamEscalation(offenses: number, baseMin: number): { type: 'WARN' | 'TIMEOUT'; minutes: number; step: number } {
  const step = Math.max(1, Math.floor(offenses));
  if (step <= 1) return { type: 'WARN', minutes: 0, step: 1 };
  const factor = step === 2 ? 1 : step === 3 ? 6 : 24;
  return { type: 'TIMEOUT', minutes: Math.min(40_320, Math.max(1, baseMin) * factor), step: Math.min(step, 4) };
}
