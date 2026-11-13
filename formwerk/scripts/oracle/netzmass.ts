// Netze der Referenzteile-Prüfung: STL lesen (src/import/stl.ts, verschweißt mit netz/netz.ts aufbereiten), Volumen,
// Fläche, Schwerpunkt und Hülle eines Dreiecksnetzes und der Formabgleich – der beidseitige Oberflächenabstand
// (Hausdorff, abgetastet) zwischen Formwerks Tessellierung und einem Referenznetz über three-mesh-bvh
// (closestPointToPoint, src/analyse/bvh.ts). Rein bis auf das Lesen der Datei.

import { readFileSync } from "node:fs";
import { naechsterPunkt, netzBvh, type NetzBvh } from "../../src/analyse/bvh.ts";
import { stlLesen } from "../../src/import/stl.ts";
import { aufbereiten } from "../../src/netz/netz.ts";
import type { Vec3 } from "./fall.ts";

export interface Netz {
  positionen: ArrayLike<number>;
  indizes: ArrayLike<number>;
}

export function stlNetz(pfad: string): Netz {
  const s = stlLesen(new Uint8Array(readFileSync(pfad)), pfad);
  return aufbereiten(s.positionen).netz;
}

export interface NetzMasse {
  volumen: number;
  flaeche: number;
  schwerpunkt: Vec3;
  huelle: { min: Vec3; max: Vec3 };
  dreiecke: number;
}

/** Volumen (Tetraeder zum Bezugspunkt), Fläche, Volumen-Schwerpunkt und Hülle eines geschlossenen Netzes – in Float64. */
export function netzMasse(n: Netz): NetzMasse {
  const P = n.positionen, I = n.indizes;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k]!, P[i + k]!)), (max[k] = Math.max(max[k]!, P[i + k]!));
  const o = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]; // Bezug in der Mitte: weniger Auslöschung
  let v = 0, a = 0;
  const s = [0, 0, 0];
  for (let t = 0; t + 2 < I.length; t += 3) {
    const ax = P[3 * I[t]!]! - o[0]!, ay = P[3 * I[t]! + 1]! - o[1]!, az = P[3 * I[t]! + 2]! - o[2]!;
    const bx = P[3 * I[t + 1]!]! - o[0]!, by = P[3 * I[t + 1]! + 1]! - o[1]!, bz = P[3 * I[t + 1]! + 2]! - o[2]!;
    const cx = P[3 * I[t + 2]!]! - o[0]!, cy = P[3 * I[t + 2]! + 1]! - o[1]!, cz = P[3 * I[t + 2]! + 2]! - o[2]!;
    const d = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    v += d;
    s[0]! += ((ax + bx + cx) / 4) * d;
    s[1]! += ((ay + by + cy) / 4) * d;
    s[2]! += ((az + bz + cz) / 4) * d;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    a += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
  }
  return { volumen: v, flaeche: a, schwerpunkt: [s[0]! / v + o[0]!, s[1]! / v + o[1]!, s[2]! / v + o[2]!], huelle: { min, max }, dreiecke: I.length / 3 };
}

// ── Formabgleich ─────────────────────────────────────────────────────────────────────────────────────────

// Gleichverteilt auf der Oberfläche (flächengewichtet) plus die Eckpunkte – deterministisch (mulberry32)
function proben(n: Netz, anzahl: number, saat: number): Float64Array {
  const P = n.positionen, I = n.indizes;
  const nT = I.length / 3;
  const summe = new Float64Array(nT);
  let gesamt = 0;
  for (let t = 0; t < nT; t++) {
    const a = 3 * I[3 * t]!, b = 3 * I[3 * t + 1]!, c = 3 * I[3 * t + 2]!;
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!;
    const wx = P[c]! - P[a]!, wy = P[c + 1]! - P[a + 1]!, wz = P[c + 2]! - P[a + 2]!;
    gesamt += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    summe[t] = gesamt;
  }
  let x = saat >>> 0;
  const zufall = () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let q = Math.imul(x ^ (x >>> 15), 1 | x);
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
  };
  const nV = P.length / 3;
  const schrittV = Math.max(1, Math.ceil(nV / anzahl)); // Eckpunkte höchstens so viele wie Flächenproben
  const aus = new Float64Array(3 * (anzahl + Math.ceil(nV / schrittV)));
  let k = 0;
  for (let i = 0; i < anzahl; i++) {
    const ziel = zufall() * gesamt;
    let lo = 0, hi = nT - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (summe[m]! < ziel) lo = m + 1;
      else hi = m;
    }
    let r1 = zufall(), r2 = zufall();
    if (r1 + r2 > 1) (r1 = 1 - r1), (r2 = 1 - r2);
    const a = 3 * I[3 * lo]!, b = 3 * I[3 * lo + 1]!, c = 3 * I[3 * lo + 2]!;
    for (let d = 0; d < 3; d++) aus[k++] = P[a + d]! + r1 * (P[b + d]! - P[a + d]!) + r2 * (P[c + d]! - P[a + d]!);
  }
  for (let v = 0; v < nV; v += schrittV) for (let d = 0; d < 3; d++) aus[k++] = P[3 * v + d]!;
  return aus.subarray(0, k);
}

export interface Abstand {
  max: number;
  mittel: number;
  wo: Vec3; // Probe mit dem größten Abstand
}

function einseitig(von: Netz, nach: NetzBvh, anzahl: number, saat: number): Abstand {
  const p = proben(von, anzahl, saat);
  let max = 0, summe = 0;
  let wo: Vec3 = [0, 0, 0];
  const n = p.length / 3;
  for (let i = 0; i < n; i++) {
    const q: Vec3 = [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!];
    const t = naechsterPunkt(nach, q);
    const d = t ? t.abstand : Infinity;
    summe += d;
    if (d > max) (max = d), (wo = q);
  }
  return { max, mittel: summe / n, wo };
}

export interface Formabgleich {
  hin: Abstand; // Formwerk → Referenz
  zurueck: Abstand; // Referenz → Formwerk
  max: number;
  mittel: number;
  wo: Vec3;
}

/** Beidseitiger Oberflächenabstand (abgetastet): je Richtung `anzahl` Flächenproben und die Eckpunkte. */
export function formabgleich(formwerk: Netz, referenz: Netz | NetzBvh, anzahl = 12000): Formabgleich {
  const refBvh = "bvh" in referenz ? referenz : netzBvh(referenz);
  const fwBvh = netzBvh(formwerk);
  const hin = einseitig(formwerk, refBvh, anzahl, 1);
  const zurueck = einseitig({ positionen: refBvh.positionen, indizes: refBvh.indizes }, fwBvh, anzahl, 2);
  const groesser = hin.max >= zurueck.max ? hin : zurueck;
  return { hin, zurueck, max: groesser.max, mittel: (hin.mittel + zurueck.mittel) / 2, wo: groesser.wo };
}

export { netzBvh };
