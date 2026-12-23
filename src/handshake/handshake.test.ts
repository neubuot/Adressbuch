// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as Automerge from '@automerge/automerge';

vi.mock('../store/db', () => ({
  db: { documents: { get: async () => undefined, put: async () => undefined } },
}));

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => (memory.has(key) ? memory.get(key)! : null),
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
});

import { createFingerprint, generateKeyPair, type KeyPair } from '../utils/crypto';
import { sha256Hash, stableStringify } from '../utils/hash';
import type { BoxRequest } from '../pub/sealed';
import { MAX_TEXT, buildTerms, checkReceipt, parseTerms, pictureHash, receiptHash, rootOf, signAccept, signOffer } from './format';
import { buildTree } from '../../signaling-server/anchor.js';

/** Kleinstes JPEG mit gültigen Kopfdaten; `fill` macht es unterscheidbar und beliebig groß */
function jpeg(fill: string, bytes = 30): string {
  const head = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 40, 0, 60, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const body = Array.from({ length: bytes }, (_, index) => (fill.charCodeAt(0) + index) % 251);
  return `data:image/jpeg;base64,${btoa(String.fromCharCode(...head, ...body))}`;
}

async function agreed(options: { photo?: string } = {}) {
  const anna = await generateKeyPair();
  const ben = await generateKeyPair();
  const terms = buildTerms({
    id: 'handschlag-1',
    text: 'Ich hüte deinen Hund.\nFutter bringst du mit.',
    from: { key: anna.publicKey, name: 'Anna Amann' },
    to: { key: ben.publicKey, name: 'Ben Beck' },
    ...(options.photo ? { photo: await pictureHash(options.photo) } : {}),
  });
  const offer = await signOffer(anna.privateKey, terms);
  const accept = await signAccept(ben.privateKey, terms);
  return { anna, ben, terms, offer, accept };
}

const receiptFile = (value: Record<string, unknown>) => JSON.stringify({ type: 'adressbuch-handschlag', v: 1, ...value });

describe('Handschlag: Beweisformat', () => {
  it('ein vollständiger Beleg besteht jede Prüfung', async () => {
    const photo = jpeg('a');
    const { terms, offer, accept } = await agreed({ photo });
    const hash = await receiptHash(terms, offer, accept);
    const others = await Promise.all(['x', 'y', 'z', 'q'].map(sha256Hash));
    const { root, paths } = buildTree([hash, ...others]);
    const proof = { root, path: paths.get(hash)!, block: 445000, time: '2026-12-24T02:10:00.000Z', txid: others[0] };

    const checked = await checkReceipt(receiptFile({ terms, offer, accept, photo, proof }));
    expect(checked).toMatchObject({ offerValid: true, acceptValid: true, photo: 'valid', proofBroken: false });
    expect(checked!.proof).toEqual(proof);
    expect(checked!.terms.text).toBe('Ich hüte deinen Hund.\nFutter bringst du mit.');
  });

  it('jede Veränderung fällt auf', async () => {
    const photo = jpeg('a');
    const { ben, terms, offer, accept } = await agreed({ photo });
    const changed = terms.replace('deinen Hund', 'deine Katze');
    expect(changed).not.toBe(terms);
    expect(await checkReceipt(receiptFile({ terms: changed, offer, accept, photo }))).toMatchObject({ offerValid: false, acceptValid: false });
    // Andere Zeit der Zusage
    const later = { ...accept, at: new Date(Date.parse(accept.at) + 1000).toISOString() };
    expect(await checkReceipt(receiptFile({ terms, offer, accept: later, photo }))).toMatchObject({ offerValid: true, acceptValid: false });
    // Vertauschte Unterschriften
    expect(await checkReceipt(receiptFile({ terms, offer: accept.sig, accept: { ...accept, sig: offer }, photo }))).toMatchObject({
      offerValid: false,
      acceptValid: false,
    });
    // Ein anderes oder gar kein Foto
    expect((await checkReceipt(receiptFile({ terms, offer, accept, photo: jpeg('b') })))!.photo).toBe('changed');
    expect((await checkReceipt(receiptFile({ terms, offer, accept })))!.photo).toBe('missing');
    // Wer zusagt, kann nicht im Namen des anderen vorschlagen
    expect(await checkReceipt(receiptFile({ terms, offer: await signOffer(ben.privateKey, terms), accept, photo }))).toMatchObject({
      offerValid: false,
    });
  });

  it('ein Nachweis eines anderen Belegs zählt nicht', async () => {
    const { terms, offer, accept } = await agreed();
    const other = await sha256Hash('anderer Beleg');
    const { root, paths } = buildTree([other, await sha256Hash('noch einer')]);
    const proof = { root, path: paths.get(other)!, block: 1, time: '2026-12-24T02:10:00.000Z', txid: other };
    expect(await checkReceipt(receiptFile({ terms, offer, accept, proof }))).toMatchObject({ proof: null, proofBroken: true });
  });

  it('nimmt nur genau die festgelegte Form an, damit nichts Unterschriebenes verborgen bleibt', async () => {
    const { terms } = await agreed();
    expect(parseTerms(terms)).not.toBeNull();
    const parsed = JSON.parse(terms) as Record<string, unknown>;
    expect(parseTerms(stableStringify({ ...parsed, zusatz: 'heimlich' }))).toBeNull();
    expect(parseTerms(stableStringify({ ...parsed, v: 2 }))).toBeNull();
    expect(parseTerms(stableStringify({ ...parsed, text: 'x'.repeat(MAX_TEXT + 1) }))).toBeNull();
    expect(parseTerms(stableStringify({ ...parsed, text: 'links\u202erechts' }))).toBeNull();
    expect(parseTerms(stableStringify({ ...parsed, to: parsed.from }))).toBeNull();
    expect(parseTerms(JSON.stringify(parsed, null, 1))).toBeNull();
    for (const junk of ['', 'kein json', '[]', 'null', '{"type":"adressbuch-handschlag","v":1}']) {
      expect(await checkReceipt(junk)).toBeNull();
    }
  });

  it('App und Dienst rechnen denselben Baum, für jede Anzahl von Belegen', async () => {
    const hashes = await Promise.all(Array.from({ length: 17 }, (_, index) => sha256Hash(`beleg ${index}`)));
    for (let count = 1; count <= hashes.length; count++) {
      const { root, paths } = buildTree(hashes.slice(0, count));
      const roots = await Promise.all(hashes.slice(0, count).map((hash) => rootOf(hash, paths.get(hash)!)));
      expect(roots).toEqual(Array(count).fill(root));
    }
  });
});

