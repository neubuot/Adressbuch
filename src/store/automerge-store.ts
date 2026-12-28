/**
 * Automerge-Store mit Dexie-Persistenz
 */

import * as Automerge from '@automerge/automerge';
import { db, type StoredDocument } from './db';
import { forgetChanges, noteChange, openChanges } from './journal';
import {
  ADDRESS_CARD_FIELDS,
  SHARED_FIELDS,
  CONTACT_PRIVATE_FIELDS,
  LEGACY_SOURCE_ID,
  LINK_SOURCE_ID,
  groupSourceId,
  MANUAL_SOURCE_ID,
  SCHEMA_VERSION,
  INTRO_MAX_AGE_DAYS,
  createEmptyCard,
  pairKey,
  recordKey,
  type ActivityEntry,
  type CardFollow,
  type CardLink,
  type GroupMember,
  type Occasion,
  type OccasionAnswer,
  type SharedGroup,
  type AddressCard,
  type AppState,
  type Connection,
  type ContactPrivate,
  type ImportSource,
  type MergedContact,
  type ReceivedCard,
  type RemoteCard,
  type SourceRecord,
  type TrustSetup,
} from '../types';
import { manualOverrides, mergeRecords } from '../model/merge';
import type { IncomingContact } from '../model/dedupe';
import { createUuid, isFromNewerApp, migrateState, needsMigration } from './migrate';
import { isExpired, keepFields, sanitizeRemoteCard, sanitizeStamp, shareStamp, type ShareLimit } from '../utils/policy';
import { isCardField } from '../model/fields';
import { PHOTO_FIELD, isPhoto } from '../model/photo';
import { createVaultKey, MAX_TRUSTED, MIN_TRUSTED } from '../trust/vault';
import { displayNameOfCard } from '../model/contact';

/** Wie viele Einträge die Änderungsübersicht höchstens behält */
const MAX_ACTIVITY_ENTRIES = 300;
/** So viele zurückgeschickte Karten können auf eine Entscheidung warten */
const MAX_RECEIVED = 100;

/**
 * Warum der Store nicht beschreibbar ist:
 * - `newer`: Die Daten stammen von einer neueren App-Version.
 * - `unreadable`: Die gespeicherten Daten konnten nicht gelesen werden.
 * - `replaced`: In einem anderen Fenster wurde eine Sicherung eingespielt.
 * In allen Fällen wird nichts überschrieben.
 */
export type StoreBlock = 'newer' | 'unreadable' | 'replaced' | null;

/** Lässt immer nur ein Fenster gleichzeitig lesen und schreiben */
async function exclusive(task: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks) await locks.request('adressbuch-speichern', task);
  else await task();
}

/* eslint-disable @typescript-eslint/no-explicit-any */

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Ein Eintrag eines Imports, wie ihn die Vorschau freigegeben hat */
export interface ImportItem {
  /** Position im Import; andere Einträge verweisen mit new:<index> darauf */
  index: number;
  contact: IncomingContact;
  externalId: string;
  /** Vorhandener Kontakt oder new:<index>; ohne Angabe entsteht ein neuer Eintrag */
  targetId?: string;
}

export interface ImportOptions {
  /** true: Bei abweichenden Angaben gilt diese Quelle vor den anderen Importquellen */
  leading?: boolean;
  tagIds?: string[];
  dataOrigin?: string;
}

export interface ImportResult {
  created: number;
  updated: number;
  merged: number;
  ids: string[];
}

/** Im Verlauf steht nur, dass es ein Bild gab, nicht das Bild selbst */
function historyValue(field: string, value: string): string {
  return field === PHOTO_FIELD && value ? 'Bild' : value;
}

function sortKeys<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) as T;
}

/** Jetzt, aber nie früher als der bisherige Zeitpunkt */
function laterIso(previous: string | undefined, now: number = Date.now()): string {
  const before = previous ? Date.parse(previous) : NaN;
  return new Date(Number.isFinite(before) ? Math.max(now, before + 1) : now).toISOString();
}

function ensureLegacySource(doc: AppState): void {
  if (!doc.sources) doc.sources = {};
  if (!doc.sources[LEGACY_SOURCE_ID]) {
    doc.sources[LEGACY_SOURCE_ID] = { id: LEGACY_SOURCE_ID, kind: 'legacy', name: 'Frühere Importe', rank: 1000 };
  }
}

/**
 * Berechnet die angezeigte Karte eines nicht verbundenen Kontakts neu.
 * Bei verbundenen Kontakten stammt die Karte von der anderen Person und
 * bleibt unberührt.
 */
function recomputeCard(doc: AppState, connection: Connection): void {
  if (connection.kind !== 'local' || !connection.records) return;
  const card = mergeRecords(plain(connection.records), doc.sources ? plain(doc.sources) : undefined);
  connection.remoteCard = card;
  const name = displayNameOfCard(card);
  if (name && connection.knownName !== name) connection.knownName = name;
}

function cleanExtra(extra: IncomingContact['extra']): SourceRecord['extra'] | undefined {
  if (!extra) return undefined;
  const clean = (list: string[] | undefined) =>
    (list ?? [])
      .filter((value) => typeof value === 'string' && value.trim() !== '')
      .map((value) => value.trim().slice(0, 500))
      .slice(0, 20);
  const emails = clean(extra.emails);
  const phones = clean(extra.phones);
  if (emails.length === 0 && phones.length === 0) return undefined;
  return { ...(emails.length > 0 ? { emails } : {}), ...(phones.length > 0 ? { phones } : {}) };
}

function timeOf(iso: string | undefined): number {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? time : 0;
}

/** Zwei Geräte haben dieselbe Änderung eines Kontakts festgehalten */
const SAME_ACTIVITY_MS = 10 * 60 * 1000;

/** Was vom Stand vor dem Zusammenführen gebraucht wird */
interface BeforeMerge {
  heads: string;
  cardAt: string;
  connections: Map<string, { shareAt?: string; remoteAt?: number; records: string }>;
}

/**
 * Hält fest, was nach dem Zusammenführen verglichen wird. Das muss vorher
 * geschehen: Der bisherige Stand lässt sich danach nicht mehr verlässlich lesen.
 */
function beforeMerge(doc: Automerge.Doc<AppState>): BeforeMerge {
  const connections: BeforeMerge['connections'] = new Map();
  for (const connection of Object.values(doc.connections)) {
    connections.set(connection.id, {
      shareAt: connection.shareAt,
      remoteAt: connection.remoteAt,
      records: connection.kind === 'local' && connection.records ? Object.keys(connection.records).sort().join() : '',
    });
  }
  return { heads: Automerge.getHeads(doc).join(), cardAt: doc.myCard.updatedAt, connections };
}

/**
 * Räumt nach dem Zusammenführen zweier eigener Geräte auf. Jedes Gerät kommt
 * dabei zum selben Ergebnis, auch wenn beide gleichzeitig aufräumen.
 *
 * - Zeitstempel laufen nie rückwärts. Sonst würden Kontakte den
 *   zusammengeführten Stand als veraltet ablehnen.
 * - Hat ein Kontakt beiden Geräten dieselbe Änderung geschickt, steht sie
 *   nur einmal in der Änderungsübersicht.
 * - Die angezeigte Karte eines nicht verbundenen Eintrags wird neu
 *   berechnet, wenn Datensätze hinzugekommen oder weggefallen sind.
 */
function settleMerge(before: BeforeMerge, merged: Automerge.Doc<AppState>): Automerge.Doc<AppState> {
  const cardBack = timeOf(merged.myCard.updatedAt) < timeOf(before.cardAt);
  const stamps: Array<{ id: string; shareAt?: string; remoteAt?: number }> = [];
  const recompute: string[] = [];
  for (const connection of Object.values(merged.connections)) {
    const old = before.connections.get(connection.id);
    if (!old) continue;
    const fix: { id: string; shareAt?: string; remoteAt?: number } = { id: connection.id };
    if (old.shareAt && timeOf(connection.shareAt) < timeOf(old.shareAt)) fix.shareAt = old.shareAt;
    if (old.remoteAt !== undefined && (connection.remoteAt ?? 0) < old.remoteAt) fix.remoteAt = old.remoteAt;
    if (fix.shareAt || fix.remoteAt !== undefined) stamps.push(fix);
    if (
      connection.kind === 'local' &&
      connection.records &&
      Object.keys(connection.records).sort().join() !== old.records
    ) {
      recompute.push(connection.id);
    }
  }

  const doubled: number[] = [];
  const seen = new Map<string, number>();
  (merged.activity ?? []).forEach((entry, index) => {
    const key = [entry.connectionId, entry.field, entry.oldValue, entry.newValue].join('\u0000');
    const at = timeOf(entry.at);
    const earlier = seen.get(key);
    if (earlier !== undefined && Math.abs(at - earlier) < SAME_ACTIVITY_MS) doubled.push(index);
    else seen.set(key, at);
  });
  const overflow = (merged.activity ?? []).length - doubled.length - MAX_ACTIVITY_ENTRIES;

  if (!cardBack && stamps.length === 0 && recompute.length === 0 && doubled.length === 0 && overflow <= 0) {
    return merged;
  }
  return Automerge.change(merged, 'Nach dem Abgleich eigener Geräte aufgeräumt', (doc) => {
    if (cardBack) doc.myCard.updatedAt = before.cardAt;
    for (const fix of stamps) {
      const connection = doc.connections[fix.id];
      if (!connection) continue;
      if (fix.shareAt) connection.shareAt = fix.shareAt;
      if (fix.remoteAt !== undefined) connection.remoteAt = fix.remoteAt;
    }
    for (const index of doubled.reverse()) doc.activity.splice(index, 1);
    if (overflow > 0) doc.activity.splice(0, overflow);
    for (const id of recompute) {
      const connection = doc.connections[id];
      if (connection) recomputeCard(doc, connection);
    }
  });
}

/**
 * Legt die Liste der Handschläge an. Jedes Gerät tut das mit genau derselben
 * Änderung. Legten zwei eigene Geräte sie unabhängig voneinander an, setzte
 * sich beim Abgleich sonst nur eine Liste durch, und Belege gingen verloren.
 */
