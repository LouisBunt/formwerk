// Schnittregler der Ansicht: Etikett „Schnitt bei Z = … mm“ (Klick: Wert tippen) und der senkrechte Regler.
// Ganz oben = aus; darunter schneidet er das Modell bei dieser Höhe auf (Innenansicht). Die Ansicht zeichnet den Schnitt
// (ansicht/schnittkappe.ts); hier steht nur die Bedienung. Rein sind Bereich, Rasten und Texte in ansicht/schnitt.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { reglerEnde, reglerLage, reglerSchritt, reglerStand, schnitt, type SchnittStand, schnittBereich, schnittEingabe, schnittKlemmen, schnittMitBereich, schnittText, schnittWert } from "../ansicht/schnitt.ts";
import { komma, tr } from "../../sprache/sprache.ts";

export function SchnittEtikett() {
  const s = schnitt.value;
  const b = schnittBereich.value;
  const [tippt, setTippt] = useState(false);
  const feld = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (tippt) feld.current?.select();
  }, [tippt]);
  if (!s.an) return null;
  const uebernehmen = (text: string) => {
    const v = schnittEingabe(text);
    setTippt(false);
    if (v === null || !b) return;
    const z = schnittKlemmen(v, b); // getippte Werte gelten genau (kein Rasten)
    schnitt.value = schnittMitBereich({ an: true, z }, b);
  };
  return tippt ? (
    <div class="schnitt-etikett tippt" data-testid="schnitt-etikett">
      <span class="schnitt-quadrat" />
      Z =
      <input
        ref={feld}
        class="schnitt-feld"
        data-testid="schnitt-feld"
        defaultValue={komma(String(s.z))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") uebernehmen(e.currentTarget.value);
          else if (e.key === "Escape") setTippt(false);
        }}
        onBlur={() => setTippt(false)}
      />
      mm
    </div>
  ) : (
    <button class="schnitt-etikett" data-testid="schnitt-etikett" title={tr("Klicken, um die Höhe zu tippen")} onClick={() => setTippt(true)}>
      <span class="schnitt-quadrat" />
      {schnittText(s.z)}
    </button>
  );
}

// Wird der Schnitt über den Regler ausgeschaltet, merkt sich der Stand die letzte Höhe (Menü/Suche schalten dort wieder ein)
const mitMerken = (neu: SchnittStand, alt: SchnittStand): SchnittStand => (neu.an ? neu : { an: false, z: alt.z });
const STUFEN = 1000;
const OBEN_AUS = 0.985; // so weit oben ist „aus“ (sonst bräuchte es die letzten Pixel)

export function Schnittregler() {
  const s = schnitt.value;
  const b = schnittBereich.value;
  const fein = useRef(false);
  const lage = b ? reglerLage(s, b) : 1;
  const wert = Math.round(lage * STUFEN);
  const wirken = (t: number) => {
    if (!b) return;
    const neu = mitMerken(reglerStand(t >= OBEN_AUS ? 1 : t, b, einstellungen.peek().raster, fein.current), schnitt.peek());
    if (neu.an !== schnitt.peek().an || neu.z !== schnitt.peek().z) schnitt.value = neu;
  };
  return (
    <div class="schnittregler" data-testid="schnittregler" title={b ? tr("Schnitt: ganz oben aus, darunter wird das Modell bei dieser Höhe aufgeschnitten (⇧ = 0,1 mm)") : tr("Nichts zu schneiden")}>
      <span class="sr-ende" data-testid="schnitt-max">{b ? reglerEnde(b.zMax) : "–"}</span>
      <input
        class="sr-regler"
        data-testid="schnitt-regler"
        type="range"
        min={0}
        max={STUFEN}
        step={1}
        value={wert}
        disabled={!b}
        aria-label={tr("Schnitthöhe Z")}
        aria-valuetext={s.an ? schnittWert(s.z) : "aus"}
        onInput={(e) => wirken(Number(e.currentTarget.value) / STUFEN)}
        onPointerDown={(e) => (fein.current = e.shiftKey)}
        onPointerMove={(e) => (fein.current = e.shiftKey)}
        onPointerUp={(e) => e.currentTarget.blur()} // danach gehören die Tasten wieder der Ansicht
        onKeyDown={(e) => {
          fein.current = e.shiftKey;
          if (!b || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          schnitt.value = mitMerken(reglerSchritt(schnitt.peek(), b, e.key === "ArrowUp" ? 1 : -1, einstellungen.peek().raster, e.shiftKey), schnitt.peek());
        }}
        onKeyUp={(e) => (fein.current = e.shiftKey)}
      />
      <span class="sr-ende" data-testid="schnitt-min">{b ? reglerEnde(b.zMin) : "–"}</span>
    </div>
  );
}

// Anordnungen ohne eigenen Platz für den Regler (alle außer Werkstatt): bei eingeschaltetem Schnitt schwebt er am rechten
// Rand, das Etikett oben links
export function SchnittFrei() {
  if (!schnitt.value.an) return null;
  return (
    <>
      <div class="insel insel-schnitt-etikett">
        <SchnittEtikett />
      </div>
      <div class="insel insel-schnitt-regler">
        <Schnittregler />
      </div>
    </>
  );
}
