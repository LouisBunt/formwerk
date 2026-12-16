// Semantische Auswahl von Punkten, Kanten, Flächen, Schleifen (Loop) und Ringen (Ring) auf Kontrollkäfigen.
// Funktioniert 100 % deterministisch ohne Mausklicks – ideal für Befehle, Stapel und MCP.

import type { Vec3 } from "../kern2/protokoll.ts";
import { flaechenMitte, flaechenNormale, topologieBauen } from "./kaefig.ts";
import type { ElementArt, FreiformAuswahl, KaefigTopologie, KontrollKaefig } from "./typen.ts";

export type RichtungAngabe = "+x" | "-x" | "+y" | "-y" | "+z" | "-z" | Vec3;
export type AuswahlModus = "ersetzen" | "dazu" | "abziehen";

export interface AuswahlFilter {
  art: ElementArt;
  indizes?: number[];
  richtung?: RichtungAngabe;
  normalenWinkel?: number; // Grad, Standard 35
  bereich?: { min: Vec3; max: Vec3 };
  symmetrieSeite?: "+x" | "-x" | "mitte";
  treffer?: Vec3; // nächstgelegenes Element zu diesem Punkt
  schleife?: "loop" | "ring"; // ausgehend von den gewählten Start-Kanten oder -Flächen
  modus?: AuswahlModus;
}

export function richtungZuVektor(r: RichtungAngabe): Vec3 {
  if (Array.isArray(r)) {
    const len = Math.hypot(r[0], r[1], r[2]) || 1;
    return [r[0] / len, r[1] / len, r[2] / len];
  }
  switch (r) {
    case "+x": return [1, 0, 0];
    case "-x": return [-1, 0, 0];
    case "+y": return [0, 1, 0];
    case "-y": return [0, -1, 0];
    case "+z": return [0, 0, 1];
    case "-z": return [0, 0, -1];
  }
}

function inBereich(p: Vec3, b: { min: Vec3; max: Vec3 }): boolean {
  const eps = 1e-4;
  return (
    p[0] >= b.min[0] - eps && p[0] <= b.max[0] + eps &&
    p[1] >= b.min[1] - eps && p[1] <= b.max[1] + eps &&
    p[2] >= b.min[2] - eps && p[2] <= b.max[2] + eps
  );
}

function passtSymmetrieSeite(x: number, seite: "+x" | "-x" | "mitte"): boolean {
  const eps = 1e-3;
  if (seite === "+x") return x > eps;
  if (seite === "-x") return x < -eps;
  return Math.abs(x) <= eps;
}

// Findet gegenüberliegende Kante in einem Quad (für Edge-Ring)
function gegenueberKanteInQuad(k: KontrollKaefig, topo: KaefigTopologie, fi: number, kantenIdx: number): number {
  const f = k.flaechen[fi]!;
  if (f.length !== 4) return -1;
  const fk = topo.flaecheKanten[fi]!;
  const pos = fk.indexOf(kantenIdx);
  if (pos < 0) return -1;
  return fk[(pos + 2) % 4]!;
}

// Kanten-Ring (parallele Kanten quer durch eine Quad-Schleife) – Grundlage für Loop-Cut!
export function kantenRing(k: KontrollKaefig, topo: KaefigTopologie, startKante: number): number[] {
  if (startKante < 0 || startKante >= topo.kanten.length) return [];
  const gesehen = new Set<number>([startKante]);
  const ergebnis: number[] = [startKante];

  const verfolgen = (startFlaeche: number) => {
    let curE = startKante;
    let curF = startFlaeche;
    while (curF >= 0) {
      const oppE = gegenueberKanteInQuad(k, topo, curF, curE);
      if (oppE < 0 || gesehen.has(oppE)) break;
      gesehen.add(oppE);
      ergebnis.push(oppE);
      const nf = topo.kanteFlaechen[oppE]!;
      if (nf.length !== 2) break;
      curF = nf[0] === curF ? nf[1]! : nf[0]!;
      curE = oppE;
    }
  };

  const adj = topo.kanteFlaechen[startKante]!;
  if (adj.length >= 1) verfolgen(adj[0]!);
  if (adj.length >= 2) verfolgen(adj[1]!);
  return ergebnis;
}

