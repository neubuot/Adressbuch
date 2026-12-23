/**
 * Postanschriften einsammeln.
 *
 * - OccasionsView: Anlässe und ein neuer Anlass mit ausgewählten Kontakten.
 * - OccasionView: Stand je Kontakt, persönliche Links, CSV und Etiketten.
 */

import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page, Section } from '../ui/Page';
import { ConfirmDialog } from '../ui/Dialog';
import { href, navigateLater } from '../router';
import { buildRequestLink } from '../config';
import { createUuid } from '../store/migrate';
import { contactName, contactSortKey, formatDate } from '../model/contact';
import { occasionCsv, occasionRows, STATUS_TEXT, type OccasionRow } from '../model/occasion';
import { formatAddress, countryCode, hasPostalAddress } from '../labels/address';
import { openLabels, takeOccasionPick } from '../labels/job';
import { downloadText } from '../io/backup';
import { getOrCreateKeyPair } from '../utils/crypto';
import { createSecret, keyTag } from '../pub/sealed';
import { getPubSync } from '../pub/pub-sync';
import type { Connection } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

function countContacts(count: number): string {
  return count === 1 ? '1 Kontakt' : `${count} Kontakte`;
}

/** Auswahl von Kontakten mit Suchfeld */
const ContactPicker: React.FC<{
  connections: Connection[];
  value: string[];
  onChange: (ids: string[]) => void;
  name: string;
}> = ({ connections, value, onChange, name }) => {
  const [filter, setFilter] = useState('');
  const sorted = useMemo(
    () => [...connections].sort((a, b) => contactSortKey(a).localeCompare(contactSortKey(b), 'de')),
    [connections]
  );
  const needle = filter.trim().toLocaleLowerCase('de');
  const shown = needle ? sorted.filter((connection) => contactName(connection).toLocaleLowerCase('de').includes(needle)) : sorted;
  const picked = new Set(value);
  const toggle = (id: string) => onChange(picked.has(id) ? value.filter((entry) => entry !== id) : [...value, id]);

  if (connections.length === 0) {
    return <p className="muted">Es gibt noch keine Kontakte, die du auswählen könntest.</p>;
  }
  return (
    <div className="stack-s">
      {connections.length > 8 && (
        <input
          className="input"
          type="search"
          placeholder="Kontakte suchen"
          aria-label="Kontakte suchen"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      )}
      <ul className="list picker" data-testid={`${name}-picker`}>
        {shown.map((connection) => (
          <li key={connection.id}>
            <label className="row">
              <input
                type="checkbox"
                className="row-check"
                checked={picked.has(connection.id)}
                onChange={() => toggle(connection.id)}
              />
              <span className="row-main">
                <span className="row-title">{contactName(connection)}</span>
                <span className="row-sub">
                  {hasPostalAddress(connection.remoteCard) ? 'Anschrift vorhanden' : 'Keine Anschrift'}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="small muted">{value.length === 0 ? 'Niemand ausgewählt' : `${countContacts(value.length)} ausgewählt`}</p>
    </div>
  );
};

export const OccasionsView: React.FC = () => {
  const { appState, notify } = useAppContext();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>(() => takeOccasionPick());
  const [adding, setAdding] = useState(picked.length > 0);
  const occasions = useMemo(
    () => Object.values(appState.occasions ?? {}).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [appState.occasions]
  );
  const connections = useMemo(() => Object.values(appState.connections), [appState.connections]);
  const valid = picked.filter((id) => !!appState.connections[id]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = name.trim().slice(0, 80);
    if (!title || valid.length === 0) return;
    const go = navigateLater();
    const id = createUuid();
    await store.addOccasion({
      id,
      name: title,
      createdAt: new Date().toISOString(),
      entries: Object.fromEntries(valid.map((connectionId) => [connectionId, {}])),
    });
    notify('Anlass angelegt. Bitte jetzt die Kontakte um ihre Anschrift, bei denen sie fehlt.');
    go('mehr', 'anlaesse', id);
  };

  const showForm = adding || occasions.length === 0;

  return (
    <Page
      title="Postanschriften einsammeln"
      lead="Für Einladungen, Weihnachtspost oder den Vereinsbrief: Leg einen Anlass an, bitte deine Kontakte um ihre Anschrift und drucke daraus Etiketten."
      back={{ href: href('mehr'), label: 'Mehr' }}
    >
      {occasions.length > 0 && (
        <ul className="list">
          {occasions.map((occasion) => {
            const rows = occasionRows(occasion, appState.connections);
            const complete = rows.filter((row) => row.complete).length;
            return (
              <li key={occasion.id}>
                <a className="row" href={href('mehr', 'anlaesse', occasion.id)}>
                  <span className="row-main">
                    <span className="row-title">{occasion.name}</span>
                    <span className="row-sub">
                      {countContacts(rows.length)}, {complete} mit vollständiger Anschrift
                    </span>
                  </span>
                  <span className="row-arrow" aria-hidden="true" />
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {showForm ? (
        <Section title="Neuer Anlass">
          <form className="stack" onSubmit={create} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="occasion-name">
                Name des Anlasses
              </label>
              <input
                className="input"
                id="occasion-name"
                placeholder="z. B. Hochzeitseinladungen"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <span className="field-hint">Deine Kontakte sehen diesen Namen, wenn du sie um ihre Anschrift bittest.</span>
            </div>
            <p className="strong">Wer soll Post bekommen?</p>
            <ContactPicker connections={connections} value={valid} onChange={setPicked} name="occasion-new" />
            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={!name.trim() || valid.length === 0}>
                Anlass anlegen
              </button>
              {occasions.length > 0 && (
                <button type="button" className="btn btn-quiet" onClick={() => setAdding(false)}>
                  Abbrechen
                </button>
              )}
            </div>
          </form>
        </Section>
      ) : (
        <div className="actions section">
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            Neuer Anlass
          </button>
        </div>
      )}
    </Page>
  );
};

export const OccasionView: React.FC<{ occasionId: string }> = ({ occasionId }) => {
  const { appState, notify } = useAppContext();
  const occasion = appState.occasions?.[occasionId];
  const [tag, setTag] = useState('');
  const [days, setDays] = useState(30);
  const [off, setOff] = useState<string[]>([]);
  const [more, setMore] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState('');
  // Der Stand hängt auch von der Uhrzeit ab (Ablauf der Links)
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    void getOrCreateKeyPair()
      .then((keyPair) => keyTag(keyPair.publicKey))
      .then((value) => {
        if (!cancelled) setTag(value);
      });
    // Beim Öffnen nachsehen, ob jemand geantwortet hat
    void getPubSync()?.sync();
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [occasionId]);

  const rows = useMemo(
    () => (occasion ? occasionRows(occasion, appState.connections, now) : []),
    [occasion, appState.connections, now]
  );
  const others = useMemo(
    () => Object.values(appState.connections).filter((connection) => !occasion?.entries[connection.id]),
    [appState.connections, occasion]
  );
  const home = countryCode(appState.myCard.country) || 'DE';

  if (!occasion) {
    return (
      <Page title="Anlass nicht gefunden" back={{ href: href('mehr', 'anlaesse'), label: 'Postanschriften einsammeln' }}>
        <p>Diesen Anlass gibt es auf diesem Gerät nicht (mehr).</p>
      </Page>
    );
  }

  const chosen = rows.filter((row) => row.complete && !off.includes(row.connection.id));
  const incomplete = rows.filter((row) => !row.complete);
  const open = rows.filter((row) => row.linkOpen && row.status === 'open').length;

  const linkOf = (row: OccasionRow) => (row.entry.secret && tag ? buildRequestLink(`${row.entry.secret}.${tag}`) : '');
  const shareText = (row: OccasionRow) => {
    const first = (row.connection.remoteCard?.firstName || '').trim();
    return `${first ? `Hallo ${first}, ich` : 'Ich'} sammle Postanschriften für „${occasion.name}“. Trägst du deine hier kurz ein? Der Link ist nur für dich.`;
  };

  const ask = async (targets: OccasionRow[]) => {
    if (targets.length === 0) return;
    setBusy('ask');
    const expiresAt = new Date(Date.now() + days * DAY_MS).toISOString();
    for (const row of targets) {
      await store.askOccasion(occasionId, row.connection.id, createSecret(), expiresAt);
    }
    // Gleich ablegen, damit der Link sofort etwas zeigt
    await getPubSync()?.sync();
    setBusy('');
    notify(
      targets.length === 1
        ? 'Link angelegt. Schick ihn jetzt über Teilen oder Kopieren.'
        : `${targets.length} Links angelegt. Schick jeden an die Person, für die er gedacht ist.`
    );
  };

  const share = async (row: OccasionRow) => {
    const link = linkOf(row);
    if (!link) return;
    try {
      if (navigator.share) {
        await navigator.share({ title: occasion.name, text: shareText(row), url: link });
        return;
      }
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return; // selbst abgebrochen
    }
    await copy(row);
  };

  const copy = async (row: OccasionRow) => {
    const link = linkOf(row);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      notify(`Link für ${row.name} kopiert.`);
    } catch {
      notify('Der Link ließ sich nicht kopieren. Markiere ihn und kopiere ihn von Hand.');
    }
  };

  const revoke = async (row: OccasionRow) => {
    setBusy(row.connection.id);
    try {
      const sync = getPubSync();
      if (!sync) throw new Error('Der Dienst ist nicht eingerichtet');
      await sync.revokeRequest(occasionId, row.connection.id);
      notify(`Anfrage an ${row.name} widerrufen. Der Link nimmt keine Antwort mehr an.`);
    } catch {
      notify('Das Widerrufen hat gerade nicht geklappt. Prüfe die Verbindung und versuche es noch einmal.');
    }
    setBusy('');
  };

  const remove = async (row: OccasionRow) => {
    if (row.linkOpen) await revoke(row);
    await store.removeOccasionContact(occasionId, row.connection.id);
  };

  const addMore = async () => {
    await store.addOccasionContacts(occasionId, more);
    setMore([]);
  };

  const exportCsv = () => {
    const file = occasion.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'anschriften';
    downloadText(occasionCsv(chosen), `${file}.csv`, 'text/csv');
    notify(`${chosen.length === 1 ? '1 Anschrift' : `${chosen.length} Anschriften`} exportiert.`);
  };

  const removeOccasion = async () => {
    setConfirmDelete(false);
    setBusy('delete');
    const go = navigateLater();
    try {
      const sync = getPubSync();
      if (sync) await sync.removeOccasion(occasionId);
      else await store.removeOccasion(occasionId);
      notify('Anlass gelöscht. Offene Links nehmen keine Antwort mehr an.');
      go('mehr', 'anlaesse');
    } catch {
      setBusy('');
      notify('Das Löschen hat gerade nicht geklappt. Prüfe die Verbindung und versuche es noch einmal.');
    }
  };

  const withoutAddress = rows.filter((row) => !row.complete && !row.linkOpen);

  return (
    <Page title={occasion.name} back={{ href: href('mehr', 'anlaesse'), label: 'Postanschriften einsammeln' }}>
      <p className="small muted" data-testid="occasion-summary">
        {countContacts(rows.length)}: {rows.length - incomplete.length} mit vollständiger Anschrift, {open} offen,{' '}
        {incomplete.length} ohne vollständige Anschrift.
      </p>

      <Section title="Kontakte">
        <ul className="list" data-testid="occasion-rows">
          {rows.map((row) => {
            const lines = formatAddress(row.address, home);
            const link = linkOf(row);
            const selected = row.complete && !off.includes(row.connection.id);
            return (
              <li key={row.connection.id} className="occasion-row" data-testid="occasion-row" data-status={row.status}>
                <label className="row">
                  <input
                    type="checkbox"
                    className="row-check"
                    checked={selected}
                    disabled={!row.complete}
                    aria-label={`${row.name} für Export und Druck auswählen`}
                    onChange={() =>
                      setOff((current) =>
                        current.includes(row.connection.id)
                          ? current.filter((id) => id !== row.connection.id)
                          : [...current, row.connection.id]
                      )
                    }
                  />
                  <span className="row-main">
                    <span className="row-title">{row.name}</span>
                    <span className="row-sub" data-testid="occasion-status">
                      {STATUS_TEXT[row.status]}
                      {row.status !== 'open' && row.linkOpen ? ' · Link noch gültig' : ''}
                    </span>
                    {row.complete ? (
                      <span className="row-sub">{lines.slice(1).join(', ')}</span>
                    ) : (
                      <span className="row-sub">Es fehlt: {row.missing.join(', ')}</span>
                    )}
                  </span>
                </label>
                <div className="actions occasion-actions">
                  {row.linkOpen ? (
                    <>
                      <button type="button" className="btn" onClick={() => void share(row)} disabled={!link}>
                        Link teilen
                      </button>
                      <button type="button" className="btn" onClick={() => void copy(row)} disabled={!link}>
                        Kopieren
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => void revoke(row)}
                        disabled={busy === row.connection.id}
                      >
                        Widerrufen
                      </button>
                      <input
                        className="input small"
                        readOnly
                        value={link}
                        aria-label={`Link für ${row.name}`}
                        data-testid="request-link"
                        onFocus={(event) => event.target.select()}
                      />
                      <span className="small muted">Gilt bis {formatDate(row.entry.expiresAt)}.</span>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={() => void ask([row])} disabled={busy !== ''}>
                        {hasPostalAddress(row.address) ? 'Um Bestätigung bitten' : 'Um Anschrift bitten'}
                      </button>
                      <button type="button" className="btn btn-quiet" onClick={() => void remove(row)}>
                        Aus dem Anlass nehmen
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {rows.length === 0 && <p className="muted">In diesem Anlass steht noch niemand.</p>}
      </Section>

      <Section title="Um Anschriften bitten">
        <div className="stack">
          <div className="field">
            <label className="field-label" htmlFor="occasion-days">
              Wie lange gelten neue Links?
            </label>
            <select className="input" id="occasion-days" value={days} onChange={(event) => setDays(Number(event.target.value))}>
              <option value={7}>7 Tage</option>
              <option value={14}>14 Tage</option>
              <option value={30}>30 Tage</option>
              <option value={90}>90 Tage</option>
            </select>
          </div>
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={() => void ask(withoutAddress)}
              disabled={withoutAddress.length === 0 || busy !== ''}
            >
              Alle ohne Anschrift bitten ({withoutAddress.length})
            </button>
          </div>
          <p className="small muted">
            Jede Person bekommt einen eigenen Link. Er enthält keine Angaben, läuft ab und lässt sich widerrufen. Die
            Antwort kann nur dieses Adressbuch lesen. Sie kommt an, sobald du die App geöffnet hast.
          </p>
        </div>
      </Section>

      <Section title="Verwenden">
        <div className="stack">
          <p data-testid="occasion-chosen">
            {chosen.length === 1 ? '1 vollständige Anschrift' : `${chosen.length} vollständige Anschriften`} ausgewählt.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={chosen.length === 0}
              onClick={() => openLabels({ occasionId, ids: chosen.map((row) => row.connection.id) })}
            >
              Adressetiketten drucken
            </button>
            <button type="button" className="btn" disabled={chosen.length === 0} onClick={exportCsv}>
              Als CSV exportieren
            </button>
          </div>
        </div>
      </Section>

      {others.length > 0 && (
        <Section title="Weitere Kontakte aufnehmen">
          <details className="group">
            <summary>Kontakte auswählen</summary>
            <div className="stack">
              <ContactPicker connections={others} value={more} onChange={setMore} name="occasion-more" />
              <div className="actions">
                <button type="button" className="btn" onClick={() => void addMore()} disabled={more.length === 0}>
                  In den Anlass aufnehmen
                </button>
              </div>
            </div>
          </details>
        </Section>
      )}

      <div className="actions section">
        <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(true)} disabled={busy === 'delete'}>
          Anlass löschen
        </button>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Anlass löschen?"
        confirmLabel="Löschen"
        danger
        onConfirm={() => void removeOccasion()}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>
          Der Anlass und die dafür einmalig genannten Anschriften werden gelöscht. Offene Links nehmen keine Antwort
          mehr an. Deine Kontakte bleiben unverändert.
        </p>
      </ConfirmDialog>
    </Page>
  );
};
