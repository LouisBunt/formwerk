// Netz-BVH (Plan „Ideen 1–10“ §2.1 G10a, Paket W2-3): Weltnetz + three-mesh-bvh (indirect wie analyse/wand.ts),
// dazu ein Cache je (Kern, Handle, Qualität, Matrix), nächster Punkt und Strahl. Rein bis auf bvhVon (holt das Netz
// über `tessellieren`). Nutzer: Netzschnitt (schnitt.ts), Armierung (F9: Fugen per nächstem Punkt, Austritt per
// Strahl, Querschnitte), Scharnier-Bewegung (F7), STL-Zerleger (SZ).
//
// Weltnetz: Eckpunkte mit der Matrix abgebildet (spaltenweise wie three.js; starr, gespiegelt, gleichmäßig skaliert –
// auch allgemein affin, Normalen dann mit der inversen Transponierten). Bei Spiegelung (det < 0) wird die
// Dreieckswindung umgedreht, damit die Normalen aus dem Umlaufsinn weiter nach außen zeigen (Schnitt-Schleifen
// außen CCW, Strahl-Austritt). Die Netz-Toleranz wächst mit dem größten Maßstab der Matrix.
//
// Cache: Shapes sind unveränderlich und Handle-Nummern kommen je Kern nie zweimal vor (protokoll.ts `lesen`) –
// ein Eintrag bleibt also gültig, bis er verdrängt oder vergessen wird. Je Kern eine eigene Ablage (WeakMap), damit
// zwei Kerne (Tests, Worker-Neustart mit Umschreibtabelle) sich nicht vermischen. Grenzen: BVH_MAX Einträge und
// DREIECKE_MAX Dreiecke insgesamt (der älteste fällt zuerst). Der Cache hält KEINE Kern-Handles, er belegt und gibt
// nichts frei (Handle-Eigentum §1.3 Nr. 15 bleibt unberührt). `bvhVergessen` räumt nach Belieben auf.
// Abbruch: Das Netz wird ohne Signal geholt (ein abgebrochener Befehl lässt es für den nächsten im Cache); nur das
// Warten des Aufrufers endet mit „abgebrochen“.
// Große Netze (Plan §5.4 Nr. 6): Aufbau und Abfragen sind synchron – im UI-Faden nur für Körper aus dem Kern,
// große STL-Netze im Worker rechnen.

import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { INTERSECTED, MeshBVH, NOT_INTERSECTED } from "three-mesh-bvh";
import { type Handle, KernFehler, type KernV2, type Matrix4, type Netz, type Qualitaet, type Vec3 } from "../kern2/protokoll.ts";
import { istEins } from "../werkzeuge/mathe.ts";
import { strahlTreffer, type Treffer } from "../werkzeuge/strahl.ts";

export class NetzFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "NetzFehler";
  }
}

/** Ein Dreiecksnetz wie aus `tessellieren` (Netz) oder aus einem Netzkörper; normalen/flaechen/toleranz optional. */
export interface NetzQuelle {
  positionen: ArrayLike<number>;
  indizes: ArrayLike<number>;
  normalen?: ArrayLike<number>;
  flaechen?: readonly { tag: number; start: number; anzahl: number }[];
  toleranz?: number;
}

export interface NetzBvh {
  readonly positionen: Float32Array; // Welt, xyz je Eckpunkt
  readonly indizes: Uint32Array; // eigene Kopie; bei Spiegelung mit umgedrehter Windung
  readonly normalen: Float32Array | null; // Welt, normiert (falls die Quelle Normalen hatte)
  readonly tags: Float64Array | null; // Flächen-Tag je Dreieck, NaN = ohne
  readonly toleranz: number; // Sehnentoleranz des Netzes in Welt-mm
  readonly min: Vec3;
  readonly max: Vec3;
  readonly dreiecke: number;
  readonly gespiegelt: boolean;
  readonly bvh: MeshBVH;
}

