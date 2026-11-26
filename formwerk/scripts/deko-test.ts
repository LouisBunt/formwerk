// Deko (Bau-Stufen 1 und 2) – Schneeflocke, Stern und Christbaumschmuck (Weihnachten), Lampenschirm,
// Windlicht und Übertopf (Licht und Pflanzen) aus dem Zell-Plugin plugins/deko: die reine Mathe direkt aus plugin.js
// (Zufall, Matrizen, Kontur, Muster, Voronoi, Pläne, Klemmen, Fehler mit Feld), der Kernbau und die Befehle über Zelle,
// Leitung und Brücke wie in der App. Sollwerte unabhängig vom Plan: geschlossene Formeln (Flocke ohne Äste, Kugel,
// Kegel- und Pyramidenstümpfe, Loch im Zylinder über die Stammfunktion), Vieleck-Näherungen (Fläche, Umfang, π∮r²dz),
// der ausgeschriebene Versatz des Umrisses (Fase des Sterns), 2D-Quadratur über Dreiecke (Loch in Kegel und Glocke) und
// der Steg zwischen den Löchern fein abgetastet auf der Innenfläche; im gebauten Körper Punktproben (Mulde des
// Untersetzers, Zentrierring, Bohrung der Kappe), das Schnittvolumen des Zentrierrings und eine Kollisionsprobe (Topf im
// Untersetzer).
// node scripts/deko-test.ts [--rein] [--kern=nativ] [--probe=N] [--stufe=1|2] [--gross] [--nur=Text]
//   --rein: nur die reinen Tests (ohne Kern) · --probe=N: N Wertesätze je Art in der Zufallsprobe (Vorgabe 30)
//   --stufe=1|2: nur die Kern- und Befehlstests dieser Bau-Stufe (die reinen laufen immer)
//   --gross: dazu Bau- und Netzzeit der größten Muster (nahe LOECHER_MAX, je Lauf eine bis zwei Minuten)
//   --nur=Text: nur Tests, deren Name den Text enthält (für Gegenproben; Tests, die aufeinander aufbauen, zusammen wählen)
import assert from "node:assert/strict";
import { grundkoerperAnmelden } from "../src/erzeuger/grundkoerper.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, Parameter, TeilErgebnis } from "../src/erzeuger/typen.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import type { ZellPlan } from "../src/plugins/bruecke.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

// Das Plugin (eine Datei ohne Importe) als Modul – die Formen hier geben seinen reinen Funktionen Typen
type P2 = [number, number];
type Linie = { art: "linie"; a: P2; b: P2 };
type Bogen = { art: "bogen"; a: P2; b: P2; mitte: P2; radius: number; ccw: boolean };
type Stueck = Linie | Bogen;
type Kontur = Stueck[];
type Werte = Record<string, number | boolean | string>;
interface Huelle { min: Vec3; max: Vec3 }
interface InfoZeile { name?: string; wert: string }
type Planung<P> = { ok: true; plan: P; info: InfoZeile[]; hinweise: string[] } | { ok: false; fehler: string; feld?: string };
interface Loch { mitte: P2; radius: number }
interface FlockePlan { kontur: Kontur; staerke: number; stab: number; loch: Loch | null; volumen: number; hexR: number; aesteLagen: { s: number; winkel: number; laenge: number }[]; ring: Loch | null; huelle: Huelle }
interface SternPlan { kontur: Kontur; staerke: number; fase: number; spitze: number; loch: Loch | null; volumen: number; ring: Loch | null; huelle: Huelle }
interface SchmuckPlan { name: string; profil: Kontur; volumen: number; anordnung: number[]; huelle: Huelle; hoehe: number; halsRadius: number; halsAnsatz: number }
interface KappePlan { profil: Kontur; lasche: Kontur; oehr: Kontur; dicke: number; volumen: number; anordnung: number[]; bohrung: number; tiefe: number; huelle: Huelle }
interface KugelPlan { schmuck: SchmuckPlan; kappe: KappePlan | null; volumen: number; huelle: Huelle; streckung: number }
interface Beispiel { antworten: (string | number)[]; ergebnis: string; erwartet?: { neu?: number; volumen?: number; min?: Vec3; max?: Vec3 } }
interface Skript { ablauf: string[]; hinweise: string[]; beispiele: Beispiel[] }
type Kappe = { rb: number; rk: number; wand: number; hb: number; zOben: number; zLoch: number; hoehe: number; dicke: number; breite: number; profil: Kontur; lasche: Kontur; oehr: Kontur; volumen: number };
interface Gruppe { profil: P2[]; kopien: [number, number][]; rho0: number; laenge: number }
interface Muster { art: string; gruppen: Gruppe[]; anzahl: number; zelle: number; grund: string | null; steg: number; volumen: number; n?: number; ab?: number | null }
interface Wand { form: string; rn: number; rw: number; H: number; w: number; rho?: number; aussen: Stueck[]; innen: Stueck[] }
interface SchirmPlan { schluessel: { glatt: string; voll: string }; wand: Wand; profil: Kontur; fenster: { kontur: Kontur; dicke: number; rRing: number; rFenster: number } | null; muster: Muster | null; volumen: number; volumenGlatt: number; za: number; zb: number; huelle: Huelle; vorschau: "voll" | "umriss" }
interface WindlichtPlan { seiten: number; R: number; ao: number; ai: number; H: number; w: number; b: number; ring: { ri: number; ra: number; hoehe: number } | null; wand: Wand | null; profil: Kontur | null; muster: Muster | null; volumen: number; volumenGlatt: number; za: number; zb: number; huelle: Huelle; vorschau: "voll" | "umriss" }
interface UntersetzerPlan { profil: Kontur | null; ub: number; ut: number; fi: number; hu: number; tu: number; b: number; volumen: number; huelle: Huelle; anordnung: number[] }
interface TopfPlan { seiten: number; H: number; w: number; b: number; t: number; wh: number; it: number; ib: number; ob: number; ot: number; profil: Kontur | null; fuss: { anzahl: number; h: number; zc: number; be: number; winkel: number[] } | null; rippe: { anzahl: number; r: number } | null; ablauf: { d: number; loecher: P2[] } | null; volumenTopf: number; volumen: number; huelleTopf: Huelle; huelle: Huelle; anordnungTopf: number[]; untersetzer: UntersetzerPlan | null }
type Fragen = { verstecken?: string[]; felder?: Record<string, { name?: string; min?: number; max?: number; platzhalter?: string }>; optionen?: Record<string, unknown> };
const DEKO = (await import("../plugins/deko/plugin.js" as string)) as {
  OESE_LOCH: number;
  OEHR_RADIUS: number;
  KAPPE_KLEBEN: string;
  KEGEL_SENKRECHT: number;
  EINS: readonly number[];
  zufall(seed: number): () => number;
  verschiebung(d: Vec3): number[];
  drehungZ(grad: number): number[];
  spiegelungZ(grad: number): number[];
  matrixMal(a: readonly number[], b: readonly number[]): number[];
  anwenden(m: readonly number[], p: readonly number[]): Vec3;
  linie(a: P2, b: P2): Linie;
  bogen(a: P2, b: P2, mitte: P2, radius: number, ccw: boolean): Bogen;
  knick(s: Stueck, t: Stueck): number;
  bogenSchwenk(s: Bogen): { von: number; schwenk: number };
  konturFlaeche(k: Kontur): number;
  konturUmfang(k: Kontur): number;
  konturDrehung(k: Kontur): number;
  konturK(k: Kontur): number;
  konturMoment(k: Kontur): number;
  konturHuelle(k: Kontur): { min: P2; max: P2 };
  konturPunkte(k: Kontur, schritt?: number, pfeil?: number): P2[];
  PRUEF_PFEIL: number;
  konturPruefen(k: Kontur, minStueck?: number): string | null;
  konturKurven(k: Kontur, nach3d: (p: P2) => Vec3): ({ art: "linie" | "bogen3" } | { art: "polylinie"; punkte: Vec3[]; geschlossen: boolean })[];
  vieleckAbstand(a: P2[], b: P2[]): number;
  FLOCKE_VORGABEN: Werte;
  STERN_VORGABEN: Werte;
  KUGEL_VORGABEN: Werte;
  KUGEL_FORMEN: readonly string[];
  flockeStabMax(durchmesser: number): number;
  flockeRing(R: number, w: number): { abstand: number; radius: number; loch: number };
  astMin(a: number, h: number): number;
  astAbstand(a1: number, a2: number, w: number): number;
  flockeAstFlaechen(plan: FlockePlan): P2[][];
  flockePlanen(p: Werte): Planung<FlockePlan>;
  sternPlanen(p: Werte): Planung<SternPlan>;
  kugelPlanen(p: Werte): Planung<KugelPlan>;
  sternSpitze(f: number): number;
  sternSeite(t: number): number;
  sternGeometrie(n: number, R: number, q: number, f: number, oese: boolean): { ok: true; kontur: Kontur; rho: number } | { ok: false; grund: string };
  sternFaseGueltig(k: Kontur, f: number, t: number): boolean;
  sternFaseMax(n: number, R: number, q: number, t: number, oese: boolean): number;
  kugelBereich(form: string, R: number, rh: number): [number, number];
  profilSteigung(s: Stueck[]): { max: number; steigt: boolean };
  halsHoehe(hals: number): number;
  kappePlanen(rh: number, spiel: number, hn: number): Kappe;
  flockeFragen(p: Werte): { felder?: Record<string, { max?: number }> };
  sternFragen(p: Werte): { felder?: Record<string, { max?: number }> };
  kugelFragen(p: Werte): { verstecken?: string[]; felder?: Record<string, { min?: number; max?: number }> };
  FLOCKE_SKRIPT: Skript;
  STERN_SKRIPT: Skript;
  KUGEL_SKRIPT: Skript;
  // Stufe 2
  integral(f: (x: number) => number, a: number, b: number, teile?: number): number;
  vieleckInhalt(p: P2[]): number;
  einwaerts(p: P2[], d: number): P2[];
  strecken3(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number;
  zuegeAbstand(a: Vec3[], b: Vec3[]): number;
  GLOCKE_MAX: number;
  GLOCKE_STRECKE_MIN: number;
  LOECHER_MAX: number;
  VORONOI_ZYLINDER_MAX: number;
  LOECHER_LANG: number;
  LOCH_KANTE_MIN: number;
  FASSUNG_MIN: number;
  TOPF_KANTE: number;
  LOCH_MIN: number;
  VORSCHAU_LOECHER: number;
  RIPPE_LUFT: number;
  TOPF_SPIEL: number;
  MUSTER: readonly string[];
  AUFNAHMEN: Record<string, { name: string; innen: number }>;
  SCHIRM_RING: { breite: number; speiche: number; fussring: number; fenster: number };
  TEELICHT: { d: number; luft: number; wand: number; hoehe: number };
  UNTERSETZER: { hoehe: number; luft: number; winkel: number };
  FLOCKE_FELDER: Record<string, unknown>;
  SCHIRM_VORGABEN: Werte;
  WINDLICHT_VORGABEN: Werte;
  TOPF_VORGABEN: Werte;
  drehWand(form: string, rn: number, rw: number, H: number, w: number): Wand;
  radiusAuf(s: Stueck[], z: number): number;
  wandProfil(w: Wand, boden?: { ri: number; dicke: number } | null): Kontur;
  kachel(art: string, a: number): { punkte: P2[]; L: number; rr: number; dy: number };
  dach45(p: P2[]): P2[];
  lochDach(p: P2[]): P2[];
  ringInnen(aufnahme: string, fassung: number): number;
  teelichtDurchmesser(n: number, wand: number): number;
  abdruck(profil: P2[], phi: number, R: (z: number) => number, teile?: number): Vec3[];
  voronoiZellen(punkte: P2[], g: { x0: number; x1: number; y0: number; y1: number; periodisch: boolean }): { zelle: P2[]; nachbarn: number[] }[];
  voronoiPunkte(n: number, g: { x0: number; x1: number; y0: number; y1: number; periodisch: boolean }, seed: number, schritte?: number): P2[];
  lochVolumen(profil: P2[], Ra: (z: number) => number, Ri: (z: number) => number): number;
  musterFlach(U: number, za: number, zb: number, art: string, zelle: number, steg: number, seed: number, seiten?: number): { gruppen: { profil: P2[]; versatz: number[] }[]; anzahl: number; zelle: number; grund: string | null; steg: number | null };
  ringDicke(w: number): number;
  speichenFenster(rRing: number, rFenster: number, b: number): Kontur;
  linse(R: number, r: number, d: number): number;
  keilAnteil(n: number, th: number, be: number): number;
  vieleckEcken(n: number, a: number): P2[];
  vieleckFlaecheN(n: number, a: number): number;
  seitenWinkel(n: number, i: number): number;
  lochLage(phi: number, du: number): number[];
  lochPrisma(g: Gruppe): { art: "prisma"; punkte: Vec3[]; richtung: Vec3; hoehe: number };
  schirmPlanen(p: Werte): Planung<SchirmPlan>;
  windlichtPlanen(p: Werte): Planung<WindlichtPlan>;
  topfPlanen(p: Werte): Planung<TopfPlan>;
  schirmFragen(p: Werte): Fragen;
  windlichtFragen(p: Werte): Fragen;
  topfFragen(p: Werte): Fragen;
  SCHIRM_SKRIPT: Skript;
  WINDLICHT_SKRIPT: Skript;
  TOPF_SKRIPT: Skript;
};

let n = 0;
const NUR = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name: string, f: () => unknown | Promise<unknown>) => {
  if (NUR && !name.includes(NUR)) return;
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
  n++;
};
const nah = (ist: number, soll: number, tol = 1e-9, rel = 0) => assert.ok(Math.abs(ist - soll) <= Math.max(tol, Math.abs(soll) * rel), `${ist} ≠ ${soll} (± ${Math.max(tol, Math.abs(soll) * rel)})`);
function gut<P>(r: Planung<P>): { plan: P; info: InfoZeile[]; hinweise: string[] } {
  if (!r.ok) assert.fail(`${r.fehler} (Feld ${r.feld})`);
  return r;
}
function abgelehnt<P>(r: Planung<P>, feld: string, muster?: RegExp) {
  assert.ok(!r.ok, `abgelehnt erwartet (${feld})`);
  if (!r.ok) {
    assert.equal(r.feld, feld, r.fehler);
    if (muster) assert.match(r.fehler, muster);
  }
}
const GRAD = Math.PI / 180;
const minus = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const abstand = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const betrag = (a: P2) => Math.hypot(a[0], a[1]);
const dreh = (p: P2, grad: number): P2 => [p[0] * Math.cos(grad * GRAD) - p[1] * Math.sin(grad * GRAD), p[0] * Math.sin(grad * GRAD) + p[1] * Math.cos(grad * GRAD)];
const fein = (k: Kontur) => DEKO.konturPunkte(k, 0.02 * GRAD);
function vieleckFlaeche(p: P2[]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += p[i][0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * p[i][1];
  return s / 2;
}
const vieleckUmfang = (p: P2[]) => p.reduce((u, q, i) => u + abstand(q, p[(i + 1) % p.length]), 0);
const groesstes = (p: P2[], f: (q: P2) => number) => p.reduce((m, q) => Math.max(m, f(q)), -Infinity);
function punktStrecke(p: P2, a: P2, b: P2) {
  const ab = minus(b, a), l2 = ab[0] * ab[0] + ab[1] * ab[1];
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)) : 0;
  return abstand(p, [a[0] + t * ab[0], a[1] + t * ab[1]]);
}
const randAbstand = (p: P2, poly: P2[]) => poly.reduce((m, q, i) => Math.min(m, punktStrecke(p, q, poly[(i + 1) % poly.length])), Infinity);
function drinnen(p: P2, poly: P2[]) {
  let d = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) d = !d;
  }
  return d;
}
// π∮r² dz über ein (r, z)-Vieleck: Summe exakter Kegelstümpfe
function drehVolumen(p: P2[]) {
  let v = 0;
  for (let i = 0; i < p.length; i++) {
    const [r1, z1] = p[i], [r2, z2] = p[(i + 1) % p.length];
    v += ((Math.PI * (r1 * r1 + r1 * r2 + r2 * r2)) / 3) * (z2 - z1);
  }
  return v;
}
// Dasselbe für einen Umriss mit Bögen: Sehnenfehler ~ Schritt², Richardson über zwei Schrittweiten
const drehVolumenGenau = (k: Kontur) => (4 * drehVolumen(DEKO.konturPunkte(k, 0.01 * GRAD)) - drehVolumen(DEKO.konturPunkte(k, 0.02 * GRAD))) / 3;
// Jeder Punkt der Menge hat in der anderen einen Partner (Symmetrie)
function deckungsgleich(a: P2[], b: P2[], tol = 1e-6) {
  for (const p of a) assert.ok(b.some((q) => abstand(p, q) < tol), `Punkt ${p} ohne Partner`);
}
// Der Versatz eines Umrisses um d nach innen, ausgeschrieben: Strecken parallel, Bögen konzentrisch, spitze Ecken als
// Schnitt der versetzten Strecken – die Fase des Kerns legt genau diese Flächen (45°)
function versatz(k: Kontur, d: number): Kontur {
  const neu: Kontur = k.map((s): Stueck => {
    if (s.art === "linie") {
      const e = minus(s.b, s.a), l = betrag(e), nl: P2 = [(-e[1] / l) * d, (e[0] / l) * d];
      return { art: "linie", a: [s.a[0] + nl[0], s.a[1] + nl[1]], b: [s.b[0] + nl[0], s.b[1] + nl[1]] };
    }
    const r = s.ccw ? s.radius - d : s.radius + d, f = (p: P2): P2 => [s.mitte[0] + ((p[0] - s.mitte[0]) * r) / s.radius, s.mitte[1] + ((p[1] - s.mitte[1]) * r) / s.radius];
    return { ...s, a: f(s.a), b: f(s.b), radius: r };
  });
  for (let i = 0; i < neu.length; i++) {
    const s = neu[i], t = neu[(i + 1) % neu.length];
    if (abstand(s.b, t.a) < 1e-9) {
      t.a = s.b;
      continue;
    }
    assert.ok(s.art === "linie" && t.art === "linie", "spitze Ecken nur zwischen Strecken");
    const r = minus(s.b, s.a), q = minus(t.b, t.a), w = minus(t.a, s.a), x = (w[0] * q[1] - w[1] * q[0]) / (r[0] * q[1] - r[1] * q[0]);
    const p: P2 = [s.a[0] + x * r[0], s.a[1] + x * r[1]];
    s.b = p;
    t.a = p;
  }
  return neu;
}
// Flocke ohne Äste: sechs Stäbe der Breite w, Spitze mit 45°-Flanken auf 0,8 mm abgeflacht (Ecken auf dem Kreis R),
// Mitte als Sechseck (Ecken zwischen den Armen, Umkreis w) bzw. Mittelsechseck (Ecken auf den Armen, Umkreis r6); mit
// Öse statt der oberen Spitze ein Ring (Mitte R)
function flockeSollFlaeche(R: number, w: number, r6: number, ra: number | null) {
  const h = w / 2, s = 0.4, xf = Math.sqrt(R * R - s * s);
  const mitte = r6 > 0 ? ((3 * Math.sqrt(3)) / 2) * r6 * r6 : ((3 * Math.sqrt(3)) / 2) * w * w;
  const x0 = r6 > 0 ? r6 : Math.sqrt(3) * h, keil = r6 > 0 ? (h * h) / Math.sqrt(3) : 0;
  const spitze = h * h - s * s; // Trapez von der Stabbreite auf 0,8 unter 45°
  let a = mitte + 6 * (w * (xf - h + s - x0) + keil + spitze);
  if (ra !== null) {
    const d = Math.sqrt(ra * ra - h * h), xc = R - d;
    a += w * (xc - (xf - h + s)) - spitze + Math.PI * ra * ra - (ra * ra * Math.acos(d / ra) - d * h);
  }
  return a;
}
// Kugel: Zone ±45° um die Mitte, Kegel unter 45° bis zum Hals, Hals
function kugelSoll(R: number, rh: number, hn: number) {
  const a = R / Math.SQRT2;
  return Math.PI * (R * R * 2 * a - (2 * a ** 3) / 3) + (Math.PI * (a - rh) * (a * a + a * rh + rh * rh)) / 3 + Math.PI * rh * rh * hn;
}

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────────

await test("Zufall: gleicher Seed gleiche Folge, Nachbar-Seeds verschieden, gleichverteilt in [0, 1)", () => {
  const folge = (s: number, k = 50) => { const z = DEKO.zufall(s); return Array.from({ length: k }, () => z()); };
  assert.deepEqual(folge(7), folge(7));
  const erste = new Set<string>();
  for (let s = 1; s <= 9999; s++) erste.add(folge(s, 3).join());
  assert.equal(erste.size, 9999, "jede Nummer eine eigene Folge");
  const z = DEKO.zufall(12345), fach = new Array(10).fill(0);
  let summe = 0;
  for (let i = 0; i < 100_000; i++) {
    const x = z();
    assert.ok(x >= 0 && x < 1);
    summe += x;
    fach[Math.floor(x * 10)]++;
  }
  nah(summe / 100_000, 0.5, 0.005);
  for (const f of fach) assert.ok(f > 9500 && f < 10500, `Fach ${f}`);
});

await test("Matrizen: Drehung, Spiegelung als Involution, Produkt, Verschiebung (spaltenweise)", () => {
  const p = DEKO.anwenden(DEKO.drehungZ(90), [1, 0, 0]);
  [0, 1, 0].forEach((v, i) => nah(p[i], v, 1e-15));
  const s = DEKO.spiegelungZ(30);
  const ss = DEKO.matrixMal(s, s);
  DEKO.EINS.forEach((v, i) => nah(ss[i], v, 1e-15));
  const q = DEKO.anwenden(s, [Math.cos(30 * GRAD), Math.sin(30 * GRAD), 2]);
  [Math.cos(30 * GRAD), Math.sin(30 * GRAD), 2].forEach((v, i) => nah(q[i], v, 1e-15));
  const r = DEKO.anwenden(s, [1, 0, 0]);
  [Math.cos(60 * GRAD), Math.sin(60 * GRAD), 0].forEach((v, i) => nah(r[i], v, 1e-15));
  const m = DEKO.matrixMal(DEKO.drehungZ(30), DEKO.drehungZ(60));
  DEKO.drehungZ(90).forEach((v, i) => nah(m[i], v, 1e-15));
  assert.deepEqual(DEKO.anwenden(DEKO.matrixMal(DEKO.verschiebung([1, 2, 3]), DEKO.drehungZ(0)), [1, 1, 1]), [2, 3, 4]);
});

