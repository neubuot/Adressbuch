import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_PHOTO_CHARS, clampCrop, isPhoto } from './photo';
import { describeShare } from './fields';
import { manualOverrides, mergeRecords } from './merge';
import { searchContacts } from './search';
import { describeChange } from './activity';
import { projectFields, sanitizeLimit, sanitizeRemoteCard } from '../utils/policy';
import { exportCsv } from '../io/export';
import { parseVCards, toVCard } from '../io/vcard';
import { sealBox } from '../box/seal';
import { AutomergeStore } from '../store/automerge-store';
import { needsMigration } from '../store/migrate';
import { ADDRESS_CARD_FIELDS, MANUAL_SOURCE_ID, createEmptyCard, type Connection } from '../types';

/** Kopfdaten eines JPEG mit dieser Größe, dahinter Füllung */
function jpeg(width = 192, height = 192, fill = 200): string {
  const bytes = [
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8,
    height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    ...Array.from({ length: fill }, (_, i) => (i * 7) % 251),
  ];
  return `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`;
}

const PHOTO = jpeg();
const OTHER = jpeg(192, 192, 260);

describe('Prüfung eines Bildes', () => {
  it('nimmt ein kleines JPEG an', () => expect(isPhoto(PHOTO)).toBe(true));

  it('lehnt alles andere ab', () => {
    for (const value of [
      undefined, '', 'https://example.org/a.jpg', 'data:image/svg+xml;base64,PHN2Zz4=',
      PHOTO.replace('image/jpeg', 'image/png'), `${PHOTO}" onerror="x`, 'data:image/jpeg;base64,AAAA',
      jpeg(20000, 20000), jpeg(0, 10), jpeg(192, 192, MAX_PHOTO_CHARS),
    ]) expect(isPhoto(value)).toBe(false);
  });

  it('hält den Ausschnitt im Bild', () => {
    expect(clampCrop({ x: -50, y: 900, zoom: 0.2 }, 400, 800)).toEqual({ x: 200, y: 600, zoom: 1 });
    expect(clampCrop({ x: 0, y: 0, zoom: 2 }, 400, 800)).toEqual({ x: 100, y: 100, zoom: 2 });
  });
});

describe('Freigabe des Bildes', () => {
  const card = { ...createEmptyCard('x'), firstName: 'Anna', photo: PHOTO };

  it('geht nur mit, wenn es freigegeben ist', () => {
    expect(projectFields(card, ['firstName'])).toEqual({ firstName: 'Anna' });
    expect(projectFields(card, [...ADDRESS_CARD_FIELDS]).photo).toBeUndefined();
    expect(projectFields(card, ['firstName', 'photo'])).toEqual({ firstName: 'Anna', photo: PHOTO });
  });

  it('wird beim Empfang ungekürzt übernommen oder ganz verworfen', () => {
    expect(sanitizeRemoteCard({ firstName: 'Anna', photo: PHOTO }).photo).toBe(PHOTO);
    expect(sanitizeRemoteCard({ firstName: 'Anna', photo: 'https://example.org/x.jpg' })).toEqual({ firstName: 'Anna' });
    expect(sanitizeLimit('2030-01-01T00:00:00.000Z', ['photo', 'x'])?.keep).toEqual(['photo']);
  });

  it('steht in der Beschreibung', () => {
    expect(describeShare(['firstName', 'lastName', 'phoneMobile', 'photo'])).toBe('Nur Name und Telefon mit Bild');
    expect(describeShare(['photo'])).toBe('Nur dein Bild');
  });

  it('passt mit einer reich gefüllten Karte in ein Fach beim Dienst', async () => {
    const fields: Record<string, string> = { photo: `data:image/jpeg;base64,${'A'.repeat(MAX_PHOTO_CHARS - 23)}` };
    for (const field of ADDRESS_CARD_FIELDS) fields[field] = 'ä'.repeat(100);
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const signed = { c: { t: 'karte', n: 1, fields }, k: 'k'.repeat(130), s: 's'.repeat(100) };
    expect((await sealBox(key, signed)).length).toBeLessThanOrEqual(32 * 1024);
  });
});

