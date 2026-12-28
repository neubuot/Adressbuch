/** Hinweise, die unabhängig von der Ansicht gelten: Speichern fehlgeschlagen, neue Version */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useUpdateReady } from '../pwa';
import { href } from '../router';

/** Kurze Aussetzer beim Wechsel des Netzes sind keine Meldung wert */
const OUTAGE_AFTER_MS = 6000;

/** true, wenn der Dienst schon eine Weile fehlt; zwischen zwei Versuchen zählt die Zeit weiter */
function useOutage(online: boolean): boolean {
  const [outage, setOutage] = useState(false);
  useEffect(() => {
    if (online) {
      setOutage(false);
      return;
    }
    const timer = window.setTimeout(() => setOutage(true), OUTAGE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [online]);
  return outage;
}

export const AppNotices: React.FC = () => {
  const { saveFailed, serviceStatus, appState } = useAppContext();
  const outage = useOutage(serviceStatus === 'online');
  const hasLinked = Object.values(appState.connections).some((connection) => connection.kind !== 'local');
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
      {outage && hasLinked && (
        <div className="note notice" role="status">
          <p className="note-title">{navigator.onLine === false ? 'Du bist offline' : 'Neue Verbindungen gehen gerade nicht'}</p>
          <p className="small">
            {navigator.onLine === false
              ? 'Dein Gerät hat gerade kein Internet. Deine Kontakte kannst du weiter ansehen. Alles andere geht von selbst weiter, sobald es wieder da ist.'
              : 'Der Dienst, über den sich eure Geräte finden, antwortet nicht. Prüfe deine Internetverbindung. Die App versucht es von selbst weiter.'}
          </p>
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