// Kanten-Schleife (fortlaufende Kanten über Valenz-4-Knoten)
export function kantenSchleife(_k: KontrollKaefig, topo: KaefigTopologie, startKante: number): number[] {
  if (startKante < 0 || startKante >= topo.kanten.length) return [];
  const gesehen = new Set<number>([startKante]);
  const ergebnis: number[] = [startKante];

  const naechsteAnKnoten = (eIdx: number, knoten: number): number => {
    const pk = topo.punktKanten[knoten]!;
    if (pk.length !== 4) return -1; // Schleife endet an Polen (Valenz ≠ 4)
    const eFlaechen = new Set(topo.kanteFlaechen[eIdx]!);
    // Gegenüberliegende Kante teilt KEINE Fläche mit eIdx
    for (const cand of pk) {
      if (cand === eIdx) continue;
      const cf = topo.kanteFlaechen[cand]!;
      if (cf.every((fi) => !eFlaechen.has(fi))) return cand;
    }
    return -1;
  };

  const [u0, v0] = topo.kanten[startKante]!;
  for (const startKnoten of [u0, v0]) {
    let curE = startKante;
    let curV = startKnoten;
    while (true) {
      const nextE = naechsteAnKnoten(curE, curV);
      if (nextE < 0 || gesehen.has(nextE)) break;
      gesehen.add(nextE);
      ergebnis.push(nextE);
      const [a, b] = topo.kanten[nextE]!;
      curV = a === curV ? b : a;
      curE = nextE;
    }
  }
  return ergebnis;
}

// Flächen-Schleife: alle Quads entlang des Rings einer Start-Kante (oder quer durch Start-Fläche)
export function flaechenSchleife(k: KontrollKaefig, topo: KaefigTopologie, startFlaeche: number): number[] {
  const f = k.flaechen[startFlaeche];
  if (!f || f.length !== 4) return startFlaeche >= 0 && startFlaeche < k.flaechen.length ? [startFlaeche] : [];
  const fk = topo.flaecheKanten[startFlaeche]!;
  const ring = kantenRing(k, topo, fk[0]!);
  const flaechen = new Set<number>([startFlaeche]);
  for (const ei of ring) {
    for (const fi of topo.kanteFlaechen[ei]!) flaechen.add(fi);
  }
  return [...flaechen].sort((a, b) => a - b);
}

