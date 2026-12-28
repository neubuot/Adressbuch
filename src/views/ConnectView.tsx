/**
 * Verbinden in drei Schritten:
 *   1. Auswählen, was die andere Person sehen darf (oder den Code eingeben)
 *   2. Code zeigen oder Einladung annehmen
 *   3. Fertig
 *
 * Solange etwas dauert, sagt die Ansicht, woran es liegt und was hilft.
 */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useManager } from '../context/useManager';
import type { AcceptResult, InviteState } from '../p2p/p2p-manager';
import { parseAppLink, parseInvite, type InviteLookup } from '../p2p/invites';
import { isMailboxEnabled } from '../box/mailbox';
import { isOnline } from '../store/presence';
import { Page } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { SharePicker } from '../ui/SharePicker';
import { QrScanner } from '../ui/QrScanner';
import { InstalledAppHint } from '../ui/InstalledAppHint';
import { INVITE_TEXT, useQrCode } from '../ui/share';
import { href, navigate, replaceRoute } from '../router';
import { buildInviteLink } from '../config';
import { formatConnectionCode } from '../utils/crypto';
import { DEFAULT_PRESET_ID, SHARE_PRESETS, describeShare } from '../model/fields';
import { contactName, greetingName } from '../model/contact';
import { channelsFor } from '../model/message';

interface ConnectViewProps {
  /** Code und Geheimnis aus einem Einladungslink */
  code?: string;
  secret?: string;
  /** Importierter Eintrag, der in die neue Verbindung übergehen soll */
  forContactId?: string;
  /** Gleich mit der Eingabe eines Codes beginnen, auf Wunsch mit der Kamera */
  start?: 'code' | 'scannen';
}

type Invitation = { code: string; secret?: string };
type Problem = 'own' | 'closed' | 'expired';

const SLOW_AFTER_MS = 12000;

const PROBLEMS: Record<Problem, { title: string; text: string }> = {
  own: {
    title: 'Das ist deine eigene Einladung',
    text: 'Schick den Link der anderen Person, oder lass sie deinen Code scannen.',
  },
  closed: {
    title: 'Diese Einladung gilt nicht mehr',
    text: 'Sie wurde schon benutzt oder zurückgezogen. Jede Einladung gilt nur für eine Person. Bitte um eine neue.',
  },
  expired: { title: 'Diese Einladung ist abgelaufen', text: 'Bitte die andere Person, dir eine neue zu schicken.' },
};

const Hint: React.FC<{ title: string; children: React.ReactNode; actions?: React.ReactNode }> = ({ title, children, actions }) => (
  <div className="note">
    <p className="note-title">{title}</p>
    <p className="small">{children}</p>
    {actions && <div className="actions">{actions}</div>}
  </div>
);

