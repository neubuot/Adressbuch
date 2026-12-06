/**
 * Gastseite: Jemand bittet um die Postanschrift für einen Anlass.
 *
 * Die Seite läuft direkt im Browser, ohne Installation und ohne Konto. Der
 * Gast sieht, wer fragt und wofür, und entscheidet, ob er seine Anschrift
 * einmalig für diesen Anlass nennt oder künftig von selbst aktuell hält.
 */

import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page, Section } from '../ui/Page';
import { href } from '../router';
import { getBoxUrl } from '../config';
import { createUuid } from '../store/migrate';
import { formatDate } from '../model/contact';
import { activeLimit } from '../utils/policy';
import { getOrCreateKeyPair } from '../utils/crypto';
import { hasPostalAddress, POSTAL_FIELDS } from '../labels/address';
import { createBoxRequest, createSecret, keyTag } from '../pub/sealed';
import { getPubSync, parseLinkToken, type PubSync } from '../pub/pub-sync';
import { readRequest, requestSlot, sendAnswer, type GuestAnswer, type RequestResult } from '../pub/requests';
import type { AddressCardField, RemoteCard } from '../types';

type Loaded = RequestResult | { status: 'loading' } | { status: 'offline' } | { status: 'badlink' };

const FORM_FIELDS: Array<{ key: AddressCardField; label: string; autoComplete: string; required?: boolean; hint?: string }> = [
  { key: 'firstName', label: 'Vorname', autoComplete: 'given-name', required: true },
  { key: 'lastName', label: 'Nachname', autoComplete: 'family-name', required: true },
  { key: 'street', label: 'Straße', autoComplete: 'address-line1', required: true },
  { key: 'houseNumber', label: 'Hausnummer', autoComplete: 'off' },
  { key: 'postalCode', label: 'Postleitzahl', autoComplete: 'postal-code', required: true },
  { key: 'city', label: 'Ort', autoComplete: 'address-level2', required: true },
  { key: 'state', label: 'Bundesland oder Region', autoComplete: 'address-level1', hint: 'Nur wenn es für die Zustellung nötig ist.' },
  { key: 'country', label: 'Land', autoComplete: 'country-name', hint: 'Nur nötig, wenn die Post ins Ausland geht.' },
];

const SHARED_FIELDS: AddressCardField[] = ['firstName', 'lastName', ...POSTAL_FIELDS];
const ANSWERED_KEY = 'adressbuch.beantwortet';

