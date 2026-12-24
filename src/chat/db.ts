/**
 * Ablage der Chats auf diesem Gerät.
 *
 * Bewusst eine eigene Datenbank und nicht das Adressbuch: Dessen Inhalt geht in
 * die Sicherung, in den Tresor bei Vertrauten und auf die eigenen anderen
 * Geräte, und es behält frühere Stände. Ein Chat soll nichts davon. Was hier
 * gelöscht wird, ist gelöscht.
 */

import Dexie, { type Table } from 'dexie';

export interface ChatMessage {
  /** Kontakt, Richtung und Kennung zusammen: Doppeltes fällt auf */
  key: string;
  /** Kennung des Kontakts */
  peer: string;
  id: string;
  mine: boolean;
  text: string;
  /** Wann sie geschrieben wurde (Millisekunden) */
  at: number;
  /** Reihenfolge auf diesem Gerät: wann sie hier geschrieben wurde oder ankam */
  order: number;
  /** Eigene Nachricht: Das andere Gerät hat sie gespeichert */
  delivered?: boolean;
  /** Erhaltene Nachricht: Sie war schon auf dem Bildschirm */
  read?: boolean;
}

/** Was der Chat von seiner Ablage braucht (in den Tests eine Liste im Speicher) */
export interface ChatShelf {
  all(): Promise<ChatMessage[]>;
  of(peer: string): Promise<ChatMessage[]>;
  put(messages: ChatMessage[]): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

class ChatDB extends Dexie {
  messages!: Table<ChatMessage, string>;

  constructor() {
    super('P2PAddressBookChat');
    this.version(1).stores({ messages: 'key, peer' });
  }
}

export function createShelf(): ChatShelf {
  const db = new ChatDB();
  return {
    all: () => db.messages.toArray(),
    of: (peer) => db.messages.where('peer').equals(peer).toArray(),
    put: async (messages) => {
      await db.messages.bulkPut(messages);
    },
    remove: (keys) => db.messages.bulkDelete(keys),
  };
}
