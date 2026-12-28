/**
 * Globaler Zustand der App: Adressbuch, Verbindungsdienst, Rückmeldungen
 */

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { store, type StoreBlock } from '../store/automerge-store';
import { initP2PManager, getP2PManager } from '../p2p/p2p-manager';
import type { SignalingStatus } from '../p2p/signaling';
import type { AppState } from '../types';
import { getSignalingUrl, getBoxUrl } from '../config';
import { contactName, displayNameOfCard } from '../model/contact';
import { otherName, stateOf } from '../handshake/book';
import { chat } from '../chat/chat';
import { onPresence } from '../store/presence';

interface AppContextValue {
  appState: AppState;
  /** true, sobald die gespeicherten Daten geladen sind */
  isLoaded: boolean;
  /** Grund, warum die Daten nicht verändert werden dürfen */
  block: StoreBlock;
  /** true: Die letzte Änderung ließ sich nicht auf dem Gerät speichern */
  saveFailed: boolean;
  /** Zustand des Dienstes, der Verbindungen zu Kontakten vermittelt */
  serviceStatus: SignalingStatus;
  /** Zeigt eine kurze Rückmeldung an */
  notify: (message: string) => void;
  /**
   * Ändert sich, sobald ein Kontakt verbunden oder getrennt wird. Wer gerade
   * verbunden ist, steht in store/presence, nicht im Adressbuch.
   */
  presence: number;
}

const AppContext = createContext<AppContextValue | null>(null);

