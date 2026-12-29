/**
 * Verbinden unter Alltagsbedingungen: App kalt über den Link geöffnet,
 * Einladung aus der Hand gegeben, nie gleichzeitig online, kein direkter Weg.
 */

import { test, expect, type Page } from '@playwright/test';
import { openApp, onboard, CONNECT_TIMEOUT, type Person } from './helpers';

/** Öffnet eine Einladung und liefert den vollständigen Link und den kurzen Code */
async function invite(page: Page): Promise<{ link: string; code: string }> {
  await page.goto('/#/verbinden');
  await page.getByRole('button', { name: 'Weiter: Code zeigen' }).click();
  const full = await page.getByTestId('invite-link').inputValue();
  const code = ((await page.getByTestId('invite-code').textContent()) ?? '').replace(/[^A-Z0-9]/g, '');
  expect(full).toMatch(/#\/verbinden\/[A-Z0-9]{8}\/[\w-]{22}\.[\w-]{22}$/);
  return { link: `/${full.slice(full.indexOf('#'))}`, code };
}

/** Teilt den Link über die Zwischenablage und wartet, bis die Einladung hinterlegt ist */
async function send(person: Person): Promise<void> {
  await person.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await person.page.getByRole('button', { name: 'Link kopieren' }).click();
  await expect(person.page.getByTestId('invite-sent')).toContainText('Du kannst die App jetzt schließen');
}

/** Wie in einem Netz, das keinen direkten Weg zulässt */
const blockDirect = (person: Person) =>
  person.context.addInitScript(() => {
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Original {
      constructor(config?: RTCConfiguration) {
        super({ ...config, iceServers: [], iceTransportPolicy: 'relay' });
      }
    } as typeof RTCPeerConnection;
  });

const verbinden = (page: Page) => page.getByRole('button', { name: 'Verbinden', exact: true }).click();
const verbunden = (page: Page) => expect(page.getByRole('heading', { name: 'Verbunden' }));

async function annaUndBert(browser: Parameters<typeof openApp>[0]): Promise<[Person, Person]> {
  const people = await Promise.all([openApp(browser), openApp(browser)]);
  await onboard(people[0].page, 'Anna', 'Muster');
  await onboard(people[1].page, 'Bert', 'Beispiel');
  return people;
}

test('Wer die App schon nutzt und den Link kalt öffnet, erfährt, dass die Verbindung steht', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await bert.page.close();
  const page = await bert.context.newPage();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Anna Muster lädt dich ein' })).toBeVisible();
  await verbinden(page);
  await verbunden(anna.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await verbunden(page).toBeVisible({ timeout: 15000 });
});

test('Die Einladung gilt weiter, wenn die einladende Person die App neu öffnet', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('about:blank');
  await anna.page.goto('/');
  await expect(anna.page.getByTestId('open-invites')).toContainText('Offene Einladung');
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 30000 });
  await expect(anna.page.getByRole('link', { name: /Bert Beispiel/ })).toBeVisible({ timeout: 30000 });
  await expect(anna.page.getByTestId('open-invites')).toHaveCount(0);
});

test('Zwei Personen verbinden sich, ohne je gleichzeitig online zu sein', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('about:blank');

  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 20000 });
  await expect(bert.page.getByTestId('linked-later')).toContainText('sobald Anna Muster die App das nächste Mal öffnet');
  await bert.page.waitForTimeout(3000);
  await bert.page.goto('about:blank');

  await anna.page.goto('/');
  await expect(anna.page.getByRole('link', { name: /Bert Beispiel/ })).toBeVisible({ timeout: 20000 });
  await anna.page.waitForTimeout(3000);
  await anna.page.goto('about:blank');

  await bert.page.goto('/');
  await bert.page.getByRole('link', { name: /Anna Muster/ }).click();
  await expect(bert.page.getByText('Gerade offline')).toBeVisible({ timeout: 30000 });
});

