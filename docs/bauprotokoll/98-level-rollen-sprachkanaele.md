# 98 – Level-Rollen per Knopf, Julia in jedem Sprachkanal (0.80.0)

**Wunsch Philip (18.12.2026):** „Julia soll automatisch, wenn ich einen Knopf drücke, Rollen für die Level erstellen können – und dass sie immer in verschiedene Calls joinen kann, auch Voice-Chats, und Berechtigungen.“ Dazu: „Müssen alle passen.“

![Level-Rollen erstellen](img/98-level-rollen-sprachkanaele.png)

## Level → Belohnungen: „🪄 Level-Rollen automatisch erstellen“
- Eingabe: Level-Liste (Standard 5, 10, 20, 30, 50; bis 25 Level) und Namensvorlage (`Level {level}`), optional „getrennt anzeigen“.
- Vorschau mit Farbverlauf grün → blau → lila → gold.
- Rollen werden **ohne Rechte** angelegt, gleichnamige Rollen werden übernommen statt doppelt angelegt.
- Reihenfolge: höheres Level steht weiter oben. Neue Rollen werden absteigend angelegt, danach tauscht der Bot nur die Plätze der Level-Rollen untereinander (andere Rollen bleiben, wo sie sind).
- Alles landet sofort in den Belohnungen (gleiches Level wird ersetzt), der Bot gleicht die Rollen bei allen Mitgliedern ab.
- Warnung, wenn eine übernommene Rolle über der Bot-Rolle steht.
- Logik: `packages/shared/src/config/level-roles.ts` (+ Tests), Aktion `createLevelRoles` in `level/actions.ts`, Oberfläche `LevelRolesWizard.tsx`.

## Julia: „🔊 Zugang zu allen Sprachkanälen“
- „Jetzt einrichten“ prüft jeden Sprach- und Bühnenkanal: Sehen, Verbinden, Sprechen, Sprachaktivierung, Nachrichten senden/Links/Dateien/Verlauf (= Sprach-Chat).
- Fehlt etwas, setzt der Bot eine **Ausnahme nur für sich selbst** (Mitglied-Ausnahme). Die Rechte der Mitglieder bleiben unberührt.
- Rechnung wie bei Discord (Rollen → @everyone-Ausnahme → Rollen-Ausnahmen → Mitglied-Ausnahme, Administrator = alles): `packages/shared/src/config/voice-access.ts` (+ Tests).
- Geht nicht automatisch und wird erklärt:
  - Kanal für den Bot versteckt: Discord nimmt ihm dort alle Rechte, auch das Ändern.
  - „Rollen verwalten“ fehlt im Kanal.
  - Recht fehlt dem Bot server-weit → Link „Bot-Rechte erneuern“ (Einladung mit Server vorausgewählt, nichts geht verloren).
- „Nur prüfen“ ändert nichts.
- Schalter „Neue Sprachkanäle automatisch freigeben“ (Standard an, `julia.voiceAccessAuto`): der Bot reagiert auf neue und geänderte Kanäle.
- Julia (Sprechen, Gespräch) und Musik prüfen den Zugang zusätzlich direkt vor dem Beitreten (`apps/bot/src/core/voice-access.ts`).
- Eigene Sprachkanäle: der Bot bekommt dort auch Sprechen, Sprachaktivierung und den Sprach-Chat (nur Rechte, die er selbst hat).
- Einladungs-Rechte um „Sprachaktivierung“ ergänzt (`BOT_INVITE_PERMISSIONS` = 1409071705846).

## Mit dabei (dringend bzw. Wunsch vom selben Tag)
- **Fehler aus Philips Installation:** Julia antwortete nur „Da ist mir gerade etwas schiefgegangen“. Jetzt nennt sie den Grund, etwa:
  - Modell unbekannt
  - Limit erreicht
  - Modell zu langsam (eigene Meldung beim Zeitlimit von 90 s)
  - Anthropic-Fehlertext
- **Statistiken/Bots:** `{bots}` und `{humans}` wurden aus dem Mitglieder-Speicher gezählt. Nach einem Neustart kennt der nur aktive Mitglieder.
  - Der Bot lädt fehlende Mitglieder jetzt nach (höchstens alle 30 Minuten, nur wenn ein Statistik-Kanal die Platzhalter nutzt).
  - Bot-Beitritte/-Abgänge zählen nicht mehr mit.
  - Die Dashboard-Vorschau zeigt die echte Bot-Zahl.

## Tests
- Unit: shared 246, bot 319, db 7.
- Klick-Test 281/281 (neu: Level-Rollen erstellen, Sprachkanäle einrichten, Automatik umschalten).

## Für Philip zu prüfen
- Auf dem echten Server „Jetzt einrichten“ drücken und schauen, ob alle Kanäle ✅/🛠️ zeigen.
- Bei ⚠️ „versteckt“ einmal in Discord die Bot-Rolle im Kanal erlauben.
- Julia einmal anschreiben: steht jetzt ein Grund in der Fehlermeldung? Dann kann ich gezielt helfen.
