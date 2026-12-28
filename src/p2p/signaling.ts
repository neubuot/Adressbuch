/**
 * WebSocket-Client für den Vermittlungsdienst (Signaling).
 *
 * Der Dienst vermittelt nur den Verbindungsaufbau zwischen zwei Geräten;
 * Kontaktdaten laufen nie darüber. Der Client hält die Verbindung selbst
 * aufrecht: Er verbindet sich nach Abbrüchen erneut und tritt allen Räumen
 * wieder bei, damit die Oberfläche sich darum nicht kümmern muss.
 */

import { createNonce } from '../utils/crypto';

export type SignalingEventType =
  | 'registered'
  | 'room-joined'
  | 'peer-joined'
  | 'peer-left'
  | 'signal'
  | 'pong'
  | 'error';

export interface SignalingEvent {
  type: SignalingEventType;
  [key: string]: unknown;
}

export type SignalingStatus = 'connecting' | 'online' | 'offline';

const MAX_RECONNECT_DELAY_MS = 30000;
const STABLE_MS = 30000;
/** So lange darf der Aufbau der Leitung zum Dienst dauern */
const OPEN_TIMEOUT_MS = 10000;
/** So lange wartet eine Nachfrage auf ein Lebenszeichen des Dienstes */
const PONG_TIMEOUT_MS = 4000;
const PING_INTERVAL_MS = 25000;

export class SignalingClient {
  private ws: WebSocket | null = null;
  private peerId: string;
  private listeners: Map<SignalingEventType, Array<(event: SignalingEvent) => void>> = new Map();
  private statusListeners: Array<(status: SignalingStatus) => void> = [];
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private stableTimer: number | null = null;
  private rooms = new Set<string>();
  private stopped = false;
  private openTimer: number | null = null;
  private pingTimer: number | null = null;
  private pongTimer: number | null = null;
  /** Der Dienst beantwortet Nachfragen. Ältere Fassungen tun das nicht. */
  private answersPing = false;
  /** Nur wer dieses Geheimnis kennt, darf die Kennung dieses Geräts weiterführen */
  private readonly secret = createNonce();
  private status: SignalingStatus = 'connecting';

  constructor(
    private url: string,
    peerId: string
  ) {
    this.peerId = peerId;
  }

  /**
   * Startet die Verbindung. Schlägt der erste Versuch fehl, wird im
   * Hintergrund weiter versucht; die App bleibt ohne Dienst benutzbar.
   */
  start(): void {
    this.stopped = false;
    window.addEventListener('online', this.handleBrowserOnline);
    this.open();
  }

  private handleBrowserOnline = (): void => this.wake();

  /**
   * Die App ist wieder vorn oder das Netz hat gewechselt. Handys kappen im
   * Hintergrund Leitungen, ohne dass der Browser es meldet: Deshalb fragt die
   * App nach und baut neu auf, wenn nichts zurückkommt.
   */
  wake(): void {
    if (this.stopped) return;
    if (this.isConnected()) {
      this.ping();
      return;
    }
    // Ein Aufbau, der schon läuft, hat seine eigene Frist
    if (this.ws) return;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.open();
  }

  private ping(): void {
    if (!this.isConnected()) return;
    this.sendRaw({ type: 'ping' });
    if (!this.answersPing || this.pongTimer !== null) return;
    this.pongTimer = window.setTimeout(() => {
      this.pongTimer = null;
      this.reconnectAttempts = 0;
      this.dropSocket();
    }, PONG_TIMEOUT_MS);
  }

