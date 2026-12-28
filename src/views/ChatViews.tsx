/**
 * Chat: die Übersicht aller Gespräche und ein einzelnes Gespräch.
 * Wie Nachrichten von Gerät zu Gerät kommen, steht in chat/chat.ts.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { MAX_TEXT } from '../chat/chat';
import { safetyNumber } from '../chat/safety';
import { isBigEmoji, shortTime, splitLinks, timeLabel, toBubbles } from '../chat/text';
import { useChat } from '../chat/useChat';
import { contactName, toneOf } from '../model/contact';
import { getP2PManager } from '../p2p/p2p-manager';
import { href } from '../router';
import { getReach, isOnline } from '../store/presence';
import { ConfirmDialog } from '../ui/Dialog';
import { Icon, type IconName } from '../ui/Icon';
import { Avatar, Page, Section } from '../ui/Page';

const PROMISES: Array<{ icon: IconName; title: string; text: string }> = [
  {
    icon: 'swap',
    title: 'Direkt von Gerät zu Gerät',
    text: 'Eure Nachrichten laufen nicht über unseren Server, auch nicht verschlüsselt.',
  },
  {
    icon: 'lock',
    title: 'Nur eure zwei Geräte können sie lesen',
    text: 'Für jede Verbindung handeln sie einen neuen Schlüssel aus. Er verlässt die beiden Geräte nie.',
  },
  {
    icon: 'eraser',
    title: 'Keine Kopie anderswo',
    text: 'Der Chat steht nur auf diesen zwei Geräten, nicht in deiner Sicherung und nicht bei deinen Vertrauten.',
  },
];

/** Zwei Geräte, eine Leitung, ein Schloss */
const DuoArt: React.FC = () => (
  <svg className="duo" viewBox="0 0 240 104" aria-hidden="true" focusable="false">
    <path className="duo-line" d="M70 52h100" />
    <rect className="duo-phone duo-a" x="22" y="8" width="48" height="88" rx="11" />
    <rect className="duo-phone duo-b" x="170" y="8" width="48" height="88" rx="11" />
    <rect className="duo-a-ink" x="31" y="26" width="22" height="9" rx="4.500" />
    <rect className="duo-a-ink" x="37" y="41" width="25" height="9" rx="4.500" />
    <rect className="duo-b-ink" x="179" y="26" width="25" height="9" rx="4.500" />
    <rect className="duo-b-ink" x="187" y="41" width="22" height="9" rx="4.500" />
    <circle className="duo-dot" r="4" cx="78" cy="52" />
    <circle className="duo-lock" cx="120" cy="52" r="21" />
    <path className="duo-lock-line" d="M112 51h16v11h-16zM115 51v-4.500a5 5 0 0 1 10 0V51" />
  </svg>
);

const Promises: React.FC = () => (
  <ul className="promises">
    {PROMISES.map((promise) => (
      <li key={promise.title}>
        <span className="tile" aria-hidden="true">
          <Icon name={promise.icon} />
        </span>
        <span>
          <span className="strong">{promise.title}</span>
          <span className="small muted">{promise.text}</span>
        </span>
      </li>
    ))}
  </ul>
);

// --- Übersicht ---

