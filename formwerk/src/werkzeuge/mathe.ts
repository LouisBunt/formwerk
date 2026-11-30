// Kleine Vektor- und Matrix-Helfer für Werkzeuge (spaltenweise 4×4 wie three.js / Protokoll v2).

import type { Ebene, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

export const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mal = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const punkt = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const laenge = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const einheit = (a: Vec3): Vec3 => {
  const l = laenge(a);
  return l > 1e-12 ? mal(a, 1 / l) : [0, 0, 0];
};

export const ebenenY = (e: Ebene): Vec3 => kreuz(e.normale, e.xRichtung);
// Punkt in Ebenenkoordinaten (u entlang xRichtung, v entlang y = n × x)
export function aufEbene(e: Ebene, p: Vec3): [number, number] {
  const d = minus(p, e.ursprung);
  return [punkt(d, e.xRichtung), punkt(d, ebenenY(e))];
}
export const ausEbene = (e: Ebene, u: number, v: number): Vec3 => plus(plus(e.ursprung, mal(e.xRichtung, u)), mal(ebenenY(e), v));
export const aufEbeneProjizieren = (e: Ebene, p: Vec3): Vec3 => ausEbene(e, ...aufEbene(e, p));

export const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const verschiebung = (d: Vec3): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
export const istEins = (m: Matrix4) => m.every((v, i) => Math.abs(v - EINS[i]) < 1e-12);

// a · b (erst b, dann a anwenden)
export function matMal(a: Matrix4, b: Matrix4): Matrix4 {
  const r = new Array<number>(16).fill(0);
  for (let s = 0; s < 4; s++) for (let z = 0; z < 4; z++) for (let i = 0; i < 4; i++) r[s * 4 + z] += a[i * 4 + z] * b[s * 4 + i];
  return r;
}
export const anwenden = (m: Matrix4, p: Vec3): Vec3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

// ── Matrizen für Greifen/Drehen/Skalieren ────────────────────────────────────────────────────────────
// Nur die 3×3 anwenden (Richtungen, ohne Verschiebung)
export const richtungAnwenden = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
// Normale durch eine Platzierung: mit der inversen Transponierten (∝ Kofaktoren · Vorzeichen der Determinante) – bei
// ungleichmäßigem Maßstab kippt richtungAnwenden sie (Ebene x + y = 0 unter diag(2,1,1): Normale (1,2,0), nicht
// (2,1,0)). Nicht normiert; starr und gespiegelt dieselbe Richtung wie richtungAnwenden.
export function normaleAnwenden(m: Matrix4, n: Vec3): Vec3 {
  const c0 = m[5] * m[10] - m[9] * m[6], c1 = m[9] * m[2] - m[1] * m[10], c2 = m[1] * m[6] - m[5] * m[2];
  const s = m[0] * c0 + m[4] * c1 + m[8] * c2 < 0 ? -1 : 1; // Determinante über die erste Spalte
  return [
    s * (c0 * n[0] + c1 * n[1] + c2 * n[2]),
    s * ((m[8] * m[6] - m[4] * m[10]) * n[0] + (m[0] * m[10] - m[8] * m[2]) * n[1] + (m[4] * m[2] - m[0] * m[6]) * n[2]),
    s * ((m[4] * m[9] - m[8] * m[5]) * n[0] + (m[8] * m[1] - m[0] * m[9]) * n[1] + (m[0] * m[5] - m[4] * m[1]) * n[2]),
  ];
}
const ohneMinusNull = (m: Matrix4): Matrix4 => m.map((v) => (v === 0 ? 0 : v)); // −0 → 0 (deepEqual, Vergleiche)

// sin/cos in Grad – bei Vielfachen von 90° exakt 0/±1, damit sich in wiederholten Drehungen nichts ansammelt
function sinCos(grad: number): [number, number] {
  const g = ((grad % 360) + 360) % 360;
  if (g === 0) return [0, 1];
  if (g === 90) return [1, 0];
  if (g === 180) return [0, -1];
  if (g === 270) return [-1, 0];
  const r = (g * Math.PI) / 180;
  return [Math.sin(r), Math.cos(r)];
}

// Drehung um `achse` (wird normiert) um `grad` (rechte Hand), optional um den Punkt `um` (Rodrigues)
export function drehung(achse: Vec3, grad: number, um?: Vec3): Matrix4 {
  if (!(laenge(achse) > 1e-12)) throw new Error(tr("Drehachse hat keine Richtung"));
  const [x, y, z] = einheit(achse);
  const [s, c] = sinCos(grad);
  const t = 1 - c;
  // spaltenweise: Spalte j = Bild des Einheitsvektors e_j
  const m: Matrix4 = [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
  if (um) [m[12], m[13], m[14]] = minus(um, richtungAnwenden(m, um));
  return ohneMinusNull(m);
}

// Gleichmäßige Skalierung um den Faktor f, optional um den Punkt `um`
export function skalierung(f: number, um?: Vec3): Matrix4 {
  if (!Number.isFinite(f) || !(Math.abs(f) > 1e-12)) throw new Error(tr("Skalierfaktor muss endlich und ≠ 0 sein"));
  const m: Matrix4 = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1];
  if (um) [m[12], m[13], m[14]] = minus(um, mal(um, f));
  return ohneMinusNull(m);
}

// Inverse einer affinen Abbildung (auch ungleichmäßig skaliert/geschert); wirft, wenn sie nicht umkehrbar ist
export function invers(m: Matrix4): Matrix4 {
  const [a, b, c, , d, e, f, , g, h, i] = m; // Spalten (a b c), (d e f), (g h i)
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g; // Kofaktoren der ersten Spalte
  const det = a * A + b * B + c * C;
  const groesse = Math.max(...[a, b, c, d, e, f, g, h, i].map(Math.abs));
  if (!Number.isFinite(det) || !(Math.abs(det) > 1e-12 * groesse ** 3)) throw new Error(tr("Matrix ist nicht umkehrbar"));
  const q = 1 / det;
  // Inverse der 3×3 (spaltenweise): adj(M)/det
  const r: Matrix4 = [A * q, (c * h - b * i) * q, (b * f - c * e) * q, 0, B * q, (a * i - c * g) * q, (c * d - a * f) * q, 0, C * q, (b * g - a * h) * q, (a * e - b * d) * q, 0, 0, 0, 0, 1];
  [r[12], r[13], r[14]] = mal(richtungAnwenden(r, [m[12], m[13], m[14]]), -1);
  return ohneMinusNull(r);
}

// Starr, gespiegelt oder gleichmäßig skaliert – dieselbe Prüfung wie der Kern bei einbacken (wasmkern trsf,
// fwkern kernel.cpp): was hier true ist, nimmt einbacken an
export function istStarrOderGleichmaessig(m: Matrix4, eps = 1e-9): boolean {
  if (m.length !== 16 || m.some((v) => !Number.isFinite(v))) return false;
  if (Math.abs(m[3]) > 1e-12 || Math.abs(m[7]) > 1e-12 || Math.abs(m[11]) > 1e-12 || Math.abs(m[15] - 1) > 1e-12) return false;
  const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]], c: Vec3 = [m[8], m[9], m[10]];
  const q = punkt(a, a), t = eps * Math.max(1, q);
  return q >= 1e-24 && Math.abs(punkt(b, b) - q) <= t && Math.abs(punkt(c, c) - q) <= t && Math.abs(punkt(a, b)) <= t && Math.abs(punkt(a, c)) <= t && Math.abs(punkt(b, c)) <= t;
}

