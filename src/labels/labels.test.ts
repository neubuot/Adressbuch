// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../store/db', () => ({
  db: { documents: { get: async () => undefined, put: async () => undefined } },
}));

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
});

import { store } from '../store/automerge-store';
import { generateKeyPair, type KeyPair } from '../utils/crypto';
import { parseCsv } from '../io/csv';
import { formatAddress, isCompleteAddress, missingParts, countryCode, recipientName } from './address';
import { A4, LABEL_TEMPLATES, checkFormat, labelBox, paginate, perSheet, type LabelFormat } from './layout';
import { occasionCsv, occasionRows, statusOf } from '../model/occasion';
import { createBoxRequest, createSecret, keyTag, openShared, sealSigned, type BoxRequest } from '../pub/sealed';
import { answerSlot, openAnswer, readRequest, requestSlot, sealAnswer, sendAnswer } from '../pub/requests';
import { PubSync, linkSlot } from '../pub/pub-sync';
import type { Connection, Occasion } from '../types';

describe('Anschrift nach Zielland', () => {
  const base = { firstName: 'Anna', lastName: 'Muster', street: 'Hauptstraße', houseNumber: '5a', postalCode: '94032', city: 'Passau' };

  it('Deutschland: Straße vor Hausnummer, Postleitzahl vor Ort, kein Land im Inland', () => {
    expect(formatAddress(base)).toEqual(['Anna Muster', 'Hauptstraße 5a', '94032 Passau']);
    expect(formatAddress({ ...base, country: 'Deutschland' })).toEqual(['Anna Muster', 'Hauptstraße 5a', '94032 Passau']);
    expect(formatAddress({ ...base, titlePrefix: 'Dr.', titleSuffix: 'MBA' })[0]).toBe('Dr. Anna Muster, MBA');
  });

  it('Ausland: Land in Großbuchstaben als letzte Zeile', () => {
    expect(formatAddress({ ...base, country: 'Österreich', postalCode: '5020', city: 'Salzburg' })).toEqual([
      'Anna Muster', 'Hauptstraße 5a', '5020 Salzburg', 'ÖSTERREICH',
    ]);
    // Aus Sicht eines Absenders in Österreich ist das Inland
    expect(formatAddress({ ...base, country: 'AT' }, 'AT')).toHaveLength(3);
  });

  it('USA, Großbritannien, Frankreich: jeweils die dort übliche Reihenfolge', () => {
    expect(formatAddress({ firstName: 'John', lastName: 'Doe', street: 'Main Street', houseNumber: '12', postalCode: '10001', city: 'New York', state: 'ny', country: 'USA' })).toEqual([
      'John Doe', '12 Main Street', 'NEW YORK NY 10001', 'USA',
    ]);
    expect(formatAddress({ firstName: 'Jane', lastName: 'Roe', street: 'High Street', houseNumber: '3', postalCode: 'sw1a 1aa', city: 'London', country: 'UK' })).toEqual([
      'Jane Roe', '3 High Street', 'LONDON', 'SW1A 1AA', 'VEREINIGTES KÖNIGREICH',
    ]);
    expect(formatAddress({ firstName: 'Luc', lastName: 'Martin', street: 'rue de la Paix', houseNumber: '8', postalCode: '75002', city: 'Paris', country: 'France' })).toEqual([
      'Luc Martin', '8 rue de la Paix', '75002 Paris', 'FRANKREICH',
    ]);
  });

  it('erkennt Länder und unvollständige Anschriften', () => {
    expect(countryCode('germany')).toBe('DE');
    expect(countryCode(' Schweiz ')).toBe('CH');
    expect(countryCode('se')).toBe('SE');
    expect(countryCode('Atlantis')).toBe('');
    // Ein unbekanntes Land steht so da, wie es eingetragen wurde
    expect(formatAddress({ ...base, country: 'Atlantis' }).pop()).toBe('ATLANTIS');

    expect(isCompleteAddress(base)).toBe(true);
    expect(missingParts({ firstName: 'Anna', city: 'Passau' })).toEqual(['Straße', 'Postleitzahl']);
    expect(missingParts({ street: 'Weg 1', postalCode: '1', city: 'X' })).toEqual(['Name']);
    expect(missingParts(undefined)).toEqual(['Name', 'Straße', 'Postleitzahl', 'Ort']);
    expect(recipientName({ organization: 'Eis AG' })).toBe('Eis AG');
  });
});