await test("Kontur: Quadrat, Kreis aus zwei Bögen, Halbkreis als Drehkörper = Kugel; Drehung 2π, K, Hülle", () => {
  const ecken: P2[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const quadrat = ecken.map((p, i) => DEKO.linie(p, ecken[(i + 1) % 4]));
  for (let i = 0; i < 4; i++) quadrat[i].b = quadrat[(i + 1) % 4].a;
  nah(DEKO.konturFlaeche(quadrat), 4);
  nah(DEKO.konturUmfang(quadrat), 8);
  nah(DEKO.konturK(quadrat), 4, 1e-12);
  nah(DEKO.konturDrehung(quadrat), 2 * Math.PI, 1e-12);
  const a: P2 = [3, 0], b: P2 = [-3, 0];
  const kreis = [DEKO.bogen(a, b, [0, 0], 3, true), DEKO.bogen(b, a, [0, 0], 3, true)];
  nah(DEKO.konturFlaeche(kreis), 9 * Math.PI, 1e-12);
  nah(DEKO.konturUmfang(kreis), 6 * Math.PI, 1e-12);
  nah(DEKO.konturK(kreis), Math.PI, 1e-12); // A(d) = π(3 − d)²
  nah(DEKO.konturDrehung(kreis), 2 * Math.PI, 1e-12);
  assert.deepEqual(DEKO.konturHuelle(kreis), { min: [-3, -3], max: [3, 3] });
  // Halbkreis rechts der Achse, gedreht um die y-Achse: Kugel 4/3·π·r³ (Pappus über die Segment-Momente)
  const o: P2 = [0, 3], u: P2 = [0, -3];
  const halb = [DEKO.bogen(u, o, [0, 0], 3, true), DEKO.linie(o, u)];
  halb[1].b = halb[0].a;
  nah(2 * Math.PI * DEKO.konturMoment(halb), (4 / 3) * Math.PI * 27, 1e-9);
  // Prüfung: Selbstschnitt (Schleife), Lücke, Uhrzeigersinn, Splitter
  const schleife: P2[] = [[0, 0], [2, 2], [2, 0], [0, 2]];
  const sk = schleife.map((p, i) => DEKO.linie(p, schleife[(i + 1) % 4]));
  assert.match(String(DEKO.konturPruefen(sk)), /Selbstschnitt|Umlaufsinn/);
  assert.match(String(DEKO.konturPruefen([...quadrat].reverse().map((s) => DEKO.linie(s.b, s.a)))), /Umlaufsinn/);
  assert.match(String(DEKO.konturPruefen([DEKO.linie([0, 0], [1, 0]), DEKO.linie([1, 0.1], [0, 0])])), /Lücke/);
  assert.match(String(DEKO.konturPruefen(quadrat, 3)), /kürzer/);
  assert.equal(DEKO.konturPruefen(quadrat), null);
  assert.equal(DEKO.konturPruefen(kreis), null);
});

await test("Kontur-Kurven: Strecken am Stück als Polylinie, Bögen als bogen3, nur Strecken als eine geschlossene Polylinie", () => {
  const ecken: P2[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const quadrat = ecken.map((p, i) => DEKO.linie(p, ecken[(i + 1) % 4]));
  const k1 = DEKO.konturKurven(quadrat, (p) => [p[0], p[1], 0]);
  assert.equal(k1.length, 1);
  const k1a = k1[0];
  assert.ok(k1a.art === "polylinie" && k1a.geschlossen && k1a.punkte.length === 4);
  const r = gut(DEKO.sternPlanen({}));
  const defs = DEKO.konturKurven(r.plan.kontur, (p) => [p[0], p[1], 0]);
  assert.equal(defs.filter((d) => d.art === "bogen3").length, r.plan.kontur.filter((s) => s.art === "bogen").length);
  assert.ok(defs.every((d) => d.art !== "polylinie" || !d.geschlossen));
});

await test("Schneeflocke Vorgabe: Plan, Info, Hülle, sechszählig und spiegelgleich ohne Öse, Öse oben", () => {
  const r = gut(DEKO.flockePlanen({}));
  assert.deepEqual(r.hinweise, []);
  assert.ok(r.info.some((i) => i.name === "Volumen" && /cm³ · .* g PLA/.test(i.wert)));
  assert.ok(r.info.some((i) => i.name === "Äste" && /^2 je Seite, 24 gesamt/.test(i.wert)));
  const p = r.plan;
  nah(p.huelle.min[1], -Math.sqrt(1600 - 0.16), 1e-9); // abgeflachte Spitze, Ecken auf dem Kreis
  nah(p.huelle.max[1], 40 + DEKO.flockeRing(40, 3).radius, 1e-9);
  nah(p.huelle.max[2], 2.4);
  nah(p.loch!.mitte[0], 0, 1e-12);
  nah(p.loch!.mitte[1], 40, 1e-12);
  nah(p.volumen, 2.4 * vieleckFlaeche(fein(p.kontur)) - Math.PI * 4 * 2.4, 1e-4);
  const ohne = gut(DEKO.flockePlanen({ oese: false })).plan;
  const ecken = ohne.kontur.map((s) => s.a);
  deckungsgleich(ecken.map((q) => dreh(q, 60)), ecken);
  deckungsgleich(ecken.map((q): P2 => [-q[0], q[1]]), ecken);
  for (const q of fein(ohne.kontur)) assert.ok(betrag(q) <= 40 + 1e-9);
  nah(DEKO.konturDrehung(ohne.kontur), 2 * Math.PI, 1e-9);
});

await test("Schneeflocke ohne Äste: Fläche = geschlossene Formel (Stäbe, Mitte bzw. Mittelsechseck, Ring); Volumen", () => {
  let mitSechseck = 0;
  for (let seed = 1; seed <= 40; seed++)
    for (const oese of [false, true]) {
      const r = gut(DEKO.flockePlanen({ aeste: 0, seed, oese, durchmesser: 60 + seed }));
      const R = (60 + seed) / 2, w = 3;
      const soll = flockeSollFlaeche(R, w, r.plan.hexR, oese ? DEKO.flockeRing(R, w).radius : null);
      nah(DEKO.konturFlaeche(r.plan.kontur), soll, 1e-9, 1e-12);
      nah(r.plan.volumen, 2.4 * soll - (oese ? Math.PI * 4 * 2.4 : 0), 1e-9, 1e-12);
      if (r.plan.hexR > 0) mitSechseck++;
    }
  assert.ok(mitSechseck > 10 && mitSechseck < 70, `Mittelsechseck in ${mitSechseck} von 80`);
});

await test("Schneeflocke Lücken: Ast zu Ast ≥ Stab, zum Spiegelbild ≥ Stab, zu Sechseck und Öse ≥ Stab, alles im Ø (400 Wertesätze)", () => {
  const z = DEKO.zufall(4711);
  let aeste = 0;
  for (let i = 0; i < 400; i++) {
    const d = 30 + 220 * z(), stab = 1.2 + 8.8 * z() ** 2, werte = { durchmesser: d, stab, aeste: Math.floor(6 * z()), seed: 1 + Math.floor(9999 * z()), oese: z() < 0.5 };
    const p = gut(DEKO.flockePlanen(werte)).plan;
    const R = d / 2, w = p.stab, h = w / 2, ring = DEKO.flockeRing(R, w);
    const flaechen = DEKO.flockeAstFlaechen(p);
    aeste += flaechen.length;
    const sechseck = Array.from({ length: 6 }, (_, j): P2 => [p.hexR * Math.cos(j * 60 * GRAD), p.hexR * Math.sin(j * 60 * GRAD)]);
    flaechen.forEach((q, j) => {
      for (const v of q) {
        assert.ok(betrag(v) <= R + 1e-9, "im Ø");
        assert.ok(0.5 * v[0] - (Math.sqrt(3) / 2) * v[1] >= h - 1e-9, "Spiegelbild ≥ Stab");
        assert.ok(abstand(v, [R, 0]) >= ring.radius + w - 1e-6, "Öse ≥ Stab");
      }
      if (j > 0) assert.ok(DEKO.vieleckAbstand(flaechen[j - 1], q) >= w - 1e-6, `Lücke ${DEKO.vieleckAbstand(flaechen[j - 1], q)} < ${w}`);
      if (p.hexR > 0) assert.ok(DEKO.vieleckAbstand(q, sechseck) >= w - 1e-6, "Sechseck ≥ Stab");
    });
    // Winkel nach außen nie steiler (die Äste laufen auseinander) und Fußabstand ≥ astAbstand
    for (let j = 1; j < p.aesteLagen.length; j++) {
      const a = p.aesteLagen[j - 1], b = p.aesteLagen[j];
      assert.ok(b.winkel <= a.winkel + 1e-12);
      assert.ok(b.s - a.s >= DEKO.astAbstand(a.winkel, b.winkel, w) - 1e-9);
    }
    if (!p.loch) for (const q of fein(p.kontur)) assert.ok(betrag(q) <= R + 1e-9);
  }
  assert.ok(aeste > 400, `${aeste} Äste`);
});

await test("Schneeflocke: gleiche Werte gleiche Flocke, anderes Muster andere; die Öse ändert die Äste nicht", () => {
  const a = gut(DEKO.flockePlanen({ seed: 99 })).plan, b = gut(DEKO.flockePlanen({ seed: 99 })).plan;
  assert.deepEqual(a, b);
  assert.notDeepEqual(gut(DEKO.flockePlanen({ seed: 100 })).plan.aesteLagen, a.aesteLagen);
  for (let seed = 1; seed < 60; seed++) assert.deepEqual(gut(DEKO.flockePlanen({ seed, oese: false })).plan.aesteLagen, gut(DEKO.flockePlanen({ seed })).plan.aesteLagen);
  const eingabe = Object.freeze({ durchmesser: 90, seed: 5 });
  DEKO.flockePlanen(eingabe);
  assert.deepEqual(eingabe, { durchmesser: 90, seed: 5 });
});

await test("Schneeflocke klemmt Stab und Äste mit Hinweis; Fehler mit Feld", () => {
  const dick = gut(DEKO.flockePlanen({ durchmesser: 30, stab: 10 }));
  nah(dick.plan.stab, 4.5);
  assert.ok(dick.hinweise.some((h) => /Stab auf 4,5 mm begrenzt/.test(h)));
  assert.ok(dick.info.some((i) => i.name === "Hinweis" && /Stab auf 4,5/.test(i.wert)));
  const voll = gut(DEKO.flockePlanen({ durchmesser: 30, aeste: 5 }));
  assert.ok(voll.plan.aesteLagen.length < 5);
  assert.ok(voll.hinweise.some((h) => /Äste auf \d je Seite begrenzt|Keine Äste/.test(h)), JSON.stringify(voll.hinweise));
  assert.equal(gut(DEKO.flockePlanen({ durchmesser: 250, stab: 1.2, aeste: 5 })).plan.aesteLagen.length, 5);
  assert.deepEqual(DEKO.flockeFragen({ durchmesser: 30 }).felder?.stab?.max, 4.5);
  assert.deepEqual(DEKO.flockeFragen({ durchmesser: 80 }).felder?.stab?.max, 10, "nie über der Grenze des Felds");
  // Spitzen 0,8 breit: die Endkante jeder Spitze und jedes Asts
  const spitz = gut(DEKO.flockePlanen({ aeste: 3, oese: false })).plan;
  const kurz = spitz.kontur.filter((s) => Math.abs(abstand(s.a, s.b) - 0.8) < 1e-9).length;
  assert.ok(spitz.aesteLagen.length > 0);
  assert.equal(kurz, 6 + 12 * spitz.aesteLagen.length, "je Arm- und Astspitze eine Endkante von 0,8 mm");
  abgelehnt(DEKO.flockePlanen({ durchmesser: 29.9 }), "durchmesser", /Ø: mindestens 30 mm/);
  abgelehnt(DEKO.flockePlanen({ durchmesser: 250.1 }), "durchmesser");
  abgelehnt(DEKO.flockePlanen({ staerke: Number.NaN }), "staerke", /Zahl erwartet/);
  abgelehnt(DEKO.flockePlanen({ stab: 1.1 }), "stab");
  abgelehnt(DEKO.flockePlanen({ aeste: 2.5 }), "aeste", /ganze Zahl/);
  abgelehnt(DEKO.flockePlanen({ aeste: 6 }), "aeste");
  abgelehnt(DEKO.flockePlanen({ seed: 0 }), "seed");
  abgelehnt(DEKO.flockePlanen({ oese: "ja" }), "oese");
});

await test("Stern: Spitzen berühren den Ø und sind ≥ 0,8 breit, Fläche/Umfang = Vieleck-Näherung, Drehung 2π", () => {
  for (const w of [{}, { zacken: 3, innen: 0.2, oese: false }, { zacken: 16, innen: 0.9 }, { zacken: 12, innen: 0.5, durchmesser: 20, fase: 0, oese: false }, { zacken: 7, innen: 0.7, durchmesser: 300, fase: 5, staerke: 20 }] as Werte[]) {
    const p = gut(DEKO.sternPlanen(w)).plan, R = (Number(w.durchmesser ?? 80)) / 2;
    assert.ok(p.spitze >= 0.4 && p.spitze >= p.fase + 0.3 - 1e-12);
    const punkte = fein(p.kontur);
    nah(DEKO.konturFlaeche(p.kontur), vieleckFlaeche(punkte), 1e-6, 1e-8);
    nah(DEKO.konturUmfang(p.kontur), vieleckUmfang(punkte), 1e-5, 1e-8);
    nah(DEKO.konturDrehung(p.kontur), 2 * Math.PI, 1e-9);
    // durchweg tangentenstetig (Spitzen, Innenecken, Öse): K = π, kein Knick über 1e-4
    nah(DEKO.konturK(p.kontur), Math.PI, 1e-3);
    p.kontur.forEach((s, i) => assert.ok(Math.abs(DEKO.knick(s, p.kontur[(i + 1) % p.kontur.length])) < 1e-4, `Knick bei ${i}`));
    const zacken = Number(w.zacken ?? 5), weit = punkte.filter((q) => !p.ring || abstand(q, p.ring.mitte) > p.ring.radius + 2.5); // ohne Ring und Kehlen
    nah(groesstes(weit, betrag), R, 1e-6);
    // jede Zacke außer der mit Öse erreicht genau R in ihrer Richtung
    for (let k = p.ring ? 1 : 0; k < zacken; k++) {
      const u: P2 = [Math.cos(Math.PI / 2 + (2 * Math.PI * k) / zacken), Math.sin(Math.PI / 2 + (2 * Math.PI * k) / zacken)];
      nah(groesstes(weit, (q) => q[0] * u[0] + q[1] * u[1]), R, 1e-6);
    }
  }
});

await test("Stern Fase: Versatz-Fläche = A − P·d + K·d², Volumen = ∫ Versatz, Klemmen aufs Machbare mit Hinweis", () => {
  for (const w of [{}, { innen: 0.38 }, { zacken: 8, durchmesser: 120, innen: 0.6, fase: 1.5 }, { zacken: 3, innen: 0.25, fase: 2, staerke: 10 }, { zacken: 16, innen: 0.85, durchmesser: 300, fase: 4, staerke: 20 }] as Werte[]) {
    const r = gut(DEKO.sternPlanen(w)), p = r.plan, k = p.kontur, f = p.fase, t = p.staerke;
    assert.ok(f > 0);
    const A = DEKO.konturFlaeche(k), P = DEKO.konturUmfang(k), K = DEKO.konturK(k);
    for (const d of [f / 3, f / 2, f]) {
      const v = versatz(k, d);
      assert.equal(DEKO.konturPruefen(v, 0.01), null, `Versatz ${d}`);
      nah(DEKO.konturFlaeche(v), A - P * d + K * d * d, 1e-8, 1e-10);
    }
    // Simpson über die (quadratische) Versatzfläche ist exakt
    const integral = (f / 6) * (A + 4 * DEKO.konturFlaeche(versatz(k, f / 2)) + DEKO.konturFlaeche(versatz(k, f)));
    nah(p.volumen, A * (t - f) + integral - (p.loch ? Math.PI * 4 * t : 0), 1e-8, 1e-10);
    assert.ok(DEKO.sternFaseGueltig(k, f, t));
  }
  const gross = gut(DEKO.sternPlanen({ fase: 5 }));
  assert.ok(gross.plan.fase < 5 && gross.plan.fase <= 4 - DEKO.sternSeite(4) + 1e-9);
  assert.ok(gross.hinweise.some((h) => /Fase auf .* mm begrenzt/.test(h)), JSON.stringify(gross.hinweise));
  nah(gross.plan.fase, DEKO.sternFaseMax(5, 40, 0.45, 4, true), 1e-12);
  const duenn = gut(DEKO.sternPlanen({ staerke: 1.2 }));
  assert.ok(duenn.plan.fase <= 0.6 + 1e-9);
  assert.equal(DEKO.sternFragen({ staerke: 1.2 }).felder?.fase?.max, duenn.plan.fase);
  assert.equal(gut(DEKO.sternPlanen({ fase: 0 })).plan.spitze, 0.4);
  // Zu große Fase ist ungültig: Seite, Kanten
  const g = DEKO.sternGeometrie(5, 40, 0.45, 0.8, false);
  assert.ok(g.ok);
  if (g.ok) {
    assert.ok(!DEKO.sternFaseGueltig(g.kontur, 3.5, 4), "Seite < 25 %");
    assert.ok(DEKO.sternFaseGueltig(g.kontur, 0.8, 4));
  }
});

await test("Stern Öse: Ring auf der oberen Zacke, Kehlen tangential, Loch im Ring; zu spitze Zacken → Fehler an oese", () => {
  for (const w of [{}, { zacken: 3, innen: 0.2 }, { zacken: 12, innen: 0.5 }, { zacken: 16, innen: 0.9, durchmesser: 300, fase: 3, staerke: 12 }] as Werte[]) {
    const p = gut(DEKO.sternPlanen(w)).plan;
    assert.ok(p.ring && p.loch);
    if (!p.ring || !p.loch) continue;
    nah(p.ring.mitte[0], 0, 1e-12);
    nah(p.ring.radius, DEKO.OESE_LOCH + 1.6 + p.fase, 1e-12);
    assert.ok(p.ring.radius - p.fase - p.loch.radius >= 1.6 - 1e-9, "Ringwand oben ≥ 1,6");
    const R = Number(w.durchmesser ?? 80) / 2;
    assert.ok(p.ring.mitte[1] + p.ring.radius > R + 0.5, "der Ring ragt über die Spitze");
    nah(p.huelle.max[1], p.ring.mitte[1] + p.ring.radius, 1e-9);
    // drei Bögen um die Öse (Kehle, Ring, Kehle) und tangentiale Übergänge dorthin
    const boegen = p.kontur.filter((s): s is Bogen => s.art === "bogen" && abstand(s.mitte, p.ring!.mitte) < p.ring!.radius + 1.5);
    assert.equal(boegen.length, 3);
    for (let i = 0; i < p.kontur.length; i++) {
      const s = p.kontur[i], t = p.kontur[(i + 1) % p.kontur.length];
      if (s.art === "bogen" || t.art === "bogen") assert.ok(Math.abs(DEKO.knick(s, t)) < 1e-6, `Knick am Bogen ${DEKO.knick(s, t)}`);
    }
  }
  abgelehnt(DEKO.sternPlanen({ zacken: 16, innen: 0.2 }), "oese", /Öse passt nicht/);
  abgelehnt(DEKO.sternPlanen({ zacken: 12, innen: 0.5, durchmesser: 20 }), "oese");
  gut(DEKO.sternPlanen({ zacken: 16, innen: 0.2, oese: false }));
});

await test("Stern: Fehler mit Feld, Eingabe unverändert", () => {
  abgelehnt(DEKO.sternPlanen({ zacken: 2 }), "zacken");
  abgelehnt(DEKO.sternPlanen({ zacken: 5.5 }), "zacken", /ganze Zahl/);
  abgelehnt(DEKO.sternPlanen({ zacken: 17 }), "zacken");
  abgelehnt(DEKO.sternPlanen({ innen: 0.95 }), "innen");
  abgelehnt(DEKO.sternPlanen({ durchmesser: 19 }), "durchmesser");
  abgelehnt(DEKO.sternPlanen({ fase: -0.1 }), "fase");
  abgelehnt(DEKO.sternPlanen({ staerke: 21 }), "staerke");
  const eingabe = Object.freeze({ fase: 5 });
  DEKO.sternPlanen(eingabe);
  assert.deepEqual(eingabe, { fase: 5 });
});

await test("Christbaumkugel: Volumen = Kugelzone ±45° + Kegel + Hals (geschlossen), Fuß bei 45°, Höhe fest", () => {
  for (const [d, hals] of [[70, 14], [30, 6], [150, 40], [44, 22]]) {
    const r = gut(DEKO.kugelPlanen({ durchmesser: d, hals, kappe: false })), R = d / 2, rh = hals / 2, hn = DEKO.halsHoehe(hals);
    nah(r.plan.schmuck.volumen, kugelSoll(R, rh, hn), 1e-9, 1e-12);
    nah(r.plan.volumen, r.plan.schmuck.volumen);
    nah(r.plan.schmuck.hoehe, (3 * R) / Math.SQRT2 - rh + hn, 1e-9);
    const fuss = r.plan.schmuck.profil.find((s) => s.a[1] === 0 && s.b[1] === 0 && s.b[0] > 0)!;
    nah(fuss.b[0], R / Math.SQRT2, 1e-12);
    assert.equal(r.plan.kappe, null);
    [-R, -R, 0].forEach((v, i) => nah(r.plan.huelle.min[i], v, 1e-12));
    [R, R, r.plan.schmuck.hoehe].forEach((v, i) => nah(r.plan.huelle.max[i], v, 1e-12));
  }
});

await test("Christbaumschmuck: alle Formen überall ≤ 45°, z steigt, Volumen = π∮r²dz, Höhe/Ø wie gewünscht oder geklemmt", () => {
  const z = DEKO.zufall(99);
  for (let i = 0; i < 240; i++) {
    const form = DEKO.KUGEL_FORMEN[i % 4], d = 30 + 120 * z(), hals = 6 + 34 * z(), s = 0.6 + 1.9 * z();
    const r = gut(DEKO.kugelPlanen({ form, durchmesser: d, hals, streckung: s, kappe: false }));
    const p = r.plan.schmuck, R = d / 2, rh = Math.min(hals, R) / 2;
    const aussen = p.profil.filter((q) => !(q.a[1] === q.b[1]) && !(q.a[0] === 0 && q.b[0] === 0));
    const st = DEKO.profilSteigung(aussen);
    assert.ok(st.steigt, `${form}: z steigt nicht`);
    assert.ok(st.max <= 1 + 1e-9, `${form}: ${st.max}`);
    nah(p.volumen, drehVolumenGenau(p.profil), 1e-6, 1e-9);
    nah(p.halsRadius, rh, 1e-12);
    nah(p.hoehe, p.halsAnsatz + DEKO.halsHoehe(Math.min(hals, R)), 1e-9);
    nah(DEKO.konturHuelle(p.profil).max[0], R, 1e-9);
    const [lo, hi] = DEKO.kugelBereich(form, R, rh);
    if (form === "kugel") nah(p.halsAnsatz, lo, 1e-9);
    else nah(p.halsAnsatz, Math.min(hi, Math.max(lo, s * d)), form === "tropfen" ? 0.15 : 1e-6);
    assert.equal(r.hinweise.some((h) => /Höhe\/Ø auf .* angehoben/.test(h)), form !== "kugel" && s * d < lo - 1e-9);
  }
  // Zwiebel bei 1: angehoben; Tropfen bei 1: wie gewünscht
  const zw = gut(DEKO.kugelPlanen({ form: "zwiebel" }));
  assert.ok(zw.plan.streckung > 1.3 && zw.hinweise.some((h) => /Höhe\/Ø auf 1,32 angehoben/.test(h)), JSON.stringify(zw.hinweise));
  nah(gut(DEKO.kugelPlanen({ form: "tropfen" })).plan.streckung, 1, 1e-9);
});

await test("Kappe: Bohrung = Hals + Spiel, tiefer als der Hals, Wand ≥ 1,6, Öhr ≥ 1,2 in der Lasche, Volumen = π∮r²dz + Lasche − Öhr", () => {
  for (const [hals, spiel] of [[14, 0.2], [6, 0], [40, 0.8], [9, 0.35]]) {
    const rh = hals / 2, hn = DEKO.halsHoehe(hals), k = DEKO.kappePlanen(rh, spiel, hn);
    nah(k.rb, rh + spiel, 1e-12);
    assert.ok(k.hb >= hn + 0.4 - 1e-12 && k.wand >= 1.6);
    assert.equal(DEKO.konturPruefen(k.profil), null);
    // 45°-Dach innen (Kegel von der Bohrung zur Spitze) – druckt mit der Öffnung nach unten
    assert.ok(k.profil.some((s) => Math.abs(Math.abs(s.b[1] - s.a[1]) - Math.abs(s.b[0] - s.a[0])) < 1e-9 && s.a[0] === 0 && s.b[0] === k.rb), "Innendach 45°");
    const laschePunkte = DEKO.konturPunkte(k.lasche, 0.5 * GRAD), oehr = DEKO.konturPunkte(k.oehr, 0.5 * GRAD);
    for (const q of oehr) {
      assert.ok(drinnen(q, laschePunkte), "Öhr in der Lasche");
      assert.ok(randAbstand(q, laschePunkte) >= 1.2 - 1e-4, `Öhr-Wand ${randAbstand(q, laschePunkte)}`); // Sehnen der Näherung liegen innen
    }
    assert.ok(-groesstes(laschePunkte, (q) => -q[1]) < k.zOben, "Lasche steckt im Stift");
    nah(DEKO.konturFlaeche(k.oehr), (0.75 * Math.PI + 1) * DEKO.OEHR_RADIUS ** 2, 1e-12);
    const soll = drehVolumen(DEKO.konturPunkte(k.profil)) + k.dicke * (vieleckFlaeche(fein(k.lasche)) - k.breite * 1) - k.dicke * vieleckFlaeche(fein(k.oehr));
    nah(k.volumen, soll, 1e-6, 1e-7);
  }
});

await test("Christbaumschmuck: Teile nebeneinander und zusammen mittig, Hals geklemmt, Fragen, Fehler mit Feld", () => {
  const r = gut(DEKO.kugelPlanen({}));
  const s = r.plan.schmuck, k = r.plan.kappe!;
  const xs = s.anordnung[12], xk = k.anordnung[12];
  assert.ok(xk - k.huelle.max[0] > xs + s.huelle.max[0] + 5.9, "Abstand ≥ 6 mm");
  nah(r.plan.huelle.min[0], -r.plan.huelle.max[0], 1e-9);
  nah(r.plan.huelle.max[0], xk + k.huelle.max[0], 1e-9);
  nah(r.plan.huelle.max[2], Math.max(s.hoehe, k.huelle.max[2]), 1e-12);
  nah(r.plan.volumen, s.volumen + k.volumen, 1e-9);
  assert.ok(r.info.some((i) => i.name === "Kappe" && /Öhr Ø 3,5 quer/.test(i.wert)));
  const eng = gut(DEKO.kugelPlanen({ durchmesser: 30, hals: 40 }));
  nah(eng.plan.schmuck.halsRadius, 7.5, 1e-12);
  assert.ok(eng.hinweise.some((h) => /Hals auf 15 mm begrenzt/.test(h)));
  assert.deepEqual(DEKO.kugelFragen({}).verstecken, ["streckung"]);
  assert.deepEqual(DEKO.kugelFragen({ form: "tropfen", kappe: false }).verstecken, ["spiel"]);
  const f = DEKO.kugelFragen({ form: "zwiebel", durchmesser: 70, hals: 14 }).felder!;
  assert.equal(f.hals.max, 35);
  assert.equal(DEKO.kugelFragen({ durchmesser: 120 }).felder!.hals.max, 40, "nie über der Grenze des Felds");
  assert.ok(f.streckung.min! >= 1.32 && f.streckung.min! <= 1.33 && f.streckung.max === 2.5, JSON.stringify(f.streckung));
  abgelehnt(DEKO.kugelPlanen({ form: "würfel" }), "form");
  abgelehnt(DEKO.kugelPlanen({ durchmesser: 151 }), "durchmesser");
  abgelehnt(DEKO.kugelPlanen({ streckung: 0.5 }), "streckung");
  abgelehnt(DEKO.kugelPlanen({ hals: 5 }), "hals");
  abgelehnt(DEKO.kugelPlanen({ spiel: 0.9 }), "spiel");
  abgelehnt(DEKO.kugelPlanen({ kappe: "ja" }), "kappe");
});

await test("Skript-Hilfen: 2–4 Beispiele je Art mit „fertig“, vollständige Sollwerte = Plan", () => {
  for (const s of [DEKO.FLOCKE_SKRIPT, DEKO.STERN_SKRIPT, DEKO.KUGEL_SKRIPT]) {
    assert.ok(s.beispiele.length >= 2 && s.beispiele.length <= 4 && s.ablauf.length >= 1 && s.hinweise.length >= 2);
    for (const b of s.beispiele) {
      assert.equal(b.antworten.at(-1), "fertig");
      assert.ok(b.erwartet?.neu && b.erwartet.volumen && b.erwartet.min && b.erwartet.max, b.ergebnis);
    }
  }
  // Sollwerte unabhängig: Flocke ohne Äste (Formel), Kugel (Formel)
  const f0 = DEKO.FLOCKE_SKRIPT.beispiele[0].erwartet!;
  nah(f0.volumen!, 2.4 * flockeSollFlaeche(30, 3, gut(DEKO.flockePlanen({ durchmesser: 60, aeste: 0, oese: false })).plan.hexR, null), 1e-9);
  nah(DEKO.KUGEL_SKRIPT.beispiele[0].erwartet!.volumen!, kugelSoll(35, 7, DEKO.halsHoehe(14)), 1e-9);
  assert.equal(DEKO.KUGEL_SKRIPT.beispiele[0].erwartet!.neu, 1);
  assert.ok(DEKO.KUGEL_SKRIPT.beispiele.slice(1).every((b) => b.erwartet!.neu === 2));
  assert.deepEqual(DEKO.STERN_SKRIPT.beispiele[0].erwartet!.max![2], 3);
});

await test("Pläne schnell: schlechtester von 900 Plänen (300 je Art) unter 250 ms", () => {
  const z = DEKO.zufall(31337);
  const zeiten: Record<string, number> = { flocke: 0, stern: 0, kugel: 0 };
  for (let i = 0; i < 300; i++) {
    const messen = (art: string, f: () => unknown) => {
      const t0 = performance.now();
      f();
      zeiten[art] = Math.max(zeiten[art], performance.now() - t0);
    };
    messen("flocke", () => DEKO.flockePlanen({ durchmesser: 30 + 220 * z(), stab: 1.2 + 8.8 * z(), aeste: Math.floor(6 * z()), seed: 1 + Math.floor(9999 * z()) }));
    messen("stern", () => {
      const w = { zacken: 3 + Math.floor(14 * z()), durchmesser: 20 + 280 * z(), innen: 0.2 + 0.7 * z(), staerke: 1.2 + 18.8 * z(), fase: 5 * z() };
      DEKO.sternPlanen(w);
      DEKO.sternFragen(w);
    });
    messen("kugel", () => DEKO.kugelPlanen({ form: DEKO.KUGEL_FORMEN[i % 4], durchmesser: 30 + 120 * z(), streckung: 0.6 + 1.9 * z(), hals: 6 + 34 * z() }));
  }
  console.log(`  Plan + Fragen höchstens: Flocke ${zeiten.flocke.toFixed(1)} ms, Stern ${zeiten.stern.toFixed(1)} ms, Christbaumschmuck ${zeiten.kugel.toFixed(1)} ms (${process.arch})`);
  for (const [art, ms] of Object.entries(zeiten)) assert.ok(ms < 250, `${art} ${ms} ms`);
});

// ── 1b. rein, Stufe 2: Licht und Pflanzen ──────────────────────────────────────────────────────────────────────

type V3 = [number, number, number];
const minus3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const skalar3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function punktStrecke3(p: V3, a: V3, b: V3) {
  const ab = minus3(b, a), l2 = skalar3(ab, ab), t = l2 > 0 ? Math.max(0, Math.min(1, skalar3(minus3(p, a), ab) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * ab[0], p[1] - a[1] - t * ab[1], p[2] - a[2] - t * ab[2]);
}
// Abstand zweier geschlossener Linienzüge: jeder Punkt des einen zu jeder Strecke des anderen (beide Richtungen)
function zugAbstand(A: V3[], B: V3[]) {
  let d = Infinity;
  for (const [X, Y] of [[A, B], [B, A]])
    for (const p of X) for (let j = 0; j < Y.length; j++) d = Math.min(d, punktStrecke3(p, Y[j], Y[(j + 1) % Y.length]));
  return d;
}
// Abdruck eines radialen Prismas (Profil (u, z) in der Tangentialebene bei Winkel phi) auf der Fläche r = R(z), fein
function abdruckFein(profil: P2[], phi: number, R: (z: number) => number, teile = 10): V3[] {
  const aus: V3[] = [];
  profil.forEach(([u0, z0], i) => {
    const [u1, z1] = profil[(i + 1) % profil.length];
    for (let j = 0; j < teile; j++) {
      const u = u0 + ((u1 - u0) * j) / teile, z = z0 + ((z1 - z0) * j) / teile, r = R(z), w = phi + Math.asin(u / r);
      aus.push([r * Math.cos(w), r * Math.sin(w), z]);
    }
  });
  return aus;
}
// Kleinster Steg zwischen allen Löchern eines runden Musters (Paare mit nahen Mitten), auf der Innenfläche abgetastet
function stegRund(m: Muster, Ri: (z: number) => number) {
  const loecher = m.gruppen.flatMap((g) => g.kopien.map(([phi]) => abdruckFein(g.profil, phi, Ri)));
  const mitte = loecher.map((l) => l.reduce((s, p) => [s[0] + p[0] / l.length, s[1] + p[1] / l.length, s[2] + p[2] / l.length] as V3, [0, 0, 0] as V3));
  const weit = loecher.map((l, i) => Math.max(...l.map((p) => Math.hypot(...minus3(p, mitte[i])))));
  let d = Infinity, paare = 0;
  for (let i = 0; i < loecher.length; i++)
    for (let j = i + 1; j < loecher.length; j++) {
      if (Math.hypot(...minus3(mitte[i], mitte[j])) > weit[i] + weit[j] + 1.5 * d + 1) continue;
      paare++;
      d = Math.min(d, zugAbstand(loecher[i], loecher[j]));
    }
  return { d, paare };
}
// Loch in der Zylinderwand geschlossen: ∮ G dz mit G(u) = S(u, Ra) − S(u, Ri) und ∫ S du als Stammfunktion
function lochZylinder(profil: P2[], Ra: number, Ri: number) {
  const S = (u: number, R: number) => (u * Math.sqrt(R * R - u * u) + R * R * Math.asin(u / R)) / 2;
  const SS = (u: number, R: number) => -((R * R - u * u) ** 1.5) / 6 + ((R * R) / 2) * (u * Math.asin(u / R) + Math.sqrt(R * R - u * u));
  let v = 0;
  profil.forEach(([u0, z0], i) => {
    const [u1, z1] = profil[(i + 1) % profil.length];
    if (Math.abs(u1 - u0) < 1e-12) v += (S(u0, Ra) - S(u0, Ri)) * (z1 - z0);
    else v += ((z1 - z0) / (u1 - u0)) * (SS(u1, Ra) - SS(u0, Ra) - (SS(u1, Ri) - SS(u0, Ri)));
  });
  return v;
}
// Loch in beliebiger Drehwand: ∫∫ (√(Ra² − u²) − √(Ri² − u²)) über das Profil – Fächer-Dreiecke, je 6 × 6 Teildreiecke mit
// der 7-Punkt-Regel (Grad 5)
const DUNAVANT: [number, number, number, number][] = [[1 / 3, 1 / 3, 1 / 3, 0.225], ...[[0.0597158717, 0.4701420641], [0.7974269853, 0.1012865073]].flatMap(([a, b], k) => [[a, b, b], [b, a, b], [b, b, a]].map((q) => [...q, k ? 0.1259391805 : 0.1323941527] as [number, number, number, number]))];
function lochQuadratur(profil: P2[], Ra: (z: number) => number, Ri: (z: number) => number) {
  const f = (u: number, z: number) => Math.sqrt(Ra(z) ** 2 - u * u) - Math.sqrt(Ri(z) ** 2 - u * u);
  let v = 0;
  const m = 6;
  for (let i = 1; i + 1 < profil.length; i++) {
    const A = profil[0], B = profil[i], C = profil[i + 1];
    const punkt = (s: number, t: number): P2 => [A[0] + s * (B[0] - A[0]) + t * (C[0] - A[0]), A[1] + s * (B[1] - A[1]) + t * (C[1] - A[1])];
    const flaeche = vieleckFlaeche([A, B, C]) / (m * m);
    for (let a = 0; a < m; a++)
      for (let b = 0; a + b < m; b++)
        for (const tri of a + b < m - 1 ? [[[a, b], [a + 1, b], [a, b + 1]], [[a + 1, b], [a + 1, b + 1], [a, b + 1]]] : [[[a, b], [a + 1, b], [a, b + 1]]]) {
          const ecke = tri.map(([x, y]) => punkt(x / m, y / m));
          for (const [l1, l2, l3, w] of DUNAVANT) v += w * flaeche * f(l1 * ecke[0][0] + l2 * ecke[1][0] + l3 * ecke[2][0], l1 * ecke[0][1] + l2 * ecke[1][1] + l3 * ecke[2][1]);
        }
  }
  return v;
}
const kegelstumpf = (r1: number, r2: number, h: number) => (Math.PI * h * (r1 * r1 + r1 * r2 + r2 * r2)) / 3;
const breiteMin = (p: P2[]) => {
  let b = Infinity;
  p.forEach((a, i) => {
    const q = p[(i + 1) % p.length], l = abstand(a, q);
    if (l < 1e-12) return;
    const n: P2 = [-(q[1] - a[1]) / l, (q[0] - a[0]) / l];
    b = Math.min(b, Math.max(...p.map((x) => n[0] * (x[0] - a[0]) + n[1] * (x[1] - a[1]))));
  });
  return b;
};
const spanne = (p: P2[], i: number) => Math.max(...p.map((q) => q[i])) - Math.min(...p.map((q) => q[i]));
// Deckenkanten eines Lochprofils (gegen den Uhrzeigersinn: nach links laufend, darüber Material), die flacher als 45°
// steigen – sie hingen ohne Stütze in der Luft (die Prismen laufen waagrecht, ihre Seitenflächen neigen sich wie die Kante)
const flacheDecken = (p: P2[]) => p.filter((a, i) => {
  const b = p[(i + 1) % p.length];
  return b[0] < a[0] - 1e-9 && Math.abs(b[1] - a[1]) < (a[0] - b[0]) * (1 - 1e-6);
}).length;
const kuerzesteKante = (p: P2[]) => Math.min(...p.map((a, i) => abstand(a, p[(i + 1) % p.length])));
// Kleinster Knick an einer Ecke (Grad): fast gerade Ecken legen zwei Prismenflächen fast in eine Ebene – ihr Schnitt mit
// der Wand ergab einen ungültigen Körper (Voronoi-Dach, Zufallsprobe)
const kleinsterKnick = (p: P2[]) =>
  Math.min(...p.map((b, i) => {
    const a = p[(i + p.length - 1) % p.length], c = p[(i + 1) % p.length], e = minus(b, a), f = minus(c, b);
    return Math.abs(Math.atan2(e[0] * f[1] - e[1] * f[0], e[0] * f[0] + e[1] * f[1])) / GRAD;
  }));
const wandRi = (w: Wand) => (z: number) => DEKO.radiusAuf(w.innen, z);
const wandRa = (w: Wand) => (z: number) => DEKO.radiusAuf(w.aussen, z);

await test("Rechnen: Gauß-Legendre exakt bis Grad 19, Versatz nach innen (Quadrat, Sechseck, zu weit), Strecken und Linienzüge im Raum", () => {
  nah(DEKO.integral((x) => x ** 19, 0, 1), 1 / 20, 1e-15);
  nah(DEKO.integral(Math.sin, 0, Math.PI, 4), 2, 1e-13);
  const quadrat: P2[] = [[0, 0], [4, 0], [4, 4], [0, 4]];
  const q = DEKO.einwaerts(quadrat, 1);
  nah(DEKO.vieleckInhalt(q), 4, 1e-12);
  deckungsgleich(q, [[1, 1], [3, 1], [3, 3], [1, 3]], 1e-12);
  assert.deepEqual(DEKO.einwaerts(quadrat, 2.1), []);
  const sechs = Array.from({ length: 6 }, (_, i): P2 => [5 * Math.cos((i * Math.PI) / 3), 5 * Math.sin((i * Math.PI) / 3)]);
  const ri = 5 * (Math.sqrt(3) / 2) - 0.7;
  nah(DEKO.vieleckInhalt(DEKO.einwaerts(sechs, 0.7)), 2 * Math.sqrt(3) * ri * ri, 1e-11);
  nah(DEKO.strecken3([0, 0, 0], [1, 0, 0], [0.5, -1, 2], [0.5, 1, 2]), 2, 1e-15); // windschief, Lot in den Mitten
  nah(DEKO.strecken3([0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 0]), Math.SQRT2, 1e-15); // parallel, Endpunkte
  nah(DEKO.strecken3([0, 0, 0], [2, 2, 0], [0, 2, 0], [2, 0, 0]), 0, 1e-15); // schneiden sich
  const sq = (z: number): Vec3[] => [[0, 0, z], [1, 0, z], [1, 1, z], [0, 1, z]];
  nah(DEKO.zuegeAbstand(sq(0), sq(3)), 3, 1e-15);
});

await test("Drehwand: Innenkante senkrecht im Abstand w (Kegel, Glocke rein und mit 45°-Strecke), Glocke unten senkrecht, nie über 45°, Profil gültig, Pappus = π∮r²dz", () => {
  for (const [form, rn, rw, H, w] of [["zylinder", 50, 50, 80, 1.6], ["kegel", 60, 90, 160, 1.6], ["kegel", 10, 210, 200, 5], ["glocke", 60, 90, 160, 1.6], ["glocke", 45, 70, 110, 0.8], ["glocke", 40, 120, 100, 3], ["glocke", 30, 30 + DEKO.GLOCKE_MAX * 100, 100, 2]] as [string, number, number, number, number][]) {
    const W = DEKO.drehWand(form, rn, rw, H, w);
    const Ra = wandRa(W), Ri = wandRi(W);
    nah(Ra(0), rn, 1e-12);
    nah(Ra(H), rw, 1e-9);
    // Innenkante fein: jeder Punkt der Außenkante (abseits der Enden) hat zu ihr den Abstand w
    const innenPunkte = Array.from({ length: 20001 }, (_, i): P2 => [Ri((H * i) / 20000), (H * i) / 20000]);
    for (let i = 1; i < 20; i++) {
      const z = 0.15 * H + (0.7 * H * i) / 20, p: P2 = [Ra(z), z];
      let d = Infinity;
      for (let j = 0; j + 1 < innenPunkte.length; j++) d = Math.min(d, punktStrecke(p, innenPunkte[j], innenPunkte[j + 1]));
      nah(d, w, 2e-6);
    }
    // höchstens 45° (außen und innen), z steigt
    for (const R of [Ra, Ri]) for (let i = 0; i < 400; i++) assert.ok(Math.abs(R(((i + 1) * H) / 400) - R((i * H) / 400)) <= H / 400 + 1e-9, `${form} steiler als 45°`);
    if (form === "glocke") {
      assert.ok(Ra(0.01) - rn < 1e-5, "Glocke unten senkrecht");
      for (let i = 1; i < W.aussen.length; i++) nah(DEKO.knick(W.aussen[i - 1], W.aussen[i]), 0, 1e-9); // Bogen → Strecke tangential
      if (W.aussen.length === 2) nah((W.aussen[1].b[0] - W.aussen[1].a[0]) / (W.aussen[1].b[1] - W.aussen[1].a[1]), 1, 1e-12);
      assert.ok(W.rho! >= H / 4 - 1e-9);
    }
    const profil = DEKO.wandProfil(W, form === "kegel" && rn > 30 ? { ri: 15, dicke: 3.2 } : null);
    assert.equal(DEKO.konturPruefen(profil), null);
    nah(2 * Math.PI * DEKO.konturMoment(profil), drehVolumenGenau(profil), 1e-6, 1e-9);
  }
});

await test("Kacheln pflastern die Ebene (Fläche = 2a·dy, Nachbarn teilen Kanten); Dach überall 45°, Waben gleichseitig", () => {
  for (const art of ["waben", "rauten", "schlitze"]) {
    const k = DEKO.kachel(art, 1.7);
    nah(DEKO.vieleckInhalt(k.punkte), 2 * 1.7 * k.dy, 1e-12);
    // der Nachbar oben rechts (a, dy) und der rechts (2a, 0) teilen je eine Kante mit der Kachel
    for (const [dx, dy] of [[1.7, k.dy], [3.4, 0]]) {
      const n = k.punkte.map(([x, y]): P2 => [x + dx, y + dy]);
      assert.ok(k.punkte.filter((p) => n.some((q) => abstand(p, q) < 1e-12)).length >= (art === "rauten" && dy === 0 ? 1 : 2), `${art}: Nachbar ${dx}`);
    }
    const oben = k.punkte.reduce((m, p) => (p[1] > m[1] ? p : m)), i = k.punkte.indexOf(oben), nb = k.punkte[(i + 1) % k.punkte.length];
    nah(Math.abs((oben[1] - nb[1]) / (oben[0] - nb[0])), 1, 1e-12); // früher Waben 30° (60° Überhang)
    if (art === "waben") k.punkte.forEach((p, j) => nah(abstand(p, k.punkte[(j + 1) % 6]), 1.7 * Math.SQRT2, 1e-12)); // alle Kanten a·√2
  }
});

// Lochmuster einiger Schirme und Windlichter: Steg, Band, Größe, Spitzen, Anzahl, Volumen (unabhängig nachgerechnet)
const MUSTER_PROBEN: Werte[] = [
  { form: "zylinder", unten: 110, hoehe: 100, muster: "waben", zelle: 20 },
  { form: "zylinder", unten: 90, hoehe: 90, muster: "rauten", zelle: 16, steg: 3 },
  { form: "kegel", unten: 140, oben: 80, hoehe: 110, muster: "waben", zelle: 22 },
  { form: "kegel", unten: 160, oben: 60, hoehe: 120, muster: "rauten", zelle: 20, rand: 0 },
  { form: "kegel", unten: 120, oben: 70, hoehe: 100, muster: "schlitze", zelle: 15, steg: 2 },
  { form: "kegel", unten: 140, oben: 90, hoehe: 110, muster: "voronoi", zelle: 22, seed: 99 },
  { form: "glocke", unten: 150, oben: 90, hoehe: 120, muster: "waben", zelle: 24 },
  { form: "glocke", unten: 200, oben: 60, hoehe: 160, muster: "rauten", zelle: 30, aufnahme: "keine" },
  { form: "glocke", unten: 130, oben: 80, hoehe: 100, muster: "schlitze", zelle: 14 },
  { form: "glocke", unten: 140, oben: 90, hoehe: 110, muster: "voronoi", zelle: 20, seed: 7, steg: 3.5 },
];
await test(`Muster auf runder Wand (${MUSTER_PROBEN.length} Schirme): Steg ≥ Soll fein auf der Innenfläche, Löcher im Band und ≥ 2 mm, jede Decke ≥ 45°, Lochvolumen = Quadratur`, () => {
  let paareGesamt = 0;
  for (const w of MUSTER_PROBEN) {
    const r = gut(DEKO.schirmPlanen(w)), p = r.plan, m = p.muster!, Ri = wandRi(p.wand), Ra = wandRa(p.wand);
    const steg = Number(w.steg ?? 2.4);
    assert.ok(m && m.anzahl > 10 && m.anzahl <= DEKO.LOECHER_MAX, `${JSON.stringify(w)}: ${m?.anzahl}`);
    assert.equal(m.anzahl, m.gruppen.reduce((s, g) => s + g.kopien.length, 0));
    const { d, paare } = stegRund(m, Ri);
    paareGesamt += paare;
    assert.ok(d >= steg - 1e-6, `${JSON.stringify(w)}: Steg ${d} < ${steg}`);
    assert.ok(m.steg >= steg - 1e-9 && m.steg <= d + 0.05, `Plan-Steg ${m.steg}, fein ${d}`);
    let v = 0;
    for (const g of m.gruppen) {
      for (const [, z] of g.profil) assert.ok(z >= p.za - 1e-9 && z <= p.zb + 1e-9, "im Band");
      assert.ok(breiteMin(g.profil) >= DEKO.LOCH_MIN - 1e-9, "Loch ≥ 2 mm");
      assert.ok(DEKO.vieleckInhalt(g.profil) > 0, "gegen den Uhrzeigersinn");
      assert.equal(flacheDecken(g.profil), 0, `Decke flacher als 45° (${m.art})`);
      assert.ok(kuerzesteKante(g.profil) >= DEKO.LOCH_KANTE_MIN - 1e-9, `Splitterkante ${kuerzesteKante(g.profil)} (${m.art})`);
      // Prisma: beginnt innerhalb der Innenfläche, endet außerhalb der Außenfläche
      for (const [u, z] of g.profil) assert.ok(g.rho0 < Math.sqrt(Ri(z) ** 2 - u * u) - 0.5 && g.rho0 + g.laenge > Ra(z) + 0.5);
      v += (p.wand.form === "zylinder" ? lochZylinder(g.profil, Ra(0), Ri(0)) : lochQuadratur(g.profil, Ra, Ri)) * g.kopien.length;
    }
    nah(m.volumen, v, 1e-6, 1e-9);
  }
  console.log(`  ${paareGesamt} Lochpaare nachgemessen`);
});

await test("Muster: seed-fest (Voronoi), Gitter unabhängig vom Seed, Zellen wachsen mit dem Radius (Kegel), N je Reihe fest", () => {
  const a = gut(DEKO.schirmPlanen({ muster: "voronoi", seed: 5 })).plan, b = gut(DEKO.schirmPlanen({ muster: "voronoi", seed: 5 })).plan;
  assert.deepEqual(a, b);
  assert.notDeepEqual(gut(DEKO.schirmPlanen({ muster: "voronoi", seed: 6 })).plan.muster!.gruppen[0].profil, a.muster!.gruppen[0].profil);
  assert.deepEqual(gut(DEKO.schirmPlanen({ seed: 5 })).plan.muster, gut(DEKO.schirmPlanen({ seed: 77 })).plan.muster);
  const k = gut(DEKO.schirmPlanen({})).plan.muster!;
  assert.ok(k.gruppen.every((g) => g.kopien.length === k.n));
  const breite = k.gruppen.map((g) => spanne(g.profil, 0));
  for (let i = 1; i < breite.length; i++) assert.ok(breite[i] > breite[i - 1], "Löcher wachsen nach oben");
  // Voronoi-Zellen: Fläche = Rechteck (auch periodisch), jeder Punkt in seiner Zelle, Nachbarn beidseitig
  for (const periodisch of [false, true]) {
    const g = { x0: 0, x1: 2 * Math.PI, y0: 0.3, y1: 2.1, periodisch };
    const pk = DEKO.voronoiPunkte(60, g, 11), zellen = DEKO.voronoiZellen(pk, g);
    nah(zellen.reduce((s, c) => s + DEKO.vieleckInhalt(c.zelle), 0), 2 * Math.PI * 1.8, 1e-9);
    zellen.forEach((c, i) => {
      assert.ok(drinnen(pk[i], c.zelle));
      for (const j of c.nachbarn) assert.ok(zellen[j].nachbarn.includes(i), "Nachbarn beidseitig");
    });
    // Lloyd macht die Zellen gleichmäßiger
    const streuung = (s: number) => {
      const f = DEKO.voronoiZellen(DEKO.voronoiPunkte(60, g, 11, s), g).map((c) => DEKO.vieleckInhalt(c.zelle));
      const mittel = f.reduce((x, y) => x + y) / f.length;
      return Math.sqrt(f.reduce((x, y) => x + (y - mittel) ** 2, 0) / f.length) / mittel;
    };
    assert.ok(streuung(5) < 0.6 * streuung(0), `Lloyd ${streuung(0)} → ${streuung(5)}`);
  }
});
await test("Lampenschirm Vorgabe: Plan, Info, Hülle, Aufnahme (Ring, drei Speichen 6 mm, Fußring), Rand, Volumen = Pappus − Fenster − Löcher", () => {
  const r = gut(DEKO.schirmPlanen({})), p = r.plan;
  assert.deepEqual(r.info.map((i) => i.name), ["Maße", "Wand", "Muster", "Aufnahme", "Volumen"]);
  assert.deepEqual(r.hinweise, []);
  assert.ok(/Ring innen Ø 40,5 \(Vorgabe – Fassung nachmessen/.test(r.info[3].wert) && /cm³ · .* g PLA/.test(r.info[4].wert));
  assert.deepEqual(p.huelle, { min: [-90, -90, 0], max: [90, 90, 160] });
  nah(p.za, 10);
  nah(p.zb, 150);
  const f = p.fenster!, t = DEKO.ringDicke(1.6);
  nah(f.dicke, 3.2);
  nah(f.rRing, 40.5 / 2 + DEKO.SCHIRM_RING.breite, 1e-12);
  nah(f.rFenster, 60 - 1.6 * Math.hypot(1, 30 / 160) - DEKO.SCHIRM_RING.fussring, 1e-9);
  // Fenster zwischen den Speichen bei 90° und 210°: Kanten 3 mm neben den Achsen
  for (const s of f.kontur.filter((x) => x.art === "linie")) {
    const auf = [[0, 1], [Math.cos(210 * GRAD), Math.sin(210 * GRAD)]].map(([x, y]) => Math.abs(-y * s.a[0] + x * s.a[1]));
    nah(Math.min(...auf), 3, 1e-9);
  }
  // Sehnenfehler ~ Schritt²: Richardson über zwei Schrittweiten
  const fenster = (4 * vieleckFlaeche(DEKO.konturPunkte(f.kontur, 0.01 * GRAD)) - vieleckFlaeche(DEKO.konturPunkte(f.kontur, 0.02 * GRAD))) / 3;
  nah(DEKO.konturFlaeche(f.kontur), fenster, 1e-6, 1e-9);
  let loecher = 0;
  for (const g of p.muster!.gruppen) loecher += lochQuadratur(g.profil, wandRa(p.wand), wandRi(p.wand)) * g.kopien.length;
  nah(p.volumen, drehVolumenGenau(p.profil) - 3 * fenster * t - loecher, 1e-5, 1e-9);
  nah(p.volumenGlatt, drehVolumenGenau(p.profil) - 3 * fenster * t, 1e-5, 1e-9);
  assert.equal(p.vorschau, p.muster!.anzahl > DEKO.VORSCHAU_LOECHER ? "umriss" : "voll");
  assert.equal(gut(DEKO.schirmPlanen({ zelle: 40, hoehe: 60 })).plan.vorschau, "voll");
});

await test("Lampenschirm klemmt (45°, gleiche Ø, 400 Löcher, kleine Reihen), Drucklage je Ø, Aufnahme zu groß → Fehler am schmalen Ø, Fehler mit Feld", () => {
  const k = gut(DEKO.schirmPlanen({ unten: 400, oben: 60, hoehe: 100, aufnahme: "keine" }));
  nah(k.plan.wand.rw, 130);
  assert.ok(k.hinweise.includes("Ø unten auf 260 mm begrenzt (Wand höchstens 45°)"), JSON.stringify(k.hinweise));
  const g = gut(DEKO.schirmPlanen({ form: "glocke", unten: 300, oben: 100, hoehe: 100 }));
  assert.ok(g.plan.wand.rw - 50 <= DEKO.GLOCKE_MAX * 100 + 1e-9 && g.hinweise.some((h) => /Glocke höchstens 45°/.test(h)));
  const z = gut(DEKO.schirmPlanen({ form: "glocke", unten: 120, oben: 120 }));
  assert.equal(z.plan.wand.form, "zylinder");
  assert.ok(z.hinweise.includes("Glocke mit gleichen Ø: als Zylinder"));
  // oben weiter als unten: das schmale Ende ist „unten“ und liegt auf dem Bett
  const u = gut(DEKO.schirmPlanen({ unten: 100, oben: 300, hoehe: 200 }));
  nah(u.plan.wand.rn, 50);
  assert.ok(/Drucklage: Ø 100 \(unten\) unten/.test(u.info[0].wert), u.info[0].wert);
  abgelehnt(DEKO.schirmPlanen({ unten: 45, oben: 200, hoehe: 200 }), "unten", /Aufnahme E27/);
  const viel = gut(DEKO.schirmPlanen({ form: "zylinder", unten: 400, hoehe: 400, zelle: 8, muster: "rauten" }));
  assert.ok(viel.plan.muster!.anzahl <= DEKO.LOECHER_MAX && viel.plan.muster!.zelle > 8);
  assert.ok(viel.hinweise.some((h) => /Zelle auf .* mm vergrößert \(höchstens 400 Durchbrüche\)/.test(h)), JSON.stringify(viel.hinweise));
  const spitz = gut(DEKO.schirmPlanen({ unten: 400, oben: 20, hoehe: 400, aufnahme: "keine", muster: "rauten", zelle: 30 }));
  assert.ok(spitz.hinweise.some((h) => /Muster erst ab .* mm Höhe/.test(h)), JSON.stringify(spitz.hinweise));
  assert.ok(spitz.plan.muster!.gruppen[0].profil.every((q) => q[1] > spitz.plan.za + 1));
  const eng = gut(DEKO.schirmPlanen({ oben: 60, aufnahme: "e27" }));
  assert.equal(eng.plan.fenster, null);
  assert.ok(eng.hinweise.includes("Aufnahme als volle Scheibe – für Speichen zu eng"));
  abgelehnt(DEKO.schirmPlanen({ oben: 40, aufnahme: "e27" }), "oben", /Aufnahme E27 .* passt nicht ins schmale Ende/);
  abgelehnt(DEKO.schirmPlanen({ form: "zylinder", unten: 45, aufnahme: "e27" }), "unten");
  gut(DEKO.schirmPlanen({ form: "zylinder", unten: 45, aufnahme: "e14" }));
  const ohne = gut(DEKO.schirmPlanen({ muster: "ohne", aufnahme: "keine", form: "zylinder", unten: 100, hoehe: 80 }));
  nah(ohne.plan.volumen, Math.PI * (50 ** 2 - 48.4 ** 2) * 80, 1e-9, 1e-12);
  const kurz = gut(DEKO.schirmPlanen({ hoehe: 30, rand: 14 }));
  assert.equal(kurz.plan.muster, null);
  assert.ok(kurz.hinweise.some((h) => /Muster entfällt/.test(h)));
  for (const [feld, wert] of [["form", "würfel"], ["unten", 39], ["oben", 401], ["hoehe", 29], ["wand", 0.7], ["muster", "punkte"], ["zelle", 61], ["steg", 1.1], ["rand", -1], ["aufnahme", "e40"], ["seed", 0], ["seed", 1.5]] as [string, unknown][])
    abgelehnt(DEKO.schirmPlanen({ [feld]: wert } as Werte), feld);
  const eingabe = Object.freeze({ unten: 400, oben: 40, hoehe: 100 });
  DEKO.schirmPlanen(eingabe);
  assert.deepEqual(eingabe, { unten: 400, oben: 40, hoehe: 100 });
});

await test("Windlicht: Volumen rund und eckig geschlossen, Ring, Löcher je Seite eben mit Steg zur Ecke, Teelicht passt nicht → Fehler an durchmesser, Seiten 1–2 → 3", () => {
  const T = DEKO.TEELICHT, ri = T.d / 2 + T.luft, ra = ri + T.wand, ring = Math.PI * (ra * ra - ri * ri) * T.hoehe;
  const rund = gut(DEKO.windlichtPlanen({ muster: "ohne" })).plan;
  nah(rund.volumen, Math.PI * (40 ** 2 * 100 - 38.4 ** 2 * 98) + ring, 1e-9, 1e-12);
  assert.deepEqual(rund.huelle, { min: [-40, -40, 0], max: [40, 40, 100] });
  for (const n of [3, 5, 6, 12]) {
    const R = 60, w = 2, ao = R * Math.cos(Math.PI / n), ai = ao - w;
    const p = gut(DEKO.windlichtPlanen({ durchmesser: 2 * R, seiten: n, wand: w, muster: "ohne", teelicht: n > 3 })).plan;
    const A = (a: number) => n * Math.tan(Math.PI / n) * a * a;
    nah(p.volumen, A(ao) * 100 - A(ai) * 98 + (n > 3 ? ring : 0), 1e-9, 1e-12);
    // Muster je Seite: Löcher ≥ Steg von der inneren Ecke, eben ≥ Steg voneinander, Fläche × Wand
    for (const muster of ["waben", "rauten", "schlitze", "voronoi"]) {
      const q = gut(DEKO.windlichtPlanen({ durchmesser: 2 * R, seiten: n, wand: w, muster, zelle: 14, teelicht: false })).plan, m = q.muster!;
      const si = 2 * ai * Math.tan(Math.PI / n), loecher = m.gruppen.flatMap((g) => [...new Set(g.kopien.map(([, du]) => du))].map((du) => g.profil.map(([u, z]): P2 => [u + du, z])));
      for (const l of loecher) for (const [u, z] of l) assert.ok(Math.abs(u) <= si / 2 - 2.4 + 1e-9 && z >= q.za - 1e-9 && z <= q.zb + 1e-9, `${n}-Eck ${muster}: Loch außerhalb`);
      for (let i = 0; i < loecher.length; i++) for (let j = i + 1; j < loecher.length; j++) assert.ok(DEKO.vieleckAbstand(loecher[i], loecher[j]) >= 2.4 - 1e-9);
      nah(m.volumen, loecher.reduce((s, l) => s + vieleckFlaeche(l), 0) * w * n, 1e-9, 1e-12);
      assert.equal(m.anzahl, loecher.length * n);
      for (const g of m.gruppen) for (const [phi] of g.kopien) assert.ok(Array.from({ length: n }, (_, i) => DEKO.seitenWinkel(n, i)).some((x) => Math.abs(x - phi) < 1e-12));
    }
  }
  abgelehnt(DEKO.windlichtPlanen({ seiten: 3, durchmesser: 60 }), "durchmesser", /Teelicht Ø 38,5 braucht innen Ø 39,5/);
  gut(DEKO.windlichtPlanen({ seiten: 3, durchmesser: 60, teelicht: false }));
  const ohneRing = gut(DEKO.windlichtPlanen({ durchmesser: 50, wand: 3 }));
  assert.equal(ohneRing.plan.ring, null);
  assert.ok(ohneRing.hinweise.includes("Zentrierring entfällt: das Teelicht sitzt in der Wand"));
  for (const seiten of [1, 2]) {
    const d = gut(DEKO.windlichtPlanen({ seiten, durchmesser: 120 }));
    assert.equal(d.plan.seiten, 3);
    assert.ok(d.hinweise.includes("Seiten: unter 3 geht nicht – 3 Seiten"));
  }
  for (const [feld, wert] of [["durchmesser", 49], ["hoehe", 251], ["seiten", 13], ["seiten", 2.5], ["wand", 5.1], ["boden", 0.9], ["teelicht", "an"], ["muster", "x"]] as [string, unknown][]) abgelehnt(DEKO.windlichtPlanen({ [feld]: wert } as Werte), feld);
});

await test("Übertopf: Volumen rund (Kegelstümpfe) und eckig (Pyramidenstümpfe), Kerben, Rippen, Ablauf unabhängig; Klemmen; Untersetzer daneben, zusammen mittig", () => {
  const p = gut(DEKO.topfPlanen({})).plan;
  const t = Math.tan(6 * GRAD), wh = 2 / Math.cos(6 * GRAD), it = 62, ib = it - (110 - 2.4) * t;
  nah(p.it, it, 1e-12);
  nah(p.ib, ib, 1e-12);
  nah(p.ob, ib - 2.4 * t + wh, 1e-12);
  nah(p.volumen, kegelstumpf(p.ob, p.ot, 110) - kegelstumpf(ib, it, 110 - 2.4), 1e-9, 1e-12);
  assert.deepEqual(p.huelle, { min: [-p.ot, -p.ot, 0], max: [p.ot, p.ot, 110] });
  // eckig: Pyramidenstümpfe über dem Inkreis
  for (const n of [5, 6, 12]) {
    const q = gut(DEKO.topfPlanen({ form: "vieleck", seiten: n })).plan, A = (a: number) => n * Math.tan(Math.PI / n) * a * a;
    const stumpf = (a1: number, a2: number, h: number) => (h / 3) * (A(a1) + A(a2) + Math.sqrt(A(a1) * A(a2)));
    nah(q.volumen, stumpf(q.ob, q.ot, 110) - stumpf(q.ib, q.it, 110 - q.b), 1e-9, 1e-12);
  }
  // Füße rund: Kerben = Anteil der Lücken × Pappus des Fasen-Dreiecks
  const f = gut(DEKO.topfPlanen({ fuesse: 3 })).plan, fu = f.fuss!;
  const dreieck: P2[] = [[f.ob - fu.h, 0], [f.ob, 0], [f.ob + fu.zc * f.t, fu.zc]];
  const moment = (q: P2[]) => vieleckFlaeche(q) * ((q[0][0] + q[1][0] + q[2][0]) / 3);
  nah(f.volumen, kegelstumpf(f.ob, f.ot, 110) - kegelstumpf(f.ib, f.it, 110 - f.b) - (1 - (3 * fu.be) / Math.PI) * 2 * Math.PI * moment(dreieck), 1e-9, 1e-12);
  assert.ok((f.ob - fu.h + f.b - (f.ob + f.b * f.t - f.wh)) / Math.SQRT2 >= 0.8 - 1e-9, "Wand zwischen Fase und Bodenkante senkrecht ≥ 0,8");
  // Füße eckig: Keil-Anteile des Einheits-n-Ecks summieren sich zum ganzen n-Eck
  for (const n of [5, 7, 12]) {
    const voll = Array.from({ length: 8 }, (_, i) => DEKO.keilAnteil(n, (i * Math.PI) / 4 + 0.1, Math.PI / 8)).reduce((a, b) => a + b);
    nah(voll, DEKO.vieleckFlaecheN(n, 1), 1e-12);
  }
  // Rippen: Kreis außerhalb der Außenfläche, je Höhe über eine eigene Sehnen-Integration
  const r = gut(DEKO.topfPlanen({ riffel: 20, konus: 4 })).plan, rp = r.rippe!;
  const aussen = (R: number, rr: number) => {
    let s = 0;
    const m = 4000;
    for (let i = 0; i < m; i++) {
      const y = -rr + ((i + 0.5) * 2 * rr) / m, h = Math.sqrt(rr * rr - y * y), x0 = Math.max(Math.sqrt(R * R - y * y), R - h);
      s += Math.max(0, R + h - x0) * ((2 * rr) / m);
    }
    return s;
  };
  let vr = 0;
  for (let i = 0; i < 200; i++) vr += aussen(r.ob + ((i + 0.5) * r.H * r.t) / 200, rp.r) * (r.H / 200);
  nah(r.volumen - (kegelstumpf(r.ob, r.ot, 110) - kegelstumpf(r.ib, r.it, 110 - r.b)), rp.anzahl * vr, 1e-3, 2e-5);
  nah(DEKO.linse(10, 2, 10) + aussen(10, 2), Math.PI * 4, 1e-4, 1e-5);
  // Ablauf: Löcher im Boden, weg von der Fase der Füße; Volumen π r² Boden je Loch
  const a = gut(DEKO.topfPlanen({ ablauf: true, fuesse: 4 })).plan, d = a.ablauf!.d;
  assert.ok(a.ablauf!.loecher.length > 1);
  for (const c of a.ablauf!.loecher) assert.ok(betrag(c) + d / 2 <= Math.min(a.ib - 3, a.ob - a.fuss!.h - 2) + 1e-9);
  const ohneAblauf = gut(DEKO.topfPlanen({ fuesse: 4 })).plan;
  nah(ohneAblauf.volumen - a.volumen, a.ablauf!.loecher.length * Math.PI * (d / 2) ** 2 * a.b, 1e-9, 1e-12);
  // Klemmen mit Hinweis
  const k = gut(DEKO.topfPlanen({ konus: 20, hoehe: 300, innen: 40 }));
  assert.ok(k.hinweise.some((h) => /Konus auf .*° begrenzt/.test(h)) && k.plan.ib >= Math.max(10, 0.35 * 22) - 1e-9);
  for (const fuesse of [1, 2]) assert.equal(gut(DEKO.topfPlanen({ fuesse })).plan.fuss!.anzahl, 3);
  assert.ok(gut(DEKO.topfPlanen({ fuesse: 1 })).hinweise.includes("Füße: unter 3 steht er nicht – 3 Füße"));
  const dick = gut(DEKO.topfPlanen({ fuesse: 4, boden: 1.2, wand: 1.2 }));
  assert.ok(dick.plan.b > 1.2 && dick.hinweise.some((h) => /Boden für die Füße auf .* mm verstärkt/.test(h)));
  const viele = gut(DEKO.topfPlanen({ innen: 40, riffel: 60 }));
  assert.ok(viele.plan.rippe!.anzahl < 60 && viele.hinweise.some((h) => /Riffel auf \d+ begrenzt/.test(h)));
  assert.ok(gut(DEKO.topfPlanen({ form: "vieleck", riffel: 10 })).hinweise.includes("Riffel nur beim runden Übertopf"));
  // Untersetzer: innen 3 mm Luft um den Fuß, Teile 10 mm auseinander und zusammen mittig
  for (const w of [{ untersetzer: true }, { untersetzer: true, form: "vieleck", seiten: 7 }, { untersetzer: true, riffel: 13 }] as Werte[]) {
    const u = gut(DEKO.topfPlanen(w)).plan, us = u.untersetzer!;
    nah(us.fi, u.ob + (u.rippe ? u.rippe.r : 0) + DEKO.UNTERSETZER.luft, 1e-12);
    nah(us.anordnung[12] + us.huelle.min[0] - (u.anordnungTopf[12] + u.huelleTopf.max[0]), 10, 1e-9);
    nah(u.huelle.min[0], -u.huelle.max[0], 1e-9);
    nah(u.huelle.min[0], u.anordnungTopf[12] + u.huelleTopf.min[0], 1e-9);
    nah(u.volumen, u.volumenTopf + us.volumen, 1e-9);
    if (!u.seiten) nah(us.volumen, drehVolumenGenau(us.profil!), 1e-6, 1e-9);
  }
  for (const [feld, wert] of [["form", "eckig"], ["seiten", 4], ["innen", 39], ["hoehe", 301], ["wand", 1.1], ["boden", 6.1], ["konus", 21], ["fuesse", 7], ["riffel", 61], ["ablauf", "ja"], ["untersetzer", 1]] as [string, unknown][]) abgelehnt(DEKO.topfPlanen({ [feld]: wert } as Werte), feld);
});

await test("Fragen (Licht und Pflanzen): unpassende Felder versteckt, Grenzen für 45°, Teelicht und Konus", () => {
  assert.deepEqual(DEKO.schirmFragen({}).verstecken, ["seed"]);
  assert.deepEqual(DEKO.schirmFragen({ muster: "voronoi" }).verstecken, []);
  assert.deepEqual(DEKO.schirmFragen({ form: "zylinder", muster: "ohne" }).verstecken, ["oben", "zelle", "steg", "rand", "seed"]);
  assert.equal(DEKO.schirmFragen({ form: "zylinder" }).felder!.unten.name, "Ø");
  const f = DEKO.schirmFragen({ hoehe: 50, oben: 100, unten: 150 }).felder!;
  assert.deepEqual([f.unten.max, f.oben.max], [200, 250]);
  assert.equal(DEKO.schirmFragen({ hoehe: 400 }).felder!.unten.max, 400, "nie über der Grenze des Felds");
  assert.deepEqual(DEKO.windlichtFragen({}).felder!.durchmesser.min, 50);
  assert.equal(DEKO.windlichtFragen({ seiten: 3 }).felder!.durchmesser.min, Math.ceil((2 * (19.25 + 0.5 + 1.6)) / Math.cos(Math.PI / 3)));
  assert.equal(DEKO.windlichtFragen({ teelicht: false }).felder!.durchmesser, undefined);
  assert.deepEqual(DEKO.topfFragen({}).verstecken, ["seiten"]);
  assert.deepEqual(DEKO.topfFragen({ form: "vieleck" }).verstecken, ["riffel"]);
  assert.equal(DEKO.topfFragen({}).felder!.konus.max, 20);
  assert.ok(DEKO.topfFragen({ innen: 40, hoehe: 300 }).felder!.konus.max! < 3);
});

await test("Skript-Hilfen Licht und Pflanzen: 2–4 Beispiele je Art mit „fertig“, Sollwerte = Plan, Volumen geschlossen nachgerechnet", () => {
  for (const s of [DEKO.SCHIRM_SKRIPT, DEKO.WINDLICHT_SKRIPT, DEKO.TOPF_SKRIPT]) {
    assert.ok(s.beispiele.length >= 2 && s.beispiele.length <= 4 && s.ablauf.length >= 1 && s.hinweise.length >= 2);
    for (const b of s.beispiele) {
      assert.equal(b.antworten.at(-1), "fertig");
      assert.ok(b.erwartet?.neu && b.erwartet.volumen && b.erwartet.min && b.erwartet.max, b.ergebnis);
    }
  }
  nah(DEKO.SCHIRM_SKRIPT.beispiele[0].erwartet!.volumen!, Math.PI * (50 ** 2 - 48.4 ** 2) * 80, 1e-9, 1e-12);
  const T = DEKO.TEELICHT, ri = T.d / 2 + T.luft;
  nah(DEKO.WINDLICHT_SKRIPT.beispiele[0].erwartet!.volumen!, Math.PI * (40 ** 2 * 100 - 38.4 ** 2 * 98 + ((ri + T.wand) ** 2 - ri * ri) * T.hoehe), 1e-9, 1e-12);
  const t0 = gut(DEKO.topfPlanen({})).plan;
  nah(DEKO.TOPF_SKRIPT.beispiele[0].erwartet!.volumen!, kegelstumpf(t0.ob, t0.ot, 110) - kegelstumpf(t0.ib, t0.it, 110 - 2.4), 1e-9, 1e-12);
  assert.deepEqual(DEKO.TOPF_SKRIPT.beispiele.map((b) => b.erwartet!.neu), [1, 2, 1]);
});

await test("Pläne schnell (Licht und Pflanzen): schlechtester von 600 Plänen unter 250 ms", () => {
  const z = DEKO.zufall(4242);
  const zeiten: Record<string, number> = { schirm: 0, windlicht: 0, topf: 0 }, langsam: Record<string, string> = {};
  const messen = (art: string, f: () => unknown, w?: unknown) => {
    const t0 = performance.now();
    f();
    const ms = performance.now() - t0;
    if (ms > zeiten[art]) {
      zeiten[art] = ms;
      langsam[art] = JSON.stringify(w ?? null);
    }
  };
  for (let i = 0; i < 200; i++) {
    const muster = DEKO.MUSTER[i % 5];
    messen("schirm", () => {
      const w = { form: ["zylinder", "kegel", "glocke"][i % 3], unten: 40 + 360 * z(), oben: 20 + 380 * z(), hoehe: 30 + 370 * z(), wand: 0.8 + 4.2 * z(), muster, zelle: 8 + 52 * z(), steg: 1.2 + 8.8 * z(), rand: 60 * z() ** 2, aufnahme: ["keine", "e27", "e14", "led"][i % 4], seed: 1 + Math.floor(9999 * z()) };
      DEKO.schirmPlanen(w);
      DEKO.schirmFragen(w);
    });
    const ww = { durchmesser: 50 + 150 * z(), hoehe: 40 + 210 * z(), seiten: [0, 3, 4, 6, 8, 12][i % 6], muster, zelle: 8 + 52 * z(), steg: 1.2 + 8.8 * z(), teelicht: z() < 0.5 };
    messen("windlicht", () => DEKO.windlichtPlanen(ww), ww);
    messen("topf", () => DEKO.topfPlanen({ form: i % 2 ? "rund" : "vieleck", seiten: 5 + Math.floor(8 * z()), innen: 40 + 260 * z(), hoehe: 40 + 260 * z(), konus: 20 * z(), fuesse: Math.floor(7 * z()), riffel: Math.floor(61 * z()), ablauf: z() < 0.5, untersetzer: z() < 0.5 }));
  }
  console.log(`  Plan höchstens: Lampenschirm ${zeiten.schirm.toFixed(1)} ms, Windlicht ${zeiten.windlicht.toFixed(1)} ms, Übertopf ${zeiten.topf.toFixed(1)} ms (${process.arch})`);
  for (const [art, ms] of Object.entries(zeiten)) assert.ok(ms < 250, `${art} ${ms} ms: ${langsam[art]}`);
});

// ── 1c. rein: Regressionen (je Fehler ein Test, der ohne die Korrektur rot wäre) ──────────────────────

const stueckLang = (s: Stueck) => (s.art === "linie" ? abstand(s.a, s.b) : s.radius * Math.abs(DEKO.bogenSchwenk(s).schwenk));

await test("Schlüssel: die Muster-Nummer heißt in allen Arten „seed“ (Muster-Nr.), „muster“ ist nur die Wahl der Durchbrüche", () => {
  for (const v of [DEKO.FLOCKE_VORGABEN, DEKO.SCHIRM_VORGABEN, DEKO.WINDLICHT_VORGABEN]) assert.equal(typeof v.seed, "number");
  assert.ok(!Object.hasOwn(DEKO.FLOCKE_VORGABEN, "muster") && !Object.hasOwn(DEKO.FLOCKE_FELDER, "muster"));
  for (const v of [DEKO.SCHIRM_VORGABEN, DEKO.WINDLICHT_VORGABEN]) assert.ok(DEKO.MUSTER.includes(String(v.muster)));
  assert.ok(gut(DEKO.flockePlanen({ seed: 42 })).info.some((i) => i.name === "Äste" && /Muster-Nr\. 42/.test(i.wert)));
  assert.ok(DEKO.FLOCKE_SKRIPT.beispiele.every((b) => !b.antworten.some((a) => /^muster=/.test(String(a)))));
});

await test("Glocke ohne Programmfehler: Prüfung teilt flache Bögen nach Pfeilhöhe, keine 45°-Strecke unter 0,1 mm – gemeldete Fälle und ein Raster planen", () => {
  // die gemeldeten Würfe: „Selbstschnitt“ (feste 5°-Sehnen konzentrischer Bögen R ≈ 2000 kreuzten sich) bzw. „Stück
  // kürzer als 0,05 mm“ (45°-Strecke knapp über der Grenze)
  for (const w of [{ unten: 170, oben: 100, hoehe: 400 }, { unten: 170, oben: 100, hoehe: 400, muster: "ohne", aufnahme: "keine" }, { unten: 170, oben: 100, hoehe: 400, aufnahme: "e14", muster: "rauten" }, { unten: 95, oben: 60, hoehe: 200, wand: 0.8 }, { unten: 158, oben: 100, hoehe: 70 }, { unten: 161.32, oben: 100.03, hoehe: 349.47, wand: 0.8 }] as Werte[]) {
    const p = gut(DEKO.schirmPlanen({ form: "glocke", ...w })).plan;
    assert.equal(DEKO.konturPruefen(p.profil), null);
    for (const s of [...p.wand.aussen, ...p.wand.innen]) assert.ok(stueckLang(s) >= DEKO.GLOCKE_STRECKE_MIN - 1e-9, `${JSON.stringify(w)}: Stück ${stueckLang(s)}`);
  }
  // Sehnen nach Pfeilhöhe: keine Sehne weicht mehr als PRUEF_PFEIL vom Bogen ab, auch bei R ≈ 2000
  const W0 = DEKO.drehWand("glocke", 50, 85, 400, 0.8), bogen = W0.aussen[0] as Bogen;
  const pk = DEKO.konturPunkte([bogen], 5 * GRAD, DEKO.PRUEF_PFEIL);
  for (let i = 0; i + 1 < pk.length; i++) assert.ok(bogen.radius - Math.hypot((pk[i][0] + pk[i + 1][0]) / 2 - bogen.mitte[0], (pk[i][1] + pk[i + 1][1]) / 2 - bogen.mitte[1]) <= DEKO.PRUEF_PFEIL + 1e-9);
  // an beiden Übergängen (äußere bzw. innere 45°-Strecke wird null): kein Stück unter 0,1 mm, rw höchstens 0,042 mm
  // kleiner, außen nie über 45°, Profil gültig
  let faelle = 0;
  for (const H of [70, 200, 400])
    for (const w of [0.8, 1.6, 5]) {
      const dr45 = (Math.SQRT2 - 1) * H;
      for (const grenze of [dr45, dr45 + w / (Math.SQRT2 + 1)])
        for (let i = -5; i <= 60; i++) {
          const dr = grenze + i * 0.001, W = DEKO.drehWand("glocke", 50, 50 + dr, H, w);
          for (const s of [...W.aussen, ...W.innen]) assert.ok(stueckLang(s) >= DEKO.GLOCKE_STRECKE_MIN - 1e-9, `H ${H}, w ${w}, Δr ${dr}: Stück ${stueckLang(s)}`);
          assert.ok(W.rw <= 50 + dr + 1e-12 && W.rw >= 50 + dr - 0.042, `rw ${W.rw}`);
          const Ra = wandRa(W);
          for (let k = 0; k < 200; k++) assert.ok(Ra(((k + 1) * H) / 200) - Ra((k * H) / 200) <= H / 200 + 1e-9, "außen steiler als 45°");
          assert.equal(DEKO.konturPruefen(DEKO.wandProfil(W, null)), null);
          faelle++;
        }
    }
  // Raster wie die Prüfung (Ø oben 60–200, Unterschied 10–150, Höhe 100–400, Wand 0,8 und 1,6): plant oder lehnt mit Feld ab
  const z = DEKO.zufall(170400);
  let geplant = 0;
  for (let i = 0; i < 3000; i++) {
    const oben = Math.round(60 + 140 * z()), unten = oben + Math.round(10 + 140 * z()), hoehe = Math.round(100 + 300 * z());
    const r = DEKO.schirmPlanen({ form: "glocke", oben, unten, hoehe, wand: i % 2 ? 0.8 : 1.6, muster: "ohne", aufnahme: i % 3 ? "keine" : "e27" });
    if (r.ok) geplant++;
    else assert.ok(r.feld, `${oben}/${unten}/${hoehe}: ${r.fehler}`);
  }
  assert.ok(geplant > 2900, `${geplant}`);
  console.log(`  ${faelle} Übergänge, ${geplant} Glocken im Raster`);
});

await test("Lochraster: wächst die Zelle nicht mehr (eine Spalte, drei Zellen je Reihe), entfällt das Muster mit Hinweis – nie ein Programmfehler", () => {
  for (const teelicht of [false, true]) {
    const r = gut(DEKO.windlichtPlanen({ durchmesser: 50, seiten: 12, wand: 1.6, muster: "rauten", steg: 4, teelicht }));
    assert.equal(r.plan.muster, null);
    assert.ok(r.hinweise.some((h) => /Muster entfällt/.test(h)), JSON.stringify(r.hinweise));
  }
  for (const w of [{ form: "kegel", unten: 40, oben: 20, hoehe: 30, wand: 5, muster: "schlitze", zelle: 60, steg: 10, rand: 0, aufnahme: "keine" }, { form: "kegel", unten: 80, oben: 20, hoehe: 30, wand: 3, muster: "rauten", steg: 10, rand: 0, aufnahme: "keine" }] as Werte[]) {
    const r = gut(DEKO.schirmPlanen(w));
    assert.ok(r.plan.muster === null ? r.hinweise.some((h) => /Muster entfällt/.test(h)) : r.plan.muster.anzahl > 0, JSON.stringify(r.hinweise));
  }
  // Raster wie die Prüfung: alles plant (mit oder ohne Muster) oder lehnt mit Feld ab
  let geplant = 0, ohne = 0;
  const planVon = (r: Planung<{ muster: Muster | null }>, w: unknown) => {
    if (!r.ok) return assert.ok(r.feld, `${JSON.stringify(w)}: ${r.fehler}`);
    geplant++;
    if (!r.plan.muster) ohne++;
  };
  for (const seiten of [10, 11, 12])
    for (let d = 50; d <= 66; d += 2)
      for (const steg of [3.2, 3.6, 4, 4.4, 4.8])
        for (const muster of ["waben", "rauten", "schlitze"])
          for (const teelicht of [false, true]) {
            const w = { durchmesser: d, seiten, wand: 1.6, steg, muster, teelicht };
            planVon(DEKO.windlichtPlanen(w), w);
          }
  for (const oben of [20, 21, 22])
    for (const unten of [40, 60, 80])
      for (const hoehe of [30, 45])
        for (const wand of [3, 5])
          for (const steg of [6, 8, 10])
            for (const muster of ["waben", "rauten", "schlitze"]) {
              const w = { form: "kegel", oben, unten, hoehe, wand, steg, muster, zelle: 60, rand: 0, aufnahme: "keine" };
              planVon(DEKO.schirmPlanen(w), w);
            }
  assert.ok(geplant > 1000 && ohne > 50, `${geplant} geplant, ${ohne} ohne Muster`);
});

await test("Durchbrüche ohne Stütze: jede Decke steigt mit ≥ 45° – alle Muster auf Zylinder, Kegel, Glocke und ebenen Seiten, auch am Bandrand und in Spalten", () => {
  // dach45: Rechteck → Giebel in der Mitte, Wabe mit 30°-Dach → 45°, Raute bleibt
  const giebel = DEKO.dach45([[-5, 0], [5, 0], [5, 8], [-5, 8]]);
  assert.equal(flacheDecken(giebel), 0);
  nah(DEKO.vieleckInhalt(giebel), 80 - 25, 1e-6);
  const wabe30: P2[] = [[0, 2], [-Math.sqrt(3), 1], [-Math.sqrt(3), -1], [0, -2], [Math.sqrt(3), -1], [Math.sqrt(3), 1]];
  assert.equal(flacheDecken(wabe30), 2);
  nah(DEKO.vieleckInhalt(DEKO.dach45(wabe30)), 6 * Math.sqrt(3) - Math.sqrt(3) * (Math.sqrt(3) - 1), 1e-6);
  const raute: P2[] = [[0, -3], [3, 0], [0, 3], [-3, 0]];
  assert.deepEqual(DEKO.dach45(raute), raute);
  let profile = 0;
  // Voronoi-Zellen: keine Kante fast, aber nicht ganz senkrecht – auf dem Zylinder ließen beide Kerne ein solches Loch weg
  const fastSenkrecht = (p: P2[]) => p.filter((a, i) => {
    const b = p[(i + 1) % p.length], du = Math.abs(b[0] - a[0]);
    return du > 0 && du <= Math.abs(b[1] - a[1]) * Math.tan(0.5 * GRAD);
  }).length;
  const pruefe = (m: { art: string; gruppen: { profil: P2[] }[] } | null, wo: unknown) => {
    assert.ok(m && m.gruppen.length > 0, JSON.stringify(wo));
    for (const g of m!.gruppen) {
      profile++;
      assert.equal(flacheDecken(g.profil), 0, `${JSON.stringify(wo)}: Decke flacher als 45°`);
      assert.ok(kuerzesteKante(g.profil) >= DEKO.LOCH_KANTE_MIN - 1e-9, `${JSON.stringify(wo)}: Kante ${kuerzesteKante(g.profil)}`);
      assert.ok(kleinsterKnick(g.profil) >= 2 - 1e-9, `${JSON.stringify(wo)}: Ecke fast gerade (${kleinsterKnick(g.profil)}°)`);
      if (m!.art === "voronoi") assert.equal(fastSenkrecht(g.profil), 0, `${JSON.stringify(wo)}: Kante fast senkrecht`);
    }
  };
  for (const w of [{ muster: "voronoi" }, { muster: "voronoi", zelle: 30 }, { unten: 300, oben: 200, hoehe: 300, muster: "voronoi", zelle: 60 }, { form: "zylinder", unten: 314.58, hoehe: 52.8, wand: 3.38, muster: "voronoi", zelle: 57.24, steg: 6.03, rand: 4.49, aufnahme: "e14", seed: 6027 }, { form: "zylinder", unten: 200, hoehe: 250, muster: "voronoi", zelle: 40, rand: 0 }, { form: "glocke", unten: 300, oben: 100, hoehe: 250, muster: "voronoi", zelle: 26 }, {}, { unten: 300, oben: 200, hoehe: 300, zelle: 60 }, { form: "glocke", unten: 200, oben: 60, hoehe: 160, zelle: 30, aufnahme: "keine" }, { form: "zylinder", unten: 120, hoehe: 100, muster: "schlitze" }] as Werte[])
    pruefe(gut(DEKO.schirmPlanen(w)).plan.muster, w);
  for (const w of [{ durchmesser: 200, hoehe: 250, seiten: 8, muster: "voronoi", zelle: 60 }, { durchmesser: 200, hoehe: 250, seiten: 6, muster: "voronoi", zelle: 40 }, { durchmesser: 200, hoehe: 250, muster: "voronoi", zelle: 50 }, {}, { seiten: 6, muster: "voronoi", zelle: 30 }, { seiten: 3, durchmesser: 200, zelle: 40, teelicht: false }] as Werte[])
    pruefe(gut(DEKO.windlichtPlanen(w)).plan.muster, w);
  // Zufall: Voronoi auf allen Wänden
  const z = DEKO.zufall(4545);
  for (let i = 0; i < 90; i++) {
    const w = { form: ["zylinder", "kegel", "glocke"][i % 3], unten: 60 + 340 * z(), oben: 40 + 200 * z(), hoehe: 40 + 360 * z(), muster: "voronoi", zelle: 8 + 52 * z(), steg: 1.2 + 4 * z(), rand: 20 * z(), aufnahme: "keine", seed: 1 + Math.floor(9999 * z()) };
    const r = DEKO.schirmPlanen(w);
    if (r.ok && r.plan.muster) pruefe(r.plan.muster, w);
    const ww = { durchmesser: 50 + 150 * z(), hoehe: 40 + 210 * z(), seiten: [0, 3, 4, 5, 6, 8, 12][i % 7], muster: "voronoi", zelle: 8 + 52 * z(), steg: 1.2 + 4 * z(), teelicht: false, seed: 1 + Math.floor(9999 * z()) };
    const rw = DEKO.windlichtPlanen(ww);
    if (rw.ok && rw.plan.muster) pruefe(rw.plan.muster, ww);
  }
  console.log(`  ${profile} Lochprofile, alle Decken ≥ 45°`);
});

await test("Voronoi auf der Zylinderwand höchstens 150 Durchbrüche (Anzeige-Netz), sonst höchstens 400; ab 200 kündigt der Plan den langen Bau an", () => {
  assert.equal(DEKO.LOECHER_MAX, 400);
  const zylinder: Planung<{ muster: Muster | null }>[] = [DEKO.schirmPlanen({ form: "zylinder", unten: 400, hoehe: 400, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0 }), DEKO.schirmPlanen({ form: "glocke", unten: 120, oben: 119.8, hoehe: 300, muster: "voronoi", zelle: 8 }), DEKO.schirmPlanen({ form: "kegel", unten: 400, oben: 400, hoehe: 400, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0, aufnahme: "keine" }), DEKO.windlichtPlanen({ durchmesser: 200, hoehe: 250, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0 })];
  for (const r of zylinder) {
    const q = gut(r), m = q.plan.muster!;
    assert.ok(m.anzahl <= DEKO.VORONOI_ZYLINDER_MAX && m.anzahl > 100, `${m.anzahl}`);
    assert.ok(q.hinweise.some((h) => /Voronoi auf der Zylinderwand höchstens 150 Durchbrüche/.test(h)), JSON.stringify(q.hinweise));
  }
  const kegel = gut(DEKO.schirmPlanen({ unten: 400, oben: 300, hoehe: 400, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0 }));
  assert.ok(kegel.plan.muster!.anzahl > DEKO.VORONOI_ZYLINDER_MAX && kegel.plan.muster!.anzahl <= DEKO.LOECHER_MAX, `${kegel.plan.muster!.anzahl}`);
  assert.ok(kegel.hinweise.some((h) => /Zelle auf .* vergrößert \(höchstens 400 Durchbrüche\)/.test(h)) && kegel.hinweise.some((h) => /der volle Bau dauert länger/.test(h)));
  assert.ok(gut(DEKO.schirmPlanen({ form: "zylinder", unten: 400, hoehe: 400, muster: "waben", zelle: 8 })).plan.muster!.anzahl > DEKO.VORONOI_ZYLINDER_MAX, "Waben auf dem Zylinder bleiben bis 400");
  for (const w of [{}, { muster: "rauten" }] as Werte[]) {
    const r = gut(DEKO.schirmPlanen(w));
    assert.equal(r.hinweise.some((h) => /dauert länger/.test(h)), r.plan.muster!.anzahl >= DEKO.LOECHER_LANG);
  }
});

await test("Übertopf mit Füßen: zwischen 45°-Fase und innerer Bodenkante senkrecht ≥ 0,8 mm (dort steht Wasser), sonst dickerer Boden", () => {
  const z = DEKO.zufall(808);
  let dicker = 0;
  for (let i = 0; i < 300; i++) {
    const w = { form: i % 3 ? "rund" : "vieleck", seiten: 5 + (i % 8), innen: 40 + 260 * z(), hoehe: 40 + 260 * z(), wand: 1.2 + 4.8 * z(), boden: 1.2 + 4.8 * z() ** 2, konus: 20 * z(), fuesse: 3 + (i % 4) };
    const r = gut(DEKO.topfPlanen(w)), p = r.plan, f = p.fuss!;
    // innere Bodenkante (ib, b) zur Fase r − z = ob − h (Inkreis bzw. Radius)
    const d = (p.ob - f.h - (p.ib - p.b)) / Math.SQRT2;
    assert.ok(d >= DEKO.TOPF_KANTE - 1e-9, `${JSON.stringify(w)}: ${d}`);
    if (r.hinweise.some((h) => /Boden für die Füße/.test(h))) {
      dicker++;
      assert.ok(d < DEKO.TOPF_KANTE + 0.05 / Math.SQRT2 + 1e-9, "nur so dick wie nötig (Raster 0,05)");
    }
  }
  const v = gut(DEKO.topfPlanen({ fuesse: 3 })).plan; // früher 0,57 mm (0,8 nur waagrecht)
  assert.ok((v.ob - v.fuss!.h - (v.ib - v.b)) / Math.SQRT2 >= 0.8 - 1e-9 && v.b > 3);
  assert.ok(dicker > 30, `${dicker}`);
});

await test("Windlicht: die Absage zum Teelicht nennt den nötigen Innen-Ø (Teelicht + Luft) und den kleinsten Ø – und der passt", () => {
  for (const [seiten, wand] of [[5, 1.4], [3, 0.8], [12, 5], [4, 2]]) {
    const min = DEKO.teelichtDurchmesser(seiten, wand);
    abgelehnt(DEKO.windlichtPlanen({ seiten, durchmesser: min - 1, wand }), "durchmesser", new RegExp(`Teelicht Ø 38,5 braucht innen Ø 39,5 \\(mit Luft\\), innen Inkreis Ø ist .* – Ø mindestens ${min} mm`));
    gut(DEKO.windlichtPlanen({ seiten, durchmesser: min, wand }));
    assert.equal(DEKO.windlichtFragen({ seiten, wand }).felder!.durchmesser.min, Math.max(50, min));
  }
  // innen zwischen 38,5 und 39,5 las sich die alte Meldung falsch („38,5 passt nicht in 39,27“)
  abgelehnt(DEKO.windlichtPlanen({ seiten: 5, durchmesser: 52, wand: 1.4 }), "durchmesser", /innen Inkreis Ø ist 39,27 – Ø mindestens 53 mm/);
});

await test("Lampenschirm: Ring-Ø der Aufnahme nachmessbar (fassung, 0 = Vorgabe) – Ring, Fenster, Schlüssel, Grenzen mit Feld, Fragen", () => {
  const vorgabe = gut(DEKO.schirmPlanen({})), mess = gut(DEKO.schirmPlanen({ fassung: 35 }));
  nah(mess.plan.fenster!.rRing, 35 / 2 + DEKO.SCHIRM_RING.breite, 1e-12);
  nah(vorgabe.plan.fenster!.rRing, 40.5 / 2 + DEKO.SCHIRM_RING.breite, 1e-12);
  assert.ok(mess.info.some((i) => i.name === "Aufnahme" && /^E27: Ring innen Ø 35 · 3 Speichen/.test(i.wert)), JSON.stringify(mess.info));
  assert.notEqual(mess.plan.schluessel.glatt, vorgabe.plan.schluessel.glatt);
  nah(mess.plan.volumenGlatt, drehVolumenGenau(mess.plan.profil) - 3 * DEKO.konturFlaeche(mess.plan.fenster!.kontur) * mess.plan.fenster!.dicke, 1e-5, 1e-9);
  // gleicher Ring, gleicher Körper (E27 auf 30 mm wie LED); ohne Aufnahme wirkt fassung nicht
  assert.equal(gut(DEKO.schirmPlanen({ fassung: 30 })).plan.schluessel.glatt, gut(DEKO.schirmPlanen({ aufnahme: "led" })).plan.schluessel.glatt);
  assert.equal(gut(DEKO.schirmPlanen({ aufnahme: "keine", fassung: 35 })).plan.schluessel.glatt, gut(DEKO.schirmPlanen({ aufnahme: "keine" })).plan.schluessel.glatt);
  abgelehnt(DEKO.schirmPlanen({ fassung: 5 }), "fassung", /0 für die Vorgabe \(E27 40,5 mm\) oder mindestens 10 mm/);
  abgelehnt(DEKO.schirmPlanen({ fassung: 81 }), "fassung");
  abgelehnt(DEKO.schirmPlanen({ fassung: 60, oben: 60 }), "oben", /Ring innen Ø 60/);
  assert.equal(DEKO.ringInnen("e14", 0), 29);
  assert.equal(DEKO.ringInnen("keine", 35), 0);
  assert.deepEqual(DEKO.schirmFragen({ aufnahme: "keine" }).verstecken, ["fassung", "seed"]);
  assert.equal(DEKO.schirmFragen({ aufnahme: "e14" }).felder!.fassung.name, "Ring Ø (0 = 29)");
  assert.ok(!DEKO.schirmFragen({}).verstecken!.includes("fassung"));
});

// ── 1d. rein: zweite Prüfung (D1 Untersetzer, D3 Kegel mit gleichen Ø, D4 Kappe) – Sollwerte ohne den Plan ─────────────

// Stumpf über Kreis (n = 0: Radius) bzw. regelmäßigem n-Eck (Inkreis): h/3 · (A1 + A2 + √(A1·A2))
const stumpfVolumen = (n: number, a1: number, a2: number, h: number) => {
  const A = (a: number) => (n ? n * Math.tan(Math.PI / n) : Math.PI) * a * a;
  return (h / 3) * (A(a1) + A(a2) + Math.sqrt(A(a1) * A(a2)));
};
// Untersetzer aus den Eingaben, ohne den Plan: Fuß des Topfs außen = innen oben − H·tan(Konus) + Wand/cos(Konus) (die
// Bodendicke fällt heraus), innen 3 mm Luft, Boden wie gewünscht, Wand 30° nach außen, Rand 12 mm
function untersetzerSoll(n: number, innen: number, hoehe: number, wand: number, boden: number, konus: number) {
  const tu = Math.tan(30 * GRAD), hu = 12;
  const fi = innen / 2 + 2 - hoehe * Math.tan(konus * GRAD) + wand / Math.cos(konus * GRAD) + 3;
  const ub = fi - boden * tu + wand / Math.cos(30 * GRAD), ut = ub + hu * tu;
  return { tu, hu, fi, ub, ut, boden, volumen: stumpfVolumen(n, ub, ut, hu) - stumpfVolumen(n, fi, fi + (hu - boden) * tu, hu - boden) };
}
// Grenzfall der Prüfung: die Füße verstärken den Boden des Topfs auf 12,35 mm – mehr als der Untersetzer hoch ist
const TOPF_GRENZFALL = { innen: 300, hoehe: 40, wand: 1.2, boden: 1.2, konus: 20, fuesse: 3, untersetzer: true };

await test("Untersetzer: eigener Boden wie gewünscht, nie der für die Füße verstärkte Boden des Topfs – Mulde bleibt, Rand 12 mm, Volumen = Stumpf − Stumpf (rund und eckig, Grenzfall und Raster)", () => {
  for (const [form, n] of [["rund", 0], ["vieleck", 6]] as const) {
    const r = gut(DEKO.topfPlanen({ ...TOPF_GRENZFALL, form, seiten: 6 })), p = r.plan, us = p.untersetzer!;
    nah(p.b, 12.35, 1e-12);
    assert.ok(r.hinweise.includes("Boden für die Füße auf 12,35 mm verstärkt"), JSON.stringify(r.hinweise));
    const soll = untersetzerSoll(n, 300, 40, 1.2, 1.2, 20);
    nah(us.b, 1.2, 1e-12); // früher 12,35: der Vollboden ragte 0,35 mm über den Rand (rund) bzw. ließ keine Mulde (eckig)
    nah(us.fi, soll.fi, 1e-9);
    nah(us.ub, soll.ub, 1e-9);
    nah(us.ut, soll.ut, 1e-9);
    nah(us.volumen, soll.volumen, 1e-9, 1e-12);
    nah(us.huelle.max[2], 12, 1e-12);
    if (us.profil) {
      assert.equal(DEKO.konturPruefen(us.profil), null);
      const h = DEKO.konturHuelle(us.profil);
      nah(h.max[1], 12, 1e-12);
      nah(h.max[0], soll.ut, 1e-9);
      // die innere Bodenecke liegt unter dem Rand, die Innenwand steigt von dort nach außen bis zum Rand
      const ecke = us.profil.find((s) => Math.abs(s.b[0] - soll.fi) < 1e-9)!;
      nah(ecke.b[1], 1.2, 1e-12);
      nah(ecke.a[1], 12, 1e-12);
      assert.ok(ecke.a[0] > ecke.b[0]);
    }
    assert.ok(r.info.some((i) => i.name === "Untersetzer" && /Boden 1,2, Mulde 10,8 mm tief/.test(i.wert)), JSON.stringify(r.info));
    assert.ok(r.info.some((i) => i.name === "Innen" && /Boden 12,35/.test(i.wert)), "der Topf nennt seinen verstärkten Boden");
    nah(p.volumen, p.volumenTopf + soll.volumen, 1e-9, 1e-12);
  }
  // Raster über den Wertebereich: Boden wie gewünscht, Mulde mindestens halb so tief wie der Rand hoch (6 mm), Volumen aus
  // den Eingaben – auch wenn der Topf seinen Boden verstärkt oder den Konus begrenzt (der steht dann im Plan des Topfs)
  const z = DEKO.zufall(1216);
  let verstaerkt = 0;
  for (let i = 0; i < 600; i++) {
    const w = { form: i % 2 ? "rund" : "vieleck", seiten: 5 + (i % 8), innen: 40 + 260 * z(), hoehe: 40 + 260 * z(), wand: 1.2 + 4.8 * z(), boden: 1.2 + 4.8 * z(), konus: 20 * z(), fuesse: i % 3 ? 3 + (i % 4) : 0, untersetzer: true };
    const p = gut(DEKO.topfPlanen(w)).plan, us = p.untersetzer!;
    if (p.b > w.boden + 1e-9) verstaerkt++;
    nah(us.b, w.boden, 1e-12);
    assert.ok(us.hu - us.b >= 6 - 1e-12, `${JSON.stringify(w)}: Mulde ${us.hu - us.b}`);
    const soll = untersetzerSoll(p.seiten, w.innen, w.hoehe, w.wand, w.boden, Math.atan(p.t) / GRAD);
    nah(us.volumen, soll.volumen, 1e-6, 1e-9);
  }
  assert.ok(verstaerkt > 100, `${verstaerkt} Töpfe mit verstärktem Boden`);
});

await test("Kegel mit (fast) gleichen Ø: als Zylinder geplant, sobald der Kern die Wand als Zylinderfläche bauen könnte (Mantellinie höchstens 1e-7 mm länger als hoch) – Voronoi dann höchstens 150 Durchbrüche", () => {
  // Grenze des Kerns (BRepPrimAPI_MakeRevol, in beiden Kernen gemessen; der Kerntest unten hält sie fest): Zylinderfläche,
  // wenn √(H² + Δr²) − H ≤ 1e-7 – mit dem Radius eines Endes, das Netz so teuer wie bei jedem Zylinder
  const kernGrenze = (H: number) => Math.sqrt(2e-7 * H + 1e-14);
  nah(DEKO.KEGEL_SENKRECHT, 10 * 1e-7, 1e-18); // zehnfacher Abstand: Δr bis zum √10-fachen der Kern-Grenze wird Zylinder
  const voronoi = { form: "kegel", muster: "voronoi", zelle: 8, steg: 1.2, rand: 0, aufnahme: "keine" };
  // der gemeldete Fall (gleiche Ø: bisher 395 Durchbrüche) und fast gleiche Ø, unten oder oben weiter
  for (const w of [{ unten: 400, oben: 400, hoehe: 400 }, { unten: 400, oben: 399.99, hoehe: 400 }, { unten: 120, oben: 120.004, hoehe: 300 }, { unten: 200, oben: 200, hoehe: 250 }] as Werte[]) {
    const r = gut(DEKO.schirmPlanen({ ...voronoi, ...w })), p = r.plan;
    assert.equal(p.wand.form, "zylinder", JSON.stringify(w));
    assert.equal(p.wand.rw, p.wand.rn);
    nah(p.wand.rn, Math.min(Number(w.unten), Number(w.oben)) / 2, 1e-12);
    assert.ok(p.muster!.anzahl <= 150 && p.muster!.anzahl > 100, `${JSON.stringify(w)}: ${p.muster!.anzahl} Durchbrüche`);
    assert.ok(r.hinweise.includes("Kegel mit gleichen Ø: als Zylinder") && r.hinweise.some((h) => /Voronoi auf der Zylinderwand höchstens 150 Durchbrüche/.test(h)), JSON.stringify(r.hinweise));
    assert.ok(r.info.some((i) => i.name === "Wand" && /senkrecht/.test(i.wert)));
  }
  // Raster: bis zum Dreifachen der Kern-Grenze immer Zylinder; was Kegel bleibt, liegt mehr als dreifach darüber
  let zylinder = 0, kegel = 0;
  for (const H of [30, 47.3, 100, 250, 400])
    for (const d of [40, 146.2, 396])
      for (const f of [0, 1e-3, 0.3, 0.9, 1, 1.1, 2, 3, 3.3, 5, 20]) {
        const dr = f * kernGrenze(H), oben = f === 20 ? d : d + 2 * dr, unten = f === 20 ? d + 2 * dr : d;
        const p = gut(DEKO.schirmPlanen({ form: "kegel", unten, oben, hoehe: H, muster: "ohne", aufnahme: "keine" })).plan;
        if (f <= 3) assert.equal(p.wand.form, "zylinder", `H ${H}, Ø ${d}, Δr ${dr}`);
        if (p.wand.form === "zylinder") {
          assert.equal(p.wand.rw, p.wand.rn);
          nah(p.volumen, Math.PI * (p.wand.rn ** 2 - (p.wand.rn - 1.6) ** 2) * H, 1e-9, 1e-12);
          zylinder++;
        } else {
          assert.ok(p.wand.rw - p.wand.rn > 3 * kernGrenze(H), `H ${H}, Ø ${d}: Kegel mit Δr ${p.wand.rw - p.wand.rn}`);
          kegel++;
        }
      }
  assert.ok(zylinder >= 120 && kegel >= 30, `${zylinder} Zylinder, ${kegel} Kegel`);
  // deutlich verschiedene Ø bleiben Kegel (bis 400 Durchbrüche); der Zylinder selbst ohne Hinweis
  const schraeg = gut(DEKO.schirmPlanen({ ...voronoi, unten: 400, oben: 399.9, hoehe: 400 }));
  assert.equal(schraeg.plan.wand.form, "kegel");
  assert.ok(schraeg.plan.muster!.anzahl > 150 && schraeg.plan.muster!.anzahl <= DEKO.LOECHER_MAX && !schraeg.hinweise.some((h) => /als Zylinder/.test(h)), `${schraeg.plan.muster!.anzahl}`);
  assert.ok(!gut(DEKO.schirmPlanen({ ...voronoi, form: "zylinder", unten: 400, hoehe: 400 })).hinweise.some((h) => /als Zylinder/.test(h)));
});

await test("Christbaumschmuck mit Kappe: Bohrung und Hals sind glatt (keine Rastung) – der Plan nennt das Kleben als Montageschritt (Hinweis und Info), ohne Kappe nicht", () => {
  const text = "Kappe mit einem Tropfen Kleber auf dem Hals sichern – sie rastet nicht ein";
  assert.equal(DEKO.KAPPE_KLEBEN, text);
  for (const form of DEKO.KUGEL_FORMEN) {
    const mit = gut(DEKO.kugelPlanen({ form })), ohne = gut(DEKO.kugelPlanen({ form, kappe: false }));
    assert.equal(mit.hinweise.filter((h) => h === text).length, 1, `${form}: ${JSON.stringify(mit.hinweise)}`);
    assert.equal(mit.info.filter((i) => i.name === "Hinweis" && i.wert === text).length, 1, `${form}: ${JSON.stringify(mit.info)}`);
    assert.ok(!ohne.hinweise.some((h) => /Kleber/.test(h)) && !ohne.info.some((i) => /Kleber/.test(i.wert)), `${form} ohne Kappe`);
  }
  // andere Hinweise bleiben daneben stehen; die Hilfe der Fernsteuerung nennt den Schritt
  const eng = gut(DEKO.kugelPlanen({ durchmesser: 30, hals: 40 }));
  assert.ok(eng.hinweise.some((h) => /Hals auf 15 mm begrenzt/.test(h)) && eng.hinweise.includes(text), JSON.stringify(eng.hinweise));
  assert.ok(DEKO.KUGEL_SKRIPT.hinweise.some((h) => /Montage: die Kappe rastet nicht ein – mit einem Tropfen Kleber/.test(h)));
  // Warum: die Bohrung der Kappe ist von der Öffnung bis zur Tiefe eine senkrechte Wand bei r_Hals + Spiel, der Hals ein
  // glatter Zylinder – kein Hinterschnitt, der die Kappe am Hals hielte. Bekommt die Kappe eine Rastung, entfällt der
  // Hinweis, und dieser Test ist anzupassen.
  for (const [d, hals, spiel] of [[70, 14, 0.2], [30, 6, 0], [100, 40, 0.8]]) {
    const hn = DEKO.halsHoehe(hals), k = DEKO.kappePlanen(hals / 2, spiel, hn);
    const bohrung = k.profil.filter((s) => s.art === "linie" && s.a[0] === k.rb && s.b[0] === k.rb);
    assert.equal(bohrung.length, 1, "eine senkrechte Bohrungswand");
    nah(Math.min(bohrung[0].a[1], bohrung[0].b[1]), 0, 1e-12);
    nah(Math.max(bohrung[0].a[1], bohrung[0].b[1]), k.hb, 1e-12);
    for (const q of fein(k.profil)) assert.ok(q[0] >= k.rb - 1e-9 || q[1] >= k.hb - 1e-9, `Kappe ragt in die Bohrung: ${q}`);
    const s = gut(DEKO.kugelPlanen({ durchmesser: d, hals, spiel })).plan.schmuck;
    const wand = s.profil.filter((x) => x.art === "linie" && x.a[0] === s.halsRadius && x.b[0] === s.halsRadius);
    assert.equal(wand.length, 1, "der Hals ist eine senkrechte Wand");
    nah(Math.abs(wand[0].b[1] - wand[0].a[1]), hn, 1e-9);
    for (const q of fein(s.profil)) assert.ok(q[1] < s.halsAnsatz - 1e-9 || q[0] <= s.halsRadius + 1e-9, `Hals mit Wulst: ${q}`);
  }
});

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────────────

if (process.argv.includes("--rein")) {
  console.log(`\n${n} Deko-Tests bestanden (rein).`);
  process.exit(0);
}
const PROBE = Math.max(25, Number(process.argv.find((a) => a.startsWith("--probe="))?.slice(8) ?? 30) || 30);
const STUFE = process.argv.find((a) => a.startsWith("--stufe="))?.slice(8);
const stufe1 = STUFE !== "2", stufe2 = STUFE !== "1";
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
// Wie beim Start der App (start.tsx): erst die eingebauten Grundkörper (quader, zylinder, kugel), dann die Plugins – eine
// Art, die schon vergeben ist, ließe Deko gar nicht starten
grundkoerperAnmelden();
const deko = await zellenPluginLaden("deko");
// Im Register stehen die Arten im Namensraum des Plugins: „deko--…“ (bruecke.ts zellenArt, docs/plugins.md#namensraum)
const artVon = (a: string) => `deko--${a}`;
const DEF = {
  schneeflocke: erzeugerDef(artVon("schneeflocke"))!,
  stern: erzeugerDef(artVon("stern"))!,
  christbaumschmuck: erzeugerDef(artVon("christbaumschmuck"))!,
  lampenschirm: erzeugerDef(artVon("lampenschirm"))!,
  windlicht: erzeugerDef(artVon("windlicht"))!,
  uebertopf: erzeugerDef(artVon("uebertopf"))!,
};
const STUFE2 = new Set(["lampenschirm", "windlicht", "uebertopf"]);
const DEF_STUFE = Object.fromEntries(Object.entries(DEF).filter(([a]) => (STUFE2.has(a) ? stufe2 : stufe1)));
const wb = new Werkzeugbau(kern, { lebend: () => [] });
const info = (h: Handle) => kern.anfrage("info", { handle: h });
// Punktprobe im gebauten Körper: liegt der Punkt im Material?
const imKoerper = async (h: Handle, p: Vec3) => (await kern.anfrage("messen", { a: { punkt: p }, b: { handle: h } })).innen === true;

await test("Plugin geladen: sechs Erzeuger mit Befehlen, Metadaten, Katalog; Stufen für Lampenschirm und Windlicht", async () => {
  for (const [art, def] of Object.entries(DEF)) {
    assert.ok(def, `Erzeuger ${art}`);
    assert.deepEqual(def.plugin, { id: "deko", name: "Deko", version: "1.0.0" });
    assert.equal(def.version, 1);
    assert.match(def.befehl, new RegExp(`^erzeuger\\.(deko\\.)?${art}$`));
  }
  // der eingebaute Grundkörper Kugel bleibt, was er war
  assert.equal(erzeugerDef("kugel")?.befehl, "koerper.kugel");
  assert.equal(erzeugerDef("kugel")?.plugin, undefined);
  assert.equal(DEF.christbaumschmuck.mehrteilVorschau, true);
  assert.equal(DEF.uebertopf.mehrteilVorschau, true);
  const b = (await deko.leitung.bereit) as readonly { art: string; stufen?: unknown; katalog?: { symbol?: string; beschreibung?: string } }[];
  assert.deepEqual(b.filter((x) => x.stufen === true).map((x) => x.art), ["lampenschirm", "windlicht"]);
  for (const x of b) assert.ok(x.katalog?.symbol && x.katalog.beschreibung, x.art);
  console.log(`  Arten ${Object.values(DEF).map((d) => d.art).join(", ")} · Befehle ${Object.values(DEF).map((d) => d.befehl).join(", ")}`);
});

await test("Maße am Objekt: jede Abbildung masse → Parameter trifft die Hülle (Δ Hülle · faktor = Δ Parameter), auch beim eckigen Windlicht", () => {
  const planer: Record<string, (w: Werte) => Planung<{ huelle: Huelle }>> = { schneeflocke: DEKO.flockePlanen, stern: DEKO.sternPlanen, christbaumschmuck: DEKO.kugelPlanen, lampenschirm: DEKO.schirmPlanen, windlicht: DEKO.windlichtPlanen, uebertopf: DEKO.topfPlanen };
  const saetze: Record<string, Werte[]> = { windlicht: [0, 3, 4, 5, 6, 8, 12].map((seiten) => ({ seiten, muster: "ohne", teelicht: false })), schneeflocke: [{}, { oese: false }], stern: [{}, { zacken: 7 }], lampenschirm: [{ muster: "ohne" }, { form: "glocke", muster: "ohne" }] };
  let geprueft = 0;
  for (const [art, def] of Object.entries(DEF)) {
    const vorgaben = def.vorgaben() as Werte;
    for (const [achse, m] of Object.entries(def.masse ?? {})) {
      const i = "xyz".indexOf(achse), param = m!.param;
      for (const w of saetze[art] ?? [{}]) {
        const v0 = Number(w[param] ?? vorgaben[param]);
        const ausdehnung = (v: number) => {
          const h = gut(planer[art]({ ...w, [param]: v })).plan.huelle;
          return h.max[i] - h.min[i];
        };
        nah((ausdehnung(v0 + 2) - ausdehnung(v0)) * m!.faktor, 2, 1e-3);
        geprueft++;
      }
    }
  }
  assert.equal(DEF.windlicht.masse?.x, undefined, "die Breite eines eckigen Windlichts ist nicht der Ø");
  assert.ok(geprueft >= 8, `${geprueft}`);
});

await test("Vorschau-Budget an Formwerk (ZellPlan.vorschau): über 48 Durchbrüchen „umriss“, sonst „voll“ – Lampenschirm und Windlicht", async () => {
  const anzahl = (r: Planung<{ muster: Muster | null }>) => (r.ok && r.plan.muster ? r.plan.muster.anzahl : 0);
  const faelle: [BeliebigerErzeuger, (w: Werte) => Planung<{ muster: Muster | null }>, Werte[]][] = [
    [DEF.lampenschirm, DEKO.schirmPlanen, [{}, { muster: "rauten", zelle: 40, hoehe: 100 }, { muster: "ohne" }]],
    [DEF.windlicht, DEKO.windlichtPlanen, [{ durchmesser: 160, hoehe: 200 }, { muster: "rauten", zelle: 30 }, { muster: "ohne" }]],
  ];
  for (const [def, planen, saetze] of faelle) {
    const zahlen = saetze.map((w) => anzahl(planen(w)));
    assert.ok(zahlen[0] > DEKO.VORSCHAU_LOECHER && zahlen[1] > 0 && zahlen[1] <= DEKO.VORSCHAU_LOECHER, `${def.art}: ${zahlen}`);
    for (const [i, w] of saetze.entries()) {
      const r = await def.plan({ ...def.vorgaben(), ...w } as Parameter);
      assert.ok(r.ok);
      if (r.ok) assert.equal((r.plan as ZellPlan).vorschau, zahlen[i] > DEKO.VORSCHAU_LOECHER ? "umriss" : "voll", `${def.art} ${JSON.stringify(w)}`);
    }
  }
});

await test("Absagen über die Brücke: fw.fehler mit Feld (je Art eine), nie ein Programmfehler mit Code-Stelle", async () => {
  const faelle: [BeliebigerErzeuger, Werte, string][] = [
    [DEF.schneeflocke, { durchmesser: 29 }, "durchmesser"],
    [DEF.stern, { zacken: 16, innen: 0.2 }, "oese"],
    [DEF.christbaumschmuck, { hals: 41 }, "hals"],
    [DEF.lampenschirm, { fassung: 5 }, "fassung"],
    [DEF.lampenschirm, { oben: 40 }, "oben"],
    [DEF.windlicht, { seiten: 3, durchmesser: 60 }, "durchmesser"],
    [DEF.uebertopf, { seiten: 4 }, "seiten"],
  ];
  for (const [def, w, feld] of faelle) {
    const r = await def.plan({ ...def.vorgaben(), ...w } as Parameter);
    assert.ok(!r.ok, `${def.art}: Absage erwartet`);
    if (!r.ok) {
      assert.equal(r.feld, feld, r.fehler);
      assert.doesNotMatch(r.fehler, /plugin\.js/);
    }
  }
});

async function mitBau<T>(def: BeliebigerErzeuger, werte: Werte, f: (b: BauErgebnis, roh: unknown) => Promise<T>): Promise<T> {
  const geplant = await def.plan({ ...werte } as unknown as Parameter);
  if (!geplant.ok) assert.fail(`${def.art}: ${geplant.fehler}`);
  const sitzung = wb.sitzung();
  try {
    const bau = await def.bauen(kern, geplant.plan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} } satisfies BauOptionen);
    return await f(bau, (geplant.plan as ZellPlan).roh);
  } finally {
    sitzung.abgeben();
  }
}
// Ein Teil: gültig, ein Körper, Volumen wie der Plan, Hülle wie der Plan (teillokal), Drucklage
async function teilPruefen(t: TeilErgebnis, volumen: number, huelle: Huelle, rel = 2e-6) {
  const i = await info(t.handle);
  assert.ok(i.gueltig, `${t.rolle}: ungültig`);
  assert.equal(i.koerper, 1, `${t.rolle}: ${i.koerper} Körper`);
  nah(i.volumen, volumen, 1e-6, rel);
  for (let a = 0; a < 3; a++) {
    nah(i.min[a], huelle.min[a], 2e-3);
    nah(i.max[a], huelle.max[a], 2e-3);
  }
  assert.deepEqual(t.druckOben, [0, 0, 1]);
  assert.equal(t.druckbar, true);
  return i;
}
const flockeBau = (werte: Werte) =>
  mitBau(DEF.schneeflocke, werte, async (b, roh) => {
    const p = roh as FlockePlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), ["flocke"]);
    return teilPruefen(b.teile[0], p.volumen, p.huelle);
  });
