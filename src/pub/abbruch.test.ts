// @vitest-environment node
/** Bricht ein Abgleich mittendrin ab, darf nichts verloren gehen */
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
import { generateKeyPair } from '../utils/crypto';
import { createSecret, keyTag, sealSigned, type BoxRequest } from './sealed';
import { PubSync, linkSlot } from './pub-sync';
import { answerSlot, sealAnswer } from './requests';

describe('Abgebrochener Abgleich', () => {
  beforeEach(() => memory.clear());

  it('die Antwort auf einen Anlass wird beim nächsten Mal mit dem Link des Gastes verknüpft', async () => {
    const slots = new Map<string, { v: string; data: string }>();
    let counter = 0;
    let blocked = '';
    const request: BoxRequest = async (body) => {
      if (blocked && body.get && blocked in body.get) throw new Error('Verbindung abgebrochen');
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

    const me = await generateKeyPair();
    const guest = await generateKeyPair();
    const contactId = await store.createContact({ firstName: 'Anna' });
    const secret = createSecret();
    await store.addOccasion({
      id: 'A1',
      name: 'Hochzeit',
      createdAt: new Date().toISOString(),
      entries: {
        [contactId]: { secret, askedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() },
      },
    });

    // Anna antwortet mit einem Link, über den sie ihre Karte aktuell hält
    const link = { secret: createSecret(), tag: await keyTag(guest.publicKey) };
    const card = await linkSlot(link.secret);
    await request({
      put: { [card.slot]: await sealSigned(card, guest, { t: 'karte', n: 5, schemaVersion: '2.2.0', fields: { firstName: 'Anna', city: 'Passau' } }) },
    });
    const answer = await answerSlot(secret);
    await request({ put: { [answer.slot]: await sealAnswer(answer, me.publicKey, { mode: 'link', link, n: Date.now() }) } });

    blocked = card.slot;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await new PubSync(request, me).sync();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(Object.keys(store.getDoc().follows ?? {})).toEqual([]);

    blocked = '';
    await new PubSync(request, me).sync();
    expect(Object.keys(store.getDoc().follows ?? {})).toEqual([card.slot]);
    expect(store.getDoc().connections[contactId].remoteCard?.city).toBe('Passau');
  });
});
