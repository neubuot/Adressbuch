import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from '../utils/crypto';
import { createSecret, isSecret, keyTag, type BoxRequest } from '../pub/sealed';
import {
  abandonInvites,
  closeOffer,
  inviteProof,
  loadAwaited,
  loadClosing,
  loadInvites,
  lookupInvite,
  parseAppLink,
  parseInvite,
  patchInvite,
  postAcceptance,
  postOffer,
  putInvite,
  readAcceptances,
  type OpenInvite,
} from './invites';

/** Ablage im Speicher, so einfach wie der echte Dienst */
function memoryBox(): BoxRequest {
  const slots = new Map<string, string>();
  return (async (body: { put?: Record<string, string>; get?: Record<string, string> }) => {
    const put: Record<string, string> = {};
    const got: Record<string, { v: string; data: string }> = {};
    for (const [slot, data] of Object.entries(body.put ?? {})) {
      slots.set(slot, data);
      put[slot] = 'v';
    }
    for (const slot of Object.keys(body.get ?? {})) if (slots.has(slot)) got[slot] = { v: 'v', data: slots.get(slot)! };
    return { put, got };
  }) as unknown as BoxRequest;
}

const invite = (secret: string, more: Partial<OpenInvite> = {}): OpenInvite => ({
  code: 'ABCDEFGH',
  secret,
  tag: 'abcdefghijklmnopqrstuv',
  fields: ['firstName'],
  createdAt: Date.now(),
  expires: Date.now() + 60000,
  ...more,
});

describe('parseInvite', () => {
  const secret = 'abcdefghijklmnopqrstuv';
  const tag = 'ABCDEFGHIJKLMNOPQRSTUV';
  const full = { code: 'ABCDEFGH', key: { secret, tag } };

  it('liest Links, Codes und Schreibweisen', () => {
    expect(parseInvite(`https://adr.sendlabs.de/#/verbinden/ABCDEFGH/${secret}.${tag}`)).toEqual(full);
    expect(parseInvite('https://adr.sendlabs.de/#/verbinden/ABCDEFGH')).toEqual({ code: 'ABCDEFGH' });
    expect(parseInvite(`Verbinde dich mit mir: https://x.de/#/verbinden/ABCDEFGH/${secret}.${tag} Gruß`)).toEqual(full);
    // Abgeschnitten: nicht stillschweigend als kurzen Code behandeln
    expect(parseInvite(`https://x.de/#/verbinden/ABCDEFGH/${secret}.abc`)).toBeNull();
    expect(parseInvite('https://x.de/#/verbinden/ABCDEFGH/')).toEqual({ code: 'ABCDEFGH' });
    expect(parseInvite(' abcd-efgh ')).toEqual({ code: 'ABCDEFGH' });
    expect(parseInvite('abcd efgh')).toEqual({ code: 'ABCDEFGH' });
    expect(parseInvite('{"roomCode":"ABCDEFGH"}')).toEqual({ code: 'ABCDEFGH' });
  });

  it('hält andere Links und Tippfehler nicht für Codes', () => {
    expect(parseInvite('https://adr.sendlabs.de/#/k/abcdefgh12345')).toBeNull();
    expect(parseInvite('ABCDEFG0')).toBeNull();
    expect(parseInvite('ABCDEFG')).toBeNull();
    expect(parseInvite('')).toBeNull();
    expect(parseInvite('https://adr.sendlabs.de/#/verbinden/fuer/x')).toBeNull();
  });

  it('erkennt andere Links der App', () => {
    expect(parseAppLink('https://adr.sendlabs.de/#/k/abc_123')).toEqual(['k', 'abc_123']);
    expect(parseAppLink('https://example.org/')).toBeNull();
  });
});

describe('offene Einladungen', () => {
  beforeEach(() => localStorage.clear());

  it('vergisst abgelaufene und belebt verbrauchte nicht neu', () => {
    const a = createSecret();
    const b = createSecret();
    putInvite(invite(a));
    putInvite(invite(b, { expires: Date.now() - 1 }));
    expect(loadInvites().map((item) => item.secret)).toEqual([a]);
    patchInvite(b, { shared: true });
    expect(loadInvites()).toHaveLength(1);
    // Eine rechtzeitig gegebene Zusage soll auch nach Ablauf noch ankommen
    expect(loadAwaited().map((item) => item.secret).sort()).toEqual([a, b].sort());
  });

  it('merkt beim Ersetzen des Adressbuchs vor, was beim Dienst zu schließen ist', () => {
    const a = createSecret();
    putInvite(invite(a, { posted: Date.now() + 60000 }));
    putInvite(invite(createSecret()));
    abandonInvites();
    expect(loadAwaited()).toEqual([]);
    expect(loadClosing()).toEqual([{ secret: a }]);
  });
});

