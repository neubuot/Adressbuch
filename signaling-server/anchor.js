/**
 * Sammelstelle für Handschläge.
 *
 * Zwei Geräte reichen die Prüfsumme eines Belegs ein, den beide unterschrieben
 * haben. Der Dienst sieht nur diese 64 Zeichen. In ihr steckt ein Zufallswert,
 * deshalb lässt sich der Inhalt auch nicht durch Ausprobieren finden.
 *
 * Einmal am Tag fasst der Dienst alles Wartende zu einem Baum aus Prüfsummen
 * zusammen und lässt dessen Wurzel in der Doichain verankern. Ein Eintrag je
 * Tag genügt, egal wie viele Handschläge es waren. Zu jeder Prüfsumme gibt er
 * danach den Rechenweg bis zur Wurzel heraus. Die Geräte rechnen ihn nach, sie
 * müssen dem Dienst also nicht glauben.
 *
 * Aufbau des Baums:
 *   Blatt     SHA-256(0x00 || Prüfsumme)
 *   Knoten    SHA-256(0x01 || links || rechts)
 *   Die Blätter sind nach der Prüfsumme sortiert. Bleibt eines übrig, rückt es
 *   unverändert in die nächste Ebene.
 *
 * Schnittstelle: POST /anchor mit JSON { "hashes": ["<64 Hexzeichen>", …] }
 * Antwort
 *   { "active": true, "proofs": { "<prüfsumme>": { root, path, block, time, txid } },
 *     "waiting": ["<prüfsumme>", …] }
 * "active" ist false, solange kein Zugang zur Doichain eingerichtet ist. Was
 * weder in "proofs" noch in "waiting" steht, wurde nicht angenommen und ist
 * später noch einmal einzureichen.
 *
 * Ablage: `wartend` enthält je Zeile eine Prüfsumme und die Zeit. Jeder
 * Sammelnachweis ist eine Datei `<wurzel>.json`. Sie wird geschrieben, bevor
 * etwas an die Doichain geht. Ein Abbruch führt so nie zu einem Eintrag, dessen
 * Rechenwege verloren sind.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { clientAddress } from './address.js';
import { readBody } from './box.js';

const HASH = /^[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 60 * 1000;

export const ANCHOR_DEFAULTS = {
  /** Prüfsummen je Anfrage */
  maxHashes: 100,
  maxBodyBytes: 16 * 1024,
  /** Anfragen je Netzadresse und Minute */
  ratePerMinute: 60,
  /** Neue Prüfsummen je Netzadresse und Stunde */
  newPerHour: 300,
  /** Neue Prüfsummen insgesamt, die auf den nächsten Nachweis warten dürfen */
  maxWaiting: 50000,
  /** Prüfsummen insgesamt */
  maxTotal: 300000,
  /** So lange gibt der Dienst Rechenwege heraus. Die Geräte bewahren sie selbst auf. */
  keepDays: 400,
  /** Abstand nach einem Fehlschlag */
  retryMs: 15 * 60 * 1000,
  /** Abstand der Nachfragen, ob ein Eintrag bestätigt ist */
  pollMs: 5 * 60 * 1000,
  /** Erst dann gilt ein Block als endgültig, denn die Geräte speichern ihn für immer */
  minConfirmations: 6,
  /** Ist ein Eintrag so lange unbekannt, wird er neu eingereicht */
  resendMs: 6 * 60 * 60 * 1000,
};

const sha256 = (...parts) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const LEAF = Buffer.from([0]);
const NODE = Buffer.from([1]);

/** Baut den Baum. Gibt die Wurzel und zu jeder Prüfsumme den Rechenweg zurück. */
export function buildTree(hashes) {
  const sorted = [...new Set(hashes)].sort();
  if (sorted.length === 0) throw new Error('Nichts zu sammeln');
  const paths = new Map(sorted.map((hash) => [hash, []]));
  let level = sorted.map((hash) => ({ value: sha256(LEAF, Buffer.from(hash, 'hex')), leaves: [hash] }));
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1];
      if (!right) {
        next.push(left);
        continue;
      }
      const [leftHex, rightHex] = [left.value.toString('hex'), right.value.toString('hex')];
      for (const leaf of left.leaves) paths.get(leaf).push({ side: 'r', hash: rightHex });
      for (const leaf of right.leaves) paths.get(leaf).push({ side: 'l', hash: leftHex });
      next.push({ value: sha256(NODE, left.value, right.value), leaves: left.leaves.concat(right.leaves) });
    }
    level = next;
  }
  return { root: level[0].value.toString('hex'), paths };
}

