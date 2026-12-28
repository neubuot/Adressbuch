/**
 * Fächer, deren Schlüssel in einem Link steckt.
 *
 * Für die Karte als Link und für gemeinsame Listen gibt es kein Paar von
 * Geräten, das einen Schlüssel aushandeln könnte. Stattdessen trägt der Link
 * ein zufälliges Geheimnis. Es steht hinter dem # der Adresse und wird vom
 * Browser nie an einen Server gesendet. Aus dem Geheimnis entstehen
 *   - die Kennung des Fachs beim Dienst (32 Hex-Zeichen) und
 *   - ein Schlüssel für AES-256-GCM.
 * Der Dienst kennt weder das Geheimnis noch den Schlüssel.
 *
 * Wer den Link hat, kann das Fach lesen. Er könnte es auch überschreiben.
 * Deshalb ist jeder Inhalt mit dem Geräteschlüssel dessen signiert, von dem
 * er stammt. Ein fremder Inhalt lässt sich so nicht unterschieben, er fällt
 * bei der Prüfung durch. Ein überschriebenes Fach legt das Gerät des
 * Eigentümers beim nächsten Abgleich neu an.
 */

import { arrayBufferToBase64, base64ToArrayBuffer, signText, verifyText, type KeyPair } from '../utils/crypto';
import { stableStringify } from '../utils/hash';
import { openBox, sealBox } from '../box/seal';

const LABEL = 'p2p-adressbuch|fach|v1';

export interface SealedSlot {
  /** Kennung des Fachs beim Dienst */
  slot: string;
  key: CryptoKey;
}

function toBase64Url(bytes: Uint8Array): string {
  return arrayBufferToBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(text: string): ArrayBuffer {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return base64ToArrayBuffer(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
}

const SECRET_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** Ein neues Geheimnis: 128 Bit Zufall in einer Form, die in einen Link passt */
export function createSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export function isSecret(value: unknown): value is string {
  return typeof value === 'string' && SECRET_PATTERN.test(value);
}

/**
 * Kurzform eines öffentlichen Schlüssels (128 Bit). Sie steht im Link einer
 * Karte und in der Mitgliederliste einer Gruppe und legt fest, wessen
 * Signatur gelten darf.
 */
export async function keyTag(publicKey: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', base64ToArrayBuffer(publicKey));
  return toBase64Url(new Uint8Array(hash).slice(0, 16));
}

export function isKeyTag(value: unknown): value is string {
  return isSecret(value);
}

/** Fach und Schlüssel für einen Zweck (z. B. "karte" oder "gruppe|mitglied|…") */
export async function deriveSealedSlot(secret: string, purpose: string): Promise<SealedSlot> {
  if (!isSecret(secret)) throw new Error('Ungültiges Geheimnis');
  const material = await crypto.subtle.importKey('raw', fromBase64Url(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const encoder = new TextEncoder();
  const salt = new Uint8Array(32);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(`${LABEL}|${purpose}|schluessel`) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(`${LABEL}|${purpose}|fach`) },
    material,
    128
  );
  const slot = Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { slot, key };
}

function signedText(slot: string, content: unknown): string {
  // Die Kennung des Fachs gehört dazu: Ein Inhalt gilt nur dort, wofür er signiert wurde
  return `${LABEL}|${slot}|${stableStringify(content)}`;
}

/** Verschlüsselt einen Inhalt und signiert ihn mit dem eigenen Geräteschlüssel */
export async function sealSigned(target: SealedSlot, keyPair: KeyPair, content: unknown): Promise<string> {
  const signature = await signText(keyPair.privateKey, signedText(target.slot, content));
  return sealBox(target.key, { c: content, k: keyPair.publicKey, s: signature });
}

export interface OpenedSigned {
  content: Record<string, unknown>;
  /** Öffentlicher Schlüssel, dessen Signatur geprüft wurde */
  publicKey: string;
  /** Kurzform dieses Schlüssels */
  tag: string;
}

/**
 * Entschlüsselt einen signierten Inhalt. Gibt null zurück, wenn er sich
 * nicht öffnen lässt oder die Signatur nicht passt. Ob der Schlüssel der
 * erwartete ist, prüft der Aufrufer über `tag`.
 */
export async function openSigned(target: SealedSlot, data: string): Promise<OpenedSigned | null> {
  const opened = (await openBox(target.key, data)) as { c?: unknown; k?: unknown; s?: unknown } | null;
  if (!opened || typeof opened !== 'object') return null;
  const { c, k, s } = opened;
  if (!c || typeof c !== 'object' || typeof k !== 'string' || typeof s !== 'string') return null;
  if (k.length < 16 || k.length > 1000) return null;
  if (!(await verifyText(k, signedText(target.slot, c), s))) return null;
  try {
    return { content: c as Record<string, unknown>, publicKey: k, tag: await keyTag(k) };
  } catch {
    return null;
  }
}

/** Verschlüsselt einen Inhalt ohne Signatur (für die Mitgliederliste, die alle pflegen) */
export function sealShared(target: SealedSlot, content: unknown): Promise<string> {
  return sealBox(target.key, content);
}

export async function openShared(target: SealedSlot, data: string): Promise<Record<string, unknown> | null> {
  const opened = await openBox(target.key, data);
  return opened && typeof opened === 'object' ? (opened as Record<string, unknown>) : null;
}

// --- Zugriff auf den Dienst ---

export interface BoxAnswer {
  put: Record<string, string>;
  got: Record<string, { v: string; data: string }>;
}

export type BoxRequest = (body: { put?: Record<string, string>; get?: Record<string, string> }) => Promise<BoxAnswer>;

const CHUNK = 100;

/** Baut den Zugriff auf den Dienst; große Anfragen werden aufgeteilt */
/** Nach einem Netzwechsel antwortet manche Anfrage nie: Sie soll nicht alle weiteren aufhalten */
export function timeLimit(ms = 60000): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

export function createBoxRequest(url: string, request: typeof fetch = (...args) => fetch(...args)): BoxRequest {
  const post = async (body: { put?: Record<string, string>; get?: Record<string, string> }): Promise<BoxAnswer> => {
    const response = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: timeLimit(),
    });
    if (!response.ok) throw new Error(`Der Dienst antwortet mit ${response.status}`);
    const answer = (await response.json()) as Partial<BoxAnswer>;
    return { put: answer.put ?? {}, got: answer.got ?? {} };
  };
  return async (body) => {
    const result: BoxAnswer = { put: {}, got: {} };
    const puts = Object.entries(body.put ?? {});
    const gets = Object.entries(body.get ?? {});
    for (let i = 0; i < Math.max(puts.length, gets.length, 1); i += CHUNK) {
      const put = puts.slice(i, i + CHUNK);
      const get = gets.slice(i, i + CHUNK);
      if (put.length === 0 && get.length === 0) break;
      const answer = await post({
        ...(put.length > 0 ? { put: Object.fromEntries(put) } : {}),
        ...(get.length > 0 ? { get: Object.fromEntries(get) } : {}),
      });
      Object.assign(result.put, answer.put);
      Object.assign(result.got, answer.got);
    }
    return result;
  };
}