// --- Zwei Personen mit je eigener App ---

type App = Awaited<ReturnType<typeof openApp>>;

/** Jede Person bekommt eine eigene Fassung aller Module, wie auf einem eigenen Gerät */
async function openApp(keys: KeyPair, name: string) {
  vi.resetModules();
  memory.clear();
  const { store } = await import('../store/automerge-store');
  const book = await import('./book');
  const { HandshakeSync } = await import('./sync');
  await store.updateMyCard({ firstName: name });
  return { keys, name, store, book, HandshakeSync, id: await createFingerprint(keys.publicKey) };
}

async function link(app: App, other: Pick<App, 'id' | 'keys' | 'name'>) {
  await app.store.addConnection(other.id, other.keys.publicKey, []);
  await app.store.change('Karte erhalten', (doc) => {
    doc.connections[other.id].remoteCard = { firstName: other.name };
  });
}

/** Der Dienst im Kleinen: Fächer merken und mit Stand herausgeben */
function createService() {
  const slots = new Map<string, { v: string; data: string }>();
  let count = 0;
  const box: BoxRequest = async ({ put, get }) => {
    const answer: Awaited<ReturnType<BoxRequest>> = { put: {}, got: {} };
    for (const [slot, data] of Object.entries(put ?? {})) {
      expect(data.length).toBeLessThanOrEqual(32 * 1024);
      slots.set(slot, { v: String(++count), data });
      answer.put[slot] = String(count);
    }
    for (const [slot, known] of Object.entries(get ?? {})) {
      const entry = slots.get(slot);
      if (entry && entry.v !== known) answer.got[slot] = entry;
    }
    return answer;
  };
  const submitted = new Set<string>();
  let proven = false;
  const anchor = async (hashes: string[]) => {
    hashes.forEach((hash) => submitted.add(hash));
    if (!proven) return { active: true, proofs: {} };
    const { root, paths } = buildTree([...submitted]);
    return {
      active: true,
      proofs: Object.fromEntries(
        hashes.map((hash) => [hash, { root, path: paths.get(hash), block: 445001, time: '2026-12-24T02:10:00.000Z', txid: root }])
      ),
    };
  };
  return { slots, box, anchor, submitted, prove: () => (proven = true) };
}

