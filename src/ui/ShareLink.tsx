/**
 * Ein Link zum Weitergeben: QR-Code, Adresse zum Abschreiben, Teilen oder Kopieren.
 */

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useAppContext } from '../context/AppContext';

interface ShareLinkProps {
  link: string;
  /** Text, der beim Teilen mitgeht */
  text: string;
  /** Beschreibung des QR-Codes für Vorlesehilfen */
  qrLabel: string;
  testId?: string;
}

export const ShareLink: React.FC<ShareLinkProps> = ({ link, text, qrLabel, testId }) => {
  const { notify } = useAppContext();
  const [qrUrl, setQrUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(link, { width: 520, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((url) => {
        if (!cancelled) setQrUrl(url);
      })
      .catch((error) => console.error('QR-Code konnte nicht erzeugt werden', error));
    return () => {
      cancelled = true;
    };
  }, [link]);

  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'P2P Adressbuch', text, url: link });
        return;
      }
    } catch {
      // Abgebrochen oder nicht möglich: dann kopieren
    }
    await copy();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      notify('Link kopiert.');
    } catch {
      notify('Der Link ließ sich nicht kopieren. Markiere ihn und kopiere ihn von Hand.');
    }
  };

  return (
    <div className="stack">
      {qrUrl && (
        <p className="center">
          <img className="qr" src={qrUrl} alt={qrLabel} width={220} height={220} />
        </p>
      )}
      <input
        className="input small"
        readOnly
        value={link}
        aria-label="Link"
        data-testid={testId}
        onFocus={(event) => event.target.select()}
      />
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={share}>
          Link teilen
        </button>
        <button type="button" className="btn" onClick={copy}>
          Kopieren
        </button>
      </div>
    </div>
  );
};
