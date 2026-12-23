#!/usr/bin/env node
/**
 * Klick-Test des Dashboards im Demo-Modus (DASHBOARD_DEMO=true):
 * Login → Übersicht → Modul „Allgemein“ aus- und wieder einschalten → Zustand nach Reload prüfen.
 *
 *   node scripts/smoke-test.mjs --url http://localhost:3000
 */
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

// --control: Austausch-Ordner des Dashboards (CONTROL_DIR) – dann wird auch der Update-Knopf getestet
const { values } = parseArgs({ options: { url: { type: 'string', default: 'http://localhost:3000' }, control: { type: 'string' } } });
const base = values.url.replace(/\/+$/, '');
const overview = `${base}/g/100000000000000001`;

let failed = false;
function check(condition, label) {
  console.log(`${condition ? '✓' : '✗'} ${label}`);
  if (!condition) failed = true;
}

const browser = await chromium.launch();
const page = await browser.newPage();

const health = await page.request.get(`${base}/api/health`);
check(health.ok(), `Healthcheck antwortet (${health.status()})`);

// Sofort-Meldungen: ohne gültige Signatur nimmt das Dashboard nichts an
const pushTwitch = await page.request.post(`${base}/api/push/twitch`, { data: '{"subscription":{"type":"stream.online"}}', headers: { 'content-type': 'application/json', 'twitch-eventsub-message-id': 'x', 'twitch-eventsub-message-timestamp': new Date().toISOString(), 'twitch-eventsub-message-signature': 'sha256=00', 'twitch-eventsub-message-type': 'notification' } });
check(pushTwitch.status() === 403, `Twitch-Push ohne gültige Signatur wird abgelehnt (${pushTwitch.status()})`);
const pushYt = await page.request.get(`${base}/api/push/youtube?hub.mode=subscribe&hub.challenge=abc&hub.topic=${encodeURIComponent('https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCzzzzzzzzzzzzzzzzzzzzzz')}`);
check(pushYt.status() === 404, `YouTube-Abo für unbekannten Kanal wird nicht bestätigt (${pushYt.status()})`);

await page.goto(`${base}/api/auth/demo`);
check(page.url().endsWith('/servers'), 'Demo-Login leitet zur Server-Auswahl');

await page.goto(overview);
const allgemein = page.getByRole('switch', { name: /Allgemein/ });
const before = await allgemein.getAttribute('aria-checked');
check(before === 'true', 'Modul „Allgemein“ ist standardmäßig an');

const plannedCards = page.locator('li', { hasText: 'Kommt in Modul' });
if ((await plannedCards.count()) > 0) {
  const name = (await plannedCards.first().locator('h3').textContent())?.trim();
  check(await plannedCards.first().getByRole('switch').isDisabled(), `Geplantes Modul „${name}“ lässt sich noch nicht schalten`);
}

async function toggleAndVerify(expected) {
  await allgemein.click();
  await page.waitForFunction(
    (value) => document.querySelector('[role=switch][aria-label^="Allgemein"]')?.getAttribute('aria-checked') === value,
    expected,
  );
  await page.waitForTimeout(500);
  await page.reload();
  const after = await page.getByRole('switch', { name: /Allgemein/ }).getAttribute('aria-checked');
  check(after === expected, `Nach Reload ist „Allgemein“ ${expected === 'true' ? 'an' : 'aus'}`);
}
await toggleAndVerify('false');
await toggleAndVerify('true');

// ── Modul 1: Logging ────────────────────────────────────────────────────────
await page.goto(`${overview}/logging`);
check(await page.getByRole('heading', { name: 'Logging' }).isVisible(), 'Logging-Seite lädt');
// Fehler von Philip: Nach dem Speichern sprangen Auswahlfelder auf den alten Wert zurück (ohne Neuladen prüfen!)
for (const label of ['# nachrichten-log', '# mod-log']) {
  await page.selectOption('#defaultChannelId', { label });
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.waitForTimeout(700);
}
check((await page.inputValue('#defaultChannelId')) === '100000000000000028', 'Nach dem Speichern bleibt die Auswahl stehen (kein Zurückspringen)');
await page.selectOption('#defaultChannelId', { label: '# mod-log' });
await page.selectOption('select[name="cat.messages.channelId"]', { label: '# nachrichten-log' });
const voice = page.locator('input[name="cat.voice.enabled"]');
if (await voice.isChecked()) await voice.click();
// „Gespeichert“ steht noch vom Durchlauf oben da – auf die Antwort des Servers warten, sonst lädt der Test zu früh neu
await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/logging')), page.getByRole('button', { name: 'Speichern' }).click()]);
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.inputValue('#defaultChannelId')) === '100000000000000028', 'Standard-Log-Kanal gespeichert');
check(
  (await page.inputValue('select[name="cat.messages.channelId"]')) === '100000000000000029',
  'Eigener Kanal für Nachrichten gespeichert',
);
check(!(await page.locator('input[name="cat.voice.enabled"]').isChecked()), 'Kategorie Voice ausgeschaltet gespeichert');
const logSwitch = page.getByRole('switch', { name: /Logging (ein|aus)schalten/ });
if ((await logSwitch.getAttribute('aria-checked')) !== 'true') {
  await logSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Logging"]')?.getAttribute('aria-checked') === 'true');
}
await page.waitForTimeout(400);
await page.reload();
check((await page.getByRole('switch', { name: /Logging (ein|aus)schalten/ }).getAttribute('aria-checked')) === 'true', 'Logging-Modul eingeschaltet');
// Zurücksetzen, damit der Test wiederholbar ist
await page.locator('input[name="cat.voice.enabled"]').click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
// 0.85.0: einzelne Ereignisse und Ausnahmen (Wunsch Philip: „mehr auswählen“)
const editedChip = page.locator('label', { has: page.locator('input[name="cat.messages.ev.edited"]') });
await editedChip.click();
const roleChips = page.getByTestId('logging-ignored-roles').locator('label');
const hasRoles = (await roleChips.count()) > 0;
if (hasRoles) await roleChips.first().click();
await page.fill('input[name="ignoredUserIds"]', '<@100000000000000777>, 100000000000000778 kaputt');
await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/logging')), page.getByRole('button', { name: 'Speichern' }).click()]);
await page.reload();
check(!(await page.locator('input[name="cat.messages.ev.edited"]').isChecked()) && (await page.locator('input[name="cat.messages.ev.deleted"]').isChecked()), 'Logging: einzelnes Ereignis („Bearbeitet“) ausgeschaltet gespeichert');
check((await page.inputValue('input[name="ignoredUserIds"]')) === '100000000000000777, 100000000000000778', 'Logging: ausgenommene Mitglieder gespeichert (IDs aus Erwähnungen gelesen)');
if (hasRoles) check(await page.getByTestId('logging-ignored-roles').locator('input').first().isChecked(), 'Logging: ausgenommene Rolle gespeichert');
// zurück
await page.locator('label', { has: page.locator('input[name="cat.messages.ev.edited"]') }).click();
if (hasRoles) await page.getByTestId('logging-ignored-roles').locator('label').first().click();
await page.fill('input[name="ignoredUserIds"]', '');
await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/logging')), page.getByRole('button', { name: 'Speichern' }).click()]);

// ── Modul 2: Moderation ─────────────────────────────────────────────────────
await page.goto(`${overview}/moderation`);
check(await page.getByRole('heading', { name: 'Moderation' }).isVisible(), 'Moderations-Seite lädt');
// Einfach/Erweitert + Erklärungen beim Drüberfahren (Issue #5)
check(!(await page.getByRole('heading', { name: /^Ausnahmen/ }).isVisible()), 'Einfacher Modus: erweiterte Bereiche ausgeblendet');
await page.getByRole('button', { name: /Erweitert anzeigen \(\d+\)/ }).click();
check(await page.getByRole('heading', { name: /^Ausnahmen/ }).isVisible(), '„Erweitert anzeigen“ blendet sie ein');
await page.reload();
check(await page.getByRole('heading', { name: /^Ausnahmen/ }).isVisible(), 'Erweitert-Modus bleibt nach dem Neuladen');
await page.waitForFunction(() => document.querySelector('input[name="badWords.enabled"]')?.getAttribute('title'));
{
  const tip = await page.locator('input[name="badWords.enabled"]').getAttribute('title');
  check(tip?.startsWith('Schimpfwörter blockieren') && tip.includes('Klicken zum Ein- oder Ausschalten'), 'Schalter erklärt sich beim Drüberfahren');
  const numTip = await page.locator('input[name="mentionSpam.limit"]').getAttribute('title');
  check(numTip?.includes('Erlaubt: 2 bis 50'), 'Zahlenfeld nennt beim Drüberfahren den erlaubten Bereich');
}
await page.selectOption('#modLogChannelId', { label: '# mod-log' });
const badWords = page.locator('input[name="badWords.enabled"]');
if (!(await badWords.isChecked())) await badWords.click();
await page.fill('textarea[name="badWords.words"]', 'doofwort\n*schimpf*');
await page.getByRole('button', { name: '+ Stufe hinzufügen' }).click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.inputValue('#modLogChannelId')) === '100000000000000028', 'Mod-Log-Kanal gespeichert');
// Kanäle per Knopf (0.83.0): vorhandener #mod-log wird erkannt, eingetragen und gleich gespeichert
await page.selectOption('#modLogChannelId', '');
await page.getByRole('button', { name: /^Kanal erstellen/ }).click();
await page.getByText('#mod-log gab es schon').waitFor();
check((await page.inputValue('#modLogChannelId')) === '100000000000000028', '„✨ Erstellen“ erkennt den vorhandenen #mod-log und wählt ihn aus');
await page.waitForTimeout(600);
await page.reload();
check((await page.inputValue('#modLogChannelId')) === '100000000000000028', '„✨ Erstellen“ speichert gleich mit');
check((await page.inputValue('textarea[name="badWords.words"]')) === 'doofwort\n*schimpf*', 'Schimpfwort-Liste gespeichert');
check((await page.locator('input[name^="esc."][name$=".warns"]').count()) === 3, 'Dritte Eskalationsstufe gespeichert');
// Aufräumen: dritte Stufe wieder entfernen
await page.getByRole('button', { name: 'Entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
// Automod verbessert (Issue #5): verschleierte Wörter, eingebaute Liste, doppelte Nachrichten, Fluten, Rückmeldung
check(await page.locator('input[name="badWords.smart"]').isChecked(), 'Verschleierte Schreibweisen sind ab Werk an');
check(await page.locator('input[name="spam.escalate"]').isChecked(), 'Spam-Stufen (Verwarnung → Timeout → länger) sind ab Werk an');
check((await page.getByText('Noch keine Rückmeldung vom Bot').count()) === 1, 'AutoMod-Status: ohne Bot ehrlicher Hinweis');
await page.locator('input[name="badWords.useDefaultList"]').check();
await page.fill('input[name="spam.duplicates"]', '4');
await page.getByRole('switch', { name: 'Emoji- und Zeilen-Fluten' }).click();
await page.fill('input[name="flood.maxEmojis"]', '8');
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.locator('input[name="badWords.useDefaultList"]').isChecked()) &&
    (await page.inputValue('input[name="spam.duplicates"]')) === '4' &&
    (await page.getByRole('switch', { name: 'Emoji- und Zeilen-Fluten' }).isChecked()) &&
    (await page.inputValue('input[name="flood.maxEmojis"]')) === '8',
  'Automod: eingebaute Liste, doppelte Nachrichten und Fluten gespeichert',
);
await page.getByRole('switch', { name: 'Emoji- und Zeilen-Fluten' }).click();
await page.locator('input[name="badWords.useDefaultList"]').uncheck();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
// Geschützte Kanäle & Rollen (Issue #5): Vorschlag „Admin“ (hat Administrator) übernehmen, speichern, zurück
{
  const suggest = page.getByLabel('Vorschläge zum Schützen');
  check((await suggest.getByText(/@Admin/).count()) === 1, 'Geschützte Rollen: Admin-Rolle wird vorgeschlagen');
  await suggest.getByRole('button', { name: 'Vorschläge übernehmen' }).click();
  await page.locator('label:has(input[name="protection.roleIds"])', { hasText: 'Moderator' }).click();
  // Auf die Antwort des Servers warten – „Gespeichert“ steht vom vorigen Speichern evtl. noch da (wackeliger Test)
  await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST' && r.status() === 200), page.getByRole('button', { name: 'Speichern' }).click()]);
  await page.waitForTimeout(300);
  await page.reload();
  const checked = await page.locator('input[name="protection.roleIds"]:checked').evaluateAll((els) => els.map((e) => e.value));
  check(checked.includes('100000000000000011') && checked.includes('100000000000000012') && (await page.getByLabel('Vorschläge zum Schützen').count()) === 0, 'Geschützte Rollen gespeichert, Vorschlag verschwindet');
  check(await page.locator('input[name="protection.autoFix"]').isChecked(), '„Rechte sofort wiederherstellen“ ist ab Werk an');
  for (const label of ['Admin', 'Moderator']) await page.locator('label:has(input[name="protection.roleIds"])', { hasText: label }).first().click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText(/Gespeichert/).waitFor();
}

await page.goto(`${overview}/moderation/faelle`);
check((await page.locator('tbody tr').count()) === 6, 'Fall-Liste zeigt die 6 Demo-Fälle');
await page.goto(`${overview}/moderation/faelle?q=lukas`);
check((await page.locator('tbody tr').count()) === 4, 'Suche nach „lukas“ findet 4 Fälle');
await page.goto(`${overview}/moderation/faelle?typ=BAN`);
check((await page.locator('tbody tr').count()) === 1, 'Filter „Bann“ findet 1 Fall');

