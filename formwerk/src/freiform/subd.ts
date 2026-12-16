// Exakte Catmull-Clark Subdivision Surface (Stufe 0..4) mit DeRose-Semi-Sharp-Creases
// für Kanten- (0..1) und Punkt-Schärfe (0..1) sowie Normalenberechnung ab Schwellenwinkel.
// Eigenständige, lizenzreine TypeScript-Implementierung.

import type { NetzDaten } from "../szene/szene.ts";
import {
  kaefigKlonen,
  kaefigTriangulieren,
  kantenSchaerfeMap,
  punktSchaerfeMap,
  topologieBauen,
} from "./kaefig.ts";
import { kantenSchluessel, type KontrollKaefig, type SubdStufe } from "./typen.ts";

// Interne Schärfe-Repräsentation während mehrstufiger Unterteilung:
// - 0 = vollständig glatt
// - 0 < s < Infinity = semi-sharp (nimmt pro Stufe um 1 ab: s' = max(0, s - 1))
// - Infinity (eingegeben als crease >= 1.0) = unendlich scharfer gotischer Grat über alle Stufen
const UNENDLICH_SCHARF = 1e6;

function kantenSchaerfeZuStufen(wert: number, gesamtStufen: number): number {
  if (wert <= 0) return 0;
  if (wert >= 1 - 1e-6) return UNENDLICH_SCHARF;
  return wert * Math.max(1, gesamtStufen);
}

function stufenSchaerfeAbklingen(s: number): number {
  if (s >= UNENDLICH_SCHARF * 0.5) return UNENDLICH_SCHARF;
  return Math.max(0, s - 1);
}

