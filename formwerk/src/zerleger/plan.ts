// STL-Zerleger (0.95, Plan „Ideen 1–10“ Zeile SZ und §3.2 „Armierung ↔ STL-Zerleger“, Recherche 2026-11-03 (c)) –
// die Planung, rein und ohne Oberfläche. Ein Netz (Netzkörper oder tessellierter Körper, in Weltlage) wird an
// achsparallelen Ebenen in Teile geschnitten, die in das Bettmaß passen; an jeder Schnittfläche sitzen Dübelkanäle.
// Die Rechnung mit manifold-3d (Schneiden, Zerfallen, Drucklage, Kanäle abziehen, Bilanz) steht in ausfuehren.ts.
//
// Formwerk ist druckerfrei (F13): Das Bettmaß ist ein sichtbarer Parameter mit Startwert (STARTWERTE.zerleger,
// früher das Profil „generisch 0,4“ 250 × 210 × 210). Nutzbar ist es abzüglich `rand` je Seite in X und Y.
//
// Verfahren (Recherche c1: für das MVP ebene, achsparallele Schnitte – eine Optimierung à la Chopper kommt später):
// 1. Raster: kleinste Zahl Zellen nx·ny·nz über die Hülle des Netzes, deren Maße – in irgendeiner der 24 achsgleichen
//    Drehungen – ins nutzbare Bett passen (Gleichstand: kleinere Schnittfläche); gleichmäßig verteilt. Oder von Hand:
//    Schnittlagen je Achse. Liegen Netzpunkte (fast) in einer Schnittebene, rückt die Ebene um 0,05 mm (Fallstrick c4.2).
// 2. Je Schnittebene der Querschnitt (analyse/schnitt.ts, Fuß F), je Zellenpaar mit dem Zellenrechteck geschnitten
//    (geometrie/kontur2d.ts) → Inseln (jede ist eine gemeinsame Fläche zweier Teile).
// 3. Dübel je Insel: die Insel in `anzahl` Streifen quer zu ihrer Hauptachse teilen, je Streifen der Pol der
//    Unzugänglichkeit (polLabelMit) – nur wenn er ≥ R + w vom Rand liegt (R = größter Profilradius, w = Mindestwand),
//    sonst ein Dübel weniger. Sperrzonen (armierung-plan.ts `sperrzone`, Stabkanal) halten Dübel fern.
// 4. Lochtiefe je Seite: Startwert 2·d + Klebekammer, begrenzt durch die Zelle (Gegenseite ebenfalls geschnitten:
//    halbe Zelle) und durch den Freiraum entlang des Lochs – Stationen mit dem Armierungs-Planer (`freiraumFeld`:
//    Querschnitt quer zur Achse, Abstand zur Haut): bis zum Lochende ringsum R + w, dahinter w Material auf der
//    Achse (Stufe). Zu flach (< d + Kammer) → der Dübel entfällt mit Meldung.
//    Löcher einer Zelle, die einander zu nahe kommen (Achsabstand < 2R + w), lassen den späteren Dübel entfallen.
// 5. Kanalmaß über den Armierungs-Planer (`kanalMass`): stehend (rund) bzw. liegend (Tropfen) entscheidet erst die
//    Drucklage des Teils (ausfuehren.ts) – hier stehen beide Maße für Anzeige und Prüfung.

import { ARMIERUNG_START, freiraumFeld, halbzeugVon, kanalMass, type KanalMass, type Vorbereitung, armierungVorbereiten, zahl } from "../werkzeuge/armierung-plan.ts";
import { netzSchnitt } from "../analyse/schnitt.ts";
import type { Halbzeug } from "../daten/halbzeuge.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { flaeche, grenzen, type Kontur2D, type P2, rechteck, type Ring, schneiden, teil } from "../geometrie/kontur2d.ts";
import { polLabelMit, randAbstand } from "../geometrie/machbarkeit.ts";
import type { Ebene, Vec3 } from "../kern2/protokoll.ts";
import { volumen as netzVolumen } from "../netz/netz.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { minus, plus, mal, punkt } from "../werkzeuge/mathe.ts";

export type Achse = 0 | 1 | 2;
export type Schnittart = "auto" | "hand";
export type KanalArt = "duebel" | "keine";
export type Schnitte = [number[], number[], number[]];

