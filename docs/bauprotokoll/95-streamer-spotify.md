# 95 – Streamer-Modus, Baustein S7: Spotify

**Wunsch Philip (06.12.2026):** Spotify-Anbindung mit allen vier Teilen: `!song`, Song-Wünsche `!sr`, „Läuft gerade“-Overlay, Steuerung per Chat. Plan: [streamer-modus.md](../streamer-modus.md). Das Overlay kommt mit S8 (Overlays).

![Spotify](img/95-streamer-spotify.png)

## So geht es
Dashboard → 🎮 Chatbot → **Spotify**.

1. **Spotify-App anlegen** (einmalig):
   - Auf [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) → **Create app**.
   - Als Redirect URI die Adresse eintragen, die auf der Seite steht: `https://<dein-dashboard>/api/streamer/spotify/callback`.
   - „Web API“ ankreuzen.
   - Unter **User Management** dein Spotify-Konto eintragen.
   - Client-ID und Client-Secret im Dashboard eintragen.
   - Statt pro Server geht auch eine App für die ganze Instanz: `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` in der `.env`.
2. **Mit Spotify verbinden** – das Konto, auf dem die Musik im Stream läuft.
3. **Spotify an** und speichern.

| Befehl | Wer | Was |
|---|---|---|
| `!song` | alle | Titel, Künstler, Link – und wer ihn gewünscht hat |
| `!sr Titel Künstler` oder `!sr <Spotify-Link>` | einstellbar (Standard alle) | Song in die Spotify-Warteschlange |
| `!queue` | alle | die nächsten drei Songs |
| `!skip`, `!pause`, `!play`, `!volume 0–100` | einstellbar (Standard Mods) | Wiedergabe steuern |

- **Song-Wünsche** haben diese Grenzen (Mods und du sind davon ausgenommen):
  - Pause pro Person (60 Sek.),
  - Höchstlänge (10 Min.),
  - offene Wünsche pro Person (3),
  - „Explicit“ sperren,
  - Sperrliste (Spotify-Link oder Wort in Titel/Künstler),
  - auf Wunsch Kosten in Punkten. Lehnt Spotify ab, gibt es die Punkte zurück.
- Ein Song, der schon gewünscht ist, kommt nicht doppelt.
- **Ansage** (aus): Bei jedem neuen Song schreibt Julia „🎵 Jetzt läuft …“ in den Chat, nur wenn du live bist.
- **Letzte Song-Wünsche:** die letzten 50 mit Ergebnis (✅ / 🚫 mit Grund).
- **Ohne Spotify Premium** gehen nur `!song` und die Ansage. Wünsche und Steuerung erlaubt Spotify nur mit Premium. Julia sagt das dann im Chat.

## Technik
- Konto in `StreamAccount` mit `platform = 'spotify'` (Tokens verschlüsselt wie bei Twitch/Kick). Ob Premium, steht in `login` (`premium`/`free`).
- App-Zugangsdaten als Server-Geheimnis `spotifyClientId`/`spotifyClientSecret`, sonst Instanz-Einstellung.
- OAuth: Authorization Code mit PKCE, eigene Routen `/api/streamer/spotify/connect|callback`.
- Bot:
  - `spotify-api.ts`: Web API, Token-Erneuerung, Fehler als Chat-Sätze (403 = Premium, 404 = kein Gerät aktiv).
  - `spotify.ts`: reine Logik mit `SongRequestBook`, das offene Wünsche merkt.
  - Alle 30 Sekunden schaut der Bot nach dem laufenden Song, solange Wünsche offen sind oder die Ansage an ist.
- Spotify-Befehle greifen nur, wenn Spotify an ist. Sonst gehen gleichnamige eigene Befehle (z. B. ein altes `!song`) wie bisher.

## Grenzen
- Nicht mit einem echten Spotify-Konto getestet (Spotify-Antworten im Test nachgebaut).
- Spotify-Apps im Entwicklermodus erlauben nur eingetragene Konten. Für den eigenen Stream reicht das.
- Einen gewünschten Song wieder aus der Spotify-Warteschlange nehmen geht nicht; das bietet Spotify nicht an.

## Tests
- **Unit:** Link/URI erkennen, `!song` mit Wünschenden, `!sr` per Suche und Link, Pause, doppelt, zu lang, Explicit, Sperrliste, nichts gefunden, Kosten und Rückgabe bei Premium-Fehler, Grenze pro Person, Steuerung nur Mods, Lautstärke, `!queue`, Platzhalter.
- **Klick-Test:** Redirect-URI sichtbar, falsche Client-ID abgelehnt, App gespeichert (Secret nie im Browser), Verbinden im Demo-Modus gesperrt, Grenzen und Sperrliste gespeichert, eigene App entfernen.
- **Nebenbei behoben:** Nach „Eigene App entfernen“ stand die alte Client-ID noch im Feld (Felder werden jetzt neu aufgebaut).

- **Gesamt:** Unit 638 (shared 249, bot 380, db 9), Klick-Test 301/301, Seiten 53 × 2.
