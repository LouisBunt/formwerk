// Adjazenz-/Half-Edge-Topologie, Validierung, Symmetrie und Grund-Triangulierung für Kontrollkäfige.

import type { NetzDaten } from "../szene/szene.ts";
import { gitterKlonen } from "./gitter.ts";
import {
  type FreiformDaten,
  type KaefigPruefung,
  type KaefigTopologie,
  type KontrollKaefig,
  kantenSchluessel,
  type SymmetrieAchsen,
} from "./typen.ts";

export function kaefigKlonen(k: KontrollKaefig): KontrollKaefig {
  return {
    positionen: k.positionen.slice(),
    flaechen: k.flaechen.map((f) => f.slice()),
    kantenSchaerfe: k.kantenSchaerfe.map(([u, v, c]) => [u, v, c] as [number, number, number]),
    punktSchaerfe: k.punktSchaerfe.map(([v, c]) => [v, c] as [number, number]),
  };
}

export function freiformKlonen(f: FreiformDaten): FreiformDaten {
  return {
    modus: f.modus,
    subdStufe: f.subdStufe,
    symmetrie: { ...f.symmetrie },
    ...(f.schwellenWinkel !== undefined && { schwellenWinkel: f.schwellenWinkel }),
    ...(f.kaefig && { kaefig: kaefigKlonen(f.kaefig) }),
    ...(f.gitter && { gitter: gitterKlonen(f.gitter) }),
    ...(f.auswahl && {
      auswahl: {
        art: f.auswahl.art,
        elemente: f.auswahl.elemente.slice(),
        ...(f.auswahl.kantenPaare && { kantenPaare: f.auswahl.kantenPaare.map(([u, v]) => [u, v] as [number, number]) }),
      },
    }),
  };
}

// Baut die vollständige Kanten-/Flächen-/Punkt-Adjazenz für einen Polygon-Kontrollkäfig auf.
export function topologieBauen(k: KontrollKaefig): KaefigTopologie {
  const punktAnzahl = Math.floor(k.positionen.length / 3);
  const flaechenAnzahl = k.flaechen.length;
  const kanten: [number, number][] = [];
  const kantenMap = new Map<string, number>();
  const kanteFlaechen: number[][] = [];
  const punktFlaechen: number[][] = Array.from({ length: punktAnzahl }, () => []);
  const punktKanten: number[][] = Array.from({ length: punktAnzahl }, () => []);
  const punktNachbarnSets: Set<number>[] = Array.from({ length: punktAnzahl }, () => new Set<number>());
  const flaecheKanten: number[][] = Array.from({ length: flaechenAnzahl }, () => []);

  const kanteHolen = (u: number, v: number): number => {
    const a = u < v ? u : v;
    const b = u < v ? v : u;
    const schluessel = `${a}:${b}`;
    let idx = kantenMap.get(schluessel);
    if (idx === undefined) {
      idx = kanten.length;
      kanten.push([a, b]);
      kantenMap.set(schluessel, idx);
      kanteFlaechen.push([]);
      if (a >= 0 && a < punktAnzahl) {
        punktKanten[a]!.push(idx);
        punktNachbarnSets[a]!.add(b);
      }
      if (b >= 0 && b < punktAnzahl) {
        punktKanten[b]!.push(idx);
        punktNachbarnSets[b]!.add(a);
      }
    }
    return idx;
  };

  for (let fi = 0; fi < flaechenAnzahl; fi++) {
    const f = k.flaechen[fi]!;
    const m = f.length;
    const fk = flaecheKanten[fi]!;
    for (let i = 0; i < m; i++) {
      const u = f[i]!;
      const v = f[(i + 1) % m]!;
      if (u >= 0 && u < punktAnzahl) punktFlaechen[u]!.push(fi);
      const ki = kanteHolen(u, v);
      fk.push(ki);
      kanteFlaechen[ki]!.push(fi);
    }
  }

  const punktNachbarn = punktNachbarnSets.map((s) => [...s]);
  return {
    punktAnzahl,
    flaechenAnzahl,
    kanten,
    kanteFlaechen,
    punktFlaechen,
    punktKanten,
    punktNachbarn,
    flaecheKanten,
    kantenIndex(u: number, v: number): number {
      return kantenMap.get(kantenSchluessel(u, v)) ?? -1;
    },
  };
}

