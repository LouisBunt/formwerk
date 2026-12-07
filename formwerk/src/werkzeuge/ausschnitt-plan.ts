// Ausschnitt – der reine Teil (früher Passprobe „Nur die Passstelle probedrucken“): Box aus
// einem Klick (Zylinder quer zur Achse, Lochrand, Fläche, Kante, Punkt), Box-Änderungen, Ebenen-Fang und ε-Band
// (boxschnitt.ts), Ablage rechts neben der Szene, Info-Texte und die Skript-Hilfe. Ohne Kern und ohne Oberfläche – die
// Kernaufrufe stehen in ausschnitt.ts, die Tests in scripts/ausschnitt-test.ts.
//
// Seit 0.8.6 kennt Formwerk keinen Drucker: der Ausschnitt löst eine Stelle als eigenes, normales Teil heraus (z. B. um
// eine Passung zu prüfen) – in Einbaulage, ohne Schichtraster, ohne Lage „umgedreht“, ohne Boden „bis zum Bett“.
// Alles in WELTKOORDINATEN: geschnitten wird der Körper in Weltlage (einbacken), die Flächen kommen aus der Info der
// Weltquelle. Nur die Tags eines Klicks gehören zum Original-Handle – boxAusKlick rechnet dessen lokale Info mit der
// Platzierung um.

