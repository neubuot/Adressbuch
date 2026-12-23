import { expect, test } from '@playwright/test';
import { onboard, openApp } from './helpers';

test('Impressum und Datenschutz: ohne Adressbuch, auf Gästeseiten und unter „Mehr“ erreichbar', async ({ browser }) => {
  const { context, page } = await openApp(browser);

  // Erster Start: Der Link öffnet ein neues Fenster, angefangene Eingaben bleiben stehen
  await page.getByLabel('Vorname').fill('Otto');
  const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Impressum' }).click()]);
  await expect(popup.getByRole('heading', { name: 'Impressum' })).toBeVisible();
  await expect(popup.getByTestId('imprint')).toContainText('WEBanizer AG');
  await expect(popup.getByTestId('imprint')).toContainText('HRB 5177');
  await expect(popup.getByRole('link', { name: 'Zur App' })).toBeVisible();
  await popup.close();
  await expect(page.getByLabel('Vorname')).toHaveValue('Otto');

  // Seiten für Gäste
  for (const path of ['/#/k/unbekannt', '/#/a/unbekannt', '/#/koppeln']) {
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Impressum' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Datenschutz' })).toBeVisible();
  }

  // Mit Adressbuch
  await page.goto('/#/');
  await onboard(page, 'Otto', 'Vermittler');
  await page.goto('/#/mehr');
  await page.getByRole('link', { name: 'Impressum' }).click();
  await expect(page.getByTestId('imprint')).toBeVisible();
  await page.getByRole('link', { name: 'Mehr' }).click();
  await expect(page.getByTestId('app-version')).toBeVisible();
  await page.getByRole('link', { name: 'Datenschutz' }).click();
  await expect(page.getByRole('heading', { name: 'Datenschutzhinweis' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '12. Deine Rechte' })).toBeVisible();
  await expect(page.locator('main')).toContainText('WEBanizer AG, Schulgasse 5, 84359 Simbach am Inn');
  await context.close();
});
