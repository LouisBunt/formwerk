// Werkstoff-Katalog (Dichten in g/cm³) sowie exakte Volumen- & 3D-Schwerpunktberechnung aus geschlossenen Netzen.
// Rein, ohne Kern-Abhängigkeit – genutzt in Eigenschaften (Seiten.tsx), Stückliste (stueckliste.ts) und Zeichnungen.

import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { anwenden } from "../werkzeuge/mathe.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export interface WerkstoffEintrag {
  readonly id: string;
  readonly name: string;
  readonly gruppe: "kunststoff" | "metall" | "sonstige";
  readonly dichte: number; // g/cm³
}

export const WERKSTOFFE: readonly WerkstoffEintrag[] = Object.freeze([
  { id: "pla", name: "PLA", gruppe: "kunststoff", dichte: 1.24 },
  { id: "petg", name: "PETG", gruppe: "kunststoff", dichte: 1.27 },
  { id: "abs", name: "ABS", gruppe: "kunststoff", dichte: 1.04 },
  { id: "asa", name: "ASA", gruppe: "kunststoff", dichte: 1.07 },
  { id: "tpu", name: "TPU", gruppe: "kunststoff", dichte: 1.21 },
  { id: "pa_cf", name: "PA-CF / Nylon", gruppe: "kunststoff", dichte: 1.15 }, // sprache: fest
  { id: "harz", name: tr("Harz (Standard)"), gruppe: "kunststoff", dichte: 1.18 },
  { id: "pmma", name: tr("Acrylglas (PMMA)"), gruppe: "kunststoff", dichte: 1.19 },
  { id: "alu", name: tr("Aluminium (6061)"), gruppe: "metall", dichte: 2.7 },
  { id: "stahl", name: tr("Stahl / Edelstahl"), gruppe: "metall", dichte: 7.85 },
  { id: "edelstahl", name: tr("Edelstahl (V2A)"), gruppe: "metall", dichte: 7.9 },
  { id: "messing", name: tr("Messing"), gruppe: "metall", dichte: 8.47 },
  { id: "kupfer", name: tr("Kupfer"), gruppe: "metall", dichte: 8.96 },
  { id: "titan", name: tr("Titan (Ti6Al4V)"), gruppe: "metall", dichte: 4.43 },
  { id: "cfk", name: tr("CFK (Carbon)"), gruppe: "sonstige", dichte: 1.55 },
  { id: "holz", name: tr("Buche / Sperrholz"), gruppe: "sonstige", dichte: 0.68 },
]);

export const werkstoffVon = (id: string | undefined): WerkstoffEintrag | undefined =>
  id ? WERKSTOFFE.find((w) => w.id === id) : undefined;

export function masseInGramm(volumenMm3: number, dichteGCm3: number): number {
  return (volumenMm3 / 1000) * dichteGCm3;
}

export function masseText(gramm: number): string {
  const g = Math.abs(gramm);
  if (g >= 1000) return `${(g / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 })} kg`;
  return `${g.toLocaleString(gebiet(), { maximumFractionDigits: g >= 10 ? 1 : 2 })} g`;
}

// Exakte Volumen- und 3D-Schwerpunktberechnung eines geschlossenen Dreiecksnetzes über vorzeichenbehaftete Tetraeder
// relativ zum ersten Eckpunkt (numerisch stabil auch weit weg vom Weltursprung).
export function netzVolumenUndSchwerpunkt(
  positionen: ArrayLike<number>,
  indizes: ArrayLike<number>,
  platzierung: Matrix4,
): { volumenMm3: number; schwerpunkt: Vec3 } | null {
  if (indizes.length < 12 || positionen.length < 9) return null;
  const p = (idx: number): Vec3 => anwenden(platzierung, [positionen[idx * 3], positionen[idx * 3 + 1], positionen[idx * 3 + 2]]);
  const ref = p(indizes[0]);
  let sumV6 = 0;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i + 2 < indizes.length; i += 3) {
    const a = p(indizes[i]);
    const b = p(indizes[i + 1]);
    const c = p(indizes[i + 2]);
    const ax = a[0] - ref[0], ay = a[1] - ref[1], az = a[2] - ref[2];
    const bx = b[0] - ref[0], by = b[1] - ref[1], bz = b[2] - ref[2];
    const cx0 = c[0] - ref[0], cy0 = c[1] - ref[1], cz0 = c[2] - ref[2];
    // 6 * V_tetra = a · (b × c)
    const v6 = ax * (by * cz0 - bz * cy0) + ay * (bz * cx0 - bx * cz0) + az * (bx * cy0 - by * cx0);
    sumV6 += v6;
    cx += v6 * (ax + bx + cx0);
    cy += v6 * (ay + by + cy0);
    cz += v6 * (az + bz + cz0);
  }
  const volumenMm3 = Math.abs(sumV6) / 6;
  if (!(volumenMm3 > 1e-9)) return null;
  const inv = 1 / (4 * sumV6);
  return {
    volumenMm3,
    schwerpunkt: [ref[0] + cx * inv, ref[1] + cy * inv, ref[2] + cz * inv],
  };
}

// Exakte Massenträgheitsmomente [Ixx, Iyy, Izz] in g·mm² um den gegebenen Schwerpunkt über das
// vorzeichenbehaftete Tetraeder-Integral 2. Ordnung (dichteGCm3 in g/cm³; 1 g/cm³ = 0,001 g/mm³).
export function netzMassentraegheit(
  positionen: ArrayLike<number>,
  indizes: ArrayLike<number>,
  platzierung: Matrix4,
  schwerpunkt: Vec3,
  dichteGCm3 = 1,
): Vec3 {
  if (indizes.length < 12 || positionen.length < 9) return [0, 0, 0];
  const p = (idx: number): Vec3 => anwenden(platzierung, [positionen[idx * 3], positionen[idx * 3 + 1], positionen[idx * 3 + 2]]);
  let sxx = 0, syy = 0, szz = 0;
  for (let i = 0; i + 2 < indizes.length; i += 3) {
    const a = p(indizes[i]);
    const b = p(indizes[i + 1]);
    const c = p(indizes[i + 2]);
    const ax = a[0] - schwerpunkt[0], ay = a[1] - schwerpunkt[1], az = a[2] - schwerpunkt[2];
    const bx = b[0] - schwerpunkt[0], by = b[1] - schwerpunkt[1], bz = b[2] - schwerpunkt[2];
    const cx = c[0] - schwerpunkt[0], cy = c[1] - schwerpunkt[1], cz = c[2] - schwerpunkt[2];
    const v6 = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    sxx += v6 * (ax * ax + bx * bx + cx * cx + ax * bx + ax * cx + bx * cx);
    syy += v6 * (ay * ay + by * by + cy * cy + ay * by + ay * cy + by * cy);
    szz += v6 * (az * az + bz * bz + cz * cz + az * bz + az * cz + bz * cz);
  }
  const faktor = (dichteGCm3 / 1000) / 60;
  const intX2 = Math.abs(sxx) * faktor;
  const intY2 = Math.abs(syy) * faktor;
  const intZ2 = Math.abs(szz) * faktor;
  return [intY2 + intZ2, intX2 + intZ2, intX2 + intY2];
}
