/**
 * Eine Karte im Aussehen einer Visitenkarte. Die Farbe ergibt sich aus dem
 * Namen, jeder erkennt seine Karte also wieder.
 */

import type { RemoteCard } from '../types';
import { displayNameOfCard, initialsOf, toneOf } from '../model/contact';

export const BusinessCard: React.FC<{ card: RemoteCard; fallbackName?: string; children?: React.ReactNode }> = ({
  card,
  fallbackName = 'Kontakt',
  children,
}) => {
  const name = displayNameOfCard(card) || fallbackName;
  const work = [card.position, card.organization]
    .map((part) => (part || '').trim())
    .filter((part) => part && part !== name)
    .join(' · ');
  const lines = [card.phoneMobile || card.phoneWork, card.emailPrivate || card.emailWork, card.city]
    .map((part) => (part || '').trim())
    .filter(Boolean);

  return (
    <div className={`bcard tone-${toneOf(name)}`}>
      <div className="bcard-head">
        {card.photo ? (
          <img className="bcard-mark" src={card.photo} alt="" />
        ) : (
          <span className="bcard-mark" aria-hidden="true">
            {initialsOf(name)}
          </span>
        )}
        <span className="bcard-names">
          <span className="bcard-name">{name}</span>
          {work && <span className="bcard-work">{work}</span>}
        </span>
      </div>
      {children}
      {lines.length > 0 && (
        <span className="bcard-lines">
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      )}
    </div>
  );
};