test('Ohne direkten Weg klappt der Link trotzdem, und die App nennt den Grund', async ({ browser }) => {
  const anna = await openApp(browser, 'about:blank');
  const bert = await openApp(browser, 'about:blank');
  await blockDirect(bert);
  await anna.page.goto('/');
  await bert.page.goto('/');
  await onboard(anna.page, 'Anna', 'Muster');
  await onboard(bert.page, 'Bert', 'Beispiel');

  // Nur mit dem kurzen Code geht es nicht. Das wird gesagt, mit einem Ausweg.
  const { link, code } = await invite(anna.page);
  await bert.page.goto('/#/verbinden/code');
  await bert.page.getByLabel('Oder Code eintippen').fill(code);
  await verbinden(bert.page);
  await expect(bert.page.getByTestId('connect-status')).toContainText('keinen direkten Weg', { timeout: CONNECT_TIMEOUT });
  await expect(bert.page.getByTestId('connect-status')).toContainText('Einladungslink');

  // Der Link derselben Einladung führt ans Ziel
  await bert.page.getByRole('button', { name: 'Noch einmal versuchen' }).isVisible();
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 20000 });
  await verbunden(anna.page).toBeVisible({ timeout: 30000 });
  await bert.page.getByRole('link', { name: 'Kontakt ansehen' }).click();
  await expect(bert.page.locator('.contact-head')).toContainText('Kein direkter Weg', { timeout: CONNECT_TIMEOUT });
});

test('Gleich nach einer Verbindung lässt sich die nächste Person einladen', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(anna.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await anna.page.getByTestId('invite-friends').click();
  await anna.page.getByRole('dialog').getByText('Andere Wege').click();
  await anna.page.getByRole('button', { name: /Einladen und gleich verbinden/ }).click();
  await expect(anna.page.getByRole('button', { name: 'Weiter: Code zeigen' })).toBeVisible();
});

test('Eine benutzte Einladung sagt der zweiten Person, was los ist', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const clara = await openApp(browser);
  await onboard(clara.page, 'Clara', 'Sommer');
  const { link } = await invite(anna.page);
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await verbunden(anna.page).toBeVisible({ timeout: CONNECT_TIMEOUT });

  await clara.page.goto(link);
  await expect(clara.page.getByText('Diese Einladung gilt nicht mehr')).toBeVisible({ timeout: 20000 });
  await clara.page.getByRole('button', { name: 'Anderen Code eingeben' }).click();
  await expect(clara.page.getByLabel('Oder Code eintippen')).toBeVisible();
  await clara.page.goto('/#/');
  await expect(clara.page.getByRole('link', { name: /Anna Muster/ })).toHaveCount(0);
});

test('Eine zurückgezogene Einladung gilt nicht mehr', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('/#/');
  await anna.page.getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(anna.page.getByTestId('open-invites')).toHaveCount(0);
  await expect(async () => {
    await bert.page.goto('/#/');
    await bert.page.goto(link);
    await expect(bert.page.getByText('Diese Einladung gilt nicht mehr')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20000 });
});

test('Nach einer toten Leitung findet die App beim Zurückkehren von selbst wieder Anschluss', async ({ browser }) => {
  const anna = await openApp(browser, 'about:blank');
  let dead = false;
  let lines = 0;
  // Eine Leitung, die nach dem Ruhezustand offen aussieht, aber nichts mehr überträgt
  await anna.page.routeWebSocket(/.*/, (socket) => {
    const mine = ++lines;
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!(dead && mine === 1)) server.send(message);
    });
    server.onMessage((message) => {
      if (!(dead && mine === 1)) socket.send(message);
    });
  });
  await anna.page.goto('/');
  const bert = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Muster');
  await onboard(bert.page, 'Bert', 'Beispiel');
  const { link } = await invite(anna.page);
  dead = true;
  await anna.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => lines, { timeout: 15000 }).toBeGreaterThan(1);
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await verbunden(anna.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
});

