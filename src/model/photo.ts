/**
 * Das Bild auf einer Karte: ein kleines quadratisches JPEG als Text
 * (data:image/jpeg;base64,…).
 *
 * Es muss mit der übrigen Karte in ein Fach beim Dienst passen (32 KB nach
 * dem Verschlüsseln) und wird auf jedem Gerät jedes Kontakts gespeichert.
 * Deshalb ist die Größe eng begrenzt. Empfangene Bilder werden geprüft, bevor
 * sie angezeigt oder gespeichert werden.
 */

export const PHOTO_FIELD = 'photo';
/** Kantenlänge in Pixeln */
export const PHOTO_SIZE = 192;
/** Obergrenze für den gesamten Text (rund 9 KB Bilddaten) */
export const MAX_PHOTO_CHARS = 12_000;
/** So groß darf ein empfangenes Bild laut seinen Kopfdaten höchstens sein */
const MAX_EDGE = 512;

const PREFIX = 'data:image/jpeg;base64,';

/** Breite und Höhe aus den Kopfdaten eines JPEG, null bei allem anderen */
function jpegSize(bytes: string): { width: number; height: number } | null {
  const at = (index: number) => bytes.charCodeAt(index);
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  let pos = 2;
  while (pos + 9 < bytes.length) {
    if (at(pos) !== 0xff) return null;
    const marker = at(pos + 1);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: at(pos + 5) * 256 + at(pos + 6), width: at(pos + 7) * 256 + at(pos + 8) };
    const length = at(pos + 2) * 256 + at(pos + 3);
    if (length < 2 || marker === 0xda) return null;
    pos += 2 + length;
  }
  return null;
}

/** true für ein JPEG als Text, das weder zu groß noch etwas anderes ist */
export function isJpeg(value: unknown, maxChars: number, maxEdge: number): value is string {
  if (typeof value !== 'string' || value.length > maxChars || !value.startsWith(PREFIX)) return false;
  const data = value.slice(PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) return false;
  const size = jpegSize(atob(data));
  return !!size && size.width > 0 && size.height > 0 && size.width <= maxEdge && size.height <= maxEdge;
}

/** true für ein Bild, das die App auf einer Karte anzeigen und speichern darf */
export function isPhoto(value: unknown): value is string {
  return isJpeg(value, MAX_PHOTO_CHARS, MAX_EDGE);
}

/** Die reinen Bilddaten (Base64), etwa für eine vCard */
export function photoData(photo: string): string {
  return photo.slice(PREFIX.length);
}

/** Öffnet eine Bilddatei. Die Adresse in `src` gibt frei, wer das Bild nicht mehr braucht. */
export function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => (image.naturalWidth > 0 && image.naturalHeight > 0 ? resolve(image) : reject(new Error('leer')));
    image.onerror = () => reject(new Error('nicht lesbar'));
    image.src = url;
  }).catch((error) => {
    URL.revokeObjectURL(url);
    throw error;
  });
}

/** Der sichtbare Ausschnitt: Mittelpunkt in Bildpunkten und Vergrößerung ab 1 */
export interface Crop {
  x: number;
  y: number;
  zoom: number;
}

export const MAX_ZOOM = 5;

/** Kantenlänge des Ausschnitts in Bildpunkten der Vorlage */
export function cropSide(width: number, height: number, zoom: number): number {
  return Math.min(width, height) / zoom;
}

/** Hält den Ausschnitt innerhalb des Bildes */
export function clampCrop(crop: Crop, width: number, height: number): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom));
  const half = cropSide(width, height, zoom) / 2;
  const limit = (value: number, size: number) => Math.min(size - half, Math.max(half, value));
  return { zoom, x: limit(crop.x, width), y: limit(crop.y, height) };
}

/**
 * Schneidet das Bild zu und verkleinert es, bis es passt. Durch das neue
 * Zeichnen fallen Aufnahmeort und andere Zusatzangaben der Kamera weg.
 * Gibt null zurück, wenn das nicht gelingt.
 */
export function renderPhoto(image: HTMLImageElement, crop: Crop): string | null {
  const side = cropSide(image.naturalWidth, image.naturalHeight, crop.zoom);
  for (const size of [PHOTO_SIZE, 144, 96]) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;
    // JPEG kennt keine Durchsichtigkeit
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size, size);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, crop.x - side / 2, crop.y - side / 2, side, side, 0, 0, size, size);
    for (const quality of [0.86, 0.78, 0.7, 0.6, 0.5]) {
      const photo = canvas.toDataURL('image/jpeg', quality);
      if (isPhoto(photo)) return photo;
    }
  }
  return null;
}
