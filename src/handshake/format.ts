/**
 * Handschlag: Zwei verbundene Menschen halten fest, was sie ausgemacht haben.
 *
 * Diese Datei legt das Beweisformat fest (Fassung 1, beschrieben in
 * docs/Handschlag.md). Sie kommt ohne den Rest der App aus, damit ein Beleg
 * auch ohne Adressbuch geprüft werden kann.
 *
 *   Abmachung  Text, Prüfsumme des Fotos, Zeit, Namen und Schlüssel beider,
 *              dazu ein Zufallswert. Festgehalten als Text mit sortierten
 *              Namen, davon die Prüfsumme (SHA-256).
 *   Zusage     Beide unterschreiben diese Prüfsumme mit ihrem Geräteschlüssel.
 *   Beleg      Prüfsumme über Abmachung und beide Unterschriften. Nur sie
 *              verlässt die beiden Geräte unverschlüsselt.
 *   Nachweis   Der Dienst fasst die Belege eines Tages zu einem Baum aus
 *              Prüfsummen zusammen. Dessen Wurzel steht in der Doichain.
 */

import { base64ToArrayBuffer, createFingerprint, createNonce, signText, verifyText } from '../utils/crypto';
import { sha256Hash, stableStringify } from '../utils/hash';
import { isJpeg } from '../model/photo';

export const FORMAT_VERSION = 1;
export const MAX_TEXT = 1000;
const MAX_NAME = 120;
const MAX_TERMS_CHARS = 8000;
/** Obergrenze für das Foto als Text (rund 30 KB Bilddaten) */
export const MAX_PICTURE_CHARS = 40_000;
export const MAX_PICTURE_EDGE = 1280;
const MAX_PATH = 40;

export interface Party {
  key: string;
  name: string;
}

export interface Terms {
  v: number;
  id: string;
  /** Zufallswert: Ohne ihn ließe sich ein kurzer Text aus der Prüfsumme erraten */
  salt: string;
  text: string;
  /** SHA-256 der Bilddaten */
  photo?: string;
  at: string;
  /** Wer vorgeschlagen hat */
  from: Party;
  /** Wem es vorgeschlagen wurde */
  to: Party;
}

export interface Accept {
  at: string;
  sig: string;
}

export interface PathStep {
  /** Auf welcher Seite die Nachbar-Prüfsumme steht */
  side: 'l' | 'r';
  hash: string;
}

export interface Proof {
  root: string;
  path: PathStep[];
  block: number;
  /** Zeit des Blocks (ISO) */
  time: string;
  txid: string;
}

export interface Receipt {
  type: typeof RECEIPT_TYPE;
  v: number;
  /** Die Abmachung genau in der Form, die beide unterschrieben haben */
  terms: string;
  offer: string;
  accept: Accept;
  photo?: string;
  proof?: Proof;
}

export const RECEIPT_TYPE = 'adressbuch-handschlag';

const HEX64 = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9-]{8,80}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function isHash(value: unknown): value is string {
  return typeof value === 'string' && HEX64.test(value);
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

export function isSignature(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 40 && value.length <= 200 && BASE64.test(value);
}

function isIso(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 30) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function isParty(value: unknown): value is Party {
  if (!value || typeof value !== 'object') return false;
  const { key, name } = value as Party;
  return (
    typeof key === 'string' && key.length >= 60 && key.length <= 400 && BASE64.test(key) &&
    typeof name === 'string' && name.length > 0 && name.length <= MAX_NAME && Object.keys(value).length === 2
  );
}

/** Zeilenumbrüche bleiben, andere Steuerzeichen und Schreibrichtungszeichen fallen weg */
export function cleanText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .normalize('NFC')
    .trim();
}

function cleanName(value: string): string {
  return cleanText(value).replace(/\s+/g, ' ').slice(0, MAX_NAME).trim() || 'Ohne Namen';
}

const TERMS_KEYS = ['at', 'from', 'id', 'photo', 'salt', 'text', 'to', 'v'];