/** Die nächste volle Stunde `hour` (UTC) nach einem Zeitpunkt */
export function nextRun(since, hour) {
  const date = new Date(since);
  const run = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour);
  return run > since ? run : run + DAY_MS;
}

function writeSafely(file, content) {
  const temp = `${file}.tmp`;
  const handle = fs.openSync(temp, 'w', 0o600);
  try {
    fs.writeFileSync(handle, content);
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temp, file);
}

export function createAnchor({
  dir = '',
  apiUrl = 'https://doi-api.sendlabs.de',
  apiKey = '',
  hour = 2,
  limits = {},
  now = () => Date.now(),
  request = (...args) => fetch(...args),
} = {}) {
  const config = { ...ANCHOR_DEFAULTS, ...limits };
  // Ohne Ordner gingen die Rechenwege beim Neustart verloren: dann lieber nichts verankern
  const active = !!dir && !!apiKey;
  const base = apiUrl.replace(/\/$/, '');
  /** Prüfsumme → Zeit der Einreichung */
  const waiting = new Map();
  /** Wurzel → Sammelnachweis */
  const batches = new Map();
  /** Prüfsumme → Wurzel */
  const collected = new Map();
  /** Zuletzt gebrauchter Baum, damit nicht jede Nachfrage neu rechnet */
  let tree = null;
  const buckets = new Map();
  let timer = null;
  let running = null;

  const waitingFile = dir && path.join(dir, 'wartend');
  const batchFile = (root) => path.join(dir, `${root}.json`);

  if (dir) load();

  function load() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(dir)) {
      if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
      const batch = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      remember(batch);
    }
    if (!fs.existsSync(waitingFile)) return;
    for (const line of fs.readFileSync(waitingFile, 'utf8').split('\n')) {
      const [hash, at] = line.split(' ');
      if (HASH.test(hash) && Number(at) > 0 && !collected.has(hash) && !waiting.has(hash)) waiting.set(hash, Number(at));
    }
  }

  function remember(batch) {
    batches.set(batch.root, batch);
    for (const hash of batch.hashes) collected.set(hash, batch.root);
  }

  function saveBatch(batch) {
    // Wann zuletzt gefragt wurde, muss einen Neustart nicht überleben
    const { root, hashes, createdAt, sentAt, txid, block, time } = batch;
    writeSafely(batchFile(root), JSON.stringify({ root, hashes, createdAt, sentAt, txid, block, time }));
  }

  function proofFor(hash) {
    const batch = batches.get(collected.get(hash));
    if (!batch?.block) return null;
    if (tree?.root !== batch.root) tree = buildTree(batch.hashes);
    return { root: batch.root, path: tree.paths.get(hash), block: batch.block, time: batch.time, txid: batch.txid };
  }

  // --- Doichain ---

  async function call(method, target, body) {
    const response = await request(`${base}${target}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json', 'X-API-Key': apiKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    });
    let answer = null;
    try {
      answer = await response.json();
    } catch {
      // Eine Antwort ohne lesbaren Inhalt zählt nur mit ihrem Status
    }
    return { status: response.status, answer };
  }

  async function submit(batch) {
    batch.triedAt = now();
    const { status, answer } = await call('POST', '/v1/poe', { hash: batch.root, note: 'P2P-Adressbuch, Sammelnachweis' });
    // 409: Der Eintrag besteht schon, etwa weil eine frühere Antwort verloren ging
    if (status !== 201 && status !== 200 && status !== 409) {
      const reason = answer?.error?.message ?? answer?.detail ?? '';
      console.warn(`Handschläge: Die Doichain-API nahm den Sammelnachweis nicht an (${status})`, reason);
      return;
    }
    batch.sentAt = now();
    batch.askedAt = now();
    saveBatch(batch);
    console.log(`Handschläge: Sammelnachweis ${batch.root} mit ${batch.hashes.length} Prüfsummen eingereicht`);
  }

  async function confirm(batch) {
    batch.askedAt = now();
    const { status, answer } = await call('GET', `/v1/poe/${batch.root}`);
    if (status !== 200 || !answer) return;
    const first = answer.first_anchored;
    const seconds = Number(first?.block_time);
    if (first?.height > 0 && HASH.test(first.txid) && seconds > 0) {
      if (!(answer.confirmations >= config.minConfirmations)) return;
      batch.block = first.height;
      batch.time = new Date(seconds * 1000).toISOString();
      batch.txid = first.txid;
      saveBatch(batch);
      console.log(`Handschläge: Sammelnachweis ${batch.root} steht in Block ${batch.block}`);
    } else if (answer.status === 'unknown' && now() - batch.sentAt > config.resendMs) {
      // Der Eintrag ist nie in einen Block gekommen und auch nicht mehr unterwegs
      delete batch.sentAt;
      saveBatch(batch);
    }
  }

  function collect() {
    if (waiting.size === 0) return;
    // Eingereiht wird der Zeit nach, die erste Prüfsumme wartet am längsten
    const since = waiting.values().next().value;
    if (now() < nextRun(since, hour)) return;
    const hashes = [...waiting.keys()].sort();
    const { root } = buildTree(hashes);
    const batch = { root, hashes, createdAt: now() };
    saveBatch(batch);
    remember(batch);
    waiting.clear();
    writeSafely(waitingFile, '');
  }

  function sweep() {
    const limit = now() - config.keepDays * DAY_MS;
    for (const batch of batches.values()) {
      if (!batch.block || batch.createdAt >= limit) continue;
      if (dir) fs.unlinkSync(batchFile(batch.root));
      batches.delete(batch.root);
      for (const hash of batch.hashes) collected.delete(hash);
    }
  }

  /** Ein Durchgang: sammeln, einreichen, nachfragen */
  function tick() {
    if (!active) return Promise.resolve();
    running ??= (async () => {
      collect();
      for (const batch of batches.values()) {
        if (batch.block) continue;
        try {
          if (!batch.sentAt) {
            if (now() - (batch.triedAt ?? 0) >= config.retryMs) await submit(batch);
          } else if (now() - (batch.askedAt ?? 0) >= config.pollMs) {
            await confirm(batch);
          }
        } catch (error) {
          console.warn('Handschläge: Doichain-API gerade nicht erreichbar', error instanceof Error ? error.message : error);
        }
      }
      sweep();
    })().finally(() => {
      running = null;
    });
    return running;
  }

  // --- Anfragen ---

  function bucketOf(address) {
    let bucket = buckets.get(address);
    if (!bucket) {
      bucket = { minute: 0, requests: 0, hour: 0, added: 0 };
      buckets.set(address, bucket);
    }
    const minute = Math.floor(now() / 60000);
    if (bucket.minute !== minute) Object.assign(bucket, { minute, requests: 0 });
    const hourNow = Math.floor(minute / 60);
    if (bucket.hour !== hourNow) Object.assign(bucket, { hour: hourNow, added: 0 });
    return bucket;
  }

  function accept(hash, bucket) {
    if (waiting.size >= config.maxWaiting || waiting.size + collected.size >= config.maxTotal) return false;
    if (bucket && bucket.added >= config.newPerHour) return false;
    const at = now();
    if (dir) fs.appendFileSync(waitingFile, `${hash} ${at}\n`, { mode: 0o600 });
    waiting.set(hash, at);
    if (bucket) bucket.added++;
    return true;
  }

  function reply(res, status, body) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  }

  async function handle(req, res) {
    if (String(req.url).split('?')[0] !== '/anchor') return false;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
      });
      res.end();
      return true;
    }
    if (req.method !== 'POST') {
      reply(res, 405, { error: 'Nur POST' });
      return true;
    }
    const address = clientAddress(req);
    const bucket = address ? bucketOf(address) : null;
    if (bucket && ++bucket.requests > config.ratePerMinute) {
      reply(res, 429, { error: 'Zu viele Anfragen' });
      return true;
    }
    let hashes;
    try {
      hashes = JSON.parse(await readBody(req, config.maxBodyBytes))?.hashes;
    } catch {
      reply(res, 400, { error: 'Ungültige Anfrage' });
      return true;
    }
    if (!Array.isArray(hashes) || hashes.length > config.maxHashes || !hashes.every((hash) => typeof hash === 'string' && HASH.test(hash))) {
      reply(res, 400, { error: 'Ungültige Anfrage' });
      return true;
    }
    const answer = { active, proofs: {}, waiting: [] };
    for (const hash of hashes) {
      const proof = proofFor(hash);
      if (proof) answer.proofs[hash] = proof;
      else if (collected.has(hash) || waiting.has(hash) || accept(hash, bucket)) answer.waiting.push(hash);
    }
    reply(res, 200, answer);
    return true;
  }

  return {
    handle,
    tick,
    start() {
      timer = setInterval(() => {
        const minute = Math.floor(now() / 60000);
        for (const [address, bucket] of buckets) if (bucket.minute < minute - 60) buckets.delete(address);
        tick().catch((error) => console.error('Handschläge: Sammeln fehlgeschlagen', error));
      }, TICK_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
    },
    count: () => ({ waiting: waiting.size, batches: batches.size }),
    describe: () =>
      active
        ? `Handschläge täglich um ${hour} Uhr UTC auf die Doichain`
        : 'Handschläge werden nur gesammelt (kein Zugang zur Doichain eingerichtet)',
  };
}
