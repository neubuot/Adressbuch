import { expect, test, type Page } from '@playwright/test';
import { fillCard, onboard, openApp } from './helpers';

/** Öffnet „Karte zeigen" und liefert den Link hinter dem Code */
async function showCard(page: Page): Promise<string> {
  await page.goto('/#/zeigen');
  await expect(page.locator('img.bcard-qr')).toBeVisible();
  const link = await page.getByTestId('show-link').inputValue();
  expect(link).toContain('/#/k/');
  return link;
}

test('Karten tauschen: Der Gast hat keine App, die Rückkarte kommt an und wird ein Kontakt', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await fillCard(otto.page, { phoneMobile: '0171 3920012' });
  const link = await showCard(otto.page);

  const gast = await openApp(browser, link);
  await expect(gast.page.getByTestId('link-card')).toContainText('0171 3920012');
  await gast.page.getByRole('button', { name: 'Meine Karte zurückschicken' }).click();

  // Nur der Name genügt nicht: Damit könnte Otto niemanden erreichen
  await gast.page.getByLabel('Vorname').fill('Rosa');
  await gast.page.getByLabel('Nachname').fill('Neu');
  await gast.page.getByRole('button', { name: 'Karte senden' }).click();
  await expect(gast.page.getByRole('alert')).toContainText('Nummer oder E-Mail-Adresse');
  await gast.page.getByLabel('Mobil').fill('0171 3920055');
  await gast.page.getByRole('button', { name: 'Karte senden' }).click();
  await expect(gast.page.getByTestId('reply-sent')).toBeVisible();

  // Otto hat den Code noch offen: Die Karte erscheint von selbst
  const received = otto.page.getByTestId('received');
  await expect(received).toContainText('Rosa Neu', { timeout: 20000 });
  await received.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(received).toHaveCount(0);

  await otto.page.goto('/#/');
  await otto.page.getByRole('link', { name: /Rosa Neu/ }).click();
  await expect(otto.page.getByRole('heading', { name: 'Rosa Neu' })).toBeVisible();
  await expect(otto.page.getByRole('link', { name: 'Anrufen' })).toHaveAttribute('href', 'tel:01713920055');

  // Eine übernommene Karte taucht nach dem Neuladen nicht noch einmal auf
  await otto.page.reload();
  await otto.page.goto('/#/zeigen');
  await expect(otto.page.locator('img.bcard-qr')).toBeVisible();
  await otto.page.waitForTimeout(5000);
  await expect(otto.page.getByTestId('received')).toHaveCount(0);
});

test('Karten tauschen: Aus dem Gast wird ein eigenes Adressbuch, Otto steht schon drin und bleibt aktuell', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await fillCard(otto.page, { phoneMobile: '0171 3920012' });
  const link = await showCard(otto.page);

  const gast = await openApp(browser, link);
  await gast.page.getByRole('button', { name: 'Meine Karte zurückschicken' }).click();
  await gast.page.getByLabel('Vorname').fill('Rosa');
  await gast.page.getByLabel('Mobil').fill('0171 3920055');
  await gast.page.getByRole('button', { name: 'Karte senden' }).click();
  await gast.page.getByRole('button', { name: 'Mein Adressbuch anlegen' }).click();

  await expect(gast.page.locator('h1')).toHaveText('Adressbuch von Rosa');
  await expect(gast.page.getByRole('link', { name: /Otto Vermittler/ })).toBeVisible();

  // Es bleibt eine Karte, nicht zwei; übernommen hält sie sich von selbst aktuell
  const received = otto.page.getByTestId('received');
  await expect(received).toContainText('Rosa', { timeout: 20000 });
  await otto.page.waitForTimeout(5000);
  await expect(received.getByRole('button', { name: 'Übernehmen' })).toHaveCount(1);
  await received.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(received).toHaveCount(0);

  await fillCard(gast.page, { phoneMobile: '0171 3920077' });
  await expect(async () => {
    await otto.page.reload();
    await otto.page.goto('/#/');
    await otto.page.getByRole('link', { name: /Rosa/ }).click();
    await expect(otto.page.getByRole('link', { name: '0171 3920077' })).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 45000 });
});

