/**
 * P2P-Manager: verwaltet die direkten Verbindungen zu allen Kontakten.
 *
 * Die Oberfläche muss sich um nichts kümmern: Der Manager verbindet sich beim
 * Start mit allen bekannten Kontakten, baut abgebrochene Verbindungen wieder
 * auf und überträgt Änderungen an Karte oder Freigabe von selbst.
 */

import { SignalingClient, type SignalingStatus } from './signaling';
import { PeerConnection } from './peer-connection';
import { SyncController, type ContactDecision, type SyncHost } from './sync-controller';
import {
  getOrCreateKeyPair,
  generatePeerId,
  createFingerprint,
  generatePersistentRoomCode,
  generateConnectionCode,
  normalizeConnectionCode,
} from '../utils/crypto';
import { chat } from '../chat/chat';
import { store } from '../store/automerge-store';
import type { SignalData } from 'simple-peer';
import { forgetBoxState } from '../box/reset';
import { getCustody, putRecovery, type VaultPiece } from '../trust/custody';
import { Mailbox, setMailbox } from '../box/mailbox';
import { resetPresence } from '../store/presence';
import { PubSync, setPubSync } from '../pub/pub-sync';
import { HandshakeSync, createAnchorRequest, setHandshakeSync } from '../handshake/sync';
import { getAnchorUrl } from '../config';
import { createBoxRequest } from '../pub/sealed';
import type { OwnSyncState } from '../own/own-sync';
import { deriveOwnRoom, type PairingPayload } from '../own/pairing';
import { PairingSession, type PairingRole } from '../own/pairing-session';
import type { P2PMessage } from '../types';

export interface P2PManagerConfig {
  signalingUrl: string;
  /** Adresse des Postfachs; ohne Angabe gibt es keines */
  boxUrl?: string;
}

/** Ereignisse für die Oberfläche */
export type LinkEvent =
  | { type: 'linked'; connectionId: string; isNew: boolean; viaInvite: boolean; viaIntro?: boolean }
  | { type: 'incompatible'; connectionId: string }
  | { type: 'failed'; duringInvite: boolean }
  /**
   * Wiederherstellung über Vertraute: `connected` die Gegenseite ist da,
   * `sent` der Teil ist unterwegs, `delivered` er ist angekommen,
   * `received` dieses Gerät hat einen Teil erhalten, `missing` es gibt
   * nichts zu übergeben.
   */
  | { type: 'recovery'; phase: 'connected' | 'sent' | 'delivered' | 'received' | 'missing' }
  /** Bei den anderen eigenen Geräten hat sich etwas geändert (siehe getOwnDevices) */
  | { type: 'own' }
  /**
   * Koppeln eines weiteren eigenen Geräts: `number` beide Geräte zeigen die
   * Prüfzahl, `sending` die Übergabe läuft, `received` dieses (neue) Gerät
   * hat alles übernommen, `done` das neue Gerät hat bestätigt, `failed`
   * abgebrochen oder nicht zustande gekommen.
   */
  | { type: 'pairing'; phase: 'number' | 'sending' | 'received' | 'done' | 'failed'; number?: string };

/** Was dieses Gerät über die anderen eigenen Geräte weiß, die gerade verbunden sind */
export interface OwnDevices {
  /** Anzahl der gerade verbundenen anderen eigenen Geräte */
  devices: number;
  /** Gemeinsamer Zustand des Abgleichs; null, wenn keines verbunden ist */
  state: OwnSyncState | null;
}

interface PairingContext {
  roomCode: string;
  role: PairingRole;
  sessionId?: string;
  session?: PairingSession;
}

interface Link {
  sessionId: string;
  peer: PeerConnection;
  controller: SyncController;
  roomCode?: string;
  connectionId?: string;
  /** Die Gegenseite ist ein anderes eigenes Gerät */
  own?: boolean;
  connectTimer: number | null;
}

type RecoveryContext =
  | { roomCode: string; role: 'seeker' }
  | { roomCode: string; role: 'helper'; ownerId: string; served: boolean };

interface InviteContext {
  roomCode: string;
  fields: string[];
  /** Importierter Eintrag, der in diese Verbindung übergehen soll */
  mergeLocalId?: string;
}

