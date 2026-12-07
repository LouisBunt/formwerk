// STL-Zerleger – die Rechnung mit manifold-3d (läuft im Netz-Worker über netz/logik.ts „zerlegen“ und direkt in Node):
// 1. Netz in Weltlage an den Schnittebenen des Plans zerteilen (splitByPlane nach `plan.baum` – Gitter: X, dann Y,
//    dann Z; versetzte Fugen: erst die Schichten, dann je Schicht ihr Raster; beide Seiten einer Ebene aus derselben
//    Rechnung, die Schnittflächen sind deckungsgleich).
// 2. Jede Zelle in ihre Zusammenhangsteile zerlegen (decompose) – jedes wird ein eigenes Teil (genau ein Körper).
// 3. Drucklage je Teil: die achsgleiche Drehung, die die größte ebene Auflage aufs Bett legt und ins nutzbare Bett
//    passt (Gleichstand: niedriger, dann die Schnittfläche der Mittelebene, dann wie in der Szene). Schnittflächen sind
//    eben – bei organischen Netzen liegen sie unten („Schnittfläche aufs Bett“), bei Quadern die größte
//    Seite; die Hälften einer Platte liegen auf der Mittelebene, nicht auf der gleich großen Außenseite.
// 4. Dübelkanäle über den Armierungs-Planer: Profil und Zugabe aus der Lochachse in Drucklage (kanalMass, „wie Szene“:
//    waagrecht → Tropfen mit Spitze nach oben, liegend; sonst rund, stehend), Stücke als KanalStueck → stueckWerkzeug
//    → Polyhole-Netz (werkzeugnetz.ts). Runde Löcher: 45°-Einführfase; nach oben endend: Kegelspitze statt Decke.
//    Alle Kanäle eines Teils in EINEM difference; danach: ein Körper, ΔV ≈ Σ V(Kanal) (Durchbruch fiele auf).
//    Jede Dübelseite rechnet mit dem Maß ihrer Ø-Stufe (plan.stufen).
// 4b. 1.1 Stabkanal (plan.stab): die Werkzeuge des Armierungs-Planers (Welt) vorher von jedem Teil abziehen, das sie
//    berühren; der Anteil je Teil wird gemessen, Σ Anteile ≈ Volumen analytisch (± 3 %, sonst bricht er durch).
// 5. Bilanz (Abnahme): Σ V(Teile) + Σ V(Kanäle, analytisch) + V(Stabkanal, analytisch) = V(Original) ± 1e-3·V.
// Jedes manifold-Objekt wird freigegeben (delete), auch bei Fehlern und Abbruch.

import { NEIGUNG_TROPFEN, lochSystem, UEBERSTAND } from "../werkzeuge/bohrgeometrie.ts";
import { anordnen, type Einheit, flachMatrix } from "../daten/ablage.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { alsManifold, ausManifold, fehlerUebersetzen, type ManifoldModul } from "../netz/manifold.ts";
import { aufbereiten } from "../netz/netz.ts";
import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import { kanalMass, type KanalStueck, type ProfilArt, stueckWerkzeug, zahl } from "../werkzeuge/armierung-plan.ts";
import { anwenden, EINS, matMal, verschiebung } from "../werkzeuge/mathe.ts";
import { werkzeugNetz } from "../werkzeuge/werkzeugnetz.ts";
import { type Achse, type Duebel, type Teilung, ZERLEGER_START, type ZerlegerMass, type ZerlegerPlan } from "./plan.ts";
import { tr } from "../sprache/sprache.ts";

type Manifold = InstanceType<ManifoldModul["Manifold"]>;