test('Karten tauschen: Wer schon ein Adressbuch hat, wählt aus, was die andere Person sieht', async ({ browser }) => {
  const otto = await openApp(browser);
  await onboard(otto.page, 'Otto', 'Vermittler');
  await fillCard(otto.page, { phoneMobile: '0171 3920012' });
  const link = await showCard(otto.page);

  const anna = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Muster');
  await fillCard(anna.page, { phoneMobile: '0171 3920055', emailPrivate: 'anna@example.org' });
  await anna.page.goto(link);
  await anna.page.getByRole('button', { name: 'Meine Karte zurückschicken' }).click();
  await anna.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await anna.page.getByRole('button', { name: 'Karte senden' }).click();
  await expect(anna.page.getByTestId('reply-sent')).toBeVisible();

  const received = otto.page.getByTestId('received');
  await expect(received).toContainText('Anna Muster', { timeout: 20000 });
  await expect(received).not.toContainText('anna@example.org');

  // Verwerfen legt keinen Kontakt an
  await received.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(received).toHaveCount(0);
  await otto.page.goto('/#/');
  await expect(otto.page.getByRole('link', { name: /Anna Muster/ })).toHaveCount(0);
});

test('Kontakt von Hand anlegen, gratulieren und nach einer neuen Nummer Bescheid sagen', async ({ browser }) => {
  const { page } = await openApp(browser);
  await onboard(page, 'Otto', 'Vermittler');
  await fillCard(page, { phoneMobile: '0171 3920012' });

  await page.goto('/#/');
  await page.getByRole('button', { name: 'Kontakt hinzufügen' }).click();
  await page.getByRole('link', { name: 'Kontakt anlegen' }).click();
  const today = await page.evaluate(() => {
    const now = new Date();
    return `1980-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  await page.locator('#new-firstName').fill('Clara');
  await page.locator('#new-lastName').fill('Sommer');
  await page.locator('#new-phoneMobile').fill('0171 3920055');
  await page.locator('#new-birthday').evaluate((element) => (element.closest('details')!.open = true));
  await page.locator('#new-birthday').fill(today);
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('heading', { name: 'Clara Sommer' })).toBeVisible();

  await page.getByRole('link', { name: 'Gratulieren' }).click();
  await expect(page.getByLabel('Deine Nachricht')).toHaveValue(/Hallo Clara/);
  await expect(page.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/491713920055\?text=Hallo%20Clara/
  );

  await fillCard(page, { phoneMobile: '0171 3920077' });
  await page.getByTestId('tell-hint').getByRole('link', { name: 'Bescheid sagen' }).click();
  await expect(page.getByTestId('tell').first()).toContainText('Clara Sommer');
  const target = await page.getByRole('link', { name: 'WhatsApp' }).first().getAttribute('href');
  const text = decodeURIComponent(target!.split('text=')[1]);
  expect(text).toContain('Hallo Clara');
  expect(text).toContain('neue Nummer');
  expect(text).toContain('/#/k/');
});

test('Einstieg: Die ersten Schritte haken sich ab und lassen sich ausblenden', async ({ browser }) => {
  const { page } = await openApp(browser);
  await onboard(page, 'Otto', 'Vermittler');
  await expect(page.getByText('0 von 4 erledigt')).toBeVisible();
  await fillCard(page, { phoneMobile: '0171 3920012' });
  await page.goto('/#/neu');
  await page.locator('#new-firstName').fill('Clara');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await page.goto('/#/');
  await expect(page.getByText('1 von 4 erledigt')).toBeVisible();
  await page.getByRole('button', { name: 'Nicht mehr zeigen' }).click();
  await page.reload();
  await expect(page.getByRole('link', { name: /Clara/ })).toBeVisible();
  await expect(page.getByText('Dein nächster Schritt')).toHaveCount(0);
});
