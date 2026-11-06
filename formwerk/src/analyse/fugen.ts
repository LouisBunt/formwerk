// Fugen zwischen Teilen (F9 Armierung §geometrie 2, Plan §2.1 G10b „fugen.ts, Besitz F9“) – rein, auf Weltnetzen mit
// BVH (analyse/bvh.ts). Eine Fuge ist, wo zwei Teile Fläche an Fläche liegen: ein Punkt auf Teil A gilt als Fuge, wenn
// der nächste Punkt eines anderen Teils höchstens g_max entfernt ist und dessen Dreiecksnormale gegenläufig steht
// (n_A·n_B ≤ −0,9). Spalte bis g_max (Vorgabe 1 mm) zählen so mit, ebenso Teilüberdeckung (T-Stoß, verschieden breite
// Hälften) – es gibt keine Vereinigung der Teile.
//
// Je Dreieck werden Ecken, Kantenmitten und Schwerpunkt geprüft (7 Proben): alle Fuge → Fugen-Dreieck, keine → Haut,
// sonst gemischt (mit Anteil). Anders als in F09 §2 werden gemischte Dreiecke nicht bis 1 mm unterteilt: wo es genau
// darauf ankommt – Haut-Strecken im Querschnitt (Freiraum) –, prüft istFugenPunkt die Schnittstrecken selbst in
// Stücken ≤ 1 mm (armierung-plan.ts). Hier reicht der Anteil für die Fugenflächen.
//
// Fugenflächen: Fugen-Dreiecke (gewichtet mit Fläche × Anteil) je Teilpaar nach Ebenen geclustert – Normale ±5°,
// Abstand ≤ 0,5 mm. Jede Fläche trägt Ebene (Punkt, Normale von Teil a zu Teil b), Fläche und Hülle.
// Nutzer: Armierung (Querfugen, Längsfugen, Fasen), STL-Zerleger (Schnittflächen prüfen).

import type { Vec3 } from "../kern2/protokoll.ts";
import { type NetzBvh, dreieckNormale, naechsterPunkt } from "./bvh.ts";

export const FUGEN_VORGABE = Object.freeze({
  gMax: 1.0, // mm: Spalt, der noch als Fuge zählt (F09 Fund 11)
  gegen: -0.9, // n_A·n_B höchstens so groß: gegenläufig
  winkel: 5, // Grad: Normalen einer Fugenfläche
  abstand: 0.5, // mm: Punkte einer Fugenfläche von ihrer Ebene
});

export interface FugenOptionen {
  gMax?: number;
  gegen?: number;
  winkel?: number;
  abstand?: number;
  signal?: AbortSignal;
}

export interface FugenFlaeche {
  teile: [number, number]; // Indizes der beiden Teile (a < b)
  normale: Vec3; // Normale der Fläche an Teil a (zeigt von a nach b)
  punkt: Vec3; // flächengewichteter Schwerpunkt
  flaeche: number; // mm² (auf Teil a, Fugenanteil gewichtet)
  min: Vec3; // Hülle der beteiligten Dreiecke
  max: Vec3;
  dreiecke: number;
}

export interface FugenErgebnis {
  flaechen: FugenFlaeche[];
  // je Teil und Dreieck: Anteil der Fugen-Proben (0 = Haut, 1 = Fuge) und der Partner (−1 = keiner)
  anteil: Float32Array[];
  partner: Int32Array[];
}

const PROBEN = 7;

/** Liegt der Punkt p (auf Teil `teil`, Dreiecksnormale n) an einer Fuge? Gibt den Partner (Teilindex) oder −1. */
export function fugenPartner(bvhs: readonly NetzBvh[], teil: number, p: Vec3, n: Vec3, o: { gMax?: number; gegen?: number } = {}): number {
  const gMax = o.gMax ?? FUGEN_VORGABE.gMax, gegen = o.gegen ?? FUGEN_VORGABE.gegen;
  let best = -1, bestAbstand = Infinity;
  for (let j = 0; j < bvhs.length; j++) {
    if (j === teil) continue;
    const b = bvhs[j];
    if (p[0] < b.min[0] - gMax || p[1] < b.min[1] - gMax || p[2] < b.min[2] - gMax || p[0] > b.max[0] + gMax || p[1] > b.max[1] + gMax || p[2] > b.max[2] + gMax) continue;
    const q = naechsterPunkt(b, p, { maxAbstand: gMax + 1e-6 });
    if (!q) continue;
    const nn = q.normale;
    if (n[0] * nn[0] + n[1] * nn[1] + n[2] * nn[2] > gegen) continue;
    // Spalt: der andere Punkt muss vor der eigenen Fläche liegen (nicht dahinter im eigenen Material)
    const d = [q.punkt[0] - p[0], q.punkt[1] - p[1], q.punkt[2] - p[2]];
    if (q.abstand > 1e-6 && d[0] * n[0] + d[1] * n[1] + d[2] * n[2] < -1e-6) continue;
    if (q.abstand < bestAbstand) (best = j), (bestAbstand = q.abstand);
  }
  return best;
}