/**
 * Liest eine Abmachung. Angenommen wird nur genau die festgelegte Form: Was
 * angezeigt wird, ist damit immer alles, was unterschrieben wurde.
 */
export function parseTerms(source: unknown): Terms | null {
  if (typeof source !== 'string' || source.length > MAX_TERMS_CHARS) return null;
  let terms: Terms;
  try {
    terms = JSON.parse(source) as Terms;
  } catch {
    return null;
  }
  if (!terms || typeof terms !== 'object' || Array.isArray(terms)) return null;
  if (terms.v !== FORMAT_VERSION || !isId(terms.id) || !isIso(terms.at)) return null;
  if (typeof terms.salt !== 'string' || terms.salt.length < 20 || terms.salt.length > 60) return null;
  if (typeof terms.text !== 'string' || terms.text.length > MAX_TEXT || !terms.text || cleanText(terms.text) !== terms.text) return null;
  if (terms.photo !== undefined && !isHash(terms.photo)) return null;
  if (!isParty(terms.from) || !isParty(terms.to) || terms.from.key === terms.to.key) return null;
  if (cleanName(terms.from.name) !== terms.from.name || cleanName(terms.to.name) !== terms.to.name) return null;
  if (Object.keys(terms).some((key) => !TERMS_KEYS.includes(key))) return null;
  return stableStringify(terms) === source ? terms : null;
}

export function buildTerms(input: { id: string; text: string; photo?: string; from: Party; to: Party; at?: string }): string {
  const terms: Terms = {
    v: FORMAT_VERSION,
    id: input.id,
    salt: createNonce(),
    text: cleanText(input.text),
    at: input.at ?? new Date().toISOString(),
    from: { key: input.from.key, name: cleanName(input.from.name) },
    to: { key: input.to.key, name: cleanName(input.to.name) },
    ...(input.photo ? { photo: input.photo } : {}),
  };
  return stableStringify(terms);
}

