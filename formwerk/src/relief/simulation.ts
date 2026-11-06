// Farbsimulation und Vorschau-Geometrie des Bild-Reliefs (BR v1) – rein, ohne three.js und ohne Kern.
//
// Von oben gesehen (Schwarz-Weiß, Auflicht) zählt die Dicke d des oberen Filaments über der Wechselhöhe – stufenlos
// (F13: ohne Schichtraster), d = max(0, h − Wechselhöhe). Mischung wie
// in HueForge linear bis zur Transmission Distance: α = min(1, d / TD) – α = 0 zeigt die Basis, α = 1 das obere
// Filament. Lithophan (Gegenlicht, qualitativ): Licht · exp(−μ · (Dicke − dünnste Stelle)), μ = 1,15 /mm.
// Wände: unter der Wechselhöhe die Basisfarbe, darüber die obere – so sieht man den einen Wechsel auch an der Kante.
// Farben linear (three.js erwartet lineare Vertexfarben); `schattieren` backt eine leichte Hangschattierung ein
// (3D-Ansicht), die Draufsicht zeigt reine Druckfarben.

import { oberflaeche } from "./netz.ts";
import type { ReliefPlan } from "./plan.ts";
import type { ReliefParameter } from "./stand.ts";

export type Rgb = readonly [number, number, number];
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lin = (c: Rgb): Rgb => [linear(c[0]), linear(c[1]), linear(c[2])];
export const sRgb = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

// Druckfarben (sRGB): mattes Schwarz und Weiß, warmes Gegenlicht
export const FARBE_DUNKEL: Rgb = [0.09, 0.09, 0.1];
export const FARBE_HELL: Rgb = [0.93, 0.93, 0.91];
export const FARBE_LICHT: Rgb = [1, 0.95, 0.84];
export const LITHO_DAEMPFUNG = 1.15; // 1/mm, nur Anzeige
const DUNKEL = lin(FARBE_DUNKEL), HELL = lin(FARBE_HELL), LICHT = lin(FARBE_LICHT);