const sternBau = (werte: Werte) =>
  mitBau(DEF.stern, werte, async (b, roh) => {
    const p = roh as SternPlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), ["stern"]);
    return teilPruefen(b.teile[0], p.volumen, p.huelle);
  });
const kugelBau = (werte: Werte) =>
  mitBau(DEF.christbaumschmuck, werte, async (b, roh) => {
    const p = roh as KugelPlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), p.kappe ? ["schmuck", "kappe"] : ["schmuck"]);
    assert.ok(b.hinweise?.some((h) => /Vasenmodus/.test(h)));
    const s = await teilPruefen(b.teile[0], p.schmuck.volumen, p.schmuck.huelle);
    assert.deepEqual(b.teile[0].anordnung, p.schmuck.anordnung);
    const welt = { min: anwenden(b.teile[0].anordnung, s.min), max: anwenden(b.teile[0].anordnung, s.max) };
    if (p.kappe) {
      const k = await teilPruefen(b.teile[1], p.kappe.volumen, p.kappe.huelle);
      const kmin = anwenden(b.teile[1].anordnung, k.min), kmax = anwenden(b.teile[1].anordnung, k.max);
      assert.ok(kmin[0] > welt.max[0] + 5.9, "Kappe neben dem Schmuck");
      for (let a = 0; a < 3; a++) {
        welt.min[a] = Math.min(welt.min[a], kmin[a]);
        welt.max[a] = Math.max(welt.max[a], kmax[a]);
      }
    }
    for (let a = 0; a < 3; a++) {
      nah(welt.min[a], p.huelle.min[a], 2e-3);
      nah(welt.max[a], p.huelle.max[a], 2e-3);
    }
  });