// Ein einzelner exakter Catmull-Clark-Unterteilungsschritt auf einem allgemeinen Polygon-Käfig.
export function catmullClarkSchritt(
  kaefig: KontrollKaefig,
  kantenStufenMap: Map<string, number>,
  punktStufenMap: Map<number, number>,
): {
  kaefig: KontrollKaefig;
  kantenStufenMap: Map<string, number>;
  punktStufenMap: Map<number, number>;
} {
  const topo = topologieBauen(kaefig);
  const pos = kaefig.positionen;
  const vAnzahl = topo.punktAnzahl;
  const fAnzahl = topo.flaechenAnzahl;
  const eAnzahl = topo.kanten.length;

  // 1. Face-Points F_f: Mittelwert aller Eckpunkte je Fläche
  const facePunkte = new Float64Array(fAnzahl * 3);
  for (let fi = 0; fi < fAnzahl; fi++) {
    const f = kaefig.flaechen[fi]!;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    const m = f.length;
    for (let i = 0; i < m; i++) {
      const o = f[i]! * 3;
      fx += pos[o]!;
      fy += pos[o + 1]!;
      fz += pos[o + 2]!;
    }
    const fo = fi * 3;
    facePunkte[fo] = fx / m;
    facePunkte[fo + 1] = fy / m;
    facePunkte[fo + 2] = fz / m;
  }

  // 2. Edge-Points E_e mit DeRose Semi-Sharp Crease Gewichtung
  const edgePunkte = new Float64Array(eAnzahl * 3);
  const kanteAktuelleSchaerfe = new Float64Array(eAnzahl);
  for (let ei = 0; ei < eAnzahl; ei++) {
    const [u, v] = topo.kanten[ei]!;
    const uo = u * 3;
    const vo = v * 3;
    const mx = 0.5 * (pos[uo]! + pos[vo]!);
    const my = 0.5 * (pos[uo + 1]! + pos[vo + 1]!);
    const mz = 0.5 * (pos[uo + 2]! + pos[vo + 2]!);

    const anliegend = topo.kanteFlaechen[ei]!;
    const s = kantenStufenMap.get(kantenSchluessel(u, v)) ?? 0;
    kanteAktuelleSchaerfe[ei] = s;

    const eo = ei * 3;
    if (anliegend.length !== 2 || s >= 1) {
      // Randkante oder scharfe Kante (c >= 1): exakter Kanten-Mittelpunkt
      edgePunkte[eo] = mx;
      edgePunkte[eo + 1] = my;
      edgePunkte[eo + 2] = mz;
    } else {
      const f0 = anliegend[0]! * 3;
      const f1 = anliegend[1]! * 3;
      const gx = 0.25 * (pos[uo]! + pos[vo]! + facePunkte[f0]! + facePunkte[f1]!);
      const gy = 0.25 * (pos[uo + 1]! + pos[vo + 1]! + facePunkte[f0 + 1]! + facePunkte[f1 + 1]!);
      const gz = 0.25 * (pos[uo + 2]! + pos[vo + 2]! + facePunkte[f0 + 2]! + facePunkte[f1 + 2]!);
      if (s > 0) {
        // Semi-Sharp Blend (0 < s < 1)
        const w = Math.min(1, s);
        edgePunkte[eo] = (1 - w) * gx + w * mx;
        edgePunkte[eo + 1] = (1 - w) * gy + w * my;
        edgePunkte[eo + 2] = (1 - w) * gz + w * mz;
      } else {
        edgePunkte[eo] = gx;
        edgePunkte[eo + 1] = gy;
        edgePunkte[eo + 2] = gz;
      }
    }
  }

  // 3. Aktualisierte Vertex-Points V'_v nach Catmull-Clark + DeRose Crease/Corner-Regeln
  const neuPos: number[] = new Array((vAnzahl + fAnzahl + eAnzahl) * 3);
  for (let vi = 0; vi < vAnzahl; vi++) {
    const vo = vi * 3;
    const vx = pos[vo]!;
    const vy = pos[vo + 1]!;
    const vz = pos[vo + 2]!;
    const pFlaechen = topo.punktFlaechen[vi]!;
    const pKanten = topo.punktKanten[vi]!;
    const pSchaerfe = punktStufenMap.get(vi) ?? 0;

    if (pFlaechen.length === 0 || pKanten.length === 0) {
      neuPos[vo] = vx;
      neuPos[vo + 1] = vy;
      neuPos[vo + 2] = vz;
      continue;
    }

    // Sammle Randkanten und scharfe Kanten am Punkt
    const randNachbarn: number[] = [];
    const scharfeKanten: { nachbar: number; schaerfe: number }[] = [];
    for (const ei of pKanten) {
      const [a, b] = topo.kanten[ei]!;
      const nb = a === vi ? b : a;
      if (topo.kanteFlaechen[ei]!.length === 1) {
        randNachbarn.push(nb);
      } else {
        const s = kanteAktuelleSchaerfe[ei]!;
        if (s > 0) scharfeKanten.push({ nachbar: nb, schaerfe: s });
      }
    }

    // Fall A: Randpunkt
    if (randNachbarn.length > 0) {
      if (randNachbarn.length === 2 && pSchaerfe < 1) {
        const a = randNachbarn[0]! * 3;
        const b = randNachbarn[1]! * 3;
        const cx = 0.125 * (pos[a]! + pos[b]!) + 0.75 * vx;
        const cy = 0.125 * (pos[a + 1]! + pos[b + 1]!) + 0.75 * vy;
        const cz = 0.125 * (pos[a + 2]! + pos[b + 2]!) + 0.75 * vz;
        const w = Math.min(1, pSchaerfe);
        neuPos[vo] = (1 - w) * cx + w * vx;
        neuPos[vo + 1] = (1 - w) * cy + w * vy;
        neuPos[vo + 2] = (1 - w) * cz + w * vz;
      } else {
        neuPos[vo] = vx;
        neuPos[vo + 1] = vy;
        neuPos[vo + 2] = vz;
      }
      continue;
    }

    // Glatte Catmull-Clark-Position V_glatt = (F_avg + 2 * R_avg + (n - 3) * V) / n
    const n = pKanten.length;
    const nf = pFlaechen.length;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    for (const fi of pFlaechen) {
      const fo = fi * 3;
      fx += facePunkte[fo]!;
      fy += facePunkte[fo + 1]!;
      fz += facePunkte[fo + 2]!;
    }
    fx /= nf;
    fy /= nf;
    fz /= nf;

    let rx = 0;
    let ry = 0;
    let rz = 0;
    for (const ei of pKanten) {
      const [a, b] = topo.kanten[ei]!;
      const ao = a * 3;
      const bo = b * 3;
      rx += 0.5 * (pos[ao]! + pos[bo]!);
      ry += 0.5 * (pos[ao + 1]! + pos[bo + 1]!);
      rz += 0.5 * (pos[ao + 2]! + pos[bo + 2]!);
    }
    rx /= n;
    ry /= n;
    rz /= n;

    const gx = (fx + 2 * rx + (n - 3) * vx) / n;
    const gy = (fy + 2 * ry + (n - 3) * vy) / n;
    const gz = (fz + 2 * rz + (n - 3) * vz) / n;

    // DeRose-Regel für innere Punkte mit scharfen Kanten / Punktschärfe
    const k = scharfeKanten.length;
    if (pSchaerfe >= 1) {
      neuPos[vo] = vx;
      neuPos[vo + 1] = vy;
      neuPos[vo + 2] = vz;
    } else if (k >= 3) {
      // Ecke aus 3+ scharfen Kanten: Blend Richtung V_ecke mit durchschnittlicher Schärfe
      let sum = 0;
      for (const sk of scharfeKanten) sum += Math.min(1, sk.schaerfe);
      const w = Math.min(1, Math.max(sum / k, pSchaerfe));
      neuPos[vo] = (1 - w) * gx + w * vx;
      neuPos[vo + 1] = (1 - w) * gy + w * vy;
      neuPos[vo + 2] = (1 - w) * gz + w * vz;
    } else if (k === 2) {
      // Grat-Punkt (genau 2 scharfe Kanten): Crease-Regel 1/8 * (A + B) + 6/8 * V
      const a = scharfeKanten[0]!.nachbar * 3;
      const b = scharfeKanten[1]!.nachbar * 3;
      const cx = 0.125 * (pos[a]! + pos[b]!) + 0.75 * vx;
      const cy = 0.125 * (pos[a + 1]! + pos[b + 1]!) + 0.75 * vy;
      const cz = 0.125 * (pos[a + 2]! + pos[b + 2]!) + 0.75 * vz;
      const wCrease = Math.min(1, 0.5 * (Math.min(1, scharfeKanten[0]!.schaerfe) + Math.min(1, scharfeKanten[1]!.schaerfe)));
      let bx = (1 - wCrease) * gx + wCrease * cx;
      let by = (1 - wCrease) * gy + wCrease * cy;
      let bz = (1 - wCrease) * gz + wCrease * cz;
      if (pSchaerfe > 0) {
        const wp = Math.min(1, pSchaerfe);
        bx = (1 - wp) * bx + wp * vx;
        by = (1 - wp) * by + wp * vy;
        bz = (1 - wp) * bz + wp * vz;
      }
      neuPos[vo] = bx;
      neuPos[vo + 1] = by;
      neuPos[vo + 2] = bz;
    } else if (pSchaerfe > 0) {
      const wp = Math.min(1, pSchaerfe);
      neuPos[vo] = (1 - wp) * gx + wp * vx;
      neuPos[vo + 1] = (1 - wp) * gy + wp * vy;
      neuPos[vo + 2] = (1 - wp) * gz + wp * vz;
    } else {
      neuPos[vo] = gx;
      neuPos[vo + 1] = gy;
      neuPos[vo + 2] = gz;
    }
  }

  // Face-Points ab Index vAnzahl, Edge-Points ab Index vAnzahl + fAnzahl anhängen
  for (let fi = 0; fi < fAnzahl; fi++) {
    const src = fi * 3;
    const dst = (vAnzahl + fi) * 3;
    neuPos[dst] = facePunkte[src]!;
    neuPos[dst + 1] = facePunkte[src + 1]!;
    neuPos[dst + 2] = facePunkte[src + 2]!;
  }
  for (let ei = 0; ei < eAnzahl; ei++) {
    const src = ei * 3;
    const dst = (vAnzahl + fAnzahl + ei) * 3;
    neuPos[dst] = edgePunkte[src]!;
    neuPos[dst + 1] = edgePunkte[src + 1]!;
    neuPos[dst + 2] = edgePunkte[src + 2]!;
  }

  // 4. Neue Quads: Jedes m-Eck zerfällt in m wohlgeordnete Quads [V_i, E_{i,i+1}, F_f, E_{i-1,i}]
  const neuFlaechen: number[][] = [];
  for (let fi = 0; fi < fAnzahl; fi++) {
    const f = kaefig.flaechen[fi]!;
    const fk = topo.flaecheKanten[fi]!;
    const m = f.length;
    const faceIdx = vAnzahl + fi;
    for (let i = 0; i < m; i++) {
      const vi = f[i]!;
      const eNach = vAnzahl + fAnzahl + fk[i]!;
      const eVor = vAnzahl + fAnzahl + fk[(i - 1 + m) % m]!;
      neuFlaechen.push([vi, eNach, faceIdx, eVor]);
    }
  }

  // 5. Schärfe an Kind-Kanten & Punkte vererben (abklingend um 1 pro Stufe, außer ∞)
  const neuKantenStufen = new Map<string, number>();
  const neuKantenSchaerfe: [number, number, number][] = [];
  for (let ei = 0; ei < eAnzahl; ei++) {
    const sNeu = stufenSchaerfeAbklingen(kanteAktuelleSchaerfe[ei]!);
    if (sNeu <= 0) continue;
    const [u, v] = topo.kanten[ei]!;
    const eIdx = vAnzahl + fAnzahl + ei;
    const k1 = kantenSchluessel(u, eIdx);
    const k2 = kantenSchluessel(v, eIdx);
    neuKantenStufen.set(k1, sNeu);
    neuKantenStufen.set(k2, sNeu);
    const normWert = sNeu >= UNENDLICH_SCHARF * 0.5 ? 1 : Math.min(1, sNeu);
    neuKantenSchaerfe.push([Math.min(u, eIdx), Math.max(u, eIdx), normWert]);
    neuKantenSchaerfe.push([Math.min(v, eIdx), Math.max(v, eIdx), normWert]);
  }

  const neuPunktStufen = new Map<number, number>();
  const neuPunktSchaerfe: [number, number][] = [];
  for (const [vi, s] of punktStufenMap) {
    const sNeu = stufenSchaerfeAbklingen(s);
    if (sNeu <= 0) continue;
    neuPunktStufen.set(vi, sNeu);
    neuPunktSchaerfe.push([vi, sNeu >= UNENDLICH_SCHARF * 0.5 ? 1 : Math.min(1, sNeu)]);
  }

  return {
    kaefig: {
      positionen: neuPos,
      flaechen: neuFlaechen,
      kantenSchaerfe: neuKantenSchaerfe,
      punktSchaerfe: neuPunktSchaerfe,
    },
    kantenStufenMap: neuKantenStufen,
    punktStufenMap: neuPunktStufen,
  };
}

