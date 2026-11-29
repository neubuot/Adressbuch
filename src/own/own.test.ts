// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as Automerge from '@automerge/automerge';

vi.mock('../store/db', () => ({
  db: { documents: { get: async () => undefined, put: async () => undefined } },
}));

import { AutomergeStore } from '../store/automerge-store';
import { generateKeyPair, createFingerprint } from '../utils/crypto';
import { shareStamp, sanitizeStamp } from '../utils/policy';
import { enterPresence, isOnline, leavePresence, onPresence, resetPresence } from '../store/presence';
import {
  createPairingKeys,
  createPairingNonce,
  deriveOwnRoom,
  openPairing,
  pairingCommit,
  pairingNumber,
  sealPairing,
  type PairingPayload,
} from './pairing';
import { PairingSession, type PairingRole } from './pairing-session';
import type { P2PMessage } from '../types';

/** Gleicht zwei Geräte so lange ab, bis keines mehr etwas zu senden hat */
async function syncStores(a: AutomergeStore, b: AutomergeStore): Promise<void> {
  let stateA = Automerge.initSyncState();
  let stateB = Automerge.initSyncState();
  for (let round = 0; round < 20; round++) {
    const [nextA, toB] = a.ownSyncOut(stateA);
    stateA = nextA;
    if (toB) stateB = await b.ownSyncIn(stateB, toB);
    const [nextB, toA] = b.ownSyncOut(stateB);
    stateB = nextB;
    if (toA) stateA = await a.ownSyncIn(stateA, toA);
    if (!toB && !toA) return;
  }
  throw new Error('Der Abgleich kommt nicht zur Ruhe');
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Zwei Geräte derselben Person: Das zweite übernimmt den Stand des ersten */
async function twoDevices(): Promise<{ phone: AutomergeStore; desk: AutomergeStore }> {
  const phone = new AutomergeStore();
  await phone.updateMyCard({ firstName: 'Otto', lastName: 'Vermittler', phoneMobile: '0171 1' });
  await phone.addConnection('ANNA', 'schluessel-anna', ['firstName', 'phoneMobile']);
  await phone.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: '0151 1' });
  const desk = new AutomergeStore();
  await desk.replaceWith(phone.export(), { asOwnDevice: true });
  return { phone, desk };
}

describe('Koppeln: Kryptografie', () => {
  it('beide Geräte kommen auf dieselbe Prüfzahl und nur sie können die Übergabe lesen', async () => {
    const giver = await createPairingKeys();
    const joiner = await createPairingKeys();
    const nonce = createPairingNonce();

    const number = await pairingNumber(giver.publicKey, joiner.publicKey, nonce);
    expect(number).toMatch(/^\d{6}$/);
    expect(await pairingNumber(giver.publicKey, joiner.publicKey, nonce)).toBe(number);

    const keyPair = await generateKeyPair();
    const payload: PairingPayload = { keyPair, snapshot: new Uint8Array([1, 2, 3, 250, 0, 7]) };
    const sealed = await sealPairing(giver, joiner.publicKey, payload);
    expect(sealed).not.toContain(keyPair.privateKey.slice(0, 40));

    const opened = await openPairing(joiner, giver.publicKey, sealed);
    expect(opened?.keyPair).toEqual(keyPair);
    expect(Array.from(opened!.snapshot)).toEqual([1, 2, 3, 250, 0, 7]);

    // Ein Dritter mit eigenem Einmalschlüssel kann nichts damit anfangen
    const other = await createPairingKeys();
    expect(await openPairing(other, giver.publicKey, sealed)).toBeNull();
    // Verändert unterwegs: wird verworfen
    const bytes = Uint8Array.from(atob(sealed), (char) => char.charCodeAt(0));
    bytes[30] ^= 1;
    expect(await openPairing(joiner, giver.publicKey, btoa(String.fromCharCode(...bytes)))).toBeNull();
  });

  it('ein ausgetauschter Schlüssel ändert die Prüfzahl und passt nicht zur Festlegung', async () => {
    const giver = await createPairingKeys();
    const joiner = await createPairingKeys();
    const attacker = await createPairingKeys();
    const nonce = createPairingNonce();

    const commit = await pairingCommit(giver.publicKey, nonce);
    expect(await pairingCommit(attacker.publicKey, nonce)).not.toBe(commit);
    expect(await pairingCommit(giver.publicKey, createPairingNonce())).not.toBe(commit);

    // Das vorhandene Gerät sieht den Schlüssel des Angreifers, das neue den echten
    const seenByGiver = await pairingNumber(giver.publicKey, attacker.publicKey, nonce);
    const seenByJoiner = await pairingNumber(giver.publicKey, joiner.publicKey, nonce);
    expect(seenByGiver).not.toBe(seenByJoiner);
  });

  it('der Raum der eigenen Geräte hängt am privaten Schlüssel', async () => {
    const mine = await generateKeyPair();
    const other = await generateKeyPair();
    const room = await deriveOwnRoom(mine);
    expect(room).toMatch(/^E[0-9A-F]{32}$/);
    expect(await deriveOwnRoom(mine)).toBe(room);
    expect(await deriveOwnRoom(other)).not.toBe(room);
    // Aus dem öffentlichen Schlüssel allein ergibt er sich nicht
    expect(room).not.toContain((await createFingerprint(mine.publicKey)).replace(/-/g, ''));
  });
});

