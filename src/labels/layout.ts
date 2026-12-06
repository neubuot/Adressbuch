/**
 * Etikettenbögen im Format A4: Maße in Millimetern und die Verteilung der
 * Anschriften auf Bögen, auch ab einer Startposition auf dem ersten Bogen.
 */

export const A4 = { width: 210, height: 297 } as const;

export interface LabelFormat {
  id: string;
  name: string;
  /** Breite und Höhe eines Etiketts */
  width: number;
  height: number;
  columns: number;
  rows: number;
  /** Abstand des ersten Etiketts vom oberen und linken Blattrand */
  marginTop: number;
  marginLeft: number;
  /** Abstand zwischen den Etiketten, waagrecht und senkrecht */
  gapX: number;
  gapY: number;
}

/**
 * Gängige Bögen. Die Maße folgen den üblichen Angaben der Hersteller und
 * sollten mit der Packung verglichen werden.
 */
export const LABEL_TEMPLATES: LabelFormat[] = [
  { id: '70x36', name: '70 × 36 mm, 3 × 8 (24 je Bogen, z. B. Avery Zweckform 3475)', width: 70, height: 36, columns: 3, rows: 8, marginTop: 4.5, marginLeft: 0, gapX: 0, gapY: 0 },
  { id: '63x38', name: '63,5 × 38,1 mm, 3 × 7 (21 je Bogen, z. B. Avery L7160)', width: 63.5, height: 38.1, columns: 3, rows: 7, marginTop: 15.15, marginLeft: 7.2, gapX: 2.55, gapY: 0 },
  { id: '99x38', name: '99,1 × 38,1 mm, 2 × 7 (14 je Bogen, z. B. Avery L7163)', width: 99.1, height: 38.1, columns: 2, rows: 7, marginTop: 15.15, marginLeft: 4.65, gapX: 2.5, gapY: 0 },
];

export const CUSTOM_FORMAT_ID = 'eigenes';

export function perSheet(format: LabelFormat): number {
  return Math.max(0, Math.floor(format.columns)) * Math.max(0, Math.floor(format.rows));
}

/** Prüft ein Format. Gibt Hinweise in Worten zurück; leer, wenn es auf A4 passt. */
export function checkFormat(format: LabelFormat): string[] {
  const problems: string[] = [];
  const numbers = [format.width, format.height, format.columns, format.rows, format.marginTop, format.marginLeft, format.gapX, format.gapY];
  if (numbers.some((value) => !Number.isFinite(value) || value < 0)) {
    return ['Bitte überall Zahlen ab 0 eintragen.'];
  }
  if (format.width < 10 || format.height < 10) problems.push('Ein Etikett muss mindestens 10 mm breit und hoch sein.');
  if (!Number.isInteger(format.columns) || !Number.isInteger(format.rows) || format.columns < 1 || format.rows < 1) {
    problems.push('Zeilen und Spalten müssen ganze Zahlen ab 1 sein.');
    return problems;
  }
  if (format.columns > 10 || format.rows > 30) problems.push('Höchstens 10 Spalten und 30 Zeilen.');
  const usedWidth = format.marginLeft + format.columns * format.width + (format.columns - 1) * format.gapX;
  const usedHeight = format.marginTop + format.rows * format.height + (format.rows - 1) * format.gapY;
  // Ein Zehntelmillimeter Spielraum für gerundete Herstellerangaben
  if (usedWidth > A4.width + 0.1) problems.push(`Die Etiketten sind zusammen ${round(usedWidth)} mm breit, das Blatt nur ${A4.width} mm.`);
  if (usedHeight > A4.height + 0.1) problems.push(`Die Etiketten sind zusammen ${round(usedHeight)} mm hoch, das Blatt nur ${A4.height} mm.`);
  return problems;
}

function round(value: number): string {
  return (Math.round(value * 10) / 10).toString().replace('.', ',');
}

/** Lage eines Etiketts auf dem Bogen in Millimetern (Position ab 0, zeilenweise) */
export function labelBox(format: LabelFormat, position: number): { left: number; top: number } {
  const column = position % format.columns;
  const row = Math.floor(position / format.columns);
  return {
    left: format.marginLeft + column * (format.width + format.gapX),
    top: format.marginTop + row * (format.height + format.gapY),
  };
}

/**
 * Verteilt `count` Anschriften auf Bögen. `start` ist die Position des ersten
 * Etiketts auf dem ersten Bogen (ab 1, zeilenweise gezählt), damit sich ein
 * angebrochener Bogen weiterverwenden lässt. Jeder Bogen ist eine Liste von
 * Plätzen: die Nummer der Anschrift oder null für einen leeren Platz. Alle
 * weiteren Bögen beginnen bei Position eins.
 */
export function paginate(count: number, format: LabelFormat, start = 1): Array<Array<number | null>> {
  const size = perSheet(format);
  if (size === 0 || count <= 0) return [];
  const offset = Math.min(Math.max(Math.floor(start) || 1, 1), size) - 1;
  const sheets: Array<Array<number | null>> = [];
  let next = 0;
  for (let sheet = 0; next < count; sheet++) {
    const places: Array<number | null> = [];
    for (let position = 0; position < size; position++) {
      const skipped = sheet === 0 && position < offset;
      places.push(!skipped && next < count ? next++ : null);
    }
    sheets.push(places);
  }
  return sheets;
}
