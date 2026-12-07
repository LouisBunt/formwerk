// Gemeinsames der Netz-Leser: ein Teil = ein späterer Netzkörper, in Datei-Einheiten und -Achsen.
// umrechnen() bringt ihn in mm und Z oben (Einheit × Maßstab, Y oben → Z oben), zusammenfassen() macht aus
// mehreren Teilen einen.

import type { Achse } from "./formate.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { type Haut, hautTransformieren, hautZusammenfassen } from "../netz/haut.ts";

export interface NetzTeil {
  name: string; // aus der Datei (OBJ „o“, 3MF name, glTF-Knoten …), "" = keiner
  positionen: Float32Array;
  indizes?: Uint32Array; // fehlt: Dreieckssuppe (drei Punkte je Dreieck)
  haut?: Haut; // Skelett und Hautgewichte je Punkt (geskinnte FBX, netz/haut.ts)
}

export type Box3 = { min: [number, number, number]; max: [number, number, number] };

// Datei → Formwerk: Y oben heißt (x, y, z) → (x, −z, y) – „oben“ wird +Z, „vorne“ (+Z im glTF/OBJ) wird −Y
export function umrechnen(t: NetzTeil, faktor: number, achse: Achse): NetzTeil {
  const p = t.positionen;
  const aus = new Float32Array(p.length);
  if (achse === "y") {
    for (let i = 0; i < p.length; i += 3) {
      aus[i] = p[i] * faktor;
      aus[i + 1] = -p[i + 2] * faktor;
      aus[i + 2] = p[i + 1] * faktor;
    }
  } else for (let i = 0; i < p.length; i++) aus[i] = p[i] * faktor;
  // Die Knochen gehen mit (spaltenweise: x → x, y → −z bzw. y, z → y bzw. z, alles × faktor)
  const f = faktor;
  const haut = t.haut && hautTransformieren(t.haut, achse === "y" ? [f, 0, 0, 0, 0, 0, f, 0, 0, -f, 0, 0, 0, 0, 0, 1] : [f, 0, 0, 0, 0, f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1]);
  const mitHaut = haut ? { haut } : {};
  // Negativer Faktor spiegelt – dann die Windung umdrehen (wie Blender); hier nie negativ, aber sicher
  if (faktor < 0) return { ...t, positionen: aus, indizes: windungUmkehren(t), ...mitHaut };
  return { ...t, positionen: aus, ...mitHaut };
}

function windungUmkehren(t: NetzTeil): Uint32Array {
  const n = t.indizes ? t.indizes.length : t.positionen.length / 3;
  const aus = new Uint32Array(n);
  for (let i = 0; i < n; i += 3) {
    const a = t.indizes ? t.indizes[i] : i, b = t.indizes ? t.indizes[i + 1] : i + 1, c = t.indizes ? t.indizes[i + 2] : i + 2;
    aus[i] = a;
    aus[i + 1] = c;
    aus[i + 2] = b;
  }
  return aus;
}

// Hüllquader der benutzten Punkte (lose Punkte ohne Dreieck zählen nicht – die räumt die Netz-API ohnehin weg)
export function teilBox(t: NetzTeil): Box3 | null {
  const p = t.positionen;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const nehmen = (j: number) => {
    for (let a = 0; a < 3; a++) {
      const w = p[3 * j + a];
      if (!Number.isFinite(w)) return;
    }
    for (let a = 0; a < 3; a++) {
      const w = p[3 * j + a];
      if (w < min[a]) min[a] = w;
      if (w > max[a]) max[a] = w;
    }
  };
  if (t.indizes) for (const j of t.indizes) nehmen(j);
  else for (let j = 0; j < p.length / 3; j++) nehmen(j);
  return Number.isFinite(min[0]) ? { min, max } : null;
}

export function boxVereinen(boxen: readonly (Box3 | null)[]): Box3 | null {
  const da = boxen.filter((b): b is Box3 => !!b);
  if (!da.length) return null;
  return {
    min: [0, 1, 2].map((a) => Math.min(...da.map((b) => b.min[a]))) as [number, number, number],
    max: [0, 1, 2].map((a) => Math.max(...da.map((b) => b.max[a]))) as [number, number, number],
  };
}

