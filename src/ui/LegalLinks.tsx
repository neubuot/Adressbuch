import { href } from '../router';

/**
 * Impressum und Datenschutz für Seiten ohne Navigation. Die Links öffnen ein neues
 * Fenster, damit angefangene Eingaben und das Koppeln erhalten bleiben.
 */
export const LegalLinks: React.FC = () => (
  <footer className="legal small">
    <a href={href('impressum')} target="_blank" rel="noopener">
      Impressum
    </a>
    <a href={href('datenschutz')} target="_blank" rel="noopener">
      Datenschutz
    </a>
  </footer>
);
