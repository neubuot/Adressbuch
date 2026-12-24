/**
 * Sicherheitszahl eines Chats: eine Zahl aus den Schlüsseln beider Seiten.
 * Sehen beide dieselbe, sitzt niemand dazwischen.
 */

import { base64ToArrayBuffer } from '../utils/crypto';

const GROUPS = 6;

/** Sechs Gruppen zu fünf Ziffern, auf beiden Geräten gleich */
export async function safetyNumber(keyA: string, keyB: string): Promise<string[]> {
  const [first, second] = [keyA, keyB].sort().map((key) => new Uint8Array(base64ToArrayBuffer(key)));
  const label = new TextEncoder().encode('sicherheitszahl-1|');
  const input = new Uint8Array(label.length + first.length + second.length);
  input.set(label);
  input.set(first, label.length);
  input.set(second, label.length + first.length);
  const hash = new DataView(await crypto.subtle.digest('SHA-256', input));
  // Je fünf Byte ergeben fünf Ziffern, die Verzerrung ist dabei unerheblich klein
  return Array.from({ length: GROUPS }, (_, index) => {
    const value = hash.getUint8(index * 5) * 2 ** 32 + hash.getUint32(index * 5 + 1);
    return String(value % 100000).padStart(5, '0');
  });
}