export function kaefigPruefen(k: KontrollKaefig): KaefigPruefung {
  const topo = topologieBauen(k);
  let offeneKanten = 0;
  let mehrfachKanten = 0;
  // Prüfe zusätzlich konsistente Halbkanten-Orientierung (jede innere Kante einmal u->v und einmal v->u)
  const halbKanten = new Set<string>();
  let orientierungsFehler = false;
  for (const f of k.flaechen) {
    const m = f.length;
    for (let i = 0; i < m; i++) {
      const hk = `${f[i]}->${f[(i + 1) % m]}`;
      if (halbKanten.has(hk)) orientierungsFehler = true;
      halbKanten.add(hk);
    }
  }
  for (let i = 0; i < topo.kanten.length; i++) {
    const n = topo.kanteFlaechen[i]!.length;
    if (n === 1) offeneKanten++;
    else if (n > 2) mehrfachKanten++;
  }
  const nurQuads = k.flaechen.every((f) => f.length === 4);
  return {
    punkte: topo.punktAnzahl,
    kanten: topo.kanten.length,
    flaechen: topo.flaechenAnzahl,
    euler: topo.punktAnzahl - topo.kanten.length + topo.flaechenAnzahl,
    offeneKanten,
    mehrfachKanten,
    geschlossen: topo.flaechenAnzahl > 0 && offeneKanten === 0 && mehrfachKanten === 0 && !orientierungsFehler,
    nurQuads,
  };
}

export function kantenSchaerfeMap(k: KontrollKaefig): Map<string, number> {
  const m = new Map<string, number>();
  for (const [u, v, c] of k.kantenSchaerfe) {
    if (c > 0) m.set(kantenSchluessel(u, v), Math.min(1, Math.max(0, c)));
  }
  return m;
}

export function punktSchaerfeMap(k: KontrollKaefig): Map<number, number> {
  const m = new Map<number, number>();
  for (const [v, c] of k.punktSchaerfe) {
    if (c > 0) m.set(v, Math.min(1, Math.max(0, c)));
  }
  return m;
}

// Berechnet die Flächennormale einer Polygonfläche (Newell-Methode – robust auch für leicht nicht-planare Quads).
export function flaechenNormale(positionen: ArrayLike<number>, flaeche: readonly number[]): [number, number, number] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const m = flaeche.length;
  for (let i = 0; i < m; i++) {
    const a = flaeche[i]! * 3;
    const b = flaeche[(i + 1) % m]! * 3;
    const ax = positionen[a] ?? 0;
    const ay = positionen[a + 1] ?? 0;
    const az = positionen[a + 2] ?? 0;
    const bx = positionen[b] ?? 0;
    const by = positionen[b + 1] ?? 0;
    const bz = positionen[b + 2] ?? 0;
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-12 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
}

export function flaechenMitte(positionen: ArrayLike<number>, flaeche: readonly number[]): [number, number, number] {
  let x = 0;
  let y = 0;
  let z = 0;
  const m = flaeche.length || 1;
  for (const vi of flaeche) {
    const o = vi * 3;
    x += positionen[o] ?? 0;
    y += positionen[o + 1] ?? 0;
    z += positionen[o + 2] ?? 0;
  }
  return [x / m, y / m, z / m];
}

// Symmetrische Triangulierung eines Kontrollkäfigs (Stufe 0 oder nach Catmull-Clark).
// Quads werden so entlang einer Diagonalen geteilt, dass X-Spiegelsymmetrie exakt erhalten bleibt.
export function kaefigTriangulieren(k: KontrollKaefig): NetzDaten {
  const positionen = new Float32Array(k.positionen);
  let dreieckAnzahl = 0;
  for (const f of k.flaechen) {
    if (f.length >= 3) dreieckAnzahl += f.length - 2;
  }
  const indizes = new Uint32Array(dreieckAnzahl * 3);
  let w = 0;
  for (const f of k.flaechen) {
    const m = f.length;
    if (m < 3) continue;
    if (m === 3) {
      indizes[w++] = f[0]!;
      indizes[w++] = f[1]!;
      indizes[w++] = f[2]!;
      continue;
    }
    if (m === 4) {
      const [a, b, c, d] = f as [number, number, number, number];
      // Wähle kürzere Diagonale (ac vs bd) – exakt symmetrisch unter X-Spiegelung
      const dAC =
        (positionen[a * 3]! - positionen[c * 3]!) ** 2 +
        (positionen[a * 3 + 1]! - positionen[c * 3 + 1]!) ** 2 +
        (positionen[a * 3 + 2]! - positionen[c * 3 + 2]!) ** 2;
      const dBD =
        (positionen[b * 3]! - positionen[d * 3]!) ** 2 +
        (positionen[b * 3 + 1]! - positionen[d * 3 + 1]!) ** 2 +
        (positionen[b * 3 + 2]! - positionen[d * 3 + 2]!) ** 2;
      if (dAC <= dBD + 1e-9) {
        indizes[w++] = a;
        indizes[w++] = b;
        indizes[w++] = c;
        indizes[w++] = a;
        indizes[w++] = c;
        indizes[w++] = d;
      } else {
        indizes[w++] = a;
        indizes[w++] = b;
        indizes[w++] = d;
        indizes[w++] = b;
        indizes[w++] = c;
        indizes[w++] = d;
      }
      continue;
    }
    // Allgemeines N-Gon: Fächer ab f[0]
    const v0 = f[0]!;
    for (let i = 1; i < m - 1; i++) {
      indizes[w++] = v0;
      indizes[w++] = f[i]!;
      indizes[w++] = f[i + 1]!;
    }
  }
  return { positionen, indizes };
}

