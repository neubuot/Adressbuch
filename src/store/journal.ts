/**
 * Notizbuch für Änderungen, die noch nicht in der Datenbank stehen.
 *
 * Das Schreiben in die Datenbank braucht einen Moment. Wird die Seite genau
 * dann geschlossen, ginge die letzte Änderung verloren. Deshalb wird jede
 * Änderung sofort hier vermerkt und erst gestrichen, wenn sie sicher
 * gespeichert ist. Beim nächsten Start wird nachgeholt, was noch hier steht.
 */

import { arrayBufferToBase64, base64ToArrayBuffer } from '../utils/crypto';

const PREFIX = 'adressbuch.offen.';
/** Größere Änderungen (ein Import) passen nicht in den kleinen Speicher */
const MAX_BYTES = 400_000;

let counter = 0;
const session = Math.random().toString(36).slice(2, 10);

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Vermerkt eine Änderung. Gibt den Schlüssel zurück oder null, wenn sie nicht passt. */
export function noteChange(cardId: string, change: Uint8Array): string | null {
  const target = storage();
  if (!target || change.byteLength > MAX_BYTES) return null;
  const key = `${PREFIX}${Date.now().toString(36).padStart(9, '0')}.${session}.${String(counter++).padStart(6, '0')}`;
  try {
    const bytes = change.buffer.slice(change.byteOffset, change.byteOffset + change.byteLength) as ArrayBuffer;
    target.setItem(key, JSON.stringify({ c: cardId, d: arrayBufferToBase64(bytes) }));
    return key;
  } catch {
    return null; // voll oder gesperrt: Dann bleibt es beim normalen Speichern
  }
}

export function forgetChanges(keys: string[]): void {
  const target = storage();
  if (!target) return;
  for (const key of keys) {
    try {
      target.removeItem(key);
    } catch {
      // bleibt stehen und wird beim nächsten Start noch einmal geprüft
    }
  }
}

export interface OpenChange {
  key: string;
  cardId: string;
  change: Uint8Array;
}

/** Alle vermerkten Änderungen in der Reihenfolge, in der sie entstanden sind */
export function openChanges(): OpenChange[] {
  const target = storage();
  if (!target || typeof target.key !== 'function') return [];
  const keys: string[] = [];
  for (let i = 0; i < target.length; i++) {
    const key = target.key(i);
    if (key?.startsWith(PREFIX)) keys.push(key);
  }
  const result: OpenChange[] = [];
  for (const key of keys.sort()) {
    try {
      const { c, d } = JSON.parse(target.getItem(key) ?? '') as { c: string; d: string };
      result.push({ key, cardId: c, change: new Uint8Array(base64ToArrayBuffer(d)) });
    } catch {
      forgetChanges([key]);
    }
  }
  return result;
}
