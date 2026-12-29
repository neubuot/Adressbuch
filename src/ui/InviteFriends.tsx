/**
 * Freunde einladen: auffälliger Button in der Kopfzeile jeder Ansicht.
 *
 * Nach dem Antippen wählt man, ob man die App nur weiterempfiehlt oder die
 * Person gleich einlädt, sich mit einem zu verbinden. Im zweiten Fall geht es
 * in den üblichen Ablauf „Kontakt verbinden“, dort legt man fest, was die
 * Person sieht.
 */

import { useEffect, useRef, useState } from "react";
import { navigate } from "../router";
import { ShareLink } from "./ShareLink";
import { appLink } from "./share";
import { Icon } from "./Icon";

const RECOMMEND_TEXT =
  "Ich nutze dieses Adressbuch: Jeder pflegt seine eigene Kontaktkarte, und bei den anderen ist sie immer aktuell. Ohne Konto, die Daten bleiben auf dem eigenen Gerät. Probier es aus:";

export const InviteFriends: React.FC = () => {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"choose" | "recommend">("choose");

  // Der Dialog entsteht erst beim Öffnen, damit seine Überschrift nicht vor dem Seiteninhalt steht
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  const close = () => {
    setOpen(false);
    setStep("choose");
  };

  const show = () => {
    close();
    navigate("zeigen");
  };

  const connect = () => {
    close();
    navigate("verbinden");
  };

  return (
    <>
      <button
        type="button"
        className="btn-invite"
        onClick={() => setOpen(true)}
        data-testid="invite-friends"
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm-9 11c0-3 2.7-5 6-5 1 0 1.9.2 2.7.5M18 14v6m-3-3h6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Freunde einladen
      </button>

      {open && (
        <dialog
          ref={ref}
          className="dialog"
          aria-labelledby="invite-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          {step === "choose" ? (
            <>
              <h2 className="dialog-title" id="invite-title">
                Freunde einladen
              </h2>
              <p className="small">
                Je mehr deiner Kontakte mitmachen, desto seltener stimmt eine
                Nummer oder Adresse nicht mehr.
              </p>
              <div className="invite-choices">
                <button
                  type="button"
                  className="invite-choice invite-choice-main"
                  onClick={show}
                >
                  <span className="option-title">
                    <Icon name="qr" size={20} /> Meine Karte schicken
                  </span>
                  <span className="option-desc">
                    Als Link oder als Code zum Scannen. Die Person braucht keine
                    App und kann dir ihre Karte gleich zurückschicken.
                  </span>
                </button>
              </div>
              <details className="group">
                <summary>Andere Wege</summary>
                <div className="group-body invite-choices">
                <button
                  type="button"
                  className="invite-choice"
                  onClick={() => setStep("recommend")}
                >
                  <span className="option-title">Nur die App empfehlen</span>
                  <span className="option-desc">
                    Du schickst einen Link zur App. Ihr seid danach nicht
                    verbunden, und es gehen keine Angaben von dir mit.
                  </span>
                </button>
                <button
                  type="button"
                  className="invite-choice"
                  onClick={connect}
                >
                  <span className="option-title">
                    Einladen und gleich verbinden
                  </span>
                  <span className="option-desc">
                    Danach bleiben beide Karten aktuell, und ihr könnt chatten.
                    Du legst im nächsten Schritt fest, was die Person von dir
                    sieht.
                  </span>
                </button>
                </div>
              </details>
              <div className="actions">
                <button type="button" className="btn btn-quiet" onClick={close}>
                  Abbrechen
                </button>
              </div>
            </>
          ) : (
            <>
              <h2 className="dialog-title" id="invite-title">
                App empfehlen
              </h2>
              <p className="small">
                Schick den Link per Nachricht oder lass ihn mit der Kamera
                scannen. Wer ihn öffnet, legt sein eigenes Adressbuch an.
              </p>
              {
                <ShareLink
                  link={appLink()}
                  text={RECOMMEND_TEXT}
                  qrLabel="QR-Code mit dem Link zur App"
                  testId="recommend-link"
                />
              }
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => setStep("choose")}
                >
                  Zurück
                </button>
                <button type="button" className="btn" onClick={close}>
                  Fertig
                </button>
              </div>
            </>
          )}
        </dialog>
      )}
    </>
  );
};
