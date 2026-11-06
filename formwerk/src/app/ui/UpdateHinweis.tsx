// Auto-Updater (0.96): unaufdringlicher Hinweis unten rechts („Formwerk 0.96 verfügbar – Neu: …“) und der
// Bestätigungsdialog. Installiert wird nur über „Installieren …“ → „Installieren“; davor fragt die App nach
// Ungespeichertem (Nachfrage-Fenster), danach bietet sie den Neustart an. Logik: app/update.ts.

import "../../stil/update.css";
import { useLayoutEffect, useRef } from "preact/hooks";
import { nachfrage } from "../projekt.ts";
import { hinweisText, updateDialog, updateDialogOeffnen, updateDialogSchliessen, updateHinweis, updateInstallieren, updateNeustarten, updateOrdnerZeigen, updateUeberspringen } from "../update.ts";

export function UpdateHinweis() {
  const f = updateHinweis.value;
  if (!f) return null;
  return (
    <div class="update-hinweis" role="status" data-testid="update-hinweis" title={f.neu ? `Neu: ${f.neu}` : undefined}>
      <span class="u-punkt" aria-hidden="true" />
      <span class="u-text" data-testid="update-hinweis-text">
        {hinweisText(f)}
      </span>
      <span class="u-knoepfe">
        {f.installierbar ? (
          <button type="button" class="u-primaer" data-testid="update-hinweis-installieren" onClick={() => updateDialogOeffnen(f)}>
            Installieren …
          </button>
        ) : (
          <button type="button" class="u-primaer" data-testid="update-hinweis-ordner" title={f.grund} onClick={() => void updateOrdnerZeigen(f)}>
            Ordner zeigen
          </button>
        )}
        <button type="button" data-testid="update-hinweis-ueberspringen" title="Beim Start keinen Hinweis mehr für diese Version" onClick={() => updateUeberspringen(f)}>
          Überspringen
        </button>
        <button type="button" class="u-zu" data-testid="update-hinweis-spaeter" aria-label="Später" title="Später (bis zum nächsten Start)" onClick={() => (updateHinweis.value = null)}>
          ×
        </button>
      </span>
    </div>
  );
}

export function UpdateDialog() {
  const d = updateDialog.value;
  const erster = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!d) return;
    erster.current?.focus();
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || nachfrage.peek()) return; // die Nachfrage darüber schließt sich selbst
      e.preventDefault();
      e.stopPropagation();
      updateDialogSchliessen();
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [d?.phase, !!d]);
  if (!d) return null;
  const f = d.fund;
  return (
    <div class="rahmen-hinter" onMouseDown={(e) => e.target === e.currentTarget && updateDialogSchliessen()}>
      <div class="rahmen-dialog rahmen-fenster update-dialog" role="alertdialog" aria-modal="true" aria-label={`Formwerk ${f.version} installieren`} data-testid="update-dialog" data-phase={d.phase}>
        {d.phase === "frage" && (
          <>
            <h3>Formwerk {f.version} installieren?</h3>
            {f.neu && (
              <p class="u-neu" data-testid="update-dialog-neu">
                <b>Neu:</b> {f.neu}
              </p>
            )}
            <ul class="u-schritte">
              <li>Vorher werden ungespeicherte Änderungen gesichert – Formwerk fragt nach.</li>
              <li>Das Paket aus „{f.ordnerName}“ wird gegen SHA256SUMS geprüft; weicht es ab, wird nichts installiert.</li>
              {f.art === "nutzer" ? (
                <li>Ersetzt wird die Installation „Für mich“ in ~/.local/opt/Formwerk – ohne Passwort.</li>
              ) : (
                <li>Installiert wird mit pacman. Das Passwort fragt das System (Polkit) selbst ab, nicht Formwerk.</li>
              )}
              <li>Danach Formwerk neu starten.</li>
            </ul>
            {!f.summen && <p class="u-warnung">In diesem Ordner fehlt SHA256SUMS – die Installation wird abgebrochen.</p>}
            <div class="d-knoepfe">
              <button type="button" ref={erster} onClick={updateDialogSchliessen} data-testid="update-abbrechen">
                Abbrechen <kbd>Esc</kbd>
              </button>
              <button type="button" class="primaer" onClick={() => void updateInstallieren()} data-testid="update-installieren">
                Installieren
              </button>
            </div>
          </>
        )}
        {d.phase === "laeuft" && (
          <>
            <h3>Formwerk {f.version} wird installiert …</h3>
            <p>{f.art === "nutzer" ? "Neue Version wird geprüft und eingesetzt." : "Paket wird geprüft und installiert. Das System fragt gleich nach dem Passwort."}</p>
          </>
        )}
        {d.phase === "fertig" && (
          <>
            <h3>Formwerk {f.version} ist installiert</h3>
            <p data-testid="update-fertig">Bitte Formwerk jetzt neu starten – bis dahin läuft noch die alte Version.</p>
            <div class="d-knoepfe">
              <button type="button" onClick={updateDialogSchliessen} data-testid="update-spaeter">
                Später
              </button>
              <button type="button" class="primaer" ref={erster} onClick={updateNeustarten} data-testid="update-neustart">
                Formwerk neu starten
              </button>
            </div>
          </>
        )}
        {d.phase === "fehler" && (
          <>
            <h3>Nicht installiert</h3>
            <p class="u-warnung" data-testid="update-fehler">
              {d.text}
            </p>
            <div class="d-knoepfe">
              <button type="button" class="primaer" ref={erster} onClick={updateDialogSchliessen} data-testid="update-schliessen">
                Schließen
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
