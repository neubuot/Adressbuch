import { describe, it, expect } from 'vitest';
import { birthdayMessage, channelsFor, describeOwnChange } from './message';
import { toneOf, TONES } from './contact';

describe('Nachrichten vorbereiten', () => {
  it('bietet nur Wege an, für die Angaben da sind', () => {
    expect(channelsFor({})).toEqual([]);
    expect(channelsFor({ emailWork: 'a+b@example.org' })).toEqual([
      { id: 'mail', label: 'E-Mail', href: 'mailto:a%2Bb@example.org' },
    ]);
    expect(channelsFor({ phoneMobile: '0171 234567' }).map((c) => c.id)).toEqual(['whatsapp', 'sms']);
    // Ohne Vorwahl ist nicht klar, in welchem Land: kein WhatsApp
    expect(channelsFor({ phoneMobile: '171234567' }).map((c) => c.id)).toEqual(['sms']);
  });

  it('kodiert Nummer und Text', () => {
    const [whatsapp, sms, mail] = channelsFor({ phoneMobile: '0171 / 23-45 67', emailPrivate: 'a@b.de' }, 'Hallo & bis bald', 'Gruß');
    expect(whatsapp.href).toBe('https://wa.me/49171234567?text=Hallo%20%26%20bis%20bald');
    expect(sms.href).toBe('sms:+49171234567?&body=Hallo%20%26%20bis%20bald');
    expect(mail.href).toBe('mailto:a@b.de?subject=Gru%C3%9F&body=Hallo%20%26%20bis%20bald');
  });

  it('eine Adresse kann keine weiteren Empfänger oder Felder einschmuggeln', () => {
    const [mail] = channelsFor({ emailPrivate: 'a@b.de?bcc=x@y.de&body=boese' });
    expect(mail.href).not.toContain('?bcc');
    expect(mail.href).not.toContain('&');
  });

  it('nennt runde Geburtstage', () => {
    expect(birthdayMessage('Anna', 50)).toContain('zum 50. Geburtstag');
    expect(birthdayMessage('Anna', 51)).toContain('Hallo Anna, alles Liebe zum Geburtstag!');
    expect(birthdayMessage('')).toMatch(/^Hallo, /);
  });

  it('erkennt mitteilenswerte Änderungen an der eigenen Karte', () => {
    const before = { firstName: 'Otto', phoneMobile: '1', street: 'Alt', city: 'Passau' };
    expect(describeOwnChange(before, before)).toBe('');
    expect(describeOwnChange(before, { ...before, phoneMobile: '2' })).toBe('eine neue Nummer');
    expect(describeOwnChange(before, { ...before, phoneMobile: '2', street: 'Neu' })).toBe('eine neue Nummer und eine neue Adresse');
    // Zum ersten Mal eingetragen oder nur gelöscht: nichts mitzuteilen
    expect(describeOwnChange(before, { ...before, emailPrivate: 'a@b.de' })).toBe('');
    expect(describeOwnChange(before, { ...before, phoneMobile: '' })).toBe('');
  });

  it('der Farbton hängt nur vom Namen ab', () => {
    expect(toneOf('Anna Muster')).toBe(toneOf(' anna muster '));
    for (const name of ['', 'Ä', '😀 Test', 'x'.repeat(500)]) {
      expect(toneOf(name)).toBeGreaterThanOrEqual(0);
      expect(toneOf(name)).toBeLessThan(TONES);
    }
  });
});