// ── Startwerte ───────────────────────────────────────────────────────────────────────────────────────────────
export const ZERLEGER_START = Object.freeze({
  bett: Object.freeze([STARTWERTE.zerleger.bettX, STARTWERTE.zerleger.bettY, STARTWERTE.zerleger.bettZ]) as readonly [number, number, number],
  rand: 5, // je Seite in X und Y (Skirt, Reinigungslinie); Z bleibt voll
  halbzeug: "buche-8", // Holzdübel Ø8 aus dem Halbzeug-Katalog (F9)
  anzahl: 2, // Dübel je Schnittfläche: höchstens 2 passgenaue (Recherche c3: sonst überbestimmt)
  einsteckFaktor: 2, // Einstecktiefe je Seite = 2·d (Recherche c3: 2–3 × Ø)
  kammer: 1.5, // Klebekammer je Loch – zusammen ≈ 3 mm tiefer als der Dübel (Dictum, wie ARMIERUNG_START.klebekammer)
  wand: ARMIERUNG_START.wand, // Mindestwand um das Loch (3)
  fase: ARMIERUNG_START.fase, // 45°-Einführfase an stehenden Löchern (0,8; gegen den Elefantenfuß)
  teileMax: 500,
  splitterVolumen: 1000, // mm³: kleinere Teile melden (Fallstrick c4.5)
  splitterDicke: 2, // mm
  ebenenAbstand: 1e-4, // Netzpunkte (fast) genau in einer Schnittebene → Ebene verschieben …
  ebenenVersatz: 0.05, // … in Schritten von ±0,05 mm (höchstens 20)
  ebenenLuft: 0.01, // verschobene Ebene bleibt so weit von Nachbarschnitt und Hülle
  schnittAbstand: 1, // mm: Schnitte von Hand näher beieinander werden zusammengefasst
  spielraum: 1, // Auto-Raster: Zellen um 1 mm kleiner als das nutzbare Bett (Platz fürs Verschieben)
});

export class ZerlegerFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "ZerlegerFehler";
  }
}

export interface Sperrzone {
  von: Vec3;
  bis: Vec3;
  radius: number;
}

export interface ZerlegerEinstellungen {
  bett?: Vec3;
  rand?: number;
  schnittart?: Schnittart; // Vorgabe auto
  schnitte?: Schnitte; // von Hand: Weltlagen je Achse
  kanaele?: KanalArt; // Vorgabe duebel
  halbzeug?: string; // Katalog-Id oder „eigen“ (dann d)
  d?: number; // gemessener Ø
  s?: number; // Klebespalt radial (Vorgabe: Halbzeug)
  anzahl?: number; // Dübel je Fläche 1 … 4
  tiefe?: number; // Lochtiefe je Seite; fehlt/0 = auto (2·d + Kammer)
  kammer?: number;
  w?: number;
  fase?: boolean; // Vorgabe an
  kegelende?: boolean; // Vorgabe an: stehende Löcher, die nach oben enden, bekommen eine Kegelspitze statt Decke
  zugabeStehend?: number;
  zugabeLiegend?: number;
  sperrzonen?: readonly Sperrzone[];
  signal?: AbortSignal;
}

// ── Vorbereitung (einmal je Netz) ────────────────────────────────────────────────────────────────────────────
export interface ZerlegerVorbereitung {
  name: string;
  netz: NetzDaten; // Welt
  vorb: Vorbereitung; // Armierungs-Planer: Weltnetz + BVH (ein Teil, keine Fugen)
  min: Vec3;
  max: Vec3;
  volumen: number;
  sortiert: [Float64Array, Float64Array, Float64Array]; // Punktlagen je Achse (Schnittebenen verschieben)
}

/** BVH, Hülle, Volumen und sortierte Punktlagen des Weltnetzes – die Vorschau plant danach mit wechselnden Werten. */
export function zerlegerVorbereiten(netz: NetzDaten, name = "Netz"): ZerlegerVorbereitung {
  if (!netz.indizes.length) throw new ZerlegerFehler("Das Netz ist leer");
  const vorb = armierungVorbereiten([{ id: "original", name, netz }]);
  const P = netz.positionen;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const n = P.length / 3;
  const sortiert = [0, 1, 2].map(() => new Float64Array(n)) as [Float64Array, Float64Array, Float64Array];
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) {
      const x = P[3 * i + a];
      sortiert[a][i] = x;
      if (x < min[a]) min[a] = x;
      if (x > max[a]) max[a] = x;
    }
  for (const s of sortiert) s.sort();
  const volumen = netzVolumen(netz);
  if (!(volumen > 0)) throw new ZerlegerFehler(`„${name}“ hat kein positives Volumen – erst „Netz reparieren“`);
  return { name, netz, vorb, min, max, volumen, sortiert };
}

// ── Raster ───────────────────────────────────────────────────────────────────────────────────────────────────
const EPS = 1e-9;
const aufsteigend = (v: readonly number[]) => [...v].sort((a, b) => a - b);

/** Passt eine Box (Maße) in irgendeiner achsgleichen Drehung in `nutz`? Sortiert gegen sortiert genügt. */
export function passtGedreht(masse: readonly number[], nutz: readonly number[]): boolean {
  const a = aufsteigend(masse), b = aufsteigend(nutz);
  return a.every((x, i) => x <= b[i] + 1e-6);
}

/** Kleinstes Raster nx·ny·nz, dessen Zellen (gleich groß) gedreht ins nutzbare Bett passen; Gleichstand: kleinere
 *  Schnittfläche Σ, dann weniger waagrechte Schnitte. null, wenn mehr als `teileMax` Zellen nötig wären. */