// Mehrere Teile → ein Teil (indiziert)
export function zusammenfassen(teile: readonly NetzTeil[], name: string): NetzTeil {
  let punkte = 0, dreiecke = 0;
  for (const t of teile) {
    punkte += t.positionen.length / 3;
    dreiecke += (t.indizes ? t.indizes.length : t.positionen.length / 3) / 3;
  }
  const pos = new Float32Array(punkte * 3);
  const ind = new Uint32Array(dreiecke * 3);
  let p = 0, q = 0;
  for (const t of teile) {
    pos.set(t.positionen, p * 3);
    const n = t.indizes ? t.indizes.length : t.positionen.length / 3;
    for (let i = 0; i < n; i++) ind[q + i] = p + (t.indizes ? t.indizes[i] : i);
    p += t.positionen.length / 3;
    q += n;
  }
  const haut = hautZusammenfassen(teile);
  return { name, positionen: pos, indizes: ind, ...(haut && { haut }) };
}

export const dreieckAnzahl = (t: NetzTeil) => (t.indizes ? t.indizes.length : t.positionen.length / 3) / 3;

// ── Grenzen für eine ganze Datei (3MF, AMF, glTF, FBX) ──────────────────────────────────────────────────────────────
// Ein Teil, das mehrfach eingesetzt ist (3MF-Komponenten, AMF-Instanzen, glTF-Knoten und -Instanzen), wird je Einsatz
// kopiert. Verweist jede Stufe zweimal auf die nächste, sind das 2^Tiefe Kopien – eine 3MF von 600 Byte ergäbe so
// Milliarden. Die Leser zählen darum vor dem Kopieren, wie viele Einzelteile, Dreiecke und Punkte herauskämen (Produkt
// der Verweise je Weg, je Objekt einmal gerechnet), und brechen über diesen Grenzen mit einer Meldung ab:
//   NETZ_DREIECKE_MAX 25 Mio.: etwas mehr als die größte Binär-STL, die der Import annimmt (1 GB ÷ 50 Byte je Dreieck
//     ≈ 21,5 Mio.) – mehr bewältigt auch die Ansicht kaum.
//   NETZ_PUNKTE_MAX 75 Mio.: drei Punkte je Dreieck (Dreieckssuppe wie in der STL) an der Dreiecksgrenze; im Speicher
//     ≈ 900 MB. Ohne diese Zahl kopierte ein Netz mit Millionen Punkten, aber einem Dreieck, 100 000-mal eingesetzt,
//     Terabytes.
//   NETZ_TEILE_MAX 100 000 Einzelteile (jede Kopie zählt): eine Druckplatte oder Baugruppe mit so vielen Teilen gibt es
//     nicht; jede Kopie kostet unabhängig von ihrer Größe Verwaltung (bei 100 000 ≈ 20 MB).
export const NETZ_TEILE_MAX = 100_000;
export const NETZ_DREIECKE_MAX = 25_000_000;
export const NETZ_PUNKTE_MAX = 3 * NETZ_DREIECKE_MAX;

export function netzUmfangPruefen(wo: string, teile: number, dreiecke: number, punkte: number): void {
  if (teile <= NETZ_TEILE_MAX && dreiecke <= NETZ_DREIECKE_MAX && punkte <= NETZ_PUNKTE_MAX) return;
  const z = (n: number) => n.toLocaleString(gebiet(), { maximumFractionDigits: 0 });
  throw Object.assign(
    new Error(
      tr`„${wo}“ ist zu groß: Die Teile darin ergäben zusammen ${z(teile)} Einzelteile mit ${z(dreiecke)} Dreiecken und ${z(punkte)} Punkten (ein Teil, das mehrfach eingesetzt ist, zählt jedes Mal). Formwerk liest höchstens ${z(NETZ_TEILE_MAX)} Einzelteile, ${z(NETZ_DREIECKE_MAX)} Dreiecke und ${z(NETZ_PUNKTE_MAX)} Punkte aus einer Datei.`,
    ),
    { code: "zu_gross" },
  );
}

