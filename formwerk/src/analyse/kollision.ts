// Kollisionsprüfung ganzer Szenen (1.1, Strang „kollision“): rein, ohne Kern und ohne DOM – läuft im Worker
// (kollision-worker.ts), in der Oberfläche und in den Node-Tests gleich.
//
// Ablauf in drei Stufen:
// 1. Breitphase (`breitphase`): Hüllquader in Weltlage, Sweep-and-Prune entlang der Achse mit der größten Streuung
//    der Mitten. Nur Paare, deren Quader sich bis auf die Schwelle (Mindestabstand bzw. Toleranz + Netzfehler) nahe
//    kommen, gehen weiter. Wer mit wem geprüft wird, sagt der Umfang (alle, eine Liste untereinander, A gegen B);
//    Teile einer Gruppe bzw. zwei gesperrte Teile lassen die Schalter auf Wunsch aus.
// 2. Schmalphase (`paarPruefen`): Weltnetze mit three-mesh-bvh (analyse/bvh.ts). Erst schneiden sich Dreiecke
//    (`intersectsGeometry`, BVH gegen BVH) oder liegt ein Körper ganz im anderen (Strahl-Zählung)? Dann rechnet
//    `ueberlappung` grob nach: Strahlen in einem Raster über den gemeinsamen Hüllquader liefern je Strahl die
//    Innen-Abschnitte beider Netze; ihre Schnittmenge ergibt das Überlappungsvolumen (Summe Länge × Zellfläche) und
//    an den Abschnittsmitten die Tiefe (doppelter Abstand zur nächsten Oberfläche = Dicke der Überlappung). Liegt die
//    Überlappung klein in einem großen gemeinsamen Quader (schräg gekreuzte Balken), verfeinert ein zweites Raster
//    über der Hülle der Schnittkurven (Strecken, in denen sich Dreiecke kreuzen). Sonst der kürzeste Abstand der
//    Netze (`closestPointToGeometry`, BVH gegen BVH) mit dem Punktpaar.
// 3. Einordnen (`einordnen`): Kollision (Überlappung dicker als die Berührtoleranz), Berührung (Abstand bzw.
//    Überlappung höchstens Toleranz – gewollt, zählt nur mit) oder zu nah (Abstand unter dem Mindestabstand). Liegt
//    der Mindestabstand über der Toleranz, ist auch eine Berührung zu nah (Abstand 0) – die Toleranz nimmt dann nur
//    dünne Überlappungen von „Kollision“ aus, das Urteil bleibt monoton im Abstand. Ohne Kern rechnen die Grenzen den
//    Netzfehler (Sehnentoleranz beider Netze) zugunsten „keine Kollision“ ein; mit exakten Werten aus dem Kern
//    (Abstand aus `messen`, Volumen, Oberfläche und Hülle des Schnitts aus `boolean schneiden`, kollision-szene.ts)
//    gelten diese genau – die Dicke ist dann mindestens 2·Volumen/Oberfläche des Kern-Schnitts.
//
// Innen/außen entscheidet der Umlaufsinn der Dreiecke (Normale aus der Windung zeigt nach außen): ein Strahl zählt
// Eintritte und Austritte; Treffer mit gleichem Abstand (Kanten, Ecken, Streifschuss) zählen als einer mit der Summe
// ihrer Richtungen – so bleibt die Zählung an Kanten und tangentialen Treffern richtig.

import { DoubleSide, Line3, Matrix4 as ThreeMatrix, Ray, type Triangle, Vector3 } from "three";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { netzBvh, type NetzBvh, type NetzQuelle } from "./bvh.ts";

// ── Eingabe ─────────────────────────────────────────────────────────────────────────────────────────────

export interface KollisionsKoerper {
  id: string;
  netz: NetzQuelle; // lokal (wie aus `tessellieren` bzw. ein Netzkörper)
  matrix?: Matrix4; // Platzierung; fehlt = Einheit
  gruppe?: string;
  gesperrt?: boolean;
}

// Wer gegen wen: alles gegen alles, eine Liste untereinander oder Liste A gegen Liste B (ein Körper in beiden zählt
// auf beiden Seiten, nie gegen sich selbst)
export type KollisionsUmfang = { art: "alle" } | { art: "liste"; ids: readonly string[] } | { art: "gegen"; a: readonly string[]; b: readonly string[] };

export interface KollisionsOptionen {
  mindestabstand: number; // mm ≥ 0: näher = „zu nah“ (0 = nur Kollisionen)
  toleranz: number; // mm ≥ 0: Berührtoleranz – so weit dürfen sich Teile berühren bzw. überlappen
  gruppenAuslassen?: boolean; // Teile derselben Gruppe nicht gegeneinander prüfen
  gesperrteAuslassen?: boolean; // zwei gesperrte Teile nicht gegeneinander prüfen
  raster?: number; // Strahlen je Achse für Volumen und Tiefe (Standard RASTER)
}

export interface Rueckmeldung {
  fortschritt?: (anteil: number, text: string) => void;
  abgebrochen?: () => boolean; // true: aufhören (wirft KollisionAbgebrochen)
}

export class KollisionAbgebrochen extends Error {
  readonly code = "abgebrochen" as const;
  constructor() {
    super("abgebrochen");
    this.name = "KollisionAbgebrochen";
  }
}

export const RASTER = 16; // Strahlen je Achse über dem gemeinsamen Hüllquader (bei leerem Ergebnis einmal das Doppelte)
const PROBEN_MAX = 64; // Abschnittsmitten für die Tiefe (die längsten; die beste schärft tiefsterPunkt nach)
const ECKEN_MAX = 32; // Eckpunkte je Seite für die Tiefe aus Eckpunkten (die entferntesten zuerst)
const GLEICH = 1e-7; // Treffer so nah beieinander zählen als einer (relativ zur Größe, mindestens absolut)
const VERFEINERN = 0.5; // Schnittkurven-Hülle kleiner als dieser Anteil des Quaderquerschnitts: zweites Raster dort
const SUCHE_MAX = 600; // Abstandsabfragen (je zwei Netze) für das Nachschärfen der tiefsten Stelle (auf 0,2 % genau)
// Schnittkurven je Paar: höchstens so viele Strecken, geprüfte bzw. koplanare Dreieckspaare – darüber überlappt so viel
// (Doppel an derselben Stelle, Stift ohne Spiel, Fläche an Fläche), dass das grobe Raster genügt: kein zweites
const SCHNITTE_MAX = 20_000;
const DREIECKSPAARE_MAX = 250_000;
const KOPLANAR_MAX = 10_000;
const FLACH = 5e-7; // gemeinsamer Quader so dünn (relativ zur Lage, Float32-Netze): Fläche an Fläche
// … sicher nur Rundung der Float32-Netze (2 Schritte): dicker könnte es eine echte, dünne Überlappung sein, die das
// Netz so weit vom Ursprung nicht mehr auflöst (GPT-Review 1.1: 0,25 mm bei x ≈ 1 km) – dann entscheidet der Kern
const FLACH_RUNDUNG = 1.25e-7;

