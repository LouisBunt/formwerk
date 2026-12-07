// STL-Zerleger (0.95) – die Planung, rein und ohne Oberfläche. Ein Netz (Netzkörper oder tessellierter Körper, in Weltlage) wird an
// achsparallelen Ebenen in Teile geschnitten, die in das Bettmaß passen; an jeder Schnittfläche sitzen Dübelkanäle.
// Die Rechnung mit manifold-3d (Schneiden, Zerfallen, Drucklage, Kanäle abziehen, Bilanz) steht in ausfuehren.ts.
//
// Formwerk ist druckerfrei: Das Bettmaß ist ein sichtbarer Parameter mit Startwert (STARTWERTE.zerleger,
// früher das Profil „generisch 0,4“ 250 × 210 × 210). Nutzbar ist es abzüglich `rand` je Seite in X und Y.
//
// Verfahren (für die erste Fassung ebene, achsparallele Schnitte – eine Optimierung à la Chopper kommt später):
// 1. Raster: kleinste Zahl Zellen nx·ny·nz über die Hülle des Netzes, deren Maße – in irgendeiner der 24 achsgleichen
//    Drehungen – ins nutzbare Bett passen (Gleichstand: kleinere Schnittfläche); gleichmäßig verteilt. Oder von Hand:
//    Schnittlagen je Achse. Liegen Netzpunkte (fast) in einer Schnittebene, rückt die Ebene um 0,05 mm.
//    1.1 Mittelebene: lange, flache Teile (Schwert, Platte) zusätzlich in der Mitte der dünnsten Ausdehnung (oder einer
//    Achse von Hand) teilen – jede Hälfte liegt mit der ebenen Schnittfläche auf dem Bett (Drucklage, ausfuehren.ts:
//    bei Gleichstand mit einer ebenen Außenseite geht die Schnittfläche vor). Das Raster rechnet dann mit
//    der halben Dicke. Versetzte Fugen (Mauerwerksverband): die Schicht über der Mittelebene wird an den Mitten der
//    Zellen darunter geschnitten (halbe Zelle versetzt, die Endstücke sind halb so lang) – keine Fuge geht durch, jede
//    wird von der anderen Hälfte überbrückt. Die Zellen sind dann kein Gitter mehr: `baum` sagt, wie geschnitten wird.
// 2. Je Schnittebene der Querschnitt (analyse/schnitt.ts, Fuß F), je Zellenpaar mit gemeinsamer Fläche (Überlappung
//    der Zellrechtecke) mit dem Rechteck geschnitten (geometrie/kontur2d.ts) → Inseln (gemeinsame Fläche zweier Teile).
// 3. Dübel je Insel: die Insel in `anzahl` Streifen quer zu ihrer Hauptachse teilen, je Streifen der Pol der
//    Unzugänglichkeit (polLabelMit) – nur wenn er ≥ R + w vom Rand liegt (R = größter Profilradius, w = Mindestwand),
//    sonst ein Dübel weniger. Sperrzonen (armierung-plan.ts `sperrzone`, Stabkanal) halten Dübel fern.
//    1.1 Ø-Stufen: passt auf eine Insel kein Dübel (zu schmal oder jedes Loch zu flach), nimmt sie den nächstkleineren
//    Ø der Stäbe aus dem Halbzeug-Katalog (gleicher Werkstoff zuerst) – der erste Ø mit mindestens einem Dübel gilt;
//    passt auch der kleinste nicht, bleibt die Insel ohne Dübel (Warnung). Auf der Mittelebene sind es Passstifte.
//    Der Hinweis nennt, woran der gewählte Ø scheiterte: zu schmal (auch: neben einem Stabkanal), Loch zu flach, zu nah
//    an einem anderen Dübel derselben Zelle.
// 4. Lochtiefe je Seite: Startwert 2·d + Klebekammer, begrenzt durch die Zelle (Gegenseite ebenfalls geschnitten:
//    halbe Zelle) und durch den Freiraum entlang des Lochs – Stationen mit dem Armierungs-Planer (`freiraumFeld`:
//    Querschnitt quer zur Achse, Abstand zur Haut): bis zum Lochende ringsum R + w, dahinter w Material auf der
//    Achse (Stufe). Zu flach (< d + Kammer) → der Dübel entfällt mit Meldung – lässt schon die Zelle zu wenig Tiefe,
//    ohne die Stationen (jede schneidet das ganze Netz; der Freiraum kann die Tiefe nur kürzen).
//    Löcher einer Zelle, die einander zu nahe kommen (Achsabstand < R₁ + R₂ + w), lassen den späteren Dübel entfallen.
//    Bliebe eine Insel deshalb in jeder Stufe ohne Dübel, werden ihre Pole einmal neben den schon gesetzten Löchern
//    neu gesucht (1.1 – sonst blieb auf der Mittelebene jede zweite Überlappung ohne Passstift).
// 5. Kanalmaß über den Armierungs-Planer (`kanalMass`): stehend (rund) bzw. liegend (Tropfen) entscheidet erst die
//    Drucklage des Teils (ausfuehren.ts) – hier stehen beide Maße für Anzeige und Prüfung. Stehende Löcher bis Ø 5 mm
//    enden flach (die kleine Decke überbrückt der Drucker), größere nach oben mit Kegelspitze.
// 6. 1.1 Armierungsstab (stab.ts): ein Stabkanal längs durch alle Fugen – mit Mittelebene in ihr (offene Rinne in
//    beiden Hälften, Längsfase), sonst auf der Auto-Achse des Armierungs-Planers; kommt ihm eine Schnittebene parallel
//    zur Achse (Längsfuge) näher als die Mindestwand, liegt er in ihr. Er ist Sperrzone für die Dübel.

import { ARMIERUNG_START, freiraumFeld, halbzeugVon, kanalMass, type KanalMass, type Vorbereitung, armierungVorbereiten, zahl } from "../werkzeuge/armierung-plan.ts";
import { netzSchnitt } from "../analyse/schnitt.ts";
import { HALBZEUG_IDS, HALBZEUGE, type Halbzeug } from "../daten/halbzeuge.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { flaeche, grenzen, type Kontur2D, type P2, rechteck, type Ring, schneiden, teil } from "../geometrie/kontur2d.ts";
import { polLabelMit, randAbstand } from "../geometrie/machbarkeit.ts";
import type { Ebene, Vec3 } from "../kern2/protokoll.ts";
import { volumen as netzVolumen } from "../netz/netz.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { minus, plus, mal, punkt } from "../werkzeuge/mathe.ts";
import { STAB_IDS, stabPlanen, type ZerlegerStab } from "./stab.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr, trMuster } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter („Netz“), „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  id: "Netz", name: tr("Netz"),
  leer: tr("Das Netz ist leer"),
  volumen: (name: string) => tr`„${name}“ hat kein positives Volumen – erst „Netz reparieren“`,
  ausserhalb: (n: number, achse: string, von: string, bis: string) => tr`${n} Schnitt${n === 1 ? "" : "e"} quer zu ${achse} ${n === 1 ? "liegt" : "liegen"} außerhalb des Netzes (${von} … ${bis}) und ${n === 1 ? tr("entfällt") : "entfallen"}`,
} as const;

export type Achse = 0 | 1 | 2;
export type Schnittart = "auto" | "hand";
export type KanalArt = "duebel" | "keine";
export type Schnitte = [number[], number[], number[]];
export type MittelebeneWahl = "aus" | "auto" | Achse;