/** Weltnetz + BVH aus einem Netz (rein). Wirft NetzFehler bei leerem oder kaputtem Netz und singulärer Matrix. */
export function netzBvh(quelle: NetzQuelle, matrix?: Matrix4): NetzBvh {
  const P = quelle.positionen, I = quelle.indizes;
  if (P.length % 3 !== 0 || I.length % 3 !== 0) throw new NetzFehler("Netz: Positionen bzw. Indizes sind kein Vielfaches von 3");
  const nV = P.length / 3, nT = I.length / 3;
  if (nT === 0) throw new NetzFehler("Das Netz hat keine Dreiecke");
  const m = matrix && !istEins(matrix) ? matrix : null;
  if (m && !(m.length === 16 && m.every(Number.isFinite) && Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]) + Math.abs(m[15] - 1) < 1e-12))
    throw new NetzFehler("Matrix muss affin sein (16 endliche Werte, letzte Zeile 0 0 0 1)");
  const det = m ? m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) : 1;
  if (!(Math.abs(det) > 1e-12)) throw new NetzFehler("Matrix ist nicht umkehrbar");

  const pos = new Float32Array(P.length);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nV; i++) {
    let x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    if (m) [x, y, z] = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    if (!Number.isFinite(x + y + z)) throw new NetzFehler(`Netz: Eckpunkt ${i} ist keine Zahl`);
    pos[3 * i] = x;
    pos[3 * i + 1] = y;
    pos[3 * i + 2] = z;
  }
  const idx = new Uint32Array(I.length);
  for (let i = 0; i < I.length; i++) {
    const v = I[i];
    if (!(Number.isInteger(v) && v >= 0 && v < nV)) throw new NetzFehler(`Netz: Index ${v} verweist auf keinen Eckpunkt`);
    idx[i] = v;
  }
  for (let i = 0; i < nV; i++) for (let k = 0; k < 3; k++) {
    // Box nur aus benutzten Eckpunkten wäre genauer; alle sind hier gleich teuer und reichen für Abfragen
    const w = pos[3 * i + k];
    if (w < min[k]) min[k] = w;
    if (w > max[k]) max[k] = w;
  }
  const gespiegelt = det < 0;
  if (gespiegelt) for (let t = 0; t < nT; t++) [idx[3 * t + 1], idx[3 * t + 2]] = [idx[3 * t + 2], idx[3 * t + 1]];

  let normalen: Float32Array | null = null;
  if (quelle.normalen && quelle.normalen.length === P.length) {
    normalen = new Float32Array(P.length);
    // inverse Transponierte ∝ Kofaktormatrix · sign(det) (Zeilen = Kofaktoren der Matrix A, Spalten von A = m0..2 usw.)
    const c = m ? kofaktoren(m, Math.sign(det)) : null;
    const N = quelle.normalen;
    for (let i = 0; i < nV; i++) {
      let x = N[3 * i], y = N[3 * i + 1], z = N[3 * i + 2];
      if (c) [x, y, z] = [c[0] * x + c[1] * y + c[2] * z, c[3] * x + c[4] * y + c[5] * z, c[6] * x + c[7] * y + c[8] * z];
      const l = Math.hypot(x, y, z);
      if (l > 1e-12) [x, y, z] = [x / l, y / l, z / l];
      normalen[3 * i] = x;
      normalen[3 * i + 1] = y;
      normalen[3 * i + 2] = z;
    }
  }
  let tags: Float64Array | null = null;
  if (quelle.flaechen && quelle.flaechen.length > 0) {
    tags = new Float64Array(nT).fill(NaN);
    for (const f of quelle.flaechen) for (let t = Math.floor(f.start / 3); t < Math.min(nT, (f.start + f.anzahl) / 3); t++) tags[t] = f.tag;
  }
  const skala = m ? Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])) : 1;
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setIndex(new BufferAttribute(idx, 1));
  // indirect: Der BVH ordnet nur eigene Verweise, nie den Index (wie analyse/wand.ts)
  const bvh = new MeshBVH(geo, { indirect: true });
  return { positionen: pos, indizes: idx, normalen, tags, toleranz: (quelle.toleranz ?? 0) * skala, min, max, dreiecke: nT, gespiegelt, bvh };
}

// Zeilenweise: n' = C·n mit C = sign(det)·cof(A) ∝ (A⁻¹)ᵀ
function kofaktoren(m: Matrix4, s: number): number[] {
  const [a00, a10, a20, , a01, a11, a21, , a02, a12, a22] = m;
  return [
    a11 * a22 - a12 * a21, -(a10 * a22 - a12 * a20), a10 * a21 - a11 * a20,
    -(a01 * a22 - a02 * a21), a00 * a22 - a02 * a20, -(a00 * a21 - a01 * a20),
    a01 * a12 - a02 * a11, -(a00 * a12 - a02 * a10), a00 * a11 - a01 * a10,
  ].map((v) => v * s);
}

// ── Abfragen ────────────────────────────────────────────────────────────────
/** Dreiecksnormale aus dem Umlaufsinn (Welt, normiert; [0,0,0] bei entartetem Dreieck). */
export function dreieckNormale(nb: NetzBvh, t: number): Vec3 {
  const P = nb.positionen, I = nb.indizes;
  const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(...n);
  return l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 0];
}

const tagVon = (nb: NetzBvh, t: number) => {
  const g = nb.tags?.[t];
  return g === undefined || Number.isNaN(g) ? undefined : g;
};

export interface NaechsterPunkt {
  punkt: Vec3;
  abstand: number;
  dreieck: number;
  normale: Vec3; // Dreiecksnormale (Umlaufsinn) am getroffenen Dreieck
  tag?: number;
}

