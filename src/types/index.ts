/**
 * Zentrale Typen für das P2P-Adressbuch
 */

/**
 * Version des Datenschemas. Die erste Stelle (Hauptversion) entscheidet, ob
 * zwei Geräte Daten austauschen dürfen: Bei unterschiedlicher Hauptversion
 * wird nichts übertragen, damit kein Gerät Daten des anderen beschädigt.
 */
export const SCHEMA_VERSION = '2.2.0';
export const APP_VERSION = '0.14.0';

export function schemaMajor(version: string | undefined): number {
  const major = parseInt((version || '1').split('.')[0], 10);
  return Number.isFinite(major) ? major : 1;
}

export function isSchemaCompatible(remoteVersion: string | undefined): boolean {
  return schemaMajor(remoteVersion) === schemaMajor(SCHEMA_VERSION);
}

/**
 * Die eigene Karte. Jedes dieser Felder kann pro Kontakt freigegeben werden.
 * Vor- und Nachname sind immer getrennt gespeichert.
 */
export interface AddressCard {
  /** person_id (UUID) */
  id: string;
  // Identifikation
  salutation: string;
  titlePrefix: string;
  titleSuffix: string;
  firstName: string;
  lastName: string;
  nickname: string;
  // Organisation
  organization: string;
  position: string;
  department: string;
  organizationId: string;
  // Kommunikation
  emailWork: string;
  emailPrivate: string;
  phoneWork: string;
  phoneMobile: string;
  fax: string;
  website: string;
  linkedin: string;
  xing: string;
  github: string;
  // Adresse
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  state: string;
  /** ISO 3166-1 alpha-2, z. B. DE */
  country: string;
  // Sonstiges
  birthday: string;
  birthplace: string;
  language: string;
  timezone: string;
  custom?: Record<string, string>;
  /** Eigenes Bild (siehe model/photo.ts); fehlt, solange keines gewählt wurde */
  photo?: string;
  updatedAt: string;
}

export const ADDRESS_CARD_FIELDS = [
  'salutation',
  'titlePrefix',
  'firstName',
  'lastName',
  'titleSuffix',
  'nickname',
  'organization',
  'position',
  'department',
  'organizationId',
  'emailPrivate',
  'emailWork',
  'phoneMobile',
  'phoneWork',
  'fax',
  'website',
  'linkedin',
  'xing',
  'github',
  'street',
  'houseNumber',
  'postalCode',
  'city',
  'state',
  'country',
  'birthday',
  'birthplace',
  'language',
  'timezone',
] as const;

export type AddressCardField = (typeof ADDRESS_CARD_FIELDS)[number];

/**
 * Alles, was sich freigeben und übertragen lässt: die Textfelder und das Bild.
 * Das Bild steht nicht in ADDRESS_CARD_FIELDS, weil Suche, Formulare, Tabellen
 * und Dublettenprüfung nur mit Text umgehen.
 */
export const SHARED_FIELDS = [...ADDRESS_CARD_FIELDS, 'photo'] as const;

export type SharedField = (typeof SHARED_FIELDS)[number];

export type RemoteCard = Partial<Record<SharedField, string>>;

/**
 * Private Angaben, die ich mir zu einem Kontakt mache.
 * Sie bleiben auf den eigenen Geräten und gehen nie an Kontakte.
 */
export interface ContactPrivate {
  notes: string;
  firstContactAt: string;
  lastContactAt: string;
  source: string;
  dataOrigin: string;
  gdprConsentAt: string;
}

export const CONTACT_PRIVATE_FIELDS = [
  'notes',
  'firstContactAt',
  'lastContactAt',
  'source',
  'dataOrigin',
  'gdprConsentAt',
] as const;

export type ContactPrivateField = (typeof CONTACT_PRIVATE_FIELDS)[number];

/**
 * Woher importierte Angaben stammen. `rank` legt fest, welche Quelle bei
 * abweichenden Angaben gilt (kleiner gewinnt). Eigene Eingaben von Hand
 * gehen immer vor.
 */
