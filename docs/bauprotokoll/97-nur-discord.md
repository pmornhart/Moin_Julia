# 97 – Wieder nur Discord-Bot (0.79.0)

**Wunsch Philip (17.12.2026):** „Mach das ganze Streamer-Bot-Zeug weg, nur DC-Bot wieder.“ und „Es soll wieder nur ein DC-Bot sein, nicht für Twitch-Chat und so.“

## Was weg ist
- **Streamer-Modus** komplett (0.71.0–0.78.0):
  - Julia im Twitch-/Kick-Chat (Bot-Account, Verbinden)
  - Chat-Befehle, Timer, Zitate, Zähler
  - Chat-Moderation
  - Punkte, Chat-Spiele, Giveaways
  - Events im Chat
  - Spotify
  - MoinBeats-Anbindung
- **Umschalter Discord/Chatbot** in der Seitenleiste (0.74.0). Das Dashboard sieht wieder aus wie bei 0.70.4.
- Code:
  - `apps/bot/src/modules/streamer/`
  - `apps/dashboard/src/app/g/[guildId]/streamer/`
  - `apps/dashboard/src/app/api/streamer/`
  - die Streamer-Komponenten
  - `packages/shared/src/config/streamer.ts`
  - `packages/db/src/stream-accounts.ts`
- Gemeinsame Dateien (Modul-Liste, Layout, Vorlagen, Server-Geheimnisse, Einstellungen, Klick-Test) sind auf den Stand von 0.70.4 zurückgesetzt.

## Was bleibt
- Alle Discord-Module, auch **Social Media** (Live-Meldungen für Twitch, YouTube, Kick im Discord). Die Twitch-/Kick-Zugangsdaten dafür bleiben.
- Julia mit **NVIDIA (kostenlos)** (0.78.1).
- **Datenbank:** Die Tabellen des Streamer-Modus (`StreamAccount`, Zähler, Zitate, Punkte, Giveaways) bleiben erst einmal liegen, werden aber nicht mehr benutzt. So gehen beim Update keine Daten verloren, und die Migrationen bleiben gültig. Eine alte Einstellung „streamer“ wird übersprungen.

## Tests
- Typprüfung aller Pakete und Build ok; Unit 555 (shared 233, bot 315, db 7); Klick-Test 277/277.
