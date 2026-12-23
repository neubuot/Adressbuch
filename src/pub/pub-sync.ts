/**
 * Karte als Link und gemeinsame Listen: Abgleich mit dem Dienst.
 *
 * - Eigene Links: Der Stand, den ein Link zeigt, wird im Fach des Links
 *   abgelegt und bei Änderungen an Karte oder Freigabe erneuert.
 * - Fremde Karten, die ich per Link erhalten habe, werden abgeholt und am
 *   zugehörigen Kontakt erneuert.
 * - Gemeinsame Listen: Jedes Mitglied legt seinen Eintrag in einem eigenen
 *   Fach ab. Ein weiteres Fach nennt, wer dazugehört. Diese Mitgliederliste
 *   pflegen alle gemeinsam: Jedes Gerät liest sie, ergänzt sich selbst und
 *   entfernt, wer ausgetreten ist. Geht ein Eintrag der Liste durch
 *   gleichzeitiges Schreiben verloren, trägt ihn der nächste Abgleich nach.
 *
 * Inhalte sind verschlüsselt und signiert (siehe ./sealed). Der Dienst sieht
 * weder Namen noch Angaben, wohl aber, wann und von welcher Netzadresse ein
 * Fach geschrieben oder abgeholt wird.
 */

import { store } from '../store/automerge-store';
import { projectFields, sanitizeRemoteCard } from '../utils/policy';
import { stableHash } from '../utils/hash';
import type { KeyPair } from '../utils/crypto';
import {
  LINK_SOURCE_ID,
  LINK_SOURCE_NAME,
  MAX_GROUP_MEMBERS,
  REPLY_SOURCE_ID,
  REPLY_SOURCE_NAME,
  SCHEMA_VERSION,
  groupSourceId,
  isSchemaCompatible,
  recordKey,
  type GroupMember,
  type RemoteCard,
  type SharedGroup,
} from '../types';
import { contactName, displayNameOfCard } from '../model/contact';
import { isRequestOpen } from '../model/occasion';
import { hasPostalAddress } from '../labels/address';
import { answerSlot, openAnswer, requestSlot } from './requests';
import { freeMarker, openReply, replySlots } from './replies';
import {
  deriveSealedSlot,
  isKeyTag,
  isSecret,
  keyTag,
  openShared,
  openSigned,
  sealShared,
  sealSigned,
  type BoxRequest,
  type SealedSlot,
} from './sealed';

const STATE_KEY = 'adressbuch.fach';
const PUSH_DELAY_MS = 1500;
const PULL_INTERVAL_MS = 5 * 60 * 1000;
/** Fächer verfallen beim Dienst nach 180 Tagen ohne Überschreiben */
const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
/** So oft wird geprüft, ob die Fächer aller Mitglieder noch bestehen */
const FULL_CHECK_MS = 24 * 60 * 60 * 1000;

/** Was dieses Gerät über ein Fach weiß */
interface SlotState {
  /** Vergleichswert des zuletzt gesehenen eigenen Inhalts */
  out?: string;
  /** Stand des Fachs beim Dienst */
  v?: string;
  /** Wann zuletzt geschrieben wurde */
  at?: number;
  /** Zeitstempel des Inhalts im Fach */
  n?: number;
  /** Wann zuletzt alle Mitglieder vollständig geprüft wurden (nur Mitgliederliste) */
  full?: number;
}

function timeOf(iso: string | undefined): number {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? time : 0;
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ohne Speicher gilt der Merker nur für diese Sitzung
  }
}

// --- Lesen ohne eigenes Adressbuch (Ansicht einer Karte, Vorschau einer Liste) ---

export interface LinkToken {
  secret: string;
  tag: string;
}

/** Der Teil des Links hinter /k/: Geheimnis und Kurzform des Schlüssels */
export function parseLinkToken(token: string | undefined): LinkToken | null {
  const [secret, tag, extra] = (token ?? '').split('.');
  if (extra !== undefined || !isSecret(secret) || !isKeyTag(tag)) return null;
  return { secret, tag };
}

export function linkSlot(secret: string): Promise<SealedSlot> {
  return deriveSealedSlot(secret, 'karte');
}

function rosterSlot(secret: string): Promise<SealedSlot> {
  return deriveSealedSlot(secret, 'gruppe|liste');
}

function memberSlot(secret: string, tag: string): Promise<SealedSlot> {
  return deriveSealedSlot(secret, `gruppe|mitglied|${tag}`);
}

