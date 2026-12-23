/** Eigenes Bild: auswählen, zuschneiden, freigeben, zurückziehen */

import { expect, test, type Page } from '@playwright/test';
import { CONNECT_TIMEOUT, connect, onboard, openApp } from './helpers';

/** Wählt ein Bild (hier ein Bildschirmfoto der App) und übernimmt den Ausschnitt */
async function choosePhoto(page: Page): Promise<void> {
  await page.goto('/#/karte');
  await page.getByTestId('photo-file').setInputFiles({
    name: 'ich.png',
    mimeType: 'image/png',
    buffer: await page.screenshot(),
  });
  await expect(page.getByRole('heading', { name: 'Ausschnitt wählen' })).toBeVisible();
}

test('Ein Kontakt sieht das Bild erst nach der Freigabe und nach dem Entfernen nicht mehr', async ({ browser }) => {
  test.setTimeout(150000);
  const a = await openApp(browser);
  const b = await openApp(browser);
  await onboard(a.page, 'Anna', 'Adler');
  await onboard(b.page, 'Bert', 'Bauer');
  await connect(a.page, b.page, 'Privat', 'Privat');

  await choosePhoto(a.page);
  // Verschieben und Vergrößern ändern den Ausschnitt
  const picture = a.page.getByTestId('crop').locator('img');
  const start = await picture.getAttribute('style');
  await a.page.getByLabel('Größe').fill('2');
  const zoomed = await picture.getAttribute('style');
  expect(zoomed).not.toBe(start);
  const box = (await a.page.getByTestId('crop').boundingBox())!;
  await a.page.mouse.move(box.x + 100, box.y + 100);
  await a.page.mouse.down();
  await a.page.mouse.move(box.x + 140, box.y + 130, { steps: 4 });
  await a.page.mouse.up();
  expect(await picture.getAttribute('style')).not.toBe(zoomed);
  await a.page.getByRole('button', { name: 'Bild übernehmen' }).click();

  const mine = a.page.getByTestId('photo-edit').locator('img.avatar');
  await expect(mine).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await expect(a.page.locator('.bcard img.bcard-mark')).toBeVisible();
  const photo = (await mine.getAttribute('src'))!;
  expect(photo.length).toBeLessThanOrEqual(12000);
  expect(await mine.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(192);
  await expect(a.page.getByTestId('photo-state')).toHaveText('Noch sieht es keiner deiner Kontakte.');

  // Eine andere Änderung kommt an, das Bild nicht
  await a.page.locator('#city').fill('Vaduz');
  await a.page.getByRole('button', { name: 'Speichern' }).click();
  await b.page.goto('/#/');
  await b.page.getByRole('link', { name: /Anna Adler/ }).click();
  await expect(b.page.locator('.facts').getByText('Vaduz').first()).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await expect(b.page.locator('.contact-head img')).toHaveCount(0);

  await a.page.getByRole('button', { name: 'Allen Kontakten zeigen' }).click();
  await expect(b.page.locator('.contact-head img')).toHaveAttribute('src', photo, { timeout: CONNECT_TIMEOUT });
  await b.page.goto('/#/');
  await expect(b.page.locator('.row img.avatar')).toBeVisible();

  // Nach einem Neustart ist alles noch da
  await a.page.reload();
  await expect(mine).toHaveAttribute('src', photo);

  await a.page.getByRole('button', { name: 'Entfernen' }).click();
  await expect(a.page.getByRole('button', { name: 'Bild auswählen' })).toBeVisible();
  await expect(b.page.locator('.row img.avatar')).toHaveCount(0, { timeout: CONNECT_TIMEOUT });
  await b.page.goto('/#/aktuelles');
  await expect(b.page.getByText('Anna Adler teilt das Bild nicht mehr mit dir')).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test('Karte zeigen: Gäste sehen das Bild nur, wenn es für den Link eingeschaltet ist', async ({ browser }) => {
  const { context, page } = await openApp(browser);
  await onboard(page, 'Anna', 'Adler');
  await choosePhoto(page);
  await page.getByRole('button', { name: 'Bild übernehmen' }).click();
  await expect(page.getByTestId('photo-edit').locator('img.avatar')).toBeVisible();

  await page.goto('/#/zeigen');
  await expect(page.getByTestId('show-link')).toHaveValue(/#\/k\//);
  const url = await page.getByTestId('show-link').inputValue();
  const guest = await openApp(browser, url);
  const guestPhoto = guest.page.getByTestId('link-card').locator('img.bcard-mark');
  await expect(guest.page.getByTestId('link-card')).toContainText('Anna Adler');
  await expect(guestPhoto).toHaveCount(0);

  await page.getByText('Was andere sehen').click();
  await page.getByRole('checkbox', { name: 'Mein Bild zeigen' }).check();
  await expect(async () => {
    await guest.page.reload();
    await expect(guestPhoto).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30000 });
  await guest.context.close();
  await context.close();
});

test('Eine Datei, die kein Bild ist, wird mit einem Hinweis abgelehnt', async ({ browser }) => {
  const { context, page } = await openApp(browser);
  await onboard(page, 'Anna', 'Adler');
  await page.goto('/#/karte');
  await page.getByTestId('photo-file').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('kein Bild') });
  await expect(page.getByRole('alert')).toContainText('lässt sich nicht öffnen');
  await context.close();
});
