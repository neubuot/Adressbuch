/** Die ersten Schritte: zu sehen ist nur der nächste, die übrigen auf Wunsch */

import { useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { isStandalone, needsAppHint } from '../pwa';
import { href } from '../router';
import { LINK_SOURCE_ID, MANUAL_SOURCE_ID, REPLY_SOURCE_ID } from '../types';
import { Icon, type IconName } from './Icon';

const KEY = 'adressbuch.start.ausgeblendet';

function isHidden(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

type Step = { icon: IconName; title: string; text: string; link: string; done: boolean };

export const StartSteps: React.FC = () => {
  const { appState } = useAppContext();
  const [hidden, setHidden] = useState(isHidden);
  const connections = Object.values(appState.connections);
  const card = appState.myCard;

  const steps: Step[] = [
    {
      icon: 'edit',
      title: 'Deine Karte ausfüllen',
      text: 'Handynummer und E-Mail genügen für den Anfang.',
      link: href('karte'),
      done: !!(card.phoneMobile || card.emailPrivate || card.phoneWork || card.emailWork),
    },
    {
      icon: 'qr',
      title: 'Die erste Karte tauschen',
      text: 'Lass jemanden deinen Code scannen. Die Person braucht keine App.',
      link: href('zeigen'),
      done:
        Object.keys(appState.received ?? {}).length > 0 ||
        connections.some(
          (connection) =>
            connection.kind !== 'local' ||
            Object.values(connection.records ?? {}).some((record) => record.sourceId === LINK_SOURCE_ID || record.sourceId === REPLY_SOURCE_ID)
        ),
    },
    {
      icon: 'import',
      title: 'Kontakte aus dem Telefonbuch holen',
      text: 'Oder aus Google, Outlook und LinkedIn. Alles bleibt auf deinem Gerät.',
      link: href('mehr', 'import'),
      done: Object.keys(appState.sources ?? {}).some((id) => id !== MANUAL_SOURCE_ID && id !== LINK_SOURCE_ID && id !== REPLY_SOURCE_ID),
    },
    // Auf dem iPhone ist das ein Umzug, dafür gibt es einen eigenen Hinweis
    ...(needsAppHint()
      ? []
      : [
          {
            icon: 'install' as const,
            title: 'Auf den Startbildschirm legen',
            text: 'Dann ist dein Adressbuch einen Tipp entfernt, auch ohne Internet.',
            link: href('mehr', 'app'),
            done: isStandalone(),
          },
        ]),
  ];

  const open = steps.filter((step) => !step.done).length;
  if (open === 0 || (connections.length > 0 && (hidden || connections.length > 25))) return null;

  const next = steps.find((step) => !step.done);
  const renderStep = (step: Step) => (
    <li key={step.title}>
      <a className={`row step-row${step.done ? ' step-done' : ''}`} href={step.link}>
        <span className="tile" aria-hidden="true">
          <Icon name={step.done ? 'check' : step.icon} />
        </span>
        <span className="row-main">
          <span className="row-title">
            {step.title}
            {step.done && <span className="visually-hidden"> (erledigt)</span>}
          </span>
          {!step.done && <span className="row-sub">{step.text}</span>}
        </span>
        {!step.done && <span className="row-arrow" aria-hidden="true" />}
      </a>
    </li>
  );

  return (
    <section className="steps" aria-labelledby="steps-title">
      <div className="steps-head">
        <h3 className="steps-title" id="steps-title">
          Dein nächster Schritt
        </h3>
        <span className="small muted">
          {steps.length - open} von {steps.length} erledigt
        </span>
      </div>
      <ul className="steps-list">{next && renderStep(next)}</ul>
      <details className="group">
        <summary>Übrige Schritte</summary>
        <ul className="steps-list">{steps.filter((step) => step !== next).map(renderStep)}</ul>
      </details>
      {connections.length > 0 && (
        <button
          type="button"
          className="btn btn-quiet btn-s"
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
      )}
    </section>
  );
};
