/**
 * Einladungen, die auch gelten, wenn nicht beide gleichzeitig da sind.
 *
 * Der Einladungslink trägt neben dem kurzen Code ein zufälliges Geheimnis
 * (128 Bit, hinter dem #, erreicht keinen Server) und die Kurzform des
 * Schlüssels, der einlädt. So kann sich niemand, an den der Link gerät, als
 * die einladende Person ausgeben. Aus dem Geheimnis entstehen
 *   - ein Raum bei der Vermittlung, in dem sich beide Geräte direkt finden,
 *   - ein Fach mit dem Angebot: wer einlädt, signiert mit dessen Geräteschlüssel,
 *   - ein Fach für die Zusage der eingeladenen Person, von ihr signiert,
 *   - ein Nachweis für den direkten Weg: Wer nur den Raum kennt, etwa der
 *     Dienst, wird darüber nicht zum Kontakt.
 * So erfahren beide den Schlüssel des anderen, auch wenn einer die App
 * inzwischen geschlossen hat oder das Netz keinen direkten Weg zulässt.
 * Die Karten laufen danach wie immer: direkt oder über das Postfach.
 *
 * Eine Einladung gilt für genau eine Person und höchstens sieben Tage. Der
 * kurze Code zum Eintippen ist zu kurz für ein Geheimnis. Er gilt deshalb nur,
 * solange die Seite mit dem Code offen ist.
 */

import { deriveSealedSlot, isKeyTag, isSecret, openSigned, sealSigned, type BoxRequest } from '../pub/sealed';
import type { KeyPair } from '../utils/crypto';

const STORE_KEY = 'adressbuch.einladungen';
/** Angebote, die beim Dienst noch zu schließen sind */
const CLOSING_KEY = 'adressbuch.einladungen.schliessen';
/** Eigene Zusagen, zu denen die einladende Person noch nichts gesagt hat */
const PENDING_KEY = 'adressbuch.zusagen';
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Nur gezeigt, nicht verschickt: Wer gescannt hat, braucht etwas Zeit für den ersten Start */
export const INVITE_SHOWN_MS = 60 * 60 * 1000;
/** So lange wird nach Ablauf noch nach einer rechtzeitig gegebenen Zusage gesehen */
export const ANSWER_GRACE_MS = 30 * 24 * 60 * 60 * 1000;
/** Mehr offene Einladungen merkt sich ein Gerät nicht; nur gezeigte und alte fallen zuerst weg */
export const MAX_INVITES = 40;

/** Eine offene Einladung, so wie sie dieses Gerät aufbewahrt */
export interface OpenInvite {
  /** Kurzer Code im Link; er allein gilt nur, solange die Seite offen ist */
  code: string;
  secret: string;
  /** Kurzform des eigenen Schlüssels; steht im Link */
  tag: string;
  /** Freigabe für die Person, die annimmt */
  fields: string[];
  /** Importierter Eintrag, der in die Verbindung übergehen soll */
  mergeLocalId?: string;
  createdAt: number;
  expires: number;
  /** Der Link wurde geteilt oder kopiert */
  shared?: boolean;
  /** Das Angebot liegt mit dieser Frist im Fach */
  posted?: number;
}

/** Liegt das Angebot mit der geltenden Frist bereit? Dann gilt der Link auch bei geschlossener App. */
export function isPosted(invite: OpenInvite): boolean {
  return invite.posted === invite.expires;
}

function isOpenInvite(value: unknown): value is OpenInvite {
  const item = value as Partial<OpenInvite> | null;
  return (
    !!item &&
    typeof item === 'object' &&
    isSecret(item.secret) &&
    isKeyTag(item.tag) &&
    typeof item.code === 'string' &&
    Array.isArray(item.fields) &&
    item.fields.every((field) => typeof field === 'string') &&
    typeof item.createdAt === 'number' &&
    typeof item.expires === 'number'
  );
}

/** Alle Einladungen, zu denen noch eine Zusage eintreffen kann, auch abgelaufene */
export function loadAwaited(now: number = Date.now()): OpenInvite[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isOpenInvite)
      .filter((item) => item.expires + ANSWER_GRACE_MS > now);
  } catch {
    return [];
  }
}