// ── Breitphase ──────────────────────────────────────────────────────────────────────────────────────────

export interface HuellEintrag {
  id: string;
  min: Vec3;
  max: Vec3;
  gruppe?: string;
  gesperrt?: boolean;
}

export interface Breitphase {
  paare: [number, number][]; // Indizes in die Eingabe, i < j
  ausgelassen: { gruppe: number; gesperrt: number }; // so viele nahe Paare fielen über die Schalter weg
  koerper: number; // Körper im Umfang
}

/** Sweep-and-Prune über Hüllquader: Paare, deren Quader sich auf `rand` nahe kommen, im Umfang und nicht ausgelassen. */
export function breitphase(boxen: readonly HuellEintrag[], umfang: KollisionsUmfang, rand: number, o: Pick<KollisionsOptionen, "gruppenAuslassen" | "gesperrteAuslassen"> = {}): Breitphase {
  // Seite je Körper: Bit 1 = A, Bit 2 = B; 0 = nicht im Umfang
  const seite = new Uint8Array(boxen.length);
  if (umfang.art === "alle") seite.fill(3);
  else {
    const a = new Set(umfang.art === "liste" ? umfang.ids : umfang.a);
    const b = new Set(umfang.art === "liste" ? umfang.ids : umfang.b);
    boxen.forEach((x, i) => (seite[i] = (a.has(x.id) ? 1 : 0) | (b.has(x.id) ? 2 : 0)));
  }
  const drin: number[] = [];
  for (let i = 0; i < boxen.length; i++) if (seite[i] && boxen[i].min.every(Number.isFinite) && boxen[i].max.every(Number.isFinite)) drin.push(i);
  // Achse mit der größten Streuung der Mitten (weniger Überlappungen im Sweep)
  let achse = 0, besteStreuung = -1;
  for (let k = 0; k < 3; k++) {
    let s = 0, q = 0;
    for (const i of drin) {
      const m = (boxen[i].min[k] + boxen[i].max[k]) / 2;
      s += m;
      q += m * m;
    }
    const v = drin.length ? q / drin.length - (s / drin.length) ** 2 : 0;
    if (v > besteStreuung) (besteStreuung = v), (achse = k);
  }
  drin.sort((x, y) => boxen[x].min[achse] - boxen[y].min[achse]);
  const paare: [number, number][] = [];
  const ausgelassen = { gruppe: 0, gesperrt: 0 };
  const u = (achse + 1) % 3, w = (achse + 2) % 3;
  for (let p = 0; p < drin.length; p++) {
    const i = drin[p], bi = boxen[i];
    const ende = bi.max[achse] + rand;
    for (let q = p + 1; q < drin.length; q++) {
      const j = drin[q], bj = boxen[j];
      if (bj.min[achse] > ende) break;
      if (bj.min[u] > bi.max[u] + rand || bi.min[u] > bj.max[u] + rand || bj.min[w] > bi.max[w] + rand || bi.min[w] > bj.max[w] + rand) continue;
      const si = seite[i], sj = seite[j];
      if (!((si & 1 && sj & 2) || (si & 2 && sj & 1))) continue;
      if (o.gruppenAuslassen && bi.gruppe !== undefined && bi.gruppe === bj.gruppe) {
        ausgelassen.gruppe++;
        continue;
      }
      if (o.gesperrteAuslassen && bi.gesperrt && bj.gesperrt) {
        ausgelassen.gesperrt++;
        continue;
      }
      paare.push(i < j ? [i, j] : [j, i]);
    }
  }
  paare.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return { paare, ausgelassen, koerper: drin.length };
}

// ── Schmalphase ─────────────────────────────────────────────────────────────────────────────────────────

/** Was die Netze über ein Paar sagen (vor dem Einordnen). */
export interface RohBefund {
  a: string;
  b: string;
  durchdringung: boolean; // Dreiecke schneiden sich oder ein Körper liegt im anderen (auch bloßes Berühren)
  abstand: number; // kürzester Netzabstand (0 bei durchdringung)
  von: Vec3; // auf a (bei Überlappung: Anfang des tiefsten Abschnitts)
  nach: Vec3; // auf b (bei Überlappung: sein Ende)
  tiefe?: number; // Dicke der Überlappung (grob), nur bei durchdringung
  volumen?: number; // Überlappungsvolumen (grob, mm³), nur bei durchdringung
  min?: Vec3; // Bereich der Überlappung (Hüllquader der gefundenen Abschnitte)
  max?: Vec3;
  flach?: true; // Durchdringung nur Fläche an Fläche (gemeinsamer Quader ohne Dicke): nichts überlappt
  flachUnsicher?: number; // Dicke dieses Quaders, wenn sie über der Rundung der Netze liegt (weit vom Ursprung)
  netzFehler: number; // Sehnentoleranz beider Netze zusammen
}

export interface VorbereiteterKoerper {
  id: string;
  nb: NetzBvh;
  gruppe?: string;
  gesperrt?: boolean;
}

export function vorbereiten(k: KollisionsKoerper): VorbereiteterKoerper {
  const nb = netzBvh(k.netz, k.matrix);
  // Für intersectsGeometry/closestPointToGeometry: das andere Netz mit seinem BVH (BVH gegen BVH statt Dreiecksliste)
  (nb.bvh.geometry as unknown as { boundsTree: unknown }).boundsTree = nb.bvh;
  return { id: k.id, nb, ...(k.gruppe !== undefined && { gruppe: k.gruppe }), ...(k.gesperrt && { gesperrt: true }) };
}

