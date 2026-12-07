// Rechenkern des Greifens ohne DOM und WebGL – ansicht2.ts zieht damit, die
// Node-Tests (scripts/greifen-test.ts) prüfen ihn direkt:
// - Rohwert unter dem Mauszeiger (Parameter entlang der Achse bzw. Punkt in der Zugebene),
// - Versatz mit Präzision (Umschalt: 1/10 der Mausstrecke, 0,1-mm-Schritte) und Raster (Strg: frei),
// - welche Griffe bei diesem Blick überhaupt greifbar sind,
// - Zahl tippen während des Ziehens = exakter Abstand (wie Blender/Plasticity), Ebenen mit Tab und x/y/z.

import * as THREE from "three";
import { gebiet, komma, tr } from "../../sprache/sprache.ts";

// Wie three.js TransformControls: ein Pfeil, der fast auf die Kamera zeigt (|Blick·Achse| ≥ 0,99, ≈ 8°), und eine
// Ebene, die man fast von der Kante sieht (|Blick·Normale| < 0,2), sind nicht greifbar – dort bestimmen wenige
// Pixel Hunderte Millimeter, genau entlang der Achse gibt es gar keinen Messwert.
export const GRENZE_ACHSE = 0.99;
export const GRENZE_EBENE = 0.2;

export const achseGreifbar = (blick: THREE.Vector3, achse: THREE.Vector3) => Math.abs(blick.dot(achse)) < GRENZE_ACHSE;
export const ebeneGreifbar = (blick: THREE.Vector3, normale: THREE.Vector3) => Math.abs(blick.dot(normale)) >= GRENZE_EBENE;

// Rohwert unter dem Mauszeiger, relativ zum Ursprung des Zugs: bei einem Pfeil Achse · t (nächster Punkt der Achse
// zum Mausstrahl), sonst der Schnittpunkt mit der Zugebene. null, wenn der Strahl ihn nicht bestimmt (Blick genau
// entlang der Achse, Strahl parallel zur Ebene) – ein fehlender Messwert ist nie 0.
export function zugRohwert(strahl: THREE.Ray, ursprung: THREE.Vector3, f: { achse?: THREE.Vector3; normale?: THREE.Vector3 }): THREE.Vector3 | null {
  if (f.achse) {
    const w0 = strahl.origin.clone().sub(ursprung);
    const b = strahl.direction.dot(f.achse), dd = strahl.direction.dot(w0), ee = f.achse.dot(w0);
    const nenner = 1 - b * b;
    if (Math.abs(nenner) < 1e-6) return null;
    return f.achse.clone().multiplyScalar((ee - b * dd) / nenner);
  }
  if (!f.normale) return null;
  const p = strahl.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(f.normale, ursprung), new THREE.Vector3());
  return p ? p.sub(ursprung) : null;
}

// Anker: an dieser Mausstelle (Rohwert) galt dieser sichtbare Versatz. Am Start (Rohwert der Startstelle, 0) und bei
// jedem Wechsel der Feinheit neu gesetzt.
export interface ZugAnker {
  roh: THREE.Vector3;
  wert: THREE.Vector3;
}

// Versatz für einen Rohwert: die Strecke seit dem Anker mal Faktor (fein 1/10), gerundet auf das Raster (1 mm bzw.
// 0,1 mm, frei = ungerundet) – RELATIV zum Anker. Weil der Anker beim Umschalten der sichtbare Wert ist, springt der
// Körper nie; ohne Umschalten ist der Anker 0 und das Raster das absolute Millimeter-Raster.
export function zugVersatz(anker: ZugAnker, roh: THREE.Vector3, fein: boolean, frei: boolean): THREE.Vector3 {
  const f = fein ? 0.1 : 1;
  const schritt = frei ? 0 : f;
  const del = roh.clone().sub(anker.roh).multiplyScalar(f);
  // Fließkomma-Rauschen der Rasterwerte weg (10 + 3 · 0,1 = 10,3 statt 10,300000000000001), −0 → 0
  const wert = (a: number, v: number) => (schritt ? Math.round((a + Math.round(v / schritt) * schritt) * 1e9) / 1e9 : a + v) + 0;
  return new THREE.Vector3(wert(anker.wert.x, del.x), wert(anker.wert.y, del.y), wert(anker.wert.z, del.z));
}

// Neuer Anker beim Umschalten der Feinheit: an der letzten Mausstelle mit dem SICHTBAREN Versatz – ab hier zählt
// die Mausstrecke mit dem neuen Faktor, ohne dass sich etwas bewegt
export function feinAnker(letztRoh: THREE.Vector3, sichtbar: THREE.Vector3): ZugAnker {
  return { roh: letztRoh.clone(), wert: sichtbar.clone() };
}

