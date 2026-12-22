// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shorten, createAllowance } from './address.js';
import { createBox } from './box.js';

const PORT = 20000 + Math.floor(Math.random() * 20000);
let server: ChildProcess;

interface Client {
  ws: WebSocket;
  seen: Array<Record<string, unknown>>;
  send: (message: unknown) => void;
  next: (type: string) => Promise<Record<string, unknown>>;
  closed: Promise<void>;
}

async function connect(peerId?: string, secret = 'geheim'): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/signal`);
  const seen: Array<Record<string, unknown>> = [];
  ws.onmessage = (event) => seen.push(JSON.parse(String(event.data)));
  const closed = new Promise<void>((resolve) => (ws.onclose = () => resolve()));
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('keine Verbindung'));
  });
  const client: Client = {
    ws,
    seen,
    closed,
    send: (message) => ws.send(JSON.stringify(message)),
    next: async (type) => {
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const index = seen.findIndex((message) => message.type === type);
        if (index >= 0) return seen.splice(index, 1)[0];
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`${type} kam nicht an`);
    },
  };
  if (peerId) {
    client.send({ type: 'register', peerId, secret });
    await client.next('registered');
  }
  return client;
}

describe('Vermittlungsdienst', () => {
  beforeAll(async () => {
    server = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', STATIC_DIR: 'off', BOX_DIR: '' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    await new Promise<void>((resolve) => server.stdout!.once('data', () => resolve()));
  });
  afterAll(() => void server.kill());

  it('übersteht Nachrichten, die ihn früher beendet haben', async () => {
    const one = await connect();
    one.send({ type: 'register', peerId: { toString: 1 } });
    await one.next('error');
    one.ws.close();

    const two = await connect('peer-nesting-1');
    const three = await connect('peer-nesting-2');
    two.send({ type: 'join-room', roomCode: 'RAUM1' });
    await two.next('room-joined');
    three.send({ type: 'join-room', roomCode: 'RAUM1' });
    await three.next('room-joined');
    const deep = '['.repeat(15000) + ']'.repeat(15000);
    two.ws.send(`{"type":"signal","targetPeerId":"peer-nesting-2","signal":${deep}}`);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect((await fetch(`http://127.0.0.1:${PORT}/healthz`)).status).toBe(200);
    two.ws.close();
    three.ws.close();
  });

  it('ein Gerät bleibt nach dem Netzwechsel in seinen Räumen', async () => {
    const other = await connect('peer-andere');
    other.send({ type: 'join-room', roomCode: 'RAUM2' });
    await other.next('room-joined');

    const old = await connect('peer-wechsel');
    old.send({ type: 'join-room', roomCode: 'RAUM2' });
    await old.next('room-joined');

    const fresh = await connect('peer-wechsel');
    await old.closed;
    fresh.send({ type: 'join-room', roomCode: 'RAUM2' });
    expect((await fresh.next('room-joined')).peers).toEqual(['peer-andere']);

    await new Promise((resolve) => setTimeout(resolve, 100));
    other.send({ type: 'signal', targetPeerId: 'peer-wechsel', signal: 'hallo' });
    expect((await fresh.next('signal')).signal).toBe('hallo');
    fresh.ws.close();
    other.ws.close();
  });

  it('niemand übernimmt eine fremde Kennung', async () => {
    const mine = await connect('peer-meins', 'meins');
    const thief = await connect();
    thief.send({ type: 'register', peerId: 'peer-meins', secret: 'geraten' });
    await thief.next('error');
    expect(mine.ws.readyState).toBe(WebSocket.OPEN);
    mine.ws.close();
    thief.ws.close();
  });
});

describe('Netzadresse', () => {
  it('fasst IPv6-Adressen eines Anschlusses zusammen', () => {
    expect(shorten('2001:0db8:0001:0002:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(shorten('2001:db8:1:2:bbbb:0:0:9')).toBe('2001:db8:1:2::/64');
    expect(shorten('2001:db8::9')).toBe('2001:db8:0:0::/64');
    expect(shorten('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(shorten('192.0.2.7')).toBe('192.0.2.7');
  });

  it('lässt eine Menge auf einmal zu und füllt sich dann langsam', () => {
    const allow = createAllowance(2, 1, 0);
    expect([allow(0), allow(0), allow(0), allow(1000), allow(1000)]).toEqual([true, true, false, true, false]);
  });
});

describe('Postfach', () => {
  const slot = (n: number) => n.toString(16).padStart(32, '0');

  async function ask(box: ReturnType<typeof createBox>, body: unknown, address = '192.0.2.1') {
    const { Readable } = await import('node:stream');
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      url: '/box',
      method: 'POST',
      headers: {},
      socket: { remoteAddress: address },
    });
    let text = '';
    await box.handle(req as never, { writeHead: () => undefined, end: (data: string) => (text = data) } as never);
    return JSON.parse(text) as { put: Record<string, string>; got: Record<string, unknown>; full: string[] };
  }

  it('nennt Fächer, für die kein Platz war, und lässt Überschreiben immer zu', async () => {
    const box = createBox({ limits: { maxSlots: 1 } });
    expect((await ask(box, { put: { [slot(1)]: 'AAAA' } })).full).toEqual([]);
    const second = await ask(box, { put: { [slot(1)]: 'BBBB', [slot(2)]: 'AAAA' } });
    expect(Object.keys(second.put)).toEqual([slot(1)]);
    expect(second.full).toEqual([slot(2)]);
  });

  it('begrenzt neue Fächer je Netzadresse', async () => {
    const box = createBox({ limits: { newSlotsPerHour: 1 } });
    await ask(box, { put: { [slot(1)]: 'AAAA' } });
    expect((await ask(box, { put: { [slot(2)]: 'AAAA' } })).full).toEqual([slot(2)]);
    expect((await ask(box, { put: { [slot(2)]: 'AAAA' } }, '192.0.2.2')).full).toEqual([]);
  });

  it('begrenzt den Umfang, auch nach einem Neustart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'postfach-'));
    try {
      await ask(createBox({ dir, limits: { maxTotalBytes: 6 } }), { put: { [slot(1)]: 'AAAA' } });
      expect(readdirSync(dir)).toEqual([slot(1)]);
      const again = createBox({ dir, limits: { maxTotalBytes: 6 } });
      expect((await ask(again, { put: { [slot(2)]: 'AAAA' } })).full).toEqual([slot(2)]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
