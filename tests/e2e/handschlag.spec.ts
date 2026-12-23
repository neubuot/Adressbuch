import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CONNECT_TIMEOUT, connect, onboard, openApp } from './helpers';

const TXID = 'ab'.repeat(32);
const BLOCK_TIME = Date.UTC(2026, 11, 24, 2, 10) / 1000;

/** Wurzel eines Baums mit einem einzigen Beleg */
const rootFor = (hash: string) => createHash('sha256').update(Buffer.from([0])).update(Buffer.from(hash, 'hex')).digest('hex');

/** Stellt Sammelstelle und Doichain nach. Kein Test schreibt auf die echte Kette. */
async function fakeChain(context: BrowserContext, state: { ready: boolean; known?: boolean }) {
  const hashes = new Set<string>();
  await context.route('**/anchor', async (route) => {
    const asked = (route.request().postDataJSON() as { hashes: string[] }).hashes;
    asked.forEach((hash) => hashes.add(hash));
    const proofs = state.ready
      ? Object.fromEntries(
          asked.map((hash) => [
            hash,
            { root: rootFor(hash), path: [], block: 445100, time: new Date(BLOCK_TIME * 1000).toISOString(), txid: TXID },
          ])
        )
      : {};
    await route.fulfill({ json: { active: true, proofs, waiting: state.ready ? [] : asked } });
  });
  await context.route('https://verifile.it/**', async (route) => {
    const hash = route.request().url().split('/').pop();
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json:
        state.known === false
          ? { hash, status: 'unknown' }
          : { hash, status: 'confirmed', first_anchored: { height: 445100, block_time: BLOCK_TIME, txid: TXID } },
    });
  });
  return hashes;
}

