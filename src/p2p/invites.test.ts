import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from '../utils/crypto';
import { createSecret, keyTag, type BoxRequest } from '../pub/sealed';
import {
  closeOffer,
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
  fields: ['firstName'],
  createdAt: Date.now(),
  expires: Date.now() + 60000,
  ...more,
});

describe('parseInvite', () => {
  const secret = 'abcdefghijklmnopqrstuv';

  it('liest Links, Codes und Schreibweisen', () => {
    expect(parseInvite(`https://adr.sendlabs.de/#/verbinden/ABCDEFGH/${secret}`)).toEqual({ code: 'ABCDEFGH', secret });
    expect(parseInvite('https://adr.sendlabs.de/#/verbinden/ABCDEFGH')).toEqual({ code: 'ABCDEFGH' });
    expect(parseInvite(`Verbinde dich mit mir: https://x.de/#/verbinden/ABCDEFGH/${secret} Gruß`)).toEqual({ code: 'ABCDEFGH', secret });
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
  });
});

describe('Angebot und Zusage', () => {
  it('kommen ohne gleichzeitige Anwesenheit an, und nur für eine Person', async () => {
    const box = memoryBox();
    const [host, guest, second] = await Promise.all([generateKeyPair(), generateKeyPair(), generateKeyPair()]);
    const secret = createSecret();
    expect(await lookupInvite(box, secret)).toEqual({ status: 'missing' });
    expect(await postOffer(box, host, invite(secret), 'Anna Muster')).toBe(true);

    const offer = await lookupInvite(box, secret);
    expect(offer).toMatchObject({ status: 'open', name: 'Anna Muster', publicKey: host.publicKey });
    const tag = await keyTag(host.publicKey);
    expect(await postAcceptance(box, guest, secret, tag, 'Bert')).toBe('ok');
    expect(await postAcceptance(box, second, secret, tag, 'Clara')).toBe('taken');
    expect(await readAcceptances(box, [secret], tag, host.publicKey)).toEqual([
      { secret, publicKey: guest.publicKey, name: 'Bert' },
    ]);

    await closeOffer(box, host, secret);
    expect(await lookupInvite(box, secret)).toEqual({ status: 'closed' });
  });

  it('meldet abgelaufene Einladungen und einen stummen Dienst', async () => {
    const box = memoryBox();
    const host = await generateKeyPair();
    const secret = createSecret();
    await postOffer(box, host, invite(secret, { expires: Date.now() - 1 }), 'Anna');
    expect(await lookupInvite(box, secret)).toEqual({ status: 'expired', name: 'Anna' });
    const dead = (async () => {
      throw new Error('aus');
    }) as unknown as BoxRequest;
    expect(await lookupInvite(dead, secret)).toEqual({ status: 'unreachable' });
  });
});
