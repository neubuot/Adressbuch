import { describe, expect, it } from 'vitest';
import { SHARE_PRESETS, describeVisible, isUnreachable } from './fields';

const phone = SHARE_PRESETS.find((preset) => preset.id === 'namePhone')!.fields as string[];
const all = SHARE_PRESETS.find((preset) => preset.id === 'private')!.fields as string[];

describe('was bei einer Freigabe wirklich ankommt', () => {
  it('nennt nur ausgefüllte Angaben', () => {
    expect(describeVisible({ firstName: 'Anna', lastName: 'Muster' }, phone)).toBe('Name');
    expect(describeVisible({ firstName: 'Anna', phoneMobile: '0171', emailPrivate: 'a@b.de' }, phone)).toBe('Name und Handynummer');
    expect(describeVisible({ firstName: 'Anna', street: 'Weg', city: 'Ulm', phoneMobile: '0171' }, all)).toBe('Name, Handynummer und Adresse');
    expect(describeVisible({ firstName: 'Anna', phoneMobile: '  ' }, phone)).toBe('Name');
    expect(describeVisible({}, phone)).toBe('noch nichts');
  });

  it('meldet eine fehlende Nummer nur, wenn sie freigegeben werden sollte', () => {
    expect(isUnreachable({ firstName: 'Anna' }, phone)).toBe(true);
    expect(isUnreachable({ firstName: 'Anna', phoneMobile: '0171' }, phone)).toBe(false);
    expect(isUnreachable({ firstName: 'Anna', emailPrivate: 'a@b.de' }, all)).toBe(false);
    expect(isUnreachable({ firstName: 'Anna' }, ['firstName', 'lastName'])).toBe(false);
  });
});