// ── Startwerte ───────────────────────────────────────────────────────────────────────────────────────────────
export const ZERLEGER_START = Object.freeze({
  bett: Object.freeze([STARTWERTE.zerleger.bettX, STARTWERTE.zerleger.bettY, STARTWERTE.zerleger.bettZ]) as readonly [number, number, number],
  rand: 5, // je Seite in X und Y (Skirt, Reinigungslinie); Z bleibt voll
  halbzeug: "buche-8", // Holzdübel Ø8 aus dem Halbzeug-Katalog
  anzahl: 2, // Dübel je Schnittfläche: höchstens 2 passgenaue (sonst überbestimmt)
  einsteckFaktor: 2, // Einstecktiefe je Seite = 2·d (üblich: 2–3 × Ø)
  kammer: 1.5, // Klebekammer je Loch – zusammen ≈ 3 mm tiefer als der Dübel (Dictum, wie ARMIERUNG_START.klebekammer)
  wand: ARMIERUNG_START.wand, // Mindestwand um das Loch (3)
  fase: ARMIERUNG_START.fase, // 45°-Einführfase an stehenden Löchern (0,8; gegen den Elefantenfuß)
  kegelAb: 5, // mm: stehende Löcher bis zu diesem Ø enden flach (Decke überbrückt), größere mit Kegelspitze
  teileMax: 500,
  splitterVolumen: 1000, // mm³: kleinere Teile als Splitter melden
  splitterDicke: 2, // mm
  ebenenAbstand: 1e-4, // Netzpunkte (fast) genau in einer Schnittebene → Ebene verschieben …
  ebenenVersatz: 0.05, // … in Schritten von ±0,05 mm (höchstens 20)
  ebenenLuft: 0.01, // verschobene Ebene bleibt so weit von Nachbarschnitt und Hülle
  schnittAbstand: 1, // mm: Schnitte von Hand näher beieinander werden zusammengefasst
  spielraum: 1, // Auto-Raster: Zellen um 1 mm kleiner als das nutzbare Bett (Platz fürs Verschieben)
});

export const zerlegerZaehler = { plaene: 0 }; // gerechnete Pläne – für Tests und Diagnose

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
  kegelende?: boolean; // Vorgabe an: stehende Löcher (Ø > kegelAb), die nach oben enden, bekommen eine Kegelspitze
  zugabeStehend?: number;
  zugabeLiegend?: number;
  sperrzonen?: readonly Sperrzone[];
  stufen?: boolean; // 1.1, Vorgabe an: zu schmale Fläche → kleinerer Ø aus dem Katalog
  mittelebene?: MittelebeneWahl; // 1.1, Vorgabe aus
  versetzt?: boolean; // 1.1, Vorgabe an (nur mit Mittelebene): Fugen der Hälften gegeneinander versetzt
  stab?: string; // 1.1, Vorgabe „aus“; „auto“ = größter passender Stab; sonst Halbzeug-Id (Stab)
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
  merker: Map<string, unknown>; // Zwischenergebnisse, die nur vom Netz abhängen (Stab-Probe je Achse)
}

/** BVH, Hülle, Volumen und sortierte Punktlagen des Weltnetzes – die Vorschau plant danach mit wechselnden Werten. */
export function zerlegerVorbereiten(netz: NetzDaten, name = inGefuehrt() ? tr("STL-Teil") : WERKSTATT_TEXTE.name): ZerlegerVorbereitung {
  if (!netz.indizes.length) throw new ZerlegerFehler(inGefuehrt() ? tr("Das STL-Teil ist leer") : WERKSTATT_TEXTE.leer);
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
  if (!(volumen > 0)) throw new ZerlegerFehler(inGefuehrt() ? tr`„${name}“ hat kein positives Volumen – erst das STL-Teil reparieren` : WERKSTATT_TEXTE.volumen(name));
  return { name, netz, vorb, min, max, volumen, sortiert, merker: new Map() };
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
export function rasterPlanen(groesse: Vec3, nutzBett: Vec3, teileMax: number = ZERLEGER_START.teileMax, spielraum = 0): [number, number, number] | null {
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

/** Achse der dünnsten Ausdehnung (Gleichstand: Z vor Y vor X – dann liegt die Mittelebene waagrecht). */
export function duennsteAchse(groesse: readonly number[]): Achse {
  let a: Achse = 2;
  for (const b of [1, 0] as const) if (groesse[b] < groesse[a] - 1e-6) a = b;
  return a;
}

/** Versetzte Lagen (Mauerwerksverband): die Mitten der Zellen zwischen `lagen` – n Schnitte → n + 1 Mitten. */
export function versetzteLagen(min: number, lagen: readonly number[], max: number): number[] {
  if (!lagen.length) return [];
  const g = [min, ...lagen, max];
  return g.slice(0, -1).map((x, i) => (x + g[i + 1]) / 2);
}

// ── Plan ─────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Zelle {
  index: number; // ohne versetzte Fugen i + nx·j + nx·ny·k (X am schnellsten, unten zuerst); versetzt je Schicht
  ijk: [number, number, number]; // Lage im Raster (versetzt: im Raster der eigenen Schicht)
  min: Vec3; // Zellgrenzen; außen die Hülle des Netzes
  max: Vec3;
  innen: [[boolean, boolean], [boolean, boolean], [boolean, boolean]]; // je Achse: unten/oben eine Schnittebene?
}
/** Wie die Zellen geschnitten werden: an `lagen` quer zu `achse`, dann jedes Stück weiter (Blatt: Zellindex). */
export type Teilung = { achse: Achse; lagen: number[]; kinder: Teilung[] } | { zelle: number };
export interface Duebel {
  nr: number;
  achse: Achse;
  lage: number; // Ebene: Weltkoordinate `achse` = lage
  punkt: Vec3; // Mitte auf der Schnittfläche (Welt)
  zellen: [number, number]; // Zelle unter (−) und über (+) der Ebene
  tiefe: [number, number]; // Lochtiefe ins Teil unter/über der Ebene (ohne Fase und Kegelspitze)
  frei: number; // Abstand der Mitte zum Rand der Fläche
  stift: number; // Länge des Stifts = Σ tiefe − 2·Kammer
  stufe: number; // 1.1: Index in ZerlegerPlan.stufen (0 = gewählter Dübel)
  d: number; // Stift-Ø
  mittelebene: boolean; // Passstift auf der Mittelebene
  rLoch: number; // größter Lochradius im Teil (ohne Fase) – Abstand zu Nachbarlöchern
  kegel: number; // Höhe der Kegelspitze im schlimmsten Fall
}
export interface SchnittFlaeche {
  achse: Achse;
  lage: number;
  zellen: [number, number];
  inseln: number;
  flaeche: number; // mm²
  duebel: number;
  stufen: (number | null)[]; // 1.1: je Insel die Dübel-Stufe, null = ohne Dübel
  mittelebene: boolean;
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
export interface Mittelebene {
  achse: Achse;
  lage: number; // nach dem Verschieben
  auto: boolean; // Achse der dünnsten Ausdehnung
  dicke: number; // Ausdehnung des Netzes entlang der Achse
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
  schnitte: Schnitte; // Weltlagen je Achse (nach dem Verschieben); mit Mittelebene steht sie in ihrer Achse
  raster: [number, number, number]; // Zellen je Achse im Grundraster (mit Mittelebene: Schichten in ihrer Achse)
  zellen: Zelle[];
  baum: Teilung;
  kanaele: KanalArt;
  mass: ZerlegerMass; // = stufen[0]
  stufen: ZerlegerMass[]; // 1.1: gewählter Dübel, dann die kleineren Ø (ohne Stufen nur der gewählte)
  mittelebene: Mittelebene | null;
  versetzt: Schnitte | null; // 1.1: Lagen der versetzten Schichten (jede zweite entlang der Mittelebenen-Achse)
  stab: ZerlegerStab | null; // 1.1: Armierungsstab durch die Fugen
  flaechen: SchnittFlaeche[];
  duebel: Duebel[];
  stifte: { laenge: number; anzahl: number; d: number; stufe: number; name: string }[];
  vorschau: Vec3[][]; // Polylinien (Welt): Schnittebenen, Dübelkreise, Stabachse
  fugen: Vec3[][]; // Schnittkonturen (Welt) – in der Vorschau grün wie die Querfugen der Armierung
}

const achsen: readonly Achse[] = [0, 1, 2];
const XYZ = ["X", "Y", "Z"] as const;
const xyz = ["x", "y", "z"] as const;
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
  for (const [n, x, lo, hi] of [[tr("Dübel-Ø"), d, 2, 30], [tr("Klebespalt"), s, 0, 1], [tr("Mindestwand"), w, STARTWERTE.grenze.wand, 20], [tr("Klebekammer"), kammer, 0, 10]] as const)
    if (!(Number.isFinite(x) && x >= lo - EPS && x <= hi + EPS)) throw new ZerlegerFehler(tr`${n} ${zahl(x)} mm liegt außerhalb ${zahl(lo)} … ${zahl(hi)}`);
  const zug = { zugabeStehend: e.zugabeStehend, zugabeLiegend: e.zugabeLiegend };
  const stehend = kanalMass(d, s, "stehend", zug);
  const liegend = kanalMass(d, s, "liegend", zug);
  const fase = e.fase === false ? 0 : ZERLEGER_START.fase;
  const einsteck = ZERLEGER_START.einsteckFaktor * d;
  const tiefe = e.tiefe && e.tiefe > 0 ? e.tiefe : einsteck + kammer;
  if (!(tiefe >= d + kammer - EPS && tiefe <= 500)) throw new ZerlegerFehler(tr`Lochtiefe ${zahl(tiefe)} mm: mindestens Ø + Kammer = ${zahl(d + kammer)} mm`);
  const rAussen = Math.max(stehend.r + fase, liegend.r * Math.SQRT2);
  return { halbzeug, d, s, stehend, liegend, rAussen, w, kammer, einsteck, tiefe, fase, kegelende: e.kegelende !== false && stehend.D > ZERLEGER_START.kegelAb + EPS };
}

/** Ø-Stufen (1.1): der gewählte Dübel, dann je kleinerem Ø ein Stab aus dem Halbzeug-Katalog – gleicher Werkstoff
 *  zuerst, sonst der erste im Katalog. Die kleineren Stufen rechnen mit Nennmaß, Klebespalt des Stabs und Auto-Tiefe. */
export function duebelStufen(e: ZerlegerEinstellungen = {}): ZerlegerMass[] {
  const erste = zerlegerMass(e);
  if (e.stufen === false) return [erste];
  const stufen = [erste];
  const kleiner = HALBZEUG_IDS.map((id) => HALBZEUGE[id]).filter((h) => h.art === "stab" && h.d < erste.d - 1e-6);
  const durchmesser = [...new Set(kleiner.map((h) => h.d))].sort((a, b) => b - a);
  for (const d of durchmesser) {
    const je = kleiner.filter((h) => h.d === d);
    const h = je.find((x) => x.werkstoff === erste.halbzeug.werkstoff) ?? je[0];
    stufen.push(zerlegerMass({ ...e, halbzeug: h.id, d: undefined, s: e.s, tiefe: undefined }));
  }
  return stufen;
}

// Ebenen mit Netzpunkten verschieben (koplanare Flächen): der Versatz bleibt zwischen dem schon
// gesetzten vorigen und dem nächsten Schnitt (bzw. der Hülle), mit Luft – die Reihenfolge bleibt so erhalten. Findet
// sich keine freie Lage, bleibt der Schnitt (manifold schneidet auch dort). Gleiche Länge wie `roh`.
function lagenVerschieben(v: ZerlegerVorbereitung, a: Achse, roh: readonly number[], hinweise: string[], was = tr("Schnitt")): number[] {
  const neu: number[] = [];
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
    if (c !== c0) hinweise.push(tr`${was} quer zu ${XYZ[a]} bei ${zahl(c0)} um ${zahl(c - c0)} mm verschoben – dort liegen Netzpunkte`);
    neu.push(c);
  });
  for (let i = 0; i < neu.length; i++)
    if (!(neu[i] > (i > 0 ? neu[i - 1] : v.min[a]) && neu[i] < v.max[a])) throw new ZerlegerFehler(tr`Schnittlagen quer zu ${XYZ[a]} sind nicht aufsteigend (${neu.map((x) => zahl(x)).join("; ")})`);
  return neu;
}

