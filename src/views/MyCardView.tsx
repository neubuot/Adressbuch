/**
 * Die eigene Karte bearbeiten
 */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page } from '../ui/Page';
import { CardForm } from '../ui/CardForm';
import { BusinessCard } from '../ui/BusinessCard';
import { PhotoEditor } from '../ui/PhotoEditor';
import { Icon } from '../ui/Icon';
import { href } from '../router';
import { TELL_REASON_KEY, channelsFor, describeOwnChange } from '../model/message';
import { ADDRESS_CARD_FIELDS, type AddressCardField, type RemoteCard } from '../types';

function valuesOf(card: Record<string, unknown>): RemoteCard {
  const values: RemoteCard = {};
  for (const field of ADDRESS_CARD_FIELDS) {
    values[field] = typeof card[field] === 'string' ? (card[field] as string) : '';
  }
  return values;
}

/**
 * Ungespeicherte Eingaben überstehen einen Wechsel der Ansicht: Wer kurz nach
 * einem Kontakt schaut, findet sie danach wieder vor.
 */
let draft: RemoteCard | null = null;

export const MyCardView: React.FC = () => {
  const { appState, notify } = useAppContext();
  const [values, setValues] = useState<RemoteCard>(
    () => draft ?? valuesOf(appState.myCard as unknown as Record<string, unknown>)
  );
  const [dirty, setDirty] = useState(draft !== null);
  const [tell, setTell] = useState('');
  const [saving, setSaving] = useState(false);

  // Solange nichts geändert wurde, folgt das Formular dem gespeicherten Stand
  useEffect(() => {
    if (!dirty) setValues(valuesOf(appState.myCard as unknown as Record<string, unknown>));
  }, [appState.myCard, dirty]);

  // Warnung, wenn die Seite mit ungespeicherten Änderungen verlassen wird
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (field: AddressCardField, value: string) => {
    draft = { ...values, [field]: value };
    setValues(draft);
    setDirty(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const before = valuesOf(appState.myCard as unknown as Record<string, unknown>);
    await store.updateMyCard(values);
    draft = null;
    setSaving(false);
    setDirty(false);
    // Wer nicht verbunden ist, erfährt von der Änderung nichts von selbst
    const change = describeOwnChange(before, values);
    const others = Object.values(appState.connections).some(
      (connection) => connection.kind === 'local' && channelsFor(connection.remoteCard).length > 0
    );
    if (change && others) {
      setTell(change);
      try {
        sessionStorage.setItem(TELL_REASON_KEY, change);
        sessionStorage.removeItem('adressbuch.bescheid');
      } catch {
        // Ohne Speicher steht dort ein allgemeiner Text
      }
    }
    const linked = Object.values(appState.connections).filter((c) => c.kind !== 'local').length;
    notify(
      linked > 0
        ? 'Gespeichert. Deine Kontakte erhalten die Änderung automatisch.'
        : 'Gespeichert.'
    );
  };

  return (
    <Page
      title="Meine Karte"
      lead="Trag ein, was du möchtest. Wer was davon sieht, legst du bei jedem Kontakt einzeln fest."
    >
      <BusinessCard card={appState.myCard} fallbackName="Dein Name" />
      <div className="actions mycard-actions">
        <a className="btn btn-primary" href={href('zeigen')}>
          <Icon name="qr" />
          Karte zeigen
        </a>
        <a className="btn" href={href('mehr', 'links')}>
          <Icon name="link" />
          Meine Links
        </a>
      </div>

      {tell && (
        <div className="note note-accent section" role="status" data-testid="tell-hint">
          <p className="note-title">Du hast {tell}</p>
          <p className="small">
            Verbundene Kontakte erhalten die Änderung von selbst. Den anderen kannst du mit einem fertigen Text
            Bescheid sagen.
          </p>
          <div className="actions">
            <a className="btn btn-primary" href={href('bescheid')}>
              <Icon name="megaphone" />
              Bescheid sagen
            </a>
            <button type="button" className="btn btn-quiet" onClick={() => setTell('')}>
              Nicht nötig
            </button>
          </div>
        </div>
      )}

      <PhotoEditor />

      <form className="section" onSubmit={save} noValidate>
        <CardForm values={values} onChange={change} />
        <div className="form-bar">
          <button type="submit" className="btn btn-primary" disabled={saving || !dirty}>
            Speichern
          </button>
          <span className="small muted" aria-live="polite">
            {dirty ? 'Noch nicht gespeichert' : 'Alles gespeichert'}
          </span>
        </div>
      </form>
    </Page>
  );
};
