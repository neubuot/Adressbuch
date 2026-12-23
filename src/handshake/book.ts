/**
 * Handschläge im Adressbuch: vorschlagen, zusagen, ablehnen, zurückziehen und
 * was zwischen den beiden Geräten hin und her geht.
 *
 * Jede Seite sagt der anderen bei jedem Abgleich alles, was diese noch nicht
 * bestätigt hat. Doppeltes schadet nicht. So kommt jeder Schritt an, egal ob
 * über die direkte Verbindung oder über ein Fach beim Dienst.
 */

import { store } from '../store/automerge-store';
import { createUuid } from '../store/migrate';
import type { AppState, Connection, Handshake } from '../types';
import { displayNameOfCard, contactName } from '../model/contact';
import type { KeyPair } from '../utils/crypto';
import {
  RECEIPT_TYPE,
  FORMAT_VERSION,
  buildTerms,
  isId,
  isPicture,
  parseTerms,
  pictureHash,
  signAccept,
  signOffer,
  verifyAccept,
  verifyOffer,
  type Accept,
  type Proof,
  type Receipt,
  type Terms,
} from './format';

/** Mehr als so viele würden Sicherung und Tresor sprengen */
export const MAX_HANDSHAKES = 150;
/** Offene Vorschläge je Kontakt und Richtung */
export const MAX_OPEN = 10;
/** Umfang einer Sendung in Zeichen, passt verschlüsselt in ein Fach */
const MAX_ITEMS_CHARS = 20_000;
/** So lange wird eine Bestätigung wiederholt */
const REPEAT_MS = 60 * 24 * 60 * 60 * 1000;

export type HandshakeState = 'open' | 'agreed' | 'declined' | 'withdrawn';

export function stateOf(handshake: Handshake): HandshakeState {
  if (handshake.accept) return 'agreed';
  if (handshake.withdrawnAt) return 'withdrawn';
  return handshake.declinedAt ? 'declined' : 'open';
}

export type HandshakeItem =
  | { k: 'offer'; id: string; terms: string; sig: string }
  | { k: 'accept'; id: string; accept: Accept }
  | { k: 'decline'; id: string }
  | { k: 'withdraw'; id: string }
  /** „Weiß ich“, bei einer Zusage samt der Zusage, die gilt */
  | { k: 'ok'; id: string; accept?: Accept };

const plainAccept = ({ at, sig }: Accept): Accept => ({ at, sig });

/** Die Abmachung zur Anzeige. Gespeichert wird nur, was sich lesen lässt. */
export function termsOf(handshake: Handshake): Terms {
  return JSON.parse(handshake.terms) as Terms;
}

/** Name der anderen Person: der aus dem Adressbuch, sonst der aus der Abmachung */
export function otherName(handshake: Handshake, connections: AppState['connections']): string {
  const connection = connections[handshake.connectionId];
  if (connection) return contactName(connection);
  const terms = termsOf(handshake);
  return handshake.mine ? terms.to.name : terms.from.name;
}

export function listHandshakes(doc: AppState, connectionId?: string): Handshake[] {
  return Object.values(doc.handshakes ?? {})
    .filter((handshake) => !connectionId || handshake.connectionId === connectionId)
    .sort((a, b) => b.changedAt.localeCompare(a.changedAt));
}

/** Vorschläge anderer, die auf mich warten */
export function waitingForMe(doc: AppState): Handshake[] {
  return listHandshakes(doc).filter((handshake) => !handshake.mine && stateOf(handshake) === 'open');
}

/** true, solange das Foto noch nicht angekommen ist */
export function photoMissing(handshake: Handshake): boolean {
  return !handshake.photo && !!termsOf(handshake).photo;
}

/**
 * Löschen geht erst, wenn die andere Seite Bescheid weiß. Sonst käme der
 * Vorschlag wieder, oder sie wartete vergeblich. Gibt es den Kontakt nicht mehr
 * oder meldet er sich lange nicht, soll der Eintrag aber nicht ewig festhängen.
 */