const EINS_THREE = new ThreeMatrix();
const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** Ein Paar prüfen. `schwelle`: Abstände darüber interessieren nicht (dann null, außer bei Durchdringung). */
export function paarPruefen(A: VorbereiteterKoerper, B: VorbereiteterKoerper, schwelle: number, raster = RASTER): RohBefund | null {
  const netzFehler = A.nb.toleranz + B.nb.toleranz;
  const geoB = B.nb.bvh.geometry;
  let durch = A.nb.bvh.intersectsGeometry(geoB, EINS_THREE);
  if (!durch) durch = enthalten(A.nb, B.nb) || enthalten(B.nb, A.nb);
  if (durch) {
    const u = ueberlappung(A.nb, B.nb, raster);
    return { a: A.id, b: B.id, durchdringung: true, abstand: 0, von: u.von, nach: u.nach, tiefe: u.tiefe, volumen: u.volumen, ...(u.min && { min: u.min, max: u.max }), ...(u.flach && { flach: true as const }), ...(u.flachUnsicher !== undefined && { flachUnsicher: u.flachUnsicher }), netzFehler };
  }
  const zA = { point: new Vector3(), distance: Infinity, faceIndex: -1 };
  const zB = { point: new Vector3(), distance: Infinity, faceIndex: -1 };
  const r = A.nb.bvh.closestPointToGeometry(geoB, EINS_THREE, zA, zB, 0, schwelle);
  if (!r || !(zA.distance <= schwelle)) return null;
  return { a: A.id, b: B.id, durchdringung: false, abstand: zA.distance, von: v3(zA.point), nach: v3(zB.point), netzFehler };
}

// Je Zusammenhangsteil eines Netzes ein Eckpunkt (GPT-Review 1.1): ein Netz aus mehreren getrennten Stücken – STL mit
// mehreren Schalen, Körper aus mehreren Solids – kann mit einem Stück ganz im anderen Körper stecken, während ein
// anderes weit draußen liegt. Eckpunkte gleicher Lage zählen als einer (die Flächen eines Kern-Netzes teilen ihre
// Punkte nicht); wo das nicht aufgeht, gibt es nur mehr Stücke als nötig. Je Netz einmal gerechnet.
const STUECKE_MAX = 256;
const stueckPunkte = new WeakMap<NetzBvh, Float32Array>();
export function zusammenhangsPunkte(nb: NetzBvh): Float32Array {
  const fertig = stueckPunkte.get(nb);
  if (fertig) return fertig;
  const P = nb.positionen, I = nb.indizes, nV = P.length / 3;
  const bits = new Int32Array(P.buffer, P.byteOffset, P.length);
  let groesse = 16;
  while (groesse < 2 * nV) groesse *= 2;
  const tabelle = new Int32Array(groesse).fill(-1);
  const eltern = new Int32Array(nV);
  for (let v = 0; v < nV; v++) {
    const x = bits[3 * v], y = bits[3 * v + 1], z = bits[3 * v + 2];
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (groesse - 1);
    for (;;) {
      const w = tabelle[h];
      if (w < 0) {
        tabelle[h] = v;
        eltern[v] = v;
        break;
      }
      if (bits[3 * w] === x && bits[3 * w + 1] === y && bits[3 * w + 2] === z) {
        eltern[v] = w;
        break;
      }
      h = (h + 1) & (groesse - 1);
    }
  }
  const wurzel = (v: number): number => {
    while (eltern[v] !== v) v = eltern[v] = eltern[eltern[v]];
    return v;
  };
  for (let t = 0; t + 2 < I.length; t += 3) {
    const a = wurzel(I[t]);
    for (const e of [I[t + 1], I[t + 2]]) {
      const b = wurzel(e);
      if (b !== a) eltern[b] = a;
    }
  }
  const gesehen = new Uint8Array(nV);
  const aus: number[] = [];
  for (let t = 0; t < I.length && aus.length < 3 * STUECKE_MAX; t += 3) {
    const r = wurzel(I[t]);
    if (gesehen[r]) continue;
    gesehen[r] = 1;
    aus.push(P[3 * I[t]], P[3 * I[t] + 1], P[3 * I[t] + 2]);
  }
  const punkte = new Float32Array(aus);
  stueckPunkte.set(nb, punkte);
  return punkte;
}

// Liegt ein Stück von `innen` ganz in `aussen`? (Keine Dreiecksschnitte vorausgesetzt: dann genügt je Stück ein Eckpunkt.)
function enthalten(innen: NetzBvh, aussen: NetzBvh): boolean {
  const R = zusammenhangsPunkte(innen);
  for (let i = 0; i + 2 < R.length; i += 3) {
    const p: Vec3 = [R[i], R[i + 1], R[i + 2]];
    if (p[0] < aussen.min[0] - 1e-9 || p[0] > aussen.max[0] + 1e-9 || p[1] < aussen.min[1] - 1e-9 || p[1] > aussen.max[1] + 1e-9 || p[2] < aussen.min[2] - 1e-9 || p[2] > aussen.max[2] + 1e-9) continue;
    if (istInnen(aussen, p)) return true;
  }
  return false;
}

// ── Strahlen und Innen-Abschnitte ───────────────────────────────────────────────────────────────────────

interface Treffer {
  t: number;
  s: number; // +1 Eintritt, −1 Austritt (aus der Windung)
}

function treffer(nb: NetzBvh, ursprung: Vec3, richtung: Vec3): Treffer[] {
  const ray = new Ray(new Vector3(...ursprung), new Vector3(...richtung));
  const roh = nb.bvh.raycast(ray, DoubleSide);
  const aus: Treffer[] = [];
  for (const h of roh) {
    const n = h.face?.normal;
    if (!n) continue;
    const d = n.x * richtung[0] + n.y * richtung[1] + n.z * richtung[2];
    if (Math.abs(d) < 1e-12) continue;
    aus.push({ t: h.distance, s: d < 0 ? 1 : -1 });
  }
  aus.sort((x, y) => x.t - y.t);
  return aus;
}

// Gleich weit entfernte Treffer zusammenfassen: Summe der Richtungen, auf ±1/0 gekappt
function gebuendelt(h: Treffer[], skala: number): Treffer[] {
  const eps = GLEICH * Math.max(1, skala);
  const aus: Treffer[] = [];
  for (let i = 0; i < h.length; ) {
    let j = i, s = 0;
    while (j < h.length && h[j].t - h[i].t <= eps) s += h[j++].s;
    if (s !== 0) aus.push({ t: h[i].t, s: Math.sign(s) });
    i = j;
  }
  return aus;
}

