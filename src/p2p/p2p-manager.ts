/**
 * P2P-Manager: verwaltet die direkten Verbindungen zu allen Kontakten.
 *
 * Die Oberfläche muss sich um nichts kümmern: Der Manager verbindet sich beim
 * Start mit allen bekannten Kontakten, baut abgebrochene Verbindungen wieder
 * auf und überträgt Änderungen an Karte oder Freigabe von selbst.
 */

import { SignalingClient, type SignalingStatus } from './signaling';
import { PeerConnection } from './peer-connection';
import { SyncController, type ContactDecision, type InviteRole, type SyncHost } from './sync-controller';
import {
  createNonce,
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
import { Mailbox, getMailbox, isMailboxEnabled, setMailbox } from '../box/mailbox';
import { isOnline, resetPresence, setReach } from '../store/presence';
import { PubSync, setPubSync } from '../pub/pub-sync';
import { HandshakeSync, createAnchorRequest, setHandshakeSync } from '../handshake/sync';
import { getAnchorUrl } from '../config';
import { createBoxRequest, createSecret, keyTag, type BoxRequest } from '../pub/sealed';
import {
  INVITE_SHOWN_MS,
  INVITE_TTL_MS,
  closeOffer,
  dropInvite,
  inviteRoom,
  isPosted,
  loadInvites,
  lookupInvite,
  patchInvite,
  postAcceptance,
  postOffer,
  putInvite,
  readAcceptances,
  type InviteLookup,
  type OpenInvite,
} from './invites';
import { displayNameOfCard } from '../model/contact';
import type { OwnSyncState } from '../own/own-sync';
import { deriveOwnRoom, type PairingPayload } from '../own/pairing';
import { PairingSession, type PairingRole } from '../own/pairing-session';
import type { KeyPair } from '../utils/crypto';
import type { P2PMessage } from '../types';

export interface P2PManagerConfig {
  signalingUrl: string;
  /** Adresse des Postfachs; ohne Angabe gibt es keines */
  boxUrl?: string;
}

/** Ereignisse für die Oberfläche */
export type LinkEvent =
  /** `direct` fehlt, wenn die Zusage über das Postfach kam und noch keine direkte Verbindung steht */
  | { type: 'linked'; connectionId: string; isNew: boolean; viaInvite: boolean; viaIntro?: boolean; direct?: boolean }
  /** Die Gegenseite hat abgelehnt: Der Code war schon benutzt. Ein eben angelegter Kontakt ist wieder weg. */
  | { type: 'refused'; connectionId: string }
  /** Fortgang beim Verbinden über die offene Einladung (siehe getInviteState) */
  | { type: 'invite' }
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
  | { type: 'pairing'; phase: 'number' | 'sending' | 'received' | 'done' | 'failed' | 'retrying'; number?: string };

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
  /** Kennung dieses Versuchs; Signale früherer Versuche gelten nicht mehr */
  attempt?: string;
  peer: PeerConnection;
  controller: SyncController;
  roomCode?: string;
  connectionId?: string;
  /** Die Gegenseite ist ein anderes eigenes Gerät */
  own?: boolean;
  connectTimer: number | null;
  createdAt: number;
  /** Die Gegenseite hat auf den Versuch reagiert: Sie ist wirklich da */
  heard?: boolean;
  /** Die direkte Leitung stand schon einmal */
  connected?: boolean;
  /** Geklärt, wer da ist und wozu; danach gilt keine Frist mehr */
  settled?: boolean;
  probing?: boolean;
  /** Kontakt, der über diese Verbindung gerade erst entstanden ist */
  fresh?: boolean;
}

type RecoveryContext =
  | { roomCode: string; role: 'seeker' }
  | { roomCode: string; role: 'helper'; ownerId: string; served: boolean };

interface InviteContext {
  role: InviteRole;
  /** Raum zum kurzen Code. Gilt nur, solange die Einladung offen angezeigt wird. */
  roomCode?: string;
  /** Raum zum Link */
  linkRoom?: string;
  secret?: string;
  fields: string[];
  /** Importierter Eintrag, der in diese Verbindung übergehen soll */
  mergeLocalId?: string;
  /** Bei einem Link: Nur mit diesem Schlüssel wird verbunden */
  hostKey?: string;
  /** Kontakt, der durch die hinterlegte Zusage schon entstanden ist */
  added?: string;
  /** Versuche, die am direkten Weg gescheitert sind */
  failures: number;
  /** Geht mit dieser Gegenseite nicht: andere App-Fassung oder Einladung schon benutzt */
  problem?: 'incompatible' | 'refused';
}

/** Fortgang der offenen Einladung für die Anzeige */
export type InviteState = 'waiting' | 'connecting' | 'blocked' | 'incompatible' | 'refused';

/** Ergebnis, wenn jemand eine Einladung annimmt */
export type AcceptResult =
  /** Zusage hinterlegt, der Kontakt ist angelegt */
  | { status: 'added'; connectionId: string }
  /** Es geht nur direkt: Beide müssen die App offen haben */
  | { status: 'direct'; reason: 'code' | 'missing' | 'unreachable' | 'off' }
  | { status: 'own' | 'closed' | 'expired' };