// Führt `stufe` (0..4) Catmull-Clark-Unterteilungsschritte aus und gibt den verfeinerten Quad-Käfig zurück.
export function catmullClarkUnterteilen(kaefig: KontrollKaefig, stufe: SubdStufe): KontrollKaefig {
  if (stufe <= 0) return kaefigKlonen(kaefig);
  let aktuell = kaefigKlonen(kaefig);
  const kMap = new Map<string, number>();
  for (const [k, w] of kantenSchaerfeMap(aktuell)) {
    const s = kantenSchaerfeZuStufen(w, stufe);
    if (s > 0) kMap.set(k, s);
  }
  const pMap = new Map<number, number>();
  for (const [v, w] of punktSchaerfeMap(aktuell)) {
    const s = kantenSchaerfeZuStufen(w, stufe);
    if (s > 0) pMap.set(v, s);
  }
  let kStufen = kMap;
  let pStufen = pMap;
  for (let i = 0; i < stufe; i++) {
    const r = catmullClarkSchritt(aktuell, kStufen, pStufen);
    aktuell = r.kaefig;
    kStufen = r.kantenStufenMap;
    pStufen = r.punktStufenMap;
  }
  return aktuell;
}

// Unterteilt einen Kontrollkäfig bis zur gewünschten SubD-Stufe (0..4) und trianguliert ihn zu einem
// wasserdichten Dreiecksnetz für Szene, 3D-Ansicht und .3mf-Slicer-Export.
export function kaefigZuSubdNetz(kaefig: KontrollKaefig, stufe: SubdStufe): NetzDaten {
  const fein = stufe > 0 ? catmullClarkUnterteilen(kaefig, stufe) : kaefig;
  return kaefigTriangulieren(fein);
}