describe('Etikettenbogen', () => {
  const small: LabelFormat = { id: 'x', name: 'x', width: 100, height: 140, columns: 2, rows: 2, marginTop: 5, marginLeft: 5, gapX: 0, gapY: 2 };

  it('die Vorlagen passen auf A4', () => {
    for (const template of LABEL_TEMPLATES) {
      expect(checkFormat(template)).toEqual([]);
      const last = labelBox(template, perSheet(template) - 1);
      expect(last.left + template.width).toBeLessThanOrEqual(A4.width + 0.1);
      expect(last.top + template.height).toBeLessThanOrEqual(A4.height + 0.1);
    }
    expect(perSheet(LABEL_TEMPLATES[0])).toBe(24);
  });

  it('weist Formate ab, die nicht auf das Blatt passen oder keinen Sinn ergeben', () => {
    expect(checkFormat({ ...small, columns: 3 })[0]).toContain('breit');
    expect(checkFormat({ ...small, rows: 3 })[0]).toContain('hoch');
    expect(checkFormat({ ...small, columns: 0 })[0]).toContain('ganze Zahlen');
    expect(checkFormat({ ...small, columns: 1.5 })[0]).toContain('ganze Zahlen');
    expect(checkFormat({ ...small, width: Number.NaN })[0]).toContain('Zahlen ab 0');
    expect(checkFormat({ ...small, gapX: -1 })[0]).toContain('Zahlen ab 0');
    expect(checkFormat(small)).toEqual([]);
  });

  it('rechnet die Lage eines Etiketts in Millimetern', () => {
    expect(labelBox(small, 0)).toEqual({ left: 5, top: 5 });
    expect(labelBox(small, 1)).toEqual({ left: 105, top: 5 });
    expect(labelBox(small, 2)).toEqual({ left: 5, top: 147 });
    expect(labelBox(LABEL_TEMPLATES[0], 23)).toEqual({ left: 140, top: 4.5 + 7 * 36 });
  });

  it('füllt Bögen der Reihe nach', () => {
    expect(paginate(3, small)).toEqual([[0, 1, 2, null]]);
    expect(paginate(4, small)).toEqual([[0, 1, 2, 3]]);
    expect(paginate(5, small)).toEqual([[0, 1, 2, 3], [4, null, null, null]]);
    expect(paginate(0, small)).toEqual([]);
  });

  it('beginnt auf dem ersten Bogen an der gewählten Stelle und läuft auf dem nächsten ab Position eins weiter', () => {
    expect(paginate(2, small, 3)).toEqual([[null, null, 0, 1]]);
    expect(paginate(3, small, 3)).toEqual([[null, null, 0, 1], [2, null, null, null]]);
    expect(paginate(6, small, 4)).toEqual([[null, null, null, 0], [1, 2, 3, 4], [5, null, null, null]]);
    // Eine Startposition außerhalb des Bogens wird auf den Bogen begrenzt
    expect(paginate(1, small, 99)).toEqual([[null, null, null, 0]]);
    expect(paginate(1, small, 0)).toEqual([[0, null, null, null]]);

    // Mit der Vorlage 3 × 8 ab Etikett 23: zwei auf dem ersten Bogen, der Rest auf dem zweiten
    const sheets = paginate(5, LABEL_TEMPLATES[0], 23);
    expect(sheets).toHaveLength(2);
    expect(sheets[0].filter((place) => place !== null)).toEqual([0, 1]);
    expect(sheets[0].indexOf(0)).toBe(22);
    expect(sheets[1].slice(0, 4)).toEqual([2, 3, 4, null]);
  });
});

