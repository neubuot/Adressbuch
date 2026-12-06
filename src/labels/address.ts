/**
 * Postanschriften: Vollständigkeit prüfen und in Zeilen setzen, wie sie im
 * Zielland üblich sind.
 */

import type { AddressCardField, RemoteCard } from '../types';

/** Die Felder einer Karte, die zur Postanschrift gehören */
export const POSTAL_FIELDS: AddressCardField[] = ['street', 'houseNumber', 'postalCode', 'city', 'state', 'country'];

/** Die Felder, aus denen der Empfängername entsteht */
export const NAME_FIELDS: AddressCardField[] = ['titlePrefix', 'firstName', 'lastName', 'titleSuffix', 'organization'];

const COUNTRY_CODES: Record<string, string> = {
  de: 'DE', deutschland: 'DE', germany: 'DE',
  at: 'AT', österreich: 'AT', oesterreich: 'AT', austria: 'AT',
  ch: 'CH', schweiz: 'CH', switzerland: 'CH', suisse: 'CH',
  li: 'LI', liechtenstein: 'LI',
  fr: 'FR', frankreich: 'FR', france: 'FR',
  it: 'IT', italien: 'IT', italy: 'IT', italia: 'IT',
  nl: 'NL', niederlande: 'NL', netherlands: 'NL', holland: 'NL',
  be: 'BE', belgien: 'BE', belgium: 'BE',
  lu: 'LU', luxemburg: 'LU', luxembourg: 'LU',
  es: 'ES', spanien: 'ES', spain: 'ES',
  pl: 'PL', polen: 'PL', poland: 'PL',
  dk: 'DK', dänemark: 'DK', denmark: 'DK',
  gb: 'GB', uk: 'GB', großbritannien: 'GB', 'vereinigtes königreich': 'GB', 'united kingdom': 'GB', england: 'GB',
  ie: 'IE', irland: 'IE', ireland: 'IE',
  us: 'US', usa: 'US', 'vereinigte staaten': 'US', 'united states': 'US',
  ca: 'CA', kanada: 'CA', canada: 'CA',
  au: 'AU', australien: 'AU', australia: 'AU',
  mk: 'MK', nordmazedonien: 'MK', 'north macedonia': 'MK',
};

/** Name des Landes, wie er auf einem Brief aus Deutschland steht (Großbuchstaben) */
const COUNTRY_NAMES: Record<string, string> = {
  DE: 'DEUTSCHLAND', AT: 'ÖSTERREICH', CH: 'SCHWEIZ', LI: 'LIECHTENSTEIN', FR: 'FRANKREICH', IT: 'ITALIEN',
  NL: 'NIEDERLANDE', BE: 'BELGIEN', LU: 'LUXEMBURG', ES: 'SPANIEN', PL: 'POLEN', DK: 'DÄNEMARK',
  GB: 'VEREINIGTES KÖNIGREICH', IE: 'IRLAND', US: 'USA', CA: 'KANADA', AU: 'AUSTRALIEN', MK: 'NORDMAZEDONIEN',
};

/** Länder, in denen die Hausnummer vor der Straße steht */
const NUMBER_FIRST = new Set(['US', 'CA', 'AU', 'GB', 'IE', 'FR', 'LU']);
/** Länder, in denen Ort, Region und Postleitzahl in dieser Reihenfolge in einer Zeile stehen */
const CITY_STATE_ZIP = new Set(['US', 'CA', 'AU']);
/** Länder, in denen die Postleitzahl in einer eigenen Zeile unter dem Ort steht */
const ZIP_OWN_LINE = new Set(['GB', 'IE']);

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Ländercode zu einer Angabe wie "Deutschland", "DE" oder "germany"; '' wenn unbekannt oder leer */
export function countryCode(value: string | undefined): string {
  const text = clean(value).toLowerCase();
  if (!text) return '';
  return COUNTRY_CODES[text] ?? (/^[a-z]{2}$/.test(text) ? text.toUpperCase() : '');
}

/** Name des Empfängers für die erste Zeile */
export function recipientName(card: RemoteCard | undefined): string {
  if (!card) return '';
  const person = [clean(card.titlePrefix), clean(card.firstName), clean(card.lastName)].filter(Boolean).join(' ');
  const full = person && clean(card.titleSuffix) ? `${person}, ${clean(card.titleSuffix)}` : person;
  return full || clean(card.organization);
}

/** Was für eine zustellbare Anschrift fehlt, in Worten. Leer, wenn alles da ist. */
export function missingParts(card: RemoteCard | undefined): string[] {
  const missing: string[] = [];
  if (!recipientName(card)) missing.push('Name');
  if (!clean(card?.street)) missing.push('Straße');
  if (!clean(card?.postalCode)) missing.push('Postleitzahl');
  if (!clean(card?.city)) missing.push('Ort');
  return missing;
}

export function isCompleteAddress(card: RemoteCard | undefined): boolean {
  return missingParts(card).length === 0;
}

/** true, wenn die Karte eine Postanschrift enthält (ohne den Namen zu betrachten) */
export function hasPostalAddress(card: RemoteCard | undefined): boolean {
  return !!clean(card?.street) && !!clean(card?.postalCode) && !!clean(card?.city);
}

/** Nur die Angaben einer Karte, die für eine Anschrift gebraucht werden */
export function postalPart(card: RemoteCard | undefined): RemoteCard {
  const result: RemoteCard = {};
  for (const field of [...NAME_FIELDS, ...POSTAL_FIELDS]) {
    const value = clean(card?.[field]);
    if (value) result[field] = value.slice(0, 200);
  }
  return result;
}

/**
 * Setzt die Anschrift in Zeilen, wie sie im Zielland üblich sind. Das Land
 * steht nur dabei, wenn es vom eigenen Land abweicht.
 */
export function formatAddress(card: RemoteCard | undefined, homeCountry = 'DE'): string[] {
  if (!card) return [];
  const home = countryCode(homeCountry) || 'DE';
  // Ein eingetragenes, aber unbekanntes Land gilt als Ausland und steht so auf dem Etikett
  const code = countryCode(card.country) || (clean(card.country) ? '??' : home);
  const name = recipientName(card);
  const street = clean(card.street);
  const number = clean(card.houseNumber);
  const zip = clean(card.postalCode);
  const city = clean(card.city);
  const state = clean(card.state);

  const lines: string[] = [];
  if (name) lines.push(name);

  const streetLine = NUMBER_FIRST.has(code) ? [number, street].filter(Boolean).join(' ') : [street, number].filter(Boolean).join(' ');
  if (streetLine) lines.push(streetLine);

  if (CITY_STATE_ZIP.has(code)) {
    const line = [city.toUpperCase(), state.toUpperCase(), zip].filter(Boolean).join(' ');
    if (line) lines.push(line);
  } else if (ZIP_OWN_LINE.has(code)) {
    if (city) lines.push(city.toUpperCase());
    if (zip) lines.push(zip.toUpperCase());
  } else {
    const line = [zip, city].filter(Boolean).join(' ');
    if (line) lines.push(line);
  }

  if (code !== home) {
    const country = COUNTRY_NAMES[code] ?? clean(card.country).toUpperCase();
    if (country) lines.push(country);
  }
  return lines;
}