const CONNECT_TIMEOUT_MS = 15000;
const MAX_REJOIN_DELAY_MS = 15 * 60 * 1000;

export class P2PManager implements SyncHost {
  private signalingClient: SignalingClient | null = null;
  private localSessionId: string;
  localPubKey = '';
  localPrivateKey = '';
  localFingerprint = '';
  /** Sitzungen, deren Kontakt gerade über eine Vorstellung entstanden ist */
  private introSessions = new Set<string>();
  private links: Map<string, Link> = new Map(); // Sitzungs-ID → Verbindung
  private sessionRooms: Map<string, string> = new Map(); // Sitzungs-ID → Raum
  private persistentRooms: Map<string, string> = new Map(); // Kontakt-ID → Raum
  private rejoinAttempts: Map<string, number> = new Map();
  private rejoinTimers: Map<string, number> = new Map();
  private invite: InviteContext | null = null;
  private recovery: RecoveryContext | null = null;
  private pairing: PairingContext | null = null;
  /** Raum, in dem sich die eigenen Geräte finden */
  private ownRoom: string | null = null;
  private ownStates: Map<string, OwnSyncState> = new Map(); // Sitzungs-ID → Abgleich
  /** Nach dem Koppeln steht ein Neustart an; bis dahin wird nichts mehr übertragen */
  private frozen = false;
  private linkListeners: Array<(event: LinkEvent) => void> = [];
  private statusListeners: Array<(status: SignalingStatus) => void> = [];
  private unsubscribeStore: (() => void) | null = null;
  private syncTimer: number | null = null;
  private isInitialized = false;
  private isInitializing = false;
  private destroyed = false;

  constructor(private config: P2PManagerConfig) {
    // Die Sitzungs-ID gilt nur für diesen Start der App
    this.localSessionId = generatePeerId();
  }

  /**
   * Startet den Manager. Schlägt nicht fehl, wenn der Vermittlungsdienst
   * gerade nicht erreichbar ist; die Verbindung wird im Hintergrund aufgebaut.
   */
  async init(): Promise<void> {
    if (this.isInitialized || this.isInitializing) return;
    this.isInitializing = true;

    try {
      const keyPair = await getOrCreateKeyPair();
      this.localPubKey = keyPair.publicKey;
      this.localPrivateKey = keyPair.privateKey;
      this.localFingerprint = await createFingerprint(this.localPubKey);
      try {
        this.ownRoom = await deriveOwnRoom(keyPair);
      } catch (error) {
        // Ohne diesen Raum finden sich eigene Geräte nur über gemeinsame Kontakte
        console.warn('Raum für eigene Geräte ließ sich nicht berechnen', error);
      }
      if (this.destroyed) return;

      // Postfach: Änderungen kommen auch an, wenn der Kontakt gerade nicht da ist
      if (this.config.boxUrl) {
        const mailbox = new Mailbox(this.config.boxUrl, keyPair);
        setMailbox(mailbox);
        mailbox.start();
        // Karte als Link und gemeinsame Listen nutzen dieselbe Ablage
        const pubSync = new PubSync(createBoxRequest(this.config.boxUrl), keyPair);
        setPubSync(pubSync);
        pubSync.start();
        const handshakes = new HandshakeSync(
          keyPair,
          createBoxRequest(this.config.boxUrl),
          createAnchorRequest(getAnchorUrl(this.config.boxUrl))
        );
        setHandshakeSync(handshakes);
        handshakes.start();
      }

      const signaling = new SignalingClient(this.config.signalingUrl, this.localSessionId);
      this.signalingClient = signaling;

      signaling.on('room-joined', (event) => {
        const roomCode = String(event.roomCode ?? '');
        const peers = Array.isArray(event.peers) ? (event.peers as unknown[]) : [];
        for (const peerId of peers) {
          this.handlePeerInRoom(String(peerId), roomCode);
        }
      });

      signaling.on('peer-joined', (event) => {
        this.handlePeerInRoom(String(event.peerId ?? ''), String(event.roomCode ?? ''));
      });

      signaling.on('signal', (event) => {
        this.handleSignal(String(event.fromPeerId ?? ''), event.signal as SignalData);
      });

      signaling.on('peer-left', (event) => {
        // Nur Verbindungsversuche abbrechen, die noch nicht stehen. Eine
        // bestehende direkte Verbindung braucht den Vermittlungsdienst nicht.
        const link = this.links.get(String(event.peerId ?? ''));
        if (link && !link.peer.isConnected()) {
          this.teardown(link.sessionId, false);
        }
      });

      signaling.onStatus((status) => {
        // Neue Leitung zum Dienst (z. B. anderes Netz): wieder mit kurzen Abständen beginnen
        if (status === 'online') this.rejoinAttempts.clear();
        this.statusListeners.forEach((listener) => listener(status));
      });

      signaling.start();
      // Wurde schon vor dem Start eine Wiederherstellung begonnen, jetzt den Raum betreten
      if (this.recovery) signaling.joinRoom(this.recovery.roomCode);
      if (this.pairing) signaling.joinRoom(this.pairing.roomCode);
      if (this.ownRoom) signaling.joinRoom(this.ownRoom);

      // Karte oder Freigabe geändert? Dann von selbst übertragen.
      this.unsubscribeStore = store.onChange(() => this.scheduleSync());

      await this.joinKnownContacts();
      this.isInitialized = true;
    } finally {
      this.isInitializing = false;
    }
  }

