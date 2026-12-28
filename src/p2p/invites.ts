/**
 * Einladungen, die auch gelten, wenn nicht beide gleichzeitig da sind.
 *
 * Der Einladungslink trägt neben dem kurzen Code ein zufälliges Geheimnis
 * (128 Bit, hinter dem #, erreicht keinen Server). Daraus entstehen
 *   - ein Raum bei der Vermittlung, in dem sich beide Geräte direkt finden,
 *   - ein Fach mit dem Angebot: wer einlädt, signiert mit dessen Geräteschlüssel,
 *   - ein Fach für die Zusage der eingeladenen Person, von ihr signiert.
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
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Nur gezeigt, nicht verschickt: Wer gescannt hat, braucht etwas Zeit für den ersten Start */
export const INVITE_SHOWN_MS = 60 * 60 * 1000;
/** Mehr offene Einladungen merkt sich ein Gerät nicht; die ältesten fallen weg */
export const MAX_INVITES = 20;

/** Eine offene Einladung, so wie sie dieses Gerät aufbewahrt */
export interface OpenInvite {
  /** Kurzer Code im Link; er allein gilt nur, solange die Seite offen ist */
  code: string;
  secret: string;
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
    typeof item.code === 'string' &&
    Array.isArray(item.fields) &&
    item.fields.every((field) => typeof field === 'string') &&
    typeof item.createdAt === 'number' &&
    typeof item.expires === 'number'
  );
}

/** Die offenen Einladungen dieses Geräts, die neueste zuerst; abgelaufene fehlen */
export function loadInvites(now: number = Date.now()): OpenInvite[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isOpenInvite).filter((item) => item.expires > now);
  } catch {
    return [];
  }
}

function saveInvites(invites: OpenInvite[]): void {
  try {
    if (invites.length === 0) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(invites.slice(0, MAX_INVITES)));
  } catch {
    // Ohne Speicher gilt die Einladung nur, solange die App offen ist
  }
}

/** Legt eine Einladung ab oder ändert sie */
export function putInvite(invite: OpenInvite): void {
  saveInvites([invite, ...loadInvites().filter((item) => item.secret !== invite.secret)].sort((a, b) => b.createdAt - a.createdAt));
}

/** Ändert eine noch offene Einladung; eine inzwischen verbrauchte entsteht dadurch nicht neu */
export function patchInvite(secret: string, change: Partial<OpenInvite>): void {
  saveInvites(loadInvites().map((item) => (item.secret === secret ? { ...item, ...change } : item)));
}

export function dropInvite(secret: string): void {
  saveInvites(loadInvites().filter((item) => item.secret !== secret));
}

/** Raum bei der Vermittlung, in dem sich beide über den Link finden */
export async function inviteRoom(secret: string): Promise<string> {
  return (await deriveSealedSlot(secret, 'einladung|raum')).slot;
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

/** Macht das Angebot ungültig: angenommen oder zurückgezogen */
export async function closeOffer(request: BoxRequest, keyPair: KeyPair, secret: string): Promise<void> {
  const target = await offerSlot(secret);
  await request({ put: { [target.slot]: await sealSigned(target, keyPair, { t: 'aus', at: Date.now() }) } });
}

/** Was die eingeladene Person über die Einladung erfährt */
export type InviteLookup =
  | { status: 'open'; name: string; publicKey: string; tag: string }
  /** Schon benutzt oder zurückgezogen */
  | { status: 'closed' }
  | { status: 'expired'; name: string }
  /** Nichts hinterlegt: Dann geht es nur, wenn beide die App offen haben */
  | { status: 'missing' }
  | { status: 'unreachable' };

export async function lookupInvite(request: BoxRequest, secret: string, now: number = Date.now()): Promise<InviteLookup> {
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
  if (!opened) return { status: 'missing' };
  if (opened.content.t === 'aus') return { status: 'closed' };
  if (opened.content.t !== 'einladung') return { status: 'missing' };
  const name = text(opened.content.name, 120);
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
  name: string;
}

/** Holt die Zusagen zu den eigenen Einladungen ab */
export async function readAcceptances(request: BoxRequest, secrets: string[], ownTag: string, ownKey: string): Promise<Acceptance[]> {
  const targets = await Promise.all(secrets.map(async (secret) => ({ secret, target: await acceptSlot(secret) })));
  if (targets.length === 0) return [];
  const answer = await request({ get: Object.fromEntries(targets.map(({ target }) => [target.slot, ''])) });
  const found: Acceptance[] = [];
  for (const { secret, target } of targets) {
    const data = answer.got[target.slot]?.data;
    const opened = data ? await openSigned(target, data) : null;
    if (!opened || opened.content.t !== 'zusage' || !isKeyTag(opened.content.to) || opened.content.to !== ownTag) continue;
    if (opened.publicKey === ownKey) continue;
    found.push({ secret, publicKey: opened.publicKey, name: text(opened.content.name, 120) });
  }
  return found;
}

/**
 * Liest eine Einladung aus einem Link, einem gescannten QR-Code oder einem
 * eingetippten Code. null, wenn nichts davon zu erkennen ist.
 */
export function parseInvite(input: string): { code: string; secret?: string } | null {
  const trimmed = input.trim();
  const link = trimmed.match(/verbinden\/([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})(?:\/([A-Za-z0-9_-]{22}))?(?![A-Za-z0-9_-])/);
  if (link) {
    const code = link[1].replace('-', '').toUpperCase();
    return isSecret(link[2]) ? { code, secret: link[2] } : { code };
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