/** Nächster Punkt auf dem Netz zu `p` (höchstens `maxAbstand` entfernt, sonst null). */
export function naechsterPunkt(nb: NetzBvh, p: Vec3, o: { maxAbstand?: number } = {}): NaechsterPunkt | null {
  const max = o.maxAbstand ?? Infinity;
  const ziel = nb.bvh.closestPointToPoint(new Vector3(p[0], p[1], p[2]), { point: new Vector3(), distance: Infinity, faceIndex: -1 }, 0, max);
  // three-mesh-bvh beschneidet mit maxAbstand nur Teilbäume – ein Blatt an der Wurzel (kleines Netz) prüft es nicht
  if (!ziel || !(ziel.faceIndex >= 0) || ziel.distance > max) return null;
  const t = ziel.faceIndex;
  const tag = tagVon(nb, t);
  return { punkt: [ziel.point.x, ziel.point.y, ziel.point.z], abstand: ziel.distance, dreieck: t, normale: dreieckNormale(nb, t), ...(tag !== undefined && { tag }) };
}

/** Alle Treffer eines Strahls (tMin < t < tMax, nach t) – gleiche Regeln wie werkzeuge/strahl.ts `strahlTreffer`
 *  (Kanten-Doppel einmal, Streifen an Ecken nichts, `austritt` aus dem Umlaufsinn), aber nur gegen die Dreiecke,
 *  deren BVH-Boxen der Strahl trifft. `dreieck` ist der Index im Netz, `tag` kommt aus den Flächen der Quelle. */
export function strahl(nb: NetzBvh, ursprung: Vec3, richtung: Vec3, o: { tMin?: number; tMax?: number; doppelt?: number } = {}): Treffer[] {
  const l = Math.hypot(richtung[0], richtung[1], richtung[2]);
  if (!(l > 1e-12)) return [];
  const d: Vec3 = [richtung[0] / l, richtung[1] / l, richtung[2] / l];
  const tMin = o.tMin ?? 1e-3, tMax = o.tMax ?? Infinity;
  const rand = 1e-6 * (1 + Math.max(...nb.min.map(Math.abs), ...nb.max.map(Math.abs))); // Box-Zugabe (Float32-Boxen)
  const kandidaten: number[] = [];
  nb.bvh.shapecast({
    intersectsBounds: (box) => (strahlBox(ursprung, d, box.min, box.max, rand, tMin, tMax) ? INTERSECTED : NOT_INTERSECTED),
    intersectsRange: (start, anzahl) => {
      for (let i = start; i < start + anzahl; i++) kandidaten.push(nb.bvh.resolveTriangleIndex(i));
      return false;
    },
  });
  if (kandidaten.length === 0) return [];
  kandidaten.sort((a, b) => a - b); // Reihenfolge wie im ganzen Netz (gleiche Wahl bei gleichem t)
  const idx = new Uint32Array(kandidaten.length * 3);
  kandidaten.forEach((t, k) => idx.set(nb.indizes.subarray(3 * t, 3 * t + 3), 3 * k));
  const treffer = strahlTreffer({ positionen: nb.positionen, indizes: idx, ...(nb.normalen && { normalen: nb.normalen }) }, ursprung, richtung, o);
  for (const h of treffer) {
    h.dreieck = kandidaten[h.dreieck];
    const tag = tagVon(nb, h.dreieck);
    if (tag !== undefined) h.tag = tag;
  }
  return treffer;
}

/** Erster Treffer des Strahls oder null. */
export const ersterTreffer = (nb: NetzBvh, ursprung: Vec3, richtung: Vec3, o: { tMin?: number; tMax?: number } = {}): Treffer | null => strahl(nb, ursprung, richtung, o)[0] ?? null;

// Strahl (Parameter tMin…tMax) gegen Box ± rand, Platten-Verfahren
function strahlBox(o: Vec3, d: Vec3, bmin: { x: number; y: number; z: number }, bmax: { x: number; y: number; z: number }, rand: number, tMin: number, tMax: number): boolean {
  let lo = tMin - rand, hi = tMax + rand;
  const a = [bmin.x - rand, bmin.y - rand, bmin.z - rand], b = [bmax.x + rand, bmax.y + rand, bmax.z + rand];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-15) {
      if (o[k] < a[k] || o[k] > b[k]) return false;
      continue;
    }
    const t1 = (a[k] - o[k]) / d[k], t2 = (b[k] - o[k]) / d[k];
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
    if (lo > hi) return false;
  }
  return true;
}

// ── Cache je Kern ───────────────────────────────────────────────────────────
export const BVH_MAX = 16; // Einträge je Kern
export const DREIECKE_MAX = 3_000_000; // Dreiecke aller Einträge zusammen (≈ 100 MB mit Weltnetz und Baum)
const NETZ_MAX = 4; // zuletzt geholte Netze (dieselbe Form mit anderer Matrix: kein zweites tessellieren)