/** Stellt den Dienst nach */
function fakeService() {
  const slots = new Map<string, { v: string; data: string }>();
  let counter = 0;
  const fetchLike = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { put?: Record<string, string>; get?: Record<string, string> };
    const put: Record<string, string> = {};
    const got: Record<string, { v: string; data: string }> = {};
    for (const [slot, data] of Object.entries(body.put ?? {})) {
      const v = `v${++counter}`;
      slots.set(slot, { v, data });
      put[slot] = v;
    }
    for (const [slot, known] of Object.entries(body.get ?? {})) {
      const entry = slots.get(slot);
      if (entry && entry.v !== known) got[slot] = entry;
    }
    return { ok: true, status: 200, json: async () => ({ put, got }) };
  }) as unknown as typeof fetch;
  const request: BoxRequest = createBoxRequest('http://dienst/box', fetchLike);
  return { slots, request };
}

describe('Gastantwort: nur der Fragende kann sie lesen', () => {
  it('die Antwort lässt sich mit dem Link allein nicht öffnen', async () => {
    const otto = await generateKeyPair();
    const stranger = await generateKeyPair();
    const secret = createSecret();
    const target = await answerSlot(secret);
    const sealed = await sealAnswer(target, otto.publicKey, {
      mode: 'once',
      n: 1000,
      address: { firstName: 'Bert', lastName: 'Beispiel', street: 'Ringweg', houseNumber: '7', postalCode: '80331', city: 'München' },
    });

    const opened = await openAnswer(target, otto, sealed);
    expect(opened?.mode).toBe('once');
    expect(opened?.address?.street).toBe('Ringweg');
    expect(opened?.n).toBe(1000);

    // Wer den Link hat, kommt bis zur äußeren Hülle, aber nicht an die Anschrift
    const outer = await openShared(target, sealed);
    expect(outer?.t).toBe('antwort');
    expect(JSON.stringify(outer)).not.toContain('Ringweg');
    expect(await openAnswer(target, stranger, sealed)).toBeNull();
    // In ein anderes Fach kopiert: passt nicht mehr
    expect(await openAnswer(await answerSlot(createSecret()), otto, sealed)).toBeNull();
  });

  it('übernimmt nur Angaben der Anschrift und nur bekannte Antwortarten', async () => {
    const otto = await generateKeyPair();
    const target = await answerSlot(createSecret());
    const withExtras = await sealAnswer(target, otto.publicKey, {
      mode: 'once',
      n: 5,
      address: { firstName: 'Bert', street: 'Weg 1', phoneMobile: '0171', birthday: '1990-01-01' },
    });
    expect((await openAnswer(target, otto, withExtras))?.address).toEqual({ firstName: 'Bert', street: 'Weg 1' });

    const odd = await sealAnswer(target, otto.publicKey, { mode: 'sonstwas' as 'once', n: 5 });
    expect(await openAnswer(target, otto, odd)).toBeNull();
  });
});

