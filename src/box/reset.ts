import { abandonInvites } from '../p2p/invites';

/**
 * Vergisst, was dieses Gerät über Fächer beim Dienst weiß. Nötig, wenn das
 * Adressbuch ersetzt wurde: Sonst gelten Stände als bekannt, die im
 * eingespielten Adressbuch fehlen.
 */
export function forgetBoxState(): void {
  localStorage.removeItem('adressbuch.postfach');
  localStorage.removeItem('adressbuch.fach');
  localStorage.removeItem('adressbuch.handschlag');
  // Offene Einladungen gehören zum bisherigen Adressbuch
  abandonInvites();
}
