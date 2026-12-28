/**
 * Einstieg beim ersten Start: Name eintragen, fertig.
 */

import { useState } from 'react';
import { store } from '../store/automerge-store';
import { href } from '../router';
import { Icon } from '../ui/Icon';
import { LegalLinks } from '../ui/LegalLinks';
import { InstalledAppHint } from '../ui/InstalledAppHint';
import { needsAppHint } from '../pwa';

export const OnboardingView: React.FC<{ invited: boolean; listInvite?: boolean; onDone: () => void }> = ({
  invited,
  listInvite,
  onDone,
}) => {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [saving, setSaving] = useState(false);

  const canSubmit = firstName.trim() !== '' || lastName.trim() !== '';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    await store.updateMyCard({ firstName, lastName });
    onDone();
  };

  return (
    <main className="welcome">
      <svg className="welcome-mark" viewBox="92 142 316 228" aria-hidden="true">
        <circle cx="206" cy="256" r="92" fill="none" stroke="currentColor" strokeWidth="22" />
        <circle cx="340" cy="256" r="46" fill="var(--c-accent)" />
      </svg>
      <h1 className="welcome-name">P2P Adressbuch</h1>
      <p className="welcome-claim">
        {listInvite
          ? 'Du wurdest in eine gemeinsame Liste eingeladen'
          : invited
            ? 'Du wurdest eingeladen'
            : 'Das Adressbuch, das sich selbst aktuell hält'}
      </p>
      <p className="page-lead">
        {listInvite
          ? 'Jeder hält dort seinen eigenen Eintrag aktuell. Sag kurz, wie du heißt, dann geht es weiter zur Liste.'
          : invited
            ? 'Jemand möchte Kontaktdaten mit dir tauschen, die immer stimmen. Sag kurz, wie du heißt, dann geht es weiter zum Verbinden.'
            : 'Jeder pflegt nur seine eigene Karte. Zieht jemand um oder wechselt die Nummer, steht es bei dir automatisch richtig.'}
      </p>
      {!invited && !listInvite && (
        <ul className="benefits">
          <li>
            <Icon name="check" size={20} />
            Karte zeigen, scannen lassen, fertig
          </li>
          <li>
            <Icon name="check" size={20} />
            Kein Konto, kein Passwort, keine Werbung
          </li>
          <li>
            <Icon name="check" size={20} />
            Deine Daten liegen auf deinem Gerät
          </li>
        </ul>
      )}

      {invited && <InstalledAppHint />}

      <form className="stack section" onSubmit={submit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="firstName">
            Vorname
          </label>
          <input
            className="input"
            id="firstName"
            autoComplete="given-name"
            // Auf dem Handy würde die Tastatur den Text verdecken, der die App erklärt
            autoFocus={(invited && !needsAppHint()) || listInvite || !window.matchMedia('(pointer: coarse)').matches}
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="lastName">
            Nachname
          </label>
          <input
            className="input"
            id="lastName"
            autoComplete="family-name"
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit || saving}>
          {invited || listInvite ? 'Weiter' : 'Fertig'}
        </button>
      </form>

      <p className="small muted" style={{ marginTop: 'var(--s-4)' }}>
        Deine Angaben sieht nur, wem du sie freigibst. Alles Weitere kannst du später eintragen.
      </p>
      <details className="group section welcome-other">
        <summary>Ich habe schon ein Adressbuch</summary>
        <div className="group-body stack-s small">
          <p>
            <a href={href('koppeln')}>Ich nutze die App schon auf einem anderen Gerät und möchte dieses Gerät koppeln</a>
          </p>
          <p>
            <a href={href('mehr', 'sicherung')}>Ich möchte eine Sicherung wiederherstellen</a>
          </p>
          <p>
            <a href={href('wiederherstellen')}>
              Ich habe Vertraute festgelegt und möchte mein Adressbuch über sie zurückholen
            </a>
          </p>
        </div>
      </details>
      <LegalLinks />
    </main>
  );
};
