// Elastisches 3D-Verformungsgitter (Bernstein-FFD nach Sederberg & Parry) für beliebige dichte Netze (STL/OBJ/FBX/CAD).
// Hält feine Details (Runen, Schädel, Nieten, scharfe Kanten) 100 % gestochen scharf, während ganze Formen
// geschmeidig gezogen, geweitet, verjüngt oder an Körperkonturen angepasst werden.

import type { Vec3 } from "../kern2/protokoll.ts";
import {
  falloffGewicht,
  type FalloffKurve,
  STANDARD_SYMMETRIE,
  type SymmetrieAchsen,
  type VerformungsGitter,
} from "./typen.ts";

export type GitterFilter = "+x" | "-x" | "+y" | "-y" | "+z" | "-z" | "mitteX" | "mitteY" | "mitteZ";

// Binomialkoeffizienten für Grad d = 1..5 (Auflösung n = 2..6)
const BINOM: readonly (readonly number[])[] = [
  [1],
  [1, 1],
  [1, 2, 1],
  [1, 3, 3, 1],
  [1, 4, 6, 4, 1],
  [1, 5, 10, 10, 5, 1],
];

function bernsteinWerte(n: number, t: number, aus: Float64Array): void {
  const d = n - 1;
  const bin = BINOM[d]!;
  const u = 1 - t;
  // Potenzen iterativ für maximale Geschwindigkeit
  for (let i = 0; i <= d; i++) {
    aus[i] = bin[i]! * Math.pow(t, i) * Math.pow(u, d - i);
  }
}

function bernsteinAbleitung(n: number, t: number, aus: Float64Array): void {
  const d = n - 1;
  if (d <= 0) {
    aus[0] = 0;
    return;
  }
  const bin = BINOM[d - 1]!;
  const u = 1 - t;
  for (let i = 0; i <= d; i++) {
    const links = i > 0 ? bin[i - 1]! * Math.pow(t, i - 1) * Math.pow(u, d - i) : 0;
    const rechts = i < d ? bin[i]! * Math.pow(t, i) * Math.pow(u, d - 1 - i) : 0;
    aus[i] = d * (links - rechts);
  }
}

export function gitterIndex(aufloesung: readonly [number, number, number], ix: number, iy: number, iz: number): number {
  return (iz * aufloesung[1] + iy) * aufloesung[0] + ix;
}

export function gitterKoordinaten(aufloesung: readonly [number, number, number], idx: number): [number, number, number] {
  const [nx, ny] = aufloesung;
  const ix = idx % nx;
  const rem = Math.floor(idx / nx);
  const iy = rem % ny;
  const iz = Math.floor(rem / ny);
  return [ix, iy, iz];
}

export function gitterRuhePunkte(
  aufloesung: readonly [number, number, number],
  bereich: { min: Vec3; max: Vec3 },
): number[] {
  const [nx, ny, nz] = aufloesung;
  const sx = bereich.max[0] - bereich.min[0];
  const sy = bereich.max[1] - bereich.min[1];
  const sz = bereich.max[2] - bereich.min[2];
  const punkte = new Array<number>(nx * ny * nz * 3);
  let p = 0;
  for (let iz = 0; iz < nz; iz++) {
    const wz = nz > 1 ? iz / (nz - 1) : 0.5;
    const z = bereich.min[2] + wz * sz;
    for (let iy = 0; iy < ny; iy++) {
      const wy = ny > 1 ? iy / (ny - 1) : 0.5;
      const y = bereich.min[1] + wy * sy;
      for (let ix = 0; ix < nx; ix++) {
        const wx = nx > 1 ? ix / (nx - 1) : 0.5;
        punkte[p++] = bereich.min[0] + wx * sx;
        punkte[p++] = y;
        punkte[p++] = z;
      }
    }
  }
  return punkte;
}

export function istRuheGitter(gitter: VerformungsGitter, tol = 1e-5): boolean {
  const ruhe = gitterRuhePunkte(gitter.aufloesung, gitter.bereich);
  if (ruhe.length !== gitter.punkte.length) return false;
  for (let i = 0; i < ruhe.length; i++) {
    if (Math.abs(ruhe[i]! - gitter.punkte[i]!) > tol) return false;
  }
  return true;
}

