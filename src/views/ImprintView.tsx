/** Impressum: ohne Konto, ohne eigenes Adressbuch und auch bei gesperrten Daten lesbar */

import { OPERATOR } from '../operator';
import { Page, Section } from '../ui/Page';

export const ImprintView: React.FC<{ back: { href: string; label: string } }> = ({ back }) => (
  <Page title="Impressum" lead="Angaben nach § 5 DDG" back={back}>
    <dl className="facts" data-testid="imprint">
      <div className="fact">
        <dt>Anbieter</dt>
        <dd>
          {OPERATOR.name}
          <br />
          {OPERATOR.street}
          <br />
          {OPERATOR.city}
          <br />
          {OPERATOR.country}
        </dd>
      </div>
      <div className="fact">
        <dt>Vertreten durch den Vorstand</dt>
        <dd>{OPERATOR.board}</dd>
      </div>
      <div className="fact">
        <dt>Vorsitzender des Aufsichtsrats</dt>
        <dd>{OPERATOR.supervisor}</dd>
      </div>
      <div className="fact">
        <dt>E-Mail</dt>
        <dd>
          <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>
        </dd>
      </div>
      {OPERATOR.phone && (
        <div className="fact">
          <dt>Telefon</dt>
          <dd>
            <a href={`tel:${OPERATOR.phone.replace(/[^+\d]/g, '')}`}>{OPERATOR.phone}</a>
          </dd>
        </div>
      )}
      <div className="fact">
        <dt>Registereintrag</dt>
        <dd>{OPERATOR.register}</dd>
      </div>
      <div className="fact">
        <dt>USt-IdNr.</dt>
        <dd>{OPERATOR.vatId}</dd>
      </div>
    </dl>

    <Section title="Zu dieser App">
      <p className="small">
        Das P2P Adressbuch ist kostenlos und befindet sich im Testbetrieb. Funktionen können sich ändern. Der{' '}
        <a href={OPERATOR.source} target="_blank" rel="noopener noreferrer">
          Quelltext
        </a>{' '}
        ist öffentlich.
      </p>
    </Section>

    <Section title="Inhalte der Nutzer">
      <p className="small">
        Karten, Listen und Nachrichten stammen von den Nutzern. Sie werden auf deren Geräten verschlüsselt, bevor
        sie über unseren Server gehen. Wir können sie nicht lesen. Hinweise auf Missbrauch schicke bitte an{' '}
        <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>.
      </p>
    </Section>
  </Page>
);