export type ImportSourceKind =
  | 'manual'
  | 'legacy'
  | 'file'
  | 'phone'
  | 'google'
  | 'linkedin'
  | 'microsoft'
  /** Karten, die jemand per Link weitergegeben hat */
  | 'link'
  /** Mitglieder einer gemeinsamen Liste */
  | 'group';

export interface ImportSource {
  id: string;
  kind: ImportSourceKind;
  name: string;
  rank: number;
  lastImportAt?: string;
}

export const MANUAL_SOURCE_ID = 'manual';
export const LEGACY_SOURCE_ID = 'legacy';

/** Weitere Angaben einer Quelle, die nicht in die Karte passen */
export interface ContactExtra {
  emails?: string[];
  phones?: string[];
}

/**
 * Der Stand eines Kontakts in einer Quelle, unverändert abgelegt.
 * Die angezeigte Karte eines nicht verbundenen Kontakts wird aus allen
 * Datensätzen berechnet (siehe model/merge.ts).
 */
export interface SourceRecord {
  sourceId: string;
  /** Kennung des Kontakts in der Quelle */
  externalId: string;
  importedAt: string;
  card: RemoteCard;
  extra?: ContactExtra;
}

/**
 * Merkt sich einen Eintrag, der mit diesem Kontakt zusammengeführt wurde,
 * damit sich das wieder trennen lässt.
 */
export interface MergedContact {
  /** Kennung des früheren Eintrags */
  id: string;
  at: string;
  /** Schlüssel der Datensätze, die von dort stammen */
  recordKeys: string[];
  label?: string;
  knownName?: string;
  createdAt?: string;
  private?: Partial<ContactPrivate>;
  tagIds?: string[];
}

