/**
 * Karte zeigen: Das Gegenüber scannt den Code mit der Kamera, sieht die Karte
 * und kann seine eigene zurückschicken. Eine App braucht es dafür nicht. Kommt
 * eine Karte zurück, solange diese Ansicht offen ist, erscheint sie gleich hier.
 */

import { useEffect, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page, Section } from '../ui/Page';
import { BusinessCard } from '../ui/BusinessCard';
import { Icon } from '../ui/Icon';
import { ReceivedCards } from '../ui/ReceivedCards';
import { SharePicker } from '../ui/SharePicker';
import { useMissingNumber } from '../ui/MissingNumber';
import { cardText, useQrCode, useShareLink } from '../ui/share';
import { buildCardLink } from '../config';
import { href } from '../router';
import { describeShare, describeVisible } from '../model/fields';
import { displayNameOfCard } from '../model/contact';
import { projectFields } from '../utils/policy';
import { ensureShowLink, findShowLink, tokenOf } from '../pub/auto-link';
import { waitForPubSync } from '../pub/pub-sync';

/** So oft schaut die offene Ansicht nach zurückgeschickten Karten */
const WATCH_MS = 4000;

export const ShowCardView: React.FC = () => {
  const { appState, serviceStatus } = useAppContext();
  const link = findShowLink(appState.links);
  const [url, setUrl] = useState('');
  const qr = useQrCode(url);
  const shown = link ? projectFields(appState.myCard, link.fields) : {};
  const { share, copy } = useShareLink(url, cardText(shown));
  const number = useMissingNumber(link?.fields ?? []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const watch = async () => {
      const sync = await waitForPubSync();
      if (stopped || !sync) return;
      if (document.visibilityState !== 'hidden') await sync.collectReplies();
      if (!stopped) timer = window.setTimeout(() => void watch(), WATCH_MS);
    };
    void (async () => {
      const created = await ensureShowLink();
      const token = await tokenOf(created);
      if (stopped) return;
      setUrl(buildCardLink(`${token.secret}.${token.tag}`));
      // Gleich ablegen, damit der Code beim ersten Scannen etwas zeigt
      await (await waitForPubSync())?.sync();
      void watch();
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const waiting = Object.keys(appState.received ?? {}).length;
  const ownName = displayNameOfCard(appState.myCard);

  return (
    <Page title="Karte zeigen" back={{ href: href('karte'), label: 'Meine Karte' }}>
      <BusinessCard card={shown} fallbackName={ownName || 'Meine Karte'}>
        {qr ? (
          <img className="bcard-qr" src={qr} alt="QR-Code mit dem Link zu meiner Karte" width={240} height={240} />
        ) : (
          <span className="bcard-qr" aria-hidden="true" />
        )}
      </BusinessCard>

      {number.hint && <div className="section">{number.hint}</div>}

      <p className="center show-hint">
        Mit der Kamera scannen lassen. Die andere Person braucht keine App und kann dir ihre Karte gleich
        zurückschicken.
      </p>

      {serviceStatus === 'offline' && (
        <p className="note small" role="status">
          Du bist gerade offline. Der Code geht trotzdem, nur Änderungen und zurückgeschickte Karten kommen später an.
        </p>
      )}

      <div className="actions actions-center">
        <button type="button" className="btn btn-primary" onClick={() => { void number.flush(); void share(); }} disabled={!url}>
          <Icon name="link" />
          Karte verschicken
        </button>
        <button type="button" className="btn" onClick={() => { void number.flush(); void copy(); }} disabled={!url}>
          Link kopieren
        </button>
      </div>
      <input type="hidden" value={url} data-testid="show-link" readOnly />

      {waiting > 0 && (
        <Section title={waiting === 1 ? 'Eine Karte ist zurückgekommen' : `${waiting} Karten sind zurückgekommen`}>
          <ReceivedCards />
        </Section>
      )}

      {link && (
        <details className="group section">
          <summary>
            Was andere sehen
            <span className="group-count">{describeShare(link.fields)}</span>
          </summary>
          <div className="group-body stack">
            <p className="small">Gerade zu sehen: {describeVisible(appState.myCard, link.fields)}.</p>
            <SharePicker
              value={link.fields}
              onChange={(fields) => void store.setLinkFields(link.id, fields)}
              myCard={appState.myCard}
              name="show"
            />
            <p className="small muted">
              Die Auswahl gilt sofort, auch für alle, die diesen Code schon gescannt haben. Den Link zurückziehen
              kannst du unter <a href={href('mehr', 'links')}>Meine Karte als Link</a>.
            </p>
          </div>
        </details>
      )}
    </Page>
  );
};
