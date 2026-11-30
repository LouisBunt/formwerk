// SVG-Pfadtext lesen und schreiben – rein, ohne Kern und ohne DOM.
// Zwei Aufgaben:
// 1. Speichern: Eine Kontur2D wird als Pfadtext „M x y L x y … Z“ mit höchstens 4 Nachkommastellen geschrieben
//    (die Inlay-Kontur K steht so im Merkmal, als ParamWert ≤ 64 KB). Konturen in Normalform liegen schon auf
//    dem Raster PRAEZISION = 1e-4 – Schreiben und Lesen sind dann verlustfrei (Fläche, Ringzahl, jede Ecke gleich).
// 2. Lesen: die vollständige Pfad-Grammatik von SVG 1.1/2 (M L H V C S Q T A Z, absolut und relativ, implizite
//    Wiederholung, kompakte Zahlen wie „1.5.5“ oder „-.5e-1“, Bogen-Flags ohne Trenner wie „a1 1 0 00.5.5“).
//    Kurven werden zu Sehnenzügen mit Abweichung ≤ toleranz – dieselbe Sehnentoleranz wie in kontur2d.ts. Nutzer:
//    gespeicherte Konturen, Schrift-Umrisse (Text: fontkit liefert Glyphen als Pfadtext, TrueType quadratisch,
//    CFF kubisch) und der SVG-Import. Das Dokument selbst (viewBox, Einheiten, transform,
//    stroke) gehört zum Import, nicht hierher.
// Koordinaten werden NICHT gespiegelt: Pfadtext ist hier nur die Schreibweise der Konturkoordinaten (u, v). Die
// y-Achse nach unten aus SVG-Dateien kehrt erst der Dokument-Import um.
// Füllregel beim Lesen: wie SVG nonzero (Standard) oder evenodd; offene Teilpfade werden zum Füllen geschlossen
// (wie fill in SVG). Ergebnis in Normalform (kontur2d.ts ausRingen).

import { ausRingen, type FuellRegel, type Kontur2D, KonturFehler, type P2, SEHNEN_TOLERANZ, sehnenAnzahl } from "./kontur2d.ts";
import { tr } from "../sprache/sprache.ts";

export const SVG_STELLEN = 4; // Nachkommastellen beim Schreiben (= Raster der Kontur2D)
const SKALA = 10 ** SVG_STELLEN;
const MAX_SEHNEN = 100_000; // je Kurvenstück, wie MAX_SEGMENTE in kontur2d.ts – feiner ist auf dem Raster sinnlos

/** Ein Teilpfad als Sehnenzug: `punkte` ohne wiederholten Startpunkt; `geschlossen` = mit Z beendet. */
export interface SvgZug {
  punkte: P2[];
  geschlossen: boolean;
}
export interface SvgLeseOptionen {
  toleranz?: number; // größte Abweichung Sehne ↔ Kurve in Pfad-Einheiten (Standard SEHNEN_TOLERANZ)
  regel?: FuellRegel; // Standard „nonzero“ wie SVG
}

// ── Schreiben ───────────────────────────────────────────────────────────────
/** Zahl mit höchstens 4 Nachkommastellen, ohne überflüssige Nullen und ohne „-0“ (gleiche Zahl ⇒ gleicher Text). */
export function svgZahl(v: number): string {
  if (!Number.isFinite(v)) throw new KonturFehler(tr`Ungültige Koordinate ${v}`);
  const g = Math.round(v * SKALA);
  if (!Number.isSafeInteger(g)) throw new KonturFehler(tr`Koordinate ${v} liegt außerhalb des Rechenbereichs`);
  if (g === 0) return "0";
  const a = Math.abs(g);
  const ganz = Math.floor(a / SKALA), rest = a % SKALA;
  const nach = rest === 0 ? "" : `.${String(rest).padStart(SVG_STELLEN, "0").replace(/0+$/, "")}`;
  return `${g < 0 ? "-" : ""}${ganz}${nach}`;
}

