// Kurven aus SVG/DXF: eben in (u, v), Datei-Einheiten. Linien, Bögen (exakt: drei Punkte), Kreise, Polylinien
// und Splines (interpolierend) – genau die Kurvenarten des Kerns (kern2/protokoll.ts KurvenDef). aufEbene() rechnet in mm
// auf eine Ebene der Welt um (XY oben, XZ vorne, YZ rechts); Kurven einer Ebene bilden dort zusammen die Regionen.

import type { Ebene, KurvenDef, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

export type P2 = [number, number];
export type Kurve2D =
  | { art: "linie"; a: P2; b: P2 }
  | { art: "bogen"; a: P2; m: P2; b: P2 } // Kreisbogen durch drei Punkte (Anfang, Mitte auf dem Bogen, Ende)
  | { art: "kreis"; mitte: P2; radius: number }
  | { art: "polylinie"; punkte: P2[]; geschlossen: boolean }
  | { art: "spline"; punkte: P2[] };

export type EbenenWahl = "xy" | "xz" | "yz";
export const EBENEN: Record<EbenenWahl, { name: string; ebene: Ebene }> = {
  xy: { name: tr("XY (oben)"), ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } },
  xz: { name: tr("XZ (vorne)"), ebene: { ursprung: [0, 0, 0], normale: [0, -1, 0], xRichtung: [1, 0, 0] } },
  yz: { name: tr("YZ (rechts)"), ebene: { ursprung: [0, 0, 0], normale: [1, 0, 0], xRichtung: [0, 1, 0] } },
};

// Bogen aus DXF-Bulge (wie Blender): halbe Sehne a, Sehnenhöhe s = a·|bulge|, Radius (s² + a²)/(2s).
// Positiver Bulge = gegen den Uhrzeigersinn von a nach b – die Bogenmitte liegt dann rechts der Sehne (Richtung a→b).
export function bulgeBogen(a: P2, b: P2, bulge: number): Kurve2D {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const sehne = Math.hypot(dx, dy);
  if (bulge === 0 || sehne === 0 || !Number.isFinite(bulge)) return { art: "linie", a, b };
  const halb = sehne / 2;
  const s = halb * Math.abs(bulge); // Radius (s² + a²)/(2s) ergibt sich aus den drei Punkten (bulgeRadius)
  const sgn = bulge > 0 ? 1 : -1;
  const nx = (dy / sehne) * sgn, ny = (-dx / sehne) * sgn; // rechts der Sehne bei bulge > 0
  return { art: "bogen", a, m: [(a[0] + b[0]) / 2 + nx * s, (a[1] + b[1]) / 2 + ny * s], b };
}
export const bulgeRadius = (sehne: number, bulge: number) => {
  const halb = sehne / 2, s = halb * Math.abs(bulge);
  return (s * s + halb * halb) / (2 * s);
};

// Bogen um eine Mitte von Winkel w0 nach w1 (Grad, gegen den Uhrzeigersinn)
export function mitteBogen(c: P2, r: number, w0: number, w1: number): Kurve2D {
  let spanne = (((w1 - w0) % 360) + 360) % 360;
  if (spanne === 0) return { art: "kreis", mitte: c, radius: r };
  const p = (w: number): P2 => [c[0] + r * Math.cos((w * Math.PI) / 180), c[1] + r * Math.sin((w * Math.PI) / 180)];
  if (spanne < 1e-9) spanne = 1e-9;
  return { art: "bogen", a: p(w0), m: p(w0 + spanne / 2), b: p(w0 + spanne) };
}

