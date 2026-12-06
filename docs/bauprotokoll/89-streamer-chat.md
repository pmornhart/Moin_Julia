# 89 – Streamer-Modus, Baustein S2: Julia im Twitch- und Kick-Chat

**Wunsch Philip (06.12.2026):** Julia bekommt einen Streamer-Modus für Twitch und Kick nach Vorbild von BotRix, mit BotRix-Import, Spotify und Overlays. Plan und Antworten: [streamer-modus.md](../streamer-modus.md). Dies ist der erste Baustein (S2): die Verbindung.

![Streamer-Modus](img/89-streamer.png)

## So geht es
- **Dashboard → Community → 🎮 Streamer-Modus.** Pro Plattform zwei Verbindungen:
  - **Bot-Account:** der Account, mit dem Julia schreibt, z. B. „MoinJulia“. Ihn legst du bei Twitch bzw. Kick selbst an. Beim Verbinden meldest du dich mit ihm an; ein privates Fenster hilft, wenn du sonst mit deinem eigenen Account angemeldet bist.
  - **Dein Kanal:** dein Streamer-Account. Damit darf der Bot in deinem Chat schreiben, und er sieht später Follows, Subs und Co.
- **Einmalig in den Apps eintragen** (die Twitch-/Kick-App aus Social Media → Verbindungen wird mitbenutzt):
  - **Twitch:** in der Entwicklerkonsole die weitere Redirect-URL `https://<deine-adresse>/api/streamer/callback`.
  - **Kick:** Redirect URL `https://<deine-adresse>/api/streamer/callback`, dazu Webhooks an mit `https://<deine-adresse>/api/streamer/kick`. Kick schickt den Chat an diese Adresse, sie muss also aus dem Internet erreichbar sein (bei dir moinjulia.morncloud.de).
- **Testen:** Sind beide verbunden, schickt „Test-Nachricht senden“ ein „👋 Julia ist da!“ in den Chat. Im Chat antwortet `!ping` mit „🏓 Pong, @Name!“.
- **Einstellungen:** Präfix (Standard `!`), Twitch/Kick einzeln an oder aus, `!ping` an oder aus.
- Der Zustand steht oben in jeder Karte: „im Chat“, „verbindet …“, „Bot-Account fehlt“, „Kanal fehlt“ oder „Fehler“ mit Grund. Dazu die Uhrzeit der letzten Chat-Nachricht.

## Technik
- **Twitch:** EventSub über WebSocket (`channel.chat.message`, braucht keine öffentliche Adresse) mit dem Token des Bot-Accounts. Senden über `POST /helix/chat/messages`. Keepalive wird überwacht, `session_reconnect` wird befolgt, bei Abbruch wird mit wachsender Pause neu verbunden.
- **Kick:** Offizielle Public API. Senden über `POST /public/v1/chat` als Bot-Account. Empfangen per Webhook: Das Dashboard prüft die Signatur (RSA-SHA256 über „ID.Zeit.Inhalt“, Schlüssel von `/public/v1/public-key`). Es lehnt Zustellungen ab, die älter als 10 Minuten sind, sortiert doppelte aus und gibt sie per Redis an den Bot. Der Bot legt fehlende Webhook-Abos mit dem Token des Streamers selbst an.
- **Anmeldung:** OAuth (Kick mit PKCE). Der Vorgang liegt 10 Minuten in Redis und gehört zum Dashboard-Login, der ihn gestartet hat. Tokens liegen verschlüsselt in der neuen Tabelle `StreamAccount` (Migration `20261206120000_stream_accounts`) und werden vor Ablauf bzw. nach 401 erneuert. Beim Trennen wird das Token bei Twitch/Kick zurückgezogen.
- **Dateien:** `packages/shared/src/config/streamer.ts`, `packages/db/src/stream-accounts.ts`, `apps/bot/src/modules/streamer/*`, `apps/dashboard/src/lib/streamer.ts`, `apps/dashboard/src/app/api/streamer/*`, `StreamerPanel`.

## Grenzen
- Nicht live getestet: Es gibt hier keine echten Twitch-/Kick-Accounts. Geprüft ist alles mit nachgebauten Antworten der Schnittstellen nach der offiziellen Doku.
- Twitch erlaubt je Bot-Token höchstens 3 WebSocket-Verbindungen. Ein Bot-Account reicht also für bis zu 3 Server.
- Kick: Wo genau die Webhook-URL in den App-Einstellungen steht, war in der Doku nicht zu finden. Falls das Feld anders heißt, bitte Bescheid geben.

## Tests
- **Unit:** shared 237 (+4), bot 328 (+13: Nachrichten-Umwandlung, `!ping`, Token-Erneuerung nach 401, Senden Twitch/Kick, Kick-Abos, WebSocket mit Willkommen/Reconnect/Keepalive/Fehler), db 9 (+2: Kick-Signatur).
- **Klick-Test 277/277**, **Sweep 45 × 2** (neue Seite dabei, mobil ohne seitliches Scrollen).
