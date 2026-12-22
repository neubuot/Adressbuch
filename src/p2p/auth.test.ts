import { describe, it, expect } from 'vitest';
import { authText, fingerprintOfSdp, type AuthParty } from './auth';

const party = (name: string, line = `sha-256 ${name}`): AuthParty => ({ pubKey: `key-${name}`, nonce: `nonce-${name}`, line });

describe('Identitätsnachweis', () => {
  it('liest genau einen Prüfwert aus der Verbindungsbeschreibung', () => {
    expect(fingerprintOfSdp('v=0\r\na=fingerprint:sha-256 ab:cd\r\nm=application\r\n')).toBe('sha-256 AB:CD');
    expect(fingerprintOfSdp('a=fingerprint:sha-256 AB:CD\r\nm=x\r\na=fingerprint:SHA-256 ab:cd\r\n')).toBe('sha-256 AB:CD');
  });

  it('nimmt keine Beschreibung mit mehreren oder ohne Prüfwert', () => {
    expect(fingerprintOfSdp('a=fingerprint:sha-256 AB\r\na=fingerprint:sha-256 CD\r\n')).toBeNull();
    expect(fingerprintOfSdp('v=0\r\n')).toBeNull();
    expect(fingerprintOfSdp(undefined)).toBeNull();
  });

  it('eine zurückgespiegelte Unterschrift passt nicht', () => {
    const me = party('A');
    // Der Angreifer gibt meinen Schlüssel als seinen aus, seine Leitung ist aber eine andere
    const mirror = { ...me, line: 'sha-256 M' };
    expect(authText(me, mirror)).not.toBe(authText(mirror, me));
  });

  it('eine weitergereichte Unterschrift passt nicht', () => {
    const a = party('A');
    const b = party('B');
    const signedByB = authText(b, { ...a, line: 'sha-256 M2' });
    const expectedByA = authText({ ...b, line: 'sha-256 M1' }, a);
    expect(signedByB).not.toBe(expectedByA);
  });
});
