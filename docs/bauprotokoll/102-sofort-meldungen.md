# 102 – Sofort-Meldungen (0.84.0)

**Datum:** 20.12.2026 · **Wunsch Philip:** „Die Announcements müssen schneller kommen.“

## Warum es langsam war
- Twitch und Kick wurden alle 15 Sekunden abgefragt, YouTube nur alle 5 Minuten.
- Alle Plattformen liefen nacheinander in **einer** Runde: Ein langsamer YouTube-Abruf (oder das Anlegen von Kanälen) hielt Twitch auf.
- Die Twitch-Stream-Liste und der YouTube-Feed hinken selbst oft eine Weile hinterher.

## Was jetzt passiert
1. **Eigene Schleifen:** Twitch alle 5 s, Kick alle 10 s, YouTube jede Minute (mit aktivem Push alle 5 Minuten als Sicherheitsnetz). Runden und Push-Meldungen einer Plattform laufen nacheinander, damit nichts doppelt kommt.
2. **Twitch EventSub:** Der Bot meldet für jeden Twitch-Kanal ein „stream.online“-Abo an. Twitch ruft dann `https://<dashboard>/api/push/twitch` auf, sobald der Stream startet. Das Dashboard prüft die Signatur (HMAC-SHA256), sortiert doppelte Nachrichten aus und gibt die Meldung über Redis an den Bot. Der Bot postet sofort – Titel und Spiel kommen aus der Kanal-Info, falls die Stream-Liste den Stream noch nicht kennt. Drei Minuten lang zählt „Liste kennt ihn noch nicht“ nicht als offline.
3. **YouTube WebSub:** Der Bot abonniert jeden YouTube-Kanal beim Hub (`pubsubhubbub.appspot.com`, 5 Tage, nach 4 Tagen erneuert). Der Hub ruft `https://<dashboard>/api/push/youtube` bei neuen Videos auf; das Dashboard bestätigt nur Kanäle, die wirklich eingetragen sind, und prüft die Signatur. Der Bot wertet die Meldung selbst aus (der Feed hinkt oft Minuten hinterher).
4. **Status:** Unter Social Media steht „⚡ Sofort-Meldungen“ mit dem Stand für Twitch und YouTube (aktiv, aus oder der Fehlergrund).

## Voraussetzung
Die Dashboard-URL (System → Dashboard-URL) muss **öffentlich mit https auf Port 443** erreichbar sein, z. B. `https://moinjulia.morncloud.de`. Sonst bleibt es bei der (jetzt schnelleren) Abfrage. Kick hat keinen Push (nur Abfrage alle 10 s).

## Geprüft
- Unit: shared 265, bot 334, db 7 (neu: Push-Hilfen, Twitch-Push ohne Doppel-Meldung und ohne vorzeitiges Ende, YouTube-Push, Abo-Anlage).
- Von Hand mit curl: Twitch-Prüfung gibt die Challenge zurück, signierte Meldung wird einmal weitergegeben (zweite gleiche ignoriert), falsche Signatur → 403; YouTube signiert → weitergegeben, falsch → ignoriert.
- Klick-Test 297/297 (neu: Push ohne Signatur abgelehnt, unbekannter YouTube-Kanal nicht bestätigt).
- **Offen:** mit echtem Twitch/YouTube auf Philips Instanz prüfen.

![Sofort-Meldungen](img/102-sofort-meldungen.png)
