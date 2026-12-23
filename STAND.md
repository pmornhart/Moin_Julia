# Stand: Moin_Julia (Übergabe 2026-12-18)

## Was es ist
Selbst gehosteter Discord-Bot für Streamer und Content Creator (Funktionsumfang wie GalaxyBot) mit Web-Dashboard und der KI „Julia“, die auf dem Server mitredet. Läuft auf Proxmox (LXC als Standard, VM wählbar) oder mit Docker.

## Aktueller Stand
- Version **0.89.0** (Datei `VERSION`). Alle geplanten Module sind gebaut: Logging, Moderation, Server-Schutz (inkl. Spam-Sperre), Willkommen & Rollen, eigene Sprachkanäle, Tickets, Teams/Bewerbungen, Social Media (Twitch/YouTube/Kick), Level & XP, Community, Julia (KI-Chat), Statistiken, Musik, Owner-Bereich.
- Dazu: Dashboard mit Einrichtungs-Assistent, Vorlagen/Sicherungen, GalaxyBot-Übernahme, Update-Knopf, Wartungsmodus, „🍼 Für Dummies“-Knopf, Befehls-Übersicht, Ränge-Baukasten/-Fixer, Mitglieder verwalten, Server kopieren, API-Kostenlimit (€ und $).
- **Nur Discord-Bot** (seit 0.79.0, Wunsch Philip 17.12.): Streamer-Modus und Umschalter Discord/Chatbot wurden entfernt. Die DB-Tabellen dafür liegen ungenutzt in der Datenbank.
- Julia: Claude per API-Schlüssel (Philip nutzt seit 23.12. wieder Claude; Standard Haiku 5.5) oder Ollama, weitere Anbieter (Gemini, kostenlos NVIDIA, OpenAI-kompatibel), Modi/Persona, Sprachausgabe (Piper, Stimme „Kerstin“) und Gespräch im Sprachkanal (`/julia gespraech`). Seit 0.86.0 Server-Wissen (sieht den ganzen Server, verrät nur, was die fragende Person sehen darf).
- Live-Instanz von Philip: moinjulia.morncloud.de (HTTPS geprüft am 11.10.).
- Tests laut letztem Stand (0.89.0): Unit 645 (shared 288, bot 350, db 7), Klick 311/311.
- **MoinBeats** (eigenes Repo pmornhart/MoinBeats): eigenständige Musik-Webseite mit eigenem Twitch-/Kick-Chat-Bot, KI-DJ, Overlays. Die Anbindung in Moin_Julia ist seit 0.79.0 wieder weg.