const skalaVon = (nb: NetzBvh) => Math.max(...nb.min.map(Math.abs), ...nb.max.map(Math.abs));

/** Innen-Abschnitte [von, bis] (Strahlparameter) eines Strahls von außerhalb des Netzes. */
export function innenAbschnitte(nb: NetzBvh, ursprung: Vec3, richtung: Vec3): [number, number][] {
  const h = gebuendelt(treffer(nb, ursprung, richtung), skalaVon(nb));
  const aus: [number, number][] = [];
  let zahl = 0, start = 0;
  for (const x of h) {
    const vorher = zahl;
    zahl += x.s;
    if (vorher <= 0 && zahl > 0) start = x.t;
    else if (vorher > 0 && zahl <= 0) aus.push([start, x.t]);
  }
  return aus;
}

// Ungerade Richtung (trifft Kanten achsparalleler Netze praktisch nie)
const SCHRAEG: Vec3 = (() => {
  const v: Vec3 = [0.72391, 0.39127, 0.56843];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/** Liegt p im (geschlossenen) Netz? Zählt Austritte minus Eintritte eines Strahls von p aus. */
export function istInnen(nb: NetzBvh, p: Vec3): boolean {
  const h = gebuendelt(treffer(nb, p, SCHRAEG), skalaVon(nb)).filter((x) => x.t > 1e-9);
  let z = 0;
  for (const x of h) z -= x.s;
  return z > 0;
}

function abstandZu(nb: NetzBvh, p: Vec3): number {
  const r = nb.bvh.closestPointToPoint(new Vector3(...p), { point: new Vector3(), distance: Infinity, faceIndex: -1 });
  return r ? r.distance : Infinity;
}

function schneiden(a: [number, number][], b: [number, number][], lo: number, hi: number): [number, number][] {
  const aus: [number, number][] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i][0], b[j][0], lo), e = Math.min(a[i][1], b[j][1], hi);
    if (e > s) aus.push([s, e]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return aus;
}

export interface Ueberlappung {
  volumen: number;
  tiefe: number;
  von: Vec3;
  nach: Vec3;
  min?: Vec3;
  max?: Vec3;
  flach?: true; // gemeinsamer Quader ohne Dicke: Fläche an Fläche
  flachUnsicher?: number; // seine Dicke, wenn sie über der Rundung der Netze liegt
}

/** Überlappung zweier Netze, grob: Volumen aus Strahlen im Raster (an den Schnittkurven verfeinert), Tiefe aus
 *  Abschnittsmitten und Eckpunkten. */
export function ueberlappung(A: NetzBvh, B: NetzBvh, raster = RASTER): Ueberlappung {
  const lo: Vec3 = [0, 0, 0], hi: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    lo[k] = Math.max(A.min[k], B.min[k]);
    hi[k] = Math.min(A.max[k], B.max[k]);
  }
  // Strahlen entlang der kürzesten Seite des gemeinsamen Quaders (wenige, kurze Abschnitte)
  let ax = 0;
  for (let k = 1; k < 3; k++) if (hi[k] - lo[k] < hi[ax] - lo[ax]) ax = k;
  // Quader ohne Dicke (Flächen liegen aneinander, bis auf die Float32-Rundung der Netze): nichts überlappt – häufig in
  // Baugruppen, also ohne Strahlen
  const dicke = hi[ax] - lo[ax], lage = Math.max(Math.abs(lo[ax]), Math.abs(hi[ax]));
  if (!(dicke > Math.max(1e-9, FLACH * lage))) return { volumen: 0, tiefe: 0, von: [...lo] as Vec3, nach: [...hi] as Vec3, flach: true, ...(dicke > Math.max(1e-9, FLACH_RUNDUNG * lage) && { flachUnsicher: dicke }) };
  const u = (ax + 1) % 3, w = (ax + 2) % 3;
  const start = Math.min(A.min[ax], B.min[ax]) - 1;
  // Zweites Raster über der Hülle der Schnittkurven (quer zum Strahl, etwas Rand), wenn sie deutlich kleiner ist als der
  // Querschnitt des gemeinsamen Quaders: schräg gekreuzte Balken teilen einen langen Quader, überlappen aber nur in einer
  // kleinen Raute – das grobe Raster träfe sie kaum. Seine Strahlen in diesem Rechteck fallen dann weg (das feine deckt
  // es ab), die übrigen zählen weiter: so bleibt das Volumen eine Summe über den ganzen Querschnitt.
  let fein: { lo: Vec3; hi: Vec3 } | null = null;
  const sk = schnittHuelle(A, B), k = sk.huelle;
  if (k) {
    const flo: Vec3 = [...lo], fhi: Vec3 = [...hi];
    for (const d of [u, w]) {
      const rand = Math.max(0.1 * (k.max[d] - k.min[d]), 1e-3 * (hi[d] - lo[d]));
      flo[d] = Math.max(lo[d], k.min[d] - rand);
      fhi[d] = Math.min(hi[d], k.max[d] + rand);
    }
    if ((fhi[u] - flo[u]) * (fhi[w] - flo[w]) < VERFEINERN * (hi[u] - lo[u]) * (hi[w] - lo[w])) fein = { lo: flo, hi: fhi };
  }
  const imFein = (p: Probe, f: { lo: Vec3; hi: Vec3 }) => p.pu >= f.lo[u] && p.pu <= f.hi[u] && p.pw >= f.lo[w] && p.pw <= f.hi[w];
  const probenMit = (n: number): Probe[] => {
    const grob = abtasten(A, B, lo, hi, ax, u, w, start, n);
    return fein ? [...grob.filter((p) => !imFein(p, fein!)), ...abtasten(A, B, fein.lo, fein.hi, ax, u, w, start, n)] : grob;
  };
  let proben = probenMit(raster);
  if (proben.length === 0) proben = probenMit(raster * 2);
  let volumen = 0;
  for (const p of proben) volumen += (p.e - p.s) * p.du * p.dw;
  // Tiefe an den Abschnittsmitten: zweimal der Abstand zur näheren Oberfläche (Dicke der Überlappung)
  proben.sort((x, y) => y.e - y.s - (x.e - x.s));
  let tiefe = 0;
  let von: Vec3 = [...lo] as Vec3, nach: Vec3 = [...hi] as Vec3;
  let mMin: Vec3 | undefined, mMax: Vec3 | undefined;
  // Bereich: Abschnitte samt ihrer Zelle quer zum Strahl, im gemeinsamen Quader
  for (const p of proben) {
    const a = punktAuf(ax, u, w, start + p.s, p.pu - VERSATZ * p.du, p.pw - VERSATZ * p.dw), b = punktAuf(ax, u, w, start + p.e, p.pu + (1 - VERSATZ) * p.du, p.pw + (1 - VERSATZ) * p.dw);
    if (!mMin || !mMax) (mMin = [...a] as Vec3), (mMax = [...b] as Vec3);
    for (let i = 0; i < 3; i++) (mMin[i] = Math.max(lo[i], Math.min(mMin[i], a[i]))), (mMax[i] = Math.min(hi[i], Math.max(mMax[i], b[i])));
  }
  let bester: Vec3 | null = null;
  for (const p of proben.slice(0, PROBEN_MAX)) {
    const m = punktAuf(ax, u, w, start + (p.s + p.e) / 2, p.pu, p.pw);
    const d = 2 * Math.min(abstandZu(A, m), abstandZu(B, m), (p.e - p.s) / 2);
    if (d > tiefe) {
      tiefe = d;
      bester = m;
      von = punktAuf(ax, u, w, start + p.s, p.pu, p.pw);
      nach = punktAuf(ax, u, w, start + p.e, p.pu, p.pw);
    }
  }
  // Zwischen den Strahlen nachschärfen: liegt die tiefste Stelle schräg zum Raster (Raute gekreuzter Balken), trifft
  // keine Abschnittsmitte ihre Mitte – die Suche findet den Mittelpunkt der größten Kugel in der Überlappung. Nicht bei
  // deckungsgleichen Teilen (`voll`): die Überlappung ist dort das ganze Teil, Abfragen tief im Netz sind teuer
  if (bester && !sk.voll) {
    const t = tiefsterPunkt(A, B, bester);
    if (2 * t.r > tiefe) {
      tiefe = 2 * t.r;
      [von, nach] = [t.q, [2 * t.p[0] - t.q[0], 2 * t.p[1] - t.q[1], 2 * t.p[2] - t.q[2]]];
    }
  }
  // Eckpunkte eines Netzes im anderen (findet dünne Überlappungen zwischen den Strahlen, z. B. einen Ring)
  const ecken = Math.max(eckTiefe(A, B, lo, hi), eckTiefe(B, A, lo, hi));
  if (ecken > tiefe) tiefe = ecken;
  return { volumen, tiefe, von, nach, ...(mMin && mMax && { min: mMin, max: mMax }) };
}

