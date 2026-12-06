/**
 * Adressetiketten drucken: Vorschau, Format, Startposition und eine eigene
 * Druckansicht mit Maßen in Millimetern.
 *
 * Die Bögen werden zweimal gezeichnet: verkleinert als Vorschau auf dem
 * Bildschirm und in Originalgröße in einem eigenen Bereich, den nur der
 * Drucker sieht. Gedruckt wird über den Dialog des Browsers, dort lässt sich
 * auch als PDF speichern.
 */

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppContext } from '../context/AppContext';
import { Page, Section } from '../ui/Page';
import { href } from '../router';
import { contactName } from '../model/contact';
import { contactAddress, occasionRows } from '../model/occasion';
import { countryCode, formatAddress, missingParts } from '../labels/address';
import { readLabelJob } from '../labels/job';
import {
  A4,
  CUSTOM_FORMAT_ID,
  LABEL_TEMPLATES,
  checkFormat,
  labelBox,
  paginate,
  perSheet,
  type LabelFormat,
} from '../labels/layout';

const SETTINGS_KEY = 'adressbuch.etikett';

interface Settings {
  formatId: string;
  custom: Record<CustomField, string>;
}

type CustomField = 'width' | 'height' | 'columns' | 'rows' | 'marginTop' | 'marginLeft' | 'gapX' | 'gapY';

const CUSTOM_FIELDS: Array<{ key: CustomField; label: string; unit: string }> = [
  { key: 'width', label: 'Breite eines Etiketts', unit: 'mm' },
  { key: 'height', label: 'Höhe eines Etiketts', unit: 'mm' },
  { key: 'columns', label: 'Spalten', unit: '' },
  { key: 'rows', label: 'Zeilen', unit: '' },
  { key: 'marginTop', label: 'Rand oben', unit: 'mm' },
  { key: 'marginLeft', label: 'Rand links', unit: 'mm' },
  { key: 'gapX', label: 'Abstand waagrecht', unit: 'mm' },
  { key: 'gapY', label: 'Abstand senkrecht', unit: 'mm' },
];

const DEFAULT_CUSTOM: Record<CustomField, string> = {
  width: '70',
  height: '37',
  columns: '3',
  rows: '8',
  marginTop: '0',
  marginLeft: '0',
  gapX: '0',
  gapY: '0',
};

function loadSettings(): Settings {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') as Partial<Settings> | null;
    if (parsed && typeof parsed.formatId === 'string') {
      return { formatId: parsed.formatId, custom: { ...DEFAULT_CUSTOM, ...(parsed.custom ?? {}) } };
    }
  } catch {
    // dann die Vorgabe
  }
  return { formatId: LABEL_TEMPLATES[0].id, custom: { ...DEFAULT_CUSTOM } };
}

/** Zahl aus einer Eingabe; ein Komma gilt als Dezimaltrenner */
function toNumber(text: string): number {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() === '' ? NaN : value;
}

interface LabelEntry {
  id: string;
  name: string;
  lines: string[];
  missing: string[];
}

/**
 * Schriftgröße in Punkt, bei der die Anschrift in das Etikett passt: in der
 * Höhe nach der Zahl der Zeilen, in der Breite nach der längsten Zeile. Die
 * Breite ist geschätzt (ein Zeichen ist im Mittel gut halb so breit wie hoch).
 * Reicht auch die kleinste Schrift nicht, bricht die Zeile um.
 */
function fontSizeFor(format: LabelFormat, lines: string[]): number {
  const MM_PER_POINT = 0.3528;
  const byHeight = (format.height - 6) / Math.max(lines.length, 4) / MM_PER_POINT / 1.2;
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const byWidth = (format.width - 10) / (longest * 0.55) / MM_PER_POINT;
  return Math.floor(Math.min(12, Math.max(6, Math.min(byHeight, byWidth))) * 2) / 2;
}