export interface Drucklage {
  unten: Vec3; // Weltrichtung, die aufs Bett zeigt
  drehung: Matrix4; // starre Drehung (det +1, achsgleich): Welt → Drucklage (ohne Verschiebung)
  groesse: Vec3; // Maße in Drucklage
  flaeche: number; // ebene Auflage (mm²)
  passt: boolean;
}
export interface TeilLoch {
  duebel: number; // Duebel.nr
  seite: 0 | 1;
  profil: ProfilArt;
  D: number;
  tiefe: number;
  volumen: number; // analytisch, im Material
}
export interface ZerlegerTeil {
  nr: number; // 1 … n
  zelle: number;
  netz: NetzDaten; // Welt (zusammengebaut), mit Kanälen
  volumen: number;
  volumenRoh: number; // vor den Kanälen
  kanalAnalytisch: number;
  kanalGemessen: number;
  stab: number; // 1.1: Anteil des Stabkanals (gemessen)
  min: Vec3;
  max: Vec3;
  lage: Drucklage;
  loecher: TeilLoch[];
}
export interface ZerlegerBilanz {
  original: number;
  teile: number;
  kanaeleAnalytisch: number;
  kanaeleGemessen: number;
  stabAnalytisch: number; // 1.1: Stabkanal (0 ohne Stab)
  stabGemessen: number;
  abweichung: number; // original − teile − kanäle − Stabkanal (analytisch)
  grenze: number; // 1e-3 · original
  ok: boolean;
}
export interface ZerlegerErgebnis {
  teile: ZerlegerTeil[];
  fehler: string[];
  warnungen: string[];
  bilanz: ZerlegerBilanz;
}

const einheitsVektor = (a: Achse, s = 1): Vec3 => [a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0];
// Rz(90°): x → y, y → −x (wie daten/ablage.ts)
const RZ90: Matrix4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const drehe = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
const transponiert = (m: Matrix4): Matrix4 => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];

function huelleVon(p: Float32Array): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      if (p[i + a] < min[a]) min[a] = p[i + a];
      if (p[i + a] > max[a]) max[a] = p[i + a];
    }
  return { min, max };
}

// ── Drucklage ────────────────────────────────────────────────────────────────────────────────────────────────
const RICHTUNGEN: readonly Vec3[] = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]]; // −Z zuerst = wie in der Szene
const EBEN = Math.cos((0.5 * Math.PI) / 180); // Dreieck ⊥ Richtung bis 0,5°
const AUFLAGE = 0.01; // mm: so nah an der äußersten Ebene zählt ein Dreieck zur Auflage

/** Ebene Auflagefläche je Richtung (−Z, +Z, −Y, +Y, −X, +X): Dreiecke, deren Normale ≤ 0,5° von der Richtung abweicht
 *  und die ganz in der äußersten Ebene in dieser Richtung liegen. */
export function auflageFlaechen(n: NetzDaten): number[] {
  const P = n.positionen, I = n.indizes;
  const { min, max } = huelleVon(P);
  const A = [0, 0, 0, 0, 0, 0];
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 0)) continue;
    const nn = [nx / l, ny / l, nz / l];
    for (let r = 0; r < 6; r++) {
      const ax = r >> 1 === 0 ? 2 : r >> 1 === 1 ? 1 : 0, s = r & 1 ? 1 : -1;
      if (nn[ax] * s < EBEN) continue;
      const ziel = s > 0 ? max[ax] : min[ax];
      if (Math.abs(P[a + ax] - ziel) <= AUFLAGE && Math.abs(P[b + ax] - ziel) <= AUFLAGE && Math.abs(P[c + ax] - ziel) <= AUFLAGE) A[r] += l / 2;
    }
  }
  return A;
}

/** Drucklage (siehe Kopf, Schritt 3). `nutz`: nutzbares Bett X, Y, Z. `bevorzugt`: Richtung „unten“, die bei
 *  Gleichstand (Auflage und Höhe) vorgeht – 1.1 die Schnittfläche der Mittelebene („Schnittfläche
 *  aufs Bett“; Prüffund: bei Platten lag die untere Hälfte sonst auf der gleich großen Außenseite). */