  /**
   * Betritt für jeden verbundenen Kontakt den gemeinsamen, dauerhaften Raum
   */
  private async joinKnownContacts(): Promise<void> {
    const connections = Object.values(store.getDoc().connections);
    for (const connection of connections) {
      if (connection.kind === 'local') continue;
      await this.joinPersistentRoom(connection.id);
    }
    await this.joinIntroRooms();
  }

  private isAcceptedIntro(fingerprint: string): boolean {
    return store.getDoc().introsIn?.[fingerprint]?.status === 'accepted';
  }

  /**
   * Angenommene Vorstellungen: im gemeinsamen Raum auf die andere Person
   * warten. Der Raum ergibt sich aus beiden Kennungen; eine Verbindung
   * entsteht erst, wenn auch die andere Seite angenommen hat.
   */
  private async joinIntroRooms(): Promise<void> {
    for (const [fingerprint, intro] of Object.entries(store.getDoc().introsIn ?? {})) {
      if (intro.status !== 'accepted' || this.persistentRooms.has(fingerprint)) continue;
      await this.joinPersistentRoom(fingerprint);
    }
  }

  private async joinPersistentRoom(connectionId: string): Promise<string> {
    let roomCode = this.persistentRooms.get(connectionId);
    if (!roomCode) {
      roomCode = await generatePersistentRoomCode(this.localFingerprint, connectionId);
      this.persistentRooms.set(connectionId, roomCode);
    }
    this.signalingClient?.joinRoom(roomCode);
    return roomCode;
  }

  // --- Einladungen ---

  /**
   * Öffnet eine Einladung und gibt den Code zurück, den die andere Person
   * braucht. Solange die Einladung offen ist, kann sich genau über diesen
   * Code ein neuer Kontakt verbinden.
   */
  startInvite(fields: string[], mergeLocalId?: string): string {
    this.endInvite();
    const roomCode = generateConnectionCode();
    this.invite = { roomCode, fields: [...fields], mergeLocalId };
    this.signalingClient?.joinRoom(roomCode);
    return roomCode;
  }

  /**
   * Nimmt eine Einladung an (Code der anderen Person)
   */
  acceptInvite(code: string, fields: string[], mergeLocalId?: string): string {
    this.endInvite();
    const roomCode = normalizeConnectionCode(code);
    this.invite = { roomCode, fields: [...fields], mergeLocalId };
    this.signalingClient?.joinRoom(roomCode);
    return roomCode;
  }

  /** Ändert die Freigabe für den Kontakt, der über die offene Einladung entsteht */
  setInviteFields(fields: string[]): void {
    if (this.invite) this.invite.fields = [...fields];
  }

  /** Schließt die offene Einladung */
  endInvite(): void {
    if (!this.invite) return;
    this.signalingClient?.leaveRoom(this.invite.roomCode);
    this.invite = null;
  }

  // --- Wiederherstellung über Vertraute ---

