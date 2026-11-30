// Werkzeuge als Dreiecksnetz – rein, ohne Kern. Für Netzkörper (manifold-Boolean) und den
// STL-Zerleger: dieselben Werkzeug-Daten wie werkzeugbau.ts, aber direkt als geschlossenes, nach außen gewundenes Netz.
// Runde Querschnitte sind Polyholes: n-Eck mit Inkreis r (Umkreis r/cos(π/n)), n ein Vielfaches von 4 und so groß,
// dass der Sehnenfehler r·(1/cos(π/n) − 1) ≤ `sehne` (Vorgabe 0,01 mm) bleibt – das Loch fällt nie kleiner aus als r.
// Der Tropfen bekommt dieselbe Behandlung auf seinem 270°-Bogen; Achteck, Prisma und Sechseck sind ohnehin eben.

import type { Vec3 } from "../kern2/protokoll.ts";
import { einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { achteckPunkte, type Werkzeug } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

export const SEHNE = 0.01; // mm

export interface WerkzeugNetz {
  positionen: Float32Array;
  indizes: Uint32Array;
}

/** Eckenzahl (Vielfaches von 4, ≥ 8) für einen Kreis mit Inkreis r und Sehnenfehler ≤ sehne. */
export function polyEcken(r: number, sehne = SEHNE): number {
  let n = 8;
  while (n < 4096 && r * (1 / Math.cos(Math.PI / n) - 1) > sehne) n += 4;
  return n;
}

/** Volumen des Polyhole-Prismas (n-Eck mit Inkreis r) – Sollwert für Tests: n·r²·tan(π/n)·h. */
export const polyFlaeche = (r: number, n: number) => n * r * r * Math.tan(Math.PI / n);

// Ein Ring aus Punkten (3D, gegen den Uhrzeigersinn um `achse`) entlang achse·hoehe hochziehen; s0/s1 skalieren den Ring
// um `mitte` (Kegel: 0 = Spitze). Ergebnis geschlossen, Normalen nach außen.
function loft(ring: readonly Vec3[], mitte: Vec3, achse: Vec3, hoehe: number, s0 = 1, s1 = 1): WerkzeugNetz {
  const n = ring.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const ringAuf = (s: number, h: number): number => {
    const start = pos.length / 3;
    if (s === 0) {
      const p = plus(mitte, mal(achse, h));
      pos.push(...p);
      return start;
    }
    for (const q of ring) pos.push(...plus(plus(mitte, mal(minus(q, mitte), s)), mal(achse, h)));
    return start;
  };
  const unten = ringAuf(s0, 0), oben = ringAuf(s1, hoehe);
  const ecke = (start: number, s: number, i: number) => (s === 0 ? start : start + (i % n));
  // Deckel: unten im Uhrzeigersinn (Sicht von +achse), oben gegen
  if (s0 !== 0) {
    const c = pos.length / 3;
    pos.push(...mitte);
    for (let i = 0; i < n; i++) idx.push(c, unten + ((i + 1) % n), unten + i);
  }
  if (s1 !== 0) {
    const c = pos.length / 3;
    pos.push(...plus(mitte, mal(achse, hoehe)));
    for (let i = 0; i < n; i++) idx.push(c, oben + i, oben + ((i + 1) % n));
  }
  for (let i = 0; i < n; i++) {
    const a = ecke(unten, s0, i), b = ecke(unten, s0, i + 1), c = ecke(oben, s1, i + 1), d = ecke(oben, s1, i);
    if (s0 !== 0) idx.push(a, b, c);
    if (s1 !== 0) idx.push(a, c, d);
  }
  return { positionen: Float32Array.from(pos), indizes: Uint32Array.from(idx) };
}

// Ring um `mitte` in der Ebene ⊥ achse: n-Eck mit Inkreis r, erste Kante quer zu u (Ecken bei (k + ½)·2π/n)
function polyRing(mitte: Vec3, achse: Vec3, r: number, n: number): Vec3[] {
  const u = senkrecht(achse), v = kreuz(achse, u), R = r / Math.cos(Math.PI / n);
  return Array.from({ length: n }, (_, k) => {
    const w = ((k + 0.5) * 2 * Math.PI) / n;
    return plus(mitte, plus(mal(u, R * Math.cos(w)), mal(v, R * Math.sin(w))));
  });
}
function senkrecht(a: Vec3): Vec3 {
  const h: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return einheit(minus(h, mal(a, punkt(h, a))));
}
// Punkte gegen den Uhrzeigersinn um `achse` ausrichten (Newell)
function gegenUhr(p: Vec3[], achse: Vec3): Vec3[] {
  let s: Vec3 = [0, 0, 0];
  for (let i = 0; i < p.length; i++) s = plus(s, kreuz(p[i], p[(i + 1) % p.length]));
  return punkt(s, achse) < 0 ? [...p].reverse() : p;
}
const schwer = (p: readonly Vec3[]): Vec3 => mal(p.reduce((s, q) => plus(s, q), [0, 0, 0] as Vec3), 1 / p.length);

/** Werkzeug → geschlossenes Netz (Koordinaten wie das Werkzeug). Quader/Rundquader/Umriss/Drehprofil gibt es hier
 *  nicht – die Armierung braucht nur Zylinder, Kegel, Prisma, Tropfen und Achteck. */
export function werkzeugNetz(w: Werkzeug, o: { sehne?: number } = {}): WerkzeugNetz {
  const sehne = o.sehne ?? SEHNE;
  switch (w.art) {
    case "zylinder": {
      const a = einheit(w.achse);
      return loft(polyRing(w.basis, a, w.radius, polyEcken(w.radius, sehne)), w.basis, a, w.hoehe);
    }
    case "kegel": {
      const a = einheit(w.achse), r = Math.max(w.radius1, w.radius2);
      return loft(polyRing(w.basis, a, r, polyEcken(r, sehne)), w.basis, a, w.hoehe, w.radius1 / r, w.radius2 / r);
    }
    case "achteck": {
      const a = einheit(w.achse), p = gegenUhr(achteckPunkte(w), a);
      return loft(p, w.basis, a, w.hoehe);
    }
    case "prisma": {
      const a = einheit(w.richtung), p = gegenUhr([...w.punkte], a);
      return loft(p, schwer(p), a, w.hoehe);
    }
    case "tropfen": {
      // Mitte, Spitzenrichtung u und Radius aus den exakten Kurvenpunkten; Bogen +45° … +315° als Polyhole
      const a = einheit(w.richtung), c = w.ebene.ursprung;
      const u = einheit(minus(w.spitze, c)), r = laenge(minus(w.bogen.m, c));
      const v0 = minus(w.bogen.a, c), v = einheit(minus(v0, mal(u, punkt(v0, u))));
      const n = polyEcken(r, sehne), m = Math.ceil((n * 3) / 4);
      const schritt = (1.5 * Math.PI) / m, R = r / Math.cos(schritt / 2);
      const p: Vec3[] = [plus(c, mal(u, r * Math.SQRT2))];
      // Bogenecken bei 45° + (j + ½)·schritt, dazu die Tangentenpunkte (45°, 315°) knapp außen
      p.push(plus(c, plus(mal(u, R * Math.cos(Math.PI / 4)), mal(v, R * Math.sin(Math.PI / 4)))));
      for (let j = 0; j < m; j++) {
        const t = Math.PI / 4 + (j + 0.5) * schritt;
        p.push(plus(c, plus(mal(u, R * Math.cos(t)), mal(v, R * Math.sin(t)))));
      }
      p.push(plus(c, plus(mal(u, R * Math.cos(-Math.PI / 4)), mal(v, R * Math.sin(-Math.PI / 4)))));
      return loft(gegenUhr(p, a), c, a, w.hoehe);
    }
    default:
      throw new Error(tr`Werkzeug „${w.art}“ gibt es als Netz nicht`);
  }
}