export function kaefigAuswaehlen(
  kaefig: KontrollKaefig,
  filter: AuswahlFilter,
  bisherige?: FreiformAuswahl,
): FreiformAuswahl {
  const topo = topologieBauen(kaefig);
  const pos = kaefig.positionen;
  const art = filter.art;
  const modus: AuswahlModus = filter.modus ?? "ersetzen";

  let treffer = new Set<number>();
  const hatFilter =
    filter.indizes !== undefined ||
    filter.richtung !== undefined ||
    filter.bereich !== undefined ||
    filter.symmetrieSeite !== undefined ||
    filter.treffer !== undefined;

  if (filter.indizes !== undefined) {
    const maxN = art === "punkt" ? topo.punktAnzahl : art === "kante" ? topo.kanten.length : topo.flaechenAnzahl;
    for (const i of filter.indizes) {
      if (Number.isInteger(i) && i >= 0 && i < maxN) treffer.add(i);
    }
  } else if (filter.treffer !== undefined) {
    // Nächstgelegenes Element zum Trefferpunkt wählen
    const [tx, ty, tz] = filter.treffer;
    let bestIdx = -1;
    let bestD2 = Infinity;
    if (art === "punkt") {
      for (let i = 0; i < topo.punktAnzahl; i++) {
        const o = i * 3;
        const d2 = (pos[o]! - tx) ** 2 + (pos[o + 1]! - ty) ** 2 + (pos[o + 2]! - tz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    } else if (art === "kante") {
      for (let i = 0; i < topo.kanten.length; i++) {
        const [u, v] = topo.kanten[i]!;
        const mx = 0.5 * (pos[u * 3]! + pos[v * 3]!);
        const my = 0.5 * (pos[u * 3 + 1]! + pos[v * 3 + 1]!);
        const mz = 0.5 * (pos[u * 3 + 2]! + pos[v * 3 + 2]!);
        const d2 = (mx - tx) ** 2 + (my - ty) ** 2 + (mz - tz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    } else {
      for (let i = 0; i < topo.flaechenAnzahl; i++) {
        const [mx, my, mz] = flaechenMitte(pos, kaefig.flaechen[i]!);
        const d2 = (mx - tx) ** 2 + (my - ty) ** 2 + (mz - tz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) treffer.add(bestIdx);
  } else if (hatFilter) {
    // Kandidaten nach Richtung, Bereich und/oder Symmetrieseite filtern
    const dir = filter.richtung ? richtungZuVektor(filter.richtung) : null;
    const cosMin = Math.cos(((filter.normalenWinkel ?? 35) * Math.PI) / 180);

    if (art === "flaeche") {
      for (let fi = 0; fi < topo.flaechenAnzahl; fi++) {
        const f = kaefig.flaechen[fi]!;
        const mitte = flaechenMitte(pos, f);
        if (filter.bereich && !inBereich(mitte, filter.bereich)) continue;
        if (filter.symmetrieSeite && !passtSymmetrieSeite(mitte[0], filter.symmetrieSeite)) continue;
        if (dir) {
          const n = flaechenNormale(pos, f);
          if (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < cosMin) continue;
        }
        treffer.add(fi);
      }
    } else if (art === "kante") {
      for (let ei = 0; ei < topo.kanten.length; ei++) {
        const [u, v] = topo.kanten[ei]!;
        const mitte: Vec3 = [
          0.5 * (pos[u * 3]! + pos[v * 3]!),
          0.5 * (pos[u * 3 + 1]! + pos[v * 3 + 1]!),
          0.5 * (pos[u * 3 + 2]! + pos[v * 3 + 2]!),
        ];
        if (filter.bereich && !inBereich(mitte, filter.bereich)) continue;
        if (filter.symmetrieSeite && !passtSymmetrieSeite(mitte[0], filter.symmetrieSeite)) continue;
        if (dir) {
          // Mittlere Normale der anliegenden Flächen
          let nx = 0;
          let ny = 0;
          let nz = 0;
          for (const fi of topo.kanteFlaechen[ei]!) {
            const fn = flaechenNormale(pos, kaefig.flaechen[fi]!);
            nx += fn[0];
            ny += fn[1];
            nz += fn[2];
          }
          const len = Math.hypot(nx, ny, nz) || 1;
          if ((nx / len) * dir[0] + (ny / len) * dir[1] + (nz / len) * dir[2] < cosMin) continue;
        }
        treffer.add(ei);
      }
    } else {
      for (let vi = 0; vi < topo.punktAnzahl; vi++) {
        const p: Vec3 = [pos[vi * 3]!, pos[vi * 3 + 1]!, pos[vi * 3 + 2]!];
        if (filter.bereich && !inBereich(p, filter.bereich)) continue;
        if (filter.symmetrieSeite && !passtSymmetrieSeite(p[0], filter.symmetrieSeite)) continue;
        if (dir) {
          let nx = 0;
          let ny = 0;
          let nz = 0;
          for (const fi of topo.punktFlaechen[vi]!) {
            const fn = flaechenNormale(pos, kaefig.flaechen[fi]!);
            nx += fn[0];
            ny += fn[1];
            nz += fn[2];
          }
          const len = Math.hypot(nx, ny, nz) || 1;
          if ((nx / len) * dir[0] + (ny / len) * dir[1] + (nz / len) * dir[2] < cosMin) continue;
        }
        treffer.add(vi);
      }
    }
  } else if (bisherige && bisherige.art === art) {
    for (const i of bisherige.elemente) treffer.add(i);
  }

  // Optionale Schleifen-/Ring-Erweiterung
  if (filter.schleife && treffer.size > 0) {
    const erweitert = new Set<number>(treffer);
    if (art === "kante") {
      for (const ei of treffer) {
        const liste = filter.schleife === "loop" ? kantenSchleife(kaefig, topo, ei) : kantenRing(kaefig, topo, ei);
        for (const x of liste) erweitert.add(x);
      }
    } else if (art === "flaeche") {
      for (const fi of treffer) {
        for (const x of flaechenSchleife(kaefig, topo, fi)) erweitert.add(x);
      }
    }
    treffer = erweitert;
  }

  // Mit bestehender Auswahl kombinieren
  const gesamt = new Set<number>(modus === "ersetzen" || !bisherige || bisherige.art !== art ? [] : bisherige.elemente);
  if (modus === "abziehen") {
    for (const i of treffer) gesamt.delete(i);
  } else {
    for (const i of treffer) gesamt.add(i);
  }

  const elemente = [...gesamt].sort((a, b) => a - b);
  const kantenPaare = art === "kante" ? elemente.map((ei) => topo.kanten[ei]!).filter(Boolean) : undefined;
  return {
    art,
    elemente,
    ...(kantenPaare && { kantenPaare }),
  };
}