describe('Koppeln: Ablauf', () => {
  /** Verbindet zwei Seiten; `tamper` kann Nachrichten unterwegs verändern */
  function wire(tamper: (message: P2PMessage, to: PairingRole) => P2PMessage = (message) => message) {
    const log: string[] = [];
    const numbers: Partial<Record<PairingRole, string>> = {};
    const result: { received?: PairingPayload; done: boolean; failed: PairingRole[] } = { done: false, failed: [] };
    let queue: Promise<void> = Promise.resolve();
    const sessions = {} as Record<PairingRole, PairingSession>;
    const make = (role: PairingRole): PairingSession => {
      const to: PairingRole = role === 'giver' ? 'joiner' : 'giver';
      return new PairingSession(role, {
        send: (message) => {
          log.push(message.type);
          queue = queue.then(() => sessions[to].handle(tamper(message, to)));
        },
        onNumber: (number) => (numbers[role] = number),
        onReceived: async (payload) => void (result.received = payload),
        onDone: () => (result.done = true),
        onFailed: () => void result.failed.push(role),
      });
    };
    sessions.giver = make('giver');
    sessions.joiner = make('joiner');
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        const before = queue;
        await before;
        if (queue === before) return;
      }
    };
    return { sessions, numbers, result, log, settle };
  }

  it('überträgt erst nach der Bestätigung und nur an das Gerät mit derselben Prüfzahl', async () => {
    const { sessions, numbers, result, log, settle } = wire();
    await sessions.joiner.start();
    await sessions.giver.start();
    await settle();

    expect(numbers.giver).toMatch(/^\d{6}$/);
    expect(numbers.joiner).toBe(numbers.giver);
    // Vor der Bestätigung ist nichts vom Adressbuch unterwegs
    expect(log).toEqual(['PAIR_COMMIT', 'PAIR_KEY', 'PAIR_REVEAL']);
    expect(result.received).toBeUndefined();

    const keyPair = await generateKeyPair();
    const snapshot = new Uint8Array(40000).map((_, index) => index % 251);
    expect(await sessions.giver.confirm({ keyPair, snapshot })).toBe(true);
    await settle();

    expect(result.received?.keyPair).toEqual(keyPair);
    expect(result.received?.snapshot.length).toBe(40000);
    expect(result.received?.snapshot[1234]).toBe(1234 % 251);
    expect(result.done).toBe(true);
    expect(log.filter((type) => type === 'PAIR_DATA').length).toBeGreaterThan(1);
    // Ein zweites Mal wird nicht gesendet
    expect(await sessions.giver.confirm({ keyPair, snapshot })).toBe(false);
  });

  it('bricht ab, wenn der aufgedeckte Schlüssel nicht zur Festlegung passt', async () => {
    const attacker = await createPairingKeys();
    const { sessions, numbers, result, settle } = wire((message, to) =>
      message.type === 'PAIR_REVEAL' && to === 'joiner' ? { ...message, key: attacker.publicKey } : message
    );
    await sessions.joiner.start();
    await sessions.giver.start();
    await settle();
    expect(result.failed).toEqual(['joiner']);
    expect(numbers.joiner).toBeUndefined();
  });

  it('ein Vermittler, der beide Schlüssel austauscht, fällt an der Prüfzahl auf', async () => {
    const attacker = await createPairingKeys();
    // Der Angreifer gibt sich dem vorhandenen Gerät gegenüber als neues Gerät aus
    const { sessions, numbers, settle } = wire((message, to) =>
      message.type === 'PAIR_KEY' && to === 'giver' ? { ...message, key: attacker.publicKey } : message
    );
    await sessions.joiner.start();
    await sessions.giver.start();
    await settle();
    expect(numbers.giver).toMatch(/^\d{6}$/);
    expect(numbers.joiner).toMatch(/^\d{6}$/);
    expect(numbers.giver).not.toBe(numbers.joiner);
  });
});

