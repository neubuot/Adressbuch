/**
 * Meine Karte als Link.
 *
 * - LinksView: eigene Links anlegen, weitergeben, ändern und zurückziehen.
 * - LinkCardView: die Karte hinter einem Link ansehen. Das geht ohne eigenes
 *   Adressbuch und ohne die App je benutzt zu haben.
 */

import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page, Section } from '../ui/Page';
import { BusinessCard } from '../ui/BusinessCard';
import { Icon } from '../ui/Icon';
import { ReplyCard } from './ReplyCard';
import { ConfirmDialog } from '../ui/Dialog';
import { SharePicker } from '../ui/SharePicker';
import { ShareLink } from '../ui/ShareLink';
import { cardText } from '../ui/share';
import { CardFacts } from '../ui/CardFacts';
import { href } from '../router';
import { buildCardLink, getBoxUrl } from '../config';
import { createUuid } from '../store/migrate';
import { describeShare } from '../model/fields';
import { contactHint, displayNameOfCard, formatDateTime, greetingName } from '../model/contact';
import { phoneHref } from '../model/actions';
import { defaultLinkFields } from '../pub/auto-link';
import { projectFields } from '../utils/policy';
import { getOrCreateKeyPair } from '../utils/crypto';
import { toVCard } from '../io/vcard';
import { downloadText } from '../io/backup';
import { createBoxRequest, createSecret, keyTag } from '../pub/sealed';
import { getPubSync, parseLinkToken, readLinkCard, type LinkCardResult } from '../pub/pub-sync';
import { LINK_SOURCE_ID, LINK_SOURCE_NAME, recordKey, type CardLink, type RemoteCard } from '../types';

const LinkItem: React.FC<{ link: CardLink; tag: string }> = ({ link, tag }) => {
  const { appState, notify } = useAppContext();
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<string[]>(link.fields);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = buildCardLink(`${link.secret}.${tag}`);
  const shown = projectFields(appState.myCard, link.fields);

  const save = async () => {
    await store.setLinkFields(link.id, fields);
    await getPubSync()?.sync();
    setEditing(false);
    notify('Gespeichert. Wer den Link öffnet, sieht ab jetzt den neuen Stand.');
  };

  const revoke = async () => {
    setConfirm(false);
    setBusy(true);
    try {
      const sync = getPubSync();
      if (!sync) throw new Error('Der Dienst ist nicht eingerichtet');
      await sync.revokeLink(link.id);
      notify('Link zurückgezogen. Wer ihn öffnet, sieht nichts mehr.');
    } catch {
      setBusy(false);
      notify('Der Link ließ sich gerade nicht zurückziehen. Prüfe die Verbindung und versuche es noch einmal.');
    }
  };

  return (
    <Section title={link.label || 'Link'}>
      <div className="stack" data-testid="card-link">
        <p className="small muted">
          Zeigt: {describeShare(link.fields)}. Angelegt am {formatDateTime(link.createdAt)}.
        </p>
        <ShareLink
          link={url}
          text={cardText(shown)}
          qrLabel="QR-Code mit dem Link zu meiner Karte"
          testId="card-link-url"
        />
        <details className="group">
          <summary>So sieht es aus, wenn jemand den Link öffnet</summary>
          <CardFacts card={shown} plain />
        </details>
        {editing ? (
          <div className="stack">
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name={`link-${link.id}`} />
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={save} disabled={fields.length === 0}>
                Speichern
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setFields(link.fields);
                  setEditing(false);
                }}
              >
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <button type="button" className="btn" onClick={() => setEditing(true)} disabled={busy}>
              Angaben ändern
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirm(true)} disabled={busy}>
              Link zurückziehen
            </button>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        title="Link zurückziehen?"
        confirmLabel="Zurückziehen"
        danger
        onConfirm={revoke}
        onCancel={() => setConfirm(false)}
      >
        <p>
          Wer den Link danach öffnet, sieht deine Angaben nicht mehr. Was jemand schon in sein Telefonbuch übernommen
          hat, bleibt dort stehen. Das lässt sich nicht zurückholen.
        </p>
      </ConfirmDialog>
    </Section>
  );
};

