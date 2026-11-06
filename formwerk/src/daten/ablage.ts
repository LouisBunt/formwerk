// Ablage und Anordnung (G8 im Plan „Ideen 1–10“; F13 D4 ohne Druckbett): Exporteinheiten flach in Reihen um den
// Ursprung legen, Ausschnitte und Importe rechts neben der Szene ablegen, Flachlage (Fläche nach ±Z mit kleinstem
// Drehwinkel). Angeordnet werden EXPORTEINHEITEN, nicht einzelne Körper: eine Einheit ist starr (Print-in-Place-Paar …)
// und bekommt genau eine Matrix; ihre Hülle bildet der Aufrufer (huelle). Rein, ohne Kern.
//
// Gedreht wird nur um Z in 90°-Schritten und starr (det = +1), Z-Minimum der Einheit landet auf 0. Alle Matrizen sind
// spaltenweise 4×4 (Protokoll v2) und werden LINKS an die bisherige Platzierung multipliziert: neu = matrix · alt.

import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { EINS, matMal, verschiebung } from "../werkzeuge/mathe.ts";
import { NormFehler } from "./normteile.ts";

export interface Box {
  min: Vec3;
  max: Vec3;
}
export interface Einheit extends Box {
  id: string; // Exporteinheit (G15 `einheit`) oder Körper-Id, wenn er allein steht
}
export interface Platz {
  id: string;
  matrix: Matrix4; // neu = matrix · alt
  gedreht: boolean; // 90° um Z
  min: Vec3; // Hülle nach der Anordnung
  max: Vec3;
}
const RUND = 1e-9; // Messrauschen an Reihengrenzen (300,0000000001 passt noch)
// Gemeldete Boxen und Mitten werden auf 1e-9 geglättet (114 statt 114,00000000000001); die Matrizen nicht – z-min
// soll exakt 0 werden, auch bei „krummen“ Kernwerten (−z0 + z0 = 0, gerundet läge der Körper 1e-10 daneben)
const glatt = (x: number) => Math.round(x * 1e9) / 1e9 + 0; // + 0 macht aus −0 eine 0
const aufNull = (z: number) => 0 - z;
// Rz(90°): x → y, y → −x
const RZ90: Matrix4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export const groesse = (b: Box): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
export function huelle(boxen: readonly Box[]): Box {
  if (boxen.length === 0) throw new NormFehler("Hülle ohne Box");
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxen) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], b.min[a])), (max[a] = Math.max(max[a], b.max[a]));
  return { min, max };
}
const plus = (a: Vec3, b: Vec3): Vec3 => [glatt(a[0] + b[0]), glatt(a[1] + b[1]), glatt(a[2] + b[2])];
const gedrehteBox = (b: Box): Box => ({ min: [-b.max[1], b.min[0], b.min[2]], max: [-b.min[1], b.max[0], b.max[2]] });

// Ausschnitte und Importe rechts neben der Szene ablegen (F1 §4.11): eine Reihe ab x = x_max + Lücke, vorn bündig mit
// der Szene (y = y_min), Abstand zwischen den Stücken, alle z-min 0. Ohne Szene beginnt die Reihe im Ursprung.
export function ablageRechts(szene: Box | null, einheiten: readonly Einheit[], o: { abstand: number; luecke?: number }): Platz[] {
  let x = szene ? szene.max[0] + (o.luecke ?? 15) : 0;
  const y = szene ? szene.min[1] : 0;
  return einheiten.map((e) => {
    const d: Vec3 = [x - e.min[0], y - e.min[1], aufNull(e.min[2])];
    x += e.max[0] - e.min[0] + o.abstand;
    return { id: e.id, matrix: verschiebung(d), gedreht: false, min: plus(e.min, d), max: plus(e.max, d) };
  });
}