export function drucklage(n: NetzDaten, nutz: Vec3, bevorzugt?: Vec3): Drucklage {
  const { min, max } = huelleVon(n.positionen);
  const groesse: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const A = auflageFlaechen(n);
  const kandidaten: Drucklage[] = [];
  RICHTUNGEN.forEach((d, r) => {
    for (const z90 of [false, true]) {
      const R = z90 ? matMal(RZ90, flachMatrix(d, -1)) : flachMatrix(d, -1);
      const g = drehe(R, groesse).map(Math.abs) as Vec3;
      kandidaten.push({ unten: d, drehung: R, groesse: g, flaeche: A[r], passt: g[0] <= nutz[0] + 1e-6 && g[1] <= nutz[1] + 1e-6 && g[2] <= nutz[2] + 1e-6 });
    }
  });
  const passend = kandidaten.filter((k) => k.passt);
  const wahl = passend.length ? passend : kandidaten;
  const amax = Math.max(...wahl.map((k) => k.flaeche));
  const breit = wahl.filter((k) => k.flaeche >= 0.99 * amax - 1e-9);
  const hmin = Math.min(...breit.map((k) => k.groesse[2]));
  const niedrig = breit.filter((k) => k.groesse[2] <= hmin + 1e-6);
  // Reihenfolge der Kandidaten entscheidet den Rest – nach der bevorzugten Richtung
  return (bevorzugt && niedrig.find((k) => k.unten.every((x, a) => x === bevorzugt[a]))) || niedrig[0];
}

/** Liegt die Zelle an der Mittelebene, die Richtung zu ihr („unten“ in Drucklage: die Schnittfläche aufs Bett). */
export function mittelebeneUnten(plan: Pick<ZerlegerPlan, "mittelebene" | "zellen">, zelle: number): Vec3 | undefined {
  const m = plan.mittelebene, z = plan.zellen[zelle];
  if (!m || !z) return undefined;
  if (z.max[m.achse] === m.lage) return einheitsVektor(m.achse, 1);
  if (z.min[m.achse] === m.lage) return einheitsVektor(m.achse, -1);
  return undefined;
}

// ── Kanäle ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Kanalstücke einer Dübelseite (Achskoordinaten, t = 0 auf der Schnittfläche) und ihr Volumen im Material
 *  (analytisch, Kreis bzw. Tropfen): Schaft, Einführfase (rund), Kegelspitze (rund, nach oben endend). */
export function lochStuecke(m: ZerlegerMass, tiefe: number, achseDruck: Vec3): { stuecke: KanalStueck[]; profil: ProfilArt; D: number; volumen: number } {
  const km = kanalMass(m.d, m.s, "szene", { achse: achseDruck, zugabeStehend: m.stehend.z, zugabeLiegend: m.liegend.z });
  const r = km.r, f = m.fase;
  const st: KanalStueck[] = [{ form: "kanal", profil: km.profil, r, von: -UEBERSTAND, bis: tiefe }];
  let V: number;
  if (km.profil === "tropfen") V = ((3 * Math.PI) / 4 + 1) * r * r * tiefe;
  else {
    V = Math.PI * r * r * tiefe;
    if (f > 0) {
      st.push({ form: "kegel", r1: r + f + UEBERSTAND, r2: r, von: -UEBERSTAND, bis: f, rolle: "fase" });
      V += Math.PI * (((r + f) ** 3 - r ** 3) / 3 - r * r * f); // ∫₀^f π((r + f − t)² − r²) dt
    }
    if (m.kegelende && achseDruck[2] >= NEIGUNG_TROPFEN) {
      st.push({ form: "kegel", r1: r, r2: 0, von: tiefe, bis: tiefe + r, rolle: "kegelende" });
      V += (Math.PI * r * r * r) / 3;
    }
  }
  return { stuecke: st, profil: km.profil, D: km.D, volumen: V };
}

// Liegt p im geschlossenen Netz? (Strahl in schräger Richtung, Paritätsregel)
function punktInnen(n: NetzDaten, p: Vec3): boolean {
  const d: Vec3 = [0.5773502691896258, 0.5773502691896257, 0.5773502691896259 + 1e-7];
  const P = n.positionen, I = n.indizes;
  let innen = false;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-14) continue;
    const s = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
    const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    if ((e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 0) innen = !innen;
  }
  return innen;
}