if (stufe1) {
await test(`[${kernArt}] Schneeflocke: Vorgabe, ohne Äste (Formel), groß mit fünf Ästen, geklemmt – gültig, ein Körper, Volumen, Hülle`, async () => {
  await flockeBau({});
  const i = await flockeBau({ durchmesser: 60, aeste: 0, oese: false });
  nah(i.volumen, 2.4 * flockeSollFlaeche(30, 3, gut(DEKO.flockePlanen({ durchmesser: 60, aeste: 0, oese: false })).plan.hexR, null), 1e-6, 1e-9);
  await flockeBau({ durchmesser: 250, stab: 1.2, aeste: 5, seed: 77 });
  await flockeBau({ durchmesser: 30, stab: 10, staerke: 8, aeste: 5 });
  // Öse: Ring + Loch (Ringfläche ohne Lochkreis) – mit und ohne Öse dieselbe Flocke darunter
  const mit = await flockeBau({ seed: 3, aeste: 0 }), ohne = await flockeBau({ seed: 3, aeste: 0, oese: false });
  const R = 40, w = 3, h = w / 2, ra = DEKO.flockeRing(R, w).radius, d = Math.sqrt(ra * ra - h * h), xf = Math.sqrt(R * R - 0.16);
  nah(mit.volumen - ohne.volumen, 2.4 * (w * (R - d - (xf - h + 0.4)) - (h * h - 0.16) + Math.PI * ra * ra - (ra * ra * Math.acos(d / ra) - d * h) - Math.PI * 4), 1e-6, 1e-9);
});

await test(`[${kernArt}] Stern: Vorgabe, ohne Fase, große Fase an spitzen Zacken, 16 Zacken, Nadelstern ohne Öse`, async () => {
  await sternBau({});
  const ohne = await sternBau({ zacken: 6, durchmesser: 100, staerke: 3, fase: 0, oese: false });
  nah(ohne.volumen, 3 * vieleckFlaeche(fein(gut(DEKO.sternPlanen({ zacken: 6, durchmesser: 100, staerke: 3, fase: 0, oese: false })).plan.kontur)), 1e-4, 1e-8);
  await sternBau({ zacken: 3, innen: 0.2, fase: 5, staerke: 20 });
  await sternBau({ zacken: 16, innen: 0.9, durchmesser: 300, fase: 5, staerke: 20 });
  await sternBau({ zacken: 16, innen: 0.2, oese: false, fase: 5, staerke: 20 });
  await sternBau({ zacken: 16, innen: 0.2, oese: false, fase: 0, durchmesser: 20, staerke: 1.2 });
  await sternBau({ zacken: 5, durchmesser: 20, staerke: 20, fase: 5 });
  // Innenecken fast gerade (Innen/Außen ≈ cos(180°/Zacken)): ohne Rundung legte OpenCascade die Fase anders (Zufallsprobe)
  await sternBau({ zacken: 6, durchmesser: 168.8, innen: 0.88, staerke: 16.8, fase: 0.41, oese: false });
  for (const zacken of [3, 4, 5, 6])
    for (const dq of [-0.02, -0.002, 0, 0.002, 0.02]) {
      const w = { zacken, innen: Math.min(0.9, Math.cos(Math.PI / zacken) + dq), staerke: 6, fase: 1.2, oese: dq !== 0 };
      if (DEKO.sternPlanen(w).ok) await sternBau(w);
    }
});

await test(`[${kernArt}] Christbaumschmuck: jede Form mit Kappe, Extreme – Teile, Lage, Volumen, Hülle`, async () => {
  for (const form of DEKO.KUGEL_FORMEN) await kugelBau({ form });
  await kugelBau({ kappe: false });
  await kugelBau({ form: "zwiebel", durchmesser: 150, streckung: 2.5, hals: 6, spiel: 0 });
  await kugelBau({ form: "tropfen", durchmesser: 30, streckung: 2.5, hals: 6, spiel: 0.8 });
  await kugelBau({ form: "glocke", durchmesser: 30, streckung: 0.6, hals: 15 });
  await kugelBau({ form: "glocke", durchmesser: 150, streckung: 2.5, hals: 40 });
  await kugelBau({ form: "kugel", durchmesser: 150, hals: 40 });
});

await test(`[${kernArt}] Christbaumschmuck über die Brücke: der Klebe-Hinweis zur Kappe steht im Plan (Hinweis und Info-Zeile), ohne Kappe nicht; die gebaute Kappe hält den Hals nicht (Bohrung überall frei)`, async () => {
  const text = "Kappe mit einem Tropfen Kleber auf dem Hals sichern – sie rastet nicht ein", def = DEF.christbaumschmuck;
  const mit = await def.plan({ ...def.vorgaben() } as Parameter), ohne = await def.plan({ ...def.vorgaben(), kappe: false } as Parameter);
  assert.ok(mit.ok && ohne.ok);
  if (!mit.ok || !ohne.ok) return;
  assert.ok(mit.hinweise?.includes(text), JSON.stringify(mit.hinweise));
  assert.ok(mit.info?.some((i) => i.name === "Hinweis" && i.wert === text), JSON.stringify(mit.info));
  assert.ok(!(ohne.hinweise ?? []).some((h) => /Kleber/.test(h)) && !(ohne.info ?? []).some((i) => /Kleber/.test(i.wert)));
  // Punktproben in der gebauten Kappe (Vorgabe: Hals Ø 14 × 7,6, Spiel 0,2): wo der Hals sitzt – Radius 7 von der Öffnung
  // bis zur Halshöhe – ist überall Luft, die Wand beginnt erst bei 7,2. Nichts greift hinter den Hals: darum der Hinweis.
  await mitBau(def, {}, async (b) => {
    const kappe = b.teile[1].handle;
    for (const z of [0.05, 0.4, 1, 2, 3, 4, 5, 6, 7, 7.55])
      for (const grad of [0, 45, 90, 135, 180, 270]) {
        const p = (r: number): Vec3 => [r * Math.cos(grad * GRAD), r * Math.sin(grad * GRAD), z];
        assert.ok(!(await imKoerper(kappe, p(7))), `Kappe hält bei z ${z}, ${grad}°`);
        assert.ok(await imKoerper(kappe, p(7.3)), `Kappenwand fehlt bei z ${z}, ${grad}°`);
      }
  });
});
}

