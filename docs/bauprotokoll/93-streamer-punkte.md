# 93 – Streamer-Modus, Baustein S5: Punkte, Chat-Spiele, Giveaways

**Wunsch Philip (06.12.2026):** Streamer-Modus nach Vorbild von BotRix, „möglichst alle Funktionen“. Plan: [streamer-modus.md](../streamer-modus.md).

![Punkte & Spiele](img/93-streamer-punkte.png)

## So geht es
Dashboard → 🎮 Chatbot → **Punkte & Spiele** und **Giveaways**.

### Punkte
- **Punkte an**, eigener Name (z. B. „Kekse“).
- **Verdienen:** pro Chat-Nachricht (Standard 1, höchstens alle 60 Sek.) und fürs Dabeisein (Standard 10 alle 5 Min. für alle, die in den letzten 15 Min. geschrieben haben; Subs +50 %). Auf Wunsch nur, wenn du live bist.
- **Im Chat:**
  - `!points` / `!punkte` (eigener Stand), `!points Name` (Stand einer anderen Person)
  - `!top` (Top 5), `!give Name 50` (verschenken, abschaltbar)
  - `!addpoints Name 100` (nur Mods, auch mit Minus)
- **Platzhalter** `{points}` in eigenen Befehlen.
- **Bestenliste** im Dashboard (Top 50 je Plattform, Punkte direkt änderbar, „alle auf 0“). Twitch und Kick zählen getrennt, weil es verschiedene Konten sind.

### Spiele
Jedes Spiel lässt sich einzeln abschalten und hat Mindest- und Höchsteinsatz sowie eine Pause pro Person.
- `!gamble 100 | 50% | all`: Würfel 1–100, Gewinnchance einstellbar (Standard 45 %). Wer gewinnt, verdoppelt den Einsatz.
- `!slots 100`: drei Walzen 🍒🍋🍇🔔💎7️⃣. Drei gleiche zahlen das 5- bis 25-Fache, zwei gleiche das 1,5-Fache.
- `!duel Name 100`: Die andere Person hat 60 Sek. Zeit für `!accept` oder `!deny`. Der Gewinner bekommt beide Einsätze.

### Giveaways
- Im Dashboard: Titel, Stichwort (Standard `!join`), auf Wunsch Kosten in Punkten, wer mitmachen darf (Alle, Subs, …) und auf welcher Plattform. **Giveaway starten** lässt Julia es im Chat ansagen.
- Wer das Stichwort schreibt, ist dabei. Doppelt geht nicht, die Kosten gibt es dann zurück. `!giveaway` zeigt den Stand.
- **Gewinner ziehen** (mehrfach möglich, niemand gewinnt zweimal) sagt den Gewinner im Chat an. **Beenden** schließt das Giveaway. Darunter stehen die letzten zehn mit Gewinnern.

## Technik
- Neue Tabellen `StreamViewer`, `StreamGiveaway`, `StreamGiveawayEntry` (Migration `20261207090000_stream_points_giveaways`).
- Einstellungen `streamPointsSchema`, `streamGamesSchema`, `streamGiveawayInputSchema` (`packages/shared/src/config/streamer.ts`).
- Logik ohne Netzwerk: `apps/bot/src/modules/streamer/economy.ts`. Punkte abziehen geht nur, wenn genug da ist, und passiert in einem Schritt (kein Minus bei gleichzeitigen Befehlen).
- Gezogen wird im Dashboard (`crypto.randomInt`), die Ansage im Chat kommt über `giveaway:<id>:start|winner|end` vom Bot.

## Grenzen
- „Dabei“ heißt: hat in den letzten Minuten geschrieben. Stille Zuschauer sieht der Bot nicht; dafür bräuchte Twitch ein weiteres Recht (Chatter-Liste), Kick bietet das nicht an.
- Nicht mit echten Twitch-/Kick-Konten getestet.

## Tests
- **Unit:** neu u. a. Einsatz lesen, `!points`/`!top`/`!give`/`!addpoints`, Gamble gewinnen/verlieren, Slots-Auszahlung, Duell annehmen/ablehnen, Giveaway mit Kosten und doppelter Teilnahme, `{points}`.
- **Klick-Test:** Punkte umbenennen, falsche Einsatz-Grenzen abgelehnt, Giveaway starten, ziehen ohne Teilnehmer, beenden.

- **Gesamt:** Unit 609 (shared 244, bot 356, db 9), Klick-Test 291/291, Seiten 51 × 2.