// ── Modul 3: Server-Schutz ──────────────────────────────────────────────────
await page.goto(`${overview}/schutz`);
check(await page.getByRole('heading', { name: 'Server-Schutz' }).isVisible(), 'Schutz-Seite lädt');
await page.selectOption('#alertChannelId', { label: '# mod-chat' });
for (const name of ['antiNuke.enabled', 'verification.enabled']) {
  const box = page.locator(`input[name="${name}"]`);
  if (!(await box.isChecked())) await box.click();
}
await page.fill('input[name="antiNuke.threshold"]', '4');
await page.selectOption('select[name="verification.roleId"]', { label: '@ Community' });
await page.selectOption('select[name="verification.channelId"]', { label: '# regeln' });
await page.selectOption('select[name="verification.mode"]', 'captcha');
const unverified = page.locator('input[name="verification.removeRoleIds"]').first();
if (!(await unverified.isChecked())) await page.locator('label:has(input[name="verification.removeRoleIds"])').first().click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.inputValue('input[name="antiNuke.threshold"]')) === '4', 'Anti-Nuke-Schwelle gespeichert');
check((await page.inputValue('select[name="verification.mode"]')) === 'captcha', 'Captcha-Modus gespeichert');
check(await page.locator('input[name="verification.removeRoleIds"]').first().isChecked(), 'Verifizierung: Rolle zum Entziehen gespeichert');
check(await page.locator('input[name="antiNuke.enabled"]').isChecked(), 'Anti-Nuke eingeschaltet gespeichert');
await page.getByRole('button', { name: 'Panel jetzt in den Kanal senden' }).click();
await page.getByText('Panel wird gesendet').waitFor();
check(true, '„Panel senden“ geht als Auftrag an den Bot');
// Spam-Sperre (0.82.0): Einstellungen speichern + Notfall-Knopf
{
  const box = page.locator('input[name="spamLock.enabled"]');
  if (!(await box.isChecked())) await box.click();
  await page.fill('input[name="spamLock.messages"]', '25');
  await page.fill('input[name="spamLock.minUsers"]', '3');
  await page.fill('input[name="spamLock.slowmodeSeconds"]', '30');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.reload();
  check(
    (await page.locator('input[name="spamLock.enabled"]').isChecked()) &&
      (await page.inputValue('input[name="spamLock.messages"]')) === '25' &&
      (await page.inputValue('input[name="spamLock.slowmodeSeconds"]')) === '30' &&
      (await page.locator('input[name="spamLock.pauseInvites"]').isChecked()),
    'Spam-Sperre: Schwelle, Langsam-Modus und „Einladungen pausieren“ gespeichert',
  );
  const panic = page.getByTestId('spam-lock-panic');
  check((await panic.getByText('30 s').count()) === 1, 'Notfall-Karte zeigt den eingestellten Langsam-Modus');
  await panic.getByRole('button', { name: '🔒 Server jetzt sperren' }).click();
  await page.getByText('Server wird gesperrt').waitFor();
  check(true, '„Server jetzt sperren“ geht als Auftrag an den Bot');
}
// Rechte-Check (Issue #5): Funde verständlich, „Nur lesen“ per Klick
{
  const findings = page.getByRole('list', { name: 'Funde im Rechte-Check' });
  check(
    (await findings.getByText('Jedes Mitglied hat „@everyone erwähnen“').count()) === 1 && (await findings.getByText('Rolle „Admin“ hat Administrator').count()) === 1,
    'Rechte-Check: @everyone mit gefährlichem Recht und Admin-Rolle werden gemeldet',
  );
  check(await page.locator('input[name="permWarnings"]').isChecked(), 'Rechte-Warnung ist ab Werk an');
  const list = page.getByRole('list', { name: 'Kanäle: Nur lesen' });
  check((await list.getByRole('button', { name: '#regeln: wieder beschreibbar machen' }).count()) === 1, '#regeln ist „Nur lesen“');
  await list.getByRole('button', { name: '#allgemein: auf Nur lesen stellen' }).click();
  await page.getByText('#allgemein: Nur lesen: Mitglieder können hier nicht mehr schreiben.').waitFor();
  await page.reload();
  check((await page.getByRole('button', { name: '#allgemein: wieder beschreibbar machen' }).count()) === 1, '„Nur lesen“ per Klick gesetzt und gespeichert');
  await page.getByRole('button', { name: '#allgemein: wieder beschreibbar machen' }).click();
  await page.getByText('#allgemein: Mitglieder können hier wieder schreiben.').waitFor();
  check(true, '„Nur lesen“ lässt sich wieder ausschalten');
}

// ── Modul 4: Willkommen & Rollen ────────────────────────────────────────────
await page.goto(`${overview}/willkommen`);
check(await page.getByRole('heading', { name: 'Willkommen & Rollen' }).isVisible(), 'Willkommen-Seite lädt');
const welcomeOn = page.locator('input[name="welcome.enabled"]');
if (!(await welcomeOn.isChecked())) await welcomeOn.click();
await page.selectOption('select[name="welcome.channelId"]', { label: '# allgemein' });
await page.selectOption('select[name="card.style"]', 'mint');
const firstTitle = page.locator('input[maxlength="256"]').first();
await firstTitle.fill('Moin {user.name}!');
check(await page.getByText('Moin Anna!').first().isVisible(), 'Live-Vorschau ersetzt Platzhalter sofort');
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.inputValue('select[name="card.style"]')) === 'mint', 'Bild-Stil gespeichert');
check((await page.locator('input[maxlength="256"]').first().inputValue()) === 'Moin {user.name}!', 'Embed-Titel gespeichert');

// Bild vom PC hochladen (kleines PNG) → als Hintergrund speichern → in „Bilder“ sehen und löschen
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const uploadInput = page.getByTestId('image-upload').first();
await uploadInput.setInputFiles({ name: 'falsch.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload=alert(1)>') });
await page.getByText('Nur PNG, JPG, GIF oder WebP.').waitFor();
check(true, 'Upload prüft den echten Dateityp (getarnte Datei abgelehnt)');
await uploadInput.setInputFiles({ name: 'hintergrund.png', mimeType: 'image/png', buffer: png });
await page.getByText('Eigenes Bild hochgeladen').first().waitFor();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
const bgValue = await page.inputValue('input[name="card.backgroundUrl"]');
check(/^upload:[a-z0-9]+$/.test(bgValue), 'Hochgeladenes Hintergrundbild gespeichert');
const imgRes = await page.request.get(`${base}/api/uploads/${bgValue.slice(7)}`);
check(imgRes.ok() && imgRes.headers()['content-type'] === 'image/png', 'Bild wird angemeldeten Admins angezeigt');
const anon = await (await browser.newContext()).request.get(`${base}/api/uploads/${bgValue.slice(7)}`);
check(anon.status() === 404, 'Ohne Anmeldung ist das Bild nicht abrufbar');
await page.goto(`${overview}/vorlagen/bilder`);
check((await page.locator('img[alt="hintergrund.png"]').count()) >= 1, 'Bild erscheint unter „Vorlagen → Bilder“');
await page.goto(`${overview}/willkommen`);
await page.getByRole('button', { name: 'Entfernen' }).first().click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.goto(`${overview}/vorlagen/bilder`);
const imagesBefore = await page.getByRole('button', { name: 'Löschen' }).count();
await page.getByRole('button', { name: 'Löschen' }).first().click();
for (let i = 0; i < 10 && (await page.getByRole('button', { name: 'Löschen' }).count()) !== imagesBefore - 1; i++) {
  await page.waitForTimeout(500);
  await page.reload();
}
check((await page.getByRole('button', { name: 'Löschen' }).count()) === imagesBefore - 1, 'Bild lässt sich löschen');

await page.goto(`${overview}/willkommen/panels?panel=neu`);
await page.fill('input[name="name"]', 'Spiele');
await page.selectOption('select[name="channelId"]', { label: '# regeln' });
await page.getByRole('button', { name: '+ Rolle' }).click();
await page.locator('label:has(input[name="removeOnPick"])').last().click();
await page.getByRole('button', { name: 'Speichern' }).click();
await page.waitForURL(/panel=c/);
check(await page.locator('input[name="removeOnPick"]').last().isChecked(), 'Rollen-Panel: „beim Auswählen entziehen“ gespeichert');
check((await page.locator('select[name^="role."][name$=".id"]').count()) === 2, 'Rollen-Panel mit 2 Rollen gespeichert');
await page.getByRole('button', { name: 'In Discord senden' }).click();
await page.getByText('Panel wird gesendet').waitFor();
check(true, 'Rollen-Panel „In Discord senden“ geht als Auftrag an den Bot');
await page.getByRole('button', { name: 'Panel löschen' }).click();
await page.waitForURL(/willkommen\/panels$/);
check(true, 'Rollen-Panel lässt sich löschen');

// ── Eigene Sprachkanäle (Temp-Voice) ────────────────────────────────────────
await page.goto(`${overview}/tempvoice`);
check(await page.getByRole('heading', { name: 'Eigene Sprachkanäle' }).isVisible(), 'Seite „Eigene Sprachkanäle“ lädt');
const hubRows = page.locator('select[name$=".channelId"][name^="hub."]');
if ((await hubRows.count()) === 0) await page.getByRole('button', { name: '+ Erstell-Kanal' }).click();
await page.selectOption('select[name="hub.0.channelId"]', { label: '🔊 ➕ Kanal erstellen' });
await page.selectOption('select[name="hub.0.categoryId"]', { label: '📁 🎙️ Eigene Sprachkanäle' });
await page.fill('input[name="hub.0.nameTemplate"]', '🎧 {user}s Raum');
await page.fill('input[name="deleteAfterSec"]', '20');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
check((await page.inputValue('select[name="hub.0.channelId"]')) === '100000000000000041', 'Erstell-Kanal bleibt nach dem Speichern stehen');
await page.reload();
check((await page.inputValue('select[name="hub.0.categoryId"]')) === '100000000000000040', 'Kategorie für neue Kanäle gespeichert');
check((await page.inputValue('input[name="hub.0.nameTemplate"]')) === '🎧 {user}s Raum', 'Namensvorlage gespeichert');
check((await page.inputValue('input[name="deleteAfterSec"]')) === '20', 'Lösch-Verzögerung gespeichert');
await page.getByRole('button', { name: 'Automatisch anlegen' }).click();
await page.getByText(/Wird angelegt|nicht erreichbar/).filter({ visible: true }).first().waitFor();
check(true, '„Automatisch anlegen“ geht als Auftrag an den Bot');

// ── Modul 5: Tickets ────────────────────────────────────────────────────────
await page.goto(`${overview}/tickets`);
check(await page.getByRole('heading', { name: 'Tickets' }).first().isVisible(), 'Ticket-Seite lädt');
const teamChip = page.locator('input[name="teamRoleIds"]').first();
if (!(await teamChip.isChecked())) await page.locator('label:has(input[name="teamRoleIds"])').first().click();
await page.selectOption('#logChannelId', { label: '# mod-log' });
const autoClose = page.locator('input[name="autoClose.enabled"]');
if (!(await autoClose.isChecked())) await autoClose.click();
await page.fill('input[name="autoClose.hours"]', '24');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
check((await page.inputValue('#logChannelId')) === '100000000000000028', 'Ticket-Log-Kanal bleibt nach dem Speichern stehen');
await page.reload();
check(await page.locator('input[name="teamRoleIds"]').first().isChecked(), 'Team-Rolle gespeichert');
check((await page.inputValue('input[name="autoClose.hours"]')) === '24', 'Automatisches Schließen gespeichert');

await page.goto(`${overview}/tickets/panels?panel=neu`);
await page.fill('input[name="name"]', 'Support-Test');
await page.selectOption('select[name="channelId"]', { label: '# support' });
await page.getByRole('button', { name: '+ Grund' }).click();
await page.locator('[data-reason]').last().getByRole('button', { name: '+ Frage' }).click();
await page.locator('[data-reason]').last().getByLabel('Frage 1').fill('Wie heißt du im Spiel?');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.waitForURL(/panel=c/);
check((await page.locator('[data-reason]').count()) === 3, 'Ticket-Panel mit 3 Gründen gespeichert');
check((await page.locator('[data-reason]').last().getByLabel('Frage 1').inputValue()) === 'Wie heißt du im Spiel?', 'Formular-Frage gespeichert');
await page.getByRole('button', { name: 'In Discord senden' }).click();
await page.getByText(/Panel wird gesendet|nicht erreichbar/).filter({ visible: true }).first().waitFor();
check(true, 'Ticket-Panel „In Discord senden“ geht als Auftrag an den Bot');
await page.getByRole('button', { name: 'Panel löschen' }).click();
await page.waitForURL(/tickets\/panels$/);

await page.goto(`${overview}/tickets/liste`);
check((await page.locator('tbody tr').count()) >= 3, 'Ticket-Liste zeigt die Demo-Tickets');
await page.goto(`${overview}/tickets/liste?status=offen`);
check((await page.locator('tbody tr').count()) >= 1 && (await page.getByText('geschlossen', { exact: true }).count()) === 0, 'Filter „Offen“ zeigt nur offene Tickets');
await page.goto(`${overview}/tickets/liste?status=geschlossen`);
await page.getByRole('link', { name: 'Verlauf →' }).first().click();
await page.waitForURL(/tickets\/c/);
check((await page.locator('iframe[sandbox=""]').count()) === 1, 'Verlauf wird im abgeschotteten Rahmen angezeigt');