// Zufallsprobe: feste Seeds, Extreme zuerst; jeder Satz wird geplant (ok oder Absage mit Text) und, wenn ok, gebaut
async function probe(name: string, def: BeliebigerErzeuger, extreme: Werte[], zufaellig: (z: () => number) => Werte, bauen: (w: Werte) => Promise<unknown>, seed: number) {
  const z = DEKO.zufall(seed), saetze = [...extreme, ...Array.from({ length: PROBE - extreme.length }, () => zufaellig(z))];
  let gebaut = 0, abgesagt = 0;
  for (const w of saetze) {
    const r = await def.plan({ ...w } as unknown as Parameter);
    if (!r.ok) {
      // eine Absage ist fw.fehler mit Feld – ein Programmfehler käme ohne Feld und mit Code-Stelle über die Brücke
      assert.ok(r.fehler.length > 5 && r.feld && Object.hasOwn(def.vorgaben(), r.feld) && !/plugin\.js/.test(r.fehler), `${name}: Absage ohne Feld (${JSON.stringify(r)})`);
      abgesagt++;
      continue;
    }
    try {
      await bauen(w);
    } catch (e) {
      throw new Error(`${name} ${JSON.stringify(w)}: ${(e as Error).message}`);
    }
    gebaut++;
  }
  console.log(`  ${name}: ${saetze.length} Wertesätze, ${gebaut} gebaut, ${abgesagt} abgesagt`);
  assert.ok(gebaut >= Math.min(25, 0.8 * saetze.length), `${name}: nur ${gebaut} gebaut`);
}
const runden = (x: number, stellen = 2) => Math.round(x * 10 ** stellen) / 10 ** stellen;
if (stufe1) {
await test(`[${kernArt}] Zufallsprobe Schneeflocke (${PROBE} Wertesätze inkl. Extreme)`, () =>
  probe(
    "Schneeflocke",
    DEF.schneeflocke,
    [
      { durchmesser: 30, staerke: 1.2, stab: 1.2, aeste: 5, seed: 1, oese: true },
      { durchmesser: 250, staerke: 8, stab: 10, aeste: 5, seed: 9999, oese: true },
      { durchmesser: 30, staerke: 8, stab: 10, aeste: 0, seed: 9999, oese: false },
      { durchmesser: 250, staerke: 1.2, stab: 1.2, aeste: 5, seed: 2, oese: false },
      { durchmesser: 31, stab: 4.6, aeste: 5, seed: 500 },
    ],
    (z) => ({ durchmesser: runden(30 + 220 * z()), staerke: runden(1.2 + 6.8 * z()), stab: runden(1.2 + 8.8 * z() ** 2), aeste: Math.floor(6 * z()), seed: 1 + Math.floor(9999 * z()), oese: z() < 0.6 }),
    flockeBau,
    2026,
  ),
);
await test(`[${kernArt}] Zufallsprobe Stern (${PROBE} Wertesätze inkl. Extreme)`, () =>
  probe(
    "Stern",
    DEF.stern,
    [
      { zacken: 3, durchmesser: 20, innen: 0.2, staerke: 1.2, fase: 0, oese: true },
      { zacken: 16, durchmesser: 300, innen: 0.9, staerke: 20, fase: 5, oese: true },
      { zacken: 16, durchmesser: 20, innen: 0.9, staerke: 20, fase: 5, oese: false },
      { zacken: 3, durchmesser: 300, innen: 0.2, staerke: 1.2, fase: 5, oese: true },
      { zacken: 9, durchmesser: 20, innen: 0.55, staerke: 6, fase: 2.5, oese: false },
    ],
    (z) => ({ zacken: 3 + Math.floor(14 * z()), durchmesser: runden(20 + 280 * z()), innen: runden(0.2 + 0.7 * z()), staerke: runden(1.2 + 18.8 * z()), fase: runden(5 * z() ** 2), oese: z() < 0.6 }),
    sternBau,
    1224,
  ),
);
await test(`[${kernArt}] Zufallsprobe Christbaumschmuck (${PROBE} Wertesätze inkl. Extreme)`, () =>
  probe(
    "Christbaumschmuck",
    DEF.christbaumschmuck,
    [
      { form: "kugel", durchmesser: 30, hals: 6, kappe: true, spiel: 0 },
      { form: "zwiebel", durchmesser: 30, streckung: 0.6, hals: 15, kappe: true, spiel: 0.8 },
      { form: "tropfen", durchmesser: 150, streckung: 2.5, hals: 40, kappe: true, spiel: 0.8 },
      { form: "glocke", durchmesser: 30, streckung: 2.5, hals: 6, kappe: true, spiel: 0 },
      { form: "zwiebel", durchmesser: 150, streckung: 2.5, hals: 6, kappe: false },
    ],
    (z) => ({ form: DEKO.KUGEL_FORMEN[Math.floor(4 * z())], durchmesser: runden(30 + 120 * z()), streckung: runden(0.6 + 1.9 * z()), hals: runden(6 + 34 * z(), 1), kappe: z() < 0.7, spiel: runden(0.8 * z()) }),
    kugelBau,
    1225,
  ),
);
}

