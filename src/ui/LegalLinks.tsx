import { href } from '../router';

/**
 * Link zum Impressum für Seiten ohne Navigation. Er öffnet ein neues
 * Fenster, damit angefangene Eingaben und das Koppeln erhalten bleiben.
 */
export const LegalLinks: React.FC = () => (
  <footer className="legal small">
    <a href={href('impressum')} target="_blank" rel="noopener">
      Impressum
    </a>
  </footer>
);
