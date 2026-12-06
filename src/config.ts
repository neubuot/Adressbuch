/**
 * Betriebskonfiguration. Nutzer müssen hier nichts einstellen: Ohne Angaben
 * wird der Vermittlungsdienst unter derselben Adresse wie die App erwartet
 * (Pfad /signal).
 */

/**
 * Adresse des Vermittlungsdienstes.
 * Überschreibbar beim Bauen mit VITE_SIGNALING_URL (z. B. wss://example.org/signal).
 */
export function getSignalingUrl(): string {
  const configured = import.meta.env.VITE_SIGNALING_URL;
  if (configured) return configured;

  const url = new URL('signal', document.baseURI);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.hash = '';
  url.search = '';
  return url.toString();
}

/**
 * Adresse des Postfachs. Ohne Angabe liegt es neben dem Vermittlungsdienst
 * (Pfad /box statt /signal). Überschreibbar beim Bauen mit VITE_BOX_URL.
 */
export function getBoxUrl(): string {
  const configured = import.meta.env.VITE_BOX_URL;
  if (configured) return configured;

  const url = new URL(getSignalingUrl());
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = url.pathname.replace(/signal\/?$/, 'box');
  return url.toString();
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.services.mozilla.com' },
];

/**
 * Server für den direkten Verbindungsaufbau zwischen zwei Geräten.
 * Überschreibbar beim Bauen mit VITE_ICE_SERVERS (JSON-Liste, z. B. mit eigenem TURN-Server).
 */
export function getIceServers(): RTCIceServer[] {
  const configured = import.meta.env.VITE_ICE_SERVERS;
  if (configured) {
    try {
      const parsed = JSON.parse(configured);
      if (Array.isArray(parsed)) return parsed as RTCIceServer[];
    } catch (error) {
      console.warn('VITE_ICE_SERVERS ist kein gültiges JSON, nutze Standard', error);
    }
  }
  return DEFAULT_ICE_SERVERS;
}

/** Link, der die App direkt mit einer Einladung öffnet */
export function buildInviteLink(code: string): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = `/verbinden/${code}`;
  return url.toString();
}

/** Link, unter dem jemand meine Karte ansehen kann. Der Teil hinter # erreicht keinen Server. */
export function buildCardLink(token: string): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = `/k/${token}`;
  return url.toString();
}

/** Einladungslink zu einer gemeinsamen Liste */
export function buildGroupLink(secret: string): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = `/g/${secret}`;
  return url.toString();
}

/** Persönlicher Link, über den jemand seine Postanschrift für einen Anlass nennt */
export function buildRequestLink(token: string): string {
  const url = new URL(document.baseURI);
  url.search = '';
  url.hash = `/a/${token}`;
  return url.toString();
}