function readAnswered(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ANSWERED_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

/** Der Abgleich steht kurz nach dem Öffnen der Seite noch nicht bereit */
async function waitForPubSync(): Promise<PubSync | null> {
  for (let i = 0; i < 25; i++) {
    const sync = getPubSync();
    if (sync) return sync;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

export const RequestView: React.FC<{ token: string | undefined }> = ({ token }) => {
  const { appState } = useAppContext();
  const parsed = useMemo(() => parseLinkToken(token), [token]);
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [slot, setSlot] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [prefilled, setPrefilled] = useState(false);
  const [what, setWhat] = useState<'enter' | 'confirm'>('enter');
  const [keep, setKeep] = useState<'once' | 'always'>('once');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'' | 'once' | 'always' | 'confirm'>('');

  const hasBook =
    Object.keys(appState.connections).length > 0 || !!appState.myCard.firstName || !!appState.myCard.lastName;
  const ownHasAddress = hasPostalAddress(appState.myCard);

  useEffect(() => {
    if (!parsed) {
      setState({ status: 'badlink' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    void requestSlot(parsed.secret).then((target) => {
      if (!cancelled) setSlot(target.slot);
    });
    readRequest(createBoxRequest(getBoxUrl()), parsed)
      .then((result) => {
        if (!cancelled) setState(result);
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'offline' });
      });
    return () => {
      cancelled = true;
    };
  }, [parsed]);

  // Die eigene Karte dieses Geräts ist die Anschrift, die sicher dem Gast gehört: als Vorschlag eintragen
  useEffect(() => {
    if (prefilled || !hasBook) return;
    setPrefilled(true);
    setValues((current) => {
      const next = { ...current };
      for (const field of FORM_FIELDS) {
        if (!next[field.key]) next[field.key] = appState.myCard[field.key] || '';
      }
      return next;
    });
  }, [prefilled, hasBook, appState.myCard]);

  const info = state.status === 'ok' || state.status === 'expired' ? state.info : null;
  const linked = info
    ? Object.values(appState.connections).find((connection) => connection.kind !== 'local' && connection.peerPubKey === info.publicKey)
    : undefined;
  const answeredBefore = !!slot && readAnswered().includes(slot);

  const address = (): RemoteCard => {
    const card: RemoteCard = {};
    for (const field of FORM_FIELDS) {
      const value = (values[field.key] || '').trim();
      if (value) card[field.key] = value.slice(0, 200);
    }
    return card;
  };
  const missing = FORM_FIELDS.filter((field) => field.required && !(values[field.key] || '').trim()).map((field) => field.label);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!parsed || !info || state.status !== 'ok') return;
    if (what === 'enter' && missing.length > 0) {
      setError(`Bitte noch ausfüllen: ${missing.join(', ')}.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const request = createBoxRequest(getBoxUrl());
      const n = Date.now();
      let answer: GuestAnswer;
      if (what === 'confirm') {
        // Nur die Bestätigung: Die Anschrift selbst hat der Fragende schon über die dauerhafte Freigabe
        answer = { mode: 'confirmed', n };
      } else if (keep === 'once') {
        answer = { mode: 'once', address: address(), n };
      } else {
        // Künftig von selbst aktuell: Die Anschrift kommt auf die eigene Karte und wird dauerhaft freigegeben
        const card = address();
        await store.updateMyCard(card);
        if (linked) {
          // Schon verbunden: die bestehende Freigabe um die Anschrift erweitern
          const fields = [...new Set([...linked.allowedFields, ...SHARED_FIELDS])];
          await store.setShare(linked.id, fields, activeLimit(linked));
          answer = { mode: 'confirmed', address: card, n };
        } else {
          // Nicht verbunden: ein eigener Link, der immer die aktuelle Anschrift zeigt
          const sync = await waitForPubSync();
          if (!sync) throw new Error('Der Dienst ist nicht eingerichtet');
          const secret = createSecret();
          await store.addLink({
            id: createUuid(),
            label: `Anschrift für ${info.from || 'einen Kontakt'}`.slice(0, 60),
            secret,
            fields: SHARED_FIELDS,
            createdAt: new Date().toISOString(),
          });
          await sync.sync();
          const tag = await keyTag((await getOrCreateKeyPair()).publicKey);
          answer = { mode: 'link', address: card, link: { secret, tag }, n };
        }
      }
      await sendAnswer(request, parsed, info.publicKey, answer);
      try {
        localStorage.setItem(ANSWERED_KEY, JSON.stringify([...new Set([...readAnswered(), slot])].slice(-50)));
      } catch {
        // Ohne Speicher fehlt nur der Hinweis beim nächsten Öffnen
      }
      setDone(what === 'confirm' ? 'confirm' : keep);
    } catch {
      setError('Die Antwort ließ sich gerade nicht senden. Prüfe die Internetverbindung und versuche es noch einmal.');
    }
    setBusy(false);
  };

  const from = info?.from || 'Jemand';

  return (
    <Page title="Postanschrift" back={hasBook ? { href: href(), label: 'Kontakte' } : undefined}>
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Die Anfrage wird geladen …
        </p>
      )}

      {info && (
        <div className="note section" data-testid="request-info">
          <p className="note-title">
            {from} bittet dich um deine Postanschrift
          </p>
          <p>
            Wofür: <strong>{info.occasion || 'ohne Angabe'}</strong>
          </p>
          <p className="small muted">
            {info.to ? `Diese Anfrage ist für ${info.to} gedacht. ` : ''}
            {info.expires ? `Sie gilt bis ${formatDate(info.expires)}.` : ''}
          </p>
        </div>
      )}

      {state.status === 'expired' && (
        <p role="status">Diese Anfrage ist abgelaufen. Bitte {from} um einen neuen Link, wenn du noch antworten möchtest.</p>
      )}

      {state.status === 'ok' && done !== '' && (
        <Section title="Danke">
          <div className="stack" role="status">
            <p>
              {done === 'confirm'
                ? `${from} weiß jetzt, dass deine freigegebene Anschrift für diesen Anlass stimmt.`
                : `Deine Anschrift ist unterwegs. ${from} erhält sie, sobald die App dort geöffnet ist.`}
            </p>
            {done === 'once' && <p className="small muted">Sie gilt nur für diesen Anlass.</p>}
            {done === 'always' && (
              <p className="small muted">
                Deine Anschrift steht jetzt auf deiner Karte. Änderst du sie dort, hat {from} beim nächsten Anlass die
                neue.
              </p>
            )}
            {done === 'always' && (
              <div className="actions">
                <a className="btn" href={href('karte')}>
                  Meine Karte ansehen
                </a>
              </div>
            )}
          </div>
        </Section>
      )}

      {state.status === 'ok' && done === '' && info && (
        <form onSubmit={submit} noValidate>
          {answeredBefore && (
            <p className="small muted section" role="status">
              Auf diesem Gerät wurde diese Anfrage schon beantwortet. Du kannst erneut antworten, dann gilt die neue
              Antwort.
            </p>
          )}

          {info.have && (
            <Section title="Was möchtest du tun?">
              <div className="options">
                <label className="option">
                  <input type="radio" name="what" checked={what === 'confirm'} onChange={() => setWhat('confirm')} />
                  <span className="option-text">
                    <span className="option-title">Meine freigegebene Anschrift bestätigen</span>
                    <span className="option-desc">
                      {from} hat schon die Anschrift, die du dauerhaft freigibst. Du bestätigst nur, dass sie für
                      diesen Anlass stimmt. Es wird keine Anschrift übertragen.
                    </span>
                  </span>
                </label>
                <label className="option">
                  <input type="radio" name="what" checked={what === 'enter'} onChange={() => setWhat('enter')} />
                  <span className="option-text">
                    <span className="option-title">Eine Anschrift eingeben</span>
                    <span className="option-desc">Zum Beispiel, wenn die Post diesmal woanders hingehen soll.</span>
                  </span>
                </label>
              </div>
            </Section>
          )}

          {what === 'enter' && (
            <>
              <Section title="Deine Anschrift">
                <div className="stack">
                  {hasBook && ownHasAddress && (
                    <p className="small muted" data-testid="request-prefilled">
                      Vorgeschlagen ist die Anschrift von deiner eigenen Karte auf diesem Gerät. Prüfe sie und ändere
                      sie bei Bedarf.
                    </p>
                  )}
                  {FORM_FIELDS.map((field) => (
                    <div className="field" key={field.key}>
                      <label className="field-label" htmlFor={`req-${field.key}`}>
                        {field.label}
                      </label>
                      <input
                        className="input"
                        id={`req-${field.key}`}
                        autoComplete={field.autoComplete}
                        maxLength={200}
                        value={values[field.key] || ''}
                        onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                      />
                      {field.hint && <span className="field-hint">{field.hint}</span>}
                    </div>
                  ))}
                </div>
              </Section>

              <Section title="Wie lange soll sie gelten?">
                <div className="options">
                  <label className="option">
                    <input type="radio" name="keep" checked={keep === 'once'} onChange={() => setKeep('once')} />
                    <span className="option-text">
                      <span className="option-title">Einmalig für diesen Anlass teilen</span>
                      <span className="option-desc">
                        {from} erhält die Anschrift nur für „{info.occasion}“. Es wird nichts angelegt.
                      </span>
                    </span>
                  </label>
                  <label className="option">
                    <input type="radio" name="keep" checked={keep === 'always'} onChange={() => setKeep('always')} />
                    <span className="option-text">
                      <span className="option-title">Künftig automatisch aktuell halten</span>
                      <span className="option-desc">
                        {linked
                          ? `Du bist mit ${from} verbunden. Deine Anschrift kommt auf deine Karte und wird für ${from} freigegeben.`
                          : hasBook
                            ? `Deine Anschrift kommt auf deine Karte. ${from} erhält einen Link, der immer den aktuellen Stand zeigt.`
                            : `Dafür entsteht auf diesem Gerät dein eigenes Adressbuch, ohne Konto. ${from} erhält einen Link, der immer deine aktuelle Anschrift zeigt. Ziehst du um, änderst du sie einmal bei dir.`}
                      </span>
                    </span>
                  </label>
                </div>
              </Section>
            </>
          )}

          {error && (
            <p className="error section" role="alert">
              {error}
            </p>
          )}
          <div className="actions section">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Wird gesendet …' : what === 'confirm' ? 'Anschrift bestätigen' : 'Anschrift senden'}
            </button>
          </div>
          <p className="small muted section">
            Deine Antwort wird auf diesem Gerät verschlüsselt. Lesen kann sie nur {from}. Der Vermittlungsdienst sieht
            weder Namen noch Anschrift.
          </p>
        </form>
      )}

      {state.status === 'gone' && <p role="status">Diese Anfrage wurde zurückgezogen. Es wird keine Antwort mehr angenommen.</p>}
      {state.status === 'missing' && (
        <p role="status">Unter diesem Link liegt keine Anfrage (mehr). Vielleicht ist der Link unvollständig oder sehr alt.</p>
      )}
      {state.status === 'badlink' && <p role="alert">Dieser Link ist unvollständig. Bitte öffne ihn noch einmal ganz.</p>}
      {state.status === 'invalid' && (
        <p className="error" role="alert">
          Diese Anfrage stammt nicht von der Person, die den Link angelegt hat. Bitte antworte nicht darauf.
        </p>
      )}
      {state.status === 'version' && <p role="status">Diese Anfrage wurde mit einer anderen Version der App angelegt. Lade die Seite neu.</p>}
      {state.status === 'offline' && (
        <p className="error" role="alert">
          Die Anfrage ließ sich gerade nicht laden. Prüfe die Internetverbindung und lade die Seite neu.
        </p>
      )}
    </Page>
  );
};