function withHandshakes(doc: Automerge.Doc<AppState>): Automerge.Doc<AppState> {
  if (doc.handshakes) return doc;
  const start = Automerge.init<Pick<AppState, 'handshakes'>>({ actor: '68616e647363686c6167' });
  const change = Automerge.getLastLocalChange(
    Automerge.change(start, { time: 0, message: 'Liste der Handschläge' }, (draft) => {
      draft.handshakes = {};
    })
  );
  return change ? Automerge.applyChanges(doc, [change])[0] : doc;
}

/** Ein verbundener Kontakt, der auf diesem Gerät ausdrücklich entfernt wurde */
export interface RemovedContact {
  id: string;
  peerPubKey: string;
  /** Zeitstempel der letzten Freigabe, siehe shareStamp */
  at: number;
}

export class AutomergeStore {
  private doc: Automerge.Doc<AppState>;
  private docId = 'myCard';
  private changeListeners: Array<(doc: Automerge.Doc<AppState>) => void> = [];
  private removeListeners = new Set<(removed: RemovedContact[]) => void>();
  private blocked: StoreBlock = null;
  private isNew = true;
  /** Laufender Schreibvorgang und der eine, der danach folgt */
  private saving: Promise<void> | null = null;
  private nextSave: Promise<void> | null = null;
  private saveError = false;
  /** Kennzeichen des Stands, den dieses Fenster zuletzt gelesen oder geschrieben hat */
  private storedAt = '';
  /** Vermerkte Änderungen, die noch nicht in der Datenbank stehen (siehe journal.ts) */
  private noted: string[] = [];
  /** true, solange eine eingespielte Sicherung den bisherigen Stand ersetzen soll */
  private replacing = false;
  private tabs: BroadcastChannel | null = null;

  constructor() {
    this.doc = this.createInitialDoc();
  }

  private createInitialDoc(): Automerge.Doc<AppState> {
    const initialState: AppState = {
      schemaVersion: SCHEMA_VERSION,
      myCard: createEmptyCard(createUuid()),
      connections: {},
      tags: {},
      sources: {},
      activity: [],
      knownPeers: [],
    };
    return withHandshakes(Automerge.from(initialState as unknown as Record<string, unknown>) as Automerge.Doc<AppState>);
  }

  /**
   * Lädt den gespeicherten Stand aus IndexedDB und migriert ihn bei Bedarf.
   */
  async load(): Promise<void> {
    let stored: StoredDocument | undefined;
    try {
      stored = await db.documents.get(this.docId);
    } catch (error) {
      console.error('Gespeicherte Daten nicht lesbar', error);
      this.blocked = 'unreadable';
      return;
    }

    if (!stored) {
      this.isNew = true;
      await this.save();
      return;
    }

    try {
      let doc = Automerge.load<AppState>(stored.snapshot);
      if (stored.changes && stored.changes.length > 0) {
        for (const change of stored.changes) {
          doc = Automerge.loadIncremental(doc, change);
        }
      }
      this.adopt(doc);
      this.storedAt = stored.updatedAt;
      if (!this.blocked) this.catchUp();
    } catch (error) {
      // Wichtig: Hier wird NICHT gespeichert, damit ein beschädigter oder
      // unbekannter Stand nicht durch ein leeres Adressbuch ersetzt wird.
      console.error('Gespeicherte Daten nicht lesbar', error);
      this.blocked = 'unreadable';
      return;
    }

    if (!this.blocked) {
      await this.save();
    }
    this.notifyListeners();
  }

  /** Holt Änderungen nach, die vor dem letzten Schließen nicht mehr gespeichert wurden */
  private catchUp(): void {
    for (const { key, cardId, change } of openChanges()) {
      if (cardId !== this.doc.myCard.id) {
        forgetChanges([key]);
        continue;
      }
      try {
        const [next] = Automerge.applyChanges(this.doc, [change]);
        this.doc = next;
        this.noted.push(key);
      } catch (error) {
        console.warn('Eine vermerkte Änderung ließ sich nicht nachholen', error);
        forgetChanges([key]);
      }
    }
  }

  /**
   * Übernimmt ein geladenes Dokument: prüft die Version, migriert und setzt
   * den Verbindungszustand zurück (nach dem Start ist niemand verbunden).
   */
  private adopt(doc: Automerge.Doc<AppState>): void {
    this.isNew = false;

    if (isFromNewerApp(doc)) {
      this.doc = doc;
      this.blocked = 'newer';
      return;
    }
    this.blocked = null;

    if (needsMigration(doc)) {
      doc = Automerge.change(doc, 'Migration auf Schema ' + SCHEMA_VERSION, (draft) => {
        migrateState(draft);
      });
    }

    // Ältere Stände führen den Verbindungszustand noch im Adressbuch. Er
    // gehört dem einzelnen Gerät (store/presence) und wird hier entfernt.
    const stale = Object.values(doc.connections).filter((c) => c.status !== undefined);
    if (stale.length > 0) {
      doc = Automerge.change(doc, 'Verbindungszustand aus dem Adressbuch entfernt', (draft) => {
        for (const connection of Object.values(draft.connections)) {
          if (connection.status !== undefined) delete connection.status;
        }
      });
    }

    this.doc = withHandshakes(doc);
  }

  getBlock(): StoreBlock {
    return this.blocked;
  }

  /** true, solange auf diesem Gerät noch nie etwas gespeichert war */
  isFirstStart(): boolean {
    return this.isNew;
  }

  /**
   * Speichert den aktuellen Stand in IndexedDB. Es schreibt immer nur ein
   * Vorgang; was währenddessen dazukommt, geht gesammelt mit dem nächsten.
   * Ist das Versprechen erfüllt, steht der Stand von jetzt in der Datenbank
   * oder `hasSaveError()` meldet, dass es nicht ging.
   */
  save(): Promise<void> {
    if (this.blocked) return Promise.resolve();
    if (!this.saving) {
      this.saving = this.write().finally(() => {
        this.saving = null;
      });
      return this.saving;
    }
    if (!this.nextSave) {
      this.nextSave = this.saving.then(() => {
        this.nextSave = null;
        return this.save();
      });
    }
    return this.nextSave;
  }

  private async write(): Promise<void> {
    try {
      let foreign = false;
      await exclusive(async () => {
        // Ein zweites Fenster kann inzwischen gespeichert haben: erst zusammenführen
        const stored = this.replacing ? undefined : await db.documents.get(this.docId);
        if (stored && stored.updatedAt !== this.storedAt) foreign = this.absorb(stored);
        if (this.blocked) return;
        const covered = [...this.noted];
        const updatedAt = `${new Date().toISOString()}#${Math.random().toString(36).slice(2, 8)}`;
        await db.documents.put({ id: this.docId, snapshot: Automerge.save(this.doc), changes: [], updatedAt });
        this.storedAt = updatedAt;
        this.noted = this.noted.filter((key) => !covered.includes(key));
        forgetChanges(covered);
        this.tabs?.postMessage(this.replacing ? 'ersetzt' : 'gespeichert');
        this.replacing = false;
      });
      this.setSaveError(false);
      if (foreign || this.blocked) this.notifyListeners();
    } catch (error) {
      console.error('Fehler beim Speichern', error);
      this.setSaveError(true);
    }
  }

  /**
   * Übernimmt, was ein anderes Fenster gespeichert hat. Gibt zurück, ob
   * dadurch etwas Neues dazukam.
   */
  private absorb(stored: StoredDocument): boolean {
    const other = Automerge.load<AppState>(stored.snapshot);
    const untouched = this.storedAt === '';
    this.storedAt = stored.updatedAt;
    if (isFromNewerApp(other)) {
      this.blocked = 'newer';
      return true;
    }
    if (other.myCard?.id !== this.doc.myCard.id) {
      if (untouched) {
        // Beide Fenster haben gleichzeitig zum ersten Mal gestartet
        this.doc = other;
        this.isNew = false;
        return true;
      }
      // Dort wurde eine Sicherung eingespielt: Dieses Fenster darf sie nicht überschreiben
      this.blocked = 'replaced';
      return true;
    }
    const before = beforeMerge(this.doc);
    const merged = Automerge.merge(this.doc, other);
    this.doc = merged;
    if (Automerge.getHeads(merged).join() === before.heads) return false;
    this.doc = settleMerge(before, merged);
    return true;
  }

  /** Hält mehrere geöffnete Fenster derselben App auf demselben Stand */
  connectTabs(): () => void {
    if (typeof BroadcastChannel === 'undefined') return () => undefined;
    const channel = new BroadcastChannel('adressbuch-stand');
    this.tabs = channel;
    channel.onmessage = (event) => {
      void (async () => {
        if (this.blocked) return;
        if (event.data === 'ersetzt') {
          this.blocked = 'replaced';
          this.notifyListeners();
          return;
        }
        const stored = await db.documents.get(this.docId);
        if (!stored || stored.updatedAt === this.storedAt || !this.absorb(stored)) return;
        this.notifyListeners();
      })().catch((error) => console.warn('Stand des anderen Fensters nicht lesbar', error));
    };
    return () => {
      channel.close();
      if (this.tabs === channel) this.tabs = null;
    };
  }

  /** true, wenn sich der Stand zuletzt nicht speichern ließ (z. B. Speicher voll) */
  hasSaveError(): boolean {
    return this.saveError;
  }

  private setSaveError(failed: boolean): void {
    if (this.saveError === failed) return;
    this.saveError = failed;
    this.notifyListeners();
  }

  getDoc(): AppState {
    return this.doc;
  }

  /**
   * Ändert das Dokument und speichert es
   */
  async change(message: string, callback: (doc: AppState) => void): Promise<void> {
    if (this.blocked) return;
    const before = this.doc;
    this.doc = Automerge.change(this.doc, message, callback);
    if (this.doc !== before) {
      const change = Automerge.getLastLocalChange(this.doc);
      const key = change ? noteChange(this.doc.myCard.id, change) : null;
      if (key) this.noted.push(key);
    }
    // Erst anzeigen, dann schreiben: Die Oberfläche wartet nicht auf die Datenbank
    this.notifyListeners();
    await this.save();
  }

