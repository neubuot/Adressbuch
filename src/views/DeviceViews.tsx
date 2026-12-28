/**
 * Mehrere eigene Geräte.
 *
 * - DevicesView: auf einem vorhandenen Gerät ein weiteres hinzufügen und
 *   sehen, ob gerade ein anderes eigenes Gerät verbunden ist.
 * - PairView: auf dem neuen Gerät das Adressbuch eines vorhandenen Geräts
 *   übernehmen.
 */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useManager } from '../context/useManager';
import { Page, Section } from '../ui/Page';
import { ConfirmDialog } from '../ui/Dialog';
import { href } from '../router';
import { formatConnectionCode, normalizeConnectionCode } from '../utils/crypto';
import { formatPairingNumber } from '../own/pairing';
import type { OwnDevices } from '../p2p/p2p-manager';

function ownDevicesText(own: OwnDevices): string {
  if (own.devices === 0) return 'Gerade ist kein anderes deiner Geräte verbunden.';
  const count = own.devices === 1 ? 'Ein anderes deiner Geräte ist' : `${own.devices} andere deiner Geräte sind`;
  switch (own.state) {
    case 'synced':
      return `${count} verbunden. Alles ist abgeglichen.`;
    case 'different':
      return `${count} verbunden, führt aber ein anderes Adressbuch. Kopple das Gerät neu, damit beide dasselbe zeigen.`;
    case 'version':
      return `${count} verbunden, nutzt aber eine andere Version der App. Öffne die App auf beiden Geräten neu, damit sie sich aktualisiert.`;
    default:
      return `${count} verbunden. Der Abgleich läuft.`;
  }
}

