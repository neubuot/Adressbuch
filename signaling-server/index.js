/**
 * Vermittlungsdienst für das P2P-Adressbuch.
 *
 * Aufgaben:
 *   1. Vermittelt den Verbindungsaufbau zwischen zwei Geräten (WebSocket,
 *      Pfad /signal). Kontaktdaten laufen nie über diesen Dienst; er sieht
 *      nur zufällige Sitzungs-IDs, Raumcodes und technische Verbindungsdaten.
 *   2. Liefert auf Wunsch die gebaute App aus (Ordner ../dist), damit für
 *      den Betrieb ein einziger Dienst genügt.
 *   3. Postfach (Pfad /box): lagert auf den Geräten verschlüsselte Karten
 *      zwischen, damit Änderungen auch ankommen, wenn nicht beide Geräte
 *      gleichzeitig online sind. Der Dienst kann den Inhalt nicht lesen.
 *      Einzelheiten in box.js.
 *   4. Handschläge (Pfad /anchor): sammelt Prüfsummen von Belegen und
 *      verankert einmal am Tag eine gemeinsame Prüfsumme in der Doichain.
 *      Einzelheiten in anchor.js.
 *
 * Außer den Fächern des Postfachs und diesen Prüfsummen wird nichts gespeichert.
 *
 * Umgebungsvariablen:
 *   PORT        Port (Standard 8080)
 *   HOST        Adresse, auf der der Dienst lauscht (Standard: alle; hinter einem Reverse-Proxy 127.0.0.1)
 *   STATIC_DIR  Ordner mit der gebauten App (Standard ../dist; "off" schaltet die Auslieferung ab)
 *   BOX_DIR     Ordner für die Fächer des Postfachs. Ohne Angabe liegen sie nur im
 *               Arbeitsspeicher und gehen beim Neustart verloren. "off" schaltet das Postfach ab.
 *   BOX_RATE    Anfragen an das Postfach je Netzadresse und Minute (Standard 120)
 *   BOX_SLOTS   Fächer des Postfachs insgesamt (Standard 200000)
 *   BOX_MB      Umfang aller Fächer zusammen in MB (Standard 1024, im Arbeitsspeicher 96)
 *   ANCHOR_DIR      Ordner für die Prüfsummen der Handschläge. Ohne Angabe liegen sie nur im
 *                   Arbeitsspeicher, dann wird nichts verankert. "off" schaltet die Sammelstelle ab.
 *   ANCHOR_API_KEY  Schlüssel der Stufe poe für die Doichain-API. Ohne ihn wird nur gesammelt.
 *                   Er gehört in die Umgebung des Dienstes, nie in dieses Repository.
 *   ANCHOR_API_URL  Doichain-API (Standard https://doi-api.sendlabs.de)
 *   ANCHOR_HOUR     Stunde (UTC), in der täglich verankert wird (Standard 2)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { pipeline } from 'node:stream';
import { createBox } from './box.js';
import { createAnchor } from './anchor.js';
import { clientAddress, createAllowance } from './address.js';

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || undefined;
const here = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR =
  process.env.STATIC_DIR === 'off'
    ? null
    : path.resolve(process.env.STATIC_DIR || path.join(here, '..', 'dist'));

const BOX_DIR = process.env.BOX_DIR || '';
// Anfragen an das Postfach je Netzadresse und Minute; ohne Angabe gilt die Vorgabe
const positive = (value) => {
  const number = Number.parseInt(value || '', 10);
  return Number.isInteger(number) && number > 0 ? number : null;
};
const BOX_RATE = positive(process.env.BOX_RATE);
const BOX_SLOTS = positive(process.env.BOX_SLOTS);
const BOX_MB = positive(process.env.BOX_MB);
const box =
  BOX_DIR === 'off'
    ? null
    : createBox({
        dir: BOX_DIR ? path.resolve(BOX_DIR) : '',
        limits: {
          ...(BOX_RATE ? { ratePerMinute: BOX_RATE } : {}),
          ...(BOX_SLOTS ? { maxSlots: BOX_SLOTS } : {}),
          ...(BOX_MB ? { maxTotalBytes: BOX_MB * 1024 * 1024 } : {}),
        },
      });

const ANCHOR_DIR = process.env.ANCHOR_DIR || '';
const ANCHOR_HOUR = Number.parseInt(process.env.ANCHOR_HOUR || '', 10);
const anchor =
  ANCHOR_DIR === 'off'
    ? null
    : createAnchor({
        dir: ANCHOR_DIR ? path.resolve(ANCHOR_DIR) : '',
        apiKey: process.env.ANCHOR_API_KEY || '',
        ...(process.env.ANCHOR_API_URL ? { apiUrl: process.env.ANCHOR_API_URL } : {}),
        ...(ANCHOR_HOUR >= 0 && ANCHOR_HOUR <= 23 ? { hour: ANCHOR_HOUR } : {}),
      });
anchor?.start();

const MAX_MESSAGE_BYTES = 32 * 1024;
/** So viel darf bei einem langsamen Empfänger höchstens warten */
const MAX_BUFFERED_BYTES = 1024 * 1024;
/** Mobilfunknetze bündeln viele Nutzer hinter einer Adresse: nicht zu eng */
const MAX_SOCKETS_PER_ADDRESS = 300;
const NEW_SOCKETS_PER_ADDRESS = { burst: 200, perSecond: 3 };
const REGISTER_TIMEOUT_MS = 10000;
const MAX_ROOMS_PER_PEER = 2000;
const MAX_PEERS_PER_ROOM = 8;
const HEARTBEAT_MS = 30000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// --- Auslieferung der App ---

