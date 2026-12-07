import { createPublicKey, verify } from 'node:crypto';
import type { PrismaClient } from './generated/prisma/client.js';
import { decryptSecret, encryptSecret } from './settings.js';

/**
 * Streamer-Modus: verbundene Twitch-/Kick-Accounts. Tokens liegen verschlüsselt in der Datenbank;
 * entschlüsselt werden sie nur im Bot bzw. beim Verbinden im Dashboard – nie an den Browser.
 */
/** „spotify“ (S7): das Spotify-Konto des Streamers, Rolle immer „broadcaster“ */
export type StreamPlatform = 'twitch' | 'kick' | 'spotify';
export type StreamRole = 'bot' | 'broadcaster';

export interface StreamTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export interface StreamAccountData extends StreamTokens {
  guildId: string;
  platform: StreamPlatform;
  role: StreamRole;
  platformUserId: string;
  login: string;
  displayName: string;
}

export async function saveStreamAccount(prisma: PrismaClient, data: StreamAccountData, connectedBy?: string): Promise<void> {
  const row = {
    platformUserId: data.platformUserId,
    login: data.login,
    displayName: data.displayName,
    accessToken: encryptSecret(data.accessToken),
    refreshToken: data.refreshToken ? encryptSecret(data.refreshToken) : null,
    expiresAt: data.expiresAt,
    scopes: data.scopes,
    connectedBy: connectedBy ?? null,
  };
  await prisma.streamAccount.upsert({
    where: { guildId_platform_role: { guildId: data.guildId, platform: data.platform, role: data.role } },
    create: { guildId: data.guildId, platform: data.platform, role: data.role, ...row },
    update: row,
  });
}

/** Nur die Tokens nach einem Refresh aktualisieren */
export async function updateStreamTokens(prisma: PrismaClient, id: string, tokens: StreamTokens): Promise<void> {
  await prisma.streamAccount.update({
    where: { id },
    data: {
      accessToken: encryptSecret(tokens.accessToken),
      refreshToken: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null,
      expiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
    },
  });
}

export interface LoadedStreamAccount extends StreamAccountData {
  id: string;
}

/** Alle Accounts eines Servers (oder aller Server), Tokens entschlüsselt. Nicht entschlüsselbare fallen weg. */
export async function loadStreamAccounts(prisma: PrismaClient, guildId?: string): Promise<LoadedStreamAccount[]> {
  const rows = await prisma.streamAccount.findMany({ where: guildId ? { guildId } : {} });
  return rows.flatMap((r) => {
    try {
      return [
        {
          id: r.id,
          guildId: r.guildId,
          platform: r.platform as StreamPlatform,
          role: r.role as StreamRole,
          platformUserId: r.platformUserId,
          login: r.login,
          displayName: r.displayName,
          accessToken: decryptSecret(r.accessToken),
          refreshToken: r.refreshToken ? decryptSecret(r.refreshToken) : null,
          expiresAt: r.expiresAt,
          scopes: r.scopes,
        },
      ];
    } catch {
      return [];
    }
  });
}

/** Kick-Webhook: RSA-SHA256-Signatur über „<Message-Id>.<Timestamp>.<Body>“ prüfen (docs.kick.com → Webhook Security) */
export function verifyKickSignature(pem: string, messageId: string, timestamp: string, body: string, signatureB64: string): boolean {
  try {
    return verify('RSA-SHA256', Buffer.from(`${messageId}.${timestamp}.${body}`), createPublicKey(pem), Buffer.from(signatureB64, 'base64'));
  } catch {
    return false;
  }
}
