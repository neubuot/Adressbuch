/**
 * Postanschriften einsammeln: der Weg zwischen dem, der fragt, und dem Gast.
 *
 * Jeder Empfänger bekommt einen persönlichen Link mit einem eigenen
 * Geheimnis. Daraus entstehen zwei Fächer beim Dienst:
 *
 * - Die Anfrage: wer fragt, wofür und bis wann. Sie ist mit dem
 *   Geräteschlüssel des Fragenden signiert; der Link nennt die Kurzform
 *   dieses Schlüssels. Der Gast sieht also sicher, von wem die Bitte stammt.
 * - Die Antwort: die Anschrift des Gastes. Sie ist zusätzlich für den
 *   öffentlichen Schlüssel des Fragenden verschlüsselt (Einmalschlüssel des
 *   Gastes, ECDH über P-256, HKDF, AES-256-GCM). Lesen kann sie nur das Gerät
 *   des Fragenden. Wer den Link später in die Hände bekommt, kann eine neue
 *   Antwort ablegen, die abgegebene aber nicht lesen.
 *
 * Der Link enthält keine Adressdaten und keine Namen. Der Dienst sieht nur
 * verschlüsselte Fächer, Zeitpunkte und Netzadressen.
 */

import { arrayBufferToBase64, base64ToArrayBuffer, type KeyPair } from '../utils/crypto';
import { isSchemaCompatible, type RemoteCard } from '../types';
import { postalPart } from '../labels/address';
import {
  deriveSealedSlot,
  isKeyTag,
  isSecret,
  openShared,
  openSigned,
  sealShared,
  type BoxRequest,
  type SealedSlot,
} from './sealed';
import type { LinkToken } from './pub-sync';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export function requestSlot(secret: string): Promise<SealedSlot> {
  return deriveSealedSlot(secret, 'anlass|anfrage');
}

export function answerSlot(secret: string): Promise<SealedSlot> {
  return deriveSealedSlot(secret, 'anlass|antwort');
}

/** Was der Gast auf seiner Seite sieht */
export interface RequestInfo {
  /** Name dessen, der fragt */
  from: string;
  /** Wofür, z. B. "Hochzeitseinladungen" */
  occasion: string;
  /** An wen die Bitte gerichtet ist, so wie der Fragende ihn nennt */
  to: string;
  /** Bis wann geantwortet werden kann (ISO-Zeitpunkt) */
  expires: string;
  /** true: Der Fragende hat schon eine dauerhaft freigegebene Anschrift dieses Kontakts */
  have: boolean;
  /** Öffentlicher Schlüssel des Fragenden; für ihn wird die Antwort verschlüsselt */
  publicKey: string;
}

export type RequestResult =
  | { status: 'ok'; info: RequestInfo }
  | { status: 'expired'; info: RequestInfo }
  /** Der Fragende hat die Bitte zurückgezogen */
  | { status: 'gone' }
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'version' };

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}

/** Holt die Anfrage hinter einem Link und prüft, dass sie vom genannten Schlüssel stammt */
export async function readRequest(request: BoxRequest, token: LinkToken, now: number = Date.now()): Promise<RequestResult> {
  const target = await requestSlot(token.secret);
  const found = (await request({ get: { [target.slot]: '' } })).got[target.slot];
  if (!found) return { status: 'missing' };
  const opened = await openSigned(target, found.data);
  if (!opened || opened.tag !== token.tag) return { status: 'invalid' };
  const content = opened.content;
  if (content.t === 'aus') return { status: 'gone' };
  if (content.t !== 'anfrage') return { status: 'invalid' };
  if (!isSchemaCompatible(typeof content.schemaVersion === 'string' ? content.schemaVersion : undefined)) {
    return { status: 'version' };
  }
  const expires = text(content.expires, 40);
  const info: RequestInfo = {
    from: text(content.from, 120),
    occasion: text(content.occasion, 120),
    to: text(content.to, 120),
    expires,
    have: content.have === true,
    publicKey: opened.publicKey,
  };
  const until = Date.parse(expires);
  if (Number.isFinite(until) && until <= now) return { status: 'expired', info };
  return { status: 'ok', info };
}

/** Die Antwort des Gastes, so wie sie übertragen wird */
export interface GuestAnswer {
  mode: 'once' | 'confirmed' | 'link';
  address?: RemoteCard;
  /** Bei `link`: der Link, über den der Gast seine Karte künftig aktuell hält */
  link?: LinkToken;
  /** Zeitpunkt der Antwort (Millisekunden) */
  n: number;
}

