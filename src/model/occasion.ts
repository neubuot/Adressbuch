/**
 * Anlässe: Für wen liegt welche Postanschrift vor, und welche gilt?
 */

import type { Connection, Occasion, OccasionEntry, RemoteCard } from '../types';
import { hasPostalAddress, isCompleteAddress, missingParts, postalPart, recipientName, POSTAL_FIELDS } from '../labels/address';
import { contactName } from './contact';
import { toCsv } from '../io/csv';

export type OccasionStatus =
  /** Der Empfänger hat seine Anschrift für diesen Anlass genannt oder bestätigt */
  | 'confirmed'
  /** Ein Link ist unterwegs, eine Antwort steht aus */
  | 'open'
  /** Ein verbundener Kontakt gibt seine Anschrift dauerhaft frei */
  | 'shared'
  /** Die Anschrift steht im eigenen Adressbuch, stammt aber nicht vom Empfänger */
  | 'known'
  | 'expired'
  | 'revoked'
  | 'missing';

export const STATUS_TEXT: Record<OccasionStatus, string> = {
  confirmed: 'Für diesen Anlass bestätigt',
  open: 'Anfrage offen',
  shared: 'Anschrift freigegeben',
  known: 'Anschrift vorhanden, nicht bestätigt',
  expired: 'Link abgelaufen, keine Antwort',
  revoked: 'Anfrage widerrufen',
  missing: 'Anschrift fehlt',
};

export interface OccasionRow {
  connection: Connection;
  entry: OccasionEntry;
  name: string;
  status: OccasionStatus;
  /** Die Anschrift, die für diesen Anlass gilt (kann unvollständig sein) */
  address: RemoteCard;
  complete: boolean;
  /** Was für eine zustellbare Anschrift fehlt */
  missing: string[];
  /** true, solange der Link beantwortet werden kann */
  linkOpen: boolean;
}

function isPast(iso: string | undefined, now: number): boolean {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) && time <= now;
}

/** true, solange eine Anfrage beantwortet werden kann */
export function isRequestOpen(entry: OccasionEntry, now: number = Date.now()): boolean {
  return !!entry.secret && !entry.revoked && !isPast(entry.expiresAt, now);
}

/** Die Anschrift eines Kontakts aus seiner Karte; der Name kommt notfalls aus der Bezeichnung */
export function contactAddress(connection: Connection): RemoteCard {
  const address = postalPart(connection.remoteCard);
  if (!recipientName(address)) {
    const name = contactName(connection);
    if (name && name !== 'Neuer Kontakt') address.lastName = name;
  }
  return address;
}

/**
 * Welche Anschrift für den Anlass gilt:
 * - Eine einmalige Antwort bleibt beim Anlass und gilt dort.
 * - Sonst gilt die Anschrift, die gerade am Kontakt steht. Gibt der Kontakt
 *   sie dauerhaft frei, ist das immer die aktuelle.
 * - Steht am Kontakt keine, gilt die zuletzt genannte Antwort.
 */
export function effectiveAddress(connection: Connection, entry: OccasionEntry): RemoteCard {
  const own = contactAddress(connection);
  const answered = entry.answer?.address ? postalPart(entry.answer.address) : undefined;
  let address: RemoteCard;
  if (entry.answer?.mode === 'once' && answered) address = answered;
  else if (hasPostalAddress(own)) address = own;
  else address = answered ?? own;
  // Ohne Namen in der Antwort gilt der Name des Kontakts
  if (!recipientName(address)) {
    for (const field of ['titlePrefix', 'firstName', 'lastName', 'titleSuffix', 'organization'] as const) {
      if (own[field]) address = { ...address, [field]: own[field] };
    }
  }
  return address;
}

export function statusOf(connection: Connection, entry: OccasionEntry, now: number = Date.now()): OccasionStatus {
  if (entry.answer) return 'confirmed';
  if (isRequestOpen(entry, now)) return 'open';
  if (hasPostalAddress(connection.remoteCard)) return connection.kind === 'local' ? 'known' : 'shared';
  if (entry.revoked) return 'revoked';
  if (entry.secret && isPast(entry.expiresAt, now)) return 'expired';
  return 'missing';
}

/** Die Zeilen eines Anlasses, nach Namen sortiert. Gelöschte Kontakte fehlen. */
export function occasionRows(
  occasion: Occasion,
  connections: Record<string, Connection>,
  now: number = Date.now()
): OccasionRow[] {
  const rows: OccasionRow[] = [];
  for (const [id, entry] of Object.entries(occasion.entries ?? {})) {
    const connection = connections[id];
    if (!connection) continue;
    const address = effectiveAddress(connection, entry);
    rows.push({
      connection,
      entry,
      name: recipientName(address) || contactName(connection),
      status: statusOf(connection, entry, now),
      address,
      complete: isCompleteAddress(address),
      missing: missingParts(address),
      linkOpen: isRequestOpen(entry, now),
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** CSV mit den vollständigen Anschriften der genannten Zeilen */
export function occasionCsv(rows: OccasionRow[]): string {
  const header = ['name', 'strasse', 'hausnummer', 'postleitzahl', 'ort', 'bundesland', 'land', 'stand'];
  const lines = rows
    .filter((row) => row.complete)
    .map((row) => [
      recipientName(row.address),
      ...POSTAL_FIELDS.map((field) => row.address[field] ?? ''),
      STATUS_TEXT[row.status],
    ]);
  return toCsv([header, ...lines]);
}
