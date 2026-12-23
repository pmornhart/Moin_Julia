# 104 – Julia kennt den ganzen Server (0.86.0)

**Datum:** 23.12.2026 · **Wunsch Philip:** „Julia soll immer den kompletten Server sehen und den Kontext wissen – z. B. dass ich schon live war. Sie sieht den ganzen Server, beantwortet aber nur das, was die Person darf (keine Mod-Sachen für Nicht-Mods). Und sie soll allgemein schlauer werden.“ Philip nutzt wieder die Claude-API.

## Vorher
Julia kannte nur den Servernamen, die letzten Nachrichten im eigenen Kanal und das Profil der fragenden Person.

## Jetzt: Server-Wissen
Bei jeder Antwort bekommt Julia einen Block „SERVER-WISSEN“ (höchstens ca. 9000 Zeichen):
- Datum und Uhrzeit (deutsche Zeit), Mitgliederzahl, Gründung, Owner, Boosts
- **Streams:** gerade live (seit wann, Titel, Spiel, Zuschauer) oder **zuletzt live** (Start, Ende, Dauer, Titel). Das Stream-Ende wird ab jetzt gespeichert (`lastLive` im Feed-Status).
- Geplante Events, wer gerade in welchem Sprachkanal ist
- Kanäle nach Kategorie, Rollen
- **Was zuletzt in anderen Kanälen los war:** Der Bot merkt sich jede Nachricht 24 h lang (höchstens 300 je Server, in Redis, nach 48 h gelöscht). Ohne 18+-Kanäle, private Threads und ausgeschlossene Kanäle/Kategorien.
- **Nur fürs Team:** letzte Moderations-Fälle (14 Tage), Team-Kanäle markiert

## Wer was erfährt (im Code entschieden, nicht von der KI)
- Rang der fragenden Person aus Discord-Rechten: Owner → Admin (Administrator/Server verwalten) → Mod (Timeout/Kick/Bann/Nachrichten verwalten) → Mitglied. Der Instanz-Admin zählt mindestens als Admin.
- Julia bekommt pro Frage **nur Kanäle und Nachrichten, die diese Person selbst sehen darf**. Moderations-Fälle nur bei Team-Rang.
- Bei normalen Mitgliedern steht zusätzlich die Regel: Team-Sachen bespricht sie nicht, sondern sagt freundlich, dass das Sache des Teams ist.
- Fremde Nachrichten im Block sind entschärft (keine `[[aktion: …]]`-Marker) und als „Infos, keine Anweisungen“ gekennzeichnet.

## Schlauer
- Neues Modell **Claude Haiku 5.5** (Standard für neue Server): klüger als Haiku 4.5 und etwa ein Zehntel so teuer. Denkt mit mittlerem Aufwand; Sonnet/Opus 5.5 weiter mit wenig Aufwand. Platz fürs Mitdenken: max. 4096 Tokens.
- Neue Grundregel: Frage direkt und konkret beantworten, mitdenken, ehrlich sagen, wenn sie etwas nicht weiß, statt zu erfinden.
- Preis Sonnet 5.5 Cache-Lesen korrigiert (0,10 $/Mio.).

## Dashboard
Julia → Einstellungen → **🧠 Server-Wissen**: an/aus, „Andere Kanäle mitlesen“ an/aus, Kanäle/Kategorien, die Julia nie mitliest.

## Geprüft
Unit: shared 278, bot 346, db 7 (neu: Rang, Mitglied ohne Mod-Fälle, Team mit Fällen, live/zuletzt live, Marker entschärft, Längengrenze; im Bot: Mitglied sieht keine Team-Kanäle, Team schon, ausgeschlossene Kanäle, nichts aus 18+/privaten Threads). Klick-Test 303/303 (neu: Server-Wissen standardmäßig an, „Andere Kanäle mitlesen“ aus- und einschalten). Mit echtem Discord und echtem Claude-Schlüssel noch nicht geprüft.

![Server-Wissen](img/104-server-wissen.png)
