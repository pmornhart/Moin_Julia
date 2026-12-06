# 90 – Streamer-Modus, Baustein S3: Befehle, Timer, Platzhalter

**Wunsch Philip (06.12.2026):** Streamer-Modus nach Vorbild von BotRix. Plan: [streamer-modus.md](../streamer-modus.md). S3 bringt das Herzstück jedes Chat-Bots: eigene Befehle, Timer, Platzhalter, Zitate und Zähler.

![Eigene Befehle](img/90-streamer-befehle.png)

## So geht es
Dashboard → 🎮 Streamer-Modus. Neue Reiter: **Befehle**, **Timer**, **Zitate & Zähler**.

- **Befehle:** Name (ohne `!`), weitere Namen (z. B. `dc` für `!discord`), Antwort, **Wer darf** (Alle, Subs, VIPs, Mods, nur Streamer), **Wo** (Twitch + Kick, nur Twitch, nur Kick), Pause für alle und Pause pro Person in Sekunden. Mods und der Streamer sind von Pausen ausgenommen. Bis zu 300 Befehle, mit Suche.
- **Platzhalter** (aufklappbare Hilfe über der Liste):
  `{user}` Name, `{touser}` erstes Wort oder Name, `{args}` alles nach dem Befehl, `{1}`–`{9}` einzelne Wörter, `{channel}`, `{platform}`, `{title}`, `{game}`, `{viewers}`, `{uptime}` (Stream-Infos von Twitch/Kick, 60 s zwischengespeichert), `{random:1-100}`, `{pick:a|b|c}`, `{count:name}` (zählt hoch), `{getcount:name}` (liest nur), `{time}`, `{date}`. Unbekannte Platzhalter bleiben stehen.
- **Timer:** Name, 1–10 Nachrichten (eine pro Zeile, werden der Reihe nach gesendet), Abstand in Minuten, Mindestanzahl Chat-Nachrichten dazwischen (damit der Bot nicht in einen leeren Chat schreibt), „nur wenn live“, Plattform.
- **Eingebaut** (einzeln abschaltbar unter Verbindung):
  - `!ping`, `!befehle` / `!commands` (Liste der Befehle, die die Person nutzen darf)
  - `!quote` / `!zitat [Nr.]`, `!addquote Text`, `!delquote Nr.` (Mods)
  - `!addcom !name Antwort`, `!editcom !name Antwort`, `!delcom !name` (Mods) – Änderungen landen sofort im Dashboard.
- **Zitate & Zähler:** Zitate ansehen und löschen; Zähler ansehen, Wert setzen oder löschen.

## Technik
- Konfiguration in `streamerConfigSchema` (`packages/shared/src/config/streamer.ts`) mit `streamCommandSchema`, `streamTimerSchema`, `fillStreamPlaceholders` (Ersetzungen nacheinander, Stream-Abfrage höchstens einmal je Antwort).
- Neue Tabellen `StreamCounter` und `StreamQuote` (Migration `20261206210000_stream_counters_quotes`).
- Bot: `apps/bot/src/modules/streamer/commands.ts` (Befehle, Rechte, Pausen, `timerDue`), Timer-Schleife alle 30 s im `StreamerRuntime`; Stream-Infos über Helix `streams`/`channels` bzw. Kick `channels`.
- Dashboard: Seiten `streamer/befehle`, `streamer/timer`, `streamer/zitate`, Komponente `StreamerEditors`. Speichern der Verbindungsseite lässt Befehle und Timer jetzt in Ruhe (vorher hätte es sie überschrieben). Eingebaute Namen und doppelte Namen werden abgelehnt.

## Grenzen
- Wie S2 nicht mit echten Twitch-/Kick-Konten getestet, sondern gegen nachgebaute Schnittstellen.
- Timer zählen ab Bot-Start: Der erste Durchlauf sendet nichts, sondern startet nur die Uhr.

## Tests
- **Unit:** 585 (shared 242, bot 334, db 9) – neu u. a. Platzhalter, Rechte, Pausen, `!addcom`/`!editcom`/`!delcom`, Zitate, Timer-Fälligkeit.
- **Klick-Test:** 281/281 – Befehl mit Alias speichern (Präfix wird entfernt), bleibt nach Speichern der Verbindungsseite erhalten, eingebaute Namen abgelehnt, Timer mit zwei Nachrichten, Reiter zählt die Befehle.
- **Seiten-Durchlauf:** 48 × 2 (Desktop + Handy), keine Probleme, axe ohne ernste Funde.