export function canDelete(handshake: Handshake, connections: AppState['connections'], now = Date.now()): boolean {
  const state = stateOf(handshake);
  if (state === 'open') return false;
  if (handshake.settled || (handshake.mine && state !== 'withdrawn')) return true;
  return !connections[handshake.connectionId] || now - Date.parse(handshake.changedAt) > REPEAT_MS;
}

export function receiptOf(handshake: Handshake): Receipt | null {
  if (!handshake.accept) return null;
  return {
    type: RECEIPT_TYPE,
    v: FORMAT_VERSION,
    terms: handshake.terms,
    offer: handshake.offer,
    accept: plainAccept(handshake.accept),
    ...(handshake.photo ? { photo: handshake.photo } : {}),
    ...(handshake.proof ? { proof: JSON.parse(JSON.stringify(handshake.proof)) as Proof } : {}),
  };
}

function find(id: string): Handshake | undefined {
  return store.getDoc().handshakes?.[id];
}

async function edit(id: string, message: string, change: (handshake: Handshake) => void): Promise<void> {
  if (!find(id)) return;
  await store.change(message, (doc) => {
    const handshake = doc.handshakes?.[id];
    if (!handshake) return;
    change(handshake);
    handshake.changedAt = new Date().toISOString();
  });
}

async function add(handshake: Handshake): Promise<void> {
  await store.change(`Handschlag ${handshake.id} angelegt`, (doc) => {
    if (!doc.handshakes) doc.handshakes = {};
    if (!doc.handshakes[handshake.id]) doc.handshakes[handshake.id] = handshake;
  });
}

function countOpen(connectionId: string, mine: boolean): number {
  return listHandshakes(store.getDoc(), connectionId).filter((item) => item.mine === mine && stateOf(item) === 'open').length;
}

export type ProposeResult = { id: string } | { problem: 'contact' | 'full' | 'open' | 'text' | 'photo' };

export async function propose(keys: KeyPair, connectionId: string, text: string, photo?: string): Promise<ProposeResult> {
  const doc = store.getDoc();
  const connection = doc.connections[connectionId];
  if (!connection || connection.kind === 'local' || !connection.peerPubKey) return { problem: 'contact' };
  if (Object.keys(doc.handshakes ?? {}).length >= MAX_HANDSHAKES) return { problem: 'full' };
  if (countOpen(connectionId, true) >= MAX_OPEN) return { problem: 'open' };
  if (photo !== undefined && !isPicture(photo)) return { problem: 'photo' };

  const terms = buildTerms({
    id: createUuid(),
    text,
    from: { key: keys.publicKey, name: displayNameOfCard(doc.myCard) },
    // Der Name, den die Person selbst nennt, nicht meine Bezeichnung („Mama“)
    to: { key: connection.peerPubKey, name: ownNameOf(connection) },
    ...(photo ? { photo: await pictureHash(photo) } : {}),
  });
  const parsed = parseTerms(terms);
  if (!parsed) return { problem: 'text' };
  await add({
    id: parsed.id,
    connectionId,
    mine: true,
    terms,
    offer: await signOffer(keys.privateKey, terms),
    changedAt: parsed.at,
    ...(photo ? { photo } : {}),
  });
  return { id: parsed.id };
}

function ownNameOf(connection: Connection): string {
  return (connection.remoteCard && displayNameOfCard(connection.remoteCard)) || connection.knownName || 'Kontakt ohne Namen';
}

/** Sagt einen Vorschlag zu. Gibt false zurück, wenn das (nicht mehr) geht. */
export async function agree(keys: KeyPair, id: string): Promise<boolean> {
  const handshake = find(id);
  if (!handshake || handshake.mine || stateOf(handshake) !== 'open' || photoMissing(handshake)) return false;
  if (termsOf(handshake).to.key !== keys.publicKey) return false;
  const accept = await signAccept(keys.privateKey, handshake.terms);
  await edit(id, `Handschlag ${id} zugesagt`, (item) => {
    if (!item.accept && !item.withdrawnAt) item.accept = accept;
  });
  return !!find(id)?.accept;
}