export function gitterKlonen(g: VerformungsGitter): VerformungsGitter {
  const klon: VerformungsGitter = {
    aufloesung: [g.aufloesung[0], g.aufloesung[1], g.aufloesung[2]],
    bereich: {
      min: [g.bereich.min[0], g.bereich.min[1], g.bereich.min[2]],
      max: [g.bereich.max[0], g.bereich.max[1], g.bereich.max[2]],
    },
    punkte: g.punkte.slice(),
    ...(g.auswahl && { auswahl: g.auswahl.slice() }),
  };
  const b = basisWeak.get(g);
  if (b) basisWeak.set(klon, b);
  return klon;
}

export function gitterAnlegen(
  positionen: ArrayLike<number>,
  aufloesung: [number, number, number] = [3, 3, 3],
  bereich?: { min: Vec3; max: Vec3 },
): VerformungsGitter {
  const nx = Math.max(2, Math.min(6, Math.round(aufloesung[0])));
  const ny = Math.max(2, Math.min(6, Math.round(aufloesung[1])));
  const nz = Math.max(2, Math.min(6, Math.round(aufloesung[2])));
  const res: [number, number, number] = [nx, ny, nz];

  let box: { min: Vec3; max: Vec3 };
  if (bereich) {
    box = {
      min: [Math.min(bereich.min[0], bereich.max[0]), Math.min(bereich.min[1], bereich.max[1]), Math.min(bereich.min[2], bereich.max[2])],
      max: [Math.max(bereich.min[0], bereich.max[0]), Math.max(bereich.min[1], bereich.max[1]), Math.max(bereich.min[2], bereich.max[2])],
    };
  } else {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < positionen.length; i += 3) {
      const x = positionen[i]!;
      const y = positionen[i + 1]!;
      const z = positionen[i + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    if (!Number.isFinite(minX)) {
      minX = minY = minZ = -20;
      maxX = maxY = maxZ = 20;
    }
    const px = Math.max(1, (maxX - minX) * 0.02);
    const py = Math.max(1, (maxY - minY) * 0.02);
    const pz = Math.max(1, (maxZ - minZ) * 0.02);
    box = {
      min: [minX - px, minY - py, minZ - pz],
      max: [maxX + px, maxY + py, maxZ + pz],
    };
  }

  // Mindestausdehnung pro Achse sicherstellen (gegen Division durch 0 bei flachen Teilen)
  for (let a = 0; a < 3; a++) {
    if (box.max[a]! - box.min[a]! < 2) {
      const m = 0.5 * (box.min[a]! + box.max[a]!);
      box.min[a] = m - 1;
      box.max[a] = m + 1;
    }
  }

  return {
    aufloesung: res,
    bereich: box,
    punkte: gitterRuhePunkte(res, box),
  };
}

// Alle Kantenpaare [u, v] für die 3D-Gitteranzeige
export function gitterKanten(aufloesung: readonly [number, number, number]): [number, number][] {
  const [nx, ny, nz] = aufloesung;
  const kanten: [number, number][] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const u = gitterIndex(aufloesung, ix, iy, iz);
        if (ix + 1 < nx) kanten.push([u, gitterIndex(aufloesung, ix + 1, iy, iz)]);
        if (iy + 1 < ny) kanten.push([u, gitterIndex(aufloesung, ix, iy + 1, iz)]);
        if (iz + 1 < nz) kanten.push([u, gitterIndex(aufloesung, ix, iy, iz + 1)]);
      }
    }
  }
  return kanten;
}

// Wertet einen einzelnen Punkt (u, v, w) im Bernstein-Gitter aus
function punktAuswerten(
  punkte: readonly number[],
  nx: number,
  ny: number,
  nz: number,
  bx: Float64Array,
  by: Float64Array,
  bz: Float64Array,
): [number, number, number] {
  let ox = 0;
  let oy = 0;
  let oz = 0;
  for (let iz = 0; iz < nz; iz++) {
    const wz = bz[iz]!;
    if (wz === 0) continue;
    const zOff = iz * ny;
    for (let iy = 0; iy < ny; iy++) {
      const wyz = wz * by[iy]!;
      if (wyz === 0) continue;
      const yzOff = (zOff + iy) * nx;
      for (let ix = 0; ix < nx; ix++) {
        const w = wyz * bx[ix]!;
        const idx = (yzOff + ix) * 3;
        ox += w * punkte[idx]!;
        oy += w * punkte[idx + 1]!;
        oz += w * punkte[idx + 2]!;
      }
    }
  }
  return [ox, oy, oz];
}