/** Kontur → Pfadtext: je Ring „M x y L x y x y … Z“, Teile nacheinander (Außenring, dann seine Löcher). Die
 *  Orientierung bleibt, wie sie ist – in Normalform (außen CCW, Löcher CW) liest svgLesen mit nonzero dieselbe
 *  Fläche zurück. Ringe unter 3 Punkten haben keine Fläche und fallen weg. Leere Kontur → "". */
export function svgSchreiben(k: Kontur2D): string {
  const teile: string[] = [];
  for (const t of k)
    for (const r of [t.aussen, ...t.loecher]) {
      if (r.length < 3) continue;
      const z = r.map(([x, y]) => `${svgZahl(x)} ${svgZahl(y)}`);
      teile.push(`M ${z[0]} L ${z.slice(1).join(" ")} Z`);
    }
  return teile.join(" ");
}

// ── Lesen ───────────────────────────────────────────────────────────────────
/** Pfadtext → Fläche in Normalform (Füllregel wie SVG, offene Teilpfade zum Füllen geschlossen). */
export function svgLesen(d: string, o: SvgLeseOptionen = {}): Kontur2D {
  const ringe = svgZuege(d, o).map((z) => z.punkte).filter((p) => p.length >= 3);
  return ringe.length === 0 ? [] : ausRingen(ringe, o.regel ?? "nonzero");
}

const ZAHL = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const BEFEHLE = "MmLlHhVvCcSsQqTtAaZz";
// Leerraum laut SVG: Leerzeichen, Tab, LF, FF, CR
const istLeer = (c: number) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13;

