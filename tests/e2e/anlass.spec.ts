/**
 * Postanschriften einsammeln und Adressetiketten drucken: der vollständige Ablauf.
 *
 * Otto legt einen Anlass mit drei Kontakten an. Anna ist verbunden und gibt
 * ihre Anschrift dauerhaft frei, Bert antwortet über seinen Gastlink, bei
 * Carla fehlt die Anschrift weiterhin.
 */

import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, onboard, fillCard, connect } from './helpers';

const WAIT = 25000;

/** Übernimmt Kontakte aus einer Tabelle und wartet, bis die Kontaktliste sie alle zeigt */
async function importContacts(page: Page, rows: string[], total = rows.length): Promise<void> {
  await page.goto('/#/mehr/import');
  const csv = ['Vorname;Nachname', ...rows, ''].join('\n');
  await page.getByLabel('Datei auswählen').setInputFiles({ name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: `${rows.length} Kontakte übernehmen` }).click();
  await expect(page.getByText(`${total} Kontakte`, { exact: true })).toBeVisible();
}

function rowOf(page: Page, name: string) {
  return page.getByTestId('occasion-row').filter({ hasText: name });
}

async function createOccasion(page: Page, name: string, people: string[]): Promise<void> {
  await page.goto('/#/mehr');
  await page.getByRole('link', { name: /Postanschriften einsammeln/ }).click();
  await expect(page.getByRole('heading', { name: 'Postanschriften einsammeln' })).toBeVisible();
  // Gibt es schon Anlässe, steht das Formular hinter einer Schaltfläche
  const field = page.getByLabel('Name des Anlasses');
  await expect(field.or(page.getByRole('button', { name: 'Neuer Anlass' }))).toBeVisible();
  if (!(await field.isVisible())) await page.getByRole('button', { name: 'Neuer Anlass' }).click();
  await field.fill(name);
  for (const person of people) await page.getByTestId('occasion-new-picker').getByLabel(person).check();
  await page.getByRole('button', { name: 'Anlass anlegen' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('Anlass mit drei Kontakten: Status, Gastlink, CSV, Etiketten und ein späterer Anlass', async ({ browser }) => {
  const otto = await openApp(browser);
  const anna = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await onboard(anna.page, 'Anna', 'Muster');
  await fillCard(anna.page, { street: 'Hauptstraße', houseNumber: '5', postalCode: '94032', city: 'Passau' });
  // Anna gibt Otto ihre Anschrift dauerhaft frei
  await connect(otto.page, anna.page, 'Nur Name und Telefon', 'Privat');
  await importContacts(otto.page, ['Bert;Beispiel', 'Carla;Ohne'], 3);

  await createOccasion(otto.page, 'Hochzeitseinladungen', ['Anna Muster', 'Bert Beispiel', 'Carla Ohne']);

  // Stand vor dem Fragen
  await expect(rowOf(otto.page, 'Anna Muster').getByTestId('occasion-status')).toHaveText('Anschrift freigegeben', { timeout: WAIT });
  await expect(rowOf(otto.page, 'Anna Muster')).toContainText('Hauptstraße 5, 94032 Passau');
  await expect(rowOf(otto.page, 'Bert Beispiel').getByTestId('occasion-status')).toHaveText('Anschrift fehlt');
  await expect(rowOf(otto.page, 'Carla Ohne').getByTestId('occasion-status')).toHaveText('Anschrift fehlt');
  // Bei einer vorhandenen Anschrift lässt sich gezielt um Bestätigung bitten
  await expect(rowOf(otto.page, 'Anna Muster').getByRole('button', { name: 'Um Bestätigung bitten' })).toBeVisible();

  // Bert und Carla bekommen je einen persönlichen Link
  await otto.page.getByRole('button', { name: 'Alle ohne Anschrift bitten (2)' }).click();
  await expect(rowOf(otto.page, 'Bert Beispiel').getByTestId('occasion-status')).toHaveText('Anfrage offen', { timeout: WAIT });
  await expect(rowOf(otto.page, 'Carla Ohne').getByTestId('occasion-status')).toHaveText('Anfrage offen');
  const bertLink = await rowOf(otto.page, 'Bert Beispiel').getByTestId('request-link').inputValue();
  const carlaLink = await rowOf(otto.page, 'Carla Ohne').getByTestId('request-link').inputValue();
  expect(bertLink).toMatch(/#\/a\/[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/);
  expect(bertLink).not.toBe(carlaLink);
  // Der Link enthält weder Namen noch Anlass
  expect(bertLink).not.toMatch(/Bert|Hochzeit|Otto/);

  // Bert öffnet seinen Link auf dem Handy, ohne die App je benutzt zu haben
  const bert = await openApp(browser, bertLink);
  await bert.page.setViewportSize({ width: 390, height: 800 });
  await expect(bert.page.getByTestId('request-info')).toContainText('Otto Vermittler bittet dich um deine Postanschrift', { timeout: WAIT });
  await expect(bert.page.getByTestId('request-info')).toContainText('Hochzeitseinladungen');
  await expect(bert.page.getByTestId('request-info')).toContainText('Bert Beispiel');
  await expect(bert.page.getByLabel('Einmalig für diesen Anlass teilen')).toBeChecked();

  const leaked: string[] = [];
  bert.page.on('request', (request) => {
    const body = request.postData() ?? '';
    if (/Ringweg|80331|Beispiel/.test(body) || /Ringweg|Beispiel/.test(request.url())) leaked.push(request.url());
  });

  // Unvollständig abgeschickt: Die Seite sagt, was fehlt
  await bert.page.getByRole('button', { name: 'Anschrift senden' }).click();
  await expect(bert.page.getByRole('alert')).toContainText('Bitte noch ausfüllen');
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByLabel('Nachname').fill('Beispiel');
  await bert.page.getByLabel('Straße').fill('Ringweg');
  await bert.page.getByLabel('Hausnummer').fill('7');
  await bert.page.getByLabel('Postleitzahl').fill('80331');
  await bert.page.getByLabel('Ort').fill('München');
  await bert.page.getByRole('button', { name: 'Anschrift senden' }).click();
  await expect(bert.page.getByRole('heading', { name: 'Danke' })).toBeVisible({ timeout: WAIT });
  await expect(bert.page.getByText('Sie gilt nur für diesen Anlass.')).toBeVisible();
  // Der Dienst hat die Anschrift nicht im Klartext gesehen
  expect(leaked).toEqual([]);
  // Einmalig: Auf Berts Gerät ist kein Adressbuch entstanden
  await bert.page.goto('/#/');
  await expect(bert.page.getByLabel('Vorname')).toBeVisible();

  // Bei Otto: Bert bestätigt, Carla weiter offen, Anna freigegeben
  await expect(async () => {
    await otto.page.reload();
    await expect(rowOf(otto.page, 'Bert Beispiel').getByTestId('occasion-status')).toContainText('Für diesen Anlass bestätigt', { timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await expect(rowOf(otto.page, 'Bert Beispiel')).toContainText('Ringweg 7, 80331 München');
  await expect(rowOf(otto.page, 'Carla Ohne').getByTestId('occasion-status')).toHaveText('Anfrage offen');
  await expect(rowOf(otto.page, 'Carla Ohne')).toContainText('Es fehlt: Straße, Postleitzahl, Ort');
  await expect(rowOf(otto.page, 'Anna Muster').getByTestId('occasion-status')).toHaveText('Anschrift freigegeben');
  await expect(otto.page.getByTestId('occasion-chosen')).toHaveText('2 vollständige Anschriften ausgewählt.');
  // Wer keine vollständige Anschrift hat, lässt sich nicht auswählen
  await expect(rowOf(otto.page, 'Carla Ohne').getByRole('checkbox')).toBeDisabled();

  // CSV: nur vollständige und ausgewählte Anschriften
  const readCsv = async () => {
    const download = otto.page.waitForEvent('download');
    await otto.page.getByRole('button', { name: 'Als CSV exportieren' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('Hochzeitseinladungen.csv');
    return readFile((await file.path())!, 'utf8');
  };
  const both = await readCsv();
  expect(both).toContain('Anna Muster');
  expect(both).toContain('Ringweg');
  expect(both).not.toContain('Carla');
  await rowOf(otto.page, 'Anna Muster').getByRole('checkbox').uncheck();
  const onlyBert = await readCsv();
  expect(onlyBert).not.toContain('Anna Muster');
  expect(onlyBert).toContain('Bert Beispiel');
  await rowOf(otto.page, 'Anna Muster').getByRole('checkbox').check();

  // Die Antwort ist einmalig: Sie steht beim Anlass, nicht am Kontakt
  await otto.page.goto('/#/');
  await otto.page.getByRole('link', { name: /Bert Beispiel/ }).click();
  await expect(otto.page.getByText('Ringweg')).toHaveCount(0);

  // Carlas Link wird widerrufen: Er nimmt nichts mehr an
  await otto.page.goto('/#/mehr');
  await otto.page.getByRole('link', { name: /Postanschriften einsammeln/ }).click();
  await otto.page.getByRole('link', { name: /Hochzeitseinladungen/ }).click();
  await rowOf(otto.page, 'Carla Ohne').getByRole('button', { name: 'Widerrufen' }).click();
  await expect(rowOf(otto.page, 'Carla Ohne').getByTestId('occasion-status')).toHaveText('Anfrage widerrufen', { timeout: WAIT });
  const carla = await openApp(browser, carlaLink);
  await expect(carla.page.getByText('Diese Anfrage wurde zurückgezogen')).toBeVisible({ timeout: WAIT });
  await expect(carla.page.getByLabel('Straße')).toHaveCount(0);

  // --- Etiketten ---
  await otto.page.getByRole('button', { name: 'Adressetiketten drucken' }).click();
  await expect(otto.page.getByRole('heading', { name: 'Adressetiketten drucken' })).toBeVisible();
  await expect(otto.page.getByTestId('label-recipients')).toContainText('Anna Muster');
  await expect(otto.page.getByTestId('label-recipients')).toContainText('Bert Beispiel');
  await expect(otto.page.getByTestId('label-recipients')).not.toContainText('Carla');
  const preview = otto.page.locator('.label-preview');
  await expect(otto.page.getByTestId('label-summary')).toHaveText('2 Etiketten auf 1 Bogen.');
  await expect(preview.getByTestId('label')).toHaveCount(2);
  await expect(preview.getByTestId('label').first()).toHaveAttribute('data-position', '1');

  // Versetzte Startposition auf einem Bogen 3 × 8: ab Etikett 24 passt eines, das zweite läuft auf den Folgebogen
  await otto.page.getByLabel('Erstes freies Etikett auf dem ersten Bogen').fill('24');
  await expect(otto.page.getByTestId('label-summary')).toHaveText('2 Etiketten auf 2 Bögen, Beginn bei Etikett 24.');
  await expect(preview.getByTestId('label-sheet')).toHaveCount(2);
  const first = preview.getByTestId('label-sheet').nth(0).getByTestId('label');
  const second = preview.getByTestId('label-sheet').nth(1).getByTestId('label');
  await expect(first).toHaveCount(1);
  await expect(first).toHaveAttribute('data-position', '24');
  await expect(first).toContainText('Anna Muster');
  await expect(second).toHaveCount(1);
  await expect(second).toHaveAttribute('data-position', '1');
  await expect(second).toContainText('Bert Beispiel');
  await expect(second).toContainText('80331 München');

  // Die Druckansicht hat dieselben Bögen in Originalgröße, mit Maßen in Millimetern
  const printed = otto.page.locator('.label-print');
  await expect(printed.getByTestId('label-sheet')).toHaveCount(2);
  const sheetStyle = await printed.getByTestId('label-sheet').first().getAttribute('style');
  expect(sheetStyle).toContain('width: 210mm');
  expect(sheetStyle).toContain('height: 297mm');
  const labelStyle = await printed.getByTestId('label-sheet').nth(1).getByTestId('label').getAttribute('style');
  expect(labelStyle).toContain('width: 70mm');
  expect(labelStyle).toContain('height: 36mm');
  expect(labelStyle).toContain('left: 0mm');
  expect(labelStyle).toContain('top: 4.5mm');
  // Im Druck ist nur der Bogen zu sehen, nicht die App
  await otto.page.emulateMedia({ media: 'print' });
  await expect(printed).toBeVisible();
  await expect(otto.page.getByRole('heading', { name: 'Adressetiketten drucken' })).toBeHidden();
  await otto.page.emulateMedia({ media: 'screen' });
  // Hinweis für den Druckdialog
  await expect(otto.page.getByText('Skalierung 100 %')).toBeVisible();
  await expect(otto.page.getByText('Kopf- und Fußzeilen ausschalten')).toBeVisible();

  // Einen Empfänger abwählen
  await otto.page.getByTestId('label-recipients').getByLabel(/Anna Muster/).uncheck();
  await expect(otto.page.getByTestId('label-summary')).toHaveText('1 Etikett auf 1 Bogen, Beginn bei Etikett 24.');

  // Eigenes Format: zu breit wird abgewiesen, passend ergibt die erwartete Aufteilung
  await otto.page.getByTestId('label-recipients').getByLabel(/Anna Muster/).check();
  await otto.page.getByLabel('Format (Bogen A4)').selectOption('eigenes');
  await otto.page.getByLabel('Breite eines Etiketts (mm)').fill('120');
  await otto.page.getByLabel('Spalten').fill('2');
  await expect(otto.page.getByRole('alert')).toContainText('das Blatt nur 210 mm');
  await expect(otto.page.getByRole('button', { name: 'Drucken' })).toBeDisabled();
  await otto.page.getByLabel('Breite eines Etiketts (mm)').fill('99,1');
  await otto.page.getByLabel('Höhe eines Etiketts (mm)').fill('139');
  await otto.page.getByLabel('Zeilen').fill('2');
  await otto.page.getByLabel('Rand oben (mm)').fill('9,5');
  await otto.page.getByLabel('Rand links (mm)').fill('4,65');
  await otto.page.getByLabel('Abstand waagrecht (mm)').fill('2,5');
  await otto.page.getByLabel('Erstes freies Etikett auf dem ersten Bogen').fill('4');
  await expect(otto.page.getByTestId('label-summary')).toHaveText('2 Etiketten auf 2 Bögen, Beginn bei Etikett 4.');
  const custom = await printed.getByTestId('label-sheet').first().getByTestId('label').getAttribute('style');
  expect(custom).toContain('width: 99.1mm');
  expect(custom).toContain('left: 106.25mm');
  expect(custom).toContain('top: 148.5mm');
  await expect(otto.page.getByRole('button', { name: 'Drucken' })).toBeEnabled();

  // --- Späterer Anlass: Annas neue, dauerhaft freigegebene Anschrift wird übernommen ---
  await fillCard(anna.page, { street: 'Neue Gasse', houseNumber: '2', postalCode: '10115', city: 'Berlin' });
  await createOccasion(otto.page, 'Weihnachtspost', ['Anna Muster', 'Bert Beispiel']);
  await expect(rowOf(otto.page, 'Anna Muster')).toContainText('Neue Gasse 2, 10115 Berlin', { timeout: WAIT });
  await expect(rowOf(otto.page, 'Anna Muster').getByTestId('occasion-status')).toHaveText('Anschrift freigegeben');
  // Berts einmalige Antwort gilt hier nicht
  await expect(rowOf(otto.page, 'Bert Beispiel').getByTestId('occasion-status')).toHaveText('Anschrift fehlt');

  await otto.context.close();
  await anna.context.close();
  await bert.context.close();
  await carla.context.close();
});

test('Aus der Mehrfachauswahl: Etiketten drucken und Anlass beginnen; fehlende Angaben werden genannt', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await otto.page.goto('/#/mehr/import');
  const csv = ['Vorname;Nachname;Straße;Hausnummer;PLZ;Ort;Land', 'Dora;Ganz;Seeweg;1;78462;Konstanz;', 'Emil;Halb;;;;Ulm;', 'Fay;Fern;Main Street;12;10001;New York;USA', ''].join('\n');
  await otto.page.getByLabel('Datei auswählen').setInputFiles({ name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await otto.page.getByRole('button', { name: '3 Kontakte übernehmen' }).click();
  await expect(otto.page.getByText('3 Kontakte', { exact: true })).toBeVisible();

  await otto.page.getByRole('button', { name: 'Auswählen', exact: true }).click();
  await otto.page.getByRole('button', { name: /Alle 3/ }).click();
  await otto.page.getByRole('button', { name: 'Adressetiketten drucken' }).click();

  await expect(otto.page.getByTestId('label-recipients')).toContainText('Dora Ganz');
  await expect(otto.page.getByTestId('label-incomplete')).toContainText('Emil Halb: Straße, Postleitzahl');
  const preview = otto.page.locator('.label-preview');
  await expect(preview.getByTestId('label')).toHaveCount(2);
  // Inland ohne Land, Ausland in der dort üblichen Reihenfolge mit Land
  await expect(preview.getByTestId('label').filter({ hasText: 'Dora Ganz' })).toHaveText('Dora GanzSeeweg 178462 Konstanz');
  await expect(preview.getByTestId('label').filter({ hasText: 'Fay Fern' })).toHaveText('Fay Fern12 Main StreetNEW YORK 10001USA');

  // Zurück und aus derselben Auswahl einen Anlass beginnen
  await otto.page.goto('/#/');
  await otto.page.getByRole('button', { name: 'Auswählen', exact: true }).click();
  await otto.page.getByRole('button', { name: /Alle 3/ }).click();
  await otto.page.getByRole('button', { name: 'Postanschriften einsammeln' }).click();
  await expect(otto.page.getByRole('heading', { name: 'Postanschriften einsammeln' })).toBeVisible();
  await expect(otto.page.getByText('3 Kontakte ausgewählt')).toBeVisible();
  await otto.page.getByLabel('Name des Anlasses').fill('Sommerfest');
  await otto.page.getByRole('button', { name: 'Anlass anlegen' }).click();
  await expect(otto.page.getByTestId('occasion-summary')).toContainText('3 Kontakte: 2 mit vollständiger Anschrift');
  await expect(rowOf(otto.page, 'Dora Ganz').getByTestId('occasion-status')).toHaveText('Anschrift vorhanden, nicht bestätigt');

  await otto.context.close();
});

test('Gast mit eigenem Adressbuch: Anschrift vorgeschlagen, künftig aktuell halten', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await importContacts(otto.page, ['Gerd;Gast', 'Hans;Zweiter']);
  await createOccasion(otto.page, 'Vereinsbrief', ['Gerd Gast']);
  await rowOf(otto.page, 'Gerd Gast').getByRole('button', { name: 'Um Anschrift bitten' }).click();
  await expect(rowOf(otto.page, 'Gerd Gast').getByTestId('request-link')).toBeVisible({ timeout: WAIT });
  const link = await rowOf(otto.page, 'Gerd Gast').getByTestId('request-link').inputValue();

  // Gerd nutzt die App selbst und hat seine Anschrift auf der eigenen Karte
  const gerd = await openApp(browser);
  await onboard(gerd.page, 'Gerd', 'Gast');
  await fillCard(gerd.page, { street: 'Am Hang', houseNumber: '3', postalCode: '87435', city: 'Kempten' });
  await gerd.page.goto(link);
  await expect(gerd.page.getByTestId('request-info')).toContainText('Vereinsbrief', { timeout: WAIT });
  // Die eigene, sicher zugeordnete Anschrift ist vorgeschlagen
  await expect(gerd.page.getByTestId('request-prefilled')).toBeVisible();
  await expect(gerd.page.getByLabel('Straße')).toHaveValue('Am Hang');
  await gerd.page.getByLabel('Künftig automatisch aktuell halten').check();
  await gerd.page.getByRole('button', { name: 'Anschrift senden' }).click();
  await expect(gerd.page.getByRole('heading', { name: 'Danke' })).toBeVisible({ timeout: WAIT });

  // Bei Otto steht die Anschrift jetzt am Kontakt selbst, ohne zweiten Eintrag
  await expect(async () => {
    await otto.page.reload();
    await expect(rowOf(otto.page, 'Gerd Gast').getByTestId('occasion-status')).toContainText('Für diesen Anlass bestätigt', { timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await expect(rowOf(otto.page, 'Gerd Gast')).toContainText('Am Hang 3, 87435 Kempten');
  await otto.page.goto('/#/');
  await expect(otto.page.getByRole('link', { name: /Gerd Gast/ })).toHaveCount(1);

  // Gerd zieht um: Ein späterer Anlass verwendet die neue Anschrift
  await fillCard(gerd.page, { street: 'Talweg', houseNumber: '9' });
  await otto.page.getByRole('link', { name: /Gerd Gast/ }).click();
  await expect(async () => {
    await otto.page.reload();
    await expect(otto.page.getByText('Talweg').first()).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await createOccasion(otto.page, 'Jahreshauptversammlung', ['Gerd Gast']);
  await expect(rowOf(otto.page, 'Gerd Gast')).toContainText('Talweg 9, 87435 Kempten');
  await expect(rowOf(otto.page, 'Gerd Gast').getByTestId('occasion-status')).toHaveText('Anschrift vorhanden, nicht bestätigt');

  await otto.context.close();
  await gerd.context.close();
});
