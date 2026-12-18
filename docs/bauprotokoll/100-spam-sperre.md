# 100 – Spam-Sperre (0.82.0)

**Datum:** 18.12.2026 · **Wunsch von Philip:** „und mach eine spam sperre“ – auf Nachfrage: *Nachrichten-Flut stoppen* und *Raid-Schutz*.

![Spam-Sperre im Dashboard](img/100-spam-sperre.png)

## Was neu ist

### 1. Spam-Sperre bei Nachrichten-Flut (Server-Schutz)
- Schreiben **viele verschiedene Mitglieder** in kurzer Zeit massenhaft Nachrichten in einen Kanal (Standard: 40 Nachrichten in 10 s von mindestens 4 Leuten), sperrt der Bot den Server:
  - **Langsam-Modus** in allen Text-, Sprach-Chat-, Stage-, Forum- und Medien-Kanälen (Standard 15 s),
  - **Einladungen pausieren** (abschaltbar) – niemand Neues kann beitreten,
  - **Alarm** im Schutz-Kanal mit Zahlen und Ende.
- Nach der eingestellten Zeit (Standard 10 Min.) stellt der Bot den Langsam-Modus **genau wie vorher** wieder ein (gemerkt in Redis, auch über einen Neustart hinweg). Kanäle, die schon einen längeren Langsam-Modus hatten, bleiben unangetastet.
- Eine einzelne Person, die spammt, löst die Sperre nicht aus – dafür ist der Spam-Filter unter Moderation da. Moderatoren zählen nicht mit.

### 2. Notfall-Knopf
- Oben auf der Seite **Server-Schutz**: „🔒 Server jetzt sperren“ (geht auch, wenn die Automatik aus ist, pausiert immer die Einladungen) und während einer Sperre „Sperre aufheben“.

### 3. Stufen für Spammer (Moderation)
- Beim Spam-Filter mit „Löschen + Timeout“: **1. Mal Verwarnung, 2. Mal Timeout** (eingestellte Dauer), **3. Mal 6× so lang, danach 24× so lang** (höchstens 28 Tage). Gezählt wird die letzte Stunde. Schalter „Stufen für Wiederholungstäter“, ab Werk an.

### 4. Raid-Modus und Spam-Sperre zusammen
- Beide pausieren Einladungen. Einladungen gehen erst wieder an, wenn **beides** vorbei ist – und nur, wenn sie vorher an waren.

## Technik
- `packages/shared/src/config/schutz.ts`: `spamLock`-Einstellungen, `lockKey`, `spamEscalation`.
- `apps/bot/src/modules/schutz/logic.ts`: `FloodDetector` (pro Kanal, zählt verschiedene Mitglieder, löst pro Server einmal aus).
- `apps/bot/src/modules/schutz/index.ts`: `startLock`/`endLock`, `pauseInvites`/`releaseInvites`, Aufträge `lockdown-on`/`lockdown-off`, Wiederaufnahme nach Neustart.
- `apps/bot/src/modules/moderation/automod.ts` + `logic.ts`: `OffenseTracker` und Stufen.
- Dashboard: Abschnitt „🧱 Spam-Sperre“ und Notfall-Karte in `SchutzForm`, Schalter in `ModerationForm`.

## Tests
- Unit: shared 252, bot 330, db 7 – alle grün (neu: `spam-lock.test.ts` in shared und bot, Stufen-Tests im Automod).
- Klick-Test: 290/290 (Spam-Sperre speichern, Notfall-Knopf, Stufen ab Werk an).

## Von Philip zu testen
- Server-Schutz → Spam-Sperre einschalten, Alarm-Kanal wählen, einmal „Server jetzt sperren“ und „Sperre aufheben“ drücken. Der Bot braucht dafür **„Kanäle verwalten“** und für die Einladungen **„Server verwalten“**.
