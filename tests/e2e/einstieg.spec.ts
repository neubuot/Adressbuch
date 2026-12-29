/**
 * Einstieg: Beim ersten Kontakt soll mehr ankommen als der Name, und auf dem
 * iPhone soll niemand sein Adressbuch in Safari verlieren.
 */

import { test, expect, type Page } from '@playwright/test';
import { openApp, onboard, fillCard, sectionByTitle, CONNECT_TIMEOUT } from './helpers';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

async function inviteLink(page: Page): Promise<string> {
  // Steht dort noch „Verbunden“, bliebe die Ansicht bei derselben Adresse einfach stehen
  await page.goto('/#/');
  await page.goto('/#/verbinden');
  await page.getByRole('button', { name: 'Weiter: Code zeigen' }).click();
  await page.getByRole('button', { name: 'Link kopieren' }).click();
  await expect(page.getByTestId('invite-sent')).toContainText('sieben Tage', { timeout: CONNECT_TIMEOUT });
  return page.getByTestId('invite-link').inputValue();
}

test('Einladung per Link: Der Name steht schon beim Einstieg, und die Handynummer kommt an', async ({ browser }) => {
  const anna = await openApp(browser);
  await anna.context.grantPermissions(['clipboard-write']);
  await onboard(anna.page, 'Anna', 'Muster');
  await fillCard(anna.page, { phoneMobile: '0171 3920012' });
  const link = await inviteLink(anna.page);

  const bert = await openApp(browser, link);
  await expect(bert.page.getByText('Anna Muster lädt dich ein')).toBeVisible();
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByLabel(/Handynummer/).fill(' 0171 3920055 ');
  await bert.page.getByRole('button', { name: 'Weiter' }).click();
  await expect(bert.page.getByTestId('missing-number')).toHaveCount(0);
  await bert.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(bert.page.getByText('Anna Muster sieht von dir: Name und Handynummer.')).toBeVisible({ timeout: CONNECT_TIMEOUT });

  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Bert/ }).click();
  await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('0171 3920055', { timeout: CONNECT_TIMEOUT });
  await anna.context.close();
  await bert.context.close();
});

test('Ohne Nummer sagt die App, dass nur der Name ankommt, und übernimmt eine getippte Nummer beim Verbinden', async ({ browser }) => {
  const anna = await openApp(browser);
  await anna.context.grantPermissions(['clipboard-write']);
  await onboard(anna.page, 'Anna', 'Muster');
  const link = await inviteLink(anna.page);

  const bert = await openApp(browser, link);
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByRole('button', { name: 'Weiter' }).click();
  const hint = bert.page.getByTestId('missing-number');
  await expect(hint).toContainText('Anna Muster kann dich so noch nicht erreichen');
  // Nicht gespeichert, gleich weiter: Die Nummer soll trotzdem mitgehen
  await hint.getByLabel('Handynummer').fill('0171 3920055');
  await bert.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(bert.page.getByText('Anna Muster sieht von dir: Name und Handynummer.')).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await bert.page.goto('/#/karte');
  await expect(bert.page.locator('#phoneMobile')).toHaveValue('0171 3920055');

  // Ganz ohne Nummer geht es auch, dann steht am Ende die Wahrheit
  const next = await inviteLink(anna.page);
  const clara = await openApp(browser, next);
  await clara.page.getByLabel('Vorname').fill('Clara');
  await clara.page.getByRole('button', { name: 'Weiter' }).click();
  await clara.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(clara.page.getByText('Anna Muster sieht von dir: Name.')).toBeVisible({ timeout: CONNECT_TIMEOUT });
  // Auch hier geht eine getippte Nummer beim Weitertippen nicht verloren
  await clara.page.getByTestId('missing-number').getByLabel('Handynummer').fill('0171 3920066');
  await clara.page.getByRole('link', { name: 'Kontakt ansehen' }).click();
  await clara.page.goto('/#/karte');
  await expect(clara.page.locator('#phoneMobile')).toHaveValue('0171 3920066');

  await anna.context.close();
  await bert.context.close();
  await clara.context.close();
});

test('Freigabe gewechselt: Eine getippte Nummer landet nicht unbemerkt auf der Karte', async ({ browser }) => {
  const anna = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Muster');
  await anna.page.goto('/#/verbinden');
  await anna.page.getByTestId('missing-number').getByLabel('Handynummer').fill('0171 3920012');
  await anna.page.getByLabel('Beruflich', { exact: true }).check();
  await expect(anna.page.getByTestId('missing-number')).toContainText('Mit dieser Freigabe kann man dich noch nicht erreichen');
  await anna.page.getByRole('button', { name: 'Weiter: Code zeigen' }).click();
  await expect(anna.page.getByRole('button', { name: 'Link kopieren' })).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await anna.page.goto('/#/karte');
  await expect(anna.page.locator('#phoneMobile')).toHaveValue('');
  await anna.context.close();
});