/** Pfadtext → Teilpfade als Sehnenzüge (für Umrisse oder Striche; svgLesen füllt sie). */
export function svgZuege(d: string, o: { toleranz?: number } = {}): SvgZug[] {
  if (typeof d !== "string") throw new KonturFehler(tr("SVG-Pfad muss Text sein"));
  const tol = o.toleranz ?? SEHNEN_TOLERANZ;
  if (!(tol > 0 && Number.isFinite(tol))) throw new KonturFehler(tr("Die Sehnentoleranz muss eine Zahl größer als 0 sein"));
  const n = d.length;
  let i = 0;
  const fehler = (was: string): never => {
    throw new KonturFehler(tr`SVG-Pfad: ${was} an Stelle ${i + 1}`);
  };
  const leer = () => {
    while (i < n && istLeer(d.charCodeAt(i))) i++;
  };
  const trenner = () => {
    leer();
    if (d[i] === ",") {
      i++;
      leer();
    }
  };
  const zahlFolgt = () => {
    leer();
    const c = d[i];
    return c !== undefined && (c === "-" || c === "+" || c === "." || (c >= "0" && c <= "9"));
  };
  const zahl = (): number => {
    leer();
    ZAHL.lastIndex = i;
    const m = ZAHL.exec(d);
    if (!m) fehler(i < n ? tr`Zahl erwartet statt „${d[i]}“` : tr("Zahl erwartet, Pfad endet"));
    i = ZAHL.lastIndex;
    const v = Number(m![0]);
    if (!Number.isFinite(v)) fehler(tr`Zahl „${m![0]}“ ist zu groß`);
    trenner();
    return v;
  };
  const flagge = (): boolean => {
    leer();
    const c = d[i];
    if (c !== "0" && c !== "1") fehler(tr("Bogen-Flag 0 oder 1 erwartet"));
    i++;
    trenner();
    return c === "1";
  };

  const zuege: SvgZug[] = [];
  let zug: P2[] | null = null;
  let cur: P2 = [0, 0], start: P2 = [0, 0];
  // Letzter Kontrollpunkt für S/T (Spiegelung) und welcher Kurventyp ihn gesetzt hat
  let kontroll: P2 | null = null, kontrollArt: "C" | "Q" | null = null;

  const abschliessen = (geschlossen: boolean) => {
    if (zug && zug.length >= 2) {
      const a = zug[0], b = zug[zug.length - 1];
      if (zug.length > 2 && a[0] === b[0] && a[1] === b[1]) zug.pop(); // ausdrücklich zum Start zurück
      zuege.push({ punkte: zug, geschlossen });
    }
    zug = null;
  };
  const punkt = (p: P2) => {
    if (!zug) zug = [[cur[0], cur[1]]]; // Zeichnen nach Z ohne M: neuer Teilpfad am Startpunkt (SVG-Regel)
    const l = zug[zug.length - 1];
    if (l[0] !== p[0] || l[1] !== p[1]) zug.push(p);
  };
  const strecke = (p: P2) => {
    punkt(p);
    cur = p;
  };
  const kubisch = (p1: P2, p2: P2, p3: P2) => {
    const p0 = cur;
    const dx = Math.max(Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]), Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]));
    // |B''| ≤ 6·dx; lineare Interpolation über Δt = 1/m weicht höchstens Δt²/8·max|B''| = 3·dx/(4m²) ab
    const m = sehnen(Math.sqrt((3 * dx) / (4 * tol)));
    for (let k = 1; k < m; k++) {
      const t = k / m, s = 1 - t;
      const a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, e = t * t * t;
      punkt([a * p0[0] + b * p1[0] + c * p2[0] + e * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + e * p3[1]]);
    }
    strecke(p3);
    kontroll = p2;
    kontrollArt = "C";
  };
  const quadratisch = (p1: P2, p2: P2) => {
    const p0 = cur;
    // B'' = 2·(p0 − 2p1 + p2) konstant → Abweichung ≤ |p0 − 2p1 + p2| / (4m²)
    const m = sehnen(Math.sqrt(Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]) / (4 * tol)));
    for (let k = 1; k < m; k++) {
      const t = k / m, s = 1 - t;
      punkt([s * s * p0[0] + 2 * s * t * p1[0] + t * t * p2[0], s * s * p0[1] + 2 * s * t * p1[1] + t * t * p2[1]]);
    }
    strecke(p2);
    kontroll = p1;
    kontrollArt = "Q";
  };
  const sehnen = (m: number) => {
    const z = Math.max(1, Math.ceil(m - 1e-9));
    if (!(z <= MAX_SEHNEN)) fehler(tr`Kurve ist für die Sehnentoleranz ${tol} zu groß`);
    return z;
  };
  const bogen = (rx: number, ry: number, grad: number, gross: boolean, positiv: boolean, p1: P2) => {
    for (const p of bogenPunkte(cur, rx, ry, grad, gross, positiv, p1, tol)) punkt(p);
    cur = p1;
  };
  const spiegel = (art: "C" | "Q"): P2 => (kontroll && kontrollArt === art ? [2 * cur[0] - kontroll[0], 2 * cur[1] - kontroll[1]] : [cur[0], cur[1]]);

  let befehl: string | null = null;
  leer();
  while (i < n) {
    const c = d[i];
    if (BEFEHLE.includes(c)) {
      if (befehl === null && c !== "M" && c !== "m") fehler(tr("Ein Pfad muss mit M beginnen"));
      befehl = c;
      i++;
      trenner();
    } else if (befehl === null) fehler(tr("Ein Pfad muss mit M beginnen"));
    else if (befehl === "Z" || befehl === "z") fehler(tr`unerwartetes Zeichen „${c}“ nach Z`);
    else if (!zahlFolgt()) fehler(tr`unerwartetes Zeichen „${c}“`);
    // sonst: implizite Wiederholung des letzten Befehls (nach M/m als L/l, siehe unten)
    const b: string = befehl!;
    const rel = b === b.toLowerCase() && b !== "z";
    const x = (v: number) => (rel ? cur[0] + v : v);
    const y = (v: number) => (rel ? cur[1] + v : v);
    let neueKurve = false;
    switch (b) {
      case "M":
      case "m": {
        const p: P2 = [x(zahl()), 0];
        p[1] = y(zahl());
        abschliessen(false);
        zug = [p];
        cur = start = p;
        befehl = b === "M" ? "L" : "l"; // weitere Paare = lineto (SVG)
        break;
      }
      case "L":
      case "l": {
        const px = x(zahl());
        strecke([px, y(zahl())]);
        break;
      }
      case "H":
      case "h":
        strecke([x(zahl()), cur[1]]);
        break;
      case "V":
      case "v":
        strecke([cur[0], y(zahl())]);
        break;
      case "C":
      case "c": {
        const a: P2 = [x(zahl()), 0];
        a[1] = y(zahl());
        const bb: P2 = [x(zahl()), 0];
        bb[1] = y(zahl());
        const e: P2 = [x(zahl()), 0];
        e[1] = y(zahl());
        kubisch(a, bb, e);
        neueKurve = true;
        break;
      }
      case "S":
      case "s": {
        const a = spiegel("C");
        const bb: P2 = [x(zahl()), 0];
        bb[1] = y(zahl());
        const e: P2 = [x(zahl()), 0];
        e[1] = y(zahl());
        kubisch(a, bb, e);
        neueKurve = true;
        break;
      }
      case "Q":
      case "q": {
        const a: P2 = [x(zahl()), 0];
        a[1] = y(zahl());
        const e: P2 = [x(zahl()), 0];
        e[1] = y(zahl());
        quadratisch(a, e);
        neueKurve = true;
        break;
      }
      case "T":
      case "t": {
        const a = spiegel("Q");
        const e: P2 = [x(zahl()), 0];
        e[1] = y(zahl());
        quadratisch(a, e);
        neueKurve = true;
        break;
      }
      case "A":
      case "a": {
        const rx = zahl(), ry = zahl(), grad = zahl();
        const gross = flagge(), positiv = flagge();
        const e: P2 = [x(zahl()), 0];
        e[1] = y(zahl());
        bogen(rx, ry, grad, gross, positiv, e);
        break;
      }
      case "Z":
      case "z":
        if (zug) abschliessen(true);
        cur = start;
        break;
    }
    if (!neueKurve) {
      kontroll = null;
      kontrollArt = null;
    }
    leer();
  }
  abschliessen(false);
  return zuege;
}
// Elliptischer Bogen von p0 nach p1 als Sehnenzug ohne p0, mit p1 (SVG 1.1 Anhang F.6.5/F.6.6:
// Endpunkt- → Mittelpunkt-Darstellung, zu kleine Radien hochskaliert, Radius 0 = Strecke).
function bogenPunkte(p0: P2, rx0: number, ry0: number, grad: number, gross: boolean, positiv: boolean, p1: P2, tol: number): P2[] {
  if (p0[0] === p1[0] && p0[1] === p1[1]) return []; // gleiche Endpunkte: Bogen entfällt (SVG)
  let rx = Math.abs(rx0), ry = Math.abs(ry0);
  if (rx === 0 || ry === 0) return [p1];
  const phi = (((grad % 360) + 360) % 360) * (Math.PI / 180);
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx2 = (p0[0] - p1[0]) / 2, dy2 = (p0[1] - p1[1]) / 2;
  const x1 = cos * dx2 + sin * dy2, y1 = -sin * dx2 + cos * dy2;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const zaehler = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const nenner = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const f = (gross !== positiv ? 1 : -1) * Math.sqrt(Math.max(0, zaehler / nenner));
  const cx1 = (f * rx * y1) / ry, cy1 = (-f * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0[0] + p1[0]) / 2, cy = sin * cx1 + cos * cy1 + (p0[1] + p1[1]) / 2;
  const winkel = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const ux = (x1 - cx1) / rx, uy = (y1 - cy1) / ry, vx = (-x1 - cx1) / rx, vy = (-y1 - cy1) / ry;
  const t1 = winkel(1, 0, ux, uy);
  let dt = winkel(ux, uy, vx, vy);
  if (!positiv && dt > 0) dt -= 2 * Math.PI;
  else if (positiv && dt < 0) dt += 2 * Math.PI;
  if (dt === 0) return [p1];
  // Eine Ellipse ist das affine Bild eines Kreises: die Sehnenabweichung bleibt ≤ max(rx, ry)·(1 − cos(Δ/2))
  const m = sehnenAnzahl(Math.max(rx, ry), Math.abs(dt), { toleranz: tol, minSegmente: 3 });
  const punkte: P2[] = [];
  for (let k = 1; k < m; k++) {
    const t = t1 + (dt * k) / m;
    const ct = Math.cos(t), st = Math.sin(t);
    punkte.push([cx + rx * cos * ct - ry * sin * st, cy + rx * sin * ct + ry * cos * st]);
  }
  punkte.push([p1[0], p1[1]]);
  return punkte;
}