/** Die offenen Einladungen dieses Geräts, die neueste zuerst; abgelaufene fehlen */
export function loadInvites(now: number = Date.now()): OpenInvite[] {
  return loadAwaited(now).filter((item) => item.expires > now);
}

function saveInvites(invites: OpenInvite[]): void {
  const kept = new Set(
    [...invites].sort((a, b) => Number(!!b.shared) - Number(!!a.shared) || b.createdAt - a.createdAt).slice(0, MAX_INVITES)
  );
  try {
    if (invites.length === 0) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(invites.filter((item) => kept.has(item))));
  } catch {
    // Ohne Speicher gilt die Einladung nur, solange die App offen ist
  }
}

/** Legt eine Einladung ab oder ändert sie */
export function putInvite(invite: OpenInvite): void {
  saveInvites([invite, ...loadAwaited().filter((item) => item.secret !== invite.secret)].sort((a, b) => b.createdAt - a.createdAt));
}

/** Ändert eine Einladung; eine inzwischen verbrauchte entsteht dadurch nicht neu */
export function patchInvite(secret: string, change: Partial<OpenInvite>): void {
  saveInvites(loadAwaited().map((item) => (item.secret === secret ? { ...item, ...change } : item)));
}

export function dropInvite(secret: string): void {
  saveInvites(loadAwaited().filter((item) => item.secret !== secret));
}

/** Ein Angebot, das beim Dienst noch zu schließen ist. `direct`: Die Einladung gilt weiter, aber nur direkt. */
export interface ClosingOffer {
  secret: string;
  direct?: boolean;
  /** Wer sie bekommen hat (Kurzform des Schlüssels); fehlt beim Zurückziehen */
  guest?: string;
}

export function loadClosing(): ClosingOffer[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CLOSING_KEY) || '[]');
    return Array.isArray(parsed) ? (parsed as ClosingOffer[]).filter((item) => isSecret(item?.secret)) : [];
  } catch {
    return [];
  }
}

function saveClosing(items: ClosingOffer[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(CLOSING_KEY);
    else localStorage.setItem(CLOSING_KEY, JSON.stringify(items.slice(-MAX_INVITES)));
  } catch {
    // Dann verfällt das Angebot mit seiner Frist
  }
}

/** Merkt ein Angebot zum Schließen vor; erledigt wird es, sobald der Dienst erreichbar ist */
export function addClosing(secret: string, more: Omit<ClosingOffer, 'secret'> = {}): void {
  saveClosing([...loadClosing().filter((item) => item.secret !== secret), { secret, ...more }]);
}

export function dropClosing(secret: string): void {
  saveClosing(loadClosing().filter((item) => item.secret !== secret));
}

/** Das Adressbuch wird ersetzt: Verschickte Einladungen sollen niemandem mehr eine Verbindung vorspiegeln */
export function abandonInvites(): void {
  for (const invite of loadInvites()) if (invite.posted !== undefined) addClosing(invite.secret);
  saveInvites([]);
  savePending([]);
}

/**
 * Eine eigene Zusage, bis feststeht, wer die Einladung bekommen hat. War
 * jemand anderes schneller, soll kein Kontakt stehen bleiben, den die andere
 * Seite nicht kennt. Ging nur die Antwort verloren, entsteht er nachträglich.
 */
export interface PendingAcceptance {
  secret: string;
  /** Kurzform des Schlüssels, der einlädt */
  tag: string;
  fields: string[];
  mergeLocalId?: string;
  at: number;
  /** Der Kontakt ist hier schon angelegt; `fresh`: Es gab ihn vorher nicht */
  connectionId?: string;
  fresh?: boolean;
}

export function loadPending(now: number = Date.now()): PendingAcceptance[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return (parsed as PendingAcceptance[]).filter(
      (item) => isSecret(item?.secret) && isKeyTag(item.tag) && Array.isArray(item.fields) && item.at + INVITE_TTL_MS + ANSWER_GRACE_MS > now
    );
  } catch {
    return [];
  }
}

function savePending(items: PendingAcceptance[]): void {
  try {
    if (items.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(items.slice(-MAX_INVITES)));
  } catch {
    // Dann bleibt es beim Stand nach der Zusage
  }
}

export function putPending(item: PendingAcceptance): void {
  savePending([...loadPending().filter((other) => other.secret !== item.secret), item]);
}

export function dropPending(secret: string): void {
  savePending(loadPending().filter((item) => item.secret !== secret));
}