describe('Abgleich zwischen eigenen Geräten', () => {
  it('führt Änderungen beider Geräte zusammen, ohne etwas zu verlieren', async () => {
    const { phone, desk } = await twoDevices();
    expect(plain(desk.getDoc())).toEqual(plain(phone.getDoc()));

    await phone.updateMyCard({ phoneMobile: '0171 2' });
    await desk.updateContactPrivate('ANNA', { notes: 'Segeln am Bodensee' });
    await desk.addTag('t1', 'Verein', '#336699');
    await phone.addConnection('BERT', 'schluessel-bert', ['firstName']);

    await syncStores(phone, desk);

    for (const device of [phone, desk]) {
      const doc = device.getDoc();
      expect(doc.myCard.phoneMobile).toBe('0171 2');
      expect(doc.connections.ANNA.private?.notes).toBe('Segeln am Bodensee');
      expect(doc.tags.t1.name).toBe('Verein');
      expect(doc.connections.BERT.allowedFields).toEqual(['firstName']);
    }
    expect(plain(desk.getDoc())).toEqual(plain(phone.getDoc()));
  });

  it('der Verbindungszustand steht nicht mehr im Adressbuch', async () => {
    const { phone } = await twoDevices();
    expect('status' in phone.getDoc().connections.ANNA).toBe(false);

    // Ein älterer Stand mit dem Feld wird beim Übernehmen bereinigt
    const old = Automerge.change(Automerge.load<Record<string, unknown>>(phone.export()), (doc) => {
      (doc as { connections: Record<string, { status?: string }> }).connections.ANNA.status = 'online';
    });
    const restored = new AutomergeStore();
    await restored.replaceWith(Automerge.save(old), { asOwnDevice: true });
    expect('status' in restored.getDoc().connections.ANNA).toBe(false);
  });

  it('der Zeitstempel der eigenen Karte läuft nach dem Zusammenführen nicht rückwärts', async () => {
    const { phone, desk } = await twoDevices();
    await desk.updateMyCard({ city: 'Passau' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await phone.updateMyCard({ phoneMobile: '0171 2' });
    const newest = Math.max(Date.parse(phone.getDoc().myCard.updatedAt), Date.parse(desk.getDoc().myCard.updatedAt));

    await syncStores(phone, desk);

    for (const device of [phone, desk]) {
      expect(device.getDoc().myCard.city).toBe('Passau');
      expect(device.getDoc().myCard.phoneMobile).toBe('0171 2');
      expect(Date.parse(device.getDoc().myCard.updatedAt)).toBe(newest);
    }
  });

  it('dieselbe Änderung eines Kontakts steht nach dem Abgleich nur einmal in der Übersicht', async () => {
    const { phone, desk } = await twoDevices();
    // Anna schickt beiden Geräten dieselbe neue Nummer
    await phone.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: '0151 2' }, null, 5000);
    await desk.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: '0151 2' }, null, 5000);
    expect(phone.getDoc().activity).toHaveLength(1);
    expect(desk.getDoc().activity).toHaveLength(1);

    await syncStores(phone, desk);

    for (const device of [phone, desk]) {
      expect(device.getDoc().activity).toHaveLength(1);
      expect(device.getDoc().activity[0].newValue).toBe('0151 2');
      expect(device.getDoc().connections.ANNA.remoteCard?.phoneMobile).toBe('0151 2');
    }
    expect(plain(desk.getDoc())).toEqual(plain(phone.getDoc()));
  });

  it('eine Freigabe, die ein Gerät ändert, gilt nach dem Abgleich auf beiden', async () => {
    const { phone, desk } = await twoDevices();
    await desk.setShare('ANNA', ['firstName']);
    await syncStores(phone, desk);
    expect(phone.getDoc().connections.ANNA.allowedFields).toEqual(['firstName']);
    expect(phone.getDoc().connections.ANNA.shareAt).toBe(desk.getDoc().connections.ANNA.shareAt);
  });
});