export function rasterPlanen(groesse: Vec3, nutzBett: Vec3, teileMax = ZERLEGER_START.teileMax, spielraum = 0): [number, number, number] | null {
  const nutz = nutzBett.map((x) => x - spielraum);
  if (!nutz.every((x) => Number.isFinite(x) && x > 0)) return null;
  const klein = Math.min(...nutz);
  const grenze = groesse.map((L) => Math.max(1, Math.ceil(L / klein - EPS)));
  let best: { n: [number, number, number]; teile: number; flaeche: number } | null = null;
  for (let nx = 1; nx <= grenze[0]; nx++)
    for (let ny = 1; ny <= grenze[1] && nx * ny <= teileMax; ny++)
      for (let nz = 1; nz <= grenze[2] && nx * ny * nz <= teileMax; nz++) {
        if (!passtGedreht([groesse[0] / nx, groesse[1] / ny, groesse[2] / nz], nutz)) continue;
        const teile = nx * ny * nz;
        const fl = (nx - 1) * groesse[1] * groesse[2] + (ny - 1) * groesse[0] * groesse[2] + (nz - 1) * groesse[0] * groesse[1];
        if (!best || teile < best.teile || (teile === best.teile && (fl < best.flaeche - 1e-6 || (fl < best.flaeche + 1e-6 && nz < best.n[2])))) best = { n: [nx, ny, nz], teile, flaeche: fl };
        break; // größere nz ergeben nur mehr Teile
      }
  return best?.n ?? null;
}

// Netzpunkte nahe der Ebene? (binäre Suche in den sortierten Lagen)
function punkteNahe(sortiert: Float64Array, c: number, abstand: number): boolean {
  let lo = 0, hi = sortiert.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sortiert[m] < c - abstand) lo = m + 1;
    else hi = m;
  }
  return lo < sortiert.length && sortiert[lo] <= c + abstand;
}

// ── Plan ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Zelle {
  index: number; // i + nx·j + nx·ny·k (X am schnellsten, unten zuerst)
  ijk: [number, number, number];
  min: Vec3; // Zellgrenzen; außen die Hülle des Netzes
  max: Vec3;
  innen: [[boolean, boolean], [boolean, boolean], [boolean, boolean]]; // je Achse: unten/oben eine Schnittebene?
}
export interface Duebel {
  nr: number;
  achse: Achse;
  lage: number; // Ebene: Weltkoordinate `achse` = lage
  punkt: Vec3; // Mitte auf der Schnittfläche (Welt)
  zellen: [number, number]; // Zelle unter (−) und über (+) der Ebene
  tiefe: [number, number]; // Lochtiefe ins Teil unter/über der Ebene (ohne Fase und Kegelspitze)
  frei: number; // Abstand der Mitte zum Rand der Fläche
  stift: number; // Länge des Stifts = Σ tiefe − 2·Kammer
}
export interface SchnittFlaeche {
  achse: Achse;
  lage: number;
  zellen: [number, number];
  inseln: number;
  flaeche: number; // mm²
  duebel: number;
}
export interface ZerlegerMass {
  halbzeug: Halbzeug;
  d: number;
  s: number;
  stehend: KanalMass; // Loch quer zum Bett (rund)
  liegend: KanalMass; // Loch waagrecht (Tropfen)
  rAussen: number; // größter Profilradius (Tropfenspitze bzw. Fase)
  w: number;
  kammer: number;
  einsteck: number; // Einstecktiefe je Seite
  tiefe: number; // Lochtiefe je Seite (Vorgabe, vor den Grenzen)
  fase: number; // 0 = aus
  kegelende: boolean;
}
export interface ZerlegerPlan {
  ok: boolean;
  fehler: string[];
  warnungen: string[];
  hinweise: string[];
  name: string;
  bett: Vec3;
  rand: number;
  nutz: Vec3; // Bett − 2·rand in X/Y
  min: Vec3;
  max: Vec3;
  volumen: number; // Original (Welt)
  schnittart: Schnittart;
  schnitte: Schnitte; // Weltlagen je Achse (nach dem Verschieben)
  raster: [number, number, number];
  zellen: Zelle[];
  kanaele: KanalArt;
  mass: ZerlegerMass;
  flaechen: SchnittFlaeche[];
  duebel: Duebel[];
  stifte: { laenge: number; anzahl: number }[];
  vorschau: Vec3[][]; // Polylinien (Welt): Schnittebenen, Dübelkreise
  fugen: Vec3[][]; // Schnittkonturen (Welt) – in der Vorschau grün wie die Querfugen der Armierung
}

const achsen: readonly Achse[] = [0, 1, 2];
const einheitsVektor = (a: Achse, s = 1): Vec3 => [a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0];
const naechste = (a: Achse, k: 1 | 2): Achse => ((a + k) % 3) as Achse;
// Ebene x_a = c: u = Achse a+1, v = Achse a+2 (e_a × e_{a+1} = e_{a+2})
const ebeneVon = (a: Achse, c: number): Ebene => ({ ursprung: einheitsVektor(a, c), normale: einheitsVektor(a), xRichtung: einheitsVektor(naechste(a, 1)) });
const weltAus = (a: Achse, c: number, [u, v]: P2): Vec3 => {
  const p: Vec3 = [0, 0, 0];
  p[a] = c;
  p[naechste(a, 1)] = u;
  p[naechste(a, 2)] = v;
  return p;
};