// ── Modul 6: Teams / Bewerbungssystem ───────────────────────────────────────
await page.goto(`${overview}/team/einstellungen`);
check(await page.getByRole('heading', { name: 'Teams' }).first().isVisible(), 'Team-Seite lädt');
const teamSwitch = page.getByRole('switch', { name: /Teams (ein|aus)schalten/ });
if ((await teamSwitch.getAttribute('aria-checked')) !== 'true') {
  await teamSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Teams"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
await page.selectOption('#logChannelId', { label: '# mod-log' });
const reviewerChip = page.locator('input[name="reviewerRoleIds"]').first();
if (!(await reviewerChip.isChecked())) await page.locator('label:has(input[name="reviewerRoleIds"])').first().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(await page.locator('input[name="reviewerRoleIds"]').first().isChecked(), 'Prüfer-Rolle gespeichert');
{
  // Neuer Kanal per Knopf: landet im Ordner „🤖 Moin Julia“ und wird ausgewählt
  await page.getByRole('button', { name: /^Kanal erstellen/ }).nth(1).click();
  await page.getByText('#bewerbungen erstellt im Ordner „🤖 Moin Julia“').waitFor();
  const picked = await page.locator('#panelChannelId').evaluate((el) => el.options[el.selectedIndex]?.textContent ?? '');
  check(picked.includes('bewerbungen'), '„✨ Erstellen“ legt #bewerbungen im Ordner an und wählt ihn aus');
  await page.waitForTimeout(600);
}

const posTitle = `Event-Team ${Date.now() % 1e6}`;
await page.goto(`${overview}/team/stellen?stelle=neu`);
await page.fill('input[name="title"]', posTitle);
await page.locator('[data-field]').first().getByLabel('Frage 1').fill('Welche Events würdest du planen?');
// Bewerbungsfragen aus Text: erkennen, Feldart automatisch, anhängen
const fieldsBefore = await page.locator('[data-field]').count();
await page.getByText('📋 Fragen aus Text übernehmen', { exact: true }).click();
await page.getByLabel('Bewerbungstext').fill('1. Wann bist du online? (morgens / abends)\n2. Hast du schon Erfahrung im Team?\nDanke!');
await page.getByRole('button', { name: 'Fragen erkennen' }).click();
const erkannt = page.getByLabel('Erkannte Fragen');
check((await erkannt.getByText('Auswahl / Ankreuzen').isVisible()) && (await erkannt.getByText('Ja/Nein').isVisible()) && (await erkannt.getByText('Optionen: morgens · abends').isVisible()), 'Bewerbungsfragen aus Text: Fragen und Feldart erkannt');
await erkannt.getByRole('button', { name: 'Anhängen (2)' }).click();
check(await page.locator('[data-field]').nth(fieldsBefore + 1).waitFor().then(async () => (await page.locator('[data-field]').count()) === fieldsBefore + 2, () => false), 'Erkannte Fragen werden angehängt');
await page.getByRole('button', { name: 'Stelle speichern' }).click();
await page.waitForURL(/stelle=c/);
check((await page.inputValue('input[name="title"]')) === posTitle, 'Stelle gespeichert');

// Öffentliche Bewerbungsseite → bewerben → doppelt geht nicht
await page.goto(`${base}/bewerben/100000000000000001`);
check(await page.getByText(posTitle).isVisible(), 'Stelle erscheint auf der öffentlichen Bewerbungsseite');
await page.locator('li', { hasText: posTitle }).getByRole('link', { name: 'Jetzt bewerben' }).click();
await page.waitForURL(/bewerben\/100000000000000001\/c/);
const formFields = page.locator('form input:not([type=file]), form textarea, form select');
for (let i = 0; i < (await formFields.count()); i++) {
  const el = formFields.nth(i);
  const tagName = await el.evaluate((e) => e.tagName);
  if (tagName === 'SELECT') await el.selectOption({ index: 1 });
  else await el.fill('Ein Quiz-Abend, ein Minecraft-Bauwettbewerb und ein gemütlicher Filmabend im Voice!');
}
await page.getByRole('button', { name: 'Bewerbung abschicken' }).click();
await page.getByText(/Bewerbung abgeschickt!|❌/).first().waitFor();
check(await page.getByText('Bewerbung abgeschickt!').isVisible(), 'Bewerbung abgeschickt (Erfolgsmeldung sichtbar)');
await page.reload();
check(await page.getByText(/schon beworben/).isVisible(), 'Zweite Bewerbung auf dieselbe Stelle wird abgelehnt');
await page.goto(`${base}/bewerben/100000000000000001`);
check(await page.getByRole('heading', { name: 'Meine Bewerbungen' }).isVisible(), '„Meine Bewerbungen“ zeigt den Status');

// Posteingang → übernehmen, Tag, Notiz, Gespräch, annehmen mit Probezeit
await page.goto(`${overview}/team`);
await page.getByRole('link', { name: new RegExp(posTitle) }).first().click();
await page.waitForURL(/team\/bewerbung\//);
await page.getByRole('button', { name: '🙋 Übernehmen' }).click();
await page.getByText('Du bearbeitest diese Bewerbung jetzt.').waitFor();
await page.selectOption('#app-tag', 'suitable');
await page.getByText('Tag gesetzt.').waitFor();
await page.fill('#app-note', 'Klingt super motiviert.');
await page.getByRole('button', { name: 'Notiz speichern' }).click();
await page.getByText('Klingt super motiviert.').nth(0).waitFor();
check(true, 'Übernehmen, Tag und Notiz funktionieren');
await page.locator('input[type="datetime-local"]').fill('2030-05-01T18:00');
await page.getByLabel('Ort').fill('🔊 Support-Warteraum');
await page.getByRole('button', { name: '🗓️ Einladen (DM)' }).click();
await page.getByText(/Einladung wird per DM|Gespeichert/).waitFor();
check(true, 'Gesprächseinladung gespeichert');
await page.getByRole('button', { name: '✅ Annehmen' }).click();
await page.getByText(/Angenommen/).first().waitFor();
await page.goto(`${overview}/team?status=accepted`);
check(await page.getByText(posTitle).first().isVisible(), 'Angenommene Bewerbung steht unter „Angenommen“');

// Ablehnen braucht eine Begründung
await page.goto(`${overview}/team`);
await page.locator('a[href*="/team/bewerbung/"]').first().click();
await page.waitForURL(/team\/bewerbung\//);
check(await page.getByRole('button', { name: '❌ Ablehnen' }).isDisabled(), 'Ablehnen ohne Begründung geht nicht');
await page.getByLabel('Begründung').fill('Leider noch zu jung für das Team.');
await page.getByRole('button', { name: '❌ Ablehnen' }).click();
await page.getByText(/Abgelehnt/).first().waitFor();
check(true, 'Ablehnen mit Begründung');
await page.goto(`${overview}/team/probezeit`);
check((await page.getByRole('button', { name: '🎓 Bestanden' }).count()) >= 1, 'Probezeit-Übersicht zeigt laufende Probezeiten');

// ── Modul 7: Social Media ───────────────────────────────────────────────────
await page.goto(`${overview}/alerts`);
const alertsSwitch = page.getByRole('switch', { name: /Social Media (ein|aus)schalten/ });
if ((await alertsSwitch.getAttribute('aria-checked')) !== 'true') {
  await alertsSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Social Media"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check(await page.getByRole('link', { name: /MoinMornhart.*live/ }).isVisible(), 'Social Media: Kanal-Liste mit Live-Anzeige');
await page.goto(`${overview}/alerts?feed=neu`);
await page.locator('label:has(input[value="twitch"])').click();
await page.fill('input[name="input"]', 'kein gültiger name!');
await page.selectOption('select[name="discordChannelId"]', '100000000000000023');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
check(await page.getByText(/kein gültiger Twitch-Name/).waitFor().then(() => true, () => false), 'Ungültiger Twitch-Name wird abgelehnt');
await page.locator('label:has(input[value="youtube"])').click();
await page.fill('input[name="input"]', '@SmokeTestKanal');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.waitForURL(/alerts\?feed=c/);
check(await page.getByRole('link', { name: /SmokeTestKanal/ }).isVisible(), 'YouTube-Kanal per @Handle angelegt');
check((await page.locator('select[name="discordChannelId"]').inputValue()) === '100000000000000023', 'Ziel-Kanal bleibt nach dem Speichern stehen');
await page.getByRole('button', { name: '🧪 Test senden' }).click();
await page.getByText(/Test-Meldung wird gesendet|nicht erreichbar/).filter({ visible: true }).first().waitFor();
check(true, 'Test-Meldung lässt sich auslösen');
await page.getByRole('button', { name: 'Entfernen' }).click();
await page.waitForURL(/\/alerts$/);
check((await page.getByRole('link', { name: /SmokeTestKanal/ }).count()) === 0, 'Kanal lässt sich entfernen');

// Twitch wie GalaxyBot: Darstellung „Kategorie“ (ohne Ziel-Kanal), neue Ping-Rolle, 🔔-Knopf, VoD-Thread
await page.goto(`${overview}/alerts?feed=neu`);
await page.locator('label:has(input[value="twitch"])').click();
await page.fill('input[name="input"]', 'smokegalaxy');
await page.locator('label:has(input[value="category"])').click();
check((await page.locator('select[name="discordChannelId"]').count()) === 0, 'Darstellung „Kategorie“ braucht keinen Ziel-Kanal');
await page.getByLabel('Name der neuen Rolle').fill('Smoke-Ping');
await page.getByRole('button', { name: '+ Neue Rolle anlegen' }).click();
await page.getByText(/Rolle „Smoke-Ping“ angelegt/).waitFor();
check((await page.getByRole('button', { name: '@ Smoke-Ping' }).getAttribute('aria-pressed')) === 'true', 'Neue Ping-Rolle angelegt und ausgewählt');
await page.getByText('Aufzeichnung (VoD) nach dem Stream').click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.waitForURL(/alerts\?feed=c/);
await page.reload();
check(
  (await page.locator('input[value="category"]').isChecked()) && (await page.getByLabel(/Aufzeichnung \(VoD\)/).isChecked()) && (await page.getByLabel(/Benachrichtigungen“ – Mitglieder/).isChecked()),
  'Twitch-Kanal mit Darstellung „Kategorie“, VoD und 🔔-Knopf gespeichert',
);
check(await page.getByRole('link', { name: /smokegalaxy/ }).filter({ hasText: 'Kategorie' }).isVisible(), 'Kanal-Liste zeigt die Darstellung');
await page.getByRole('button', { name: 'Entfernen' }).click();
await page.waitForURL(/\/alerts$/);

await page.goto(`${overview}/alerts/verbindungen`);
const twitchCard = page.locator('.card').filter({ has: page.getByText('Twitch', { exact: true }) });
if (await twitchCard.getByRole('button', { name: 'ändern' }).count()) await twitchCard.getByRole('button', { name: 'ändern' }).click();
check(await twitchCard.getByRole('link', { name: 'Twitch-Entwicklerkonsole' }).isVisible(), 'Verbindungen: Twitch-Anleitung sichtbar');
await twitchCard.locator('input[name="clientId"]').fill('smoketest1234567890abc');
await twitchCard.locator('input[name="clientSecret"]').fill('geheim-smoke-123');
await twitchCard.getByRole('button', { name: 'Prüfen und speichern' }).click();
await twitchCard.getByText(/Twitch ist verbunden/).waitFor();
await page.reload();
check(await page.locator('.card', { hasText: 'Twitch' }).filter({ hasText: 'verbunden' }).first().isVisible(), 'Twitch-Verbindung gespeichert');
check(!(await page.content()).includes('geheim-smoke-123'), 'Secret steht nicht im Klartext auf der Seite');
await twitchCard.getByRole('button', { name: 'ändern' }).click();
await twitchCard.getByRole('button', { name: 'Verbindung entfernen' }).click();
await page.getByText(/Twitch-Verbindung entfernt/).waitFor();
check(true, 'Twitch-Verbindung lässt sich entfernen');
// Eigene Twitch-App nur für diesen Server
{
  const own = page.locator('.card').filter({ hasText: 'Eigene Twitch-App nur für diesen Server' });
  await own.getByRole('button', { name: 'einrichten' }).click();
  await own.locator('input[name="clientId"]').fill('servertwitch1234567890');
  await own.locator('input[name="clientSecret"]').fill('server-geheim-456');
  await own.getByRole('button', { name: 'Prüfen und speichern' }).click();
  await own.getByText(/Eigene Twitch-Verbindung für diesen Server gespeichert/).waitFor();
  await page.reload();
  check(
    (await page.locator('.card').filter({ hasText: 'Eigene Twitch-App nur für diesen Server' }).getByText('verbunden', { exact: true }).count()) === 1 && !(await page.content()).includes('server-geheim-456'),
    'Eigene Twitch-App pro Server gespeichert (Secret nie im Browser)',
  );
  const own2 = page.locator('.card').filter({ hasText: 'Eigene Twitch-App nur für diesen Server' });
  await own2.getByRole('button', { name: 'ändern' }).click();
  await own2.getByRole('button', { name: 'Verbindung entfernen' }).click();
  await page.getByText(/Eigene Twitch-Verbindung entfernt/).waitFor();
}

// ── Modul 8: Level & XP ─────────────────────────────────────────────────────
await page.goto(`${overview}/level`);
const levelSwitch = page.getByRole('switch', { name: /Level & XP (ein|aus)schalten/ });
if ((await levelSwitch.getAttribute('aria-checked')) !== 'true') {
  await levelSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Level"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check((await page.locator('ol[aria-label="Bestenliste"] > li').count()) >= 10, 'Bestenliste zeigt die Mitglieder');
await page.fill('input[name="q"]', 'paul');
await page.getByRole('button', { name: 'Suchen' }).click();
await page.waitForURL(/q=paul/);
check((await page.locator('ol[aria-label="Bestenliste"] > li').count()) === 1 && (await page.locator('ol[aria-label="Bestenliste"] > li').first().innerText()).includes('#12'), 'Suche zeigt den echten Platz');
await page.getByRole('button', { name: 'XP ändern' }).click();
await page.getByLabel('Neue XP').fill('100');
await page.getByRole('button', { name: 'Setzen' }).click();
await page.locator('ol > li', { hasText: 'Level 1' }).first().waitFor();
check(true, 'XP eines Mitglieds setzen (100 XP = Level 1)');

// 0.81.0: Bestenliste Gesamt / Chat / Voice
await page.goto(`${overview}/level`);
await page.getByRole('link', { name: '🎙️ Voice', exact: true }).click();
await page.waitForURL(/art=voice/);
check((await page.locator('ol[aria-label="Bestenliste"] > li').first().innerText()).includes('Voice-Level'), 'Bestenliste: Voice-Level eigene Liste');
await page.getByRole('link', { name: '💬 Chat', exact: true }).click();
await page.waitForURL(/art=text/);
check((await page.locator('ol[aria-label="Bestenliste"] > li').first().innerText()).includes('Chat-Level'), 'Bestenliste: Chat-Level eigene Liste');

await page.goto(`${overview}/level/belohnungen`);
// 0.81.0: eigene Rollen fürs Chat-Level speichern
await page.getByRole('button', { name: '+ Chat-Rolle' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel(/^Chat-Level für Rolle/).count()) === 1, 'Chat-Level-Rolle gespeichert');
await page.getByRole('button', { name: 'Chat-Rolle entfernen' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
const rewardsBefore = await page.getByLabel(/^Level für Belohnung/).count();
await page.getByRole('button', { name: '+ Belohnung' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel(/^Level für Belohnung/).count()) === rewardsBefore + 1, 'Belohnungsrolle gespeichert');
await page.getByRole('button', { name: 'Belohnung entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// 0.80.0: Level-Rollen automatisch erstellen
await page.reload();
const rewardsBase = await page.getByLabel(/^Level für Belohnung/).count();
await page.getByRole('button', { name: '🪄 Level-Rollen erstellen' }).click();
await page.getByLabel('Level für die Rollen').fill('77, 88');
await page.getByLabel('Name der Level-Rollen').fill('Stufe {level}');
check((await page.getByRole('list', { name: 'Vorschau' }).innerText()).includes('Stufe 88'), 'Level-Rollen: Vorschau zeigt die Namen');
await page.getByRole('button', { name: '2 Rolle(n) erstellen' }).click();
await page.getByText(/2 Rolle\(n\) angelegt/).waitFor();
await page.waitForURL(/neu=/);
await page.waitForFunction((n) => document.querySelectorAll('input[aria-label^="Level für Belohnung"]').length === n, rewardsBase + 2).catch(() => undefined);
check((await page.getByLabel(/^Level für Belohnung/).count()) === rewardsBase + 2, 'Level-Rollen erscheinen ohne Neuladen im Formular');
await page.reload();
check((await page.getByLabel(/^Level für Belohnung/).count()) === rewardsBase + 2, 'Level-Rollen erstellt und als Belohnung eingetragen');
await page.getByRole('button', { name: 'Belohnung entfernen' }).last().click();
await page.getByRole('button', { name: 'Belohnung entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// 0.85.1: Freischalt-Kanäle je Level (Text-Chat + Sprachkanal, nur ab dem Level sichtbar)
await page.goto(`${overview}/level`);
await page.getByTestId('level-roles-shortcuts').getByRole('link', { name: '🔓 Level-Kanäle erstellen' }).click();
await page.waitForURL(/kanaele=1/);
await page.getByLabel('Level für die Kanäle').fill('4');
check((await page.getByRole('list', { name: 'Vorschau der Level-Kanäle' }).innerText()).includes('level-4-chat'), 'Level-Kanäle: Vorschau zeigt Text-Chat');
await page.getByRole('button', { name: '2 Kanäle erstellen' }).click();
check(await page.getByText(/2 Level-Kanal\/Kanäle im Ordner/).waitFor().then(() => true, () => false), 'Level-Kanäle per Knopf erstellt (Rolle „Level 4“ automatisch)');
await page.reload();
const lvl4 = page.locator('input[aria-label^="Level für Belohnung"]');
const lvlValues = await lvl4.evaluateAll((els) => els.map((e) => e.value));
check(lvlValues.includes('4'), 'Level-Kanäle: Rolle „Level 4“ als Belohnung eingetragen');
await page.getByRole('button', { name: 'Belohnung entfernen' }).nth(lvlValues.indexOf('4')).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();

await page.goto(`${overview}/level/einstellungen`);
await page.selectOption('select[name="levelUpMode"]', 'channel');
// Ein früher gespeicherter Kanal bleibt erhalten – darum hier ausdrücklich leeren
await page.selectOption('select[name="levelUpChannelId"]', '');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
check(await page.getByText('Bitte einen Kanal für die Level-up-Meldung wählen.').waitFor().then(() => true, () => false), 'Level-up „fester Kanal“ ohne Kanal wird abgelehnt');
await page.selectOption('#levelUpChannelId', '100000000000000023');
const publicSwitch = page.getByRole('switch', { name: 'Öffentliche Rangliste' });
if (!(await publicSwitch.isChecked())) await publicSwitch.click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.locator('#levelUpChannelId').inputValue()) === '100000000000000023', 'Level-up-Kanal bleibt gespeichert');
const anonCtx = await browser.newContext();
const anonPage = await anonCtx.newPage();
const pub = await anonPage.goto(`${base}/rangliste/100000000000000001`);
check(pub?.status() === 200 && (await anonPage.getByRole('heading', { name: /Moin Demo-Server/ }).isVisible()), 'Öffentliche Rangliste ohne Anmeldung erreichbar');
await page.getByRole('switch', { name: 'Öffentliche Rangliste' }).click();
await page.selectOption('select[name="levelUpMode"]', 'current');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
check((await anonPage.goto(`${base}/rangliste/100000000000000001`))?.status() === 404, 'Ausgeschaltete Rangliste ist nicht erreichbar');
await anonCtx.close();
// 0.83.1: Knopf „Eigenen Level-up-Kanal erstellen“ ist auch ohne „fester Kanal“ sichtbar
await page.reload();
await page.getByRole('button', { name: '✨ Eigenen Level-up-Kanal erstellen' }).click();
await page.getByText('#level-ups erstellt im Ordner').waitFor();
check((await page.inputValue('select[name="levelUpMode"]')) === 'channel', '„Eigenen Level-up-Kanal erstellen“ legt #level-ups an und stellt auf „fester Kanal“ um');
await page.waitForTimeout(600);
await page.selectOption('select[name="levelUpMode"]', 'current');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();

// ── Modul 9: Community ──────────────────────────────────────────────────────
await page.goto(`${overview}/community`);
const communitySwitch = page.getByRole('switch', { name: /Community (ein|aus)schalten/ });
if ((await communitySwitch.getAttribute('aria-checked')) !== 'true') {
  await communitySwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Community"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check(await page.getByText(/Stand: \d+ · Rekord: \d+/).isVisible(), 'Community: Zähl-Stand wird angezeigt');
const starSwitch = page.getByRole('switch', { name: 'Starboard an' });
if (!(await starSwitch.isChecked())) await starSwitch.click();
await page.selectOption('[id="starboard.channelId"]', '');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
check(await page.getByText(/Bitte einen Kanal wählen für: .*Starboard/).waitFor().then(() => true, () => false), 'Starboard ohne Kanal wird abgelehnt');
await page.selectOption('[id="starboard.channelId"]', '100000000000000024');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.locator('[id="starboard.channelId"]').inputValue()) === '100000000000000024' && (await page.getByRole('switch', { name: 'Starboard an' }).isChecked()), 'Starboard-Einstellungen bleiben gespeichert');

// Vorschläge wie GalaxyBot: Hauptbereich mit Team-Kanal, weiterer Bereich, Knopf „Vorschlag einreichen“
const suggestSwitch = page.getByRole('switch', { name: 'Vorschläge an' });
if (!(await suggestSwitch.isChecked())) await suggestSwitch.click();
await page.locator('[id="suggestions.channelId"]').selectOption({ index: 1 });
await page.locator('[id="suggestions.staffChannelId"]').selectOption({ index: 2 });
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.locator('[id="suggestions.staffChannelId"]').inputValue()) !== '', 'Vorschläge: Team-Kanal zum Entscheiden gespeichert');
// Abstimmungen in eigenem Kanal + fester Umfrage-Kanal (Issue #7)
await page.locator('[id="suggestions.voteChannelId"]').selectOption({ label: '# memes' });
await page.locator('[id="polls.channelId"]').selectOption({ label: '# clips' });
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.locator('[id="suggestions.voteChannelId"]').inputValue()) === '100000000000000025' && (await page.locator('[id="polls.channelId"]').inputValue()) === '100000000000000024',
  'Abstimmungs-Kanal für Vorschläge und Umfrage-Kanal gespeichert',
);
await page.locator('[id="suggestions.voteChannelId"]').selectOption({ index: 0 });
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
await page.getByRole('button', { name: '📊 Abstimmungs-Kanal anlegen' }).click();
check(await page.getByText(/angelegt und eingetragen/).waitFor().then(() => true, () => false), '„Abstimmungs-Kanal anlegen“ legt den Kanal an und trägt ihn ein');
await page.goto(`${overview}/community/vorschlaege`);
const boardsCard = page.getByRole('region', { name: /Bereiche & Knopf zum Einreichen/ });
if ((await boardsCard.getByLabel(/^Name von Bereich/).count()) === 0) {
  await boardsCard.getByRole('button', { name: '+ Bereich hinzufügen' }).click();
  await boardsCard.getByLabel('Name von Bereich 2').fill('Stream-Ideen');
  await boardsCard.getByLabel('Vorschlags-Kanal').first().selectOption({ index: 1 });
  await boardsCard.getByRole('button', { name: 'Bereiche speichern' }).click();
  await boardsCard.getByText(/Gespeichert/).waitFor();
  await page.reload();
}
check((await page.getByRole('region', { name: /Bereiche & Knopf/ }).getByLabel('Name von Bereich 2').inputValue()) === 'Stream-Ideen', 'Weiterer Vorschlags-Bereich gespeichert');
await page.getByRole('region', { name: /Bereiche & Knopf/ }).getByRole('button', { name: /Vorschlag einreichen“ posten/ }).first().click();
check(await page.getByText(/wird in den Kanal von|nicht erreichbar/).filter({ visible: true }).first().waitFor().then(() => true, () => false), 'Knopf „Vorschlag einreichen“ lässt sich in den Kanal schicken');
const firstSuggestion = page.locator('li', { hasText: 'wöchentlicher Spieleabend' });
check(await firstSuggestion.isVisible(), 'Vorschläge-Liste zeigt die Vorschläge mit Stimmen');
if (await firstSuggestion.getByRole('button', { name: 'wieder öffnen' }).count()) {
  await firstSuggestion.getByRole('button', { name: 'wieder öffnen' }).click();
  await firstSuggestion.getByText(/Gespeichert/).waitFor();
}
await firstSuggestion.getByLabel('Begründung (optional)').fill('Machen wir – ab nächstem Freitag!');
await firstSuggestion.getByRole('button', { name: '✅ Annehmen' }).click();
await firstSuggestion.getByText(/Gespeichert/).waitFor();
await page.goto(`${overview}/community/vorschlaege?status=accepted`);
check(await page.locator('li', { hasText: 'wöchentlicher Spieleabend' }).isVisible(), 'Angenommener Vorschlag steht im Filter „Angenommen“');
await page.locator('li', { hasText: 'wöchentlicher Spieleabend' }).getByRole('button', { name: 'wieder öffnen' }).click();
// Im Filter „Angenommen“ verschwindet der Eintrag nach dem Wiederöffnen
await page.locator('li', { hasText: 'wöchentlicher Spieleabend' }).waitFor({ state: 'detached' });

await page.goto(`${overview}/community/giveaways`);
check(await page.getByText('Discord Nitro (1 Monat)').first().isVisible(), 'Giveaway-Liste zeigt laufende und beendete Giveaways');
await page.fill('input[name="prize"]', 'Smoke-Test-Preis');
await page.getByRole('button', { name: '🎉 Giveaway starten' }).click();
check(await page.getByText('Bitte einen Kanal wählen.').waitFor().then(() => true, () => false), 'Giveaway ohne Kanal wird abgelehnt');
await page.selectOption('#giveaway-channel', '100000000000000022');
await page.fill('input[name="duration"]', 'morgen');
await page.getByRole('button', { name: '🎉 Giveaway starten' }).click();
check(await page.getByText(/Ungültige Dauer/).waitFor().then(() => true, () => false), 'Ungültige Giveaway-Dauer wird abgelehnt');
await page.fill('input[name="duration"]', '2h');
await page.getByRole('button', { name: '🎉 Giveaway starten' }).click();
check(await page.getByText(/wird gestartet|nicht erreichbar/).filter({ visible: true }).first().waitFor().then(() => true, () => false), 'Giveaway lässt sich aus dem Dashboard starten');

await page.goto(`${overview}/community/geburtstage`);
check(await page.locator('li', { hasText: 'lukas.gamer' }).getByText(/heute!/).isVisible(), 'Geburtstage: heutiger Geburtstag steht oben');
check(!(await page.content()).includes('2008'), 'Geburtsjahr bleibt privat');

// ── Modul 10: Julia-KI ──────────────────────────────────────────────────────
await page.goto(`${overview}/julia`);
// 0.80.0: Zugang zu allen Sprachkanälen
await page.getByRole('button', { name: '🪄 Jetzt einrichten' }).click();
await page.getByRole('list', { name: 'Sprachkanäle' }).waitFor();
check((await page.getByRole('list', { name: 'Sprachkanäle' }).innerText()).includes('freigegeben'), 'Julia: Sprachkanäle einrichten zeigt Ergebnis');
await page.getByLabel('Neue Sprachkanäle automatisch freigeben').uncheck();
await page.getByText('Automatik aus.').waitFor();
await page.getByLabel('Neue Sprachkanäle automatisch freigeben').check();
await page.getByText(/automatisch freigegeben/).first().waitFor();
check(true, 'Julia: Automatik für neue Sprachkanäle umschaltbar');
const juliaSwitch = page.getByRole('switch', { name: /Julia \(KI-Chat\) (ein|aus)schalten/ });
if ((await juliaSwitch.getAttribute('aria-checked')) !== 'true') {
  await juliaSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Julia"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check(await page.getByText('Verbrauch diesen Monat').isVisible() && (await page.getByText(/von 5,00 \$/).isVisible()), 'Julia: Verbrauch und Budget werden angezeigt');
await page.getByRole('button', { name: 'Fragen' }).click();
await page.getByText(/Demo-Antwort/).waitFor();
check(true, 'Julia testen liefert eine Antwort');
await page.selectOption('select[name="model"]', 'claude-sonnet-5-5');
await page.fill('input[name="monthlyBudgetUsd"]', '7.5');
await page.locator('textarea[name="persona"]').fill('Du bist Julia, eine Smoke-Test-Kapitänin.');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.locator('select[name="model"]').inputValue()) === 'claude-sonnet-5-5' &&
    (await page.inputValue('input[name="monthlyBudgetUsd"]')) === '7.5' &&
    (await page.inputValue('textarea[name="persona"]')).includes('Smoke-Test-Kapitänin'),
  'Julia-Einstellungen (Modell, Budget, Persona) bleiben gespeichert',
);
// 0.86.0: Server-Wissen (an/aus, andere Kanäle mitlesen)
const skActivity = page.getByRole('switch', { name: 'Andere Kanäle mitlesen' });
check((await page.getByRole('switch', { name: 'Server-Wissen an' }).isChecked()) && (await skActivity.isChecked()), 'Julia: Server-Wissen ist standardmäßig an');
await skActivity.click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(!(await skActivity.isChecked()), 'Julia: „Andere Kanäle mitlesen“ lässt sich ausschalten');
await skActivity.click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// 0.86.1: Flirt-Ton per Knopf komplett einrichten
await page.getByTestId('flirty-setup').getByRole('button', { name: /Flirt-Ton (komplett|neu) einrichten/ }).click();
await page.waitForURL(/flirty=/);
check(await page.getByTestId('flirty-setup').getByText(/^Fertig:.*Ich bin 18\+/).waitFor().then(() => true, () => false), 'Julia: Flirt-Ton per Knopf eingerichtet (Rolle, Kanal, Panel)');
check(await page.getByRole('switch', { name: 'Flirt-Ton erlauben' }).isChecked(), 'Julia: Flirt-Ton danach eingeschaltet');
// 0.87.0: Julia für Mods
const modSwitch = page.getByRole('switch', { name: 'Mods dürfen Julia Einstellungen ändern lassen' });
check(await modSwitch.isChecked(), 'Julia für Mods: standardmäßig an');
await modSwitch.click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(!(await page.getByRole('switch', { name: 'Mods dürfen Julia Einstellungen ändern lassen' }).isChecked()), 'Julia für Mods: lässt sich ausschalten und bleibt gespeichert');
await page.getByRole('switch', { name: 'Mods dürfen Julia Einstellungen ändern lassen' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// 0.88.0: Dashboard aufgeräumt – Sprungleiste und zuklappbare Bereiche
const sectionNav = page.getByRole('navigation', { name: 'Bereiche dieser Seite' });
check(await sectionNav.isVisible(), 'Aufgeräumt: lange Seiten haben eine Sprungleiste');
await sectionNav.getByRole('button', { name: /Alle zuklappen/ }).click();
check(!(await page.getByRole('switch', { name: 'Flirt-Ton erlauben' }).isVisible()), 'Aufgeräumt: „Alle zuklappen“ klappt die Bereiche zu');
await sectionNav.getByRole('button', { name: '😉 Flirt-Ton (nur Erwachsene)' }).click();
check(await page.getByRole('switch', { name: 'Flirt-Ton erlauben' }).isVisible(), 'Aufgeräumt: Sprung zu einem Bereich klappt ihn auf');
await page.reload();
check(
  (await page.getByRole('list', { name: 'Flirt-Ton Voraussetzungen' }).getByText(/Zustimmungen: \d+/).count()) === 1,
  'Flirt-Ton: Checkliste mit Voraussetzungen und Zustimmungen sichtbar',
);
// Wer darf Julia nutzen (Personen statt nur Rollen) + Stichwort-Regel
// Mitglieder-Suche (Issue #7): auch mitten im Namen und mit Tippfehler
await page.getByLabel('🚫 Blacklist – Personen: Person suchen').fill('zelo');
check(await page.getByRole('button', { name: '+ @Der Ozelot' }).waitFor().then(() => true, () => false), 'Mitglieder-Suche findet auch mitten im Namen');
await page.getByLabel('🚫 Blacklist – Personen: Person suchen').fill('ozelto');
check(await page.getByRole('button', { name: '+ @Der Ozelot' }).waitFor().then(() => true, () => false), 'Mitglieder-Suche verträgt Tippfehler');
await page.getByLabel('🚫 Blacklist – Personen: Person suchen').fill('Oz');
await page.getByRole('button', { name: '+ @Ozzy' }).click();
await page.getByRole('button', { name: '+ Regel' }).click();
await page.getByLabel('Stichwörter Regel 1').fill('Regeln, Regelwerk');
await page.getByLabel('Anweisung Regel 1').fill('Verweise freundlich auf #regeln.');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.getByLabel('🚫 Blacklist – Personen: ausgewählt').getByText('@Ozzy').count()) === 1 && (await page.getByLabel('Stichwörter Regel 1').inputValue()) === 'Regeln, Regelwerk',
  'Blacklist mit Person (per Suche) und Stichwort-Regel gespeichert',
);
await page.getByRole('button', { name: 'Ozzy entfernen' }).click();
await page.getByRole('button', { name: 'Regel 1 entfernen' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel('🚫 Blacklist – Personen: ausgewählt').getByText('@Ozzy').count()) === 0, 'Blacklist lässt sich wieder ganz leeren');
// Julia-Werkzeuge: einschalten, „Kanal anlegen“ abwählen, speichern
check(!(await page.getByRole('switch', { name: 'Julia-Werkzeuge erlauben' }).isChecked()), 'Julia-Werkzeuge sind ab Werk aus');
await page.getByRole('switch', { name: 'Julia-Werkzeuge erlauben' }).click();
await page.getByRole('checkbox', { name: /^Kanal anlegen/ }).uncheck();
// 0.89.0: Mod-Rechte – Bannen/Kicken wählbar, Bestätigung ab Werk an, „sofort“ umschaltbar
check((await page.getByRole('checkbox', { name: /^Person bannen.*Mitglieder bannen/ }).isChecked()) && (await page.getByRole('switch', { name: 'Erst nach Bestätigungs-Klick ausführen' }).isChecked()), 'Julia-Mod-Rechte: Bannen dabei, Bestätigung ab Werk an');
await page.getByRole('switch', { name: 'Erst nach Bestätigungs-Klick ausführen' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.getByRole('switch', { name: 'Julia-Werkzeuge erlauben' }).isChecked()) &&
    (await page.getByRole('checkbox', { name: /^Person timeouten/ }).isChecked()) &&
    !(await page.getByRole('checkbox', { name: /^Kanal anlegen/ }).isChecked()) &&
    !(await page.getByRole('switch', { name: 'Erst nach Bestätigungs-Klick ausführen' }).isChecked()),
  'Julia-Werkzeuge: Schalter, „sofort ausführen“ und Auswahl bleiben gespeichert',
);
await page.getByRole('switch', { name: 'Erst nach Bestätigungs-Klick ausführen' }).click();
await page.getByRole('switch', { name: 'Julia-Werkzeuge erlauben' }).click();
await page.getByRole('checkbox', { name: /^Kanal anlegen/ }).check();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// Julia spricht (Issue #7): Stimme einstellen, Probe ohne Piper → verständlicher Hinweis
{
  const voiceCard = page.getByRole('region', { name: /Stimme – Julia spricht/ });
  check(!(await voiceCard.getByRole('checkbox', { name: 'Julia darf sprechen' }).isChecked()), 'Stimme ist ab Werk aus');
  await voiceCard.getByRole('button', { name: '🔊 Probe hören' }).click();
  check(await voiceCard.getByText(/Piper ist nicht erreichbar/).waitFor().then(() => true, () => false), 'Probe ohne Piper: verständlicher Hinweis');
  await voiceCard.getByRole('checkbox', { name: 'Julia darf sprechen' }).check();
  await voiceCard.getByRole('radio', { name: /^OpenAI/ }).check();
  await voiceCard.getByRole('combobox').first().selectOption('onyx');
  await voiceCard.getByLabel('Spracherkennung').selectOption('openai');
  await voiceCard.getByRole('button', { name: 'Stimme speichern' }).click();
  await voiceCard.getByText(/Gespeichert/).waitFor();
  await page.reload();
  const again = page.getByRole('region', { name: /Stimme – Julia spricht/ });
  check(
    (await again.getByRole('checkbox', { name: 'Julia darf sprechen' }).isChecked()) && (await again.getByRole('radio', { name: /^OpenAI/ }).isChecked()) && (await again.getByRole('combobox').first().inputValue()) === 'onyx' && (await again.getByLabel('Spracherkennung').inputValue()) === 'openai',
    'Stimme: an, OpenAI, Stimme „onyx“, Spracherkennung OpenAI gespeichert',
  );
  await again.getByRole('checkbox', { name: 'Julia darf sprechen' }).uncheck();
  await again.getByRole('radio', { name: /^Piper/ }).check();
  await again.getByRole('button', { name: 'Stimme speichern' }).click();
  await again.getByText(/Gespeichert/).waitFor();
}
// Beleidigungs-Schutz (Issue #5)
check(!(await page.getByRole('switch', { name: 'Beleidigungen löschen und melden' }).isChecked()), 'Beleidigungs-Schutz ist ab Werk aus');
await page.getByRole('switch', { name: 'Beleidigungen löschen und melden' }).click();
await page.fill('input[name="insultGuard.extraWords"]', 'Lappen, Pfeife');
await page.selectOption('select[name="insultGuard.logChannelId"]', { label: '# mod-log' });
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.getByRole('switch', { name: 'Beleidigungen löschen und melden' }).isChecked()) &&
    (await page.inputValue('input[name="insultGuard.extraWords"]')) === 'Lappen, Pfeife' &&
    (await page.inputValue('select[name="insultGuard.logChannelId"]')) === '100000000000000028',
  'Beleidigungs-Schutz: Schalter, eigene Wörter und Melde-Kanal gespeichert',
);
await page.getByRole('switch', { name: 'Beleidigungen löschen und melden' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// Herrscher (nur Instanz-Admin): eigener Titel, „nur Herrschern dienen“, jemanden ernennen und absetzen
await page.fill('input[name="ownerTitle"]', 'Kaiser von Moin');
await page.getByRole('button', { name: 'Herrscher-Einstellungen speichern' }).click();
await page.getByText(/gilt sofort auf allen Servern/).waitFor();
// Herrscher per Namenssuche statt Discord-ID
await page.getByLabel('Herrscher suchen').fill('Ozz');
await page.getByLabel('Herrscher suchen: Treffer').getByRole('button', { name: '@Ozzy' }).click();
check((await page.inputValue('input[name="rulerId"]')) === '100000000000000303' && (await page.inputValue('input[name="rulerName"]')) === 'Ozzy', 'Herrscher: Namenssuche füllt ID und Name aus');
await page.locator('input[name="rulerId"]').fill('100000000000000777');
await page.locator('input[name="rulerName"]').fill('Smoke-Max');
await page.locator('input[name="rulerTitle"]').fill('Herzog');
await page.getByRole('button', { name: '👑 Ernennen' }).click();
await page.getByText(/^Ernannt –/).waitFor();
await page.reload();
check(
  (await page.inputValue('input[name="ownerTitle"]')) === 'Kaiser von Moin' && (await page.getByRole('list', { name: 'Herrscher' }).getByText('Smoke-Max', { exact: true }).count()) === 1,
  'Herrscher: Titel gespeichert, Person ernannt',
);
await page.getByRole('button', { name: 'Smoke-Max absetzen' }).click();
await page.getByText('Abgesetzt.').waitFor();
await page.fill('input[name="ownerTitle"]', 'König');
await page.getByRole('button', { name: 'Herrscher-Einstellungen speichern' }).click();
await page.getByText(/gilt sofort auf allen Servern/).waitFor();
// Limit pro Person: 200 Antworten pro Stunde
await page.getByRole('button', { name: '+ Person' }).click();
await page.getByLabel('Discord-ID Person 1').fill('100000000000000888');
await page.getByLabel('Menge 1').fill('200');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel('Discord-ID Person 1').inputValue()) === '100000000000000888' && (await page.getByLabel('Menge 1').inputValue()) === '200', 'Eigenes Limit pro Person bleibt gespeichert');
await page.getByRole('button', { name: 'Ausnahme 1 entfernen' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.getByRole('button', { name: 'Standard-Persona wiederherstellen' }).click();
await page.selectOption('select[name="model"]', 'claude-haiku-4-5');
await page.fill('input[name="monthlyBudgetUsd"]', '5');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();

await page.goto(`${overview}/julia/verbindung`);
check(await page.getByText('Warum nicht einfach mein Claude-Abo?').isVisible(), 'Verbindung erklärt, warum das Claude-Abo nicht geht');
const claudeCard = page.locator('.card').filter({ has: page.getByText('Claude (Anthropic)', { exact: true }) });
if (await claudeCard.getByRole('button', { name: 'ändern' }).count()) await claudeCard.getByRole('button', { name: 'ändern' }).click();
await claudeCard.locator('input[name="apiKey"]').fill('kein-schluessel');
await claudeCard.getByRole('button', { name: 'Prüfen und speichern' }).click();
check(await claudeCard.getByText(/sk-ant-/).last().waitFor().then(() => true, () => false), 'Falscher Anthropic-Schlüssel wird abgelehnt');
// Eigene Ollama-Endpunkte: Heimnetz + Cloud (mit Schlüssel), Modelle laden, Leistung, Auswahl pro Server
const ollamaCard = page.getByRole('region', { name: 'Ollama – eigene Endpunkte' });
for (const name of ['Heimnetz', 'Ollama Cloud']) {
  const row = ollamaCard.getByRole('list', { name: 'Ollama-Endpunkte' }).getByRole('listitem').filter({ hasText: name });
  // alle Reste entfernen (auch doppelte aus einem abgebrochenen früheren Lauf)
  for (let left = await row.count(); left > 0; left--) {
    await row.first().getByRole('button', { name: `${name} entfernen` }).click();
    await ollamaCard.getByText(new RegExp(`„${name}“ entfernt`)).waitFor();
    for (let i = 0; i < 50 && (await row.count()) >= left; i++) await page.waitForTimeout(100);
  }
}
if (await ollamaCard.getByRole('button', { name: '+ Endpunkt hinzufügen' }).count()) await ollamaCard.getByRole('button', { name: '+ Endpunkt hinzufügen' }).click();
await ollamaCard.getByRole('button', { name: '🏠 Heimnetz' }).click();
await ollamaCard.getByRole('button', { name: 'Modelle laden' }).click();
await ollamaCard.getByRole('group', { name: 'Gefundene Modelle' }).or(ollamaCard.locator('[aria-label="Gefundene Modelle"]')).waitFor();
await ollamaCard.locator('[aria-label="Gefundene Modelle"]').getByRole('button', { name: 'qwen3:8b' }).click();
await ollamaCard.getByText('⚡ Leistung (für schnellere Antworten)').click();
await ollamaCard.getByLabel('Denk-Modus').selectOption('aus');
await ollamaCard.getByRole('button', { name: 'Prüfen und speichern' }).click();
// auf den gespeicherten Eintrag warten (nicht nur auf irgendeinen Text – sonst lädt der Test manchmal zu früh neu)
await ollamaCard.getByRole('list', { name: 'Ollama-Endpunkte' }).getByText(/qwen3:8b · http:\/\/192\.168\.1\.20:11434/).waitFor();
await page.reload();
const ollamaList = page.getByRole('region', { name: 'Ollama – eigene Endpunkte' }).getByRole('list', { name: 'Ollama-Endpunkte' });
check((await ollamaList.getByText(/qwen3:8b · http:\/\/192\.168\.1\.20:11434/).count()) === 1 && (await ollamaList.getByText(/Denken: Aus/).count()) === 1, 'Ollama-Endpunkt mit Modell aus der Liste und Leistungs-Optionen gespeichert');
await page.getByRole('region', { name: 'Ollama – eigene Endpunkte' }).getByRole('button', { name: '+ Endpunkt hinzufügen' }).click();
const cloudForm = page.getByRole('region', { name: 'Ollama – eigene Endpunkte' });
await cloudForm.getByRole('button', { name: '☁️ Ollama Cloud' }).click();
await cloudForm.getByPlaceholder(/leer lassen, wenn nicht nötig/).fill('demo-schluessel-123');
await cloudForm.getByRole('button', { name: 'Prüfen und speichern' }).click();
await cloudForm.getByText(/Ollama ist verbunden|Demo/).waitFor();
await page.reload();
const cloudRow = page.getByRole('list', { name: 'Ollama-Endpunkte' }).getByRole('listitem').filter({ hasText: 'Ollama Cloud' });
check((await cloudRow.getByTitle('mit API-Schlüssel').count()) === 1 && !(await page.content()).includes('demo-schluessel-123'), 'Ollama Cloud mit Schlüssel – der Schlüssel erscheint nie im Browser');
await page.goto(`${overview}/julia`);
await page.getByRole('radio', { name: /^🦙 Ollama (?!Cloud)/ }).check();
await page.locator('select[name="ollamaEndpointId"]').selectOption({ label: 'Ollama Cloud · gpt-oss:120b' });
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.locator('select[name="ollamaEndpointId"] option:checked').innerText()) === 'Ollama Cloud · gpt-oss:120b', 'Server nutzt den gewählten Ollama-Endpunkt');
await page.getByRole('radio', { name: /Claude/ }).check();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.goto(`${overview}/julia/verbindung`);
await page.getByRole('list', { name: 'Ollama-Endpunkte' }).getByRole('button', { name: 'Ollama Cloud entfernen' }).click();
await page.getByText(/„Ollama Cloud“ entfernt/).waitFor();
check(true, 'Ollama-Endpunkt lässt sich entfernen');

// Eigene Schlüssel pro Server: Gemini eintragen, nur maskiert sichtbar, als Anbieter wählen, wieder entfernen
{
  const keys = page.getByRole('region', { name: /Eigene Schlüssel für diesen Server/ });
  check((await keys.getByRole('listitem').filter({ hasText: 'Ollama Cloud' }).count()) === 1, 'Ollama Cloud lässt sich pro Server mit eigenem Schlüssel eintragen');
  const gemini = keys.getByRole('listitem').filter({ hasText: 'Google Gemini' });
  if (await gemini.getByRole('button', { name: 'Google Gemini entfernen' }).count()) {
    await gemini.getByRole('button', { name: 'ändern' }).click().catch(() => undefined);
  }
  if (!(await gemini.locator('input[name="apiKey"]').count())) await gemini.getByRole('button', { name: /eintragen|ändern/ }).click();
  await gemini.locator('input[name="apiKey"]').fill('AIzaSmokeTestSchluessel4711');
  await gemini.getByRole('button', { name: 'Prüfen und speichern' }).click();
  await gemini.getByText(/Google Gemini/).filter({ hasText: /verbunden|Demo/ }).first().waitFor();
  await page.reload();
  const row = page.getByRole('region', { name: /Eigene Schlüssel für diesen Server/ }).getByRole('listitem').filter({ hasText: 'Google Gemini' });
  check((await row.getByText('eigener Schlüssel ••••4711').count()) === 1 && !(await page.content()).includes('AIzaSmokeTestSchluessel4711'), 'Eigener Gemini-Schlüssel gespeichert – nur maskiert im Browser');
  await page.goto(`${overview}/julia`);
  await page.getByRole('radio', { name: /Google Gemini/ }).check();
  await page.getByRole('button', { name: 'Modelle laden' }).click();
  await page.getByText(/Demo: Google Gemini nicht geprüft|Modelle gefunden/).waitFor();
  await page.fill('input[name="aiModel"]', 'gemini-2.5-flash');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.reload();
  check(
    (await page.getByRole('radio', { name: /Google Gemini/ }).isChecked()) && (await page.inputValue('input[name="aiModel"]')) === 'gemini-2.5-flash',
    'Gemini als Anbieter mit Modell gewählt',
  );
  await page.getByRole('radio', { name: /Claude/ }).check();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.goto(`${overview}/julia/verbindung`);
  const row2 = page.getByRole('region', { name: /Eigene Schlüssel für diesen Server/ }).getByRole('listitem').filter({ hasText: 'Google Gemini' });
  await row2.getByRole('button', { name: 'ändern' }).click();
  await row2.getByRole('button', { name: 'Google Gemini entfernen' }).click();
  await confirmIfAsked(row2);
  await row2.getByText(/Gemini-Schlüssel entfernt/).waitFor();
  check(true, 'Eigener Schlüssel lässt sich entfernen');
}

// ── Modul 11: Julia Modi & Profile ──────────────────────────────────────────
await page.goto(`${overview}/julia`);
const flirtSwitch = page.getByRole('switch', { name: 'Flirt-Ton erlauben' });
if (!(await flirtSwitch.isChecked())) await flirtSwitch.click();
await page.selectOption('[id="flirty.adultRoleId"]', '');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
check(await page.getByText('Für den Flirt-Ton bitte eine 18+-Rolle wählen.').waitFor().then(() => true, () => false), 'Flirt-Ton ohne 18+-Rolle wird abgelehnt');
await page.getByRole('switch', { name: 'Flirt-Ton erlauben' }).click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();

await page.goto(`${overview}/julia/modi`);
const existingSeebaer = page.locator('[data-mode]').filter({ has: page.locator('input[value="Seebär"]') });
if (await existingSeebaer.count()) {
  await existingSeebaer.getByRole('button', { name: 'Modus löschen' }).click();
  await page.getByRole('button', { name: 'Modi speichern' }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.reload();
}
const modesBefore = await page.locator('[data-mode]').count();
await page.getByRole('button', { name: '+ Modus' }).click();
const newMode = page.locator('[data-mode]').last();
await newMode.getByLabel(/^Name von Modus/).fill('Julia');
await newMode.getByLabel(/^Persona von Modus/).fill('Du bist ein grummeliger alter Seebär und redest wie ein Matrose.');
await page.getByRole('button', { name: 'Modi speichern' }).click();
check(await page.getByText(/reserviert/).waitFor().then(() => true, () => false), 'Modusname „Julia“ ist reserviert');
await newMode.getByLabel(/^Name von Modus/).fill('Seebär');
// Feineinstellungen: Anrede „immer Sie“, Flirt in diesem Modus aus, Begrüßung; Vorschau
await newMode.getByText(/Feineinstellungen/).click();
await newMode.getByLabel('Anrede (Seebär)').selectOption('sie');
await newMode.getByLabel('Flirt-Ton (Seebär)').selectOption('aus');
await newMode.getByLabel('Begrüßung (Seebär)').fill('Ahoi, Landratten!');
await newMode.getByRole('button', { name: '🔊 So klingt der Modus' }).click();
check(await newMode.getByText(/Hier spricht der Modus „Seebär“|Seebär/).last().waitFor().then(() => true, () => false), 'Vorschau „So klingt der Modus“ antwortet');
await page.getByRole('button', { name: 'Modi speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.locator('[data-mode]').count()) === modesBefore + 1 && (await page.locator('input[value="Seebär"]').count()) === 1, 'Modus „Seebär“ gespeichert');
{
  const saved = page.locator('[data-mode]').filter({ has: page.locator('input[value="Seebär"]') });
  check(
    (await saved.getByLabel('Anrede (Seebär)').inputValue()) === 'sie' && (await saved.getByLabel('Flirt-Ton (Seebär)').inputValue()) === 'aus' && (await saved.getByLabel('Begrüßung (Seebär)').inputValue()) === 'Ahoi, Landratten!',
    'Modus-Feineinstellungen (Anrede, Flirt aus, Begrüßung) gespeichert',
  );
}
await page.locator('[data-mode]').filter({ has: page.locator('input[value="Seebär"]') }).getByRole('button', { name: 'Modus löschen' }).click();
await page.getByRole('button', { name: 'Modi speichern' }).click();
await page.getByText(/Gespeichert/).waitFor();

await page.goto(`${overview}/julia/profile`);
const lukas = page.locator('li.card', { hasText: 'lukas.gamer' });
check(await lukas.getByText('„Luki“').isVisible(), 'Profile zeigen Spitznamen und Gemerktes');
check(await page.locator('li.card', { hasText: 'ben.plays' }).getByText('Alters-Sperre', { exact: true }).isVisible(), 'Alters-Sperre wird angezeigt');
const factsBefore = await lukas.getByText(/^🧠/).count();
if (factsBefore > 0) {
  await lukas.getByRole('button', { name: 'Löschen' }).first().click();
  await confirmIfAsked(lukas);
  for (let i = 0; i < 10 && (await page.locator('li.card', { hasText: 'lukas.gamer' }).getByText(/^🧠/).count()) !== factsBefore - 1; i++) {
    await page.waitForTimeout(500);
    await page.reload();
  }
  check((await page.locator('li.card', { hasText: 'lukas.gamer' }).getByText(/^🧠/).count()) === factsBefore - 1, 'Einzelne Erinnerung lässt sich löschen');
} else {
  check(true, 'Einzelne Erinnerung lässt sich löschen (nichts mehr übrig)');
}

// ── Modul 12: Statistiken ───────────────────────────────────────────────────
await page.goto(`${overview}/statistiken`);
const statsSwitch = page.getByRole('switch', { name: /Server-Statistiken (ein|aus)schalten/ });
if ((await statsSwitch.getAttribute('aria-checked')) !== 'true') {
  await statsSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Server-Statistiken"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check((await page.locator('svg[role="img"]').count()) >= 4, 'Statistiken: Diagramme werden gezeichnet');
check(await page.getByRole('list', { name: 'Aktivste Mitglieder' }).getByText('lukas.gamer').isVisible(), 'Aktivste Mitglieder werden angezeigt');
await page.getByRole('link', { name: '7 Tage' }).click();
await page.waitForURL(/tage=7/);
check((await page.locator('svg[aria-label="Nachrichten pro Tag"] rect').count()) === 7, 'Zeitraum 7 Tage zeigt 7 Säulen');

await page.goto(`${overview}/statistiken/kanaele`);
const statBefore = await page.getByLabel(/^Vorlage \d/).count();
await page.getByLabel('Vorlage für neuen Kanal').fill('👥 Smoke: {members}');
check(await page.getByText(/Vorschau: 🔊 👥 Smoke: [\d.]+/).isVisible(), 'Vorschau zeigt den fertigen Kanalnamen');
await page.getByRole('button', { name: 'Anlegen' }).click();
await page.getByText(/Kanal angelegt/).waitFor();
await page.reload();
check((await page.getByLabel(/^Vorlage \d/).count()) === statBefore + 1, 'Statistik-Kanal angelegt und eingetragen');
await page.getByRole('button', { name: 'Entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel(/^Vorlage \d/).count()) === statBefore, 'Statistik-Kanal wieder entfernt');

// ── Musik ───────────────────────────────────────────────────────────────────
await page.goto(`${overview}/musik`);
const musicSwitch = page.getByRole('switch', { name: /Musik (ein|aus)schalten/ });
if ((await musicSwitch.getAttribute('aria-checked')) !== 'true') {
  await musicSwitch.click();
  await page.waitForFunction(() => document.querySelector('[role=switch][aria-label^="Musik"]')?.getAttribute('aria-checked') === 'true');
  await page.waitForTimeout(400);
  await page.reload();
}
check(await page.getByText('Radio Hamburg').first().isVisible(), 'Musik: „Jetzt läuft“ mit Warteschlange');
await page.getByRole('button', { name: 'Pause' }).click();
await page.getByText(/Erledigt|nicht erreichbar/).filter({ visible: true }).first().waitFor();
check(true, 'Musik lässt sich aus dem Dashboard steuern');
await page.getByLabel('Sendername').fill('Hamburg');
await page.getByLabel('Sendername').press('Enter');
await page.getByRole('list', { name: 'Suchergebnisse' }).waitFor();
const favBefore = await page.getByLabel(/^Name von Favorit/).count();
await page.getByRole('list', { name: 'Suchergebnisse' }).getByRole('button', { name: '+ Favorit' }).first().click();
await page.getByLabel('Name für eigenen Link').fill('YouTube-Test');
await page.getByLabel('Eigener Audio-Link').fill('https://www.youtube.com/watch?v=abc');
await page.getByRole('button', { name: '+ Favorit' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
check(await page.getByText(/YouTube- und Spotify-Links/).waitFor().then(() => true, () => false), 'YouTube-Link als Favorit wird abgelehnt');
await page.getByRole('button', { name: 'Favorit entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.getByLabel(/^Name von Favorit/).count()) === favBefore + 1, 'Radio-Favorit gespeichert');
await page.getByRole('button', { name: 'Favorit entfernen' }).last().click();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
// Musik wie Euphony: Effekt, Autoplay, Zurück aus dem Dashboard
check(await page.getByText(/Moin Records/).isVisible() && (await page.getByRole('progressbar', { name: 'Fortschritt' }).isVisible()), 'YouTube-Titel mit Künstler und Fortschritt');
await page.getByLabel('Effekt').selectOption('nightcore');
await page.getByText(/Erledigt|nicht erreichbar/).filter({ visible: true }).first().waitFor();
await page.getByRole('button', { name: '✨ Autoplay' }).click();
await page.getByRole('button', { name: 'Vorheriger Titel' }).click();
check(true, 'Effekt, Autoplay und Zurück lassen sich steuern');
// YouTube-Schalter (Demo-Owner ist Instanz-Admin): erst mit Bestätigung, danach YouTube-Favorit erlaubt
const ytCard = page.getByRole('region', { name: /YouTube, SoundCloud/ });
if ((await ytCard.getByText('an', { exact: true }).count()) > 0) {
  await ytCard.getByRole('button', { name: 'YouTube & Co. ausschalten' }).click();
  await ytCard.getByText(/sind aus/).waitFor();
}
await ytCard.getByRole('button', { name: 'YouTube & Co. einschalten …' }).click();
check(await ytCard.getByText(/Eigenes Risiko/).isVisible() && (await ytCard.getByRole('button', { name: 'Ja, auf eigenes Risiko einschalten' }).isVisible()), 'YouTube nur mit Risiko-Hinweis und Bestätigung');
await ytCard.getByRole('button', { name: 'Ja, auf eigenes Risiko einschalten' }).click();
await ytCard.getByText(/sind an/).waitFor();
await page.reload();
await page.getByLabel('Name für eigenen Link').fill('YouTube-Favorit');
await page.getByLabel('Eigener Audio-Link').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
await page.getByRole('button', { name: '+ Favorit' }).last().click();
for (const label of ['✨ Autoplay', '🕒 24/7-Modus', '🗳️ Abstimmen zum Überspringen']) await page.getByRole('checkbox', { name: new RegExp(label) }).check();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(
  (await page.getByLabel(/^Name von Favorit/).last().inputValue()) === 'YouTube-Favorit' && (await page.getByRole('checkbox', { name: /24\/7-Modus/ }).isChecked()) && (await page.getByRole('checkbox', { name: /Abstimmen/ }).isChecked()),
  'Mit YouTube: YouTube-Favorit, Autoplay, 24/7 und Vote-Skip gespeichert',
);
// Lautstärkeausgleich: standardmäßig an, abschaltbar
check(await page.getByRole('checkbox', { name: /Lautstärkeausgleich/ }).isChecked(), 'Lautstärkeausgleich ist standardmäßig an');
await page.getByRole('checkbox', { name: /Lautstärkeausgleich/ }).uncheck();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check(!(await page.getByRole('checkbox', { name: /Lautstärkeausgleich/ }).isChecked()), 'Lautstärkeausgleich lässt sich abschalten');
// Keiner mehr im Sprachkanal → Bot geht (eigene Wartezeit, Standard 30 s)
check((await page.inputValue('input[name="leaveWhenAloneSeconds"]')) === '30', 'Allein im Kanal: Standard 30 Sekunden');
await page.fill('input[name="leaveWhenAloneSeconds"]', '15');
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.reload();
check((await page.inputValue('input[name="leaveWhenAloneSeconds"]')) === '15', 'Allein-im-Kanal-Wartezeit gespeichert');
await page.fill('input[name="leaveWhenAloneSeconds"]', '30');
// Musik nur in bestimmten Kanälen (Issue #9)
{
  const textGroup = page.getByLabel('Befehle und Bedienfeld nur in diesen Text-Kanälen');
  await textGroup.getByRole('button', { name: '# allgemein' }).click();
  await page.getByLabel('Musik nur in diesen Sprachkanälen').getByRole('button', { name: '🔊 Lounge' }).click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByText(/Gespeichert/).waitFor();
  await page.reload();
  check(
    (await page.getByLabel('Befehle und Bedienfeld nur in diesen Text-Kanälen').getByRole('button', { name: '# allgemein' }).getAttribute('aria-pressed')) === 'true' &&
      (await page.getByLabel('Musik nur in diesen Sprachkanälen').getByRole('button', { name: '🔊 Lounge' }).getAttribute('aria-pressed')) === 'true',
    'Musik: erlaubte Text- und Sprachkanäle gespeichert',
  );
  await page.getByLabel('Befehle und Bedienfeld nur in diesen Text-Kanälen').getByRole('button', { name: '# allgemein' }).click();
  await page.getByLabel('Musik nur in diesen Sprachkanälen').getByRole('button', { name: '🔊 Lounge' }).click();
}
await page.getByRole('checkbox', { name: /Lautstärkeausgleich/ }).check();
await page.getByRole('button', { name: 'Favorit entfernen' }).last().click();
for (const label of ['✨ Autoplay', '🕒 24/7-Modus', '🗳️ Abstimmen zum Überspringen']) await page.getByRole('checkbox', { name: new RegExp(label) }).uncheck();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert/).waitFor();
await page.getByRole('region', { name: /YouTube, SoundCloud/ }).getByRole('button', { name: 'YouTube & Co. ausschalten' }).click();
await page.getByText(/^YouTube & Co. sind aus/).waitFor();
check(true, 'YouTube & Co. wieder ausgeschaltet');

// ── Owner-Bereich ───────────────────────────────────────────────────────────
check(await page.getByRole('navigation', { name: 'Server-Navigation' }).getByRole('link', { name: /Owner-Bereich/ }).count() === 1, 'Owner sieht den Owner-Bereich in der Seitenleiste');
await page.goto(`${overview}/owner`);
check(await page.getByText('Diese Seite siehst nur du als Server-Owner').isVisible(), 'Owner-Seite lädt mit Hinweis');
if (await page.getByRole('button', { name: '🔒 Owner-Bereich anlegen' }).count()) {
  await page.getByRole('button', { name: '🔒 Owner-Bereich anlegen' }).click();
  // Nach dem Anlegen zeigt die Seite gleich den fertigen Bereich (Knopf + Meldung verschwinden)
  await page.getByText(/Kategorie 🔒 Owner-Bereich/).waitFor();
}
check(await page.getByText(/Kategorie 🔒 Owner-Bereich/).isVisible() && (await page.getByText('#owner-notizen').isVisible()), 'Owner-Bereich angelegt, Kanal sichtbar');
check(await page.getByText('@ Admin').isVisible(), 'Rollen mit „Administrator“ werden aufgelistet');
await page.getByRole('button', { name: 'Administrator ersetzen …' }).click();
check(await page.getByText(/alten Rechte werden gesichert/).isVisible(), 'Vor dem Ersetzen kommt eine Erklärung mit Sicherung');
await page.getByRole('button', { name: 'Abbrechen' }).click();
// Neue Admin-Rolle mit Häkchen „alles außer Owner-Bereich“ (Standard an) + automatisches Umstellen
const safeBox = page.getByRole('checkbox', { name: /Zugriff auf alles außer den Owner-Bereich/ });
check(await safeBox.isChecked(), 'Neue Admin-Rolle: Häkchen „alles außer Owner-Bereich“ ist vorausgewählt');
await page.getByLabel('Name der Admin-Rolle').fill('Smoke-Admin');
await page.getByRole('button', { name: 'Admin-Rolle anlegen' }).click();
check(await page.getByText(/Rolle „Smoke-Admin“ würde ohne Zugriff auf den Owner-Bereich angelegt/).waitFor().then(() => true, () => false), 'Admin-Rolle ohne Owner-Zugriff wird angelegt');
await safeBox.uncheck();
check(await page.getByText(/bekommt die Rolle „Administrator“ und sieht auch den Owner-Bereich/).isVisible(), 'Ohne Häkchen: Warnung, dass die Rolle alles sieht');
await safeBox.check();
const autoBox = page.getByRole('checkbox', { name: /Neue Admin-Rollen automatisch umstellen/ });
await autoBox.check();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert – Rechte werden angepasst/).waitFor();
await page.reload();
check(await page.getByRole('checkbox', { name: /Neue Admin-Rollen automatisch umstellen/ }).isChecked(), 'Automatisches Umstellen neuer Admin-Rollen gespeichert');
await page.getByRole('checkbox', { name: /Neue Admin-Rollen automatisch umstellen/ }).uncheck();
await page.getByRole('button', { name: 'Speichern', exact: true }).click();
await page.getByText(/Gespeichert – Rechte werden angepasst/).waitFor();
const adminCtx = await browser.newContext();
const adminPage = await adminCtx.newPage();
await adminPage.goto(`${base}/api/auth/demo?als=admin`);
await adminPage.goto(overview);
check((await adminPage.getByRole('navigation', { name: 'Server-Navigation' }).getByRole('link', { name: /Owner-Bereich/ }).count()) === 0, 'Admin sieht den Owner-Bereich NICHT in der Seitenleiste');
// (Das Wort selbst darf im Änderungsverlauf stehen – es geht um Kachel/Link zum Bereich)
check((await adminPage.locator('a[href$="/owner"]').count()) === 0 && (await adminPage.getByRole('main').getByText('Owner-Bereich', { exact: true }).count()) === 0, 'Admin sieht den Owner-Bereich auch nicht in der Modul-Übersicht');
check((await adminPage.goto(`${overview}/owner`))?.status() === 404, 'Admin bekommt beim direkten Aufruf 404');
await adminCtx.close();

// ── Vorlagen: Export, Import, Backup, GalaxyBot ─────────────────────────────
await page.goto(`${overview}/vorlagen`);
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Alles herunterladen/ }).click()]);
const exportPath = await download.path();
const { readFile, writeFile } = await import('node:fs/promises');
const exported = JSON.parse(await readFile(exportPath, 'utf8'));
check(exported.format === 'moin-julia-vorlage' && exported.modules.logging, 'Export liefert Vorlage mit Modulen');
check(Object.values(exported.refs.channels).some((c) => c.name === 'mod-log'), 'Export speichert Kanäle mit Namen');
check(!exported.modules.owner, 'Owner-Bereich ist nie in der Vorlage');
// Nur einzelne Module exportieren
await page.getByRole('button', { name: 'keine', exact: true }).click();
await page.locator('label', { hasText: 'Logging' }).locator('input[type="checkbox"]').first().check();
await page.locator('label', { hasText: 'Level & XP' }).locator('input[type="checkbox"]').first().check();
const [partDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '⬇ 2 Module herunterladen' }).click()]);
const part = JSON.parse(await readFile(await partDownload.path(), 'utf8'));
check(Object.keys(part.modules).sort().join(',') === 'level,logging', 'Auswahl-Export enthält nur die gewählten Module');
check(partDownload.suggestedFilename().includes('-2-module-'), 'Dateiname zeigt den Teil-Export');
// Export-Knopf direkt auf einer Modul-Seite
await page.goto(`${overview}/logging`);
const [oneDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '⬇ Exportieren' }).click()]);
const one = JSON.parse(await readFile(await oneDownload.path(), 'utf8'));
check(Object.keys(one.modules).join(',') === 'logging' && one.rolePanels.length === 0 && oneDownload.suggestedFilename().includes('-logging-'), 'Modul-Seite exportiert nur dieses Modul');
check(Object.values(one.refs.channels).every((c) => c.name !== 'willkommen'), 'Teil-Export nimmt nur die Kanäle des Moduls mit');
// Teil-Vorlage importieren: nur dieses Modul wird angeboten
await page.goto(`${overview}/vorlagen`);
const oneFile = `${exportPath}-logging.json`;
await writeFile(oneFile, JSON.stringify(one));
await page.setInputFiles('input[type="file"]', oneFile);
await page.getByRole('button', { name: 'Vorlage prüfen' }).click();
await page.getByText('alles gefunden').waitFor();
const importChips = page.getByRole('group', { name: 'Welche Module übernehmen?' }).locator('label.rounded-full');
check((await importChips.count()) === 1 && (await importChips.first().innerText()).includes('Logging'), 'Import einer Teil-Vorlage bietet nur deren Module an');
await page.goto(`${overview}/vorlagen`);
const tmpFile = `${exportPath}.json`;
await writeFile(tmpFile, JSON.stringify(exported));
await page.setInputFiles('input[type="file"]', tmpFile);
await page.getByRole('button', { name: 'Vorlage prüfen' }).click();
await page.getByText('alles gefunden').waitFor();
check(true, 'Import ordnet alle Kanäle/Rollen per Name zu');
await page.getByRole('button', { name: 'Jetzt übernehmen' }).click();
await page.getByText(/Übernommen:/).waitFor();
check(true, 'Import übernimmt die Module');
await page.goto(`${overview}/vorlagen/sicherungen`);
check((await page.getByRole('button', { name: 'Wiederherstellen' }).count()) >= 1, 'Vor dem Import wurde ein Backup angelegt');
await page.getByRole('button', { name: 'Wiederherstellen' }).first().click();
await page.getByText('Backup wiederhergestellt').waitFor();
check(true, 'Backup lässt sich wiederherstellen');
// Mitglieder verwalten (Issue #7/#8): Liste, Suche, Rollen vergeben mit Warnung
await page.goto(`${overview}/mitglieder`);
const memberList = page.getByRole('list', { name: 'Mitglieder-Liste' });
await memberList.waitFor();
check((await memberList.getByRole('listitem').count()) === 6, 'Mitglieder-Seite zeigt alle Mitglieder');
await page.getByLabel('Mitglied suchen').fill('ozelto');
const ozelot = page.getByRole('listitem', { name: 'Mitglied Der Ozelot' });
check((await memberList.getByRole('listitem').count()) === 1 && (await ozelot.isVisible()), 'Mitglieder-Suche mit Tippfehler');
await ozelot.getByRole('button', { name: 'Rollen ändern' }).click();
const ozRoles = page.getByRole('group', { name: 'Rollen von Der Ozelot' });
await ozRoles.getByLabel('Admin').check();
check(await ozRoles.getByText('Achtung: Der Ozelot bekommt dadurch gefährliche Rechte').isVisible(), 'Warnung schon beim Ankreuzen einer Admin-Rolle');
await ozRoles.getByRole('button', { name: 'Rollen speichern' }).click();
await ozRoles.getByRole('button', { name: 'Ja, trotzdem speichern' }).click();
await page.getByText('Gespeichert: 1 Rolle(n) gegeben.').waitFor();
await page.reload();
await page.getByLabel('Mitglied suchen').fill('Ozelot');
check(await page.getByRole('listitem', { name: 'Mitglied Der Ozelot' }).getByText('Admin', { exact: true }).isVisible(), 'Rolle vergeben und nach Neuladen sichtbar');
await page.getByRole('listitem', { name: 'Mitglied Der Ozelot' }).getByRole('button', { name: 'Rollen ändern' }).click();
await page.getByRole('group', { name: 'Rollen von Der Ozelot' }).getByLabel('Admin').uncheck();
await page.getByRole('group', { name: 'Rollen von Der Ozelot' }).getByRole('button', { name: 'Rollen speichern' }).click();
await page.getByText('Gespeichert: 1 entfernt.').waitFor();
check(true, 'Rolle wieder entfernt');

