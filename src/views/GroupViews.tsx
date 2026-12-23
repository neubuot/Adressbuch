/**
 * Gemeinsame Listen (Klasse, Verein, Hausgemeinschaft, Familie): Alle
 * tragen sich selbst ein und halten ihren Eintrag aktuell.
 *
 * - GroupsView: meine Listen und eine neue anlegen.
 * - GroupView: Mitglieder, Einladungslink, was die anderen von mir sehen.
 * - GroupJoinView: einer Liste über ihren Link beitreten.
 */

import { useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page, Section, Avatar } from '../ui/Page';
import { ConfirmDialog } from '../ui/Dialog';
import { SharePicker } from '../ui/SharePicker';
import { ShareLink } from '../ui/ShareLink';
import { CardFacts } from '../ui/CardFacts';
import { href, navigate, navigateLater } from '../router';
import { buildGroupLink, getBoxUrl } from '../config';
import { describeShare, SHARE_PRESETS, DEFAULT_PRESET_ID } from '../model/fields';
import { contactHint, displayNameOfCard } from '../model/contact';
import { projectFields } from '../utils/policy';
import { createBoxRequest, createSecret, isSecret } from '../pub/sealed';
import { getPubSync, groupIdOf, readGroupInfo } from '../pub/pub-sync';
import { MAX_GROUP_MEMBERS, type RemoteCard, type SharedGroup } from '../types';

function defaultFields(): string[] {
  return [...(SHARE_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)?.fields ?? [])];
}

function memberName(card: RemoteCard): string {
  return displayNameOfCard(card) || contactHint(card) || 'Ohne Namen';
}

function countText(count: number): string {
  return count === 1 ? '1 Mitglied' : `${count} Mitglieder`;
}

