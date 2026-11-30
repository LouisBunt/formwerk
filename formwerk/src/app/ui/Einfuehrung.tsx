// Einführung (1.0): kurze Tour beim ersten Start und jederzeit über Hilfe, Menü oder Suche. Jeder Schritt
// hebt ein echtes Element hervor (app/hilfe/tour.ts: erstes sichtbares Ziel), der Rest ist abgedunkelt und nimmt keine
// Klicks an. Tasten: Enter/→ weiter, ← zurück, Esc überspringen (tastatur.ts zählt die Tour als modal). Fertig oder
// Überspringen speichert „nicht mehr zeigen“ (Einstellung `einfuehrung`).
// Dazu der Leerzustand: leere Szene zeigt dezent, mit welchen Tasten man sucht und Hilfe holt (wirksame Belegung).

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "../../stil/hilfe.css";
import { tastenFuer } from "../../befehle/tasten.ts";
import { belegung, einstellungen } from "../../zustand/einstellungen.ts";
import { PRESET_NAMEN } from "../ansicht/navigation.ts";
import { TOUR, tourLage } from "../hilfe/tour.ts";
import { tourBeenden, tourSchritt } from "../hilfe/zustand.ts";
import { HilfeText } from "./Hilfe.tsx";
import { tasteAnzeige } from "./ReglerPanel.tsx";
import { tr } from "../../sprache/sprache.ts";

