# 91 – Streamer-Modus, Baustein S4: Chat-Moderation

**Wunsch Philip (06.12.2026):** Streamer-Modus nach Vorbild von BotRix. Plan: [streamer-modus.md](../streamer-modus.md). S4 bringt die Chat-Moderation für Twitch und Kick.

![Chat-Moderation](img/91-streamer-moderation.png)

## So geht es
Dashboard → 🎮 Streamer-Modus → Reiter **Moderation**.

- **Voraussetzung:** Der Bot-Account muss in deinem Kanal Mod sein (Twitch: `/mod NameDesBots` im Chat; Kick: Creator-Dashboard → Moderatoren). Sonst steht im Verlauf „Der Bot-Account ist in deinem Kanal kein Mod.“
- **Allgemein:** Moderation an/aus, wer nicht geprüft wird (Standard: VIPs und Mods; Mods und du sind immer ausgenommen), „Erst verwarnen“, Hinweistext mit `{user}` und `{reason}` (leer = still), Dauer für `!permit`.
- **Filter** (jeder mit eigener Strafe: Nachricht löschen, Timeout mit Dauer, Bannen):
  - **Verbotene Wörter:** ganze Wörter, `*` für beliebige Buchstaben (`idiot*` trifft „Idioten“, aber nicht „Kidioten“). Standard-Strafe Timeout.
  - **Links:** erkennt Adressen mit und ohne `https://` (z. B. `discord.gg/abc`, aber nicht „z.B.“). Erlaubte Seiten gelten mit Unterseiten (`twitch.tv` erlaubt auch `clips.twitch.tv`). Mods schreiben `!permit Name`, dann darf die Person für 60 Sek. einen Link schicken.
  - **GROSSBUCHSTABEN** (ab Länge und Anteil), **Sonderzeichen** (Emojis zählen nicht), **Wiederholungen** (gleiches Zeichen oder Wort zu oft), **Lange Nachrichten**.
- **Erst verwarnen:** Der erste Verstoß einer Person innerhalb von 10 Minuten löscht nur die Nachricht und schreibt den Hinweis. Erst beim nächsten Mal gibt es Timeout oder Bann.
- **Letzte Eingriffe:** die letzten 50 Fälle der vergangenen 7 Tage, mit Fehlern (z. B. Bot nicht Mod).

## Technik
- Einstellungen in `streamModerationSchema` (`packages/shared/src/config/streamer.ts`); Domains werden bereinigt (`https://www.Discord.gg/abc` → `discord.gg`), Unsinn wird abgelehnt.
- Logik ohne Netzwerk in `apps/bot/src/modules/streamer/moderation.ts` (`checkChatMessage`, `decideAction`, `warnText`), läuft vor den Befehlen.
- Twitch: `DELETE /helix/moderation/chat`, `POST /helix/moderation/bans` (Timeout mit `duration`). Kick: `DELETE /public/v1/chat/{id}`, `POST /public/v1/moderation/bans` (Timeout in Minuten, aufgerundet).
- Verlauf in Redis (`moin:streamer:modlog:<server>`, 50 Einträge, 7 Tage).

## Grenzen
- Nicht mit echten Twitch-/Kick-Konten getestet, sondern gegen nachgebaute Schnittstellen.
- Kick kennt Timeouts nur in ganzen Minuten: 30 Sek. werden zu 1 Minute.
- Den Endpunkt zum Löschen einzelner Kick-Nachrichten habe ich nach der Doku gebaut; falls Kick ihn anders nennt, bitte Bescheid geben.

## Tests
- **Unit:** 598 (shared 243, bot 346, db 9), neu u. a. Linkerkennung, `!permit`, Ausnahmen, Wortfilter, Caps, Sonderzeichen/Emoji, Spam, Länge, Verwarnen und Strafe, Twitch- und Kick-Aufrufe.
- **Klick-Test:** 284/284: Wortliste speichern, Domain wird bereinigt, ungültige Domain abgelehnt.
- **Seiten-Durchlauf:** 49 × 2.