// Hüllen-Manifold mit umgedrehter Windung (Hohlraumhülle → Körper gleicher Form)
function gewendet(M: ManifoldModul, m: Manifold): Manifold {
  const g = m.getMesh();
  const tv = new Uint32Array(g.triVerts);
  for (let t = 0; t < tv.length; t += 3) [tv[t + 1], tv[t + 2]] = [tv[t + 2], tv[t + 1]];
  const n = g.numProp;
  const p = new Float32Array((g.vertProperties.length / n) * 3);
  for (let i = 0, j = 0; i < g.vertProperties.length; i += n, j += 3) (p[j] = g.vertProperties[i]), (p[j + 1] = g.vertProperties[i + 1]), (p[j + 2] = g.vertProperties[i + 2]);
  return new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: p, triVerts: tv }));
}

// Zahl der Körper (Zusammenhangsteile mit V > 0; Hohlraumhüllen zählen nicht)
function koerperZahl(m: Manifold): number {
  const t = m.decompose();
  const n = t.filter((x) => x.volume() > 1e-6).length;
  for (const x of t) x.delete();
  return n;
}

// Schalen, die sich durchdringen (zusammengesteckte STL-Modelle): jede Schale würde ein eigenes Teil, die Teile
// überlappten, und die Bilanz merkte nichts (beide Seiten zählen die Überlappung doppelt). Vereinigung < Summe der
// Körper → die Vereinigung zurück (1.2: selbst vereinen statt Fehler); sonst null. Getrennte oder sich nur
// berührende Schalen haben Vereinigung = Summe. Ein Körper ist eine Außenhülle ohne die Hohlräume, die in ihr liegen
// (ein loses Teil in einem geschlossenen Hohlraum durchdringt nichts – die Außenhülle allein wäre
// aber massiv). Hohlraumhüllen ohne Außenhülle zählen nicht. Die Booleans laufen nur bei mehreren Körpern.
function durchdringungVereint(M: ManifoldModul, original: Manifold, abbruch: () => void = () => {}): { vereint: Manifold; doppelt: number } | null {
  const lebend: Manifold[] = [];
  const neu = <T extends Manifold>(m: T): T => (lebend.push(m), m);
  try {
    const schalen = original.decompose().map(neu);
    const voll = schalen.filter((x) => x.volume() > 1e-6);
    if (voll.length < 2) return null;
    abbruch();
    const box = (m: Manifold) => m.boundingBox();
    const drin = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => [0, 1, 2].every((n) => a.min[n] >= b.min[n] - 1e-9 && a.max[n] <= b.max[n] + 1e-9);
    // Hohlräume gewendet (als Vollkörper), jeder zur kleinsten Außenhülle, in der er ganz liegt
    const abzug = new Map<Manifold, Manifold[]>();
    const nachGroesse = [...voll].sort((a, b) => a.volume() - b.volume());
    for (const h of schalen.filter((x) => x.volume() < -1e-6)) {
      const g = ausManifold(h);
      for (let i = 0; i < g.indizes.length; i += 3) [g.indizes[i + 1], g.indizes[i + 2]] = [g.indizes[i + 2], g.indizes[i + 1]];
      const innen = neu(alsManifold(M, g));
      const vInnen = innen.volume();
      const aussen = nachGroesse.find((x) => x.volume() > vInnen && drin(box(innen), box(x)) && neu(M.Manifold.intersection([x, innen])).volume() >= vInnen * (1 - 1e-6) - 1e-9);
      if (aussen) abzug.set(aussen, [...(abzug.get(aussen) ?? []), innen]);
    }
    abbruch();
    const koerper = voll.map((x) => (abzug.has(x) ? neu(M.Manifold.difference([x, ...abzug.get(x)!])) : x));
    const summe = koerper.reduce((s, x) => s + x.volume(), 0);
    const u = neu(M.Manifold.union(koerper));
    const doppelt = summe - u.volume();
    if (!(doppelt > Math.max(1e-6 * summe, 1e-3))) return null;
    lebend.splice(lebend.indexOf(u), 1);
    return { vereint: u, doppelt };
  } finally {
    for (const m of lebend) m.delete();
  }
}
/** Hinweistext zu vereinten Schalen (Rechnung und Befehl) */
export const schalenHinweis = (name: string, doppelt: number) => tr`„${name}“: Schalen, die sich durchdringen (${zahl(doppelt, doppelt < 10 ? 2 : 0)} mm³ doppelt), wurden vor dem Zerlegen vereint`;