// Wertet das 3D-Verformungsgitter auf alle Eckpunkte eines Basis-Netzes aus (60 FPS bei 50k+ Punkten).
export function gitterAuswerten(
  basisPositionen: Float32Array,
  gitter: VerformungsGitter,
  ziel?: Float32Array,
): Float32Array {
  const out = ziel && ziel.length === basisPositionen.length ? ziel : new Float32Array(basisPositionen.length);
  const [nx, ny, nz] = gitter.aufloesung;
  const { min, max } = gitter.bereich;
  const invX = 1 / Math.max(1e-9, max[0] - min[0]);
  const invY = 1 / Math.max(1e-9, max[1] - min[1]);
  const invZ = 1 / Math.max(1e-9, max[2] - min[2]);
  const spanX = max[0] - min[0];
  const spanY = max[1] - min[1];
  const spanZ = max[2] - min[2];
  const randWeich = Math.max(5, Math.hypot(spanX, spanY, spanZ) * 0.15);

  const punkte = gitter.punkte;
  const bx = new Float64Array(nx);
  const by = new Float64Array(ny);
  const bz = new Float64Array(nz);
  const n = Math.floor(basisPositionen.length / 3);

  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const x = basisPositionen[o]!;
    const y = basisPositionen[o + 1]!;
    const z = basisPositionen[o + 2]!;
    const uRoh = (x - min[0]) * invX;
    const vRoh = (y - min[1]) * invY;
    const wRoh = (z - min[2]) * invZ;

    if (uRoh >= 0 && uRoh <= 1 && vRoh >= 0 && vRoh <= 1 && wRoh >= 0 && wRoh <= 1) {
      bernsteinWerte(nx, uRoh, bx);
      bernsteinWerte(ny, vRoh, by);
      bernsteinWerte(nz, wRoh, bz);
      const [px, py, pz] = punktAuswerten(punkte, nx, ny, nz, bx, by, bz);
      out[o] = px;
      out[o + 1] = py;
      out[o + 2] = pz;
    } else {
      // Punkt außerhalb eines lokalen Teilbereichs: weicher Übergang ohne Netz-Risse
      const uc = Math.max(0, Math.min(1, uRoh));
      const vc = Math.max(0, Math.min(1, vRoh));
      const wc = Math.max(0, Math.min(1, wRoh));
      const rx = min[0] + uc * spanX;
      const ry = min[1] + vc * spanY;
      const rz = min[2] + wc * spanZ;
      const aussen = Math.hypot(x - rx, y - ry, z - rz);
      const faktor = falloffGewicht(aussen, randWeich, "glatt");
      if (faktor <= 0) {
        out[o] = x;
        out[o + 1] = y;
        out[o + 2] = z;
      } else {
        bernsteinWerte(nx, uc, bx);
        bernsteinWerte(ny, vc, by);
        bernsteinWerte(nz, wc, bz);
        const [px, py, pz] = punktAuswerten(punkte, nx, ny, nz, bx, by, bz);
        out[o] = x + (px - rx) * faktor;
        out[o + 1] = y + (py - ry) * faktor;
        out[o + 2] = z + (pz - rz) * faktor;
      }
    }
  }
  return out;
}