export const LinksView: React.FC = () => {
  const { appState, notify } = useAppContext();
  const [tag, setTag] = useState('');
  const [label, setLabel] = useState('');
  const [fields, setFields] = useState<string[]>(defaultLinkFields);
  const [adding, setAdding] = useState(false);
  const links = useMemo(
    () => Object.values(appState.links ?? {}).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [appState.links]
  );

  useEffect(() => {
    let cancelled = false;
    void getOrCreateKeyPair()
      .then((keyPair) => keyTag(keyPair.publicKey))
      .then((value) => {
        if (!cancelled) setTag(value);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (fields.length === 0) return;
    await store.addLink({
      id: createUuid(),
      label: label.trim().slice(0, 60) || 'Meine Karte',
      secret: createSecret(),
      fields,
      createdAt: new Date().toISOString(),
    });
    // Gleich ablegen, damit der Link sofort etwas zeigt
    await getPubSync()?.sync();
    setLabel('');
    setFields(defaultLinkFields());
    setAdding(false);
    notify('Link angelegt. Du kannst ihn jetzt weitergeben.');
  };

  const showForm = adding || links.length === 0;

  return (
    <Page
      title="Meine Karte als Link"
      lead="Gib deine Kontaktdaten als Link oder QR-Code weiter. Wer ihn öffnet, sieht immer den aktuellen Stand, auch ohne diese App."
      back={{ href: href('mehr'), label: 'Mehr' }}
    >
      {tag && links.map((link) => <LinkItem key={link.id} link={link} tag={tag} />)}

      {showForm ? (
        <Section title={links.length === 0 ? 'Ersten Link anlegen' : 'Weiteren Link anlegen'}>
          <form className="stack" onSubmit={create} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="link-label">
                Wofür ist der Link?
              </label>
              <input
                className="input"
                id="link-label"
                placeholder="z. B. E-Mail-Signatur, Visitenkarte, Verein"
                maxLength={60}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
              <span className="field-hint">Nur für dich, damit du deine Links auseinanderhältst.</span>
            </div>
            <p className="strong">Was zeigt der Link?</p>
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name="link-new" />
            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={fields.length === 0}>
                Link anlegen
              </button>
              {links.length > 0 && (
                <button type="button" className="btn btn-quiet" onClick={() => setAdding(false)}>
                  Abbrechen
                </button>
              )}
            </div>
          </form>
        </Section>
      ) : (
        <div className="actions section">
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            Weiteren Link anlegen
          </button>
        </div>
      )}

      <Section title="Gut zu wissen">
        <div className="stack small">
          <p>
            Jeder, der den Link hat, kann die gezeigten Angaben lesen und den Link weitergeben. Nimm deshalb nur auf,
            was du auch auf eine Visitenkarte drucken würdest, und lege für verschiedene Zwecke getrennte Links an.
          </p>
          <p>
            Die Angaben liegen verschlüsselt beim Vermittlungsdienst. Der Schlüssel steckt nur im Link, der Dienst kann
            sie nicht lesen. Er sieht aber, wann und von welcher Netzadresse ein Link abgerufen wird.
          </p>
          <p>
            Änderst du deine Karte, zeigt der Link kurz darauf den neuen Stand. Ziehst du den Link zurück, zeigt er
            nichts mehr.
          </p>
        </div>
      </Section>
    </Page>
  );
};

type Loaded = LinkCardResult | { status: 'loading' } | { status: 'offline' } | { status: 'badlink' };

export const LinkCardView: React.FC<{ token: string | undefined }> = ({ token }) => {
  const { appState, notify } = useAppContext();
  const parsed = useMemo(() => parseLinkToken(token), [token]);
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const hasBook =
    Object.keys(appState.connections).length > 0 || !!appState.myCard.firstName || !!appState.myCard.lastName;

  useEffect(() => {
    if (!parsed) {
      setState({ status: 'badlink' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    readLinkCard(createBoxRequest(getBoxUrl()), parsed)
      .then((result) => {
        if (!cancelled) setState(result ?? { status: 'missing' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'offline' });
      });
    return () => {
      cancelled = true;
    };
  }, [parsed]);

  // Den eigenen Link geöffnet? Dann gibt es nichts zurückzuschicken
  const ownerKey = state.status === 'ok' ? state.publicKey : '';
  const [own, setOwn] = useState(false);
  useEffect(() => {
    if (!hasBook || !ownerKey) return;
    let cancelled = false;
    void getOrCreateKeyPair().then((pair) => {
      if (!cancelled) setOwn(pair.publicKey === ownerKey);
    });
    return () => {
      cancelled = true;
    };
  }, [hasBook, ownerKey]);

  const card = state.status === 'ok' ? state.card : undefined;
  const name = displayNameOfCard(card) || contactHint(card) || 'Kontakt';
  const tel = phoneHref(card);
  const slot = state.status === 'ok' ? state.slot : '';
  const followed = !!slot && !!appState.follows?.[slot];
  const contactId = useMemo(() => {
    if (!slot) return '';
    const key = recordKey(LINK_SOURCE_ID, slot);
    return Object.values(appState.connections).find((connection) => connection.records?.[key])?.id ?? '';
  }, [appState.connections, slot]);

  const saveVCard = () => {
    if (!card) return;
    const file = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'kontakt';
    downloadText(toVCard(card), `${file}.vcf`, 'text/vcard');
  };

  const adopt = async (quiet = false) => {
    if (state.status !== 'ok' || !parsed) return;
    await store.upsertSourceCards(
      { id: LINK_SOURCE_ID, kind: 'link', name: LINK_SOURCE_NAME },
      [{ externalId: state.slot, card: state.card }]
    );
    await store.addFollow({
      id: state.slot,
      secret: parsed.secret,
      tag: parsed.tag,
      addedAt: new Date().toISOString(),
      at: state.at,
    });
    if (!quiet) notify(`${name} steht jetzt in deinen Kontakten und bleibt von selbst aktuell.`);
  };

  const startBook = async (mine: RemoteCard) => {
    await store.updateMyCard(mine);
    await adopt(true);
    notify(`Dein Adressbuch ist angelegt. ${name} steht schon drin.`);
  };

  return (
    <Page
      title={state.status === 'ok' ? name : 'Kontaktkarte'}
      back={hasBook ? { href: href(), label: 'Kontakte' } : undefined}
    >
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Die Karte wird geladen …
        </p>
      )}

      {state.status === 'ok' && card && (
        <>
          <div data-testid="link-card">
            <BusinessCard card={card} fallbackName={name} />
            <div className="section">
              <CardFacts card={card} />
            </div>
          </div>
          <div className="actions section">
            <button type="button" className="btn btn-primary" onClick={saveVCard}>
              <Icon name="save" />
              Ins Telefonbuch übernehmen
            </button>
            {tel && (
              <a className="btn" href={tel}>
                <Icon name="phone" />
                Anrufen
              </a>
            )}
            {hasBook && !followed && !own && (
              <button type="button" className="btn" onClick={() => void adopt()}>
                In mein Adressbuch übernehmen
              </button>
            )}
            {hasBook && followed && contactId && (
              <a className="btn" href={href('kontakt', contactId)}>
                In meinen Kontakten ansehen
              </a>
            )}
          </div>

          {own ? (
            <p className="note section">Das ist deine eigene Karte. So sehen sie alle, denen du den Link gibst.</p>
          ) : (
            parsed && (
              <ReplyCard
                secret={parsed.secret}
                ownerPublicKey={state.publicKey}
                owner={greetingName(card) || name}
                hasBook={hasBook}
                onStartBook={startBook}
              />
            )
          )}

          {!hasBook && (
            <div className="section">
              <p className="strong">Auch so eine Karte?</p>
              <p className="small muted">
                Mit dem Adressbuch gibst du deine Kontaktdaten genauso weiter. Ändert sich deine Nummer, trägst du
                sie einmal ein, und unter deinem Link steht die neue. Ohne Konto, die Daten liegen auf deinem Gerät.{' '}
                <a href={href()}>Eigene Karte anlegen</a>
              </p>
            </div>
          )}
          <p className="small muted section">
            Stand vom {formatDateTime(new Date(state.at).toISOString())}. Diese Seite zeigt immer die aktuellen Angaben.
            {followed ? ' In deinem Adressbuch bleibt der Eintrag von selbst aktuell.' : ''}
          </p>
        </>
      )}

      {state.status === 'gone' && (
        <p role="status">Diese Karte wurde zurückgezogen. Frag die Person nach einem neuen Link.</p>
      )}
      {state.status === 'missing' && (
        <p role="status">
          Unter diesem Link liegt keine Karte (mehr). Vielleicht ist der Link unvollständig oder sehr alt.
        </p>
      )}
      {state.status === 'badlink' && <p role="alert">Dieser Link ist unvollständig. Bitte öffne ihn noch einmal ganz.</p>}
      {state.status === 'invalid' && (
        <p className="error" role="alert">
          Der Inhalt unter diesem Link stammt nicht von der Person, die den Link angelegt hat. Er wird deshalb nicht
          angezeigt.
        </p>
      )}
      {state.status === 'version' && (
        <p role="status">Diese Karte wurde mit einer anderen Version der App angelegt. Lade die Seite neu.</p>
      )}
      {state.status === 'offline' && (
        <p className="error" role="alert">
          Die Karte ließ sich gerade nicht laden. Prüfe die Internetverbindung und lade die Seite neu.
        </p>
      )}
    </Page>
  );
};
