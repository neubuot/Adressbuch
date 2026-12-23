// @vitest-environment node
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hash } from '../src/utils/hash';
import { rootOf } from '../src/handshake/format';
import { createAnchor, nextRun } from './anchor.js';

const HOUR = 60 * 60 * 1000;
const NOON = Date.UTC(2026, 11, 23, 12);

/** Nachgestellte Doichain-API: nichts davon berührt die echte Kette */
function fakeChain() {
  const calls: Array<{ method: string; url: string; key?: string; body?: { hash: string; note?: string } }> = [];
  const state = { create: 201 as number | 'offline', confirmed: false, confirmations: 6, known: true };
  const request = async (url: string, options: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push({ method: options.method, url, key: options.headers['X-API-Key'], body: options.body ? JSON.parse(options.body) : undefined });
    if (state.create === 'offline') throw new Error('keine Verbindung');
    if (options.method === 'POST') return new Response('{}', { status: state.create });
    const first = state.confirmed ? { height: 445100, block_time: NOON / 1000 + 50000, txid: 'ab'.repeat(32) } : undefined;
    return Response.json({ status: state.confirmed ? 'confirmed' : state.known ? 'pending' : 'unknown', confirmations: state.confirmations, first_anchored: first });
  };
  return { calls, state, request: request as unknown as typeof fetch, posts: () => calls.filter((call) => call.method === 'POST') };
}