  /**
   * Aktualisiert die eigene Karte
   */
  async updateMyCard(updates: Partial<AddressCard>): Promise<void> {
    await this.change('Eigene Karte geändert', (doc) => {
      let changed = false;
      for (const field of ADDRESS_CARD_FIELDS) {
        const value = updates[field];
        if (typeof value === 'string' && value.trim() !== doc.myCard[field]) {
          doc.myCard[field] = value.trim();
          changed = true;
        }
      }
      // Nie rückwärts, auch wenn die Uhr dieses Geräts nachgeht
      if (changed) doc.myCard.updatedAt = laterIso(doc.myCard.updatedAt);
    });
  }

  /** Setzt das eigene Bild; ein leerer Text entfernt es */
  async setMyPhoto(photo: string): Promise<void> {
    if (photo !== '' && !isPhoto(photo)) return;
    if ((this.doc.myCard.photo ?? '') === photo) return;
    await this.change('Eigenes Bild geändert', (doc) => {
      if (photo) doc.myCard.photo = photo;
      else delete doc.myCard.photo;
      doc.myCard.updatedAt = laterIso(doc.myCard.updatedAt);
    });
  }

  /**
   * Gibt das eigene Bild für alle verbundenen Kontakte frei, die schon Angaben
   * sehen. Gibt zurück, für wie viele das neu ist.
   */
  async sharePhotoWithAll(): Promise<number> {
    const ids = Object.values(this.doc.connections)
      .filter(
        (connection) =>
          connection.kind !== 'local' &&
          connection.allowedFields.length > 0 &&
          !connection.allowedFields.includes(PHOTO_FIELD)
      )
      .map((connection) => connection.id);
    if (ids.length === 0) return 0;
    await this.change('Eigenes Bild freigegeben', (doc) => {
      for (const id of ids) {
        const connection = doc.connections[id];
        connection.allowedFields.push(PHOTO_FIELD);
        connection.shareAt = laterIso(connection.shareAt);
      }
    });
    return ids.length;
  }

  /**
   * Legt einen verbundenen Kontakt an
   */
  async addConnection(id: string, peerPubKey: string, allowedFields: string[], name = ''): Promise<void> {
    await this.change(`Kontakt ${id} hinzugefügt`, (doc) => {
      doc.connections[id] = {
        id,
        kind: 'linked',
        peerPubKey,
        allowedFields: [...allowedFields],
        storeRemoteCard: true,
        createdAt: new Date().toISOString(),
        ...(name ? { knownName: name } : {}),
      };
    });
  }

  /**
   * Übernimmt einen Import. Jeder Eintrag wird als Datensatz seiner Quelle
   * abgelegt: an einem vorhandenen Kontakt (targetId) oder an einem neuen
   * nicht verbundenen Eintrag. Ein erneuter Import derselben Quelle ersetzt
   * nur deren Datensatz; nichts wird verdoppelt und nichts gelöscht.
   */
  async applyImport(
    source: Pick<ImportSource, 'id' | 'kind' | 'name'>,
    items: ImportItem[],
    options: ImportOptions = {}
  ): Promise<ImportResult> {
    const result: ImportResult = { created: 0, updated: 0, merged: 0, ids: [] };
    if (items.length === 0) return result;

    await this.change(`${items.length} Kontakt(e) aus ${source.name} übernommen`, (doc) => {
      const now = new Date().toISOString();
      if (!doc.sources) doc.sources = {};

      // Rang der Quelle: führend vor allen anderen, sonst hinter den vorhandenen
      const otherRanks = Object.values(doc.sources)
        .filter((entry) => entry.id !== source.id && entry.kind !== 'legacy')
        .map((entry) => entry.rank);
      const existing = doc.sources[source.id];
      if (!existing) {
        const rank = options.leading ? Math.min(0, ...otherRanks) - 1 : Math.max(0, ...otherRanks) + 1;
        doc.sources[source.id] = { id: source.id, kind: source.kind, name: source.name, rank, lastImportAt: now };
      } else {
        if (options.leading === true && otherRanks.some((rank) => rank <= existing.rank)) {
          existing.rank = Math.min(0, ...otherRanks) - 1;
        } else if (options.leading === false && otherRanks.some((rank) => rank >= existing.rank)) {
          existing.rank = Math.max(0, ...otherRanks) + 1;
        }
        existing.lastImportAt = now;
        if (existing.name !== source.name) existing.name = source.name;
      }

      const resolved = new Map<string, string>();
      const touched = new Set<string>();

      for (const item of [...items].sort((a, b) => a.index - b.index)) {
        const card = sanitizeRemoteCard(item.contact.card);
        const record: SourceRecord = {
          sourceId: source.id,
          externalId: item.externalId,
          importedAt: now,
          card,
        };
        const extra = cleanExtra(item.contact.extra);
        if (extra) record.extra = extra;
        const key = recordKey(source.id, item.externalId);

        let targetId = item.targetId;
        if (targetId && targetId.startsWith('new:')) targetId = resolved.get(targetId);
        let connection = targetId ? doc.connections[targetId] : undefined;

        if (connection) {
          const known = !!connection.records?.[key];
          if (!connection.records) {
            // Bestand ohne Datensätze: bisherige Karte als eigener Datensatz sichern
            connection.records = {};
            if (connection.kind === 'local' && connection.remoteCard && Object.keys(connection.remoteCard).length > 0) {
              ensureLegacySource(doc);
              connection.records[recordKey(LEGACY_SOURCE_ID, connection.id)] = {
                sourceId: LEGACY_SOURCE_ID,
                externalId: connection.id,
                importedAt: connection.createdAt || now,
                card: plain(connection.remoteCard),
              };
            }
          }
          connection.records[key] = record;
          if (known) result.updated++;
          else result.merged++;
        } else {
          const id = `local-${createUuid()}`;
          doc.connections[id] = {
            id,
            kind: 'local',
            peerPubKey: '',
            allowedFields: [],
            storeRemoteCard: true,
            createdAt: now,
            remoteCard: { ...card },
            records: { [key]: record },
          };
          connection = doc.connections[id];
          if (options.dataOrigin) connection.private = { dataOrigin: options.dataOrigin };
          result.created++;
        }

        resolved.set(`new:${item.index}`, connection.id);
        touched.add(connection.id);

        if (item.contact.notes) {
          if (!connection.private) connection.private = {};
          if (!connection.private.notes) connection.private.notes = item.contact.notes.slice(0, 5000);
        }
        if (options.tagIds && options.tagIds.length > 0) {
          if (!connection.tagIds) connection.tagIds = [];
          for (const tagId of options.tagIds) {
            if (!connection.tagIds.includes(tagId)) connection.tagIds.push(tagId);
          }
        }
      }

      // Der Rang kann sich geändert haben: alle Kontakte mit Datensätzen dieser Quelle neu berechnen
      for (const connection of Object.values(doc.connections)) {
        if (touched.has(connection.id)) {
          recomputeCard(doc, connection);
        } else if (connection.kind === 'local' && connection.records) {
          if (Object.values(connection.records).some((entry) => entry.sourceId === source.id)) {
            recomputeCard(doc, connection);
          }
        }
      }
      result.ids = [...touched];
    });

    return result;
  }

  /**
   * Speichert eine von Hand bearbeitete Karte eines nicht verbundenen
   * Kontakts. Festgehalten wird nur, was von den Importquellen abweicht;
   * alle anderen Felder bleiben bei späteren Importen aktuell.
   */
  async editLocalCard(id: string, edited: RemoteCard): Promise<void> {
    const existing = this.doc.connections[id];
    if (!existing || existing.kind !== 'local') return;

    await this.change(`Eintrag ${id} bearbeitet`, (doc) => {
      const connection = doc.connections[id];
      if (!connection) return;
      if (!connection.records) connection.records = {};

      const key = recordKey(MANUAL_SOURCE_ID, id);
      const overrides = manualOverrides(
        edited,
        plain(connection.records),
        doc.sources ? plain(doc.sources) : undefined
      );
      if (overrides) {
        connection.records[key] = {
          sourceId: MANUAL_SOURCE_ID,
          externalId: id,
          importedAt: new Date().toISOString(),
          card: overrides,
        };
      } else if (connection.records[key]) {
        delete connection.records[key];
      }
      recomputeCard(doc, connection);
    });
  }

