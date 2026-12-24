/**
 * Chat zwischen zwei Geräten.
 *
 * Nachrichten gehen ausschließlich über die direkte, verschlüsselte Verbindung
 * zu einem Gerät des Kontakts. Es gibt keinen anderen Weg, auch nicht über das
 * Postfach. Ist der Kontakt nicht da, wartet die Nachricht auf diesem Gerät und
 * geht hinaus, sobald beide die App geöffnet haben.
 *
 * Ablauf über eine bestehende, ausgewiesene Verbindung:
 *   CHAT_HI      „ich kann chatten“ (ältere Apps schweigen)
 *   CHAT_MSG     eine Nachricht
 *   CHAT_ACK     „gespeichert“, erst danach gilt sie als angekommen
 *   CHAT_TYPING  „ich schreibe gerade“, wird nirgends gespeichert
 */

import type { ChatWireMessage } from '../types';
import { createShelf, type ChatMessage, type ChatShelf } from './db';

export type { ChatMessage } from './db';

export const MAX_TEXT = 4000;
/** So viele Nachrichten bleiben je Kontakt, danach fallen die ältesten weg */
export const MAX_MESSAGES = 2000;
/** So lange gilt „schreibt gerade“ */
const TYPING_MS = 5000;
/** Höchstens so oft melden, dass ich schreibe */
const TYPING_EVERY_MS = 2500;

/** Eine stehende Verbindung zu einem Gerät des Kontakts */
export interface ChatLink {
  send(message: ChatWireMessage): void;
}

interface LinkState {
  peer: string;
  /** Das andere Gerät hat sich mit CHAT_HI gemeldet */
  able: boolean;
  /** Zuletzt verbunden oder zuletzt etwas gehört: Dort sitzt der Mensch */
  activeAt: number;
  sent: Set<string>;
}

export interface ChatOverview {
  peer: string;
  last: ChatMessage;
  unread: number;
}

const keyOf = (peer: string, mine: boolean, id: string) => `${peer}|${mine ? 'm' : 'o'}|${id}`;

function createId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Räumt einen Text auf. null, wenn nichts übrig bleibt oder er zu lang ist. */
export function cleanText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  return trimmed && trimmed.length <= MAX_TEXT ? trimmed : null;
}

