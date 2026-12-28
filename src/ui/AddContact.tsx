/** Das Plus auf der Startseite: alle Wege zu einem neuen Kontakt an einem Ort */

import { useEffect, useRef, useState } from 'react';
import { href } from '../router';
import { Icon, type IconName } from './Icon';

const WAYS: Array<{ icon: IconName; title: string; text: string; link: string }> = [
  {
    icon: 'link',
    title: 'Einladen und verbinden',
    text: 'Code zeigen oder Link schicken. Danach bleibt der Kontakt aktuell, und ihr könnt chatten.',
    link: href('verbinden'),
  },
  {
    icon: 'search',
    title: 'Ich habe einen Code oder Link',
    text: 'Einscannen, eintippen oder einfügen.',
    link: href('verbinden', 'code'),
  },
  {
    icon: 'edit',
    title: 'Kontakt anlegen',
    text: 'Selbst eintragen, ohne Verbindung.',
    link: href('neu'),
  },
  {
    icon: 'import',
    title: 'Aus dem Telefonbuch holen',
    text: 'Oder aus Google, Outlook und LinkedIn.',
    link: href('mehr', 'import'),
  },
];

export const AddContact: React.FC = () => {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open && ref.current && !ref.current.open) ref.current.showModal();
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="btn btn-icon"
        aria-label="Kontakt hinzufügen"
        title="Kontakt hinzufügen"
        onClick={() => setOpen(true)}
      >
        <Icon name="plus" />
      </button>
      {open && (
        <dialog
          ref={ref}
          className="dialog"
          aria-labelledby="add-title"
          onCancel={(event) => {
            event.preventDefault();
            setOpen(false);
          }}
        >
          <h2 className="dialog-title" id="add-title">
            Kontakt hinzufügen
          </h2>
          <div className="invite-choices">
            {WAYS.map((way, index) => (
              <a
                className={`invite-choice${index === 0 ? ' invite-choice-main' : ''}`}
                href={way.link}
                key={way.link}
                onClick={() => setOpen(false)}
              >
                <span className="option-title">
                  <Icon name={way.icon} size={20} /> {way.title}
                </span>
                <span className="option-desc">{way.text}</span>
              </a>
            ))}
          </div>
          <div className="actions">
            <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
              Abbrechen
            </button>
          </div>
        </dialog>
      )}
    </>
  );
};
