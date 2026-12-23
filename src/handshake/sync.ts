/**
 * Handschläge: Austausch über Fächer beim Dienst und Abholen der Nachweise.
 *
 * Je Kontakt und Richtung gibt es ein eigenes Fach mit allem, was die andere
 * Seite noch erfahren muss, dazu Fächer für die Fotos offener Vorschläge.
 * Alles ist wie beim Postfach für den Kontakt verschlüsselt.
 *
 * Haben beide zugesagt, geht die Prüfsumme des Belegs an den Dienst. Er
 * sammelt sie und verankert einmal am Tag eine gemeinsame Prüfsumme in der
 * Doichain. Zurück kommt der Rechenweg dorthin, den die App nachrechnet.
 */

import { store, type RemovedContact } from '../store/automerge-store';
import type { Connection, Handshake } from '../types';
import type { KeyPair } from '../utils/crypto';
import { stableHash } from '../utils/hash';
import { deriveChannels, importBoxPrivateKey, openBox, sealBox, type BoxChannel, type BoxChannels } from '../box/seal';
import { isMailboxEnabled } from '../box/mailbox';
import type { BoxRequest } from '../pub/sealed';
import { applyItems, applyPhoto, listHandshakes, openPhotos, outbox, photoMissing, setProof, stateOf } from './book';
import { checkProof, receiptHash } from './format';

export const HANDSHAKE_STATE_KEY = 'adressbuch.handschlag';
const SYNC_DELAY_MS = 1500;
const PULL_INTERVAL_MS = 5 * 60 * 1000;
/** Fächer verfallen beim Dienst nach 180 Tagen ohne Überschreiben */
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
/** So oft wird nach fertigen Nachweisen gefragt */
const ASK_INTERVAL_MS = 30 * 60 * 1000;
const MAX_ASK = 100;
/** Ein Foto passt verschlüsselt nicht in ein Fach und wird geteilt */
const PART_CHARS = 20_500;
const PARTS = 2;

interface SlotState {
  /** Vergleichswert des zuletzt abgelegten Stands */
  out?: string;
  /** Stand meines Fachs beim Dienst; ändert er sich, hat ein anderes eigenes Gerät geschrieben */
  outV?: string;
  n?: number;
  at?: number;
  inV?: string;
  inN?: number;
}

interface SyncState {
  slots: Record<string, SlotState>;
  /** Abgelegte Fotos: Handschlag → Kontakt und Zeit */
  photos: Record<string, { to: string; at: number }>;
  /** Fächer entfernter Kontakte, die noch zu leeren sind: Kontakt → Schlüssel */
  clear: Record<string, string>;
}

/** Was der Dienst zu eingereichten Prüfsummen antwortet */
export interface AnchorAnswer {
  active?: boolean;
  proofs?: Record<string, unknown>;
}
export type AnchorRequest = (hashes: string[]) => Promise<AnchorAnswer>;

export function createAnchorRequest(url: string, request: typeof fetch = (...args) => fetch(...args)): AnchorRequest {
  return async (hashes) => {
    const response = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes }),
    });
    if (!response.ok) throw new Error(`Der Dienst antwortet mit ${response.status}`);
    return (await response.json()) as AnchorAnswer;
  };
}

function readState(): SyncState {
  try {
    const parsed = JSON.parse(localStorage.getItem(HANDSHAKE_STATE_KEY) || '{}') as Partial<SyncState>;
    return { slots: parsed.slots ?? {}, photos: parsed.photos ?? {}, clear: parsed.clear ?? {} };
  } catch {
    return { slots: {}, photos: {}, clear: {} };
  }
}

/** Ob der Dienst Nachweise schreibt; null, solange er das nicht gesagt hat */
let proofService: boolean | null = null;
const proofListeners = new Set<() => void>();

export function getProofService(): boolean | null {
  return proofService;
}

/** Meldet, wenn sich die Auskunft des Dienstes ändert */
export function onProofService(listener: () => void): () => void {
  proofListeners.add(listener);
  return () => void proofListeners.delete(listener);
}