export class Chat {
  private threads = new Map<string, ChatMessage[]>();
  private links = new Map<ChatLink, LinkState>();
  private typing = new Map<string, ReturnType<typeof setTimeout>>();
  private typingSentAt = new Map<string, number>();
  private listeners = new Set<() => void>();
  private incomingListeners = new Set<(peer: string) => void>();
  private viewing: string | null = null;
  private version = 0;
  private channel: BroadcastChannel | null = null;
  private loading: Promise<void> | null = null;
  /** Schreiben auf die Ablage streng nacheinander */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private shelf: ChatShelf) {}

  /** Lädt die gespeicherten Chats. Kontakte, die es nicht mehr gibt, werden vergessen. */
  load(isContact: (peer: string) => boolean): Promise<void> {
    this.loading ??= this.run(async () => {
      const orphans: string[] = [];
      for (const message of await this.shelf.all()) {
        if (!isContact(message.peer)) orphans.push(message.key);
        else this.threads.set(message.peer, [...(this.threads.get(message.peer) ?? []), message]);
      }
      for (const messages of this.threads.values()) messages.sort((a, b) => a.order - b.order);
      if (orphans.length > 0) await this.shelf.remove(orphans);
      this.changed();
    });
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      // Ein zweites Fenster derselben App teilt sich die Ablage
      this.channel = new BroadcastChannel('adressbuch-chat');
      this.channel.onmessage = (event) => void this.reload(String(event.data));
    }
    return this.loading;
  }

  // --- Lesen ---

  messages(peer: string): ChatMessage[] {
    return this.threads.get(peer) ?? NONE;
  }

  overview(): ChatOverview[] {
    return Array.from(this.threads.entries())
      .filter(([, messages]) => messages.length > 0)
      .map(([peer, messages]) => ({ peer, last: messages[messages.length - 1], unread: countUnread(messages) }))
      .sort((a, b) => b.last.order - a.last.order);
  }

  unread(peer?: string): number {
    if (peer) return countUnread(this.messages(peer));
    return Array.from(this.threads.values()).reduce((sum, messages) => sum + countUnread(messages), 0);
  }

  isTyping(peer: string): boolean {
    return this.typing.has(peer);
  }

  /** Kann das verbundene Gerät chatten? false auch dann, wenn gerade keines verbunden ist. */
  canReach(peer: string): boolean {
    return this.pick(peer) !== null;
  }

  // --- Schreiben ---

  /** Legt eine Nachricht ab und schickt sie los, sobald es geht. false: Der Text passt nicht. */
  async send(peer: string, text: string): Promise<boolean> {
    const clean = cleanText(text);
    if (!clean) return false;
    const id = createId();
    const now = Date.now();
    await this.run(() => this.store(peer, { key: keyOf(peer, true, id), peer, id, mine: true, text: clean, at: now, order: now }));
    this.typingSentAt.delete(peer);
    this.flush(peer);
    return true;
  }

  /** Meldet dem anderen Gerät, dass ich gerade schreibe */
  sendTyping(peer: string): void {
    const now = Date.now();
    if (now - (this.typingSentAt.get(peer) ?? 0) < TYPING_EVERY_MS) return;
    const link = this.pick(peer);
    if (!link) return;
    this.typingSentAt.set(peer, now);
    link.send({ type: 'CHAT_TYPING' });
  }

  /** Welcher Chat gerade auf dem Bildschirm steht. Er gilt damit als gelesen. */
  async setViewing(peer: string | null): Promise<void> {
    this.viewing = peer;
    if (!peer || this.unread(peer) === 0) return;
    await this.run(async () => {
      const fresh = this.messages(peer).filter((message) => !message.mine && !message.read);
      if (fresh.length === 0) return;
      const updated = fresh.map((message) => ({ ...message, read: true }));
      await this.shelf.put(updated);
      this.replace(peer, updated);
      this.announce(peer);
    });
  }

  /** Löscht den Chat auf diesem Gerät, auch was noch wartet */
  async clear(peer: string): Promise<void> {
    await this.run(async () => {
      const keys = (await this.shelf.of(peer)).map((message) => message.key);
      if (keys.length > 0) await this.shelf.remove(keys);
      this.threads.delete(peer);
      this.announce(peer);
    });
  }

  /** Löscht alle Chats, wenn dieses Gerät ein anderes Adressbuch übernimmt */
  async clearAll(): Promise<void> {
    await this.run(async () => {
      await this.shelf.remove((await this.shelf.all()).map((message) => message.key));
      this.threads.clear();
      this.changed();
    });
  }

  // --- Verbindungen ---

  attach(peer: string, link: ChatLink): void {
    this.links.set(link, { peer, able: false, activeAt: Date.now(), sent: new Set() });
    link.send({ type: 'CHAT_HI' });
  }

  detach(link: ChatLink): void {
    const state = this.links.get(link);
    if (!state) return;
    this.links.delete(link);
    if (!this.pick(state.peer)) this.stopTyping(state.peer);
    // Was hier noch unbestätigt war, geht über ein anderes verbundenes Gerät
    this.flush(state.peer);
    this.changed();
  }

  /** Verarbeitet, was über eine ausgewiesene Verbindung kam */
  async handle(link: ChatLink, message: ChatWireMessage): Promise<void> {
    const state = this.links.get(link);
    if (!state) return;
    state.activeAt = Date.now();
    switch (message.type) {
      case 'CHAT_HI':
        state.able = true;
        this.changed();
        this.flush(state.peer);
        break;
      case 'CHAT_MSG':
        await this.receive(link, state.peer, message);
        break;
      case 'CHAT_ACK':
        await this.acknowledge(state.peer, message.id);
        break;
      case 'CHAT_TYPING':
        this.startTyping(state.peer);
        break;
    }
  }

  private async receive(link: ChatLink, peer: string, message: { id: unknown; text: unknown; at: unknown }): Promise<void> {
    const text = cleanText(message.text);
    if (typeof message.id !== 'string' || !/^[0-9a-f]{32}$/.test(message.id) || !text) return;
    const id = message.id;
    const now = Date.now();
    // Eine Uhr, die vorgeht, soll keine Nachricht aus der Zukunft zeigen
    const at = typeof message.at === 'number' && message.at > 0 && message.at <= now ? message.at : now;
    const key = keyOf(peer, false, id);
    const visible = this.viewing === peer;

    const isNew = await this.run(async () => {
      if (this.messages(peer).some((known) => known.key === key)) return false;
      await this.store(peer, { key, peer, id, mine: false, text, at, order: now, ...(visible ? { read: true } : {}) });
      return true;
    });
    // Erst bestätigen, wenn sie gespeichert ist. Sonst ginge sie verloren.
    link.send({ type: 'CHAT_ACK', id });
    if (!isNew) return;
    this.stopTyping(peer);
    if (!visible) for (const listener of Array.from(this.incomingListeners)) listener(peer);
  }

  private async acknowledge(peer: string, id: unknown): Promise<void> {
    await this.run(async () => {
      const message = this.messages(peer).find((item) => item.mine && item.id === id && !item.delivered);
      if (!message) return;
      const updated = { ...message, delivered: true };
      await this.shelf.put([updated]);
      this.replace(peer, [updated]);
      this.announce(peer);
    });
  }

  /** Das Gerät, an das Nachrichten gehen: genau eines, das zuletzt benutzte */
  private pick(peer: string): ChatLink | null {
    let best: ChatLink | null = null;
    let bestAt = -1;
    for (const [link, state] of this.links) {
      if (state.peer === peer && state.able && state.activeAt >= bestAt) {
        best = link;
        bestAt = state.activeAt;
      }
    }
    return best;
  }

  private flush(peer: string): void {
    const link = this.pick(peer);
    if (!link) return;
    const others = Array.from(this.links.values()).filter((state) => state.peer === peer);
    for (const message of this.messages(peer)) {
      if (!message.mine || message.delivered || others.some((state) => state.sent.has(message.id))) continue;
      this.links.get(link)!.sent.add(message.id);
      link.send({ type: 'CHAT_MSG', id: message.id, text: message.text, at: message.at });
    }
  }

  // --- Ablage ---

  private async store(peer: string, message: ChatMessage): Promise<void> {
    const before = this.messages(peer);
    const last = before[before.length - 1];
    // Zwei Nachrichten in derselben Millisekunde behalten ihre Reihenfolge
    const entry = last && message.order <= last.order ? { ...message, order: last.order + 1 } : message;
    await this.shelf.put([entry]);
    const next = [...before, entry];
    const surplus = next.splice(0, Math.max(0, next.length - MAX_MESSAGES));
    if (surplus.length > 0) await this.shelf.remove(surplus.map((item) => item.key));
    this.threads.set(peer, next);
    this.announce(peer);
  }

  private replace(peer: string, updated: ChatMessage[]): void {
    const byKey = new Map(updated.map((message) => [message.key, message]));
    this.threads.set(peer, this.messages(peer).map((message) => byKey.get(message.key) ?? message));
  }

  private async reload(peer: string): Promise<void> {
    await this.run(async () => {
      const messages = (await this.shelf.of(peer)).sort((a, b) => a.order - b.order);
      this.threads.set(peer, messages);
      this.changed();
    });
    this.flush(peer);
    if (this.viewing === peer) await this.setViewing(peer);
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  // --- „schreibt gerade“ und Benachrichtigungen ---

  private startTyping(peer: string): void {
    clearTimeout(this.typing.get(peer));
    this.typing.set(peer, setTimeout(() => this.stopTyping(peer), TYPING_MS));
    this.changed();
  }

  private stopTyping(peer: string): void {
    const timer = this.typing.get(peer);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.typing.delete(peer);
    this.changed();
  }

  private announce(peer: string): void {
    this.channel?.postMessage(peer);
    this.changed();
  }

  private changed(): void {
    this.version++;
    for (const listener of Array.from(this.listeners)) listener();
  }

  /** Zähler, der sich mit jeder Änderung erhöht */
  getVersion = (): number => this.version;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Meldet neue Nachrichten, deren Chat gerade nicht offen ist */
  onIncoming(listener: (peer: string) => void): () => void {
    this.incomingListeners.add(listener);
    return () => {
      this.incomingListeners.delete(listener);
    };
  }
}

const NONE: ChatMessage[] = [];

function countUnread(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => sum + (message.mine || message.read ? 0 : 1), 0);
}

export const chat = new Chat(createShelf());