// Exporteinheiten flach angeordnet (F13 D4 „Flach legen“, Export, STL-Zerleger): Reihen von links nach rechts, höchstens
// `breite` mm lang (Vorgabe 300), neue Reihe dahinter (+Y), Reihenfolge wie übergeben; danach die ganze Belegung mittig
// um den Ursprung (XY), z-min jeder Einheit 0. Eine Einheit, die allein breiter ist, bekommt ihre eigene Reihe. Mit
// drehen (Vorgabe aus) liegt eine Einheit, die breiter als die Reihe ist, um 90° gedreht, wenn sie so hineinpasst.
export interface Anordnung {
  plaetze: Platz[]; // in der Reihenfolge der Eingabe
  reihen: number;
}
export interface AnordnenOptionen {
  abstand: number; // zwischen den Einheiten
  breite?: number; // größte Reihenlänge in X, Vorgabe 300
  drehen?: boolean; // 90° um Z erlaubt, Vorgabe aus
}
export const REIHE_BREITE = 300; // mm

export function anordnen(einheiten: readonly Einheit[], o: AnordnenOptionen): Anordnung {
  const breite = o.breite ?? REIHE_BREITE;
  if (!(o.abstand >= 0) || !(breite > 0)) throw new NormFehler("Abstand ≥ 0 und Reihenbreite > 0");
  const plaetze: Platz[] = [];
  let x = 0, y = 0, tiefe = 0, reihe = 0, inReihe = 0;
  for (const e of einheiten) {
    const [w0, t0] = groesse(e);
    const gedreht = o.drehen === true && w0 > breite + RUND && t0 <= breite + RUND;
    const b = gedreht ? gedrehteBox(e) : e;
    const [w, t] = groesse(b);
    if (inReihe > 0 && x + w > breite + RUND) {
      y += tiefe + o.abstand;
      [x, tiefe, inReihe] = [0, 0, 0];
    }
    if (inReihe === 0) reihe++;
    const d: Vec3 = [x - b.min[0], y - b.min[1], aufNull(b.min[2])];
    plaetze.push({ id: e.id, matrix: matMal(verschiebung(d), gedreht ? RZ90 : EINS), gedreht, min: plus(b.min, d), max: plus(b.max, d) });
    x += w + o.abstand;
    tiefe = Math.max(tiefe, t);
    inReihe++;
  }
  if (plaetze.length) {
    const h = huelle(plaetze);
    const d: Vec3 = [-(h.min[0] + h.max[0]) / 2, -(h.min[1] + h.max[1]) / 2, 0];
    for (const p of plaetze) {
      p.matrix = matMal(verschiebung(d), p.matrix);
      p.min = plus(p.min, d);
      p.max = plus(p.max, d);
    }
  }
  return { plaetze, reihen: reihe };
}

// Flachlage (G15): Drehung, die die Richtung n (z. B. `druckOben` eines Körpers, lokal) auf +Z bzw. −Z legt, mit dem
// kleinsten Winkel (Drehachse n × Ziel, Rodrigues). Genau entgegengesetzt: 180° um X (wie F1 „umgedreht“).
// Ohne Verschiebung – danach z-min auf 0 (anordnen).
export function flachMatrix(n: Vec3, ziel: 1 | -1 = 1): Matrix4 {
  const l = Math.hypot(n[0], n[1], n[2]);
  if (!(l > 1e-12)) throw new NormFehler("Richtung „oben“ ohne Länge");
  const a: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
  const c = a[2] * ziel; // cos = a · (0, 0, ziel)
  // k = a × (0, 0, ziel) / |…|, s = |a × Ziel| = sin. Sonderfall nur bei EXAKT paralleler Richtung (s = 0) – eine
  // Toleranz auf c ließe bis 1,4e-6 rad Schrägstand stehen; Rodrigues bleibt auch für winzige s genau
  const kx = a[1] * ziel, ky = -a[0] * ziel;
  const s = Math.hypot(kx, ky);
  if (s === 0) return c > 0 ? [...EINS] : [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
  const [x, y] = [kx / s, ky / s]; // kz = 0
  const t = 1 - c;
  // R = c·I + s·[k]× + t·k·kᵀ (Zeilen), spaltenweise abgelegt
  const r = [
    [c + t * x * x, t * x * y, s * y],
    [t * x * y, c + t * y * y, -s * x],
    [-s * y, s * x, c],
  ];
  const m = (v: number) => (Math.abs(v) < 1e-15 ? 0 : v);
  return [m(r[0][0]), m(r[1][0]), m(r[2][0]), 0, m(r[0][1]), m(r[1][1]), m(r[2][1]), 0, m(r[0][2]), m(r[1][2]), m(r[2][2]), 0, 0, 0, 0, 1];
}