export const ConnectView: React.FC<ConnectViewProps> = ({ code: linkCode, secret: linkSecret, forContactId, start }) => {
  const { appState, serviceStatus, notify } = useAppContext();
  const manager = useManager();
  const forContact = forContactId ? appState.connections[forContactId] : undefined;
  const fromLink = linkCode ? parseInvite(`verbinden/${linkCode}${linkSecret ? `/${linkSecret}` : ''}`) : null;

  const [mode, setMode] = useState<'invite' | 'accept'>(linkCode || start ? 'accept' : 'invite');
  const [step, setStep] = useState<'share' | 'link' | 'done'>('share');
  const [moved, setMoved] = useState(false);
  const [fields, setFields] = useState<string[]>(() => [
    ...SHARE_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)!.fields,
  ]);

  // Annehmen
  const [input, setInput] = useState('');
  const [scanned, setScanned] = useState<Invitation | null>(null);
  const [scanning, setScanning] = useState(start === 'scannen');
  const [scanError, setScanError] = useState('');
  const [lookup, setLookup] = useState<InviteLookup | { status: 'own' } | null>(null);
  const [direct, setDirect] = useState<Extract<AcceptResult, { status: 'direct' }>['reason'] | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  // Einladen
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [sent, setSent] = useState(false);
  const inviteLink = invite ? buildInviteLink(invite.code, invite.secret) : '';
  const qrUrl = useQrCode(inviteLink);

  const [state, setState] = useState<InviteState>('waiting');
  const [stored, setStored] = useState(false);
  const [slow, setSlow] = useState(false);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [wasKnown, setWasKnown] = useState(false);

  const typed = parseInvite(input);
  const current: Invitation | null = fromLink ?? scanned ?? typed;

  const go = (next: 'share' | 'link' | 'done') => {
    setMoved(true);
    setStep(next);
  };

  useEffect(() => {
    if (!manager) return;
    const stop = manager.onLink((event) => {
      if (event.type === 'linked' && event.viaInvite) {
        setLinkedId(event.connectionId);
        setWasKnown(!event.isNew);
        setMoved(true);
        setStep('done');
        if (event.direct) manager.endInvite();
      } else if (event.type === 'refused') {
        setProblem('closed');
        setLinkedId(null);
        setStep('link');
      } else if (event.type === 'invite' || event.type === 'failed') {
        setState(manager.getInviteState());
        setStored(manager.isInviteStored());
      }
    });
    return () => {
      stop();
      // Der kurze Code gilt nur, solange diese Ansicht offen ist; der Link gilt weiter
      manager.endInvite();
    };
  }, [manager]);

  // Wer lädt ein, und gilt die Einladung noch? Das soll man vor dem Verbinden wissen.
  const secret = mode === 'accept' ? current?.secret : undefined;
  useEffect(() => {
    setLookup(null);
    if (!manager || !secret) return;
    let stopped = false;
    void manager.lookupInvite(secret).then((found) => {
      if (!stopped) setLookup(found);
    });
    return () => {
      stopped = true;
    };
  }, [manager, secret]);

  const waitingStep = step === 'link' && state === 'waiting';
  useEffect(() => {
    setSlow(false);
    if (!waitingStep) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [waitingStep]);

  const openInvite = () => {
    if (!manager) return;
    setInvite(manager.startInvite(fields, forContactId));
    setState('waiting');
    setSent(false);
    go('link');
  };

  const accept = async () => {
    if (!manager || !current) return;
    setProblem(null);
    setDirect(null);
    setState('waiting');
    go('link');
    const result = await manager.acceptInvite(current.code, fields, forContactId, current.secret);
    if (result.status === 'direct') setDirect(result.reason);
    else if (result.status !== 'added') setProblem(result.status);
  };

  const onScan = (text: string) => {
    const invitation = parseInvite(text);
    if (invitation) {
      setScanError('');
      setScanning(false);
      setInput('');
      setScanned(invitation);
      return;
    }
    const other = parseAppLink(text);
    if (other) navigate(...other);
    else setScanError('Das ist kein Code aus dem P2P Adressbuch. Halte die Kamera auf den Code der anderen Person.');
  };

  const onType = (text: string) => {
    setScanned(null);
    const other = parseAppLink(text);
    if (other) navigate(...other);
    else setInput(text);
  };

  const otherCode = () => {
    manager?.endInvite();
    if (fromLink || start) replaceRoute('verbinden', 'code');
    setScanned(null);
    setInput('');
    setProblem(null);
    go('share');
  };

  const markSent = () => {
    manager?.markInviteShared();
    setSent(true);
  };

  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'P2P Adressbuch', text: INVITE_TEXT, url: inviteLink });
        markSent();
        return;
      }
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return;
    }
    await copy();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      markSent();
      notify('Link kopiert. Schick ihn der anderen Person.');
    } catch {
      notify('Der Link konnte nicht kopiert werden. Lies stattdessen den Code vor.');
    }
  };

  const linked = linkedId ? appState.connections[linkedId] : undefined;
  const back = forContact
    ? { href: href('kontakt', forContactId!), label: contactName(forContact) }
    : { href: href(), label: 'Kontakte' };

  // ---------- Schritt 3: fertig ----------
  if (step === 'done' && linkedId) {
    const name = linked ? contactName(linked) : 'deinem Kontakt';
    const online = isOnline(linkedId);
    return (
      <Page key="done" focusTitle title={wasKnown ? 'Ihr seid bereits verbunden' : 'Verbunden'} back={back}>
        <p className="step">Schritt 3 von 3</p>
        <div className="stack">
          <p className="connected-mark">
            <Icon name="check" size={32} />
          </p>
          <p>
            Du bist jetzt mit <strong>{name}</strong> verbunden. Ändert einer von euch seine Karte,
            steht es beim anderen automatisch richtig.
          </p>
          {!online && !linked?.lastSyncAt && (
            <p className="note small" data-testid="linked-later">
              {isMailboxEnabled()
                ? `Mehr musst du nicht tun. Die Angaben von ${name} erscheinen, sobald ${name} die App das nächste Mal öffnet.`
                : `Die Angaben kommen an, sobald ihr beide gleichzeitig die App offen habt, denn dein Postfach ist ausgeschaltet.`}
            </p>
          )}
          {linked && (
            <p className="muted">
              {name} sieht von dir: {describeShare(linked.allowedFields)}. Das kannst du jederzeit ändern.
            </p>
          )}
          <div className="actions">
            <a className="btn btn-primary" href={href('kontakt', linkedId)}>
              Kontakt ansehen
            </a>
            <a className="btn" href={href()}>
              Fertig
            </a>
          </div>
        </div>
      </Page>
    );
  }

  const retry = (
    <button
      type="button"
      className="btn"
      onClick={() => {
        setSlow(false);
        manager?.retryInvite();
      }}
    >
      Noch einmal versuchen
    </button>
  );
  const another = (
    <button type="button" className="btn" onClick={otherCode}>
      Anderen Code eingeben
    </button>
  );

  /** Woran es gerade liegt, in einem Satz mit dem nächsten Schritt */
  const renderStatus = () => {
    if (problem || state === 'refused') {
      const { title, text } = PROBLEMS[problem ?? 'closed'];
      return (
        <Hint title={title} actions={another}>
          {text}
        </Hint>
      );
    }
    if (state === 'incompatible') {
      return (
        <Hint title="Eine eurer Apps ist zu alt">
          Eure Geräte haben sich gefunden, aber die Versionen passen nicht zusammen. Schließt beide die App ganz, öffnet
          sie neu und verbindet euch dann noch einmal.
        </Hint>
      );
    }
    if (serviceStatus !== 'online') {
      return serviceStatus === 'connecting' && !slow ? (
        <p className="muted">Einen Moment …</p>
      ) : (
        <Hint title={navigator.onLine === false ? 'Keine Internetverbindung' : 'Der Dienst antwortet gerade nicht'}>
          Zum Verbinden brauchen beide Geräte Internet. Sobald es wieder geht, läuft es von selbst weiter.
        </Hint>
      );
    }
    if (state === 'blocked') {
      return (
        <Hint title="Eure Geräte finden keinen direkten Weg" actions={retry}>
          {mode === 'invite'
            ? stored
              ? 'Ihr habt euch gefunden, aber eines eurer Netze lässt keine direkte Verbindung zu. Schick stattdessen den Link oder lass den QR-Code scannen: Damit klappt es auch so.'
              : 'Ihr habt euch gefunden, aber eines eurer Netze lässt keine direkte Verbindung zu. Geht beide ins selbe WLAN. Die App versucht es von selbst weiter.'
            : 'Ihr habt euch gefunden, aber eines eurer Netze lässt keine direkte Verbindung zu. Geht beide ins selbe WLAN, oder lass dir statt des Codes den Einladungslink schicken: Damit klappt es auch so.'}
        </Hint>
      );
    }
    if (state === 'connecting') return <p className="strong">Gefunden. Eure Geräte verbinden sich …</p>;
    if (mode === 'invite') return <p className="muted">Warte auf die andere Person …</p>;
    if (!slow) return <p className="muted">Einen Moment …</p>;
    return (
      <Hint
        title="Hier wartet gerade niemand"
        actions={
          <>
            {retry}
            {another}
          </>
        }
      >
        {direct === 'code'
          ? 'Stimmt der Code? Er gilt nur, solange die andere Person die Seite mit dem Code offen hat. Einfacher geht es mit dem Einladungslink, der gilt auch danach.'
          : direct === 'off'
            ? 'Dein Postfach ist ausgeschaltet. Deshalb müsst ihr beide gleichzeitig die App offen haben. Einschalten kannst du es unter „Mehr“.'
            : 'Bitte die andere Person, ihre App zu öffnen. Lass diese Seite so lange offen.'}
      </Hint>
    );
  };

  // ---------- Schritt 2: Code zeigen / verbinden ----------
  if (step === 'link') {
    const greeting = forContact ? greetingName(forContact.remoteCard) : '';
    const channels = forContact
      ? channelsFor(forContact.remoteCard, `${greeting ? `Hallo ${greeting}, v` : 'V'}erbinde dich mit mir im P2P Adressbuch: ${inviteLink}`, 'P2P Adressbuch')
      : [];
    return (
      <Page key="link" focusTitle title={mode === 'invite' ? 'Code zeigen' : 'Verbindung wird hergestellt'} back={back}>
        <p className="step">Schritt 2 von 3</p>

        {mode === 'invite' && invite && (
          <div className="stack">
            <p>
              Lass die andere Person diesen Code mit der Handykamera scannen, oder schick ihr den Link. Beides gilt für
              eine Person.
            </p>
            {qrUrl && (
              <p>
                <img className="qr" src={qrUrl} alt="QR-Code mit dem Einladungslink" width={260} height={260} />
              </p>
            )}
            {channels.length > 0 && (
              <div className="actions actions-grid">
                {channels.map((channel) => (
                  <a
                    className="btn"
                    key={channel.id}
                    href={channel.href}
                    onClick={markSent}
                    {...(channel.id === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  >
                    Per {channel.label} schicken
                  </a>
                ))}
              </div>
            )}
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={() => void share()}>
                Link teilen
              </button>
              <button type="button" className="btn" onClick={() => void copy()}>
                Link kopieren
              </button>
            </div>
            {sent && (
              <div className="note note-good" role="status" data-testid="invite-sent">
                <p className="note-title">Deine Einladung steht bereit</p>
                <p className="small">
                  {stored
                    ? 'Du kannst die App jetzt schließen. Der Link gilt sieben Tage. Sobald die andere Person annimmt, erscheint sie bei deinen Kontakten.'
                    : isMailboxEnabled()
                      ? 'Die Einladung wird noch hinterlegt. Lass die App kurz offen.'
                      : 'Dein Postfach ist ausgeschaltet. Deshalb müsst ihr beide gleichzeitig die App offen haben, wenn die andere Person den Link öffnet.'}
                </p>
              </div>
            )}
            <p className="center">
              <span className="small muted">Oder am Telefon vorlesen, solange diese Seite offen ist</span>
              <br />
              <span className="code" data-testid="invite-code">
                {formatConnectionCode(invite.code)}
              </span>
            </p>
            <input type="hidden" value={inviteLink} data-testid="invite-link" readOnly />
          </div>
        )}

        <div className="section" aria-live="polite" data-testid="connect-status">
          {renderStatus()}
        </div>
      </Page>
    );
  }

  // ---------- Schritt 1: Code eingeben, Freigabe wählen ----------
  const inviter = lookup?.status === 'open' ? lookup.name : '';
  const early: Problem | null =
    lookup?.status === 'closed' || lookup?.status === 'expired' || lookup?.status === 'own' ? lookup.status : null;
  const letters = input.replace(/[\s-]/g, '');
  const inputHint =
    !input || typed
      ? ''
      : /^[A-Za-z0-9]*$/.test(letters) && letters.length <= 8
        ? /[oi01]/i.test(letters)
          ? 'Codes enthalten kein O, I, 0 oder 1. Bitte noch einmal vergleichen.'
          : letters.length < 8
            ? `Noch ${8 - letters.length} Zeichen`
            : ''
        : 'Das ist weder ein Code noch ein Einladungslink aus dem P2P Adressbuch.';

  const picker = (
    <>
      <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} />
      <p className="small muted" style={{ marginTop: 'var(--s-3)' }}>
        Du kannst das später jederzeit ändern oder widerrufen.
      </p>
    </>
  );

  return (
    <Page
      key="share"
      focusTitle={moved}
      title={forContact ? `${contactName(forContact)} einladen` : inviter ? `${inviter} lädt dich ein` : 'Kontakt verbinden'}
      back={back}
    >
      {linkCode && <InstalledAppHint />}
      {!linkCode && !forContact && (
        <div className="segmented" role="radiogroup" aria-label="Wer lädt ein?">
          <label>
            <input type="radio" name="mode" checked={mode === 'invite'} onChange={() => setMode('invite')} />
            Ich lade ein
          </label>
          <label>
            <input type="radio" name="mode" checked={mode === 'accept'} onChange={() => setMode('accept')} />
            Ich habe einen Code
          </label>
        </div>
      )}

      {early || (linkCode && !fromLink) ? (
        <div className="section" role="status">
          <Hint
            title={early ? PROBLEMS[early].title : 'Dieser Link ist unvollständig'}
            actions={<button type="button" className="btn" onClick={otherCode}>Anderen Code eingeben</button>}
          >
            {early ? PROBLEMS[early].text : 'Kopiere ihn noch einmal ganz, oder bitte um eine neue Einladung.'}
          </Hint>
        </div>
      ) : (
        <>
          {mode === 'accept' && !linkCode && (
            <div className="section stack">
              <p className="step">Schritt 1 von 3</p>
              {scanned ? (
                <p className="note note-good" role="status">
                  <strong>Einladung erkannt.</strong>
                  {inviter && ` Sie kommt von ${inviter}.`}
                </p>
              ) : scanning ? (
                <>
                  <QrScanner onResult={onScan} />
                  {scanError && (
                    <p className="error" role="alert">
                      {scanError}
                    </p>
                  )}
                  <button type="button" className="btn btn-block" onClick={() => setScanning(false)}>
                    Scannen beenden
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary btn-block" onClick={() => setScanning(true)}>
                  <Icon name="qr" />
                  Code mit der Kamera scannen
                </button>
              )}
              {!scanned && (
                <div className="field">
                  <label className="field-label" htmlFor="code">
                    Oder Code eintippen
                  </label>
                  <input
                    className="input"
                    id="code"
                    inputMode="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="ABCD-EFGH oder Link einfügen"
                    aria-describedby="code-hint"
                    value={input}
                    onChange={(event) => onType(event.target.value)}
                  />
                  <p className="small muted" id="code-hint" aria-live="polite">
                    {inputHint}
                    {typed && inviter && `Die Einladung kommt von ${inviter}.`}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="section">
            {(mode === 'invite' || linkCode) && <p className="step">Schritt 1 von 3</p>}
            {mode === 'accept' && !linkCode ? (
              <details className="group">
                <summary>
                  Was die andere Person sieht
                  <span className="group-count">{describeShare(fields)}</span>
                </summary>
                <div className="group-body">{picker}</div>
              </details>
            ) : (
              <>
                <h3 className="page-title" style={{ fontSize: 'var(--text-l)', marginBottom: 'var(--s-3)' }}>
                  Was darf {inviter || 'die andere Person'} von dir sehen?
                </h3>
                {picker}
              </>
            )}
          </div>

          <div className="form-bar">
            {mode === 'invite' ? (
              <button type="button" className="btn btn-primary" onClick={openInvite} disabled={!manager}>
                Weiter: Code zeigen
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void accept()} disabled={!manager || !current}>
                Verbinden
              </button>
            )}
            {linkCode && (
              <button type="button" className="btn btn-quiet" onClick={() => replaceRoute()}>
                Nicht verbinden
              </button>
            )}
          </div>
        </>
      )}
    </Page>
  );
};
