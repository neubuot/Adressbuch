/**
 * Mehrere eigene Geräte: Otto koppelt ein zweites Gerät. Beide zeigen
 * dasselbe Adressbuch, Änderungen gehen in beide Richtungen, und Anna als
 * Kontakt merkt davon nichts.
 */

import { test, expect, type Page } from '@playwright/test';
import { openApp, onboard, fillCard, connect, sectionByTitle, CONNECT_TIMEOUT } from './helpers';

/** Das neue Gerät zeigt den Code, das vorhandene gibt ihn ein; beide zeigen danach die Prüfzahl */
async function beginPairing(existing: Page, fresh: Page): Promise<string> {
  await fresh.getByText('Ich habe schon ein Adressbuch').click();
  await fresh.getByRole('link', { name: /möchte dieses Gerät koppeln/ }).click();
  await expect(fresh.getByTestId('pair-code')).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const code = ((await fresh.getByTestId('pair-code').textContent()) ?? '').replace(/[^A-Z0-9]/g, '');

  await existing.goto('/#/mehr');
  await existing.getByRole('link', { name: /Meine Geräte/ }).click();
  await expect(existing.getByTestId('own-devices')).toHaveText('Gerade ist kein anderes deiner Geräte verbunden.');
  await existing.getByLabel('Code vom neuen Gerät').fill(code);
  await existing.getByRole('button', { name: 'Verbinden', exact: true }).click();

  await expect(existing.getByTestId('pair-number')).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await expect(fresh.getByTestId('pair-number')).toBeVisible({ timeout: CONNECT_TIMEOUT });
  const number = (await existing.getByTestId('pair-number').textContent()) ?? '';
  expect(number).toMatch(/^\d{3} \d{3}$/);
  await expect(fresh.getByTestId('pair-number')).toHaveText(number);
  return number;
}

test('Zweites Gerät koppeln: dasselbe Adressbuch, Änderungen in beide Richtungen, der Kontakt merkt nichts', async ({ browser }) => {
  const phone = await openApp(browser);
  const anna = await openApp(browser);
  await onboard(phone.page, 'Otto', 'Vermittler');
  await onboard(anna.page, 'Anna', 'Muster');
  await fillCard(phone.page, { phoneMobile: '+49 160 1111111' });
  await fillCard(anna.page, { phoneMobile: '+49 151 1111111' });
  await connect(phone.page, anna.page, 'Nur Name und Telefon', 'Nur Name und Telefon');

  // Eine private Notiz: Sie muss auf dem zweiten Gerät ankommen, aber nie bei Anna
  await phone.page.goto('/#/');
  await phone.page.getByRole('link', { name: /Anna Muster/ }).click();
  await phone.page.getByLabel('Notizen').fill('Segeln am Bodensee');
  await phone.page.getByLabel('Notizen').blur();
  await expect(phone.page.getByText('Notiz gespeichert')).toBeVisible();

  // Koppeln
  const desk = await openApp(browser);
  await beginPairing(phone.page, desk.page);
  // Vor der Bestätigung hat das neue Gerät nichts erhalten
  await expect(desk.page.getByText('Dein Adressbuch ist angekommen')).toBeHidden();
  await phone.page.getByRole('button', { name: 'Die Zahlen stimmen, Adressbuch übertragen' }).click();
  await expect(phone.page.getByRole('heading', { name: 'Gekoppelt' })).toBeVisible({ timeout: 20000 });

  // Das neue Gerät startet neu und zeigt Ottos Adressbuch samt Notiz
  await expect(desk.page.locator('h1.app-title')).toHaveText('P2P Adressbuch von Otto Vermittler', { timeout: 20000 });
  await desk.page.getByRole('link', { name: /Anna Muster/ }).click();
  await expect(sectionByTitle(desk.page, 'Angaben')).toContainText('+49 151 1111111');
  await expect(desk.page.getByLabel('Notizen')).toHaveValue('Segeln am Bodensee');

  // Beide Geräte finden sich und sind abgeglichen
  await phone.page.goto('/#/mehr/geraete');
  await expect(phone.page.getByTestId('own-devices')).toHaveText(
    'Ein anderes deiner Geräte ist verbunden. Alles ist abgeglichen.',
    { timeout: CONNECT_TIMEOUT }
  );

  // Das neue Gerät verbindet sich von selbst mit Anna
  await desk.page.goto('/#/');
  await expect(desk.page.getByRole('link', { name: /Anna Muster/ })).toContainText('Aktuell', { timeout: CONNECT_TIMEOUT });

  // Änderung auf dem neuen Gerät: kommt bei Anna und auf dem ersten Gerät an
  await fillCard(desk.page, { phoneMobile: '+49 160 2222222' });
  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Otto Vermittler/ }).click();
  await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('+49 160 2222222', { timeout: 20000 });
  await phone.page.goto('/#/karte');
  await expect(phone.page.locator('#phoneMobile')).toHaveValue('+49 160 2222222', { timeout: 20000 });

  // Änderung auf dem ersten Gerät (Notiz): kommt auf dem neuen an
  await phone.page.goto('/#/');
  await phone.page.getByRole('link', { name: /Anna Muster/ }).click();
  await phone.page.getByLabel('Notizen').fill('Segeln am Bodensee, im Juli');
  await phone.page.getByLabel('Notizen').blur();
  await expect(phone.page.getByText('Notiz gespeichert')).toBeVisible();
  await desk.page.goto('/#/');
  await desk.page.getByRole('link', { name: /Anna Muster/ }).click();
  await expect(desk.page.getByLabel('Notizen')).toHaveValue('Segeln am Bodensee, im Juli', { timeout: 20000 });

  // Anna ändert ihre Nummer: Beide Geräte von Otto zeigen sie, die Übersicht nennt sie einmal
  await fillCard(anna.page, { phoneMobile: '+49 151 2222222' });
  await expect(sectionByTitle(desk.page, 'Angaben')).toContainText('+49 151 2222222', { timeout: 20000 });
  await expect(sectionByTitle(phone.page, 'Angaben')).toContainText('+49 151 2222222', { timeout: 20000 });
  for (const device of [phone.page, desk.page]) {
    await device.goto('/#/aktuelles');
    await expect(device.getByText('+49 151 2222222')).toHaveCount(1);
  }

  // Bei Anna steht Otto nur einmal, und Ottos Notiz ist dort nicht angekommen
  await anna.page.goto('/#/');
  await expect(anna.page.getByRole('link', { name: /Otto Vermittler/ })).toHaveCount(1);
  await expect(anna.page.getByRole('link', { name: /Otto Vermittler/ })).toContainText('Aktuell');
  const annaData = await anna.page.evaluate(() => document.body.innerText);
  expect(annaData).not.toContain('Bodensee');

  await phone.context.close();
  await desk.context.close();
  await anna.context.close();
});