// Klemmt Punkte innerhalb von `toleranzMm` um die Symmetrie-Mittelebene sauber auf 0 (Mitten-Clipping).
export function mittenClippingAnwenden(positionen: number[] | Float32Array, sym: SymmetrieAchsen, toleranzMm = 1e-4): void {
  if (sym.mittenClipping === false) return;
  const n = Math.floor(positionen.length / 3);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (sym.x && Math.abs(positionen[o]!) <= toleranzMm) positionen[o] = 0;
    if (sym.y && Math.abs(positionen[o + 1]!) <= toleranzMm) positionen[o + 1] = 0;
    if (sym.z && Math.abs(positionen[o + 2]!) <= toleranzMm) positionen[o + 2] = 0;
  }
}

// Sucht zu einem Punkt (x, y, z) den gespiegelten Partner-Punkt entlang der gewählten Achse.
export function spiegelPartnerFinden(
  positionen: ArrayLike<number>,
  achse: 0 | 1 | 2,
  toleranzMm = 1e-3,
): Int32Array {
  const n = Math.floor(positionen.length / 3);
  const partner = new Int32Array(n).fill(-1);
  // Räumliches Gitter für O(n) Partner-Suche
  const zelle = Math.max(toleranzMm * 4, 1e-3);
  const inv = 1 / zelle;
  const gitter = new Map<string, number[]>();
  const key = (ix: number, iy: number, iz: number) => `${ix},${iy},${iz}`;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const k = key(Math.floor(positionen[o]! * inv), Math.floor(positionen[o + 1]! * inv), Math.floor(positionen[o + 2]! * inv));
    let bucket = gitter.get(k);
    if (!bucket) {
      bucket = [];
      gitter.set(k, bucket);
    }
    bucket.push(i);
  }
  const tol2 = toleranzMm * toleranzMm;
  for (let i = 0; i < n; i++) {
    if (partner[i] !== -1) continue;
    const o = i * 3;
    const tx = achse === 0 ? -positionen[o]! : positionen[o]!;
    const ty = achse === 1 ? -positionen[o + 1]! : positionen[o + 1]!;
    const tz = achse === 2 ? -positionen[o + 2]! : positionen[o + 2]!;
    const gx = Math.floor(tx * inv);
    const gy = Math.floor(ty * inv);
    const gz = Math.floor(tz * inv);
    let best = -1;
    let bestD2 = tol2;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = gitter.get(key(gx + dx, gy + dy, gz + dz));
          if (!bucket) continue;
          for (const j of bucket) {
            const jo = j * 3;
            const d2 = (positionen[jo]! - tx) ** 2 + (positionen[jo + 1]! - ty) ** 2 + (positionen[jo + 2]! - tz) ** 2;
            if (d2 <= bestD2) {
              bestD2 = d2;
              best = j;
            }
          }
        }
      }
    }
    if (best !== -1) {
      partner[i] = best;
      partner[best] = i;
    }
  }
  return partner;
}

// Erzwingt exakte Spiegelsymmetrie auf den Positionen (Mittelwertbildung aus Paar (i, partner[i]), Mitte auf 0).
export function symmetriePositionenErzwingen(
  positionen: number[] | Float32Array,
  sym: SymmetrieAchsen,
  toleranzMm = 1e-2,
): void {
  const achsen: (0 | 1 | 2)[] = [];
  if (sym.x) achsen.push(0);
  if (sym.y) achsen.push(1);
  if (sym.z) achsen.push(2);
  for (const a of achsen) {
    const partner = spiegelPartnerFinden(positionen, a, toleranzMm);
    const n = partner.length;
    for (let i = 0; i < n; i++) {
      const j = partner[i]!;
      if (j < i) continue;
      const io = i * 3;
      if (j === i) {
        if (sym.mittenClipping !== false) positionen[io + a] = 0;
        continue;
      }
      const jo = j * 3;
      for (let k = 0; k < 3; k++) {
        if (k === a) {
          const m = 0.5 * (positionen[io + k]! - positionen[jo + k]!);
          positionen[io + k] = m;
          positionen[jo + k] = -m;
        } else {
          const m = 0.5 * (positionen[io + k]! + positionen[jo + k]!);
          positionen[io + k] = m;
          positionen[jo + k] = m;
        }
      }
    }
  }
  mittenClippingAnwenden(positionen, sym, 1e-6);
}