/** Ein Foto, das zu einer Abmachung gehören darf */
export function isPicture(value: unknown): value is string {
  return isJpeg(value, MAX_PICTURE_CHARS, MAX_PICTURE_EDGE);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Prüfsumme der Bilddaten selbst, nicht des Texts darum herum */
export async function pictureHash(picture: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', base64ToArrayBuffer(picture.slice(picture.indexOf(',') + 1))));
}

// --- Unterschriften ---

const offerText = (termsHash: string) => `adressbuch-handschlag-v1|vorschlag|${termsHash}`;
const acceptText = (termsHash: string, at: string) => `adressbuch-handschlag-v1|zusage|${termsHash}|${at}`;

export async function signOffer(privateKey: string, terms: string): Promise<string> {
  return signText(privateKey, offerText(await sha256Hash(terms)));
}

export async function verifyOffer(terms: Terms, source: string, sig: unknown): Promise<boolean> {
  return isSignature(sig) && verifyText(terms.from.key, offerText(await sha256Hash(source)), sig);
}

export async function signAccept(privateKey: string, terms: string, at = new Date().toISOString()): Promise<Accept> {
  return { at, sig: await signText(privateKey, acceptText(await sha256Hash(terms), at)) };
}

export async function verifyAccept(terms: Terms, source: string, accept: unknown): Promise<boolean> {
  if (!accept || typeof accept !== 'object') return false;
  const { at, sig } = accept as Accept;
  return isIso(at) && isSignature(sig) && verifyText(terms.to.key, acceptText(await sha256Hash(source), at), sig);
}

// --- Beleg und Baum ---

/** Prüfsumme des Belegs. Beide Geräte berechnen dieselbe. */
export async function receiptHash(source: string, offer: string, accept: Accept): Promise<string> {
  return sha256Hash(
    stableStringify({ v: FORMAT_VERSION, terms: await sha256Hash(source), offer, accept: { at: accept.at, sig: accept.sig } })
  );
}

function bytesOf(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_, index) => parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

async function node(prefix: number, ...parts: string[]): Promise<string> {
  const data = new Uint8Array(1 + parts.length * 32);
  data[0] = prefix;
  parts.forEach((part, index) => data.set(bytesOf(part), 1 + index * 32));
  return toHex(await crypto.subtle.digest('SHA-256', data));
}

export function isPath(value: unknown): value is PathStep[] {
  return (
    Array.isArray(value) && value.length <= MAX_PATH &&
    value.every((step) => step && typeof step === 'object' && (step.side === 'l' || step.side === 'r') && isHash(step.hash))
  );
}

/** Rechnet vom Beleg über die Nachbarn bis zur Wurzel des Tages */
export async function rootOf(receipt: string, path: PathStep[]): Promise<string> {
  let hash = await node(0, receipt);
  for (const step of path) hash = step.side === 'l' ? await node(1, step.hash, hash) : await node(1, hash, step.hash);
  return hash;
}

/** Ein Nachweis des Dienstes, der rechnerisch zum Beleg passt, sonst null */
export async function checkProof(receipt: string, value: unknown): Promise<Proof | null> {
  if (!value || typeof value !== 'object') return null;
  const { root, path, block, time, txid } = value as Proof;
  if (!isHash(root) || !isPath(path) || !isHash(txid) || !isIso(time)) return null;
  if (typeof block !== 'number' || !Number.isInteger(block) || block <= 0) return null;
  if ((await rootOf(receipt, path)) !== root) return null;
  return { root, path: path.map(({ side, hash }) => ({ side, hash })), block, time, txid };
}

// --- Beleg prüfen ---

export interface CheckedReceipt {
  receipt: Receipt;
  terms: Terms;
  hash: string;
  /** Unterschrift dessen, der vorgeschlagen hat */
  offerValid: boolean;
  acceptValid: boolean;
  /** missing: Zur Abmachung gehört ein Foto, das im Beleg fehlt */
  photo: 'none' | 'valid' | 'changed' | 'missing';
  /** Der Nachweis, wenn er rechnerisch zum Beleg passt */
  proof: Proof | null;
  /** Im Beleg steht ein Nachweis, der nicht passt */
  proofBroken: boolean;
  fromPrint: string;
  toPrint: string;
}

/** Höchstgröße einer Belegdatei in Zeichen */
export const MAX_RECEIPT_CHARS = 100_000;

/** Liest einen Beleg und prüft alles, was ohne Netz prüfbar ist */
export async function checkReceipt(source: string): Promise<CheckedReceipt | null> {
  if (source.length > MAX_RECEIPT_CHARS) return null;
  let receipt: Receipt;
  try {
    receipt = JSON.parse(source) as Receipt;
  } catch {
    return null;
  }
  if (!receipt || typeof receipt !== 'object' || receipt.type !== RECEIPT_TYPE || receipt.v !== FORMAT_VERSION) return null;
  const terms = parseTerms(receipt.terms);
  if (!terms || typeof receipt.offer !== 'string' || !receipt.accept || typeof receipt.accept !== 'object') return null;

  const offerValid = await verifyOffer(terms, receipt.terms, receipt.offer);
  const acceptValid = await verifyAccept(terms, receipt.terms, receipt.accept);
  const hash = await receiptHash(receipt.terms, receipt.offer, receipt.accept);
  let photo: CheckedReceipt['photo'] = terms.photo ? 'missing' : 'none';
  if (receipt.photo !== undefined) {
    photo = terms.photo && isPicture(receipt.photo) && (await pictureHash(receipt.photo)) === terms.photo ? 'valid' : 'changed';
  }
  const proof = receipt.proof ? await checkProof(hash, receipt.proof) : null;
  return {
    receipt,
    terms,
    hash,
    offerValid,
    acceptValid,
    photo,
    proof,
    proofBroken: !!receipt.proof && !proof,
    fromPrint: await printOf(terms.from.key),
    toPrint: await printOf(terms.to.key),
  };
}

async function printOf(key: string): Promise<string> {
  try {
    return await createFingerprint(key);
  } catch {
    return '';
  }
}

