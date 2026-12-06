# 92 – Zwei Modi: Discord und Chatbot

**Wunsch Philip (06.12.2026, auf Wunsch vorgezogen):** „Es soll einmal den Discord-Modus geben und einmal den Chatbot-Modus. Das sollen quasi wie 2 verschiedene Apps sein. Nur dass halt alles über die gleiche App läuft und man halt so hin und her wechseln kann.“

![Zwei Modi](img/92-zwei-modi.png)

## So geht es
- Oben in der Seitenleiste, unter dem Server, sitzt der Umschalter **🤖 Discord | 🎮 Chatbot**.
- **Discord-Modus:** wie bisher, mit Übersicht, Verwaltung, Community, Julia KI und Werkzeugen. Der Streamer-Modus steht hier nicht mehr, weder im Menü noch in den Modul-Kacheln der Übersicht.
- **Chatbot-Modus:** eigenes Menü für Twitch und Kick:
  - **Verbindung:** Bot-Account und Kanal, mit an/aus-Punkt.
  - **Befehle (n)**, **Timer (n)**, **Moderation** (Punkt zeigt, ob sie an ist), **Zitate & Zähler (n)**.
  - **Kommt noch:** Punkte & Spiele, Events, Spotify, Overlays, BotRix-Import (als „bald“ markiert).
- Gleicher Login, gleicher Server, gleiche Rechte. Am Handy steckt der Umschalter oben im Menü.

## Technik
- Neue Modul-Kategorie `chatbot` (`packages/shared/src/modules.ts`), der Streamer-Modus gehört jetzt dazu. Das Discord-Menü zeigt nur die Kategorien Verwaltung, Community und KI.
- `apps/dashboard/src/components/AppMode.tsx`: `ModeSwitch` (Umschalter) und `ModeArea` (blendet das jeweils andere Menü ganz aus). Der Modus folgt aus der Adresse: alles unter `/g/<server>/streamer` ist Chatbot.
- Die Reiter oben auf den Streamer-Seiten sind weg, das Menü links übernimmt. Jede Seite hat dafür eine eigene Überschrift.
- Adressen bleiben gleich, alte Links funktionieren weiter.

## Tests
- **Klick-Test:** Umschalter → Chatbot zeigt nur sein Menü; → Discord zeigt kein Streamer-Modul mehr.
- **Unit:** 598, unverändert (nur Dashboard-Oberfläche). Klick-Test 286/286, Seiten 49 × 2.
