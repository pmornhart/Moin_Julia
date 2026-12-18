# 101 – Kanäle per Knopf (0.83.0)

**Datum:** 18.12.2026 · **Wunsch von Philip:** „mach mal bitte so, dass es automatisch die Ordner erstellt und so … die Chats wegen der Level und so“.

![„✨ Erstellen“ bei der Willkommensnachricht](img/101-kanaele-per-knopf.png)

## Was neu ist
- Neben den Kanal-Auswahlen der Module gibt es den Knopf **„✨ Erstellen“**. Ein Klick:
  1. legt den passenden Kanal an (z. B. `#level-ups`, `#willkommen`, `#mod-log`, `#schutz-alarme`),
  2. steckt ihn in einen **Ordner** (Discord-Kategorie): öffentliche Kanäle in **„🤖 Moin Julia“**, Team-Kanäle in **„🛡️ Team“**,
  3. wählt ihn in der Auswahl aus und **speichert gleich**.
- Gibt es schon einen Kanal mit dem Namen (auch mit Emoji oder anderer Großschreibung), wird **der vorhandene** genommen – keine Doppelten. Vorhandene Ordner werden wiederverwendet.
- Rechte passen automatisch:
  - **Team-Kanäle** (Logs, Alarme): @everyone sieht sie nicht; Rollen mit Admin- oder Moderations-Rechten und der Bot schon.
  - **Info-Kanäle** (Level-ups, Willkommen, Rollen, Bewerbungen, Starboard …): alle lesen, nur Team und Bot schreiben.
  - **Mitmach-Kanäle** (Zählen, Vorschläge): alle dürfen schreiben.

## Wo der Knopf ist
Level (Level-up-Kanal), Willkommen (Willkommen, Abschied), Moderation (Mod-Log), Server-Schutz (Alarme, Verifizierung), Tickets (Log), Teams (Log, Bewerbungs-Panel), Community (Geburtstage, Zählen, Vorschläge inkl. Team und Ergebnisse, Starboard, Umfragen), Julia (Hinweise, Beleidigungs-Log), Logging (Standard-Kanal).

## Technik
- `packages/shared/src/config/auto-channels.ts`: Vorlagen (`AUTO_CHANNELS`), Team-Rollen erkennen, Rechte (`autoOverwrites`), Planung (`planAutoChannel`).
- `apps/dashboard/src/lib/auto-channel.ts` + `app/g/[guildId]/kanal-actions.ts`: Anlegen über die Discord-API; nur Owner/Admins, nur bekannte Vorlagen.
- `components/CreateChannelButton.tsx`, `ChannelSelect` mit neuer Eigenschaft `create`.

## Tests
- Unit: shared 258, bot 330, db 7 – alle grün (neu: `auto-channels.test.ts`).
- Klick-Test: 293/293 (vorhandener `#mod-log` wird erkannt und gespeichert, neuer `#bewerbungen` im Ordner).

## Von Philip zu testen
- Z. B. unter Level → „✨ Erstellen“ beim Level-up-Kanal. Der Bot braucht **„Kanäle verwalten“** (ist im Einladungslink enthalten).
