/**
 * Wer gerade direkt verbunden ist. Das ist Zustand dieses Geräts und dieser
 * Sitzung: Er steht nicht im Adressbuch, wird nicht gespeichert und nicht
 * zwischen den eigenen Geräten abgeglichen.
 *
 * Ein Kontakt kann mit mehreren Geräten zugleich verbunden sein. Er gilt als
 * verbunden, solange mindestens eine Verbindung steht.
 */

const links = new Map<string, number>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of Array.from(listeners)) listener();
}

/** Eine Verbindung zu diesem Kontakt steht */
export function enterPresence(connectionId: string): void {
  const count = links.get(connectionId) ?? 0;
  links.set(connectionId, count + 1);
  if (count === 0) notify();
}

/** Eine Verbindung zu diesem Kontakt ist beendet */
export function leavePresence(connectionId: string): void {
  const count = links.get(connectionId) ?? 0;
  if (count <= 1) {
    if (links.delete(connectionId)) notify();
  } else {
    links.set(connectionId, count - 1);
  }
}

export function isOnline(connectionId: string): boolean {
  return links.has(connectionId);
}

export function onPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Nach dem Beenden aller Verbindungen */
export function resetPresence(): void {
  if (links.size === 0) return;
  links.clear();
  notify();
}