/** Für den Befehl, vor dem Planen: ein Netz aus Schalen, die sich durchdringen, als vereintes Netz – Plan (Dübel,
 *  Stab, Volumen) und Rechnung sehen dann denselben Körper. `netz: null`: nichts zu vereinen; `doppelt`: das doppelt
 *  gezählte Volumen in mm³ (für `schalenHinweis`). Wirft NetzFehler wie die Rechnung (nicht manifold). */
export function schalenVereinen(M: ManifoldModul, netz: NetzDaten, o: { koerper?: boolean } = {}): { netz: NetzDaten | null; doppelt: number } {
  const original = alsManifold(M, aufbereiten(netz.positionen, netz.indizes).netz, { operand: 0, nahVerschweissen: !!o.koerper });
  let d: ReturnType<typeof durchdringungVereint> = null;
  try {
    d = durchdringungVereint(M, original);
    return d ? { netz: ausManifold(d.vereint), doppelt: d.doppelt } : { netz: null, doppelt: 0 };
  } finally {
    d?.vereint.delete();
    original.delete();
  }
}

// ── Rechnung ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Zerlegen nach Plan (siehe Kopf). `netz` in Weltlage wie bei der Planung; `koerper`: tessellierter Körper (darf nah
 *  verschweißt werden). Wirft NetzFehler (nicht manifold, Speicher, abgebrochen); Befunde des Falls in `fehler`. */