const Sheets: React.FC<{ format: LabelFormat; sheets: Array<Array<number | null>>; entries: LabelEntry[]; offset: number }> = ({
  format,
  sheets,
  entries,
  offset,
}) => (
  <>
    {sheets.map((places, sheet) => (
      <div className="label-sheet" key={sheet} style={{ width: `${A4.width}mm`, height: `${A4.height}mm` }} data-testid="label-sheet">
        {places.map((index, position) => {
          const box = labelBox(format, position);
          const entry = index === null ? null : entries[index];
          const skipped = sheet === 0 && position < offset;
          return (
            <div
              key={position}
              className={`label${entry ? '' : ' label-empty'}${skipped ? ' label-skipped' : ''}`}
              data-testid={entry ? 'label' : undefined}
              data-position={position + 1}
              style={{
                left: `${box.left}mm`,
                top: `${box.top}mm`,
                width: `${format.width}mm`,
                height: `${format.height}mm`,
                fontSize: `${fontSizeFor(format, entry?.lines ?? [])}pt`,
              }}
            >
              {entry?.lines.map((line, number) => <div key={number}>{line}</div>)}
            </div>
          );
        })}
      </div>
    ))}
  </>
);

export const LabelsView: React.FC = () => {
  const { appState } = useAppContext();
  const [job] = useState(readLabelJob);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [start, setStart] = useState('1');
  const [off, setOff] = useState<string[]>([]);

  const occasion = job?.occasionId ? appState.occasions?.[job.occasionId] : undefined;
  const home = countryCode(appState.myCard.country) || 'DE';

  const all = useMemo<LabelEntry[]>(() => {
    if (!job) return [];
    const wanted = new Set(job.ids);
    if (occasion) {
      return occasionRows(occasion, appState.connections)
        .filter((row) => wanted.has(row.connection.id))
        .map((row) => ({ id: row.connection.id, name: row.name, lines: formatAddress(row.address, home), missing: row.missing }));
    }
    return job.ids
      .map((id) => appState.connections[id])
      .filter((connection) => !!connection)
      .map((connection) => {
        const address = contactAddress(connection);
        return { id: connection.id, name: contactName(connection), lines: formatAddress(address, home), missing: missingParts(address) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [job, occasion, appState.connections, home]);

  const complete = all.filter((entry) => entry.missing.length === 0);
  const incomplete = all.filter((entry) => entry.missing.length > 0);
  const printed = complete.filter((entry) => !off.includes(entry.id));

  const format = useMemo<LabelFormat>(() => {
    const template = LABEL_TEMPLATES.find((entry) => entry.id === settings.formatId);
    if (template) return template;
    const custom = settings.custom;
    return {
      id: CUSTOM_FORMAT_ID,
      name: 'Eigenes Format',
      width: toNumber(custom.width),
      height: toNumber(custom.height),
      columns: toNumber(custom.columns),
      rows: toNumber(custom.rows),
      marginTop: toNumber(custom.marginTop),
      marginLeft: toNumber(custom.marginLeft),
      gapX: toNumber(custom.gapX),
      gapY: toNumber(custom.gapY),
    };
  }, [settings]);

  const problems = checkFormat(format);
  const usable = problems.length === 0;
  const size = usable ? perSheet(format) : 0;
  const startPosition = Math.min(Math.max(Math.floor(toNumber(start)) || 1, 1), Math.max(size, 1));
  const sheets = usable ? paginate(printed.length, format, startPosition) : [];

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ohne Speicher gilt die Einstellung nur für diesen Druck
    }
  }, [settings]);

  // Nur solange diese Ansicht offen ist, gilt die Druckansicht mit den Bögen
  useEffect(() => {
    document.body.classList.add('printing-labels');
    return () => document.body.classList.remove('printing-labels');
  }, []);

  const back = occasion
    ? { href: href('mehr', 'anlaesse', occasion.id), label: occasion.name }
    : { href: href(), label: 'Kontakte' };

  if (!job || all.length === 0) {
    return (
      <Page title="Adressetiketten drucken" back={back}>
        <p>Es ist niemand ausgewählt. Wähle Kontakte in der Kontaktliste oder in einem Anlass aus und öffne den Druck von dort.</p>
      </Page>
    );
  }

  const toggle = (id: string) => setOff((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  const setCustom = (key: CustomField, value: string) =>
    setSettings((current) => ({ ...current, custom: { ...current.custom, [key]: value } }));

  return (
    <Page title="Adressetiketten drucken" back={back}>
      <Section title="Empfänger">
        <ul className="list" data-testid="label-recipients">
          {complete.map((entry) => (
            <li key={entry.id}>
              <label className="row">
                <input type="checkbox" className="row-check" checked={!off.includes(entry.id)} onChange={() => toggle(entry.id)} />
                <span className="row-main">
                  <span className="row-title">{entry.name}</span>
                  <span className="row-sub">{entry.lines.slice(1).join(', ')}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {incomplete.length > 0 && (
          <div className="note" style={{ marginTop: 'var(--s-3)' }} data-testid="label-incomplete">
            <p className="note-title">
              {incomplete.length === 1 ? 'Bei 1 Kontakt fehlen Angaben' : `Bei ${incomplete.length} Kontakten fehlen Angaben`}
            </p>
            <ul className="small">
              {incomplete.map((entry) => (
                <li key={entry.id}>
                  {entry.name}: {entry.missing.join(', ')}
                </li>
              ))}
            </ul>
            <p className="small muted">Für sie wird kein Etikett gedruckt.</p>
          </div>
        )}
      </Section>

      <Section title="Etikettenbogen">
        <div className="stack">
          <div className="field">
            <label className="field-label" htmlFor="label-format">
              Format (Bogen A4)
            </label>
            <select
              className="input"
              id="label-format"
              value={settings.formatId}
              onChange={(event) => setSettings((current) => ({ ...current, formatId: event.target.value }))}
            >
              {LABEL_TEMPLATES.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
              <option value={CUSTOM_FORMAT_ID}>Eigenes Format</option>
            </select>
            <span className="field-hint">Vergleiche die Maße mit der Packung deiner Etiketten.</span>
          </div>

          {format.id === CUSTOM_FORMAT_ID && (
            <div className="label-custom">
              {CUSTOM_FIELDS.map((field) => (
                <div className="field" key={field.key}>
                  <label className="field-label" htmlFor={`label-${field.key}`}>
                    {field.label}
                    {field.unit ? ` (${field.unit})` : ''}
                  </label>
                  <input
                    className="input"
                    id={`label-${field.key}`}
                    inputMode="decimal"
                    value={settings.custom[field.key]}
                    onChange={(event) => setCustom(field.key, event.target.value)}
                  />
                </div>
              ))}
            </div>
          )}

          {problems.map((problem) => (
            <p className="error" role="alert" key={problem}>
              {problem}
            </p>
          ))}

          <div className="field">
            <label className="field-label" htmlFor="label-start">
              Erstes freies Etikett auf dem ersten Bogen
            </label>
            <input
              className="input"
              id="label-start"
              type="number"
              min={1}
              max={Math.max(size, 1)}
              value={start}
              onChange={(event) => setStart(event.target.value)}
            />
            <span className="field-hint">
              Gezählt wird zeilenweise von links oben, 1 bis {size}. So lässt sich ein angebrochener Bogen weiterverwenden.
              Weitere Bögen beginnen bei 1.
            </span>
          </div>
        </div>
      </Section>

      <Section title="Vorschau">
        <p data-testid="label-summary">
          {printed.length === 1 ? '1 Etikett' : `${printed.length} Etiketten`} auf{' '}
          {sheets.length === 1 ? '1 Bogen' : `${sheets.length} Bögen`}
          {startPosition > 1 ? `, Beginn bei Etikett ${startPosition}` : ''}.
        </p>
        <div className="label-preview" aria-label="Vorschau der Etikettenbögen">
          <Sheets format={format} sheets={sheets} entries={printed} offset={startPosition - 1} />
        </div>
      </Section>

      <Section title="Drucken">
        <div className="stack">
          <div className="note">
            <p className="note-title">Im Druckdialog einstellen</p>
            <ul className="small">
              <li>Skalierung 100 % oder „Tatsächliche Größe“, nicht „An Seite anpassen“</li>
              <li>Kopf- und Fußzeilen ausschalten</li>
              <li>Papier A4, Hochformat, Ränder „Keine“ oder „Standard“</li>
            </ul>
            <p className="small muted">
              Drucke zuerst auf ein normales Blatt und halte es gegen den Etikettenbogen. Als Ziel lässt sich auch
              „Als PDF speichern“ wählen.
            </p>
          </div>
          <div className="actions">
            <button type="button" className="btn btn-primary" disabled={printed.length === 0 || !usable} onClick={() => window.print()}>
              Drucken
            </button>
          </div>
        </div>
      </Section>

      {createPortal(
        <div className="label-print">
          <Sheets format={format} sheets={sheets} entries={printed} offset={startPosition - 1} />
        </div>,
        document.body
      )}
    </Page>
  );
};