// Ränge-Baukasten (Issue #8): Vorlage → Vorschau → anlegen; vorhandenen Rang bearbeiten
await page.goto(`${overview}/raenge`);
await page.getByRole('region', { name: 'Vorlagen' }).getByRole('button', { name: '🔨 Mod' }).click();
check((await page.getByTestId('rank-preview').textContent()) === '🔨‖Mod', 'Ränge-Baukasten: Vorlage zeigt Vorschau „🔨‖Mod“');
check(await page.getByText('Dieser Rang bekommt gefährliche Rechte').isVisible(), 'Ränge-Baukasten warnt bei Mod-Rechten');
await page.getByLabel('Trennzeichen').selectOption('・');
await page.getByLabel('Name des Rangs').fill('Moderation');
check((await page.getByTestId('rank-preview').textContent()) === '🔨・Moderation', 'Trennzeichen und Name ändern die Vorschau');
await page.getByRole('button', { name: 'Rang anlegen' }).click();
await page.getByText('Rang „🔨・Moderation“ angelegt.', { exact: false }).waitFor();
check(true, 'Rang angelegt');
await page.getByRole('button', { name: 'Supporter bearbeiten' }).click();
check((await page.getByLabel('Name des Rangs').inputValue()) === 'Supporter' && (await page.getByLabel('Rechte-Paket').inputValue()) === 'unveraendert', 'Bearbeiten lädt den Rang, Rechte bleiben standardmäßig');
await page.getByLabel('Emoji', { exact: true }).fill('🎧');
await page.getByRole('button', { name: 'Änderungen speichern' }).click();
await page.getByText('Rang „🎧 Supporter“ gespeichert.').waitFor();
check(true, 'Rang bearbeitet');
// Ränge-Fixer: Reihenfolge per ↑ ändern, speichern; Vorschlag „Sinnvoll sortieren“
const fixer = page.getByRole('region', { name: 'Ränge-Fixer' });
check((await fixer.getByRole('listitem').count()) === 5, 'Ränge-Fixer listet die verschiebbaren Rollen');
await fixer.getByRole('button', { name: 'Community nach oben' }).click();
check((await fixer.getByRole('listitem').nth(3).getAttribute('aria-label')) === 'Platz 4: Community', '↑ verschiebt eine Rolle');
await fixer.getByRole('button', { name: 'Reihenfolge speichern' }).click();
await page.getByText('Reihenfolge gespeichert (2 Rolle(n) verschoben).').waitFor();
await fixer.getByRole('button', { name: '✨ Sinnvoll sortieren' }).click();
check((await fixer.getByRole('listitem').first().getAttribute('aria-label')) === 'Platz 1: Admin', 'Sinnvoll sortieren: Admin ganz oben');