// 3×4-Transformation (Zeilen wie 3MF: p' = (x y z 1) · M, M = m00 m01 m02 / m10 m11 m12 / m20 m21 m22 / m30 m31 m32)
export type Affin = readonly number[]; // 12 Werte
export const AFFIN_EINS: Affin = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
export function affinMal(a: Affin, b: Affin): Affin {
  // erst a, dann b: p · A · B
  const r: number[] = new Array(12).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      let s = i === 3 ? b[9 + j] : 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  return r;
}
export function affinAnwenden(m: Affin, p: Float32Array): Float32Array {
  const aus = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    aus[i] = x * m[0] + y * m[3] + z * m[6] + m[9];
    aus[i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
    aus[i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
  }
  return aus;
}
// Spiegelnde Transformation (Determinante < 0): Windung muss umgedreht werden
export const affinSpiegelt = (m: Affin) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
export function teilTransformieren(t: NetzTeil, m: Affin): NetzTeil {
  const pos = affinAnwenden(m, t.positionen);
  return affinSpiegelt(m) ? { ...t, positionen: pos, indizes: windungUmkehren(t) } : { ...t, positionen: pos };
}

// Vieleck (Punktnummern in `pos`, flach x y z) in Dreiecke zerlegen – auch konkav (Ohrenschneiden in der Ebene der
// Newell-Normalen). Die Windung bleibt die des Vielecks. Entartet (keine Fläche) oder nicht zerlegbar: Fächer.
export function vieleckDreiecke(pos: ArrayLike<number>, idx: readonly number[]): number[] {
  const n = idx.length;
  if (n === 3) return [idx[0], idx[1], idx[2]];
  // Newell-Normale
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = idx[i] * 3, b = idx[(i + 1) % n] * 3;
    nx += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]);
    ny += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]);
    nz += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]);
  }
  const faecher = () => {
    const aus: number[] = [];
    for (let i = 1; i + 1 < n; i++) aus.push(idx[0], idx[i], idx[i + 1]);
    return aus;
  };
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  if (ax + ay + az === 0) return faecher();
  // Projektion: größte Normalenkomponente weglassen; Achsen so, dass die Vieleck-Windung in 2D gegen den Uhrzeigersinn läuft
  const [u, v] = az >= ax && az >= ay ? (nz > 0 ? [0, 1] : [1, 0]) : ax >= ay ? (nx > 0 ? [1, 2] : [2, 1]) : ny > 0 ? [2, 0] : [0, 2];
  const p = idx.map((j) => [pos[j * 3 + u], pos[j * 3 + v]] as [number, number]);
  const kreuz = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const rest = Array.from({ length: n }, (_, i) => i);
  const aus: number[] = [];
  let schutz = n * n;
  while (rest.length > 3 && schutz-- > 0) {
    let gefunden = false;
    for (let i = 0; i < rest.length; i++) {
      const ia = rest[(i + rest.length - 1) % rest.length], ib = rest[i], ic = rest[(i + 1) % rest.length];
      const a = p[ia], b = p[ib], c = p[ic];
      if (kreuz(a, b, c) <= 0) continue; // reflexe oder gerade Ecke
      let innen = false;
      for (const j of rest) {
        if (j === ia || j === ib || j === ic) continue;
        const q = p[j];
        if (kreuz(a, b, q) >= 0 && kreuz(b, c, q) >= 0 && kreuz(c, a, q) >= 0) {
          innen = true;
          break;
        }
      }
      if (innen) continue;
      aus.push(idx[ia], idx[ib], idx[ic]);
      rest.splice(i, 1);
      gefunden = true;
      break;
    }
    if (!gefunden) return faecher(); // selbstüberschneidend o. Ä.
  }
  if (rest.length === 3) aus.push(idx[rest[0]], idx[rest[1]], idx[rest[2]]);
  return aus;
}