/** Schlüssel für ein Paar von Kontakten, unabhängig von der Reihenfolge */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function recordKey(sourceId: string, externalId: string): string {
  return `${sourceId}::${externalId}`;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

/**
 * Ein Kontakt. `linked` = echte Verbindung zu einem anderen Gerät,
 * `local` = importierter Eintrag ohne Verbindung.
 */
export interface Connection {
  id: string;
  kind?: 'linked' | 'local';
  label?: string;
  /** Zuletzt bekannter Name, bleibt auch nach einem Widerruf der Gegenseite erhalten */
  knownName?: string;
  peerPubKey: string;
  allowedFields: string[];
  /**
   * Ende einer befristeten Freigabe (ISO-Zeitpunkt). Danach gilt `fieldsAfter`
   * statt `allowedFields` (ab Schema 2.2).
   */
  shareUntil?: string;
  fieldsAfter?: string[];
  /** Befristung der empfangenen Karte, wie sie die Gegenseite mitgeteilt hat */
  remoteUntil?: string;
  remoteKeep?: string[];
  storeRemoteCard: boolean;
  createdAt?: string;
  lastSyncAt?: string;
  /**
   * Zeitpunkt der letzten Änderung an der Freigabe für diesen Kontakt.
   * Zusammen mit dem Stand der eigenen Karte ergibt er den Zeitstempel, den
   * der Kontakt mit jeder Übertragung erhält (ab App 0.7).
   */
  shareAt?: string;
  /** Zeitstempel des Stands, den der Kontakt zuletzt übertragen hat (Millisekunden) */
  remoteAt?: number;
  /**
   * @deprecated Der Verbindungszustand gehört dem einzelnen Gerät und steht
   * seit App 0.7 nicht mehr im Adressbuch (siehe store/presence). Das Feld
   * kommt nur noch in älteren Ständen vor.
   */
  status?: 'online' | 'offline' | 'syncing';
  /** true, wenn das Gerät des Kontakts eine nicht passende App-Version nutzt */
  incompatible?: boolean;
  remoteCard?: RemoteCard;
  /** Datensätze je Quelle (Schlüssel: recordKey); bleiben auf diesem Gerät */
  records?: Record<string, SourceRecord>;
  /** Einträge, die mit diesem Kontakt zusammengeführt wurden */
  merged?: MergedContact[];
  /**
   * Dieses Gerät bewahrt für den Kontakt einen Teil seines Tresorschlüssels
   * auf (Wiederherstellung über Vertraute). Hier steht nur der Vermerk.
   */
  custody?: { setId: string; version: string };
  private?: Partial<ContactPrivate>;
  tagIds?: string[];
}

/**
 * Eintrag der Änderungsübersicht: Ein Kontakt hat ein Feld geändert.
 */
export interface ActivityEntry {
  id: string;
  connectionId: string;
  at: string;
  field: string;
  oldValue: string;
  newValue: string;
}

/**
 * Vorstellung, die ich ausgesprochen habe: Zwei meiner Kontakte sollen sich
 * kennenlernen. Bleibt gespeichert, bis beide sie erhalten haben.
 */
export interface IntroOut {
  id: string;
  aId: string;
  bId: string;
  createdAt: string;
  deliveredA?: boolean;
  deliveredB?: boolean;
}

/**
 * Vorstellung, die ich erhalten habe. Der Schlüssel in `introsIn` ist die
 * Kennung (Fingerabdruck) der vorgestellten Person.
 */
export interface IntroIn {
  id: string;
  /** Kontakt, der die Vorstellung ausgesprochen hat */
  fromId: string;
  pubKey: string;
  /** Name der vorgestellten Person, so wie ihn der Vorstellende kennt */
  name: string;
  receivedAt: string;
  status: 'pending' | 'accepted';
  /** Was die vorgestellte Person von mir sehen darf (nach dem Annehmen) */
  fields?: string[];
}

/** Ein Vertrauter in meiner Einrichtung zur Wiederherstellung */
export interface TrustMember {
  /** Der Teil des Tresorschlüssels für diesen Kontakt */
  share: string;
  /** Stand des Tresors, den der Kontakt zuletzt bestätigt hat */
  depositedAt?: string;
}

/**
 * Wiederherstellung über Vertraute: Der Tresorschlüssel ist in Teile zerlegt,
 * `threshold` Vertraute zusammen können das Adressbuch zurückgeben.
 */
export interface TrustSetup {
  /** Wechselt bei jeder Änderung an Schlüssel oder Vertrauten */
  setId: string;
  threshold: number;
  /** Tresorschlüssel (base64), nötig, um den Tresor aktuell zu halten */
  key: string;
  createdAt: string;
  members: Record<string, TrustMember>;
}

/**
 * Meine Karte als Link: Wer den Link öffnet, sieht die hier freigegebenen
 * Angaben immer aktuell, auch ohne die App zu nutzen.
 */
export interface CardLink {
  id: string;
  /** Wofür der Link gedacht ist, z. B. "E-Mail-Signatur" (nur für mich) */
  label: string;
  /**
   * Von der App selbst angelegt: `show` für „Karte zeigen“, `reply` für
   * Karten, die ich jemandem zurückgegeben habe
   */
  purpose?: 'show' | 'reply';
  /** Geheimnis, aus dem Fach und Schlüssel entstehen; es steht im Link */
  secret: string;
  fields: string[];
  createdAt: string;
  /** Letzte Änderung an der Freigabe dieses Links */
  changedAt?: string;
}

/** Eine fremde Karte, die ich per Link erhalten habe und aktuell halte */
export interface CardFollow {
  /** Kennung des Fachs, zugleich Schlüssel in `follows` */
  id: string;
  secret: string;
  /** Kurzform des Schlüssels, dessen Signatur gelten darf */
  tag: string;
  addedAt: string;
  /** Zeitstempel des zuletzt übernommenen Stands */
  at?: number;
  /** true, wenn die Karte zurückgezogen wurde */
  gone?: boolean;
}

/**
 * Eine Karte, die jemand auf meinen Link hin zurückgeschickt hat. Sie wartet,
 * bis ich sie übernehme oder verwerfe: Den Link kann jeder haben.
 */
export interface ReceivedCard {
  /** Zufällige Kennung, die der Absender vergibt; eine zweite Sendung ersetzt die erste */
  id: string;
  card: RemoteCard;
  /** Wann sie angekommen ist (Millisekunden) */
  at: number;
  /** Bezeichnung des Links, über den sie kam */
  label: string;
  /** Der Absender hält seine Karte über diesen Link aktuell */
  link?: { secret: string; tag: string };
}

/** Ein Mitglied einer gemeinsamen Liste, wie es zuletzt abgeholt wurde */
export interface GroupMember {
  card: RemoteCard;
  /** Zeitstempel des Stands */
  at: number;
}

/**
 * Eine gemeinsame Liste (Klasse, Verein, Hausgemeinschaft): Alle tragen
 * sich selbst ein und halten ihren Eintrag aktuell.
 */
export interface SharedGroup {
  /** Kennung des Fachs der Mitgliederliste */
  id: string;
  name: string;
  /** Geheimnis der Liste; es steht im Einladungslink */
  secret: string;
  /** Was die anderen von mir sehen */
  fields: string[];
  joinedAt: string;
  changedAt?: string;
  /** true: Mitglieder erscheinen auch in meinen Kontakten */
  adopt?: boolean;
  /** Zuletzt abgeholte Mitglieder (Schlüssel: Kurzform ihres Schlüssels) */
  members?: Record<string, GroupMember>;
}

/** Antwort eines Empfängers auf die Bitte um seine Postanschrift */
export interface OccasionAnswer {
  /**
   * `once`: einmalig für diesen Anlass genannt, bleibt beim Anlass.
   * `confirmed`: Der Empfänger bestätigt die Anschrift, die er dauerhaft freigibt.
   * `link`: Der Empfänger hält seine Anschrift künftig über einen Link aktuell.
   */
  mode: 'once' | 'confirmed' | 'link';
  /** Die genannte Anschrift samt Namen (fehlt, wenn nur bestätigt wurde) */
  address?: RemoteCard;
  /** Zeitpunkt der Antwort (Millisekunden) */
  at: number;
}

/** Ein Kontakt in einem Anlass */
export interface OccasionEntry {
  /** Geheimnis des persönlichen Links; fehlt, solange nicht gefragt wurde */
  secret?: string;
  askedAt?: string;
  /** Bis wann der Link beantwortet werden kann */
  expiresAt?: string;
  revoked?: boolean;
  answer?: OccasionAnswer;
}

/**
 * Ein Anlass, für den Postanschriften eingesammelt werden, z. B.
 * "Hochzeitseinladungen". Schlüssel in `entries` ist die Kennung des Kontakts.
 */
export interface Occasion {
  id: string;
  name: string;
  createdAt: string;
  entries: Record<string, OccasionEntry>;
}

export const LINK_SOURCE_ID = 'link';
export const LINK_SOURCE_NAME = 'Karten per Link';

/** Karten, die mir jemand ohne App zurückgeschickt hat */
export const REPLY_SOURCE_ID = 'reply';
export const REPLY_SOURCE_NAME = 'Zurückgeschickte Karten';

export function groupSourceId(groupId: string): string {
  return `group:${groupId}`;
}

/** Wie viele Mitglieder eine gemeinsame Liste höchstens hat */
export const MAX_GROUP_MEMBERS = 200;

/** Wie lange eine unbeantwortete oder nicht zustande gekommene Vorstellung bestehen bleibt */
export const INTRO_MAX_AGE_DAYS = 30;

/**
 * Ein Handschlag (siehe handshake/format.ts). Der Zustand ergibt sich aus den
 * Angaben: Mit `accept` gilt er, sonst ist er offen, abgelehnt oder zurückgezogen.
 */
export interface Handshake {
  id: string;
  connectionId: string;
  /** true: Ich habe ihn vorgeschlagen */
  mine: boolean;
  /** Die Abmachung genau in der unterschriebenen Form */
  terms: string;
  /** Unterschrift dessen, der vorgeschlagen hat */
  offer: string;
  /** Foto; fehlt beim Empfänger, bis es angekommen ist */
  photo?: string;
  accept?: { at: string; sig: string };
  declinedAt?: string;
  withdrawnAt?: string;
  /** Die andere Seite weiß Bescheid, mehr ist nicht zu melden */
  settled?: boolean;
  /** Letzte Änderung */
  changedAt: string;
  /** Nachweis auf der Doichain */
  proof?: { root: string; path: Array<{ side: 'l' | 'r'; hash: string }>; block: number; time: string; txid: string };
}

export interface AppState {
  schemaVersion: string;
  myCard: AddressCard;
  connections: Record<string, Connection>;
  tags: Record<string, Tag>;
  /** Importquellen (ab Schema 2.1) */
  sources?: Record<string, ImportSource>;
  /** Paare (pairKey), die der Nutzer als verschiedene Personen bestätigt hat */
  notDuplicates?: Record<string, boolean>;
  activity: ActivityEntry[];
  knownPeers: string[];
  /** Vorstellungen, die ich ausgesprochen habe (ab Schema 2.2) */
  introsOut?: Record<string, IntroOut>;
  /** Vorstellungen, die ich erhalten habe (Schlüssel: Kennung der Person) */
  introsIn?: Record<string, IntroIn>;
  /** Wiederherstellung über Vertraute (ab Schema 2.2) */
  trust?: TrustSetup;
  /** Frühere Vertraute, die ihren Teil noch löschen sollen */
  trustDropped?: string[];
  /** Meine Karte als Link (ab App 0.8) */
  links?: Record<string, CardLink>;
  /** Fremde Karten, die ich per Link erhalten habe (Schlüssel: Fach) */
  follows?: Record<string, CardFollow>;
  /** Gemeinsame Listen, in denen ich stehe (Schlüssel: Fach der Mitgliederliste) */
  groups?: Record<string, SharedGroup>;
  /** Anlässe, für die ich Postanschriften einsammle (ab App 0.9) */
  occasions?: Record<string, Occasion>;
  /** Karten, die auf meinen Link hin zurückkamen und auf mich warten (ab App 0.10) */
  received?: Record<string, ReceivedCard>;
  /** Handschläge: was ich mit Kontakten ausgemacht habe (ab App 0.12) */
  handshakes?: Record<string, Handshake>;
}

// --- Nachrichten zwischen zwei Geräten ---

export interface HelloMessage {
  type: 'HELLO';
  pubKey: string;
  appVersion: string;
  schemaVersion: string;
  /** Einmalwert, den die Gegenseite zum Nachweis ihrer Identität signiert */
  nonce?: string;
  /** Fassung des Identitätsnachweises (siehe p2p/auth.ts) */
  auth?: number;
  /** Rolle bei einer Einladung: `host` lädt ein, `guest` nimmt an. Zwei Gäste verbinden sich nie miteinander. */
  invite?: 'host' | 'guest';
}

/** Nachfrage, ob die direkte Verbindung noch lebt, und die Antwort darauf */
export interface ProbeMessage {
  type: 'PING' | 'PONG';
}

/** "Diese Einladung gilt nicht mehr": Antwort an jemanden, der einen benutzten Code eingibt */
export interface RefusedMessage {
  type: 'REFUSED';
}

/** "Ich bin die Person, die ihr Adressbuch wiederherstellt: Gib mir deinen Teil" */
export interface RecoverAskMessage {
  type: 'RECOVER_ASK';
}

/** Zwei schon Verbundene treffen sich im Raum einer Einladung: Wer von ihnen lädt ein? */
export interface InviteRoleMessage {
  type: 'INVITE_ROLE';
  /** Raum der Einladung: Eine Rolle gilt nur für diese */
  room: string;
  role: 'host' | 'guest';
}

export interface AuthMessage {
  type: 'AUTH';
  signature: string;
  /** Nachweis, dass die eingeladene Person den Einladungslink kennt */
  proof?: string;
}

export interface PolicyMessage {
  type: 'POLICY';
  allowedFields: string[];
}

export interface StateHashMessage {
  type: 'STATE_HASH';
  hash: string;
}

export interface PatchMessage {
  type: 'PATCH';
  schemaVersion?: string;
  fields: Record<string, unknown>;
  /** Befristete Freigabe: Ab diesem Zeitpunkt gelten nur noch die Felder in `keep` */
  until?: string;
  keep?: string[];
  /**
   * Zeitstempel des Stands (Millisekunden). Ein älterer Stand überschreibt
   * keinen neueren, etwa wenn ein zweites Gerät derselben Person noch nicht
   * abgeglichen ist.
   */
  at?: number;
}

export interface AckMessage {
  type: 'ACK';
  hash?: string;
}

/** "Ich möchte dich mit dieser Person bekannt machen" */
export interface IntroMessage {
  type: 'INTRO';
  id: string;
  pubKey: string;
  name: string;
}

export interface IntroAckMessage {
  type: 'INTRO_ACK';
  id: string;
}

/** "Welchen Stand meines Tresors bewahrst du auf?" */
export interface VaultCheckMessage {
  type: 'VAULT_CHECK';
  setId: string;
}

export interface VaultStateMessage {
  type: 'VAULT_STATE';
  setId: string | null;
  version: string | null;
}

/** Ein Stück des Tresors samt Teil des Schlüssels (zum Aufbewahren oder bei der Wiederherstellung) */
export interface VaultPutMessage {
  type: 'VAULT_PUT' | 'RECOVER_PUT';
  setId: string;
  threshold: number;
  share: string;
  version: string;
  seq: number;
  total: number;
  data: string;
  /** Bei der Wiederherstellung: Name der helfenden Person */
  from?: string;
}

export interface VaultAckMessage {
  type: 'VAULT_ACK' | 'RECOVER_ACK';
  setId: string;
  version: string;
}

/** "Lösche, was du für mich aufbewahrst" und die Bestätigung dazu */
export interface VaultDropMessage {
  type: 'VAULT_DROP' | 'VAULT_DROPPED';
}

/** Abgleich zwischen den eigenen Geräten: "Dieses Adressbuch habe ich" */
export interface OwnStateMessage {
  type: 'OWN_STATE';
  /** Kennung der eigenen Karte; sie ist auf allen gekoppelten Geräten gleich */
  cardId: string;
  schemaVersion: string;
}

/** Ein Stück einer Abgleich-Nachricht zwischen den eigenen Geräten */
export interface OwnSyncMessage {
  type: 'OWN_SYNC';
  seq: number;
  total: number;
  data: string;
}

/** Koppeln eines weiteren eigenen Geräts (siehe own/pairing) */
export type PairMessage =
  | { type: 'PAIR_COMMIT'; commit: string }
  | { type: 'PAIR_KEY'; key: string }
  | { type: 'PAIR_REVEAL'; key: string; nonce: string }
  | { type: 'PAIR_DATA'; seq: number; total: number; data: string }
  | { type: 'PAIR_DONE' };

/** Neues zu Handschlägen mit diesem Kontakt, siehe handshake/book.ts */
export interface HandshakeMessage {
  type: 'HANDSHAKE';
  items: unknown;
}

/** Das Foto zu einem vorgeschlagenen Handschlag */
export interface HandshakePhotoMessage {
  type: 'HANDSHAKE_PHOTO';
  id: string;
  photo: string;
}

/** Chat zwischen zwei Geräten, siehe chat/chat.ts */
export type ChatWireMessage =
  | { type: 'CHAT_HI' }
  | { type: 'CHAT_MSG'; id: string; text: string; at: number }
  | { type: 'CHAT_ACK'; id: string }
  | { type: 'CHAT_TYPING' };

export type P2PMessage =
  | ChatWireMessage
  | HandshakeMessage
  | HandshakePhotoMessage
  | OwnStateMessage
  | OwnSyncMessage
  | PairMessage
  | VaultCheckMessage
  | VaultStateMessage
  | VaultPutMessage
  | VaultAckMessage
  | VaultDropMessage
  | IntroMessage
  | IntroAckMessage
  | HelloMessage
  | ProbeMessage
  | RefusedMessage
  | AuthMessage
  | InviteRoleMessage
  | RecoverAskMessage
  | PolicyMessage
  | StateHashMessage
  | PatchMessage
  | AckMessage;

export function createEmptyCard(id: string): AddressCard {
  const card = { id, updatedAt: new Date().toISOString(), custom: {} } as AddressCard;
  for (const field of ADDRESS_CARD_FIELDS) {
    card[field] = '';
  }
  return card;
}

export function isLocalContact(connection: Connection): boolean {
  return connection.kind === 'local';
}
