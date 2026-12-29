/**
 * Installation als App und Offline-Betrieb
 */

import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

/** iPhone im Browser: Links landen hier statt in der App auf dem Home-Bildschirm */
export function needsAppHint(): boolean {
  return isIos() && !isStandalone();
}

/** So kommt die App auf dem iPhone auf den Home-Bildschirm */
export const HOME_SCREEN_STEPS = [
  'Öffne diese Seite in Safari.',
  'Tippe unten auf „Teilen“ (das Quadrat mit dem Pfeil nach oben).',
  'Wähle „Zum Home-Bildschirm“ und bestätige mit „Hinzufügen“.',
];

export type InstallState = 'installed' | 'promptable' | 'ios' | 'manual';

export function useInstall(): { state: InstallState; install: () => Promise<boolean> } {
  const [, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const state: InstallState = isStandalone()
    ? 'installed'
    : deferredPrompt
      ? 'promptable'
      : isIos()
        ? 'ios'
        : 'manual';

  const install = async () => {
    if (!deferredPrompt) return false;
    const prompt = deferredPrompt;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    deferredPrompt = null;
    notify();
    return choice.outcome === 'accepted';
  };

  return { state, install };
}

// --- Neue Version ---

let updateReady = false;
const updateListeners = new Set<() => void>();

/** true, sobald eine neuere Fassung der App bereitliegt; sie gilt nach dem Neuladen */
export function useUpdateReady(): boolean {
  const [ready, setReady] = useState(updateReady);
  useEffect(() => {
    const listener = () => setReady(updateReady);
    listener();
    updateListeners.add(listener);
    return () => {
      updateListeners.delete(listener);
    };
  }, []);
  return ready;
}

function watchForUpdate(registration: ServiceWorkerRegistration): void {
  registration.addEventListener('updatefound', () => {
    // Beim allerersten Besuch gibt es noch keine ältere Fassung
    const worker = registration.installing;
    if (!worker || !navigator.serviceWorker.controller) return;
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'activated') return;
      updateReady = true;
      updateListeners.forEach((listener) => listener());
    });
  });
  // Wer die App lange offen lässt, erfährt beim Zurückkehren von einer neuen Fassung
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 3600000) return;
    lastCheck = Date.now();
    void registration.update().catch(() => undefined);
  });
}

const RELOAD_KEY = 'adressbuch.neugeladen';

/**
 * Nach einem Update gibt es Teile der alten Fassung nicht mehr. Fehlt beim
 * Öffnen einer Ansicht ein solcher Teil, hilft einmaliges Neuladen.
 */
export function reloadOnMissingParts(): void {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      if (Date.now() - last < 60000) return;
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    } catch {
      return; // ohne Gedächtnis lieber den Fehler zeigen als endlos neu laden
    }
    event.preventDefault();
    window.location.reload();
  });
}

/**
 * Meldet den Service Worker an, der die App offline verfügbar macht.
 * Nur im gebauten Zustand, damit die Entwicklung nicht aus dem Zwischenspeicher lädt.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker
      .register(new URL('sw.js', document.baseURI))
      .then(watchForUpdate)
      .catch((error) => console.warn('Offline-Betrieb nicht verfügbar', error));
  };
  // Die App startet verzögert; das Ladeereignis kann dann schon vorbei sein
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
