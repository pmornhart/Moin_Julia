# 99 – Chat-Level und Voice-Level (0.81.0)

**Wunsch Philip (18.12.2026):** „Und die Level auch noch mit Chats und Voices machen.“

![Voice-Bestenliste](img/99-chat-voice-level.png)

## Was neu ist
- **Drei Level-Arten:**
  - ⭐ Gesamt: wie bisher, Chat + Voice zusammen.
  - 💬 Chat: nur XP aus Nachrichten.
  - 🎙️ Voice: nur XP aus Sprachkanälen.
- **Eigene Belohnungsrollen** fürs Chat- und Voice-Level (Level → Belohnungen). „Stapeln/Ersetzen“ gilt für alle drei Arten.
- **„🪄 Level-Rollen automatisch erstellen“** fragt jetzt nach der Art (Gesamt/Chat/Voice). Der Name passt sich an, z. B. `Voice-Level {level}`.
- **Bestenlisten:**
  - Im Dashboard und auf der öffentlichen Rangliste mit Umschalter Gesamt/Chat/Voice.
  - In Discord mit `/bestenliste art:Chat|Voice`.
- **`/rang`** zeigt unter der Karte Chat- und Voice-Level.
- **Aufstiegs-Meldung** fürs Chat-/Voice-Level: Schalter in den Einstellungen, standardmäßig aus, damit es nicht dreifach meldet. Platzhalter `{art}` (Chat/Voice) und `{symbol}` (💬/🎙️).

## Technik
- DB: `MemberXp` bekommt `textXp`, `voiceXp`, `textLevel`, `voiceLevel`. Migration `20261218120000_level_tracks`.
- Bisherige XP werden geschätzt aufgeteilt: Sprachminuten × 5 XP (Standardwert) als Voice, der Rest als Chat. Die Chat-/Voice-Level holt der Bot beim nächsten XP nach (Rollen inklusive).
- Bot: `awardXp` zählt die Art mit; `trackLevelChange` vergibt eigene Rollen und meldet (gegen doppelte Meldungen wie beim Gesamt-Level abgesichert); „Rollen abgleichen“ prüft alle drei Arten.
- Shared: `LEVEL_TRACKS`, `trackRewards`, `trackRewardRoles`, `fillLevelText` mit `{art}`/`{symbol}`.

## Tests
- Unit: shared 248, bot 321, db 7.
- Klick-Test 286/286 (neu: Bestenliste Chat/Voice, Chat-Rolle speichern, Voice-Rollen per Knopf).