export const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext muss innerhalb von AppProvider verwendet werden');
  }
  return context;
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [appState, setAppState] = useState<AppState>(store.getDoc());
  const [isLoaded, setIsLoaded] = useState(false);
  const [block, setBlock] = useState<StoreBlock>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [serviceStatus, setServiceStatus] = useState<SignalingStatus>('connecting');
  const [presence, setPresence] = useState(0);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToastRef = useRef<(message: string) => void>(() => undefined);
  const showToast = (message: string) => showToastRef.current(message);

  useEffect(() => {
    let cancelled = false;
    let unsubscribeStatus: (() => void) | null = null;
    let expiryTimer: number | null = null;
    let unsubscribeLink: (() => void) | null = null;

    // Karten, die während der Nutzung eintreffen, kurz ankündigen
    let knownReceived: Set<string> | null = null;
    // Ebenso neue Vorschläge und Zusagen zu Handschlägen
    let knownHandshakes: Map<string, string> | null = null;
    const handshakeStates = (doc: AppState) =>
      new Map(Object.values(doc.handshakes ?? {}).map((item) => [item.id, stateOf(item)]));
    const announceHandshakes = (doc: AppState) => {
      if (!knownHandshakes) return;
      const before = knownHandshakes;
      knownHandshakes = handshakeStates(doc);
      for (const [id, state] of knownHandshakes) {
        const item = doc.handshakes![id];
        if (before.get(id) === state) continue;
        const name = otherName(item, doc.connections);
        if (!item.mine && state === 'open') showToast(`${name} schlägt dir einen Handschlag vor.`);
        if (item.mine && state === 'agreed') showToast(`${name} hat zugestimmt. Der Handschlag gilt.`);
        if (item.mine && state === 'declined') showToast(`${name} hat deinen Handschlag abgelehnt.`);
      }
    };
    const announce = (doc: AppState) => {
      announceHandshakes(doc);
      const received = doc.received ?? {};
      const fresh = Object.keys(received).filter((id) => knownReceived && !knownReceived.has(id));
      if (knownReceived) knownReceived = new Set(Object.keys(received));
      if (fresh.length === 0) return;
      const name = displayNameOfCard(received[fresh[0]].card) || 'Jemand';
      showToast(fresh.length === 1 ? `${name} hat dir eine Karte geschickt.` : `${fresh.length} neue Karten sind da.`);
    };
    const unsubscribeStore = store.onChange((doc) => {
      setAppState(doc);
      setBlock(store.getBlock());
      setSaveFailed(store.hasSaveError());
      announce(doc);
    });
    const unsubscribeChat = chat.onIncoming((peer) => {
      const connection = store.getDoc().connections[peer];
      // Ohne den Text: Vielleicht schaut gerade jemand mit auf den Bildschirm
      if (connection) showToast(`Neue Nachricht von ${contactName(connection)}.`);
    });
    const disconnectTabs = store.connectTabs();
    const unsubscribePresence = onPresence(() => setPresence((count) => count + 1));

    const init = async () => {
      await store.load();
      if (cancelled) return;
      setAppState(store.getDoc());
      knownReceived = new Set(Object.keys(store.getDoc().received ?? {}));
      knownHandshakes = handshakeStates(store.getDoc());
      setBlock(store.getBlock());

      if (store.getBlock()) {
        setIsLoaded(true);
        return;
      }

      // Vor der ersten Ansicht anlegen: Wer die App über einen Einladungslink
      // öffnet, soll keine Meldung verpassen
      const manager = initP2PManager({ signalingUrl: getSignalingUrl(), boxUrl: getBoxUrl() });
      unsubscribeStatus = manager.onServiceStatus(setServiceStatus);
      unsubscribeLink = manager.onLink((event) => {
        // Die Ansicht zum Verbinden zeigt den Ausgang der eigenen Einladung selbst
        const shown = window.location.hash.startsWith('#/verbinden');
        if (event.type === 'refused' && !shown) {
          showToast('Die Einladung war schon vergeben oder zurückgezogen. Bitte um eine neue.');
        }
        if (event.type !== 'linked') return;
        const viaInvite = event.viaInvite && event.isNew && !(event.current && shown);
        if (!event.viaIntro && !viaInvite) return;
        const { connectionId, hosted } = event;
        // Der Name kommt erst mit der Karte, einen Augenblick nach der Verbindung
        window.setTimeout(() => {
          const connection = store.getDoc().connections[connectionId];
          if (cancelled || !connection) return;
          const name = displayNameOfCard(connection.remoteCard);
          if (viaInvite && hosted) showToast(name ? `${name} hat deine Einladung angenommen.` : 'Deine Einladung wurde angenommen.');
          else showToast(name ? `Du bist jetzt mit ${name} verbunden.` : 'Du bist jetzt mit einem neuen Kontakt verbunden.');
        }, 1000);
      });
      setIsLoaded(true);

      await chat
        .load((peer) => !!store.getDoc().connections[peer])
        .catch((error) => console.warn('Chats ließen sich nicht laden', error));

      // Befristete Freigaben: beim Start und danach regelmäßig auf Ablauf prüfen
      await store.expireShares();
      await store.pruneIntros();
      expiryTimer = window.setInterval(() => void store.expireShares(), 30000);

      // Den Browser bitten, die Daten nicht von sich aus zu löschen
      void navigator.storage?.persist?.().catch(() => undefined);

      await manager.init();
      if (!cancelled) setServiceStatus(manager.getServiceStatus());
    };

    init().catch((error) => {
      console.error('Start fehlgeschlagen', error);
      if (!cancelled) setIsLoaded(true);
    });

    return () => {
      cancelled = true;
      if (expiryTimer !== null) clearInterval(expiryTimer);
      unsubscribeStore();
      disconnectTabs();
      unsubscribePresence();
      unsubscribeChat();
      unsubscribeStatus?.();
      unsubscribeLink?.();
      getP2PManager()?.destroy();
    };
  }, []);

  const notify = useCallback((message: string) => {
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);
  showToastRef.current = notify;

  return (
    <AppContext.Provider value={{ appState, isLoaded, block, saveFailed, serviceStatus, notify, presence }}>
      {children}
      <div aria-live="polite" role="status">
        {toast && (
          <div className="toast" key={toast.id}>
            {toast.message}
          </div>
        )}
      </div>
    </AppContext.Provider>
  );
};