/** Kennung einer gemeinsamen Liste (das Fach ihrer Mitgliederliste) */
export async function groupIdOf(secret: string): Promise<string> {
  return (await rosterSlot(secret)).slot;
}

export type LinkCardResult =
  | { status: 'ok'; card: RemoteCard; at: number; slot: string; v: string; publicKey: string }
  /** Der Eigentümer hat die Karte zurückgezogen */
  | { status: 'gone'; slot: string; v: string }
  /** Unter diesem Link liegt nichts (mehr) */
  | { status: 'missing' }
  /** Der Inhalt stammt nicht vom Eigentümer oder lässt sich nicht lesen */
  | { status: 'invalid' }
  /** Die Karte wurde mit einer nicht passenden App-Version angelegt */
  | { status: 'version' };

/** Holt die Karte hinter einem Link und prüft, dass sie vom Eigentümer stammt */
export async function readLinkCard(request: BoxRequest, token: LinkToken, known = ''): Promise<LinkCardResult | null> {
  const target = await linkSlot(token.secret);
  const answer = await request({ get: { [target.slot]: known } });
  const found = answer.got[target.slot];
  if (!found) return known ? null : { status: 'missing' };
  return openLinkCard(target, token, found);
}

/** Prüft und öffnet den Inhalt, der im Fach einer Karte liegt */
async function openLinkCard(target: SealedSlot, token: LinkToken, found: { v: string; data: string }): Promise<LinkCardResult> {
  const opened = await openSigned(target, found.data);
  if (!opened || opened.tag !== token.tag) return { status: 'invalid' };
  if (opened.content.t === 'aus') return { status: 'gone', slot: target.slot, v: found.v };
  if (opened.content.t !== 'karte') return { status: 'invalid' };
  if (!isSchemaCompatible(typeof opened.content.schemaVersion === 'string' ? opened.content.schemaVersion : undefined)) {
    return { status: 'version' };
  }
  return {
    status: 'ok',
    card: sanitizeRemoteCard(opened.content.fields),
    at: numberOf(opened.content.n),
    slot: target.slot,
    v: found.v,
    publicKey: opened.publicKey,
  };
}

interface Roster {
  name: string;
  members: string[];
}

function parseRoster(content: Record<string, unknown> | null): Roster | null {
  if (!content || content.t !== 'liste') return null;
  const members = Array.isArray(content.members) ? content.members.filter(isKeyTag) : [];
  const name = typeof content.name === 'string' ? content.name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) : '';
  return { name, members: [...new Set(members)].slice(0, MAX_GROUP_MEMBERS) };
}

async function readRoster(request: BoxRequest, secret: string): Promise<{ target: SealedSlot; roster: Roster | null }> {
  const target = await rosterSlot(secret);
  const answer = await request({ get: { [target.slot]: '' } });
  const found = answer.got[target.slot];
  return { target, roster: found ? parseRoster(await openShared(target, found.data)) : null };
}

/** Name und Größe einer Liste, bevor man beitritt. null, wenn es sie nicht (mehr) gibt. */
export async function readGroupInfo(
  request: BoxRequest,
  secret: string
): Promise<{ id: string; name: string; count: number } | null> {
  const { target, roster } = await readRoster(request, secret);
  return roster ? { id: target.slot, name: roster.name, count: roster.members.length } : null;
}

// --- Laufender Abgleich ---

interface OwnEntry {
  target: SealedSlot;
  /** `n` ist der Zeitstempel des Stands; alles andere ist der Inhalt */
  content: Record<string, unknown> & { t: string; n: number };
}

/** Vergleichswert eines Inhalts ohne seinen Zeitstempel */
function contentHash(content: Record<string, unknown>): string {
  const rest: Record<string, unknown> = { ...content };
  delete rest.n;
  return stableHash(rest);
}

