/**
 * Die eigene Karte zurückschicken, direkt auf der Seite mit der fremden Karte.
 *
 * - Ohne eigenes Adressbuch: Name, Nummer, E-Mail eintragen und senden. Danach
 *   lässt sich daraus mit einem Tipp ein eigenes Adressbuch machen.
 * - Mit eigenem Adressbuch: auswählen, was die andere Person sieht. Sie erhält
 *   einen Link, ihr Eintrag bleibt also von selbst aktuell.
 */

import { useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Section } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { SharePicker } from '../ui/SharePicker';
import { getBoxUrl } from '../config';
import { getCardField } from '../model/fields';
import { projectFields } from '../utils/policy';
import { createBoxRequest, createSecret } from '../pub/sealed';
import { RepliesFullError, sendReply, type CardReply } from '../pub/replies';
import { defaultLinkFields, ensureReplyLink, tokenOf } from '../pub/auto-link';
import { waitForPubSync } from '../pub/pub-sync';
import type { AddressCardField, RemoteCard } from '../types';

const FORM: AddressCardField[] = ['firstName', 'lastName', 'phoneMobile', 'emailPrivate'];

interface ReplyCardProps {
  secret: string;
  ownerPublicKey: string;
  /** Vorname oder Name der Person, die ihre Karte gezeigt hat */
  owner: string;
  hasBook: boolean;
  /** Legt aus den Angaben ein eigenes Adressbuch an und übernimmt die gezeigte Karte */
  onStartBook: (card: RemoteCard) => Promise<void>;
}

export const ReplyCard: React.FC<ReplyCardProps> = ({ secret, ownerPublicKey, owner, hasBook, onStartBook }) => {
  const { appState } = useAppContext();
  // Beim Senden kann aus einem Gast jemand mit Adressbuch werden; die Ansicht bleibt dabei dieselbe
  const [guest] = useState(!hasBook);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<RemoteCard>({});
  const [fields, setFields] = useState<string[]>(defaultLinkFields);
  const [id] = useState(createSecret);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const typed = (): RemoteCard =>
    Object.fromEntries(
      Object.entries(values)
        .map(([key, value]) => [key, (value ?? '').trim()])
        .filter(([, value]) => value)
    ) as RemoteCard;

  const deliver = async (reply: CardReply) => {
    await sendReply(createBoxRequest(getBoxUrl()), secret, ownerPublicKey, reply);
  };

  const withLink = async (shareFields: string[]): Promise<CardReply> => {
    const link = await ensureReplyLink(shareFields);
    const sync = await waitForPubSync();
    if (!sync) throw new Error('Der Dienst ist nicht erreichbar');
    await sync.sync();
    return { id, card: projectFields(store.getDoc().myCard, shareFields), link: await tokenOf(link) };
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const card = guest ? typed() : projectFields(appState.myCard, fields);
    if (guest && !card.firstName && !card.lastName) {
      setError('Bitte trag deinen Namen ein.');
      return;
    }
    if (!Object.keys(card).some((key) => key !== 'firstName' && key !== 'lastName' && key !== 'photo')) {
      setError(
        guest
          ? 'Bitte trag eine Nummer oder E-Mail-Adresse ein, damit man dich erreicht.'
          : 'Diese Auswahl enthält nur deinen Namen. Nimm eine andere oder ergänze deine Karte.'
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      await deliver(guest ? { id, card } : await withLink(fields));
      setSent(true);
      setOpen(false);
    } catch (reason) {
      setError(
        reason instanceof RepliesFullError
          ? `Bei ${owner} warten gerade schon viele Karten. Bitte versuche es später noch einmal.`
          : 'Die Karte ließ sich gerade nicht senden. Prüfe die Internetverbindung und versuche es noch einmal.'
      );
    }
    setBusy(false);
  };

  const startBook = async () => {
    setBusy(true);
    const card = typed();
    await onStartBook(card);
    try {
      // Die wartende Karte durch eine ersetzen, die künftig von selbst aktuell bleibt
      await deliver(await withLink(Object.keys(card)));
    } catch {
      // Die erste Sendung ist angekommen; nur das Aktualisieren fehlt
    }
    window.location.hash = '#/';
  };

  if (sent) {
    return (
      <div className="note note-good section" role="status" data-testid="reply-sent">
        <p className="note-title">Deine Karte ist unterwegs</p>
        <p className="small">
          {owner} bekommt sie, sobald die App dort offen ist. Lesen kann sie nur {owner}.
        </p>
        {guest && (
          <>
            <p className="small">
              Mach daraus dein eigenes Adressbuch: {owner} steht schon drin, und ändert sich deine Nummer, trägst du
              sie nur einmal ein. Ohne Konto, deine Daten bleiben auf diesem Gerät.
            </p>
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={() => void startBook()} disabled={busy}>
                {busy ? 'Wird angelegt …' : 'Mein Adressbuch anlegen'}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="note note-accent section">
        <p className="note-title">Tauscht eure Karten</p>
        <p className="small">
          Schick {owner} deine Kontaktdaten zurück. {guest ? 'Das geht ohne App und ohne Anmeldung.' : ''}
        </p>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
            <Icon name="swap" />
            Meine Karte zurückschicken
          </button>
        </div>
      </div>
    );
  }

  return (
    <Section title={`Deine Karte für ${owner}`}>
      <form className="stack" onSubmit={submit} noValidate>
        {guest ? (
          <div className="form-grid">
            {FORM.map((key) => {
              const field = getCardField(key)!;
              return (
                <div className="field" key={key}>
                  <label className="field-label" htmlFor={`reply-${key}`}>
                    {field.key === 'emailPrivate' ? 'E-Mail' : field.label}
                  </label>
                  <input
                    className="input"
                    id={`reply-${key}`}
                    type={field.input}
                    autoComplete={field.autoComplete}
                    maxLength={200}
                    value={values[key] ?? ''}
                    onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name="reply" />
            <p className="small muted">
              Änderst du deine Karte später, hat {owner} von selbst den neuen Stand. Zurückziehen kannst du das unter
              „Meine Karte als Link“.
            </p>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Wird gesendet …' : 'Karte senden'}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} disabled={busy}>
            Abbrechen
          </button>
        </div>
        <p className="small muted">Deine Angaben gehen verschlüsselt an {owner}. Sonst kann sie niemand lesen.</p>
      </form>
    </Section>
  );
};