test('Koppeln abgebrochen: Es wird nichts übertragen, das neue Gerät bleibt leer', async ({ browser }) => {
  const phone = await openApp(browser);
  await onboard(phone.page, 'Otto', 'Vermittler');
  const desk = await openApp(browser);

  await beginPairing(phone.page, desk.page);
  await phone.page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(phone.page.getByText('Abgebrochen. Es wurde nichts übertragen.')).toBeVisible();

  await expect(desk.page.getByRole('alert')).toContainText('Es wurde nichts verändert', { timeout: 20000 });
  // Das neue Gerät hat weder Namen noch Schlüssel des anderen erhalten
  await desk.page.goto('/#/');
  await expect(desk.page.getByLabel('Vorname')).toBeVisible();
  const keys = await Promise.all([phone.page, desk.page].map((page) => page.evaluate(() => localStorage.getItem('p2p-keypair'))));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);

  await phone.context.close();
  await desk.context.close();
});

test('Gerät mit vorhandenem Adressbuch: Koppeln beginnt erst nach ausdrücklicher Zustimmung', async ({ browser }) => {
  const desk = await openApp(browser);
  await onboard(desk.page, 'Olga', 'Vorhanden');
  await desk.page.goto('/#/mehr');
  await desk.page.getByRole('link', { name: /Meine Geräte/ }).click();
  await desk.page.getByRole('link', { name: 'Dieses Gerät mit einem anderen meiner Geräte koppeln' }).click();

  await expect(desk.page.getByText('Auf diesem Gerät gibt es schon ein Adressbuch')).toBeVisible();
  await expect(desk.page.getByTestId('pair-code')).toHaveCount(0);
  await desk.page.getByRole('button', { name: 'Dieses Adressbuch ersetzen' }).click();
  await desk.page.getByRole('button', { name: 'Ersetzen und koppeln' }).click();
  await expect(desk.page.getByTestId('pair-code')).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  await desk.context.close();
});
