/**
 * Karte als Link und gemeinsame Listen.
 */

import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openApp, onboard, fillCard, sectionByTitle } from './helpers';

const WAIT = 25000;

async function createLink(page: Page, label: string): Promise<string> {
  await page.goto('/#/mehr');
  await page.getByRole('link', { name: /Meine Karte als Link/ }).click();
  await page.getByLabel('Wofür ist der Link?').fill(label);
  await page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await page.getByRole('button', { name: 'Link anlegen' }).click();
  const link = await page.getByTestId('card-link-url').inputValue();
  expect(link).toMatch(/#\/k\/[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/);
  return link;
}

test('Karte als Link: ohne App lesbar, immer aktuell, übernehmen, zurückziehen', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await fillCard(otto.page, { phoneMobile: '+49 160 1111111', city: 'Passau' });
  const link = await createLink(otto.page, 'Visitenkarte');
  // Der Link verrät nichts über den Inhalt
  expect(link).not.toContain('Otto');

  // Jemand ohne die App öffnet den Link: keine Frage nach dem Namen, nur die Karte
  const guest = await openApp(browser, link);
  await expect(guest.page.getByRole('heading', { name: 'Otto Vermittler' })).toBeVisible({ timeout: WAIT });
  await expect(guest.page.getByTestId('link-card')).toContainText('+49 160 1111111');
  // Nicht freigegeben: der Ort
  await expect(guest.page.getByTestId('link-card')).not.toContainText('Passau');
  await expect(guest.page.getByLabel('Vorname')).toHaveCount(0);
  await expect(guest.page.getByText('Auch so eine Karte?')).toBeVisible();

  // Ins Telefonbuch übernehmen: eine Kontaktdatei mit den gezeigten Angaben
  const download = guest.page.waitForEvent('download');
  await guest.page.getByRole('button', { name: 'Ins Telefonbuch übernehmen' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Otto-Vermittler.vcf');
  const vcard = await readFile((await file.path())!, 'utf8');
  expect(vcard).toContain('BEGIN:VCARD');
  expect(vcard).toContain('+49 160 1111111');
  expect(vcard).not.toContain('Passau');

  // Der Dienst bekommt weder Namen noch Nummer zu sehen
  const leaked: string[] = [];
  guest.page.on('request', (request) => {
    const body = request.postData() ?? '';
    if (request.url().includes('Otto') || body.includes('Otto') || body.includes('160')) leaked.push(request.url());
  });

  // Otto ändert seine Nummer: Der Link zeigt den neuen Stand
  await fillCard(otto.page, { phoneMobile: '+49 160 2222222' });
  await expect(async () => {
    await guest.page.reload();
    await expect(guest.page.getByTestId('link-card')).toContainText('+49 160 2222222', { timeout: 3000 });
  }).toPass({ timeout: WAIT });
  expect(leaked).toEqual([]);

  // Anna nutzt die App und übernimmt die Karte in ihr Adressbuch
  const anna = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Muster');
  await anna.page.goto(link);
  await expect(anna.page.getByTestId('link-card')).toContainText('+49 160 2222222', { timeout: WAIT });
  await anna.page.getByRole('button', { name: 'In mein P2P Adressbuch übernehmen' }).click();
  await expect(anna.page.getByText('steht jetzt in deinen Kontakten')).toBeVisible();
  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Otto Vermittler/ }).click();
  await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('+49 160 2222222');

  // Otto ändert erneut: Bei Anna aktualisiert sich der Eintrag von selbst, ohne sich zu verdoppeln
  await fillCard(otto.page, { phoneMobile: '+49 160 3333333' });
  await expect(async () => {
    await anna.page.reload();
    await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('+49 160 3333333', { timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await anna.page.goto('/#/');
  await expect(anna.page.getByRole('link', { name: /Otto Vermittler/ })).toHaveCount(1);

  // Otto zieht den Link zurück
  await otto.page.goto('/#/mehr/links');
  await otto.page.getByRole('button', { name: 'Link zurückziehen' }).click();
  await otto.page.getByRole('button', { name: 'Zurückziehen', exact: true }).click();
  await expect(otto.page.getByText('Link zurückgezogen')).toBeVisible({ timeout: WAIT });
  await expect(otto.page.getByTestId('card-link')).toHaveCount(0);
  await guest.page.reload();
  await expect(guest.page.getByText('Diese Karte wurde zurückgezogen')).toBeVisible({ timeout: WAIT });
  await expect(guest.page.getByText('+49 160')).toHaveCount(0);

  await otto.context.close();
  await guest.context.close();
  await anna.context.close();
});

test('Ein unvollständiger oder fremder Link zeigt nichts an', async ({ browser }) => {
  const guest = await openApp(browser, '/#/k/abc');
  await expect(guest.page.getByText('Dieser Link ist unvollständig')).toBeVisible();
  await guest.page.goto('/#/k/AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB');
  await expect(guest.page.getByText('Unter diesem Link liegt keine Karte')).toBeVisible({ timeout: WAIT });
  await guest.context.close();
});

async function openGroup(page: Page, name: string): Promise<void> {
  await page.goto('/#/mehr/listen');
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('Gemeinsame Liste: anlegen, beitreten, Änderungen sehen, übernehmen, verlassen', async ({ browser }) => {
  const otto = await openApp(browser);
  const anna = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await onboard(anna.page, 'Anna', 'Muster');
  await fillCard(otto.page, { phoneMobile: '+49 160 1111111', city: 'Passau' });
  await fillCard(anna.page, { phoneMobile: '+49 151 1111111' });

  // Otto legt die Liste an
  await otto.page.goto('/#/mehr');
  await otto.page.getByRole('link', { name: /Gemeinsame Listen/ }).click();
  await otto.page.getByLabel('Name der Liste').fill('Klasse 4b');
  await otto.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await otto.page.getByRole('button', { name: 'Liste anlegen' }).click();
  await expect(otto.page.getByRole('heading', { name: 'Klasse 4b' })).toBeVisible();
  await expect(otto.page.getByRole('heading', { name: '1 Mitglied' })).toBeVisible();
  const link = await otto.page.getByTestId('group-link').inputValue();
  expect(link).toMatch(/#\/g\/[A-Za-z0-9_-]{22}$/);
  expect(link).not.toContain('Klasse');

  // Anna öffnet den Link und trägt sich ein
  await expect(async () => {
    await anna.page.goto(link);
    await anna.page.reload();
    await expect(anna.page.getByRole('heading', { name: 'Liste „Klasse 4b“' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await anna.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await anna.page.getByRole('button', { name: 'In die Liste eintragen' }).click();
  await expect(anna.page.getByRole('heading', { name: 'Klasse 4b' })).toBeVisible({ timeout: WAIT });
  await expect(anna.page.getByTestId('group-members')).toContainText('Otto Vermittler', { timeout: WAIT });
  await expect(anna.page.getByTestId('group-members')).toContainText('+49 160 1111111');
  // Nicht für die Liste freigegeben: Ottos Ort
  await expect(anna.page.getByTestId('group-members')).not.toContainText('Passau');

  // Bert hat die App noch nie benutzt: Name eintragen, dann beitreten
  const bert = await openApp(browser, link);
  await expect(bert.page.getByText('Du wurdest in eine gemeinsame Liste eingeladen')).toBeVisible();
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByLabel('Nachname').fill('Beispiel');
  await bert.page.getByRole('button', { name: 'Weiter' }).click();
  await expect(bert.page.getByRole('heading', { name: 'Liste „Klasse 4b“' })).toBeVisible({ timeout: WAIT });
  await bert.page.getByRole('button', { name: 'In die Liste eintragen' }).click();
  await expect(bert.page.getByTestId('group-members')).toContainText('Anna Muster', { timeout: WAIT });
  await expect(bert.page.getByTestId('group-members')).toContainText('Otto Vermittler');

  // Otto sieht beide
  await openGroup(otto.page, 'Klasse 4b');
  await expect(async () => {
    await otto.page.reload();
    await expect(otto.page.getByRole('heading', { name: '3 Mitglieder' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await expect(otto.page.getByTestId('group-members')).toContainText('Anna Muster');
  await expect(otto.page.getByTestId('group-members')).toContainText('Bert Beispiel');

  // Anna ändert ihre Nummer: Otto sieht sie in der Liste
  await fillCard(anna.page, { phoneMobile: '+49 151 2222222' });
  await expect(async () => {
    await otto.page.reload();
    await expect(otto.page.getByTestId('group-members')).toContainText('+49 151 2222222', { timeout: 3000 });
  }).toPass({ timeout: WAIT });

  // Otto übernimmt die Mitglieder in seine Kontakte
  await otto.page.getByLabel(/Mitglieder in meine Kontakte übernehmen/).check();
  await expect(async () => {
    await otto.page.goto('/#/');
    await expect(otto.page.getByRole('link', { name: /Anna Muster/ })).toHaveCount(1, { timeout: 3000 });
    await expect(otto.page.getByRole('link', { name: /Bert Beispiel/ })).toHaveCount(1, { timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await otto.page.getByRole('link', { name: /Anna Muster/ }).click();
  await expect(sectionByTitle(otto.page, 'Angaben')).toContainText('+49 151 2222222');

  // Anna verlässt die Liste: Bei Otto verschwindet sie aus der Liste, der übernommene Kontakt bleibt
  await openGroup(anna.page, 'Klasse 4b');
  await anna.page.getByRole('button', { name: 'Liste verlassen' }).click();
  await anna.page.getByRole('button', { name: 'Verlassen', exact: true }).click();
  await expect(anna.page.getByText('Du hast die Liste verlassen')).toBeVisible({ timeout: WAIT });
  await openGroup(otto.page, 'Klasse 4b');
  await expect(async () => {
    await otto.page.reload();
    await expect(otto.page.getByRole('heading', { name: '2 Mitglieder' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: WAIT });
  await expect(otto.page.getByTestId('group-members')).not.toContainText('Anna Muster');
  await otto.page.goto('/#/');
  await expect(otto.page.getByRole('link', { name: /Anna Muster/ })).toHaveCount(1);
  // Kontakte aus der Liste erscheinen nicht doppelt
  await expect(otto.page.getByRole('link', { name: /Bert Beispiel/ })).toHaveCount(1);

  await otto.context.close();
  await anna.context.close();
  await bert.context.close();
});
