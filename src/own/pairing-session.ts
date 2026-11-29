/**
 * Koppeln eines weiteren eigenen Geräts: Ablauf über eine direkte Verbindung.
 * Die Kryptografie und ihre Begründung stehen in ./pairing.
 *
 * `giver` ist das vorhandene Gerät, `joiner` das neue.
 */

import type { P2PMessage } from '../types';
import { splitText, TextAssembler } from '../trust/chunks';
import {
  createPairingKeys,
  createPairingNonce,
  openPairing,
  pairingCommit,
  pairingNumber,
  sealPairing,
  type PairingKeys,
  type PairingPayload,
} from './pairing';

export type PairingRole = 'giver' | 'joiner';

export interface PairingHooks {
  send(message: P2PMessage): void;
  /** Beide Geräte kennen die Prüfzahl; der Mensch vergleicht sie */
  onNumber(number: string): void;
  /** Neues Gerät: Schlüssel und Adressbuch sind angekommen und geprüft */
  onReceived(payload: PairingPayload): Promise<void>;
  /** Vorhandenes Gerät: Das neue Gerät hat alles übernommen */
  onDone(): void;
  onFailed(): void;
}

/** Obergrenze für die verschlüsselte Übergabe (Zeichen) */
const MAX_PAIR_CHARS = 80_000_000;

function isKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 40 && value.length <= 200;
}

export class PairingSession {
  private keys: PairingKeys | null = null;
  private nonce = '';
  private commit = '';
  private peerKey = '';
  private number = '';
  private sent = false;
  private finished = false;
  private incoming = new TextAssembler(MAX_PAIR_CHARS);

  constructor(
    private role: PairingRole,
    private hooks: PairingHooks
  ) {}

  /** Die Verbindung steht. Das vorhandene Gerät beginnt. */
  async start(): Promise<void> {
    this.keys = await createPairingKeys();
    if (this.role !== 'giver') return;
    this.nonce = createPairingNonce();
    this.hooks.send({ type: 'PAIR_COMMIT', commit: await pairingCommit(this.keys.publicKey, this.nonce) });
  }

  getNumber(): string {
    return this.number;
  }

  private fail(): void {
    if (this.finished) return;
    this.finished = true;
    this.hooks.onFailed();
  }

  async handle(message: P2PMessage): Promise<void> {
    if (this.finished || !this.keys) return;
    switch (message.type) {
      case 'PAIR_COMMIT':
        // Nur das neue Gerät, und nur einmal
        if (this.role !== 'joiner' || this.commit) return;
        if (typeof message.commit !== 'string' || message.commit.length < 20 || message.commit.length > 100) return this.fail();
        this.commit = message.commit;
        this.hooks.send({ type: 'PAIR_KEY', key: this.keys.publicKey });
        return;

      case 'PAIR_KEY':
        if (this.role !== 'giver' || this.peerKey) return;
        if (!isKey(message.key)) return this.fail();
        this.peerKey = message.key;
        this.hooks.send({ type: 'PAIR_REVEAL', key: this.keys.publicKey, nonce: this.nonce });
        this.number = await pairingNumber(this.keys.publicKey, this.peerKey, this.nonce);
        this.hooks.onNumber(this.number);
        return;

      case 'PAIR_REVEAL':
        if (this.role !== 'joiner' || !this.commit || this.peerKey) return;
        if (!isKey(message.key) || typeof message.nonce !== 'string' || message.nonce.length > 100) return this.fail();
        // Passt der aufgedeckte Schlüssel nicht zur Festlegung, wurde er ausgetauscht
        if ((await pairingCommit(message.key, message.nonce)) !== this.commit) return this.fail();
        this.peerKey = message.key;
        this.number = await pairingNumber(this.peerKey, this.keys.publicKey, message.nonce);
        this.hooks.onNumber(this.number);
        return;

      case 'PAIR_DATA': {
        if (this.role !== 'joiner' || !this.number) return;
        const text = this.incoming.add('pair', message.seq, message.total, message.data);
        if (text === null) return;
        const payload = await openPairing(this.keys, this.peerKey, text);
        if (!payload) return this.fail();
        this.finished = true;
        await this.hooks.onReceived(payload);
        this.hooks.send({ type: 'PAIR_DONE' });
        return;
      }

      case 'PAIR_DONE':
        if (this.role !== 'giver' || !this.sent) return;
        this.finished = true;
        this.hooks.onDone();
        return;

      default:
        return;
    }
  }

  /**
   * Vorhandenes Gerät: Der Mensch hat bestätigt, dass beide Geräte dieselbe
   * Prüfzahl zeigen. Erst jetzt gehen Schlüssel und Adressbuch hinüber.
   */
  async confirm(payload: PairingPayload): Promise<boolean> {
    if (this.role !== 'giver' || !this.keys || !this.number || this.sent || this.finished) return false;
    this.sent = true;
    const sealed = await sealPairing(this.keys, this.peerKey, payload);
    const parts = splitText(sealed);
    parts.forEach((data, seq) => this.hooks.send({ type: 'PAIR_DATA', seq, total: parts.length, data }));
    return true;
  }
}
