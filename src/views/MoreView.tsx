/**
 * Mehr: Sicherung, Import/Export, Tags, Installation, Darstellung
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { Page, Section } from '../ui/Page';
import { href } from '../router';
import { getLastBackupAt } from '../io/backup';
import { formatDate } from '../model/contact';
import { getTheme, setTheme, type Theme } from '../model/theme';
import { InstallCard } from '../ui/InstallCard';
import { Icon, type IconName } from '../ui/Icon';
import { MANUAL_SOURCE_ID } from '../types';
import { findDuplicates } from '../model/dedupe';
import { getVersionInfo, versionLine } from '../version';
import { listHandshakes } from '../handshake/book';
import { getHandshakeSync } from '../handshake/sync';
import { getP2PManager } from '../p2p/p2p-manager';
import { getMailbox, isMailboxEnabled, setMailboxEnabled } from '../box/mailbox';

function counted(count: number, one: string, many: string): string {
  return count === 0 ? '' : count === 1 ? `1 ${one}` : `${count} ${many}`;
}

export const MoreView: React.FC<{ showInstall?: boolean }> = ({ showInstall }) => {
  const installRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showInstall) installRef.current?.scrollIntoView({ block: 'center' });
  }, [showInstall]);

  const { appState } = useAppContext();
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const [mailbox, setMailboxState] = useState<boolean>(isMailboxEnabled);
  const toggleMailbox = (enabled: boolean) => {
    setMailboxEnabled(enabled);
    setMailboxState(enabled);
    void getP2PManager()?.mailboxSwitched(enabled);
    if (!enabled) return;
    void getMailbox()?.sync();
    void getHandshakeSync()?.sync();
  };
  const lastBackup = getLastBackupAt();
  const tagCount = Object.keys(appState.tags ?? {}).length;
  const linkCount = Object.keys(appState.links ?? {}).length;
  const groupCount = Object.keys(appState.groups ?? {}).length;
  const occasionCount = Object.keys(appState.occasions ?? {}).length;
  const handshakeCount = listHandshakes(appState).length;
  const contactCount = Object.keys(appState.connections).length;
  const duplicateCount = useMemo(
    () => findDuplicates(appState.connections ?? {}, appState.notDuplicates).length,
    [appState.connections, appState.notDuplicates]
  );
  const sourceCount = Object.values(appState.sources ?? {}).filter((source) => source.id !== MANUAL_SOURCE_ID).length;
  const version = getVersionInfo();

  const groups: Array<{ title: string; items: Array<{ icon: IconName; title: string; text: string; route: string }> }> = [
    {
      title: 'Mit anderen',
      items: [
        {
          icon: 'link',
          title: 'Meine Karte als Link',
          text: counted(linkCount, 'Link', 'Links') || 'Kontaktdaten weitergeben, auch an Menschen ohne diese App',
          route: 'links',
        },
        {
          icon: 'list',
          title: 'Gemeinsame Listen',
          text: counted(groupCount, 'Liste', 'Listen') || 'Für Klasse, Verein oder Hausgemeinschaft',
          route: 'listen',
        },
        {
          icon: 'envelope',
          title: 'Postanschriften einsammeln',
          text: counted(occasionCount, 'Anlass', 'Anlässe') || 'Für Einladungen und Weihnachtspost, mit Etikettendruck',
          route: 'anlaesse',
        },
        {
          icon: 'handshake',
          title: 'Handschläge',
          text: counted(handshakeCount, 'Handschlag', 'Handschläge') || 'Festhalten, was ihr ausgemacht habt',
          route: 'handschlaege',
        },
      ],
    },
    {
      title: 'Kontakte verwalten',
      items: [
        {
          icon: 'import',
          title: 'Vorhandene Kontakte übernehmen',
          text: 'Aus dem Telefonbuch (vCard), einer Tabelle (CSV) oder einem Konto',
          route: 'import',
        },
        ...(sourceCount > 0
          ? [
              {
                icon: 'history' as const,
                title: 'Übernommene Kontakte',
                text: 'Woher sie stammen, was bei Abweichungen gilt, zurücknehmen',
                route: 'quellen',
              },
            ]
          : []),
        ...(duplicateCount > 0 || sourceCount > 0
          ? [
              {
                icon: 'merge' as const,
                title: 'Doppelte Einträge',
                text:
                  duplicateCount === 0
                    ? 'Keine gefunden'
                    : `${counted(duplicateCount, 'Paar', 'Paare')} zu prüfen`,
                route: 'doppelt',
              },
            ]
          : []),
        { icon: 'tag', title: 'Tags', text: tagCount === 1 ? '1 Tag' : `${tagCount} Tags`, route: 'tags' },
        {
          icon: 'export',
          title: 'Kontakte exportieren',
          text: `${contactCount === 1 ? '1 Kontakt' : `${contactCount} Kontakte`} als Tabelle, Kontaktdatei oder JSON`,
          route: 'export',
        },
      ],
    },
    {
      title: 'Geräte und Sicherheit',
      items: [
        {
          icon: 'shield',
          title: 'Daten sichern und wiederherstellen',
          text: lastBackup ? `Letzte Sicherung am ${formatDate(lastBackup)}` : 'Noch keine Sicherung',
          route: 'sicherung',
        },
        {
          icon: 'heart',
          title: 'Wiederherstellung über Vertraute',
          text: appState.trust
            ? `${Object.keys(appState.trust.members).length} Vertraute, ${appState.trust.threshold} müssen helfen`
            : 'Nicht eingerichtet',
          route: 'vertraute',
        },
        { icon: 'devices', title: 'Meine Geräte', text: 'Dasselbe Adressbuch auf Handy und Rechner', route: 'geraete' },
        {
          icon: 'signal',
          title: 'Verbindung prüfen',
          text: 'Wenn sich ein Kontakt nicht verbinden lässt',
          route: 'verbindung',
        },
      ],
    },
  ];

  const chooseTheme = (next: Theme) => {
    setTheme(next);
    setThemeState(next);
  };

  return (
    <Page title="Mehr">
      {groups.map((group) => (
        <Section title={group.title} key={group.title}>
          <ul className="list">
            {group.items.map((item) => (
              <li key={item.title}>
                <a className="row" href={href('mehr', item.route)}>
                  <span className="tile" aria-hidden="true">
                    <Icon name={item.icon} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">{item.title}</span>
                    <span className="row-sub">{item.text}</span>
                  </span>
                  <span className="row-arrow" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </Section>
      ))}

      <div id="app-install" ref={installRef}>
        <InstallCard />
      </div>

      <Section title="Darstellung">
        <div className="segmented" role="radiogroup" aria-label="Darstellung">
          {(
            [
              ['auto', 'Wie das Gerät'],
              ['light', 'Hell'],
              ['dark', 'Dunkel'],
            ] as Array<[Theme, string]>
          ).map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="theme" checked={theme === id} onChange={() => chooseTheme(id)} />
              {label}
            </label>
          ))}
        </div>
      </Section>

      <Section title="Postfach">
        <div className="stack small">
          <label className="option">
            <input
              type="checkbox"
              checked={mailbox}
              onChange={(event) => toggleMailbox(event.target.checked)}
            />
            <span className="option-text">
              <span className="option-title">Postfach nutzen</span>
              <span className="option-desc">
                Änderungen kommen auch an, wenn dein Kontakt gerade nicht online ist.
              </span>
            </span>
          </label>
          <p className="muted">
            Dafür legt die App für jeden verbundenen Kontakt den Stand, den er sehen darf,
            verschlüsselt beim Vermittlungsdienst ab. Lesen können ihn nur dein Kontakt und du. Der
            Dienst sieht, wann und von welcher Netzadresse ein Fach geschrieben oder abgeholt wird,
            aber weder Inhalt noch Namen.
          </p>
          <p className="muted">
            Ohne Postfach kommen Änderungen nur an, wenn ihr beide die App gleichzeitig geöffnet
            habt. Bereits abgelegte Stände bleiben beim Ausschalten liegen, bis sie nach einem
            halben Jahr verfallen.
          </p>
        </div>
      </Section>

      <Section title="So funktioniert es">
        <div className="stack small">
          <p>
            Dein Adressbuch liegt nur auf deinen eigenen Geräten. Es gibt kein Konto. Jeder pflegt seine
            eigene Karte und legt für jeden Kontakt fest, was dieser sehen darf.
          </p>
          <p>
            Änderungen gehen direkt von Gerät zu Gerät, wenn beide die App geöffnet haben. Ist dein
            Kontakt gerade nicht da, wartet die Änderung verschlüsselt im Postfach und kommt an,
            sobald er die App öffnet.
          </p>
        </div>
      </Section>

      <Section title="Über diese App">
        <dl className="facts">
          <div className="fact">
            <dt>Version</dt>
            <dd data-testid="app-version">{versionLine(version)}</dd>
          </div>
          <div className="fact">
            <dt>Datenformat</dt>
            <dd>{version.schema}</dd>
          </div>
        </dl>
        <p className="small muted" style={{ marginTop: 'var(--s-2)' }}>
          Wenn etwas nicht so läuft wie erwartet, nenne bitte diese Version.
        </p>
        <p style={{ marginTop: 'var(--s-3)' }}>
          <a href={href('impressum')}>Impressum</a>
          {' · '}
          <a href={href('datenschutz')}>Datenschutz</a>
        </p>
      </Section>
    </Page>
  );
};