  /**
   * Beginnt die eigene Wiederherstellung: Unter dem Code können Vertraute
   * ihren Teil übergeben. Ein früher verwendeter Code kann weitergenutzt werden.
   */
  startRecovery(code?: string): string {
    const roomCode = code ? normalizeConnectionCode(code) : generateConnectionCode();
    if (this.recovery?.role === 'seeker' && this.recovery.roomCode === roomCode) return roomCode;
    this.endRecovery();
    this.recovery = { roomCode, role: 'seeker' };
    this.signalingClient?.joinRoom(roomCode);
    return roomCode;
  }

  /** Hilft einem Kontakt bei der Wiederherstellung: Unter dem Code wird dessen Teil übergeben */
  helpRecovery(code: string, ownerId: string): void {
    this.endRecovery();
    const roomCode = normalizeConnectionCode(code);
    this.recovery = { roomCode, role: 'helper', ownerId, served: false };
    this.signalingClient?.joinRoom(roomCode);
  }

  endRecovery(): void {
    if (!this.recovery) return;
    const roomCode = this.recovery.roomCode;
    this.recovery = null;
    for (const link of Array.from(this.links.values())) {
      if (link.roomCode === roomCode && !link.connectionId) this.teardown(link.sessionId, false);
    }
    this.signalingClient?.leaveRoom(roomCode);
  }

  async onRecoveryLinked(sessionId: string): Promise<void> {
    const recovery = this.recovery;
    const link = this.links.get(sessionId);
    if (!recovery || !link) return;
    if (recovery.role === 'seeker') {
      this.emit({ type: 'recovery', phase: 'connected' });
      link.controller.askForPiece();
    }
    // Wer hilft, wartet auf die Bitte: Unter dem Code können sich auch zwei Helfende treffen
  }

  async onRecoveryAsked(sessionId: string): Promise<void> {
    const recovery = this.recovery;
    const link = this.links.get(sessionId);
    if (!recovery || !link || recovery.role !== 'helper') return;
    // Den Teil nur einmal und nur an eine Gegenstelle übergeben
    if (recovery.served) return;
    const custody = await getCustody(recovery.ownerId);
    if (!custody) {
      this.emit({ type: 'recovery', phase: 'missing' });
      return;
    }
    recovery.served = true;
    const card = store.getDoc().myCard;
    const from = [card.firstName, card.lastName].map((part) => (part || '').trim()).filter(Boolean).join(' ');
    link.controller.sendRecoveryPiece(custody, from);
    this.emit({ type: 'recovery', phase: 'sent' });
  }

  async onRecoveryPiece(_sessionId: string, piece: VaultPiece, from: string): Promise<boolean> {
    if (this.recovery?.role !== 'seeker') return false;
    await putRecovery(piece, from);
    this.emit({ type: 'recovery', phase: 'received' });
    return true;
  }

  onRecoveryDelivered(sessionId: string): void {
    if (this.recovery?.role !== 'helper') return;
    this.emit({ type: 'recovery', phase: 'delivered' });
    // Kurz warten, damit nichts abgeschnitten wird, dann die Verbindung beenden
    window.setTimeout(() => {
      this.teardown(sessionId, false);
      this.endRecovery();
    }, 500);
  }

  // --- Mehrere eigene Geräte ---

  /**
   * Beginnt das Koppeln. Das neue Gerät (`joiner`) zeigt einen Code, das
   * vorhandene Gerät (`giver`) gibt ihn ein.
   */
  startPairing(role: PairingRole, code?: string): string {
    this.endPairing();
    const roomCode = code ? normalizeConnectionCode(code) : generateConnectionCode();
    this.pairing = { roomCode, role };
    this.signalingClient?.joinRoom(roomCode);
    return roomCode;
  }

  endPairing(): void {
    if (!this.pairing) return;
    const { roomCode, sessionId } = this.pairing;
    this.pairing = null;
    if (sessionId) this.teardown(sessionId, false);
    this.signalingClient?.leaveRoom(roomCode);
  }

  /**
   * Vorhandenes Gerät: Beide Geräte zeigen dieselbe Prüfzahl. Jetzt gehen
   * der Geräteschlüssel und das Adressbuch auf das neue Gerät.
   */
  async confirmPairing(): Promise<boolean> {
    const session = this.pairing?.session;
    if (!session || this.pairing?.role !== 'giver') return false;
    const sent = await session.confirm({
      keyPair: { publicKey: this.localPubKey, privateKey: this.localPrivateKey },
      snapshot: store.export(),
    });
    if (sent) this.emit({ type: 'pairing', phase: 'sending' });
    return sent;
  }