// Rekonstruiert Ruhe-Positionen aus einem bereits verformten Netz + Gitter per gedämpftem 3×3-Newton-Verfahren
// (z. B. nach dem Neuladen eines gespeicherten .3mf-Projekts, ohne große Basis-Arrays in JSON speichern zu müssen).
export function gitterBasisRekonstruieren(
  aktuellePositionen: Float32Array,
  gitter: VerformungsGitter,
): Float32Array {
  if (istRuheGitter(gitter)) return new Float32Array(aktuellePositionen);
  const [nx, ny, nz] = gitter.aufloesung;
  const { min, max } = gitter.bereich;
  const spanX = max[0] - min[0];
  const spanY = max[1] - min[1];
  const spanZ = max[2] - min[2];
  const invX = 1 / Math.max(1e-9, spanX);
  const invY = 1 / Math.max(1e-9, spanY);
  const invZ = 1 / Math.max(1e-9, spanZ);
  const randWeich = Math.max(5, Math.hypot(spanX, spanY, spanZ) * 0.15);
  const punkte = gitter.punkte;

  const bx = new Float64Array(nx);
  const by = new Float64Array(ny);
  const bz = new Float64Array(nz);
  const dbx = new Float64Array(nx);
  const dby = new Float64Array(ny);
  const dbz = new Float64Array(nz);

  const n = Math.floor(aktuellePositionen.length / 3);
  const basis = new Float32Array(aktuellePositionen.length);

  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const tx = aktuellePositionen[o]!;
    const ty = aktuellePositionen[o + 1]!;
    const tz = aktuellePositionen[o + 2]!;
    let u = Math.max(0, Math.min(1, (tx - min[0]) * invX));
    let v = Math.max(0, Math.min(1, (ty - min[1]) * invY));
    let w = Math.max(0, Math.min(1, (tz - min[2]) * invZ));

    let fx = tx, fy = ty, fz = tz;
    for (let it = 0; it < 6; it++) {
      bernsteinWerte(nx, u, bx);
      bernsteinWerte(ny, v, by);
      bernsteinWerte(nz, w, bz);
      [fx, fy, fz] = punktAuswerten(punkte, nx, ny, nz, bx, by, bz);
      const ex = fx - tx;
      const ey = fy - ty;
      const ez = fz - tz;
      if (ex * ex + ey * ey + ez * ez < 1e-10) break;

      bernsteinAbleitung(nx, u, dbx);
      bernsteinAbleitung(ny, v, dby);
      bernsteinAbleitung(nz, w, dbz);
      const [j00, j10, j20] = punktAuswerten(punkte, nx, ny, nz, dbx, by, bz);
      const [j01, j11, j21] = punktAuswerten(punkte, nx, ny, nz, bx, dby, bz);
      const [j02, j12, j22] = punktAuswerten(punkte, nx, ny, nz, bx, by, dbz);

      // 3×3-Determinante + Cramersche Regel
      const det =
        j00 * (j11 * j22 - j12 * j21) -
        j01 * (j10 * j22 - j12 * j20) +
        j02 * (j10 * j21 - j11 * j20);
      if (Math.abs(det) < 1e-9) break;
      const invDet = 1 / det;
      const du = (ex * (j11 * j22 - j12 * j21) - j01 * (ey * j22 - j12 * ez) + j02 * (ey * j21 - j11 * ez)) * invDet;
      const dv = (j00 * (ey * j22 - j12 * ez) - ex * (j10 * j22 - j12 * j20) + j02 * (j10 * ez - ey * j20)) * invDet;
      const dw = (j00 * (j11 * ez - ey * j21) - j01 * (j10 * ez - ey * j20) + ex * (j10 * j21 - j11 * j20)) * invDet;

      u = Math.max(0, Math.min(1, u - du * 0.85));
      v = Math.max(0, Math.min(1, v - dv * 0.85));
      w = Math.max(0, Math.min(1, w - dw * 0.85));
    }

    bernsteinWerte(nx, u, bx);
    bernsteinWerte(ny, v, by);
    bernsteinWerte(nz, w, bz);
    [fx, fy, fz] = punktAuswerten(punkte, nx, ny, nz, bx, by, bz);
    const err2 = (tx - fx) * (tx - fx) + (ty - fy) * (ty - fy) + (tz - fz) * (tz - fz);
    if (err2 < 1e-4) {
      basis[o] = min[0] + u * spanX;
      basis[o + 1] = min[1] + v * spanY;
      basis[o + 2] = min[2] + w * spanZ;
    } else {
      // Punkt außerhalb eines lokalen Teilbereichs: exakt dieselbe äußere Übergangsfunktion invertieren (Fixpunkt)
      let x = tx, y = ty, z = tz;
      for (let it = 0; it < 6; it++) {
        const uc = Math.max(0, Math.min(1, (x - min[0]) * invX));
        const vc = Math.max(0, Math.min(1, (y - min[1]) * invY));
        const wc = Math.max(0, Math.min(1, (z - min[2]) * invZ));
        const rx = min[0] + uc * spanX;
        const ry = min[1] + vc * spanY;
        const rz = min[2] + wc * spanZ;
        const aussen = Math.hypot(x - rx, y - ry, z - rz);
        const faktor = falloffGewicht(aussen, randWeich, "glatt");
        if (faktor <= 0) {
          x = tx; y = ty; z = tz;
          break;
        }
        bernsteinWerte(nx, uc, bx);
        bernsteinWerte(ny, vc, by);
        bernsteinWerte(nz, wc, bz);
        const [px, py, pz] = punktAuswerten(punkte, nx, ny, nz, bx, by, bz);
        const nxP = tx - (px - rx) * faktor;
        const nyP = ty - (py - ry) * faktor;
        const nzP = tz - (pz - rz) * faktor;
        if ((nxP - x) * (nxP - x) + (nyP - y) * (nyP - y) + (nzP - z) * (nzP - z) < 1e-10) {
          x = nxP; y = nyP; z = nzP;
          break;
        }
        x = nxP; y = nyP; z = nzP;
      }
      basis[o] = x;
      basis[o + 1] = y;
      basis[o + 2] = z;
    }
  }
  return basis;
}

