/**
 * Das eigene Bild auswählen, zuschneiden, ersetzen oder entfernen. Es wird auf
 * dem Gerät verkleinert, das Original verlässt es nie.
 */

import { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { store } from '../store/automerge-store';
import { displayNameOfCard } from '../model/contact';
import { MAX_ZOOM, PHOTO_FIELD, clampCrop, cropSide, renderPhoto, type Crop } from '../model/photo';
import { Avatar } from './Page';
import { Icon } from './Icon';

function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => (image.naturalWidth > 0 && image.naturalHeight > 0 ? resolve(image) : reject(new Error('leer')));
    image.onerror = () => reject(new Error('nicht lesbar'));
    image.src = url;
  }).catch((error) => {
    URL.revokeObjectURL(url);
    throw error;
  }) as Promise<HTMLImageElement>;
}

interface CropDialogProps {
  image: HTMLImageElement;
  onDone: (photo: string) => void;
  onFail: () => void;
  onCancel: () => void;
}

const CropDialog: React.FC<CropDialogProps> = ({ image, onDone, onFail, onCancel }) => {
  const { naturalWidth: width, naturalHeight: height } = image;
  const ref = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // Bei Hochformat sitzt das Gesicht meist etwas über der Mitte
  const [crop, setCrop] = useState<Crop>(() =>
    clampCrop({ x: width / 2, y: height > width ? height * 0.42 : height / 2, zoom: 1 }, width, height)
  );

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const update = (next: (current: Crop) => Crop) => setCrop((current) => clampCrop(next(current), width, height));
  const side = cropSide(width, height, crop.zoom);

  const onPointerMove = (event: React.PointerEvent) => {
    const known = pointers.current;
    const before = known.get(event.pointerId);
    const box = stage.current?.getBoundingClientRect();
    if (!before || !box) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...known].find(([id]) => id !== event.pointerId)?.[1];
    known.set(event.pointerId, now);
    if (other) {
      // Zwei Finger: vergrößern und verkleinern
      const was = Math.hypot(before.x - other.x, before.y - other.y);
      const is = Math.hypot(now.x - other.x, now.y - other.y);
      if (was > 0) update((current) => ({ ...current, zoom: current.zoom * (is / was) }));
      return;
    }
    update((current) => {
      const perPixel = cropSide(width, height, current.zoom) / box.width;
      return { ...current, x: current.x - (now.x - before.x) * perPixel, y: current.y - (now.y - before.y) * perPixel };
    });
  };

  const release = (event: React.PointerEvent) => pointers.current.delete(event.pointerId);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    update((current) => {
      const by = cropSide(width, height, current.zoom) / 20;
      return { ...current, x: current.x + step[0] * by, y: current.y + step[1] * by };
    });
  };

  const apply = () => {
    const photo = renderPhoto(image, crop);
    if (photo) onDone(photo);
    else onFail();
  };

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="crop-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 className="dialog-title" id="crop-title">
        Ausschnitt wählen
      </h2>
      <div
        ref={stage}
        className="crop"
        tabIndex={0}
        role="group"
        aria-label="Bildausschnitt, mit den Pfeiltasten verschieben"
        data-testid="crop"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={onKeyDown}
      >
        <img
          src={image.src}
          alt=""
          draggable={false}
          style={{
            width: `${(width / side) * 100}%`,
            height: `${(height / side) * 100}%`,
            left: `${50 - (crop.x / side) * 100}%`,
            top: `${50 - (crop.y / side) * 100}%`,
          }}
        />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="crop-zoom">
          Größe
        </label>
        <input
          className="crop-zoom"
          id="crop-zoom"
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.05}
          value={crop.zoom}
          onChange={(event) => {
            const zoom = Number(event.target.value);
            update((current) => ({ ...current, zoom }));
          }}
        />
        <span className="field-hint">Zieh das Bild, bis dein Gesicht im Kreis sitzt.</span>
      </div>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={apply}>
          Bild übernehmen
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </dialog>
  );
};

export const PhotoEditor: React.FC = () => {
  const { appState, notify } = useAppContext();
  const input = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState('');

  const photo = appState.myCard.photo ?? '';
  // Wer gar nichts von mir sieht, soll auch nicht über „Allen zeigen“ etwas bekommen
  const sharing = Object.values(appState.connections).filter(
    (connection) => connection.kind !== 'local' && connection.allowedFields.length > 0
  );
  const seeing = sharing.filter((connection) => connection.allowedFields.includes(PHOTO_FIELD)).length;

  useEffect(() => () => {
    if (image) URL.revokeObjectURL(image.src);
  }, [image]);

  const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Dieselbe Datei soll sich noch einmal auswählen lassen
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      setImage(await loadImage(file));
    } catch {
      setError('Dieses Bild lässt sich nicht öffnen. Nimm eine andere Datei, am besten im Format JPEG oder PNG.');
    }
  };

  const save = async (next: string) => {
    setImage(null);
    await store.setMyPhoto(next);
    notify(next ? 'Dein Bild ist gespeichert.' : 'Dein Bild ist entfernt.');
  };

  const showAll = async () => {
    const count = await store.sharePhotoWithAll();
    notify(count === 1 ? 'Ein weiterer Kontakt sieht jetzt dein Bild.' : `${count} weitere Kontakte sehen jetzt dein Bild.`);
  };

  return (
    <div className="photo-edit section" data-testid="photo-edit">
      <Avatar name={displayNameOfCard(appState.myCard) || 'Dein Name'} photo={photo} large />
      <div className="photo-text">
        <p className="strong">Dein Bild</p>
        <p className="small muted" data-testid="photo-state">
          {!photo
            ? 'Damit man dich auf einen Blick erkennt. Wer es sieht, entscheidest du.'
            : sharing.length === 0
              ? 'Noch sieht es niemand. Beim Verbinden wählst du, ob es dabei ist.'
              : seeing === 0
                ? 'Noch sieht es keiner deiner Kontakte.'
                : seeing === sharing.length
                  ? 'Alle Kontakte, die Angaben von dir sehen, sehen auch dein Bild.'
                  : `${seeing} von ${sharing.length} Kontakten sehen dein Bild.`}
        </p>
        <div className="actions actions-s">
          {photo && seeing < sharing.length && (
            <button type="button" className="btn btn-primary" onClick={() => void showAll()}>
              Allen Kontakten zeigen
            </button>
          )}
          <button type="button" className="btn" onClick={() => input.current?.click()}>
            <Icon name={photo ? 'edit' : 'plus'} />
            {photo ? 'Anderes Bild' : 'Bild auswählen'}
          </button>
          {photo && (
            <button type="button" className="btn btn-quiet" onClick={() => void save('')}>
              Entfernen
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" hidden onChange={(event) => void pick(event)} data-testid="photo-file" />
      {image && (
        <CropDialog
          image={image}
          onDone={(next) => void save(next)}
          onFail={() => {
            setImage(null);
            setError('Dieses Bild ließ sich nicht verkleinern. Nimm bitte ein anderes.');
          }}
          onCancel={() => setImage(null)}
        />
      )}
    </div>
  );
};