// Maßstab s, wenn die 3×3 = s·I ist (nur verschoben und gleichmäßig skaliert, nicht gedreht/gespiegelt); sonst null
export function ohneDrehung(m: Matrix4, eps = 1e-9): number | null {
  const s = m[0];
  if (!(s > 1e-12)) return null;
  const t = eps * Math.max(1, s);
  const aus = [m[1], m[2], m[4], m[6], m[8], m[9]];
  return Math.abs(m[5] - s) <= t && Math.abs(m[10] - s) <= t && aus.every((v) => Math.abs(v) <= t) ? s : null;
}

// Rundungsrauschen entfernen: ist die Matrix (fast) starr/gleichmäßig, wird die 3×3 orthonormiert (Maßstab und
// Händigkeit bleiben, ein Maßstab ≈ ganzzahlig wird ganz); danach wird jeder Wert, der um < 1e-12 neben einer
// ganzen Zahl liegt, ganz. Ungleichmäßig
// skalierte Matrizen (in der Szene erlaubt) behalten ihre 3×3 – nur das Runden wirkt.
// Fast starr/gleichmäßig, gemessen am eigenen Maßstab (relativ) – anders als istStarrOderGleichmaessig, das wie
// der Kern eine Toleranz ≥ 1e-9 absolut nimmt: dort gälte (0,001; 0,0014; 0,001) als gleichmäßig
function fastGleichmaessig(m: Matrix4, rel = 1e-6): boolean {
  if (m.some((v) => !Number.isFinite(v)) || Math.abs(m[3]) > 1e-12 || Math.abs(m[7]) > 1e-12 || Math.abs(m[11]) > 1e-12 || Math.abs(m[15] - 1) > 1e-12) return false;
  const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]], c: Vec3 = [m[8], m[9], m[10]];
  const q = punkt(a, a), t = rel * q;
  return q > 0 && Math.abs(punkt(b, b) - q) <= t && Math.abs(punkt(c, c) - q) <= t && Math.abs(punkt(a, b)) <= t && Math.abs(punkt(a, c)) <= t && Math.abs(punkt(b, c)) <= t;
}

export function saeubern(m: Matrix4): Matrix4 {
  let r = [...m];
  if (fastGleichmaessig(m)) {
    const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]], c: Vec3 = [m[8], m[9], m[10]];
    const s0 = (laenge(a) + laenge(b) + laenge(c)) / 3;
    const s = Math.abs(s0 - Math.round(s0)) < 1e-9 * Math.max(1, s0) ? Math.round(s0) : s0; // Maßstab driftet nicht (starr bleibt 1)
    const x = einheit(a);
    const y = einheit(minus(b, mal(x, punkt(b, x))));
    const z = mal(kreuz(x, y), punkt(kreuz(a, b), c) < 0 ? -1 : 1);
    r = [...mal(x, s), 0, ...mal(y, s), 0, ...mal(z, s), 0, m[12], m[13], m[14], 1];
  }
  for (let i = 0; i < 16; i++) {
    const g = Math.round(r[i]);
    if (Math.abs(r[i] - g) < 1e-12) r[i] = g;
  }
  return ohneMinusNull(r);
}