  async onPairLinked(sessionId: string, send: (message: P2PMessage) => void): Promise<void> {
    const pairing = this.pairing;
    if (!pairing || pairing.sessionId !== sessionId) return;
    pairing.session = new PairingSession(pairing.role, {
      send,
      onNumber: (number) => this.emit({ type: 'pairing', phase: 'number', number }),
      onReceived: (payload) => this.installPairing(payload),
      onDone: () => {
        this.emit({ type: 'pairing', phase: 'done' });
        // Kurz warten, damit nichts abgeschnitten wird, dann die Verbindung beenden
        window.setTimeout(() => this.endPairing(), 500);
      },
      onFailed: () => {
        this.emit({ type: 'pairing', phase: 'failed' });
        this.endPairing();
      },
    });
    await pairing.session.start();
  }

  async onPairMessage(sessionId: string, message: P2PMessage): Promise<void> {
    const pairing = this.pairing;
    if (!pairing || pairing.sessionId !== sessionId || !pairing.session) return;
    await pairing.session.handle(message);
  }

  /**
   * Neues Gerät: übernimmt Schlüssel und Adressbuch des vorhandenen Geräts.
   * Danach muss die App neu starten, damit alle Verbindungen mit dem
   * übernommenen Schlüssel aufgebaut werden.
   */
  private async installPairing(payload: PairingPayload): Promise<void> {
    try {
      // Bis zum Neustart nichts mehr mit dem bisherigen Schlüssel übertragen
      this.frozen = true;
      setMailbox(null);
      setPubSync(null);
      setHandshakeSync(null);
      await store.replaceWith(payload.snapshot, { asOwnDevice: true });
      localStorage.setItem('p2p-keypair', JSON.stringify(payload.keyPair));
      // Die Merker des Postfachs gehörten zum bisherigen Schlüssel
      forgetBoxState();
      // Ebenso die Chats: Sie gehörten zu den bisherigen Kontakten
      await chat.clearAll().catch(() => undefined);
      this.emit({ type: 'pairing', phase: 'received' });
    } catch (error) {
      console.error('Koppeln fehlgeschlagen', error);
      this.frozen = false;
      this.emit({ type: 'pairing', phase: 'failed' });
      throw error;
    }
  }

  onOwnDevice(sessionId: string, state: OwnSyncState): void {
    const link = this.links.get(sessionId);
    if (!link) return;
    link.own = true;
    if (this.ownRoom) this.rejoinAttempts.delete(this.ownRoom);
    if (link.roomCode) this.rejoinAttempts.delete(link.roomCode);
    this.ownStates.set(sessionId, state);
    this.emit({ type: 'own' });
  }

  /** Die anderen eigenen Geräte, die gerade verbunden sind */
  getOwnDevices(): OwnDevices {
    const states = Array.from(this.ownStates.values());
    if (states.length === 0) return { devices: 0, state: null };
    const state: OwnSyncState =
      (['different', 'version', 'connecting'] as OwnSyncState[]).find((entry) => states.includes(entry)) ?? 'synced';
    return { devices: states.length, state };
  }

  // --- Verbindungsaufbau ---

  private handlePeerInRoom(remoteSessionId: string, roomCode: string): void {
    if (!remoteSessionId || remoteSessionId === this.localSessionId) return;
    if (roomCode) this.sessionRooms.set(remoteSessionId, roomCode);
    const existing = this.links.get(remoteSessionId);
    if (existing) {
      // Ein bereits verbundener Kontakt öffnet die Einladung: gleich melden
      if (existing.connectionId && this.invite && roomCode === this.invite.roomCode) {
        this.emit({ type: 'linked', connectionId: existing.connectionId, isNew: false, viaInvite: true });
      }
      return;
    }

    // Genau eine Seite beginnt: die mit der kleineren Sitzungs-ID.
    // So bauen nie beide gleichzeitig eine Verbindung zueinander auf.
    if (this.localSessionId < remoteSessionId) {
      this.createLink(remoteSessionId, true);
    }
  }