  /** Gibt die jetzige Leitung auf und baut gleich eine neue auf */
  private dropSocket(): void {
    const socket = this.ws;
    this.ws = null;
    this.clearLineTimers();
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }
    if (this.stopped) return;
    this.setStatus('offline');
    this.clearReconnectTimer();
    this.open();
  }

  private clearLineTimers(): void {
    this.clearStableTimer();
    if (this.openTimer !== null) clearTimeout(this.openTimer);
    if (this.pongTimer !== null) clearTimeout(this.pongTimer);
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.openTimer = null;
    this.pongTimer = null;
    this.pingTimer = null;
  }

  private open(): void {
    if (this.stopped) return;
    this.setStatus(this.status === 'online' ? 'online' : 'connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch (error) {
      console.warn('Vermittlungsdienst nicht erreichbar', error);
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;
    this.openTimer = window.setTimeout(() => {
      this.openTimer = null;
      if (this.ws !== socket || socket.readyState === WebSocket.OPEN) return;
      // Hängt der Aufbau, gilt er als gescheitert; der nächste Versuch folgt mit Abstand
      this.ws = null;
      socket.onclose = null;
      socket.close();
      this.setStatus('offline');
      this.scheduleReconnect();
    }, OPEN_TIMEOUT_MS);

    socket.onopen = () => {
      if (this.ws !== socket) return;
      if (this.openTimer !== null) clearTimeout(this.openTimer);
      this.openTimer = null;
      // Erst eine Verbindung, die hält, setzt die Wartezeit zurück
      this.stableTimer = window.setTimeout(() => {
        this.reconnectAttempts = 0;
      }, STABLE_MS);
      this.sendRaw({ type: 'register', peerId: this.peerId, secret: this.secret });
      // Nach jedem (Wieder-)Verbinden allen Räumen erneut beitreten
      for (const roomCode of this.rooms) {
        this.sendRaw({ type: 'join-room', roomCode });
      }
      this.setStatus('online');
      this.ping();
      this.pingTimer = window.setInterval(() => {
        if (document.visibilityState !== 'hidden') this.ping();
      }, PING_INTERVAL_MS);
    };

    socket.onmessage = (event) => {
      // Jede Nachricht ist ein Lebenszeichen
      if (this.pongTimer !== null) clearTimeout(this.pongTimer);
      this.pongTimer = null;
      try {
        this.handleMessage(JSON.parse(event.data));
      } catch (error) {
        console.error('Nachricht des Vermittlungsdienstes nicht lesbar', error);
      }
    };

    socket.onerror = () => {
      // onclose folgt immer und übernimmt das erneute Verbinden
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearLineTimers();
      if (this.stopped) return;
      this.setStatus('offline');
      this.scheduleReconnect();
    };
  }

  /**
   * Trennt die Verbindung dauerhaft (kein erneutes Verbinden).
   */
  disconnect(): void {
    this.stopped = true;
    window.removeEventListener('online', this.handleBrowserOnline);
    this.clearReconnectTimer();
    this.clearLineTimers();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.setStatus('offline');
  }

  /**
   * Tritt einem Raum bei. Ist der Dienst gerade nicht erreichbar, wird der
   * Beitritt nachgeholt, sobald die Verbindung steht.
   */
  joinRoom(roomCode: string): void {
    if (this.rooms.has(roomCode)) return;
    this.rooms.add(roomCode);
    if (this.isConnected()) {
      this.sendRaw({ type: 'join-room', roomCode });
    }
  }

  /**
   * Verlässt einen Raum.
   */
  leaveRoom(roomCode: string): void {
    if (!this.rooms.delete(roomCode)) return;
    if (this.isConnected()) {
      this.sendRaw({ type: 'leave-room', roomCode });
    }
  }

  /**
   * Sendet ein WebRTC-Signal an ein anderes Gerät
   */
  sendSignal(targetPeerId: string, signal: unknown): void {
    this.sendRaw({ type: 'signal', targetPeerId, signal });
  }

  private sendRaw(message: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  /** Betritt einen Raum neu; das stößt auf beiden Seiten einen neuen Versuch an */
  rejoinRoom(roomCode: string): void {
    this.leaveRoom(roomCode);
    this.joinRoom(roomCode);
  }

  private handleMessage(message: SignalingEvent): void {
    if (message.type === 'pong') this.answersPing = true;
    const listeners = this.listeners.get(message.type);
    if (listeners) {
      listeners.forEach((listener) => listener(message));
    }
  }

  on(type: SignalingEventType, listener: (event: SignalingEvent) => void): () => void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type)!.push(listener);

    return () => {
      const listeners = this.listeners.get(type);
      if (listeners) {
        const index = listeners.indexOf(listener);
        if (index !== -1) listeners.splice(index, 1);
      }
    };
  }

  onStatus(listener: (status: SignalingStatus) => void): () => void {
    this.statusListeners.push(listener);
    return () => {
      const index = this.statusListeners.indexOf(listener);
      if (index !== -1) this.statusListeners.splice(index, 1);
    };
  }

  getStatus(): SignalingStatus {
    return this.status;
  }

  private setStatus(status: SignalingStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.statusListeners.forEach((listener) => listener(status));
  }

  private clearStableTimer(): void {
    if (this.stableTimer !== null) clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    this.reconnectAttempts++;
    // Mit Zufall gestreut, damit nach einem Neustart des Dienstes nicht alle im selben Takt kommen
    const delay =
      Math.min(1000 * Math.pow(2, this.reconnectAttempts - 1), MAX_RECONNECT_DELAY_MS) * (0.5 + Math.random());
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}
