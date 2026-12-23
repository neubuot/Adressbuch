/**
 * Handschlag: mit einem Kontakt festhalten, was ausgemacht ist. Beide
 * bestätigen denselben Text, danach steht der Nachweis in der Doichain.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAppContext } from '../context/AppContext';
import { Page, Section } from '../ui/Page';
import { ConfirmDialog } from '../ui/Dialog';
import { HandshakeList } from '../ui/HandshakeList';
import { Icon } from '../ui/Icon';
import { href, navigateLater } from '../router';
import { contactName, displayNameOfCard, formatDateTime } from '../model/contact';
import { loadImage } from '../model/photo';
import { downloadText } from '../io/backup';
import { getOrCreateKeyPair } from '../utils/crypto';
import {
  MAX_HANDSHAKES,
  MAX_OPEN,
  agree,
  canDelete,
  decline,
  listHandshakes,
  otherName,
  photoMissing,
  propose,
  receiptOf,
  removeHandshake,
  stateOf,
  termsOf,
  withdraw,
} from '../handshake/book';
import { MAX_TEXT, cleanText } from '../handshake/format';
import { getHandshakeSync, getProofService, onProofService } from '../handshake/sync';
import { chainPage } from '../handshake/chain';
import { renderPicture } from '../handshake/picture';

const LIMITS =
  'Ein Handschlag zeigt, dass ihr beide demselben Text zugestimmt habt und spätestens wann. Er zeigt nicht, ob der Inhalt stimmt. Schreibt das Gesetz eine Form vor, etwa die Schriftform oder einen Notar, reicht er dafür nicht.';

// --- Vorschlagen ---

export const HandshakeNewView: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const { appState, notify } = useAppContext();
  const connection = appState.connections[connectionId];
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (!connection || connection.kind === 'local') {
    return (
      <Page title="Handschlag" back={{ href: href(), label: 'Kontakte' }}>
        <p>Einen Handschlag gibt es nur mit einem verbundenen Kontakt.</p>
      </Page>
    );
  }
  const name = contactName(connection);
  const named = !!displayNameOfCard(appState.myCard);

  const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const image = await loadImage(file);
      const picture = renderPicture(image);
      URL.revokeObjectURL(image.src);
      if (picture) setPhoto(picture);
      else setError('Dieses Bild ließ sich nicht verkleinern. Nimm bitte ein anderes.');
    } catch {
      setError('Dieses Bild lässt sich nicht öffnen. Nimm eine andere Datei, am besten im Format JPEG oder PNG.');
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!cleanText(text)) {
      setError('Schreib auf, was ihr ausgemacht habt.');
      return;
    }
    setBusy(true);
    const go = navigateLater();
    const result = await propose(await getOrCreateKeyPair(), connectionId, text, photo || undefined);
    setBusy(false);
    if ('id' in result) {
      notify(`${name} bekommt deinen Vorschlag.`);
      go('handschlag', result.id);
      return;
    }
    setError(
      result.problem === 'full'
        ? `Mehr als ${MAX_HANDSHAKES} Handschläge kann dein Adressbuch nicht aufbewahren. Speichere alte Belege als Datei und lösche sie hier.`
        : result.problem === 'open'
          ? `Von dir warten schon ${MAX_OPEN} Vorschläge auf ${name}.`
          : 'Das hat nicht geklappt. Prüfe den Text und versuche es noch einmal.'
    );
  };

  return (
    <Page
      title={`Handschlag mit ${name}`}
      lead="Haltet fest, was ihr ausgemacht habt. Erst wenn ihr beide zustimmt, gilt es."
      back={{ href: href('kontakt', connectionId), label: name }}
    >
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="handshake-text">
            Was habt ihr ausgemacht?
          </label>
          <textarea
            className="input handshake-input"
            id="handshake-text"
            value={text}
            maxLength={MAX_TEXT}
            placeholder="Zum Beispiel: Ich hüte vom 2. bis 9. Januar deinen Hund. Futter und Leine bringst du mit."
            onChange={(event) => setText(event.target.value)}
          />
          <span className="field-hint">
            Schreib es so, dass man es auch in einem Jahr noch versteht. {name} sieht genau diesen Text. Ändern lässt er
            sich danach nicht mehr.
          </span>
        </div>

        <div className="section">
          {photo && <img className="handshake-photo" src={photo} alt="Ausgewähltes Foto" />}
          <div className="actions">
            <button type="button" className="btn" onClick={() => input.current?.click()}>
              <Icon name={photo ? 'edit' : 'plus'} />
              {photo ? 'Anderes Foto' : 'Foto dazu'}
            </button>
            {photo && (
              <button type="button" className="btn btn-quiet" onClick={() => setPhoto('')}>
                Entfernen
              </button>
            )}
          </div>
          <input ref={input} type="file" accept="image/*" hidden onChange={(event) => void pick(event)} data-testid="handshake-file" />
          <p className="small muted" style={{ marginTop: 'var(--s-2)' }}>
            Das Foto wird verkleinert. Aufnahmeort und andere Zusatzangaben fallen dabei weg.
          </p>
        </div>

        {!named && (
          <p className="note section small">
            Auf deiner Karte steht noch kein Name. Im Beleg stündest du dann ohne Namen.{' '}
            <a href={href('karte')}>Namen eintragen</a>
          </p>
        )}
        {error && (
          <p className="error section" role="alert">
            {error}
          </p>
        )}
        <div className="form-bar">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name="handshake" />
            Vorschlagen
          </button>
          <a className="btn btn-quiet" href={href('kontakt', connectionId)}>
            Abbrechen
          </a>
        </div>
      </form>

      <Section title="Was dabei geschieht">
        <div className="stack small">
          <p>
            Text, Foto und eure Namen gehen verschlüsselt nur an {name}. Habt ihr beide zugestimmt, wandert eine
            Prüfsumme in die Doichain, eine öffentliche Blockchain. Daraus lässt sich nichts ablesen, aber jeder Beleg
            lässt sich damit prüfen.
          </p>
          <p>{LIMITS}</p>
        </div>
      </Section>
    </Page>
  );
};

// --- Ansehen und zustimmen ---

export const HandshakeView: React.FC<{ handshakeId: string }> = ({ handshakeId }) => {
  const { appState, notify } = useAppContext();
  const [dialog, setDialog] = useState<'agree' | 'decline' | 'withdraw' | 'delete' | null>(null);
  const handshake = appState.handshakes?.[handshakeId];
  const needsProof = !!handshake?.accept && !handshake.proof;
  const active = useSyncExternalStore(onProofService, getProofService);

  // Beim Ansehen gleich nachsehen, ob Neues wartet
  useEffect(() => {
    void getHandshakeSync()?.sync();
  }, [handshakeId, needsProof]);

  if (!handshake) {
    return (
      <Page title="Handschlag" back={{ href: href('mehr', 'handschlaege'), label: 'Handschläge' }}>
        <p>Diesen Handschlag gibt es nicht (mehr).</p>
      </Page>
    );
  }

  const terms = termsOf(handshake);
  const state = stateOf(handshake);
  const name = otherName(handshake, appState.connections);
  const linked = appState.connections[handshake.connectionId];
  const back = linked
    ? { href: href('kontakt', linked.id), label: name }
    : { href: href('mehr', 'handschlaege'), label: 'Handschläge' };
  const missing = photoMissing(handshake);
  const { proof } = handshake;

  const onAgree = async () => {
    setDialog(null);
    const done = await agree(await getOrCreateKeyPair(), handshakeId);
    notify(done ? `Abgemacht. ${name} erfährt es.` : 'Das ging nicht mehr. Der Vorschlag hat sich inzwischen geändert.');
  };
  const onDecline = async () => {
    setDialog(null);
    await decline(handshakeId);
    notify(`Abgelehnt. ${name} erfährt es.`);
  };
  const onWithdraw = async () => {
    setDialog(null);
    await withdraw(handshakeId);
    notify('Zurückgezogen.');
  };
  const onDelete = async () => {
    setDialog(null);
    const go = navigateLater();
    await removeHandshake(handshakeId);
    notify('Handschlag gelöscht.');
    if (linked) go('kontakt', linked.id);
    else go('mehr', 'handschlaege');
  };
  const saveReceipt = () => {
    const receipt = receiptOf(handshake);
    if (!receipt) return;
    const names = `${terms.from.name} und ${terms.to.name}`.replace(/[^\p{L}\p{N} .-]/gu, '').slice(0, 80);
    downloadText(JSON.stringify(receipt, null, 2), `Handschlag ${terms.at.slice(0, 10)} ${names}.json`, 'application/json');
    notify('Beleg gespeichert.');
  };

  return (
    <Page title={`Handschlag mit ${name}`} back={back}>
      <p className={`state state-${state === 'agreed' ? 'current' : 'waiting'}`} data-testid="handshake-state">
        {state === 'agreed'
          ? 'Abgemacht'
          : state === 'withdrawn'
            ? handshake.mine
              ? 'Von dir zurückgezogen'
              : `${name} hat den Vorschlag zurückgezogen`
            : state === 'declined'
              ? handshake.mine
                ? `${name} hat abgelehnt`
                : 'Von dir abgelehnt'
              : handshake.mine
                ? `Wartet auf ${name}`
                : `${name} schlägt vor`}
      </p>

      <blockquote className="handshake-text section" data-testid="handshake-text">
        {terms.text}
      </blockquote>
      {handshake.photo && <img className="handshake-photo" src={handshake.photo} alt="Foto zum Handschlag" />}
      {missing && state === 'open' && (
        <p className="note section small" role="status">
          Zu diesem Vorschlag gehört ein Foto. Es ist noch unterwegs. Zustimmen kannst du, sobald du es siehst.
        </p>
      )}

      {state === 'open' && !handshake.mine && (
        <div className="actions section">
          <button type="button" className="btn btn-primary" disabled={missing} onClick={() => setDialog('agree')}>
            <Icon name="handshake" />
            Einverstanden
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setDialog('decline')}>
            Ablehnen
          </button>
        </div>
      )}
      {state === 'open' && handshake.mine && (
        <div className="section">
          <p className="small muted">
            {name} sieht den Vorschlag beim nächsten Öffnen der App. Dafür braucht auch {name} eine aktuelle Version.
          </p>
          <div className="actions" style={{ marginTop: 'var(--s-3)' }}>
            <button type="button" className="btn" onClick={() => setDialog('withdraw')}>
              Zurückziehen
            </button>
          </div>
        </div>
      )}

      <Section title="Wer und wann">
        <dl className="facts">
          <div className="fact">
            <dt>Vorgeschlagen</dt>
            <dd>
              {terms.from.name}
              <br />
              <span className="small muted">{formatDateTime(terms.at)}</span>
            </dd>
          </div>
          {handshake.accept && (
            <div className="fact">
              <dt>Zugestimmt</dt>
              <dd>
                {terms.to.name}
                <br />
                <span className="small muted">{formatDateTime(handshake.accept.at)}</span>
              </dd>
            </div>
          )}
        </dl>
        <p className="small muted" style={{ marginTop: 'var(--s-2)' }}>
          Diese Zeiten stammen von euren Geräten.{proof ? ' Der Nachweis darunter hängt nicht davon ab.' : ''}
        </p>
      </Section>

      {state === 'agreed' && (
        <Section title="Nachweis">
          {proof ? (
            <div className="note note-good" data-testid="proof">
              <p className="note-title">Auf der Doichain nachgewiesen</p>
              <p className="small">
                Dieser Handschlag bestand spätestens am {formatDateTime(proof.time)}. Das steht unveränderlich in Block{' '}
                {proof.block.toLocaleString('de-DE')}.
              </p>
              <div className="actions">
                <a className="btn" href={chainPage(proof.root)} target="_blank" rel="noopener noreferrer">
                  Auf der Doichain ansehen
                </a>
              </div>
            </div>
          ) : (
            <div className="note" data-testid="proof-waiting">
              <p className="note-title">{active ? 'Der Nachweis ist unterwegs' : 'Noch kein Nachweis'}</p>
              <p className="small">
                {active === false
                  ? 'Der Nachweis auf der Doichain ist bei diesem Dienst noch nicht eingeschaltet. Eure Unterschriften gelten trotzdem und stehen im Beleg.'
                  : active === null
                    ? 'Dein Gerät hat den Dienst noch nicht erreicht. Es versucht es von selbst wieder. Eure Unterschriften gelten schon jetzt.'
                    : 'Einmal am Tag wandern alle neuen Handschläge gemeinsam in die Doichain. Danach steht hier, seit wann eurer nachweisbar ist.'}
              </p>
            </div>
          )}
          <div className="actions" style={{ marginTop: 'var(--s-4)' }}>
            <button type="button" className="btn btn-primary" onClick={saveReceipt}>
              <Icon name="save" />
              Beleg speichern
            </button>
            <a className="btn" href={href('pruefen')}>
              Beleg prüfen
            </a>
          </div>
          <p className="small muted" style={{ marginTop: 'var(--s-3)' }}>
            Der Beleg enthält Text, Foto, beide Namen und Unterschriften. Wer ihn hat, kann ihn lesen und ohne diese App
            prüfen. {proof ? '' : 'Speichere ihn später noch einmal, wenn der Nachweis da ist. '}
            {LIMITS}
          </p>
        </Section>
      )}

      {canDelete(handshake, appState.connections) && (
        <Section title="Aufräumen">
          <button type="button" className="btn btn-danger" onClick={() => setDialog('delete')}>
            Handschlag löschen
          </button>
        </Section>
      )}

      <ConfirmDialog
        open={dialog === 'agree'}
        title="Stimmst du zu?"
        confirmLabel="Ja, abgemacht"
        onConfirm={() => void onAgree()}
        onCancel={() => setDialog(null)}
      >
        <p>
          Du unterschreibst genau diesen Text{terms.photo ? ' und dieses Foto' : ''} mit dem Schlüssel deines Adressbuchs.
          Zurücknehmen lässt sich das nicht.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'decline'}
        title="Vorschlag ablehnen?"
        confirmLabel="Ablehnen"
        onConfirm={() => void onDecline()}
        onCancel={() => setDialog(null)}
      >
        <p>{name} erfährt, dass du nicht zugestimmt hast. Soll etwas anders lauten, schlag es selbst neu vor.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'withdraw'}
        title="Vorschlag zurückziehen?"
        confirmLabel="Zurückziehen"
        onConfirm={() => void onWithdraw()}
        onCancel={() => setDialog(null)}
      >
        <p>
          Hat {name} schon zugestimmt und du weißt es nur noch nicht, gilt der Handschlag trotzdem. Dann steht er hier als
          abgemacht.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'delete'}
        title="Handschlag löschen?"
        confirmLabel="Löschen"
        danger
        onConfirm={() => void onDelete()}
        onCancel={() => setDialog(null)}
      >
        <p>
          Er verschwindet von deinen Geräten.{' '}
          {state === 'agreed' ? `Ohne gespeicherten Beleg kannst du ihn danach nicht mehr vorzeigen. ${name} behält den eigenen.` : ''}
        </p>
      </ConfirmDialog>
    </Page>
  );
};

// --- Übersicht ---

export const HandshakesView: React.FC = () => {
  const { appState } = useAppContext();
  const handshakes = listHandshakes(appState);
  return (
    <Page
      title="Handschläge"
      lead="Was du mit deinen Kontakten ausgemacht hast."
      back={{ href: href('mehr'), label: 'Mehr' }}
    >
      {handshakes.length === 0 ? (
        <p className="empty">
          Noch keiner. Öffne einen verbundenen Kontakt und tippe auf „Handschlag vorschlagen“.
        </p>
      ) : (
        <HandshakeList handshakes={handshakes} connections={appState.connections} withName />
      )}
      <Section title="Einen Beleg prüfen">
        <p className="small">
          Jemand hat dir einen Beleg geschickt? Hier siehst du, ob er echt und unverändert ist.
        </p>
        <div className="actions" style={{ marginTop: 'var(--s-3)' }}>
          <a className="btn" href={href('pruefen')}>
            <Icon name="shield" />
            Beleg prüfen
          </a>
        </div>
      </Section>
    </Page>
  );
};