// Erstes sichtbare Element der Ziele: mit Fläche, nicht versteckt, und sein Mittelpunkt liegt im Fenster und gehört dort
// wirklich zu ihm – nicht zu einer Leiste, die es verdeckt, und nicht zum Rand seiner rollenden Spalte. Tour, Übungskarte
// und ihr Rahmen zählen dabei nicht als Verdeckung. Ist ein Ziel so nicht zu sehen, wird es in seine Spalte gerollt; geht
// es auch dann nicht, gilt das nächste Ziel. Ohne Lagebestimmung des Browsers (Tests ohne Fenster) reicht das Fenster.
const HINWEISE = ".tour, .uebung-karte, .uebung-rahmen";
function imFenster(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (!(x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) return false;
  if (typeof document.elementsFromPoint !== "function") return true;
  const oben = document.elementsFromPoint(x, y).find((e) => !e.closest(HINWEISE));
  return !!oben && (oben === el || el.contains(oben));
}
export function tourZiel(ziele: readonly string[]): HTMLElement | null {
  if (typeof document === "undefined") return null;
  for (const s of ziele) {
    const da = [...document.querySelectorAll<HTMLElement>(s)].filter((el) => {
      if (el.closest(".tour")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      return !el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    });
    const sichtbar = da.find(imFenster);
    if (sichtbar) return sichtbar;
    for (const el of da) {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (imFenster(el)) return el;
    }
  }
  return null;
}

const RAND = 6; // px Luft um das hervorgehobene Element

export function Einfuehrung() {
  const i = tourSchritt.value;
  const [, neuZeichnen] = useState(0);
  const karte = useRef<HTMLDivElement>(null);
  const [lage, setLage] = useState<{ x: number; y: number } | null>(null);
  const offen = i !== null;
  // Lage folgt der Oberfläche (Fenstergröße, Anordnung, einklappende Leisten)
  useEffect(() => {
    if (!offen) return;
    const neu = () => neuZeichnen((n) => n + 1);
    const uhr = setInterval(neu, 400);
    window.addEventListener("resize", neu);
    return () => (clearInterval(uhr), window.removeEventListener("resize", neu));
  }, [offen]);
  useEffect(() => {
    if (!offen) return;
    const taste = (e: KeyboardEvent) => {
      const s = tourSchritt.peek();
      if (s === null) return;
      const knopf = (e.target as Element | null)?.closest?.(".tour-karte button");
      // Enter auf „Zurück“/„Überspringen“: der Knopf selbst (Klick), nicht „Weiter“
      if (e.key === "Enter" && knopf && !knopf.classList.contains("tour-weiter")) return;
      // Tab bleibt in der Karte (Fokus-Fang): der abgedunkelte Rest ist nicht erreichbar
      if (e.key === "Tab") {
        const knoepfe = [...(karte.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        if (knoepfe.length) {
          const i = knoepfe.indexOf(document.activeElement as HTMLButtonElement);
          knoepfe[(i + (e.shiftKey ? -1 : 1) + knoepfe.length) % knoepfe.length].focus();
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (e.key === "Escape") tourBeenden();
      else if (e.key === "Enter" || e.key === "ArrowRight") s + 1 >= TOUR.length ? tourBeenden() : (tourSchritt.value = s + 1);
      else if (e.key === "ArrowLeft") tourSchritt.value = Math.max(0, s - 1);
      else return; // Tab wandert zwischen den Knöpfen der Karte; alles andere tut nichts (tastatur.ts: modal)
      e.preventDefault();
      e.stopImmediatePropagation(); // Esc beendet nur die Tour, nicht noch den Befehl dahinter
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [offen]);
  const schritt = i === null ? null : TOUR[Math.min(i, TOUR.length - 1)];
  const el = schritt ? tourZiel(schritt.ziele) : null;
  const r = el?.getBoundingClientRect() ?? null;
  const schluessel = r ? `${r.left},${r.top},${r.width},${r.height}` : "mitte";
  useLayoutEffect(() => {
    if (!schritt || !karte.current) return;
    const k = karte.current.getBoundingClientRect();
    const ziel = r ? { left: r.left - RAND, top: r.top - RAND, right: r.right + RAND, bottom: r.bottom + RAND } : null;
    const neu = tourLage(ziel, { breite: k.width, hoehe: k.height }, { breite: window.innerWidth, hoehe: window.innerHeight });
    setLage((alt) => (alt && alt.x === neu.x && alt.y === neu.y ? alt : neu));
  }, [i, schluessel]);
  // Fokus auf „Weiter“, damit Tab/Enter in der Karte bleiben
  useEffect(() => void karte.current?.querySelector<HTMLButtonElement>(".tour-weiter")?.focus({ preventScroll: true }), [i]);
  if (i === null || !schritt) return null;
  const letzter = i >= TOUR.length - 1;
  return (
    <div class="tour" data-testid="tour" data-schritt={schritt.id}>
      <div class="tour-fang" onMouseDown={(e) => e.preventDefault()} />
      {r ? (
        <div class="tour-rahmen" data-testid="tour-rahmen" style={{ left: `${r.left - RAND}px`, top: `${r.top - RAND}px`, width: `${r.width + 2 * RAND}px`, height: `${r.height + 2 * RAND}px` }} />
      ) : (
        <div class="tour-dunkel" />
      )}
      <div
        ref={karte}
        class="tour-karte"
        role="dialog"
        aria-modal="true"
        aria-label={tr`Einführung, Schritt ${i + 1} von ${TOUR.length}`}
        data-testid="tour-karte"
        style={lage ? { left: `${lage.x}px`, top: `${lage.y}px` } : { visibility: "hidden" }}
      >
        <div class="tour-zaehler">
          <span>
            {tr("Einführung ·")} {i + 1} / {TOUR.length}
          </span>
          <span class="tour-punkte" aria-hidden="true">
            {TOUR.map((t, j) => (
              <span key={t.id} class={j === i ? "an" : j < i ? "war" : ""} />
            ))}
          </span>
        </div>
        <h3 class="tour-titel">{schritt.titel}</h3>
        <p class="tour-text">
          <HilfeText text={schritt.text} />
        </p>
        <div class="tour-knoepfe">
          <button type="button" class="tour-ueberspringen" data-testid="tour-ueberspringen" onClick={tourBeenden}>
            {letzter ? tr("Schließen") : tr("Überspringen")}
          </button>
          <span class="tour-platz" />
          {i > 0 && (
            <button type="button" data-testid="tour-zurueck" onClick={() => (tourSchritt.value = i - 1)}>
              {tr("Zurück")}
            </button>
          )}
          <button type="button" class="primaer tour-weiter" data-testid="tour-weiter" onClick={() => (letzter ? tourBeenden() : (tourSchritt.value = i + 1))}>
            {letzter ? tr("Fertig") : tr("Weiter")}
          </button>
        </div>
      </div>
    </div>
  );
}

// Leere Szene: „Leertaste / Strg+K Befehl suchen … · F1 Hilfe · Maus“ – Tasten aus der wirksamen Belegung
export function LeerHinweis() {
  const bel = belegung.value;
  const suchen = tastenFuer(bel, "befehle.suchen").map(tasteAnzeige);
  const hilfe = tastenFuer(bel, "hilfe.zeigen").map(tasteAnzeige)[0];
  return (
    <div class="leer-start2" data-testid="leer-hinweis">
      <div>{tr("Leere Szene")}</div>
      <div class="klein">
        {suchen.length > 0 && (
          <span data-testid="leer-suche">
            {suchen.map((t, j) => (
              <span key={t}>
                {j > 0 && " / "}
                <kbd>{t}</kbd>
              </span>
            ))}{" "}
            {tr("Befehl suchen …")}
          </span>
        )}
        {hilfe && (
          <span>
            {" "}
            · <kbd>{hilfe}</kbd> {tr("Hilfe")}
          </span>
        )}{" "}
        · {PRESET_NAMEN[einstellungen.value.maus].text}
      </div>
    </div>
  );
}