// ── Winkel und Faktor (Ebene im Winkel, Drehen, Skalieren) ────────────────────────────────────────────
// Wie der Versatz, nur skalar: an dieser Mausstelle (Rohwert) galt dieser sichtbare Wert. Am Start der Rohwert und 0
// (bzw. die Vorgabe), beim Wechsel von Umschalt die letzte Mausstelle mit dem sichtbaren Wert – ohne Sprung.
export interface WinkelAnker {
  roh: number;
  wert: number;
}
export const feinAnker1 = (letztRoh: number, sichtbar: number): WinkelAnker => ({ roh: letztRoh, wert: sichtbar });

// Wert für einen Rohwert: Strecke seit dem Anker mal Faktor (fein 1/10), gerundet relativ zum Anker auf `raster`
// (fein: `feinRaster`), frei ungerundet. Drehen: Raster 15°, fein 1°; Skalieren: 0,05, fein 0,01.
export function winkelRastern(anker: WinkelAnker, roh: number, fein: boolean, frei: boolean, raster: number, feinRaster = 1): number {
  const f = fein ? 0.1 : 1;
  const schritt = frei ? 0 : fein ? feinRaster : raster;
  const del = (roh - anker.roh) * f;
  return (schritt ? Math.round((anker.wert + Math.round(del / schritt) * schritt) * 1e9) / 1e9 : anker.wert + del) + 0;
}

// Fortlaufender Winkel (Grad): der neue Bildwinkel `roh` (−180 … 180) so nahe am bisherigen `letzt`, dass über ±180°
// hinweg (auch mehrfach) weitergezählt wird
export function winkelFortlaufend(letzt: number | null, roh: number): number {
  if (letzt === null) return roh;
  let d = (roh - letzt) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return letzt + d;
}

