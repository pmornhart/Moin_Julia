# 96 – MoinBeats-Anbindung (0.78.0)

**Wunsch Philip (15.12.2026):** Musik soll mit allen Anbietern gehen (auch Apple Music), als eigene Webseite mit allen Song-Befehlen und KI-DJ. Daraus wurde das eigene Projekt **[MoinBeats](https://github.com/pmornhart/MoinBeats)**. Moin_Julia bekommt nur die Anbindung: Läuft Julia schon im Twitch-/Kick-Chat, braucht MoinBeats keinen eigenen Bot.

![MoinBeats-Anbindung](img/96-moinbeats.png)

## So geht es
1. In MoinBeats: **Chat & Befehle → Moin_Julia** → „Moin_Julia darf Befehle schicken“ einschalten. Dort stehen Adresse und Schlüssel.
2. Im Dashboard: 🎮 Chatbot → **Spotify** → Karte **🎧 MoinBeats**:
   - Adresse eintragen, z. B. `http://192.168.1.50:3100`.
   - Schlüssel eintragen.
   - **MoinBeats an** und speichern.
3. **Verbindung testen** zeigt die MoinBeats-Version und den laufenden Song.

Danach gilt im Chat:
- Befehle, die MoinBeats kennt, beantwortet MoinBeats: `!sr`, `!song`, `!queue`, `!skip`, `!dj` und die eigenen Zusatznamen.
- Julia schreibt die Antwort in den Chat.
- Alles andere (eigene Befehle, Punkte, Spiele …) bleibt bei Julia.
- In MoinBeats steht im Chat-Verlauf „über Moin_Julia“.

## Technik
- **Einstellungen:** `streamer.moinbeats` mit `{ enabled, url }`. `normalizeMoinBeatsUrl` prüft und kürzt die Adresse (nur http/https, ohne `/` am Ende).
- **Schlüssel:** verschlüsselt als Server-Geheimnis `moinbeatsToken`. Er erscheint nie im Browser; ein leeres Feld behält den alten Schlüssel.
- **Bot:** `apps/bot/src/modules/streamer/moinbeats.ts` schickt jede Chat-Nachricht an `POST <url>/api/ext/chat`:
  - Header `Authorization: Bearer <Schlüssel>`, 5 Sekunden Zeitlimit.
  - Inhalt: Plattform, Name, höchste Rolle (Broadcaster/Mod/VIP/Sub/Zuschauer) und Text.
  - Antwortet MoinBeats mit `handled: true`, ist der Befehl erledigt.
  - Bei Fehler oder Zeitüberschreitung macht Julia normal weiter (eigene Befehle, Spotify).
- **Reihenfolge:** MoinBeats kommt vor den eingebauten Spotify-Befehlen. So gewinnt MoinBeats, wenn beides an ist.
- **Verbindung testen:** `GET <url>/api/ext/status` (Version, Befehle, laufender Song).

## Grenzen
- Moin_Julia muss MoinBeats im Netz erreichen (gleiches Netz oder über das Internet mit HTTPS).
- Nicht mit echtem Twitch/Kick getestet, aber Bot-Code und echtes MoinBeats wurden miteinander getestet (siehe unten).

## Tests
- **Unit:** Rolle, Anfrage mit Schlüssel, „nicht erkannt“, Fehler → weiter wie bisher (4 neue, Streamer gesamt 69).
- **Klick-Test:** Adresse ohne `http://` abgelehnt, Adresse gespeichert ohne `/` am Ende, Schlüssel nie im Browser, „nicht erreichbar“ gemeldet, Ausschalten.
- **Echt gegen MoinBeats 0.11.0:**
  - Verbindungstest meldet „Verbunden mit MoinBeats 0.11.0“.
  - `!queue`, `!song` und `!sroff` vom Bot-Code beantwortet; „hallo zusammen“ bleibt bei Julia.
- **Gesamt:** Klick-Test 304/304.
