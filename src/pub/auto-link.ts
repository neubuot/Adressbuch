/**
 * Links, die die App von selbst anlegt: einer zum Zeigen der eigenen Karte
 * („Karte zeigen“) und je Feldauswahl einer für Menschen, denen man die eigene
 * Karte zurückgibt. Beide stehen unter „Meine Karte als Link“ und lassen sich
 * dort ändern und zurückziehen.
 */

import { store } from '../store/automerge-store';
import { createUuid } from '../store/migrate';
import { DEFAULT_PRESET_ID, SHARE_PRESETS } from '../model/fields';
import { getOrCreateKeyPair } from '../utils/crypto';
import type { CardLink } from '../types';
import { createSecret, keyTag } from './sealed';
import type { LinkToken } from './pub-sync';

export function defaultLinkFields(): string[] {
  return [...(SHARE_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)?.fields ?? [])];
}

/** Der Link zum Zeigen; der älteste gilt, falls zwei Geräte zugleich einen angelegt haben */
export function findShowLink(links: Record<string, CardLink> | undefined): CardLink | undefined {
  return Object.values(links ?? {})
    .filter((link) => link.purpose === 'show')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
}

let creating: Promise<CardLink> | null = null;

export function ensureShowLink(): Promise<CardLink> {
  const known = findShowLink(store.getDoc().links);
  if (known) return Promise.resolve(known);
  creating ??= create({ label: 'Karte zeigen', purpose: 'show', fields: defaultLinkFields() }).finally(() => {
    creating = null;
  });
  return creating;
}

/** Der Link, über den andere meine zurückgegebene Karte aktuell halten */
export async function ensureReplyLink(fields: string[]): Promise<CardLink> {
  const wanted = [...fields].sort().join();
  const known = Object.values(store.getDoc().links ?? {}).find(
    (link) => link.purpose === 'reply' && [...link.fields].sort().join() === wanted
  );
  return known ?? create({ label: 'Zurückgegebene Karte', purpose: 'reply', fields });
}

async function create(link: Pick<CardLink, 'label' | 'purpose' | 'fields'>): Promise<CardLink> {
  const full: CardLink = { ...link, id: createUuid(), secret: createSecret(), createdAt: new Date().toISOString() };
  await store.addLink(full);
  return full;
}

export async function tokenOf(link: CardLink): Promise<LinkToken> {
  return { secret: link.secret, tag: await keyTag((await getOrCreateKeyPair()).publicKey) };
}
