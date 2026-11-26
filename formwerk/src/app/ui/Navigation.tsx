// Beschrifteter Würfel unten rechts in der 3D-Fläche (Anordnung „Geführt“): Seiten „Oben“, „Vorne“ … drehen sich mit
// der Kamera, ein Klick auf eine Seite dreht die Ansicht dorthin (weicher Übergang). Solange er da ist, zeichnet die
// Ansicht ihre Achsen-Kugeln nicht (wuerfelZeigen) – Werkstatt und Klassisch behalten sie. Die Lage folgt der
// Leinwand wie die Kugeln (unterer rechter Bereich, 128 px), neu gerechnet mit jeder Kamera- und Größenänderung.
// Bedient die Fernsteuerung gerade einen Befehl, zeigt der Würfel nur an.

import { useEffect } from "preact/hooks";
import { aktiv } from "../../befehle/rahmen.ts";
import { aktiveAnsicht2 } from "../ansicht/bindung2.ts";
import { WUERFEL_SEITEN, type WuerfelSeite, wuerfelMatrix } from "../ansicht/navigation.ts";
import { kameraTakt } from "../hilfen.ts";
import "../../stil/navigation.css";

const SEITEN = Object.keys(WUERFEL_SEITEN) as WuerfelSeite[];
const BEREICH = 128; // wie die Achsen-Kugeln der Ansicht (Ansicht2.wuerfelBereich)
const GROESSE = 64;

export function NavigationsWuerfel() {
  void kameraTakt.value;
  const a = aktiveAnsicht2();
  // Kugeln aus, solange der Würfel steht; jedes Bild erneut, falls die Ansicht neu entstand
  useEffect(() => {
    if (a) a.wuerfelZeigen = false;
  });
  useEffect(
    () => () => {
      const jetzt = aktiveAnsicht2();
      if (jetzt) jetzt.wuerfelZeigen = true;
    },
    [],
  );
  const flaeche = typeof document === "undefined" ? undefined : document.querySelector(".ansicht2-canvas")?.getBoundingClientRect();
  if (!a || !flaeche || flaeche.width < BEREICH || flaeche.height < BEREICH) return null;
  const k = a.kameraLesen();
  const gesperrt = aktiv.value?.quelle === "fern";
  const rand = (BEREICH - GROESSE) / 2;
  return (
    <div class="nav-wuerfel" data-testid="wuerfel" style={{ left: `${flaeche.right - BEREICH + rand}px`, top: `${flaeche.bottom - BEREICH + rand}px` }}>
      <div class="nw-koerper" style={{ transform: wuerfelMatrix(k) }}>
        {SEITEN.map((s) => (
          <button key={s} type="button" class={`nw-seite nw-${s}`} data-testid={`wuerfel-${s}`} title={WUERFEL_SEITEN[s].tipp} aria-label={WUERFEL_SEITEN[s].tipp} disabled={gesperrt} onClick={() => aktiveAnsicht2()?.ansicht(s)}>
            {WUERFEL_SEITEN[s].text}
          </button>
        ))}
      </div>
    </div>
  );
}