/** Raum bei der Vermittlung, in dem sich beide über den Link finden */
export async function inviteRoom(secret: string): Promise<string> {
  return (await deriveSealedSlot(secret, 'einladung|raum')).slot;
}

/** Nachweis, dass jemand den Link kennt, gebunden an genau diese Leitung und beide Schlüssel */
export async function inviteProof(secret: string, text: string): Promise<string> {
  const encoder = new TextEncoder();
  const { slot } = await deriveSealedSlot(secret, 'einladung|nachweis');
  const key = await crypto.subtle.importKey('raw', encoder.encode(slot), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
  return Array.from(mac, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const offerSlot = (secret: string) => deriveSealedSlot(secret, 'einladung|angebot');
const acceptSlot = (secret: string) => deriveSealedSlot(secret, 'einladung|zusage');

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}

/** Legt das Angebot ab. false: Der Dienst hat es nicht angenommen. */
export async function postOffer(request: BoxRequest, keyPair: KeyPair, invite: OpenInvite, name: string): Promise<boolean> {
  const target = await offerSlot(invite.secret);
  const data = await sealSigned(target, keyPair, { t: 'einladung', name, expires: invite.expires });
  return !!(await request({ put: { [target.slot]: data } })).put[target.slot];
}

/** Macht das Angebot ungültig: angenommen oder zurückgezogen. `direct`: Es geht nur noch direkt. */
export async function closeOffer(request: BoxRequest, keyPair: KeyPair, { secret, direct, guest }: ClosingOffer, name = ''): Promise<void> {
  const target = await offerSlot(secret);
  const data = await sealSigned(target, keyPair, {
    t: direct ? 'direkt' : 'aus',
    at: Date.now(),
    ...(guest ? { guest, name } : {}),
  });
  if (!(await request({ put: { [target.slot]: data } })).put[target.slot]) throw new Error('Das Angebot wurde nicht geschlossen');
}

/** Was die eingeladene Person über die Einladung erfährt */
export type InviteLookup =
  | { status: 'open'; name: string; publicKey: string; tag: string }
  /** Zurückgezogen oder vergeben, dann an `guest` */
  | { status: 'closed'; publicKey: string; name: string; guest?: string }
  | { status: 'expired'; name: string }
  /** Nichts hinterlegt: Dann geht es nur, wenn beide die App offen haben */
  | { status: 'missing' }
  | { status: 'unreachable' };

/** Geheimnis und Kurzform des Schlüssels aus dem Link */
export interface InviteKey {
  secret: string;
  tag: string;
}

export async function lookupInvite(request: BoxRequest, { secret, tag }: InviteKey, now: number = Date.now()): Promise<InviteLookup> {
  let target;
  let data: string | undefined;
  try {
    target = await offerSlot(secret);
    data = (await request({ get: { [target.slot]: '' } })).got[target.slot]?.data;
  } catch {
    return { status: 'unreachable' };
  }
  if (!data) return { status: 'missing' };
  const opened = await openSigned(target, data);
  // Nur die Person, die der Link nennt, kann einladen oder die Einladung schließen
  if (!opened || opened.tag !== tag) return { status: 'missing' };
  const name = text(opened.content.name, 120);
  if (opened.content.t === 'aus') {
    const { guest } = opened.content;
    return { status: 'closed', publicKey: opened.publicKey, name, ...(isKeyTag(guest) ? { guest } : {}) };
  }
  if (opened.content.t !== 'einladung') return { status: 'missing' };
  const expires = opened.content.expires;
  if (typeof expires !== 'number' || expires <= now) return { status: 'expired', name };
  return { status: 'open', name, publicKey: opened.publicKey, tag: opened.tag };
}

/**
 * Hinterlegt die Zusage. `taken`: Eine andere Person war schneller; ihre
 * Zusage bleibt stehen. Wirft, wenn der Dienst nicht erreichbar ist.
 */
export async function postAcceptance(
  request: BoxRequest,
  keyPair: KeyPair,
  secret: string,
  hostTag: string,
  name: string
): Promise<'ok' | 'taken'> {
  const target = await acceptSlot(secret);
  const before = (await request({ get: { [target.slot]: '' } })).got[target.slot]?.data;
  if (before) {
    const opened = await openSigned(target, before);
    if (opened && opened.content.t === 'zusage' && opened.content.to === hostTag && opened.publicKey !== keyPair.publicKey) {
      return 'taken';
    }
  }
  const data = await sealSigned(target, keyPair, { t: 'zusage', to: hostTag, name });
  const written = await request({ put: { [target.slot]: data } });
  if (!written.put[target.slot]) throw new Error('Die Zusage wurde nicht angenommen');
  return 'ok';
}

export interface Acceptance {
  secret: string;
  publicKey: string;
  /** Kurzform des Schlüssels */
  tag: string;
  name: string;
}

/** Fächer je Anfrage; der Dienst nimmt nur eine begrenzte Zahl an */
const SLOTS_PER_REQUEST = 40;

/**
 * Holt die Zusagen zu den eigenen Einladungen ab. `lost` nennt die, deren
 * Angebot fehlt oder von jemand anderem überschrieben wurde.
 */
export async function readAcceptances(
  request: BoxRequest,
  secrets: string[],
  ownTag: string,
  ownKey: string
): Promise<{ found: Acceptance[]; lost: string[] }> {
  const targets = await Promise.all(
    secrets.map(async (secret) => ({ secret, accept: await acceptSlot(secret), offer: await offerSlot(secret) }))
  );
  const slots = targets.flatMap(({ accept, offer }) => [accept.slot, offer.slot]);
  const got: Record<string, { data: string }> = {};
  for (let i = 0; i < slots.length; i += SLOTS_PER_REQUEST) {
    const part = slots.slice(i, i + SLOTS_PER_REQUEST);
    Object.assign(got, (await request({ get: Object.fromEntries(part.map((slot) => [slot, ''])) })).got);
  }
  const found: Acceptance[] = [];
  const lost: string[] = [];
  for (const { secret, accept, offer } of targets) {
    const posted = got[offer.slot]?.data ? await openSigned(offer, got[offer.slot].data) : null;
    if (posted?.tag !== ownTag) lost.push(secret);
    const data = got[accept.slot]?.data;
    const opened = data ? await openSigned(accept, data) : null;
    if (!opened || opened.content.t !== 'zusage' || opened.content.to !== ownTag || opened.publicKey === ownKey) continue;
    found.push({ secret, publicKey: opened.publicKey, tag: opened.tag, name: text(opened.content.name, 120) });
  }
  return { found, lost };
}

/** Der Teil des Links, der ohne gleichzeitige Anwesenheit verbindet */
export function inviteToken({ secret, tag }: InviteKey): string {
  return `${secret}.${tag}`;
}

export interface Invitation {
  code: string;
  /** Fehlt beim kurzen Code und bei Links älterer Fassungen */
  key?: InviteKey;
}

/**
 * Liest eine Einladung aus einem Link, einem gescannten QR-Code oder einem
 * eingetippten Code. null, wenn nichts davon zu erkennen ist.
 */
export function parseInvite(input: string): Invitation | null {
  const trimmed = input.trim();
  const link = trimmed.match(/verbinden\/([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})(?![A-Za-z0-9-])(?:\/([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-]))?/);
  if (link) {
    const code = link[1].replace('-', '').toUpperCase();
    // Beim Kopieren abgeschnitten: Nur mit dem Code allein käme meist keine Verbindung zustande
    if (!link[2] && /^\/[^\s/]/.test(trimmed.slice((link.index ?? 0) + link[0].length))) return null;
    return link[2] ? { code, key: { secret: link[2], tag: link[3] } } : { code };
  }
  try {
    // ältere QR-Codes enthielten JSON mit dem Code
    const legacy: unknown = JSON.parse(trimmed);
    const room = legacy && typeof legacy === 'object' ? (legacy as { roomCode?: unknown }).roomCode : undefined;
    if (typeof room === 'string') return parseInvite(room);
  } catch {
    // kein JSON
  }
  const plain = trimmed.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{8}$/.test(plain) ? { code: plain } : null;
}

/** Andere Links der App, die jemand statt einer Einladung einfügt oder scannt: Karte, Liste, Anschrift */
export function parseAppLink(input: string): string[] | null {
  const match = input.trim().match(/^https?:\/\/[^#]+#\/(k|g|a|pruefen)\/([^\s/?#]+)$/);
  return match ? [match[1], match[2]] : null;
}
