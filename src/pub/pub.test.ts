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
import { LINK_SOURCE_ID, groupSourceId, recordKey } from '../types';
import {
  createBoxRequest,
  createSecret,
  deriveSealedSlot,
  isSecret,
  keyTag,
  openShared,
  openSigned,
  sealShared,
  sealSigned,
  type BoxRequest,
} from './sealed';
import { PubSync, groupIdOf, linkSlot, parseLinkToken, readGroupInfo, readLinkCard } from './pub-sync';

/** Stellt den Dienst nach: ein Fach je Kennung, der Stand ändert sich mit dem Inhalt */
function fakeService() {
  const slots = new Map<string, { v: string; data: string }>();
  let counter = 0;
  let puts = 0;
  const fetchLike = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { put?: Record<string, string>; get?: Record<string, string> };
    const put: Record<string, string> = {};
    const got: Record<string, { v: string; data: string }> = {};
    for (const [slot, data] of Object.entries(body.put ?? {})) {
      const v = `v${++counter}`;
      slots.set(slot, { v, data });
      put[slot] = v;
      puts++;
    }
    for (const [slot, known] of Object.entries(body.get ?? {})) {
      const entry = slots.get(slot);
      if (entry && entry.v !== known) got[slot] = entry;
    }
    return { ok: true, status: 200, json: async () => ({ put, got }) };
  }) as unknown as typeof fetch;
  const request: BoxRequest = createBoxRequest('http://dienst/box', fetchLike);
  return { slots, request, puts: () => puts };
}

async function resetStore(): Promise<void> {
  await store.change('leeren', (doc) => {
    for (const id of Object.keys(doc.connections)) delete doc.connections[id];
    delete doc.links;
    delete doc.follows;
    delete doc.groups;
    if (doc.sources) for (const id of Object.keys(doc.sources)) delete doc.sources[id];
  });
}

describe('Fächer mit Schlüssel im Link', () => {
  it('aus dem Geheimnis entstehen je Zweck ein eigenes Fach und ein eigener Schlüssel', async () => {
    const secret = createSecret();
    expect(isSecret(secret)).toBe(true);
    expect(isSecret(secret + 'x')).toBe(false);
    const a = await deriveSealedSlot(secret, 'karte');
    const again = await deriveSealedSlot(secret, 'karte');
    const b = await deriveSealedSlot(secret, 'gruppe|liste');
    const other = await deriveSealedSlot(createSecret(), 'karte');
    expect(a.slot).toMatch(/^[0-9a-f]{32}$/);
    expect(again.slot).toBe(a.slot);
    expect(b.slot).not.toBe(a.slot);
    expect(other.slot).not.toBe(a.slot);

    const sealed = await sealShared(a, { t: 'liste', name: 'Test' });
    expect(await openShared(again, sealed)).toEqual({ t: 'liste', name: 'Test' });
    expect(await openShared(b, sealed)).toBeNull();
    expect(await openShared(other, sealed)).toBeNull();
  });

  it('ein signierter Inhalt gilt nur vom Unterzeichner und nur in seinem Fach', async () => {
    const owner = await generateKeyPair();
    const stranger = await generateKeyPair();
    const secret = createSecret();
    const card = await deriveSealedSlot(secret, 'karte');
    const elsewhere = await deriveSealedSlot(secret, 'gruppe|mitglied|x');

    const sealed = await sealSigned(card, owner, { t: 'karte', n: 1, fields: { firstName: 'Otto' } });
    const opened = await openSigned(card, sealed);
    expect(opened?.content).toEqual({ t: 'karte', n: 1, fields: { firstName: 'Otto' } });
    expect(opened?.tag).toBe(await keyTag(owner.publicKey));

    // Jemand mit dem Link schreibt selbst etwas hinein: Es trägt seine Kennung, nicht die des Eigentümers
    const forged = await openSigned(card, await sealSigned(card, stranger, { t: 'karte', n: 2, fields: { firstName: 'Falsch' } }));
    expect(forged?.tag).toBe(await keyTag(stranger.publicKey));
    expect(forged?.tag).not.toBe(opened?.tag);

    // Derselbe signierte Inhalt, in ein anderes Fach kopiert: Die Signatur passt nicht mehr
    const inner = await openShared(card, sealed);
    expect(await openSigned(elsewhere, await sealShared(elsewhere, inner))).toBeNull();
  });

  it('erkennt unvollständige Links', () => {
    expect(parseLinkToken(undefined)).toBeNull();
    expect(parseLinkToken('abc')).toBeNull();
    expect(parseLinkToken(`${createSecret()}`)).toBeNull();
    const token = parseLinkToken(`${createSecret()}.${createSecret()}`);
    expect(token?.secret).toHaveLength(22);
    expect(parseLinkToken(`${createSecret()}.${createSecret()}.x`)).toBeNull();
  });
});