/** Fugen aller Teile untereinander (siehe Kopf). */
export function fugenFinden(bvhs: readonly NetzBvh[], o: FugenOptionen = {}): FugenErgebnis {
  const gMax = o.gMax ?? FUGEN_VORGABE.gMax;
  const cosW = Math.cos(((o.winkel ?? FUGEN_VORGABE.winkel) * Math.PI) / 180);
  const abstand = o.abstand ?? FUGEN_VORGABE.abstand;
  const anteil = bvhs.map((b) => new Float32Array(b.dreiecke));
  const partner = bvhs.map((b) => new Int32Array(b.dreiecke).fill(-1));
  interface Cluster { a: number; b: number; n: Vec3; nSumme: Vec3; p: Vec3; pSumme: Vec3; gewicht: number; flaeche: number; min: Vec3; max: Vec3; dreiecke: number }
  const cluster: Cluster[] = [];

  for (let i = 0; i < bvhs.length; i++) {
    o.signal?.throwIfAborted();
    const nb = bvhs[i];
    // Nur Teile, deren (um gMax vergrößerte) Hülle die eigene berührt
    const nachbarn = bvhs.map((b, j) => j !== i && hullenBeruehren(nb, b, gMax)).some(Boolean);
    if (!nachbarn) continue;
    const P = nb.positionen, I = nb.indizes;
    for (let t = 0; t < nb.dreiecke; t++) {
      const ia = 3 * I[3 * t], ib = 3 * I[3 * t + 1], ic = 3 * I[3 * t + 2];
      const A: Vec3 = [P[ia], P[ia + 1], P[ia + 2]], B: Vec3 = [P[ib], P[ib + 1], P[ib + 2]], C: Vec3 = [P[ic], P[ic + 1], P[ic + 2]];
      const dmin: Vec3 = [Math.min(A[0], B[0], C[0]), Math.min(A[1], B[1], C[1]), Math.min(A[2], B[2], C[2])];
      const dmax: Vec3 = [Math.max(A[0], B[0], C[0]), Math.max(A[1], B[1], C[1]), Math.max(A[2], B[2], C[2])];
      let nah = false;
      for (let j = 0; j < bvhs.length && !nah; j++) if (j !== i && boxBeruehrt(dmin, dmax, bvhs[j], gMax)) nah = true;
      if (!nah) continue;
      const n = dreieckNormale(nb, t);
      if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue;
      const proben: Vec3[] = [A, B, C, mitte(A, B), mitte(B, C), mitte(C, A), [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3]];
      const zaehler = new Map<number, number>();
      for (const p of proben) {
        const j = fugenPartner(bvhs, i, p, n, o);
        if (j >= 0) zaehler.set(j, (zaehler.get(j) ?? 0) + 1);
      }
      if (!zaehler.size) continue;
      let j = -1, k = 0;
      for (const [x, y] of zaehler) if (y > k) (j = x), (k = y);
      const f = [...zaehler.values()].reduce((s, x) => s + x, 0) / PROBEN;
      anteil[i][t] = f;
      partner[i][t] = j;
      if (i > j) continue; // jede Fläche einmal (von Teil a < b aus)
      const fl = 0.5 * laenge(kreuz(sub(B, A), sub(C, A)));
      const g = fl * f;
      if (!(g > 0)) continue;
      const s = proben[6];
      let c = cluster.find((x) => x.a === i && x.b === j && punkt(x.n, n) >= cosW && Math.abs(punkt(x.n, sub(s, x.p))) <= abstand);
      if (!c) {
        c = { a: i, b: j, n: [...n], nSumme: [0, 0, 0], p: [...s], pSumme: [0, 0, 0], gewicht: 0, flaeche: 0, min: [...dmin], max: [...dmax], dreiecke: 0 };
        cluster.push(c);
      }
      for (let x = 0; x < 3; x++) {
        c.nSumme[x] += n[x] * g;
        c.pSumme[x] += s[x] * g;
        c.min[x] = Math.min(c.min[x], dmin[x]);
        c.max[x] = Math.max(c.max[x], dmax[x]);
      }
      c.gewicht += g;
      c.flaeche += g;
      c.dreiecke++;
      c.n = einheit(c.nSumme);
      c.p = [c.pSumme[0] / c.gewicht, c.pSumme[1] / c.gewicht, c.pSumme[2] / c.gewicht];
    }
  }
  const flaechen = cluster.map((c): FugenFlaeche => ({ teile: [c.a, c.b], normale: c.n, punkt: c.p, flaeche: c.flaeche, min: c.min, max: c.max, dreiecke: c.dreiecke }));
  flaechen.sort((x, y) => y.flaeche - x.flaeche);
  return { flaechen, anteil, partner };
}

const mitte = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const punkt = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const laenge = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const einheit = (a: Vec3): Vec3 => {
  const l = laenge(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const hullenBeruehren = (a: NetzBvh, b: NetzBvh, r: number) => boxBeruehrt(a.min, a.max, b, r);
function boxBeruehrt(min: Vec3, max: Vec3, b: NetzBvh, r: number): boolean {
  for (let k = 0; k < 3; k++) if (max[k] < b.min[k] - r || min[k] > b.max[k] + r) return false;
  return true;
}