// Berechnet glatte/scharfe Normalen pro Dreiecks-Ecke mit Schwellenwinkel (Grad).
// Flächen, deren Normalenwinkel > schwellenWinkelGrad ist, bleiben scharf (z. B. gotische Grate).
export function berechneFreiformNormalen(
  netz: NetzDaten,
  schwellenWinkelGrad = 45,
): { positionen: Float32Array; normalen: Float32Array } {
  const pos = netz.positionen;
  const idx = netz.indizes;
  const fCount = Math.floor(idx.length / 3);
  const cosSchwelle = Math.cos((Math.max(0, Math.min(180, schwellenWinkelGrad)) * Math.PI) / 180);

  // Flächennormalen + Punkt -> Dreiecke
  const fNorm = new Float32Array(fCount * 3);
  const vCount = Math.floor(pos.length / 3);
  const vTris: number[][] = Array.from({ length: vCount }, () => []);

  for (let t = 0; t < fCount; t++) {
    const b = t * 3;
    const ia = idx[b]!;
    const ib = idx[b + 1]!;
    const ic = idx[b + 2]!;
    vTris[ia]!.push(t);
    vTris[ib]!.push(t);
    vTris[ic]!.push(t);
    const abx = pos[ib * 3]! - pos[ia * 3]!;
    const aby = pos[ib * 3 + 1]! - pos[ia * 3 + 1]!;
    const abz = pos[ib * 3 + 2]! - pos[ia * 3 + 2]!;
    const acx = pos[ic * 3]! - pos[ia * 3]!;
    const acy = pos[ic * 3 + 1]! - pos[ia * 3 + 1]!;
    const acz = pos[ic * 3 + 2]! - pos[ia * 3 + 2]!;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    fNorm[b] = nx / len;
    fNorm[b + 1] = ny / len;
    fNorm[b + 2] = nz / len;
  }

  const outPos = new Float32Array(fCount * 9);
  const outNorm = new Float32Array(fCount * 9);

  for (let t = 0; t < fCount; t++) {
    const b = t * 3;
    const tnx = fNorm[b]!;
    const tny = fNorm[b + 1]!;
    const tnz = fNorm[b + 2]!;
    for (let k = 0; k < 3; k++) {
      const vi = idx[b + k]!;
      const dst = (b + k) * 3;
      outPos[dst] = pos[vi * 3]!;
      outPos[dst + 1] = pos[vi * 3 + 1]!;
      outPos[dst + 2] = pos[vi * 3 + 2]!;

      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const nt of vTris[vi]!) {
        const nb = nt * 3;
        const nnx = fNorm[nb]!;
        const nny = fNorm[nb + 1]!;
        const nnz = fNorm[nb + 2]!;
        if (tnx * nnx + tny * nny + tnz * nnz >= cosSchwelle) {
          sx += nnx;
          sy += nny;
          sz += nnz;
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-12) {
        outNorm[dst] = sx / len;
        outNorm[dst + 1] = sy / len;
        outNorm[dst + 2] = sz / len;
      } else {
        outNorm[dst] = tnx;
        outNorm[dst + 1] = tny;
        outNorm[dst + 2] = tnz;
      }
    }
  }

  return { positionen: outPos, normalen: outNorm };
}