describe('Karte als Link', () => {
  let me: KeyPair;
  let myTag: string;

  beforeEach(async () => {
    memory.clear();
    me = await generateKeyPair();
    myTag = await keyTag(me.publicKey);
    await resetStore();
    await store.updateMyCard({ firstName: 'Otto', lastName: 'Vermittler', phoneMobile: '0171 1', city: 'Passau' });
  });

  it('zeigt nur die gewählten Angaben und folgt Änderungen der Karte', async () => {
    const service = fakeService();
    const secret = createSecret();
    await store.addLink({ id: 'L1', label: 'Signatur', secret, fields: ['firstName', 'lastName', 'phoneMobile'], createdAt: new Date().toISOString() });
    const sync = new PubSync(service.request, me);
    await sync.sync();

    const token = { secret, tag: myTag };
    const first = await readLinkCard(service.request, token);
    expect(first?.status).toBe('ok');
    if (first?.status !== 'ok') return;
    expect(first.card).toEqual({ firstName: 'Otto', lastName: 'Vermittler', phoneMobile: '0171 1' });

    // Unverändert: nichts wird erneut abgelegt
    const before = service.puts();
    await sync.sync();
    expect(service.puts()).toBe(before);
    // Eine Angabe, die der Link nicht zeigt, löst nichts aus
    await store.updateMyCard({ city: 'Ulm' });
    await sync.sync();
    expect(service.puts()).toBe(before);

    await store.updateMyCard({ phoneMobile: '0171 2' });
    await sync.sync();
    const second = await readLinkCard(service.request, token);
    expect(second?.status === 'ok' && second.card.phoneMobile).toBe('0171 2');
    expect(second?.status === 'ok' && second.at).toBeGreaterThanOrEqual(first.at);

    // Freigabe des Links geändert
    await store.setLinkFields('L1', ['firstName']);
    await sync.sync();
    const third = await readLinkCard(service.request, token);
    expect(third?.status === 'ok' && third.card).toEqual({ firstName: 'Otto' });
  });

  it('ein fremder Inhalt im Fach wird nicht angezeigt und vom Eigentümer ersetzt', async () => {
    const service = fakeService();
    const secret = createSecret();
    await store.addLink({ id: 'L1', label: '', secret, fields: ['firstName'], createdAt: new Date().toISOString() });
    const sync = new PubSync(service.request, me);
    await sync.sync();
    const token = { secret, tag: myTag };

    // Jemand mit dem Link überschreibt das Fach mit einer eigenen, gültig signierten Karte
    const stranger = await generateKeyPair();
    const target = await linkSlot(secret);
    await service.request({ put: { [target.slot]: await sealSigned(target, stranger, { t: 'karte', n: Date.now() + 99999, schemaVersion: '2.2.0', fields: { firstName: 'Falsch' } }) } });
    expect((await readLinkCard(service.request, token))?.status).toBe('invalid');

    await sync.sync();
    const healed = await readLinkCard(service.request, token);
    expect(healed?.status === 'ok' && healed.card.firstName).toBe('Otto');
  });

  it('ein älterer Stand eines zweiten eigenen Geräts überschreibt den neueren nicht', async () => {
    const service = fakeService();
    const secret = createSecret();
    await store.addLink({ id: 'L1', label: '', secret, fields: ['firstName', 'phoneMobile'], createdAt: new Date().toISOString() });
    // Das andere eigene Gerät (derselbe Schlüssel) hat schon einen neueren Stand abgelegt
    const target = await linkSlot(secret);
    const newer = Date.now() + 60000;
    await service.request({ put: { [target.slot]: await sealSigned(target, me, { t: 'karte', n: newer, schemaVersion: '2.2.0', fields: { firstName: 'Otto', phoneMobile: 'neu' } }) } });

    const sync = new PubSync(service.request, me);
    await sync.sync();
    await sync.sync();
    const result = await readLinkCard(service.request, { secret, tag: myTag });
    expect(result?.status === 'ok' && result.card.phoneMobile).toBe('neu');
  });

  it('zurückgezogen: Der Link zeigt nichts mehr, wer ihm folgt, erfährt es', async () => {
    const service = fakeService();
    const secret = createSecret();
    await store.addLink({ id: 'L1', label: '', secret, fields: ['firstName'], createdAt: new Date().toISOString() });
    const sync = new PubSync(service.request, me);
    await sync.sync();
    await sync.revokeLink('L1');
    expect(store.getDoc().links?.L1).toBeUndefined();
    expect((await readLinkCard(service.request, { secret, tag: myTag }))?.status).toBe('gone');
    expect((await readLinkCard(service.request, { secret: createSecret(), tag: myTag }))?.status).toBe('missing');
  });

  it('eine übernommene fremde Karte bleibt aktuell, ohne sich zu verdoppeln', async () => {
    const service = fakeService();
    const anna = await generateKeyPair();
    const secret = createSecret();
    const target = await linkSlot(secret);
    const put = (n: number, fields: Record<string, string>, t = 'karte') =>
      sealSigned(target, anna, { t, n, schemaVersion: '2.2.0', fields }).then((data) => service.request({ put: { [target.slot]: data } }));
    await put(100, { firstName: 'Anna', phoneMobile: '0151 1' });

    // So übernimmt die Ansicht eine Karte
    const token = { secret, tag: await keyTag(anna.publicKey) };
    const seen = await readLinkCard(service.request, token);
    if (seen?.status !== 'ok') throw new Error('Karte nicht lesbar');
    await store.upsertSourceCards({ id: LINK_SOURCE_ID, kind: 'link', name: 'Karten per Link' }, [{ externalId: seen.slot, card: seen.card }]);
    await store.addFollow({ id: seen.slot, ...token, addedAt: new Date().toISOString(), at: seen.at });
    const find = () => Object.values(store.getDoc().connections).filter((c) => c.records?.[recordKey(LINK_SOURCE_ID, target.slot)]);
    expect(find()).toHaveLength(1);
    expect(find()[0].remoteCard?.phoneMobile).toBe('0151 1');
    expect(find()[0].kind).toBe('local');

    const sync = new PubSync(service.request, me);
    await put(200, { firstName: 'Anna', phoneMobile: '0151 2' });
    await sync.sync();
    expect(find()).toHaveLength(1);
    expect(find()[0].remoteCard?.phoneMobile).toBe('0151 2');
    expect(Object.keys(store.getDoc().connections)).toHaveLength(1);

    // Ein Fremder mit dem Link schiebt eine eigene Karte unter: wird nicht übernommen
    const stranger = await generateKeyPair();
    await service.request({ put: { [target.slot]: await sealSigned(target, stranger, { t: 'karte', n: 999, schemaVersion: '2.2.0', fields: { firstName: 'Falsch' } }) } });
    await sync.sync();
    expect(find()[0].remoteCard?.firstName).toBe('Anna');

    // Anna zieht die Karte zurück: Der Eintrag bleibt, wird aber nicht weiter verfolgt
    await put(300, {}, 'aus');
    await sync.sync();
    expect(store.getDoc().follows?.[target.slot].gone).toBe(true);
    expect(find()[0].remoteCard?.phoneMobile).toBe('0151 2');

    // Zurücknehmen der Quelle beendet auch das Verfolgen
    await store.undoImport(LINK_SOURCE_ID);
    expect(Object.keys(store.getDoc().follows ?? {})).toHaveLength(0);
    expect(find()).toHaveLength(0);
  });
});