export async function decline(id: string): Promise<void> {
  const handshake = find(id);
  if (!handshake || handshake.mine || stateOf(handshake) !== 'open') return;
  await edit(id, `Handschlag ${id} abgelehnt`, (item) => {
    item.declinedAt = new Date().toISOString();
  });
}

export async function withdraw(id: string): Promise<void> {
  const handshake = find(id);
  if (!handshake || !handshake.mine || stateOf(handshake) !== 'open') return;
  await edit(id, `Handschlag ${id} zurückgezogen`, (item) => {
    item.withdrawnAt = new Date().toISOString();
  });
}

export async function removeHandshake(id: string): Promise<void> {
  const handshake = find(id);
  if (!handshake || !canDelete(handshake, store.getDoc().connections)) return;
  await store.change(`Handschlag ${id} gelöscht`, (doc) => {
    if (doc.handshakes?.[id]) delete doc.handshakes[id];
  });
}

export async function setProof(id: string, proof: Proof): Promise<void> {
  if (!find(id)?.accept || find(id)?.proof) return;
  await store.change(`Nachweis zu Handschlag ${id}`, (doc) => {
    const handshake = doc.handshakes?.[id];
    if (handshake && !handshake.proof) handshake.proof = proof;
  });
}

// --- Austausch mit dem anderen Gerät ---

/** Was die andere Seite noch erfahren muss */
export function outbox(doc: AppState, connectionId: string, now = Date.now()): HandshakeItem[] {
  const items: HandshakeItem[] = [];
  let size = 0;
  const all = listHandshakes(doc, connectionId).flatMap((handshake) => itemFor(handshake, now) ?? []);
  // Bestätigungen zuletzt, sie dürfen nichts Wichtigeres verdrängen
  for (const item of [...all.filter(({ k }) => k !== 'ok'), ...all.filter(({ k }) => k === 'ok')]) {
    size += JSON.stringify(item).length;
    // Was nicht mehr passt, folgt, sobald anderes bestätigt ist
    if (size > MAX_ITEMS_CHARS) break;
    items.push(item);
  }
  return items;
}

function itemFor(handshake: Handshake, now: number): HandshakeItem | null {
  const { id } = handshake;
  const recent = now - Date.parse(handshake.changedAt) < REPEAT_MS;
  const accept = handshake.accept ? plainAccept(handshake.accept) : undefined;
  const state = stateOf(handshake);
  if (handshake.mine) {
    if (state === 'open') return { k: 'offer', id, terms: handshake.terms, sig: handshake.offer };
    if (state === 'withdrawn') return handshake.settled ? null : { k: 'withdraw', id };
    return recent ? { k: 'ok', id, ...(accept ? { accept } : {}) } : null;
  }
  if (state === 'withdrawn') return recent ? { k: 'ok', id } : null;
  if (handshake.settled) return null;
  if (accept) return { k: 'accept', id, accept };
  return state === 'declined' ? { k: 'decline', id } : null;
}

/** Meine offenen Vorschläge an diesen Kontakt, zu denen ein Foto gehört */
export function openPhotos(doc: AppState, connectionId: string): Array<{ id: string; photo: string }> {
  return listHandshakes(doc, connectionId).flatMap((item) =>
    item.mine && item.photo && stateOf(item) === 'open' ? [{ id: item.id, photo: item.photo }] : []
  );
}