describe('Zeitstempel: Ein älterer Stand überschreibt keinen neueren', () => {
  it('lehnt einen älteren Stand ab und nimmt gleich alte und neuere an', async () => {
    const store = new AutomergeStore();
    await store.addConnection('ANNA', 'schluessel-anna', []);
    await store.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: 'neu' }, null, 2000);
    expect(store.getDoc().connections.ANNA.remoteAt).toBe(2000);

    // Annas zweites Gerät ist noch nicht abgeglichen und schickt den alten Stand
    expect(await store.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: 'alt' }, null, 1000)).toBe(0);
    expect(store.getDoc().connections.ANNA.remoteCard?.phoneMobile).toBe('neu');

    await store.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: 'gleich alt' }, null, 2000);
    expect(store.getDoc().connections.ANNA.remoteCard?.phoneMobile).toBe('gleich alt');
    await store.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: 'neuer' }, null, 3000);
    expect(store.getDoc().connections.ANNA.remoteCard?.phoneMobile).toBe('neuer');

    // Ohne Zeitstempel (Kontakt mit älterer App) gilt wie bisher der letzte Stand
    await store.applyRemoteCard('ANNA', { firstName: 'Anna', phoneMobile: 'ohne' });
    expect(store.getDoc().connections.ANNA.remoteCard?.phoneMobile).toBe('ohne');
    expect(store.getDoc().connections.ANNA.remoteAt).toBe(3000);
  });

  it('berechnet den Zeitstempel aus Karte und Freigabe und begrenzt Angaben aus der Zukunft', () => {
    const card = { updatedAt: '2026-11-01T10:00:00.000Z' };
    const created = { createdAt: '2026-10-01T10:00:00.000Z' };
    expect(shareStamp(card, created)).toBe(Date.parse(card.updatedAt));
    expect(shareStamp(card, { ...created, shareAt: '2026-11-05T10:00:00.000Z' })).toBe(Date.parse('2026-11-05T10:00:00.000Z'));
    // Eine abgelaufene Befristung zählt mit ihrem Ablauf, eine laufende nicht
    const until = '2026-11-10T10:00:00.000Z';
    expect(shareStamp(card, { ...created, shareUntil: until }, Date.parse(until) + 1)).toBe(Date.parse(until));
    expect(shareStamp(card, { ...created, shareUntil: until }, Date.parse(until) - 1)).toBe(Date.parse(card.updatedAt));

    expect(sanitizeStamp(1000, 5000)).toBe(1000);
    expect(sanitizeStamp(10_000_000, 5000)).toBe(5000 + 5 * 60 * 1000);
    expect(sanitizeStamp('1000')).toBeUndefined();
    expect(sanitizeStamp(Number.NaN)).toBeUndefined();
  });

  it('nach einer Wiederherstellung gilt der wiederhergestellte Stand, beim Koppeln bleibt er unverändert', async () => {
    const source = new AutomergeStore();
    await source.updateMyCard({ firstName: 'Otto' });
    const before = source.getDoc().myCard.updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));

    const paired = new AutomergeStore();
    await paired.replaceWith(source.export(), { asOwnDevice: true });
    expect(paired.getDoc().myCard.updatedAt).toBe(before);

    const restored = new AutomergeStore();
    await restored.replaceWith(source.export());
    expect(Date.parse(restored.getDoc().myCard.updatedAt)).toBeGreaterThan(Date.parse(before));
  });
});

describe('Verbindungszustand je Gerät', () => {
  it('ein Kontakt gilt als verbunden, solange eines seiner Geräte verbunden ist', () => {
    resetPresence();
    let changes = 0;
    const unsubscribe = onPresence(() => changes++);

    enterPresence('ANNA');
    enterPresence('ANNA');
    expect(isOnline('ANNA')).toBe(true);
    expect(changes).toBe(1);

    leavePresence('ANNA');
    expect(isOnline('ANNA')).toBe(true);
    expect(changes).toBe(1);

    leavePresence('ANNA');
    expect(isOnline('ANNA')).toBe(false);
    expect(changes).toBe(2);

    leavePresence('ANNA');
    expect(changes).toBe(2);
    unsubscribe();
  });
});
