// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../store/db', () => ({
  db: { documents: { get: async () => undefined, put: async () => undefined } },
}));

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
});

import { store } from '../store/automerge-store';
import { generateKeyPair, type KeyPair } from '../utils/crypto';
import { createSecret, keyTag, sealSigned, type BoxRequest } from './sealed';
import { PubSync, linkSlot, readLinkCard } from './pub-sync';
import { REPLY_SLOTS, RepliesFullError, openReply, replySlots, sendReply } from './replies';

function fakeService() {
  const slots = new Map<string, { v: string; data: string }>();
  let counter = 0;
  const request: BoxRequest = async (body) => {
    const put: Record<string, string> = {};
    const got: Record<string, { v: string; data: string }> = {};
    for (const [slot, data] of Object.entries(body.put ?? {})) {
      slots.set(slot, { v: `v${++counter}`, data });
      put[slot] = `v${counter}`;
    }
    for (const [slot, known] of Object.entries(body.get ?? {})) {
      const entry = slots.get(slot);
      if (entry && entry.v !== known) got[slot] = entry;
    }
    return { put, got };
  };
  return { slots, request };
}

const received = () => Object.values(store.getDoc().received ?? {});
const contacts = () => Object.values(store.getDoc().connections);

describe('Karten tauschen ohne App', () => {
  let me: KeyPair;
  let secret: string;
  let service: ReturnType<typeof fakeService>;
  let sync: PubSync;

  beforeEach(async () => {
    memory.clear();
    me = await generateKeyPair();
    secret = createSecret();
    service = fakeService();
    await store.change('leeren', (doc) => {
      for (const id of Object.keys(doc.connections)) delete doc.connections[id];
      delete doc.links;
      delete doc.follows;
      delete doc.received;
    });
    await store.updateMyCard({ firstName: 'Otto', lastName: 'Vermittler' });
    await store.addLink({ id: 'L1', label: 'Karte zeigen', secret, fields: ['firstName'], createdAt: new Date().toISOString() });
    sync = new PubSync(service.request, me);
    await sync.sync();
  });

  it('die Karte des Gastes kommt an, wartet auf Zustimmung und wird dann ein Kontakt', async () => {
    // Der Gast erfährt den Schlüssel des Eigentümers aus der signierten Karte
    const seen = await readLinkCard(service.request, { secret, tag: await keyTag(me.publicKey) });
    if (seen?.status !== 'ok') throw new Error('Karte nicht lesbar');
    await sendReply(service.request, secret, seen.publicKey, { id: createSecret(), card: { firstName: 'Anna', phoneMobile: '0151 1' } });

    await sync.collectReplies();
    expect(received()).toHaveLength(1);
    expect(received()[0]).toMatchObject({ card: { firstName: 'Anna', phoneMobile: '0151 1' }, label: 'Karte zeigen' });
    expect(contacts()).toHaveLength(0);

    await sync.collectReplies();
    expect(received()).toHaveLength(1);

    const id = await sync.acceptReceived(received()[0].id);
    expect(received()).toHaveLength(0);
    expect(store.getDoc().connections[id!].remoteCard).toMatchObject({ firstName: 'Anna' });
  });

  it('andere mit demselben Link können die Karte nicht lesen', async () => {
    await sendReply(service.request, secret, me.publicKey, { id: createSecret(), card: { phoneMobile: '0151 1' } });
    const stranger = await generateKeyPair();
    let mine = 0;
    for (const target of await replySlots(secret)) {
      const data = service.slots.get(target.slot)?.data;
      if (!data) continue;
      expect(await openReply(target, stranger, data)).toBeNull();
      if (await openReply(target, me, data)) mine++;
    }
    expect(mine).toBe(1);
  });

  it('viele Gäste verdrängen einander nicht; volle Fächer werden nach dem Abholen wieder frei', async () => {
    const send = (n: number) => sendReply(service.request, secret, me.publicKey, { id: createSecret(), card: { firstName: `Gast ${n}` } });
    for (let i = 0; i < REPLY_SLOTS; i++) await send(i);
    await expect(send(99)).rejects.toBeInstanceOf(RepliesFullError);
    await sync.sync();
    expect(received()).toHaveLength(REPLY_SLOTS);
    await send(100);
    await sync.sync();
    expect(received()).toHaveLength(REPLY_SLOTS + 1);
  });

  it('eine zweite Sendung desselben Gastes ersetzt die wartende erste', async () => {
    const id = createSecret();
    await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Ana' } });
    await sync.collectReplies();
    await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Anna' } });
    await sync.collectReplies();
    expect(received().map((entry) => entry.card.firstName)).toEqual(['Anna']);
  });

  it('macht der Gast ein Adressbuch daraus, gilt die Karte mit Link, egal in welcher Reihenfolge beide ankommen', async () => {
    const link = { secret: createSecret(), tag: await keyTag((await generateKeyPair()).publicKey) };
    // Die Fächer werden zufällig gewählt: oft genug senden, damit beide Reihenfolgen vorkommen
    for (let i = 0; i < 5; i++) {
      const id = createSecret();
      await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Anna' } });
      await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Anna' }, link });
    }
    await sync.collectReplies();
    expect(received()).toHaveLength(5);
    expect(received().every((entry) => entry.link)).toBe(true);
  });

  it('wurde die Karte schon übernommen, folgt der Kontakt später von selbst dem Link', async () => {
    const id = createSecret();
    await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Anna', phoneMobile: '0151 1' } });
    await sync.collectReplies();
    await sync.acceptReceived(id);

    const anna = await generateKeyPair();
    const link = { secret: createSecret(), tag: await keyTag(anna.publicKey) };
    const target = await linkSlot(link.secret);
    const publish = async (n: number, phoneMobile: string) =>
      service.request({
        put: { [target.slot]: await sealSigned(target, anna, { t: 'karte', n, schemaVersion: '2.2.0', fields: { firstName: 'Anna', phoneMobile } }) },
      });
    await publish(100, '0151 1');
    await sendReply(service.request, secret, me.publicKey, { id, card: { firstName: 'Anna', phoneMobile: '0151 1' }, link });
    await sync.sync();
    await publish(200, '0151 2');
    await sync.sync();
    expect(received()).toHaveLength(0);
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0].remoteCard?.phoneMobile).toBe('0151 2');
  });

  it('hält der Gast seine Karte aktuell, folgt der Kontakt seinen Änderungen', async () => {
    const anna = await generateKeyPair();
    const link = { secret: createSecret(), tag: await keyTag(anna.publicKey) };
    const target = await linkSlot(link.secret);
    const publish = async (n: number, phoneMobile: string) =>
      service.request({
        put: { [target.slot]: await sealSigned(target, anna, { t: 'karte', n, schemaVersion: '2.2.0', fields: { firstName: 'Anna', phoneMobile } }) },
      });
    await publish(100, '0151 1');
    await sendReply(service.request, secret, me.publicKey, { id: createSecret(), card: { firstName: 'Anna', phoneMobile: '0151 1' }, link });
    await sync.sync();
    await sync.acceptReceived(received()[0].id);
    await publish(200, '0151 2');
    await sync.sync();
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0].remoteCard?.phoneMobile).toBe('0151 2');
  });

  it('eine übernommene Karte kann einen vorhandenen Eintrag ergänzen', async () => {
    const id = await store.createContact({ firstName: 'Anna', city: 'Passau' });
    await sendReply(service.request, secret, me.publicKey, { id: createSecret(), card: { firstName: 'Anna', phoneMobile: '0151 1' } });
    await sync.sync();
    await sync.acceptReceived(received()[0].id, id);
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0].remoteCard).toMatchObject({ city: 'Passau', phoneMobile: '0151 1' });
  });

  it('ein leerer oder unlesbarer Inhalt legt nichts an', async () => {
    await sendReply(service.request, secret, me.publicKey, { id: createSecret(), card: {} });
    const [first] = await replySlots(secret);
    await service.request({ put: { [first.slot]: 'AAAA' } });
    await sync.sync();
    expect(received()).toHaveLength(0);
  });

  it('von Hand angelegt und später geändert bleibt es ein Datensatz', async () => {
    const id = await store.createContact({ firstName: ' Anna ', phoneMobile: '0151 1' });
    await store.editLocalCard(id, { firstName: 'Anna', phoneMobile: '' });
    const contact = store.getDoc().connections[id];
    expect(Object.keys(contact.records ?? {})).toHaveLength(1);
    expect(contact.remoteCard).toEqual({ firstName: 'Anna' });
  });
});
