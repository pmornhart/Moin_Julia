import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from './generated/prisma/client.js';

/**
 * Instanz-Einstellungen: zuerst aus der Datenbank (Einrichtungs-Assistent), sonst aus der .env.
 * So funktionieren sowohl die Einrichtung über die Webseite als auch klassische .env-Installationen.
 */
export const SETTINGS = {
  discordToken: { env: 'DISCORD_TOKEN', secret: true },
  discordClientId: { env: 'DISCORD_CLIENT_ID', secret: false },
  discordClientSecret: { env: 'DISCORD_CLIENT_SECRET', secret: true },
  dashboardUrl: { env: 'DASHBOARD_URL', secret: false },
  anthropicApiKey: { env: 'ANTHROPIC_API_KEY', secret: true },
  /** Ollama (lokale KI ohne Schlüssel), z. B. http://192.168.1.20:11434 */
  ollamaUrl: { env: 'OLLAMA_URL', secret: false },
  ollamaModel: { env: 'OLLAMA_MODEL', secret: false },
  /** Eigene Ollama-Endpunkte (JSON, siehe ollamaEndpointSchema) – verschlüsselt, weil API-Schlüssel drin stehen können */
  ollamaEndpoints: { env: 'OLLAMA_ENDPOINTS', secret: true },
  twitchClientId: { env: 'TWITCH_CLIENT_ID', secret: false },
  twitchClientSecret: { env: 'TWITCH_CLIENT_SECRET', secret: true },
  kickClientId: { env: 'KICK_CLIENT_ID', secret: false },
  kickClientSecret: { env: 'KICK_CLIENT_SECRET', secret: true },
  spotifyClientId: { env: 'SPOTIFY_CLIENT_ID', secret: false },
  spotifyClientSecret: { env: 'SPOTIFY_CLIENT_SECRET', secret: true },
  youtubeApiKey: { env: 'YOUTUBE_API_KEY', secret: true },
  /** Discord-User-ID der Person, die die Einrichtung abgeschlossen hat (darf /system öffnen) */
  instanceOwnerId: { env: 'INSTANCE_OWNER_ID', secret: false },
  /** Status + Aktivität des Bots als JSON (System → Bot-Profil), siehe presenceSchema */
  botPresence: { env: 'BOT_PRESENCE', secret: false },
  /** Musik: YouTube/SoundCloud über yt-dlp erlauben ('true') – auf eigenes Risiko des Instanz-Admins (Nutzungsbedingungen) */
  musicYoutube: { env: 'MUSIC_YOUTUBE', secret: false },
  /** Julias Herrscher (JSON, nur der Instanz-Admin ändert das) */
  juliaRoyal: { env: 'JULIA_ROYAL', secret: false },
  /** Früher: Generalschlüssel des Instanz-Admins – seit 0.69.0 ohne Wirkung (Issue #13), bleibt nur für alte Datenbanken */
  masterAccess: { env: 'MASTER_ACCESS', secret: false },
  /** Wartungsmodus als JSON ({ on, message, since }) – System → Wartung */
  maintenance: { env: 'MAINTENANCE', secret: false },
  /** Adresse des Piper-Sprachdienstes für „Julia spricht“ (leer = http://tts:5000 aus dem Docker-Profil „tts“) */
  ttsUrl: { env: 'TTS_URL', secret: false },
  sttUrl: { env: 'STT_URL', secret: false },
  /** API-Kostenlimit der Instanz in Euro pro Monat (leer = kein Limit), System → API-Limit */
  apiLimitEur: { env: 'API_LIMIT_EUR', secret: false },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type AppSettings = Record<SettingKey, string | null>;

function encryptionKey(): Buffer {
  const material = process.env.SECRETS_KEY || process.env.POSTGRES_PASSWORD || process.env.DATABASE_URL;
  if (!material) throw new Error('SECRETS_KEY (oder POSTGRES_PASSWORD) fehlt – Geheimnisse können nicht verschlüsselt werden.');
  return createHash('sha256').update(`moin-julia:${material}`).digest();
}

/** AES-256-GCM: „v1:<iv>:<tag>:<daten>“ (Base64) */
export function encryptSecret(plain: string, key = encryptionKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

/**
 * Ältere Schlüssel (Bug-Hunting Runde 3): Ohne SECRETS_KEY wurde aus POSTGRES_PASSWORD bzw. DATABASE_URL abgeleitet.
 * Ergänzt `update` später einen SECRETS_KEY, wären sonst alle gespeicherten Geheimnisse unlesbar.
 */
function legacyKeys(): Buffer[] {
  return [process.env.POSTGRES_PASSWORD, process.env.DATABASE_URL]
    .filter((m): m is string => !!m && m !== process.env.SECRETS_KEY)
    .map((m) => createHash('sha256').update(`moin-julia:${m}`).digest());
}

export function decryptSecret(stored: string, key?: Buffer): string {
  if (key) return decryptWith(stored, key);
  try {
    return decryptWith(stored, encryptionKey());
  } catch (error) {
    for (const legacy of legacyKeys()) {
      try {
        return decryptWith(stored, legacy);
      } catch {
        // nächster Schlüssel
      }
    }
    throw error;
  }
}

function decryptWith(stored: string, key: Buffer): string {
  const [version, iv, tag, data] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unbekanntes Format eines gespeicherten Geheimnisses.');
  // Tag-Länge fest auf 16 Byte – sonst würde ein gekürzter Tag akzeptiert (leichter zu fälschen)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

/**
 * Merker „im Dashboard ausdrücklich ausgeschaltet“. Ohne ihn käme nach dem Entfernen sofort wieder der Wert
 * aus der .env zum Vorschein – „Entfernen“ hätte dann scheinbar nichts getan.
 */
export const SETTING_OFF = '__aus__';

/** DB-Wert vor .env; der Aus-Merker schaltet auch die .env ab. */
export function resolveSetting(dbValue: string | null, envValue: string | undefined): string | null {
  if (dbValue === SETTING_OFF) return null;
  return dbValue || envValue || null;
}

/** Alle Einstellungen (DB vor .env). Nicht entschlüsselbare Werte gelten als nicht gesetzt. */
export async function loadSettings(prisma: PrismaClient): Promise<AppSettings> {
  const rows = await prisma.appSetting.findMany();
  const fromDb = new Map(rows.map((r) => [r.key, r]));
  const result = {} as AppSettings;
  for (const [key, def] of Object.entries(SETTINGS) as [SettingKey, (typeof SETTINGS)[SettingKey]][]) {
    const row = fromDb.get(key);
    let value: string | null = null;
    if (row) {
      try {
        value = row.secret ? decryptSecret(row.value) : row.value;
      } catch {
        value = null;
      }
    }
    result[key] = resolveSetting(value, process.env[def.env]);
  }
  return result;
}

/** Speichert Einstellungen. `null` oder leerer Text löscht den DB-Wert (dann gilt wieder die .env). */
export async function saveSettings(prisma: PrismaClient, values: Partial<AppSettings>): Promise<void> {
  const operations = [];
  for (const [key, value] of Object.entries(values) as [SettingKey, string | null | undefined][]) {
    if (value === undefined) continue;
    const secret = SETTINGS[key].secret;
    if (value === null || value.trim() === '') {
      operations.push(prisma.appSetting.deleteMany({ where: { key } }));
    } else {
      const stored = secret ? encryptSecret(value.trim()) : value.trim();
      operations.push(prisma.appSetting.upsert({ where: { key }, create: { key, value: stored, secret }, update: { value: stored, secret } }));
    }
  }
  await prisma.$transaction(operations);
}

/**
 * Einstellungen im Dashboard entfernen. Steht derselbe Wert auch in der .env, wird ein Aus-Merker gespeichert,
 * damit er wirklich weg ist. Neu speichern über saveSettings überschreibt den Merker wieder.
 */
export async function clearSettings(prisma: PrismaClient, keys: SettingKey[]): Promise<void> {
  await prisma.$transaction(
    keys.map((key) => {
      const def = SETTINGS[key];
      if (!process.env[def.env]) return prisma.appSetting.deleteMany({ where: { key } });
      const stored = def.secret ? encryptSecret(SETTING_OFF) : SETTING_OFF;
      return prisma.appSetting.upsert({ where: { key }, create: { key, value: stored, secret: def.secret }, update: { value: stored, secret: def.secret } });
    }),
  );
}

/** Ist der Bot startklar? (Discord-Token, Application-ID und Client-Secret vorhanden) */
export function isSetupComplete(s: AppSettings): boolean {
  return Boolean(s.discordToken && s.discordClientId && s.discordClientSecret);
}

/** Für Anzeigen: „••••••abcd“ */
export function maskSecret(value: string | null): string | null {
  if (!value) return null;
  return `••••••${value.slice(-4)}`;
}