/** Übernimmt, was von einem Kontakt kam. Geprüft wird jede Unterschrift. */
export async function applyItems(ownKey: string, connectionId: string, items: unknown): Promise<void> {
  if (!Array.isArray(items)) return;
  for (const item of items.slice(0, 200) as HandshakeItem[]) {
    if (!item || typeof item !== 'object' || !isId(item.id)) continue;
    const known = find(item.id);
    if (item.k === 'offer') {
      if (!known) await receiveOffer(ownKey, connectionId, item);
      continue;
    }
    if (!known || known.connectionId !== connectionId) continue;
    const state = stateOf(known);

    if (item.k === 'accept' && known.mine && !known.accept) {
      // Gilt auch nach dem Zurückziehen: Die Zusage kam, bevor die andere Seite davon wusste
      if (!(await verifyAccept(termsOf(known), known.terms, item.accept))) continue;
      const accept = plainAccept(item.accept);
      await edit(item.id, `Zusage zu Handschlag ${item.id}`, (handshake) => {
        if (!handshake.accept) handshake.accept = accept;
      });
    } else if (item.k === 'decline' && known.mine && (state === 'open' || (state === 'withdrawn' && !known.settled))) {
      await edit(item.id, `Handschlag ${item.id} wurde abgelehnt`, (handshake) => {
        if (state === 'open') handshake.declinedAt = new Date().toISOString();
        else handshake.settled = true;
      });
    } else if (item.k === 'withdraw' && !known.mine && (state === 'open' || state === 'declined')) {
      await edit(item.id, `Handschlag ${item.id} wurde zurückgezogen`, (handshake) => {
        handshake.withdrawnAt = new Date().toISOString();
        handshake.settled = true;
      });
    } else if (item.k === 'ok' && !known.settled) {
      const answered = known.mine ? state === 'withdrawn' : state === 'agreed' || state === 'declined';
      if (!answered) continue;
      // Haben zwei eigene Geräte zugesagt, gilt die Zusage, die zuerst ankam
      const other =
        !known.mine && known.accept && item.accept && item.accept.sig !== known.accept.sig &&
        (await verifyAccept(termsOf(known), known.terms, item.accept))
          ? plainAccept(item.accept)
          : null;
      await edit(item.id, `Handschlag ${item.id} ist auf beiden Seiten bekannt`, (handshake) => {
        handshake.settled = true;
        if (!other) return;
        handshake.accept = other;
        // Ein Nachweis zur anderen Zusage passt nicht mehr zum Beleg
        if (handshake.proof) delete handshake.proof;
      });
    }
  }
}

async function receiveOffer(ownKey: string, connectionId: string, item: { terms: unknown; sig: unknown; id: string }): Promise<void> {
  const connection = store.getDoc().connections[connectionId];
  const terms = parseTerms(item.terms);
  if (!connection || connection.kind === 'local' || !terms || terms.id !== item.id) return;
  if (terms.from.key !== connection.peerPubKey || terms.to.key !== ownKey) return;
  if (countOpen(connectionId, false) >= MAX_OPEN) return;
  if (Object.keys(store.getDoc().handshakes ?? {}).length >= MAX_HANDSHAKES) return;
  const source = item.terms as string;
  if (!(await verifyOffer(terms, source, item.sig))) return;
  await add({
    id: terms.id,
    connectionId,
    mine: false,
    terms: source,
    offer: item.sig as string,
    changedAt: new Date().toISOString(),
  });
}

/** Übernimmt das Foto zu einem Vorschlag, wenn es zur Prüfsumme passt */
export async function applyPhoto(connectionId: string, id: unknown, photo: unknown): Promise<boolean> {
  if (!isId(id) || !isPicture(photo)) return false;
  const handshake = find(id);
  if (!handshake || handshake.connectionId !== connectionId || !photoMissing(handshake)) return false;
  if ((await pictureHash(photo)) !== termsOf(handshake).photo) return false;
  await store.change(`Foto zu Handschlag ${id}`, (doc) => {
    const item = doc.handshakes?.[id];
    if (item && !item.photo) item.photo = photo;
  });
  return true;
}