export const GroupsView: React.FC = () => {
  const { appState, notify } = useAppContext();
  const [name, setName] = useState('');
  const [fields, setFields] = useState<string[]>(defaultFields);
  const [adding, setAdding] = useState(false);
  const groups = useMemo(
    () => Object.values(appState.groups ?? {}).sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [appState.groups]
  );

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = name.trim().slice(0, 80);
    if (!title || fields.length === 0) return;
    const go = navigateLater();
    const secret = createSecret();
    const id = await groupIdOf(secret);
    await store.addGroup({ id, name: title, secret, fields, joinedAt: new Date().toISOString() });
    void getPubSync()?.sync();
    notify('Liste angelegt. Lade jetzt die anderen ein.');
    go('mehr', 'listen', id);
  };

  const showForm = adding || groups.length === 0;

  return (
    <Page
      title="Gemeinsame Listen"
      lead="Für Klasse, Verein, Hausgemeinschaft oder Familie: Alle tragen sich selbst ein und halten ihren Eintrag aktuell. Niemand muss mehr eine Tabelle pflegen."
      back={{ href: href('mehr'), label: 'Mehr' }}
    >
      {groups.length > 0 && (
        <ul className="list">
          {groups.map((group) => (
            <li key={group.id}>
              <a className="row" href={href('mehr', 'listen', group.id)}>
                <Avatar name={group.name} />
                <span className="row-main">
                  <span className="row-title">{group.name}</span>
                  <span className="row-sub">{countText(Object.keys(group.members ?? {}).length + 1)}</span>
                </span>
                <span className="row-arrow" aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
      )}

      {showForm ? (
        <Section title="Neue Liste anlegen">
          <form className="stack" onSubmit={create} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="group-name">
                Name der Liste
              </label>
              <input
                className="input"
                id="group-name"
                placeholder="z. B. Klasse 4b, Kegelverein, Hausgemeinschaft"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <p className="strong">Was sollen die anderen von dir sehen?</p>
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name="group-new" />
            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={!name.trim() || fields.length === 0}>
                Liste anlegen
              </button>
              {groups.length > 0 && (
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
            Neue Liste anlegen
          </button>
        </div>
      )}

      <Section title="Gut zu wissen">
        <div className="stack small">
          <p>
            Wer den Einladungslink hat, kann die Liste lesen und sich eintragen. Gib ihn nur an Menschen, die
            dazugehören sollen.
          </p>
          <p>
            Jeder bestimmt selbst, was die anderen von ihm sehen, und kann die Liste jederzeit verlassen. Die Einträge
            liegen verschlüsselt beim Vermittlungsdienst. Der Schlüssel steckt nur im Link.
          </p>
        </div>
      </Section>
    </Page>
  );
};

export const GroupView: React.FC<{ groupId: string }> = ({ groupId }) => {
  const { appState, notify } = useAppContext();
  const group: SharedGroup | undefined = appState.groups?.[groupId];
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<string[]>(group?.fields ?? []);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // Sofort umschalten; gespeichert wird gleich danach
  const [adopt, setAdopt] = useState(!!group?.adopt);

  useEffect(() => {
    // Beim Öffnen nachsehen, ob jemand dazugekommen ist oder etwas geändert hat
    void getPubSync()?.sync();
  }, [groupId]);

  const members = useMemo(
    () =>
      Object.entries(group?.members ?? {})
        .map(([tag, member]) => ({ tag, card: member.card, name: memberName(member.card) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [group?.members]
  );

  if (!group) {
    return (
      <Page title="Liste nicht gefunden" back={{ href: href('mehr', 'listen'), label: 'Gemeinsame Listen' }}>
        <p>Diese Liste gibt es auf diesem Gerät nicht (mehr).</p>
      </Page>
    );
  }

  const mine = projectFields(appState.myCard, group.fields);

  const save = async () => {
    await store.updateGroup(groupId, { fields });
    void getPubSync()?.sync();
    setEditing(false);
    notify('Gespeichert. Die anderen sehen die Änderung, sobald sie die Liste öffnen.');
  };

  const toggleAdopt = async (next: boolean) => {
    setAdopt(next);
    await store.updateGroup(groupId, { adopt: next });
    if (next) {
      void getPubSync()?.sync();
      notify('Die Mitglieder erscheinen jetzt auch in deinen Kontakten.');
    } else {
      notify('Neue Mitglieder kommen nicht mehr in deine Kontakte. Vorhandene Einträge bleiben stehen.');
    }
  };

  const leave = async () => {
    setConfirm(false);
    setBusy(true);
    const go = navigateLater();
    try {
      const sync = getPubSync();
      if (!sync) throw new Error('Der Dienst ist nicht eingerichtet');
      await sync.leaveGroup(groupId);
      notify('Du hast die Liste verlassen. Dein Eintrag ist bei den anderen verschwunden.');
      go('mehr', 'listen');
    } catch {
      setBusy(false);
      notify('Das Verlassen hat gerade nicht geklappt. Prüfe die Verbindung und versuche es noch einmal.');
    }
  };

  return (
    <Page title={group.name} back={{ href: href('mehr', 'listen'), label: 'Gemeinsame Listen' }}>
      <Section title={countText(members.length + 1)}>
        <ul className="list" data-testid="group-members">
          <li>
            <details className="group">
              <summary>
                <span className="row-title">{memberName(mine)}</span> <span className="small muted">(du)</span>
              </summary>
              <CardFacts card={mine} plain />
            </details>
          </li>
          {members.map((member) => (
            <li key={member.tag}>
              <details className="group">
                <summary>
                  <span className="row-title">{member.name}</span>
                </summary>
                <CardFacts card={member.card} />
              </details>
            </li>
          ))}
        </ul>
        {members.length === 0 && (
          <p className="small muted" style={{ marginTop: 'var(--s-3)' }}>
            Noch bist du allein. Lade die anderen mit dem Link weiter unten ein.
          </p>
        )}
      </Section>

      <Section title="Einladen">
        <div className="stack">
          <p className="small muted">
            Gib diesen Link an alle, die dazugehören. Wer ihn öffnet, trägt sich selbst ein. Höchstens{' '}
            {MAX_GROUP_MEMBERS} Mitglieder.
          </p>
          <ShareLink
            link={buildGroupLink(group.secret)}
            text={`Trag dich in unsere Liste „${group.name}“ ein:`}
            qrLabel="QR-Code mit dem Einladungslink zur Liste"
            testId="group-link"
          />
        </div>
      </Section>

      <Section title="Was die anderen von dir sehen">
        {editing ? (
          <div className="stack">
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name={`group-${groupId}`} />
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={save} disabled={fields.length === 0}>
                Speichern
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setFields(group.fields);
                  setEditing(false);
                }}
              >
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <div className="stack">
            <p data-testid="group-share">{describeShare(group.fields)}</p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                Ändern
              </button>
            </div>
          </div>
        )}
      </Section>

      <Section title="In meinen Kontakten">
        <label className="option">
          <input type="checkbox" checked={adopt} onChange={(event) => void toggleAdopt(event.target.checked)} />
          <span className="option-text">
            <span className="option-title">Mitglieder in meine Kontakte übernehmen</span>
            <span className="option-desc">
              Sie erscheinen dann in deiner Kontaktliste und in der Suche und bleiben von selbst aktuell.
            </span>
          </span>
        </label>
      </Section>

      <div className="actions section">
        <button type="button" className="btn btn-quiet" onClick={() => setConfirm(true)} disabled={busy}>
          Liste verlassen
        </button>
      </div>

      <ConfirmDialog
        open={confirm}
        title="Liste verlassen?"
        confirmLabel="Verlassen"
        danger
        onConfirm={leave}
        onCancel={() => setConfirm(false)}
      >
        <p>
          Dein Eintrag verschwindet bei allen anderen, sobald sie die Liste wieder öffnen. Was jemand schon in sein
          Telefonbuch übernommen hat, bleibt dort stehen.
        </p>
      </ConfirmDialog>
    </Page>
  );
};

type JoinState =
  | { status: 'loading' }
  | { status: 'ok'; id: string; name: string; count: number }
  | { status: 'missing' }
  | { status: 'badlink' }
  | { status: 'offline' };

export const GroupJoinView: React.FC<{ secret: string | undefined }> = ({ secret }) => {
  const { appState, notify } = useAppContext();
  const [state, setState] = useState<JoinState>({ status: 'loading' });
  const [fields, setFields] = useState<string[]>(defaultFields);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isSecret(secret)) {
      setState({ status: 'badlink' });
      return;
    }
    let cancelled = false;
    readGroupInfo(createBoxRequest(getBoxUrl()), secret)
      .then((info) => {
        if (!cancelled) setState(info ? { status: 'ok', ...info } : { status: 'missing' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'offline' });
      });
    return () => {
      cancelled = true;
    };
  }, [secret]);

  const joined = state.status === 'ok' && !!appState.groups?.[state.id];
  useEffect(() => {
    // Schon Mitglied: gleich zur Liste
    if (state.status === 'ok' && joined && !busy) navigate('mehr', 'listen', state.id);
  }, [state, joined, busy]);

  const join = async () => {
    if (state.status !== 'ok' || !isSecret(secret) || fields.length === 0) return;
    setBusy(true);
    const go = navigateLater();
    await store.addGroup({ id: state.id, name: state.name, secret, fields, joinedAt: new Date().toISOString() });
    await getPubSync()?.sync();
    notify(`Du stehst jetzt in der Liste „${state.name}“.`);
    go('mehr', 'listen', state.id);
  };

  const full = state.status === 'ok' && state.count >= MAX_GROUP_MEMBERS;

  return (
    <Page
      title={state.status === 'ok' ? `Liste „${state.name}“` : 'Gemeinsame Liste'}
      lead={state.status === 'ok' ? `${countText(state.count)}. Trag dich ein, dann sehen dich die anderen und du siehst sie.` : undefined}
      back={{ href: href(), label: 'Kontakte' }}
    >
      {state.status === 'loading' && (
        <p className="muted" role="status">
          Die Liste wird geladen …
        </p>
      )}
      {state.status === 'ok' && !joined && full && (
        <p role="status">Diese Liste ist voll. Mehr als {MAX_GROUP_MEMBERS} Mitglieder sind nicht möglich.</p>
      )}
      {state.status === 'ok' && !joined && !full && (
        <Section title="Was sollen die anderen von dir sehen?">
          <div className="stack">
            <SharePicker value={fields} onChange={setFields} myCard={appState.myCard} name="group-join" />
            <p className="small muted">
              Du kannst das später ändern und die Liste jederzeit verlassen. Fehlt etwas auf deiner Karte, trag es
              unter Meine Karte nach.
            </p>
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={join} disabled={busy || fields.length === 0}>
                In die Liste eintragen
              </button>
            </div>
          </div>
        </Section>
      )}
      {state.status === 'missing' && (
        <p role="status">Diese Liste gibt es nicht (mehr). Vielleicht ist der Link unvollständig oder sehr alt.</p>
      )}
      {state.status === 'badlink' && <p role="alert">Dieser Link ist unvollständig. Bitte öffne ihn noch einmal ganz.</p>}
      {state.status === 'offline' && (
        <p className="error" role="alert">
          Die Liste ließ sich gerade nicht laden. Prüfe die Internetverbindung und lade die Seite neu.
        </p>
      )}
    </Page>
  );
};