/** Die Dübelmaße (Kanalmaß über den Armierungs-Planer). Wirft bei unsinnigen Werten. */
export function zerlegerMass(e: ZerlegerEinstellungen = {}): ZerlegerMass {
  const halbzeug = halbzeugVon({ halbzeug: e.halbzeug ?? ZERLEGER_START.halbzeug, d: e.d });
  const d = e.d ?? halbzeug.d;
  const s = e.s ?? halbzeug.klebespalt;
  const w = e.w ?? ZERLEGER_START.wand;
  const kammer = e.kammer ?? ZERLEGER_START.kammer;
  for (const [n, x, lo, hi] of [["Dübel-Ø", d, 2, 30], ["Klebespalt", s, 0, 1], ["Mindestwand", w, STARTWERTE.grenze.wand, 20], ["Klebekammer", kammer, 0, 10]] as const)
    if (!(Number.isFinite(x) && x >= lo - EPS && x <= hi + EPS)) throw new ZerlegerFehler(`${n} ${zahl(x)} mm liegt außerhalb ${zahl(lo)} … ${zahl(hi)}`);
  const zug = { zugabeStehend: e.zugabeStehend, zugabeLiegend: e.zugabeLiegend };
  const stehend = kanalMass(d, s, "stehend", zug);
  const liegend = kanalMass(d, s, "liegend", zug);
  const fase = e.fase === false ? 0 : ZERLEGER_START.fase;
  const einsteck = ZERLEGER_START.einsteckFaktor * d;
  const tiefe = e.tiefe && e.tiefe > 0 ? e.tiefe : einsteck + kammer;
  if (!(tiefe >= d + kammer - EPS && tiefe <= 500)) throw new ZerlegerFehler(`Lochtiefe ${zahl(tiefe)} mm: mindestens Ø + Kammer = ${zahl(d + kammer)} mm`);
  const rAussen = Math.max(stehend.r + fase, liegend.r * Math.SQRT2);
  return { halbzeug, d, s, stehend, liegend, rAussen, w, kammer, einsteck, tiefe, fase, kegelende: e.kegelende !== false };
}

/** Der Plan: Raster, Schnittflächen, Dübel, Vorschau. Wirft nur bei unsinnigen Eingaben; Fehler des Falls stehen in
 *  `fehler` (z. B. Zelle zu groß bei Schnitten von Hand), Hinweise zu entfallenen Dübeln in `warnungen`. */