export function zerlegenRechnen(M: ManifoldModul, netz: NetzDaten, plan: ZerlegerPlan, o: { koerper?: boolean; signal?: AbortSignal } = {}): ZerlegerErgebnis {
  const fehler: string[] = [], warnungen: string[] = [];
  const lebend = new Set<Manifold>();
  const neu = <T extends Manifold>(m: T): T => (lebend.add(m), m);
  const weg = (m: Manifold) => {
    if (lebend.delete(m)) m.delete();
  };
  const abbruch = () => {
    if (o.signal?.aborted) throw new NetzFehler("abgebrochen", tr("Abgebrochen"), { reparierbar: false });
  };
  try {
    // Verschweißen für manifold-3d; aufgetrennte Kanten eines reparierten Netzes bleiben getrennt (netz.ts aufbereiten)
    let original = neu(alsManifold(M, aufbereiten(netz.positionen, netz.indizes).netz, { operand: 0, nahVerschweissen: !!o.koerper }));
    // Schalen, die sich durchdringen: vereinen statt überlappender Teile (der Befehl tut das schon vor dem Planen –
    // hier das Netz für alle anderen Aufrufer)
    {
      const d = durchdringungVereint(M, original, abbruch);
      if (d) {
        weg(original);
        original = neu(d.vereint);
        warnungen.push(schalenHinweis(plan.name, d.doppelt));
      }
    }
    const vOriginal = original.volume();
    // Stabkanal (Werkzeuge einmal): jedes muss ganz im Material liegen – der Planer prüft nur Stationen, und die
    // Summenprüfung unten (± 3 %) merkt einen Durchbruch am Kanalende nicht
    const stabWerkzeuge = (plan.stab?.werkzeuge ?? []).map((w) => {
      const m = neu(alsManifold(M, werkzeugNetz(w) as NetzDaten));
      const b = m.boundingBox();
      return { m, min: [b.min[0], b.min[1], b.min[2]] as Vec3, max: [b.max[0], b.max[1], b.max[2]] as Vec3 };
    });
    {
      let draussen = 0;
      for (const w of stabWerkzeuge) {
        abbruch();
        const drin = neu(M.Manifold.intersection([w.m, original]));
        const v = w.m.volume();
        const fehlt = v - drin.volume();
        weg(drin);
        if (fehlt > 1e-4 * v + 0.05) draussen += fehlt;
      }
      if (draussen > 0) fehler.push(tr`Stabkanal ragt aus dem Material (${zahl(draussen, 1)} mm³ außerhalb) – er bräche durch die Haut: kleineren Stab wählen oder ohne Stab zerlegen`);
    }
    // 1. Zellen nach dem Teilungsbaum des Plans (Gitter: erst X, dann je Scheibe Y, dann Z)
    const zerteilen = (m: Manifold, a: Achse, lagen: readonly number[]): Manifold[] => {
      const aus: Manifold[] = [];
      let rest = m;
      for (const c of lagen) {
        abbruch();
        const [oben, unten] = rest.splitByPlane(einheitsVektor(a), c);
        neu(oben);
        neu(unten);
        if (rest !== m) weg(rest);
        aus.push(unten);
        rest = oben;
      }
      aus.push(rest);
      return aus;
    };
    const zellen: (Manifold | null)[] = new Array(plan.zellen.length).fill(null);
    const teilen = (m: Manifold, t: Teilung) => {
      if ("zelle" in t) zellen[t.zelle] = m;
      else zerteilen(m, t.achse, t.lagen).forEach((x, i) => teilen(x, t.kinder[i]));
    };
    teilen(original, plan.baum);
    // Zwischenstücke (Scheiben) freigeben – nur Zellen, das Original und die Stab-Werkzeuge bleiben
    const behalten = new Set<Manifold>([original, ...zellen.filter((z): z is Manifold => !!z), ...stabWerkzeuge.map((w) => w.m)]);
    for (const m of [...lebend]) if (!behalten.has(m)) weg(m);
    // 2. Zusammenhangsteile
    interface Roh {
      zelle: number;
      m: Manifold;
      netz: NetzDaten;
      volumen: number;
      min: Vec3;
      max: Vec3;
      lage: Drucklage;
      loecher: { d: Duebel; seite: 0 | 1 }[];
    }
    const roh: Roh[] = [];
    zellen.forEach((z, zi) => {
      if (!z) return;
      abbruch();
      if (z.isEmpty()) return weg(z);
      const stuecke = z.decompose().map(neu);
      if (z !== original) weg(z);
      // Zusammenhangsteile: Körper (V > 0) und Hohlraumhüllen (V < 0, eingeschlossene Hohlräume). Jeder Hohlraum
      // gehört zum kleinsten Körper, der ihn umschließt – sonst würde er beim Verwerfen gefüllt.
      const koerper: { m: Manifold; v: number; netz: NetzDaten; min: Vec3; max: Vec3; hohl: Manifold[] }[] = [];
      const hohl: { m: Manifold; p: Vec3 }[] = [];
      for (const s of stuecke) {
        const v = s.volume();
        if (v > 1e-6) {
          const n = ausManifold(s);
          koerper.push({ m: s, v, netz: n, ...huelleVon(n.positionen), hohl: [] });
        } else if (v < -1e-6) {
          const vp = s.getMesh().vertProperties;
          hohl.push({ m: s, p: [vp[0], vp[1], vp[2]] });
        } else weg(s);
      }
      for (const h of hohl) {
        const um = koerper
          .filter((k) => h.p.every((x, a) => x >= k.min[a] && x <= k.max[a]) && punktInnen(k.netz, h.p))
          .sort((x, y) => x.v - y.v)[0];
        if (um) um.hohl.push(h.m);
        else {
          weg(h.m);
          warnungen.push(tr`Zelle ${zi + 1}: ein Hohlraum ohne umschließenden Körper entfällt`);
        }
      }
      for (const k of koerper) {
        let m = k.m, n = k.netz, v = k.v, h: { min: Vec3; max: Vec3 } = { min: k.min, max: k.max };
        if (k.hohl.length) {
          // compose verwirft gewendete Hüllen – darum Hohlraum als Körper (gewendet) und abziehen
          const voll = k.hohl.map((x) => neu(gewendet(M, x)));
          m = neu(M.Manifold.difference([k.m, ...voll]));
          weg(k.m);
          for (const x of [...k.hohl, ...voll]) weg(x);
          n = ausManifold(m);
          v = m.volume();
          h = huelleVon(n.positionen);
        }
        roh.push({ zelle: zi, m, netz: n, volumen: v, ...h, lage: drucklage(n, plan.nutz, mittelebeneUnten(plan, zi)), loecher: [] });
      }
    });
    weg(original);
    // 3. Dübelseiten den Teilen zuordnen
    if (plan.kanaele === "duebel")
      for (const d of plan.duebel)
        for (const seite of [0, 1] as const) {
          const zelle = d.zellen[seite];
          const kand = roh.filter((r) => r.zelle === zelle && d.punkt.every((x, a) => x >= r.min[a] - 1e-3 && x <= r.max[a] + 1e-3));
          const innen = einheitsVektor(d.achse, seite === 0 ? -0.05 : 0.05);
          const p: Vec3 = [d.punkt[0] + innen[0], d.punkt[1] + innen[1], d.punkt[2] + innen[2]];
          const t = kand.length === 1 ? kand[0] : kand.find((r) => punktInnen(r.netz, p));
          if (t) t.loecher.push({ d, seite });
          else warnungen.push(tr`Dübel ${d.nr}: an der Stelle liegt kein Teil – Loch entfällt`);
        }
    // 4. Kanäle abziehen, prüfen – vorher der Stabkanal (Werkzeuge von oben, je Teil nur die, deren Hülle es berührt)
    const teile: ZerlegerTeil[] = [];
    roh.forEach((r, i) => {
      abbruch();
      const nr = i + 1;
      const oben = drehe(transponiert(r.lage.drehung), [0, 0, 1]); // Weltrichtung, die in Drucklage nach oben zeigt
      const loecher: TeilLoch[] = [];
      const werkzeuge: Manifold[] = [];
      for (const { d, seite } of r.loecher) {
        const dir = einheitsVektor(d.achse, seite === 0 ? -1 : 1); // ins Material
        const achseDruck = drehe(r.lage.drehung, dir);
        const l = lochStuecke(plan.stufen?.[d.stufe] ?? plan.mass, d.tiefe[seite], achseDruck);
        const sys = lochSystem(d.punkt, einheitsVektor(d.achse, seite === 0 ? 1 : -1), { oben });
        for (const st of l.stuecke) werkzeuge.push(neu(alsManifold(M, werkzeugNetz(stueckWerkzeug(st, sys)) as NetzDaten)));
        loecher.push({ duebel: d.nr, seite, profil: l.profil, D: l.D, tiefe: d.tiefe[seite], volumen: l.volumen });
      }
      let m = r.m, netzAus = r.netz, vorKanal = r.volumen, stab = 0;
      const stabHier = stabWerkzeuge.filter((w) => w.min.every((x, a) => x <= r.max[a] + 1e-6) && w.max.every((x, a) => x >= r.min[a] - 1e-6));
      if (stabHier.length) {
        const ohne = neu(M.Manifold.difference([r.m, ...stabHier.map((w) => w.m)]));
        stab = r.volumen - ohne.volume();
        if (stab > 1e-9) {
          weg(r.m);
          (m = ohne), (vorKanal = ohne.volume()), (netzAus = ausManifold(ohne));
        } else (weg(ohne), (stab = 0));
      }
      const kanalAnalytisch = loecher.reduce((s, x) => s + x.volumen, 0);
      let kanalGemessen = 0;
      if (werkzeuge.length) {
        const vorher = m;
        m = neu(M.Manifold.difference([vorher, ...werkzeuge]));
        for (const w of werkzeuge) weg(w);
        weg(vorher);
        netzAus = ausManifold(m);
        kanalGemessen = vorKanal - m.volume();
        const stuecke = koerperZahl(m);
        if (stuecke !== 1) fehler.push(tr`Teil ${nr}: die Dübellöcher zerteilen das Teil in ${stuecke} Stücke`);
        if (kanalGemessen < 0.97 * kanalAnalytisch) fehler.push(tr`Teil ${nr}: ein Dübelloch bricht durch (${zahl(kanalGemessen, 1)} statt ${zahl(kanalAnalytisch, 1)} mm³ abgezogen)`);
        else if (kanalGemessen > 1.03 * kanalAnalytisch) fehler.push(tr`Teil ${nr}: Dübellöcher nehmen ${zahl(kanalGemessen, 1)} statt ${zahl(kanalAnalytisch, 1)} mm³`);
      } else if (stab > 0 && koerperZahl(m) !== 1) fehler.push(tr`Teil ${nr}: der Stabkanal zerteilt das Teil`);
      const volumen = m.volume();
      weg(m);
      if (!r.lage.passt) fehler.push(tr`Teil ${nr} passt in keiner Lage ins nutzbare Bett ${plan.nutz.map((x) => zahl(x, 1)).join(" × ")} (${[...r.lage.groesse].sort((a, b) => b - a).map((x) => zahl(x, 1)).join(" × ")} mm)`);
      const dicke = Math.min(r.max[0] - r.min[0], r.max[1] - r.min[1], r.max[2] - r.min[2]);
      if (volumen < ZERLEGER_START.splitterVolumen || dicke < ZERLEGER_START.splitterDicke)
        warnungen.push(tr`Teil ${nr} ist ein Splitter (${zahl(volumen, 0)} mm³, ${zahl(dicke, 1)} mm dünn) – Schnitte verschieben`);
      teile.push({ nr, zelle: r.zelle, netz: netzAus, volumen, volumenRoh: r.volumen, kanalAnalytisch, kanalGemessen, stab, min: r.min, max: r.max, lage: r.lage, loecher });
    });
    for (const w of stabWerkzeuge) weg(w.m);
    // 5. Bilanz
    const vTeile = teile.reduce((s, t) => s + t.volumen, 0);
    const ka = teile.reduce((s, t) => s + t.kanalAnalytisch, 0), kg = teile.reduce((s, t) => s + t.kanalGemessen, 0);
    const sa = plan.stab?.volumen ?? 0, sg = teile.reduce((s, t) => s + t.stab, 0);
    if (plan.stab && sg < 0.97 * sa) fehler.push(tr`Stabkanal bricht durch (${zahl(sg, 1)} statt ${zahl(sa, 1)} mm³ abgezogen)`);
    else if (plan.stab && sg > 1.03 * sa) fehler.push(tr`Stabkanal nimmt ${zahl(sg, 1)} statt ${zahl(sa, 1)} mm³`);
    const abweichung = vOriginal - vTeile - ka - sa, grenze = 1e-3 * vOriginal;
    const bilanz: ZerlegerBilanz = { original: vOriginal, teile: vTeile, kanaeleAnalytisch: ka, kanaeleGemessen: kg, stabAnalytisch: sa, stabGemessen: sg, abweichung, grenze, ok: Math.abs(abweichung) <= grenze };
    if (!bilanz.ok) fehler.push(tr`Bilanz: Σ Teile + Σ Kanäle${plan.stab ? tr(" + Stabkanal") : ""} weicht um ${zahl(abweichung, 1)} mm³ vom Original ab (Grenze ${zahl(grenze, 1)})`);
    return { teile, fehler, warnungen, bilanz };
  } catch (e) {
    throw fehlerUebersetzen(e);
  } finally {
    for (const m of lebend) m.delete();
    lebend.clear();
  }
}