// Befehls-Übersicht (Wunsch Philip): alle Befehle, Suche, Tabelle „Was man beachten muss“
await page.goto(`${overview}/befehle`);
check((await page.getByRole('region', { name: /^Befehle / }).count()) >= 7, 'Befehls-Übersicht zeigt die Module');
await page.getByLabel('Befehl suchen').fill('timeout');
const modSection = page.getByRole('region', { name: 'Befehle Moderation' });
check((await modSection.getByRole('listitem').getByText('/timeout', { exact: true }).isVisible()) && (await page.getByRole('region', { name: 'Befehle Musik' }).count()) === 0, 'Befehls-Suche filtert');
await modSection.getByText('Was man beachten muss').click();
check(await modSection.getByRole('table', { name: 'Was man beachten muss – Moderation' }).getByText('höchstens 28 Tage', { exact: false }).isVisible(), 'Tabelle „Was man beachten muss“ mit Hinweisen');
check(await page.getByRole('region', { name: 'Julia-Sätze' }).getByText('@Julia wo stelle ich den Willkommenstext ein?').isVisible(), 'Julia-Sätze werden erklärt');

// Spaß-Sprache „Für Dummies“: wählbar, Übersicht zeigt sie an, zurück auf Deutsch
await page.goto(`${overview}/einstellungen`);
await page.locator('#locale').selectOption('dummies');
await page.locator('#locale').locator('xpath=ancestor::form').getByRole('button', { name: 'Speichern' }).click();
await page.waitForTimeout(800);
await page.goto(overview);
check(await page.getByText('🍼 Für Dummies').filter({ visible: true }).first().isVisible(), 'Sprache „Für Dummies“ wählbar und gespeichert');
await page.goto(`${overview}/einstellungen`);
await page.locator('#locale').selectOption('de');
await page.locator('#locale').locator('xpath=ancestor::form').getByRole('button', { name: 'Speichern' }).click();
await page.waitForTimeout(800);

