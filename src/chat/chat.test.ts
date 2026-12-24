import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatWireMessage } from '../types';
import { generateKeyPair } from '../utils/crypto';
import { Chat, MAX_MESSAGES, MAX_TEXT, cleanText, type ChatLink, type ChatMessage } from './chat';
import type { ChatShelf } from './db';
import { safetyNumber } from './safety';
import { isBigEmoji, splitLinks, timeLabel, toBubbles } from './text';

function memoryShelf(start: ChatMessage[] = []): ChatShelf & { rows: Map<string, ChatMessage>; broken: boolean } {
  const rows = new Map(start.map((row) => [row.key, row]));
  return {
    rows,
    broken: false,
    async all() {
      return [...rows.values()];
    },
    async of(peer) {
      return [...rows.values()].filter((row) => row.peer === peer);
    },
    async put(messages) {
      if (this.broken) throw new Error('Speicher voll');
      messages.forEach((row) => rows.set(row.key, row));
    },
    async remove(keys) {
      keys.forEach((key) => rows.delete(key));
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Eine Leitung zwischen zwei Chats. `cut` trennt sie, `lose` verschluckt Nachrichten. */
function connect(a: Chat, b: Chat, lose: (message: ChatWireMessage) => boolean = () => false) {
  const seen: ChatWireMessage[] = [];
  let up = true;
  const wire = (to: () => [Chat, ChatLink]): ChatLink => ({
    send(message) {
      seen.push(message);
      if (!up || lose(message)) return;
      const [chat, link] = to();
      // Wie im Abgleich: Ein Fehler beendet die Verbindung nicht
      queueMicrotask(() => void chat.handle(link, message).catch(() => undefined));
    },
  });
  const linkA: ChatLink = wire(() => [b, linkB]);
  const linkB: ChatLink = wire(() => [a, linkA]);
  a.attach('ben', linkA);
  b.attach('anna', linkB);
  // Die Begrüßung von Anna kam an, bevor Bens Seite so weit war
  linkA.send({ type: 'CHAT_HI' });
  return {
    seen,
    linkA,
    linkB,
    cut() {
      up = false;
      a.detach(linkA);
      b.detach(linkB);
    },
  };
}

const texts = (chat: Chat, peer: string) => chat.messages(peer).map((message) => message.text);

afterEach(() => {
  vi.useRealTimers();
});

describe('Chat zwischen zwei Geräten', () => {
  it('überträgt Nachrichten und bestätigt sie erst, wenn sie gespeichert sind', async () => {
    const [shelfA, shelfB] = [memoryShelf(), memoryShelf()];
    const [anna, ben] = [new Chat(shelfA), new Chat(shelfB)];
    connect(anna, ben);
    await settle();
    shelfB.broken = true;
    await anna.send('ben', 'Hallo');
    await settle();
    expect(anna.messages('ben')[0].delivered).toBeUndefined();
    expect(texts(ben, 'anna')).toEqual([]);

    shelfB.broken = false;
    await anna.send('ben', 'Noch da?');
    await settle();
    expect(texts(ben, 'anna')).toEqual(['Noch da?']);
    expect(anna.messages('ben')[1].delivered).toBe(true);
    expect(ben.unread('anna')).toBe(1);
  });

  it('hält Nachrichten auf dem eigenen Gerät zurück, bis eine Verbindung steht', async () => {
    const shelf = memoryShelf();
    const anna = new Chat(shelf);
    const ben = new Chat(memoryShelf());
    await anna.send('ben', 'eins');
    await anna.send('ben', 'zwei');
    expect(shelf.rows.size).toBe(2);
    connect(anna, ben);
    await settle();
    expect(texts(ben, 'anna')).toEqual(['eins', 'zwei']);
    expect(anna.messages('ben').every((message) => message.delivered)).toBe(true);
  });

  it('wiederholt Unbestätigtes nach einem Abbruch, ohne dass es doppelt erscheint', async () => {
    const [anna, ben] = [new Chat(memoryShelf()), new Chat(memoryShelf())];
    const first = connect(anna, ben, (message) => message.type === 'CHAT_ACK');
    await settle();
    await anna.send('ben', 'Hallo');
    await settle();
    expect(anna.messages('ben')[0].delivered).toBeUndefined();
    first.cut();
    connect(anna, ben);
    await settle();
    expect(texts(ben, 'anna')).toEqual(['Hallo']);
    expect(ben.unread()).toBe(1);
    expect(anna.messages('ben')[0].delivered).toBe(true);
  });

  it('schickt einer App ohne Chat nichts', async () => {
    const anna = new Chat(memoryShelf());
    const sent: ChatWireMessage[] = [];
    anna.attach('ben', { send: (message) => void sent.push(message) });
    await anna.send('ben', 'Hallo');
    anna.sendTyping('ben');
    expect(sent.map((message) => message.type)).toEqual(['CHAT_HI']);
    expect(anna.canReach('ben')).toBe(false);
  });

  it('schreibt nur an ein Gerät, an das zuletzt benutzte, und bei dessen Ausfall an das andere', async () => {
    const anna = new Chat(memoryShelf());
    const phone: string[] = [];
    const pc: string[] = [];
    const link = (log: string[]): ChatLink => ({ send: (message) => void (message.type === 'CHAT_MSG' && log.push(message.text)) });
    const [phoneLink, pcLink] = [link(phone), link(pc)];
    vi.useFakeTimers({ toFake: ['Date'] });
    anna.attach('ben', phoneLink);
    anna.attach('ben', pcLink);
    await anna.handle(phoneLink, { type: 'CHAT_HI' });
    vi.advanceTimersByTime(1000);
    await anna.handle(pcLink, { type: 'CHAT_HI' });
    vi.advanceTimersByTime(1000);
    await anna.handle(phoneLink, { type: 'CHAT_TYPING' });
    await anna.send('ben', 'an das Handy');
    expect([phone, pc]).toEqual([['an das Handy'], []]);
    anna.detach(phoneLink);
    expect(pc).toEqual(['an das Handy']);
  });

  it('nimmt eine Bestätigung nur vom richtigen Kontakt an', async () => {
    const anna = new Chat(memoryShelf());
    await anna.send('ben', 'Hallo');
    const carla: ChatLink = { send: () => undefined };
    anna.attach('carla', carla);
    await anna.handle(carla, { type: 'CHAT_ACK', id: anna.messages('ben')[0].id });
    expect(anna.messages('ben')[0].delivered).toBeUndefined();
  });

  it('verwirft Unbrauchbares und lässt keine Nachricht aus der Zukunft zu', async () => {
    const anna = new Chat(memoryShelf());
    const link: ChatLink = { send: () => undefined };
    anna.attach('ben', link);
    const id = 'a'.repeat(32);
    for (const bad of [{ id: 'x', text: 'a' }, { id, text: '  ' }, { id, text: 7 }, { id, text: 'x'.repeat(MAX_TEXT + 1) }]) {
      await anna.handle(link, { type: 'CHAT_MSG', at: 1, ...bad } as ChatWireMessage);
    }
    expect(texts(anna, 'ben')).toEqual([]);
    await anna.handle(link, { type: 'CHAT_MSG', id, text: 'Hallo', at: Date.now() + 1e9 });
    expect(anna.messages('ben')[0].at).toBeLessThanOrEqual(Date.now());
  });

  it('zählt Ungelesenes, meldet es und vergisst es beim Öffnen', async () => {
    const shelf = memoryShelf();
    const [anna, ben] = [new Chat(memoryShelf()), new Chat(shelf)];
    connect(anna, ben);
    const incoming = vi.fn();
    ben.onIncoming(incoming);
    await anna.send('ben', 'eins');
    await settle();
    expect(incoming).toHaveBeenCalledWith('anna');
    expect(ben.unread()).toBe(1);
    await ben.setViewing('anna');
    expect(ben.unread()).toBe(0);
    expect([...shelf.rows.values()][0].read).toBe(true);
    await anna.send('ben', 'zwei');
    await settle();
    expect(ben.unread()).toBe(0);
    expect(incoming).toHaveBeenCalledTimes(1);
  });

  it('löscht wirklich und lädt nur Chats mit bestehenden Kontakten', async () => {
    const shelf = memoryShelf();
    const anna = new Chat(shelf);
    await anna.send('ben', 'eins');
    await anna.send('carla', 'zwei');
    await anna.send('dora', 'drei');
    await anna.clear('ben');
    expect([...shelf.rows.values()].map((row) => row.peer)).toEqual(['carla', 'dora']);
    const again = new Chat(shelf);
    await again.load((peer) => peer === 'carla');
    expect(again.overview().map((thread) => thread.peer)).toEqual(['carla']);
    expect(shelf.rows.size).toBe(1);
  });

  it('begrenzt den Verlauf und zeigt, dass jemand schreibt', async () => {
    const old = Array.from({ length: MAX_MESSAGES }, (_, order): ChatMessage => ({
      key: `ben|o|${order}`, peer: 'ben', id: String(order), mine: false, text: String(order), at: order, order, read: true,
    }));
    const shelf = memoryShelf(old);
    const anna = new Chat(shelf);
    await anna.load(() => true);
    await anna.send('ben', 'neu');
    expect(shelf.rows.size).toBe(MAX_MESSAGES);
    expect(anna.messages('ben')[0].text).toBe('1');

    const link: ChatLink = { send: () => undefined };
    anna.attach('ben', link);
    vi.useFakeTimers();
    await anna.handle(link, { type: 'CHAT_TYPING' });
    expect(anna.isTyping('ben')).toBe(true);
    vi.advanceTimersByTime(6000);
    expect(anna.isTyping('ben')).toBe(false);
  });
});

describe('Sicherheitszahl', () => {
  it('ist auf beiden Seiten gleich und bei einem anderen Schlüssel anders', async () => {
    const [a, b, c] = await Promise.all([generateKeyPair(), generateKeyPair(), generateKeyPair()]);
    const number = await safetyNumber(a.publicKey, b.publicKey);
    expect(number.join(' ')).toMatch(/^(\d{5} ){5}\d{5}$/);
    expect(await safetyNumber(b.publicKey, a.publicKey)).toEqual(number);
    expect(await safetyNumber(a.publicKey, c.publicKey)).not.toEqual(number);
  });
});

describe('Darstellung', () => {
  const message = (order: number, mine: boolean, at = order): ChatMessage => ({
    key: `${order}`, peer: 'ben', id: '', mine, text: '', at, order,
  });

  it('macht nur Webadressen zu Links', () => {
    expect(splitLinks('Schau: https://example.org/a?b=1. Gut?')).toEqual([
      { text: 'Schau: ' },
      { text: 'https://example.org/a?b=1', href: 'https://example.org/a?b=1' },
      { text: '. Gut?' },
    ]);
    expect(splitLinks('javascript:alert(1) <b>x</b>')).toEqual([{ text: 'javascript:alert(1) <b>x</b>' }]);
  });

  it('gruppiert, setzt Tage und nennt die Schreibzeit, wenn eine Nachricht gewartet hat', () => {
    const now = new Date(2026, 11, 24, 12, 0).getTime();
    const yesterday = new Date(2026, 11, 23, 12, 0).getTime();
    const bubbles = toBubbles([message(yesterday, true), message(now, false), message(now + 1000, false)], now);
    expect(bubbles.map((bubble) => bubble.day)).toEqual(['Gestern', 'Heute', undefined]);
    expect(bubbles.map((bubble) => [bubble.first, bubble.last])).toEqual([[true, true], [true, false], [false, true]]);
    expect(timeLabel(message(now, false))).toBe('12:00');
    expect(timeLabel(message(now, false, now - 3_600_000))).toBe('12:00 · geschrieben 11:00');
  });

  it('räumt Texte auf und erkennt reine Emojis', () => {
    expect(cleanText('  a\r\nb  ')).toBe('a\nb');
    expect(['👋', '❤️', '👍🏽👍🏽', '1', 'ok 👋'].map(isBigEmoji)).toEqual([true, true, true, false, false]);
  });
});
