/** Verschickte Einladungen, die noch niemand angenommen hat */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { useManager } from '../context/useManager';
import { buildInviteLink } from '../config';
import { inviteToken } from '../p2p/invites';
import { contactName, formatDate } from '../model/contact';
import type { OpenInvite } from '../p2p/invites';
import { inviteText, useShareLink } from './share';

const Entry: React.FC<{ invite: OpenInvite; onCancel: () => void }> = ({ invite, onCancel }) => {
  const { appState } = useAppContext();
  const { share } = useShareLink(buildInviteLink(invite.code, inviteToken(invite)), inviteText(appState.myCard));
  const entry = invite.mergeLocalId ? appState.connections[invite.mergeLocalId] : undefined;
  return (
    <li className="open-invite">
      <span className="row-main">
        <span className="row-title">{entry ? `Einladung an ${contactName(entry)}` : 'Offene Einladung'}</span>
        <span className="row-sub">
          Verschickt am {formatDate(new Date(invite.createdAt).toISOString())}, gilt bis{' '}
          {formatDate(new Date(invite.expires).toISOString())}
        </span>
      </span>
      <span className="actions">
        <button type="button" className="btn btn-s" onClick={() => void share()}>
          Noch einmal schicken
        </button>
        <button type="button" className="btn btn-s btn-quiet" onClick={onCancel}>
          Zurückziehen
        </button>
      </span>
    </li>
  );
};

export const OpenInvites: React.FC = () => {
  const { notify } = useAppContext();
  const manager = useManager();
  const [invites, setInvites] = useState<OpenInvite[]>([]);

  useEffect(() => {
    if (!manager) return;
    const update = () => setInvites(manager.getOpenInvites());
    update();
    return manager.onLink((event) => {
      if (event.type === 'invite' || event.type === 'linked') update();
    });
  }, [manager]);

  const withdraw = async (secret: string) => {
    const result = await manager?.withdrawInvite(secret);
    if (result === 'done') notify('Einladung zurückgezogen. Der Link gilt nicht mehr.');
    if (result === 'accepted') notify('Die Einladung wurde schon angenommen. Den Kontakt findest du in der Liste.');
    if (result === 'later') notify('Zurückgezogen. Der Link wird gesperrt, sobald der Dienst erreichbar ist.');
  };

  if (!manager || invites.length === 0) return null;
  return (
    <ul className="list open-invites" aria-label="Offene Einladungen" data-testid="open-invites">
      {invites.map((invite) => (
        <Entry
          key={invite.secret}
          invite={invite}
          onCancel={() => void withdraw(invite.secret)}
        />
      ))}
    </ul>
  );
};
