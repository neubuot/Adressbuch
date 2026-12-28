/**
 * Auf dem iPhone öffnen sich Links immer in Safari. Wer die App auf dem
 * Home-Bildschirm hat, landet dort in einem zweiten, leeren Adressbuch.
 * Der Hinweis zeigt, wie die Einladung in die richtige App kommt.
 */

import { useState } from 'react';
import { needsAppHint } from '../pwa';

export const InstalledAppHint: React.FC = () => {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  if (!needsAppHint()) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  return (
    <details className="group section">
      <summary>Die App liegt schon auf deinem Home-Bildschirm?</summary>
      <div className="group-body stack-s small">
        <p>
          Dann nimm die Einladung dort an, sonst entsteht hier ein zweites Adressbuch. Kopiere den Link, öffne die App
          vom Home-Bildschirm, tippe auf <strong>Code scannen</strong> und füge ihn dort ein.
        </p>
        <button type="button" className="btn" onClick={() => void copy()}>
          Einladungslink kopieren
        </button>
        <p role="status">
          {copied === 'yes' && 'Kopiert. Öffne jetzt die App auf dem Home-Bildschirm.'}
          {copied === 'no' && 'Das Kopieren ging nicht. Kopiere die Adresse oben im Browser.'}
        </p>
      </div>
    </details>
  );
};
