/** Einen Kontakt von Hand anlegen */

import { useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { Page } from '../ui/Page';
import { CardForm } from '../ui/CardForm';
import { href, navigateLater } from '../router';
import { contactHint, contactName, displayNameOfCard } from '../model/contact';
import { planImport } from '../model/dedupe';
import { MANUAL_SOURCE_ID, type RemoteCard } from '../types';

export const NewContactView: React.FC = () => {
  const { appState, notify } = useAppContext();
  const [values, setValues] = useState<RemoteCard>({});
  const [saving, setSaving] = useState(false);
  const title = displayNameOfCard(values) || contactHint(values);

  const known = useMemo(() => {
    if (!title) return undefined;
    const [item] = planImport(appState.connections, MANUAL_SOURCE_ID, [{ card: values }]);
    return item?.targetId ? appState.connections[item.targetId] : undefined;
  }, [appState.connections, values, title]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title || saving) return;
    setSaving(true);
    const go = navigateLater();
    const id = await store.createContact(values);
    notify(`${title} ist angelegt.`);
    go('kontakt', id);
  };

  return (
    <Page
      title="Kontakt anlegen"
      back={{ href: href(), label: 'Kontakte' }}
      lead="Diesen Eintrag pflegst du selbst. Lädst du die Person später ein, hält er sich von selbst aktuell."
    >
      <form onSubmit={save} noValidate>
        <CardForm
          values={values}
          onChange={(field, value) => setValues((current) => ({ ...current, [field]: value }))}
          idPrefix="new-"
          foreign
        />
        {known && (
          <p className="note small section" role="status">
            Den gibt es vielleicht schon: <a href={href('kontakt', known.id)}>{contactName(known)}</a>
          </p>
        )}
        <div className="form-bar">
          <button type="submit" className="btn btn-primary" disabled={!title || saving}>
            Anlegen
          </button>
          <a className="btn btn-quiet" href={href()}>
            Abbrechen
          </a>
        </div>
      </form>
    </Page>
  );
};