// Anzeige am Cursor, z. B. „X +12,4 mm  · fein“ (Pfeil) oder „X +3  Y −2 mm“ (Ebene, frei)
export function zugText(d: THREE.Vector3, z: { art: string; achse?: THREE.Vector3; normale?: THREE.Vector3; fein: boolean; frei: boolean }): string {
  const zahl = (v: number) => (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString(gebiet(), { minimumFractionDigits: z.fein ? 1 : 0, maximumFractionDigits: z.fein ? 1 : 2 });
  const teile = z.achse
    ? [`${z.art.toUpperCase()} ${zahl(z.achse.dot(d))} mm`]
    : (["x", "y", "z"] as const).filter((a) => Math.abs(d[a]) > 1e-9 || z.normale?.[a] === 0).map((a) => `${a.toUpperCase()} ${zahl(d[a])}`);
  return `${teile.join("  ")}${z.achse ? "" : " mm"}${z.fein ? "  · fein" : ""}${z.frei ? "  · frei" : ""}`;
}

// ── Zahl tippen während des Ziehens ──────────────────────────────────────────────────────────────────────
// Anforderung: „Während des Ziehens Zahl tippen = exakter Abstand entlang der gezogenen
// Achse; Enter übernimmt, Esc bricht ab.“ Getipptes ersetzt die Maus (Blender): solange etwas dasteht, zählt nur
// die Zahl, Mausbewegungen ändern nichts; Rücktaste bis leer gibt die Maus zurück. Bei Ebenen-Griff und freiem
// Zug gehört die erste Zahl der ersten Achse der Ebene (XY → X, XZ → X, YZ → Y), Tab wechselt zur zweiten;
// x/y/z sperrt auf eine Achse der Ebene (nur sie zählt, auch für die Maus), dieselbe Taste noch einmal löst.
export type Achse = "x" | "y" | "z";
const ACHSE_V: Readonly<Record<Achse, readonly [number, number, number]>> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export interface ZugEingabe {
  readonly achsen: readonly Achse[]; // Pfeil: seine Achse; Ebene/frei: die zwei Achsen der Ebene
  readonly texte: readonly string[]; // je Achse das Getippte: "" = nichts, sonst Ziffern, höchstens ein „.“, führendes „-“
  readonly feld: number; // Index der Achse, in die getippt wird
  readonly sperre: Achse | null;
}

export function zugEingabe(art: string): ZugEingabe {
  const achsen: Achse[] = art === "x" || art === "y" || art === "z" ? [art] : art === "xz" ? ["x", "z"] : art === "yz" ? ["y", "z"] : ["x", "y"]; // xy und frei (Bettebene)
  return { achsen, texte: achsen.map(() => ""), feld: 0, sperre: null };
}

// Welche Zug-Taste ein Tastendruck ist (null: keine). Ziffern über `code`, damit Umschalt (Präzision) beim Tippen
// gedrückt bleiben darf – Umschalt+7 ist sonst „/“. Komma, Punkt und Ziffernblock-Komma sind das Dezimalzeichen.
export function zugTasteAus(e: { key: string; code?: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null; // Strg+Z & Co. gehören der Tastatur
  const ziffer = /^(?:Digit|Numpad)(\d)$/.exec(e.code ?? "")?.[1] ?? (/^\d$/.test(e.key) ? e.key : null);
  if (ziffer) return ziffer;
  if (e.key === "," || e.key === "." || e.code === "NumpadDecimal") return ",";
  if (e.key === "-" || e.code === "NumpadSubtract") return "-";
  if (e.key === "Backspace") return "Rücktaste"; // sprache: fest
  if (e.key === "Tab") return e.shiftKey ? "Umschalt+Tab" : "Tab"; // sprache: fest
  const b = e.key.toLowerCase();
  return b === "x" || b === "y" || b === "z" ? b : null;
}

// Nächster Zustand nach einer Zug-Taste; null = die Taste gehört nicht dem Zug (dann darf die Tastatur sie haben)
export function zugTippen(e: ZugEingabe, taste: string): ZugEingabe | null {
  const n = e.achsen.length;
  const feld = e.sperre ? e.achsen.indexOf(e.sperre) : e.feld;
  const mit = (t: string): ZugEingabe => ({ ...e, feld, texte: e.texte.map((x, i) => (i === feld ? t : x)) });
  const t = e.texte[feld];
  if (/^\d$/.test(taste)) return mit(t === "0" ? taste : t === "-0" ? `-${taste}` : t + taste);
  switch (taste) {
    case ",":
      return t.includes(".") ? e : mit(t === "" || t === "-" ? `${t}0.` : `${t}.`);
    case "-":
      return mit(t.startsWith("-") ? t.slice(1) : `-${t}`);
    case "Rücktaste":
      return t === "" ? e : mit(t.slice(0, -1));
    case "Tab":
    case "Umschalt+Tab":
      // Pfeil: nichts zu wechseln, aber der Fokus soll nicht aus der Ansicht springen
      return n < 2 ? e : { ...e, sperre: null, feld: (feld + (taste === "Tab" ? 1 : n - 1)) % n };
    case "x":
    case "y":
    case "z": {
      const i = e.achsen.indexOf(taste);
      if (n < 2 || i < 0) return null; // Pfeil oder Achse nicht in der Ebene: keine Zug-Taste
      return { ...e, sperre: e.sperre === taste ? null : taste, feld: i };
    }
  }
  return null;
}

// Getippter Wert in mm: „-“, „.“ oder leer gelten als 0 (Blender), „12.“ als 12
export function zugZahl(t: string): number {
  const v = Number(t === "" || t === "-" || t === "." || t === "-." ? 0 : t.endsWith(".") ? t.slice(0, -1) : t);
  return Number.isFinite(v) ? v + 0 : 0; // −0 → 0
}

// Indizes der Achsen, die zählen (gesperrt: nur die eine)
const zaehlend = (e: ZugEingabe) => (e.sperre ? [e.achsen.indexOf(e.sperre)] : e.achsen.map((_, i) => i));
export const zugGetippt = (e: ZugEingabe) => zaehlend(e).some((i) => e.texte[i] !== "");

// Versatz aus dem Getippten (Welt-mm, exakt) – null, solange in den zählenden Achsen nichts getippt ist
export function eingabeVersatz(e: ZugEingabe): THREE.Vector3 | null {
  if (!zugGetippt(e)) return null;
  const d = new THREE.Vector3();
  for (const i of zaehlend(e)) d.add(new THREE.Vector3(...ACHSE_V[e.achsen[i]]).multiplyScalar(zugZahl(e.texte[i])));
  return d;
}

// Mausversatz bei gesperrter Achse: nur ihr Anteil
export function sperrVersatz(d: THREE.Vector3, e: ZugEingabe): THREE.Vector3 {
  if (!e.sperre) return d;
  const a = new THREE.Vector3(...ACHSE_V[e.sperre]);
  return new THREE.Vector3().addScaledVector(a, d.dot(a)); // auf 0 addiert: kein −0 in den anderen Achsen
}

// Anzeige am Cursor beim Tippen, z. B. „X 12,5 mm  · Enter übernimmt“ (Pfeil) oder „X 12,5 mm   ▸Y − mm  · Tab“
// (Ebene, aktive Achse mit ▸) – das Getippte so, wie es dasteht (nicht gerundet)
export function eingabeText(e: ZugEingabe): string {
  const idx = zaehlend(e);
  const teile = idx.map((i) => {
    const t = e.texte[i];
    const wert = t === "" ? (i === e.feld ? "…" : "0") : komma(t).replace("-", "−");
    return `${idx.length > 1 && i === e.feld ? "▸" : ""}${e.achsen[i].toUpperCase()} ${wert} mm`;
  });
  const sperre = e.sperre ? tr`  · nur ${e.sperre.toUpperCase()}` : "";
  return tr`${teile.join("   ")}${sperre}  · Enter übernimmt${idx.length > 1 ? tr(", Tab nächste Achse") : ""}`;
}