// Feste Richtungen der Mustersuche: Achsen, Flächen- und Raumdiagonalen (alle 26 Nachbarn eines Würfelgitters)
const SUCHRICHTUNGEN: Vec3[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z): Vec3 => [x, y, z]))).filter((d) => d.some((c) => c !== 0)).map((d) => {
  const l = Math.hypot(...d);
  return [d[0] / l, d[1] / l, d[2] / l] as Vec3;
});

const weg = (p: Vec3, q: Vec3): Vec3 | null => {
  const d: Vec3 = [p[0] - q[0], p[1] - q[1], p[2] - q[2]], l = Math.hypot(...d);
  return l > 1e-12 ? [d[0] / l, d[1] / l, d[2] / l] : null;
};

/** Mittelpunkt p der größten Kugel in der Überlappung, gesucht ab einem Punkt in beiden Netzen: r = Abstand zur
 *  nächsten Oberfläche (von A oder B), q ihr nächster Punkt. Schritte kürzer als r bleiben in der Kugel, also in beiden
 *  Körpern; für konvexe Überlappungen ist das Maximum eindeutig. Je Schritt zuerst weg von den nächsten Punkten beider
 *  Netze und ihre Winkelhalbierende (am Grat zwischen A und B, z. B. in der Raute gekreuzter Balken, steigt nur sie),
 *  sonst die 26 festen Richtungen; der beste Schritt gilt, ohne Gewinn halbiert sich die Schrittweite. */
function tiefsterPunkt(A: NetzBvh, B: NetzBvh, start: Vec3): { p: Vec3; r: number; q: Vec3 } {
  const za = { point: new Vector3(), distance: Infinity, faceIndex: -1 }, zb = { point: new Vector3(), distance: Infinity, faceIndex: -1 };
  const v = new Vector3();
  let n = 0;
  const nah = (p: Vec3) => {
    n++;
    za.distance = zb.distance = Infinity;
    const a = A.bvh.closestPointToPoint(v.set(...p), za), b = B.bvh.closestPointToPoint(v, zb);
    const qa = v3(za.point), qb = v3(zb.point), da = a ? a.distance : Infinity, db = b ? b.distance : Infinity;
    return { r: Math.min(da, db), q: da <= db ? qa : qb, qa, qb };
  };
  let p = start, x = nah(p), h = x.r / 2;
  // bester Schritt unter den Richtungen – mit `erster` der erste, der gewinnt (die festen sind viele)
  const schritt = (richtungen: (Vec3 | null)[], erster = false) => {
    let bestes: { q: Vec3; y: ReturnType<typeof nah> } | null = null;
    for (const d of richtungen) {
      if (!d) continue;
      const q: Vec3 = [p[0] + h * d[0], p[1] + h * d[1], p[2] + h * d[2]];
      const y = nah(q);
      if (y.r > (bestes ? bestes.y.r : x.r)) bestes = { q, y };
      if (bestes && erster) break;
    }
    return bestes;
  };
  while (h > x.r * 2e-3 && n < SUCHE_MAX) {
    const wa = weg(p, x.qa), wb = weg(p, x.qb);
    const halb = wa && wb ? weg([wa[0] + wb[0], wa[1] + wb[1], wa[2] + wb[2]], [0, 0, 0]) : null;
    // die festen Richtungen nur bei großen Schritten (Grate verlassen) – kurz vor dem Ziel genügen die drei
    const b = schritt([wa, wb, halb]) ?? (h >= x.r / 32 ? schritt(SUCHRICHTUNGEN, true) : null);
    if (b) {
      (p = b.q), (x = b.y);
      h = Math.min(2 * h, x.r / 2); // nach einem Gewinn größer weiter (lange Wege quer durch die Raute)
    } else h /= 2;
  }
  return { p, r: x.r, q: x.q };
}

// ── Schnittkurven ───────────────────────────────────────────────────────────────────────────────────────

const strecke = new Line3();
const hA = new Vector3(), hB = new Vector3(), nA = new Vector3(), nB = new Vector3();