/** Der Plan: Raster, Schnittflächen, Dübel, Vorschau. Wirft nur bei unsinnigen Eingaben; Fehler des Falls stehen in
 *  `fehler` (z. B. Zelle zu groß bei Schnitten von Hand), Hinweise zu entfallenen Dübeln in `warnungen`. */
export function zerlegerPlanen(v: ZerlegerVorbereitung, e: ZerlegerEinstellungen = {}): ZerlegerPlan {
  zerlegerZaehler.plaene++;
  const bett: Vec3 = [...(e.bett ?? ZERLEGER_START.bett)] as Vec3;
  const rand = e.rand ?? ZERLEGER_START.rand;
  if (!bett.every((x) => Number.isFinite(x) && x > 0)) throw new ZerlegerFehler(tr("Das Bettmaß muss in X, Y und Z größer als 0 sein"));
  if (!(Number.isFinite(rand) && rand >= 0)) throw new ZerlegerFehler(tr("Der Rand darf nicht negativ sein"));
  const nutz: Vec3 = [bett[0] - 2 * rand, bett[1] - 2 * rand, bett[2]];
  if (!(nutz[0] > 0 && nutz[1] > 0)) throw new ZerlegerFehler(tr`Rand ${zahl(rand)} mm lässt vom Bett ${zahl(bett[0])} × ${zahl(bett[1])} nichts übrig`);
  const schnittart = e.schnittart ?? "auto";
  const kanaele = e.kanaele ?? "duebel";
  const anzahl = e.anzahl ?? ZERLEGER_START.anzahl;
  if (!(Number.isInteger(anzahl) && anzahl >= 1 && anzahl <= 4)) throw new ZerlegerFehler(tr("Dübel je Fläche: 1 bis 4"));
  const stufen = duebelStufen(e);
  const mass = stufen[0];
  const fehler: string[] = [], warnungen: string[] = [], hinweise: string[] = [];
  const groesse: Vec3 = [v.max[0] - v.min[0], v.max[1] - v.min[1], v.max[2] - v.min[2]];

  // 0. Mittelebene (1.1): in der Mitte der Hülle, quer zur dünnsten Ausdehnung oder zur gewählten Achse
  const mw = e.mittelebene ?? "aus";
  if (!(mw === "aus" || mw === "auto" || mw === 0 || mw === 1 || mw === 2)) throw new ZerlegerFehler(tr`Mittelebene „${String(mw)}“ gibt es nicht (aus, auto, 0/1/2 = X/Y/Z)`);
  let mitte: Mittelebene | null = null;
  if (mw !== "aus") {
    const achse = mw === "auto" ? duennsteAchse(groesse) : mw;
    mitte = { achse, lage: (v.min[achse] + v.max[achse]) / 2, auto: mw === "auto", dicke: groesse[achse] };
  }

  // 1. Schnittlagen
  let schnitte: Schnitte;
  if (schnittart === "auto") {
    // mit Mittelebene rechnet das Raster mit der halben Dicke; beide Hälften bekommen dieselben Schnitte
    const g2: Vec3 = [...groesse];
    if (mitte) g2[mitte.achse] /= 2;
    const n = rasterPlanen(g2, nutz, mitte ? Math.floor(ZERLEGER_START.teileMax / 2) : ZERLEGER_START.teileMax, ZERLEGER_START.spielraum);
    if (!n) throw new ZerlegerFehler(tr`Mehr als ${ZERLEGER_START.teileMax} Teile nötig – das Bettmaß ${zahl(nutz[0])} × ${zahl(nutz[1])} × ${zahl(nutz[2])} ist für ${zahl(groesse[0], 0)} × ${zahl(groesse[1], 0)} × ${zahl(groesse[2], 0)} mm zu klein`);
    schnitte = achsen.map((a) => {
      if (mitte && a === mitte.achse) {
        const h = g2[a], c = mitte.lage;
        const unten = Array.from({ length: n[a] - 1 }, (_, j) => v.min[a] + ((j + 1) * h) / n[a]);
        return [...unten, c, ...unten.map((_, j) => c + ((j + 1) * h) / n[a])];
      }
      return Array.from({ length: n[a] - 1 }, (_, j) => v.min[a] + ((j + 1) * groesse[a]) / n[a]);
    }) as Schnitte;
  } else {
    schnitte = achsen.map((a) => {
      const roh = aufsteigend((e.schnitte?.[a] ?? []).filter((c) => Number.isFinite(c)));
      const drin = roh.filter((c) => c > v.min[a] + EPS && c < v.max[a] - EPS);
      const weg = roh.length - drin.length;
      if (weg)
        hinweise.push(
          inGefuehrt()
            ? tr`${weg} Schnitt${weg === 1 ? "" : "e"} quer zu ${XYZ[a]} ${weg === 1 ? "liegt" : "liegen"} außerhalb des STL-Teils (${zahl(v.min[a])} … ${zahl(v.max[a])}) und ${weg === 1 ? tr("entfällt") : "entfallen"}`
            : WERKSTATT_TEXTE.ausserhalb(weg, XYZ[a], zahl(v.min[a]), zahl(v.max[a])),
        );
      // Lagen näher als schnittAbstand ergäben Splitter (und könnten sich beim Verschieben überholen): zusammenfassen.
      // Die Mittelebene geht vor – Schnitte von Hand dicht an ihr entfallen.
      const aus: number[] = [];
      for (const c of drin) {
        if (mitte && a === mitte.achse && Math.abs(c - mitte.lage) < ZERLEGER_START.schnittAbstand) {
          hinweise.push(tr`Schnitt quer zu ${XYZ[a]} bei ${zahl(c)} liegt näher als ${zahl(ZERLEGER_START.schnittAbstand)} mm an der Mittelebene (${zahl(mitte.lage)}) und entfällt`);
          continue;
        }
        if (aus.length && c - aus[aus.length - 1] < ZERLEGER_START.schnittAbstand) {
          hinweise.push(tr`Schnitt quer zu ${XYZ[a]} bei ${zahl(c)} liegt näher als ${zahl(ZERLEGER_START.schnittAbstand)} mm am vorigen (${zahl(aus[aus.length - 1])}) und entfällt`);
          continue;
        }
        aus.push(c);
      }
      if (mitte && a === mitte.achse) {
        // Mittelebene einsortieren (Schnitte dicht daneben sind oben schon verworfen)
        const i = aus.findIndex((c) => c > mitte!.lage);
        aus.splice(i < 0 ? aus.length : i, 0, mitte.lage);
      }
      return aus;
    }) as Schnitte;
  }
  // Netzpunkte in einer Ebene: Ebene verschieben (die Mittelebene wandert mit)
  const mi = mitte ? schnitte[mitte.achse].indexOf(mitte.lage) : -1;
  for (const a of achsen) schnitte[a] = lagenVerschieben(v, a, schnitte[a], hinweise);
  if (mitte) mitte.lage = schnitte[mitte.achse][mi];

  // Versetzte Fugen (1.1): jede zweite Schicht entlang der Mittelebenen-Achse an den Zellmitten
  let versetzt: Schnitte | null = null;
  if (mitte && e.versetzt !== false) {
    const B = achsen.map((a) => (a === mitte!.achse ? [] : versetzteLagen(v.min[a], schnitte[a], v.max[a]))) as Schnitte;
    if (B.some((l) => l.length)) versetzt = achsen.map((a) => lagenVerschieben(v, a, B[a], hinweise, tr("Versetzter Schnitt"))) as Schnitte;
  }
  const raster: [number, number, number] = [schnitte[0].length + 1, schnitte[1].length + 1, schnitte[2].length + 1];

  // 2. Zellen
  const zellen: Zelle[] = [];
  const intervalle = (a: Achse, lagen: readonly number[]) => {
    const g = [v.min[a], ...lagen, v.max[a]];
    return g.slice(0, -1).map((x, i) => [x, g[i + 1]] as [number, number]);
  };
  const zelleAnlegen = (ijk: [number, number, number], min: Vec3, max: Vec3) => {
    const z: Zelle = { index: zellen.length, ijk, min, max, innen: achsen.map((a) => [min[a] > v.min[a], max[a] < v.max[a]]) as Zelle["innen"] };
    zellen.push(z);
    return z.index;
  };
  let baum: Teilung;
  const zahlZellen = versetzt
    ? (() => {
        const s = mitte!.achse;
        return intervalle(s, schnitte[s]).reduce((n, _, k) => {
          const L = k % 2 === 0 ? schnitte : versetzt!;
          return n + achsen.filter((a) => a !== s).reduce((m: number, a) => m * (L[a].length + 1), 1);
        }, 0);
      })()
    : raster[0] * raster[1] * raster[2];
  if (zahlZellen > ZERLEGER_START.teileMax) throw new ZerlegerFehler(tr`${zahlZellen} Zellen – höchstens ${ZERLEGER_START.teileMax}`);
  if (!versetzt) {
    // Gitter: Index i + nx·j + nx·ny·k; geschnitten erst X, dann je Scheibe Y, dann Z
    const g = achsen.map((a) => intervalle(a, schnitte[a]));
    const index = (i: number, j: number, k: number) => i + raster[0] * (j + raster[1] * k);
    for (let k = 0; k < raster[2]; k++)
      for (let j = 0; j < raster[1]; j++)
        for (let i = 0; i < raster[0]; i++) zelleAnlegen([i, j, k], [g[0][i][0], g[1][j][0], g[2][k][0]], [g[0][i][1], g[1][j][1], g[2][k][1]]);
    baum = {
      achse: 0, lagen: schnitte[0],
      kinder: g[0].map((_, i) => ({ achse: 1 as Achse, lagen: schnitte[1], kinder: g[1].map((_, j) => ({ achse: 2 as Achse, lagen: schnitte[2], kinder: g[2].map((_, k) => ({ zelle: index(i, j, k) })) })) })),
    };
  } else {
    // Schichten entlang der Mittelebenen-Achse s (unten zuerst), je Schicht ihr eigenes Raster: p am schnellsten
    const s = mitte!.achse;
    const [p, q] = achsen.filter((a) => a !== s);
    const kinder: Teilung[] = intervalle(s, schnitte[s]).map(([s0, s1], k) => {
      const L = k % 2 === 0 ? schnitte : versetzt!;
      const gp = intervalle(p, L[p]), gq = intervalle(q, L[q]);
      const blatt: number[][] = gp.map(() => []);
      for (let j = 0; j < gq.length; j++)
        for (let i = 0; i < gp.length; i++) {
          const ijk: [number, number, number] = [0, 0, 0], min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0];
          (ijk[s] = k), (ijk[p] = i), (ijk[q] = j);
          (min[s] = s0), (max[s] = s1), (min[p] = gp[i][0]), (max[p] = gp[i][1]), (min[q] = gq[j][0]), (max[q] = gq[j][1]);
          blatt[i][j] = zelleAnlegen(ijk, min, max);
        }
      return { achse: p, lagen: L[p], kinder: gp.map((_, i) => ({ achse: q, lagen: L[q], kinder: gq.map((_, j) => ({ zelle: blatt[i][j] })) })) };
    });
    baum = { achse: s, lagen: schnitte[s], kinder };
  }
  for (const z of zellen) {
    const m: Vec3 = [z.max[0] - z.min[0], z.max[1] - z.min[1], z.max[2] - z.min[2]];
    if (!passtGedreht(m, nutz)) fehler.push(tr`Zelle ${z.index + 1} (${m.map((x) => zahl(x, 1)).join(" × ")} mm) ist größer als das nutzbare Bett ${nutz.map((x) => zahl(x, 1)).join(" × ")} – mehr Schnitte setzen`);
  }
  if (mitte) {
    // Drucklage (ausfuehren.ts): bei Gleichstand der Auflagen geht die Schnittfläche der Mittelebene aufs Bett
    hinweise.push(tr`Mittelebene quer zu ${XYZ[mitte.achse]} bei ${zahl(mitte.lage)}${mitte.auto ? tr` (dünnste Ausdehnung ${zahl(mitte.dicke, 1)} mm)` : ""} – die Hälften liegen in Drucklage auf der Schnittfläche (ist eine ebene Außenseite größer, auf ihr)`);
    if (versetzt) {
      const t = achsen.filter((a) => versetzt![a].length).map((a) => `${XYZ[a]} ${versetzt![a].map((x) => zahl(x, 1)).join("; ")}`).join(" · ");
      hinweise.push(tr`Fugen versetzt (Mauerwerksverband): die Schicht über der Mittelebene ist bei ${t} geschnitten – keine Fuge geht durch`);
    }
  }

  // 3. Armierungsstab (1.1) – vor den Dübeln: sein Kanal ist für sie Sperrzone
  const sperrzonen: Sperrzone[] = [...(e.sperrzonen ?? [])];
  let stab: ZerlegerStab | null = null;
  const stabWahl = e.stab ?? "aus";
  if (stabWahl !== "aus" && stabWahl !== "auto" && !STAB_IDS.includes(stabWahl)) throw new ZerlegerFehler(tr`Stab „${stabWahl}“ gibt es nicht (aus, auto, ${STAB_IDS.join(", ")})`);
  if (stabWahl !== "aus") {
    const r = stabPlanen(v, { wahl: stabWahl, mittelebene: mitte, zellen, w: mass.w, signal: e.signal });
    fehler.push(...r.fehler);
    warnungen.push(...r.warnungen);
    hinweise.push(...r.hinweise);
    stab = r.stab;
    if (stab) sperrzonen.push(stab.sperrzone);
  }

  // 4. Schnittflächen und Dübel
  const flaechen: SchnittFlaeche[] = [];
  const duebel: Duebel[] = [];
  const vorschau: Vec3[][] = [];
  const fugen: Vec3[][] = [];
  // Ø-Wechsel und Flächen ohne Dübel (mit Stufen): bis 3 je Gruppe einzeln, sonst eine Sammelzeile. Befunde gelten je
  // Insel; gezählt werden Flächen (Zellenpaar an einer Ebene) – eine Fläche kann aus mehreren Inseln bestehen.
  type Befund = { gruppe: string; text: string; wo: string; teile: string; flaeche: string; kopf: string; bestes?: number };
  const wechsel: Befund[] = [], ohne: Befund[] = [];
  const sammeln = (liste: Befund[], ziel: string[]) => {
    const gruppen = new Map<string, Befund[]>();
    for (const x of liste) gruppen.set(x.gruppe, [...(gruppen.get(x.gruppe) ?? []), x]);
    for (const g of gruppen.values()) {
      if (g.length <= 3) ziel.push(...g.map((x) => x.text));
      else {
        // „zu schmal“: der größte Innenkreis der Gruppe
        const b = Math.max(...g.map((x) => x.bestes ?? -Infinity));
        const nF = new Set(g.map((x) => x.flaeche)).size;
        let kopf = g[0].kopf.replace(trMuster("Innenkreis höchstens Ø {0} mm", {}), tr`Innenkreis höchstens Ø ${zahl(2 * Math.max(0, b))} mm`);
        if (nF === 1) kopf = kopf.replace(/^bekamen /, "bekam ");
        const teile = [...new Set(g.map((x) => x.teile))];
        const liste = teile.length > 8 ? `${teile.slice(0, 8).join(", ")} …` : teile.join(", ");
        ziel.push(tr`${nF} Fläche${nF === 1 ? "" : "n"}${g.length > nF ? tr` (${g.length} Inseln)` : ""} ${g[0].wo} ${kopf} (Zellen ${liste})`);
      }
    }
  };
  const sperrAbstand = (p: Vec3) => sperrzonen.reduce((m, z) => Math.min(m, streckenAbstand(p, z.von, z.bis) - z.radius), Infinity);
  const offen = 1; // mm: äußere Zellgrenzen etwas über die Hülle hinaus
  // Freiraum-Felder je Station (Armierungs-Planer), einmal je Ebene – alle Dübel einer Schnittfläche teilen sie
  const felder = new Map<string, (q: Vec3) => number>();
  const feld = (a: Achse, c: number) => {
    const s = `${a}|${c}`;
    let f = felder.get(s);
    if (!f) felder.set(s, (f = freiraumFeld(v.vorb, einheitsVektor(a, c), einheitsVektor(a))));
    return f;
  };
  // Innere Ebenen: je Achse die Zellgrenzen, die keine Hülle sind (aufsteigend)
  const ebenen: { a: Achse; lage: number }[] = [];
  for (const a of achsen) {
    const l = new Set<number>();
    for (const z of zellen) if (z.innen[a][1]) l.add(z.max[a]);
    for (const c of aufsteigend([...l])) ebenen.push({ a, lage: c });
  }
  for (const { a, lage } of ebenen) {
    e.signal?.throwIfAborted();
    const [b, c] = [naechste(a, 1), naechste(a, 2)];
    // Zellenpaare mit gemeinsamer Fläche: unten endet, oben beginnt an der Ebene, Rechtecke überlappen
    const paare: { zU: number; zO: number; r0: P2; r1: P2 }[] = [];
    const unten = zellen.filter((z) => z.innen[a][1] && z.max[a] === lage), oben = zellen.filter((z) => z.innen[a][0] && z.min[a] === lage);
    for (const u of unten)
      for (const o of oben) {
        const r0: P2 = [Math.max(u.min[b], o.min[b]), Math.max(u.min[c], o.min[c])], r1: P2 = [Math.min(u.max[b], o.max[b]), Math.min(u.max[c], o.max[c])];
        if (r1[0] - r0[0] > EPS && r1[1] - r0[1] > EPS) paare.push({ zU: u.index, zO: o.index, r0, r1 });
      }
    paare.sort((p, q) => p.r0[0] - q.r0[0] || p.r0[1] - q.r0[1]);
    if (!paare.length) continue;
    const istMitte = !!mitte && a === mitte.achse && lage === mitte.lage;
    const s = netzSchnitt(v.vorb.bvhs[0], ebeneVon(a, lage), { glaetten: false });
    // Vorschau: Rechteck der Ebene über ihren Bereich (an der Hülle 2 mm darüber hinaus) und die Schnittkonturen
    const lo = (achse: Achse, x: number, rand2: number) => (x === v.min[achse] ? v.min[achse] - rand2 : x);
    const hi = (achse: Achse, x: number, rand2: number) => (x === v.max[achse] ? v.max[achse] + rand2 : x);
    const b0 = Math.min(...paare.map((x) => x.r0[0])), c0 = Math.min(...paare.map((x) => x.r0[1]));
    const b1 = Math.max(...paare.map((x) => x.r1[0])), c1 = Math.max(...paare.map((x) => x.r1[1]));
    const q0: P2 = [lo(b, b0, 2), lo(c, c0, 2)], q1: P2 = [hi(b, b1, 2), hi(c, c1, 2)];
    vorschau.push([[q0[0], q0[1]], [q1[0], q0[1]], [q1[0], q1[1]], [q0[0], q1[1]], [q0[0], q0[1]]].map((q) => weltAus(a, lage, q as P2)));
    const ganz = b0 === v.min[b] && c0 === v.min[c] && b1 === v.max[b] && c1 === v.max[c];
    if (ganz) for (const sch of s.schleifen) if (sch.punkte.length > 1) fugen.push([...sch.punkte, sch.punkte[0]].map((q) => weltAus(a, lage, q)));
    for (const { zU, zO, r0, r1 } of paare) {
      const inseln = schneiden(s.kontur, teil(rechteck(lo(b, r0[0], offen), lo(c, r0[1], offen), hi(b, r1[0], offen), hi(c, r1[1], offen))));
      if (!ganz) for (const t of inseln) for (const ring of [t.aussen, ...t.loecher]) if (ring.length > 1) fugen.push([...ring, ring[0]].map((q) => weltAus(a, lage, q)));
      const fl = flaeche(inseln);
      const sf: SchnittFlaeche = { achse: a, lage, zellen: [zU, zO], inseln: inseln.length, flaeche: fl, duebel: 0, stufen: [], mittelebene: istMitte };
      flaechen.push(sf);
      if (kanaele === "keine") continue;
      for (const insel of inseln) sf.stufen.push(inselDuebeln([insel], a, lage, zU, zO, sf));
    }
  }

  sammeln(wechsel, hinweise);
  sammeln(ohne, warnungen);

  // Stifte je Stufe und Länge
  const stifteMap = new Map<string, { laenge: number; anzahl: number; d: number; stufe: number; name: string }>();
  for (const x of duebel) {
    const l = Math.round(x.stift * 10) / 10, k = `${x.stufe}|${l}`;
    const g = stifteMap.get(k);
    if (g) g.anzahl++;
    else stifteMap.set(k, { laenge: l, anzahl: 1, d: x.d, stufe: x.stufe, name: stufen[x.stufe].halbzeug.name });
  }
  const stifte = [...stifteMap.values()].sort((p, q) => p.stufe - q.stufe || q.laenge - p.laenge);
  if (kanaele === "duebel" && duebel.length) {
    hinweise.push(stifteText({ duebel, stifte, stufen, mass }, true));
    const mittel = duebel.filter((x) => x.mittelebene).length;
    if (mittel) hinweise.push(tr`davon ${mittel} Passstift${mittel === 1 ? "" : "e"} auf der Mittelebene – richten die Hälften aus`);
    hinweise.push(tr("Dübel richten aus, der Kleber hält: kleine Nähte Sekundenkleber, große belastete Nähte Epoxid"));
  }
  if (stab) vorschau.push(...stab.vorschau);
  return {
    ok: fehler.length === 0, fehler, warnungen, hinweise, name: v.name, bett, rand, nutz, min: v.min, max: v.max, volumen: v.volumen,
    schnittart, schnitte, raster, zellen, baum, kanaele, mass, stufen, mittelebene: mitte, versetzt, stab, flaechen, duebel, stifte, vorschau, fugen,
  };

  // Dübel auf einer Insel – Stufe für Stufe, bis einer passt. Gibt die Stufe zurück (null = ohne Dübel).
  function inselDuebeln(k: Kontur2D, a: Achse, lage: number, zU: number, zO: number, sf: SchnittFlaeche): number | null {
    const [b, c] = [naechste(a, 1), naechste(a, 2)];
    // Meldungen nennen Zellen (Raster-Nummern), nicht Teile: die Teile heißen nach ihrer laufenden Nummer, und die weicht
    // ab, sobald eine Zelle leer ist oder in mehrere Stücke zerfällt
    const ortFl = tr`Fläche quer zu ${XYZ[a]} bei ${zahl(lage)} (Zellen ${zU + 1}/${zO + 1}, ${zahl(flaeche(k), 0)} mm²)`;
    const wo = sf.mittelebene ? tr("auf der Mittelebene") : tr`quer zu ${XYZ[a]}`;
    const teile = `${zU + 1}/${zO + 1}`, flaecheId = `${a}|${lage}|${zU}|${zO}`;
    const randInsel = randAbstand(k);
    const sperr2 = (q: P2) => sperrAbstand(weltAus(a, lage, q)) + mass.w;
    // Je Stufe: wie viele Pole frei waren und warum ihre Dübel entfielen (zu flach, zu nah an einem Dübel derselben Zelle)
    type Versuch = { m: ZerlegerMass; bestes: number; rq: number; punkte: number; gruende: string[]; flach: number; nah: number[] };
    const versucheErst: Versuch[] = [];
    let versuche = versucheErst;
    // Pole der Insel für alle Stufen (sie hängen nicht vom Ø ab) – und ohne Sperrzone: nimmt sie (Stabkanal) den Platz?
    let pole = duebelPole(k, anzahl, sperr2);
    let ohneSperre: ReturnType<typeof duebelPole> | null = null;
    const durchSperre = (rq: number) => sperrzonen.length > 0 && (ohneSperre ??= duebelPole(k, 1))(rq).punkte.length > 0;
    for (let anlauf = 0; anlauf < 2; anlauf++) {
      if (anlauf === 1) {
        // Zweiter Anlauf (Stabilitäts-Durchgang 1.1): scheiterte jede Stufe, weil ihr Pol zu nah an schon gesetzten
        // Löchern derselben Zellen liegt (alle Stufen teilen die Pole – auf der Mittelebene fallen sie beim
        // regelmäßigen Raster genau auf die Achsen der Querdübel), die Pole einmal neu suchen: mit dem Abstand zu
        // diesen Löchern als weiterer Grenze findet der Pol den freien Platz daneben. Lochachsen auf die Schnittebene
        // projiziert (das unterschätzt den Abstand nie zu wenig – die Prüfung unten bleibt als Netz).
        if (!versucheErst.some((x) => x.nah.length)) break;
        const reich = stufen[0].tiefe + stufen[0].rAussen + stufen[0].w + (stufen[0].kegelende ? stufen[0].stehend.r : 0);
        const loecher: { p0: P2; p1: P2; r: number }[] = [];
        for (const x of duebel)
          for (const sx of [0, 1] as const) {
            if (x.zellen[sx] !== zU && x.zellen[sx] !== zO) continue;
            const ende = plus(x.punkt, mal(einheitsVektor(x.achse, sx === 0 ? -1 : 1), x.tiefe[sx] + x.kegel));
            // quer liegende Löcher weit neben der Ebene erreicht kein Loch dieser Fläche
            if (Math.min(Math.abs(x.punkt[a] - lage), Math.abs(ende[a] - lage)) > reich + x.rLoch && (x.punkt[a] - lage) * (ende[a] - lage) > 0) continue;
            loecher.push({ p0: [x.punkt[b], x.punkt[c]], p1: [ende[b], ende[c]], r: x.rLoch });
          }
        if (!loecher.length) break;
        const lochFrei = (q: P2) => {
          let frei = Infinity;
          for (const l of loecher) {
            const dx = l.p1[0] - l.p0[0], dy = l.p1[1] - l.p0[1], ll = dx * dx + dy * dy;
            const t = ll > 0 ? Math.max(0, Math.min(1, ((q[0] - l.p0[0]) * dx + (q[1] - l.p0[1]) * dy) / ll)) : 0;
            frei = Math.min(frei, Math.hypot(q[0] - l.p0[0] - t * dx, q[1] - l.p0[1] - t * dy) - l.r);
          }
          return frei;
        };
        pole = duebelPole(k, anzahl, (q) => Math.min(sperr2(q), lochFrei(q)));
        versuche = [];
      }
    for (let si = 0; si < stufen.length; si++) {
      const m = stufen[si];
      const rq = m.rAussen + m.w; // Mitte so weit vom Rand der Fläche
      const rInnen = Math.max(m.stehend.r, m.liegend.r * Math.SQRT2); // im Teil (ohne Fase)
      const kegelH = m.kegelende ? m.stehend.r : 0; // schlimmster Fall: stehendes Loch mit Kegelspitze
      const mindest = m.d + m.kammer;
      const gesetzt = pole(rq);
      const versuch: Versuch = { m, bestes: gesetzt.bestes, rq, punkte: gesetzt.punkte.length, gruende: [], flach: 0, nah: [] };
      versuche.push(versuch);
      if (!gesetzt.punkte.length) continue;
      const neue: Duebel[] = [];
      for (const q of gesetzt.punkte) {
        const p = weltAus(a, lage, q);
        const tiefe: [number, number] = [0, 0];
        let grund = "";
        for (const seite of [0, 1] as const) {
          const z = zellen[seite === 0 ? zU : zO];
          const breite = seite === 0 ? lage - z.min[a] : z.max[a] - lage;
          const gegenInnen = z.innen[a][seite === 0 ? 0 : 1];
          const grenze = (gegenInnen ? (breite - m.w) / 2 : breite - m.w) - kegelH;
          let t = Math.min(m.tiefe, grenze);
          // Freiraum entlang des Lochs (Armierungs-Planer): Querschnitt quer zur Achse, Abstand zur Haut.
          // Bis zum Lochende (mit Kegelspitze) braucht es ringsum rInnen + w, dahinter noch w Material auf der Achse
          // (Stufe, Deckfläche). Erste Verletzung je Bedingung: Stationen ≤ 2 mm, dann halbieren. Der Freiraum kürzt nur:
          // lässt schon die Zelle weniger als Ø + Kammer, entfällt der Dübel ohne Stationen (jede schneidet das ganze
          // Netz – Prüffund: die Ø-Stufen rechneten sie auf dünnen Hälften für jeden Stab neu).
          if (t >= mindest - 1e-6) {
            const dir = einheitsVektor(a, seite === 0 ? -1 : 1);
            const frei = (st: number) => {
              const pt = plus(p, mal(dir, st));
              return Math.min(feld(a, lage + (seite === 0 ? -1 : 1) * st)(pt), sperrAbstand(pt) + m.w);
            };
            const b1 = ersteVerletzung((st) => frei(st) >= rInnen + m.w, t + kegelH);
            const b2 = ersteVerletzung((st) => frei(st) > 0, t + kegelH + m.w);
            t = Math.min(t, b1 - kegelH, b2 - m.w - kegelH);
          }
          tiefe[seite] = t;
          if (t < mindest - 1e-6) {
            grund = tr`Loch in Zelle ${(seite === 0 ? zU : zO) + 1} nur ${zahl(Math.max(0, t))} mm tief (mindestens ${zahl(mindest)})`;
            break; // der Dübel entfällt – die Gegenseite braucht keine Tiefe mehr
          }
        }
        const ort = `bei ${xyz[a]} = ${zahl(lage)}, ${xyz[b]} ${zahl(q[0])}, ${xyz[c]} ${zahl(q[1])}`;
        if (grund) {
          versuch.gruende.push(tr`Dübel ${ort} entfällt: ${grund}`);
          versuch.flach++;
          continue;
        }
        const neu: Duebel = {
          nr: duebel.length + neue.length + 1, achse: a, lage, punkt: p, zellen: [zU, zO], tiefe, frei: Math.min(randInsel(q), sperr2(q)), stift: tiefe[0] + tiefe[1] - 2 * m.kammer,
          stufe: si, d: m.d, mittelebene: sf.mittelebene, rLoch: rInnen, kegel: kegelH,
        };
        // Löcher derselben Zelle dürfen sich nicht nahe kommen
        const konflikt = [...duebel, ...neue].find((x) => [0, 1].some((sx) => [0, 1].some((sn) => x.zellen[sx] === neu.zellen[sn] && lochAbstand(x, sx as 0 | 1, neu, sn as 0 | 1) < x.rLoch + neu.rLoch + m.w)));
        if (konflikt) {
          versuch.gruende.push(tr`Dübel ${ort} entfällt: zu nah an Dübel ${konflikt.nr}`);
          versuch.nah.push(konflikt.nr);
          continue;
        }
        neue.push(neu);
      }
      if (!neue.length) continue;
      // Diese Stufe gilt: Dübel übernehmen, entfallene melden
      warnungen.push(...versuch.gruende);
      for (const x of neue) {
        duebel.push(x);
        sf.duebel++;
        const q: P2 = [x.punkt[b], x.punkt[c]];
        vorschau.push(kreisWelt(a, lage, q, m.stehend.r));
      }
      if (si > 0) {
        const g = stufeGrund(versucheErst[0]); // warum der gewählte Ø am ersten Pol nicht ging
        wechsel.push({ gruppe: `${wo}|${si}|${g.art}`, text: tr`${ortFl} bekam ${m.halbzeug.name} statt ${mass.halbzeug.name} – ${g.text}`, wo, teile, flaeche: flaecheId, kopf: tr`bekamen ${m.halbzeug.name} statt ${mass.halbzeug.name} – ${g.kopf}` });
      }
      return si;
    }
    }
    // Keine Stufe passt – die Meldung nennt die Gründe des ersten Anlaufs
    versuche = versucheErst;
    const v0 = versuche[0], vk = versuche[versuche.length - 1];
    const innen = (x: Versuch) => tr`Innenkreis Ø ${zahl(2 * Math.max(0, x.bestes))} mm, nötig Ø ${zahl(2 * x.rq)} mm`;
    if (versuche.every((x) => !x.punkte)) {
      // zu schmal – oder ein Stabkanal (Sperrzone) nimmt den Platz: dann sagt die Meldung das (Prüffund: sonst „zu
      // schmal … Ø 8,4“ für eine breite Fläche, durch deren Mitte der Stab läuft)
      const sperre = durchSperre(vk.rq);
      const was = sperre ? tr("hat neben dem Stabkanal (Sperrzone) keinen Platz für einen Dübel") : tr("ist zu schmal für einen Dübel");
      if (versuche.length === 1) warnungen.push(`${ortFl} ${was}: ${innen(v0)}`);
      else {
        const kopf = sperre
          ? tr`ohne Dübel – neben dem Stabkanal (Sperrzone) kein Platz: Innenkreis höchstens Ø ${zahl(2 * Math.max(0, v0.bestes))} mm, schon ${vk.m.halbzeug.name} braucht Ø ${zahl(2 * vk.rq)} mm`
          : tr`ohne Dübel – zu schmal für einen Dübel: Innenkreis höchstens Ø ${zahl(2 * Math.max(0, v0.bestes))} mm, schon ${vk.m.halbzeug.name} braucht Ø ${zahl(2 * vk.rq)} mm`;
        ohne.push({ gruppe: `${wo}|${sperre ? "sperre" : "schmal"}`, text: tr`${ortFl} ${was}: ${innen(v0)} (${mass.halbzeug.name}), auch ${vk.m.halbzeug.name} nicht (nötig Ø ${zahl(2 * vk.rq)} mm) – ohne Dübel`, wo, teile, flaeche: flaecheId, kopf, bestes: v0.bestes });
      }
    } else if (versuche.length === 1) warnungen.push(...v0.gruende);
    else {
      const letzte = [...versuche].reverse().find((x) => x.gruende.length)!;
      const grund = tr`kein Ø von ${mass.halbzeug.name} bis ${vk.m.halbzeug.name} passt (${letzte.m.halbzeug.name}: ${letzte.gruende[0].replace(trMuster("Dübel {0} entfällt: ", { anfang: true }), "").replace(/in Zelle \d+ /, "")})`;
      ohne.push({ gruppe: `${wo}|flach`, text: tr`${ortFl} ohne Dübel: ${grund}`, wo, teile, flaeche: flaecheId, kopf: tr`ohne Dübel: ${grund.replace(" passt (", tr(" passt (z. B. "))}` });
    }
    return null;

    // Warum der gewählte Dübel (Stufe 0) nicht passte (Prüffund: der Hinweis kannte nur „zu schmal“ und „zu flach“)
    function stufeGrund(x: Versuch): { art: string; text: string; kopf: string } {
      const fuer = tr`für Ø${zahl(mass.d)}`;
      if (!x.punkte) return durchSperre(x.rq) ? { art: "sperre", text: tr`neben dem Stabkanal zu schmal ${fuer}`, kopf: tr`neben dem Stabkanal zu schmal ${fuer}` } : { art: "schmal", text: tr`zu schmal ${fuer}`, kopf: tr`zu schmal ${fuer}` };
      const nah = [...new Set(x.nah)].sort((p, q) => p - q);
      const nahText = tr`zu nah an Dübel ${nah.join(", ")}`;
      if (x.flach && nah.length) return { art: "beides", text: tr`Loch zu flach bzw. ${nahText} ${fuer}`, kopf: tr`Loch zu flach bzw. zu nah an anderen Dübeln ${fuer}` };
      if (nah.length) return { art: "nah", text: `${nahText} ${fuer}`, kopf: tr`zu nah an anderen Dübeln ${fuer}` };
      return { art: "flach", text: tr`Loch zu flach ${fuer}`, kopf: tr`Loch zu flach ${fuer}` };
    }
  }
}