import { ablageRechts, type Box, huelle } from "../daten/ablage.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { SkriptBeispiel, SkriptHilfe } from "../fern/protokoll.ts";
import type { FlaechenInfo, Info, KantenInfo, Matrix4, Netz, Vec3 } from "../kern2/protokoll.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { type AchsFlaeche, achsFlaechen, boxGroesse, boxKopie, ebenenFang, flaechenHuellen, type Gefangen, mitEbene } from "./boxschnitt.ts";
import { anwenden, einheit, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { inAllenSprachen, komma, tr } from "../sprache/sprache.ts";

export type { Box };
export type Koerper = Extract<SzObjekt, { art: "koerper" }>;
export type Netzkoerper = Extract<SzObjekt, { art: "netz" }>;

// ── Festlegungen ─────────────────────────────────────────────────────────────────────────────────────────
export const BEFEHL = "bearbeiten.ausschnitt";
export const BEFEHL_ENTFERNEN = "bearbeiten.ausschnitteEntfernen";
export const GRUPPE_NAME = tr("Ausschnitte");
// Die Gruppe heißt in der Sprache, in der sie angelegt wurde – gefunden wird sie in jeder
export const istAusschnittGruppe = (name: string): boolean => inAllenSprachen("Ausschnitte").includes(name);
export const MAX_KANTE = 40; // mm: größte Kante der Auto-Box – der Ausschnitt bleibt klein
export const FERN_BOX: Vec3 = [25, 25, 15]; // Vorgabe-Box um einen Punkt ohne Objekt
export const LOCHRAND_FANG = 1.5; // mm: so nah am Rand einer Kreiskante gilt ein Klick als Lochrand
export const RAND_STUFEN: readonly number[] = [3, 4, 5.5, 8, 10]; // Gruppe „Rand“
export const RAND_VORGABE = 4; // mm (früher aus dem Profil: ⌈2 · Wände · Linie + 1⌉ auf 0,5 → 0,4er: 4)
export const LUECKE = STARTWERTE.ablage.ausschnittLuecke; // 15 mm zwischen Szene und Stück-Reihe
export const ABSTAND = STARTWERTE.ablage.abstand; // 6 mm zwischen den Stücken
export const MIN_WAND = STARTWERTE.grenze.wand; // 0,9: Ebenen-Fang quer, kleinste Box-Kante = 2 × Mindestwand
export const FANG_Z = 1; // mm: Ebenen-Fang in Z (früher max(1; 2 · Schicht))
export const KLEINSTE_KANTE = Math.round(2 * MIN_WAND * 1e6) / 1e6; // 1,8
export const HOEHE_ZUGABE = 1; // mm: „Ganze Höhe“ = Z-Bereich der Quellen ± 1 (nie bündig)
export const DURCHDRINGUNG = 0.01; // mm³: darüber überschneiden sich zwei Stücke (über dem Boolean-Rauschen)
export const PAAR_MAX = 4; // höchstens so viele Quellen in der Paar-Prüfung (6 Paare)
export const GLEICH = 0.005; // mm: getippte Werte so nah an der Box gelten als unverändert
export const FANG_FILTER: readonly string[] = ["Zentrum", "Raster"]; // Ecke/Kantenmitte würden den Klickpunkt verschieben // sprache: fest
const NULL = 1e-9;
const ACHS_PARALLEL = 0.9999; // |a · e| ab hier ist eine Achse weltparallel

const r6 = (x: number) => Math.round(x * 1e6) / 1e6 + 0;
// Zahl deutsch, höchstens `stellen` Nachkommastellen, ohne Nullen am Ende („19,5“, „14“, „0,25“)
export function zahl(x: number, stellen = 2): string {
  const f = 10 ** stellen;
  const r = Math.round(x * f) / f + 0;
  return komma(String(r));
}
export const massText = (b: Box) => boxGroesse(b).map((v) => zahl(v)).join(" × ");
export const randOptionen = (): number[] => [...new Set([...RAND_STUFEN, RAND_VORGABE].map(r6))].sort((a, b) => a - b);

// ── Box ──────────────────────────────────────────────────────────────────────────────────────────────────

export const boxMitte = (b: Box): Vec3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
export const boxUm = (m: Vec3, g: Vec3): Box => ({ min: [m[0] - g[0] / 2, m[1] - g[1] / 2, m[2] - g[2] / 2], max: [m[0] + g[0] / 2, m[1] + g[1] / 2, m[2] + g[2] / 2] });
export const wachsen = (b: Box, d: number): Box => ({ min: [b.min[0] - d, b.min[1] - d, b.min[2] - d], max: [b.max[0] + d, b.max[1] + d, b.max[2] + d] });
// Felder Breite ⇥ Tiefe ⇥ Höhe: neue Maße um die Mitte; fehlende Werte lassen das Maß stehen
export function boxMitMassen(b: Box, werte: readonly (number | null | undefined)[]): Box {
  const m = boxMitte(b), g = boxGroesse(b);
  return boxUm(m, [0, 1, 2].map((i) => werte[i] ?? g[i]) as Vec3);
}
// Klick ins Leere: nur die Mitte in XY wandert
export function boxMitteXY(b: Box, p: Vec3): Box {
  const m = boxMitte(b);
  return boxUm([p[0], p[1], m[2]], boxGroesse(b));
}
// „Ganze Höhe“ (H): Box-Z = Z-Bereich der getroffenen Quellen ± 1 mm
export function ganzeHoehe(b: Box, quellen: readonly { min: Vec3; max: Vec3 }[]): Box {
  if (!quellen.length) return boxKopie(b);
  const z0 = Math.min(...quellen.map((q) => q.min[2])), z1 = Math.max(...quellen.map((q) => q.max[2]));
  return mitEbene(mitEbene(b, 4, z0 - HOEHE_ZUGABE), 5, z1 + HOEHE_ZUGABE);
}
// Getippte Werte gleich der aktuellen Box (±0,005) – dann ist Enter „fertig“
export function gleicheMasse(werte: readonly number[], b: Box, tol = GLEICH): boolean {
  const g = boxGroesse(b);
  return werte.length > 0 && werte.length <= 3 && werte.every((v, i) => Math.abs(v - g[i]) <= tol);
}
// Kleinste Kante = 2 × Mindestwand – sonst bleibt zwischen den Schnittflächen keine Wand
export function boxPruefen(b: Box, kleinste = KLEINSTE_KANTE): string | null {
  return boxGroesse(b).every((v) => v >= kleinste - 1e-9) ? null : tr`Box kleiner als 2 × Mindestwand (${zahl(kleinste)} mm)`;
}
// AABB-Vorfilter (konservativ): überlappen sich die Boxen echt?
export function ueberlappen(a: Box, b: Box): boolean {
  for (let i = 0; i < 3; i++) if (Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]) <= NULL) return false;
  return true;
}
// Die 12 Kanten einer Box als Polylinien (Hilfslinien am Original): unten, oben, vier Senkrechte
export function boxKanten(b: Box): Vec3[][] {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const ring = (z: number): Vec3[] => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z]];
  return [ring(z0), ring(z1), ...([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const).map(([x, y]): Vec3[] => [[x, y, z0], [x, y, z1]])];
}
// Die Box als geschlossenes Dreiecksnetz (12 Dreiecke, Normalen außen) – für den Schnitt von Netzkörpern
export function boxNetz(b: Box): { positionen: Float32Array; indizes: Uint32Array } {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const p = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const i = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(i) };
}

