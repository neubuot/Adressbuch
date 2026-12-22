/**
 * Nachrichten vorbereiten: Die App verschickt selbst nichts. Sie öffnet
 * WhatsApp, SMS oder E-Mail mit einem fertigen Text; abschicken tut man dort.
 */

import type { RemoteCard } from '../types';
import { normalizePhone } from './dedupe';

/** Was „Bescheid sagen“ mitteilt; „Meine Karte“ legt es beim Speichern ab */
export const TELL_REASON_KEY = 'adressbuch.bescheid.anlass';

export type ChannelId = 'whatsapp' | 'sms' | 'mail';

export interface Channel {
  id: ChannelId;
  label: string;
  href: string;
}

/** Wege, auf denen sich dieser Kontakt anschreiben lässt; ohne Text öffnet sich eine leere Nachricht */
export function channelsFor(card: RemoteCard | undefined, text = '', subject = ''): Channel[] {
  const channels: Channel[] = [];
  const mobile = normalizePhone(card?.phoneMobile);
  // Ohne Landesvorwahl weiß WhatsApp nicht, wer gemeint ist
  if (mobile.startsWith('+')) {
    channels.push({
      id: 'whatsapp',
      label: 'WhatsApp',
      href: `https://wa.me/${mobile.slice(1)}${text ? `?text=${encodeURIComponent(text)}` : ''}`,
    });
  }
  if (mobile) {
    // iPhone und Android verstehen beide "?&body="
    channels.push({ id: 'sms', label: 'SMS', href: `sms:${mobile}${text ? `?&body=${encodeURIComponent(text)}` : ''}` });
  }
  const address = (card?.emailPrivate || card?.emailWork || '').trim();
  if (address) {
    const query = [subject && `subject=${encodeURIComponent(subject)}`, text && `body=${encodeURIComponent(text)}`]
      .filter(Boolean)
      .join('&');
    channels.push({
      id: 'mail',
      label: 'E-Mail',
      href: `mailto:${encodeURIComponent(address).replace(/%40/g, '@')}${query ? `?${query}` : ''}`,
    });
  }
  return channels;
}

export function birthdayMessage(name: string, turns?: number): string {
  const wish = turns && turns % 10 === 0 ? `alles Liebe zum ${turns}. Geburtstag!` : 'alles Liebe zum Geburtstag!';
  return `${name ? `Hallo ${name}, ` : 'Hallo, '}${wish} Ich wünsche dir einen schönen Tag und ein gutes neues Lebensjahr.`;
}

/** Was sich an der eigenen Karte geändert hat, in einem Halbsatz; '' ohne Mitteilenswertes */
export function describeOwnChange(before: RemoteCard, after: RemoteCard): string {
  const changed = (fields: Array<keyof RemoteCard>) =>
    fields.some((field) => (after[field] ?? '').trim() && (before[field] ?? '').trim() !== (after[field] ?? '').trim()) &&
    // Zum ersten Mal ausgefüllt ist keine Änderung, von der jemand wissen muss
    fields.some((field) => (before[field] ?? '').trim());
  const parts = [
    changed(['phoneMobile']) && 'eine neue Nummer',
    changed(['street', 'houseNumber', 'postalCode', 'city']) && 'eine neue Adresse',
    changed(['emailPrivate']) && 'eine neue E-Mail-Adresse',
    changed(['lastName']) && 'einen neuen Namen',
  ].filter((part): part is string => !!part);
  if (parts.length === 0) return '';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}`;
}
