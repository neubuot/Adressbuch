/**
 * Kleine Navigation über den Teil der Adresse hinter dem #.
 * So funktionieren Zurück-Taste, Lesezeichen und Einladungslinks,
 * ohne dass der Server etwas davon wissen muss.
 */

import { useEffect, useState } from 'react';

export function parseHash(hash: string): string[] {
  return hash
    .replace(/^#\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

export function href(...segments: string[]): string {
  return '#/' + segments.map(encodeURIComponent).join('/');
}

/** Meldet, dass die gerade gezeigte Ansicht noch einmal von vorn beginnen soll */
export const RESTART_EVENT = 'adressbuch:von-vorn';

export function navigate(...segments: string[]): void {
  const target = href(...segments);
  // Dieselbe Adresse löst im Browser nichts aus, etwa „Einladen“ gleich nach einer Verbindung
  if (window.location.hash === target) window.dispatchEvent(new Event(RESTART_EVENT));
  else window.location.hash = target.slice(1);
}

/**
 * Für Ansichten, die erst speichern und dann weiterspringen: Die Rückgabe
 * springt nur, wenn die Person inzwischen nicht selbst weitergegangen ist.
 *
 *   const go = navigateLater();
 *   await speichern();
 *   go('kontakt', id);
 */
export function navigateLater(): (...segments: string[]) => void {
  const start = window.location.hash;
  return (...segments) => {
    if (window.location.hash === start) navigate(...segments);
  };
}

export function replaceRoute(...segments: string[]): void {
  const url = new URL(window.location.href);
  url.hash = href(...segments).slice(1);
  window.history.replaceState(null, '', url);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function useRoute(): string[] {
  const [segments, setSegments] = useState<string[]>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = (event: HashChangeEvent) => {
      setSegments(parseHash(window.location.hash));
      // Hin und sofort zurück: Die Adresse ist wieder dieselbe, die Ansicht soll trotzdem neu beginnen
      if (event.newURL && new URL(event.newURL).hash !== window.location.hash) window.dispatchEvent(new Event(RESTART_EVENT));
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return segments;
}