test('Eingabe eines Codes: Hilfe bei Tippfehlern, eingefügte Links, fremde Links', async ({ browser }) => {
  const { page } = await openApp(browser);
  await onboard(page, 'Anna', 'Muster');
  await page.goto('/#/verbinden/code');
  const field = page.getByLabel('Oder Code eintippen');
  await field.fill('ABCD');
  await expect(page.getByText('Noch 4 Zeichen')).toBeVisible();
  await field.fill('ABCDEFG0');
  await expect(page.getByText('Codes enthalten kein O, I, 0 oder 1')).toBeVisible();
  await field.fill('https://example.org/etwas');
  await expect(page.getByText('Das ist weder ein Code noch ein Einladungslink')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeDisabled();
  await field.fill(`https://adr.example/#/verbinden/ABCDEFGH/${'aB3_-'.repeat(4)}xy.${'cD4_-'.repeat(4)}zz`);
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeEnabled();
  await field.fill(`https://adr.example/#/k/${'a'.repeat(30)}`);
  await expect(page).toHaveURL(/#\/k\/a+/);
});

test('Wartet niemand, sagt die App das nach kurzer Zeit und bietet Auswege', async ({ browser }) => {
  const { page } = await openApp(browser);
  await onboard(page, 'Anna', 'Muster');
  await page.goto('/#/verbinden/code');
  await page.getByLabel('Oder Code eintippen').fill('ABCD-EFGH');
  await verbinden(page);
  await expect(page.getByText('Hier wartet gerade niemand')).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Stimmt der Code?')).toBeVisible();
  // Ein neuer Versuch darf Hinweis und Auswege nicht für immer verschwinden lassen
  await page.getByRole('button', { name: 'Noch einmal versuchen' }).click();
  await expect(page.getByText('Hier wartet gerade niemand')).toHaveCount(0);
  await expect(page.getByText('Hier wartet gerade niemand')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Anderen Code eingeben' }).click();
  await expect(page.getByLabel('Oder Code eintippen')).toHaveValue('');
});

/** Lässt die gemerkten Einladungen eines Geräts ablaufen, als wäre die Zeit vergangen */
const expire = (page: Page) =>
  page.evaluate(() => {
    const key = 'adressbuch.einladungen';
    const items = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<{ expires: number }>;
    localStorage.setItem(key, JSON.stringify(items.map((item) => ({ ...item, expires: Date.now() - 1000 }))));
  });

test('Eine rechtzeitige Zusage kommt an, auch wenn die App erst nach Ablauf wieder geöffnet wird', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('/healthz');
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 20000 });
  await expire(anna.page);
  await anna.page.goto('/');
  await expect(anna.page.getByRole('link', { name: /Bert Beispiel/ })).toBeVisible({ timeout: 20000 });
});

test('Antwortet der Dienst beim Annehmen nicht, holt die App die Zusage nach', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('about:blank');
  await bert.context.route('**/box', (route) => route.abort());
  await bert.page.goto(link);
  await verbinden(bert.page);
  await expect(bert.page.getByText('Der Dienst nimmt deine Zusage gerade nicht an')).toBeVisible({ timeout: 20000 });
  await bert.context.unroute('**/box');
  await verbunden(bert.page).toBeVisible({ timeout: 40000 });
});

test('Nehmen zwei Personen gleichzeitig direkt an, bekommt genau eine den Kontakt', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const clara = await openApp(browser);
  await onboard(clara.page, 'Clara', 'Sommer');
  // Ohne Postfach geht es nur direkt; beide warten schon, wenn Anna die App öffnet
  await anna.page.evaluate(() => localStorage.setItem('adressbuch.postfach.aus', '1'));
  const { link } = await invite(anna.page);
  await anna.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await anna.page.getByRole('button', { name: 'Link kopieren' }).click();
  await expect(anna.page.getByTestId('invite-sent')).toContainText('gleichzeitig');
  await anna.page.goto('about:blank');
  for (const { page } of [bert, clara]) {
    await page.goto(link);
    await verbinden(page);
  }
  await anna.page.goto('/');
  const lost = (page: Page) => page.getByText('Diese Einladung gilt nicht mehr').isVisible();
  await expect
    .poll(async () => [await lost(bert.page), await lost(clara.page)].filter(Boolean).length, { timeout: CONNECT_TIMEOUT })
    .toBe(1);
  await expect(anna.page.locator('a[href*="#/kontakt/"]')).toHaveCount(1);
  const loser = (await lost(bert.page)) ? bert.page : clara.page;
  const winner = loser === bert.page ? clara.page : bert.page;
  await expect(winner.getByRole('heading', { name: 'Verbunden' })).toBeVisible({ timeout: 20000 });
  await loser.goto('/#/');
  await expect(loser.getByRole('link', { name: /Anna Muster/ })).toHaveCount(0);
});

test('Nimmt jemand eine frühere Einladung an, bleibt die gerade gezeigte stehen', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('/#/');
  await expect(anna.page.getByTestId('open-invites')).toBeVisible();
  const second = await invite(anna.page);
  expect(second.link).not.toBe(link);
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 20000 });
  await expect(anna.page.getByText('Bert Beispiel hat deine Einladung angenommen')).toBeVisible({ timeout: 20000 });
  await expect(anna.page.getByTestId('invite-code')).toBeVisible();
  expect((await anna.page.getByTestId('invite-link').inputValue()).endsWith(second.link.slice(1))).toBe(true);
});

test('Ohne Netz zurückgezogen: Die App sagt es ehrlich und sperrt den Link später', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('/#/');
  await anna.context.route('**/box', (route) => route.abort());
  await anna.page.getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(anna.page.getByText('sobald der Dienst erreichbar ist')).toBeVisible({ timeout: 20000 });
  await anna.context.unroute('**/box');
  await anna.page.reload();
  await expect(async () => {
    await bert.page.goto('/#/');
    await bert.page.goto(link);
    await expect(bert.page.getByText('Diese Einladung gilt nicht mehr')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20000 });
});

