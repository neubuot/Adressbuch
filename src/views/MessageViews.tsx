/**
 * Nachrichten mit fertigem Text.
 *
 * - GreetView: zum Geburtstag gratulieren.
 * - TellView: Bescheid sagen, wenn sich die eigene Karte geändert hat. Das
 *   betrifft nur Menschen ohne Verbindung, alle anderen haben es schon.
 */

import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { Page, Avatar } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { buildCardLink } from '../config';
import { href } from '../router';
import { contactName, contactSortKey, daysUntilBirthday, greetingName } from '../model/contact';
import { TELL_REASON_KEY, birthdayMessage, channelsFor, type Channel } from '../model/message';
import { describeShare } from '../model/fields';
import { ensureShowLink, findShowLink, tokenOf } from '../pub/auto-link';
import { waitForPubSync } from '../pub/pub-sync';

const ChannelButtons: React.FC<{ channels: Channel[]; primary?: boolean; onUse?: () => void }> = ({
  channels,
  primary,
  onUse,
}) => (
  <div className="actions actions-s">
    {channels.map((channel, index) => (
      <a
        key={channel.id}
        className={`btn btn-s${primary && index === 0 ? ' btn-primary' : ''}`}
        href={channel.href}
        onClick={onUse}
        {...(channel.id === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        <Icon name={channel.id === 'mail' ? 'mail' : 'message'} size={18} />
        {channel.label}
      </a>
    ))}
  </div>
);

export const GreetView: React.FC<{ connectionId: string }> = ({ connectionId }) => {
  const { appState } = useAppContext();
  const connection = appState.connections[connectionId];
  const card = connection?.remoteCard;
  const [text, setText] = useState(() =>
    birthdayMessage(greetingName(card, connection?.label), daysUntilBirthday(card?.birthday ?? '')?.turns)
  );

  if (!connection) {
    return (
      <Page title="Gratulieren" back={{ href: href('aktuelles'), label: 'Aktuelles' }}>
        <p>Diesen Kontakt gibt es nicht (mehr).</p>
      </Page>
    );
  }
  const channels = channelsFor(card, text, 'Alles Gute zum Geburtstag');

  return (
    <Page title={`${contactName(connection)} gratulieren`} back={{ href: href('aktuelles'), label: 'Aktuelles' }}>
      <div className="stack">
        <div className="field">
          <label className="field-label" htmlFor="greeting">
            Deine Nachricht
          </label>
          <textarea className="input" id="greeting" value={text} onChange={(event) => setText(event.target.value)} />
          <span className="field-hint">Du schickst sie im nächsten Schritt selbst ab.</span>
        </div>
        {channels.length > 0 ? (
          <ChannelButtons channels={channels} primary />
        ) : (
          <p className="muted">Zu diesem Kontakt gibt es weder Handynummer noch E-Mail-Adresse.</p>
        )}
      </div>
    </Page>
  );
};

const TOLD_KEY = 'adressbuch.bescheid';

function readTold(): string[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(TOLD_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function readReason(): string {
  try {
    return sessionStorage.getItem(TELL_REASON_KEY) ?? '';
  } catch {
    return '';
  }
}

export const TellView: React.FC = () => {
  const { appState } = useAppContext();
  const [url, setUrl] = useState('');
  const [told, setTold] = useState<string[]>(readTold);
  const [text, setText] = useState(() => {
    const reason = readReason();
    return reason
      ? `ich habe ${reason}. Hier ist meine Kontaktkarte, sie zeigt immer den aktuellen Stand:`
      : 'hier ist meine Kontaktkarte, sie zeigt immer den aktuellen Stand:';
  });
  const link = findShowLink(appState.links);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await tokenOf(await ensureShowLink());
      if (!cancelled) setUrl(buildCardLink(`${token.secret}.${token.tag}`));
      await (await waitForPubSync())?.sync();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const people = useMemo(
    () =>
      Object.values(appState.connections)
        .filter((connection) => connection.kind === 'local' && channelsFor(connection.remoteCard).length > 0)
        .sort((a, b) => contactSortKey(a).localeCompare(contactSortKey(b), 'de')),
    [appState.connections]
  );

  const markTold = (id: string) => {
    const next = [...new Set([...told, id])];
    setTold(next);
    try {
      sessionStorage.setItem(TOLD_KEY, JSON.stringify(next));
    } catch {
      // Ohne Speicher fehlt nur der Haken nach dem Neuladen
    }
  };

  return (
    <Page
      title="Bescheid sagen"
      back={{ href: href('karte'), label: 'Meine Karte' }}
      lead="Verbundene Kontakte haben deine Änderung schon. Allen anderen kannst du hier mit zwei Tipps schreiben."
    >
      <div className="field">
        <label className="field-label" htmlFor="tell-text">
          Nachricht
        </label>
        <textarea className="input" id="tell-text" value={text} onChange={(event) => setText(event.target.value)} />
        <span className="field-hint">
          Davor steht „Hallo“ mit dem Vornamen, danach der Link zu deiner Karte.
          {link ? ` Er zeigt: ${describeShare(link.fields)}.` : ''} <a href={href('zeigen')}>Ansehen und ändern</a>
        </span>
      </div>

      {people.length === 0 ? (
        <p className="empty">Alle deine Kontakte sind verbunden oder haben weder Handynummer noch E-Mail-Adresse.</p>
      ) : (
        <ul className="list section">
          {people.map((connection) => {
            const name = contactName(connection);
            const first = greetingName(connection.remoteCard, connection.label);
            const message = `Hallo${first ? ` ${first}` : ''}, ${text.trim()} ${url}`;
            return (
              <li className="row row-top" key={connection.id} data-testid="tell">
                <Avatar name={name} photo={connection.remoteCard?.photo} />
                <span className="row-main">
                  <span className="row-title">
                    {name}
                    {told.includes(connection.id) && <span className="muted small"> · geöffnet</span>}
                  </span>
                  {url && (
                    <ChannelButtons
                      channels={channelsFor(connection.remoteCard, message, 'Meine Kontaktdaten')}
                      onUse={() => markTold(connection.id)}
                    />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
};