// Instanz-gebundener Ruhebasis-Speicher (überlebt Undo/Redo & Auflösungswechsel kollisionsfrei) + Fallback-Cache
const basisWeak = new WeakMap<VerformungsGitter, Float32Array>();
const basisSpeicher = new Map<string, Float32Array>();

function basisSchluessel(objektId: string, punktLaenge: number, gitter: VerformungsGitter): string {
  const b = gitter.bereich;
  return `${objektId}|${punktLaenge}|${gitter.aufloesung.join("x")}|${b.min.map((x) => x.toFixed(3)).join(",")}|${b.max.map((x) => x.toFixed(3)).join(",")}`;
}

export function gitterBasisSetzen(objektId: string, basisPositionen: Float32Array, gitter: VerformungsGitter): void {
  const kopie = new Float32Array(basisPositionen);
  basisWeak.set(gitter, kopie);
  const key = basisSchluessel(objektId, basisPositionen.length, gitter);
  if (!basisSpeicher.has(key)) {
    basisSpeicher.set(key, kopie);
    if (basisSpeicher.size > 48) {
      const erster = basisSpeicher.keys().next().value;
      if (erster) basisSpeicher.delete(erster);
    }
  }
}

export function gitterBasisHolen(
  objektId: string,
  aktuellePositionen: Float32Array,
  gitter: VerformungsGitter,
): Float32Array {
  const ausWeak = basisWeak.get(gitter);
  if (ausWeak && ausWeak.length === aktuellePositionen.length) return ausWeak;
  const key = basisSchluessel(objektId, aktuellePositionen.length, gitter);
  const da = basisSpeicher.get(key);
  if (da && da.length === aktuellePositionen.length) {
    basisWeak.set(gitter, da);
    return da;
  }
  const neu = gitterBasisRekonstruieren(aktuellePositionen, gitter);
  basisWeak.set(gitter, neu);
  if (!basisSpeicher.has(key)) basisSpeicher.set(key, neu);
  return neu;
}

export function gitterBasisLeeren(objektId?: string): void {
  if (!objektId) {
    basisSpeicher.clear();
    return;
  }
  for (const k of basisSpeicher.keys()) {
    if (k.startsWith(`${objektId}|`)) basisSpeicher.delete(k);
  }
}

// Schicht-Auswahl für schnelle 1-Klick-Verformungen (z. B. Oben weiten, Mitte/Taille einziehen)
export function gitterSchichtPunkte(gitter: VerformungsGitter, filter: GitterFilter): number[] {
  const [nx, ny, nz] = gitter.aufloesung;
  const aus: number[] = [];
  const mx = Math.floor(nx / 2);
  const my = Math.floor(ny / 2);
  const mz = Math.floor(nz / 2);

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        let treffer = false;
        switch (filter) {
          case "+x": treffer = ix === nx - 1; break;
          case "-x": treffer = ix === 0; break;
          case "+y": treffer = iy === ny - 1; break;
          case "-y": treffer = iy === 0; break;
          case "+z": treffer = iz === nz - 1; break;
          case "-z": treffer = iz === 0; break;
          case "mitteX": treffer = ix === mx || (nx % 2 === 0 && ix === mx - 1); break;
          case "mitteY": treffer = iy === my || (ny % 2 === 0 && iy === my - 1); break;
          case "mitteZ": treffer = iz === mz || (nz % 2 === 0 && iz === mz - 1); break;
        }
        if (treffer) aus.push(gitterIndex(gitter.aufloesung, ix, iy, iz));
      }
    }
  }
  return aus;
}

export interface GitterVerformenOptionen {
  punkte?: readonly number[];
  filter?: GitterFilter;
  treffer?: Vec3;
  versatz?: Vec3;
  skalierung?: number | Vec3;
  weicherRadius?: number;
  kurve?: FalloffKurve;
  symmetrie?: SymmetrieAchsen;
}