test('Zwei Eingeladene, die sich schon kennen, stören einander nicht', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const clara = await openApp(browser);
  await onboard(clara.page, 'Clara', 'Sommer');
  const first = await invite(bert.page);
  await clara.page.goto(first.link);
  await verbinden(clara.page);
  await verbunden(clara.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await verbunden(bert.page).toBeVisible({ timeout: CONNECT_TIMEOUT });

  // Beide warten mit demselben Code, bevor Anna wieder erreichbar ist
  const { code } = await invite(anna.page);
  await anna.context.setOffline(true);
  for (const { page } of [bert, clara]) {
    await page.goto('/#/verbinden/code');
    await page.getByLabel('Oder Code eintippen').fill(code);
    await verbinden(page);
  }
  await bert.page.waitForTimeout(2000);
  await expect(bert.page.getByRole('heading', { name: 'Ihr seid bereits verbunden' })).toHaveCount(0);
  await expect(clara.page.getByRole('heading', { name: 'Ihr seid bereits verbunden' })).toHaveCount(0);
  await anna.context.setOffline(false);
  await verbunden(anna.page).toBeVisible({ timeout: CONNECT_TIMEOUT });
  const done = (page: Page) => page.getByRole('heading', { name: 'Verbunden' }).isVisible();
  await expect.poll(async () => [await done(bert.page), await done(clara.page)].filter(Boolean).length, { timeout: 20000 }).toBe(1);
});

test('Geht die Antwort auf die Zusage verloren, entsteht der Kontakt trotzdem auf beiden Seiten', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('about:blank');
  // Die Zusage erreicht den Dienst, die Antwort kommt nicht zurück
  let lost = 0;
  await bert.context.route('**/box', async (route) => {
    if (!Object.keys(JSON.parse(route.request().postData() ?? '{}').put ?? {}).length) return route.continue();
    await route.fetch();
    lost++;
    return route.abort();
  });
  await bert.page.goto(link);
  await verbinden(bert.page);
  await expect.poll(() => lost, { timeout: 20000 }).toBeGreaterThan(0);
  await bert.page.goto('about:blank');
  await anna.page.goto('/');
  await expect(anna.page.getByRole('link', { name: /Bert Beispiel/ })).toBeVisible({ timeout: 20000 });
  await anna.page.waitForTimeout(1500);
  await bert.context.unroute('**/box');
  await bert.page.goto('/');
  await expect(bert.page.getByRole('link', { name: /Anna Muster/ })).toBeVisible({ timeout: 20000 });
});

test('War jemand anderes schneller, bleibt kein einseitiger Kontakt zurück', async ({ browser }) => {
  const [anna, bert] = await annaUndBert(browser);
  const { link } = await invite(anna.page);
  await send(anna);
  await anna.page.goto('/healthz');
  await bert.page.goto(link);
  await verbinden(bert.page);
  await verbunden(bert.page).toBeVisible({ timeout: 20000 });
  await bert.page.waitForTimeout(1000);
  await bert.page.goto('about:blank');
  // Anna zieht ohne Netz zurück, bevor sie von der Zusage weiß
  await anna.context.route('**/box', (route) => route.abort());
  await anna.page.goto('/');
  await anna.page.getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(anna.page.getByText('sobald der Dienst erreichbar ist')).toBeVisible({ timeout: 20000 });
  await anna.context.unroute('**/box');
  await anna.page.reload();
  await anna.page.waitForTimeout(2000);
  await bert.page.goto('/');
  await expect(bert.page.getByText('Die Einladung war schon vergeben oder zurückgezogen')).toBeVisible({ timeout: 20000 });
  await expect(bert.page.getByRole('link', { name: /Anna Muster/ })).toHaveCount(0);
});

test('Ein abgeschnittener Link sagt es und führt zur Eingabe', async ({ browser }) => {
  const { page } = await openApp(browser);
  await onboard(page, 'Anna', 'Muster');
  await page.goto('/#/verbinden/ABCDEFGH/abc');
  await expect(page.getByText('Dieser Link ist unvollständig')).toBeVisible();
  await page.getByRole('button', { name: 'Anderen Code eingeben' }).click();
  await page.getByLabel('Oder Code eintippen').fill('https://adr.example/#/verbinden/ABCDEFGH/abc');
  await expect(page.getByText('Dieser Link ist unvollständig')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verbinden', exact: true })).toBeDisabled();
});
