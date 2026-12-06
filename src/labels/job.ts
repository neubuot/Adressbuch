/**
 * Was gedruckt oder zu einem Anlass zusammengestellt werden soll, wandert
 * als kleine Notiz von einer Ansicht zur nächsten. Sie gilt nur für dieses
 * Browserfenster.
 */

import { navigate } from '../router';

const LABEL_JOB_KEY = 'adressbuch.etiketten';
const PICK_KEY = 'adressbuch.anlass.auswahl';

export interface LabelJob {
  /** Kontakte, für die Etiketten gedruckt werden sollen */
  ids: string[];
  /** Anlass, aus dem die Anschriften stammen; ohne Angabe gelten die Karten der Kontakte */
  occasionId?: string;
}

function read<T>(key: string): T | null {
  try {
    const text = sessionStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ohne Speicher geht die Auswahl beim Wechsel der Ansicht verloren
  }
}

/** Öffnet die Druckvorschau für die genannten Kontakte */
export function openLabels(job: LabelJob): void {
  write(LABEL_JOB_KEY, job);
  navigate('etiketten');
}

export function readLabelJob(): LabelJob | null {
  const job = read<LabelJob>(LABEL_JOB_KEY);
  return job && Array.isArray(job.ids) ? job : null;
}

/** Beginnt einen neuen Anlass mit den in der Kontaktliste ausgewählten Kontakten */
export function startOccasionWith(ids: string[]): void {
  write(PICK_KEY, ids);
  navigate('mehr', 'anlaesse');
}

/** Die vorgemerkte Auswahl, einmalig */
export function takeOccasionPick(): string[] {
  const ids = read<string[]>(PICK_KEY);
  try {
    sessionStorage.removeItem(PICK_KEY);
  } catch {
    // nichts vorgemerkt
  }
  return Array.isArray(ids) ? ids : [];
}
