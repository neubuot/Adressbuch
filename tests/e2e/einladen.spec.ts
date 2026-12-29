/**
 * Freunde einladen: Der Button steht in jeder Ansicht, danach wird gefragt,
 * ob nur empfohlen oder gleich verbunden werden soll.
 */

import { test, expect } from '@playwright/test';
import { openApp, onboard, connect } from './helpers';

const SHOTS = process.env.SHOT_DIR;

test('Freunde einladen: in jeder Ansicht, nur empfehlen oder gleich verbinden', async ({ browser }) => {
  const otto = await openApp(browser);
  const anna = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await onboard(anna.page, 'Anna', 'Muster');
  await connect(otto.page, anna.page, 'Nur Name und Telefon', 'Nur Name und Telefon');
  await otto.page.goto('/#/');
  const annaId = ((await otto.page.getByRole('link', { name: /Anna Muster/ }).getAttribute('href')) ?? '').split('/').pop() ?? '';

  const views = [
    '/#/',
    '/#/aktuelles',
    '/#/karte',
    '/#/mehr',
    `/#/kontakt/${annaId}`,
    `/#/kontakt/${annaId}/freigabe`,
    '/#/mehr/links',
    '/#/mehr/listen',
    '/#/mehr/anlaesse',
    '/#/mehr/geraete',
    '/#/mehr/sicherung',
    '/#/mehr/import',
    '/#/mehr/export',
    '/#/mehr/tags',
    '/#/mehr/vertraute',
    '/#/mehr/verbindung',
    '/#/etiketten',
    '/#/verbinden',
  ];
  for (const view of views) {
    await otto.page.goto(view);
    await expect(otto.page.locator('h2').first()).toBeVisible();
    await expect(otto.page.getByTestId('invite-friends'), `Button fehlt auf ${view}`).toBeVisible();
    await expect(otto.page.getByTestId('invite-friends')).toHaveText('Freunde einladen');
  }

  // Auffällig: in der Akzentfarbe
  const color = await otto.page.getByTestId('invite-friends').evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(color).toBe('rgb(239, 106, 31)');

  // Nach dem Antippen: die Frage
  await otto.page.goto('/#/karte');
  await otto.page.getByTestId('invite-friends').click();
  const dialog = otto.page.getByRole('dialog', { name: 'Freunde einladen' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Meine Karte schicken/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Nur die App empfehlen/ })).toBeHidden();
  await dialog.getByText('Andere Wege').click();
  await expect(dialog.getByRole('button', { name: /Nur die App empfehlen/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Einladen und gleich verbinden/ })).toBeVisible();
  if (SHOTS) await otto.page.screenshot({ path: `${SHOTS}/einladen-dialog.png` });

  // Abbrechen schließt, ohne etwas zu tun
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog).toBeHidden();
  await expect(otto.page).toHaveURL(/#\/karte$/);

  // Nur empfehlen: ein Link zur App, ohne Code und ohne Angaben
  await otto.page.getByTestId('invite-friends').click();
  await otto.page.getByRole('dialog').getByText('Andere Wege').click();
  await otto.page.getByRole('button', { name: /Nur die App empfehlen/ }).click();
  const recommend = otto.page.getByRole('dialog', { name: 'App empfehlen' });
  await expect(recommend).toBeVisible();
  const link = await recommend.getByTestId('recommend-link').inputValue();
  expect(link).toBe('http://localhost:4173/');
  await expect(recommend.getByRole('img', { name: 'QR-Code mit dem Link zur App' })).toBeVisible();
  await expect(recommend.getByRole('button', { name: 'Link teilen' })).toBeVisible();
  if (SHOTS) await otto.page.screenshot({ path: `${SHOTS}/einladen-empfehlen.png` });
  await recommend.getByRole('button', { name: 'Zurück' }).click();
  await expect(otto.page.getByRole('dialog', { name: 'Freunde einladen' })).toBeVisible();
  await otto.page.getByRole('button', { name: 'Abbrechen' }).click();

  // Wer den Empfehlungslink öffnet, beginnt ein eigenes Adressbuch, ohne Verbindung
  const bert = await openApp(browser, link);
  await expect(bert.page.getByLabel('Vorname')).toBeVisible();

  // Einladen und gleich verbinden: der übliche Ablauf, an dessen Ende eine Verbindung steht
  await otto.page.getByTestId('invite-friends').click();
  await otto.page.getByRole('dialog').getByText('Andere Wege').click();
  await otto.page.getByRole('button', { name: /Einladen und gleich verbinden/ }).click();
  await expect(otto.page).toHaveURL(/#\/verbinden$/);
  await expect(otto.page.getByLabel('Nur Name und Telefon', { exact: true })).toBeVisible();
  await otto.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await otto.page.getByRole('button', { name: 'Weiter: Code zeigen' }).click();
  const code = ((await otto.page.getByTestId('invite-code').textContent()) ?? '').replace(/[^A-Z0-9]/g, '');
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByLabel('Nachname').fill('Beispiel');
  await bert.page.getByRole('button', { name: 'Fertig' }).click();
  await bert.page.goto(`/#/verbinden/${code}`);
  await bert.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await bert.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(otto.page.getByRole('heading', { name: 'Verbunden' })).toBeVisible({ timeout: 60000 });

  await otto.context.close();
  await anna.context.close();
  await bert.context.close();
});

test('Freunde einladen auf dem Handy: Button passt in die Kopfzeile, auch bei langem Namen', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  await page.goto('/');
  await onboard(page, 'Maximilian-Alexander', 'von Hohenstein-Wittgenstein');
  const button = page.getByTestId('invite-friends');
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  // Kein waagrechtes Scrollen
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scroll).toBeLessThanOrEqual(360);
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/einladen-handy.png` });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/einladen-handy-dunkel.png` });
  }
  await context.close();
});