// ── Weltlage ─────────────────────────────────────────────────────────────────────────────────────────────

export const richtungWelt = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
export const massstab = (m: Matrix4) => Math.hypot(m[0], m[1], m[2]); // gleichmäßige Skalierung (Länge der ersten Spalte)
// Hüllquader einer lokalen Box nach der Platzierung (alle 8 Ecken – gedreht konservativ)
export function weltBox(b: Box, m: Matrix4): Box {
  return huelle(Array.from({ length: 8 }, (_, i) => {
    const p = anwenden(m, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
    return { min: p, max: p };
  }));
}
// Index der Weltachse, zu der die Richtung parallel ist (|a · e| > 0,9999), sonst null
export function achsIndex(a: Vec3, tol = ACHS_PARALLEL): 0 | 1 | 2 | null {
  const e = einheit(a);
  for (const i of [0, 1, 2] as const) if (Math.abs(e[i]) > tol) return i;
  return null;
}
const abstandZurGeraden = (p: Vec3, a: Vec3, richtung: Vec3) => {
  const d = minus(p, a), r = einheit(richtung);
  const t = punkt(d, r);
  return laenge([d[0] - t * r[0], d[1] - t * r[1], d[2] - t * r[2]]);
};

// ── Auto-Box aus einem Klick ─────────────────────────────────────────────────────────────────────────────

export interface KlickQuelle {
  info: Pick<Info, "flaechen" | "kanten">; // LOKAL, vom Original-Handle (die Tags des Klicks gehören dazu)
  platzierung: Matrix4;
  netz?: Pick<Netz, "positionen" | "indizes" | "flaechen" | "kanten"> | null; // lokal, „vorschau“
}
export interface Klick {
  p: Vec3; // Welt, nach Fang
  fang?: string;
  tag?: number; // Fläche oder Kante des Original-Handles
  // false: der Punkt ist kein echter Klick (vorgewählte Fläche → ihr Schwerpunkt) – dann zählen Fang „Zentrum“ und
  // die 1,5-mm-Nähe nicht, nur eine getroffene Kreiskante macht einen Lochrand
  naehe?: boolean;
}
export type KlickArt = "zylinder" | "lochrand" | "flaeche" | "kante" | "punkt";
export interface KlickBox {
  box: Box;
  art: KlickArt;
}

interface WeltKreis {
  kante: KantenInfo;
  mitte: Vec3;
  normale: Vec3;
  radius: number;
}
function weltKreise(q: KlickQuelle): WeltKreis[] {
  const s = massstab(q.platzierung);
  return q.info.kanten.flatMap((e) => (e.kreis ? [{ kante: e, mitte: anwenden(q.platzierung, e.kreis.mitte), normale: einheit(richtungWelt(q.platzierung, e.kreis.normale)), radius: e.kreis.radius * s }] : []));
}

// Box um eine Zylinder- oder Kegelfläche mit weltparalleler Achse: quer 2·(r + Rand) exakt um die Achse (Kegel: der
// größere Radius), längs aus den Kreiskanten mit gleicher Achse (Zylinder: und gleichem Radius) innerhalb der
// Fläche ± Rand. `achse.punkt` taugt für die Länge nicht – beim gebohrten Loch liegt er am Fuß des Werkzeugs (z −1).
// Rückfall für die Länge: Netzbereich der Fläche. null: Achse nicht weltparallel oder nichts bekannt.
function zylinderBox(f: FlaechenInfo, q: KlickQuelle, rand: number): Box | null {
  const a = f.achse;
  if (!a) return null;
  const M = q.platzierung, s = massstab(M);
  const aw = einheit(richtungWelt(M, a.richtung));
  const ax = achsIndex(aw);
  if (ax === null) return null;
  const pw = anwenden(M, a.punkt);
  const fh = q.netz ? flaechenHuellen(q.netz, M).get(f.tag) : undefined;
  const kreise = weltKreise(q).filter(
    (k) =>
      Math.abs(punkt(k.normale, aw)) > ACHS_PARALLEL &&
      abstandZurGeraden(k.mitte, pw, aw) < 1e-4 * Math.max(1, s) &&
      (f.typ !== "zylinder" || Math.abs(k.radius - a.radius * s) <= 1e-6 * Math.max(1, a.radius * s)) &&
      (!fh || (k.mitte[ax] >= fh.min[ax] - 1e-3 && k.mitte[ax] <= fh.max[ax] + 1e-3)),
  );
  let t0: number, t1: number;
  if (kreise.length) [t0, t1] = [Math.min(...kreise.map((k) => k.mitte[ax])), Math.max(...kreise.map((k) => k.mitte[ax]))];
  else if (fh) [t0, t1] = [fh.min[ax], fh.max[ax]];
  else return null;
  // Ein Ende ohne Kreiskante (Kegelspitze, schräg abgeschnittener Zylinder): dort reicht die Fläche weiter als die
  // Kreise – der Netzbereich ergänzt dieses Ende (die Kreiswerte bleiben exakt, wo sie die Fläche begrenzen)
  if (fh && kreise.length) {
    if (fh.min[ax] < t0 - 1e-3) t0 = fh.min[ax];
    if (fh.max[ax] > t1 + 1e-3) t1 = fh.max[ax];
  }
  let r = a.radius * s;
  if (f.typ === "kegel") {
    // Radius wächst längs der Achse um tan(halbwinkel) je mm; an beiden Enden ausrechnen, der größere zählt
    const tan = Math.tan(((a.halbwinkel ?? 0) * Math.PI) / 180);
    const tp = pw[ax], vz = Math.sign(aw[ax]);
    r = Math.max(...[t0, t1].map((t) => Math.abs(a.radius * s + (t - tp) * vz * tan)), ...kreise.map((k) => k.radius));
  }
  const box: Box = { min: [0, 0, 0], max: [0, 0, 0] };
  for (let i = 0; i < 3; i++) {
    if (i === ax) [box.min[i], box.max[i]] = [t0 - rand, t1 + rand];
    else [box.min[i], box.max[i]] = [pw[i] - r - rand, pw[i] + r + rand];
  }
  return box;
}

// Lochrand: die getroffene Kante ist ein Kreis, oder der Punkt trägt den Fang „Zentrum“ einer Kreiskante DIESES
// Körpers, oder er liegt höchstens 1,5 mm neben einer Kreiskante (in ihrer Ebene). Nur weltparallele Kreise.
function lochrandKreis(k: Klick, q: KlickQuelle): WeltKreis | null {
  const kreise = weltKreise(q).filter((c) => achsIndex(c.normale) !== null);
  const getroffen = k.tag !== undefined ? kreise.find((c) => c.kante.tag === k.tag) : undefined;
  if (getroffen) return getroffen;
  if (k.naehe === false) return null;
  if (k.fang === "Zentrum") {
    // Der Fang liefert den Mittelpunkt aus dem Netz (float32): Toleranz relativ zur Größe der Koordinaten
    const tol = 1e-3 + 1e-6 * Math.max(...k.p.map(Math.abs));
    const z = kreise.find((c) => laenge(minus(k.p, c.mitte)) < tol);
    if (z) return z;
  }
  let beste: WeltKreis | null = null, bestD = Infinity;
  for (const c of kreise) {
    const d = minus(k.p, c.mitte);
    if (Math.abs(punkt(c.normale, d)) >= 0.01) continue;
    const neben = Math.abs(laenge(d) - c.radius);
    if (neben <= LOCHRAND_FANG && neben < bestD) [beste, bestD] = [c, neben];
  }
  return beste;
}

// Zylinderfläche zu einem Lochrand: gleiche Achse, gleicher Radius, und (mit Netz) die Kreisebene liegt in ihr
function zylinderZuKreis(c: WeltKreis, q: KlickQuelle): FlaechenInfo | null {
  const M = q.platzierung, s = massstab(M);
  const ax = achsIndex(c.normale);
  const huellen = q.netz ? flaechenHuellen(q.netz, M) : null;
  for (const f of q.info.flaechen) {
    if (f.typ !== "zylinder" || !f.achse) continue;
    const aw = einheit(richtungWelt(M, f.achse.richtung));
    if (Math.abs(punkt(aw, c.normale)) <= ACHS_PARALLEL) continue;
    if (Math.abs(f.achse.radius * s - c.radius) > 1e-6 * Math.max(1, c.radius)) continue;
    if (abstandZurGeraden(c.mitte, anwenden(M, f.achse.punkt), aw) >= 1e-4 * Math.max(1, s)) continue;
    const h = huellen?.get(f.tag);
    if (h && ax !== null && (c.mitte[ax] < h.min[ax] - 1e-3 || c.mitte[ax] > h.max[ax] + 1e-3)) continue;
    return f;
  }
  return null;
}

function kantenHuelle(q: KlickQuelle, tag: number): Box | null {
  const e = q.netz?.kanten.find((x) => x.tag === tag);
  const pts: Vec3[] = [];
  if (e) for (let i = 0; i + 2 < e.punkte.length; i += 3) pts.push(anwenden(q.platzierung, [e.punkte[i], e.punkte[i + 1], e.punkte[i + 2]]));
  else {
    const k = q.info.kanten.find((x) => x.tag === tag);
    if (!k) return null;
    pts.push(...[k.a, k.b, k.mitte].map((p) => anwenden(q.platzierung, p)));
  }
  return pts.length ? huelle(pts.map((p) => ({ min: p, max: p }))) : null;
}

// Je Achse: ist die Ausdehnung (samt 2·Rand) größer als maxKante, gilt [p ± maxKante/2] – die lange Deckellippe
function klemmen(b: Box, p: Vec3, maxKante: number): Box {
  const n = boxKopie(b);
  for (let i = 0; i < 3; i++) if (n.max[i] - n.min[i] > maxKante + 1e-9) [n.min[i], n.max[i]] = [p[i] - maxKante / 2, p[i] + maxKante / 2];
  return n;
}

// Auto-Box aus einem Klick auf einen Körper: Zylinder-/Kegelfläche mit weltparalleler Achse → Lochrand (Fang
// „Zentrum“, 1,5-mm-Nähe, Kreiskante) → Hüllquader der Fläche bzw. Kante ± Rand → Punkt ± Rand.
export function boxAusKlick(k: Klick, q: KlickQuelle, rand: number, maxKante = MAX_KANTE): KlickBox {
  const flaeche = k.tag !== undefined ? q.info.flaechen.find((f) => f.tag === k.tag) : undefined;
  const kante = !flaeche && k.tag !== undefined ? q.info.kanten.find((e) => e.tag === k.tag) : undefined;
  const fertig = (art: KlickArt, b: Box): KlickBox => ({ box: klemmen(b, k.p, maxKante), art });
  if (flaeche && (flaeche.typ === "zylinder" || flaeche.typ === "kegel")) {
    const z = zylinderBox(flaeche, q, rand);
    if (z) return fertig("zylinder", z);
  }
  const c = lochrandKreis(k, q);
  if (c) {
    const zyl = zylinderZuKreis(c, q);
    const z = zyl && zylinderBox(zyl, q, rand);
    if (z) return fertig("lochrand", z);
    // ohne passende Zylinderfläche: quer um den Kreis, längs die Kreisebene ± Rand
    const ax = achsIndex(c.normale);
    const zone: Box = { min: [0, 0, 0], max: [0, 0, 0] };
    for (let i = 0; i < 3; i++) [zone.min[i], zone.max[i]] = i === ax ? [c.mitte[i], c.mitte[i]] : [c.mitte[i] - c.radius, c.mitte[i] + c.radius];
    return fertig("lochrand", wachsen(zone, rand));
  }
  const h = flaeche ? (q.netz ? flaechenHuellen(q.netz, q.platzierung).get(flaeche.tag) : undefined) ?? weltBox({ min: flaeche.mitte, max: flaeche.mitte }, q.platzierung) : kante ? kantenHuelle(q, kante.tag) : null;
  if (h) return fertig(flaeche ? "flaeche" : "kante", wachsen(h, rand));
  return fertig("punkt", wachsen({ min: k.p, max: k.p }, rand));
}

// ── Welche Fläche trägt den Klickpunkt? ──────────────────────────────────────────────────────────────────

// Nächster Punkt eines Dreiecks zu p (Ericson, „Real-Time Collision Detection“ 5.1.5)
function naechsterImDreieck(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = minus(b, a), ac = minus(c, a), ap = minus(p, a);
  const d1 = punkt(ab, ap), d2 = punkt(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = minus(p, b), d3 = punkt(ab, bp), d4 = punkt(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return plus(a, mal(ab, d1 / (d1 - d3)));
  const cp = minus(p, c), d5 = punkt(ab, cp), d6 = punkt(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return plus(a, mal(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return plus(b, mal(minus(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const n = 1 / (va + vb + vc);
  return plus(a, plus(mal(ab, vb * n), mal(ac, vc * n)));
}
const boxAbstand = (p: Vec3, b: Box) => Math.hypot(...[0, 1, 2].map((i) => Math.max(b.min[i] - p[i], 0, p[i] - b.max[i])));

// Die Fläche, auf der ein Klickpunkt liegt (Welt; Netz „vorschau“ des Originals mit Platzierung): die angegebene,
// wenn sie höchstens `tol` entfernt ist (Vorrang für den Treffer der Ansicht), sonst die nächste innerhalb `tol`,
// sonst null. tol = max(0,05; 2 × Sehnentoleranz des Netzes) – der Klick liegt auf dem feineren Anzeige-Netz.
export function flaecheAmPunkt(p: Vec3, netz: Pick<Netz, "positionen" | "indizes" | "flaechen" | "toleranz">, m: Matrix4, bevorzugt?: number): number | null {
  const tol = Math.max(0.05, 2 * netz.toleranz * massstab(m));
  const huellen = flaechenHuellen(netz, m);
  const pos = netz.positionen;
  const ecke = (i: number): Vec3 => anwenden(m, [pos[netz.indizes[i] * 3], pos[netz.indizes[i] * 3 + 1], pos[netz.indizes[i] * 3 + 2]]);
  const abstand = (f: Netz["flaechen"][number], grenze: number): number => {
    const h = huellen.get(f.tag);
    if (!h || boxAbstand(p, h) > grenze) return Infinity;
    let best = Infinity;
    for (let i = f.start; i + 2 < f.start + f.anzahl; i += 3) best = Math.min(best, laenge(minus(p, naechsterImDreieck(p, ecke(i), ecke(i + 1), ecke(i + 2)))));
    return best;
  };
  const vorrang = bevorzugt !== undefined ? netz.flaechen.find((f) => f.tag === bevorzugt) : undefined;
  if (vorrang && abstand(vorrang, tol) <= tol) return bevorzugt!;
  let beste: number | null = null, bestD = tol;
  for (const f of netz.flaechen) {
    const d = abstand(f, bestD);
    if (d <= bestD) [beste, bestD] = [f.tag, d];
  }
  return beste;
}

// ── Quellen ──────────────────────────────────────────────────────────────────────────────────────────────

export type Quelle = Koerper | Netzkoerper;
// Ist das Objekt ein Ausschnitt? Alles in der Gruppe „Ausschnitte“
export function ausschnittGruppen(s: Pick<Szene, "gruppen">): Set<string> {
  return new Set(s.gruppen.filter((g) => istAusschnittGruppe(g.name)).map((g) => g.id));
}
export const istAusschnitt = (o: SzObjekt, gruppen: ReadonlySet<string>): boolean => o.gruppe !== undefined && gruppen.has(o.gruppe);
const quelleOk = (o: SzObjekt | undefined, gruppen: ReadonlySet<string>): o is Quelle => (o?.art === "koerper" || o?.art === "netz") && o.sichtbar && !o.gesperrt && !istAusschnitt(o, gruppen);
// Quellen: gewählte Körper und Netzkörper (sichtbar, nicht gesperrt), sonst alle sichtbaren, nicht gesperrten.
// Ausschnitte selbst nie. `gewaehlt`: die Wahl kam aus der Auswahl.
export function kandidaten(s: Pick<Szene, "objekte" | "gruppen">, auswahl: readonly string[]): { quellen: Quelle[]; gewaehlt: boolean } {
  const gruppen = ausschnittGruppen(s);
  const gewaehlt = auswahl.map((id) => s.objekte.get(id)).filter((o): o is Quelle => quelleOk(o, gruppen));
  if (gewaehlt.length) return { quellen: gewaehlt, gewaehlt: true };
  return { quellen: [...s.objekte.values()].filter((o): o is Quelle => quelleOk(o, gruppen)), gewaehlt: false };
}
// Warum ein Objekt keine Quelle ist (Klick auf es wird abgelehnt)
export function keineQuelleGrund(o: SzObjekt | undefined, s: Pick<Szene, "gruppen">, gewaehlt: boolean): string {
  if (!o) return tr("Kein Körper getroffen");
  if (o.art !== "koerper" && o.art !== "netz") return tr`„${o.name}“ ist kein Körper`;
  if (istAusschnitt(o, ausschnittGruppen(s))) return tr`„${o.name}“ ist schon ein Ausschnitt`;
  if (o.gesperrt) return tr`„${o.name}“ ist gesperrt`;
  if (!o.sichtbar) return tr`„${o.name}“ ist ausgeblendet`;
  if (gewaehlt) return tr`„${o.name}“ ist nicht ausgewählt – nur die gewählten Körper werden geschnitten`;
  return tr`„${o.name}“ wird übergangen`;
}

// Was der Plan von einer B-Rep-Quelle in Weltlage braucht (aus info und Netz der Weltquelle)
export interface QuelleGeo {
  id: string;
  name: string;
  min: Vec3;
  max: Vec3;
  volumen: number;
  flaechen: readonly AchsFlaeche[];
}
export function quelleGeo(id: string, name: string, info: Pick<Info, "min" | "max" | "flaechen" | "volumen">, huellen?: ReadonlyMap<number, Box>): QuelleGeo {
  return { id, name, min: [...info.min], max: [...info.max], volumen: info.volumen, flaechen: achsFlaechen(info, huellen) };
}

// Schnittbox einer Quelle: Ebenen-Fang (keine Restwand unter der Mindestwand) und ε-Band
export interface QuellPlan {
  box: Box;
  fest: boolean[];
  gefangen: Gefangen[];
}
export function quellPlan(box: Box, q: Pick<QuelleGeo, "min" | "max" | "flaechen">): QuellPlan {
  const f = ebenenFang(box, q.flaechen, { fangXY: MIN_WAND, fangZ: FANG_Z, aus: [false, false, false, false, false, false], koerper: { min: q.min, max: q.max } });
  return { box: f.box, fest: f.fest, gefangen: f.gefangen };
}

// ── Ablage ───────────────────────────────────────────────────────────────────────────────────────────────

// Platzierungen (reine Verschiebungen: Einbaulage, nicht gedreht) der Stücke: eine Reihe ab x = Szene x_max + 15, vorn
// bündig, 6 mm Abstand, auf dem Boden (z-min 0). `box` = Welt-Hülle des geschnittenen Stücks; ohne Szene beginnt die
// Reihe im Ursprung.
export function ablage(szene: Box | null, stuecke: readonly { id: string; box: Box }[]): Matrix4[] {
  return ablageRechts(szene, stuecke.map((s) => ({ id: s.id, min: s.box.min, max: s.box.max })), { abstand: ABSTAND, luecke: LUECKE }).map((p) => p.matrix);
}

// ── Texte ────────────────────────────────────────────────────────────────────────────────────────────────

export const hinweisFrage1 = tr("Stelle anklicken – Fläche, Lochrand, Kante oder Punkt");
export const hinweisFrage2 = (b: Box) => tr`Ausschnitt ${massText(b)} mm – Enter löst ihn heraus · Klick: neue Stelle · Klick ins Leere: Mitte`;
export const boxZeile = (b: Box, rand: number) => tr`${massText(b)} mm · Rand ${zahl(rand)}`;
export const volumenText = (v: number) => `${zahl(v / 1000)} cm³`;

// ── Skript-Hilfe (Terminal/MCP; Zeile in befehle/skript.ts) ──────────────────────────────────────────────
// Jedes Beispiel ist ein Test (scripts/ausschnitt-test.ts, fern-befehl-test.ts). Volumen und Hülle analytisch: die
// Stücke liegen in einer Reihe ab x = 40 + 15 rechts neben der Platte, vorn bündig (y = 0), auf dem Boden.

const quader = (masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: ["@0,0,0", masse, hoehe], auswaehlen: true });
// M3-Durchgangsloch mit der Startwert-Zugabe: ISO 273 mittel 3,4 + 0,2 = 3,6 (daten/normteile.ts lochMasse)
const M3 = 3.6;
const beispiele: SkriptBeispiel[] = [
  {
    aufbau: [quader("40 40", "10")],
    antworten: ["@20,20,5", "14 14 12", "fertig"],
    ergebnis: tr("Platte 40 × 40 × 10: Ausschnitt 14 × 14 × 10 um (20, 20) rechts neben der Platte"),
    erwartet: { neu: 1, volumen: 1960, min: [55, 0, 0], max: [69, 14, 10] },
  },
  {
    aufbau: [quader("40 40", "10"), { id: "koerper.bohrung", antworten: ["groesse=M3", "typ=durchgang", "passung=normal", "tropfen=auto", "@20,20,10", "fertig"] }],
    antworten: ["@20,20,5", "14 14 12", "fertig"],
    ergebnis: tr`M3-Bohrung (Ø${zahl(M3)}): Ausschnitt 14 × 14 × 10 mit dem ganzen Loch`,
    erwartet: { neu: 1, volumen: 1960 - Math.PI * (M3 / 2) ** 2 * 10, min: [55, 0, 0], max: [69, 14, 10] },
  },
];
export const AUSSCHNITT_SKRIPT: SkriptHilfe = {
  vorher: tr("Körper in der Szene. Gewählte Körper (auswahl {objekte}) werden allein geschnitten; sonst alle sichtbaren, nicht gesperrten (auch Netzkörper)"),
  ablauf: [
    tr("Stelle: „@x,y,z|objekt|tag“ wie ein Klick (Zylinder-/Kegelfläche → Box quer um die Achse, Lochrand, sonst Hülle der Fläche/Kante ± Rand, höchstens 40 mm je Achse) – oder „@x,y,z“ ohne Objekt: Vorgabe-Box 25 × 25 × 15 um den Punkt"),
    tr("Schleife bis „fertig“: Maße „Breite Tiefe Höhe“ um die Box-Mitte („_“ = bleibt); rand (3 · 4 · 5,5 · 8 · 10), hoehe (Box-Z = ganze Höhe ± 1); ein weiterer Punkt setzt die Stelle neu"),
    tr("„fertig“ legt je getroffenem Körper ein Stück „Ausschnitt n · <Körper>“ (normaler, flacher Körper, Gruppe „Ausschnitte“) in Einbaulage rechts neben die Szene, auf den Boden – EIN Schritt"),
  ],
  hinweise: [
    tr("Netzkörper werden über den Netz-Kern geschnitten, das Stück bleibt ein Netz"),
    tr("Warnungen (zerfällt, Überschneidung) und das Volumen je Stück stehen in der Info der Anforderung"),
    tr("Exportieren: export.datei {pfad, ids: [die neuen Stücke]}"),
  ],
  beispiele,
};
export const AUSSCHNITTE_ENTFERNEN_SKRIPT: SkriptHilfe = {
  ablauf: [tr("Keine Fragen – entfernt alle Ausschnitte (Gruppe „Ausschnitte“) samt Gruppe als EINEN Schritt")],
  beispiele: [
    {
      aufbau: [quader("40 40", "10"), { id: BEFEHL, antworten: ["@20,20,5", "14 14 12", "fertig"] }],
      antworten: [],
      ergebnis: tr("Der eine Ausschnitt ist weg, die Platte bleibt"),
      erwartet: { entfernt: 1, neu: 0, geaendert: 0 },
    },
    { aufbau: [quader("40 40", "10")], antworten: [], ergebnis: tr("Ohne Ausschnitte: nichts geändert, nur eine Meldung"), erwartet: { entfernt: 0, geaendert: 0, meldung: tr("Keine Ausschnitte") } },
  ],
};