test('Karte zeigen ohne Nummer: gleich nachtragen, danach steht sie auf der Karte hinter dem Link', async ({ browser }) => {
  const anna = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Muster');
  await anna.page.goto('/#/zeigen');
  const hint = anna.page.getByTestId('missing-number');
  await hint.getByLabel('Handynummer').fill('0171 3920012');
  await hint.getByRole('button', { name: 'Nummer ergänzen' }).click();
  await expect(hint).toHaveCount(0);
  await expect(anna.page.getByTestId('number-saved')).toBeFocused();
  // Freigabe hin und zurück: Die alte Bestätigung darf den Fokus nicht noch einmal holen
  await anna.page.getByText('Was andere sehen').click();
  await anna.page.getByLabel('Beruflich', { exact: true }).check();
  await expect(anna.page.getByTestId('missing-number')).toBeVisible();
  await anna.page.getByLabel('Nur Name und Telefon', { exact: true }).check();
  await expect(anna.page.getByTestId('missing-number')).toHaveCount(0);
  await expect(anna.page.getByTestId('number-saved')).toHaveCount(0);
  await expect(anna.page.getByTestId('show-link')).toHaveValue(/#\/k\//);
  const link = await anna.page.getByTestId('show-link').inputValue();
  const guest = await openApp(browser);
  await expect(async () => {
    await guest.page.goto('/');
    await guest.page.goto(link);
    await expect(guest.page.getByTestId('link-card')).toContainText('0171 3920012', { timeout: 3000 });
  }).toPass({ timeout: 30000 });
  await anna.context.close();
  await guest.context.close();
});

test('Neue Nummer eines Kontakts: „Ins Telefonbuch“ steht direkt unter Aktuelles', async ({ browser }) => {
  const anna = await openApp(browser);
  await anna.context.grantPermissions(['clipboard-write']);
  await onboard(anna.page, 'Anna', 'Muster');
  const link = await inviteLink(anna.page);
  const bert = await openApp(browser, link);
  await bert.page.getByLabel('Vorname').fill('Bert');
  await bert.page.getByLabel(/Handynummer/).fill('0171 3920055');
  await bert.page.getByRole('button', { name: 'Weiter' }).click();
  await bert.page.getByRole('button', { name: 'Verbinden', exact: true }).click();
  await expect(bert.page.getByRole('heading', { name: 'Verbunden' })).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Bert/ }).click();
  await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('0171 3920055', { timeout: CONNECT_TIMEOUT });
  await fillCard(bert.page, { phoneMobile: '0171 3920077' });
  await expect(sectionByTitle(anna.page, 'Angaben')).toContainText('0171 3920077', { timeout: CONNECT_TIMEOUT });

  await anna.page.goto('/#/aktuelles');
  const button = anna.page.getByRole('button', { name: 'Ins Telefonbuch: Bert' });
  await expect(button).toHaveCount(1);
  const download = anna.page.waitForEvent('download');
  await button.click();
  const stream = await (await download).createReadStream();
  let text = '';
  for await (const chunk of stream) text += chunk;
  expect(text).toContain('3920077');
  await anna.context.close();
  await bert.context.close();
});

test('iPhone in Safari: erst auf den Home-Bildschirm, später ein klarer Weg zum Umziehen', async ({ browser }) => {
  const context = await browser.newContext({ userAgent: IPHONE, viewport: { width: 375, height: 740 } });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByTestId('ios-start')).toContainText('Home-Bildschirm');
  await onboard(page, 'Anna', 'Muster');
  await expect(page.getByText('0 von 3 erledigt')).toBeVisible();
  await page.getByTestId('ios-move').getByRole('link', { name: 'So geht der Umzug' }).click();
  await expect(page.getByTestId('ios-steps')).toContainText('Deine Chats kommen nicht mit');
  await expect(page.getByTestId('ios-steps').getByRole('link', { name: /Sicherung/ })).toHaveAttribute('href', /mehr\/sicherung/);
  await page.goto('/#/');
  await page.getByTestId('ios-move').getByRole('button', { name: 'Nicht mehr zeigen' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Kontakte', exact: true })).toBeVisible();
  await expect(page.getByTestId('ios-move')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await context.close();
});