describe('Angebot und Zusage', () => {
  it('kommen ohne gleichzeitige Anwesenheit an, und nur für eine Person', async () => {
    const box = memoryBox();
    const [host, guest, second] = await Promise.all([generateKeyPair(), generateKeyPair(), generateKeyPair()]);
    const secret = createSecret();
    const tag = await keyTag(host.publicKey);
    const key = { secret, tag };
    expect(await lookupInvite(box, key)).toEqual({ status: 'missing' });
    expect(await postOffer(box, host, invite(secret), 'Anna Muster')).toBe(true);

    const offer = await lookupInvite(box, key);
    expect(offer).toMatchObject({ status: 'open', name: 'Anna Muster', publicKey: host.publicKey });
    expect(await postAcceptance(box, guest, secret, tag, 'Bert')).toBe('ok');
    expect(await postAcceptance(box, second, secret, tag, 'Clara')).toBe('taken');
    expect(await readAcceptances(box, [secret], tag, host.publicKey)).toEqual({
      found: [{ secret, publicKey: guest.publicKey, tag: await keyTag(guest.publicKey), name: 'Bert' }],
      lost: [],
    });

    // Nur noch direkt, etwa weil das Postfach ausgeschaltet wurde
    await closeOffer(box, host, { secret, direct: true });
    expect(await lookupInvite(box, key)).toEqual({ status: 'missing' });
    await closeOffer(box, host, { secret });
    expect(await lookupInvite(box, key)).toEqual({ status: 'closed', publicKey: host.publicKey, name: '' });
    // Vergeben: Es steht dabei, an wen
    const guestTag = await keyTag(guest.publicKey);
    await closeOffer(box, host, { secret, guest: guestTag }, 'Anna');
    expect(await lookupInvite(box, key)).toMatchObject({ status: 'closed', guest: guestTag, name: 'Anna' });
  });

  it('lässt niemanden mit dem Link als einladende Person auftreten', async () => {
    const box = memoryBox();
    const [host, stranger] = await Promise.all([generateKeyPair(), generateKeyPair()]);
    const secret = createSecret();
    const tag = await keyTag(host.publicKey);
    await postOffer(box, host, invite(secret), 'Anna');
    await postOffer(box, stranger, invite(secret), 'Anna');
    expect(await lookupInvite(box, { secret, tag })).toEqual({ status: 'missing' });
    // Das Gerät der einladenden Person bemerkt es und legt das Angebot neu ab
    expect((await readAcceptances(box, [secret], tag, host.publicKey)).lost).toEqual([secret]);
    await closeOffer(box, stranger, { secret });
    expect(await lookupInvite(box, { secret, tag })).toEqual({ status: 'missing' });
  });

  it('bindet den Nachweis an Geheimnis und Leitung', async () => {
    const [a, b] = [createSecret(), createSecret()];
    expect(isSecret(a)).toBe(true);
    expect(await inviteProof(a, 'x')).toBe(await inviteProof(a, 'x'));
    expect(await inviteProof(a, 'x')).not.toBe(await inviteProof(b, 'x'));
    expect(await inviteProof(a, 'x')).not.toBe(await inviteProof(a, 'y'));
  });

  it('meldet abgelaufene Einladungen und einen stummen Dienst', async () => {
    const box = memoryBox();
    const host = await generateKeyPair();
    const secret = createSecret();
    const key = { secret, tag: await keyTag(host.publicKey) };
    await postOffer(box, host, invite(secret, { expires: Date.now() - 1 }), 'Anna');
    expect(await lookupInvite(box, key)).toEqual({ status: 'expired', name: 'Anna' });
    const dead = (async () => {
      throw new Error('aus');
    }) as unknown as BoxRequest;
    expect(await lookupInvite(dead, key)).toEqual({ status: 'unreachable' });
  });
});
