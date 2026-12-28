/** Bausteine zum Weitergeben eines Links: QR-Code, Teilen, Kopieren */

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useAppContext } from '../context/AppContext';

/** Text, der mit einer Einladung zum Verbinden verschickt wird */
export const INVITE_TEXT = 'Verbinde dich mit mir im P2P Adressbuch:';

/** Adresse der App ohne Unterseite */
export function appLink(): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** QR-Code als Bild; '' solange er entsteht */
export function useQrCode(link: string): string {
  const [qrUrl, setQrUrl] = useState('');
  useEffect(() => {
    let cancelled = false;
    if (!link) return;
    QRCode.toDataURL(link, { width: 640, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((url) => {
        if (!cancelled) setQrUrl(url);
      })
      .catch((error) => console.error('QR-Code konnte nicht erzeugt werden', error));
    return () => {
      cancelled = true;
    };
  }, [link]);
  return qrUrl;
}

/** Teilen und Kopieren eines Links mit Rückmeldung */
export function useShareLink(link: string, text: string): { share: () => Promise<void>; copy: () => Promise<void> } {
  const { notify } = useAppContext();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      notify('Link kopiert.');
    } catch {
      notify('Der Link ließ sich nicht kopieren. Markiere ihn und kopiere ihn von Hand.');
    }
  };
  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'P2P Adressbuch', text, url: link });
        return;
      }
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return; // selbst abgebrochen
    }
    await copy();
  };
  return { share, copy };
}