  /**
   * Führt zwei Einträge zu einem zusammen: Die Datensätze, Notizen und Tags
   * von `dropId` gehen auf `keepId` über. `dropId` muss ein nicht verbundener
   * Eintrag sein. Es geht nichts verloren; `splitContact` trennt wieder.
   */
  async mergeContacts(keepId: string, dropId: string): Promise<boolean> {
    const keep = this.doc.connections[keepId];
    const drop = this.doc.connections[dropId];
    if (!keep || !drop || keepId === dropId || drop.kind !== 'local') return false;
    const snapshot = plain(drop);

    await this.change(`Eintrag ${dropId} mit ${keepId} zusammengeführt`, (doc) => {
      const target = doc.connections[keepId];
      if (!target) return;
      const now = new Date().toISOString();

      if (!target.records) {
        target.records = {};
        if (target.kind === 'local' && target.remoteCard && Object.keys(target.remoteCard).length > 0) {
          ensureLegacySource(doc);
          target.records[recordKey(LEGACY_SOURCE_ID, target.id)] = {
            sourceId: LEGACY_SOURCE_ID,
            externalId: target.id,
            importedAt: target.createdAt || now,
            card: plain(target.remoteCard),
          };
        }
      }

      const incoming: Record<string, SourceRecord> = snapshot.records ? { ...snapshot.records } : {};
      if (Object.keys(incoming).length === 0 && snapshot.remoteCard && Object.keys(snapshot.remoteCard).length > 0) {
        ensureLegacySource(doc);
        incoming[recordKey(LEGACY_SOURCE_ID, dropId)] = {
          sourceId: LEGACY_SOURCE_ID,
          externalId: dropId,
          importedAt: snapshot.createdAt || now,
          card: snapshot.remoteCard,
        };
      }

      const recordKeys: string[] = [];
      for (const [key, record] of Object.entries(incoming)) {
        let target_key = key;
        for (let n = 2; target.records[target_key]; n++) target_key = `${key}~${n}`;
        target.records[target_key] = record;
        recordKeys.push(target_key);
      }

      if (snapshot.private) {
        if (!target.private) target.private = {};
        for (const field of CONTACT_PRIVATE_FIELDS) {
          const value = snapshot.private[field];
          if (!value) continue;
          const own = target.private[field];
          if (!own) target.private[field] = value;
          else if (field === 'notes' && own !== value && !own.includes(value)) {
            target.private[field] = `${own}\n\n${value}`.slice(0, 10000);
          }
        }
      }
      if (snapshot.tagIds && snapshot.tagIds.length > 0) {
        if (!target.tagIds) target.tagIds = [];
        for (const tagId of snapshot.tagIds) {
          if (!target.tagIds.includes(tagId)) target.tagIds.push(tagId);
        }
      }
      if (snapshot.label && !target.label) target.label = snapshot.label;

      const memo: MergedContact = { id: dropId, at: now, recordKeys };
      if (snapshot.label) memo.label = snapshot.label;
      if (snapshot.knownName) memo.knownName = snapshot.knownName;
      if (snapshot.createdAt) memo.createdAt = snapshot.createdAt;
      if (snapshot.private) memo.private = snapshot.private;
      if (snapshot.tagIds && snapshot.tagIds.length > 0) memo.tagIds = snapshot.tagIds;
      if (!target.merged) target.merged = [];
      target.merged.push(memo);
      // Frühere Zusammenführungen des aufgelösten Eintrags bleiben trennbar
      for (const earlier of snapshot.merged ?? []) target.merged.push(earlier);

      recomputeCard(doc, target);
      delete doc.connections[dropId];
    });
    return true;
  }

  /**
   * Trennt einen zuvor zusammengeführten Eintrag wieder ab. Er entsteht als
   * eigener, nicht verbundener Eintrag mit seinen Datensätzen, Notizen und
   * Tags neu. Das Paar gilt danach als verschieden und wird nicht erneut
   * als doppelt gemeldet. Gibt die Kennung des neuen Eintrags zurück.
   */
  async splitContact(keepId: string, mergedId: string): Promise<string | null> {
    const keep = this.doc.connections[keepId];
    const memo = keep?.merged?.find((entry) => entry.id === mergedId);
    if (!keep || !memo) return null;
    const snapshot = plain(memo);
    const newId = this.doc.connections[snapshot.id] ? `local-${createUuid()}` : snapshot.id;

    await this.change(`Eintrag ${newId} von ${keepId} getrennt`, (doc) => {
      const source = doc.connections[keepId];
      if (!source) return;

      const records: Record<string, SourceRecord> = {};
      for (const key of snapshot.recordKeys) {
        const record = source.records?.[key];
        if (!record) continue;
        records[recordKey(record.sourceId, record.externalId)] = plain(record);
        delete source.records![key];
      }

      const restored: Connection = {
        id: newId,
        kind: 'local',
        peerPubKey: '',
        allowedFields: [],
        storeRemoteCard: true,
        createdAt: snapshot.createdAt || new Date().toISOString(),
        records,
      };
      if (snapshot.label) restored.label = snapshot.label;
      if (snapshot.knownName) restored.knownName = snapshot.knownName;
      if (snapshot.private) restored.private = snapshot.private;
      if (snapshot.tagIds) restored.tagIds = snapshot.tagIds;
      doc.connections[newId] = restored;
      recomputeCard(doc, doc.connections[newId]);

      const index = source.merged ? source.merged.findIndex((entry) => entry.id === mergedId) : -1;
      if (index !== -1) source.merged!.splice(index, 1);
      recomputeCard(doc, source);

      if (!doc.notDuplicates) doc.notDuplicates = {};
      doc.notDuplicates[pairKey(keepId, newId)] = true;
    });
    return newId;
  }

  /** Merkt sich, dass zwei Einträge verschiedene Personen sind */
  async markDistinct(aId: string, bId: string): Promise<void> {
    await this.change(`Einträge ${aId} und ${bId} sind verschieden`, (doc) => {
      if (!doc.notDuplicates) doc.notDuplicates = {};
      doc.notDuplicates[pairKey(aId, bId)] = true;
    });
  }

  /**
   * Was das Zurücknehmen eines Imports bewirken würde: `removed` Einträge
   * bestehen nur aus dieser Quelle und würden gelöscht, `kept` behalten ihre
   * übrigen Angaben.
   */
  previewUndoImport(sourceId: string): { removed: number; kept: number } {
    let removed = 0;
    let kept = 0;
    for (const connection of Object.values(this.doc.connections)) {
      const records = Object.values(connection.records ?? {});
      if (!records.some((record) => record.sourceId === sourceId)) continue;
      const others = records.filter((record) => record.sourceId !== sourceId && record.sourceId !== MANUAL_SOURCE_ID);
      if (connection.kind === 'local' && others.length === 0) removed++;
      else kept++;
    }
    return { removed, kept };
  }

  /**
   * Nimmt einen Import zurück: Alle Datensätze der Quelle werden entfernt.
   * Nicht verbundene Einträge, die nur aus dieser Quelle bestanden, werden
   * samt Notizen gelöscht; alle anderen behalten ihre übrigen Angaben.
   */
  async undoImport(sourceId: string): Promise<{ removed: number; kept: number }> {
    const result = { removed: 0, kept: 0 };
    if (sourceId === MANUAL_SOURCE_ID) return result;

    await this.change(`Import ${sourceId} zurückgenommen`, (doc) => {
      // Quellen, die sich selbst aktuell halten, sollen nicht gleich wieder auftauchen
      if (sourceId === LINK_SOURCE_ID && doc.follows) {
        for (const id of Object.keys(doc.follows)) delete doc.follows[id];
      }
      for (const group of Object.values(doc.groups ?? {})) {
        if (groupSourceId(group.id) === sourceId && group.adopt) group.adopt = false;
      }
      for (const id of Object.keys(doc.connections)) {
        const connection = doc.connections[id];
        if (!connection.records) continue;
        const gone = Object.keys(connection.records).filter((key) => connection.records![key].sourceId === sourceId);
        if (gone.length === 0) continue;
        for (const key of gone) delete connection.records[key];

        const others = Object.values(connection.records).filter((record) => record.sourceId !== MANUAL_SOURCE_ID);
        if (connection.kind === 'local' && others.length === 0) {
          delete doc.connections[id];
          result.removed++;
          continue;
        }
        if (connection.merged) {
          for (let i = connection.merged.length - 1; i >= 0; i--) {
            const memo = connection.merged[i];
            const left = memo.recordKeys.filter((key) => !gone.includes(key));
            if (left.length === 0) connection.merged.splice(i, 1);
            else if (left.length !== memo.recordKeys.length) memo.recordKeys = left;
          }
        }
        recomputeCard(doc, connection);
        result.kept++;
      }
      if (doc.sources?.[sourceId]) delete doc.sources[sourceId];
    });
    return result;
  }

  /** Macht eine Importquelle zur führenden: Ihre Angaben gelten bei Abweichungen */
  async setLeadingSource(sourceId: string): Promise<void> {
    if (!this.doc.sources?.[sourceId]) return;
    await this.change(`Quelle ${sourceId} ist führend`, (doc) => {
      const source = doc.sources?.[sourceId];
      if (!source) return;
      const others = Object.values(doc.sources!)
        .filter((entry) => entry.id !== sourceId)
        .map((entry) => entry.rank);
      source.rank = Math.min(0, ...others) - 1;
      for (const connection of Object.values(doc.connections)) recomputeCard(doc, connection);
    });
  }

