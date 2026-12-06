-- Idempotent (IF NOT EXISTS)
-- Streamer-Modus: Zähler und Zitate
CREATE TABLE IF NOT EXISTS "StreamCounter" (
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StreamCounter_pkey" PRIMARY KEY ("guildId","name")
);
CREATE TABLE IF NOT EXISTS "StreamQuote" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "addedBy" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StreamQuote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "StreamQuote_guildId_number_key" ON "StreamQuote"("guildId", "number");