/** Stifte als Text: „n Dübel Buche Ø8: 2 × 32 mm – Loch …“; mehrere Stufen je Stufe. `lang`: mit Lochmaß und Tiefe
 *  (die wirklichen Lochtiefen der Stufe – Zelle und Freiraum kürzen die Vorgabe, Prüffund: sonst „9,5“ bei 7 mm). */
export function stifteText(p: Pick<ZerlegerPlan, "duebel" | "stifte" | "stufen" | "mass">, lang = false): string {
  const genutzt = [...new Set(p.stifte.map((x) => x.stufe))].sort((a, b) => a - b);
  const je = (st: number) => {
    const m = p.stufen[st];
    const hier = p.duebel.filter((x) => x.stufe === st);
    const laengen = p.stifte.filter((x) => x.stufe === st).map((x) => `${x.anzahl} × ${zahl(x.laenge, 1)} mm`).join(", ");
    const t = hier.flatMap((x) => x.tiefe), t0 = Math.min(...t), t1 = Math.max(...t);
    const tief = zahl(t0, 1) === zahl(t1, 1) ? tr`je ${zahl(t0, 1)} mm tief` : tr`${zahl(t0, 1)}–${zahl(t1, 1)} mm tief`;
    const loch = lang ? tr` – Loch Ø ${zahl(m.stehend.D, 2)} stehend / ${zahl(m.liegend.D, 2)} liegend (Startwerte), ${tief}` : "";
    return { n: hier.length, text: `${m.halbzeug.name}: ${laengen}${loch}` };
  };
  if (genutzt.length === 1) {
    const x = je(genutzt[0]);
    return tr`${x.n} Dübel ${x.text}`;
  }
  return tr`${p.duebel.length} Dübel – ${genutzt.map((st) => { const x = je(st); return `${x.n} × ${x.text}`; }).join(" · ")}`;
}