export class PubSync {
  private state: Record<string, SlotState> = {};
  private queue: Promise<void> = Promise.resolve();
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private pullTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;
  private stopped = true;
  private myTag: Promise<string> | null = null;
  /** Vergleichswert dessen, was zuletzt abgeglichen wurde */
  private lastInput = '';
  /** Antwortfächer je Link; das Ableiten kostet Zeit */
  private replyTargets = new Map<string, SealedSlot[]>();
  private readonly onWake = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void this.sync();
  };

  constructor(
    private request: BoxRequest,
    private keys: KeyPair
  ) {
    try {
      const parsed = JSON.parse(safeGet(STATE_KEY) || '{}');
      if (parsed && typeof parsed === 'object') this.state = parsed as Record<string, SlotState>;
    } catch {
      this.state = {};
    }
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.unsubscribe = store.onChange(() => this.schedule());
    this.pullTimer = setInterval(() => void this.sync(), PULL_INTERVAL_MS);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onWake);
      document.addEventListener('visibilitychange', this.onWake);
    }
    void this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.pushTimer !== null) clearTimeout(this.pushTimer);
    if (this.pullTimer !== null) clearInterval(this.pullTimer);
    this.pushTimer = null;
    this.pullTimer = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onWake);
      document.removeEventListener('visibilitychange', this.onWake);
    }
  }

  private tag(): Promise<string> {
    if (!this.myTag) this.myTag = keyTag(this.keys.publicKey);
    return this.myTag;
  }

  /** Was der Abgleich aus dem Adressbuch braucht; ändert sich das nicht, ist nichts abzulegen */
  private input(): string {
    const doc = store.getDoc();
    return stableHash({
      card: doc.myCard,
      links: doc.links ?? {},
      follows: Object.keys(doc.follows ?? {}),
      groups: Object.values(doc.groups ?? {}).map((group) => [group.id, group.fields, group.changedAt, group.adopt, group.name]),
      occasions: Object.values(doc.occasions ?? {}).map((occasion) => [
        occasion.id,
        occasion.name,
        Object.entries(occasion.entries).map(([id, entry]) => [id, entry.secret, entry.expiresAt, entry.revoked, entry.answer?.at]),
      ]),
    });
  }

  private schedule(): void {
    if (this.stopped || this.pushTimer !== null) return;
    if (this.input() === this.lastInput) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.sync();
    }, PUSH_DELAY_MS);
  }

  /** true, wenn es nichts abzugleichen gibt */
  private idle(): boolean {
    const doc = store.getDoc();
    return (
      Object.keys(doc.links ?? {}).length === 0 &&
      Object.keys(doc.follows ?? {}).length === 0 &&
      Object.keys(doc.groups ?? {}).length === 0 &&
      Object.keys(doc.occasions ?? {}).length === 0
    );
  }

  /** Legt ab, was sich geändert hat, und holt ab, was neu ist */
  sync(): Promise<void> {
    this.queue = this.queue.then(async () => {
      if (store.getBlock() || this.idle()) return;
      try {
        this.lastInput = this.input();
        await this.syncLinks();
        await this.fetchReplies();
        await this.syncFollows();
        for (const group of Object.values(store.getDoc().groups ?? {})) {
          await this.syncGroup(group.id);
        }
        await this.syncOccasions();
        // Der Abgleich selbst kann das Adressbuch ändern (abgeholte Mitglieder)
        this.lastInput = this.input();
      } catch (error) {
        console.warn('Abgleich von Links und Listen gerade nicht möglich', error);
      } finally {
        this.saveState();
      }
    });
    return this.queue;
  }

  private saveState(): void {
    safeSet(STATE_KEY, JSON.stringify(this.state));
  }

  /**
   * Legt eigene Inhalte ab. Vorher wird nachgesehen, was im Fach liegt:
   * Hat ein anderes eigenes Gerät dort einen neueren Stand abgelegt, bleibt
   * er stehen. Wurde das Fach von fremder Hand überschrieben, wird es neu
   * angelegt.
   */
  private async publishOwn(entries: OwnEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const myTag = await this.tag();
    const answer = await this.request({
      get: Object.fromEntries(entries.map((entry) => [entry.target.slot, this.state[entry.target.slot]?.v ?? ''])),
    });
    const puts: Record<string, string> = {};
    const pending = new Map<string, { hash: string; n: number }>();
    const now = Date.now();

    for (const entry of entries) {
      const slot = entry.target.slot;
      const hash = contentHash(entry.content);
      const known = this.state[slot] ?? {};
      const found = answer.got[slot];
      let write: boolean;
      if (found) {
        const opened = await openSigned(entry.target, found.data);
        const theirs = opened && opened.tag === myTag ? opened.content : null;
        const theirN = theirs ? numberOf(theirs.n) : 0;
        if (theirs && theirN > entry.content.n) {
          // Ein anderes eigenes Gerät war schneller und ist neuer
          this.state[slot] = { ...known, out: 'neuer', v: found.v, at: now, n: theirN };
          continue;
        }
        if (theirs && contentHash(theirs) === hash) {
          this.state[slot] = { ...known, out: hash, v: found.v, at: now, n: theirN };
          continue;
        }
        write = true;
      } else if (known.v === undefined) {
        write = true;
      } else {
        const outdated = now - (known.at ?? 0) > REFRESH_MS;
        write = entry.content.n >= (known.n ?? 0) && (known.out !== hash || outdated);
      }
      if (!write) continue;
      puts[slot] = await sealSigned(entry.target, this.keys, entry.content);
      pending.set(slot, { hash, n: entry.content.n });
    }

    if (pending.size === 0) return;
    const written = await this.request({ put: puts });
    for (const [slot, info] of pending) {
      const v = written.put[slot];
      if (!v) continue;
      this.state[slot] = { ...(this.state[slot] ?? {}), out: info.hash, v, at: now, n: info.n };
    }
  }

  private async syncLinks(): Promise<void> {
    const doc = store.getDoc();
    const entries: OwnEntry[] = [];
    for (const link of Object.values(doc.links ?? {})) {
      entries.push({
        target: await linkSlot(link.secret),
        content: {
          t: 'karte',
          n: Math.max(timeOf(doc.myCard.updatedAt), timeOf(link.changedAt), timeOf(link.createdAt)),
          schemaVersion: SCHEMA_VERSION,
          fields: projectFields(doc.myCard, link.fields),
        },
      });
    }
    await this.publishOwn(entries);
  }

  /** Holt nur zurückgeschickte Karten ab (für die Ansicht, die gerade gezeigt wird) */
  collectReplies(): Promise<void> {
    this.queue = this.queue.then(async () => {
      if (store.getBlock()) return;
      try {
        await this.fetchReplies();
      } catch (error) {
        console.warn('Zurückgeschickte Karten gerade nicht abholbar', error);
      } finally {
        this.saveState();
      }
    });
    return this.queue;
  }

  private async fetchReplies(): Promise<void> {
    // Links für zurückgegebene Karten kennt nur der jeweilige Empfänger; dorthin antwortet niemand
    const links = Object.values(store.getDoc().links ?? {}).filter((link) => link.purpose !== 'reply');
    if (links.length === 0) return;
    const targets: Array<{ target: SealedSlot; label: string }> = [];
    for (const link of links) {
      let slots = this.replyTargets.get(link.secret);
      if (!slots) {
        slots = await replySlots(link.secret);
        this.replyTargets.set(link.secret, slots);
      }
      for (const target of slots) targets.push({ target, label: link.label });
    }
    const answer = await this.request({
      get: Object.fromEntries(targets.map(({ target }) => [target.slot, this.state[target.slot]?.v ?? ''])),
    });
    const cleared: Record<string, string> = {};
    const linked: string[] = [];
    for (const { target, label } of targets) {
      const found = answer.got[target.slot];
      if (!found) continue;
      const content = await openShared(target, found.data);
      if (content?.t === 'leer') {
        this.state[target.slot] = { v: found.v };
        continue;
      }
      const reply = await openReply(target, this.keys, found.data);
      // Erst sichern, dann das Fach leeren: So geht keine Karte verloren
      if (reply && !(await store.addReceived({ ...reply, at: Date.now(), label }))) continue;
      if (reply?.link) linked.push(reply.id);
      cleared[target.slot] = await freeMarker(target);
    }
    if (Object.keys(cleared).length === 0) return;
    const written = await this.request({ put: cleared });
    for (const [slot, v] of Object.entries(written.put)) this.state[slot] = { v };
    // Diese Karte wurde schon übernommen, nun hält der Absender sie selbst aktuell:
    // kein zweites Mal fragen, der vorhandene Kontakt folgt ab jetzt dem Link
    for (const id of linked) {
      const key = recordKey(REPLY_SOURCE_ID, id);
      const contact = Object.values(store.getDoc().connections).find((connection) => connection.records?.[key]);
      if (contact) await this.acceptReceived(id, contact.id);
    }
  }

  /**
   * Übernimmt eine zurückgeschickte Karte in die Kontakte. Hält der Absender
   * sie über einen Link aktuell, folgt der Kontakt künftig diesem Link.
   */
  async acceptReceived(id: string, targetId?: string): Promise<string | null> {
    const received = store.getDoc().received?.[id];
    if (!received) return null;
    const externalId = received.link ? (await linkSlot(received.link.secret)).slot : received.id;
    const result = await store.upsertSourceCards(
      received.link
        ? { id: LINK_SOURCE_ID, kind: 'link', name: LINK_SOURCE_NAME }
        : { id: REPLY_SOURCE_ID, kind: 'link', name: REPLY_SOURCE_NAME },
      [{ externalId, card: received.card, ...(targetId ? { targetId } : {}) }]
    );
    if (received.link) {
      await store.addFollow({
        id: externalId,
        secret: received.link.secret,
        tag: received.link.tag,
        addedAt: new Date().toISOString(),
      });
      void this.sync();
    }
    await store.dropReceived(id);
    return result.ids[0] ?? targetId ?? null;
  }

  private async syncFollows(): Promise<void> {
    // Alle Karten in einer Anfrage, damit viele übernommene Karten den Dienst nicht belasten
    const follows = Object.values(store.getDoc().follows ?? {}).filter((follow) => !follow.gone);
    if (follows.length === 0) return;
    const targets = new Map<string, SealedSlot>();
    for (const follow of follows) targets.set(follow.id, await linkSlot(follow.secret));
    const answer = await this.request({
      get: Object.fromEntries(follows.map((follow) => [targets.get(follow.id)!.slot, this.state[follow.id]?.v ?? ''])),
    });
    for (const follow of follows) {
      const target = targets.get(follow.id)!;
      const found = answer.got[target.slot];
      if (!found) continue;
      const result = await openLinkCard(target, follow, found);
      if (result.status === 'missing' || result.status === 'invalid' || result.status === 'version') continue;
      if (result.status === 'gone') {
        await store.updateFollow(follow.id, { gone: true });
      } else if (result.at >= (follow.at ?? 0)) {
        await store.upsertSourceCards(
          { id: LINK_SOURCE_ID, kind: 'link', name: LINK_SOURCE_NAME },
          [{ externalId: follow.id, card: result.card }]
        );
        await store.updateFollow(follow.id, { at: result.at });
      }
      // Erst übernehmen, dann als gelesen merken
      this.state[follow.id] = { ...(this.state[follow.id] ?? {}), v: result.v };
    }
  }

  private async syncGroup(groupId: string): Promise<void> {
    const group = store.getDoc().groups?.[groupId];
    if (!group) return;
    const myTag = await this.tag();
    const now = Date.now();
    const { target, roster } = await readRoster(this.request, group.secret);
    const known = this.state[target.slot] ?? {};
    const cached: Record<string, GroupMember> = { ...(group.members ?? {}) };

    // Wer könnte dazugehören: wer in der Liste steht und wen dieses Gerät schon kennt
    const candidates = [...new Set([...(roster?.members ?? []), ...Object.keys(cached)])].filter((tag) => tag !== myTag);
    const full = now - (known.full ?? 0) > FULL_CHECK_MS;
    const slots = new Map<string, SealedSlot>();
    for (const tag of candidates) slots.set(tag, await memberSlot(group.secret, tag));
    const answer =
      candidates.length > 0
        ? await this.request({
            get: Object.fromEntries(
              candidates.map((tag) => {
                const slot = slots.get(tag)!.slot;
                return [slot, full ? '' : (this.state[slot]?.v ?? '')];
              })
            ),
          })
        : { put: {}, got: {} };

    const members: Record<string, GroupMember> = {};
    // Als gelesen gilt ein Fach erst, wenn die Mitglieder gespeichert sind. Bricht der
    // Abgleich vorher ab, holt der nächste Lauf dieselben Fächer noch einmal.
    const seen = new Map<string, string | null>();
    for (const tag of candidates) {
      const memberTarget = slots.get(tag)!;
      const found = answer.got[memberTarget.slot];
      if (!found) {
        // Unverändert, sofern das Fach schon einmal gesehen wurde und nicht vollständig geprüft wird
        if (!full && this.state[memberTarget.slot]?.v !== undefined && cached[tag]) members[tag] = cached[tag];
        else seen.set(memberTarget.slot, null);
        continue;
      }
      seen.set(memberTarget.slot, found.v);
      const opened = await openSigned(memberTarget, found.data);
      // Nur der Inhaber dieses Schlüssels darf in sein Fach schreiben
      if (!opened || opened.tag !== tag) {
        if (cached[tag]) members[tag] = cached[tag];
        continue;
      }
      if (opened.content.t !== 'mitglied') continue; // ausgetreten
      if (!isSchemaCompatible(typeof opened.content.schemaVersion === 'string' ? opened.content.schemaVersion : undefined)) {
        if (cached[tag]) members[tag] = cached[tag];
        continue;
      }
      const at = numberOf(opened.content.n);
      members[tag] = cached[tag] && cached[tag].at > at ? cached[tag] : { card: sanitizeRemoteCard(opened.content.fields), at };
    }

    // Eigenen Eintrag ablegen
    const doc = store.getDoc();
    await this.publishOwn([
      {
        target: await memberSlot(group.secret, myTag),
        content: {
          t: 'mitglied',
          n: Math.max(timeOf(doc.myCard.updatedAt), timeOf(group.changedAt), timeOf(group.joinedAt)),
          schemaVersion: SCHEMA_VERSION,
          fields: projectFields(doc.myCard, group.fields),
        },
      },
    ]);

    // Mitgliederliste nachführen: alle, deren Eintrag besteht, und ich
    const wanted = [...new Set([...Object.keys(members), myTag])].sort().slice(0, MAX_GROUP_MEMBERS);
    const name = roster?.name || group.name;
    const same =
      !!roster && roster.name === name && roster.members.length === wanted.length && [...roster.members].sort().join() === wanted.join();
    if (!same) {
      await this.request({ put: { [target.slot]: await sealShared(target, { t: 'liste', name, members: wanted }) } });
    }
    if (roster?.name && roster.name !== group.name) await store.updateGroup(groupId, { name: roster.name });
    await store.setGroupMembers(groupId, members);
    if (group.adopt) await this.adoptMembers({ ...group, name }, members);

    for (const [slot, v] of seen) {
      if (v === null) delete this.state[slot];
      else this.state[slot] = { v };
    }
    this.state[target.slot] = { ...known, full: full ? now : known.full };
  }

  private async adoptMembers(group: SharedGroup, members: Record<string, GroupMember>): Promise<void> {
    await store.upsertSourceCards(
      { id: groupSourceId(group.id), kind: 'group', name: `Liste: ${group.name}` },
      Object.entries(members).map(([tag, member]) => ({ externalId: tag, card: member.card }))
    );
  }

  /**
   * Anlässe: legt die offenen Anfragen ab und holt die Antworten der Gäste.
   */
  private async syncOccasions(): Promise<void> {
    const doc = store.getDoc();
    const now = Date.now();
    const from = displayNameOfCard(doc.myCard);
    const open: Array<{ occasionId: string; connectionId: string; secret: string }> = [];
    const entries: OwnEntry[] = [];

    for (const occasion of Object.values(doc.occasions ?? {})) {
      for (const [connectionId, entry] of Object.entries(occasion.entries)) {
        const connection = doc.connections[connectionId];
        if (!connection || !entry.secret || !isRequestOpen(entry, now)) continue;
        open.push({ occasionId: occasion.id, connectionId, secret: entry.secret });
        entries.push({
          target: await requestSlot(entry.secret),
          content: {
            t: 'anfrage',
            n: timeOf(entry.askedAt),
            schemaVersion: SCHEMA_VERSION,
            from,
            occasion: occasion.name,
            to: contactName(connection),
            expires: entry.expiresAt ?? '',
            // Nur die Tatsache, nie die Anschrift selbst
            have: connection.kind !== 'local' && hasPostalAddress(connection.remoteCard),
          },
        });
      }
    }
    await this.publishOwn(entries);
    if (open.length === 0) return;

    const targets = new Map<string, SealedSlot>();
    for (const item of open) targets.set(item.secret, await answerSlot(item.secret));
    const answer = await this.request({
      get: Object.fromEntries(open.map((item) => {
        const slot = targets.get(item.secret)!.slot;
        return [slot, this.state[slot]?.v ?? ''];
      })),
    });

    for (const item of open) {
      const target = targets.get(item.secret)!;
      const found = answer.got[target.slot];
      if (!found) continue;
      const opened = await openAnswer(target, this.keys, found.data);
      if (!opened) {
        this.state[target.slot] = { v: found.v };
        continue;
      }
      // Die Uhr des Gastes kann falsch gehen: nie in der Zukunft
      const at = Math.min(opened.n > 0 ? opened.n : now, now);
      await store.setOccasionAnswer(item.occasionId, item.connectionId, {
        mode: opened.mode,
        at,
        ...(opened.address ? { address: opened.address } : {}),
      });

      // Der Gast hält seine Karte künftig über einen Link aktuell: am gefragten Kontakt verknüpfen
      if (opened.mode === 'link' && opened.link) {
        const connection = store.getDoc().connections[item.connectionId];
        const result = await readLinkCard(this.request, opened.link);
        if (connection && connection.kind === 'local' && result && result.status === 'ok' && !store.getDoc().follows?.[result.slot]) {
          await store.upsertSourceCards(
            { id: LINK_SOURCE_ID, kind: 'link', name: LINK_SOURCE_NAME },
            [{ externalId: result.slot, card: result.card, targetId: item.connectionId }]
          );
          await store.addFollow({
            id: result.slot,
            secret: opened.link.secret,
            tag: opened.link.tag,
            addedAt: new Date().toISOString(),
            at: result.at,
          });
          this.state[result.slot] = { ...(this.state[result.slot] ?? {}), v: result.v };
        }
      }
      // Erst jetzt als gelesen merken: Bricht das Verknüpfen ab, wird es beim nächsten Mal nachgeholt
      this.state[target.slot] = { v: found.v };
    }
  }

  /** Zieht die Bitte an einen Kontakt zurück: Der Link nimmt keine Antwort mehr an */
  async revokeRequest(occasionId: string, connectionId: string): Promise<void> {
    const entry = store.getDoc().occasions?.[occasionId]?.entries[connectionId];
    if (!entry) return;
    if (entry.secret && !entry.revoked) {
      const target = await requestSlot(entry.secret);
      await this.request({ put: { [target.slot]: await sealSigned(target, this.keys, { t: 'aus', n: Date.now() }) } });
      delete this.state[target.slot];
      this.saveState();
    }
    await store.revokeOccasionRequest(occasionId, connectionId);
  }

  /** Löscht einen Anlass. Offene Links nehmen danach keine Antwort mehr an. */
  async removeOccasion(occasionId: string): Promise<void> {
    const occasion = store.getDoc().occasions?.[occasionId];
    if (!occasion) return;
    const puts: Record<string, string> = {};
    for (const entry of Object.values(occasion.entries)) {
      if (!entry.secret || !isRequestOpen(entry)) continue;
      const target = await requestSlot(entry.secret);
      puts[target.slot] = await sealSigned(target, this.keys, { t: 'aus', n: Date.now() });
      delete this.state[target.slot];
    }
    if (Object.keys(puts).length > 0) await this.request({ put: puts });
    this.saveState();
    await store.removeOccasion(occasionId);
  }

  /** Zieht einen eigenen Link zurück: Wer ihn öffnet, sieht danach nichts mehr */
  async revokeLink(id: string): Promise<void> {
    const link = store.getDoc().links?.[id];
    if (!link) return;
    const target = await linkSlot(link.secret);
    await this.request({ put: { [target.slot]: await sealSigned(target, this.keys, { t: 'aus', n: Date.now() }) } });
    delete this.state[target.slot];
    this.saveState();
    await store.removeLink(id);
  }

  /** Verlässt eine gemeinsame Liste: Der eigene Eintrag verschwindet bei allen */
  async leaveGroup(id: string): Promise<void> {
    const group = store.getDoc().groups?.[id];
    if (!group) return;
    const myTag = await this.tag();
    const mine = await memberSlot(group.secret, myTag);
    await this.request({ put: { [mine.slot]: await sealSigned(mine, this.keys, { t: 'aus', n: Date.now() }) } });
    const { target, roster } = await readRoster(this.request, group.secret);
    if (roster && roster.members.includes(myTag)) {
      const members = roster.members.filter((tag) => tag !== myTag);
      await this.request({ put: { [target.slot]: await sealShared(target, { t: 'liste', name: roster.name, members }) } });
    }
    delete this.state[mine.slot];
    delete this.state[target.slot];
    this.saveState();
    await store.removeGroup(id);
  }
}

let current: PubSync | null = null;

export function setPubSync(sync: PubSync | null): void {
  current?.stop();
  current = sync;
}

export function getPubSync(): PubSync | null {
  return current;
}

/** Der Abgleich steht kurz nach dem Öffnen der Seite noch nicht bereit */
export async function waitForPubSync(): Promise<PubSync | null> {
  for (let i = 0; i < 25; i++) {
    if (current) return current;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}