function setProofService(active: boolean): void {
  if (proofService === active) return;
  proofService = active;
  proofListeners.forEach((listener) => listener());
}

export class HandshakeSync {
  private state = readState();
  private privateKey: Promise<CryptoKey> | null = null;
  private channels = new Map<string, Promise<BoxChannels>>();
  private queue: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;
  private stopped = true;
  private asked = new Set<string>();
  private askedAt = 0;
  private seen: unknown = null;
  private readonly onWake = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void this.sync();
  };

  constructor(private keys: KeyPair, private box: BoxRequest, private anchor: AnchorRequest) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const stopChanges = store.onChange((doc) => {
      // Nur wenn sich an den Handschlägen etwas getan hat
      if (doc.handshakes === this.seen) return;
      this.seen = doc.handshakes;
      this.schedule();
    });
    const stopRemovals = store.onRemove((removed) => this.discard(removed));
    this.unsubscribe = () => {
      stopChanges();
      stopRemovals();
    };
    this.interval = setInterval(() => void this.sync(), PULL_INTERVAL_MS);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onWake);
      document.addEventListener('visibilitychange', this.onWake);
    }
    void this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.interval !== null) clearInterval(this.interval);
    this.timer = null;
    this.interval = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onWake);
      document.removeEventListener('visibilitychange', this.onWake);
    }
  }

  sync(): Promise<void> {
    const run = async (task: () => Promise<void>, what: string) => {
      try {
        await task();
      } catch (error) {
        console.warn(`Handschlag: ${what} gerade nicht möglich`, error);
      }
    };
    this.queue = this.queue.then(async () => {
      if (isMailboxEnabled()) {
        await run(async () => {
          await this.pull();
          await this.push();
        }, 'Austausch über den Dienst');
      }
      await run(() => this.collectProofs(), 'Nachweise abholen');
    });
    return this.queue;
  }

  private schedule(): void {
    if (this.stopped || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, SYNC_DELAY_MS);
  }

  private save(): void {
    try {
      localStorage.setItem(HANDSHAKE_STATE_KEY, JSON.stringify(this.state));
    } catch {
      // Ohne Speicher wird beim nächsten Start noch einmal abgelegt und abgeholt
    }
  }

  private linked(): Connection[] {
    return Object.values(store.getDoc().connections).filter((item) => item.kind !== 'local' && !!item.peerPubKey);
  }

  private channel(peerPubKey: string, purpose = 'handschlag'): Promise<BoxChannels> {
    const key = `${peerPubKey}|${purpose}`;
    let channels = this.channels.get(key);
    if (!channels) {
      if (!this.privateKey) this.privateKey = importBoxPrivateKey(this.keys.privateKey);
      channels = this.privateKey.then((own) => deriveChannels(own, this.keys.publicKey, peerPubKey, purpose));
      this.channels.set(key, channels);
      // Ein unbrauchbarer Schlüssel eines Kontakts hält die anderen nicht auf
      channels.catch(() => this.channels.delete(key));
    }
    return channels;
  }

  private async usable(): Promise<Array<{ connection: Connection; channels: BoxChannels }>> {
    const result: Array<{ connection: Connection; channels: BoxChannels }> = [];
    for (const connection of this.linked()) {
      try {
        result.push({ connection, channels: await this.channel(connection.peerPubKey) });
      } catch (error) {
        console.warn('Handschlag: Schlüssel für einen Kontakt ließ sich nicht berechnen', error);
      }
    }
    return result;
  }

  private photoChannels(peerPubKey: string, id: string): Promise<BoxChannels[]> {
    return Promise.all(Array.from({ length: PARTS }, (_, part) => this.channel(peerPubKey, `handschlag-foto|${id}|${part}`)));
  }

  // --- Ablegen ---

  private discard(removed: RemovedContact[]): void {
    for (const { id, peerPubKey } of removed) {
      if (this.state.slots[id]?.out || Object.values(this.state.photos).some((photo) => photo.to === id)) {
        this.state.clear[id] = peerPubKey;
      } else {
        delete this.state.slots[id];
      }
    }
    this.save();
    this.schedule();
  }

  async push(now = Date.now()): Promise<void> {
    await this.clearRemoved(now);
    const doc = store.getDoc();
    for (const { connection, channels } of await this.usable()) {
      const slot = this.state.slots[connection.id] ?? {};
      const items = outbox(doc, connection.id, now);
      const hash = stableHash(items);
      const stale = items.length > 0 && now - (slot.at ?? 0) >= REFRESH_MS;
      // Solange nie etwas da war, bleibt auch das Fach ungenutzt
      if (stale || (slot.out !== hash && (items.length > 0 || slot.out))) {
        // Erst die Fotos, dann die Vorschläge, die auf sie verweisen
        for (const { id, photo } of openPhotos(doc, connection.id)) await this.pushPhoto(connection, id, photo, now);
        await this.write(connection.id, channels.outbound, items, hash, now);
      }
    }
    await this.freePhotos();
  }

  private async write(id: string, target: BoxChannel, items: unknown[], hash: string, now: number): Promise<boolean> {
    const slot = this.state.slots[id] ?? {};
    const n = Math.max(now, (slot.n ?? 0) + 1);
    const data = await sealBox(target.key, { t: 'handschlag', n, items });
    const v = (await this.box({ put: { [target.slot]: data } })).put[target.slot];
    if (!v) return false;
    this.state.slots[id] = { ...slot, out: hash, outV: v, n, at: now };
    this.save();
    return true;
  }

  private async pushPhoto(connection: Connection, id: string, photo: string, now: number): Promise<void> {
    if (now - (this.state.photos[id]?.at ?? 0) < REFRESH_MS) return;
    const targets = await this.photoChannels(connection.peerPubKey, id);
    const put: Record<string, string> = {};
    for (const [part, { outbound }] of targets.entries()) {
      put[outbound.slot] = await sealBox(outbound.key, { t: 'foto', data: photo.slice(part * PART_CHARS, (part + 1) * PART_CHARS) });
    }
    const answer = await this.box({ put });
    if (targets.some(({ outbound }) => !answer.put[outbound.slot])) throw new Error('Das Foto wurde nicht angenommen');
    this.state.photos[id] = { to: connection.id, at: now };
    this.save();
  }

  /** Überschreibt Fotos, die niemand mehr abholen muss */
  private async freePhotos(): Promise<void> {
    const doc = store.getDoc();
    for (const [id, { to }] of Object.entries(this.state.photos)) {
      const handshake = doc.handshakes?.[id];
      const connection = doc.connections[to];
      if (handshake && stateOf(handshake) === 'open') continue;
      if (connection) await this.wipePhoto(connection.peerPubKey, id);
      else if (!this.state.clear[to]) delete this.state.photos[id];
    }
    this.save();
  }

  private async wipePhoto(peerPubKey: string, id: string): Promise<void> {
    const put: Record<string, string> = {};
    for (const { outbound } of await this.photoChannels(peerPubKey, id)) put[outbound.slot] = await sealBox(outbound.key, { t: 'leer' });
    await this.box({ put });
    delete this.state.photos[id];
  }

  private async clearRemoved(now: number): Promise<void> {
    const known = new Set(this.linked().map((connection) => connection.id));
    for (const [id, pubKey] of Object.entries(this.state.clear)) {
      if (!known.has(id)) {
        for (const [photoId, { to }] of Object.entries(this.state.photos)) if (to === id) await this.wipePhoto(pubKey, photoId);
        if (this.state.slots[id]?.out) {
          const { outbound } = await this.channel(pubKey);
          if (!(await this.write(id, outbound, [], '', now))) continue;
        }
        delete this.state.slots[id];
      }
      delete this.state.clear[id];
      this.save();
    }
  }

  // --- Abholen ---

  async pull(): Promise<void> {
    const wanted = await this.usable();
    if (wanted.length === 0) return;
    const get: Record<string, string> = {};
    for (const { connection, channels } of wanted) {
      const slot = this.state.slots[connection.id];
      get[channels.inbound.slot] = slot?.inV ?? '';
      if (slot?.outV) get[channels.outbound.slot] = slot.outV;
    }
    const { got } = await this.box({ get });
    for (const { connection, channels } of wanted) {
      const mine = got[channels.outbound.slot];
      if (mine) await this.compareOwn(connection.id, channels.outbound, mine);
      const found = got[channels.inbound.slot];
      if (found) await this.accept(connection.id, channels.inbound, found);
    }
    this.save();
    await this.pullPhotos();
  }

  /** Ein anderes eigenes Gerät hat mein Fach überschrieben: Fehlt etwas, lege ich neu ab */
  private async compareOwn(id: string, channel: BoxChannel, found: { v: string; data: string }): Promise<void> {
    const content = (await openBox(channel.key, found.data)) as { t?: unknown; n?: unknown; items?: unknown } | null;
    const slot = this.state.slots[id] ?? {};
    const n = typeof content?.n === 'number' && Number.isFinite(content.n) ? content.n : 0;
    const same = content?.t === 'handschlag' && stableHash(content.items) === slot.out;
    this.state.slots[id] = { ...slot, outV: found.v, n: Math.max(slot.n ?? 0, n), ...(same ? {} : { out: 'anders' }) };
  }

  private async accept(id: string, channel: BoxChannel, found: { v: string; data: string }): Promise<void> {
    const slot = this.state.slots[id] ?? {};
    const content = (await openBox(channel.key, found.data)) as { t?: unknown; n?: unknown; items?: unknown } | null;
    this.state.slots[id] = { ...slot, inV: found.v };
    if (!content || content.t !== 'handschlag' || typeof content.n !== 'number' || !(content.n > (slot.inN ?? 0))) return;
    await applyItems(this.keys.publicKey, id, content.items);
    this.state.slots[id] = { ...slot, inV: found.v, inN: content.n };
  }

  private async pullPhotos(): Promise<void> {
    const doc = store.getDoc();
    for (const handshake of listHandshakes(doc)) {
      const connection = doc.connections[handshake.connectionId];
      if (handshake.mine || stateOf(handshake) !== 'open' || !connection || !photoMissing(handshake)) continue;
      const targets = await this.photoChannels(connection.peerPubKey, handshake.id);
      const { got } = await this.box({ get: Object.fromEntries(targets.map(({ inbound }) => [inbound.slot, ''])) });
      let photo = '';
      for (const { inbound } of targets) {
        const data = got[inbound.slot]?.data;
        const part = data ? ((await openBox(inbound.key, data)) as { t?: unknown; data?: unknown } | null) : null;
        if (part?.t === 'foto' && typeof part.data === 'string') photo += part.data;
      }
      if (photo) await applyPhoto(connection.id, handshake.id, photo);
    }
  }

  // --- Nachweise ---

  async collectProofs(now = Date.now()): Promise<void> {
    const open: Array<{ handshake: Handshake; hash: string }> = [];
    for (const handshake of listHandshakes(store.getDoc())) {
      if (!handshake.accept || handshake.proof || open.length >= MAX_ASK) continue;
      open.push({ handshake, hash: await receiptHash(handshake.terms, handshake.offer, handshake.accept) });
    }
    if (open.length === 0) return;
    if (open.every(({ hash }) => this.asked.has(hash)) && now - this.askedAt < ASK_INTERVAL_MS) return;
    const answer = await this.anchor(open.map(({ hash }) => hash));
    this.askedAt = now;
    setProofService(answer.active === true);
    for (const { handshake, hash } of open) {
      this.asked.add(hash);
      const proof = await checkProof(hash, answer.proofs?.[hash]);
      if (proof) await setProof(handshake.id, proof);
      else if (answer.proofs?.[hash]) console.warn('Handschlag: Der Nachweis des Dienstes passt nicht zum Beleg');
    }
  }
}

let current: HandshakeSync | null = null;

export function setHandshakeSync(sync: HandshakeSync | null): void {
  current?.stop();
  current = sync;
}

export function getHandshakeSync(): HandshakeSync | null {
  return current;
}