export const DevicesView: React.FC = () => {
  const { notify } = useAppContext();
  const manager = useManager();
  const [own, setOwn] = useState<OwnDevices>({ devices: 0, state: null });
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'retrying' | 'number' | 'sending' | 'done' | 'failed'>('idle');
  const [slow, setSlow] = useState(false);
  // Schon beim Übertragen abgebrochen: Dann kann drüben bereits alles angekommen sein
  const [sent, setSent] = useState(false);
  const connecting = phase === 'waiting' || phase === 'retrying';
  const [number, setNumber] = useState('');
  const normalized = normalizeConnectionCode(code);

  useEffect(() => {
    if (!manager) return;
    setOwn(manager.getOwnDevices());
    const unsubscribe = manager.onLink((event) => {
      if (event.type === 'own') setOwn(manager.getOwnDevices());
      if (event.type !== 'pairing') return;
      if (event.phase === 'number') setNumber(event.number ?? '');
      const { phase: next } = event;
      if (next === 'received') return;
      // „Kein direkter Weg“ gilt nur, solange die Geräte noch nicht verbunden waren
      setPhase((now) => (next === 'retrying' && now !== 'waiting' && now !== 'retrying' ? now : next));
    });
    return () => {
      unsubscribe();
      manager.endPairing();
    };
  }, [manager]);

  useEffect(() => {
    setSlow(false);
    if (phase !== 'waiting') return;
    const timer = window.setTimeout(() => setSlow(true), 15000);
    return () => clearTimeout(timer);
  }, [phase]);

  const start = (event: React.FormEvent) => {
    event.preventDefault();
    if (!manager || normalized.length !== 8) return;
    setSent(false);
    setNumber('');
    manager.startPairing('giver', normalized);
    setPhase('waiting');
  };

  const cancel = () => {
    manager?.endPairing();
    setPhase('idle');
    setNumber('');
    setCode('');
    notify('Abgebrochen. Es wurde nichts übertragen.');
  };

  const confirm = async () => {
    if (!manager) return;
    setPhase('sending');
    setSent(true);
    if (!(await manager.confirmPairing())) setPhase('failed');
  };

  return (
    <Page
      title="Meine Geräte"
      lead="Nutze dasselbe Adressbuch auf Handy und Rechner. Was du auf einem Gerät änderst, erscheint auf dem anderen."
      back={{ href: href('mehr'), label: 'Mehr' }}
    >
      <Section title="Abgleich">
        <div className="stack small">
          <p role="status" data-testid="own-devices">
            {ownDevicesText(own)}
          </p>
          <p className="muted">
            Deine Geräte gleichen sich direkt miteinander ab, sobald die App auf beiden geöffnet ist. Auf dem Server
            liegt dafür nichts. Ist ein Gerät länger aus, holt es beim nächsten gemeinsamen Öffnen alles nach.
          </p>
        </div>
      </Section>

      {phase === 'done' ? (
        <Section title="Gekoppelt">
          <p role="status">
            Das neue Gerät hat dein Adressbuch übernommen und startet neu. Danach gleichen sich beide Geräte von selbst
            ab.
          </p>
          <div className="actions" style={{ marginTop: 'var(--s-4)' }}>
            <a className="btn" href={href('mehr')}>
              Fertig
            </a>
          </div>
        </Section>
      ) : phase === 'number' || phase === 'sending' ? (
        <Section title="Prüfzahl vergleichen">
          <div className="stack">
            <p>Auf beiden Geräten muss dieselbe Zahl stehen.</p>
            <p className="center">
              <span className="code" data-testid="pair-number">
                {formatPairingNumber(number)}
              </span>
            </p>
            <p className="small muted">
              Stimmen die Zahlen nicht überein, brich ab. Dann hat sich jemand in die Verbindung geschaltet oder der
              Code gehört zu einem anderen Gerät.
            </p>
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={confirm} disabled={phase === 'sending'}>
                Die Zahlen stimmen, Adressbuch übertragen
              </button>
              <button type="button" className="btn btn-quiet" onClick={cancel} disabled={phase === 'sending'}>
                Abbrechen
              </button>
            </div>
            {phase === 'sending' && (
              <p role="status" className="muted">
                Dein Adressbuch wird übertragen …
              </p>
            )}
          </div>
        </Section>
      ) : (
        <Section title="Weiteres Gerät hinzufügen">
          <form className="stack" onSubmit={start} noValidate>
            <p>
              Öffne die App auf dem neuen Gerät und wähle dort <strong>Dieses Gerät koppeln</strong>. Du findest das
              beim ersten Start und unter Mehr, Meine Geräte. Gib den Code, den das neue Gerät zeigt, hier ein.
            </p>
            <div className="field">
              <label className="field-label" htmlFor="pair-code">
                Code vom neuen Gerät
              </label>
              <input
                className="input code"
                id="pair-code"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="ABCD-EFGH"
                maxLength={40}
                value={normalized.length === 8 ? formatConnectionCode(normalized) : code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                disabled={connecting}
              />
            </div>
            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={!manager || normalized.length !== 8 || connecting}>
                Verbinden
              </button>
              {connecting && (
                <button type="button" className="btn btn-quiet" onClick={cancel}>
                  Abbrechen
                </button>
              )}
            </div>
            {phase === 'waiting' && (
              <p role="status" className="muted">
                {slow
                  ? 'Das neue Gerät meldet sich nicht. Ist dort die Seite mit dem Code noch offen? Stimmt der Code?'
                  : 'Einen Moment … Die Verbindung zum neuen Gerät wird aufgebaut. Beide müssen die App geöffnet haben.'}
              </p>
            )}
            {phase === 'retrying' && (
              <div className="note" role="status">
                <p className="note-title">Die Geräte finden keinen direkten Weg zueinander</p>
                <p className="small">
                  Bring beide ins selbe WLAN. Die App versucht es von selbst weiter, solange beide Seiten offen sind.
                </p>
              </div>
            )}
            {phase === 'failed' && (
              <p className="error" role="alert">
                {sent
                  ? 'Die Verbindung brach beim Übertragen ab. Sieh auf dem neuen Gerät nach, ob dein Adressbuch dort schon angekommen ist. Wenn nicht, versuche es noch einmal.'
                  : 'Das Koppeln ist nicht zustande gekommen. Es wurde nichts übertragen. Prüfe den Code und versuche es noch einmal.'}
              </p>
            )}
          </form>
        </Section>
      )}

      <Section title="Gut zu wissen">
        <div className="stack small">
          <p>
            Beim Koppeln erhält das neue Gerät dein ganzes Adressbuch und den Schlüssel, mit dem dich deine Kontakte
            erkennen. Deine Kontakte müssen nichts tun und merken davon nichts.
          </p>
          <p>
            Alle deine Geräte haben damit denselben Schlüssel. Ein einzelnes Gerät lässt sich deshalb nicht aussperren.
            Geht ein Gerät verloren, schütze es über die Gerätesperre und lösche es aus der Ferne, wenn dein Handy das
            anbietet.
          </p>
          <p>
            Ändert sich etwas auf einem Gerät, während das andere aus ist, sehen deine Kontakte den neueren Stand. Das
            andere Gerät holt ihn nach, sobald beide Geräte gleichzeitig geöffnet sind.
          </p>
          <p>
            <a href={href('koppeln')}>Dieses Gerät mit einem anderen meiner Geräte koppeln</a>
          </p>
        </div>
      </Section>
    </Page>
  );
};

export const PairView: React.FC = () => {
  const { appState } = useAppContext();
  const manager = useManager();
  const hasData =
    Object.keys(appState.connections).length > 0 || !!appState.myCard.firstName || !!appState.myCard.lastName;
  // Nur beim Öffnen fragen: Nach dem Koppeln ist das Adressbuch gewollt nicht mehr leer
  const [agreed, setAgreed] = useState(!hasData);
  const [ask, setAsk] = useState(false);
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'waiting' | 'number' | 'received' | 'failed'>('waiting');
  const [number, setNumber] = useState('');

  useEffect(() => {
    if (!manager || !agreed) return;
    setCode(manager.startPairing('joiner'));
    let restart: number | null = null;
    const unsubscribe = manager.onLink((event) => {
      if (event.type !== 'pairing') return;
      if (event.phase === 'number') {
        setNumber(event.number ?? '');
        setPhase('number');
      } else if (event.phase === 'received') {
        setPhase('received');
        // Kurz warten, bis die Bestätigung beim anderen Gerät ist, dann mit
        // dem übernommenen Schlüssel neu starten
        restart = window.setTimeout(() => {
          window.location.hash = '';
          window.location.reload();
        }, 900);
      } else if (event.phase === 'failed') {
        setNumber('');
        setPhase('failed');
      }
    });
    return () => {
      unsubscribe();
      if (restart === null) manager.endPairing();
    };
  }, [manager, agreed]);

  return (
    <Page
      title="Dieses Gerät koppeln"
      lead="Du nutzt die App schon auf einem anderen Gerät? Dann übernimmt dieses Gerät dein Adressbuch von dort."
      back={{ href: href(), label: 'Start' }}
    >
      {!agreed ? (
        <Section title="Vorhandenes Adressbuch">
          <div className="stack">
            <div className="note note-danger">
              <p className="note-title">Auf diesem Gerät gibt es schon ein Adressbuch</p>
              <p className="small">
                Beim Koppeln wird es vollständig durch das Adressbuch des anderen Geräts ersetzt. Kontakte, die nur
                hier verbunden sind, gehen dabei verloren. Sichere es vorher, wenn du es noch brauchst.
              </p>
            </div>
            <div className="actions">
              <button type="button" className="btn btn-danger" onClick={() => setAsk(true)}>
                Dieses Adressbuch ersetzen
              </button>
              <a className="btn" href={href('mehr', 'sicherung')}>
                Erst sichern
              </a>
            </div>
          </div>
        </Section>
      ) : phase === 'received' ? (
        <Section title="Gekoppelt">
          <p role="status">Dein Adressbuch ist angekommen. Die App startet neu …</p>
        </Section>
      ) : (
        <>
          <Section title="1. Code eingeben">
            <div className="stack">
              <p>
                Öffne die App auf deinem bisherigen Gerät, wähle unter Mehr <strong>Meine Geräte</strong> und gib
                dort diesen Code ein.
              </p>
              <p className="center">
                <span className="small muted">Code für dein anderes Gerät</span>
                <br />
                <span className="code" data-testid="pair-code">
                  {code ? formatConnectionCode(code) : '…'}
                </span>
              </p>
              <p className="small muted">Lass diese Seite geöffnet, bis das Koppeln abgeschlossen ist.</p>
              {phase === 'failed' && (
                <p className="error" role="alert">
                  Das Koppeln wurde abgebrochen oder ist nicht zustande gekommen. Es wurde nichts verändert. Gib den
                  Code auf dem anderen Gerät noch einmal ein.
                </p>
              )}
            </div>
          </Section>

          <Section title="2. Prüfzahl vergleichen">
            {phase === 'number' ? (
              <div className="stack">
                <p className="center">
                  <span className="code" data-testid="pair-number">
                    {formatPairingNumber(number)}
                  </span>
                </p>
                <p role="status">
                  Steht auf deinem anderen Gerät dieselbe Zahl, bestätige dort. Stimmen die Zahlen nicht überein,
                  brich dort ab.
                </p>
              </div>
            ) : (
              <p className="muted">Sobald die Geräte verbunden sind, erscheint hier eine Zahl.</p>
            )}
          </Section>
        </>
      )}

      <ConfirmDialog
        open={ask}
        title="Vorhandenes Adressbuch ersetzen?"
        confirmLabel="Ersetzen und koppeln"
        danger
        onConfirm={() => {
          setAsk(false);
          setAgreed(true);
        }}
        onCancel={() => setAsk(false)}
      >
        <p>
          Das Adressbuch auf diesem Gerät wird vollständig durch das deines anderen Geräts ersetzt, sobald du dort
          bestätigst.
        </p>
      </ConfirmDialog>
    </Page>
  );
};
