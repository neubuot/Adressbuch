/** Chat: direkt von Gerät zu Gerät, wartet bei Bedarf und verlässt die Geräte nicht */

import { expect, test, type Page } from '@playwright/test';
import { CONNECT_TIMEOUT, connect, onboard, openApp } from './helpers';

const bubbles = (page: Page) => page.getByTestId('bubble');

async function openChat(page: Page, name: string) {
  await page.goto('/#/');
  await page.getByRole('link', { name: new RegExp(name) }).first().click();
  await page.getByRole('link', { name: 'Sicherer Chat' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function write(page: Page, text: string) {
  await page.getByLabel(/^Nachricht an/).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
}

/** Alles, was die Seite an einen Server schickt */
function recordTraffic(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`));
  page.on('websocket', (socket) => socket.on('framesent', (frame) => sent.push(String(frame.payload))));
  return sent;
}

test('Chat: schreiben, antworten, Sicherheitszahl vergleichen und löschen', async ({ browser }) => {
  const anna = await openApp(browser);
  const ben = await openApp(browser);
  const traffic = [recordTraffic(anna.page), recordTraffic(ben.page)];
  // Neu laden, damit auch die Leitung zum Vermittlungsdienst mitgeschrieben wird
  await Promise.all([anna.page.reload(), ben.page.reload()]);
  await onboard(anna.page, 'Anna', 'Amann');
  await onboard(ben.page, 'Ben', 'Beck');
  await connect(anna.page, ben.page, 'Privat', 'Privat');

  await openChat(anna.page, 'Ben Beck');
  await expect(anna.page.getByRole('heading', { name: 'Nur du und Ben Beck' })).toBeVisible();
  await expect(anna.page.getByTestId('chat-state')).toHaveText('Direkt verbunden', { timeout: CONNECT_TIMEOUT });
  await write(anna.page, 'Geheimwort Pfefferminztee');
  await expect(anna.page.getByText(/· Angekommen/)).toBeVisible({ timeout: CONNECT_TIMEOUT });

  // Ben sieht den Hinweis in der Leiste, ohne dass der Text dort steht
  const nav = ben.page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: /Chat/ });
  await expect(nav).toContainText('1');
  await expect(ben.page).toHaveTitle(/^\(1\)/);
  await nav.click();
  await ben.page.getByTestId('chats').getByRole('link', { name: /Anna Amann/ }).click();
  await expect(bubbles(ben.page)).toContainText('Geheimwort Pfefferminztee');
  await expect(ben.page).not.toHaveTitle(/^\(/);

  await ben.page.getByLabel(/^Nachricht an/).pressSequentially('Alles klar');
  await expect(anna.page.getByTestId('chat-state')).toHaveText('schreibt gerade …');
  await ben.page.keyboard.press('Enter');
  await expect(bubbles(anna.page)).toHaveCount(2);
  await expect(bubbles(anna.page).last()).toContainText('Alles klar');

  // Beide sehen dieselbe Zahl
  const numbers: string[] = [];
  for (const { page } of [anna, ben]) {
    await page.getByRole('button', { name: /Besonders sicher/ }).click();
    await expect(page.getByTestId('safety-number')).toHaveText(/^\d{30}$/);
    numbers.push((await page.getByTestId('safety-number').textContent())!);
    await page.getByRole('button', { name: 'Alles klar' }).click();
  }
  expect(numbers[0]).toBe(numbers[1]);

  // Der Text ging an keinen Server
  expect(traffic.every((sent) => sent.length > 0)).toBe(true);
  expect(traffic.flat().filter((entry) => entry.includes('Pfefferminztee'))).toEqual([]);

  // Löschen gilt nur für das eigene Gerät und übersteht einen Neustart
  await anna.page.getByRole('button', { name: /Besonders sicher/ }).click();
  await anna.page.getByRole('button', { name: 'Chat löschen' }).click();
  await anna.page.getByRole('dialog').getByRole('button', { name: 'Chat löschen' }).click();
  await expect(bubbles(anna.page)).toHaveCount(0);
  await anna.page.reload();
  await expect(anna.page.getByRole('heading', { name: 'Nur du und Ben Beck' })).toBeVisible();
  await expect(bubbles(ben.page)).toHaveCount(2);

  for (const person of [anna, ben]) await person.context.close();
});

test('Chat: Nachrichten warten auf dem eigenen Gerät und verschwinden mit dem Kontakt', async ({ browser }) => {
  const anna = await openApp(browser);
  const ben = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Amann');
  await onboard(ben.page, 'Ben', 'Beck');
  await connect(anna.page, ben.page, 'Privat', 'Privat');

  // Ohne Postfach: Der Chat darf es nicht brauchen
  for (const { context } of [anna, ben]) await context.route('**/box**', (route) => route.abort());
  await ben.page.goto('about:blank');
  await openChat(anna.page, 'Ben Beck');
  await expect(anna.page.getByTestId('chat-state')).toHaveText('Gerade nicht da', { timeout: CONNECT_TIMEOUT });
  await expect(anna.page.getByTestId('chat-hint')).toContainText('wartet auf deinem Gerät');
  await write(anna.page, 'Bis morgen!');
  await expect(anna.page.getByText(/Wartet auf deinem Gerät/)).toBeVisible();
  await anna.page.reload();
  await expect(bubbles(anna.page)).toContainText('Bis morgen!');

  await ben.page.goto('/#/chat');
  await expect(ben.page.getByTestId('chats')).toContainText('Bis morgen!', { timeout: CONNECT_TIMEOUT });
  await expect(anna.page.getByText(/· Angekommen/)).toBeVisible({ timeout: CONNECT_TIMEOUT });

  await ben.page.goto('/#/');
  await ben.page.getByRole('link', { name: /Anna Amann/ }).first().click();
  await ben.page.getByRole('button', { name: 'Kontakt entfernen' }).click();
  await ben.page.getByRole('dialog').getByRole('button', { name: 'Kontakt entfernen' }).click();
  await expect(ben.page).toHaveURL(/#\/$/);
  await ben.page.goto('/#/chat');
  await expect(ben.page.getByRole('link', { name: 'Ersten Kontakt verbinden' })).toBeVisible();
  await expect
    .poll(() =>
      ben.page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const request = indexedDB.open('P2PAddressBookChat');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const count = request.result.transaction('messages').objectStore('messages').count();
              count.onsuccess = () => {
                request.result.close();
                resolve(count.result);
              };
            };
          })
      )
    )
    .toBe(0);

  for (const person of [anna, ben]) await person.context.close();
});