describe('Bild an anderen Stellen', () => {
  const contact = {
    id: 'A', kind: 'linked', peerPubKey: 'k', allowedFields: [], storeRemoteCard: true,
    remoteCard: { firstName: 'Anna', photo: PHOTO },
  } as unknown as Connection;

  it('stört weder Suche noch Tabelle', () => {
    expect(searchContacts([contact], {}, 'jpeg')).toHaveLength(0);
    expect(exportCsv([contact], {}, false)).not.toContain('base64');
  });

  it('geht in die Kontaktdatei, mit höchstens 75 Zeichen je Zeile', () => {
    const vcard = toVCard({ firstName: 'Anna', photo: PHOTO });
    expect(vcard.replace(/\r\n /g, '')).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${PHOTO.split(',')[1]}`);
    expect(Math.max(...vcard.split('\r\n').map((line) => line.length))).toBeLessThanOrEqual(75);
    expect(parseVCards(vcard)[0].card.firstName).toBe('Anna');
  });

  it('ein Foto, das auf „=“ endet, verschluckt beim Einlesen keinen Kontakt', () => {
    const one = (name: string) =>
      `BEGIN:VCARD\r\nVERSION:3.0\r\nN:${name};;;;\r\nPHOTO;ENCODING=b;TYPE=JPEG:AAAA\r\n BBB=\r\nEND:VCARD\r\n`;
    expect(parseVCards(one('Eins') + one('Zwei')).map((entry) => entry.card.lastName)).toEqual(['Eins', 'Zwei']);
    const old = 'BEGIN:VCARD\nVERSION:2.1\nN;ENCODING=QUOTED-PRINTABLE:M=C3=BC=\nller;Ida\nTEL;CELL:0170\nEND:VCARD\n';
    expect(parseVCards(old)[0].card).toEqual({ lastName: 'Müller', firstName: 'Ida', phoneMobile: '0170' });
  });

  it('bleibt beim Bearbeiten eines Eintrags von Hand erhalten', () => {
    const records = { a: { sourceId: 'link', externalId: 'a', importedAt: '2026-01-01', card: { firstName: 'Anna', photo: PHOTO } } };
    expect(mergeRecords(records, undefined).photo).toBe(PHOTO);
    expect(manualOverrides({ firstName: 'Anne', photo: PHOTO }, records, undefined)).toEqual({ firstName: 'Anne' });
    const manual = { m: { sourceId: MANUAL_SOURCE_ID, externalId: 'm', importedAt: '2026-01-01', card: { photo: PHOTO } } };
    expect(manualOverrides({ photo: PHOTO }, manual, undefined)).toEqual({ photo: PHOTO });
  });
});

describe('Bild im Adressbuch', () => {
  let store: AutomergeStore;
  beforeEach(async () => {
    localStorage.clear();
    store = new AutomergeStore();
    await store.addConnection('A', 'keyA', ['firstName']);
    await store.addConnection('B', 'keyB', []);
    await store.createContact({ firstName: 'Lokal' });
  });

  it('wird gesetzt und entfernt, der Stand gilt danach als neuer', async () => {
    const before = store.getDoc().myCard.updatedAt;
    await store.setMyPhoto(PHOTO);
    expect(store.getDoc().myCard.photo).toBe(PHOTO);
    expect(store.getDoc().myCard.updatedAt > before).toBe(true);
    await store.updateMyCard({ firstName: 'Max' });
    expect(store.getDoc().myCard.photo).toBe(PHOTO);
    await store.setMyPhoto('https://example.org/x.jpg');
    expect(store.getDoc().myCard.photo).toBe(PHOTO);
    await store.setMyPhoto('');
    expect(store.getDoc().myCard.photo).toBeUndefined();
    expect(needsMigration(store.getDoc())).toBe(false);
  });

  it('„Allen zeigen“ lässt widerrufene Freigaben und eigene Einträge aus', async () => {
    expect(await store.sharePhotoWithAll()).toBe(1);
    expect(await store.sharePhotoWithAll()).toBe(0);
    expect(store.getDoc().connections.A.allowedFields).toEqual(['firstName', 'photo']);
    expect(store.getDoc().connections.A.shareAt).toBeTruthy();
    expect(store.getDoc().connections.B.allowedFields).toEqual([]);
  });

  it('der Verlauf nennt die Änderung, speichert das Bild aber nicht', async () => {
    await store.applyRemoteCard('A', { firstName: 'Anna' });
    await store.applyRemoteCard('A', { firstName: 'Anna', photo: PHOTO });
    await store.applyRemoteCard('A', { firstName: 'Anna', photo: OTHER });
    await store.applyRemoteCard('A', { firstName: 'Anna' });
    const activity = store.getDoc().activity!;
    expect(activity.map((entry) => describeChange(entry, 'Anna').sentence)).toEqual([
      'Anna hat das Bild ergänzt', 'Anna hat das Bild geändert', 'Anna teilt das Bild nicht mehr mit dir',
    ]);
    expect(JSON.stringify(activity)).not.toContain('base64');
  });
});