const mischen = (a: Rgb, b: Rgb, t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Höhe an einer Stelle (stufenlos, nie unter 0)
export const gedruckt = (h: number): number => Math.max(0, h);

type SimParameter = Pick<ReliefParameter, "modus" | "reihenfolge" | "tdHell" | "tdDunkel">;

// Deckung α des oberen Filaments (0 … 1) an einer Stelle der Höhe h (nur Schwarz-Weiß)
export function deckung(h: number, wechsel: number | null, p: SimParameter): number {
  if (wechsel === null) return 0;
  const d = Math.max(0, gedruckt(h) - wechsel);
  const td = p.reihenfolge === "hell-unten" ? p.tdDunkel : p.tdHell;
  return Math.min(1, d / td);
}

// Aussehen von oben (linear RGB) an einer Stelle der Höhe h
export function aussehen(h: number, plan: Pick<ReliefPlan, "wechsel" | "hMin">, p: SimParameter): [number, number, number] {
  if (p.modus === "lithophan") {
    const t = Math.exp(-LITHO_DAEMPFUNG * Math.max(0, gedruckt(h) - gedruckt(plan.hMin)));
    return [LICHT[0] * t, LICHT[1] * t, LICHT[2] * t];
  }
  const a = deckung(h, plan.wechsel, p);
  return p.reihenfolge === "hell-unten" ? mischen(HELL, DUNKEL, a) : mischen(DUNKEL, HELL, a);
}

export interface VorschauGeometrie {
  positionen: Float32Array; // mm, um die Mitte (x, y) und ab z = 0
  farben: Float32Array; // linear RGB je Punkt
  indizes: Uint32Array;
  dreiecke: number;
}

// Oberseite (gleiches Gitter wie das Netz) mit Farben je Punkt, dazu die Wände in Bändern (Basis | oberes Filament).
// Ohne Boden – den sieht in der Vorschau niemand.
export function vorschauGeometrie(plan: ReliefPlan, p: SimParameter, o: { schattieren?: boolean } = {}): VorschauGeometrie {
  const f = oberflaeche(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY);
  const bx = plan.nx + 2, by = plan.ny + 2, cx = plan.nx + 1, cy = plan.ny + 1;
  const G = bx * by, C = cx * cy, S = f.rand.length;
  const ox = -plan.aussenBreite / 2, oy = -plan.aussenHoehe / 2;
  const nPunkte = G + C + S * 8;
  const pos = new Float32Array(nPunkte * 3), farbe = new Float32Array(nPunkte * 3);
  const ix: number[] = [];
  let n = 0;
  const licht = [-0.35, -0.55, 0.76]; // Richtung zur Lichtquelle (vorne links oben), normiert genug
  const punkt = (x: number, y: number, z: number, c: readonly number[], schatten = 1) => {
    pos[3 * n] = x + ox;
    pos[3 * n + 1] = y + oy;
    pos[3 * n + 2] = z;
    farbe[3 * n] = c[0] * schatten;
    farbe[3 * n + 1] = c[1] * schatten;
    farbe[3 * n + 2] = c[2] * schatten;
    return n++;
  };
  // Hangschattierung aus dem Gefälle der Gitterpunkte (zentrale Differenzen)
  const schatten = (k: number, l: number): number => {
    if (!o.schattieren) return 1;
    const kl = Math.max(0, k - 1), kr = Math.min(bx - 1, k + 1), lu = Math.max(0, l - 1), lo = Math.min(by - 1, l + 1);
    const dzx = (f.z[l * bx + kr] - f.z[l * bx + kl]) / Math.max(1e-9, f.x[kr] - f.x[kl]);
    const dzy = (f.z[lo * bx + k] - f.z[lu * bx + k]) / Math.max(1e-9, f.y[lo] - f.y[lu]);
    const l2 = Math.hypot(dzx, dzy, 1);
    const nl = (-dzx * licht[0] - dzy * licht[1] + licht[2]) / l2;
    return 0.72 + 0.28 * Math.max(0, Math.min(1.3, nl / licht[2]));
  };
  for (let l = 0; l < by; l++) for (let k = 0; k < bx; k++) punkt(f.x[k], f.y[l], f.z[l * bx + k], aussehen(f.z[l * bx + k], plan, p), schatten(k, l));
  for (let l = 0; l < cy; l++)
    for (let k = 0; k < cx; k++) {
      const z = f.zMitte[l * cx + k];
      punkt((f.x[k] + f.x[k + 1]) / 2, (f.y[l] + f.y[l + 1]) / 2, z, aussehen(z, plan, p), o.schattieren ? (schatten(k, l) + schatten(k + 1, l + 1)) / 2 : 1);
    }
  for (let l = 0; l < cy; l++)
    for (let k = 0; k < cx; k++) {
      const a = l * bx + k, b = a + 1, c = a + bx + 1, d = a + bx, m = G + l * cx + k;
      ix.push(a, b, m, b, c, m, c, d, m, d, a, m);
    }
  // Wände: je Randabschnitt ein Band unter der Wechselhöhe (Basis) und eins darüber (oberes Filament)
  const sw = p.modus === "sw";
  const unten = sw ? (p.reihenfolge === "hell-unten" ? HELL : DUNKEL) : HELL;
  const obenFarbe = sw ? (p.reihenfolge === "hell-unten" ? DUNKEL : HELL) : HELL;
  const w = sw && plan.wechsel !== null ? plan.wechsel : Infinity;
  const wand = 0.8; // Wände etwas dunkler als die Oberseite
  const band = (a: number, b: number, za0: number, zb0: number, za1: number, zb1: number, c: Rgb) => {
    if (za1 - za0 <= 1e-9 && zb1 - zb0 <= 1e-9) return;
    const xa = f.x[a % bx], ya = f.y[Math.floor(a / bx)], xb = f.x[b % bx], yb = f.y[Math.floor(b / bx)];
    const s = o.schattieren ? wand : 1;
    const i0 = punkt(xa, ya, za0, c, s), i1 = punkt(xb, yb, zb0, c, s), i2 = punkt(xb, yb, zb1, c, s), i3 = punkt(xa, ya, za1, c, s);
    ix.push(i0, i1, i2, i0, i2, i3);
  };
  for (let s = 0; s < S; s++) {
    const a = f.rand[s], b = f.rand[(s + 1) % S];
    const ha = f.z[a], hb = f.z[b];
    // Kreuzt die Oberkante die Wechselhöhe, teilt die Linie (a, min) → (b, min) die Wand – genau genug für Kanten von p/2
    band(a, b, 0, 0, Math.min(w, ha), Math.min(w, hb), unten);
    if (w < Infinity && (ha > w || hb > w)) band(a, b, Math.min(w, ha), Math.min(w, hb), ha, hb, obenFarbe);
  }
  return { positionen: pos.subarray(0, 3 * n), farben: farbe.subarray(0, 3 * n), indizes: Uint32Array.from(ix), dreiecke: ix.length / 3 };
}