const CONNECT_TIMEOUT_MS = 20000;
/** So lange darf es nach dem Aufbau dauern, bis sich die Gegenseite ausgewiesen hat */
const SETTLE_TIMEOUT_MS = 15000;
/** Größter Abstand zwischen Versuchen: im Hintergrund, bei sichtbarer App und bei offener Einladung */
const MAX_REJOIN_DELAY_MS = 5 * 60 * 1000;
const MAX_REJOIN_VISIBLE_MS = 60 * 1000;
const MAX_REJOIN_INVITE_MS = 10 * 1000;
/** Ein Versuch, der jünger ist, wird nicht durch einen neuen ersetzt */
const FRESH_LINK_MS = 3000;
/** So lange wird ein abgewiesenes Gerät nicht erneut angesprochen */
const REFUSED_PAUSE_MS = 60 * 1000;
/** Die Ablehnung muss noch ankommen, und die Gegenseite soll selbst zum selben Schluss kommen können */
const REJECT_DELAY_MS = 500;
/** So oft wird nach Zusagen gesehen: offen angezeigte Einladung und sonst */
const ANSWERS_FAST_MS = 5000;
const ANSWERS_SLOW_MS = 60000;
const WAKE_PAUSE_MS = 3000;
const REACH_DELAY_MS = 400;

export class P2PManager implements SyncHost {
  private signalingClient: SignalingClient | null = null;
  private localSessionId: string;
  localPubKey = '';
  localPrivateKey = '';
  localFingerprint = '';
  /** Sitzungen, deren Kontakt gerade über eine Vorstellung entstanden ist */
  private introSessions = new Set<string>();
  private links: Map<string, Link> = new Map(); // Sitzungs-ID → Verbindung
  /** Sitzungs-ID → gemeinsame Räume, in denen dieses Gerät gerade zu sehen ist */
  private sessionRooms: Map<string, Set<string>> = new Map();
  /** Kontakt-ID → Versuche, die seit der letzten Verbindung gescheitert sind */
  private failures: Map<string, number> = new Map();
  /** Räume zu den Links offener Einladungen: Raum → Geheimnis */
  private standingRooms: Map<string, string> = new Map();
  /** Geräte, mit denen es über die Einladung nicht weitergeht: Sitzungs-ID → Zeitpunkt */
  private refused: Map<string, number> = new Map();
  /** Erfüllt, sobald Schlüssel und Postfach bereitstehen */
  private prepared: Promise<void>;
  private markPrepared: () => void = () => undefined;
  private keyPair: KeyPair | null = null;
  private boxRequest: BoxRequest | null = null;
  private answersTimer: number | null = null;
  private answersBusy = false;
  private lastAnswersAt = 0;
  private lastWake = 0;
  private reachTimer: number | null = null;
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
    this.prepared = new Promise((resolve) => (this.markPrepared = resolve));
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
      this.keyPair = keyPair;
      try {
        this.ownRoom = await deriveOwnRoom(keyPair);
      } catch (error) {
        // Ohne diesen Raum finden sich eigene Geräte nur über gemeinsame Kontakte
        console.warn('Raum für eigene Geräte ließ sich nicht berechnen', error);
      }
      if (this.destroyed) return;