/** Ein großes, buntes Bild als Datei */
async function picture(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1600;
    const context = canvas.getContext('2d')!;
    for (let i = 0; i < 1500; i++) {
      context.fillStyle = `hsl(${(i * 47) % 360} 70% ${30 + (i % 50)}%)`;
      context.fillRect((i * 733) % 2400, (i * 389) % 1600, 90, 70);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

test('Handschlag: vorschlagen, zustimmen, nachweisen und ohne App prüfen', async ({ browser }) => {
  const anna = await openApp(browser);
  const ben = await openApp(browser);
  const state = { ready: false };
  const hashesA = await fakeChain(anna.context, state);
  const hashesB = await fakeChain(ben.context, state);
  await onboard(anna.page, 'Anna', 'Amann');
  await onboard(ben.page, 'Ben', 'Beck');
  await connect(anna.page, ben.page, 'Privat', 'Privat');

  // Anna schlägt vor, mit Foto
  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Ben Beck/ }).first().click();
  await anna.page.getByRole('link', { name: 'Handschlag vorschlagen' }).click();
  await anna.page.getByRole('button', { name: 'Vorschlagen' }).click();
  await expect(anna.page.getByRole('alert')).toContainText('Schreib auf');
  await anna.page.getByLabel('Was habt ihr ausgemacht?').fill('Ich hüte vom 2. bis 9. Januar deinen Hund.');
  await anna.page.getByTestId('handshake-file').setInputFiles({ name: 'hund.png', mimeType: 'image/png', buffer: await picture(anna.page) });
  await expect(anna.page.getByAltText('Ausgewähltes Foto')).toBeVisible();
  await anna.page.getByRole('button', { name: 'Vorschlagen' }).click();
  await expect(anna.page.getByTestId('handshake-state')).toHaveText('Wartet auf Ben Beck');

  // Ben findet ihn unter Neues und stimmt zu
  await ben.page.goto('/#/aktuelles');
  await ben.page.getByTestId('handshake').getByRole('link').click({ timeout: CONNECT_TIMEOUT });
  await expect(ben.page.getByTestId('handshake-text')).toHaveText('Ich hüte vom 2. bis 9. Januar deinen Hund.');
  await expect(ben.page.getByAltText('Foto zum Handschlag')).toBeVisible({ timeout: CONNECT_TIMEOUT });
  await ben.page.getByRole('button', { name: 'Einverstanden' }).click();
  await ben.page.getByRole('button', { name: 'Ja, abgemacht' }).click();
  await expect(ben.page.getByTestId('handshake-state')).toHaveText('Abgemacht');
  await expect(anna.page.getByTestId('handshake-state')).toHaveText('Abgemacht', { timeout: CONNECT_TIMEOUT });
  await expect(anna.page.getByTestId('proof-waiting')).toContainText('unterwegs');

  // Beide reichen dieselbe Prüfsumme ein
  await expect.poll(() => [...hashesA].join(), { timeout: CONNECT_TIMEOUT }).toMatch(/^[0-9a-f]{64}$/);
  await expect.poll(() => [...hashesB].join(), { timeout: CONNECT_TIMEOUT }).toBe([...hashesA].join());

  // Am nächsten Tag ist der Nachweis da
  state.ready = true;
  await anna.page.reload();
  await expect(anna.page.getByTestId('proof')).toContainText('445.100', { timeout: CONNECT_TIMEOUT });
  const download = anna.page.waitForEvent('download');
  await anna.page.getByRole('button', { name: 'Beleg speichern' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Handschlag \d{4}-\d\d-\d\d Anna Amann und Ben Beck\.json$/);
  const receipt = readFileSync((await file.path())!, 'utf8');

  // Eine dritte Person prüft ihn ohne eigenes Adressbuch
  const carla = await openApp(browser, '/#/pruefen');
  const chain = { ready: true, known: true };
  await fakeChain(carla.context, chain);
  const check = (content: string) =>
    carla.page.getByTestId('receipt-file').setInputFiles({ name: 'beleg.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await check(receipt);
  await expect(carla.page.getByTestId('verdict')).toContainText('Echt, unverändert und nachgewiesen');
  await expect(carla.page.getByAltText('Foto zum Handschlag')).toBeVisible();
  await expect(carla.page.getByText('Anna Amann hat unterschrieben')).toBeVisible();

  // Verändert, fremd oder ohne Eintrag auf der Kette
  await check(receipt.replace('deinen Hund', 'deine Katze'));
  await expect(carla.page.getByTestId('verdict')).toContainText('Dieser Beleg stimmt nicht');
  await check('{"kein":"Beleg"}');
  await expect(carla.page.getByRole('alert')).toContainText('kein Beleg');
  chain.known = false;
  await check(receipt);
  await expect(carla.page.getByTestId('verdict')).toContainText('Die Doichain bestätigt den Nachweis nicht');

  for (const person of [anna, ben, carla]) await person.context.close();
});

test('Handschlag: ablehnen und zurückziehen kommen an', async ({ browser }) => {
  const anna = await openApp(browser);
  const ben = await openApp(browser);
  await onboard(anna.page, 'Anna', 'Amann');
  await onboard(ben.page, 'Ben', 'Beck');
  await connect(anna.page, ben.page, 'Privat', 'Privat');

  const suggest = async (text: string) => {
    await anna.page.goto('/#/');
    await anna.page.getByRole('link', { name: /Ben Beck/ }).first().click();
    await anna.page.getByRole('link', { name: 'Handschlag vorschlagen' }).click();
    await anna.page.getByLabel('Was habt ihr ausgemacht?').fill(text);
    await anna.page.getByRole('button', { name: 'Vorschlagen' }).click();
    await expect(anna.page.getByTestId('handshake-state')).toHaveText('Wartet auf Ben Beck');
    await ben.page.goto('/#/aktuelles');
    await ben.page.getByTestId('handshake').filter({ hasText: text }).getByRole('link').click({ timeout: CONNECT_TIMEOUT });
  };

  await suggest('Ich leihe dir mein Rad.');
  await ben.page.getByRole('button', { name: 'Ablehnen' }).click();
  await ben.page.getByRole('dialog').getByRole('button', { name: 'Ablehnen' }).click();
  await expect(anna.page.getByTestId('handshake-state')).toHaveText('Ben Beck hat abgelehnt', { timeout: CONNECT_TIMEOUT });

  await suggest('Ich leihe dir mein Zelt.');
  await anna.page.getByRole('button', { name: 'Zurückziehen' }).click();
  await anna.page.getByRole('dialog').getByRole('button', { name: 'Zurückziehen' }).click();
  await expect(ben.page.getByTestId('handshake-state')).toHaveText('Anna Amann hat den Vorschlag zurückgezogen', {
    timeout: CONNECT_TIMEOUT,
  });
  await expect(ben.page.getByRole('button', { name: 'Einverstanden' })).toHaveCount(0);

  for (const person of [anna, ben]) await person.context.close();
});

test('Handschlag: sagt erst dann, dass der Nachweis kommt, wenn der Dienst es bestätigt', async ({ browser }) => {
  const anna = await openApp(browser);
  const ben = await openApp(browser);
  let mode: 'gestört' | 'aus' | 'an' = 'gestört';
  await anna.context.route('**/anchor', (route) =>
    mode === 'gestört' ? route.abort() : route.fulfill({ json: { active: mode === 'an', proofs: {}, waiting: [] } })
  );
  await onboard(anna.page, 'Anna', 'Amann');
  await onboard(ben.page, 'Ben', 'Beck');
  await connect(anna.page, ben.page, 'Privat', 'Privat');
  await anna.page.goto('/#/');
  await anna.page.getByRole('link', { name: /Ben Beck/ }).first().click();
  await anna.page.getByRole('link', { name: 'Handschlag vorschlagen' }).click();
  await anna.page.getByLabel('Was habt ihr ausgemacht?').fill('Ich gieße deine Blumen.');
  await anna.page.getByRole('button', { name: 'Vorschlagen' }).click();
  await ben.page.goto('/#/aktuelles');
  await ben.page.getByTestId('handshake').getByRole('link').click({ timeout: CONNECT_TIMEOUT });
  await ben.page.getByRole('button', { name: 'Einverstanden' }).click();
  await ben.page.getByRole('button', { name: 'Ja, abgemacht' }).click();

  // Der Dienst ist nicht erreichbar, dann ohne Nachweise. Die offene Ansicht zieht von selbst nach
  await expect(anna.page.getByTestId('proof-waiting')).toContainText('noch nicht erreicht', { timeout: CONNECT_TIMEOUT });
  mode = 'aus';
  await anna.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(anna.page.getByTestId('proof-waiting')).toContainText('noch nicht eingeschaltet');
  await anna.page.goto('/#/mehr/handschlaege');
  await expect(anna.page.getByTestId('handshake')).toContainText('Gilt, noch ohne Nachweis');

  mode = 'an';
  await anna.page.reload();
  await expect(anna.page.getByTestId('handshake')).toContainText('der Nachweis ist unterwegs', { timeout: CONNECT_TIMEOUT });
  for (const person of [anna, ben]) await person.context.close();
});
