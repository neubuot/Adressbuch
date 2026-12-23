/**
 * Einen Beleg prüfen. Die Seite braucht kein Adressbuch und rechnet alles im
 * Browser nach. Nur die Frage, was in der Doichain steht, geht ins Netz.
 */

import { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { Page, Section } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { contactName, formatDateTime } from '../model/contact';
import { getP2PManager } from '../p2p/p2p-manager';
import { MAX_RECEIPT_CHARS, checkReceipt, type CheckedReceipt } from '../handshake/format';
import { askChain, chainPage, type ChainAnswer } from '../handshake/chain';

type Mark = 'good' | 'bad' | 'open';

const Check: React.FC<{ mark: Mark; title: string; children?: React.ReactNode }> = ({ mark, title, children }) => (
  <li className="row check" data-mark={mark}>
    <span className={`check-mark check-${mark}`} aria-hidden="true">
      {mark === 'good' ? <Icon name="check" size={18} /> : mark === 'bad' ? '!' : '?'}
    </span>
    <span className="row-main">
      <span className="row-title">
        <span className="visually-hidden">{mark === 'good' ? 'Stimmt: ' : mark === 'bad' ? 'Stimmt nicht: ' : 'Offen: '}</span>
        {title}
      </span>
      {children && <span className="row-sub">{children}</span>}
    </span>
  </li>
);

export const CheckView: React.FC<{ back: { href: string; label: string } }> = ({ back }) => {
  const { appState } = useAppContext();
  const input = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState<CheckedReceipt | null>(null);
  const [chain, setChain] = useState<ChainAnswer | 'asking' | null>(null);
  const [error, setError] = useState('');

  const root = checked?.proof?.root;
  useEffect(() => {
    if (!root) {
      setChain(null);
      return;
    }
    let cancelled = false;
    setChain('asking');
    void askChain(root).then((answer) => {
      if (!cancelled) setChain(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [root, checked]);

  const read = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setChecked(null);
    const result = file.size > MAX_RECEIPT_CHARS * 2 ? null : await checkReceipt(await file.text().catch(() => ''));
    if (result) setChecked(result);
    else setError('Das ist kein Beleg eines Handschlags, oder die Datei ist beschädigt.');
  };

  const own = getP2PManager()?.localPubKey;
  const whoIs = (key: string): string => {
    if (own && key === own) return 'Das ist dein eigener Schlüssel.';
    const known = Object.values(appState.connections).find((item) => item.kind !== 'local' && item.peerPubKey === key);
    return known ? `In deinem Adressbuch: ${contactName(known)}.` : 'Den Schlüssel kennt dein Adressbuch nicht.';
  };

  const intact =
    !!checked && checked.offerValid && checked.acceptValid && checked.photo !== 'changed' && !checked.proofBroken;
  const contradicts = chain !== null && chain !== 'asking' && chain.state === 'missing';

  return (
    <Page
      title="Beleg prüfen"
      lead="Ist ein Handschlag echt und unverändert? Wähle die Datei mit dem Beleg aus. Sie bleibt auf deinem Gerät."
      back={back}
    >
      <div className="actions">
        <button type="button" className={checked ? 'btn' : 'btn btn-primary'} onClick={() => input.current?.click()}>
          <Icon name="import" />
          {checked ? 'Anderen Beleg wählen' : 'Beleg auswählen'}
        </button>
      </div>
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={(event) => void read(event)} data-testid="receipt-file" />
      {error && (
        <p className="error section" role="alert">
          {error}
        </p>
      )}

      {checked && (
        <>
          <div className={`note section ${intact && !contradicts ? 'note-good' : 'note-danger'}`} role="status" data-testid="verdict">
            <p className="note-title">
              {!intact
                ? 'Dieser Beleg stimmt nicht'
                : contradicts
                  ? 'Die Doichain bestätigt den Nachweis nicht'
                  : chain && chain !== 'asking' && chain.state === 'found'
                    ? 'Echt, unverändert und nachgewiesen'
                    : 'Echt und unverändert'}
            </p>
            <p className="small">
              {!intact
                ? 'Mindestens eine Prüfung ist gescheitert. Verlass dich nicht auf den Inhalt.'
                : contradicts
                  ? 'Die Unterschriften passen, aber den angegebenen Eintrag gibt es dort nicht.'
                  : chain && chain !== 'asking' && chain.state === 'found'
                    ? `Dieser Handschlag bestand spätestens am ${formatDateTime(chain.time)}.`
                    : 'Beide Unterschriften passen zu diesem Text. Seit wann er besteht, ist damit noch nicht belegt.'}
            </p>
          </div>

          <blockquote className="handshake-text section">{checked.terms.text}</blockquote>
          {checked.photo === 'valid' && (
            <img className="handshake-photo" src={checked.receipt.photo} alt="Foto zum Handschlag" />
          )}

          <Section title="Was geprüft wurde">
            <ul className="list">
              <Check
                mark={checked.offerValid ? 'good' : 'bad'}
                title={checked.offerValid ? `${checked.terms.from.name} hat unterschrieben` : `Unterschrift von ${checked.terms.from.name} passt nicht`}
              >
                Vorgeschlagen am {formatDateTime(checked.terms.at)}. {whoIs(checked.terms.from.key)} Schlüssel {checked.fromPrint}
              </Check>
              <Check
                mark={checked.acceptValid ? 'good' : 'bad'}
                title={checked.acceptValid ? `${checked.terms.to.name} hat unterschrieben` : `Unterschrift von ${checked.terms.to.name} passt nicht`}
              >
                {checked.acceptValid ? `Zugestimmt am ${formatDateTime(checked.receipt.accept.at)}. ` : ''}
                {whoIs(checked.terms.to.key)} Schlüssel {checked.toPrint}
              </Check>
              {checked.photo !== 'none' && (
                <Check
                  mark={checked.photo === 'valid' ? 'good' : checked.photo === 'changed' ? 'bad' : 'open'}
                  title={
                    checked.photo === 'valid'
                      ? 'Das Foto ist unverändert'
                      : checked.photo === 'changed'
                        ? 'Das Foto gehört nicht zu diesem Handschlag'
                        : 'Das Foto fehlt in diesem Beleg'
                  }
                />
              )}
              {checked.proof ? (
                <Check
                  mark={chain === null || chain === 'asking' || chain.state === 'unreachable' ? 'open' : chain.state === 'found' ? 'good' : 'bad'}
                  title={
                    chain === null || chain === 'asking'
                      ? 'Die Doichain wird gefragt …'
                      : chain.state === 'found'
                        ? `Steht in Block ${chain.block.toLocaleString('de-DE')} der Doichain`
                        : chain.state === 'missing'
                          ? 'Steht nicht in der Doichain'
                          : 'Die Doichain ist gerade nicht erreichbar'
                  }
                >
                  <a href={chainPage(checked.proof.root)} target="_blank" rel="noopener noreferrer">
                    Selbst nachsehen
                  </a>
                </Check>
              ) : (
                <Check
                  mark={checked.proofBroken ? 'bad' : 'open'}
                  title={checked.proofBroken ? 'Der Nachweis gehört nicht zu diesem Beleg' : 'Ohne Nachweis auf der Doichain'}
                >
                  {checked.proofBroken ? null : 'Der Beleg wurde gespeichert, bevor der Nachweis fertig war.'}
                </Check>
              )}
            </ul>
          </Section>

          <Section title="Was das nicht zeigt">
            <div className="stack small">
              <p>
                Die Namen haben die beiden selbst angegeben. Ob wirklich diese Menschen dahinterstehen, weißt du nur, wenn
                du ihren Schlüssel kennst. Dein Adressbuch zeigt es dir bei Kontakten, mit denen du verbunden bist.
              </p>
              <p>Ob der Inhalt stimmt oder rechtlich bindet, sagt diese Prüfung nicht.</p>
            </div>
          </Section>
        </>
      )}
    </Page>
  );
};
