/**
 * App-Gerüst: Titel, Navigation und die jeweils gewählte Ansicht
 */

import { Fragment, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { AppProvider, useAppContext } from './context/AppContext';
import { RESTART_EVENT, href, useRoute } from './router';
import { parseInvite } from './p2p/invites';
import { ContactsView } from './views/ContactsView';
import { ContactView } from './views/ContactView';
import { MyCardView } from './views/MyCardView';
import { MoreView } from './views/MoreView';
import { NewsView } from './views/NewsView';
import { waitingForMe } from './handshake/book';
import { useChat } from './chat/useChat';
import { countUnseen, getActivitySeenAt } from './model/activity';
import { OnboardingView } from './views/OnboardingView';
import { LegalLinks } from './ui/LegalLinks';
import { ImprintView } from './views/ImprintView';
import { PrivacyView } from './views/PrivacyView';
import { Page } from './ui/Page';
import { InviteFriends } from './ui/InviteFriends';
import { Icon, type IconName } from './ui/Icon';
import { AppNotices } from './ui/AppNotices';
import './styles/tokens.css';
import './styles/app.css';

// Selten gebrauchte Ansichten werden erst beim Öffnen geladen.
// Der Service Worker hält sie vor, sie stehen also auch offline bereit.
const ShareView = lazy(() => import('./views/ShareView').then((m) => ({ default: m.ShareView })));
const ConnectView = lazy(() => import('./views/ConnectView').then((m) => ({ default: m.ConnectView })));
const TagsView = lazy(() => import('./views/TagsView').then((m) => ({ default: m.TagsView })));
const ExportView = lazy(() => import('./views/ExportView').then((m) => ({ default: m.ExportView })));
const ImportView = lazy(() => import('./views/ImportView').then((m) => ({ default: m.ImportView })));
const BackupView = lazy(() => import('./views/BackupView').then((m) => ({ default: m.BackupView })));
const DuplicatesView = lazy(() => import('./views/DuplicatesView').then((m) => ({ default: m.DuplicatesView })));
const SourcesView = lazy(() => import('./views/SourcesView').then((m) => ({ default: m.SourcesView })));
const IntroduceView = lazy(() => import('./views/IntroViews').then((m) => ({ default: m.IntroduceView })));
const IntroAcceptView = lazy(() => import('./views/IntroViews').then((m) => ({ default: m.IntroAcceptView })));
const TrustView = lazy(() => import('./views/TrustViews').then((m) => ({ default: m.TrustView })));
const HelpRecoverView = lazy(() => import('./views/TrustViews').then((m) => ({ default: m.HelpRecoverView })));
const RecoverView = lazy(() => import('./views/TrustViews').then((m) => ({ default: m.RecoverView })));
const DevicesView = lazy(() => import('./views/DeviceViews').then((m) => ({ default: m.DevicesView })));
const PairView = lazy(() => import('./views/DeviceViews').then((m) => ({ default: m.PairView })));
const LinksView = lazy(() => import('./views/LinkViews').then((m) => ({ default: m.LinksView })));
const LinkCardView = lazy(() => import('./views/LinkViews').then((m) => ({ default: m.LinkCardView })));
const GroupsView = lazy(() => import('./views/GroupViews').then((m) => ({ default: m.GroupsView })));
const GroupView = lazy(() => import('./views/GroupViews').then((m) => ({ default: m.GroupView })));
const GroupJoinView = lazy(() => import('./views/GroupViews').then((m) => ({ default: m.GroupJoinView })));
const OccasionsView = lazy(() => import('./views/OccasionViews').then((m) => ({ default: m.OccasionsView })));
const OccasionView = lazy(() => import('./views/OccasionViews').then((m) => ({ default: m.OccasionView })));
const RequestView = lazy(() => import('./views/RequestView').then((m) => ({ default: m.RequestView })));
const LabelsView = lazy(() => import('./views/LabelsView').then((m) => ({ default: m.LabelsView })));
const ShowCardView = lazy(() => import('./views/ShowCardView').then((m) => ({ default: m.ShowCardView })));
const NewContactView = lazy(() => import('./views/NewContactView').then((m) => ({ default: m.NewContactView })));
const GreetView = lazy(() => import('./views/MessageViews').then((m) => ({ default: m.GreetView })));
const TellView = lazy(() => import('./views/MessageViews').then((m) => ({ default: m.TellView })));
const HandshakeNewView = lazy(() => import('./views/HandshakeViews').then((m) => ({ default: m.HandshakeNewView })));
const HandshakeView = lazy(() => import('./views/HandshakeViews').then((m) => ({ default: m.HandshakeView })));
const HandshakesView = lazy(() => import('./views/HandshakeViews').then((m) => ({ default: m.HandshakesView })));
const CheckView = lazy(() => import('./views/CheckView').then((m) => ({ default: m.CheckView })));
const ChatsView = lazy(() => import('./views/ChatViews').then((m) => ({ default: m.ChatsView })));
const ChatView = lazy(() => import('./views/ChatViews').then((m) => ({ default: m.ChatView })));
const NetCheckView = lazy(() => import('./views/NetCheckView').then((m) => ({ default: m.NetCheckView })));

function buildAppTitle(firstName: string | undefined, lastName: string | undefined): string {
  const name = [firstName, lastName]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(' ');
  return name ? `P2P Adressbuch von ${name}` : 'P2P Adressbuch';
}

type NavId = 'kontakte' | 'chat' | 'aktuelles' | 'karte' | 'mehr';

const NAV: Array<{ id: NavId; label: string; icon: IconName; segments: string[] }> = [
  { id: 'kontakte', label: 'Kontakte', icon: 'contacts', segments: [] },
  { id: 'chat', label: 'Chat', icon: 'message', segments: ['chat'] },
  { id: 'aktuelles', label: 'Aktuelles', icon: 'news', segments: ['aktuelles'] },
  { id: 'karte', label: 'Meine Karte', icon: 'card', segments: ['karte'] },
  { id: 'mehr', label: 'Mehr', icon: 'more', segments: ['mehr'] },
];

function navOf(route: string[]): NavId {
  if (route[0] === 'chat') return 'chat';
  if (route[0] === 'karte' || route[0] === 'zeigen' || route[0] === 'bescheid') return 'karte';
  if (route[0] === 'aktuelles' || route[0] === 'gratulieren' || route[0] === 'vorstellung') return 'aktuelles';
  if (route[0] === 'mehr' || route[0] === 'g') return 'mehr';
  return 'kontakte';
}

function renderView(route: string[]): React.ReactNode {
  const [first, second, third] = route;
  switch (first) {
    case undefined:
      return <ContactsView />;
    case 'kontakt':
      if (!second) return <ContactsView />;
      if (third === 'vorstellen') return <IntroduceView key={second} connectionId={second} />;
      if (third === 'handschlag') return <HandshakeNewView key={second} connectionId={second} />;
      if (third === 'helfen') return <HelpRecoverView key={second} connectionId={second} />;
      return third === 'freigabe' ? (
        <ShareView key={second} connectionId={second} />
      ) : (
        <ContactView key={second} connectionId={second} />
      );
    case 'chat':
      return second ? <ChatView key={second} connectionId={second} /> : <ChatsView />;
    case 'verbinden':
      if (second === 'fuer' && third) return <ConnectView key={third} forContactId={third} />;
      if (second === 'code' || second === 'scannen') return <ConnectView key={second} start={second} />;
      return <ConnectView key={route.join('/')} code={second} secret={third} />;
    case 'aktuelles':
      return <NewsView />;
    case 'vorstellung':
      return second ? <IntroAcceptView key={second} fingerprint={second} /> : <NewsView />;
    case 'handschlag':
      return second ? <HandshakeView key={second} handshakeId={second} /> : <HandshakesView />;
    case 'karte':
      return <MyCardView />;
    case 'zeigen':
      return <ShowCardView />;
    case 'neu':
      return <NewContactView />;
    case 'gratulieren':
      return second ? <GreetView key={second} connectionId={second} /> : <NewsView />;
    case 'bescheid':
      return <TellView />;
    case 'etiketten':
      return <LabelsView />;
    case 'g':
      return <GroupJoinView key={second ?? ''} secret={second} />;
    case 'wiederherstellen':
      return <RecoverView />;
    case 'mehr':
      if (second === 'tags') return <TagsView />;
      if (second === 'export') return <ExportView />;
      if (second === 'import') return <ImportView />;
      if (second === 'sicherung') return <BackupView />;
      if (second === 'doppelt') return <DuplicatesView />;
      if (second === 'quellen') return <SourcesView />;
      if (second === 'verbindung') return <NetCheckView />;
      if (second === 'vertraute') return <TrustView />;
      if (second === 'geraete') return <DevicesView />;
      if (second === 'handschlaege') return <HandshakesView />;
      if (second === 'links') return <LinksView />;
      if (second === 'anlaesse') return third ? <OccasionView key={third} occasionId={third} /> : <OccasionsView />;
      if (second === 'listen') return third ? <GroupView key={third} groupId={third} /> : <GroupsView />;
      return <MoreView key={second ?? ''} showInstall={second === 'app'} />;
    default:
      return (
        <Page title="Seite nicht gefunden" back={{ href: href(), label: 'Kontakte' }}>
          <p>Diese Seite gibt es nicht.</p>
        </Page>
      );
  }
}

function AppContent() {
  const [round, setRound] = useState(0);
  useEffect(() => {
    const restart = () => setRound((count) => count + 1);
    window.addEventListener(RESTART_EVENT, restart);
    return () => window.removeEventListener(RESTART_EVENT, restart);
  }, []);
  const { appState, isLoaded, block } = useAppContext();
  const route = useRoute();
  const mainRef = useRef<HTMLElement>(null);
  const routeKey = route.join('/');
  const [onboarded, setOnboarded] = useState(false);
  const [seenAt, setSeenAt] = useState(getActivitySeenAt);

  useEffect(() => {
    const update = () => setSeenAt(getActivitySeenAt());
    window.addEventListener('adressbuch:activity-seen', update);
    return () => window.removeEventListener('adressbuch:activity-seen', update);
  }, []);

  const appTitle = buildAppTitle(appState.myCard.firstName, appState.myCard.lastName);

  const unreadChats = useChat().unread();

  useEffect(() => {
    document.title = unreadChats > 0 ? `(${unreadChats}) ${appTitle}` : appTitle;
  }, [appTitle, unreadChats]);

  // Nach einem Seitenwechsel den Fokus an den Anfang des Inhalts setzen
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [routeKey]);

  if (route[0] === 'impressum' || route[0] === 'datenschutz') {
    // Immer lesbar, auch ohne Adressbuch und bei gesperrten Daten
    const hasBook = !!(appState.myCard.firstName || appState.myCard.lastName);
    const back = hasBook ? { href: href('mehr'), label: 'Mehr' } : { href: href(), label: 'Zur App' };
    return (
      <main className="shell-main" id="inhalt">
        {route[0] === 'impressum' ? <ImprintView back={back} /> : <PrivacyView back={back} />}
      </main>
    );
  }

  if (!isLoaded) {
    return (
      <div className="welcome" aria-busy="true">
        <h1 className="app-title">P2P Adressbuch</h1>
        <p className="muted">Wird geladen …</p>
      </div>
    );
  }

  if (block) {
    return (
      <div className="welcome">
        <h1 className="app-title">P2P Adressbuch</h1>
        <div className="note note-danger section" role="alert">
          <p className="note-title">
            {block === 'newer'
              ? 'Diese App-Version ist zu alt für deine Daten'
              : block === 'replaced'
                ? 'Dein Adressbuch wurde in einem anderen Fenster ersetzt'
                : 'Deine gespeicherten Daten konnten nicht gelesen werden'}
          </p>
          <p className="small">
            {block === 'newer'
              ? 'Dein Adressbuch wurde mit einer neueren Version gespeichert. Damit nichts verloren geht, wurde nichts verändert. Lade die Seite neu, um die aktuelle Version zu erhalten.'
              : block === 'replaced'
                ? 'Dort wurde eine Sicherung wiederhergestellt oder ein Gerät gekoppelt. Lade die Seite neu, um hier mit demselben Stand weiterzuarbeiten.'
                : 'Damit nichts überschrieben wird, wurde nichts verändert. Lade die Seite neu. Hilft das nicht, kannst du eine Sicherung wiederherstellen.'}
          </p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Neu laden
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (route[0] === 'pruefen') {
    // Einen Beleg prüfen: für alle, auch ohne eigenes Adressbuch
    const hasBook = !!(appState.myCard.firstName || appState.myCard.lastName);
    return (
      <main className="shell-main" id="inhalt">
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <CheckView back={hasBook ? { href: href('mehr', 'handschlaege'), label: 'Handschläge' } : { href: href(), label: 'Zur App' }} />
        </Suspense>
        <LegalLinks />
      </main>
    );
  }

  // Erster Start: nur nach dem Namen fragen. Die Wiederherstellung einer
  // Sicherung bleibt ohne diesen Schritt erreichbar.
  const isEmpty =
    !appState.myCard.firstName &&
    !appState.myCard.lastName &&
    Object.keys(appState.connections).length === 0;
  const restoring = route[0] === 'mehr' && route[1] === 'sicherung';
  if (route[0] === 'k') {
    // Die Karte hinter einem Link: für alle lesbar, auch ohne eigenes Adressbuch
    return (
      <main className="shell-main" id="inhalt">
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <LinkCardView key={route[1] ?? ''} token={route[1]} />
        </Suspense>
        <LegalLinks />
      </main>
    );
  }
  if (route[0] === 'a') {
    // Bitte um eine Postanschrift: für den Gast, auch ohne eigenes Adressbuch
    return (
      <main className="shell-main" id="inhalt">
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <RequestView key={route[1] ?? ''} token={route[1]} />
        </Suspense>
        <LegalLinks />
      </main>
    );
  }
  if (route[0] === 'koppeln') {
    // Koppeln mit einem anderen eigenen Gerät: ohne Navigation, denn das
    // Adressbuch dieses Geräts wird dabei ersetzt
    return (
      <main className="shell-main" id="inhalt">
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <PairView />
        </Suspense>
        <LegalLinks />
      </main>
    );
  }
  if (isEmpty && !onboarded && route[0] === 'wiederherstellen') {
    // Wiederherstellung über Vertraute: ohne Navigation, es gibt noch kein Adressbuch
    return (
      <main className="shell-main" id="inhalt">
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <RecoverView />
        </Suspense>
        <LegalLinks />
      </main>
    );
  }
  if (isEmpty && !onboarded && !restoring) {
    return (
      <OnboardingView
        invited={route[0] === 'verbinden' && !!parseInvite(route.join('/'))}
        listInvite={route[0] === 'g' && !!route[1]}
        onDone={() => setOnboarded(true)}
      />
    );
  }

  const current = navOf(route);
  const openIntros = Object.values(appState.introsIn ?? {}).filter((intro) => intro.status === 'pending').length;
  const receivedCards = Object.keys(appState.received ?? {}).length;
  const unseen =
    (current === 'aktuelles' ? 0 : countUnseen(appState.activity, seenAt)) +
    openIntros +
    receivedCards +
    waitingForMe(appState).length;

  return (
    <div className={`shell${route[0] === 'chat' && appState.connections[route[1]] ? ' shell-chat' : ''}`}>
      <a className="skip-link" href="#inhalt" onClick={(event) => {
        event.preventDefault();
        mainRef.current?.focus();
      }}>
        Zum Inhalt springen
      </a>
      <header className="shell-head">
        <h1 className="app-title">{appTitle}</h1>
        <InviteFriends />
      </header>
      <nav className="nav" aria-label="Hauptnavigation">
        {NAV.map((item) => (
          <a
            key={item.id}
            className="nav-link"
            href={href(...item.segments)}
            aria-current={current === item.id ? 'page' : undefined}
          >
            <span className="nav-icon">
              <Icon name={item.icon} size={24} />
            </span>
            <span>{item.label}</span>
            {item.id === 'chat' && unreadChats > 0 && (
              <span className="badge badge-accent">
                {unreadChats}
                <span className="visually-hidden"> {unreadChats === 1 ? 'neue Nachricht' : 'neue Nachrichten'}</span>
              </span>
            )}
            {item.id === 'aktuelles' && unseen > 0 && (
              <span className="badge">
                {unseen}
                <span className="visually-hidden"> neue Einträge</span>
              </span>
            )}
          </a>
        ))}
      </nav>
      <main className="shell-main" id="inhalt" ref={mainRef} tabIndex={-1}>
        <AppNotices />
        <Suspense fallback={<p className="muted">Wird geladen …</p>}>
          <Fragment key={round}>{renderView(route)}</Fragment>
        </Suspense>
      </main>
    </div>
  );
}

function App() {
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}

export default App;