export const ChatsView: React.FC = () => {
  const { appState } = useAppContext();
  const chat = useChat();
  const linked = Object.values(appState.connections).filter((connection) => connection.kind !== 'local');
  const threads = chat.overview().filter(({ peer }) => appState.connections[peer]);
  const started = new Set(threads.map(({ peer }) => peer));
  const others = linked
    .filter(({ id }) => !started.has(id))
    .sort(
      (a, b) =>
        Number(isOnline(b.id)) - Number(isOnline(a.id)) || contactName(a).localeCompare(contactName(b), 'de')
    );

  return (
    <Page title="Chat" lead="Unter vier Augen: Was ihr schreibt, geht direkt von deinem Gerät zu dem anderen und steht sonst nirgends.">
      {threads.length > 0 && (
        <ul className="list" data-testid="chats">
          {threads.map(({ peer, last, unread }) => {
            const connection = appState.connections[peer];
            const name = contactName(connection);
            return (
              <li key={peer}>
                <a className="row" href={href('chat', peer)}>
                  <Avatar name={name} photo={connection.remoteCard?.photo} />
                  <span className="row-main">
                    <span className="row-title">{name}</span>
                    <span className={`row-sub chat-preview${unread ? ' strong' : ''}`}>
                      {chat.isTyping(peer) ? 'schreibt gerade …' : `${last.mine ? 'Du: ' : ''}${last.text}`}
                    </span>
                  </span>
                  <span className="chat-side">
                    <span className="small muted">{shortTime(last.order)}</span>
                    {unread > 0 && (
                      <span className="badge badge-accent">
                        {unread}
                        <span className="visually-hidden"> {unread === 1 ? 'neue Nachricht' : 'neue Nachrichten'}</span>
                      </span>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {threads.length === 0 && (
        <div className="chat-intro">
          <DuoArt />
          <Promises />
        </div>
      )}

      {linked.length === 0 ? (
        <div className="actions actions-center section">
          <a className="btn btn-primary" href={href('verbinden')}>
            Ersten Kontakt verbinden
          </a>
        </div>
      ) : (
        others.length > 0 && (
          <Section title={threads.length > 0 ? 'Neues Gespräch' : 'Wem möchtest du schreiben?'}>
            <ul className="list">
              {others.map((connection) => {
                const name = contactName(connection);
                const online = isOnline(connection.id);
                return (
                  <li key={connection.id}>
                    <a className="row" href={href('chat', connection.id)}>
                      <Avatar name={name} photo={connection.remoteCard?.photo} />
                      <span className="row-main">
                        <span className="row-title">{name}</span>
                      </span>
                      <span className={`state state-${online ? 'current' : 'waiting'}`}>
                        <span className="state-label">{online ? 'Gerade da' : 'Nicht da'}</span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </Section>
        )
      )}
      {linked.length > 0 && Object.keys(appState.connections).length > linked.length && (
        <p className="small muted section">
          Jemand fehlt? Chatten könnt ihr, sobald eure Geräte verbunden sind.{' '}
          <a href={href('verbinden')}>Kontakt für den Chat verbinden</a>
        </p>
      )}
    </Page>
  );
};

// --- Ein Gespräch ---

const STARTERS = ['Hallo 👋', 'Bist du gut angekommen?', 'Hast du kurz Zeit?'];

/** Wie lange auf das Lebenszeichen des Chats gewartet wird, bevor die App des anderen als älter gilt */
const ABLE_WAIT_MS = 4000;

const MessageText: React.FC<{ text: string }> = ({ text }) => (
  <>
    {splitLinks(text).map((part, index) =>
      part.href ? (
        <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
          {part.text}
        </a>
      ) : (
        part.text
      )
    )}
  </>
);

export const ChatView: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const { appState, serviceStatus, notify } = useAppContext();
  const chat = useChat();
  const connection = appState.connections[connectionId];
  const messages = chat.messages(connectionId);
  const typing = chat.isTyping(connectionId);
  const online = isOnline(connectionId);
  const able = chat.canReach(connectionId);

  const [text, setText] = useState('');
  const [older, setOlder] = useState(false);
  const [below, setBelow] = useState(false);
  const [showSafety, setShowSafety] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atEnd = useRef(true);

  // Gelesen ist, was wirklich auf dem Bildschirm stand
  useEffect(() => {
    const update = () => {
      const visible = document.visibilityState === 'visible';
      void chat.setViewing(visible ? connectionId : null).catch(() => undefined);
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      void chat.setViewing(null);
    };
  }, [chat, connectionId]);

  useEffect(() => {
    setOlder(false);
    if (!online || able) return;
    const timer = window.setTimeout(() => setOlder(true), ABLE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [online, able]);

  // Die Tastatur auf dem Handy verkleinert den sichtbaren Bereich
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty('--visible-h', `${Math.round(viewport.height)}px`);
      const box = boxRef.current;
      if (box?.querySelector('.bubbles') && atEnd.current) box.scrollTop = box.scrollHeight;
    };
    update();
    viewport.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      root.style.removeProperty('--visible-h');
    };
  }, []);

  // Neue Nachrichten zeigen, ohne jemanden wegzureißen, der weiter oben liest
  const lastKey = messages[messages.length - 1]?.key;
  const lastMine = messages[messages.length - 1]?.mine;
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !lastKey) return;
    if (atEnd.current || lastMine) {
      box.scrollTop = box.scrollHeight;
      setBelow(false);
    } else {
      setBelow(true);
    }
  }, [lastKey, lastMine]);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box && typing && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [typing]);

  // Das Eingabefeld wächst mit
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight + 2}px`;
  }, [text]);

  if (!connection || connection.kind === 'local') {
    return (
      <Page title="Chat" back={{ href: href('chat'), label: 'Chat' }}>
        <p>Chatten kannst du nur mit verbundenen Kontakten.</p>
      </Page>
    );
  }

  const name = contactName(connection);
  const reach = getReach(connectionId);
  const service = serviceStatus === 'online';
  const waiting = messages.filter((message) => message.mine && !message.delivered).length;
  const status = typing
    ? 'schreibt gerade …'
    : able
      ? 'Direkt verbunden'
      : online && older
        ? 'Hat noch eine ältere App'
        : online
          ? 'Verbindung wird aufgebaut …'
          : connection.incompatible
            ? 'App-Version passt nicht'
            : !service
              ? 'Du bist gerade nicht verbunden'
              : reach === 'blocked'
                ? 'Kein direkter Weg'
                : reach === 'connecting'
                  ? 'Verbindung wird aufgebaut …'
                  : 'Gerade nicht da';

  const onScroll = () => {
    const box = boxRef.current;
    if (!box) return;
    atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    if (atEnd.current) setBelow(false);
  };

  const submit = async () => {
    const draft = text;
    if (!draft.trim()) return;
    setText('');
    inputRef.current?.focus();
    try {
      if (await chat.send(connectionId, draft)) return;
      notify(`Die Nachricht ist zu lang. Es passen ${MAX_TEXT.toLocaleString('de-DE')} Zeichen hinein.`);
    } catch (error) {
      console.error('Nachricht ließ sich nicht speichern', error);
      notify('Die Nachricht ließ sich auf diesem Gerät nicht speichern. Ist der Speicher voll?');
    }
    setText((current) => current || draft);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // Am Rechner sendet die Eingabetaste. Auf dem Handy macht sie eine neue Zeile.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!window.matchMedia('(pointer: fine)').matches) return;
    event.preventDefault();
    void submit();
  };

  const clear = async () => {
    setConfirmClear(false);
    await chat.clear(connectionId);
    notify('Chat auf diesem Gerät gelöscht.');
  };

  return (
    <div className={`chat tone-${toneOf(name)}`}>
      <header className="chat-head">
        <a className="btn btn-icon btn-quiet" href={href('chat')} aria-label="Zurück zu allen Chats">
          <Icon name="back" />
        </a>
        <a className="chat-who" href={href('kontakt', connectionId)}>
          <Avatar name={name} photo={connection.remoteCard?.photo} />
          <span className="row-main">
            <h2 className="chat-name">{name}</h2>
            <span className={`state state-${able ? 'current' : 'waiting'}`} data-testid="chat-state">
              {status}
            </span>
          </span>
        </a>
        <button type="button" className="chat-shield" onClick={() => setShowSafety(true)}>
          <Icon name="lock" size={18} />
          <span className="chat-shield-text">Besonders sicher</span>
          <span className="visually-hidden">: So ist dieser Chat geschützt</span>
        </button>
      </header>

      <div className="chat-box" ref={boxRef} onScroll={onScroll} tabIndex={0} role="group" aria-label={`Chat mit ${name}`}>
        {messages.length === 0 ? (
          <div className="chat-intro chat-intro-empty">
            <DuoArt />
            <h3 className="chat-intro-title">Nur du und {name}</h3>
            <Promises />
          </div>
        ) : (
          <ol className="bubbles" role="log" aria-label="Nachrichten">
            {toBubbles(messages).map(({ message, day, first, last }) => (
              <li key={message.key} className={`bubble-row ${message.mine ? 'is-mine' : 'is-other'}${first ? ' is-first' : ''}`}>
                {day && <span className="chat-day">{day}</span>}
                <span
                  className={`bubble${last ? ' is-last' : ''}${isBigEmoji(message.text) ? ' is-emoji' : ''}${
                    message.mine && !message.delivered ? ' is-waiting' : ''
                  }`}
                  data-testid="bubble"
                >
                  <span className="visually-hidden">{message.mine ? 'Du: ' : `${name}: `}</span>
                  <MessageText text={message.text} />
                </span>
                {last && (
                  <span className="bubble-meta">
                    {timeLabel(message)}
                    {message.mine && (message.delivered ? ' · Angekommen' : ' · Wartet auf deinem Gerät')}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
        {typing && (
          <div className="typing" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>

      {below && (
        <button
          type="button"
          className="chat-below"
          onClick={() => boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight, behavior: 'smooth' })}
        >
          Neue Nachricht ↓
        </button>
      )}

      {!able && !(online && !older) && (messages.length === 0 || waiting > 0) && (
        <p className="chat-hint" data-testid="chat-hint">
          {online
            ? `Bei ${name} läuft noch eine App-Version ohne Chat. Sobald sie aktualisiert ist, kommt deine Nachricht an.`
            : connection.incompatible
              ? 'Eine eurer Apps ist zu alt. Öffnet sie beide neu, dann kommt deine Nachricht an.'
              : service && reach === 'blocked'
                ? `${name} hat die App offen, aber eines eurer Netze lässt keine direkte Verbindung zu. Im selben WLAN oder in einem anderen Netz kommt deine Nachricht an.`
                : `Schreib ruhig schon los. Deine Nachricht wartet auf deinem Gerät und kommt an, sobald ihr beide die App offen habt.`}
        </p>
      )}

      {messages.length === 0 && !text && (
        <div className="chips chat-starters">
          {STARTERS.map((starter) => (
            <button
              type="button"
              className="chip"
              key={starter}
              onClick={() => {
                setText(starter);
                inputRef.current?.focus();
              }}
            >
              {starter}
            </button>
          ))}
        </div>
      )}

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="visually-hidden" htmlFor="chat-text">
          Nachricht an {name}
        </label>
        <textarea
          className="input"
          id="chat-text"
          ref={inputRef}
          rows={1}
          maxLength={MAX_TEXT}
          placeholder="Nachricht"
          value={text}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value.trim()) chat.sendTyping(connectionId);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="btn btn-primary composer-send" disabled={!text.trim()} aria-label="Senden">
          <Icon name="send" />
        </button>
      </form>

      <SafetyDialog
        open={showSafety}
        name={name}
        remoteKey={connection.peerPubKey}
        canClear={messages.length > 0}
        onClose={() => setShowSafety(false)}
        onClear={() => {
          setShowSafety(false);
          setConfirmClear(true);
        }}
      />
      <ConfirmDialog
        open={confirmClear}
        title={`Chat mit ${name} löschen?`}
        confirmLabel="Chat löschen"
        danger
        onConfirm={() => void clear()}
        onCancel={() => setConfirmClear(false)}
      >
        <p>Der ganze Verlauf verschwindet von diesem Gerät. Das lässt sich nicht rückgängig machen.</p>
        {waiting > 0 && <p>Nachrichten, die noch warten, werden nicht mehr zugestellt.</p>}
        <p>Auf dem Gerät von {name} bleibt der Chat stehen.</p>
      </ConfirmDialog>
    </div>
  );
};

const SafetyDialog: React.FC<{
  open: boolean;
  name: string;
  remoteKey: string;
  canClear: boolean;
  onClose: () => void;
  onClear: () => void;
}> = ({ open, name, remoteKey, canClear, onClose, onClear }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const [number, setNumber] = useState<string[]>([]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let current = true;
    const own = getP2PManager()?.getLocalPubKey();
    if (own) {
      void safetyNumber(own, remoteKey).then(
        (value) => current && setNumber(value),
        () => current && setNumber([])
      );
    }
    return () => {
      current = false;
    };
  }, [open, remoteKey]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="safety-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 className="dialog-title" id="safety-title">
        So sicher ist dieser Chat
      </h2>
      <Promises />
      {number.length > 0 && (
        <div className="safety">
          <p className="strong">Eure Sicherheitszahl</p>
          <p className="safety-number" data-testid="safety-number">
            {number.map((group) => (
              <span key={group}>{group}</span>
            ))}
          </p>
          <p className="small muted">
            Ganz sicher gehen? Vergleicht die Zahl, wenn ihr euch seht oder telefoniert. {name} findet sie an derselben
            Stelle. Ist sie gleich, sitzt niemand dazwischen.
          </p>
        </div>
      )}
      <p className="small muted">
        Dafür müsst ihr beide die App offen haben. Wer eins der entsperrten Geräte in der Hand hält, kann den Chat dort
        lesen.
      </p>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          Alles klar
        </button>
        {canClear && (
          <button type="button" className="btn btn-danger" onClick={onClear}>
            Chat löschen
          </button>
        )}
      </div>
    </dialog>
  );
};