export function zerlegerPlanen(v: ZerlegerVorbereitung, e: ZerlegerEinstellungen = {}): ZerlegerPlan {
  const bett: Vec3 = [...(e.bett ?? ZERLEGER_START.bett)] as Vec3;
  const rand = e.rand ?? ZERLEGER_START.rand;
  if (!bett.every((x) => Number.isFinite(x) && x > 0)) throw new ZerlegerFehler("Das Bettmaß muss in X, Y und Z größer als 0 sein");
  if (!(Number.isFinite(rand) && rand >= 0)) throw new ZerlegerFehler("Der Rand darf nicht negativ sein");
  const nutz: Vec3 = [bett[0] - 2 * rand, bett[1] - 2 * rand, bett[2]];
  if (!(nutz[0] > 0 && nutz[1] > 0)) throw new ZerlegerFehler(`Rand ${zahl(rand)} mm lässt vom Bett ${zahl(bett[0])} × ${zahl(bett[1])} nichts übrig`);
  const schnittart = e.schnittart ?? "auto";
  const kanaele = e.kanaele ?? "duebel";
  const anzahl = e.anzahl ?? ZERLEGER_START.anzahl;
  if (!(Number.isInteger(anzahl) && anzahl >= 1 && anzahl <= 4)) throw new ZerlegerFehler("Dübel je Fläche: 1 bis 4");
  const mass = zerlegerMass(e);
  const fehler: string[] = [], warnungen: string[] = [], hinweise: string[] = [];
  const groesse: Vec3 = [v.max[0] - v.min[0], v.max[1] - v.min[1], v.max[2] - v.min[2]];

  // 1. Schnittlagen
  let schnitte: Schnitte;
  if (schnittart === "auto") {
    const n = rasterPlanen(groesse, nutz, ZERLEGER_START.teileMax, ZERLEGER_START.spielraum);
    if (!n) throw new ZerlegerFehler(`Mehr als ${ZERLEGER_START.teileMax} Teile nötig – das Bettmaß ${zahl(nutz[0])} × ${zahl(nutz[1])} × ${zahl(nutz[2])} ist für ${zahl(groesse[0], 0)} × ${zahl(groesse[1], 0)} × ${zahl(groesse[2], 0)} mm zu klein`);
    schnitte = achsen.map((a) => Array.from({ length: n[a] - 1 }, (_, j) => v.min[a] + ((j + 1) * groesse[a]) / n[a])) as Schnitte;
  } else {
    schnitte = achsen.map((a) => {
      const roh = aufsteigend((e.schnitte?.[a] ?? []).filter((c) => Number.isFinite(c)));
      const drin = roh.filter((c) => c > v.min[a] + EPS && c < v.max[a] - EPS);
      if (drin.length < roh.length) hinweise.push(`${roh.length - drin.length} Schnitt${roh.length - drin.length === 1 ? "" : "e"} quer zu ${"XYZ"[a]} liegt außerhalb des Netzes (${zahl(v.min[a])} … ${zahl(v.max[a])}) und entfällt`);
      // Lagen näher als schnittAbstand ergäben Splitter (und könnten sich beim Verschieben überholen): zusammenfassen
      const aus: number[] = [];
      for (const c of drin) {
        if (aus.length && c - aus[aus.length - 1] < ZERLEGER_START.schnittAbstand) {
          hinweise.push(`Schnitt quer zu ${"XYZ"[a]} bei ${zahl(c)} liegt näher als ${zahl(ZERLEGER_START.schnittAbstand)} mm am vorigen (${zahl(aus[aus.length - 1])}) und entfällt`);
          continue;
        }
        aus.push(c);
      }
      return aus;
    }) as Schnitte;
  }
  // Netzpunkte in einer Ebene: Ebene verschieben (koplanare Flächen, Fallstrick c4.2)
  // Der Versatz bleibt zwischen dem schon gesetzten vorigen und dem nächsten Schnitt (bzw. der Hülle), mit Luft –
  // die Reihenfolge bleibt so erhalten. Findet sich keine freie Lage, bleibt der Schnitt (manifold schneidet auch dort).
  for (const a of achsen) {
    const roh = schnitte[a], neu: number[] = [];
    roh.forEach((c0, i) => {
      const lo = (i > 0 ? neu[i - 1] : v.min[a]) + ZERLEGER_START.ebenenLuft;
      const hi = (i + 1 < roh.length ? roh[i + 1] : v.max[a]) - ZERLEGER_START.ebenenLuft;
      let c = c0;
      if (punkteNahe(v.sortiert[a], c0, ZERLEGER_START.ebenenAbstand))
        for (let k = 1; k <= 20; k++) {
          const x = c0 + (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * ZERLEGER_START.ebenenVersatz;
          if (x > lo && x < hi && !punkteNahe(v.sortiert[a], x, ZERLEGER_START.ebenenAbstand)) {
            c = x;
            break;
          }
        }
      if (c !== c0) hinweise.push(`Schnitt quer zu ${"XYZ"[a]} bei ${zahl(c0)} um ${zahl(c - c0)} mm verschoben – dort liegen Netzpunkte`);
      neu.push(c);
    });
    for (let i = 0; i < neu.length; i++)
      if (!(neu[i] > (i > 0 ? neu[i - 1] : v.min[a]) && neu[i] < v.max[a])) throw new ZerlegerFehler(`Schnittlagen quer zu ${"XYZ"[a]} sind nicht aufsteigend (${neu.map((x) => zahl(x)).join("; ")})`);
    schnitte[a] = neu;
  }
  const raster: [number, number, number] = [schnitte[0].length + 1, schnitte[1].length + 1, schnitte[2].length + 1];
  const teileZahl = raster[0] * raster[1] * raster[2];
  if (teileZahl > ZERLEGER_START.teileMax) throw new ZerlegerFehler(`${teileZahl} Zellen – höchstens ${ZERLEGER_START.teileMax}`);

  // 2. Zellen
  const grenzenVon = (a: Achse) => [v.min[a], ...schnitte[a], v.max[a]];
  const g = achsen.map(grenzenVon);
  const zellen: Zelle[] = [];
  const zelleIndex = (i: number, j: number, k: number) => i + raster[0] * (j + raster[1] * k);
  for (let k = 0; k < raster[2]; k++)
    for (let j = 0; j < raster[1]; j++)
      for (let i = 0; i < raster[0]; i++) {
        const ijk: [number, number, number] = [i, j, k];
        zellen.push({
          index: zelleIndex(i, j, k), ijk,
          min: achsen.map((a) => g[a][ijk[a]]) as Vec3,
          max: achsen.map((a) => g[a][ijk[a] + 1]) as Vec3,
          innen: achsen.map((a) => [ijk[a] > 0, ijk[a] < raster[a] - 1]) as Zelle["innen"],
        });
      }
  for (const z of zellen) {
    const m: Vec3 = [z.max[0] - z.min[0], z.max[1] - z.min[1], z.max[2] - z.min[2]];
    if (!passtGedreht(m, nutz)) fehler.push(`Zelle ${z.index + 1} (${m.map((x) => zahl(x, 1)).join(" × ")} mm) ist größer als das nutzbare Bett ${nutz.map((x) => zahl(x, 1)).join(" × ")} – mehr Schnitte setzen`);
  }

  // 3. Schnittflächen und Dübel
  const flaechen: SchnittFlaeche[] = [];
  const duebel: Duebel[] = [];
  const vorschau: Vec3[][] = [];
  const fugen: Vec3[][] = [];
  const rq = mass.rAussen + mass.w; // Mitte so weit vom Rand der Fläche
  const rInnen = Math.max(mass.stehend.r, mass.liegend.r * Math.SQRT2); // im Teil (ohne Fase)
  const kegelH = mass.kegelende ? mass.stehend.r : 0; // schlimmster Fall: stehendes Loch mit Kegelspitze
  const sperrAbstand = (p: Vec3) => (e.sperrzonen ?? []).reduce((m, z) => Math.min(m, streckenAbstand(p, z.von, z.bis) - z.radius), Infinity);
  const offen = 1; // mm: äußere Zellgrenzen etwas über die Hülle hinaus
  // Freiraum-Felder je Station (Armierungs-Planer), einmal je Ebene – alle Dübel einer Schnittfläche teilen sie
  const felder = new Map<string, (q: Vec3) => number>();
  const feld = (a: Achse, c: number) => {
    const s = `${a}|${c}`;
    let f = felder.get(s);
    if (!f) felder.set(s, (f = freiraumFeld(v.vorb, einheitsVektor(a, c), einheitsVektor(a))));
    return f;
  };
  for (const a of achsen) {
    const [b, c] = [naechste(a, 1), naechste(a, 2)];
    for (let ci = 0; ci < schnitte[a].length; ci++) {
      e.signal?.throwIfAborted();
      const lage = schnitte[a][ci];
      const ebene = ebeneVon(a, lage);
      const s = netzSchnitt(v.vorb.bvhs[0], ebene, { glaetten: false });
      // Vorschau: Rechteck der Ebene über die Hülle und die Schnittkonturen
      const r0: P2 = [v.min[b] - 2, v.min[c] - 2], r1: P2 = [v.max[b] + 2, v.max[c] + 2];
      vorschau.push([[r0[0], r0[1]], [r1[0], r0[1]], [r1[0], r1[1]], [r0[0], r1[1]], [r0[0], r0[1]]].map((q) => weltAus(a, lage, q as P2)));
      for (const sch of s.schleifen) if (sch.punkte.length > 1) fugen.push([...sch.punkte, sch.punkte[0]].map((q) => weltAus(a, lage, q)));
      for (let jb = 0; jb < raster[b]; jb++)
        for (let jc = 0; jc < raster[c]; jc++) {
          const lo = (achse: Achse, j: number) => (j === 0 ? v.min[achse] - offen : g[achse][j]);
          const hi = (achse: Achse, j: number) => (j === raster[achse] - 1 ? v.max[achse] + offen : g[achse][j + 1]);
          const ijkU: [number, number, number] = [0, 0, 0], ijkO: [number, number, number] = [0, 0, 0];
          ijkU[a] = ci;
          ijkO[a] = ci + 1;
          ijkU[b] = ijkO[b] = jb;
          ijkU[c] = ijkO[c] = jc;
          const zU = zelleIndex(...ijkU), zO = zelleIndex(...ijkO);
          const inseln = schneiden(s.kontur, teil(rechteck(lo(b, jb), lo(c, jc), hi(b, jb), hi(c, jc))));
          const fl = flaeche(inseln);
          const sf: SchnittFlaeche = { achse: a, lage, zellen: [zU, zO], inseln: inseln.length, flaeche: fl, duebel: 0 };
          flaechen.push(sf);
          if (kanaele === "keine") continue;
          for (const insel of inseln) {
            const k = [insel];
            const sperr2 = (q: P2) => sperrAbstand(weltAus(a, lage, q)) + mass.w;
            const gesetzt = duebelSetzen(k, anzahl, rq, sperr2);
            if (!gesetzt.punkte.length) {
              warnungen.push(`Fläche quer zu ${"XYZ"[a]} bei ${zahl(lage)} (Teile ${zU + 1}/${zO + 1}, ${zahl(flaeche(k), 0)} mm²) ist zu schmal für einen Dübel: Innenkreis Ø ${zahl(2 * Math.max(0, gesetzt.bestes))} mm, nötig Ø ${zahl(2 * rq)} mm`);
              continue;
            }
            const randInsel = randAbstand(k);
            for (const q of gesetzt.punkte) {
              const p = weltAus(a, lage, q);
              const tiefe: [number, number] = [0, 0];
              let grund = "";
              for (const seite of [0, 1] as const) {
                const z = zellen[seite === 0 ? zU : zO];
                const breite = seite === 0 ? lage - z.min[a] : z.max[a] - lage;
                const gegenInnen = z.innen[a][seite === 0 ? 0 : 1];
                const grenze = (gegenInnen ? (breite - mass.w) / 2 : breite - mass.w) - kegelH;
                let t = Math.min(mass.tiefe, grenze);
                // Freiraum entlang des Lochs (Armierungs-Planer): Querschnitt quer zur Achse, Abstand zur Haut.
                // Bis zum Lochende (mit Kegelspitze) braucht es ringsum rInnen + w, dahinter noch w Material auf der Achse
                // (Stufe, Deckfläche). Erste Verletzung je Bedingung: Stationen ≤ 2 mm, dann halbieren.
                const dir = einheitsVektor(a, seite === 0 ? -1 : 1);
                const frei = (st: number) => {
                  const pt = plus(p, mal(dir, st));
                  return Math.min(feld(a, lage + (seite === 0 ? -1 : 1) * st)(pt), sperrAbstand(pt) + mass.w);
                };
                if (t > 0) {
                  const b1 = ersteVerletzung((st) => frei(st) >= rInnen + mass.w, t + kegelH);
                  const b2 = ersteVerletzung((st) => frei(st) > 0, t + kegelH + mass.w);
                  t = Math.min(t, b1 - kegelH, b2 - mass.w - kegelH);
                }
                tiefe[seite] = t;
                if (t < mass.d + mass.kammer - 1e-6) grund ||= `Loch ins Teil ${(seite === 0 ? zU : zO) + 1} nur ${zahl(Math.max(0, t))} mm tief (mindestens ${zahl(mass.d + mass.kammer)})`;
              }
              const ort = `bei ${["x", "y", "z"][a]} = ${zahl(lage)}, ${["x", "y", "z"][b]} ${zahl(q[0])}, ${["x", "y", "z"][c]} ${zahl(q[1])}`;
              if (grund) {
                warnungen.push(`Dübel ${ort} entfällt: ${grund}`);
                continue;
              }
              const neu: Duebel = { nr: duebel.length + 1, achse: a, lage, punkt: p, zellen: [zU, zO], tiefe, frei: Math.min(randInsel(q), sperr2(q)), stift: tiefe[0] + tiefe[1] - 2 * mass.kammer };
              // Löcher derselben Zelle dürfen sich nicht nahe kommen
              const konflikt = duebel.find((x) => [0, 1].some((sx) => [0, 1].some((sn) => x.zellen[sx] === neu.zellen[sn] && lochAbstand(x, sx as 0 | 1, neu, sn as 0 | 1, kegelH) < 2 * rInnen + mass.w)));
              if (konflikt) {
                warnungen.push(`Dübel ${ort} entfällt: zu nah an Dübel ${konflikt.nr}`);
                continue;
              }
              duebel.push(neu);
              sf.duebel++;
              vorschau.push(kreisWelt(a, lage, q, mass.stehend.r));
            }
          }
        }
    }
  }
  const stifteMap = new Map<number, number>();
  for (const x of duebel) {
    const l = Math.round(x.stift * 10) / 10;
    stifteMap.set(l, (stifteMap.get(l) ?? 0) + 1);
  }
  const stifte = [...stifteMap].sort((p, q) => q[0] - p[0]).map(([laenge, anzahl]) => ({ laenge, anzahl }));
  if (kanaele === "duebel" && duebel.length) {
    hinweise.push(`${duebel.length} Dübel ${mass.halbzeug.name}: ${stifte.map((x) => `${x.anzahl} × ${zahl(x.laenge, 1)} mm`).join(", ")} – Loch Ø ${zahl(mass.stehend.D, 2)} stehend / ${zahl(mass.liegend.D, 2)} liegend (Startwerte), je ${zahl(mass.tiefe, 1)} mm tief`);
    hinweise.push("Dübel richten aus, der Kleber hält: kleine Nähte Sekundenkleber, große belastete Nähte Epoxid");
  }
  return {
    ok: fehler.length === 0, fehler, warnungen, hinweise, name: v.name, bett, rand, nutz, min: v.min, max: v.max, volumen: v.volumen,
    schnittart, schnitte, raster, zellen, kanaele, mass, flaechen, duebel, stifte, vorschau, fugen,
  };
}

// ── Dübel auf einer Insel ────────────────────────────────────────────────────────────────────────────────────
/** Bis zu `anzahl` Dübel auf einer Fläche: in Streifen quer zur Hauptachse geteilt, je Streifen der Pol; jeder muss
 *  ≥ rq vom Streifenrand liegen (so auch voneinander). Geht es nicht, einer weniger. `extra`: weitere Abstands-
 *  funktion (Sperrzonen). `bestes`: größter gefundener Abstand (für die Meldung). */
export function duebelSetzen(k: Kontur2D, anzahl: number, rq: number, extra: (p: P2) => number = () => Infinity): { punkte: P2[]; bestes: number } {
  let bestes = -Infinity;
  const gr = grenzen(k);
  if (!gr) return { punkte: [], bestes: 0 };
  const achse = hauptachse2(k);
  for (let n = anzahl; n >= 1; n--) {
    const streifen = n === 1 ? [k] : streifenTeilen(k, n, achse, gr);
    const punkte: P2[] = [];
    for (const st of streifen) {
      const sg = grenzen(st);
      if (!sg) break;
      const f = randAbstand(st);
      const pol = polLabelMit((p) => Math.min(f(p), extra(p)), sg, 0.01, schwerpunkt2(st) ?? undefined);
      bestes = Math.max(bestes, pol.radius);
      if (pol.radius < rq) break;
      punkte.push([runden4(pol.punkt[0]), runden4(pol.punkt[1])]);
    }
    if (punkte.length === streifen.length) return { punkte, bestes };
  }
  return { punkte: [], bestes };
}
const runden4 = (x: number) => Math.round(x * 1e4) / 1e4;

// Flächenmomente (vorzeichenbehaftet über alle Ringe der Normalform: außen CCW, Löcher CW)
function momente(k: Kontur2D): { A: number; cx: number; cy: number; xx: number; yy: number; xy: number } {
  let A = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
  for (const t of k)
    for (const r of [t.aussen, ...t.loecher])
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [x0, y0] = r[j], [x1, y1] = r[i];
        const c = x0 * y1 - x1 * y0;
        A += c / 2;
        sx += ((x0 + x1) * c) / 6;
        sy += ((y0 + y1) * c) / 6;
        xx += ((x0 * x0 + x0 * x1 + x1 * x1) * c) / 12;
        yy += ((y0 * y0 + y0 * y1 + y1 * y1) * c) / 12;
        xy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c) / 24;
      }
  return { A, cx: sx / A, cy: sy / A, xx, yy, xy };
}
function schwerpunkt2(k: Kontur2D): P2 | null {
  const m = momente(k);
  return Math.abs(m.A) > 1e-12 ? [m.cx, m.cy] : null;
}
/** Hauptachse (größte Ausdehnung) einer Fläche als Einheitsvektor; fast rund → u-Achse. */
export function hauptachse2(k: Kontur2D): P2 {
  const m = momente(k);
  if (!(Math.abs(m.A) > 1e-12)) return [1, 0];
  const cxx = m.xx / m.A - m.cx * m.cx, cyy = m.yy / m.A - m.cy * m.cy, cxy = m.xy / m.A - m.cx * m.cy;
  if (Math.hypot(cxx - cyy, 2 * cxy) < 1e-9 * (cxx + cyy)) return [1, 0];
  const w = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  return [Math.cos(w), Math.sin(w)];
}
function streifenTeilen(k: Kontur2D, n: number, [ax, ay]: P2, gr: { min: P2; max: P2 }): Kontur2D[] {
  let t0 = Infinity, t1 = -Infinity;
  for (const t of k)
    for (const p of t.aussen) {
      const s = p[0] * ax + p[1] * ay;
      if (s < t0) t0 = s;
      if (s > t1) t1 = s;
    }
  const H = 2 * Math.hypot(gr.max[0] - gr.min[0], gr.max[1] - gr.min[1]) + 10;
  const mx = (gr.min[0] + gr.max[0]) / 2, my = (gr.min[1] + gr.max[1]) / 2;
  const q = -ay * mx + ax * my; // Lage der Mitte quer zur Achse
  const pkt = (s: number, h: number): P2 => [ax * s - ay * (q + h), ay * s + ax * (q + h)];
  return Array.from({ length: n }, (_, j) => {
    const a = t0 + ((t1 - t0) * j) / n, b = t0 + ((t1 - t0) * (j + 1)) / n;
    const ring: Ring = [pkt(a, -H), pkt(b, -H), pkt(b, H), pkt(a, H)];
    return schneiden(k, teil(ring));
  });
}

