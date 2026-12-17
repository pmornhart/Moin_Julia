# Streamer-Modus (Plan, Stand 06.12.2026)

> ⛔ **Eingestellt am 17.12.2026 (Wunsch Philip):** Moin_Julia ist wieder nur ein Discord-Bot. Der Streamer-Modus wurde in 0.79.0 entfernt (Bauprotokoll [97-nur-discord.md](bauprotokoll/97-nur-discord.md)). Für Musik im Twitch-/Kick-Chat gibt es das eigene Projekt MoinBeats.

Wunsch von Philip (06.12.2026): Julia bekommt einen Streamer-Modus für **Twitch und Kick**, nach Vorbild von **BotRix**, mit **BotRix-Import**, **Spotify** und **Overlays für OBS**. Ziel ist, möglichst alle BotRix-Funktionen nachzubauen.

## Entscheidungen von Philip (06.12.)

| Frage | Antwort |
|---|---|
| Chat-Konto | Eigener Bot-Account (z. B. „MoinJulia“) auf Twitch und Kick, einmal im Dashboard verbinden |
| BotRix-Import | Über Philips PC auslesen (REA, er ist im Browser bei BotRix angemeldet; das Passwort sehen wir nie) |
| Spotify | `!song` (läuft gerade), Songwünsche aus dem Chat (`!sr`, Spotify Premium nötig), Overlay „Läuft gerade“, Steuern per Chat-Befehl (Mods: `!skip`, `!volume` …) |
| Plattformen | Twitch und Kick (kein YouTube-Livechat) |

## Bausteine

| Nr. | Baustein | Inhalt |
|---|---|---|
| S1 | Planung | BotRix ansehen, Fragen, dieser Plan |
| S2 | Chat-Verbindung | Twitch (EventSub/IRC) und Kick (offizielle Public API: Senden `POST api.kick.com/public/v1/chat`, Empfangen per Webhook `chat.message.sent`, OAuth 2.1 mit PKCE über `id.kick.com`) ✅ 0.71.0 |
| S3 | Befehle, Timer, Platzhalter | eigene `!befehle` mit Platzhaltern, Timer-Nachrichten, Zähler, Zitate ✅ 0.72.0 |
| S4 | Chat-Moderation | Spam-, Link-, Caps-, Wortfilter, Timeouts, `!permit` ✅ 0.73.0 |
| S5 | Punkte, Spiele, Giveaways | Treuepunkte fürs Zuschauen, Gamble/Slots/Duell, Verlosungen ✅ 0.75.0 |
| S6 | Events im Chat | Danke für Follows, Subs, Raids, Geschenke ✅ 0.76.0 |
| S7 | Spotify | siehe Entscheidungen ✅ 0.77.0 |
| S8 | Overlays | Browser-Quellen für OBS: Alerts, Chat, „Läuft gerade“, Ziele, Giveaway |
| S9 | BotRix-Import | Daten über Philips PC auslesen, Import ins Dashboard |
| S10 | Julia im Stream-Chat, Gesamttest | Julia antwortet im Chat, alles testen |

## Was wir über BotRix wissen

- botrix.live ist eine JavaScript-App. Ein einfacher Abruf liefert nur den Titel „BotRix — Cloud Streaming Bot for Twitch, Kick, YouTube & Discord“, keine Inhalte. Die Funktionsliste und ein möglicher Export sind deshalb **noch nicht geprüft**. Das passiert in S9 mit dem Browser auf Philips PC.
- Kick: offizielle Public API (docs.kick.com). Chat-Nachrichten kommen nur per Webhook an eine öffentliche HTTPS-Adresse, bei Philip moinjulia.morncloud.de.