describe('Gemeinsame Listen', () => {
  let me: KeyPair;
  let myTag: string;

  beforeEach(async () => {
    memory.clear();
    me = await generateKeyPair();
    myTag = await keyTag(me.publicKey);
    await resetStore();
    await store.updateMyCard({ firstName: 'Otto', lastName: 'Vermittler', phoneMobile: '0171 1', city: 'Passau' });
  });

  /** Ein anderes Mitglied, nachgestellt mit den Bausteinen, die auch die App nutzt */
  async function otherMember(service: ReturnType<typeof fakeService>, secret: string, firstName: string) {
    const keys = await generateKeyPair();
    const tag = await keyTag(keys.publicKey);
    const slot = await deriveSealedSlot(secret, `gruppe|mitglied|${tag}`);
    const roster = await deriveSealedSlot(secret, 'gruppe|liste');
    const write = async (n: number, fields: Record<string, string>, t = 'mitglied') => {
      await service.request({ put: { [slot.slot]: await sealSigned(slot, keys, { t, n, schemaVersion: '2.2.0', fields }) } });
    };
    const readRoster = async () => {
      const found = (await service.request({ get: { [roster.slot]: '' } })).got[roster.slot];
      return found ? ((await openShared(roster, found.data)) as { name: string; members: string[] }) : null;
    };
    const join = async () => {
      await write(100, { firstName, phoneMobile: '0151 1' });
      const current = await readRoster();
      await service.request({
        put: { [roster.slot]: await sealShared(roster, { t: 'liste', name: current?.name ?? '', members: [...(current?.members ?? []), tag] }) },
      });
    };
    return { keys, tag, slot, write, join, readRoster };
  }

  async function createGroup(name = 'Klasse 4b') {
    const secret = createSecret();
    const id = await groupIdOf(secret);
    await store.addGroup({ id, name, secret, fields: ['firstName', 'phoneMobile'], joinedAt: new Date().toISOString() });
    return { secret, id };
  }

  it('anlegen, beitreten, Einträge der anderen sehen und Änderungen mitbekommen', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const sync = new PubSync(service.request, me);
    await sync.sync();

    // Vorschau für jemanden, der den Link öffnet
    expect(await readGroupInfo(service.request, secret)).toEqual({ id, name: 'Klasse 4b', count: 1 });
    expect(await readGroupInfo(service.request, createSecret())).toBeNull();

    const anna = await otherMember(service, secret, 'Anna');
    await anna.join();
    await sync.sync();
    expect(store.getDoc().groups?.[id].members?.[anna.tag].card).toEqual({ firstName: 'Anna', phoneMobile: '0151 1' });
    expect((await anna.readRoster())?.members.sort()).toEqual([anna.tag, myTag].sort());
    // Ich selbst stehe nicht in meinem eigenen Zwischenspeicher
    expect(store.getDoc().groups?.[id].members?.[myTag]).toBeUndefined();

    // Anna sieht von mir nur, was ich für diese Liste freigegeben habe
    const mine = await deriveSealedSlot(secret, `gruppe|mitglied|${myTag}`);
    const found = (await service.request({ get: { [mine.slot]: '' } })).got[mine.slot];
    const opened = await openSigned(mine, found.data);
    expect(opened?.tag).toBe(myTag);
    expect(opened?.content.fields).toEqual({ firstName: 'Otto', phoneMobile: '0171 1' });

    await anna.write(200, { firstName: 'Anna', phoneMobile: '0151 2' });
    await sync.sync();
    expect(store.getDoc().groups?.[id].members?.[anna.tag].card.phoneMobile).toBe('0151 2');

    // Nichts geändert: Es wird nichts geschrieben
    const before = service.puts();
    await sync.sync();
    expect(service.puts()).toBe(before);
  });

  it('gleichzeitiges Beitreten: Ein verlorener Eintrag der Mitgliederliste wird nachgetragen', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const sync = new PubSync(service.request, me);
    await sync.sync();
    const anna = await otherMember(service, secret, 'Anna');
    await anna.join();
    await sync.sync();

    // Bert schreibt die Liste auf einem alten Stand zurück: Anna und ich fehlen darin
    const bert = await otherMember(service, secret, 'Bert');
    await bert.write(100, { firstName: 'Bert' });
    const roster = await deriveSealedSlot(secret, 'gruppe|liste');
    await service.request({ put: { [roster.slot]: await sealShared(roster, { t: 'liste', name: 'Klasse 4b', members: [bert.tag] }) } });

    await sync.sync();
    expect((await anna.readRoster())?.members.sort()).toEqual([anna.tag, bert.tag, myTag].sort());
    expect(Object.keys(store.getDoc().groups?.[id].members ?? {}).sort()).toEqual([anna.tag, bert.tag].sort());
  });

  it('wer austritt, verschwindet; ein untergeschobener Eintrag zählt nicht', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const sync = new PubSync(service.request, me);
    const anna = await otherMember(service, secret, 'Anna');
    await sync.sync();
    await anna.join();
    await sync.sync();
    expect(Object.keys(store.getDoc().groups?.[id].members ?? {})).toEqual([anna.tag]);

    // Ein Fremder schreibt in Annas Fach: Der Inhalt trägt nicht Annas Signatur
    const stranger = await generateKeyPair();
    await service.request({ put: { [anna.slot.slot]: await sealSigned(anna.slot, stranger, { t: 'mitglied', n: 999, schemaVersion: '2.2.0', fields: { firstName: 'Falsch' } }) } });
    await sync.sync();
    expect(store.getDoc().groups?.[id].members?.[anna.tag].card.firstName).toBe('Anna');

    // Anna tritt aus
    await anna.write(300, {}, 'aus');
    await sync.sync();
    expect(Object.keys(store.getDoc().groups?.[id].members ?? {})).toEqual([]);
    expect((await anna.readRoster())?.members).toEqual([myTag]);
  });

  it('Mitglieder in die Kontakte übernehmen: einmal je Person, bleibt aktuell, lässt sich zurücknehmen', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const sync = new PubSync(service.request, me);
    const anna = await otherMember(service, secret, 'Anna');
    await anna.join();
    await sync.sync();
    expect(Object.keys(store.getDoc().connections)).toHaveLength(0);

    await store.updateGroup(id, { adopt: true });
    await sync.sync();
    await sync.sync();
    const contacts = () => Object.values(store.getDoc().connections);
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0].remoteCard?.firstName).toBe('Anna');
    expect(store.getDoc().sources?.[groupSourceId(id)].name).toBe('Liste: Klasse 4b');

    await anna.write(200, { firstName: 'Anna', phoneMobile: '0151 2' });
    await sync.sync();
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0].remoteCard?.phoneMobile).toBe('0151 2');

    await store.undoImport(groupSourceId(id));
    expect(contacts()).toHaveLength(0);
    expect(store.getDoc().groups?.[id].adopt).toBe(false);
    await sync.sync();
    expect(contacts()).toHaveLength(0);
  });

  it('bricht der Abgleich mittendrin ab, geht ein Austritt nicht verloren', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const anna = await otherMember(service, secret, 'Anna');
    const roster = await deriveSealedSlot(secret, 'gruppe|liste');
    let broken = false;
    const request: BoxRequest = async (body) => {
      if (broken && body.put?.[roster.slot]) throw new Error('Verbindung abgebrochen');
      return service.request(body);
    };
    await new PubSync(request, me).sync();
    await anna.join();
    await new PubSync(request, me).sync();
    expect(Object.keys(store.getDoc().groups?.[id].members ?? {})).toEqual([anna.tag]);

    // Annas Austritt ist schon abgeholt, da wird die Seite neu geladen
    await anna.write(300, {}, 'aus');
    broken = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await new PubSync(request, me).sync();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    broken = false;
    await new PubSync(request, me).sync();
    expect(Object.keys(store.getDoc().groups?.[id].members ?? {})).toEqual([]);
  });

  it('verlassen: Der eigene Eintrag ist für die anderen weg', async () => {
    const service = fakeService();
    const { secret, id } = await createGroup();
    const sync = new PubSync(service.request, me);
    const anna = await otherMember(service, secret, 'Anna');
    await sync.sync();
    await anna.join();
    await sync.sync();

    await sync.leaveGroup(id);
    expect(store.getDoc().groups?.[id]).toBeUndefined();
    expect((await anna.readRoster())?.members).toEqual([anna.tag]);
    const mine = await deriveSealedSlot(secret, `gruppe|mitglied|${myTag}`);
    const found = (await service.request({ get: { [mine.slot]: '' } })).got[mine.slot];
    expect((await openSigned(mine, found.data))?.content.t).toBe('aus');
  });
});