// Ränge in Vorlagen: Rang zur Vorlage „Streamer-Community“, erscheint dort als eigener Rang, wieder entfernen
await page.goto(`${overview}/raenge`);
await page.getByRole('button', { name: /in eine Vorlage$/ }).first().click();
await page.getByLabel('Vorlage', { exact: true }).selectOption({ label: '📺 Streamer-Community' });
await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
await page.getByText(/ist jetzt in .*Streamer-Community/).waitFor();
check(true, 'Ränge: Rang einer Server-Vorlage hinzugefügt');
await page.goto(`${overview}/vorlagen/profile`);
const streamer = page.getByRole('region', { name: 'Profil Streamer-Community' });
await streamer.getByText('🎖️ eigener Rang').first().waitFor();
check(true, 'Server-Profile: eigener Rang steht in der Vorlage');
await streamer.getByRole('button', { name: /aus der Vorlage nehmen$/ }).first().click();
await page.getByText(/Aus der Vorlage genommen/).waitFor();
check(true, 'Server-Profile: eigener Rang wieder aus der Vorlage genommen');

// Server kopieren (Demo: ausgedachter Quell-Server, fertig ohne Bot)
await page.goto(`${overview}/vorlagen/kopieren`);
await page.getByLabel('Quell-Server').selectOption({ label: 'Alter Demo-Server' });
await page.getByRole('region', { name: 'Neue Kopie' }).getByText('Vorschau', { exact: true }).waitFor();
check(await page.getByText(/9 Kanäle\/Kategorien neu/).isVisible(), 'Server kopieren: Vorschau zeigt, was angelegt wird');
await page.getByRole('button', { name: '📋 Kopieren …' }).click();
await page.getByRole('button', { name: 'Ja, kopieren' }).click();
await page.getByText('✅ Fertig – von „Alter Demo-Server“').waitFor();
check(await page.getByText(/✉️ \d+ \/ \d+ Nachrichten/).isVisible(), 'Server kopieren: Kopie mit Nachrichten fertig');
await page.getByRole('button', { name: /Angelegtes wieder löschen/ }).click();
await page.getByText(/Wieder gelöscht/).first().waitFor();
check(true, 'Server kopieren: Angelegtes wieder löschen');