describe('Anlass: von der Bitte bis zur Anschrift', () => {
  let me: KeyPair;
  let myTag: string;
  const linked = (id: string, card: Connection['remoteCard']): Connection => ({
    id, kind: 'linked', peerPubKey: 'k', allowedFields: [], storeRemoteCard: true, remoteCard: card,
  });
  const local = (id: string, card: Connection['remoteCard']): Connection => ({
    id, kind: 'local', peerPubKey: '', allowedFields: [], storeRemoteCard: true, remoteCard: card,
  });
  const annaCard = { firstName: 'Anna', lastName: 'Muster', street: 'Hauptstraße', houseNumber: '5', postalCode: '94032', city: 'Passau' };

  beforeEach(async () => {
    memory.clear();
    me = await generateKeyPair();
    myTag = await keyTag(me.publicKey);
    await store.change('leeren', (doc) => {
      for (const id of Object.keys(doc.connections)) delete doc.connections[id];
      delete doc.occasions;
      delete doc.follows;
      delete doc.links;
      if (doc.sources) for (const id of Object.keys(doc.sources)) delete doc.sources[id];
      doc.connections.ANNA = linked('ANNA', annaCard);
      doc.connections.BERT = local('BERT', { firstName: 'Bert', lastName: 'Beispiel' });
      doc.connections.CARL = local('CARL', { firstName: 'Carl', lastName: 'Ohne' });
    });
    await store.updateMyCard({ firstName: 'Otto', lastName: 'Vermittler' });
  });

  async function newOccasion(id: string, name: string, ids: string[]): Promise<void> {
    await store.addOccasion({ id, name, createdAt: new Date().toISOString(), entries: Object.fromEntries(ids.map((entry) => [entry, {}])) });
  }
  const rowsOf = (id: string) => occasionRows(store.getDoc().occasions![id], store.getDoc().connections);
  const row = (id: string, connectionId: string) => rowsOf(id).find((entry) => entry.connection.id === connectionId)!;
  const in30Days = () => new Date(Date.now() + 30 * 86400000).toISOString();

  it('drei Kontakte: freigegeben, über den Gastlink beantwortet, weiterhin fehlend', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    await newOccasion('H', 'Hochzeitseinladungen', ['ANNA', 'BERT', 'CARL']);

    expect(row('H', 'ANNA').status).toBe('shared');
    expect(row('H', 'ANNA').complete).toBe(true);
    expect(row('H', 'BERT').status).toBe('missing');
    expect(row('H', 'CARL').status).toBe('missing');

    // Bert und Carl werden gefragt
    const bertSecret = createSecret();
    const carlSecret = createSecret();
    await store.askOccasion('H', 'BERT', bertSecret, in30Days());
    await store.askOccasion('H', 'CARL', carlSecret, in30Days());
    await sync.sync();
    expect(row('H', 'BERT').status).toBe('open');
    expect(row('H', 'CARL').status).toBe('open');

    // Bert öffnet seinen Link: Er sieht, wer fragt und wofür, aber keine Anschriften
    const bertToken = { secret: bertSecret, tag: myTag };
    const seen = await readRequest(service.request, bertToken);
    expect(seen.status).toBe('ok');
    if (seen.status !== 'ok') return;
    expect(seen.info.from).toBe('Otto Vermittler');
    expect(seen.info.occasion).toBe('Hochzeitseinladungen');
    expect(seen.info.to).toBe('Bert Beispiel');
    expect(seen.info.have).toBe(false);
    expect(seen.info.publicKey).toBe(me.publicKey);

    await sendAnswer(service.request, bertToken, seen.info.publicKey, {
      mode: 'once',
      n: Date.now(),
      address: { firstName: 'Bert', lastName: 'Beispiel', street: 'Ringweg', houseNumber: '7', postalCode: '80331', city: 'München' },
    });
    await sync.sync();

    // Die Antwort landet bei Bert in diesem Anlass, nicht bei Carl und nicht am Kontakt
    expect(row('H', 'BERT').status).toBe('confirmed');
    expect(formatAddress(row('H', 'BERT').address)).toEqual(['Bert Beispiel', 'Ringweg 7', '80331 München']);
    expect(row('H', 'CARL').status).toBe('open');
    expect(row('H', 'CARL').complete).toBe(false);
    expect(row('H', 'CARL').missing).toEqual(['Straße', 'Postleitzahl', 'Ort']);
    expect(store.getDoc().connections.BERT.remoteCard?.street).toBeUndefined();

    // CSV: nur die vollständigen und ausgewählten Anschriften
    const table = parseCsv(occasionCsv(rowsOf('H')));
    expect(table.map((line) => line[0])).toEqual(['name', 'Anna Muster', 'Bert Beispiel']);
    expect(table[2].slice(1, 5)).toEqual(['Ringweg', '7', '80331', 'München']);
    const onlyAnna = parseCsv(occasionCsv(rowsOf('H').filter((entry) => entry.connection.id !== 'BERT')));
    expect(onlyAnna.map((line) => line[0])).toEqual(['name', 'Anna Muster']);
  });

  it('eine dauerhaft freigegebene Anschrift gilt in einem späteren Anlass mit ihrem neuen Stand; eine einmalige bleibt beim Anlass', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    await newOccasion('H', 'Hochzeitseinladungen', ['ANNA', 'BERT']);
    const secret = createSecret();
    await store.askOccasion('H', 'BERT', secret, in30Days());
    await sync.sync();
    await sendAnswer(service.request, { secret, tag: myTag }, me.publicKey, {
      mode: 'once', n: Date.now(), address: { firstName: 'Bert', lastName: 'Beispiel', street: 'Ringweg', houseNumber: '7', postalCode: '80331', city: 'München' },
    });
    await sync.sync();

    // Anna zieht um: Ihre Freigabe bringt die neue Anschrift
    await store.applyRemoteCard('ANNA', { ...annaCard, street: 'Neue Gasse', houseNumber: '2', postalCode: '10115', city: 'Berlin' });

    await newOccasion('W', 'Weihnachtspost', ['ANNA', 'BERT']);
    expect(formatAddress(row('W', 'ANNA').address)).toEqual(['Anna Muster', 'Neue Gasse 2', '10115 Berlin']);
    // Auch der frühere Anlass zeigt für Anna die jetzt gültige Anschrift
    expect(formatAddress(row('H', 'ANNA').address)).toEqual(['Anna Muster', 'Neue Gasse 2', '10115 Berlin']);
    // Berts einmalige Antwort gilt nur für die Hochzeit
    expect(row('H', 'BERT').complete).toBe(true);
    expect(row('W', 'BERT').status).toBe('missing');
    expect(row('W', 'BERT').complete).toBe(false);
  });

  it('um Bestätigung bitten: Der Gast bestätigt, ohne dass eine Anschrift übertragen wird', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    await newOccasion('H', 'Hochzeitseinladungen', ['ANNA']);
    const secret = createSecret();
    await store.askOccasion('H', 'ANNA', secret, in30Days());
    await sync.sync();
    expect(row('H', 'ANNA').status).toBe('open');
    expect(row('H', 'ANNA').complete).toBe(true);

    const seen = await readRequest(service.request, { secret, tag: myTag });
    expect(seen.status === 'ok' && seen.info.have).toBe(true);
    // Die Anfrage selbst nennt die Anschrift nicht
    const target = await requestSlot(secret);
    const raw = await openShared(target, service.slots.get(target.slot)!.data);
    expect(JSON.stringify(raw)).not.toContain('Hauptstraße');

    await sendAnswer(service.request, { secret, tag: myTag }, me.publicKey, { mode: 'confirmed', n: Date.now() });
    await sync.sync();
    expect(row('H', 'ANNA').status).toBe('confirmed');
    expect(formatAddress(row('H', 'ANNA').address)).toEqual(['Anna Muster', 'Hauptstraße 5', '94032 Passau']);
  });

  it('künftig aktuell halten: Der Link des Gastes wird am gefragten Kontakt verknüpft und folgt Änderungen', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    await newOccasion('H', 'Hochzeitseinladungen', ['BERT']);
    const secret = createSecret();
    await store.askOccasion('H', 'BERT', secret, in30Days());
    await sync.sync();

    // Bert legt einen eigenen Link an, der seine Anschrift zeigt, und nennt ihn in der Antwort
    const bert = await generateKeyPair();
    const bertSecret = createSecret();
    const card = await linkSlot(bertSecret);
    const publish = async (n: number, street: string) =>
      service.request({ put: { [card.slot]: await sealSigned(card, bert, { t: 'karte', n, schemaVersion: '2.2.0', fields: { firstName: 'Bert', lastName: 'Beispiel', street, postalCode: '80331', city: 'München' } }) } });
    await publish(100, 'Ringweg');
    await sendAnswer(service.request, { secret, tag: myTag }, me.publicKey, {
      mode: 'link', n: Date.now(), address: { firstName: 'Bert', lastName: 'Beispiel', street: 'Ringweg', postalCode: '80331', city: 'München' },
      link: { secret: bertSecret, tag: await keyTag(bert.publicKey) },
    });
    await sync.sync();

    expect(row('H', 'BERT').status).toBe('confirmed');
    // Die Anschrift steht jetzt am Kontakt selbst, es ist kein zweiter Eintrag entstanden
    expect(store.getDoc().connections.BERT.remoteCard?.street).toBe('Ringweg');
    expect(Object.keys(store.getDoc().connections).sort()).toEqual(['ANNA', 'BERT', 'CARL']);

    // Bert zieht um: Ein späterer Anlass hat die neue Anschrift
    await publish(200, 'Seestraße');
    await sync.sync();
    await newOccasion('W', 'Weihnachtspost', ['BERT']);
    expect(row('W', 'BERT').address.street).toBe('Seestraße');
    expect(row('W', 'BERT').status).toBe('known');
    expect(row('H', 'BERT').address.street).toBe('Seestraße');
  });

  it('widerrufen und abgelaufen: Der Link nimmt nichts mehr an, eine späte Antwort zählt nicht', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    await newOccasion('H', 'Hochzeitseinladungen', ['BERT', 'CARL']);
    const bertSecret = createSecret();
    const carlSecret = createSecret();
    await store.askOccasion('H', 'BERT', bertSecret, in30Days());
    await store.askOccasion('H', 'CARL', carlSecret, new Date(Date.now() + 1000).toISOString());
    await sync.sync();

    await sync.revokeRequest('H', 'BERT');
    expect((await readRequest(service.request, { secret: bertSecret, tag: myTag })).status).toBe('gone');
    expect(row('H', 'BERT').status).toBe('revoked');
    // Jemand antwortet trotzdem noch: wird nicht übernommen
    await sendAnswer(service.request, { secret: bertSecret, tag: myTag }, me.publicKey, { mode: 'once', n: Date.now(), address: { firstName: 'X', street: 'Y', postalCode: '1', city: 'Z' } });
    await sync.sync();
    expect(row('H', 'BERT').status).toBe('revoked');
    expect(row('H', 'BERT').complete).toBe(false);

    // Carls Link ist abgelaufen
    const later = Date.now() + 5000;
    expect((await readRequest(service.request, { secret: carlSecret, tag: myTag }, later)).status).toBe('expired');
    expect(statusOf(store.getDoc().connections.CARL, store.getDoc().occasions!.H.entries.CARL, later)).toBe('expired');

    // Ein Link mit fremder Kennung gilt nicht als Anfrage von Otto
    const other = await keyTag((await generateKeyPair()).publicKey);
    expect((await readRequest(service.request, { secret: carlSecret, tag: other })).status).toBe('invalid');
    expect((await readRequest(service.request, { secret: createSecret(), tag: myTag })).status).toBe('missing');
  });

  it('Anlass löschen zieht offene Links zurück', async () => {
    const service = fakeService();
    const sync = new PubSync(service.request, me);
    const occasion: Occasion = { id: 'H', name: 'Hochzeit', createdAt: new Date().toISOString(), entries: { BERT: {} } };
    await store.addOccasion(occasion);
    const secret = createSecret();
    await store.askOccasion('H', 'BERT', secret, in30Days());
    await sync.sync();
    await sync.removeOccasion('H');
    expect(store.getDoc().occasions?.H).toBeUndefined();
    expect((await readRequest(service.request, { secret, tag: myTag })).status).toBe('gone');
  });
});
