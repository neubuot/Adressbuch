/** Hinweise, die unabhängig von der Ansicht gelten: Speichern fehlgeschlagen, neue Version */

import { useAppContext } from '../context/AppContext';
import { useUpdateReady } from '../pwa';
import { href } from '../router';

export const AppNotices: React.FC = () => {
  const { saveFailed } = useAppContext();
  const updateReady = useUpdateReady();

  return (
    <>
      {saveFailed && (
        <div className="note note-danger notice" role="alert">
          <p className="note-title">Deine letzte Änderung ist noch nicht gespeichert</p>
          <p className="small">
            Der Speicher dieses Geräts nimmt gerade nichts an, vielleicht ist er voll. Lass diese Seite offen, die App
            versucht es bei der nächsten Änderung wieder. Zur Sicherheit kannst du eine Sicherung herunterladen.
          </p>
          <div className="actions">
            <a className="btn" href={href('mehr', 'sicherung')}>
              Zur Sicherung
            </a>
          </div>
        </div>
      )}
      {updateReady && (
        <div className="note notice notice-line" role="status">
          <span>Eine neue Version ist da.</span>
          <button type="button" className="btn btn-s" onClick={() => window.location.reload()}>
            Neu laden
          </button>
        </div>
      )}
    </>
  );
};