// ── Stufe 2 im Kern ──
// Volumen gegen den Plan: Glocke mit Durchbrüchen auf 2e-3 genau – die Schnittkurven der Prismen mit der Torusfläche
// nähert der Kern an (ein Loch allein trifft die Formel auf 4e-6, viele in EINEM Schnitt auf ~5e-4, in beiden Kernen
// gleich); Rippen (schräger Kreiszylinder am Kegel) auf 1e-6; sonst 2e-6 wie oben
const schirmBau = (werte: Werte) =>
  mitBau(DEF.lampenschirm, werte, async (b, roh) => {
    const p = roh as SchirmPlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), ["schirm"]);
    assert.ok(b.hinweise?.some((h) => /Nur LED-Leuchtmittel/.test(h)));
    return teilPruefen(b.teile[0], p.volumen, p.huelle, p.wand.form === "glocke" && p.muster ? 2e-3 : 2e-6);
  });
const windlichtBau = (werte: Werte) =>
  mitBau(DEF.windlicht, werte, async (b, roh) => {
    const p = roh as WindlichtPlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), ["windlicht"]);
    assert.ok(b.hinweise?.some((h) => /Nur LED-Teelichter/.test(h)));
    return teilPruefen(b.teile[0], p.volumen, p.huelle);
  });
