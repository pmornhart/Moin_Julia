-- Idempotent (IF NOT EXISTS)
-- Streamer-Modus S5: Punkte und Giveaways
CREATE TABLE IF NOT EXISTS "StreamViewer" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StreamViewer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StreamViewer_guildId_platform_userId_key" ON "StreamViewer"("guildId", "platform", "userId");
CREATE INDEX IF NOT EXISTS "StreamViewer_guildId_platform_points_idx" ON "StreamViewer"("guildId", "platform", "points");
CREATE INDEX IF NOT EXISTS "StreamViewer_guildId_platform_login_idx" ON "StreamViewer"("guildId", "platform", "login");

CREATE TABLE IF NOT EXISTS "StreamGiveaway" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "cost" INTEGER NOT NULL DEFAULT 0,
    "permission" TEXT NOT NULL DEFAULT 'everyone',
    "target" TEXT NOT NULL DEFAULT 'both',
    "open" BOOLEAN NOT NULL DEFAULT true,
    "winners" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "StreamGiveaway_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "StreamGiveaway_guildId_open_idx" ON "StreamGiveaway"("guildId", "open");

CREATE TABLE IF NOT EXISTS "StreamGiveawayEntry" (
    "giveawayId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StreamGiveawayEntry_pkey" PRIMARY KEY ("giveawayId","platform","userId")
);
DO $$ BEGIN
  ALTER TABLE "StreamGiveawayEntry" ADD CONSTRAINT "StreamGiveawayEntry_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "StreamGiveaway"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