export function kurvenPunkte(k: Kurve2D): P2[] {
  switch (k.art) {
    case "linie":
      return [k.a, k.b];
    case "bogen": {
      // Hülle eines Bogens: Endpunkte und alle Achsen-Extrempunkte, die auf dem Bogen liegen
      const c = kreisMitte(k.a, k.m, k.b);
      if (!c) return [k.a, k.m, k.b];
      const r = Math.hypot(k.a[0] - c[0], k.a[1] - c[1]);
      const w = (p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
      const w0 = w(k.a), wm = w(k.m), w1 = w(k.b);
      const ccw = (x: number) => (((x - w0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const gegen = ccw(wm) < ccw(w1); // läuft a → m → b gegen den Uhrzeigersinn?
      const aus: P2[] = [k.a, k.b];
      for (let q = 0; q < 4; q++) {
        const wq = (q * Math.PI) / 2;
        const auf = gegen ? ccw(wq) <= ccw(w1) : ccw(wq) >= ccw(w1) || ccw(wq) === 0;
        if (auf) aus.push([c[0] + r * Math.cos(wq), c[1] + r * Math.sin(wq)]);
      }
      return aus;
    }
    case "kreis":
      return [
        [k.mitte[0] - k.radius, k.mitte[1] - k.radius],
        [k.mitte[0] + k.radius, k.mitte[1] + k.radius],
      ];
    default:
      return k.punkte;
  }
}

export function kreisMitte(a: P2, b: P2, c: P2): P2 | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
  return [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
}

export function kurvenBox(ks: readonly Kurve2D[]): { min: P2; max: P2 } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of ks)
    for (const p of kurvenPunkte(k)) {
      if (p[0] < x0) x0 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[0] > x1) x1 = p[0];
      if (p[1] > y1) y1 = p[1];
    }
  return Number.isFinite(x0) ? { min: [x0, y0], max: [x1, y1] } : null;
}

// (u, v) → Welt in mm: p ↦ faktor·p + versatz (in der Ebene), dann auf die Ebene (XZ/YZ: v ist Z)
export function aufEbene(k: Kurve2D, faktor: number, versatz: P2, wahl: EbenenWahl): KurvenDef {
  const e = EBENEN[wahl].ebene;
  const y = [e.normale[1] * e.xRichtung[2] - e.normale[2] * e.xRichtung[1], e.normale[2] * e.xRichtung[0] - e.normale[0] * e.xRichtung[2], e.normale[0] * e.xRichtung[1] - e.normale[1] * e.xRichtung[0]];
  const w = (p: P2): Vec3 => {
    const u = p[0] * faktor + versatz[0], v = p[1] * faktor + versatz[1];
    return [e.xRichtung[0] * u + y[0] * v, e.xRichtung[1] * u + y[1] * v, e.xRichtung[2] * u + y[2] * v];
  };
  switch (k.art) {
    case "linie":
      return { art: "linie", a: w(k.a), b: w(k.b) };
    case "bogen":
      return { art: "bogen3", a: w(k.a), m: w(k.m), b: w(k.b) };
    case "kreis":
      return { art: "kreis", mitte: w(k.mitte), normale: [...e.normale] as Vec3, radius: k.radius * faktor };
    case "polylinie":
      return { art: "polylinie", punkte: k.punkte.map(w), geschlossen: k.geschlossen };
    case "spline":
      return { art: "spline", punkte: k.punkte.map(w) };
  }
}

// Entartete Kurven verwerfen (Länge 0, Radius 0, weniger als zwei verschiedene Punkte)
export function kurveGueltig(k: Kurve2D): boolean {
  const gleich = (a: P2, b: P2) => a[0] === b[0] && a[1] === b[1];
  const endlich = (p: P2) => Number.isFinite(p[0]) && Number.isFinite(p[1]);
  switch (k.art) {
    case "linie":
      return endlich(k.a) && endlich(k.b) && !gleich(k.a, k.b);
    case "bogen":
      return [k.a, k.m, k.b].every(endlich) && !gleich(k.a, k.b) && kreisMitte(k.a, k.m, k.b) !== null;
    case "kreis":
      return endlich(k.mitte) && k.radius > 0 && Number.isFinite(k.radius);
    default: {
      if (!k.punkte.every(endlich)) return false;
      const verschieden = k.punkte.filter((p, i) => i === 0 || !gleich(p, k.punkte[i - 1]));
      return verschieden.length >= 2;
    }
  }
}