describe('Sammelstelle für Handschläge', () => {
  let dir: string;
  let now: number;
  let chain: ReturnType<typeof fakeChain>;
  let anchor: ReturnType<typeof createAnchor>;
  let server: Server;

  const open = (options = {}) =>
    createAnchor({ dir, apiKey: 'nur-ein-test', apiUrl: 'http://doichain.test', now: () => now, request: chain.request, ...options });
  const ask = async (hashes: unknown, headers: Record<string, string> = {}) => {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/anchor`, { method: 'POST', body: JSON.stringify({ hashes }), headers });
    return { status: response.status, body: await response.json() };
  };

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    dir = mkdtempSync(path.join(tmpdir(), 'handschlag-'));
    now = NOON;
    chain = fakeChain();
    anchor = open();
    server = createServer((req, res) => void anchor.handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('sammelt bis zur Nacht, verankert eine Wurzel und gibt nachrechenbare Wege heraus', async () => {
    const hashes = await Promise.all(['a', 'b', 'c'].map(sha256Hash));
    expect((await ask(hashes)).body).toEqual({ active: true, proofs: {}, waiting: hashes });
    await ask([hashes[0]]);
    await anchor.tick();
    expect(chain.calls).toHaveLength(0);

    now = NOON + 14 * HOUR;
    await anchor.tick();
    expect(chain.posts()).toHaveLength(1);
    const [{ url, key, body }] = chain.posts();
    expect(url).toBe('http://doichain.test/v1/poe');
    expect(key).toBe('nur-ein-test');
    // Auf der Kette stehen nur die Wurzel und ein allgemeiner Hinweis
    expect(Object.keys(body!).sort()).toEqual(['hash', 'note']);
    expect(hashes).not.toContain(body!.hash);
    expect((await ask(hashes)).body.waiting).toEqual(hashes);

    // Ein Block allein genügt noch nicht
    chain.state.confirmed = true;
    chain.state.confirmations = 1;
    now += HOUR;
    await anchor.tick();
    expect((await ask(hashes)).body.waiting).toEqual(hashes);
    chain.state.confirmations = 6;
    now += HOUR;
    await anchor.tick();
    const { proofs } = (await ask(hashes)).body;
    for (const hash of hashes) {
      expect(proofs[hash]).toMatchObject({ root: body!.hash, block: 445100, txid: 'ab'.repeat(32) });
      expect(await rootOf(hash, proofs[hash].path)).toBe(body!.hash);
    }
    // Ohne Neues auch kein neuer Eintrag
    now += 48 * HOUR;
    await anchor.tick();
    expect(chain.posts()).toHaveLength(1);
  });

  it('übersteht einen Neustart an jeder Stelle, ohne doppelt zu verankern', async () => {
    const [first, second] = await Promise.all(['a', 'b'].map(sha256Hash));
    await ask([first]);
    anchor = open();
    expect(anchor.count().waiting).toBe(1);

    now = NOON + 14 * HOUR;
    chain.state.create = 'offline';
    await anchor.tick();
    await ask([second]);
    const root = readdirSync(dir).find((name) => name.endsWith('.json'))!.slice(0, 64);

    anchor = open();
    expect(anchor.count()).toEqual({ waiting: 1, batches: 1 });
    // Die Antwort ging verloren, der Eintrag besteht aber schon
    chain.state.create = 409;
    await anchor.tick();
    chain.state.confirmed = true;
    now += HOUR;
    await anchor.tick();
    anchor = open();
    const { body } = await ask([first, second]);
    expect(body.proofs[first].root).toBe(root);
    expect(body.waiting).toEqual([second]);
    expect(new Set(chain.posts().map((call) => call.body!.hash))).toEqual(new Set([root]));
  });

  it('versucht es nach einer Ablehnung später wieder, aber nicht ständig', async () => {
    await ask([await sha256Hash('a')]);
    now = NOON + 14 * HOUR;
    chain.state.create = 503;
    await anchor.tick();
    now += 60_000;
    await anchor.tick();
    expect(chain.posts()).toHaveLength(1);
    now += HOUR;
    chain.state.create = 201;
    await anchor.tick();
    expect(chain.posts()).toHaveLength(2);
    // Kommt der Eintrag nie in einen Block, wird er noch einmal eingereicht
    chain.state.known = false;
    now += 7 * HOUR;
    await anchor.tick();
    await anchor.tick();
    expect(chain.posts()).toHaveLength(3);
    expect(new Set(chain.posts().map((call) => call.body!.hash)).size).toBe(1);
  });

  it('ohne Schlüssel oder Ordner wird nur gesammelt, und der Schlüssel landet in keiner Datei', async () => {
    const hash = await sha256Hash('a');
    for (const options of [{ apiKey: '' }, { dir: '' }]) {
      now = NOON;
      anchor = open(options);
      expect((await ask([hash])).body.active).toBe(false);
      now += 48 * HOUR;
      await anchor.tick();
    }
    expect(chain.calls).toHaveLength(0);
    now = NOON;
    anchor = open();
    now += 48 * HOUR;
    await anchor.tick();
    expect(chain.posts()).toHaveLength(1);
    for (const name of readdirSync(dir)) expect(readFileSync(path.join(dir, name), 'utf8')).not.toContain('nur-ein-test');
  });

  it('weist Unsinn und Übermaß ab', async () => {
    expect((await ask('kein Feld')).status).toBe(400);
    expect((await ask(['zu kurz'])).status).toBe(400);
    expect((await ask(Array(101).fill('a'.repeat(64)))).status).toBe(400);
    anchor = open({ limits: { newPerHour: 2, ratePerMinute: 3 } });
    const hashes = await Promise.all(['a', 'b', 'c'].map(sha256Hash));
    const from = { 'X-Forwarded-For': '192.0.2.7' };
    expect((await ask(hashes, from)).body.waiting).toEqual(hashes.slice(0, 2));
    await ask([], from);
    await ask([], from);
    expect((await ask([], from)).status).toBe(429);
    expect((await ask([hashes[2]], { 'X-Forwarded-For': '192.0.2.8' })).body.waiting).toEqual([hashes[2]]);
  });

  it('rechnet die nächste Nachtstunde richtig aus', () => {
    expect(nextRun(NOON, 2)).toBe(NOON + 14 * HOUR);
    expect(nextRun(Date.UTC(2026, 11, 23, 1), 2)).toBe(Date.UTC(2026, 11, 23, 2));
    expect(nextRun(Date.UTC(2026, 11, 23, 2), 2)).toBe(Date.UTC(2026, 11, 24, 2));
  });
});