## Zuletzt gemacht
- 2026-12-23: 0.89.0 Julia mit echten Mod-Rechten (verwarnen, kicken, bannen, löschen; optional sofort) – Wunsch Philip
- 2026-12-23: 0.88.0 Dashboard aufgeräumt (Sprungleiste, zuklappbare Bereiche), Julia ohne „[Bot]:“ – Wunsch/Fehler Philip
- 2026-12-23: 0.87.0 Julia stellt auch für Mods ein (freigegebene Bereiche), Kanäle/Rollen per Julia; Flirt-Ton nennt jeden Grund – Wunsch/Fehler Philip
- 2026-12-23: 0.86.1 Flirt-Ton per Knopf (18+-Rolle, #flirt-ecke, Panel) und Fehler „Julia fragt ständig nach dem Alter“ behoben – Wunsch/Fehler Philip
- 2026-12-23: 0.86.0 Julia kennt den ganzen Server (Streams/zuletzt live, Kanäle, Sprachkanäle, Events, Aktivität 24 h), nur was die Person sehen darf, Mod-Fälle nur fürs Team; Claude Haiku 5.5 – Wunsch Philip
- 2026-12-21: 0.85.2 Pakete aktualisiert (Issues #1, #14): discord.js 14.28.1, Next.js 16.5.3, Claude-SDK 1.23, TypeScript 7.1 u. a.
- 2026-12-20: 0.85.1 Level-Kanäle per Knopf (pro Level Text-Chat + Sprachkanal, nur ab dem Level sichtbar), Level-Rollen wieder schlicht „Level N“ – Rückmeldung Philip
- 2026-12-20: 0.85.0 Logging genauer auswählen (einzelne Ereignisse, Rollen/Mitglieder ausnehmen) – Wunsch Philip
- 2026-12-20: 0.84.2 Julia: Tipp-Anzeige bleibt, schnellste Modell-Antwort gewinnt (parallel nach 8 s), harte Obergrenze statt Antwort 10 Min. später – Fehler Philip
- 2026-12-20: 0.84.1 Level: Knöpfe für Gesamt-/Chat-/Voice-Level-Rollen direkt sichtbar (Philip fand Voice nicht)
- 2026-12-20: 0.84.0 Sofort-Meldungen: Twitch/YouTube per Push (EventSub/WebSub), Twitch 5 s, Kick 10 s, YouTube 1 Min. – Wunsch Philip „Announcements schneller“
- 2026-12-19: 0.83.2 NVIDIA: Julia wechselt durch alle Chat-Modelle, bis eins antwortet (auch bei 429/leer/Server-Fehler), Denken aus – Fehler Philip, dringend
- 2026-12-19: 0.83.1 Level: Knopf „✨ Eigenen Level-up-Kanal erstellen“ immer sichtbar (Philip fand den Knopf nicht)
- 2026-12-18: 0.83.0 Kanäle per Knopf („✨ Erstellen“ neben Kanal-Auswahlen, Ordner „🤖 Moin Julia“ / „🛡️ Team“) – Wunsch Philip
- 2026-12-18: 0.82.0 Spam-Sperre (Nachrichten-Flut → Langsam-Modus + Einladungen pausieren, Notfall-Knopf, Stufen für Spammer) – Wunsch Philip
- 2026-12-18: 0.81.0 Chat-Level und Voice-Level (eigene XP, Rollen, Bestenlisten, Meldung) – Wunsch Philip
- 2026-12-18: 0.80.1 NVIDIA: zu langsames Modell (kimi-k3.1-pro, Fehler aus Philips Installation) → automatisch schnelles Ausweich-Modell; neuer Standard z-ai/glm-5.3-flash
- 2026-12-18: 0.80.0 Level-Rollen per Knopf, Julia/Bot in jedem Sprachkanal (inkl. Sprach-Chat, Automatik), Julia nennt Fehlergründe (Fehler aus Philips Installation), Statistik-Bots korrigiert
- 2026-12-17: 0.79.0 Streamer-Modus entfernt – wieder reiner Discord-Bot (Wunsch Philip)
- 2026-12-17: 0.78.1 Julia mit kostenlosem NVIDIA-Schlüssel
- 2026-12-15: 0.78.0 MoinBeats-Anbindung (Julia reicht Musik-Befehle an MoinBeats weiter, Verbindungstest)
- 2026-12-07: 0.77.0 Streamer-Modus S7: Spotify (!song, Song-Wünsche !sr, !queue, Steuerung für Mods, Ansage)
- 2026-12-07: 0.76.0 Streamer-Modus S6: Events im Chat (Follows, Abos, Geschenk-Abos, Bits, Raids, Kicks)
- 2026-12-07: 0.75.0 Streamer-Modus S5: Punkte, Chat-Spiele (!gamble, !slots, !duel), Giveaways
- 2026-12-06: 0.74.0 Zwei Modi: Discord und Chatbot (Umschalter in der Seitenleiste, eigenes Menü je Modus) – Wunsch Philip, vorgezogen
- 2026-12-06: 0.73.0 Streamer-Modus S4: Chat-Moderation (Filter, !permit, Strafen, Verlauf)
- 2026-12-06: 0.72.0 Streamer-Modus S3: eigene Befehle, Timer, Platzhalter, Zitate, Zähler (auch !addcom/!editcom/!delcom im Chat)
- 2026-12-06: 0.71.0 Streamer-Modus S2: Julia im Twitch- und Kick-Chat (Bot-Account + Kanal verbinden, !ping)
- 2026-12-06: 0.70.4 Pakete aktualisiert (Issue #1, Runde 2): Claude-SDK 1.x, Next.js 16.4.6, canvas 1.0.13
- 2026-10-24: Cloud-Start-Hook (`.claude/hooks/skills-cloud.sh`) installiert Philips Skills in Cloud-Sitzungen
- 2026-10-19: 0.70.3 Pakete aktualisiert (Issue #1); `tsconfig.tsbuildinfo` aus dem Repo entfernt
- 2026-10-17: 0.70.2 🍼-Knopf zurück (Philip bestätigt am 19.10.: bleibt so); 0.70.1 API-Limit zeigt auch Dollar
- 2026-10-15: 0.70.0 API-Kostenlimit; 0.69.0 Betreiber-Zugang nur mit Zustimmung des Server-Owners (Issue #13)
- 2026-10-14: großer Ausbau (0.53–0.68), u. a. Bug-Hunting Runde 2 und 3

## Offen / Nächste Schritte
- **Keine offenen Wünsche** in FORTSCHRITT. Philip: Julia → „🛠️ Julia darf handeln (Mod-Rechte)“ einschalten (Bot braucht Kicken/Bannen/Nachrichten verwalten), als Mod „Julia, verwarn @… wegen …“ testen. Dashboard ansehen (0.88.0) – passt das Aufräumen so, oder soll noch etwas anders (Seitenleiste, Übersicht)?
- Philip: Flirt-Ton erneut testen – in #flirt-ecke schreiben; sagt Julia „im Modus … ist Flirten ausgeschaltet“, im Dashboard unter Julia → Modi den Flirt-Ton des Modus auf „nach den Server-Regeln“ stellen. Als Mod „Julia, setz den Level-up-Kanal auf #…“ testen.
- Philip: Julia → „🪄 Flirt-Ton komplett einrichten“, sich in #rollen „Ich bin 18+“ holen, in #flirt-ecke schreiben und einmal zustimmen.
- Philip: nach dem Update auf 0.86.0 unter Julia das Modell auf **Claude Haiku 5.5** stellen (gespeicherte Server behalten ihr altes Modell) und Server-Wissen testen: „War ich gestern live?“, „Was ist gerade los?“, als Mitglied nach Mod-Fällen fragen. „Zuletzt live“ kennt Julia erst ab dem ersten Stream-Ende nach dem Update.
- Keine offenen Wünsche. Philip: „🔓 Level-Kanäle erstellen“ (0.85.1) testen (Bot braucht „Kanäle verwalten“ + „Rollen verwalten“) und Logging-Auswahl (0.85.0) ansehen.
- Philip: Julia im Sprach-Chat testen (0.84.2) – kommt die Antwort jetzt schnell, bleibt „schreibt …“ sichtbar?
- Keine offenen Wünsche in der Liste. Philip: Spam-Sperre (0.82.0) und „✨ Erstellen“ (0.83.0) testen (Bot braucht „Kanäle verwalten“ + „Server verwalten“).
- Philip: nach dem Update auf 0.84.0 unter Social Media nachsehen, ob „⚡ Sofort-Meldungen“ für Twitch/YouTube „aktiv“ zeigt (braucht Dashboard-URL https://moinjulia.morncloud.de unter System), dann live gehen und testen.
- Philip: nach dem Update auf 0.83.2 Julia mit NVIDIA testen (Modell-Wechsel, „Testen“ im Dashboard zeigt das antwortende Modell); „Jetzt einrichten“ bei Julia → Sprachkanäle testen; Statistik-Bots prüfen.
- Streamer-Modus eingestellt (0.79.0). Keine offenen Bausteine; neue Wünsche ans **Ende** von `FORTSCHRITT.md`.
- Offenes GitHub-Issue **#1** (Abhängigkeiten): `opusscript` bleibt auf 0.0.8, weil `prism-media` 1.3.5 `^0.0.8` verlangt.
- Noch von Philip echt zu testen bzw. zu bestätigen (laut FORTSCHRITT): Julia im echten Sprachkanal (0.60.0), Piper-Dienst auf echtem Server (0.50.0), „App hinzufügen“ (Public Bot im Developer Portal an?), einige ältere „von Philip zu bestätigen“-Punkte (Musik-Quellen, Security-Audit-Standards, Selbstheilung ohne Code-Umschreiben).
- **Lizenz** ist noch nicht gewählt (keine LICENSE-Datei im Repo).
- Unklar: Punkt „In Arbeit“ vom 08.10. (Bot-Token ungültig, /ping) wirkt veraltet – bei Philip nachfragen, ob erledigt.
- Ideen-Sammlung (nicht bauen ohne Auftrag): `IDEEN.md`, u. a. wackeliger Klick-Test „Geschützte Rollen“ (14.10.).

## Wichtige Infos
- Stack: Node 24, TypeScript, pnpm-Monorepo (`apps/bot`, `apps/dashboard` mit Next.js 16, `packages/db` Prisma 7 + PostgreSQL 17, `packages/shared`), Redis 8, discord.js 14, Docker Compose.
- Befehle: `pnpm build` · `pnpm test` · `node scripts/smoke-test.mjs` · Screenshots `node scripts/screenshots.mjs --phase NN-name`.
- **Dashboard-Port: 3000** (Standard, `DASHBOARD_PORT` in `.env`). Der Bot selbst braucht keinen offenen Port.
- Installation: Einzeiler `proxmox/install.sh` (siehe `QUICKSTART.md`); Update im Container mit `update` bzw. `moin-julia update` (Backup, Rollback, Healthcheck) oder per Knopf unter System → Update.
- Jede neue Version braucht einen Eintrag in `packages/shared/src/changelog.ts` (Test erzwingt das).
- Ausführlicher Verlauf: `FORTSCHRITT.md`, Bauprotokoll in `docs/bauprotokoll/`, Sicherheitsbericht `SECURITY_AUDIT.md`.
- GitHub: Das Repo ist umgezogen nach **pmornhart/Moin_Julia** (alte Adresse MoinMornhart/Moin_Julia leitet weiter).
- Baustatus-Seite (nach jedem Modul aktualisieren): https://claude.ai/artifact/9CwBGeiXrFUsKAXVEneC2n

## Philips Vorgaben
- Update-Funktion: **ja**. Repo: **öffentlich** (keine Secrets committen, `.env` ist ignoriert).
- Git-Texte: Jede Commit-Message, jeder PR-/Issue-Text endet mit Leerzeile + `Verfasst mit Claude 🤖`; README hat den Hinweis als Fußzeile.
- Bot-Texte, Doku und Commits auf Deutsch.
- Arbeitsweise: ein Modul pro Durchgang, danach Commit + Push; nicht auf „weiter“ warten. Neue Wünsche ans Ende der Liste; „dringend“ und Fehlermeldungen von Philips Installation sofort vorziehen.
- Ideen nicht sofort bauen, sondern in `IDEEN.md` notieren.
- Claude-Abo kann den Bot nicht betreiben (nur API-Schlüssel oder Ollama) – so in Modul 10 umgesetzt.

---
Diese Datei wird beim Arbeiten aktuell gehalten: nach jedem größeren Schritt „Aktueller Stand“ und „Offen“ anpassen.