// ── Ablage ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Platzierung je Teil. „zusammen“: wie geschnitten (EINS). „drucklage“: gedreht, z-min 0, flach in Reihen
 *  (daten/ablage.ts anordnen) um die Mitte `mitte` (XY) des Originals. */
export function teileAblegen(teile: readonly Pick<ZerlegerTeil, "netz" | "lage">[], lage: "drucklage" | "zusammen", mitte: Vec3, o: { abstand?: number; breite?: number } = {}): Matrix4[] {
  if (lage === "zusammen") return teile.map(() => [...EINS]);
  return ablegenGedreht(teile, mitte, o);
}

function ablegenGedreht(teile: readonly Pick<ZerlegerTeil, "netz" | "lage">[], mitte: Vec3, o: { abstand?: number; breite?: number }): Matrix4[] {
  const einheiten: Einheit[] = teile.map((t, i) => {
    const P = t.netz.positionen, R = t.lage.drehung;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < P.length; k += 3) {
      const q = anwenden(R, [P[k], P[k + 1], P[k + 2]]);
      for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
    }
    return { id: String(i), min, max };
  });
  const a = anordnen(einheiten, { abstand: o.abstand ?? STARTWERTE.ablage.abstand, ...(o.breite && { breite: o.breite }) });
  const T = verschiebung([mitte[0], mitte[1], 0]);
  return a.plaetze.map((p, i) => matMal(T, matMal(p.matrix, teile[i].lage.drehung)));
}