// ── Dübel auf einer Insel ────────────────────────────────────────────────────────────────────────────────────
/** Bis zu `anzahl` Dübel auf einer Fläche: in Streifen quer zur Hauptachse geteilt, je Streifen der Pol; jeder muss
 *  ≥ rq vom Streifenrand liegen (so auch voneinander). Geht es nicht, einer weniger. `extra`: weitere Abstands-
 *  funktion (Sperrzonen). `bestes`: größter gefundener Abstand (für die Meldung). */
export function duebelSetzen(k: Kontur2D, anzahl: number, rq: number, extra: (p: P2) => number = () => Infinity): { punkte: P2[]; bestes: number } {
  return duebelPole(k, anzahl, extra)(rq);
}

/** Wie duebelSetzen, aber für mehrere Abstände rq auf derselben Fläche (Ø-Stufen): Streifen und Pole hängen nicht von
 *  rq ab und werden je Fläche nur einmal gerechnet (der Reihe nach, erst wenn eine Stufe sie braucht) – dasselbe
 *  Ergebnis wie duebelSetzen je Stufe. */
export function duebelPole(k: Kontur2D, anzahl: number, extra: (p: P2) => number = () => Infinity): (rq: number) => { punkte: P2[]; bestes: number } {
  const gr = grenzen(k);
  if (!gr) return () => ({ punkte: [], bestes: 0 });
  const achse = hauptachse2(k);
  const jeAnzahl = new Map<number, { streifen: Kontur2D[]; pole: ({ punkt: P2; radius: number } | null)[] }>();
  const reihe = (n: number) => {
    let r = jeAnzahl.get(n);
    if (!r) jeAnzahl.set(n, (r = { streifen: n === 1 ? [k] : streifenTeilen(k, n, achse, gr), pole: [] }));
    return r;
  };
  const pol = (n: number, i: number) => {
    const r = reihe(n);
    if (r.pole[i] === undefined) {
      const st = r.streifen[i], sg = grenzen(st);
      if (!sg) r.pole[i] = null;
      else {
        const f = randAbstand(st);
        const p = polLabelMit((q) => Math.min(f(q), extra(q)), sg, 0.01, schwerpunkt2(st) ?? undefined);
        r.pole[i] = { punkt: [runden4(p.punkt[0]), runden4(p.punkt[1])], radius: p.radius };
      }
    }
    return r.pole[i];
  };
  return (rq) => {
    let bestes = -Infinity;
    for (let n = anzahl; n >= 1; n--) {
      const r = reihe(n);
      const punkte: P2[] = [];
      for (let i = 0; i < r.streifen.length; i++) {
        const p = pol(n, i);
        if (!p) break;
        bestes = Math.max(bestes, p.radius);
        if (p.radius < rq) break;
        punkte.push(p.punkt);
      }
      if (punkte.length === r.streifen.length) return { punkte, bestes };
    }
    return { punkte: [], bestes };
  };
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
// Abstand der Lochachsen zweier Dübelseiten (Seite 0: ins Teil unter der Ebene), je samt Kegelspitze
function lochAbstand(x: Duebel, sx: 0 | 1, y: Duebel, sy: 0 | 1): number {
  const strecke = (d: Duebel, s: 0 | 1): [Vec3, Vec3] => [d.punkt, plus(d.punkt, mal(einheitsVektor(d.achse, s === 0 ? -1 : 1), d.tiefe[s] + d.kegel))];
  const [a0, a1] = strecke(x, sx), [b0, b1] = strecke(y, sy);
  return streckenStreckenAbstand(a0, a1, b0, b1);
}
