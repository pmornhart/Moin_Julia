-- Chat- und Voice-Level (0.81.0): eigene XP und Level je Art.
ALTER TABLE "MemberXp" ADD COLUMN "textXp" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MemberXp" ADD COLUMN "voiceXp" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MemberXp" ADD COLUMN "textLevel" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MemberXp" ADD COLUMN "voiceLevel" INTEGER NOT NULL DEFAULT 0;

-- Bisherige XP aufteilen (Schätzung): Sprachminuten × 5 XP (Standard) zählen als Voice, der Rest als Chat.
UPDATE "MemberXp" SET "voiceXp" = LEAST("xp", "voiceMinutes" * 5), "textXp" = "xp" - LEAST("xp", "voiceMinutes" * 5);

CREATE INDEX "MemberXp_guildId_textXp_idx" ON "MemberXp"("guildId", "textXp");
CREATE INDEX "MemberXp_guildId_voiceXp_idx" ON "MemberXp"("guildId", "voiceXp");