function serveStatic(req, res) {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  if (!STATIC_DIR || !fs.existsSync(STATIC_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Vermittlungsdienst für das P2P-Adressbuch läuft.');
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }

  let filePath = path.normalize(path.join(STATIC_DIR, pathname));
  if (filePath !== STATIC_DIR && !filePath.startsWith(STATIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    if (path.extname(pathname)) {
      res.writeHead(404);
      res.end();
      return;
    }
    filePath = path.join(STATIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const isHashed = filePath.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    // Dateien mit Prüfsumme im Namen ändern sich nie; alles andere stets neu prüfen
    'Cache-Control': isHashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  // pipeline schließt die Datei auch dann, wenn der Abruf abgebrochen wird
  pipeline(fs.createReadStream(filePath), res, () => {});
}

const server = http.createServer(async (req, res) => {
  try {
    if (await box?.handle(req, res)) return;
    if (await anchor?.handle(req, res)) return;
    serveStatic(req, res);
  } catch (error) {
    console.error('Fehler bei einer Anfrage', error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

// --- Vermittlung ---

/** Sitzungs-ID → WebSocket */
const peers = new Map();
/** Netzadresse → offene Verbindungen und Zähler für neue */
const addresses = new Map();
/** Raumcode → Set<Sitzungs-ID> */
const rooms = new Map();

const wss = new WebSocketServer({ server, maxPayload: MAX_MESSAGE_BYTES });

function send(ws, message) {
  if (!ws || ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    ws.terminate();
    return;
  }
  ws.send(JSON.stringify(message));
}

/** Zählt eine neue Verbindung; false, wenn von dieser Adresse zu viele kommen */
function admit(ws, address) {
  if (!address) return true;
  let entry = addresses.get(address);
  if (!entry) {
    entry = { open: 0, seen: 0, allow: createAllowance(NEW_SOCKETS_PER_ADDRESS.burst, NEW_SOCKETS_PER_ADDRESS.perSecond) };
    addresses.set(address, entry);
  }
  entry.seen = Date.now();
  if (entry.open >= MAX_SOCKETS_PER_ADDRESS || !entry.allow()) return false;
  entry.open++;
  ws.on('close', () => {
    entry.open--;
  });
  return true;
}

/** Beendet, was zu einer Verbindung gehört. Wirkt je Verbindung nur einmal. */
function signOff(ws) {
  const { peerId, joinedRooms } = ws.session;
  if (!peerId) return;
  ws.session.peerId = null;
  for (const roomCode of Array.from(joinedRooms)) leaveRoom(peerId, roomCode, joinedRooms);
  if (peers.get(peerId) === ws) peers.delete(peerId);
}

const text = (value) => (typeof value === 'string' ? value : '');

function leaveRoom(peerId, roomCode, joinedRooms) {
  const room = rooms.get(roomCode);
  joinedRooms.delete(roomCode);
  if (!room || !room.delete(peerId)) return;

  for (const otherPeerId of room) {
    send(peers.get(otherPeerId), { type: 'peer-left', peerId, roomCode });
  }
  if (room.size === 0) rooms.delete(roomCode);
}

wss.on('connection', (ws, req) => {
  ws.on('error', () => {
    // close folgt und räumt auf
  });
  if (!admit(ws, clientAddress(req))) {
    ws.close(1013, 'Zu viele Verbindungen');
    return;
  }
  const joinedRooms = new Set();
  ws.session = { peerId: null, secret: '', joinedRooms };
  // Beim Start betritt eine App alle Räume auf einmal, danach nur noch einzelne
  const allowRoom = createAllowance(2 * MAX_ROOMS_PER_PEER, 20);
  const allowSignal = createAllowance(1000, 30);
  const allowPing = createAllowance(30, 1);
  const registerTimer = setTimeout(() => {
    if (!ws.session.peerId) ws.terminate();
  }, REGISTER_TIMEOUT_MS);
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (data) => {
    try {
      handleMessage(data);
    } catch (error) {
      // Eine einzelne Nachricht darf den Dienst nicht beenden
      console.warn('Nachricht verworfen:', error instanceof Error ? error.message : error);
      ws.terminate();
    }
  });

  function handleMessage(data) {
    const { peerId } = ws.session;
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      send(ws, { type: 'error', error: 'Ungültige Nachricht' });
      return;
    }
    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case 'register': {
        if (peerId) return;
        const id = text(message.peerId);
        const secret = text(message.secret).slice(0, 128);
        if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) {
          send(ws, { type: 'error', error: 'Ungültige Kennung' });
          return;
        }
        // Eine frühere Verbindung desselben Geräts wird ersetzt und sofort
        // abgemeldet. Sonst räumte ihr spätes Ende die neue mit ab.
        const previous = peers.get(id);
        if (previous) {
          if (previous.session.secret !== secret) {
            send(ws, { type: 'error', error: 'Kennung ist vergeben' });
            return;
          }
          signOff(previous);
          previous.terminate();
        }
        ws.session.peerId = id;
        ws.session.secret = secret;
        clearTimeout(registerTimer);
        peers.set(id, ws);
        send(ws, { type: 'registered', peerId: id });
        break;
      }

      case 'join-room': {
        if (!peerId || !allowRoom()) return;
        const roomCode = text(message.roomCode);
        if (!/^[A-Za-z0-9_-]{4,64}$/.test(roomCode)) return;
        if (joinedRooms.has(roomCode)) return;
        if (joinedRooms.size >= MAX_ROOMS_PER_PEER) {
          send(ws, { type: 'error', error: 'Zu viele Räume' });
          return;
        }

        let room = rooms.get(roomCode);
        if (!room) {
          room = new Set();
          rooms.set(roomCode, room);
        }
        if (room.size >= MAX_PEERS_PER_ROOM) {
          send(ws, { type: 'error', error: 'Raum ist voll', roomCode });
          return;
        }

        const others = Array.from(room);
        room.add(peerId);
        joinedRooms.add(roomCode);

        send(ws, { type: 'room-joined', roomCode, peers: others });
        for (const otherPeerId of others) {
          send(peers.get(otherPeerId), { type: 'peer-joined', peerId, roomCode });
        }
        break;
      }

      case 'leave-room': {
        if (!peerId) return;
        if (message.roomCode) {
          leaveRoom(peerId, text(message.roomCode), joinedRooms);
        } else {
          for (const roomCode of Array.from(joinedRooms)) leaveRoom(peerId, roomCode, joinedRooms);
        }
        break;
      }

      case 'signal': {
        if (!peerId || !allowSignal()) return;
        const targetPeerId = text(message.targetPeerId);
        const target = peers.get(targetPeerId);
        // Nur an Geräte weiterleiten, mit denen ein gemeinsamer Raum besteht
        const shareRoom = Array.from(joinedRooms).some((roomCode) =>
          rooms.get(roomCode)?.has(targetPeerId)
        );
        if (target && shareRoom) {
          send(target, { type: 'signal', fromPeerId: peerId, signal: message.signal });
        } else {
          send(ws, { type: 'error', error: 'Gegenstelle nicht erreichbar', targetPeerId });
        }
        break;
      }

      case 'ping':
        // Nachfrage nach einer Pause: Steht die Leitung noch?
        if (allowPing()) send(ws, { type: 'pong' });
        break;

      default:
        break;
    }
  }

  ws.on('close', () => {
    clearTimeout(registerTimer);
    signOff(ws);
  });
});

// Verbindungen ohne Lebenszeichen beenden
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  for (const [address, entry] of addresses) {
    if (entry.open === 0 && Date.now() - entry.seen > 10 * 60 * 1000) addresses.delete(address);
  }
}, HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, HOST, () => {
  const serving = STATIC_DIR && fs.existsSync(STATIC_DIR) ? `, App aus ${STATIC_DIR}` : '';
  const boxInfo = !box ? ', Postfach aus' : box.persistent ? `, Postfach in ${path.resolve(BOX_DIR)}` : ', Postfach im Arbeitsspeicher';
  console.log(`Vermittlungsdienst läuft auf ${HOST || 'allen Adressen'}, Port ${PORT}${serving}${boxInfo}${anchor ? `, ${anchor.describe()}` : ''}`);
});