  private handleSignal(fromSessionId: string, signal: SignalData): void {
    if (!fromSessionId || !signal) return;
    let link = this.links.get(fromSessionId);

    const isOffer = (signal as { type?: string }).type === 'offer';
    if (link && isOffer && link.peer.isConnected()) {
      // Die Gegenseite beginnt neu: alte, auf ihrer Seite bereits beendete
      // Verbindung verwerfen.
      this.teardown(fromSessionId, false);
      link = undefined;
    }

    if (!link) {
      if (!isOffer) return;
      link = this.createLink(fromSessionId, false);
    }
    link.peer.signal(signal);
  }

  private createLink(remoteSessionId: string, initiator: boolean): Link {
    const peer = new PeerConnection(remoteSessionId, initiator);
    // Der Abgleich lauscht von Anfang an, damit keine Nachricht verloren geht
    const controller = new SyncController(remoteSessionId, peer, this);
    const link: Link = {
      sessionId: remoteSessionId,
      peer,
      controller,
      roomCode: this.sessionRooms.get(remoteSessionId),
      connectTimer: null,
    };

    peer.on('signal', (event) => {
      this.signalingClient?.sendSignal(remoteSessionId, event.data);
    });
    peer.on('connect', () => {
      if (link.connectTimer !== null) {
        clearTimeout(link.connectTimer);
        link.connectTimer = null;
      }
      controller.start();
    });
    peer.on('close', () => this.teardown(remoteSessionId, true));
    peer.on('error', () => this.teardown(remoteSessionId, true));

    link.connectTimer = window.setTimeout(() => {
      link.connectTimer = null;
      if (!peer.isConnected()) this.teardown(remoteSessionId, true);
    }, CONNECT_TIMEOUT_MS);

    this.links.set(remoteSessionId, link);
    peer.init();
    return link;
  }

  /**
   * Beendet eine Verbindung und sorgt bei Bedarf für einen neuen Versuch
   */
  private teardown(sessionId: string, retry: boolean): void {
    const link = this.links.get(sessionId);
    if (!link) return;
    this.links.delete(sessionId);

    if (link.connectTimer !== null) clearTimeout(link.connectTimer);
    const wasLinked = !!link.connectionId;
    link.controller.destroy();

    if (this.ownStates.delete(sessionId)) this.emit({ type: 'own' });
    if (this.pairing?.sessionId === sessionId) {
      // Die Verbindung zum Koppeln ist weg, bevor es fertig war
      this.pairing.sessionId = undefined;
      this.pairing.session = undefined;
      if (!this.destroyed && !this.frozen) this.emit({ type: 'pairing', phase: 'failed' });
    }

    if (this.destroyed || !retry) return;

    if (link.own) {
      // Ein eigenes Gerät: im gemeinsamen Raum neu versuchen
      if (this.ownRoom) this.scheduleRoomRejoin(this.ownRoom);
      return;
    }

    if (wasLinked && link.connectionId) {
      this.scheduleRejoin(link.connectionId);
    } else {
      const duringInvite = !!this.invite && link.roomCode === this.invite.roomCode;
      this.emit({ type: 'failed', duringInvite });
      if (link.roomCode) this.scheduleRoomRejoin(link.roomCode);
    }
  }

  /**
   * Nach einem Abbruch: den gemeinsamen Raum verlassen und neu betreten.
   * Das stößt auf beiden Seiten einen neuen Verbindungsaufbau an.
   */
  private scheduleRejoin(connectionId: string): void {
    const connection = store.getDoc().connections[connectionId];
    if (!connection || connection.kind === 'local') return;
    const roomCode = this.persistentRooms.get(connectionId);
    if (roomCode) this.scheduleRoomRejoin(roomCode);
  }