interface BvhEintrag {
  p: Promise<NetzBvh>;
  dreiecke: number; // 0, solange der Aufbau läuft
}
interface Ablage {
  netze: Map<string, Promise<Netz>>;
  bvhs: Map<string, BvhEintrag>;
}
const ablagen = new WeakMap<KernV2, Ablage>();
function ablageVon(kern: KernV2): Ablage {
  let a = ablagen.get(kern);
  if (!a) ablagen.set(kern, (a = { netze: new Map(), bvhs: new Map() }));
  return a;
}

export interface BvhOptionen {
  matrix?: Matrix4; // Platzierung (Welt = matrix · lokal); ohne = Einheit
  qualitaet?: Qualitaet; // Standard „export“ (Schnitt und Armierung rechnen auf dem Exportnetz)
  signal?: AbortSignal;
}

const matrixSchluessel = (m?: Matrix4) => (!m || istEins(m) ? "1" : m.join(","));

/** BVH des Körpers `handle` in Weltlage (gemerkt je Kern, Handle, Qualität und Matrix). */
export function bvhVon(kern: KernV2, handle: Handle, o: BvhOptionen = {}): Promise<NetzBvh> {
  const a = ablageVon(kern);
  const q = o.qualitaet ?? "export";
  const matrix = o.matrix ? [...o.matrix] : undefined; // Kopie: der Aufrufer darf seine Matrix weiterverwenden
  const nk = `${handle}|${q}`, bk = `${nk}|${matrixSchluessel(matrix)}`;
  const da = a.bvhs.get(bk);
  if (da) {
    a.bvhs.delete(bk); // zuletzt benutzt nach hinten
    a.bvhs.set(bk, da);
    return mitSignal(da.p, o.signal);
  }
  let netz = a.netze.get(nk);
  if (netz) a.netze.delete(nk);
  else {
    const neu = kern.anfrage("tessellieren", { handle, qualitaet: q });
    netz = neu;
    neu.catch(() => a.netze.get(nk) === neu && a.netze.delete(nk));
  }
  a.netze.set(nk, netz);
  if (a.netze.size > NETZ_MAX) a.netze.delete(a.netze.keys().next().value!);
  const eintrag: BvhEintrag = { p: netz.then((n) => netzBvh(n, matrix)), dreiecke: 0 };
  a.bvhs.set(bk, eintrag);
  eintrag.p.then(
    (nb) => {
      eintrag.dreiecke = nb.dreiecke;
      kuerzen(a.bvhs, eintrag);
    },
    () => a.bvhs.get(bk) === eintrag && a.bvhs.delete(bk),
  );
  kuerzen(a.bvhs, eintrag);
  return mitSignal(eintrag.p, o.signal);
}

// Älteste Einträge verdrängen, bis Anzahl und Dreiecke unter den Grenzen liegen (der neueste bleibt immer)
function kuerzen(m: Map<string, BvhEintrag>, behalten: BvhEintrag) {
  let summe = 0;
  for (const e of m.values()) summe += e.dreiecke;
  for (const [k, e] of m) {
    if (m.size <= BVH_MAX && summe <= DREIECKE_MAX) break;
    if (e === behalten) continue;
    m.delete(k);
    summe -= e.dreiecke;
  }
}

/** Einträge zu `handle` (oder alle) verwerfen – z. B. wenn Szene und Verlauf ein Handle aufgegeben haben. */
export function bvhVergessen(kern: KernV2, handle?: Handle): void {
  const a = ablagen.get(kern);
  if (!a) return;
  if (handle === undefined) {
    a.netze.clear();
    a.bvhs.clear();
    return;
  }
  const vorn = `${handle}|`;
  for (const k of [...a.netze.keys()]) if (k.startsWith(vorn)) a.netze.delete(k);
  for (const k of [...a.bvhs.keys()]) if (k.startsWith(vorn)) a.bvhs.delete(k);
}

/** Stand des Caches (Tests, Leistungssonde). */
export function bvhCacheStand(kern: KernV2): { eintraege: number; dreiecke: number; netze: number } {
  const a = ablagen.get(kern);
  if (!a) return { eintraege: 0, dreiecke: 0, netze: 0 };
  let dreiecke = 0;
  for (const e of a.bvhs.values()) dreiecke += e.dreiecke;
  return { eintraege: a.bvhs.size, dreiecke, netze: a.netze.size };
}

const abgebrochen = () => new KernFehler({ code: "abgebrochen", text: "abgebrochen" });
function mitSignal<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abgebrochen());
  return new Promise<T>((ok, nein) => {
    const weg = () => nein(abgebrochen());
    signal.addEventListener("abort", weg, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", weg);
        ok(v);
      },
      (f) => {
        signal.removeEventListener("abort", weg);
        nein(f);
      },
    );
  });
}
