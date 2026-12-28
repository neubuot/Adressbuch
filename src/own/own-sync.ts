/**
 * Abgleich mit einem anderen eigenen Gerät über eine direkte Verbindung.
 *
 * Beide Geräte führen dasselbe Adressbuch (ein Automerge-Dokument). Nach der
 * Begrüßung tauschen sie aus, was dem jeweils anderen fehlt, und führen
 * beide Stände zusammen. Danach geht jede weitere Änderung sofort hinüber.
 *
 * Abgeglichen wird nur, wenn beide Geräte dasselbe Adressbuch und dieselbe
 * Version des Datenformats haben. Sonst passiert nichts, damit kein Gerät
 * das andere beschädigt.
 */

import * as Automerge from '@automerge/automerge';
import { store } from '../store/automerge-store';
import { SCHEMA_VERSION, type P2PMessage } from '../types';
import { splitText, TextAssembler } from '../trust/chunks';
import { arrayBufferToBase64, base64ToArrayBuffer } from '../utils/crypto';

/**
 * `synced`: beide Geräte sind auf demselben Stand.
 * `different`: Das andere Gerät führt ein anderes Adressbuch.
 * `version`: Die Geräte nutzen verschiedene Versionen des Datenformats.
 */
export type OwnSyncState = 'connecting' | 'synced' | 'different' | 'version';

const MAX_SYNC_CHARS = 60_000_000;

function toBase64(bytes: Uint8Array): string {
  return arrayBufferToBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

export class OwnSync {
  private syncState = Automerge.initSyncState();
  private incoming = new TextAssembler(MAX_SYNC_CHARS);
  private unsubscribe: (() => void) | null = null;
  private state: OwnSyncState = 'connecting';
  private accepted = false;
  private stopped = false;
  /** Solange eine Nachricht eingearbeitet wird, sendet nur deren Abschluss */
  private receiving = false;

  constructor(
    private send: (message: P2PMessage) => void,
    private onState: (state: OwnSyncState) => void
  ) {}

  /** Nennt dem anderen Gerät, welches Adressbuch dieses Gerät führt */
  start(): void {
    this.send({ type: 'OWN_STATE', cardId: store.getDoc().myCard.id, schemaVersion: SCHEMA_VERSION });
  }

  getState(): OwnSyncState {
    return this.state;
  }

  private setState(state: OwnSyncState): void {
    if (this.state === state) return;
    this.state = state;
    this.onState(state);
  }

  async handle(message: P2PMessage): Promise<void> {
    if (this.stopped) return;
    if (message.type === 'OWN_STATE') {
      if (this.accepted) return;
      if (message.schemaVersion !== SCHEMA_VERSION) {
        this.setState('version');
        return;
      }
      if (typeof message.cardId !== 'string' || message.cardId !== store.getDoc().myCard.id) {
        this.setState('different');
        return;
      }
      this.accepted = true;
      this.unsubscribe = store.onChange(() => this.pump());
      this.pump();
      return;
    }
    if (message.type !== 'OWN_SYNC' || !this.accepted) return;
    const text = this.incoming.add('own', message.seq, message.total, message.data);
    if (text === null) return;
    this.receiving = true;
    try {
      this.syncState = await store.ownSyncIn(this.syncState, new Uint8Array(base64ToArrayBuffer(text)));
    } finally {
      this.receiving = false;
    }
    this.pump();
  }

  /** Sendet, was dem anderen Gerät noch fehlt */
  private pump(): void {
    if (this.stopped || !this.accepted || this.receiving) return;
    const [next, message] = store.ownSyncOut(this.syncState);
    this.syncState = next;
    // Beide Stände können schon gleich sein, obwohl noch eine Nachricht hinausgeht.
    // Auf sie kommt keine Antwort mehr, also hier entscheiden und nicht erst danach.
    const theirs = this.syncState.theirHeads;
    const mine = Automerge.getHeads(store.getDoc() as Automerge.Doc<unknown>);
    const equal = !!theirs && theirs.length === mine.length && theirs.every((head) => mine.includes(head));
    if (equal) this.setState('synced');
    else if (message) this.setState('connecting');
    if (!message) return;
    const parts = splitText(toBase64(message));
    parts.forEach((data, seq) => this.send({ type: 'OWN_SYNC', seq, total: parts.length, data }));
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
