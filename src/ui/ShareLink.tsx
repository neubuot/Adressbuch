/**
 * Ein Link zum Weitergeben: QR-Code, Adresse zum Abschreiben, Teilen oder Kopieren.
 */

import { useQrCode, useShareLink } from './share';

interface ShareLinkProps {
  link: string;
  /** Text, der beim Teilen mitgeht */
  text: string;
  /** Beschreibung des QR-Codes für Vorlesehilfen */
  qrLabel: string;
  testId?: string;
}

export const ShareLink: React.FC<ShareLinkProps> = ({ link, text, qrLabel, testId }) => {
  const qrUrl = useQrCode(link);
  const { share, copy } = useShareLink(link, text);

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
