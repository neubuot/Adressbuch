/** Handschläge als Liste */

import type { AppState, Handshake } from '../types';
import { href } from '../router';
import { formatDate } from '../model/contact';
import { otherName, stateOf, termsOf } from '../handshake/book';
import { Icon } from './Icon';

function describeState(handshake: Handshake, name: string): string {
  const state = stateOf(handshake);
  if (state === 'agreed') return handshake.proof ? 'Gilt, auf der Doichain nachgewiesen' : 'Gilt, der Nachweis ist unterwegs';
  if (state === 'withdrawn') return 'Zurückgezogen';
  if (state === 'declined') return 'Abgelehnt';
  return handshake.mine ? `Wartet auf ${name}` : 'Wartet auf dich';
}

export const HandshakeList: React.FC<{ handshakes: Handshake[]; connections: AppState['connections']; withName?: boolean }> = ({
  handshakes,
  connections,
  withName,
}) => (
  <ul className="list">
    {handshakes.map((handshake) => {
      const name = otherName(handshake, connections);
      const terms = termsOf(handshake);
      return (
        <li key={handshake.id} data-testid="handshake">
          <a className="row" href={href('handschlag', handshake.id)}>
            <span className="tile" aria-hidden="true">
              <Icon name={handshake.proof ? 'shield' : 'handshake'} />
            </span>
            <span className="row-main">
              <span className="row-title clamp">{terms.text}</span>
              <span className="row-sub">
                {withName ? `${name}, ` : ''}
                {formatDate(terms.at)}
              </span>
              <span className="row-sub">{describeState(handshake, name)}</span>
            </span>
            <span className="row-arrow" aria-hidden="true" />
          </a>
        </li>
      );
    })}
  </ul>
);
