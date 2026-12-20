# 103 – Logging genauer auswählen (0.85.0)

**Datum:** 20.12.2026 · **Wunsch Philip:** „Bei den Log-Sachen noch mal, dass man noch ein bisschen mehr besser auswählen kann.“

## Vorher
Nur ganze Kategorien an/aus (Nachrichten, Beitritte, Mitglieder-Änderungen, Bans & Kicks, Kanäle, Rollen, Sprachkanäle, Server), ignorierte Kanäle nur für Nachrichten, „Bots ignorieren“.

## Jetzt
- **Einzelne Ereignisse** unter jeder Kategorie zum Anklicken:
  - Nachrichten: Gelöscht · Bearbeitet · Massenlöschung
  - Beitritte & Austritte: Beitritt · Austritt
  - Mitglieder-Änderungen: Rollen vergeben/entzogen · Nickname geändert · Timeout
  - Bans & Kicks: Ban · Entbannung · Kick
  - Kanäle / Rollen: Erstellt · Gelöscht · Geändert
  - Sprachkanäle: Betreten · Verlassen · Gewechselt
  - Server & Einladungen: Server geändert · Einladung erstellt · Einladung gelöscht
- **Rollen ausnehmen** (z. B. das Team): Nachrichten, Rollen-/Nickname-Änderungen, Timeouts und Sprachkanal-Wechsel dieser Mitglieder landen nicht im Log. Bans, Kicks und Server-Änderungen kommen immer.
- **Mitglieder ausnehmen** per Nutzer-ID (auch `<@…>` geht, Komma getrennt).
- **Ignorierte Kanäle** gelten jetzt auch für Sprachkanäle (Auswahl zeigt 🔊-Kanäle mit).
- Alte Einstellungen bleiben gültig: alles, was nicht ausgeschaltet wurde, ist an.

## Geprüft
Unit: shared 268, bot 341, db 7 (neu: Ereignis aus, Rollen/IDs ausnehmen, alte Einstellungen). Klick-Test 300/300 (neu: Ereignis aus speichern, Rolle und IDs ausnehmen).

![Logging-Auswahl](img/103-logging-auswahl.png)
