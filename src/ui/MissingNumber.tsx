/**
 * Hinweis, wenn die Freigabe zwar Nummer oder Adresse vorsieht, die eigene
 * Karte dazu aber noch leer ist: Sonst könnte die andere Person einen nicht
 * erreichen. Die Handynummer lässt sich gleich hier nachtragen.
 */

import { useEffect, useId, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { href } from '../router';
import { isUnreachable } from '../model/fields';

/** Das Formular verschwindet nach dem Absenden, der Tastaturfokus geht deshalb auf die Bestätigung */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** `flush` übernimmt eine getippte Nummer auch dann, wenn man gleich weitertippt, ohne zu speichern */
export function useMissingNumber(fields: string[], who?: string): { hint: React.ReactNode; flush: () => Promise<void> } {
  const { appState } = useAppContext();
  const [draft, setDraft] = useState('');
  const [saved, setSaved] = useState(false);
  const id = useId();

  // Nach einem Wechsel der Freigabe ist die Bestätigung überholt und soll den Fokus nicht noch einmal holen
  const shareKey = fields.join();
  useEffect(() => setSaved(false), [shareKey]);

  const missing = isUnreachable(appState.myCard, fields);
  const number = draft.trim();
  const flush = async () => {
    // Nur, solange das Feld auch zu sehen ist: Nach einem Wechsel der Freigabe soll nichts still gespeichert werden
    if (missing && number && fields.includes('phoneMobile')) await store.updateMyCard({ phoneMobile: number });
  };

  if (!missing) {
    const hint = saved ? (
      <p className="note" data-testid="number-saved" tabIndex={-1} ref={focusOnMount}>
        Deine Nummer steht jetzt auf deiner Karte.
      </p>
    ) : null;
    return { hint, flush };
  }

  const unreachable = `${who || 'Die andere Person'} kann dich so noch nicht erreichen.`;
  const hint = fields.includes('phoneMobile') ? (
    <form
      className="note note-accent"
      data-testid="missing-number"
      onSubmit={(event) => {
        event.preventDefault();
        if (!number) return;
        setSaved(true);
        void flush();
      }}
    >
      <p className="note-title">Deine Handynummer fehlt noch</p>
      <p className="small">{unreachable}</p>
      <div className="field" style={{ marginTop: 'var(--s-3)' }}>
        <label className="field-label" htmlFor={id}>
          Handynummer
        </label>
        <input
          className="input"
          id={id}
          type="tel"
          autoComplete="tel"
          maxLength={200}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </div>
      <div className="actions">
        <button type="submit" className="btn" disabled={!number}>
          Nummer ergänzen
        </button>
      </div>
    </form>
  ) : (
    <div className="note note-accent" data-testid="missing-number">
      <p className="note-title">Mit dieser Freigabe kann man dich noch nicht erreichen</p>
      <p className="small">
        Gib deine Handynummer mit frei oder ergänze die fehlenden Angaben auf deiner Karte.{' '}
        <a href={href('karte')}>Karte ausfüllen</a>
      </p>
    </div>
  );
  return { hint, flush };
}