      // Postfach: Änderungen kommen auch an, wenn der Kontakt gerade nicht da ist
      if (this.config.boxUrl) {
        this.boxRequest = createBoxRequest(this.config.boxUrl);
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

      this.markPrepared();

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
        const sessionId = String(event.peerId ?? '');
        this.forgetSession(sessionId, String(event.roomCode ?? ''));
        const link = this.links.get(sessionId);
        // In einem anderen gemeinsamen Raum ist das Gerät vielleicht noch da: dort läuft der Versuch weiter
        if (link && !link.peer.isConnected() && !this.sessionRooms.has(sessionId)) {
          this.teardown(link.sessionId, false);
        }
        this.updateReaches();
      });

      signaling.on('error', (event) => {
        // Ein voller Raum leert sich, sobald alte Leitungen beim Dienst verfallen
        const roomCode = String(event.roomCode ?? '');
        if (roomCode) this.scheduleRoomRejoin(roomCode, true);
        // Das Gerät ist nicht mehr da. Betritt es den Raum neu, beginnt ein neuer Versuch.
        const target = String(event.targetPeerId ?? '');
        const link = this.links.get(target);
        if (link && !link.peer.isConnected() && !link.heard) {
          this.teardown(target, false);
          this.sessionRooms.delete(target);
          this.updateReaches();
        }
      });

      signaling.onStatus((status) => {
        // Neue Leitung zum Dienst (z. B. anderes Netz): wieder mit kurzen Abständen beginnen
        if (status === 'online') this.rejoinAttempts.clear();
        else {
          // Ohne den Dienst kommen begonnene Versuche nicht weiter; danach beginnen sie neu
          this.sessionRooms.clear();
          for (const link of Array.from(this.links.values())) {
            if (!link.peer.isConnected()) this.teardown(link.sessionId, false);
          }
        }
        this.updateReaches();
        this.statusListeners.forEach((listener) => listener(status));
      });

      signaling.start();
      // Wurde schon vor dem Start eine Wiederherstellung begonnen, jetzt den Raum betreten
      if (this.recovery) signaling.joinRoom(this.recovery.roomCode);
      if (this.pairing) signaling.joinRoom(this.pairing.roomCode);
      if (this.ownRoom) signaling.joinRoom(this.ownRoom);
      // Ebenso, wenn jemand schon beim Laden der App auf „Verbinden“ getippt hat
      if (this.invite?.roomCode) signaling.joinRoom(this.invite.roomCode);
      if (this.invite?.linkRoom) signaling.joinRoom(this.invite.linkRoom);

      // Karte oder Freigabe geändert? Dann von selbst übertragen.
      this.unsubscribeStore = store.onChange(() => this.scheduleSync());

      await this.joinKnownContacts();
      await this.joinStandingInvites();
      window.addEventListener('online', this.handleWake);
      window.addEventListener('pageshow', this.handleWake);
      document.addEventListener('visibilitychange', this.handleWake);
      this.answersTimer = window.setInterval(() => {
        if (document.visibilityState === 'hidden') return;
        const pause = this.invite?.role === 'host' ? ANSWERS_FAST_MS : ANSWERS_SLOW_MS;
        if (Date.now() - this.lastAnswersAt >= pause - 500) void this.checkAnswers();
      }, ANSWERS_FAST_MS);
      void this.checkAnswers();
      this.isInitialized = true;
    } finally {
      this.markPrepared();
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

  // --- Aufwachen ---

  /**
   * Die App ist wieder vorn oder das Netz ist zurück. Handys halten im
   * Hintergrund alles an: Leitungen können tot sein, ohne dass es jemand
   * gemeldet hat, und Wartezeiten sind stehen geblieben.
   */
  private handleWake = (): void => {
    if (this.destroyed || document.visibilityState === 'hidden') return;
    if (Date.now() - this.lastWake < WAKE_PAUSE_MS) return;
    this.lastWake = Date.now();
    this.signalingClient?.wake();
    this.rejoinAttempts.clear();
    this.failures.clear();
    for (const roomCode of Array.from(this.rejoinTimers.keys())) this.rejoinNow(roomCode);
    if (this.invite && this.invite.problem === undefined) this.invite.failures = 0;
    for (const link of Array.from(this.links.values())) void this.probeLink(link);
    void this.checkAnswers();
    this.updateReaches();
  };

  private async probeLink(link: Link): Promise<void> {
    if (link.probing) return;
    link.probing = true;
    const alive = await link.controller.probe();
    link.probing = false;
    if (alive) return;
    if (this.links.get(link.sessionId) === link) this.teardown(link.sessionId, true);
  }

  /** Versucht sofort, einen Kontakt direkt zu erreichen, und sieht im Postfach nach */
  retryNow(connectionId: string): void {
    this.signalingClient?.wake();
    this.failures.delete(connectionId);
    const roomCode = this.persistentRooms.get(connectionId);
    if (roomCode && !isOnline(connectionId)) {
      this.rejoinAttempts.delete(roomCode);
      this.rejoinNow(roomCode, true);
    }
    void getMailbox()?.sync();
    this.updateReaches();
  }

  /** Versucht es mit der offenen Einladung sofort noch einmal */
  retryInvite(): void {
    const invite = this.invite;
    if (!invite) return;
    this.signalingClient?.wake();
    this.refused.clear();
    invite.failures = 0;
    invite.problem = undefined;
    for (const room of [invite.roomCode, invite.linkRoom]) {
      if (!room) continue;
      this.rejoinAttempts.delete(room);
      this.rejoinNow(room, true);
    }
    void this.checkAnswers();
    this.updateReaches();
    this.emit({ type: 'invite' });
  }

  // --- Einladungen ---

  /**
   * Öffnet eine Einladung für eine Person. Der Link daraus gilt auch, wenn
   * dieses Gerät die App schließt: eine Stunde, nach dem Verschicken sieben
   * Tage. Der kurze Code gilt, bis endInvite aufgerufen wird.
   */
  startInvite(fields: string[], mergeLocalId?: string): { code: string; secret: string } {
    this.endInvite();
    const code = generateConnectionCode();
    const now = Date.now();
    const invite: OpenInvite = {
      code,
      secret: createSecret(),
      fields: [...fields],
      ...(mergeLocalId ? { mergeLocalId } : {}),
      createdAt: now,
      expires: now + INVITE_SHOWN_MS,
    };
    putInvite(invite);
    this.invite = { role: 'host', roomCode: code, secret: invite.secret, fields: [...fields], mergeLocalId, failures: 0 };
    this.signalingClient?.joinRoom(code);
    void this.standBy(invite.secret);
    return { code, secret: invite.secret };
  }

  /** Der Link wurde weitergegeben: Die Einladung bleibt offen, wenn die Ansicht schließt */
  markInviteShared(): void {
    const secret = this.invite?.secret;
    const invite = loadInvites().find((item) => item.secret === secret);
    if (!invite || invite.shared) return;
    patchInvite(invite.secret, { shared: true, expires: invite.createdAt + INVITE_TTL_MS });
    void this.checkAnswers();
    this.emit({ type: 'invite' });
  }

  /** Gilt der Link der offenen Einladung auch, wenn dieses Gerät die App schließt? */
  isInviteStored(): boolean {
    return loadInvites().some((invite) => invite.secret === this.invite?.secret && isPosted(invite));
  }

  /** Offene Einladungen, deren Link weitergegeben wurde */
  getOpenInvites(): OpenInvite[] {
    return loadInvites().filter((invite) => invite.shared);
  }

  /** Zieht eine Einladung zurück oder schließt sie, weil sie angenommen wurde */
  async cancelInvite(secret: string): Promise<void> {
    const posted = loadInvites().find((invite) => invite.secret === secret)?.posted;
    dropInvite(secret);
    for (const [room, held] of Array.from(this.standingRooms)) {
      if (held !== secret) continue;
      this.standingRooms.delete(room);
      this.signalingClient?.leaveRoom(room);
    }
    this.emit({ type: 'invite' });
    if (!posted || !this.boxRequest || !this.keyPair) return;
    try {
      await closeOffer(this.boxRequest, this.keyPair, secret);
    } catch (error) {
      // Ohne diese Notiz verfällt das Angebot nach sieben Tagen; angenommen wird es hier nicht mehr
      console.warn('Einladung ließ sich beim Dienst nicht schließen', error);
    }
  }

  private async joinStandingInvites(): Promise<void> {
    for (const invite of loadInvites()) await this.standBy(invite.secret);
  }

  /** Wartet im Raum des Links und hinterlegt das Angebot */
  private async standBy(secret: string): Promise<void> {
    const room = await inviteRoom(secret);
    const invite = loadInvites().find((item) => item.secret === secret);
    if (this.destroyed || this.frozen || (!invite && this.invite?.secret !== secret)) return;
    this.standingRooms.set(room, secret);
    if (this.invite?.secret === secret && this.invite.role === 'host') this.invite.linkRoom = room;
    this.signalingClient?.joinRoom(room);
    if (invite && !isPosted(invite)) await this.postInvite(invite);
  }

  private async postInvite(invite: OpenInvite): Promise<void> {
    if (!this.boxRequest || !this.keyPair || !isMailboxEnabled()) return;
    try {
      if (!(await postOffer(this.boxRequest, this.keyPair, invite, this.ownName()))) return;
      patchInvite(invite.secret, { posted: invite.expires });
      this.emit({ type: 'invite' });
      // Inzwischen zurückgezogen: das eben abgelegte Angebot gleich wieder schließen
      if (!loadInvites().some((item) => item.secret === invite.secret)) {
        await closeOffer(this.boxRequest, this.keyPair, invite.secret);
      }
    } catch (error) {
      console.warn('Einladung ließ sich noch nicht hinterlegen', error);
    }
  }

  private ownName(): string {
    return displayNameOfCard(store.getDoc().myCard);
  }

  /** Sieht nach, ob jemand eine Einladung angenommen hat */
  async checkAnswers(): Promise<void> {
    if (this.answersBusy || this.destroyed || this.frozen || !this.boxRequest || !this.keyPair || !isMailboxEnabled()) return;
    this.lastAnswersAt = Date.now();
    const open = loadInvites();
    const live = new Set(open.map((invite) => invite.secret));
    for (const [room, secret] of Array.from(this.standingRooms)) {
      // Abgelaufen oder in einem anderen Fenster angenommen
      if (live.has(secret) || this.invite?.secret === secret) continue;
      this.standingRooms.delete(room);
      this.signalingClient?.leaveRoom(room);
    }
    if (open.length === 0) return;
    this.answersBusy = true;
    try {
      for (const invite of open) if (!isPosted(invite)) await this.postInvite(invite);
      const secrets = loadInvites().filter((invite) => invite.posted !== undefined).map((invite) => invite.secret);
      const tag = await keyTag(this.localPubKey);
      for (const answer of await readAcceptances(this.boxRequest, secrets, tag, this.localPubKey)) {
        const invite = loadInvites().find((item) => item.secret === answer.secret);
        if (!invite || this.destroyed || this.frozen) continue;
        const connectionId = await createFingerprint(answer.publicKey);
        const isNew = await this.addInvited(connectionId, answer.publicKey, invite, answer.name);
        await this.cancelInvite(answer.secret);
        this.emit({ type: 'linked', connectionId, isNew, viaInvite: true });
        void getMailbox()?.sync();
      }
    } catch (error) {
      console.warn('Zusagen ließen sich nicht abholen', error);
    } finally {
      this.answersBusy = false;
    }
  }

  /** Legt den Kontakt aus einer Einladung an. false: Es gab ihn schon. */
  private async addInvited(
    connectionId: string,
    pubKey: string,
    invite: { fields: string[]; mergeLocalId?: string },
    name = ''
  ): Promise<boolean> {
    const existing = store.getDoc().connections[connectionId];
    if (existing && existing.kind !== 'local') {
      // Die Freigabe bleibt, wie sie ist: Sie kann bewusst enger sein als die der Einladung
      if (invite.mergeLocalId && store.getDoc().connections[invite.mergeLocalId]) {
        await store.mergeLocalIntoLinked(invite.mergeLocalId, connectionId);
      }
      return false;
    }
    await store.addConnection(connectionId, pubKey, invite.fields, name);
    if (invite.mergeLocalId) await store.mergeLocalIntoLinked(invite.mergeLocalId, connectionId);
    return true;
  }

  /** Was über eine Einladung bekannt ist, bevor man sie annimmt */
  async lookupInvite(secret: string): Promise<InviteLookup | { status: 'own' }> {
    await this.prepared;
    if (!this.boxRequest) return { status: 'unreachable' };
    const found = await lookupInvite(this.boxRequest, secret);
    return found.status === 'open' && found.publicKey === this.localPubKey ? { status: 'own' } : found;
  }

  /**
   * Nimmt eine Einladung an. Mit dem Link genügt es, dass die Zusage
   * hinterlegt ist; mit dem kurzen Code geht es nur direkt.
   */
  async acceptInvite(code: string, fields: string[], mergeLocalId?: string, secret?: string): Promise<AcceptResult> {
    this.endInvite();
    const invite: InviteContext = { role: 'guest', fields: [...fields], mergeLocalId, failures: 0 };
    this.invite = invite;
    const roomCode = normalizeConnectionCode(code);
    if (!secret) {
      invite.roomCode = roomCode;
      this.signalingClient?.joinRoom(roomCode);
      return { status: 'direct', reason: 'code' };
    }

    invite.secret = secret;
    await this.prepared;
    const found = await this.lookupInvite(secret);
    if (this.invite !== invite) return { status: 'closed' };
    if (found.status === 'own' || found.status === 'closed' || found.status === 'expired') {
      this.endInvite();
      return { status: found.status };
    }
    if (found.status === 'open') invite.hostKey = found.publicKey;
    const room = await inviteRoom(secret);
    if (this.invite !== invite) return { status: 'closed' };
    invite.linkRoom = room;
    this.signalingClient?.joinRoom(room);
    if (found.status !== 'open') return { status: 'direct', reason: found.status };
    if (!this.boxRequest || !this.keyPair || !isMailboxEnabled()) return { status: 'direct', reason: 'off' };

    try {
      if ((await postAcceptance(this.boxRequest, this.keyPair, secret, found.tag, this.ownName())) === 'taken') {
        if (this.invite === invite) this.endInvite();
        return { status: 'closed' };
      }
    } catch (error) {
      console.warn('Zusage ließ sich nicht hinterlegen', error);
      return { status: 'direct', reason: 'unreachable' };
    }
    const connectionId = await createFingerprint(found.publicKey);
    const isNew = await this.addInvited(connectionId, found.publicKey, invite, found.name);
    invite.added = connectionId;
    invite.mergeLocalId = undefined;
    this.emit({ type: 'linked', connectionId, isNew, viaInvite: true, direct: isOnline(connectionId) });
    void getMailbox()?.sync();
    return { status: 'added', connectionId };
  }

  /** Ändert die Freigabe für den Kontakt, der über die offene Einladung entsteht */
  setInviteFields(fields: string[]): void {
    if (!this.invite) return;
    this.invite.fields = [...fields];
    if (this.invite.role === 'host' && this.invite.secret) patchInvite(this.invite.secret, { fields: [...fields] });
  }

  /**
   * Beendet das Verbinden in der Ansicht. Eine weitergegebene Einladung gilt
   * über ihren Link weiter, der kurze Code nicht.
   */
  endInvite(): void {
    const invite = this.invite;
    if (!invite) return;
    this.invite = null;
    this.refused.clear();
    const left = [invite.roomCode, invite.role === 'guest' ? invite.linkRoom : undefined].filter((room): room is string => !!room);
    for (const room of left) {
      this.signalingClient?.leaveRoom(room);
      for (const [sessionId, rooms] of Array.from(this.sessionRooms)) {
        if (!rooms.has(room)) continue;
        this.forgetSession(sessionId, room);
        // Ein halber Versuch über den alten Code stünde dem nächsten im Weg
        const link = this.links.get(sessionId);
        if (link && !link.settled && !this.sessionRooms.has(sessionId)) this.teardown(sessionId, false);
      }
    }
  }

  /** Wie weit das Verbinden über die offene Einladung ist */
  getInviteState(): InviteState {
    const invite = this.invite;
    if (!invite) return 'waiting';
    if (invite.problem) return invite.problem;
    if (invite.failures > 0) return 'blocked';
    const rooms = [invite.roomCode, invite.linkRoom];
    const present = Array.from(this.sessionRooms).some(
      ([sessionId, held]) => !this.isRefused(sessionId) && !this.isOwnSession(sessionId) && rooms.some((room) => room && held.has(room))
    );
    return present ? 'connecting' : 'waiting';
  }

  /** Einladung, zu der eine Verbindung gehört: die offen angezeigte oder eine weitergegebene */
  private inviteOf(sessionId: string): InviteContext | null {
    const rooms = this.roomsOf(sessionId);
    const invite = this.invite;
    if (invite && ((invite.roomCode && rooms.has(invite.roomCode)) || (invite.linkRoom && rooms.has(invite.linkRoom)))) return invite;
    for (const [room, secret] of this.standingRooms) {
      if (!rooms.has(room)) continue;
      const open = loadInvites().find((item) => item.secret === secret);
      if (open) return { role: 'host', linkRoom: room, secret, fields: open.fields, mergeLocalId: open.mergeLocalId, failures: 0 };
    }
    return null;
  }

  getInviteRole(sessionId: string): InviteRole | undefined {
    return this.inviteOf(sessionId)?.role;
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
    link.settled = true;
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
    const link = this.links.get(sessionId);
    if (link) link.settled = true;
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
    link.settled = true;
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

  private roomsOf(sessionId: string): Set<string> {
    const rooms = new Set(this.sessionRooms.get(sessionId));
    const linkRoom = this.links.get(sessionId)?.roomCode;
    if (linkRoom) rooms.add(linkRoom);
    return rooms;
  }

  private forgetSession(sessionId: string, roomCode: string): void {
    const rooms = this.sessionRooms.get(sessionId);
    if (!rooms) return;
    rooms.delete(roomCode);
    if (rooms.size === 0) this.sessionRooms.delete(sessionId);
  }

  private handlePeerInRoom(remoteSessionId: string, roomCode: string): void {
    if (!remoteSessionId || remoteSessionId === this.localSessionId) return;
    if (roomCode) {
      const rooms = this.sessionRooms.get(remoteSessionId) ?? new Set<string>();
      rooms.add(roomCode);
      this.sessionRooms.set(remoteSessionId, rooms);
    }
    const existing = this.links.get(remoteSessionId);
    if (!existing) {
      this.ensureLink(remoteSessionId);
    } else if (roomCode && (roomCode === this.pairing?.roomCode || roomCode === this.recovery?.roomCode)) {
      // Koppeln und Wiederherstellen brauchen eine eigene Verbindung, auch wenn schon eine steht
      this.teardown(remoteSessionId, false);
      this.ensureLink(remoteSessionId);
    } else if (existing.connectionId) {
      // Ein bereits verbundener Kontakt öffnet die Einladung: gleich melden
      if (this.inviteOf(remoteSessionId)) this.reportLinked(existing, false);
      // Betritt die Gegenseite einen Raum neu, ist die Verbindung drüben vielleicht schon weg
      void this.probeLink(existing);
    } else if (!existing.connected && Date.now() - existing.createdAt > FRESH_LINK_MS) {
      // Drüben beginnt ein neuer Versuch: den alten hier nicht erst ablaufen lassen
      this.teardown(remoteSessionId, false);
      this.ensureLink(remoteSessionId);
    }
    this.updateReaches();
  }

  /** Beginnt eine Verbindung zu einem Gerät im gemeinsamen Raum, wenn es noch keine gibt */
  private ensureLink(sessionId: string): void {
    if (this.destroyed || this.links.has(sessionId) || !this.sessionRooms.has(sessionId) || this.isRefused(sessionId)) return;
    // Genau eine Seite beginnt: die mit der kleineren Sitzungs-ID.
    // So bauen nie beide gleichzeitig eine Verbindung zueinander auf.
    if (this.localSessionId < sessionId) this.createLink(sessionId, true, createNonce());
  }

  private isRefused(sessionId: string): boolean {
    const at = this.refused.get(sessionId);
    if (at === undefined) return false;
    if (Date.now() - at < REFUSED_PAUSE_MS) return true;
    this.refused.delete(sessionId);
    return false;
  }

  private handleSignal(fromSessionId: string, raw: SignalData): void {
    if (!fromSessionId || !raw || typeof raw !== 'object') return;
    const { attempt, ...rest } = raw as SignalData & { attempt?: unknown };
    const signal = rest as SignalData;
    const id = typeof attempt === 'string' ? attempt : undefined;
    let link = this.links.get(fromSessionId);

    if ((signal as { type?: string }).type === 'offer') {
      // Ein Angebot ist immer ein neuer Versuch: Was hier noch vom vorigen steht, ist drüben schon verworfen
      if (this.isRefused(fromSessionId)) return;
      if (link) this.teardown(fromSessionId, false);
      link = this.createLink(fromSessionId, false, id);
    }
    if (!link) return;
    // Nachzügler eines früheren Versuchs würden den neuen abbrechen
    if (link.attempt && id && link.attempt !== id) return;
    link.heard = true;
    link.peer.signal(signal);
  }

  private createLink(remoteSessionId: string, initiator: boolean, attempt?: string): Link {
    const peer = new PeerConnection(remoteSessionId, initiator);
    // Der Abgleich lauscht von Anfang an, damit keine Nachricht verloren geht
    const controller = new SyncController(remoteSessionId, peer, this);
    const link: Link = {
      sessionId: remoteSessionId,
      attempt,
      peer,
      controller,
      roomCode: Array.from(this.sessionRooms.get(remoteSessionId) ?? []).pop(),
      connectTimer: null,
      createdAt: Date.now(),
    };

    peer.on('signal', (event) => {
      const data = event.data as Record<string, unknown>;
      this.signalingClient?.sendSignal(remoteSessionId, attempt ? { ...data, attempt } : data);
    });
    // Nur die eigene Verbindung beenden, nicht eine, die inzwischen an ihre Stelle getreten ist
    const end = () => {
      if (this.links.get(remoteSessionId) === link) this.teardown(remoteSessionId, true);
    };
    peer.on('connect', () => {
      link.connected = true;
      if (link.connectTimer !== null) clearTimeout(link.connectTimer);
      // Bleibt der Ausweis der Gegenseite aus, hilft nur ein neuer Versuch
      link.connectTimer = window.setTimeout(() => {
        link.connectTimer = null;
        if (!link.settled) end();
      }, SETTLE_TIMEOUT_MS);
      controller.start();
    });
    peer.on('close', end);
    peer.on('error', end);

    link.connectTimer = window.setTimeout(() => {
      link.connectTimer = null;
      if (!peer.isConnected()) end();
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
    // Am Netz liegt es nur, wenn die Gegenseite geantwortet hat und die Leitung trotzdem nie stand
    const blocked = !!link.heard && !link.connected;
    const invite = this.inviteOf(sessionId);
    const contacts = this.contactsOf(sessionId, link);
    link.controller.destroy();

    if (this.ownStates.delete(sessionId)) this.emit({ type: 'own' });
    if (this.pairing?.sessionId === sessionId) {
      // Die Verbindung zum Koppeln ist weg, bevor es fertig war
      this.pairing.sessionId = undefined;
      this.pairing.session = undefined;
      if (!this.destroyed && !this.frozen) this.emit({ type: 'pairing', phase: 'failed' });
    }

    if (this.destroyed || !retry) return;

    if (blocked) {
      for (const id of contacts) this.failures.set(id, (this.failures.get(id) ?? 0) + 1);
      // Direkt geht es gerade nicht: Vielleicht liegt schon etwas im Postfach
      if (contacts.length > 0) void getMailbox()?.sync();
    }
    this.updateReaches();

    if (link.own) {
      // Ein eigenes Gerät: im gemeinsamen Raum neu versuchen
      if (this.ownRoom) this.scheduleRoomRejoin(this.ownRoom);
      return;
    }

    if (wasLinked && link.connectionId) {
      this.scheduleRejoin(link.connectionId);
    } else {
      const duringInvite = !!invite && invite === this.invite;
      if (duringInvite && blocked) invite.failures++;
      if (this.pairing && this.sessionRooms.get(sessionId)?.has(this.pairing.roomCode)) {
        this.emit({ type: 'pairing', phase: 'retrying' });
      }
      this.emit({ type: 'failed', duringInvite });
      if (duringInvite) this.emit({ type: 'invite' });
      const rooms = this.sessionRooms.get(sessionId) ?? new Set(link.roomCode ? [link.roomCode] : []);
      // Ein gemeinsamer Raum genügt für den neuen Versuch
      const [room] = Array.from(rooms);
      if (room && !this.isRefused(sessionId)) this.scheduleRoomRejoin(room);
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

  /** Kontakte, die über eine Verbindung erreicht werden sollten */
  private contactsOf(sessionId: string, link?: Link): string[] {
    if (link?.connectionId) return [link.connectionId];
    if (this.isOwnSession(sessionId)) return [];
    const rooms = this.roomsOf(sessionId);
    return Array.from(this.persistentRooms.entries())
      .filter(([, room]) => rooms.has(room))
      .map(([id]) => id);
  }

  /** Andere eigene Geräte stehen in denselben Räumen wie die Kontakte */
  private isOwnSession(sessionId: string): boolean {
    return !!this.links.get(sessionId)?.own || (!!this.ownRoom && !!this.sessionRooms.get(sessionId)?.has(this.ownRoom));
  }

  /** Hält für die Anzeige fest, warum ein Kontakt gerade nicht direkt verbunden ist */
  private updateReaches(): void {
    if (this.reachTimer !== null || this.destroyed) return;
    // Beim erneuten Betreten eines Raums ist die Gegenseite für einen Augenblick weg
    this.reachTimer = window.setTimeout(() => {
      this.reachTimer = null;
      if (this.destroyed) return;
      const service = this.getServiceStatus() === 'online';
      const present = new Set<string>();
      for (const [sessionId, rooms] of this.sessionRooms) {
        if (!this.isOwnSession(sessionId)) rooms.forEach((room) => present.add(room));
      }
      for (const [id, room] of this.persistentRooms) {
        if (!service) setReach(id, 'unknown');
        else if (!present.has(room)) setReach(id, 'away');
        else setReach(id, (this.failures.get(id) ?? 0) > 0 ? 'blocked' : 'connecting');
      }
      if (this.invite) this.emit({ type: 'invite' });
    }, REACH_DELAY_MS);
  }

  /** `force`: auch wenn gerade niemand im Raum fehlt, etwa weil der Dienst den Zutritt verweigert hat */
  private scheduleRoomRejoin(roomCode: string, force = false): void {
    if (this.rejoinTimers.has(roomCode)) return;
    const attempt = (this.rejoinAttempts.get(roomCode) ?? 0) + 1;
    this.rejoinAttempts.set(roomCode, attempt);
    const inviting = !!this.invite && (this.invite.roomCode === roomCode || this.invite.linkRoom === roomCode);
    const limit =
      document.visibilityState === 'hidden' ? MAX_REJOIN_DELAY_MS : inviting ? MAX_REJOIN_INVITE_MS : MAX_REJOIN_VISIBLE_MS;
    const delay = Math.min(2000 * Math.pow(2, attempt - 1), limit) * (0.75 + Math.random() * 0.5);

    this.rejoinTimers.set(roomCode, window.setTimeout(() => this.rejoinNow(roomCode, force), delay));
  }

  private rejoinNow(roomCode: string, force = false): void {
    const timer = this.rejoinTimers.get(roomCode);
    if (timer !== undefined) clearTimeout(timer);
    this.rejoinTimers.delete(roomCode);
    if (this.destroyed || !this.signalingClient) return;
    const stillWanted =
      (!!this.invite && (this.invite.roomCode === roomCode || this.invite.linkRoom === roomCode)) ||
      this.standingRooms.has(roomCode) ||
      this.recovery?.roomCode === roomCode ||
      this.pairing?.roomCode === roomCode ||
      this.ownRoom === roomCode ||
      Array.from(this.persistentRooms.entries()).some(
        ([connectionId, code]) =>
          code === roomCode && (!!store.getDoc().connections[connectionId] || this.isAcceptedIntro(connectionId))
      );
    if (!stillWanted) return;
    const present = Array.from(this.sessionRooms.entries()).filter(([, rooms]) => rooms.has(roomCode)).map(([id]) => id);
    // Ein Versuch läuft bereits, etwa weil die Gegenseite schneller war: nicht dazwischenfunken
    if (present.some((id) => this.links.has(id) && !this.links.get(id)!.connected)) {
      this.rejoinTimers.set(roomCode, window.setTimeout(() => this.rejoinNow(roomCode, force), FRESH_LINK_MS));
      return;
    }
    // Alle im Raum sind verbunden oder schon gegangen: Wer zurückkommt, meldet sich von selbst
    if (!force && present.every((id) => this.links.has(id))) return;
    for (const sessionId of Array.from(this.sessionRooms.keys())) this.forgetSession(sessionId, roomCode);
    this.signalingClient.rejoinRoom(roomCode);
  }

  // --- Rückfragen des Abgleichs (SyncHost) ---

  async resolveContact(
    sessionId: string,
    connectionId: string,
    pubKey: string,
    remoteRole?: InviteRole
  ): Promise<ContactDecision> {
    const recoveryLink = this.links.get(sessionId);

    // Verbindung über den Code zum Koppeln: kein Kontakt, nur die Übergabe an genau ein Gerät
    const pairing = this.pairing;
    if (pairing && recoveryLink && this.roomsOf(sessionId).has(pairing.roomCode)) {
      if (pairing.sessionId && pairing.sessionId !== sessionId) return 'reject';
      pairing.sessionId = sessionId;
      return 'pair';
    }

    // Derselbe Schlüssel: ein anderes eigenes Gerät (oder ein zweites Fenster)
    if (connectionId === this.localFingerprint) return pubKey === this.localPubKey ? 'self' : 'reject';

    // Verbindung über den Code einer Wiederherstellung: kein Kontakt, nur die Übergabe
    if (this.recovery && recoveryLink && this.roomsOf(sessionId).has(this.recovery.roomCode)) return 'recovery';

    const existing = store.getDoc().connections[connectionId];
    if (existing && existing.kind !== 'local') return 'known';

    // Beide haben eine Vorstellung angenommen: Der Schlüssel ist bekannt und geprüft
    if (await store.completeIntro(connectionId, pubKey)) {
      this.introSessions.add(sessionId);
      return 'new';
    }

    // Neue Kontakte entstehen nur über eine gerade offene Einladung
    const invite = this.inviteOf(sessionId);
    if (!this.links.has(sessionId) || !invite) return 'reject';
    // Zwei Personen mit demselben Code sollen nicht einander kennenlernen, sondern den, der eingeladen hat
    if (invite.role === 'guest' && remoteRole === 'guest') return 'reject';
    // Der Link nennt, wer einlädt: Niemand sonst darf sich dafür ausgeben
    if (invite.role === 'guest' && invite.hostKey && invite.hostKey !== pubKey) return 'reject';

    const link = this.links.get(sessionId)!;
    const merged = !!invite.mergeLocalId;
    const isNew = await this.addInvited(connectionId, pubKey, invite);
    // Aus einem vorhandenen Eintrag entstanden: Er darf bei einer Ablehnung nicht verschwinden
    link.fresh = isNew && !merged && invite.role === 'guest';
    invite.mergeLocalId = undefined;
    return isNew ? 'new' : 'known';
  }

  onLinked(sessionId: string, connectionId: string, isNew: boolean): void {
    const link = this.links.get(sessionId);
    if (!link) return;
    link.connectionId = connectionId;
    link.settled = true;

    void this.joinPersistentRoom(connectionId).then((roomCode) => {
      this.rejoinAttempts.delete(roomCode);
    });
    for (const room of this.roomsOf(sessionId)) this.rejoinAttempts.delete(room);
    this.failures.delete(connectionId);
    this.reportLinked(link, isNew);
    this.updateReaches();
  }

  /** Meldet eine stehende Verbindung und schließt die Einladung, über die sie entstand */
  private reportLinked(link: Link, isNew: boolean): void {
    const connectionId = link.connectionId;
    if (!connectionId) return;
    const viaIntro = this.introSessions.delete(link.sessionId);
    const invite = this.inviteOf(link.sessionId);
    const viaInvite = !!invite && !viaIntro;
    const fresh = isNew || (!!invite && invite.added === connectionId);
    this.emit({ type: 'linked', connectionId, isNew: fresh, viaInvite, direct: true, ...(viaIntro ? { viaIntro } : {}) });
    // Eine Einladung gilt für genau eine Person
    if (invite?.role === 'host' && invite.secret) void this.cancelInvite(invite.secret);
  }

  onIncompatible(sessionId: string, connectionId: string): void {
    if (connectionId === this.localFingerprint) {
      // Ein eigenes Gerät mit einer zu alten oder zu neuen App
      const link = this.links.get(sessionId);
      if (link) {
        link.own = true;
        link.settled = true;
      }
      this.ownStates.set(sessionId, 'version');
      this.emit({ type: 'own' });
      return;
    }
    const link = this.links.get(sessionId);
    if (link) link.settled = true;
    const invite = this.inviteOf(sessionId);
    if (invite && invite === this.invite) invite.problem = 'incompatible';
    this.emit({ type: 'incompatible', connectionId });
    this.emit({ type: 'invite' });
  }

  /** Die einladende Seite lehnt ab: Jemand anderes hat die Einladung schon angenommen */
  async onRefused(sessionId: string): Promise<void> {
    const link = this.links.get(sessionId);
    const invite = this.inviteOf(sessionId);
    this.refused.set(sessionId, Date.now());
    if (link?.fresh && link.connectionId) {
      const connectionId = link.connectionId;
      // Hier entstand eben ein Kontakt, den die andere Seite nicht hat
      this.teardown(sessionId, false);
      await store.removeConnection(connectionId);
      this.emit({ type: 'refused', connectionId });
      return;
    }
    if (invite && invite === this.invite && !invite.added) {
      invite.problem = 'refused';
      this.emit({ type: 'invite' });
    }
    this.teardown(sessionId, false);
  }

  /** Von der Gegenseite kamen schon Daten: Sie führt den Kontakt also auch */
  onConfirmed(sessionId: string): void {
    const link = this.links.get(sessionId);
    if (link) link.fresh = false;
  }

  onRejected(sessionId: string): void {
    this.refused.set(sessionId, Date.now());
    const link = this.links.get(sessionId);
    if (link) link.settled = true;
    window.setTimeout(() => {
      if (link && this.links.get(sessionId) === link) this.teardown(sessionId, false);
      this.updateReaches();
    }, REJECT_DELAY_MS);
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
      this.failures.delete(connectionId);
      setReach(connectionId, 'unknown');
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
    window.removeEventListener('online', this.handleWake);
    window.removeEventListener('pageshow', this.handleWake);
    document.removeEventListener('visibilitychange', this.handleWake);
    if (this.answersTimer !== null) clearInterval(this.answersTimer);
    if (this.reachTimer !== null) clearTimeout(this.reachTimer);
    this.answersTimer = null;
    this.reachTimer = null;
    for (const timer of this.rejoinTimers.values()) clearTimeout(timer);
    this.rejoinTimers.clear();

    for (const sessionId of Array.from(this.links.keys())) {
      this.teardown(sessionId, false);
    }
    this.persistentRooms.clear();
    this.sessionRooms.clear();
    this.introSessions.clear();
    this.refused.clear();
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