// Liegen zwei Dreiecke in einer Ebene (oder ist eins entartet)? Dann gibt es keine Schnittstrecke – Fläche an Fläche
// (three-mesh-bvh meldet für koplanare Paare nur einen Platzhalter am Ursprung)
function koplanar(t1: Triangle, t2: Triangle): boolean {
  nA.subVectors(t1.b, t1.a).cross(hA.subVectors(t1.c, t1.a));
  nB.subVectors(t2.b, t2.a).cross(hB.subVectors(t2.c, t2.a));
  const l1 = nA.length(), l2 = nB.length();
  if (!(l1 > 1e-18 && l2 > 1e-18)) return true;
  if (hA.crossVectors(nA, nB).length() > 1e-6 * l1 * l2) return false;
  hB.subVectors(t2.a, t1.a);
  return Math.abs(nA.dot(hB)) <= 1e-6 * l1 * Math.max(1, hB.length());
}

/** Hülle der Schnittkurven zweier Netze: aller Strecken, in denen sich ein Dreieck von A und eines von B kreuzen
 *  (koplanare Paare zählen nicht). huelle null: keine (ein Körper ganz im anderen, nur Fläche an Fläche) – oder `voll`:
 *  über einer der Grenzen oben (die Überlappung füllt dann ohnehin den gemeinsamen Quader). */
export function schnittHuelle(A: NetzBvh, B: NetzBvh): { huelle: { min: Vec3; max: Vec3 } | null; voll: boolean } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const dazu = (p: Vector3) => {
    if (p.x < min[0]) min[0] = p.x;
    if (p.y < min[1]) min[1] = p.y;
    if (p.z < min[2]) min[2] = p.z;
    if (p.x > max[0]) max[0] = p.x;
    if (p.y > max[1]) max[1] = p.y;
    if (p.z > max[2]) max[2] = p.z;
  };
  let n = 0, geprueft = 0, flach = 0;
  A.bvh.bvhcast(B.bvh, EINS_THREE, {
    intersectsTriangles: (t1, t2) => {
      if (++geprueft > DREIECKSPAARE_MAX) return true;
      if (koplanar(t1, t2)) return ++flach > KOPLANAR_MAX;
      // drittes Argument (suppressLog) fehlt in den Typen von three-mesh-bvh
      if (!(t1.intersectsTriangle as (o: Triangle, z: Line3, still: boolean) => boolean).call(t1, t2, strecke, true)) return false;
      dazu(strecke.start);
      dazu(strecke.end);
      return ++n >= SCHNITTE_MAX;
    },
  });
  const voll = n >= SCHNITTE_MAX || geprueft > DREIECKSPAARE_MAX || flach > KOPLANAR_MAX;
  return { huelle: n > 0 && !voll ? { min, max } : null, voll };
}

// Strahl je Zelle leicht neben der Mitte: achsparallele Kanten und Achsen liegen dann nicht genau auf einem Strahl
const VERSATZ = 0.5 + 0.0731;

function punktAuf(ax: number, u: number, w: number, t: number, pu: number, pw: number): Vec3 {
  const p: Vec3 = [0, 0, 0];
  p[ax] = t;
  p[u] = pu;
  p[w] = pw;
  return p;
}

// Ein Abschnitt, in dem ein Strahl in beiden Netzen liegt
interface Probe {
  s: number; // Strahlparameter ab `start`
  e: number;
  pu: number; // Lage quer zum Strahl
  pw: number;
  du: number; // Zelle des Strahls im Raster
  dw: number;
}

// Strahlen im Raster n × n über dem Rechteck lo…hi quer zur Achse ax
function abtasten(A: NetzBvh, B: NetzBvh, lo: Vec3, hi: Vec3, ax: number, u: number, w: number, start: number, n: number): Probe[] {
  const du = (hi[u] - lo[u]) / n, dw = (hi[w] - lo[w]) / n;
  const richtung: Vec3 = [0, 0, 0];
  richtung[ax] = 1;
  const proben: Probe[] = [];
  if (!(du >= 0 && dw >= 0)) return proben;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const pu = lo[u] + (i + VERSATZ) * du, pw = lo[w] + (j + VERSATZ) * dw;
      const o = punktAuf(ax, u, w, start, pu, pw);
      const ia = innenAbschnitte(A, o, richtung);
      if (!ia.length) continue;
      const ib = innenAbschnitte(B, o, richtung);
      if (!ib.length) continue;
      for (const [s, e] of schneiden(ia, ib, lo[ax] - start, hi[ax] - start)) proben.push({ s, e, pu, pw, du, dw });
    }
  return proben;
}