  private scheduleRoomRejoin(roomCode: string): void {
    if (this.rejoinTimers.has(roomCode)) return;
    const attempt = (this.rejoinAttempts.get(roomCode) ?? 0) + 1;
    this.rejoinAttempts.set(roomCode, attempt);
    const delay = Math.min(2000 * Math.pow(2, attempt - 1), MAX_REJOIN_DELAY_MS) * (0.75 + Math.random() * 0.5);

    const timer = window.setTimeout(() => {
      this.rejoinTimers.delete(roomCode);
      if (this.destroyed || !this.signalingClient) return;
      const stillWanted =
        this.invite?.roomCode === roomCode ||
        this.recovery?.roomCode === roomCode ||
        this.pairing?.roomCode === roomCode ||
        this.ownRoom === roomCode ||
        Array.from(this.persistentRooms.entries()).some(
          ([connectionId, code]) =>
            code === roomCode && (!!store.getDoc().connections[connectionId] || this.isAcceptedIntro(connectionId))
        );
      if (!stillWanted) return;
      this.signalingClient.leaveRoom(roomCode);
      this.signalingClient.joinRoom(roomCode);
    }, delay);
    this.rejoinTimers.set(roomCode, timer);
  }

  // --- Rückfragen des Abgleichs (SyncHost) ---

  async resolveContact(sessionId: string, connectionId: string, pubKey: string): Promise<ContactDecision> {
    const recoveryLink = this.links.get(sessionId);

    // Verbindung über den Code zum Koppeln: kein Kontakt, nur die Übergabe an genau ein Gerät
    const pairing = this.pairing;
    if (pairing && recoveryLink && recoveryLink.roomCode === pairing.roomCode) {
      if (pairing.sessionId && pairing.sessionId !== sessionId) return 'reject';
      pairing.sessionId = sessionId;
      return 'pair';
    }

    // Derselbe Schlüssel: ein anderes eigenes Gerät (oder ein zweites Fenster)
    if (connectionId === this.localFingerprint) return pubKey === this.localPubKey ? 'self' : 'reject';

    // Verbindung über den Code einer Wiederherstellung: kein Kontakt, nur die Übergabe
    if (this.recovery && recoveryLink && recoveryLink.roomCode === this.recovery.roomCode) return 'recovery';

    const existing = store.getDoc().connections[connectionId];
    if (existing && existing.kind !== 'local') return 'known';

    // Beide haben eine Vorstellung angenommen: Der Schlüssel ist bekannt und geprüft
    if (await store.completeIntro(connectionId, pubKey)) {
      this.introSessions.add(sessionId);
      return 'new';
    }

    // Neue Kontakte entstehen nur über eine gerade offene Einladung
    const link = this.links.get(sessionId);
    const invite = this.invite;
    if (!link || !invite || link.roomCode !== invite.roomCode) return 'reject';

    await store.addConnection(connectionId, pubKey, invite.fields);
    if (invite.mergeLocalId) {
      await store.mergeLocalIntoLinked(invite.mergeLocalId, connectionId);
      invite.mergeLocalId = undefined;
    }
    return 'new';
  }

  onLinked(sessionId: string, connectionId: string, isNew: boolean): void {
    const link = this.links.get(sessionId);
    if (!link) return;
    link.connectionId = connectionId;

    void this.joinPersistentRoom(connectionId).then((roomCode) => {
      this.rejoinAttempts.delete(roomCode);
    });
    if (link.roomCode) this.rejoinAttempts.delete(link.roomCode);
    const viaIntro = this.introSessions.delete(sessionId);
    const viaInvite = (isNew && !viaIntro) || (!!this.invite && link.roomCode === this.invite.roomCode);
    this.emit({ type: 'linked', connectionId, isNew, viaInvite, ...(viaIntro ? { viaIntro } : {}) });
  }

  onIncompatible(sessionId: string, connectionId: string): void {
    if (connectionId === this.localFingerprint) {
      // Ein eigenes Gerät mit einer zu alten oder zu neuen App
      const link = this.links.get(sessionId);
      if (link) link.own = true;
      this.ownStates.set(sessionId, 'version');
      this.emit({ type: 'own' });
      return;
    }
    this.emit({ type: 'incompatible', connectionId });
  }

  onRejected(sessionId: string): void {
    this.teardown(sessionId, false);
  }

  // --- Automatisches Übertragen ---

