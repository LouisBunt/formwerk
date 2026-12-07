// Verlauf der Werkstatt: unten eine Leiste mit einem Chip je Geometrie-Schritt und einem Marker. Den
// Marker ziehen (oder einen Chip anklicken, ←/→ am Marker) spult zurück: Rückgängig/Wiederholen bis zu diesem Schritt in
// einem Zug (zustand.ts zurueckspulen). Weiterarbeiten danach verwirft die gedämpften Schritte dahinter – wie nach
// Strg+Z. Rein sind Chips, Lücken und Tasten in verlauf-leiste.ts.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { aktiv } from "../../befehle/rahmen.ts";
import { fernBelegt } from "../../fern/verteiler.ts";
import { kannVor, kannZurueck, rueckgaengig, schrittName, verlaufStand, wiederholen, zurueckspulen } from "../zustand.ts";
import { type Chip, chipTitel, luecke, lueckeNachTaste, randScroll, zeitleiste, zielIndex } from "./verlauf-leiste.ts";
import { tr } from "../../sprache/sprache.ts";

// Bedient die Fernsteuerung einen Befehl oder ändert ein Client gerade etwas, ist die Leiste gesperrt – wie Strg+Z
// (tastatur.ts): ein Sprung mittendrin verschränkte sich mit seinem Schritt
export const FERN_SPERRE = tr("Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");

function springenZu(l: number) {
  const z = zeitleiste(verlaufStand.peek());
  return zurueckspulen(zielIndex(z, l));
}