// Größter Abstand eines Eckpunkts von `X` (im gemeinsamen Quader) zur Oberfläche von `Y`, wenn er in Y liegt
function eckTiefe(X: NetzBvh, Y: NetzBvh, lo: Vec3, hi: Vec3): number {
  const P = X.positionen;
  const kandidaten: { p: Vec3; q: Vec3; d: number }[] = [];
  const n = P.length / 3;
  const schritt = Math.max(1, Math.floor(n / 4000));
  const ziel = { point: new Vector3(), distance: Infinity, faceIndex: -1 };
  for (let i = 0; i < n; i += schritt) {
    const p: Vec3 = [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    if (p[0] < lo[0] || p[1] < lo[1] || p[2] < lo[2] || p[0] > hi[0] || p[1] > hi[1] || p[2] > hi[2]) continue;
    ziel.distance = Infinity;
    const r = Y.bvh.closestPointToPoint(new Vector3(...p), ziel);
    if (r && r.distance > 1e-9) kandidaten.push({ p, q: v3(r.point), d: r.distance });
  }
  kandidaten.sort((x, y) => y.d - x.d);
  // Zählt nur, wenn der Weg zur Oberfläche von Y durch X führt (Mitte in X): dann ist er die Dicke der Überlappung –
  // die Ecke eines ganz eingeschlossenen Körpers liegt tief in Y, aber ihr Weg nach außen verlässt X sofort
  for (const k of kandidaten.slice(0, ECKEN_MAX)) {
    const mitte: Vec3 = [(k.p[0] + k.q[0]) / 2, (k.p[1] + k.q[1]) / 2, (k.p[2] + k.q[2]) / 2];
    if (istInnen(Y, k.p) && istInnen(X, mitte)) return k.d;
  }
  return 0;
}

// ── Einordnen ───────────────────────────────────────────────────────────────────────────────────────────

export type BefundArt = "kollision" | "nah" | "beruehrung";

/** Exakte Werte aus dem Kern für ein Paar (fehlt ein Feld, gilt das Netz). */
export interface Exakt {
  abstand?: number; // kürzester Abstand der Körper (0 = berühren oder durchdringen)
  volumen?: number; // gemeinsames Volumen (boolean schneiden)
  flaeche?: number; // Oberfläche des Kern-Schnitts (mit dem Volumen: seine Dicke, exakteTiefe)
  min?: Vec3; // Hülle des Kern-Schnitts (Bereich der Überlappung)
  max?: Vec3;
  von?: Vec3;
  nach?: Vec3;
}

export const VOLUMEN_NULL = 1e-6; // mm³: darunter gilt der Kern-Schnitt als leer (bloßes Berühren)

type Grenzen = Pick<KollisionsOptionen, "mindestabstand" | "toleranz">;

// Dicke des Kern-Schnitts aus Volumen und Oberfläche: 2·V/S – für dünne Schichten und Ringe (Passungen, dort entscheidet
// die Toleranz) genau ihre Dicke, sonst eine untere Schranke (Würfel a³: a/3); 0 ohne Oberfläche
const kernDicke = (e: Exakt) => (e.volumen !== undefined && e.flaeche !== undefined && e.flaeche > 0 ? (2 * e.volumen) / e.flaeche : 0);
const netzTiefe = (b: RohBefund) => (b.durchdringung ? (b.tiefe ?? 0) : 0);

/** Angezeigte Tiefe mit Kern-Werten: die größere aus Netz-Tiefe und Dicke des Kern-Schnitts (fängt Überlappungen, die
 *  das Strahlenraster nicht trifft). */
export const exakteTiefe = (b: RohBefund, e: Exakt): number => Math.max(netzTiefe(b), kernDicke(e));

/** Kollision, Berührung, zu nah – oder nichts (null). Monoton im Abstand: näher wird nie „besser“. */
export function einordnen(b: RohBefund, o: Grenzen, exakt?: Exakt): BefundArt | null {
  // Mindestabstand über der Toleranz (Spielprüfung): wer sich berührt, ist zu nah (Abstand 0) – sonst gewollte Berührung
  const beruehrt: BefundArt = o.mindestabstand > o.toleranz ? "nah" : "beruehrung";
  const frei = (d: number): BefundArt | null => (d <= o.toleranz ? beruehrt : d < o.mindestabstand ? "nah" : null);
  if (exakt?.volumen !== undefined || exakt?.abstand !== undefined) {
    // Kollision nur, wenn sicher dicker als die Toleranz: Netz-Tiefe abzüglich Netzfehler (wie ohne Kern – eine Pressung
    // unter der Toleranz bleibt Berührung) oder die Dicke des Kern-Schnitts
    if (exakt.volumen !== undefined && exakt.volumen > VOLUMEN_NULL) return o.toleranz === 0 || Math.max(netzTiefe(b) - b.netzFehler, kernDicke(exakt)) > o.toleranz ? "kollision" : beruehrt;
    return frei(exakt.abstand ?? (exakt.volumen !== undefined ? 0 : b.abstand));
  }
  // Nur Netz: der Netzfehler geht zugunsten „keine Kollision“ (ein Stift im passgenauen Loch überlappt im Netz)
  if (b.durchdringung) return (b.tiefe ?? 0) > o.toleranz + b.netzFehler ? "kollision" : beruehrt;
  return frei(b.abstand);
}

/** Flächenkontakt, dessen Quader dicker ist als die Rundung der Netze und als die Toleranz: das Netz kann eine dünne
 *  Überlappung nicht ausschließen – der Kern soll schneiden. */
export const flachOffen = (f: RohBefund, o: Grenzen): boolean => f.flach === true && (f.flachUnsicher ?? 0) > o.toleranz;

/** Rang für die Kern-Bestätigung (kleiner zuerst, das Budget ist begrenzt): 0 = das Urteil des Netzes kann kippen
 *  (Wert bis auf den Netzfehler an einer Grenze, Durchdringung ohne sichere Tiefe), 1 = Befund (der Kern liefert die
 *  genauen Zahlen), 2 = Flächenkontakt als Befund (Abstand 0 steht schon fest). null = der Kern ändert nichts:
 *  Flächenkontakt und sichere Berührung, wenn Berührungen nicht zählen. */
export function kernRang(f: RohBefund, o: Grenzen): number | null {
  const art = einordnen(f, o), befund = art === "kollision" || art === "nah";
  if (f.flach) return flachOffen(f, o) ? 0 : befund ? 2 : null;
  const e = f.netzFehler + 1e-9;
  // Grenze des Abstands: Mindestabstand (zu nah oder nichts), sonst die Toleranz (Berührung oder nichts); dazu eine
  // verdeckte Überlappung, wenn das Netz knapper trennt als sein Fehler über der Toleranz
  const grenze = o.mindestabstand > o.toleranz ? o.mindestabstand : o.toleranz;
  const knapp = f.durchdringung ? (f.tiefe ?? 0) <= o.toleranz + e : Math.abs(f.abstand - grenze) <= e || f.abstand < e - o.toleranz;
  if (knapp) return 0;
  return befund ? 1 : null;
}

const mitte = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

// Ohne Netz-Tiefe: die tiefste Stelle mitten im Kern-Schnitt, quer durch seine dünnste Richtung
function mittelStrecke(min: Vec3, max: Vec3, tiefe: number): [Vec3, Vec3] {
  let k = 0;
  for (let i = 1; i < 3; i++) if (max[i] - min[i] < max[k] - min[k]) k = i;
  const m = mitte(min, max), h = Math.min(tiefe, max[k] - min[k]) / 2;
  const von: Vec3 = [...m], nach: Vec3 = [...m];
  von[k] -= h;
  nach[k] += h;
  return [von, nach];
}

/** Befund aus Rohbefund, Urteil und (falls da) Kern-Werten: Zahlen, Bereich und Punktpaar passend zur Art. */
export function befundVon(f: RohBefund, art: BefundArt, e?: Exakt): Befund {
  const b: Befund = { ...f, art, ...(e && { exakt: true as const }) };
  const schnitt = e?.volumen !== undefined && e.volumen > VOLUMEN_NULL ? e : undefined;
  if (art === "kollision") {
    if (schnitt) {
      b.volumen = schnitt.volumen;
      b.tiefe = exakteTiefe(f, schnitt);
      if (schnitt.min && schnitt.max) {
        b.min = schnitt.min;
        b.max = schnitt.max;
        if (!(f.durchdringung && (f.tiefe ?? 0) > 0)) [b.von, b.nach] = mittelStrecke(schnitt.min, schnitt.max, b.tiefe);
      }
    }
    return b;
  }
  if (e?.abstand !== undefined) Object.assign(b, { abstand: e.abstand, ...(e.von && { von: e.von }), ...(e.nach && { nach: e.nach }) });
  else if (f.durchdringung || schnitt) {
    // Berührung bzw. dünne Überlappung bei einer Spielprüfung: Abstand 0 an der Berührstelle
    const m = schnitt?.min && schnitt.max ? mitte(schnitt.min, schnitt.max) : mitte(f.von, f.nach);
    Object.assign(b, { abstand: 0, von: m, nach: [...m] });
  }
  return b;
}

/** Bis zu welchem Netzabstand ein Paar weiter muss (Einordnen und Kern-Bestätigung). */
export const schwelleVon = (o: Pick<KollisionsOptionen, "mindestabstand" | "toleranz">, netzFehler: number) => Math.max(o.mindestabstand, o.toleranz) + netzFehler + 1e-9;

// ── Alles zusammen (Worker, Tests) ──────────────────────────────────────────────────────────────────────

export interface Befund extends RohBefund {
  art: BefundArt;
  exakt?: true; // Abstand bzw. Volumen vom Kern bestätigt
}

export interface SchmalErgebnis {
  roh: RohBefund[]; // alle Paare unter der Schwelle (und alle Durchdringungen)
  geprueft: number; // Paare der Schmalphase
  dreiecke: number;
  dauerMs: number;
}

/** Schmalphase für Paare (Ids): Netze vorbereiten, je Paar prüfen. Fortschritt höchstens alle 100 ms. */
export function schmalphase(koerper: readonly KollisionsKoerper[], paare: readonly (readonly [string, string])[], o: KollisionsOptionen, r: Rueckmeldung = {}): SchmalErgebnis {
  const t0 = performance.now();
  const brauchen = new Set(paare.flat());
  const vorbereitet = new Map<string, VorbereiteterKoerper>();
  let zuletzt = 0;
  const melden = (anteil: number, text: string) => {
    if (r.abgebrochen?.()) throw new KollisionAbgebrochen();
    const jetzt = performance.now();
    if (jetzt - zuletzt < 100) return;
    zuletzt = jetzt;
    r.fortschritt?.(anteil, text);
  };
  let dreiecke = 0, n = 0;
  for (const k of koerper) {
    if (!brauchen.has(k.id) || vorbereitet.has(k.id)) continue;
    melden((0.2 * n++) / Math.max(1, brauchen.size), `Netze ${n}/${brauchen.size}`);
    const v = vorbereiten(k);
    dreiecke += v.nb.dreiecke;
    vorbereitet.set(k.id, v);
  }
  const roh: RohBefund[] = [];
  paare.forEach(([a, b], i) => {
    melden(0.2 + (0.8 * i) / Math.max(1, paare.length), `Paare ${i}/${paare.length}`);
    const A = vorbereitet.get(a), B = vorbereitet.get(b);
    if (!A || !B) return;
    const f = paarPruefen(A, B, schwelleVon(o, A.nb.toleranz + B.nb.toleranz), o.raster ?? RASTER);
    if (f) roh.push(f);
  });
  return { roh, geprueft: paare.length, dreiecke, dauerMs: performance.now() - t0 };
}

export interface KollisionsErgebnis {
  befunde: Befund[]; // Kollisionen (nach Volumen), dann zu nah (nach Abstand)
  beruehrungen: number;
  koerper: number;
  paare: number; // nach der Breitphase
  ausgelassen: { gruppe: number; gesperrt: number };
  dreiecke: number;
  dauerMs: number;
}

/** Befunde sortieren: Kollisionen zuerst (größtes Volumen vorn), dann zu nah (kleinster Abstand vorn). */
export function befundeSortieren(b: Befund[]): Befund[] {
  const rang = (x: Befund) => (x.art === "kollision" ? 0 : x.art === "nah" ? 1 : 2);
  return b.sort((x, y) => rang(x) - rang(y) || (x.art === "kollision" ? (y.volumen ?? 0) - (x.volumen ?? 0) : x.abstand - y.abstand) || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

/** Breit- und Schmalphase nur aus Netzen (ohne Kern): für den Worker-losen Weg und die Tests. */
export function kollisionenPruefen(koerper: readonly KollisionsKoerper[], umfang: KollisionsUmfang, o: KollisionsOptionen, r: Rueckmeldung = {}): KollisionsErgebnis {
  const t0 = performance.now();
  const boxen = koerper.map((k) => ({ id: k.id, ...weltHuelleNetz(k.netz, k.matrix), ...(k.gruppe !== undefined && { gruppe: k.gruppe }), ...(k.gesperrt && { gesperrt: true }) }));
  const rand = Math.max(o.mindestabstand, o.toleranz) + 2 * Math.max(0, ...koerper.map((k) => (k.netz.toleranz ?? 0) * massstab(k.matrix))) + 1e-6;
  const bp = breitphase(boxen, umfang, rand, o);
  const s = schmalphase(koerper, bp.paare.map(([i, j]) => [koerper[i].id, koerper[j].id] as const), o, r);
  const befunde: Befund[] = [];
  let beruehrungen = 0;
  for (const f of s.roh) {
    const art = einordnen(f, o);
    if (art === "beruehrung") beruehrungen++;
    else if (art) befunde.push(befundVon(f, art));
  }
  return { befunde: befundeSortieren(befunde), beruehrungen, koerper: bp.koerper, paare: bp.paare.length, ausgelassen: bp.ausgelassen, dreiecke: s.dreiecke, dauerMs: performance.now() - t0 };
}

const massstab = (m?: Matrix4) => (m ? Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])) : 1);

/** Hüllquader eines Netzes in Weltlage. */
export function weltHuelleNetz(n: NetzQuelle, m?: Matrix4): { min: Vec3; max: Vec3 } {
  const P = n.positionen;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    let x = P[i], y = P[i + 1], z = P[i + 2];
    if (m) [x, y, z] = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  return { min, max };
}
