// Willkommensschritt beim allerersten Start: statt Einführung, Erstwahl der Plugins und Startfenster nur eine Frage –
// „Ich bin neu“ (Anordnung Geführt, Maus „Einfach“) oder „Ich kenne CAD“ (Werkstatt wie gewohnt). Die mitgelieferten
// Plugins sind danach in beiden Fällen an. Modal: Tab wechselt zwischen den zwei Knöpfen, Enter wählt, Esc und ein
// Klick daneben tun nichts. Wann er kommt, sagt app/hilfe/zustand.ts willkommenBeimStart.

import { effect } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";
import { aktiv } from "../../befehle/rahmen.ts";
import { testmodus, willkommenTest } from "../../diagnose/testschnittstelle.ts";
import { fernBelegt } from "../../fern/verteiler.ts";
import { erstwahlStill } from "../../plugins/regal.ts";
import { einstellen } from "../../zustand/einstellungen.ts";
import { willkommenOffen } from "../hilfe/zustand.ts";
import { uebungStarten } from "../hilfe/uebung.ts";
import { wiederherstellung } from "../projekt.ts";
import { startfensterOffen } from "../tastatur.ts";
import { anordnungSetzen } from "./anordnung.ts";
import { tr } from "../../sprache/sprache.ts";
import "../../stil/willkommen.css";

/** Die Wahl übernehmen: Willkommensschritt und Einführung aus, bei „neu“ Geführt, Maus „Einfach“ und die Übung, Plugins still an. */
export async function willkommenWaehlen(wahl: "neu" | "cad"): Promise<void> {
  willkommenOffen.value = false;
  einstellen("willkommen", false);
  einstellen("einfuehrung", false);
  if (wahl === "neu") {
    anordnungSetzen("gefuehrt");
    einstellen("maus", "einfach");
    uebungStarten();
  }
  await erstwahlStill({ meldung: wahl === "cad" }).catch(() => {});
  // Wartet eine Wiederherstellung nach einem Absturz, wird sie jetzt angeboten (beim Start kam statt des Startfensters dieses Fenster)
  if ((!testmodus() || willkommenTest()) && wiederherstellung.peek() && startfensterOffen.peek() === null) startfensterOffen.value = "start";
}

/**
 * Arbeitet ein Client der Fernsteuerung (er ändert etwas oder ein Fernbefehl ist offen), weicht der Willkommensschritt –
 * wie das Startfenster. Sonst läge die Leiste mit Pause und Stopp unter der Abdeckung, und Esc käme nicht durch.
 * Es wird nichts gewählt und nichts gespeichert: Anordnung und Maus bleiben, beim nächsten Start fragt er noch einmal.
 */
export function willkommenWeichtFernsteuerung(): () => void {
  return effect(() => {
    const fern = fernBelegt.value !== null || aktiv.value?.quelle === "fern";
    if (fern && willkommenOffen.peek()) willkommenOffen.value = false;
  });
}

export function WillkommenFenster(): JSX.Element | null {
  const offen = willkommenOffen.value;
  const neu = useRef<HTMLButtonElement>(null);
  const cad = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!offen) return;
    neu.current?.focus();
    // Einfangphase: Tab bleibt zwischen den zwei Knöpfen, Esc tut nichts; Enter klickt den Knopf mit dem Fokus (Browser)
    const taste = (k: KeyboardEvent) => {
      if (k.key === "Tab") {
        const knoepfe = [neu.current, cad.current].filter((x): x is HTMLButtonElement => !!x);
        const i = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
        knoepfe[i < 0 ? 0 : (i + (k.shiftKey ? -1 : 1) + knoepfe.length) % knoepfe.length]?.focus();
      } else if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopImmediatePropagation();
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [offen]);
  if (!offen) return null;
  // Klick daneben: nichts – und der Fokus bleibt auf dem Knopf
  const daneben = (e: MouseEvent) => {
    if (e.target === e.currentTarget) e.preventDefault();
  };
  return (
    <div class="rahmen-hinter oben" onMouseDown={daneben}>
      <div class="rahmen-dialog willkommen" role="dialog" aria-modal="true" aria-label={tr("Willkommen")} data-testid="willkommen">
        <h3>{tr("Willkommen bei Formwerk")}</h3>
        <p>{tr("Hier baust du Teile für deinen 3D-Drucker. Wie möchtest du anfangen?")}</p>
        <div class="willkommen-knoepfe">
          <button type="button" ref={neu} class="willkommen-wahl primaer" data-testid="willkommen-neu" onClick={() => void willkommenWaehlen("neu")}>
            <span class="w-titel">{tr("Ich bin neu")}</span>
            <span class="w-text">{tr("Einfache Ansicht mit großen Knöpfen. Eine kurze Übung zeigt dir Schritt für Schritt dein erstes Teil.")}</span>
          </button>
          <button type="button" ref={cad} class="willkommen-wahl" data-testid="willkommen-cad" onClick={() => void willkommenWaehlen("cad")}>
            <span class="w-titel">{tr("Ich kenne CAD")}</span>
            <span class="w-text">{tr("Alle Werkzeuge und Tastenkürzel auf einen Blick – wie in anderen CAD-Programmen.")}</span>
          </button>
        </div>
        <p class="w-hinweis">
          {tr("Beides kannst du später unter Einstellungen → Aussehen & Bedienung ändern. Die mitgelieferten Plugins sind an – das änderst du unter Einstellungen → Plugins.")}
        </p>
      </div>
    </div>
  );
}