async function answerKey(own: CryptoKey, peer: CryptoKey, slot: string, guestKey: string, label: string): Promise<CryptoKey> {
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, own, 256);
  const secret = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode(`p2p-adressbuch|${label}|v1|${slot}|${guestKey}`),
    },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Verschlüsselt einen Inhalt so, dass ihn nur der Inhaber eines öffentlichen
 * Schlüssels lesen kann. `label` trennt die Zwecke voneinander.
 */
export async function sealForKey(target: SealedSlot, publicKey: string, content: unknown, label: string): Promise<string> {
  const guest = await crypto.subtle.generateKey(ECDH, false, ['deriveBits']);
  const guestKey = arrayBufferToBase64(await crypto.subtle.exportKey('raw', guest.publicKey));
  const requester = await crypto.subtle.importKey('spki', base64ToArrayBuffer(publicKey), ECDH, false, []);
  const key = await answerKey(guest.privateKey, requester, target.slot, guestKey, label);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(content)))
  );
  const data = new Uint8Array(iv.length + cipher.length);
  data.set(iv);
  data.set(cipher, iv.length);
  return sealShared(target, { t: 'antwort', e: guestKey, d: arrayBufferToBase64(data.buffer as ArrayBuffer) });
}

/** Gegenstück zu `sealForKey`. null, wenn sich der Inhalt nicht öffnen lässt. */
export async function openForKey(
  target: SealedSlot,
  keyPair: KeyPair,
  data: string,
  label: string
): Promise<Record<string, unknown> | null> {
  try {
    const outer = await openShared(target, data);
    if (!outer || outer.t !== 'antwort' || typeof outer.e !== 'string' || typeof outer.d !== 'string') return null;
    if (outer.e.length > 200 || outer.d.length > 20000) return null;
    const own = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(keyPair.privateKey), ECDH, false, ['deriveBits']);
    const guest = await crypto.subtle.importKey('raw', base64ToArrayBuffer(outer.e), ECDH, false, []);
    const key = await answerKey(own, guest, target.slot, outer.e, label);
    const bytes = new Uint8Array(base64ToArrayBuffer(outer.d));
    if (bytes.length < 12 + 16) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const content: unknown = JSON.parse(new TextDecoder().decode(plain));
    return content && typeof content === 'object' ? (content as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Verschlüsselt die Antwort so, dass nur der Fragende sie lesen kann */
export function sealAnswer(target: SealedSlot, requesterPublicKey: string, answer: GuestAnswer): Promise<string> {
  return sealForKey(target, requesterPublicKey, answer, 'antwort');
}

/** Öffnet eine Antwort mit dem privaten Schlüssel des Fragenden. null, wenn sie nicht passt. */
export async function openAnswer(target: SealedSlot, keyPair: KeyPair, data: string): Promise<GuestAnswer | null> {
  try {
    const content = await openForKey(target, keyPair, data, 'antwort');
    if (!content) return null;
    const mode = content.mode;
    if (mode !== 'once' && mode !== 'confirmed' && mode !== 'link') return null;
    const n = typeof content.n === 'number' && Number.isFinite(content.n) ? content.n : 0;
    const address = content.address && typeof content.address === 'object' ? postalPart(content.address as RemoteCard) : undefined;
    const rawLink = content.link as { secret?: unknown; tag?: unknown } | undefined;
    const link =
      mode === 'link' && rawLink && isSecret(rawLink.secret) && isKeyTag(rawLink.tag)
        ? { secret: rawLink.secret, tag: rawLink.tag }
        : undefined;
    return {
      mode,
      n,
      ...(address && Object.keys(address).length > 0 ? { address } : {}),
      ...(link ? { link } : {}),
    };
  } catch {
    return null;
  }
}

/** Legt die Antwort des Gastes ab */
export async function sendAnswer(
  request: BoxRequest,
  token: LinkToken,
  requesterPublicKey: string,
  answer: GuestAnswer
): Promise<void> {
  const target = await answerSlot(token.secret);
  const sealed = await sealAnswer(target, requesterPublicKey, {
    ...answer,
    ...(answer.address ? { address: postalPart(answer.address) } : {}),
  });
  const written = await request({ put: { [target.slot]: sealed } });
  if (!written.put[target.slot]) throw new Error('Die Antwort wurde nicht angenommen');
}