// Verschiebt oder skaliert Gitterpunkte mit optionalem Weichem Zug und exakter X-Spiegelung.
export function gitterVerformen(gitter: VerformungsGitter, opt: GitterVerformenOptionen): VerformungsGitter {
  const neu = gitterKlonen(gitter);
  const [nx, ny, nz] = neu.aufloesung;
  const gesamt = nx * ny * nz;
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const kurve = opt.kurve ?? "glatt";

  let gewaehlt: number[] = [];
  if (opt.punkte && opt.punkte.length > 0) {
    gewaehlt = opt.punkte.filter((i) => i >= 0 && i < gesamt);
  } else if (opt.filter) {
    gewaehlt = gitterSchichtPunkte(neu, opt.filter);
  } else if (opt.treffer) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < gesamt; i++) {
      const o = i * 3;
      const d = Math.hypot(neu.punkte[o]! - opt.treffer[0], neu.punkte[o + 1]! - opt.treffer[1], neu.punkte[o + 2]! - opt.treffer[2]);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    gewaehlt = [best];
  } else if (neu.auswahl && neu.auswahl.length > 0) {
    gewaehlt = neu.auswahl.filter((i) => i >= 0 && i < gesamt);
  }
  if (gewaehlt.length === 0) return neu;

  neu.auswahl = [...new Set(gewaehlt)];

  // Schwerpunkt der gewählten Punkte
  let cx = 0, cy = 0, cz = 0;
  for (const idx of neu.auswahl) {
    const o = idx * 3;
    cx += neu.punkte[o]!;
    cy += neu.punkte[o + 1]!;
    cz += neu.punkte[o + 2]!;
  }
  cx /= neu.auswahl.length;
  cy /= neu.auswahl.length;
  cz /= neu.auswahl.length;

  const skal: Vec3 | undefined =
    opt.skalierung === undefined
      ? undefined
      : typeof opt.skalierung === "number"
        ? [opt.skalierung, opt.skalierung, opt.skalierung]
        : opt.skalierung;
  const versatz = opt.versatz;
  const weichR = opt.weicherRadius && opt.weicherRadius > 0 ? opt.weicherRadius : 0;

  const orig = neu.punkte.slice();
  const wahlSet = new Set(neu.auswahl);
  const deltaMap = new Map<number, [number, number, number]>();

  const anwendenAuf = (idx: number, dx: number, dy: number, dz: number) => {
    const cur = deltaMap.get(idx);
    if (!cur) deltaMap.set(idx, [dx, dy, dz]);
    else {
      cur[0] += dx;
      cur[1] += dy;
      cur[2] += dz;
    }
  };

  for (let i = 0; i < gesamt; i++) {
    let w = 0;
    if (wahlSet.has(i)) {
      w = 1;
    } else if (weichR > 0) {
      const o = i * 3;
      const d = Math.hypot(orig[o]! - cx, orig[o + 1]! - cy, orig[o + 2]! - cz);
      w = falloffGewicht(d, weichR, kurve);
    }
    if (w <= 0) continue;

    const o = i * 3;
    let dx = versatz ? versatz[0] * w : 0;
    let dy = versatz ? versatz[1] * w : 0;
    let dz = versatz ? versatz[2] * w : 0;
    if (skal) {
      dx += (orig[o]! - cx) * (skal[0] - 1) * w;
      dy += (orig[o + 1]! - cy) * (skal[1] - 1) * w;
      dz += (orig[o + 2]! - cz) * (skal[2] - 1) * w;
    }
    anwendenAuf(i, dx, dy, dz);

    // X-Symmetrie: Spiegelpartner im Gitter (ix -> nx - 1 - ix) spiegelt X-Versatz automatisch mit
    if (sym.x) {
      const [ix, iy, iz] = gitterKoordinaten(neu.aufloesung, i);
      const spiegelIx = nx - 1 - ix;
      if (spiegelIx !== ix) {
        const spIdx = gitterIndex(neu.aufloesung, spiegelIx, iy, iz);
        if (!wahlSet.has(spIdx)) {
          anwendenAuf(spIdx, -dx, dy, dz);
        }
      }
    }
  }

  const mitteX = 0.5 * (neu.bereich.min[0] + neu.bereich.max[0]);
  const clip = sym.x && sym.mittenClipping !== false;
  for (const [idx, [dx, dy, dz]] of deltaMap) {
    const o = idx * 3;
    const [ix] = gitterKoordinaten(neu.aufloesung, idx);
    const aufMitte = clip && nx % 2 === 1 && ix === Math.floor(nx / 2);
    neu.punkte[o] = aufMitte ? mitteX : orig[o]! + dx;
    neu.punkte[o + 1] = orig[o + 1]! + dy;
    neu.punkte[o + 2] = orig[o + 2]! + dz;
  }

  return neu;
}