// Dashboard „🍼 Für Dummies“: Knopf oben rechts (Philip 17.10.: wieder als Knopf), einfache Modulnamen, wieder aus
const dummiesButton = () => page.getByRole('button', { name: 'Für Dummies', exact: false }).filter({ visible: true }).first();
await page.goto(overview);
await dummiesButton().click();
await page.getByRole('navigation', { name: 'Server-Navigation' }).getByText('Schiedsrichter').waitFor();
check(await page.getByRole('navigation', { name: 'Server-Navigation' }).getByText('Werkzeugkiste 🧰').isVisible(), 'Dashboard „Für Dummies“: einfache Namen');
await page.goto(`${overview}/moderation`);
await page.getByText(/Gelbe Karte/).first().waitFor();
check(true, 'Dashboard „Für Dummies“: auch in den Bereichen einfache Wörter');
await page.goto(`${overview}/statistiken`);
await page.getByText('👥 So viele Leute sind da').first().waitFor();
check(await page.getByText('🎤 So lange wurde gequatscht').first().isVisible(), 'Dashboard „Für Dummies“: Statistik-Kästen in Baby-Sprache');
await dummiesButton().click();
await page.getByRole('navigation', { name: 'Server-Navigation' }).getByText('Moderation', { exact: true }).waitFor();
check(true, 'Dashboard „Für Dummies“ wieder aus');

