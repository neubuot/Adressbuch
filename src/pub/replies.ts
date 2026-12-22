/**
 * Karten tauschen: Wer die Karte hinter einem Link sieht, kann seine eigene
 * zurückschicken, ohne die App zu haben.
 *
 * Zu jedem Link gehören dafür einige Antwortfächer. Der Gast sucht sich ein
 * freies aus und legt seine Karte hinein. Sie ist für den öffentlichen
 * Schlüssel des Eigentümers verschlüsselt (siehe requests.ts): Andere, die
 * denselben Link haben, können sie nicht lesen, der Dienst ebenso wenig. Das
 * Gerät des Eigentümers holt die Karte ab und gibt das Fach wieder frei.
 *
 * Wer den Link hat, könnte wartende Karten überschreiben oder die Fächer
 * füllen. Lesen oder etwas unter fremdem Namen einschmuggeln, das ungefragt in
 * den Kontakten landet, kann er nicht: Jede Karte wartet auf Zustimmung.
 */

import type { KeyPair } from '../utils/crypto';
import type { RemoteCard } from '../types';
import { sanitizeRemoteCard } from '../utils/policy';
import { deriveSealedSlot, isKeyTag, isSecret, openShared, sealShared, type BoxRequest, type SealedSlot } from './sealed';
import { openForKey, sealForKey } from './requests';
import type { LinkToken } from './pub-sync';

/** So viele Antworten können je Link gleichzeitig warten */
export const REPLY_SLOTS = 12;
const LABEL = 'rueckkarte';

export interface CardReply {
  /** Zufällige Kennung dieser Sendung; mit derselben Kennung ersetzt eine zweite die erste */
  id: string;
  card: RemoteCard;
  /** Der Gast hält seine Karte über diesen Link aktuell */
  link?: LinkToken;
}

/** Alle Antwortfächer sind belegt */
export class RepliesFullError extends Error {}

export function replySlots(secret: string): Promise<SealedSlot[]> {
  return Promise.all(Array.from({ length: REPLY_SLOTS }, (_, index) => deriveSealedSlot(secret, `karte|antwort|${index}`)));
}

async function isFree(target: SealedSlot, data: string | undefined): Promise<boolean> {
  if (!data) return true;
  const content = await openShared(target, data);
  return !content || content.t !== 'antwort';
}

/** Legt die Karte des Gastes in ein freies Fach */
export async function sendReply(request: BoxRequest, secret: string, ownerPublicKey: string, reply: CardReply): Promise<void> {
  const targets = await replySlots(secret);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { got } = await request({ get: Object.fromEntries(targets.map((target) => [target.slot, ''])) });
    const free: SealedSlot[] = [];
    for (const target of targets) if (await isFree(target, got[target.slot]?.data)) free.push(target);
    if (free.length === 0) throw new RepliesFullError('Alle Antwortfächer sind belegt');

    const target = free[Math.floor(Math.random() * free.length)];
    const data = await sealForKey(target, ownerPublicKey, reply, LABEL);
    const v = (await request({ put: { [target.slot]: data } })).put[target.slot];
    if (!v) throw new Error('Die Karte wurde nicht angenommen');
    // Hat gleichzeitig jemand anders dasselbe Fach genommen? Dann noch einmal
    const now = (await request({ get: { [target.slot]: v } })).got[target.slot];
    if (!now || (await isFree(target, now.data))) return;
  }
  throw new RepliesFullError('Kein freies Antwortfach gefunden');
}

/** Öffnet, was in einem Antwortfach liegt. null: frei oder nicht lesbar. */
export async function openReply(target: SealedSlot, keyPair: KeyPair, data: string): Promise<CardReply | null> {
  const content = await openForKey(target, keyPair, data, LABEL);
  if (!content || !isSecret(content.id)) return null;
  const card = sanitizeRemoteCard(content.card);
  if (Object.values(card).every((value) => !value)) return null;
  const link = content.link as { secret?: unknown; tag?: unknown } | undefined;
  return {
    id: content.id,
    card,
    ...(link && isSecret(link.secret) && isKeyTag(link.tag) ? { link: { secret: link.secret, tag: link.tag } } : {}),
  };
}

/** Der Inhalt, der ein abgeholtes Fach wieder frei macht */
export function freeMarker(target: SealedSlot): Promise<string> {
  return sealShared(target, { t: 'leer', n: Date.now() });
}