  /**
   * Aktualisiert einen Kontakt
   */
  async updateConnection(id: string, updates: Partial<Connection>): Promise<void> {
    if (!this.doc.connections[id]) return;
    await this.change(`Kontakt ${id} geändert`, (doc) => {
      const connection = doc.connections[id] as any;
      if (!connection) return;
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined) {
          delete connection[key];
        } else if (typeof value === 'object' && value !== null) {
          connection[key] = plain(value);
        } else if (connection[key] !== value) {
          connection[key] = value;
        }
      }
    });
  }

  /**
   * Ändert die privaten Angaben zu einem Kontakt (werden nie übertragen)
   */
  async updateContactPrivate(id: string, updates: Partial<ContactPrivate>): Promise<void> {
    if (!this.doc.connections[id]) return;
    await this.change(`Private Angaben zu ${id} geändert`, (doc) => {
      const connection = doc.connections[id];
      if (!connection) return;
      if (!connection.private) connection.private = {};
      for (const field of CONTACT_PRIVATE_FIELDS) {
        const value = updates[field];
        if (typeof value === 'string' && connection.private[field] !== value) {
          connection.private[field] = value;
        }
      }
    });
  }

  /**
   * Übernimmt die vom Kontakt empfangene Karte und hält fest, was sich
   * gegenüber dem bisherigen Stand geändert hat.
   * Gibt die Anzahl der geänderten Felder zurück.
   */
  async applyRemoteCard(
    id: string,
    received: unknown,
    limit: ShareLimit | null = null,
    at?: unknown
  ): Promise<number> {
    const existing = this.doc.connections[id];
    if (!existing) return 0;
    // Ein älterer Stand überschreibt keinen neueren (zweites, noch nicht
    // abgeglichenes Gerät des Kontakts)
    const stamp = sanitizeStamp(at);
    if (stamp !== undefined && existing.remoteAt !== undefined && stamp < existing.remoteAt) return 0;

    let card = sanitizeRemoteCard(received);
    // Eine Befristung, die schon abgelaufen ist, gilt sofort
    if (limit && isExpired(limit.until)) {
      card = keepFields(card, limit.keep);
      limit = null;
    }
    const previous: RemoteCard = existing.remoteCard ? plain(existing.remoteCard) : {};
    const isFirst = !existing.remoteCard;
    const now = new Date().toISOString();

    const entries: ActivityEntry[] = [];
    if (!isFirst) {
      for (const field of SHARED_FIELDS) {
        const oldValue = previous[field] ?? '';
        const newValue = card[field] ?? '';
        if (oldValue !== newValue) {
          entries.push({
            id: createUuid(),
            connectionId: id,
            at: now,
            field,
            oldValue: historyValue(field, oldValue),
            newValue: historyValue(field, newValue),
          });
        }
      }
    }

    await this.change(`Karte von ${id} aktualisiert`, (doc) => {
      const connection = doc.connections[id];
      if (!connection) return;
      if (isFirst || entries.length > 0) {
        connection.remoteCard = card;
      }
      connection.lastSyncAt = now;
      if (stamp !== undefined && connection.remoteAt !== stamp) connection.remoteAt = stamp;
      if (limit) {
        if (connection.remoteUntil !== limit.until) connection.remoteUntil = limit.until;
        if ((connection.remoteKeep ?? []).join(',') !== limit.keep.join(',')) connection.remoteKeep = [...limit.keep];
      } else {
        if (connection.remoteUntil !== undefined) delete connection.remoteUntil;
        if (connection.remoteKeep !== undefined) delete connection.remoteKeep;
      }
      const name = displayNameOfCard(card);
      if (name && connection.knownName !== name) connection.knownName = name;

      if (entries.length > 0) {
        if (!doc.activity) doc.activity = [];
        for (const entry of entries) doc.activity.push(entry);
        const overflow = doc.activity.length - MAX_ACTIVITY_ENTRIES;
        if (overflow > 0) doc.activity.splice(0, overflow);
      }
    });

    return entries.length;
  }

  /**
   * Setzt die Freigabe für einen Kontakt. Mit `limit` gilt sie bis zu dem
   * genannten Zeitpunkt; danach sieht der Kontakt nur noch `limit.keep`.
   */
  async setShare(id: string, fields: string[], limit: ShareLimit | null = null): Promise<void> {
    const allowed = fields.filter(isCardField);
    await this.updateConnection(id, {
      shareAt: laterIso(this.doc.connections[id]?.shareAt),
      allowedFields: allowed,
      shareUntil: limit ? limit.until : undefined,
      fieldsAfter: limit ? limit.keep.filter((field) => (allowed as string[]).includes(field)) : undefined,
    });
  }

  /**
   * Setzt abgelaufene Befristungen um, in beide Richtungen:
   * - eigene Freigaben fallen auf die Freigabe für danach zurück,
   * - empfangene Angaben, deren Frist um ist, werden hier entfernt.
   * Ändert nichts, solange keine Frist abgelaufen ist. Gibt die Anzahl der
   * betroffenen Kontakte zurück.
   */
  async expireShares(now: number = Date.now()): Promise<number> {
    const due = Object.values(this.doc.connections).filter(
      (connection) => isExpired(connection.shareUntil, now) || isExpired(connection.remoteUntil, now)
    );
    if (due.length === 0) return 0;
    const ids = due.map((connection) => connection.id);
    const at = new Date(now).toISOString();

    await this.change('Befristete Freigaben abgelaufen', (doc) => {
      for (const id of ids) {
        const connection = doc.connections[id];
        if (!connection) continue;

        if (isExpired(connection.shareUntil, now)) {
          const after = (connection.fieldsAfter ?? []).filter(isCardField);
          connection.allowedFields = [...after];
          // Der Zeitpunkt des Ablaufs, nicht der des Umsetzens: So schreiben
          // zwei eigene Geräte denselben Wert
          const expiredAt = connection.shareUntil ?? at;
          if (!connection.shareAt || connection.shareAt < expiredAt) connection.shareAt = expiredAt;
          delete connection.shareUntil;
          delete connection.fieldsAfter;
        }

        if (isExpired(connection.remoteUntil, now)) {
          const previous: RemoteCard = connection.remoteCard ? plain(connection.remoteCard) : {};
          const kept = keepFields(previous, [...(connection.remoteKeep ?? [])]);
          for (const field of SHARED_FIELDS) {
            const oldValue = historyValue(field, previous[field] ?? '');
            if (oldValue && !kept[field]) {
              if (!doc.activity) doc.activity = [];
              doc.activity.push({ id: createUuid(), connectionId: id, at, field, oldValue, newValue: '' });
            }
          }
          if (connection.remoteCard) connection.remoteCard = kept;
          delete connection.remoteUntil;
          delete connection.remoteKeep;
        }
      }
      if (doc.activity) {
        const overflow = doc.activity.length - MAX_ACTIVITY_ENTRIES;
        if (overflow > 0) doc.activity.splice(0, overflow);
      }
    });
    return ids.length;
  }

  /**
   * Wandelt einen importierten Eintrag in eine echte Verbindung um:
   * Private Angaben, Tags und Bezeichnung gehen auf den verbundenen Kontakt über.
   */
  async mergeLocalIntoLinked(localId: string, linkedId: string): Promise<void> {
    const local = this.doc.connections[localId];
    if (!local || local.kind !== 'local' || !this.doc.connections[linkedId]) return;
    const snapshot = plain(local);

    await this.change(`Eintrag ${localId} mit ${linkedId} verbunden`, (doc) => {
      const linked = doc.connections[linkedId];
      if (!linked) return;

      if (snapshot.label && !linked.label) linked.label = snapshot.label;
      if (snapshot.createdAt && (!linked.createdAt || snapshot.createdAt < linked.createdAt)) {
        linked.createdAt = snapshot.createdAt;
      }
      if (snapshot.private) {
        if (!linked.private) linked.private = {};
        for (const field of CONTACT_PRIVATE_FIELDS) {
          const value = snapshot.private[field];
          if (value && !linked.private[field]) linked.private[field] = value;
        }
      }
      if (snapshot.tagIds && snapshot.tagIds.length > 0) {
        if (!linked.tagIds) linked.tagIds = [];
        for (const tagId of snapshot.tagIds) {
          if (!linked.tagIds.includes(tagId)) linked.tagIds.push(tagId);
        }
      }
      if (snapshot.knownName && !linked.knownName) linked.knownName = snapshot.knownName;

      // Die importierten Angaben bleiben als Datensätze erhalten, damit nichts
      // verloren geht, was die Person selbst (noch) nicht freigegeben hat.
      const records: Record<string, SourceRecord> = snapshot.records ? { ...snapshot.records } : {};
      if (Object.keys(records).length === 0 && snapshot.remoteCard && Object.keys(snapshot.remoteCard).length > 0) {
        ensureLegacySource(doc);
        records[recordKey(LEGACY_SOURCE_ID, localId)] = {
          sourceId: LEGACY_SOURCE_ID,
          externalId: localId,
          importedAt: snapshot.createdAt || new Date().toISOString(),
          card: snapshot.remoteCard,
        };
      }
      if (Object.keys(records).length > 0) {
        if (!linked.records) linked.records = {};
        for (const [key, record] of Object.entries(records)) {
          if (!linked.records[key]) linked.records[key] = record;
        }
      }

      delete doc.connections[localId];
    });
  }

  /**
   * Entfernt einen Kontakt samt zugehöriger Einträge der Änderungsübersicht
   */
  async removeConnection(id: string): Promise<void> {
    await this.removeConnections([id]);
  }

  /**
   * Entfernt mehrere Kontakte in einem Schritt (Mehrfachauswahl). Gibt
   * zurück, wie viele es tatsächlich waren.
   */
  async removeConnections(ids: string[]): Promise<number> {
    const present = [...new Set(ids)].filter((id) => !!this.doc.connections[id]);
    if (present.length === 0) return 0;
    const gone = new Set(present);
    // Für das Postfach festhalten, solange die Schlüssel noch bekannt sind
    const unlinked: RemovedContact[] = present
      .map((id) => this.doc.connections[id])
      .filter((connection) => connection.kind !== 'local' && !!connection.peerPubKey)
      .map((connection) => ({
        id: connection.id,
        peerPubKey: connection.peerPubKey,
        at: shareStamp(this.doc.myCard, connection),
      }));
    const label = present.length === 1 ? `Kontakt ${present[0]} entfernt` : `${present.length} Kontakte entfernt`;
    await this.change(label, (doc) => {
      for (const id of present) {
        delete doc.connections[id];
        // Der Kontakt hält dann keinen erreichbaren Teil mehr
        if (doc.trust?.members[id]) delete doc.trust.members[id];
        const dropIndex = doc.trustDropped ? doc.trustDropped.indexOf(id) : -1;
        if (dropIndex !== -1) doc.trustDropped!.splice(dropIndex, 1);
      }
      for (const [introId, intro] of Object.entries(doc.introsOut ?? {})) {
        if (gone.has(intro.aId) || gone.has(intro.bId)) delete doc.introsOut![introId];
      }
      // Was beide zugesagt haben, bleibt als Beleg erhalten
      for (const [handshakeId, handshake] of Object.entries(doc.handshakes ?? {})) {
        if (gone.has(handshake.connectionId) && !handshake.accept) delete doc.handshakes![handshakeId];
      }
      if (doc.activity) {
        for (let i = doc.activity.length - 1; i >= 0; i--) {
          if (gone.has(doc.activity[i].connectionId)) doc.activity.splice(i, 1);
        }
      }
    });
    if (unlinked.length > 0) for (const listener of this.removeListeners) listener(unlinked);
    return present.length;
  }

  // --- Vorstellen ---

  /**
   * Stellt zwei verbundene Kontakte einander vor. Gibt die Kennung der
   * Vorstellung zurück oder null, wenn sie nicht möglich ist (kein
   * verbundener Kontakt, dieselbe Person, schon unterwegs).
   */
  async addIntro(aId: string, bId: string): Promise<string | null> {
    const a = this.doc.connections[aId];
    const b = this.doc.connections[bId];
    if (!a || !b || aId === bId || a.kind === 'local' || b.kind === 'local') return null;
    const pair = pairKey(aId, bId);
    const pending = Object.values(this.doc.introsOut ?? {}).some((intro) => pairKey(intro.aId, intro.bId) === pair);
    if (pending) return null;

    const id = createUuid();
    await this.change(`Vorstellung ${aId} und ${bId}`, (doc) => {
      if (!doc.introsOut) doc.introsOut = {};
      doc.introsOut[id] = { id, aId, bId, createdAt: new Date().toISOString() };
    });
    return id;
  }

  /** Nimmt eine noch nicht zugestellte Vorstellung zurück */
  async cancelIntroOut(id: string): Promise<void> {
    if (!this.doc.introsOut?.[id]) return;
    await this.change(`Vorstellung ${id} zurückgenommen`, (doc) => {
      if (doc.introsOut?.[id]) delete doc.introsOut[id];
    });
  }

  /** Die Gegenseite hat die Vorstellung erhalten; sind es beide, ist sie erledigt */
  async markIntroDelivered(id: string, connectionId: string): Promise<void> {
    const intro = this.doc.introsOut?.[id];
    if (!intro || (intro.aId !== connectionId && intro.bId !== connectionId)) return;
    await this.change(`Vorstellung ${id} zugestellt`, (doc) => {
      const entry = doc.introsOut?.[id];
      if (!entry) return;
      if (entry.aId === connectionId) entry.deliveredA = true;
      if (entry.bId === connectionId) entry.deliveredB = true;
      if (entry.deliveredA && entry.deliveredB) delete doc.introsOut![id];
    });
  }

  /**
   * Nimmt eine erhaltene Vorstellung entgegen. `fingerprint` ist die Kennung
   * der vorgestellten Person. Gibt false zurück, wenn sie (noch) nicht
   * angenommen werden kann; dann versucht es die Gegenseite später erneut.
   */
  async receiveIntro(
    fromId: string,
    intro: { id: string; pubKey: string; name: string },
    fingerprint: string,
    ownFingerprint: string
  ): Promise<boolean> {
    if (!this.doc.connections[fromId]) return false;
    // Mich selbst oder jemanden, mit dem ich schon verbunden bin: erledigt, nichts zu tun
    if (fingerprint === ownFingerprint) return true;
    const known = this.doc.connections[fingerprint];
    if (known && known.kind !== 'local') return true;
    if (this.doc.introsIn?.[fingerprint]) return true;
    if (Object.keys(this.doc.introsIn ?? {}).length >= 30) return false;

    const name = intro.name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
    await this.change(`Vorstellung von ${fromId} erhalten`, (doc) => {
      if (!doc.introsIn) doc.introsIn = {};
      doc.introsIn[fingerprint] = {
        id: intro.id,
        fromId,
        pubKey: intro.pubKey,
        name,
        receivedAt: new Date().toISOString(),
        status: 'pending',
      };
    });
    return true;
  }

  /** Nimmt eine Vorstellung an; `fields` sieht die vorgestellte Person von mir */
  async acceptIntro(fingerprint: string, fields: string[]): Promise<void> {
    if (!this.doc.introsIn?.[fingerprint]) return;
    await this.change(`Vorstellung ${fingerprint} angenommen`, (doc) => {
      const intro = doc.introsIn?.[fingerprint];
      if (!intro) return;
      intro.status = 'accepted';
      intro.fields = fields.filter(isCardField);
    });
  }

  /** Lehnt eine Vorstellung ab oder zieht die eigene Zusage zurück */
  async dropIntro(fingerprint: string): Promise<void> {
    if (!this.doc.introsIn?.[fingerprint]) return;
    await this.change(`Vorstellung ${fingerprint} verworfen`, (doc) => {
      if (doc.introsIn?.[fingerprint]) delete doc.introsIn[fingerprint];
    });
  }

  /**
   * Aus einer angenommenen Vorstellung wird ein verbundener Kontakt.
   * Gibt false zurück, wenn es keine passende, angenommene Vorstellung gibt.
   */
  async completeIntro(fingerprint: string, pubKey: string): Promise<boolean> {
    const intro = this.doc.introsIn?.[fingerprint];
    if (!intro || intro.status !== 'accepted' || intro.pubKey !== pubKey) return false;
    const fields = [...(intro.fields ?? [])];
    const name = intro.name;
    const introducer = this.doc.connections[intro.fromId];
    const introducerName = introducer
      ? (introducer.label || '').trim() || displayNameOfCard(introducer.remoteCard) || (introducer.knownName || '').trim()
      : '';

    await this.change(`Kontakt ${fingerprint} über eine Vorstellung hinzugefügt`, (doc) => {
      const local = doc.connections[fingerprint];
      doc.connections[fingerprint] = {
        id: fingerprint,
        kind: 'linked',
        peerPubKey: pubKey,
        allowedFields: fields,
        storeRemoteCard: true,
        createdAt: local?.createdAt || new Date().toISOString(),
      };
      const connection = doc.connections[fingerprint];
      if (name) connection.knownName = name;
      if (introducerName) connection.private = { source: `Vorgestellt von ${introducerName}` };
      if (doc.introsIn?.[fingerprint]) delete doc.introsIn[fingerprint];
    });
    return true;
  }

  /** Entfernt Vorstellungen, die zu lange unbeantwortet oder unzugestellt sind */
  async pruneIntros(now: number = Date.now()): Promise<void> {
    const limit = now - INTRO_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    const tooOld = (iso: string) => {
      const time = Date.parse(iso);
      return !Number.isFinite(time) || time < limit;
    };
    const oldIn = Object.entries(this.doc.introsIn ?? {}).filter(([, intro]) => tooOld(intro.receivedAt)).map(([key]) => key);
    const oldOut = Object.entries(this.doc.introsOut ?? {}).filter(([, intro]) => tooOld(intro.createdAt)).map(([key]) => key);
    if (oldIn.length === 0 && oldOut.length === 0) return;
    await this.change('Alte Vorstellungen entfernt', (doc) => {
      for (const key of oldIn) if (doc.introsIn?.[key]) delete doc.introsIn[key];
      for (const key of oldOut) if (doc.introsOut?.[key]) delete doc.introsOut[key];
    });
  }

  // --- Wiederherstellung über Vertraute ---

  /**
   * Richtet die Wiederherstellung über Vertraute ein oder ändert sie. Es
   * entsteht jedes Mal ein neuer Tresorschlüssel mit neuen Teilen, damit
   * Teile aus einer früheren Einrichtung wertlos werden. Wer nicht mehr
   * dazugehört, wird gebeten, das Aufbewahrte zu löschen.
   * Gibt false zurück, wenn die Angaben nicht passen.
   */
  async setTrust(memberIds: string[], threshold: number): Promise<boolean> {
    const ids = [...new Set(memberIds)].filter((id) => {
      const connection = this.doc.connections[id];
      return !!connection && connection.kind !== 'local';
    });
    if (ids.length < MIN_TRUSTED || ids.length > MAX_TRUSTED) return false;
    if (!Number.isInteger(threshold) || threshold < 2 || threshold > ids.length) return false;

    const { key, shares } = createVaultKey(ids.length, threshold);
    const setId = createUuid();
    await this.change('Vertraute für die Wiederherstellung festgelegt', (doc) => {
      const previous = Object.keys(doc.trust?.members ?? {});
      const dropped = new Set([...(doc.trustDropped ?? []), ...previous.filter((id) => !ids.includes(id))]);
      for (const id of ids) dropped.delete(id);

      const members: TrustSetup['members'] = {};
      ids.forEach((id, index) => {
        members[id] = { share: shares[index] };
      });
      doc.trust = { setId, threshold, key, createdAt: new Date().toISOString(), members };
      doc.trustDropped = [...dropped];
    });
    return true;
  }

  /** Hebt die Einrichtung auf; alle bisherigen Vertrauten sollen das Aufbewahrte löschen */
  async clearTrust(): Promise<void> {
    if (!this.doc.trust) return;
    await this.change('Wiederherstellung über Vertraute aufgehoben', (doc) => {
      const dropped = new Set([...(doc.trustDropped ?? []), ...Object.keys(doc.trust?.members ?? {})]);
      doc.trustDropped = [...dropped].filter((id) => !!doc.connections[id]);
      delete doc.trust;
    });
  }

  /** Der Kontakt hat den Tresor mit diesem Stand bestätigt */
  async markDeposited(connectionId: string, setId: string, version: string): Promise<void> {
    const trust = this.doc.trust;
    if (!trust || trust.setId !== setId || !trust.members[connectionId]) return;
    if (trust.members[connectionId].depositedAt === version) return;
    await this.change(`Tresor bei ${connectionId} hinterlegt`, (doc) => {
      const member = doc.trust?.members[connectionId];
      if (member) member.depositedAt = version;
    });
  }

  /** Alle Vertrauten erhalten beim nächsten Kontakt einen frischen Tresor */
  async requestRedeposit(): Promise<void> {
    const members = this.doc.trust?.members;
    if (!members || !Object.values(members).some((member) => member.depositedAt)) return;
    await this.change('Tresor wird neu hinterlegt', (doc) => {
      for (const member of Object.values(doc.trust?.members ?? {})) {
        if (member.depositedAt) delete member.depositedAt;
      }
    });
  }

  /** Ein früherer Vertrauter hat bestätigt, dass er nichts mehr aufbewahrt */
  async markDropDelivered(connectionId: string): Promise<void> {
    if (!this.doc.trustDropped?.includes(connectionId)) return;
    await this.change(`${connectionId} bewahrt nichts mehr auf`, (doc) => {
      const index = doc.trustDropped ? doc.trustDropped.indexOf(connectionId) : -1;
      if (index !== -1) doc.trustDropped!.splice(index, 1);
    });
  }

  /** Vermerkt, dass dieses Gerät für den Kontakt etwas aufbewahrt (oder nicht mehr) */
  async setCustodyMarker(connectionId: string, marker: { setId: string; version: string } | null): Promise<void> {
    const connection = this.doc.connections[connectionId];
    if (!connection) return;
    const current = connection.custody;
    if (!marker && !current) return;
    if (marker && current && current.setId === marker.setId && current.version === marker.version) return;
    await this.updateConnection(connectionId, { custody: marker ?? undefined });
  }

  // --- Karte als Link ---

  async addLink(link: CardLink): Promise<void> {
    await this.change(`Link ${link.id} angelegt`, (doc) => {
      if (!doc.links) doc.links = {};
      doc.links[link.id] = { ...link, fields: link.fields.filter(isCardField) };
    });
  }

  async setLinkFields(id: string, fields: string[]): Promise<void> {
    if (!this.doc.links?.[id]) return;
    await this.change(`Link ${id} geändert`, (doc) => {
      const link = doc.links?.[id];
      if (!link) return;
      link.fields = fields.filter(isCardField);
      link.changedAt = laterIso(link.changedAt);
    });
  }

  async removeLink(id: string): Promise<void> {
    if (!this.doc.links?.[id]) return;
    await this.change(`Link ${id} entfernt`, (doc) => {
      if (doc.links) delete doc.links[id];
    });
  }

  async addFollow(follow: CardFollow): Promise<void> {
    await this.change(`Karte ${follow.id} wird aktuell gehalten`, (doc) => {
      if (!doc.follows) doc.follows = {};
      if (!doc.follows[follow.id]) doc.follows[follow.id] = { ...follow };
    });
  }

  async updateFollow(id: string, updates: { at?: number; gone?: boolean }): Promise<void> {
    const current = this.doc.follows?.[id];
    if (!current) return;
    if ((updates.at === undefined || updates.at === current.at) && (updates.gone === undefined || updates.gone === !!current.gone)) return;
    await this.change(`Karte ${id} aktualisiert`, (doc) => {
      const follow = doc.follows?.[id];
      if (!follow) return;
      if (updates.at !== undefined) follow.at = updates.at;
      if (updates.gone !== undefined) follow.gone = updates.gone;
    });
  }

  async removeFollow(id: string): Promise<void> {
    if (!this.doc.follows?.[id]) return;
    await this.change(`Karte ${id} wird nicht mehr aktuell gehalten`, (doc) => {
      if (doc.follows) delete doc.follows[id];
    });
  }

  // --- Zurückgeschickte Karten ---

  /**
   * Merkt eine zurückgeschickte Karte vor. Gibt false zurück, wenn zu viele
   * warten oder nicht gespeichert werden konnte; dann bleibt sie beim Dienst.
   */
  async addReceived(entry: ReceivedCard): Promise<boolean> {
    const waiting = this.doc.received ?? {};
    const known = waiting[entry.id];
    if (!known && Object.keys(waiting).length >= MAX_RECEIVED) return false;
    // Wer aus seiner Rückkarte ein Adressbuch macht, schickt sie noch einmal, dann mit
    // Link. Beide Sendungen können in beliebiger Reihenfolge ankommen: Die mit Link gilt.
    if (known?.link && !entry.link) return true;
    await this.change('Karte erhalten', (doc) => {
      if (!doc.received) doc.received = {};
      doc.received[entry.id] = plain(entry);
    });
    return !this.saveError;
  }

  async dropReceived(id: string): Promise<void> {
    if (!this.doc.received?.[id]) return;
    await this.change('Erhaltene Karte erledigt', (doc) => {
      if (doc.received) delete doc.received[id];
    });
  }

  // --- Kontakte von Hand ---

  /** Legt einen Kontakt von Hand an und gibt seine Kennung zurück */
  async createContact(card: RemoteCard): Promise<string> {
    const id = `local-${createUuid()}`;
    const clean = Object.fromEntries(
      Object.entries(sanitizeRemoteCard(card))
        .map(([field, value]) => [field, (value ?? '').trim()])
        .filter(([, value]) => value !== '')
    ) as RemoteCard;
    await this.change(`Kontakt ${id} angelegt`, (doc) => {
      const now = new Date().toISOString();
      doc.connections[id] = {
        id,
        kind: 'local',
        peerPubKey: '',
        allowedFields: [],
        storeRemoteCard: true,
        createdAt: now,
        remoteCard: { ...clean },
        // Gleiche Kennung wie bei editLocalCard: Eine spätere Änderung ersetzt diesen Datensatz
        records: {
          [recordKey(MANUAL_SOURCE_ID, id)]: { sourceId: MANUAL_SOURCE_ID, externalId: id, importedAt: now, card: { ...clean } },
        },
      };
    });
    return id;
  }

  // --- Gemeinsame Listen ---

  async addGroup(group: SharedGroup): Promise<void> {
    await this.change(`Liste ${group.id} hinzugefügt`, (doc) => {
      if (!doc.groups) doc.groups = {};
      if (!doc.groups[group.id]) doc.groups[group.id] = { ...group, fields: group.fields.filter(isCardField) };
    });
  }

  async updateGroup(id: string, updates: { fields?: string[]; adopt?: boolean; name?: string }): Promise<void> {
    if (!this.doc.groups?.[id]) return;
    await this.change(`Liste ${id} geändert`, (doc) => {
      const group = doc.groups?.[id];
      if (!group) return;
      if (updates.fields) {
        group.fields = updates.fields.filter(isCardField);
        group.changedAt = laterIso(group.changedAt);
      }
      if (updates.adopt !== undefined && !!group.adopt !== updates.adopt) group.adopt = updates.adopt;
      if (updates.name && group.name !== updates.name) group.name = updates.name.slice(0, 80);
    });
  }

  /** Hält fest, wer zuletzt in der Liste stand. Ändert nichts, wenn alles gleich geblieben ist. */
  async setGroupMembers(id: string, members: Record<string, GroupMember>): Promise<boolean> {
    const current = this.doc.groups?.[id];
    if (!current) return false;
    if (JSON.stringify(sortKeys(current.members ?? {})) === JSON.stringify(sortKeys(members))) return false;
    await this.change(`Mitglieder der Liste ${id} aktualisiert`, (doc) => {
      const group = doc.groups?.[id];
      if (!group) return;
      if (!group.members) group.members = {};
      for (const tag of Object.keys(group.members)) {
        if (!members[tag]) delete group.members[tag];
      }
      for (const [tag, member] of Object.entries(members)) {
        const old = group.members[tag];
        if (!old || old.at !== member.at || JSON.stringify(sortKeys(old.card)) !== JSON.stringify(sortKeys(member.card))) {
          group.members[tag] = { card: { ...member.card }, at: member.at };
        }
      }
    });
    return true;
  }

  async removeGroup(id: string): Promise<void> {
    if (!this.doc.groups?.[id]) return;
    await this.change(`Liste ${id} entfernt`, (doc) => {
      if (doc.groups) delete doc.groups[id];
    });
  }

  // --- Anlässe: Postanschriften einsammeln ---

  async addOccasion(occasion: Occasion): Promise<void> {
    await this.change(`Anlass ${occasion.id} angelegt`, (doc) => {
      if (!doc.occasions) doc.occasions = {};
      doc.occasions[occasion.id] = plain(occasion);
    });
  }

  async addOccasionContacts(id: string, connectionIds: string[]): Promise<void> {
    if (!this.doc.occasions?.[id]) return;
    await this.change(`Kontakte zum Anlass ${id} hinzugefügt`, (doc) => {
      const occasion = doc.occasions?.[id];
      if (!occasion) return;
      for (const connectionId of connectionIds) {
        if (doc.connections[connectionId] && !occasion.entries[connectionId]) occasion.entries[connectionId] = {};
      }
    });
  }

  async removeOccasionContact(id: string, connectionId: string): Promise<void> {
    if (!this.doc.occasions?.[id]?.entries[connectionId]) return;
    await this.change(`Kontakt aus dem Anlass ${id} entfernt`, (doc) => {
      const occasion = doc.occasions?.[id];
      if (occasion) delete occasion.entries[connectionId];
    });
  }

  /** Hält fest, dass ein persönlicher Link für den Kontakt angelegt wurde */
  async askOccasion(id: string, connectionId: string, secret: string, expiresAt: string): Promise<void> {
    if (!this.doc.occasions?.[id]?.entries[connectionId]) return;
    await this.change(`Anschrift für den Anlass ${id} erbeten`, (doc) => {
      const entry = doc.occasions?.[id]?.entries[connectionId];
      if (!entry) return;
      entry.secret = secret;
      entry.askedAt = new Date().toISOString();
      entry.expiresAt = expiresAt;
      if (entry.revoked) delete entry.revoked;
      // Eine neue Bitte gilt der aktuellen Anschrift: Die frühere Antwort zählt nicht mehr
      if (entry.answer) delete entry.answer;
    });
  }

  async revokeOccasionRequest(id: string, connectionId: string): Promise<void> {
    const entry = this.doc.occasions?.[id]?.entries[connectionId];
    if (!entry || entry.revoked) return;
    await this.change(`Anfrage im Anlass ${id} widerrufen`, (doc) => {
      const target = doc.occasions?.[id]?.entries[connectionId];
      if (target) target.revoked = true;
    });
  }

  /** Übernimmt eine Antwort. Eine ältere Antwort ersetzt keine neuere. */
  async setOccasionAnswer(id: string, connectionId: string, answer: OccasionAnswer): Promise<boolean> {
    const entry = this.doc.occasions?.[id]?.entries[connectionId];
    if (!entry || entry.revoked) return false;
    if (entry.answer && entry.answer.at >= answer.at) return false;
    await this.change(`Antwort im Anlass ${id} erhalten`, (doc) => {
      const target = doc.occasions?.[id]?.entries[connectionId];
      if (!target) return;
      target.answer = {
        mode: answer.mode,
        at: answer.at,
        ...(answer.address ? { address: sanitizeRemoteCard(answer.address) } : {}),
      };
    });
    return true;
  }

  async removeOccasion(id: string): Promise<void> {
    if (!this.doc.occasions?.[id]) return;
    await this.change(`Anlass ${id} gelöscht`, (doc) => {
      if (doc.occasions) delete doc.occasions[id];
    });
  }

  /**
   * Legt Karten aus einer Quelle ab, die sich von selbst aktuell hält (Link
   * oder gemeinsame Liste). Eine Karte, die es aus dieser Quelle schon
   * gibt, wird an ihrem Kontakt erneuert; sonst entsteht ein neuer Eintrag.
   * Nichts wird verdoppelt.
   */
  async upsertSourceCards(
    source: Pick<ImportSource, 'id' | 'kind' | 'name'>,
    cards: Array<{ externalId: string; card: RemoteCard; targetId?: string }>
  ): Promise<ImportResult> {
    const targets = new Map<string, string>();
    for (const connection of Object.values(this.doc.connections)) {
      for (const record of Object.values(connection.records ?? {})) {
        if (record.sourceId === source.id) targets.set(record.externalId, connection.id);
      }
    }
    const items: ImportItem[] = [];
    cards.forEach((entry, index) => {
      const card = sanitizeRemoteCard(entry.card);
      // Gibt es die Karte aus dieser Quelle noch nicht, kann sie an einen
      // bestimmten vorhandenen Kontakt gehängt werden (z. B. den, der gefragt wurde)
      const wanted = entry.targetId && this.doc.connections[entry.targetId] ? entry.targetId : undefined;
      const targetId = targets.get(entry.externalId) ?? wanted;
      if (targetId) {
        // Unverändert? Dann nichts schreiben
        const existing = this.doc.connections[targetId]?.records?.[recordKey(source.id, entry.externalId)];
        if (existing && JSON.stringify(sortKeys(existing.card)) === JSON.stringify(sortKeys(card))) return;
      }
      items.push({ index, contact: { card }, externalId: entry.externalId, targetId });
    });
    // Eine Karte per Link stammt von der Person selbst: Sie geht anderen Importquellen vor
    return this.applyImport(source, items, { dataOrigin: source.name, ...(source.kind === 'link' ? { leading: true } : {}) });
  }

  async clearActivity(): Promise<void> {
    await this.change('Änderungsübersicht geleert', (doc) => {
      if (doc.activity) doc.activity.splice(0, doc.activity.length);
    });
  }

  // --- Tags ---

  async addTag(id: string, name: string, color: string): Promise<void> {
    await this.change(`Tag ${name} hinzugefügt`, (doc) => {
      if (!doc.tags) doc.tags = {};
      doc.tags[id] = { id, name, color, createdAt: new Date().toISOString() };
    });
  }

  async updateTag(id: string, updates: { name?: string; color?: string }): Promise<void> {
    await this.change(`Tag ${id} geändert`, (doc) => {
      const tag = doc.tags?.[id];
      if (!tag) return;
      if (updates.name !== undefined) tag.name = updates.name;
      if (updates.color !== undefined) tag.color = updates.color;
    });
  }

  async removeTag(id: string): Promise<void> {
    await this.change(`Tag ${id} entfernt`, (doc) => {
      if (doc.tags?.[id]) delete doc.tags[id];
      for (const connection of Object.values(doc.connections)) {
        if (!connection.tagIds) continue;
        const index = connection.tagIds.indexOf(id);
        if (index !== -1) connection.tagIds.splice(index, 1);
      }
    });
  }

  async addTagsToConnection(connectionId: string, tagIds: string[]): Promise<void> {
    await this.change(`Tags zu ${connectionId} hinzugefügt`, (doc) => {
      const connection = doc.connections[connectionId];
      if (!connection) return;
      if (!connection.tagIds) connection.tagIds = [];
      for (const tagId of tagIds) {
        if (!connection.tagIds.includes(tagId)) connection.tagIds.push(tagId);
      }
    });
  }

  async removeTagsFromConnection(connectionId: string, tagIds: string[]): Promise<void> {
    await this.change(`Tags von ${connectionId} entfernt`, (doc) => {
      const connection = doc.connections[connectionId];
      if (!connection?.tagIds) return;
      for (const tagId of tagIds) {
        const index = connection.tagIds.indexOf(tagId);
        if (index !== -1) connection.tagIds.splice(index, 1);
      }
    });
  }

  /** Vergibt einen Tag an mehrere Kontakte. Gibt zurück, bei wie vielen er neu ist. */
  async addTagToConnections(connectionIds: string[], tagId: string): Promise<number> {
    if (!this.doc.tags?.[tagId]) return 0;
    const targets = [...new Set(connectionIds)].filter((id) => {
      const connection = this.doc.connections[id];
      return !!connection && !(connection.tagIds ?? []).includes(tagId);
    });
    if (targets.length === 0) return 0;
    await this.change(`Tag ${tagId} an ${targets.length} Kontakte vergeben`, (doc) => {
      for (const id of targets) {
        const connection = doc.connections[id];
        if (!connection.tagIds) connection.tagIds = [];
        connection.tagIds.push(tagId);
      }
    });
    return targets.length;
  }

  /** Nimmt einen Tag von mehreren Kontakten. Gibt zurück, bei wie vielen er stand. */
  async removeTagFromConnections(connectionIds: string[], tagId: string): Promise<number> {
    const targets = [...new Set(connectionIds)].filter((id) =>
      (this.doc.connections[id]?.tagIds ?? []).includes(tagId)
    );
    if (targets.length === 0) return 0;
    await this.change(`Tag ${tagId} von ${targets.length} Kontakten entfernt`, (doc) => {
      for (const id of targets) {
        const tagIds = doc.connections[id].tagIds!;
        const index = tagIds.indexOf(tagId);
        if (index !== -1) tagIds.splice(index, 1);
      }
    });
    return targets.length;
  }

  async setConnectionTags(connectionId: string, tagIds: string[]): Promise<void> {
    await this.change(`Tags von ${connectionId} gesetzt`, (doc) => {
      const connection = doc.connections[connectionId];
      if (connection) connection.tagIds = [...tagIds];
    });
  }

  // --- Sicherung ---

  /**
   * Exportiert das gesamte Dokument (für die Sicherung)
   */
  export(): Uint8Array {
    return Automerge.save(this.doc);
  }

  /**
   * Ersetzt den gesamten Stand durch eine Sicherung.
   * Wirft einen Fehler, wenn die Sicherung nicht lesbar oder zu neu ist;
   * in diesem Fall bleibt der bisherige Stand unverändert.
   *
   * Eine Sicherung ist älter als das, was Kontakte zuletzt erhalten haben.
   * Damit trotzdem gilt, was jetzt auf diesem Gerät steht, bekommt die eigene
   * Karte den Zeitpunkt der Wiederherstellung. Beim Koppeln eines weiteren
   * Geräts (`asOwnDevice`) bleibt der Stand unverändert.
   */
  async replaceWith(snapshot: Uint8Array, options: { asOwnDevice?: boolean } = {}): Promise<void> {
    const doc = Automerge.load<AppState>(snapshot);
    if (!doc || typeof doc !== 'object' || !(doc as any).myCard) {
      throw new Error('Die Sicherung enthält kein Adressbuch.');
    }
    if (isFromNewerApp(doc)) {
      throw new Error('Die Sicherung stammt von einer neueren App-Version.');
    }
    this.adopt(doc);
    // Was zum bisherigen Stand gehörte, gilt nicht mehr
    this.replacing = true;
    this.noted = [];
    forgetChanges(openChanges().map((entry) => entry.key));
    if (!options.asOwnDevice && !this.blocked) {
      this.doc = Automerge.change(this.doc, 'Wiederhergestellt', (draft) => {
        draft.myCard.updatedAt = laterIso(draft.myCard.updatedAt);
      });
    }
    await this.save();
    this.notifyListeners();
    if (this.saveError) {
      throw new Error('Das Adressbuch konnte auf diesem Gerät nicht gespeichert werden. Ist der Speicher voll?');
    }
  }

  // --- Abgleich zwischen den eigenen Geräten ---

  /**
   * Nächste Nachricht für ein anderes eigenes Gerät. Ohne Nachricht (null)
   * ist aus Sicht dieses Geräts alles abgeglichen.
   */
  ownSyncOut(state: Automerge.SyncState): [Automerge.SyncState, Uint8Array | null] {
    return Automerge.generateSyncMessage(this.doc, state);
  }

  /**
   * Übernimmt eine Abgleich-Nachricht eines anderen eigenen Geräts. Beide
   * Adressbücher werden zusammengeführt, nichts geht verloren.
   */
  async ownSyncIn(state: Automerge.SyncState, message: Uint8Array): Promise<Automerge.SyncState> {
    if (this.blocked) return state;
    const before = beforeMerge(this.doc);
    const [received, next] = Automerge.receiveSyncMessage(this.doc, state, message);
    // Das Dokument gilt ab hier in der neuen Fassung, auch wenn nichts Neues dabei war
    this.doc = received;
    if (before.heads === Automerge.getHeads(received).join()) return next;
    if (isFromNewerApp(received)) {
      this.blocked = 'newer';
      this.notifyListeners();
      throw new Error('Das andere Gerät nutzt eine neuere App-Version.');
    }
    this.doc = settleMerge(before, received);
    await this.save();
    this.notifyListeners();
    return next;
  }

  /**
   * Meldet verbundene Kontakte, die auf diesem Gerät ausdrücklich entfernt
   * wurden. Verschwindet ein Kontakt auf anderem Weg (Datenverlust,
   * eingespielte Sicherung, Abgleich), wird nichts gemeldet.
   */
  onRemove(listener: (removed: RemovedContact[]) => void): () => void {
    this.removeListeners.add(listener);
    return () => void this.removeListeners.delete(listener);
  }

  onChange(listener: (doc: Automerge.Doc<AppState>) => void): () => void {
    this.changeListeners.push(listener);
    return () => {
      const index = this.changeListeners.indexOf(listener);
      if (index !== -1) this.changeListeners.splice(index, 1);
    };
  }

  private notifyListeners(): void {
    for (const listener of this.changeListeners) {
      listener(this.doc);
    }
  }
}

export const store = new AutomergeStore();