// Server-Profile (Issue #5): ganzen Server per Klick einrichten, Sicherung, wieder entfernen
await page.goto(`${overview}/vorlagen/profile`);
check((await page.getByRole('region', { name: /^Profil / }).count()) === 3, 'Server-Profile: drei Baupläne mit Vorschau');
const juliaBefore = await page.request.get(`${overview}/julia`).then((r) => r.status());
await page.getByRole('region', { name: 'Profil Streamer-Community' }).getByRole('button', { name: 'Anwenden …' }).click();
// Rollen & Kanäle übernehmen (Issue #7): Vorschlag „vorhandene übernehmen“, pro Eintrag änderbar
await page.getByRole('list', { name: 'Vorhandenes übernehmen' }).waitFor();
check((await page.getByLabel('Rolle Moderator').inputValue()) === '100000000000000012', 'Profil-Vorschau schlägt vorhandene Rolle „Moderator“ vor');
check((await page.getByLabel('Rolle Live-Ping').inputValue()) === 'new', 'Fehlende Rolle wird neu angelegt');
await page.getByLabel('Rolle Subscriber').selectOption('new');
await page.getByLabel('Übernommene Rollen anpassen', { exact: false }).check();
await page.getByRole('button', { name: 'Ja, „Streamer-Community“ anwenden' }).click();
await page.getByText(/Profil aktiv: 2 Rollen und \d+ Kanäle angelegt, \d+ vorhandene übernommen, 1 Rollen angepasst/).waitFor();
check(true, 'Profil übernimmt Vorhandenes laut Auswahl und passt Rollen an');
await page.reload();
check(await page.getByRole('region', { name: 'Aktives Profil' }).getByText('Aktiv: Streamer-Community').isVisible(), 'Profil ist danach als aktiv markiert');
check((await page.getByRole('button', { name: 'Anwenden …' }).count()) === 0, 'Solange ein Profil aktiv ist, kein zweites anwendbar');
await page.goto(`${overview}/vorlagen/sicherungen`);
check((await page.getByText('Vor Server-Profil „Streamer-Community“').count()) >= 1, 'Vor dem Profil wurde automatisch gesichert');
await page.goto(`${overview}/vorlagen/profile`);
await page.getByRole('button', { name: 'Profil deaktivieren und alten Stand zurückholen' }).click();
await page.getByText(/Profil „Streamer-Community“ entfernt, vorheriger Stand wiederhergestellt\. 1 angepasste Rollen zurückgesetzt/).waitFor();
await page.reload();
check((await page.getByRole('region', { name: 'Aktives Profil' }).count()) === 0 && juliaBefore === 200, 'Deaktivieren holt den alten Stand zurück');
await page.goto(`${overview}/vorlagen/galaxybot`);
await page.getByText('Moin Helfer').waitFor();
check(await page.locator('input[name="scan-bot"]').first().isChecked(), 'Alter Bot mit eigenem Namen wird zur Auswahl angeboten und vorausgewählt');
await page.getByRole('button', { name: 'Bot durchsuchen' }).click();
await page.getByText('GalaxyBot Bad Words').waitFor();
const ruleBox = (name) => page.locator('label', { hasText: name }).locator('input[type="checkbox"]');
check(
  (await ruleBox('GalaxyBot Links').isDisabled()) && (await ruleBox('GalaxyBot Spam').isDisabled()) && (await ruleBox('GalaxyBot Bad Words').isChecked()),
  'Nur-Regex- und Spam-Regeln sind nicht übernehmbar, Wortlisten vorausgewählt',
);
check(await page.getByText(/Regex-Muster kann Moin_Julia nicht übernehmen/).isVisible(), 'Hinweis zu Regex-Mustern');
check(await page.getByText('neues Discord-Format').isVisible(), 'Nachrichten im neuen Discord-Format (Components V2) werden gefunden');
check(await page.getByText(/durfte Moin_Julia nicht lesen/).isVisible(), 'Nicht lesbare Kanäle werden gemeldet');
await page.getByRole('button', { name: 'Ausgewählte übernehmen' }).click();
await page.getByText(/Regel\(n\) übernommen/).waitFor();
await page.getByRole('button', { name: '🎫 Als Ticket-Panel übernehmen' }).first().click();
await page.getByText(/Als Ticket-Panel „.+“ mit \d+ Gründen übernommen/).waitFor();
check(await page.getByRole('link', { name: 'Panel ansehen →' }).isVisible(), 'Ticket-Panel des alten Bots per Klick übernommen');
await page.goto(`${overview}/moderation`);
check((await page.inputValue('textarea[name="badWords.words"]')).includes('spamwort'), 'GalaxyBot-Schimpfwörter landen in der Moderation');
check((await page.inputValue('input[name="mentionSpam.limit"]')) === '6', 'GalaxyBot-Erwähnungslimit übernommen');

// ── Version unten + Update-Knopf (Host-Dienst wird hier nachgespielt) ─────────
if (values.control) {
  const { mkdir, rm, access } = await import('node:fs/promises');
  const path = await import('node:path');
  const ctrl = values.control;
  const put = (name, data) => writeFile(path.join(ctrl, name), typeof data === 'string' ? data : JSON.stringify(data));
  await rm(ctrl, { recursive: true, force: true });
  await mkdir(ctrl, { recursive: true });
  await page.goto(`${base}/servers`);
  const badge = page.locator('footer').getByRole('button', { name: /^v\d+\.\d+\.\d+/ });
  check(await badge.isVisible(), 'Version steht unten auf der Seite');
  await badge.hover();
  await page.locator('footer [role=status]').getByText('Update verfügbar: v9.9.9').waitFor();
  check(true, 'Beim Drüberfahren: „Update verfügbar“ mit neuer Version');
  const current = (await badge.textContent()).match(/v(\d+\.\d+\.\d+)/)[1];
  await badge.click();
  await page.getByRole('heading', { name: 'Änderungsverlauf' }).waitFor();
  check(await page.locator('dialog[aria-labelledby="changelog-title"]').getByText('installiert', { exact: true }).isVisible(), 'Klick öffnet den Änderungsverlauf mit installierter Version');
  await page.keyboard.press('Escape');
  await page.goto(`${base}/system`);
  check(
    (await page.getByRole('heading', { name: '🩹 Selbstheilung' }).isVisible()) &&
      ((await page.getByRole('list', { name: 'Letzte Selbstheilungen' }).count()) + (await page.getByText(/Bisher musste nichts repariert werden/).count())) === 1,
    'System zeigt den Selbstheilungs-Bericht',
  );
  check(await page.getByText('Update-Knopf einmalig einrichten').isVisible(), 'Ohne Host-Dienst erklärt die Seite die Einrichtung');
  await put('agent.json', { installed: true, version: '0.8.4' });
  await page.reload();
  await page.getByRole('button', { name: 'Jetzt auf v9.9.9 updaten' }).click();
  await page.getByText('Update angefordert').waitFor();
  check(await access(path.join(ctrl, 'update-request')).then(() => true, () => false), 'Knopf legt die Anfrage für den Host ab');
  await page.getByRole('button', { name: 'Update läuft …' }).waitFor();
  check(true, 'Knopf ist während des Updates gesperrt');
  // Host: Anfrage abholen, Status „running“, Protokoll schreiben
  await rm(path.join(ctrl, 'update-request'));
  await put('update-status.json', { state: 'running', from: current, to: '', at: new Date().toISOString() });
  await put('update.log', `${String.fromCharCode(27)}[33m…${String.fromCharCode(27)}[0m Baue Images neu (dauert ein paar Minuten)\n`);
  await page.getByText('Baue Images neu').waitFor();
  check(true, 'Protokoll erscheint live (ohne Farbcodes)');
  await put('update-status.json', { state: 'success', from: current, to: '9.9.9', at: new Date().toISOString() });
  await page.getByText(`Update fertig: v${current} → v9.9.9`).waitFor();
  check(true, 'Erfolg wird gemeldet');
  // Hängengebliebenes „läuft“ (Wunsch 13.10.): neuere Version läuft schon → gilt als fertig, Knopf frei
  await put('update-status.json', { state: 'running', from: '0.8.4', to: '', at: new Date().toISOString() });
  await page.reload();
  check((await page.getByRole('button', { name: 'Update läuft …' }).count()) === 0, 'Hängendes „Update läuft“ bei schon neuerer Version: Knopf wieder frei');
  // „läuft“ seit über 45 Minuten → hängen geblieben, Hinweis
  await put('update-status.json', { state: 'running', from: current, to: '', at: new Date(Date.now() - 50 * 60_000).toISOString() });
  await page.reload();
  check((await page.getByText(/hing fest/).count()) === 1 && (await page.getByRole('button', { name: 'Update läuft …' }).count()) === 0, 'Seit 45 Min. „läuft“: Hinweis, Knopf frei');
  await put('update-status.json', { state: 'success', from: current, to: '9.9.9', at: new Date().toISOString() });
  const blocked = await page.request.post(`${base}/api/system/update`, { headers: { origin: base } });
  check(blocked.status() === 409 || blocked.ok(), 'Weitere Anfrage wird angenommen oder sauber abgelehnt');
  await rm(path.join(ctrl, 'update-request'), { force: true });
  const anon = await (await browser.newContext()).request.post(`${base}/api/system/update`);
  check(anon.status() === 403, 'Ohne Anmeldung kein Update möglich');
}

// Server-Übersicht für den Instanz-Admin (Issue #13): ohne Freigabe alles gesperrt → anfragen → Owner gibt frei → Details/Einladung
await page.goto(`${base}/system`);
await page.getByRole('link', { name: /Alle Server mit dem Bot/ }).click();
const demoServer = page.getByRole('listitem', { name: 'Server Moin Demo-Server' });
check((await demoServer.getByRole('button', { name: 'Details' }).isDisabled()) && (await demoServer.getByRole('button', { name: '🎟️ Einladung per DM' }).isDisabled()), 'Betreiber ohne Freigabe: Details und Einladung gesperrt');
await demoServer.getByRole('button', { name: '🙋 Zugang anfragen …' }).click();
await demoServer.getByLabel('Warum brauchst du Zugang?').fill('Smoke-Test: Ticket-Panel ansehen');
await demoServer.getByLabel(/Dashboard verwalten/).check();
await demoServer.getByRole('button', { name: 'Anfrage schicken' }).click();
await demoServer.getByText(/Anfrage wäre jetzt im Log-Kanal/).waitFor();
check(true, 'Zugang anfragen mit Begründung');
await page.goto(`${overview}/einstellungen`);
const operatorBox = page.getByRole('region', { name: 'Betreiber-Zugang' });
await operatorBox.getByText(/Smoke-Test: Ticket-Panel ansehen/).waitFor();
await operatorBox.getByRole('button', { name: '✅ Freigeben' }).click();
await operatorBox.getByText('Freigegeben.').waitFor();
await page.reload();
check(await page.getByRole('note', { name: 'Betreiber-Zugang aktiv' }).isVisible(), 'Freigabe sichtbar: Hinweis oben im Dashboard');
await page.goto(`${base}/system/server`);
await demoServer.getByRole('button', { name: 'Details' }).click();
await demoServer.getByText('Demo-Owner', { exact: true }).waitFor();
check(await demoServer.getByText('# regeln').isVisible(), 'Mit Freigabe: Server-Übersicht zeigt Kanäle und Rollen');
await demoServer.getByRole('button', { name: '🎟️ Einladung per DM' }).click();
check(await demoServer.getByText('Einladung wäre jetzt per DM unterwegs').waitFor().then(() => true, () => false), 'Einladung per DM');
await page.goto(`${overview}/einstellungen`);
await operatorBox.getByRole('button', { name: 'Zugang entziehen' }).click();
await operatorBox.getByText('Zugang entzogen.').waitFor();
await page.reload();
check((await page.getByRole('note', { name: 'Betreiber-Zugang aktiv' }).count()) === 0, 'Zugang entzogen: Hinweis weg');

// API-Kostenlimit (Wunsch Philip, 15.10.): 80 € setzen, bleibt nach Neuladen, wieder entfernen
await page.goto(`${base}/system`);
await page.getByLabel('API-Limit in Euro').fill('80');
await page.getByRole('region', { name: '💸 API-Limit' }).getByRole('button', { name: 'Speichern' }).click();
await page.getByText('API-Limit: höchstens 80 € im Monat.').waitFor();
await page.reload();
check((await page.getByLabel('API-Limit in Euro').inputValue()) === '80' && (await page.getByText(/von 80 €/).isVisible()), 'API-Limit 80 € gespeichert und angezeigt');
await page.getByLabel('API-Limit in Euro').fill('');
await page.getByRole('region', { name: '💸 API-Limit' }).getByRole('button', { name: 'Speichern' }).click();
await page.getByText('Kein API-Limit mehr.').waitFor();
check(true, 'API-Limit wieder entfernt');

// Wartungsmodus (Wunsch 13.10.): alle anderen sehen die Wartungsseite, der Instanz-Admin weiter das Dashboard
{
  await page.goto(`${base}/system`);
  await page.fill('input[placeholder^="z. B. Update läuft"]', 'Bin gleich zurück');
  // Test-Server: dort läuft der Bot in der Wartung normal weiter
  await page.getByRole('group', { name: 'Test-Server' }).getByLabel('Moin Demo-Server').check();
  await page.getByRole('button', { name: '🛠️ Wartung starten (offline nehmen)' }).click();
  await page.getByText(/Wartung ist an/).waitFor();
  check(await page.getByText(/Auf 1 Test-Server\(n\) läuft er normal weiter/).isVisible(), 'Wartung: Test-Server ausgewählt');
  await page.goto(`${base}/servers`);
  check(await page.getByText(/Wartungsmodus ist an – nur du siehst das Dashboard/).isVisible(), 'Wartung: Instanz-Admin sieht weiter alles, mit Hinweisbalken');
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${base}/`);
  check((await visitor.getByRole('heading', { name: 'Kurz in Wartung' }).isVisible()) && (await visitor.getByText('Bin gleich zurück').isVisible()), 'Wartung: alle anderen sehen die Wartungsseite mit Hinweis');
  await visitor.close();
  await page.goto(`${base}/system`);
  await page.getByRole('button', { name: '✅ Wartung beenden – wieder online' }).click();
  await page.getByText(/Wartung beendet/).waitFor();
  const after = await (await browser.newContext()).newPage();
  await after.goto(`${base}/`);
  check((await after.getByRole('heading', { name: 'Kurz in Wartung' }).count()) === 0, 'Wartung beendet: Seite für alle wieder normal');
  await after.close();
}

// Live-Aktualisierung: jede Sekunde neue Daten, aber Pause beim Tippen
{
  let refreshes = 0;
  const count = (req) => {
    const h = req.headers();
    // RSC-Abruf ohne Vorab-Laden (Prefetch) und ohne Server-Aktion = Aktualisierung der Seite
    if (h['rsc'] === '1' && !h['next-router-prefetch'] && !h['next-action']) refreshes++;
  };
  await page.goto(`${overview}/statistiken?live=1`);
  await page.waitForLoadState('networkidle');
  page.on('request', count);
  await page.waitForTimeout(3500);
  check(refreshes >= 2, `Dashboard aktualisiert sich jede Sekunde (${refreshes} in 3,5 s)`);
  await page.goto(`${overview}/logging?live=1`);
  await page.waitForLoadState('networkidle');
  await page.locator('select').first().focus();
  refreshes = 0;
  await page.waitForTimeout(2500);
  check(refreshes === 0, 'Live-Aktualisierung pausiert, solange man etwas auswählt oder tippt');
  page.off('request', count);
}

const foreign = await page.goto(`${base}/g/100000000000000003`);
check(foreign?.status() === 404, 'Server ohne Bot/Rechte → 404');

await browser.close();
if (failed) {
  console.error('\nSmoke-Test FEHLGESCHLAGEN');
  process.exit(1);
}
console.log('\nSmoke-Test bestanden');

/** Löschen & Co. fragen seit 0.64.3 nach („Ja, …“) – dann bestätigen */
async function confirmIfAsked(scope) {
  const ja = scope.getByRole('button', { name: /^Ja, / }).first();
  await ja.waitFor({ timeout: 1500 }).then(() => ja.click()).catch(() => undefined);
}