const topfBau = (werte: Werte) =>
  mitBau(DEF.uebertopf, werte, async (b, roh) => {
    const p = roh as TopfPlan;
    assert.deepEqual(b.teile.map((t) => t.rolle), p.untersetzer ? ["topf", "untersetzer"] : ["topf"]);
    const t = await teilPruefen(b.teile[0], p.volumenTopf, p.huelleTopf, p.rippe ? 1e-6 : 2e-6);
    assert.deepEqual(b.teile[0].anordnung, p.anordnungTopf);
    const welt = { min: anwenden(b.teile[0].anordnung, t.min), max: anwenden(b.teile[0].anordnung, t.max) };
    if (p.untersetzer) {
      const u = await teilPruefen(b.teile[1], p.untersetzer.volumen, p.untersetzer.huelle);
      const umin = anwenden(b.teile[1].anordnung, u.min), umax = anwenden(b.teile[1].anordnung, u.max);
      nah(umin[0] - welt.max[0], 10, 2e-3);
      for (let a = 0; a < 3; a++) {
        welt.min[a] = Math.min(welt.min[a], umin[a]);
        welt.max[a] = Math.max(welt.max[a], umax[a]);
      }
    }
    for (let a = 0; a < 3; a++) {
      nah(welt.min[a], p.huelle.min[a], 2e-3);
      nah(welt.max[a], p.huelle.max[a], 2e-3);
    }
    return t;
  });

if (stufe2) {
  await test(`[${kernArt}] Lampenschirm: drei Formen, alle Muster, alle Aufnahmen – gültig, ein Körper, Volumen = Plan, Hülle = Plan`, async () => {
    // ohne Muster: Pappus exakt; Aufnahme mit drei Fenstern
    const glatt = await schirmBau({ form: "zylinder", unten: 100, hoehe: 80, muster: "ohne", aufnahme: "keine" });
    nah(glatt.volumen, Math.PI * (50 ** 2 - 48.4 ** 2) * 80, 1e-6, 1e-9);
    await schirmBau({ form: "glocke", unten: 200, oben: 120, hoehe: 150, muster: "ohne" });
    await schirmBau({ unten: 120, oben: 80, hoehe: 100, muster: "rauten", zelle: 24 });
    await schirmBau({ unten: 140, oben: 90, hoehe: 110, muster: "voronoi", zelle: 26, seed: 7, aufnahme: "e14" });
    await schirmBau({ form: "zylinder", unten: 110, hoehe: 120, muster: "schlitze", zelle: 16, aufnahme: "led" });
    await schirmBau({ form: "glocke", unten: 140, oben: 90, hoehe: 110, muster: "waben", zelle: 30, aufnahme: "keine" });
    await schirmBau({ form: "kegel", unten: 100, oben: 300, hoehe: 200, muster: "waben", zelle: 45, steg: 5, wand: 3 });
    await schirmBau({ oben: 60, unten: 120, hoehe: 90, muster: "schlitze", zelle: 20, rand: 0 }); // volle Scheibe, Rand nur Steg
    // gemeldete Würfe der Glocke (Prüfung teilte flache Bögen zu grob, 45°-Strecke unter 0,05 mm) und nachgemessener Ring
    await schirmBau({ form: "glocke", unten: 170, oben: 100, hoehe: 400, muster: "ohne" });
    await schirmBau({ form: "glocke", unten: 158, oben: 100, hoehe: 70 });
    await schirmBau({ form: "glocke", unten: 95, oben: 60, hoehe: 200, wand: 0.8, muster: "rauten", zelle: 30 });
    // Voronoi-Dach traf eine fast ebenso steile Kante (Knick 0,05°): ungültiger Körper, bis fast gerade Ecken wegfielen
    await schirmBau({ form: "kegel", unten: 300, oben: 20, hoehe: 140, wand: 1.2, muster: "voronoi", zelle: 45, steg: 1.2, rand: 0, aufnahme: "keine", seed: 4711 });
    // Voronoi-Zellen füllen das niedrige Band, ihre Seiten 0,002° geneigt: beide Kerne ließen 3 bzw. 7 von 14 Löchern weg
    // (Volumen 8 % bzw. 20 % zu groß), bis fast senkrechte Kanten genau senkrecht wurden
    await schirmBau({ form: "zylinder", unten: 314.58, oben: 371.16, hoehe: 52.8, wand: 3.38, muster: "voronoi", zelle: 57.24, steg: 6.03, rand: 4.49, aufnahme: "e14", seed: 6027 });
    const ring = await schirmBau({ unten: 140, oben: 90, hoehe: 100, muster: "ohne", fassung: 35 });
    assert.ok(ring.volumen > 0);
  });

  await test(`[${kernArt}] Umriss-Stufe: glatter Schirm bzw. glattes Gefäß aus dem Teil-Cache, Volumen = Plan ohne Muster`, async () => {
    const s = wb.sitzung();
    try {
      for (const [art, roh] of [["lampenschirm", gut(DEKO.schirmPlanen({})).plan], ["windlicht", gut(DEKO.windlichtPlanen({ durchmesser: 160, hoehe: 200 })).plan]] as const) {
        assert.equal(roh.vorschau, "umriss", `${art}: über ${DEKO.VORSCHAU_LOECHER} Durchbrüchen nur Umriss`);
        const r = await deko.leitung.bauen(art, roh, { kern, stufe: "umriss", cache: s, signal: new AbortController().signal });
        assert.equal(r.teile.length, 1);
        assert.equal(r.teile[0].geliehen, true, "der Umriss kommt aus dem Teil-Cache");
        const i = await info(r.teile[0].handle);
        assert.ok(i.gueltig && i.koerper === 1);
        nah(i.volumen, roh.volumenGlatt, 1e-6, 2e-6);
      }
    } finally {
      s.abgeben();
    }
  });

  await test(`[${kernArt}] Windlicht: rund und 3-/5-/6-/12-eckig, alle Muster, mit und ohne Ring`, async () => {
    const glatt = await windlichtBau({ muster: "ohne" });
    const T = DEKO.TEELICHT, ri = T.d / 2 + T.luft;
    nah(glatt.volumen, Math.PI * (40 ** 2 * 100 - 38.4 ** 2 * 98 + ((ri + T.wand) ** 2 - ri * ri) * T.hoehe), 1e-6, 1e-9);
    await windlichtBau({});
    await windlichtBau({ seiten: 6, muster: "rauten", zelle: 14 });
    await windlichtBau({ seiten: 5, muster: "voronoi", zelle: 16, seed: 3 });
    await windlichtBau({ seiten: 3, durchmesser: 140, hoehe: 60, muster: "schlitze", zelle: 12, teelicht: false });
    await windlichtBau({ seiten: 12, durchmesser: 160, hoehe: 70, muster: "waben", zelle: 20, wand: 3, boden: 4 });
    await windlichtBau({ durchmesser: 50, wand: 3, muster: "voronoi", zelle: 15 }); // Ring entfällt
  });

  await test(`[${kernArt}] Übertopf: rund und eckig, Füße, Riffel, Ablauf, Untersetzer – Teile, Lage, Volumen, Hülle`, async () => {
    const glatt = await topfBau({});
    const p = gut(DEKO.topfPlanen({})).plan;
    nah(glatt.volumen, kegelstumpf(p.ob, p.ot, 110) - kegelstumpf(p.ib, p.it, 110 - 2.4), 1e-6, 1e-9);
    await topfBau({ form: "vieleck", seiten: 6, untersetzer: true });
    await topfBau({ innen: 90, hoehe: 90, riffel: 24, fuesse: 3, ablauf: true });
    await topfBau({ form: "vieleck", seiten: 5, fuesse: 4, ablauf: true, untersetzer: true, konus: 12 });
    await topfBau({ riffel: 13, untersetzer: true, konus: 0 });
    await topfBau({ form: "vieleck", seiten: 12, innen: 200, hoehe: 60, fuesse: 6, konus: 20 });
  });

  // Zweite Prüfung (D1–D3): Sollwerte aus geschlossenen Formeln, Punktproben im gebauten Körper und Kollisionsproben
  await test(`[${kernArt}] Untersetzer zum Topf mit verstärktem Boden (rund und eckig): Mulde frei, Boden und Wand Material, Rand 12 mm, Volumen = Stumpf − Stumpf; der Topf steht darin ohne Kollision`, async () => {
    for (const [form, n] of [["rund", 0], ["vieleck", 6]] as const) {
      const soll = untersetzerSoll(n, 300, 40, 1.2, 1.2, 20), whu = 1.2 / Math.cos(30 * GRAD);
      await mitBau(DEF.uebertopf, { ...TOPF_GRENZFALL, form, seiten: 6 }, async (b) => {
        assert.deepEqual(b.teile.map((t) => t.rolle), ["topf", "untersetzer"]);
        const u = b.teile[1].handle, i = await info(u);
        assert.ok(i.gueltig && i.koerper === 1, `${form}: Untersetzer ungültig`);
        nah(i.volumen, soll.volumen, 1e-6, 2e-6);
        nah(i.min[2], 0, 2e-3);
        nah(i.max[2], 12, 2e-3); // rund ragte der Vollboden bis 12,35
        nah(i.min[1], -soll.ut, 2e-3); // Seite 0 liegt vorn (−Y), rund ohnehin
        // Punktproben längs der Normale der Seite 0 (Radius bzw. Inkreis a in der Höhe z)
        const auf = (a: number, z: number): Vec3 => [0, -a, z];
        const innen = (z: number) => soll.fi + (z - 1.2) * soll.tu;
        const proben: [string, Vec3, boolean][] = [
          ["Mulde, Mitte knapp unter dem Rand", [0, 0, 11.5], false],
          ["Mulde, Mitte knapp über dem Boden", [0, 0, 1.5], false],
          ["Mulde, an der Innenwand", auf(innen(6) - 0.3, 6), false],
          ["Boden, Mitte", [0, 0, 0.6], true],
          ["Boden, unter der Innenkante", auf(soll.fi, 0.6), true],
          ["Wand, Mitte", auf(innen(6) + whu / 2, 6), true],
          ["außen neben der Wand", auf(innen(6) + whu + 0.3, 6), false],
        ];
        for (const [name, p, material] of proben) assert.equal(await imKoerper(u, p), material, `${form}: ${name}`);
        // Kollisionsprobe: der Topf 1 mm über dem Muldenboden (Boden 1,2 + 1) – der nächste Abstand ist genau dieser 1 mm
        const topf = (await kern.anfrage("einbacken", { handle: b.teile[0].handle, matrix: DEKO.verschiebung([0, 0, 2.2]) })).handle;
        const m = await kern.anfrage("messen", { a: { handle: topf }, b: { handle: u } });
        assert.ok(!m.innen, `${form}: der Topf steckt im Untersetzer`);
        nah(m.abstand, 1, 1e-4);
        await kern.anfrage("freigeben", { handles: [topf] });
      });
    }
  });

  await test(`[${kernArt}] Windlicht: breite Löcher auf Höhe des Zentrierrings lassen den Ring stehen – Ring-Volumen π(ra² − ri²)·h, Punktproben im Ring, Volumen = Gefäß + Ring − Löcher (geschlossen)`, async () => {
    const T = DEKO.TEELICHT, ri = 19.75, ra = 21.35, vRing = Math.PI * (ra * ra - ri * ri) * 4;
    [T.d / 2 + T.luft, T.d / 2 + T.luft + T.wand, T.hoehe].forEach((x, k) => nah(x, [ri, ra, 4][k], 1e-12));
    const faelle: [Werte, Vec3[]][] = [
      // der gemeldete Fall: drei Rauten, Werkzeug ab Radius 11,85 – nahm bei [20.5, 0, 3] vom Ring weg (24,5 mm³)
      [{ durchmesser: 50, hoehe: 53, wand: 0.8, boden: 1, muster: "rauten", zelle: 60, steg: 1.2, rand: 0, teelicht: true }, [[20.5, 0, 3], [20.5, 0, 4.5], [-10.25, 17.754, 4.5], [-10.25, -17.754, 3]]],
      // Voronoi: zwei von drei Werkzeugen reichten in den Ring (122 mm³, 15 % des Rings)
      [{ durchmesser: 55, hoehe: 63, wand: 1.3, boden: 3.5, muster: "voronoi", zelle: 40, steg: 2.3, rand: 2, seed: 5812, teelicht: true }, []],
    ];
    for (const [w, punkte] of faelle)
      await mitBau(DEF.windlicht, w, async (b, roh) => {
        const p = roh as WindlichtPlan, m = p.muster!, R = Number(w.durchmesser) / 2, ai = R - Number(w.wand), bo = Number(w.boden), H = Number(w.hoehe);
        // der Fall prüft, was er soll: ein Werkzeug beginnt innerhalb des Rings und auf seiner Höhe
        const amRing = m.gruppen.filter((g) => g.rho0 < ra && Math.min(...g.profil.map((q) => q[1])) < bo + 4);
        assert.ok(p.ring && amRing.length > 0, `${JSON.stringify(w)}: kein Werkzeug am Ring`);
        const h = b.teile[0].handle, i = await info(h);
        assert.ok(i.gueltig && i.koerper === 1);
        // Ring im gebauten Körper: Schnitt mit dem Rohr ri … ra über dem Boden
        const aussen = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, bo], achse: [0, 0, 1], radius: ra, hoehe: 4 } })).koerper;
        const innen = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, bo - 1], achse: [0, 0, 1], radius: ri, hoehe: 6 } })).koerper;
        const rohr = (await kern.anfrage("boolean", { art: "abziehen", ziel: aussen, werkzeuge: [innen] })).koerper;
        const schnitt = (await kern.anfrage("boolean", { art: "schneiden", ziel: h, werkzeuge: [rohr] })).koerper;
        nah((await info(schnitt)).volumen, vRing, 1e-6, 2e-6);
        await kern.anfrage("freigeben", { handles: [aussen, innen, rohr, schnitt] });
        // Punktproben: Ringmitte im Azimut jedes Werkzeugs, das hineinreichte, knapp über dessen Unterkante
        const rm = (ri + ra) / 2;
        const proben = [...punkte, ...amRing.flatMap((g) => g.kopien.map(([phi]): Vec3 => [rm * Math.cos(phi), rm * Math.sin(phi), Math.min(bo + 3.7, Math.max(bo, Math.min(...g.profil.map((q) => q[1]))) + 0.4)]))];
        for (const q of proben) assert.ok(await imKoerper(h, q), `${JSON.stringify(w)}: Ring fehlt bei ${q}`);
        // Volumen geschlossen: Gefäß + Ring − Löcher in der Zylinderwand (Stammfunktion, unabhängig vom Plan)
        const loecher = m.gruppen.reduce((s, g) => s + lochZylinder(g.profil, R, ai) * g.kopien.length, 0);
        nah(i.volumen, Math.PI * (R * R * H - ai * ai * (H - bo)) + vRing - loecher, 1e-6, 2e-6);
      });
  });

  await test(`[${kernArt}] Kegel mit fast gleichen Ø: der Kern baut den geplanten Zylinder (π(R² − (R − w)²)·H, zwei Zylinderflächen), knapp über der Grenze einen Kegel (Stumpf − Stumpf, keine Zylinderfläche)`, async () => {
    const glatt = (unten: number, oben: number, hoehe: number) => schirmBau({ form: "kegel", unten, oben, hoehe, muster: "ohne", aufnahme: "keine" });
    // Δr 0,008 bei H 400 und 0,002 bei H 30: der Kern nähme die Wand als Zylinder mit dem Radius eines Endes (bis 0,33 %
    // neben dem Plan); Δr 0,005 bei H 30: zwischen der Grenze des Kerns (0,0024) und der des Plans (0,0077) – bisher Kegel
    for (const [unten, oben, hoehe] of [[400, 399.984, 400], [400, 400, 400], [60, 60.004, 30], [60, 60.01, 30]]) {
      const i = await glatt(unten, oben, hoehe), R = Math.min(unten, oben) / 2;
      nah(i.volumen, Math.PI * (R * R - (R - 1.6) ** 2) * hoehe, 1e-6, 1e-8);
      assert.deepEqual([i.flaechen.filter((f) => f.typ === "zylinder").length, i.flaechen.length], [2, 4], `Ø ${unten}/${oben} × ${hoehe}`);
    }
    // knapp über der Grenze des Plans (√(2e-6·H): 0,0283 bei H 400, 0,0077 bei H 30) baut der Kern noch sicher Kegelflächen
    for (const [unten, oben, hoehe] of [[400, 399.94, 400], [60, 60.02, 30]]) {
      const i = await glatt(unten, oben, hoehe), r1 = Math.min(unten, oben) / 2, r2 = Math.max(unten, oben) / 2, wc = 1.6 * Math.hypot(1, (r2 - r1) / hoehe);
      nah(i.volumen, kegelstumpf(r1, r2, hoehe) - kegelstumpf(r1 - wc, r2 - wc, hoehe), 1e-6, 1e-8);
      assert.deepEqual([i.flaechen.filter((f) => f.typ === "zylinder").length, i.flaechen.length], [0, 4], `Ø ${unten}/${oben} × ${hoehe}`);
    }
  });

  // Zufallsprobe mit Kostenbremse: zufällige Sätze mit mehr als 160 Durchbrüchen werden neu gezogen (die großen Pläne
  // prüft der reine Teil); die Extreme sind so gewählt, dass sie bezahlbar bleiben
  async function probe2(name: string, def: BeliebigerErzeuger, loecher: (w: Werte) => number, extreme: Werte[], zufaellig: (z: () => number) => Werte, bauen: (w: Werte) => Promise<unknown>, seed: number) {
    const z = DEKO.zufall(seed), saetze = [...extreme];
    let neu = 0;
    while (saetze.length < PROBE) {
      const w = zufaellig(z);
      if (loecher(w) > 160) neu++;
      else saetze.push(w);
    }
    let gebaut = 0, abgesagt = 0;
    for (const w of saetze) {
      const r = await def.plan({ ...w } as unknown as Parameter);
      if (!r.ok) {
        assert.ok(r.fehler.length > 5 && r.feld && Object.hasOwn(def.vorgaben(), r.feld) && !/plugin\.js/.test(r.fehler), `${name}: Absage ohne Text oder Feld (${JSON.stringify(r)})`);
        abgesagt++;
        continue;
      }
      try {
        await bauen(w);
      } catch (e) {
        throw new Error(`${name} ${JSON.stringify(w)}: ${(e as Error).message}`);
      }
      gebaut++;
      if (gebaut % 6 === 0) await wb.leeren();
    }
    console.log(`  ${name}: ${saetze.length} Wertesätze, ${gebaut} gebaut, ${abgesagt} abgesagt, ${neu} zu teure neu gezogen`);
    assert.ok(gebaut >= Math.min(25, 0.8 * saetze.length), `${name}: nur ${gebaut} gebaut`);
  }
  const anzahlVon = (r: Planung<{ muster: Muster | null }>) => (r.ok && r.plan.muster ? r.plan.muster.anzahl : 0);
  const wahl = <T,>(z: () => number, liste: readonly T[]) => liste[Math.floor(z() * liste.length)];

  await test(`[${kernArt}] Zufallsprobe Lampenschirm (${PROBE} Wertesätze inkl. Extreme)`, () =>
    probe2(
      "Lampenschirm",
      DEF.lampenschirm,
      (w) => anzahlVon(DEKO.schirmPlanen(w)),
      [
        { form: "zylinder", unten: 40, oben: 20, hoehe: 30, wand: 0.8, muster: "waben", zelle: 8, steg: 1.2, rand: 0, aufnahme: "led", seed: 1 },
        { form: "kegel", unten: 400, oben: 200, hoehe: 400, wand: 5, muster: "schlitze", zelle: 60, steg: 10, rand: 60, aufnahme: "e27", seed: 9999 },
        { form: "glocke", unten: 60, oben: 40, hoehe: 30, wand: 5, muster: "rauten", zelle: 60, steg: 10, rand: 60, aufnahme: "keine", seed: 1 },
        { form: "glocke", unten: 400, oben: 20, hoehe: 400, wand: 0.8, muster: "ohne", zelle: 8, steg: 1.2, rand: 0, aufnahme: "keine", seed: 1 },
        { form: "kegel", unten: 40, oben: 400, hoehe: 30, wand: 5, muster: "voronoi", zelle: 60, steg: 10, rand: 0, aufnahme: "e14", seed: 9999 },
        { form: "kegel", unten: 300, oben: 20, hoehe: 140, wand: 1.2, muster: "voronoi", zelle: 45, steg: 1.2, rand: 0, aufnahme: "keine", seed: 4711 },
        // gemeldete Würfe: Glocke (Profilprüfung), Lochraster am schmalen Ende
        { form: "glocke", unten: 170, oben: 100, hoehe: 400, muster: "ohne", aufnahme: "e27" },
        { form: "glocke", unten: 158, oben: 100, hoehe: 70, fassung: 31.5 },
        { form: "kegel", unten: 40, oben: 20, hoehe: 30, wand: 5, muster: "schlitze", zelle: 60, steg: 10, rand: 0, aufnahme: "keine" },
      ],
      (z) => ({ form: wahl(z, ["zylinder", "kegel", "glocke"]), unten: runden(40 + 360 * z()), oben: runden(20 + 380 * z()), hoehe: runden(30 + 370 * z()), wand: runden(0.8 + 4.2 * z(), 1), muster: wahl(z, DEKO.MUSTER), zelle: runden(8 + 52 * z(), 1), steg: runden(1.2 + 8.8 * z() ** 2, 1), rand: runden(60 * z() ** 2, 1), aufnahme: wahl(z, ["keine", "e27", "e14", "led"]), fassung: z() < 0.7 ? 0 : runden(10 + 70 * z(), 1), seed: 1 + Math.floor(9999 * z()) }),
      schirmBau,
      2027,
    ),
  );
  await test(`[${kernArt}] Zufallsprobe Windlicht (${PROBE} Wertesätze inkl. Extreme)`, () =>
    probe2(
      "Windlicht",
      DEF.windlicht,
      (w) => anzahlVon(DEKO.windlichtPlanen(w)),
      [
        { durchmesser: 50, hoehe: 40, seiten: 0, wand: 0.8, boden: 1, muster: "waben", zelle: 8, steg: 1.2, rand: 0, seed: 1, teelicht: true },
        { durchmesser: 200, hoehe: 250, seiten: 12, wand: 5, boden: 6, muster: "rauten", zelle: 60, steg: 10, rand: 60, seed: 1, teelicht: true },
        { durchmesser: 200, hoehe: 40, seiten: 3, wand: 0.8, boden: 6, muster: "voronoi", zelle: 60, steg: 1.2, rand: 0, seed: 9999, teelicht: false },
        { durchmesser: 50, hoehe: 250, seiten: 3, wand: 5, boden: 1, muster: "schlitze", zelle: 8, steg: 10, rand: 60, seed: 1, teelicht: false },
        { durchmesser: 120, hoehe: 100, seiten: 2, wand: 1.6, boden: 2, muster: "ohne", zelle: 18, steg: 2.4, rand: 10, seed: 1, teelicht: true },
        // gemeldeter Wurf: eine Spalte, Raute zu schmal
        { durchmesser: 50, seiten: 12, wand: 1.6, muster: "rauten", steg: 4, teelicht: true },
      ],
      (z) => ({ durchmesser: runden(50 + 150 * z()), hoehe: runden(40 + 210 * z()), seiten: wahl(z, [0, 0, 3, 4, 5, 6, 8, 12]), wand: runden(0.8 + 4.2 * z(), 1), boden: runden(1 + 5 * z(), 1), muster: wahl(z, DEKO.MUSTER), zelle: runden(8 + 52 * z(), 1), steg: runden(1.2 + 8.8 * z() ** 2, 1), rand: runden(60 * z() ** 2, 1), seed: 1 + Math.floor(9999 * z()), teelicht: z() < 0.6 }),
      windlichtBau,
      2028,
    ),
  );
  await test(`[${kernArt}] Zufallsprobe Übertopf (${PROBE} Wertesätze inkl. Extreme)`, () =>
    probe2(
      "Übertopf",
      DEF.uebertopf,
      () => 0,
      [
        { form: "rund", seiten: 5, innen: 40, hoehe: 40, wand: 1.2, boden: 1.2, konus: 0, ablauf: true, fuesse: 3, riffel: 60, untersetzer: true },
        { form: "vieleck", seiten: 12, innen: 300, hoehe: 300, wand: 6, boden: 6, konus: 20, ablauf: true, fuesse: 6, riffel: 0, untersetzer: true },
        { form: "vieleck", seiten: 5, innen: 40, hoehe: 300, wand: 1.2, boden: 1.2, konus: 20, ablauf: false, fuesse: 0, riffel: 60, untersetzer: false },
        { form: "rund", seiten: 12, innen: 300, hoehe: 40, wand: 6, boden: 6, konus: 20, ablauf: true, fuesse: 6, riffel: 60, untersetzer: true },
        { form: "rund", seiten: 6, innen: 120, hoehe: 110, wand: 2, boden: 2.4, konus: 6, ablauf: false, fuesse: 1, riffel: 1, untersetzer: false },
      ],
      (z) => ({ form: wahl(z, ["rund", "vieleck"]), seiten: 5 + Math.floor(8 * z()), innen: runden(40 + 260 * z()), hoehe: runden(40 + 260 * z()), wand: runden(1.2 + 4.8 * z(), 1), boden: runden(1.2 + 4.8 * z(), 1), konus: runden(20 * z(), 1), ablauf: z() < 0.5, fuesse: wahl(z, [0, 0, 3, 4, 5, 6]), riffel: z() < 0.5 ? 0 : Math.floor(61 * z()), untersetzer: z() < 0.4 }),
      topfBau,
      2029,
    ),
  );
}

