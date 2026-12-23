// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigateLater } from './router';

describe('Weiterspringen nach dem Speichern', () => {
  const location = { hash: '' };
  beforeEach(() => {
    location.hash = '#/neu';
    vi.stubGlobal('window', { location });
  });

  it('springt weiter, wenn die Ansicht noch dieselbe ist', () => {
    const go = navigateLater();
    go('kontakt', 'k1');
    expect(location.hash).toBe('/kontakt/k1');
  });

  it('holt niemanden zurück, der inzwischen weitergegangen ist', () => {
    const go = navigateLater();
    location.hash = '#/';
    go('kontakt', 'k1');
    expect(location.hash).toBe('#/');
  });
});
