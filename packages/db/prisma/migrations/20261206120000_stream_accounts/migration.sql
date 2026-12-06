-- Idempotent (IF NOT EXISTS)
-- Streamer-Modus: verbundene Twitch-/Kick-Accounts (Bot und Streamer) pro Server
CREATE TABLE IF NOT EXISTS "StreamAccount" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "platformUserId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT,
    "expiresAt" TIMESTAMP(3),
    "scopes" TEXT[],
    "connectedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StreamAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StreamAccount_guildId_platform_role_key" ON "StreamAccount"("guildId", "platform", "role");
CREATE INDEX IF NOT EXISTS "StreamAccount_platform_platformUserId_idx" ON "StreamAccount"("platform", "platformUserId");
