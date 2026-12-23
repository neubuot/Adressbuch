/**
 * Karten, die auf den eigenen Link hin zurückkamen. Den Link kann jeder haben,
 * deshalb landet nichts davon ungefragt in den Kontakten.
 */

import { useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { getPubSync } from '../pub/pub-sync';
import { contactHint, contactName, displayNameOfCard, formatDateTime } from '../model/contact';
import { MATCH_REASON_TEXT, planImport } from '../model/dedupe';
import { navigateLater } from '../router';
import { REPLY_SOURCE_ID, type ReceivedCard } from '../types';
import { Avatar } from './Page';

const ReceivedItem: React.FC<{ entry: ReceivedCard }> = ({ entry }) => {
  const { appState, notify } = useAppContext();
  const [busy, setBusy] = useState(false);
  const name = displayNameOfCard(entry.card) || contactHint(entry.card) || 'Unbekannt';
  const details = [entry.card.phoneMobile, entry.card.emailPrivate, entry.card.organization, entry.card.city]
    .filter((value) => value && value !== name)
    .join(' · ');

  const match = useMemo(() => {
    const [item] = planImport(appState.connections, REPLY_SOURCE_ID, [{ card: entry.card }]);
    const contact = item?.targetId ? appState.connections[item.targetId] : undefined;
    return contact ? { id: contact.id, name: contactName(contact), reason: item.reason } : null;
  }, [appState.connections, entry.card]);

  const accept = async (targetId?: string) => {
    setBusy(true);
    const go = navigateLater();
    const id = await getPubSync()?.acceptReceived(entry.id, targetId);
    setBusy(false);
    if (!id) {
      notify('Das hat nicht geklappt. Bitte versuche es noch einmal.');
      return;
    }
    notify(`${name} steht jetzt in deinen Kontakten.`);
    go('kontakt', id);
  };

  const drop = async () => {
    await store.dropReceived(entry.id);
    notify(`Karte von ${name} verworfen.`);
  };

  return (
    <li className="row row-top" data-testid="received">
      <Avatar name={name} photo={entry.card.photo} />
      <span className="row-main">
        <span className="row-title">{name}</span>
        {details && <span className="row-sub">{details}</span>}
        <span className="row-sub">
          Zurückgeschickt am {formatDateTime(new Date(entry.at).toISOString())}
          {entry.link ? ' · bleibt von selbst aktuell' : ''}
        </span>
        {match && (
          <span className="row-sub">
            Passt zu {match.name}
            {match.reason ? ` (${MATCH_REASON_TEXT[match.reason]})` : ''}
          </span>
        )}
        <span className="actions actions-s">
          {match && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void accept(match.id)}>
              Zu {match.name} hinzufügen
            </button>
          )}
          <button
            type="button"
            className={match ? 'btn' : 'btn btn-primary'}
            disabled={busy}
            onClick={() => void accept()}
          >
            {match ? 'Als neuen Kontakt' : 'Übernehmen'}
          </button>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void drop()}>
            Verwerfen
          </button>
        </span>
      </span>
    </li>
  );
};

export const ReceivedCards: React.FC = () => {
  const { appState } = useAppContext();
  const entries = Object.values(appState.received ?? {}).sort((a, b) => b.at - a.at);
  if (entries.length === 0) return null;
  return (
    <ul className="list">
      {entries.map((entry) => (
        <ReceivedItem key={entry.id} entry={entry} />
      ))}
    </ul>
  );
};
