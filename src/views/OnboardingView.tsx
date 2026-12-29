/**
 * Einstieg beim ersten Start: Name und, wenn man mag, die Handynummer.
 */

import { useEffect, useState } from 'react';
import { useManager } from '../context/useManager';
import type { Invitation } from '../p2p/invites';
import type { P2PManager } from '../p2p/p2p-manager';
import { store } from '../store/automerge-store';
import { href } from '../router';
import { Icon } from '../ui/Icon';
import { LegalLinks } from '../ui/LegalLinks';
import { InstalledAppHint } from '../ui/InstalledAppHint';
import { IosStartHint } from '../ui/IosHints';
import { needsAppHint } from '../pwa';

export const OnboardingView: React.FC<{ invitation?: Invitation | null; listInvite?: boolean; onDone: () => void }> = ({
  invitation,
  listInvite,
  onDone,
}) => {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phoneMobile, setPhoneMobile] = useState('');
  const [saving, setSaving] = useState(false);
  const [lookup, setLookup] = useState<Awaited<ReturnType<P2PManager['lookupInvite']>> | null>(null);
  const manager = useManager();
  const invited = !!invitation;

  // Von wem die Einladung kommt, soll man wissen, bevor man etwas eintippt
  const secret = invitation?.key?.secret;
  const tag = invitation?.key?.tag;
  useEffect(() => {
    if (!manager || !secret || !tag) return;
    let stopped = false;
    void manager.lookupInvite({ secret, tag }).then((found) => {
      if (!stopped) setLookup(found);
    });
    return () => {
      stopped = true;
    };
  }, [manager, secret, tag]);
  const inviter = lookup?.status === 'open' ? lookup.name : '';
  const over = lookup?.status === 'closed' || lookup?.status === 'expired';

  const canSubmit = firstName.trim() !== '' || lastName.trim() !== '';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    await store.updateMyCard({ firstName, lastName, phoneMobile });
    onDone();
  };

  return (
    <main className="welcome">
      <svg className="welcome-mark" viewBox="92 142 316 228" aria-hidden="true">
        <circle cx="206" cy="256" r="92" fill="none" stroke="currentColor" strokeWidth="22" />
        <circle cx="340" cy="256" r="46" fill="var(--c-accent)" />
      </svg>
      <h1 className="welcome-name">Adressbuch</h1>
      <p className="welcome-claim">
        {listInvite
          ? 'Du wurdest in eine gemeinsame Liste eingeladen'
          : invited
            ? inviter
              ? `${inviter} lädt dich ein`
              : 'Du wurdest eingeladen'
            : 'Das Adressbuch, das sich selbst aktuell hält'}
      </p>
      <p className="page-lead">
        {listInvite
          ? 'Jeder hält dort seinen eigenen Eintrag aktuell. Sag kurz, wie du heißt, dann geht es weiter zur Liste.'
          : invited
            ? 'Tauscht Kontaktdaten, die immer stimmen. Trag dich kurz ein, dann geht es weiter zum Verbinden. Ohne Konto, ohne Passwort.'
            : 'Jeder pflegt nur seine eigene Karte. Zieht jemand um oder wechselt die Nummer, steht es bei dir automatisch richtig.'}
      </p>
      {!invited && !listInvite && (
        <ul className="benefits">
          <li>
            <Icon name="check" size={20} />
            Neue Nummer? Einmal ändern, deine Kontakte haben sie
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

      {over && (
        <p className="note section" role="status">
          Diese Einladung gilt nicht mehr. Bitte um eine neue. Dein Adressbuch kannst du trotzdem schon anlegen.
        </p>
      )}
      {invited && <InstalledAppHint />}
      {!invited && !listInvite && <IosStartHint />}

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
        <div className="field">
          <label className="field-label" htmlFor="phoneMobile">
            Handynummer <span className="muted">(freiwillig)</span>
          </label>
          <input
            className="input"
            id="phoneMobile"
            type="tel"
            autoComplete="tel"
            maxLength={200}
            aria-describedby="phoneMobile-hint"
            value={phoneMobile}
            onChange={(event) => setPhoneMobile(event.target.value)}
          />
          <span className="field-hint" id="phoneMobile-hint">
            Damit dich deine Kontakte erreichen.
          </span>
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
