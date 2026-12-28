/**
 * Abgleich mit genau einem verbundenen Gerät.
 *
 * Ablauf:
 *   1. HELLO  – beide Seiten nennen Schlüssel, Schemaversion und einen Einmalwert
 *   2. AUTH   – beide Seiten signieren den Einmalwert der Gegenseite und weisen
 *               damit nach, dass ihnen der genannte Schlüssel gehört
 *   3. STATE_HASH – "diesen Stand habe ich von dir"
 *   4. PATCH  – nur wenn der Stand abweicht: die freigegebenen Felder
 *   5. ACK    – Bestätigung
 *
 * Bei unterschiedlicher Schema-Hauptversion endet der Ablauf nach Schritt 1:
 * Es werden keine Kartendaten gesendet und keine angenommen.
 */

import type { PeerConnection } from './peer-connection';
import { store } from '../store/automerge-store';
import { activeLimit, effectiveFields, projectFields, sanitizeLimit, shareStamp, shareState } from '../utils/policy';
import { stableHash } from '../utils/hash';
import { createFingerprint, createNonce, signText, verifyText } from '../utils/crypto';
import { APP_VERSION, SCHEMA_VERSION, isSchemaCompatible, type P2PMessage } from '../types';
import { contactName } from '../model/contact';
import type { VaultPutMessage } from '../types';
import { deleteCustody, getCustody, putCustody, type VaultPiece } from '../trust/custody';
import { MAX_VAULT_CHARS, sealVault } from '../trust/vault';
import { splitText, TextAssembler } from '../trust/chunks';
import { enterPresence, leavePresence } from '../store/presence';
import { OwnSync, type OwnSyncState } from '../own/own-sync';
import { applyItems, applyPhoto, openPhotos, outbox } from '../handshake/book';
import { chat, type ChatLink } from '../chat/chat';
import { AUTH_VERSION, authText } from './auth';
import { inviteProof } from './invites';

/**
 * `self`: Die Gegenseite ist ein anderes eigenes Gerät (derselbe Schlüssel).
 * `pair`: Die Verbindung dient dem Koppeln eines weiteren eigenen Geräts.
 */
export type ContactDecision = 'known' | 'new' | 'reject' | 'recovery' | 'self' | 'pair';

/** Bei einer Einladung: `host` lädt ein, `guest` nimmt an */
export type InviteRole = 'host' | 'guest';

export interface SyncHost {
  localPubKey: string;
  localPrivateKey: string;
  /** Kennung dieses Geräts (Fingerabdruck des eigenen Schlüssels) */
  localFingerprint: string;
  /**
   * Entscheidet, ob das Gerät mit dieser Kennung ein bekannter Kontakt ist,
   * als neuer Kontakt angelegt wird oder abgewiesen wird.
   */
  resolveContact(
    sessionId: string,
    connectionId: string,
    pubKey: string,
    remoteRole: InviteRole | undefined,
    /** Kennt die Gegenseite dieses Geheimnis aus dem Einladungslink? */
    knows: (secret: string) => Promise<boolean>
  ): Promise<ContactDecision>;
  /** Geheimnis des Links, über den dieses Gerät eine Einladung annimmt */
  getInviteSecret(sessionId: string): string | undefined;
  /** Rolle dieses Geräts, wenn die Verbindung über eine Einladung entsteht */
  getInviteRole(sessionId: string): InviteRole | undefined;
  /** Wird aufgerufen, sobald der Abgleich mit dem Kontakt läuft */
  onLinked(sessionId: string, connectionId: string, isNew: boolean): void;
  /** Wird aufgerufen, wenn die Versionen nicht zusammenpassen */
  onIncompatible(sessionId: string, connectionId: string): void;
  /** Die einladende Seite hat abgelehnt */
  onRefused(sessionId: string): Promise<void>;
  /** Die Gegenseite nennt ihre Rolle bei der Einladung, in deren Raum sich beide treffen */
  onInviteRole(sessionId: string, role: InviteRole, room: string): void;
  /** Die Gegenseite führt diesen Kontakt ebenfalls */
  onConfirmed(sessionId: string): void;
  /** Wird aufgerufen, wenn die Verbindung abgewiesen wurde */
  onRejected(sessionId: string): void;
  /** Die Verbindung dient einer Wiederherstellung über Vertraute und steht */
  onRecoveryLinked(sessionId: string): Promise<void>;
  /** Die Gegenseite bittet um den Teil, den dieses Gerät aufbewahrt */
  onRecoveryAsked(sessionId: string): Promise<void>;
  /** Ein Vertrauter hat seinen Teil übergeben; true, wenn er angenommen wurde */
  onRecoveryPiece(sessionId: string, piece: VaultPiece, from: string): Promise<boolean>;
  /** Die Gegenseite hat den übergebenen Teil bestätigt */
  onRecoveryDelivered(sessionId: string): void;
  /** Die Gegenseite ist ein anderes eigenes Gerät; `state` meldet den Abgleich */
  onOwnDevice(sessionId: string, state: OwnSyncState): void;
  /** Die Verbindung zum Koppeln steht; über `send` läuft der weitere Ablauf */
  onPairLinked(sessionId: string, send: (message: P2PMessage) => void): Promise<void>;
  onPairMessage(sessionId: string, message: P2PMessage): Promise<void>;
}

