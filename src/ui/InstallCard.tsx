/**
 * Hinweis, wie sich das Adressbuch als App installieren lässt
 */

import { Section } from './Page';
import { HOME_SCREEN_STEPS, useInstall } from '../pwa';
import { href } from '../router';
import { useAppContext } from '../context/AppContext';

export const InstallCard: React.FC = () => {
  const { state, install } = useInstall();
  const { notify } = useAppContext();

  if (state === 'installed') {
    return (
      <Section title="App">
        <p className="small muted">Das Adressbuch ist auf diesem Gerät installiert und funktioniert auch ohne Internet.</p>
      </Section>
    );
  }

  return (
    <Section title="Als App installieren">
      <div className="stack">
        <p className="small">
          Installiert liegt das Adressbuch wie jede andere App auf dem Startbildschirm, öffnet sich
          ohne Adresszeile und funktioniert auch ohne Internet.
        </p>
        {state === 'promptable' && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              if (await install()) notify('Das Adressbuch ist jetzt installiert.');
            }}
          >
            Installieren
          </button>
        )}
        {state === 'ios' && (
          <div className="note note-accent" data-testid="ios-steps">
            <p className="note-title">Auf dem iPhone ist das ein Umzug</p>
            <p className="small">
              Die App auf dem Home-Bildschirm beginnt mit einem leeren Adressbuch. Nimm Karte und Kontakte deshalb mit.
              Deine Chats kommen nicht mit, sie stehen nicht in der Sicherung.
            </p>
            <ol className="small stack-s numbered">
              <li>
                <a href={href('mehr', 'sicherung')}>Speichere hier eine Sicherung</a> und merk dir das Passwort.
              </li>
              {HOME_SCREEN_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
              <li>
                Öffne die App vom Home-Bildschirm, tippe auf „Ich habe schon ein Adressbuch“ und stelle die Sicherung
                wieder her.
              </li>
              <li>Nutze danach nur noch die App vom Home-Bildschirm, nicht mehr Safari.</li>
            </ol>
          </div>
        )}
        {state === 'manual' && (
          <p className="small muted">
            Öffne das Menü deines Browsers und wähle „App installieren“ oder „Zum Startbildschirm
            hinzufügen“. In Chrome und Edge am Computer steht dafür auch ein Symbol rechts in der
            Adresszeile.
          </p>
        )}
      </div>
    </Section>
  );
};
