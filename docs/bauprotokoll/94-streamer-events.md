# 94 – Streamer-Modus, Baustein S6: Events im Chat

**Wunsch Philip (06.12.2026):** Streamer-Modus nach Vorbild von BotRix, „möglichst alle Funktionen“. Plan: [streamer-modus.md](../streamer-modus.md).

![Events im Chat](img/94-streamer-events.png)

## So geht es
Dashboard → 🎮 Chatbot → **Events**. Erst **Events an** und speichern, dann verbindet sich der Bot kurz neu.

| Event | Twitch | Kick | Standard-Nachricht |
|---|---|---|---|
| Neuer Follower | ✅ | ✅ | 💜 Danke fürs Folgen, {user}! |
| Neues Abo | ✅ (auch Prime) | ✅ | 🎉 {user} hat abonniert – danke und willkommen! |
| Abo verlängert | ✅ (wenn im Chat geteilt) | ✅ | 🎉 {user} ist seit {months} Monaten dabei – danke! |
| Abos verschenkt | ✅ | ✅ | 🎁 {user} verschenkt {amount} Abo(s) – vielen Dank! |
| Bits | ✅ | – | 💎 {user} schickt {amount} Bits – danke! |
| Raid | ✅ | – | 🚀 {user} raidet mit {amount} Leuten – herzlich willkommen! |
| Kicks | – | ✅ | 💚 {user} schickt {amount} Kicks – danke! |

- Jedes Event einzeln an/aus, eigene Nachricht. Platzhalter: `{user}`, `{amount}`, `{months}`, `{tier}`, `{recipient}` und alle aus den Befehlen (z. B. `{points}`, `{uptime}`).
- **Schwelle** bei Geschenk-Abos, Bits, Raids und Kicks („ab 100 Bits“).
- **Belohnung** in Punkten, wenn Punkte an sind (Abo 100, Verlängerung 100, je Geschenk-Abo 50; der Rest 0).
- **Test**-Knopf je Event und Plattform: Julia schreibt mit „Testperson“ wirklich in den Chat.
- **Zuletzt passiert:** die letzten 50 Events (7 Tage) mit dem, was Julia geschrieben hat.
- Wer innerhalb von 24 Stunden ent- und wieder folgt, wird nur einmal bedankt. Sammel-Geschenke („verschenkt 10 Abos“) zählen als ein Event, nicht als zehn.

## Technik
- Twitch:
  - Abos, Verlängerungen, Geschenke und Raids über `channel.chat.notification` auf der Chat-Verbindung des Bots (gleiche Rechte wie der Chat).
  - Bits kommen in `channel.chat.message` mit (`cheer.bits`).
  - Follows (`channel.follow` v2) verlangen einen Mod des Kanals. Dafür öffnet der Bot eine zweite EventSub-Verbindung mit dem Token des Streamers (`moderator:read:followers` wurde schon beim Verbinden mit abgefragt).
- Kick:
  - Webhooks `channel.followed`, `channel.subscription.new|renewal|gifts`, `kicks.gifted`.
  - Sie werden getrennt vom Chat abonniert, damit ein abgelehntes Event den Chat nicht stört.
- Klappt ein Event-Abo nicht, zeigt die Events-Seite den Grund (`eventsError` im Status). Der Chat läuft weiter.
- Logik ohne Netzwerk in `apps/bot/src/modules/streamer/events.ts`. Einstellungen in `streamEventsSchema` (`packages/shared/src/config/streamer.ts`). Verlauf in Redis `moin:streamer:events:<server>`.

## Grenzen
- Nicht mit echten Twitch-/Kick-Konten getestet; die Twitch- und Kick-Daten sind nach deren Doku nachgebaut.
- Twitch meldet eine Abo-Verlängerung nur, wenn die Person sie im Chat teilt.
- Bei Kick gibt es keine Raids und keine Bits.
- Wer den Kanal schon vor 0.71.0 verbunden hat, muss für Follows evtl. „Dein Kanal“ neu verbinden. Die Seite sagt es dann.

## Tests
- **Unit:** neu u. a. Abo/Prime/Verlängerung, Sammel-Geschenk ohne doppelte Einzel-Hinweise, anonyme Geschenke, Raid, Bits, alle Kick-Events, Follow-Sperre, Schwelle, Punkte je Geschenk-Abo, Ereignis-Platzhalter.
- **Klick-Test:** Test ausgeschaltet abgelehnt, Nachricht und Raid-Schwelle gespeichert, Test-Knöpfe nur auf passenden Plattformen, Test auslösen.

- **Gesamt:** Unit 624 (shared 247, bot 368, db 9), Klick-Test 295/295, Seiten 52 × 2.