describe('Handschlag: Austausch über den Dienst', () => {
  let anna: App;
  let ben: App;
  let service: ReturnType<typeof createService>;
  let syncAnna: InstanceType<App['HandshakeSync']>;
  let syncBen: InstanceType<App['HandshakeSync']>;

  beforeEach(async () => {
    anna = await openApp(await generateKeyPair(), 'Anna');
    ben = await openApp(await generateKeyPair(), 'Ben');
    await link(anna, ben);
    await link(ben, anna);
    service = createService();
    syncAnna = new anna.HandshakeSync(anna.keys, service.box, service.anchor);
    syncBen = new ben.HandshakeSync(ben.keys, service.box, service.anchor);
  });

  const of = (app: App, id: string) => app.store.getDoc().handshakes![id];
  const suggest = async (text = 'Ich hüte deinen Hund.', photo?: string) => {
    const result = await anna.book.propose(anna.keys, ben.id, text, photo);
    if (!('id' in result)) throw new Error(result.problem);
    return result.id;
  };

  it('Vorschlag, Zusage und Nachweis kommen auf beiden Seiten an', async () => {
    const photo = jpeg('c', 29_000);
    expect(photo.length).toBeGreaterThan(38_000);
    const id = await suggest('Ich hüte deinen Hund.', photo);
    expect(await ben.book.agree(ben.keys, id)).toBe(false);
    await syncAnna.sync();
    await syncBen.sync();
    expect(of(ben, id)).toMatchObject({ mine: false, connectionId: anna.id, photo });

    expect(await ben.book.agree(ben.keys, id)).toBe(true);
    await syncBen.sync();
    await syncAnna.sync();
    expect(anna.book.stateOf(of(anna, id))).toBe('agreed');
    await syncBen.sync();
    expect(of(ben, id).settled).toBe(true);
    // Beide reichen dieselbe Prüfsumme ein
    expect(service.submitted.size).toBe(1);

    service.prove();
    await syncAnna.collectProofs(Date.now() + 3600_000);
    await syncBen.collectProofs(Date.now() + 3600_000);
    for (const app of [anna, ben]) {
      const receipt = app.book.receiptOf(of(app, id))!;
      const checked = await checkReceipt(JSON.stringify(receipt));
      expect(checked).toMatchObject({ offerValid: true, acceptValid: true, photo: 'valid', proof: { block: 445001 } });
    }
  });

  it('der Dienst sieht weder Text noch Namen, und das Foto verschwindet nach der Antwort', async () => {
    const photo = jpeg('d', 29_000);
    const id = await suggest('Streng vertraulich', photo);
    await syncAnna.sync();
    const all = [...service.slots.values()].map(({ data }) => atob(data)).join();
    expect(all).not.toContain('vertraulich');
    expect(all).not.toContain('Anna');
    const big = () => [...service.slots.values()].filter(({ data }) => data.length > 20_000).length;
    expect(big()).toBe(2);
    await syncBen.sync();
    await ben.book.decline(id);
    await syncBen.sync();
    await syncAnna.sync();
    expect(anna.book.stateOf(of(anna, id))).toBe('declined');
    expect(big()).toBe(0);
  });

  it('zurückgezogen heißt zurückgezogen, außer die Zusage war schneller', async () => {
    const first = await suggest('Erster');
    const second = await suggest('Zweiter');
    await syncAnna.sync();
    await syncBen.sync();
    await anna.book.withdraw(first);
    await anna.book.withdraw(second);
    expect(anna.book.canDelete(of(anna, first), anna.store.getDoc().connections)).toBe(false);
    // Ben sagt den zweiten zu, bevor er vom Zurückziehen erfährt
    await ben.book.agree(ben.keys, second);
    await syncAnna.sync();
    await syncBen.sync();
    await syncAnna.sync();
    expect(ben.book.stateOf(of(ben, first))).toBe('withdrawn');
    expect(await ben.book.agree(ben.keys, first)).toBe(false);
    expect(anna.book.canDelete(of(anna, first), anna.store.getDoc().connections)).toBe(true);
    expect(anna.book.stateOf(of(anna, second))).toBe('agreed');
    expect(ben.book.stateOf(of(ben, second))).toBe('agreed');
  });

  it('nimmt nichts an, was nicht vom Kontakt selbst stammt oder nicht an mich geht', async () => {
    const id = await suggest();
    const [offer] = anna.book.outbox(anna.store.getDoc(), ben.id) as Array<{ k: 'offer'; id: string; terms: string; sig: string }>;
    const eve = await generateKeyPair();
    const eveId = await createFingerprint(eve.publicKey);
    await link(ben, { id: eveId, keys: eve, name: 'Eve' });

    // Weitergereicht durch jemand anderen, verändert, falsch unterschrieben, an jemand anderen
    await ben.book.applyItems(ben.keys.publicKey, eveId, [offer]);
    await ben.book.applyItems(ben.keys.publicKey, anna.id, [{ ...offer, terms: offer.terms.replace('Hund', 'Hut') }]);
    await ben.book.applyItems(ben.keys.publicKey, anna.id, [{ ...offer, sig: await signOffer(eve.privateKey, offer.terms) }]);
    await ben.book.applyItems(eve.publicKey, anna.id, [offer]);
    await ben.book.applyItems(ben.keys.publicKey, anna.id, [null, 7, {}, { k: 'offer', id }, { k: 'accept', id, accept: null }]);
    expect(Object.keys(ben.store.getDoc().handshakes!)).toHaveLength(0);

    // Eine gefälschte Zusage
    await anna.book.applyItems(anna.keys.publicKey, ben.id, [{ k: 'accept', id, accept: await signAccept(eve.privateKey, offer.terms) }]);
    expect(anna.book.stateOf(of(anna, id))).toBe('open');
    // Ein falsches Foto
    await ben.book.applyItems(ben.keys.publicKey, anna.id, [offer]);
    expect(await ben.book.applyPhoto(anna.id, id, jpeg('x'))).toBe(false);
  });

  it('wird ein Kontakt entfernt, bleibt nur, was abgemacht ist, und die Fächer werden geleert', async () => {
    syncAnna.start();
    const kept = await suggest('Bleibt');
    await syncAnna.sync();
    await syncBen.sync();
    await ben.book.agree(ben.keys, kept);
    await syncBen.sync();
    await syncAnna.sync();
    await suggest('Verfällt', jpeg('e', 29_000));
    await syncAnna.sync();
    expect(Object.keys(anna.store.getDoc().handshakes!)).toHaveLength(2);

    await anna.store.removeConnection(ben.id);
    await syncAnna.sync();
    syncAnna.stop();
    expect(Object.keys(anna.store.getDoc().handshakes!)).toEqual([kept]);
    expect(anna.book.otherName(of(anna, kept), anna.store.getDoc().connections)).toBe('Ben');
    expect([...service.slots.values()].every(({ data }) => data.length < 3000)).toBe(true);
  });

  it('nach dem Entfernen des Kontakts lässt sich auch eine unbestätigte Zusage löschen', async () => {
    const id = await suggest();
    await syncAnna.sync();
    await syncBen.sync();
    await ben.book.agree(ben.keys, id);
    await ben.book.removeHandshake(id);
    expect(of(ben, id)).toBeDefined();
    await ben.store.removeConnection(anna.id);
    await ben.book.removeHandshake(id);
    expect(of(ben, id)).toBeUndefined();
  });

  it('zwei eigene Geräte verlieren keinen Handschlag, auch wenn beide den ersten anlegen', async () => {
    // Stand einer älteren App: Die Liste gibt es noch nicht
    const { handshakes, ...rest } = JSON.parse(JSON.stringify(anna.store.getDoc())) as Record<string, unknown>;
    expect(handshakes).toEqual({});
    const old = Automerge.from(rest);
    const snapshot = Automerge.save(old);
    const phone = await openApp(anna.keys, 'Anna');
    const laptop = await openApp(anna.keys, 'Anna');
    await phone.store.replaceWith(snapshot, { asOwnDevice: true });
    await laptop.store.replaceWith(snapshot, { asOwnDevice: true });
    await phone.book.propose(anna.keys, ben.id, 'Vom Handy');
    await laptop.book.propose(anna.keys, ben.id, 'Vom Rechner');

    let [a, b] = [Automerge.initSyncState(), Automerge.initSyncState()];
    for (let round = 0; round < 10; round++) {
      const [nextA, toB] = phone.store.ownSyncOut(a);
      a = nextA;
      if (toB) b = await laptop.store.ownSyncIn(b, toB);
      const [nextB, toA] = laptop.store.ownSyncOut(b);
      b = nextB;
      if (toA) a = await phone.store.ownSyncIn(a, toA);
      if (!toA && !toB) break;
    }
    for (const app of [phone, laptop]) {
      expect(app.book.listHandshakes(app.store.getDoc()).map((item) => app.book.termsOf(item).text).sort()).toEqual(['Vom Handy', 'Vom Rechner']);
    }
  });

  it('überschreibt ein anderes eigenes Gerät mein Fach, lege ich neu ab', async () => {
    const id = await suggest();
    await syncAnna.sync();
    const [slot] = [...service.slots.keys()];
    const before = service.slots.get(slot)!;
    // Das zweite Gerät kennt den Vorschlag noch nicht und legt etwas anderes ab
    memory.clear();
    const second = new anna.HandshakeSync(anna.keys, service.box, service.anchor);
    await (second as unknown as { write: (...args: unknown[]) => Promise<boolean> }).write(
      ben.id,
      { slot, key: (await (second as unknown as { channel: (key: string) => Promise<{ outbound: { key: CryptoKey } }> }).channel(ben.keys.publicKey)).outbound.key },
      [],
      'x',
      Date.now() + 5000
    );
    expect(service.slots.get(slot)).not.toEqual(before);
    await syncAnna.sync();
    await syncBen.sync();
    expect(of(ben, id)).toBeDefined();
  });
});
