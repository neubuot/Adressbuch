/**
 * Hinweise für das iPhone: Safari darf gespeicherte Daten löschen, wenn man
 * eine Seite länger nicht nutzt. Für Apps auf dem Home-Bildschirm gilt das
 * nicht, sie haben aber einen eigenen, zunächst leeren Speicher.
 * Quelle: https://webkit.org/tracking-prevention/ („7-Day Cap“)
 */

import { useState } from 'react';
import { HOME_SCREEN_STEPS, needsAppHint } from '../pwa';
import { href } from '../router';

const KEY = 'adressbuch.safari.ausgeblendet';

/** Vor dem Anlegen: Wer gleich auf dem Home-Bildschirm beginnt, muss später nicht umziehen */
export const IosStartHint: React.FC = () => {
  if (!needsAppHint()) return null;
  return (
    <div className="note note-accent section" data-testid="ios-start">
      <p className="note-title">Auf dem iPhone zuerst auf den Home-Bildschirm</p>
      <p className="small">
        Dort bleibt dein Adressbuch erhalten. In Safari kann es gelöscht werden, wenn du es eine Woche lang nicht nutzt.
      </p>
      <ol className="small stack-s numbered">
        {HOME_SCREEN_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
        <li>Öffne die App vom Home-Bildschirm und leg dort los.</li>
      </ol>
    </div>
  );
};

/** Danach: Das Adressbuch liegt schon in Safari und sollte umziehen */
export const IosMoveHint: React.FC = () => {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  if (hidden || !needsAppHint()) return null;
  return (
    <div className="note note-accent notice" data-testid="ios-move">
      <p className="note-title">Dein Adressbuch liegt nur im Browser</p>
      <p className="small">
        Safari kann es löschen, wenn du es eine Woche lang nicht nutzt. Zieh damit am besten gleich auf den
        Home-Bildschirm um.
      </p>
      <div className="actions">
        <a className="btn" href={href('mehr', 'app')}>
          So geht der Umzug
        </a>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(KEY, '1');
            } catch {
              // Ohne Speicher gilt das Ausblenden nur bis zum Neuladen
            }
          }}
        >
          Nicht mehr zeigen
        </button>
      </div>
    </div>
  );
};
