import { useSyncExternalStore } from 'react';
import { chat } from './chat';

/** Der Chat; die Ansicht zeichnet sich neu, sobald sich darin etwas ändert */
export function useChat(): typeof chat {
  useSyncExternalStore(chat.subscribe, chat.getVersion);
  return chat;
}