// ── Kleinkram ────────────────────────────────────────────────────────────────────────────────────────────────
/** Bis wohin hält `ok` entlang eines Lochs (0, bis]? Stationen ≤ 2 mm (höchstens 16), an der ersten verletzten
 *  zwischen ihr und der vorigen halbieren (≤ 0,02 mm). Gibt die letzte gute Lage zurück, Infinity wenn alle halten. */
export function ersteVerletzung(ok: (s: number) => boolean, bis: number): number {
  if (!(bis > 0)) return Infinity;
  const n = Math.max(1, Math.min(16, Math.ceil(bis / 2)));
  let gut = 0;
  for (let i = 1; i <= n; i++) {
    const s = (bis * i) / n;
    if (ok(s)) {
      gut = s;
      continue;
    }
    let schlecht = s;
    while (schlecht - gut > 0.02) {
      const m = (gut + schlecht) / 2;
      if (ok(m)) gut = m;
      else schlecht = m;
    }
    return gut;
  }
  return Infinity;
}
function kreisWelt(a: Achse, c: number, [u, v]: P2, r: number, n = 24): Vec3[] {
  return Array.from({ length: n + 1 }, (_, i) => weltAus(a, c, [u + r * Math.cos((2 * Math.PI * i) / n), v + r * Math.sin((2 * Math.PI * i) / n)]));
}
/** Abstand Punkt ↔ Strecke. */
export function streckenAbstand(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = minus(b, a), l2 = punkt(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, punkt(minus(p, a), ab) / l2)) : 0;
  const q = plus(a, mal(ab, t));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
// Kleinster Abstand zweier Strecken (Abtastung genügt: Löcher sind kurz, die Toleranz liegt bei Millimetern)
function streckenStreckenAbstand(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): number {
  let m = Infinity;
  for (let i = 0; i <= 32; i++) {
    const p = plus(a0, mal(minus(a1, a0), i / 32));
    m = Math.min(m, streckenAbstand(p, b0, b1));
  }
  for (const p of [b0, b1]) m = Math.min(m, streckenAbstand(p, a0, a1));
  return m;
}
// Abstand der Lochachsen zweier Dübelseiten (Seite 0: ins Teil unter der Ebene)
function lochAbstand(x: Duebel, sx: 0 | 1, y: Duebel, sy: 0 | 1, kegelH: number): number {
  const strecke = (d: Duebel, s: 0 | 1): [Vec3, Vec3] => [d.punkt, plus(d.punkt, mal(einheitsVektor(d.achse, s === 0 ? -1 : 1), d.tiefe[s] + kegelH))];
  const [a0, a1] = strecke(x, sx), [b0, b1] = strecke(y, sy);
  return streckenStreckenAbstand(a0, a1, b0, b1);
}
