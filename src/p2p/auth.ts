/**
 * Nachweis der Identität über eine direkte Verbindung.
 *
 * Beide Seiten unterschreiben nicht nur einen Einmalwert, sondern auch die
 * Leitung selbst: die Prüfwerte beider Enden der verschlüsselten Verbindung.
 * Wer eine Unterschrift zurückspiegelt oder an jemand anderen weiterreicht,
 * hat eine andere Leitung, und die Unterschrift passt nicht mehr.
 */

/** Fassung des Nachweises. Ältere Apps nennen keine und werden nicht angenommen. */
export const AUTH_VERSION = 2;

/**
 * Prüfwert eines Endes der Verbindung aus der Verbindungsbeschreibung (SDP).
 * Es muss genau einer sein: Mehrere würden offenlassen, welcher gilt.
 */
export function fingerprintOfSdp(sdp: unknown): string | null {
  if (typeof sdp !== 'string') return null;
  const found = new Set<string>();
  for (const match of sdp.matchAll(/^a=fingerprint:(\S+)[ \t]+(\S+)/gim)) {
    found.add(`${match[1].toLowerCase()} ${match[2].toUpperCase()}`);
  }
  return found.size === 1 ? Array.from(found)[0] : null;
}

/** Die beiden Enden der Leitung aus Sicht eines Geräts */
export interface LineBinding {
  local: string;
  remote: string;
}

export interface AuthParty {
  pubKey: string;
  nonce: string;
  /** Prüfwert des eigenen Endes der Leitung */
  line: string;
}

/** Der Text, den `signer` für `verifier` unterschreibt */
export function authText(signer: AuthParty, verifier: AuthParty): string {
  return JSON.stringify([
    'p2p-adressbuch-auth',
    AUTH_VERSION,
    signer.pubKey,
    signer.nonce,
    signer.line,
    verifier.pubKey,
    verifier.nonce,
    verifier.line,
  ]);
}
