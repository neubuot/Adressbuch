/**
 * Koppeln eines weiteren eigenen Geräts: Kryptografie.
 *
 * Beim Koppeln wandern der private Geräteschlüssel und das ganze Adressbuch
 * auf das neue Gerät. Der Vermittlungsdienst baut die Verbindung auf und
 * könnte sich dabei dazwischenschalten. Deshalb wird die Übergabe eigens
 * gesichert:
 *
 *   1. Das vorhandene Gerät legt sich auf einen Einmalschlüssel fest, ohne
 *      ihn zu zeigen (PAIR_COMMIT).
 *   2. Das neue Gerät schickt seinen Einmalschlüssel (PAIR_KEY).
 *   3. Das vorhandene Gerät deckt seinen Schlüssel auf (PAIR_REVEAL).
 *   4. Beide Geräte berechnen aus beiden Schlüsseln eine sechsstellige
 *      Prüfzahl und zeigen sie an. Stimmen die Zahlen überein, hat sich
 *      niemand dazwischengeschaltet. Wegen Schritt 1 kann ein Angreifer die
 *      Zahl nicht durch Probieren passend machen. Ihm bleibt ein Versuch mit
 *      einer Trefferchance von eins zu einer Million.
 *   5. Erst nach der Bestätigung durch den Menschen geht das Adressbuch
 *      hinüber, verschlüsselt mit einem Schlüssel, den nur die beiden
 *      Einmalschlüssel ergeben (ECDH über P-256, HKDF, AES-256-GCM).
 *
 * Die Einmalschlüssel gelten nur für dieses eine Koppeln.
 */

import { arrayBufferToBase64, base64ToArrayBuffer, type KeyPair } from '../utils/crypto';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const LABEL = 'p2p-adressbuch|koppeln|v1';

export interface PairingKeys {
  /** Öffentlicher Einmalschlüssel (base64) */
  publicKey: string;
  privateKey: CryptoKey;
}

/** Was beim Koppeln übergeben wird */
export interface PairingPayload {
  keyPair: KeyPair;
  /** Das Adressbuch (Automerge-Stand) */
  snapshot: Uint8Array;
}

export async function createPairingKeys(): Promise<PairingKeys> {
  const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveBits']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey, privateKey: pair.privateKey };
}

export function createPairingNonce(): string {
  return arrayBufferToBase64(crypto.getRandomValues(new Uint8Array(16)).buffer);
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Die Festlegung des vorhandenen Geräts auf seinen Einmalschlüssel */
export async function pairingCommit(giverKey: string, nonce: string): Promise<string> {
  return arrayBufferToBase64((await sha256(`${LABEL}|festlegung|${giverKey}|${nonce}`)).buffer as ArrayBuffer);
}

/** Die sechsstellige Prüfzahl, die beide Geräte anzeigen */
export async function pairingNumber(giverKey: string, joinerKey: string, nonce: string): Promise<string> {
  const hash = await sha256(`${LABEL}|pruefzahl|${giverKey}|${joinerKey}|${nonce}`);
  const value = ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0;
  return String(value % 1_000_000).padStart(6, '0');
}

export function formatPairingNumber(number: string): string {
  return number.length === 6 ? `${number.slice(0, 3)} ${number.slice(3)}` : number;
}

async function transferKey(own: CryptoKey, peerKey: string, giverKey: string, joinerKey: string): Promise<CryptoKey> {
  const peer = await crypto.subtle.importKey('raw', base64ToArrayBuffer(peerKey), ECDH, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, own, 256);
  const secret = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode(`${LABEL}|uebergabe|${giverKey}|${joinerKey}`),
    },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Verschlüsselt Schlüssel und Adressbuch für das neue Gerät */
export async function sealPairing(
  own: PairingKeys,
  joinerKey: string,
  payload: PairingPayload
): Promise<string> {
  const key = await transferKey(own.privateKey, joinerKey, own.publicKey, joinerKey);
  const plain = new TextEncoder().encode(
    JSON.stringify({ keyPair: payload.keyPair, snapshot: bytesToBase64(payload.snapshot) })
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return bytesToBase64(out);
}

/** Entschlüsselt die Übergabe auf dem neuen Gerät. Gibt null zurück, wenn sie nicht passt. */
export async function openPairing(own: PairingKeys, giverKey: string, data: string): Promise<PairingPayload | null> {
  try {
    const key = await transferKey(own.privateKey, giverKey, giverKey, own.publicKey);
    const bytes = new Uint8Array(base64ToArrayBuffer(data));
    if (bytes.length < 12 + 16) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const content = JSON.parse(new TextDecoder().decode(plain)) as { keyPair?: KeyPair; snapshot?: string };
    const keyPair = content.keyPair;
    if (!keyPair || typeof keyPair.publicKey !== 'string' || typeof keyPair.privateKey !== 'string') return null;
    if (typeof content.snapshot !== 'string') return null;
    return { keyPair, snapshot: new Uint8Array(base64ToArrayBuffer(content.snapshot)) };
  } catch {
    return null;
  }
}

/**
 * Der Raum, in dem sich die eigenen Geräte finden. Er ergibt sich aus dem
 * privaten Geräteschlüssel. Wer nur den öffentlichen Schlüssel kennt, kann
 * ihn nicht berechnen.
 */
export async function deriveOwnRoom(keyPair: KeyPair): Promise<string> {
  const own = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(keyPair.privateKey), ECDH, false, ['deriveBits']);
  const self = await crypto.subtle.importKey('spki', base64ToArrayBuffer(keyPair.publicKey), ECDH, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: self }, own, 256);
  const secret = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits']);
  const room = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode('p2p-adressbuch|eigene-geraete|v1'),
    },
    secret,
    128
  );
  return 'E' + Array.from(new Uint8Array(room), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}