export function Verlauf() {
  const fern = aktiv.value?.quelle === "fern" || fernBelegt.value !== null;
  const z = zeitleiste(verlaufStand.value);
  const spur = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  // Zug am Marker: Lücke, in der er zuletzt stand, Epoche nach unserem letzten Sprung, Zeigerlage
  const zug = useRef<{ luecke: number; epoche: number; x: number; id: number; bild: number } | null>(null);

  // Der Marker ist ein fester Knoten (Zeigerfang und Fokus überleben das Wandern) und liegt absolut in der Spur: hinter
  // dem Chip vor der Lücke, in der Mitte des Strichs davor/dahinter
  useLayoutEffect(() => {
    const el = spur.current;
    const m = marker.current;
    if (!el || !m) return;
    const chips = el.querySelectorAll<HTMLElement>("[data-chip]");
    const vor = z.luecke > 0 ? chips[z.luecke - 1] : undefined;
    const x = vor ? vor.offsetLeft + vor.offsetWidth + 6 : (chips[0]?.offsetLeft ?? 12) - 5;
    m.style.left = `${Math.max(0, x)}px`;
  });
  // Der Marker bleibt nach jeder Änderung im Bild (nicht während des Ziehens: dort scrollt der Rand)
  useEffect(() => {
    if (!zug.current) marker.current?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [z.luecke, z.chips.length]);
  useEffect(() => () => void (zug.current && cancelAnimationFrame(zug.current.bild)), []);

  const bild = () => {
    const g = zug.current;
    const el = spur.current;
    if (!g || !el) return;
    const r = el.getBoundingClientRect();
    el.scrollLeft += randScroll(g.x, r.left, r.right);
    const mitten = [...el.querySelectorAll<HTMLElement>("[data-chip]")].map((c) => {
      const b = c.getBoundingClientRect();
      return b.left + b.width / 2;
    });
    const l = luecke(mitten, g.x);
    if (l !== g.luecke) {
      if (aktiv.peek()?.quelle === "fern" || fernBelegt.peek() !== null) return ende(); // Fern-Sperre gilt auch mitten im Zug
      const jetzt = verlaufStand.peek();
      if (jetzt.epoche !== g.epoche) return ende(); // jemand anderes hat den Verlauf geändert: der Zug endet ohne Sprung
      springenZu(l);
      g.luecke = l;
      g.epoche = verlaufStand.peek().epoche;
    }
    g.bild = requestAnimationFrame(bild);
  };
  const ende = () => {
    if (zug.current) cancelAnimationFrame(zug.current.bild);
    zug.current = null;
  };
  const starten = (e: PointerEvent) => {
    if (fern || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    marker.current?.focus({ preventScroll: true });
    zug.current = { luecke: z.luecke, epoche: verlaufStand.peek().epoche, x: e.clientX, id: e.pointerId, bild: 0 };
    zug.current.bild = requestAnimationFrame(bild);
  };
  const bewegen = (e: PointerEvent) => {
    if (zug.current && e.pointerId === zug.current.id) zug.current.x = e.clientX;
  };
  const taste = (e: KeyboardEvent) => {
    if (fern) return;
    const l = lueckeNachTaste(z, e.key);
    if (l === null) return;
    e.preventDefault();
    e.stopPropagation(); // Pfeile am Marker sind kein Verschieben-Pfeil
    springenZu(l);
  };
  const rad = (e: WheelEvent) => {
    const el = spur.current;
    if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  };

  const markerEl = (
    <span
      ref={marker}
      class={`v-marker${zug.current ? " zieht" : ""}`}
      role="slider"
      tabIndex={fern ? -1 : 0}
      aria-label={tr("Verlaufsmarker")}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={z.chips.length}
      aria-valuenow={z.luecke}
      aria-valuetext={z.luecke === 0 ? tr("am Anfang") : tr`nach Schritt ${z.chips[z.luecke - 1]?.nr}`}
      aria-disabled={fern}
      title={fern ? FERN_SPERRE : tr("Ziehen: zurückspulen")}
      data-testid="verlauf-marker"
      onPointerDown={starten}
      onPointerMove={bewegen}
      onPointerUp={ende}
      onPointerCancel={ende}
      onLostPointerCapture={ende}
      onKeyDown={taste}
    />
  );
  const chip = (c: Chip) => (
    <button
      key={c.index}
      class={`v-chip${c.zukunft ? " zukunft" : ""}${z.chips[z.luecke - 1] === c ? " jetzt" : ""}`}
      data-chip={c.index}
      data-testid={`verlauf-chip-${c.nr}`}
      title={fern ? FERN_SPERRE : chipTitel(c)}
      aria-disabled={fern}
      onClick={() => fern || void zurueckspulen(c.index)}
    >
      <span class="v-nr">{c.nr}</span>
      <span class="v-name">{c.name}</span>
    </button>
  );

  return (
    <footer class="verlauf" data-testid="verlauf" aria-label={tr("Verlauf")}>
      <span class="v-titel">{tr("VERLAUF")}</span>
      <span class="v-schnell">
        <button data-testid="rueckgaengig" data-befehl="bearbeiten.rueckgaengig" disabled={!kannZurueck.value || fern} onClick={rueckgaengig} aria-label={tr("Rückgängig")} title={fern ? FERN_SPERRE : schrittName.value.zurueck ? tr`Rückgängig: ${schrittName.value.zurueck}` : ""}>
          ↶
        </button>
        <button data-testid="wiederholen" data-befehl="bearbeiten.wiederholen" disabled={!kannVor.value || fern} onClick={wiederholen} aria-label={tr("Wiederholen")} title={fern ? FERN_SPERRE : schrittName.value.vor ? tr`Wiederholen: ${schrittName.value.vor}` : ""}>
          ↷
        </button>
      </span>
      {z.aeltere > 0 && (
        <span class="v-aeltere" data-testid="verlauf-aeltere" title={tr("Ältere Schritte sind aus dem Speicher genommen")}>
          {tr`… ${z.aeltere} ältere`}
        </span>
      )}
      <button class="v-anfang" data-testid="verlauf-anfang" disabled={fern || verlaufStand.value.jetzt === 0} title={fern ? FERN_SPERRE : tr("Zurück zum Anfang")} onClick={() => void zurueckspulen(0)}>
        {tr("◁ Anfang")}
      </button>
      <div class="v-spur" ref={spur} data-testid="verlauf-spur" onWheel={rad}>
        {markerEl}
        {z.chips.map((c, i) => (
          <Fragment key={c.index}>
            {i > 0 && <span class="v-strich" />}
            {chip(c)}
          </Fragment>
        ))}
      </div>
      <span class="v-hinweis">{tr("Marker ziehen, um zu einem früheren Stand zurückzugehen")}</span>
    </footer>
  );
}