// Ein Bau in eigener Sitzung (Teil-Cache) – für Tests, die alle Teile brauchen
async function alleTeile<T>(def: BeliebigerErzeuger, werte: Werte, f: (b: BauErgebnis) => Promise<T>, sitzung = wb.sitzung(), abgeben = true): Promise<T> {
  const geplant = await def.plan({ ...def.vorgaben(), ...werte } as Parameter);
  if (!geplant.ok) assert.fail(`${def.art}: ${geplant.fehler}`);
  try {
    return await f(await def.bauen(kern, geplant.plan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} }));
  } finally {
    if (abgeben) sitzung.abgeben();
  }
}
// Größter Überhang eines Körpers über sein Anzeige-Netz, α = asin(−n_z) gegen die Senkrechte; Dreiecke ganz auf dem Boden
// zählen nicht. Je Dreieck zählt der kleinere von zwei Werten: aus seinen Eckpunkt-Normalen (die steilste; auf gekrümmten
// Flächen exakt, an der Spitze eines Kegels aber nicht bestimmt – der native Kern liefert dort eine beliebige, gemessen
// 57° am 45°-Innendach der Kappe) und aus der Dreiecksnormale (auf Ebenen exakt, auf gekrümmten Flächen eine Sehne –
// im nativen Netz der Kappe 45,3° am 45°-Kegel). Ein echter Überhang zeigt sich in beiden.
async function ueberhang(h: Handle) {
  const t0 = performance.now();
  const netz = await kern.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
  const ms = performance.now() - t0;
  const P = netz.positionen, N = netz.normalen, I = netz.indizes;
  const winkel = (nz: number) => (nz < 0 ? Math.asin(Math.min(1, -nz)) / GRAD : 0);
  let max = 0, wo: number[] = [];
  for (let k = 0; k < I.length; k += 3) {
    const ecken = [I[k], I[k + 1], I[k + 2]];
    if (ecken.every((e) => P[3 * e + 2] < 0.01)) continue;
    const [a, b, c] = ecken.map((e) => [P[3 * e], P[3 * e + 1], P[3 * e + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const lg = Math.hypot(g[0], g[1], g[2]);
    if (lg < 1e-12) continue;
    const m = [0, 1, 2].map((i) => ecken.reduce((s, e) => s + N[3 * e + i], 0));
    const dreieck = winkel(((g[0] * m[0] + g[1] * m[1] + g[2] * m[2] < 0 ? -1 : 1) * g[2]) / lg);
    const ecke = Math.max(...ecken.map((e) => winkel(N[3 * e + 2] / (Math.hypot(N[3 * e], N[3 * e + 1], N[3 * e + 2]) || 1))));
    if (Math.min(dreieck, ecke) > max) {
      max = Math.min(dreieck, ecke);
      wo = a.map((x) => +x.toFixed(2));
    }
  }
  return { max, wo, ms, dreiecke: I.length / 3 };
}

await test(`[${kernArt}] Überhang über das Netz höchstens 45° (Boden ausgenommen): jede Art, Waben, Voronoi am Bandrand und in Spalten`, async () => {
  const faelle: [string, Werte][] = [
    ["schneeflocke", {}],
    ["stern", { fase: 1.5 }],
    ["christbaumschmuck", { form: "zwiebel" }],
    ["lampenschirm", { unten: 140, oben: 90, hoehe: 110, zelle: 22 }],
    ["lampenschirm", { unten: 140, oben: 90, hoehe: 110, muster: "voronoi", zelle: 22, seed: 99, rand: 0 }],
    ["lampenschirm", { form: "glocke", unten: 130, oben: 80, hoehe: 100, muster: "schlitze", zelle: 14 }],
    ["windlicht", { durchmesser: 200, hoehe: 250, seiten: 8, muster: "voronoi", zelle: 60 }],
    ["windlicht", { durchmesser: 120, hoehe: 120, muster: "voronoi", zelle: 24, rand: 0 }],
    ["windlicht", { seiten: 6, zelle: 16 }],
    ["uebertopf", { fuesse: 4, riffel: 18, untersetzer: true, ablauf: true }],
    ["uebertopf", { form: "vieleck", seiten: 7, fuesse: 3 }],
  ];
  const zeilen: string[] = [];
  for (const [art, w] of faelle) {
    if (!(art in DEF_STUFE)) continue;
    await alleTeile(DEF[art as keyof typeof DEF], w, async (b) => {
      for (const t of b.teile) {
        const u = await ueberhang(t.handle);
        assert.ok(u.max <= 45.05, `${art} ${JSON.stringify(w)} ${t.rolle}: Überhang ${u.max.toFixed(2)}° bei ${u.wo}`);
        zeilen.push(`${t.rolle} ${u.max.toFixed(1)}°`);
      }
    });
  }
  console.log(`  ${zeilen.join(", ")}`);
});

await test(`[${kernArt}] Teil-Cache: ein geänderter Parameter gibt einen neuen Körper, derselbe Plan denselben (je Art)`, async () => {
  const faelle: [string, Werte, Werte][] = [
    ["schneeflocke", {}, { staerke: 3 }],
    ["schneeflocke", {}, { seed: 8 }],
    ["stern", {}, { fase: 0.5 }],
    ["christbaumschmuck", {}, { spiel: 0.4 }],
    ["lampenschirm", { unten: 120, oben: 80, hoehe: 100, muster: "rauten", zelle: 40 }, { rand: 16 }],
    ["lampenschirm", { unten: 120, oben: 80, hoehe: 100, muster: "ohne" }, { fassung: 35 }],
    ["windlicht", { muster: "rauten", zelle: 30 }, { steg: 3 }],
    ["uebertopf", {}, { ablauf: true }],
  ];
  const volumen = async (b: BauErgebnis) => {
    let v = 0;
    for (const t of b.teile) v += (await info(t.handle)).volumen;
    return v;
  };
  for (const [art, a, aenderung] of faelle) {
    if (!(art in DEF_STUFE)) continue;
    const def = DEF[art as keyof typeof DEF], s = wb.sitzung();
    try {
      const bau = (w: Werte) => alleTeile(def, w, async (b) => ({ handles: b.teile.map((t) => t.handle), volumen: await volumen(b) }), s, false);
      const x = await bau(a), y = await bau({ ...a, ...aenderung }), x2 = await bau(a);
      assert.deepEqual(x2.handles, x.handles, `${art}: gleicher Plan, gleicher Körper`);
      assert.ok(y.handles.some((h, i) => h !== x.handles[i]), `${art} ${JSON.stringify(aenderung)}: alter Körper aus dem Cache`);
      assert.ok(Math.abs(y.volumen - x.volumen) > 1e-3, `${art} ${JSON.stringify(aenderung)}: Volumen unverändert`);
    } finally {
      s.abgeben();
    }
  }
});

if (stufe2) {
  // Voronoi auf der Zylinderwand: das Anzeige-Netz wuchs mit der dritten Potenz der Lochzahl (8 min bei 792 Löchern) –
  // höchstens VORONOI_ZYLINDER_MAX Durchbrüche halten es bei wenigen Sekunden. Auch ein Kegel mit gleichen Ø ist eine
  // Zylinderwand: bisher galten für ihn 400 (395 Durchbrüche auf Ø 400 × 400: Netz 21 s WASM, 12 s nativ)
  await test(`[${kernArt}] Netzzeit („anzeige“) der größten Voronoi-Muster auf der Zylinderwand (150 Durchbrüche) – Windlicht, Zylinder und Kegel mit gleichen Ø`, async () => {
    assert.equal(DEKO.VORONOI_ZYLINDER_MAX, 150);
    const zeilen: string[] = [];
    for (const [art, w] of [["windlicht", { durchmesser: 200, hoehe: 250, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0 }], ["lampenschirm", { form: "zylinder", unten: 400, hoehe: 400, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0, aufnahme: "keine" }], ["lampenschirm", { form: "kegel", unten: 200, oben: 200, hoehe: 250, muster: "voronoi", zelle: 8, steg: 1.2, rand: 0, aufnahme: "keine" }]] as const) {
      const n = (art === "windlicht" ? DEKO.windlichtPlanen(w) : DEKO.schirmPlanen(w)) as Planung<{ muster: Muster | null }>;
      const loecher = gut(n).plan.muster!.anzahl;
      assert.ok(loecher > 100 && loecher <= 150, `${art} ${JSON.stringify(w)}: ${loecher} Durchbrüche`);
      await alleTeile(DEF[art], w, async (b) => {
        // die Wand ist im Kern eine Zylinderfläche (außen und innen) – für sie gilt die Grenze
        assert.ok((await info(b.teile[0].handle)).flaechen.filter((f) => f.typ === "zylinder").length >= 2, `${art}: keine Zylinderwand`);
        const u = await ueberhang(b.teile[0].handle);
        zeilen.push(`${art}${"form" in w ? ` (${w.form})` : ""} ${loecher} Löcher: Netz ${u.ms.toFixed(0)} ms (${u.dreiecke} Dreiecke)`);
        assert.ok(u.ms < 30000, `${art}: Netz ${u.ms} ms`);
      });
    }
    console.log(`  ${zeilen.join(" · ")}`);
  });
}

if (stufe2 && process.argv.includes("--gross")) {
  await test(`[${kernArt}] Große Muster nahe LOECHER_MAX (${DEKO.LOECHER_MAX}): gültig, Volumen = Plan, Bau- und Netzzeit`, async () => {
    const zeilen: string[] = [];
    for (const [art, w] of [["lampenschirm", { unten: 400, oben: 300, hoehe: 400, zelle: 8, steg: 1.2, rand: 0 }], ["lampenschirm", { form: "glocke", unten: 300, oben: 160, hoehe: 250, muster: "voronoi", zelle: 12 }], ["windlicht", { durchmesser: 200, hoehe: 250, seiten: 12, muster: "rauten", zelle: 8, steg: 1.2, rand: 0 }]] as const) {
      const r = gut((art === "windlicht" ? DEKO.windlichtPlanen(w) : DEKO.schirmPlanen(w)) as Planung<{ muster: Muster | null; volumen: number }>);
      const geplant = await DEF[art].plan({ ...DEF[art].vorgaben(), ...w } as Parameter);
      assert.ok(geplant.ok);
      const frisch = new Werkzeugbau(kern, { lebend: () => [] }), sitzung = frisch.sitzung();
      const t0 = performance.now();
      const bau = await DEF[art].bauen(kern, geplant.ok ? geplant.plan : null, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} });
      const ms = performance.now() - t0;
      const i = await info(bau.teile[0].handle);
      assert.ok(i.gueltig && i.koerper === 1);
      nah(i.volumen, r.plan.volumen, 1e-6, "form" in w && w.form === "glocke" ? 2e-3 : 2e-6);
      const u = await ueberhang(bau.teile[0].handle);
      sitzung.abgeben();
      await frisch.leeren();
      zeilen.push(`${art} ${JSON.stringify(w)}: ${r.plan.muster!.anzahl} Durchbrüche, Bau ${(ms / 1000).toFixed(1)} s, Netz ${(u.ms / 1000).toFixed(1)} s`);
    }
    console.log(`  ${zeilen.join("\n  ")}`);
  });
}

await test(`[${kernArt}] Abbruch vor dem Bau: Absage, kein Handle belegt`, async () => {
  for (const def of Object.values(DEF_STUFE)) {
    const werte = {};
    const geplant = await def.plan({ ...werte } as unknown as Parameter);
    assert.ok(geplant.ok);
    const c = new AbortController();
    c.abort();
    const hs: Handle[] = [];
    const sitzung = wb.sitzung();
    try {
      await assert.rejects(() => def.bauen(kern, geplant.plan, { signal: c.signal, cache: sitzung, belegen: (h) => hs.push(h) }));
    } finally {
      sitzung.abgeben();
    }
    assert.deepEqual(hs, []);
  }
});

// Grenzen je Art: die Weihnachts-Teile und der Übertopf in Sekunden; Lampenschirm (234 Waben) und Windlicht (52) schneiden
// ihre Durchbrüche in EINEM abziehen – das dauert im nativen Kern deutlich länger als in WASM (gemessen ~11 s / ~4 s)
const BAUZEIT: Record<string, number> = { schneeflocke: 5000, stern: 5000, christbaumschmuck: 5000, lampenschirm: 60000, windlicht: 10000, uebertopf: 5000 };
await test(`[${kernArt}] Bauzeit der Vorgaben (ohne Cache)`, async () => {
  const zeiten: string[] = [];
  for (const [art, def] of Object.entries(DEF_STUFE)) {
    const name = def.name;
    const geplant = await def.plan({ ...def.vorgaben() } as Parameter);
    assert.ok(geplant.ok);
    const frisch = new Werkzeugbau(kern, { lebend: () => [] }), sitzung = frisch.sitzung();
    const t0 = performance.now();
    const bau = await def.bauen(kern, geplant.plan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} });
    const ms = performance.now() - t0;
    for (const t of bau.teile) assert.ok((await info(t.handle)).gueltig);
    sitzung.abgeben();
    await frisch.leeren();
    zeiten.push(`${name} ${ms.toFixed(0)} ms`);
    assert.ok(ms < BAUZEIT[art], `${name} ${ms} ms`);
  }
  console.log(`  Bauzeit Vorgabe (${kernArt}): ${zeiten.join(", ")}`);
});

await wb.leeren(); // vor dem Aufräumen des Kerns (aufraeumen {lebend: []} gäbe sonst Cache-Handles frei)
await kern.anfrage("aufraeumen", { lebend: [] });

// ── 3. Erzeuger-Rahmen: dieselben Antworten wie Fern/Panel ──────────────────────────────────────────────────────

Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
const Z = await import("../src/app/zustand.ts");
const RA = await import("../src/befehle/rahmen.ts");
const B = await import("../src/befehle/register.ts");
const A = await import("../src/erzeuger/ablauf.ts");
const { antwortAuslegen } = await import("../src/fern/antwort.ts");
Z.kernSetzen(kern);
if (!B.befehl("erzeuger.bearbeiten")) B.befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Parameter ändern", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "", suchbegriffe: [] });
A.erzeugerBearbeitenAnmelden();
type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const objekte = () => [...Z.zustand.peek().szene.objekte.values()].filter((o): o is Koerper => o.art === "koerper");
async function warte(f: () => boolean, text: string) {
  const ende = Date.now() + 60000;
  while (!f()) {
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung ${text}: ${RA.meldung.peek()?.text}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
async function bedienen(id: string, texte: readonly SkriptAntwort[], o: { quelle?: "fern"; parameter?: unknown } = {}) {
  const lauf = RA.starten(id, o);
  for (const text of texte) {
    await warte(() => RA.anforderung.peek() !== null || !RA.aktiv.peek(), "Anforderung");
    const frage = RA.anforderung.peek();
    assert.ok(frage, `${id} vorzeitig beendet: ${RA.meldung.peek()?.text}`);
    const a = antwortAuslegen(text, frage);
    assert.ok(a.ok, `${String(text)}: ${a.ok ? "" : a.grund}`);
    RA.antworten(a.antwort);
    await warte(() => RA.anforderung.peek() !== frage || !RA.aktiv.peek(), "Antwort");
  }
  const r = await lauf;
  assert.equal(r.status, "fertig", JSON.stringify(r));
  assert.ok(!r.abgelehnt, JSON.stringify(r));
  return r;
}
const leeren = () => Z.uebernehmen("Leeren", { szene: { ...Z.zustand.peek().szene, objekte: new Map() }, auswahl: { objekte: [], teile: [] } });
const welt = async (o: { handle: Handle; platzierung: number[] }) => {
  const i = await info(o.handle);
  return { volumen: i.volumen, min: anwenden(o.platzierung, i.min), max: anwenden(o.platzierung, i.max) };
};

await test(`[${kernArt}] Beispiele aller Arten über den echten Befehl (wie per Fern): Anzahl, Volumen, Hülle`, async () => {
  for (const def of Object.values(DEF_STUFE)) {
    const beispiele = B.befehl(def.befehl)!.skript!.beispiele;
    assert.ok(beispiele.length >= 2);
    for (const bsp of beispiele) {
      leeren();
      await bedienen(def.befehl, bsp.antworten, { quelle: "fern" });
      const neu = objekte();
      assert.equal(neu.length, bsp.erwartet!.neu, bsp.ergebnis);
      let v = 0;
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const o of neu) {
        const w = await welt(o);
        v += w.volumen;
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], w.min[k]);
          max[k] = Math.max(max[k], w.max[k]);
        }
        assert.equal(o.erzeuger?.art, def.art);
        assert.deepEqual(o.erzeuger?.plugin, { id: "deko", name: "Deko", version: "1.0.0" });
      }
      nah(v, bsp.erwartet!.volumen!, 1e-6, 2e-6);
      for (let k = 0; k < 3; k++) {
        nah(min[k], bsp.erwartet!.min![k], 2e-3);
        nah(max[k], bsp.erwartet!.max![k], 2e-3);
      }
    }
  }
});

if (stufe1) {
let sternId = "";
await test(`[${kernArt}] Stern: Parameter ändern erhält Id und Lage, ein Schritt, Undo/Redo`, async () => {
  leeren();
  await bedienen(DEF.stern.befehl, ["fertig"], { quelle: "fern" });
  const alt = objekte()[0];
  sternId = alt.id;
  nah((await info(alt.handle)).volumen, gut(DEKO.sternPlanen({})).plan.volumen, 1e-6, 2e-6);
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["staerke=6", "fertig"], { parameter: { id: alt.id } });
  const neu = objekte()[0];
  assert.equal(objekte().length, 1);
  assert.equal(neu.id, alt.id);
  assert.deepEqual(neu.platzierung, alt.platzierung);
  assert.equal(neu.erzeuger!.parameter.staerke, 6);
  nah((await info(neu.handle)).volumen, gut(DEKO.sternPlanen({ staerke: 6 })).plan.volumen, 1e-6, 2e-6);
  Z.rueckgaengig();
  assert.equal(objekte()[0].erzeuger!.parameter.staerke, 4);
  nah((await info(objekte()[0].handle)).volumen, gut(DEKO.sternPlanen({})).plan.volumen, 1e-6, 2e-6);
  Z.wiederholen();
  assert.equal(objekte()[0].erzeuger!.parameter.staerke, 6);
});

await test(`[${kernArt}] Esc nach einer Änderung: Szene unverändert`, async () => {
  const vorher = Z.zustand.peek().szene;
  const lauf = RA.starten(DEF.schneeflocke.befehl);
  await warte(() => !!RA.anforderung.peek(), "Flocke");
  const f = RA.anforderung.peek();
  RA.antworten({ art: "feld", feld: "seed", wert: 11 });
  await warte(() => RA.anforderung.peek() !== f && !!RA.anforderung.peek(), "neue Frage");
  RA.abbrechen("Test-Esc");
  await lauf;
  assert.equal(Z.zustand.peek().szene, vorher);
});

await test(`[${kernArt}] Speichern/Laden: Parameter und Lage bleiben; Weiterbearbeiten nach dem Laden`, async () => {
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const alt = objekte().find((o) => o.id === sternId)!;
  const datei = await projektSchreiben(Z.zustand.peek());
  Z.laden(alsZustand(await projektLesen(datei)));
  const geladen = objekte().find((o) => o.id === sternId)!;
  assert.deepEqual(geladen.erzeuger, alt.erzeuger);
  assert.deepEqual(geladen.platzierung, alt.platzierung);
  nah((await info(geladen.handle)).volumen, gut(DEKO.sternPlanen({ staerke: 6 })).plan.volumen, 1e-6, 2e-6);
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [geladen.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["zacken=7", "oese=aus", "fertig"], { parameter: { id: geladen.id } });
  const neu = objekte().find((o) => o.id === sternId)!;
  assert.deepEqual([neu.erzeuger!.parameter.zacken, neu.erzeuger!.parameter.oese], [7, false]);
  nah((await info(neu.handle)).volumen, gut(DEKO.sternPlanen({ staerke: 6, zacken: 7, oese: false })).plan.volumen, 1e-6, 2e-6);
  Z.rueckgaengig();
  nah((await info(objekte().find((o) => o.id === sternId)!.handle)).volumen, gut(DEKO.sternPlanen({ staerke: 6 })).plan.volumen, 1e-6, 2e-6);
});

await test(`[${kernArt}] Christbaumschmuck: nach „fertig“ steht der Klebe-Hinweis zur Kappe in der Meldung, ohne Kappe nicht`, async () => {
  const kleben = "Kappe mit einem Tropfen Kleber auf dem Hals sichern – sie rastet nicht ein";
  leeren();
  await bedienen(DEF.christbaumschmuck.befehl, ["fertig"], { quelle: "fern" });
  assert.equal(objekte().length, 2);
  assert.ok(RA.meldung.peek()?.text.includes(kleben), `Meldung: ${RA.meldung.peek()?.text}`);
  leeren();
  await bedienen(DEF.christbaumschmuck.befehl, ["kappe=aus", "fertig"], { quelle: "fern" });
  assert.equal(objekte().length, 1);
  assert.ok(!/Kleber/.test(RA.meldung.peek()?.text ?? ""), `Meldung: ${RA.meldung.peek()?.text}`);
});
}

if (stufe2) {
  const topfVolumen = (w: Werte) => gut(DEKO.topfPlanen(w)).plan.volumen;
  await test(`[${kernArt}] Übertopf: Parameter ändern erhält Id und Lage, EIN Schritt, Undo/Redo; Speichern/Laden, danach weiter bearbeiten`, async () => {
    leeren();
    await bedienen(DEF.uebertopf.befehl, ["fertig"], { quelle: "fern" });
    const alt = objekte()[0];
    assert.equal(objekte().length, 1);
    assert.equal(alt.erzeuger?.art, DEF.uebertopf.art);
    nah((await info(alt.handle)).volumen, topfVolumen({}), 1e-6, 2e-6);
    Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
    await bedienen("erzeuger.bearbeiten", ["innen=100", "riffel=18", "fertig"], { parameter: { id: alt.id } });
    const neu = objekte()[0];
    assert.equal(objekte().length, 1);
    assert.equal(neu.id, alt.id);
    assert.deepEqual(neu.platzierung, alt.platzierung);
    assert.deepEqual([neu.erzeuger!.parameter.innen, neu.erzeuger!.parameter.riffel], [100, 18]);
    nah((await info(neu.handle)).volumen, topfVolumen({ innen: 100, riffel: 18 }), 1e-6, 1e-6);
    Z.rueckgaengig();
    assert.equal(objekte()[0].erzeuger!.parameter.innen, 120);
    nah((await info(objekte()[0].handle)).volumen, topfVolumen({}), 1e-6, 2e-6);
    Z.wiederholen();
    assert.equal(objekte()[0].erzeuger!.parameter.riffel, 18);
    // Speichern/Laden: Parameter und Lage bleiben, Bearbeiten geht weiter
    const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
    const vorher = objekte()[0];
    Z.laden(alsZustand(await projektLesen(await projektSchreiben(Z.zustand.peek()))));
    const geladen = objekte().find((o) => o.id === vorher.id)!;
    assert.deepEqual(geladen.erzeuger, vorher.erzeuger);
    assert.deepEqual(geladen.platzierung, vorher.platzierung);
    nah((await info(geladen.handle)).volumen, topfVolumen({ innen: 100, riffel: 18 }), 1e-6, 1e-6);
    Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [geladen.id], teile: [] } }, true);
    await bedienen("erzeuger.bearbeiten", ["form=vieleck", "seiten=8", "fertig"], { parameter: { id: geladen.id } });
    const eckig = objekte().find((o) => o.id === vorher.id)!;
    assert.deepEqual([eckig.erzeuger!.parameter.form, eckig.erzeuger!.parameter.seiten], ["vieleck", 8]);
    nah((await info(eckig.handle)).volumen, topfVolumen({ innen: 100, riffel: 18, form: "vieleck", seiten: 8 }), 1e-6, 2e-6);
  });

  await test(`[${kernArt}] Lampenschirm: Esc in der Vorschau (Umriss) lässt die Szene unverändert`, async () => {
    const vorher = Z.zustand.peek().szene;
    const lauf = RA.starten(DEF.lampenschirm.befehl);
    await warte(() => !!RA.anforderung.peek(), "Lampenschirm");
    const f = RA.anforderung.peek();
    RA.antworten({ art: "feld", feld: "zelle", wert: 22 });
    await warte(() => RA.anforderung.peek() !== f && !!RA.anforderung.peek(), "neue Frage");
    RA.abbrechen("Test-Esc");
    await lauf;
    assert.equal(Z.zustand.peek().szene, vorher);
  });
}

await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${n} Deko-Tests bestanden (${kernArt}).`);
process.exit(0);