  private scheduleSync(): void {
    if (this.syncTimer !== null) return;
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      this.syncAll();
    }, 100);
  }

  private syncAll(): void {
    if (this.frozen) return;
    const connections = store.getDoc().connections;
    // Kontakte, die ein anderes eigenes Gerät verbunden hat: deren Raum betreten
    for (const connection of Object.values(connections)) {
      if (connection.kind !== 'local' && !this.persistentRooms.has(connection.id)) {
        void this.joinPersistentRoom(connection.id);
      }
    }
    for (const link of Array.from(this.links.values())) {
      if (!link.connectionId) continue;
      if (!connections[link.connectionId]) {
        // Kontakt wurde entfernt: Verbindung beenden und Raum verlassen
        this.forgetContact(link.connectionId);
        continue;
      }
      link.controller.syncIfChanged();
    }
    // Entfernte Kontakte ohne aktive Verbindung ebenfalls vergessen
    for (const connectionId of Array.from(this.persistentRooms.keys())) {
      if (!connections[connectionId] && !this.isAcceptedIntro(connectionId)) this.forgetContact(connectionId);
    }
    void this.joinIntroRooms();
  }

  private forgetContact(connectionId: string): void {
    void chat.clear(connectionId).catch((error) => console.warn('Chat ließ sich nicht löschen', error));
    for (const link of Array.from(this.links.values())) {
      if (link.connectionId === connectionId) this.teardown(link.sessionId, false);
    }
    const roomCode = this.persistentRooms.get(connectionId);
    if (roomCode) {
      this.signalingClient?.leaveRoom(roomCode);
      this.persistentRooms.delete(connectionId);
    }
  }

  /**
   * Überträgt die freigegebenen Felder erneut an einen Kontakt.
   * Wird nach Änderungen an Karte oder Freigabe automatisch erledigt; die
   * Methode gibt es für eine ausdrückliche Wiederholung.
   */
  async resyncConnection(connectionId: string): Promise<boolean> {
    // Ein Kontakt kann mit mehreren Geräten verbunden sein
    let sent = false;
    for (const link of this.links.values()) {
      if (link.connectionId !== connectionId || !link.controller.isReady()) continue;
      await link.controller.resync();
      sent = true;
    }
    return sent;
  }

  async resyncAll(): Promise<void> {
    for (const link of this.links.values()) {
      if (link.controller.isReady()) await link.controller.resync();
    }
  }

  // --- Zustand und Ereignisse ---

  onLink(listener: (event: LinkEvent) => void): () => void {
    this.linkListeners.push(listener);
    return () => {
      const index = this.linkListeners.indexOf(listener);
      if (index !== -1) this.linkListeners.splice(index, 1);
    };
  }

  private emit(event: LinkEvent): void {
    this.linkListeners.slice().forEach((listener) => listener(event));
  }

  /** Zustand des Vermittlungsdienstes */
  onServiceStatus(listener: (status: SignalingStatus) => void): () => void {
    this.statusListeners.push(listener);
    return () => {
      const index = this.statusListeners.indexOf(listener);
      if (index !== -1) this.statusListeners.splice(index, 1);
    };
  }

  getServiceStatus(): SignalingStatus {
    return this.signalingClient?.getStatus() ?? 'connecting';
  }

  getLocalPeerId(): string {
    return this.localSessionId;
  }

  getLocalPubKey(): string {
    return this.localPubKey;
  }

  async getFingerprint(): Promise<string> {
    return createFingerprint(this.localPubKey);
  }

  /**
   * Beendet den Manager
   */
  destroy(): void {
    this.destroyed = true;
    setMailbox(null);
    setPubSync(null);
    setHandshakeSync(null);
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }
    if (this.syncTimer !== null) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    for (const timer of this.rejoinTimers.values()) clearTimeout(timer);
    this.rejoinTimers.clear();

    for (const sessionId of Array.from(this.links.keys())) {
      this.teardown(sessionId, false);
    }
    this.persistentRooms.clear();
    this.sessionRooms.clear();
    this.introSessions.clear();
    this.invite = null;
    this.recovery = null;
    this.pairing = null;
    this.ownStates.clear();
    resetPresence();

    if (this.signalingClient) {
      this.signalingClient.disconnect();
      this.signalingClient = null;
    }
    this.linkListeners = [];
    this.statusListeners = [];
    this.isInitialized = false;
  }
}

// Globale Manager-Instanz
let globalManager: P2PManager | null = null;

export function initP2PManager(config: P2PManagerConfig): P2PManager {
  if (globalManager) {
    globalManager.destroy();
  }
  globalManager = new P2PManager(config);
  return globalManager;
}

export function getP2PManager(): P2PManager | null {
  return globalManager;
}