/** Wie alt ein hinterlegter Tresor höchstens sein darf, bevor er erneuert wird */
const VAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const NO_CARD_YET = 'none';

export class SyncController {
  private readonly localNonce = createNonce();
  private remotePubKey: string | null = null;
  private remoteNonce: string | null = null;
  private remoteRole: InviteRole | undefined;
  /** Eigene Rolle beim Aufbau; die Ansicht kann inzwischen geschlossen sein */
  private localRole: InviteRole | undefined;
  /** Die Gegenseite beantwortet Nachfragen. Ältere Fassungen der App tun das nicht. */
  private answersPing = false;
  private pongWaiters: Array<() => void> = [];
  private connectionId: string | null = null;
  private ready = false;
  private incompatible = false;
  /** Die Gegenseite hat nachgewiesen, dass ihr der genannte Schlüssel gehört */
  private authenticated = false;
  private destroyed = false;
  private lastSentHash: string | null = null;
  /** Vorstellungen, die in dieser Verbindung schon gesendet wurden */
  private sentIntros = new Set<string>();
  /** Was zu Handschlägen zuletzt gesendet wurde, dazu die schon gesendeten Fotos */
  private sentHandshakes = stableHash([]);
  private sentPhotos = new Set<string>();
  /** true: Diese Verbindung dient nur einer Wiederherstellung über Vertraute */
  private recoveryMode = false;
  /** true: Diese Verbindung dient nur dem Koppeln eines eigenen Geräts */
  private pairMode = false;
  /** Abgleich mit einem anderen eigenen Gerät, wenn die Gegenseite eines ist */
  private ownSync: OwnSync | null = null;
  private vaultAsked: string | null = null;
  private vaultDropSent = false;
  private depositing = false;
  private vaultIn = new TextAssembler(MAX_VAULT_CHARS);
  private readonly chatLink: ChatLink = {
    send: (message) => {
      if (this.ready) this.peerConnection.send(message);
    },
  };
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private sessionId: string,
    private peerConnection: PeerConnection,
    private host: SyncHost
  ) {
    this.peerConnection.on('data', (event) => {
      const message = event.data as P2PMessage;
      // Nachfragen sofort beantworten, auch wenn der Abgleich gerade beschäftigt ist
      if (message?.type === 'PING') {
        this.peerConnection.send({ type: 'PONG' });
        return;
      }
      if (message?.type === 'PONG') {
        this.answersPing = true;
        this.pongWaiters.splice(0).forEach((resolve) => resolve());
        return;
      }
      // Nachrichten streng nacheinander verarbeiten
      this.queue = this.queue
        .then(() => this.handleMessage(message))
        .catch((error) => console.error('Fehler beim Abgleich', error));
    });
  }

  /** Bittet einen Vertrauten um seinen Teil */
  askForPiece(): void {
    if (this.recoveryMode) this.peerConnection.send({ type: 'RECOVER_ASK' });
  }

  /** Sagt einer eingeladenen Person, dass die Einladung schon vergeben ist, außer es ging an sie selbst */
  sendRefusal(exceptKey?: string): void {
    if (exceptKey && this.remotePubKey === exceptKey) return;
    if (!this.ready && this.remoteRole === 'guest' && this.localRole !== 'guest') this.peerConnection.send({ type: 'REFUSED' });
  }

  /** Fassungen, die Nachfragen beantworten, nennen auch ihre Rolle */
  knowsRoles(): boolean {
    return this.answersPing;
  }

  /** Nennt die eigene Rolle über eine Verbindung, die schon vor der Einladung stand */
  sendInviteRole(role: InviteRole, room: string): void {
    if (this.ready) this.peerConnection.send({ type: 'INVITE_ROLE', role, room });
  }

  /** Startet den Ablauf, sobald die direkte Verbindung steht */
  start(): void {
    const invite = this.host.getInviteRole(this.sessionId);
    this.localRole = invite;
    this.peerConnection.send({
      ...(invite ? { invite } : {}),
      type: 'HELLO',
      pubKey: this.host.localPubKey,
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      nonce: this.localNonce,
      auth: AUTH_VERSION,
    });
  }

  private async handleMessage(message: P2PMessage): Promise<void> {
    if (this.destroyed || !message || typeof message !== 'object') return;

    switch (message.type) {
      case 'HELLO':
        if (!this.remotePubKey && (message.invite === 'host' || message.invite === 'guest')) this.remoteRole = message.invite;
        await this.handleHello(message.pubKey, message.schemaVersion, message.nonce, message.auth);
        break;
      case 'AUTH':
        await this.handleAuth(message.signature, message.proof);
        break;
      case 'STATE_HASH':
        // Diese Nachricht schickt jede Fassung der App, sobald sie den Kontakt führt
        this.host.onConfirmed(this.sessionId);
        await this.handleStateHash(message.hash);
        break;
      case 'REFUSED':
        // Nur wer einlädt, kann ablehnen, und nur vor dem ersten Abgleich hat das Folgen
        if (this.authenticated && this.localRole === 'guest' && this.remoteRole !== 'guest') {
          await this.host.onRefused(this.sessionId);
        }
        break;
      case 'INVITE_ROLE':
        if (this.ready && (message.role === 'host' || message.role === 'guest') && typeof message.room === 'string') {
          this.host.onInviteRole(this.sessionId, message.role, message.room);
        }
        break;
      case 'PATCH':
        await this.handlePatch(message.schemaVersion, message.fields, message.until, message.keep, message.at);
        break;
      case 'ACK':
        await this.handleAck();
        break;
      case 'INTRO':
        await this.handleIntro(message.id, message.pubKey, message.name);
        break;
      case 'HANDSHAKE':
        if (this.ready && this.connectionId) await applyItems(this.host.localPubKey, this.connectionId, message.items);
        break;
      case 'HANDSHAKE_PHOTO':
        if (this.ready && this.connectionId) await applyPhoto(this.connectionId, message.id, message.photo);
        break;
      case 'CHAT_HI':
      case 'CHAT_MSG':
      case 'CHAT_ACK':
      case 'CHAT_TYPING':
        // Nur von verbundenen Kontakten, die sich ausgewiesen haben
        if (this.ready && this.getConnection()) await chat.handle(this.chatLink, message);
        break;
      case 'VAULT_CHECK':
        await this.handleVaultCheck();
        break;
      case 'VAULT_STATE':
        await this.handleVaultState(message.setId, message.version);
        break;
      case 'VAULT_PUT':
      case 'RECOVER_PUT':
        await this.handleVaultPut(message);
        break;
      case 'VAULT_ACK':
        if (this.ready && this.connectionId && typeof message.setId === 'string' && typeof message.version === 'string') {
          await store.markDeposited(this.connectionId, message.setId, message.version);
        }
        break;
      case 'RECOVER_ACK':
        if (this.recoveryMode) this.host.onRecoveryDelivered(this.sessionId);
        break;
      case 'RECOVER_ASK':
        if (this.recoveryMode) await this.host.onRecoveryAsked(this.sessionId);
        break;
      case 'VAULT_DROP':
        if (this.ready && this.connectionId) {
          await deleteCustody(this.connectionId);
          await store.setCustodyMarker(this.connectionId, null);
          this.peerConnection.send({ type: 'VAULT_DROPPED' });
        }
        break;
      case 'VAULT_DROPPED':
        if (this.ready && this.connectionId) await store.markDropDelivered(this.connectionId);
        break;
      case 'OWN_STATE':
      case 'OWN_SYNC':
        if (this.ownSync) await this.ownSync.handle(message);
        break;
      case 'PAIR_COMMIT':
      case 'PAIR_KEY':
      case 'PAIR_REVEAL':
      case 'PAIR_DATA':
      case 'PAIR_DONE':
        if (this.pairMode) await this.host.onPairMessage(this.sessionId, message);
        break;
      case 'INTRO_ACK':
        if (this.ready && this.connectionId && typeof message.id === 'string') {
          await store.markIntroDelivered(message.id, this.connectionId);
        }
        break;
      default:
        // Unbekannte Nachrichten (z. B. von anderen Versionen) werden ignoriert
        break;
    }
  }

  private async handleHello(pubKey: unknown, schemaVersion: unknown, nonce: unknown, auth: unknown): Promise<void> {
    if (this.remotePubKey) return;
    if (typeof pubKey !== 'string' || pubKey.length < 16 || pubKey.length > 1000) return;

    this.remotePubKey = pubKey;
    const connectionId = await createFingerprint(pubKey);

    // Andere Hauptversion: keine Daten senden, keine annehmen. Gemerkt wird
    // das erst, wenn die Gegenseite nachgewiesen hat, wer sie ist.
    // Eine zu alte App kann sich nicht einmal sicher ausweisen.
    const canProve = auth === AUTH_VERSION;
    if (!canProve || !isSchemaCompatible(typeof schemaVersion === 'string' ? schemaVersion : undefined)) {
      this.incompatible = true;
      this.host.onIncompatible(this.sessionId, connectionId);
    }
    if (!canProve) return;

    const line = this.peerConnection.getLineBinding();
    // Der eigene Einmalwert kommt nur zurück, wenn jemand die Nachrichten spiegelt
    if (!line || typeof nonce !== 'string' || nonce.length < 8 || nonce.length > 200 || nonce === this.localNonce) {
      this.host.onRejected(this.sessionId);
      return;
    }
    this.remoteNonce = nonce;

    const statement = authText(
      { pubKey: this.host.localPubKey, nonce: this.localNonce, line: line.local },
      { pubKey, nonce, line: line.remote }
    );
    const signature = await signText(this.host.localPrivateKey, statement);
    const secret = this.host.getInviteSecret(this.sessionId);
    this.peerConnection.send({
      type: 'AUTH',
      signature,
      ...(secret ? { proof: await inviteProof(secret, statement) } : {}),
    });
  }

  private async handleAuth(signature: unknown, proof: unknown): Promise<void> {
    if (this.ready || this.authenticated || !this.remotePubKey || !this.remoteNonce) return;
    if (typeof signature !== 'string') return;
    const line = this.peerConnection.getLineBinding();
    if (!line) return;

    const statement = authText(
      { pubKey: this.remotePubKey, nonce: this.remoteNonce, line: line.remote },
      { pubKey: this.host.localPubKey, nonce: this.localNonce, line: line.local }
    );
    const valid = await verifyText(this.remotePubKey, statement, signature);
    if (!valid) {
      console.warn('Identität der Gegenseite konnte nicht bestätigt werden');
      this.host.onRejected(this.sessionId);
      return;
    }

    this.authenticated = true;

    const connectionId = await createFingerprint(this.remotePubKey);
    if (this.incompatible) {
      if (store.getDoc().connections[connectionId]) {
        await store.updateConnection(connectionId, { incompatible: true });
      }
      return;
    }
    const decision = await this.host.resolveContact(
      this.sessionId,
      connectionId,
      this.remotePubKey,
      this.remoteRole,
      async (secret) => typeof proof === 'string' && proof === (await inviteProof(secret, statement))
    );
    if (this.destroyed) return;
    if (decision === 'reject') {
      // Wer einen Code eingegeben hat, soll erfahren, dass er schon benutzt ist
      this.sendRefusal();
      this.host.onRejected(this.sessionId);
      return;
    }
    if (decision === 'recovery') {
      // Kein Kontakt, kein Abgleich: nur die Übergabe für die Wiederherstellung
      this.recoveryMode = true;
      await this.host.onRecoveryLinked(this.sessionId);
      return;
    }
    if (decision === 'pair') {
      // Kein Kontakt, kein Abgleich: nur das Koppeln
      this.pairMode = true;
      await this.host.onPairLinked(this.sessionId, (message) => {
        if (!this.destroyed) this.peerConnection.send(message);
      });
      return;
    }
    if (decision === 'self') {
      // Ein anderes eigenes Gerät: das ganze Adressbuch abgleichen
      this.ownSync = new OwnSync(
        (message) => {
          if (!this.destroyed) this.peerConnection.send(message);
        },
        (state) => this.host.onOwnDevice(this.sessionId, state)
      );
      this.host.onOwnDevice(this.sessionId, 'connecting');
      this.ownSync.start();
      return;
    }

    this.connectionId = connectionId;
    const connection = store.getDoc().connections[connectionId];
    if (connection?.incompatible) {
      await store.updateConnection(connectionId, { incompatible: undefined });
    }
    this.ready = true;
    enterPresence(connectionId);
    this.host.onLinked(this.sessionId, connectionId, decision === 'new');
    this.sendStateHash();
    this.sendIntros();
    this.sendHandshakes();
    this.sendVaultCheck();
    chat.attach(connectionId, this.chatLink);
    // Merken, ob die Gegenseite Nachfragen beantwortet (siehe probe)
    this.peerConnection.send({ type: 'PING' });
  }

  /**
   * Fragt nach, ob die Verbindung noch lebt. Nach einer Pause im Hintergrund
   * sieht sie oft noch offen aus, obwohl nichts mehr ankommt. false nur, wenn
   * die Gegenseite sonst antwortet und jetzt schweigt.
   */
  probe(timeoutMs = 4000): Promise<boolean> {
    if (!this.ready || !this.answersPing) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.pongWaiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
      this.peerConnection.send({ type: 'PING' });
    });
  }

  // --- Wiederherstellung über Vertraute ---

  /**
   * Ist dieser Kontakt ein Vertrauter, wird gefragt, welchen Stand des
   * Tresors er aufbewahrt. Frühere Vertraute werden gebeten zu löschen.
   */
  private sendVaultCheck(): void {
    if (!this.ready || !this.connectionId) return;
    const doc = store.getDoc();
    if (!this.vaultDropSent && doc.trustDropped?.includes(this.connectionId) && !doc.trust?.members[this.connectionId]) {
      this.vaultDropSent = true;
      this.peerConnection.send({ type: 'VAULT_DROP' });
    }
    const trust = doc.trust;
    const member = trust?.members[this.connectionId];
    if (!trust || !member) return;
    const stamp = `${trust.setId}|${member.depositedAt ?? ''}`;
    if (this.vaultAsked === stamp) return;
    this.vaultAsked = stamp;
    this.peerConnection.send({ type: 'VAULT_CHECK', setId: trust.setId });
  }

  /** Antwortet, was dieses Gerät für den Kontakt aufbewahrt */
  private async handleVaultCheck(): Promise<void> {
    if (!this.ready || !this.connectionId) return;
    const custody = await getCustody(this.connectionId);
    await store.setCustodyMarker(this.connectionId, custody ? { setId: custody.setId, version: custody.version } : null);
    this.peerConnection.send({
      type: 'VAULT_STATE',
      setId: custody ? custody.setId : null,
      version: custody ? custody.version : null,
    });
  }

  /** Hinterlegt den Tresor neu, wenn der Kontakt keinen oder einen alten Stand hat */
  private async handleVaultState(setId: unknown, version: unknown): Promise<void> {
    if (!this.ready || !this.connectionId || this.depositing) return;
    const trust = store.getDoc().trust;
    const member = trust?.members[this.connectionId];
    if (!trust || !member) return;

    const age = typeof version === 'string' ? Date.now() - Date.parse(version) : NaN;
    const current = setId === trust.setId && Number.isFinite(age) && age < VAULT_MAX_AGE_MS && !!member.depositedAt;
    if (current) return;

    this.depositing = true;
    try {
      const vault = await sealVault(
        { snapshot: store.export(), keyPair: { publicKey: this.host.localPubKey, privateKey: this.host.localPrivateKey } },
        trust.key
      );
      if (vault.length > MAX_VAULT_CHARS) {
        console.warn('Das Adressbuch ist zu groß, um es bei Vertrauten zu hinterlegen');
        return;
      }
      this.sendPiece('VAULT_PUT', {
        setId: trust.setId,
        threshold: trust.threshold,
        share: member.share,
        version: new Date().toISOString(),
        vault,
      });
    } finally {
      this.depositing = false;
    }
  }

  private sendPiece(type: 'VAULT_PUT' | 'RECOVER_PUT', piece: VaultPiece, from?: string): void {
    const parts = splitText(piece.vault);
    parts.forEach((data, seq) => {
      this.peerConnection.send({
        type,
        setId: piece.setId,
        threshold: piece.threshold,
        share: piece.share,
        version: piece.version,
        seq,
        total: parts.length,
        data,
        ...(from ? { from } : {}),
      });
    });
  }

  /** Übergibt bei einer Wiederherstellung den aufbewahrten Teil samt Tresor */
  sendRecoveryPiece(piece: VaultPiece, from: string): void {
    if (!this.recoveryMode || this.destroyed) return;
    this.sendPiece('RECOVER_PUT', piece, from);
  }

  private async handleVaultPut(message: VaultPutMessage): Promise<void> {
    const forCustody = message.type === 'VAULT_PUT';
    if (forCustody ? !this.ready || !this.connectionId : !this.recoveryMode) return;

    const { setId, threshold, share, version } = message;
    if (typeof setId !== 'string' || setId.length < 8 || setId.length > 80) return;
    if (typeof share !== 'string' || share.length < 4 || share.length > 300) return;
    if (typeof version !== 'string' || version.length > 40 || !Number.isFinite(Date.parse(version))) return;
    if (typeof threshold !== 'number' || !Number.isInteger(threshold) || threshold < 2 || threshold > 255) return;

    const vault = this.vaultIn.add(`${message.type}|${setId}|${version}|${share}`, message.seq, message.total, message.data);
    if (vault === null) return;
    const piece: VaultPiece = { setId, threshold, share, version, vault };

    if (forCustody && this.connectionId) {
      await putCustody(this.connectionId, piece);
      await store.setCustodyMarker(this.connectionId, { setId, version });
      this.peerConnection.send({ type: 'VAULT_ACK', setId, version });
      return;
    }
    const from = typeof message.from === 'string' ? message.from.slice(0, 120) : '';
    if (await this.host.onRecoveryPiece(this.sessionId, piece, from)) {
      this.peerConnection.send({ type: 'RECOVER_ACK', setId, version });
    }
  }

  /**
   * Sendet Vorstellungen, die dieser Kontakt noch nicht erhalten hat:
   * den Namen und den Schlüssel der jeweils anderen Person.
   */
  private sendIntros(): void {
    if (!this.ready || !this.connectionId) return;
    const doc = store.getDoc();
    for (const intro of Object.values(doc.introsOut ?? {})) {
      const isA = intro.aId === this.connectionId;
      const isB = intro.bId === this.connectionId;
      if (!isA && !isB) continue;
      if ((isA && intro.deliveredA) || (isB && intro.deliveredB)) continue;
      if (this.sentIntros.has(intro.id)) continue;
      const other = doc.connections[isA ? intro.bId : intro.aId];
      if (!other || other.kind === 'local' || !other.peerPubKey) continue;
      this.sentIntros.add(intro.id);
      this.peerConnection.send({ type: 'INTRO', id: intro.id, pubKey: other.peerPubKey, name: contactName(other) });
    }
  }

  /** Sendet, was dieser Kontakt zu Handschlägen noch nicht bestätigt hat */
  private sendHandshakes(): void {
    if (!this.ready || !this.connectionId) return;
    const doc = store.getDoc();
    const items = outbox(doc, this.connectionId);
    const hash = stableHash(items);
    if (hash === this.sentHandshakes) return;
    this.sentHandshakes = hash;
    this.peerConnection.send({ type: 'HANDSHAKE', items });
    // Das Foto erst nach dem Vorschlag, zu dem es gehört
    for (const { id, photo } of openPhotos(doc, this.connectionId)) {
      if (this.sentPhotos.has(id)) continue;
      this.sentPhotos.add(id);
      this.peerConnection.send({ type: 'HANDSHAKE_PHOTO', id, photo });
    }
  }

  private async handleIntro(id: unknown, pubKey: unknown, name: unknown): Promise<void> {
    if (!this.ready || !this.connectionId) return;
    if (typeof id !== 'string' || id.length < 8 || id.length > 80) return;
    if (typeof pubKey !== 'string' || pubKey.length < 16 || pubKey.length > 1000) return;
    if (typeof name !== 'string') return;
    let fingerprint: string;
    try {
      fingerprint = await createFingerprint(pubKey);
    } catch {
      return;
    }
    const accepted = await store.receiveIntro(this.connectionId, { id, pubKey, name }, fingerprint, this.host.localFingerprint);
    if (accepted) this.peerConnection.send({ type: 'INTRO_ACK', id });
  }

  /** Teilt der Gegenseite mit, welchen Stand ihrer Karte ich habe */
  private sendStateHash(): void {
    const connection = this.getConnection();
    if (!connection) return;
    const limit = sanitizeLimit(connection.remoteUntil, connection.remoteKeep);
    const hash = connection.remoteCard ? stableHash(shareState(connection.remoteCard, limit)) : NO_CARD_YET;
    this.peerConnection.send({ type: 'STATE_HASH', hash });
  }

  private async handleStateHash(remoteHash: unknown): Promise<void> {
    if (!this.ready) return;
    const connection = this.getConnection();
    if (!connection) return;

    const localHash = this.localHash(connection);
    if (remoteHash !== localHash) {
      this.sendPatch();
    } else {
      this.lastSentHash = localHash;
      this.peerConnection.send({ type: 'ACK', hash: localHash });
    }
  }

  /** Sendet die für diesen Kontakt freigegebenen Felder */
  private sendPatch(): void {
    const connection = this.getConnection();
    if (!this.ready || !connection) return;

    const card = store.getDoc().myCard;
    const fields = projectFields(card, effectiveFields(connection));
    const limit = activeLimit(connection);
    this.lastSentHash = stableHash(shareState(fields, limit));
    this.peerConnection.send({
      type: 'PATCH',
      schemaVersion: SCHEMA_VERSION,
      fields,
      at: shareStamp(card, connection),
      ...(limit ? { until: limit.until, keep: limit.keep } : {}),
    });
  }

  /** Vergleichswert für das, was dieser Kontakt gerade von mir sehen darf */
  private localHash(connection: NonNullable<ReturnType<SyncController['getConnection']>>): string {
    const fields = projectFields(store.getDoc().myCard, effectiveFields(connection));
    return stableHash(shareState(fields, activeLimit(connection)));
  }

  private async handlePatch(
    schemaVersion: unknown,
    fields: unknown,
    until?: unknown,
    keep?: unknown,
    at?: unknown
  ): Promise<void> {
    if (!this.ready || !this.connectionId) return;
    if (!isSchemaCompatible(typeof schemaVersion === 'string' ? schemaVersion : undefined)) return;
    const connection = this.getConnection();
    if (!connection) return;

    if (connection.storeRemoteCard) {
      await store.applyRemoteCard(this.connectionId, fields, sanitizeLimit(until, keep), at);
    }
    this.peerConnection.send({ type: 'ACK' });
  }

  private async handleAck(): Promise<void> {
    if (!this.ready || !this.connectionId) return;
    await store.updateConnection(this.connectionId, { lastSyncAt: new Date().toISOString() });
  }

  /**
   * Sendet die Karte erneut, wenn sich das, was dieser Kontakt sehen darf,
   * seit dem letzten Senden geändert hat (Karte oder Freigabe).
   */
  syncIfChanged(): void {
    const connection = this.getConnection();
    if (!this.ready || !connection) return;
    const hash = this.localHash(connection);
    if (hash !== this.lastSentHash) {
      this.sendPatch();
    }
    this.sendIntros();
    this.sendHandshakes();
    this.sendVaultCheck();
  }

  /** Sendet die freigegebenen Felder in jedem Fall erneut */
  async resync(): Promise<void> {
    this.sendPatch();
  }

  private getConnection() {
    return this.connectionId ? store.getDoc().connections[this.connectionId] : undefined;
  }

  getConnectionId(): string | null {
    return this.ready ? this.connectionId : null;
  }

  isReady(): boolean {
    return this.ready;
  }

  /** Zustand des Abgleichs, wenn die Gegenseite ein eigenes Gerät ist, sonst null */
  getOwnState(): OwnSyncState | null {
    return this.ownSync ? this.ownSync.getState() : null;
  }

  /**
   * Beendet den Abgleich und markiert den Kontakt als nicht verbunden
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const wasReady = this.ready;
    this.ready = false;
    chat.detach(this.chatLink);
    if (wasReady && this.connectionId) leavePresence(this.connectionId);
    this.ownSync?.stop();
    this.ownSync = null;
    this.peerConnection.destroy();
  }
}
