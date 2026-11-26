// Stapelboxen gegen das Zell-Plugin plugins/stapelboxen: die reine Mathe direkt aus plugin.js
// (Flächen, Pläne, Muster, Klemmen, Eckradius-Regeln, Gridfinity-Ecken, Fächer am Boden, Einrasten, Fehler mit Feld,
// Passprobe rechnerisch), Kernbau über die echte Zelle in beiden Kernen (Volumen gegen geschlossene Formeln und den
// Plan, Hülle = Plan, Passprobe im Kern mit Schiebedeckel und Gridfinity-Behälter samt runden Ecken, Prüfkörper in den
// Fächern, Wanddicke an den Ecken und über der Stapelaufnahme, keine Splitterflächen, Unterseiten ≤ 45°, Teil-Cache,
// frühe Freigabe, Umriss), Absagen über die Zelle, Zufallsprobe je Art, Skript-Beispiele über den echten Befehl,
// Bearbeiten + Speichern/Laden, Maße am Objekt, Abbruch, Bauzeit der Vorgabe.
// node scripts/stapelboxen-test.ts [--rein] [--kern=nativ] [--nur=Text]
//   --rein: nur die reinen Tests (ohne Kern) · --nur=Text: nur die Tests, deren Name den Text enthält (schnelle
//   Schleifen und Gegenproben; „Bauzeit der Vorgabe“ braucht die Tests davor)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { effect } from "@preact/signals";
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl } from "../src/befehle/register.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import { vorschauKernSetzen } from "../src/erzeuger/stufen.ts";
import type { BauErgebnis, BauOptionen, Parameter } from "../src/erzeuger/typen.ts";
import { antwortAuslegen } from "../src/fern/antwort.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { type ZellPlan, zellenArt, zellenBefehlFuer } from "../src/plugins/bruecke.ts";
import { Vermittler } from "../src/plugins/vermittler.ts";
import { handlesVon, leererZustand, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, verschiebung } from "../src/werkzeuge/mathe.ts";
import { rundquaderBauen } from "../src/werkzeuge/rundrechteck.ts";
import { eigentumEinrichten, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen } from "../src/zustand/einstellungen.ts";
import { pluginOrdner, zellenPluginAusCode, zellenPluginLaden } from "./zellen-plugin.ts";

// ── Das Plugin als Modul (eine Datei ohne Importe): seine reinen Funktionen, hier mit Typen ──
type Ou = { a: number; b: number; r?: number; rr?: { a: number; b: number; r: number } };
interface Platte { a: number; b: number; r: number; dicke: number; fase: number }
interface Geo {
  B: number; T: number; H: number; w: number; b: number; R: number; Ri: number; spiel: number; ueb: number;
  fuss: { f: number; c: number; Rf: number } | null;
  aufnahme: { k: number } | null;
  kav: { fc: { r: number } | null; zs: number; cs: number };
  faecher: { nx: number; ny: number; t: number; z1: number; fw: number; fd: number; xs: number[]; ys: number[] } | null;
  griff: { achse: "x" | "y"; hb: number; ht: number; zb: number; z1: number; z2: number; waende: string[] } | null;
  front: { xo: number; zo: number; ro: number } | null;
  etikett: { breite: number; hoehe: number; z0: number; z1: number; tiefe: number; steg: number; grund: number; einbettung: number } | null;
  schiebe: { zL: number; zU: number; g: number; yc: number; deckel: Platte } | null;
}
interface Soll { neu: number; volumen: number; min: Vec3; max: Vec3 }
interface PlanTeil { rolle: string; name: string; bau: string; anordnung: number[] }
interface BoxPlan {
  art: string; box: Geo; deckel: null | { art: "auflage"; geo: Geo } | { art: "schiebe"; platte: Platte }; teile: PlanTeil[];
  umriss: { breite: number; tiefe: number; radius: number; hoehe: number }[]; soll: Soll; auto: boolean; fuellgrad?: number;
}
type Info = { name?: string; wert: string }[];
type Planung = { ok: true; plan: BoxPlan; info: Info; hinweise: string[] } | { ok: false; fehler: string; feld?: string };
interface Beispiel { antworten: (string | number)[]; ergebnis: string; erwartet: Soll }
interface Skript { ablauf: string[]; hinweise: string[]; beispiele: Beispiel[] }
type Werte = Record<string, number | string>;
interface Fragen { hinweis?: string; verstecken?: string[]; felder?: Record<string, { name?: string; max?: number; platzhalter?: string }>; optionen?: Record<string, Record<string, { gesperrt?: boolean; hinweis?: string }>> }
const SB = (await import("../plugins/stapelboxen/plugin.js" as string)) as {
  FASE_UNTEN: number; RADIUS_MIN: number; RAST: number; FACH_MIN: number; RASTER: number; RASTER_ECKE: number; BOX_ABSTAND: number; DECKEL_ABSTAND: number; VORSCHAU_FAECHER: number;
  stapelUeberdeckung(ueb: number, w: number, s: number): { ueb: number; f: number; angehoben: boolean };
  fachGrenze(l: number, t: number, unten?: number): number;
  bodenEinzug(g: Geo): number;
  engsterEinzug(p: Werte): { ein: number; wo: string };
  ETIKETT: { tiefe: number; steg: number; grund: number }; SCHIEBE: { fuehrung: number; lippe: number; deckelMin: number };
  STAPELBOX_VORGABEN: Werte; EINSATZ_VORGABEN: Werte; ZAHLEN: Record<string, [number, number, boolean, string]>; WAHLEN: Record<string, string[]>;
  umrissImRechteck(ou: Ou, x0?: number, x1?: number, y0?: number, y1?: number): number;
  umrissFlaeche(ou: Ou): number;
  fasenArt(r: number, c: number): string;
  versetzt(a: number, b: number, r: number, c: number, e: number): Ou;
  integral(f: (x: number) => number, a: number, b: number): number;
  boxGeometrie(o: Record<string, unknown>): { geo: Geo; hinweise: string[]; hMin: number };
  aussenBei(g: Geo, z: number): Ou;
  hohlBei(g: Geo, z: number): Ou | null;
  querschnitt(g: Geo, z: number): number;
  griffBreite(gr: NonNullable<Geo["griff"]>, z: number): number;
  frontBreite(fr: NonNullable<Geo["front"]>, z: number): number;
  boxVolumen(g: Geo): number;
  innenVolumen(g: Geo): number;
  fussVolumen(g: Geo): number;
  schiebeDeckelVolumen(d: Platte): number;
  boxHuelle(g: Geo): { min: Vec3; max: Vec3 };
  stapelboxAussen(p: Werte): { B: number; T: number; H: number };
  stapelboxPlanen(p: Werte): Planung;
  einsatzPlanen(p: Werte): Planung;
  stapelboxFragen(p: Werte): Fragen;
  einsatzFragen(p: Werte): Fragen;
  STAPELBOX_SKRIPT: Skript;
  EINSATZ_SKRIPT: Skript;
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
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, abs = 1e-6, rel = 0) => assert.ok(Math.abs(ist - soll) <= Math.max(abs, Math.abs(soll) * rel), `${ist} statt ${soll}`);
const sbw = (x: Werte = {}): Werte => ({ ...SB.STAPELBOX_VORGABEN, ...x });
const esw = (x: Werte = {}): Werte => ({ ...SB.EINSATZ_VORGABEN, ...x });
function sbPlan(x: Werte = {}) {
  const r = SB.stapelboxPlanen(sbw(x));
  if (!r.ok) assert.fail(`${r.fehler} @${r.feld} für ${JSON.stringify(x)}`);
  return r;
}
function esPlan(x: Werte = {}) {
  const r = SB.einsatzPlanen(esw(x));
  if (!r.ok) assert.fail(`${r.fehler} @${r.feld} für ${JSON.stringify(x)}`);
  return r;
}
function abgelehnt(r: Planung, feld: string, muster?: RegExp) {
  if (r.ok) assert.fail(`abgelehnt erwartet (${feld})`);
  assert.equal(r.feld, feld, r.fehler);
  if (muster) assert.match(r.fehler, muster);
}
// Im Register mit dem Namensraum des Plugins (bruecke.ts zellenArt): „stapelboxen--einsatz“
const ART_BOX = zellenArt({ id: "stapelboxen", mitgeliefert: true }, "stapelbox");
const ART_EINSATZ = zellenArt({ id: "stapelboxen", mitgeliefert: true }, "einsatz");
const BEFEHL_BOX = zellenBefehlFuer({ id: "stapelboxen", mitgeliefert: true }, "stapelbox");
const BEFEHL_EINSATZ = zellenBefehlFuer({ id: "stapelboxen", mitgeliefert: true }, "einsatz");

// ── Unabhängige Sollwerte (geschlossene Formeln, nur aus den Parametern) ──
const rr = (a: number, b: number, r: number) => 4 * a * b - (4 - Math.PI) * r * r;
// Konzentrischer 45°-Stumpf: Halbmaße a, b, Radius r beim Einzug 0; Einzug e0 unten, e1 oben, Höhe h.
// Fläche beim Einzug e: 4(a − e)(b − e) − (4 − π)(r − e)² = A0 − U·e + π·e²
function stumpf(a: number, b: number, r: number, h: number, e0: number, e1: number) {
  const U = 4 * (a + b) - 2 * (4 - Math.PI) * r;
  return h * (rr(a, b, r) - (U * (e0 + e1)) / 2 + (Math.PI * (e0 * e0 + e0 * e1 + e1 * e1)) / 3);
}
// Box ohne Stapelrand: Rumpf mit Fase 0,4 unten minus Hohlraum vom Boden bis über die Oberkante
const einfachSoll = (B: number, T: number, H: number, w: number, b: number, R: number) =>
  stumpf(B / 2, T / 2, R, 0.4, 0.4, 0) + (H - 0.4) * rr(B / 2, T / 2, R) - (H - b) * rr(B / 2 - w, T / 2 - w, R - w >= 0.3 ? R - w : 0);
// Stapelbox mit konzentrischen Übergängen (R ≥ 2w + s + 0,3): Fuß, Übergang, Rumpf − Fußraum, Übergang, Hauptraum, Aufnahme
function stapelSoll(B: number, T: number, H: number, w: number, b: number, R: number, ue: number, s: number) {
  const P = B / 2, Q = T / 2, c = w + s, k = w / 2, f = ue - s - k, Ri = R - w, zs = f + (Math.SQRT2 - 1) * w, FU = 0.4;
  const aussen = stumpf(P - c, Q - c, R - c, FU, FU, 0) + (f - FU) * rr(P - c, Q - c, R - c) + stumpf(P, Q, R, c, c, 0) + (H - f - c) * rr(P, Q, R);
  const hohl = (zs - b) * rr(P - w - c, Q - w - c, Ri - c) + stumpf(P - w, Q - w, Ri, c, c, 0) + (H - k - zs - c) * rr(P - w, Q - w, Ri) + stumpf(P - w + k, Q - w + k, Ri + k, k, k, 0);
  return aussen - hohl;
}
// Zufallswerte (feste Saat) über den ganzen Bereich, mit Grenzwerten
function zufall(saat: number) {
  let a = saat >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function zufallsWerte(z: () => number, vorgaben: Werte): Werte {
  const p: Werte = {};
  for (const k of Object.keys(vorgaben)) {
    if (Object.hasOwn(SB.WAHLEN, k)) {
      const ws = SB.WAHLEN[k];
      p[k] = ws[Math.floor(z() * ws.length)];
      continue;
    }
    const [min, max, ganz] = SB.ZAHLEN[k];
    const u = z();
    const x = u < 0.15 ? min : u > 0.85 ? max : min + (max - min) * z() ** 2;
    p[k] = ganz ? Math.round(x) : Math.round(x * 100) / 100;
  }
  return p;
}
// Abstand zweier Kanten: gleich (eingerastet) oder mindestens RAST – dazwischen entstünden Splitterflächen
const gerastet = (a: number, b: number) => Math.abs(a - b) < 1e-9 || Math.abs(a - b) >= SB.RAST - 1e-9;
/** Was der Plan an Ecken und Kanten zusichert (Wand an den Ecken gleich dick, keine Splitter, kein Riegel, Fächer auch am Boden breit genug). */
function geoPruefen(g: Geo, wo: string) {
  const w = g.w, s = g.spiel, ok = (b: boolean, text: string) => assert.ok(b, `${wo}: ${text}`);
  if (g.fuss || g.aufnahme) ok(g.R === 0 || g.R >= 2 * w + s + SB.RADIUS_MIN - 1e-9, `Eckradius ${g.R} < 2 · Wand + Spiel + 0,3`);
  else ok(!(g.R > w + 1e-9 && g.R < w + SB.RADIUS_MIN - 1e-9), `Eckradius ${g.R} zwischen Wand und Wand + 0,3`);
  if (g.fuss) {
    const { f, c, Rf } = g.fuss;
    ok(f === SB.FASE_UNTEN || f >= SB.FASE_UNTEN + SB.RAST - 1e-9, `Fuß senkrecht ${f - SB.FASE_UNTEN} mm`);
    ok(SB.fasenArt(Rf, SB.FASE_UNTEN) !== "schnitt" && SB.fasenArt(g.R, c) !== "schnitt" && SB.fasenArt(g.Ri, c) !== "schnitt", `Fußfase/Übergang „scharf ∩ rund“ (R ${g.R})`);
    if (g.kav.fc) ok(g.kav.zs - g.b >= SB.RAST - 1e-9 && (g.kav.fc.r === 0 || g.kav.fc.r >= SB.RADIUS_MIN - 1e-9), `Fußraum ${g.kav.zs - g.b} mm hoch, Radius ${g.kav.fc.r}`);
    ok(g.kav.cs === 0 || g.kav.cs >= SB.RAST - 1e-9, `Rest der Schräge ${g.kav.cs}`);
  }
  const fa = g.faecher;
  if (fa) {
    const flaechen = (vs: number[]) => vs.flatMap((v) => [Math.abs(v - fa.t / 2), Math.abs(v + fa.t / 2)]);
    // Jedes Fach ist auch am Boden FACH_MIN breit: zwischen zwei Trennwänden und zwischen der äußeren Trennwand und der
    // Wand des Hohlraums am Boden (um den Fußraum bzw. den Rest der Schräge eingezogen). Damit steht auch keine
    // Trennwand-Fläche als Splitter neben der Fußraumwand
    const unten = g.kav.fc ? g.fuss!.c : g.kav.cs;
    for (const [vs, W, achse] of [[fa.xs, g.B / 2 - g.w - unten, "x"], [fa.ys, g.T / 2 - g.w - unten, "y"]] as const) {
      for (let i = 1; i < vs.length; i++) ok(vs[i] - vs[i - 1] - fa.t >= SB.FACH_MIN - 1e-9, `Fach ${achse} nur ${vs[i] - vs[i - 1] - fa.t} mm`);
      if (vs.length) ok(W - Math.max(...flaechen(vs)) >= SB.FACH_MIN - 1e-9, `Randfach ${achse} am Boden nur ${W - Math.max(...flaechen(vs))} mm`);
    }
    if (g.front) {
      for (const fl of flaechen(fa.xs)) ok(gerastet(fl, g.front.xo), `Sichtöffnung ${g.front.xo} an Trennwand ${fl}`);
      if (fa.xs.length) ok(gerastet(g.front.zo, fa.z1), `Sichtöffnung unten ${g.front.zo} an Trennwand-Oberkante ${fa.z1}`);
    }
    if (g.griff) for (const fl of flaechen(g.griff.achse === "x" ? fa.ys : fa.xs)) ok(gerastet(fl, g.griff.hb), `Griffloch ${g.griff.hb} an Trennwand ${fl}`);
  }
  if (g.schiebe) {
    const sc = g.schiebe, d = sc.deckel;
    ok(sc.yc >= -g.T / 2 + w + sc.g + 0.5 - 1e-9 && sc.yc >= -g.T / 2 + g.R + 0.5 - 1e-9, `Riegel vorn: Schnitt bis ${sc.yc}, Lippe bis ${-g.T / 2 + w + sc.g}`);
    ok(g.Ri > 0 ? d.r >= SB.RADIUS_MIN - 1e-9 && d.r <= g.Ri + 1e-9 : d.r === 0, `Deckelradius ${d.r} bei Nutradius ${g.Ri}`);
  }
}
// Abstand eines Punkts im Rundrechteck zu dessen Rand; Randpunkte eines Rundrechtecks
function randAbstand(o: { a: number; b: number; r: number }, x: number, y: number) {
  const u = Math.abs(x) - (o.a - o.r), v = Math.abs(y) - (o.b - o.r);
  if (u > 0 && v > 0) return o.r - Math.hypot(u, v);
  return Math.min(o.a - Math.abs(x), o.b - Math.abs(y));
}
function randPunkte(o: { a: number; b: number; r: number }, je = 200): [number, number][] {
  const p: [number, number][] = [];
  for (let i = 0; i <= je; i++) {
    const t = i / je;
    p.push([-o.a + 2 * o.a * t, o.b], [-o.a + 2 * o.a * t, -o.b], [o.a, -o.b + 2 * o.b * t], [-o.a, -o.b + 2 * o.b * t]);
  }
  return p.map(([x, y]) => {
    const u = Math.abs(x) - (o.a - o.r), v = Math.abs(y) - (o.b - o.r);
    if (o.r > 0 && u > 0 && v > 0) {
      const l = Math.hypot(u, v);
      return [Math.sign(x) * (o.a - o.r + (o.r * u) / l), Math.sign(y) * (o.b - o.r + (o.r * v) / l)];
    }
    return [x, y];
  });
}
// Gridfinity nach der Spezifikation (Fakten, unabhängig vom Plugin): Zelle 42 mm mit 4 mm Eckradius; ein Behälter mit
// n Zellen ist 42 · n − 0,5 groß (je Seite 0,25 kleiner), seine Ecken sind 3,75 mm rund
const GF = { raster: 42, ecke: 3.75, zellenEcke: 4 };
const gfBehaelter = (zx: number, zy: number) => ({ a: (GF.raster * zx - 0.5) / 2, b: (GF.raster * zy - 0.5) / 2, r: GF.ecke });
const gfPlatte = (zx: number, zy: number) => ({ a: (GF.raster * zx) / 2, b: (GF.raster * zy) / 2, r: GF.zellenEcke });
// Abstand eines Punkts (innen positiv) zum Rand eines Umrisses, wie ihn hohlBei liefert: Rundrechteck oder „scharfes
// Rechteck ∩ Rundrechteck“
function umrissAbstand(o: Ou, x: number, y: number) {
  if (o.rr) return Math.min(o.a - Math.abs(x), o.b - Math.abs(y), randAbstand(o.rr, x, y));
  return randAbstand({ a: o.a, b: o.b, r: o.r ?? 0 }, x, y);
}
// Kleinste Luft zwischen einem Rundrechteck, das senkrecht in der Box steckt, und dem Hohlraum – über alle Höhen vom
// Boden bis zur Oberkante: jede Stufe des Hohlraums knapp darunter und darüber, dazu ein gleichmäßiges Raster. An den
// Seiten und am Scheitel der Ecke (Diagonale) liegt das Minimum; beide trifft randPunkte genau
function luftImHohlraum(g: Geo, innen: { a: number; b: number; r: number }) {
  const sc = g.schiebe, stufen = [g.b, g.kav.zs, g.kav.zs + g.kav.cs, g.H - (g.aufnahme ? g.aufnahme.k : 0), g.H, ...(sc ? [sc.zL - sc.g, sc.zL, sc.zU, sc.zU + sc.g] : [])];
  const hoehen = [...stufen.flatMap((z) => [z - 1e-6, z + 1e-6]), ...Array.from({ length: 41 }, (_, i) => g.b + ((g.H - g.b) * i) / 40)].filter((z) => z >= g.b && z <= g.H);
  const rand = randPunkte(innen, 60);
  let luft = Infinity;
  for (const z of hoehen) {
    const ho = SB.hohlBei(g, z)!;
    for (const [x, y] of rand) luft = Math.min(luft, umrissAbstand(ho, x, y));
  }
  return luft;
}

// ── 1. rein ──────────────────────────────────────────────────────────────────────────────────────────────────

await test("Flächen: Rundrechteck exakt, Streifen und Rechtecke gegen Sehnen-Integral, Fasenarten und Einzug", () => {
  nahe(SB.umrissFlaeche({ a: 30, b: 20, r: 5 }), 2400 - (4 - Math.PI) * 25, 1e-9);
  nahe(SB.umrissFlaeche({ a: 30, b: 20, r: 0 }), 2400, 1e-12);
  // Sehne des Rundrechtecks bei x, numerisch über einen Streifen integriert (Mittelpunktregel, 2·10⁵ Schritte)
  const o = { a: 30, b: 20, r: 7 };
  const sehne = (x: number) => (Math.abs(x) <= o.a - o.r ? 2 * o.b : 2 * (o.b - o.r + Math.sqrt(Math.max(0, o.r ** 2 - (Math.abs(x) - (o.a - o.r)) ** 2))));
  for (const [x0, x1] of [[-30, -25], [20, 29.5], [-2, 4], [24, 31]] as const) {
    let s = 0;
    const u0 = Math.max(x0, -o.a), u1 = Math.min(x1, o.a), m = 200000, h = (u1 - u0) / m;
    for (let i = 0; i < m; i++) s += sehne(u0 + (i + 0.5) * h) * h;
    nahe(SB.umrissImRechteck(o, x0, x1), s, 1e-5);
  }
  // [24, 31]: über den Rand hinaus – geschlossen 2 · 13 · 6 + 2 ∫₁⁷ √(49 − u²) du
  const G = (u: number) => (u * Math.sqrt(49 - u * u) + 49 * Math.asin(u / 7)) / 2;
  nahe(SB.umrissImRechteck(o, 24, 31), 156 + 2 * (G(7) - G(1)), 1e-9);
  // Rechteck in einer Ecke: Viertelkreis-Anteil exakt (Ecke ganz im Rechteck → 1 − π/4 fehlt)
  nahe(SB.umrissImRechteck(o, 23, 30, 13, 20), 49 - (49 - (Math.PI * 49) / 4), 1e-9);
  nahe(SB.umrissImRechteck(o, -1e9, 1e9, -1e9, 1e9), SB.umrissFlaeche(o), 1e-9);
  // Fasenarten: konzentrisch nur mit Radius ≥ Fase + 0,3; die „Schnitt“-Form beim Einzug 0 ist das Rundrechteck
  assert.deepEqual([SB.fasenArt(4, 1.95), SB.fasenArt(2, 1.95), SB.fasenArt(0, 1.95), SB.fasenArt(4, 0)], ["rund", "schnitt", "scharf", "keine"]);
  nahe(SB.umrissFlaeche(SB.versetzt(30, 20, 2, 1.95, 0)), SB.umrissFlaeche({ a: 30, b: 20, r: 2 }), 1e-9);
  nahe(SB.umrissFlaeche(SB.versetzt(30, 20, 2, 1.95, 1.95)), 4 * 28.05 * 18.05, 1e-9); // Schnitt unten: scharf
  nahe(SB.umrissFlaeche(SB.versetzt(30, 20, 4, 1.95, 1)), rr(29, 19, 3), 1e-9);
  // Integral: Polynom exakt, Wurzelstelle am Rand konvergiert
  nahe(SB.integral((x) => 3 * x * x + 1, 0, 2), 10, 1e-12);
  nahe(SB.integral((x) => Math.sqrt(x), 0, 1), 2 / 3, 1e-8);
});

await test("Einfache Box ohne Stapelrand: Volumen = geschlossene Formel (Radius groß, an der Schwelle, scharf)", () => {
  for (const [B, T, H, w, b, R] of [[100, 60, 40, 1.6, 1.2, 4], [200, 150, 120, 2, 2, 12], [50, 30, 25, 0.8, 0.8, 0.8], [80, 80, 30, 1.2, 1, 1.5]] as const) {
    const r = sbPlan({ breite: B, tiefe: T, hoehe: H, wand: w, boden: b, radius: R, stapeln: "aus" });
    assert.deepEqual(r.hinweise, []);
    nahe(r.plan.soll.volumen, einfachSoll(B, T, H, w, b, R), 1e-6, 1e-10);
    assert.deepEqual([r.plan.soll.min, r.plan.soll.max], [[-B / 2, -T / 2, 0], [B / 2, T / 2, H]]);
  }
  // scharf (R = 0): Gehrung statt Kegel – unten ein Pyramidenstumpf ∫₀^0,4 (100 − 2e)(60 − 2e) de
  const r0 = sbPlan({ breite: 100, tiefe: 60, hoehe: 40, stapeln: "aus", radius: 0 });
  const stumpfUnten = 0.4 * 6000 - 0.16 * 160 + (4 * 0.4 ** 3) / 3;
  nahe(r0.plan.soll.volumen, stumpfUnten + 6000 * 39.6 - 96.8 * 56.8 * 38.8, 1e-6, 1e-10);
});

await test("Stapelbox mit Stapelrand: Volumen = geschlossene Formel aus Fuß, Übergängen und Aufnahme", () => {
  for (const [B, T, H, w, b, R, ue, s] of [[120, 80, 60, 1.6, 1.2, 4, 4, 0.35], [200, 150, 100, 2, 1.6, 8, 6, 0.5], [60, 60, 30, 1.2, 1, 3, 3, 0.2]] as const) {
    const r = sbPlan({ breite: B, tiefe: T, hoehe: H, wand: w, boden: b, radius: R, ueberdeckung: ue, spiel: s });
    const g = r.plan.box;
    assert.ok(g.fuss && g.aufnahme && g.kav.fc, "Fuß, Aufnahme und Fußraum");
    assert.equal(SB.fasenArt(g.Ri, g.fuss.c), "rund", "konzentrisch");
    nahe(r.plan.soll.volumen, stapelSoll(B, T, H, w, b, R, ue, s), 1e-6, 1e-10);
    // Querschnitt an Stützstellen = Außen − Innen
    for (const z of [0.1, g.fuss.f - 0.1, g.fuss.f + 1, H / 2, H - 0.1]) {
      const ho = SB.hohlBei(g, z);
      nahe(SB.querschnitt(g, z), SB.umrissFlaeche(SB.aussenBei(g, z)) - (ho ? SB.umrissFlaeche(ho) : 0), 1e-9);
    }
  }
});

await test("Pläne: Außen/Innen/Gridfinity, Info (Innen, Stapelschritt, Volumen, Masse), Hülle mit Deckel und Etikett", () => {
  const r = sbPlan();
  const wert = (name: string) => r.info.find((i) => i.name === name)?.wert ?? "";
  assert.equal(wert("Außen"), "120 × 80 × 60 mm");
  assert.equal(wert("Innen"), "112,9 × 72,9 × 58,8 mm am Boden · oben 116,8 × 76,8");
  assert.equal(wert("Stapeln"), "Stapelschritt 56 mm · Überdeckung 4 · Spiel 0,35 je Seite · Wand an der Oberkante 0,8 mm");
  const v = r.plan.soll.volumen;
  assert.equal(wert("Volumen"), `Box ${String(Math.round(v / 100) / 10).replace(".", ",")} cm³ ≈ ${Math.round((v / 1000) * 1.24)} g PLA`);
  // innen: Weite am Boden + 2 · (Wand + Wand + Spiel), Höhe + Boden
  const i = sbPlan({ mass: "innen", breite: 100, tiefe: 50, hoehe: 40 }).plan.box;
  [i.B, i.T, i.H].forEach((v, k) => nahe(v, [107.1, 57.1, 41.2][k], 1e-9));
  const ia = sbPlan({ mass: "innen", stapeln: "aus", breite: 100, tiefe: 50, hoehe: 40 }).plan.box;
  [ia.B, ia.T, ia.H].forEach((v, k) => nahe(v, [103.2, 53.2, 41.2][k], 1e-9));
  // Gridfinity: innen am Boden 42 · n + 1 je Richtung (mit Stapelrand die engste Stelle)
  for (const [zx, zy, stapeln] of [[3, 2, "rand"], [1, 1, "aus"], [5, 4, "rand"]] as const) {
    const g = sbPlan({ raster: "gridfinity", zellenX: zx, zellenY: zy, stapeln }).plan.box;
    const c = g.fuss ? g.fuss.c : 0;
    nahe(g.B - 2 * (g.w + c), 42 * zx + 1, 1e-9);
    nahe(g.T - 2 * (g.w + c), 42 * zy + 1, 1e-9);
  }
  assert.ok(sbPlan({ raster: "gridfinity" }).info.some((x) => x.name === "Gridfinity" && /^3 × 2 Zellen: innen am Boden 127 × 85 mm/.test(x.wert)));
  // Auflagedeckel daneben: zwei Teile, mittig um den Ursprung, Abstand 10
  const d = sbPlan({ deckel: "auflage" });
  assert.equal(d.plan.soll.neu, 2);
  assert.deepEqual([d.plan.soll.min[0], d.plan.soll.max[0]], [-125, 125]);
  assert.deepEqual(d.plan.teile.map((t) => [t.rolle, t.anordnung[12]]), [["box", -65], ["deckel", 65]]);
  // Etikett: Hülle vorn um den Rahmen tiefer
  const e = sbPlan({ etikett: "feld" });
  nahe(e.plan.soll.min[1], -40 - SB.ETIKETT.tiefe, 1e-12);
  assert.ok(e.info.some((x) => x.name === "Etikettfeld"));
});

await test("Muster: Trennwände gleichmäßig, Fächer gleich breit; Fächer ≥ 5 mm (Klemmen mit Hinweis)", () => {
  const g = sbPlan({ faecherX: 3, faecherY: 2, trennwand: 1.2 }).plan.box;
  const fa = g.faecher!;
  nahe(3 * fa.fw + 2 * 1.2, 120 - 3.2, 1e-9);
  nahe(2 * fa.fd + 1.2, 80 - 3.2, 1e-9);
  assert.equal(fa.xs.length, 2);
  assert.equal(fa.ys.length, 1);
  nahe(fa.xs[1] - fa.xs[0], fa.fw + 1.2, 1e-9);
  nahe(fa.xs[0] + fa.xs[1], 0, 1e-9); // symmetrisch
  nahe(fa.ys[0], 0, 1e-9);
  nahe(fa.z1, 60 - 4 - 0.5, 1e-9); // bis knapp unter die Stapelaufnahme
  nahe(sbPlan({ faecherX: 2, stapeln: "aus" }).plan.box.faecher!.z1, 59.5, 1e-9);
  // 40 mm, Wand 1,6, Trennwand 4, ohne Stapelrand (kein Fußraum): ⌊(36,8 + 4) / 9⌋ = 4 Fächer statt 10 – mit Stapelrand
  // zählt der Fußraum mit (eigener Test „Fächer am Boden“)
  const k = sbPlan({ breite: 40, faecherX: 10, trennwand: 4, stapeln: "aus" });
  assert.equal(k.plan.box.faecher!.nx, Math.floor((40 - 3.2 + 4) / 9));
  assert.ok(k.hinweise.some((h) => /Fächer X auf 4 begrenzt/.test(h)), k.hinweise.join(" | "));
  assert.ok(k.plan.box.faecher!.fw >= SB.FACH_MIN);
});

await test("Fächer am Boden: die Grenze zählt den Fußraum mit – jedes Fach ist auch unten ≥ 5 mm breit (geschlossen und in 2000 Zufallsplänen); Info und Dialog nennen dasselbe", () => {
  // Lichte Weite der Fächer am Boden aus dem Hohlraum-Umriss dort (nicht aus der Grenze des Plans): je Achse das
  // schmalste Fach – zwischen zwei Trennwänden oder zwischen der äußeren Trennwand und der Wand des Hohlraums
  const amBoden = (g: Geo) => {
    const fa = g.faecher!, ho = SB.hohlBei(g, g.b)!;
    const eng = (vs: number[], halb: number) => (vs.length ? Math.min(halb - (vs[vs.length - 1] + fa.t / 2), vs[0] - fa.t / 2 + halb, ...vs.slice(1).map((v, i) => v - vs[i] - fa.t)) : 2 * halb);
    return { x: eng(fa.xs, ho.a), y: eng(fa.ys, ho.b), einzug: g.B / 2 - g.w - ho.a };
  };
  const faecherInfo = (r: ReturnType<typeof sbPlan>) => r.info.find((i) => i.name === "Fächer")?.wert;
  // Regression: 40 mm breit, Wand 1,6, Trennwand 4, Stapelrand (der Fußraum ist je Seite um Wand + Spiel = 1,95
  // eingezogen). Oben passten vier Fächer à 6,2 mm – die beiden am Rand waren am Boden nur 6,2 − 1,95 = 4,25 mm breit.
  // Mit Fußraum: ⌊(36,8 + 4) / (5 + 1,95 + 4)⌋ = 3 Fächer à (36,8 − 8) / 3 = 9,6, am Rand unten 9,6 − 1,95 = 7,65
  const k = sbPlan({ breite: 40, faecherX: 10, trennwand: 4 }), fa = k.plan.box.faecher!;
  assert.equal(fa.nx, 3);
  nahe(fa.fw, 9.6, 1e-12);
  assert.equal(fa.xs.length, 2);
  nahe(fa.xs[0], -6.8, 1e-12);
  nahe(fa.xs[1], 6.8, 1e-12);
  nahe(amBoden(k.plan.box).einzug, 1.95, 1e-9);
  nahe(SB.bodenEinzug(k.plan.box), 1.95, 1e-12);
  nahe(amBoden(k.plan.box).x, 7.65, 1e-9);
  assert.deepEqual([SB.fachGrenze(36.8, 4, 1.95), SB.fachGrenze(36.8, 4), SB.fachGrenze(27, 1, 6), SB.fachGrenze(8, 1.2, 1.95)], [3, 4, 2, 1]);
  assert.ok(k.hinweise.includes("Fächer X auf 3 begrenzt (Fach ≥ 5 mm)"), k.hinweise.join(" | "));
  assert.equal(faecherInfo(k), "3 × 1 à 9,6 × 76,8 mm (Randfächer am Boden 7,65 × 72,9), Trennwand 4 bis 55,5 mm");
  assert.equal(SB.stapelboxFragen(sbw({ breite: 40, faecherX: 10, trennwand: 4 })).felder!.faecherX.max, 3);
  // ohne Stapelrand gibt es keinen Fußraum: vier Fächer à 6,2 bleiben, die Info nennt keinen Boden
  const o = sbPlan({ breite: 40, faecherX: 10, trennwand: 4, stapeln: "aus" });
  assert.equal(o.plan.box.faecher!.nx, 4);
  nahe(amBoden(o.plan.box).x, 6.2, 1e-9);
  assert.equal(faecherInfo(o), "4 × 1 à 6,2 × 76,8 mm, Trennwand 4 bis 59,5 mm");
  // Vorgabe 120 × 80 mit 10 × 10 Fächern: in Y ⌊(76,8 + 1,2) / (5 + 1,95 + 1,2)⌋ = 9 (vorher zehn à 6,6 – am Rand unten 4,65)
  const v = sbPlan({ faecherX: 10, faecherY: 10 });
  assert.deepEqual([v.plan.box.faecher!.nx, v.plan.box.faecher!.ny], [10, 9]);
  nahe(amBoden(v.plan.box).x, (116.8 - 9 * 1.2) / 10 - 1.95, 1e-9);
  nahe(amBoden(v.plan.box).y, (76.8 - 8 * 1.2) / 9 - 1.95, 1e-9);
  assert.ok(v.hinweise.includes("Fächer Y auf 9 begrenzt (Fach ≥ 5 mm)") && !v.hinweise.some((h) => /Fächer X/.test(h)), v.hinweise.join(" | "));
  // Dicker Boden: der Hohlraum beginnt mit dem Rest der Schräge auf dem Boden – Einzug dort Wand + Spiel − (Boden −
  // Beginn der Schräge), Beginn = Überdeckung − Spiel − Wand/2 + (√2 − 1) · Wand
  const rest = 1.95 - (4 - (4 - 0.35 - 0.8 + (Math.SQRT2 - 1) * 1.6));
  const d = sbPlan({ boden: 4, breite: 60, faecherX: 10 });
  nahe(amBoden(d.plan.box).einzug, rest, 1e-9);
  assert.equal(d.plan.box.faecher!.nx, Math.floor((56.8 + 1.2) / (5 + rest + 1.2)));
  assert.equal(d.plan.box.faecher!.nx, 7);
  nahe(amBoden(d.plan.box).x, (56.8 - 6 * 1.2) / 7 - rest, 1e-9);
  // Ein einzelnes Fach quer (ny = 1) ist am Boden an beiden Seiten eingezogen: die Info nennt es so
  assert.equal(faecherInfo(sbPlan({ faecherX: 2 })), "2 × 1 à 57,8 × 76,8 mm (Randfächer am Boden 55,85 × 72,9), Trennwand 1,2 bis 55,5 mm");
  // Zufall: jedes Fach am Boden ≥ 5 mm; die Grenze ist nicht zu streng (ein Fach mehr wäre am Rand unten schmaler); der
  // Dialog nennt dieselbe Grenze wie der Plan
  const z = zufall(5151);
  let mitFaechern = 0, begrenzt = 0, mitFuss = 0;
  for (let i = 0; i < 2000; i++) {
    const p = zufallsWerte(z, SB.STAPELBOX_VORGABEN);
    const r = SB.stapelboxPlanen(p);
    if (!r.ok || !r.plan.box.faecher) continue;
    const g = r.plan.box, f = g.faecher!, b = amBoden(g), wo = JSON.stringify(p);
    mitFaechern++;
    if (b.einzug > 0) mitFuss++;
    assert.ok(b.x >= SB.FACH_MIN - 1e-9 && b.y >= SB.FACH_MIN - 1e-9, `${wo}: Fach am Boden ${b.x} × ${b.y}`);
    const felder = SB.stapelboxFragen(p).felder!;
    for (const [n, gewollt, l, max] of [[f.nx, Number(p.faecherX), g.B - 2 * g.w, felder.faecherX.max!], [f.ny, Number(p.faecherY), g.T - 2 * g.w, felder.faecherY.max!]]) {
      assert.equal(n, Math.min(gewollt, max), `${wo}: Plan ${n}, Dialog höchstens ${max}`);
      if (n === gewollt) continue;
      begrenzt++;
      assert.ok((l - n * f.t) / (n + 1) - b.einzug < SB.FACH_MIN + 1e-9, `${wo}: ${n + 1} Fächer wären am Boden noch ${(l - n * f.t) / (n + 1) - b.einzug} mm breit`);
    }
  }
  console.log(`  Zufallspläne: ${mitFaechern} mit Fächern (${mitFuss} mit Einzug am Boden), ${begrenzt}× begrenzt`);
  assert.ok(mitFaechern > 300 && mitFuss > 100 && begrenzt > 50, `${mitFaechern} / ${mitFuss} / ${begrenzt}`);
});

await test("Klemmen statt Ablehnen: Eckradius, Überdeckung, Höhe, Sichtöffnung, Griff, Etikett – mit Hinweis", () => {
  const r1 = sbPlan({ breite: 40, tiefe: 30, radius: 30 });
  assert.equal(r1.plan.box.R, 14.5);
  assert.ok(r1.hinweise.some((h) => /Eckradius auf 14,5 mm begrenzt/.test(h)));
  assert.equal(sbPlan({ radius: 0.2 }).plan.box.R, 0);
  // Überdeckung ≥ Spiel + Wand/2 + 0,4: 2 < 1 + 2,5 + 0,4 → 3,9
  const r2 = sbPlan({ wand: 5, spiel: 1, ueberdeckung: 2, breite: 100, tiefe: 100, hoehe: 60 });
  nahe(r2.plan.box.ueb, 3.9, 1e-12);
  assert.ok(r2.hinweise.some((h) => /Überdeckung auf 3,9 mm angehoben/.test(h)));
  // Höhe: Stapelrand braucht Überdeckung + Fuß + Übergang + Spiel
  const r3 = sbPlan({ hoehe: 10, wand: 3, ueberdeckung: 10 });
  assert.ok(r3.plan.box.H > 10 && r3.hinweise.some((h) => /^Höhe auf .* mm angehoben \(Stapelrand\)/.test(h)), r3.hinweise.join(" | "));
  nahe(r3.plan.box.H, Math.ceil(SB.boxGeometrie({ B: 120, T: 80, H: 10, w: 3, b: 1.2, R: 4, stapeln: true, aufnahme: true, ueberdeckung: 10, spiel: 0.35, faecherX: 1, faecherY: 1, trennwand: 1, griff: false, front: null, etikett: false }).hMin * 20 - 1e-6) / 20, 1e-9);
  // Maß innen: der Hinweis nennt die Höhe ab Boden (wie das Feld „Höhe innen“), nicht die Außenhöhe
  const ri = sbPlan({ mass: "innen", hoehe: 10, ueberdeckung: 12 });
  nahe(ri.plan.box.H, 25.85, 1e-9);
  assert.ok(ri.hinweise.includes("Höhe innen auf 24,65 mm angehoben (Stapelrand)"), ri.hinweise.join(" | "));
  // Sichtöffnung: zu tief → über Boden und Fuß; mit Schiebedeckel → entfällt
  const r4 = sbPlan({ front: "offen", oeffnung: 0.2, hoehe: 20 });
  assert.ok(r4.plan.box.front && r4.hinweise.some((h) => /Vorderwand auf .* angehoben/.test(h)));
  const r5 = sbPlan({ front: "offen", deckel: "schiebe" });
  assert.equal(r5.plan.box.front, null);
  assert.ok(r5.hinweise.some((h) => /Sichtöffnung entfällt mit Schiebedeckel/.test(h)));
  // Griff und Etikett entfallen bei zu kleiner Wand; Griff vorn entfällt mit Sichtöffnung (Schmalseiten vorn/hinten)
  const r6 = sbPlan({ breite: 30, tiefe: 30, hoehe: 15, griff: "loch", etikett: "feld", stapeln: "aus" });
  assert.equal(r6.plan.box.griff, null);
  assert.equal(r6.plan.box.etikett, null);
  assert.ok(r6.hinweise.some((h) => /Grifflöcher entfallen/.test(h)) && r6.hinweise.some((h) => /Etikettfeld entfällt/.test(h)));
  const r7 = sbPlan({ breite: 100, tiefe: 200, front: "offen", griff: "loch" });
  assert.deepEqual([r7.plan.box.griff!.achse, r7.plan.box.griff!.waende], ["y", ["hinten"]]);
  assert.deepEqual(sbPlan({ griff: "loch" }).plan.box.griff!.waende, ["rechts", "links"], "120 × 80: Schmalseiten links/rechts");
  // Griffloch: Dach 45° (Breite nimmt je mm Höhe um 2 mm ab), Brücke oben höchstens 10 mm, unter der Stapelzone
  const gr = sbPlan({ griff: "loch" }).plan.box.griff!;
  nahe(SB.griffBreite(gr, gr.z1 + 1), 2 * gr.hb - 2, 1e-9);
  assert.ok(2 * gr.ht <= 10 && gr.z2 <= 60 - 4 - 1 + 1e-9 && gr.z2 - gr.z1 === gr.hb - gr.ht);
});

await test("Eckradius: mit Stapelrand oder Aufnahme 0 oder ≥ 2 · Wand + Spiel + 0,3, sonst bis Wand oder ≥ Wand + 0,3 – angehoben mit Hinweis", () => {
  // Gestapelt sind Fuß, Fußraum und beide Übergänge nur mit Hohlraum-Radius ≥ Wand + Spiel + 0,3 konzentrisch; ohne
  // Stapelrand ist eine Ecke mit Radius zwischen Wand und Wand + 0,3 innen scharf und außen rund – beides dünner als w
  const stapel = /mit Stapelrand 0 oder mindestens 2 × Wand \+ Spiel \+ 0,3 mm \(Wand an den Ecken gleich dick\)/, ohne = /bis Wand oder mindestens Wand \+ 0,3 mm/;
  const faelle: [Werte, number, RegExp | null][] = [
    [{ radius: 1 }, 3.85, stapel], [{ radius: 2.2 }, 3.85, stapel], [{ radius: 3 }, 3.85, stapel], [{ radius: 3.8 }, 3.85, stapel], [{ radius: 3.85 }, 3.85, null], [{ radius: 0 }, 0, null],
    [{ radius: 1, stapeln: "aus", deckel: "auflage" }, 3.85, stapel], [{ radius: 2, breite: 20, tiefe: 20, wand: 0.8, spiel: 1 }, 2.9, stapel], [{ wand: 0.8, radius: 2.2 }, 2.25, stapel],
    [{ radius: 1, stapeln: "aus" }, 1, null], [{ radius: 1, stapeln: "aus", deckel: "schiebe" }, 1, null], [{ stapeln: "aus", wand: 0.8, radius: 1 }, 1.1, ohne], [{ stapeln: "aus", wand: 0.8, radius: 1.09 }, 1.1, ohne],
    [{ stapeln: "aus", wand: 0.8, radius: 0.8 }, 0.8, null], [{ stapeln: "aus", wand: 0.8, radius: 1.1 }, 1.1, null], [{ stapeln: "aus", radius: 1.85 }, 1.9, ohne],
  ];
  for (const [x, R, hinweis] of faelle) {
    const r = sbPlan(x);
    nahe(r.plan.box.R, R, 1e-12);
    assert.equal(r.hinweise.some((h) => /^Eckradius auf/.test(h)), !!hinweis, `${JSON.stringify(x)}: ${r.hinweise.join(" | ")}`);
    if (hinweis) assert.ok(r.hinweise.some((h) => hinweis.test(h)), JSON.stringify(x));
    geoPruefen(r.plan.box, JSON.stringify(x));
  }
  // Fach-Teiler: mit Lagen dieselbe Regel wie mit Stapelrand, mit einer Lage die ohne
  nahe(esPlan({ radius: 1 }).plan.box.R, 3.85, 1e-12);
  nahe(esPlan({ radius: 1, nz: 1, wand: 0.8 }).plan.box.R, 1.1, 1e-12);
  // Ergebnis gestapelt: Fuß (R − c), Fußraum (R − w − c) und Hohlraum (R − w) konzentrisch – Fasen „rund“
  const g = sbPlan({ wand: 0.8, radius: 2.2 }).plan.box;
  nahe(g.fuss!.Rf, g.R - g.fuss!.c, 1e-12);
  nahe(g.kav.fc!.r, g.Ri - g.fuss!.c, 1e-12);
  assert.deepEqual([SB.fasenArt(g.R, g.fuss!.c), SB.fasenArt(g.Ri, g.fuss!.c), SB.fasenArt(g.fuss!.Rf, SB.FASE_UNTEN)], ["rund", "rund", "rund"]);
});

await test("Einrasten statt Splitter: Fuß, Fußraum, Rest der Schräge, Kanten der Öffnungen; Trennwände mit Abstand zum Fußraum – gezielt und in 4000 Zufallsplänen", () => {
  // Überdeckung: senkrechter Fußteil 0 oder ≥ 0,1 (rastet auf den näheren Wert), angehoben nur unter dem Minimum
  const u = (ueb: number, w: number, s: number) => SB.stapelUeberdeckung(ueb, w, s);
  assert.deepEqual(u(4, 1.6, 0.35).angehoben, false);
  nahe(u(4, 1.6, 0.35).f, 2.85, 1e-12);
  assert.deepEqual([u(1.56, 1.6, 0.35).f, u(1.61, 1.6, 0.35).f, u(1.64, 1.6, 0.35).f], [SB.FASE_UNTEN, SB.FASE_UNTEN + SB.RAST, SB.FASE_UNTEN + SB.RAST]);
  assert.deepEqual([u(1, 1.6, 0.35).f, u(1, 1.6, 0.35).angehoben], [SB.FASE_UNTEN, true]);
  nahe(u(1, 1.6, 0.35).ueb, 1.55, 1e-12);
  // gezielt (Grenzfälle): Fuß 0,025 bzw. 0,05 mm senkrecht, Fußfase „scharf ∩ rund“, Trennwand 0,0005 mm neben
  // dem Fußraum, Fußraum 0,053 mm hoch
  const f1 = sbPlan({ wand: 2.4, spiel: 0.35, ueberdeckung: 2, breite: 100, tiefe: 100 }).plan.box;
  assert.ok([SB.FASE_UNTEN, SB.FASE_UNTEN + SB.RAST].includes(f1.fuss!.f), String(f1.fuss!.f));
  nahe(f1.ueb, f1.fuss!.f + f1.spiel + f1.w / 2, 1e-12);
  const f2 = sbPlan({ wand: 5, spiel: 1, ueberdeckung: 2, breite: 100, tiefe: 100 }).plan.box;
  assert.equal(f2.fuss!.f, SB.FASE_UNTEN);
  assert.equal(SB.fasenArt(f2.fuss!.Rf, SB.FASE_UNTEN), "rund");
  // Vier Fächer in 27 mm lichter Weite stellten die äußere Trennwand genau auf (oder 0,0005 mm neben) die Fußraumwand:
  // das Fach am Rand hatte keinen Boden. Jetzt zählt der Fußraum (6 mm je Seite) in der Grenze mit – ⌊28 / (5 + 6 + 1)⌋
  // = 2 Fächer, die Trennwand steht 7 mm vor der Fußraumwand
  for (const breite of [37, 37.002, 36.99]) {
    const g = sbPlan({ breite, tiefe: 80, hoehe: 60, wand: 5, spiel: 1, faecherX: 4, trennwand: 1 }).plan.box;
    assert.deepEqual([g.faecher!.nx, g.faecher!.xs.length], [2, 1]);
    nahe(g.faecher!.xs[0], 0, 1e-9);
    const frei = g.B / 2 - g.w - g.fuss!.c - (g.faecher!.xs[0] + 0.5); // Randfach am Boden
    nahe(frei, breite / 2 - 5 - 6 - 0.5, 1e-9); // 7 bzw. 7,001 und 6,995 mm
    assert.ok(frei >= SB.FACH_MIN);
  }
  const m = sbPlan({ boden: 3.46 }).plan.box;
  assert.equal(m.kav.fc, null);
  nahe(m.b, m.kav.zs, 1e-12); // der Boden reicht bis zum Übergang (0,053 mm dicker statt eines Splitter-Fußraums)
  nahe(m.kav.zs, m.fuss!.f + (Math.SQRT2 - 1) * m.w, 1e-12);
  assert.equal(sbPlan({ boden: 3.4 }).plan.box.kav.fc !== null, true);
  // Kanten der Öffnungen an Trennwänden (Sichtöffnung seitlich und unten, Griffloch seitlich) rasten ein
  const z = zufall(77);
  let gerastetVorn = 0, gerastetGriff = 0;
  for (let i = 0; i < 3000; i++) {
    const p = zufallsWerte(z, SB.STAPELBOX_VORGABEN);
    const r = SB.stapelboxPlanen(p);
    if (!r.ok) continue;
    geoPruefen(r.plan.box, JSON.stringify(p));
    if (r.plan.deckel?.art === "auflage") geoPruefen(r.plan.deckel.geo, `Deckel ${JSON.stringify(p)}`);
    const g = r.plan.box, fa = g.faecher;
    if (fa && g.front) gerastetVorn += +fa.xs.some((x) => [Math.abs(x - fa.t / 2), Math.abs(x + fa.t / 2)].includes(g.front!.xo));
    if (fa && g.griff) gerastetGriff += +(g.griff.achse === "x" ? fa.ys : fa.xs).some((x) => [Math.abs(x - fa.t / 2), Math.abs(x + fa.t / 2)].includes(g.griff!.hb));
  }
  const z2 = zufall(78);
  for (let i = 0; i < 1000; i++) {
    const p = zufallsWerte(z2, SB.EINSATZ_VORGABEN);
    const r = SB.einsatzPlanen(p);
    if (r.ok) geoPruefen(r.plan.box, JSON.stringify(p));
  }
  // Sichtöffnung, deren Kante 0,044 mm vor einer Trennwand läge (die Stirn der Trennwand bliebe als 0,044-mm-Streifen
  // frei), und ein Griffloch 0,05 mm neben einer: beide Kanten rasten auf die Trennwand-Fläche
  const v = sbPlan({ breite: 80, faecherX: 9, trennwand: 1, radius: 8.6, front: "offen" }).plan.box;
  assert.equal(v.faecher!.nx, 9);
  const vRoh = 40 - 8.6 - 1.6, vFl = v.faecher!.xs.flatMap((x) => [Math.abs(x - 0.5), Math.abs(x + 0.5)]).find((fl) => Math.abs(fl - vRoh) < SB.RAST);
  assert.ok(vFl !== undefined && v.front!.xo === vFl && vFl !== vRoh, `Sichtöffnung ${v.front!.xo}, Trennwand ${vFl}, ungerastet ${vRoh}`);
  nahe(vRoh - vFl, 0.0444, 1e-4);
  nahe(sbPlan({ tiefe: 80, faecherY: 4, trennwand: 1, griff: "loch" }).plan.box.griff!.hb, 19.95, 1e-9); // statt 20
  console.log(`  Zufallspläne: Sichtöffnung ${gerastetVorn}× und Griffloch ${gerastetGriff}× an einer Trennwand eingerastet`);
});

await test("Schiebedeckel: vorn bis hinter die Lippen-Innenkante offen (kein Riegel), Deckelecke im Nutbogen, Hinweis „auf dem Rand“", () => {
  for (const x of [{ stapeln: "aus", radius: 0 }, { stapeln: "aus", radius: 1 }, { stapeln: "aus", radius: 2.5 }, { stapeln: "aus", radius: 1, boden: 2 }, { radius: 0, boden: 2 }, {}, { stapeln: "aus", radius: 0, spiel: 0 }, { wand: 5, spiel: 1, breite: 200, tiefe: 120 }] as Werte[]) {
    const g = sbPlan({ deckel: "schiebe", ...x }).plan.box, sc = g.schiebe!;
    assert.ok(sc.yc >= -g.T / 2 + g.w + sc.g + 0.5 - 1e-9, `${JSON.stringify(x)}: Schnitt bis ${sc.yc}, Lippe bis ${-g.T / 2 + g.w + sc.g}`);
    // Deckel (um das Spiel kleiner) ganz in der Nut: jeder Randpunkt des Deckels im Nut-Umriss
    const nut = { a: g.B / 2 - g.w, b: g.T / 2 - g.w, r: g.Ri }, d = sc.deckel;
    const innen = Math.min(...randPunkte({ a: d.a, b: d.b, r: d.r }).map(([px, py]) => randAbstand(nut, px, py)));
    assert.ok(innen >= -1e-9, `${JSON.stringify(x)}: Deckel ragt ${-innen} mm in die Wand`);
  }
  // kleines Spiel, Nut gerade noch rund (Ri 0,3): der Deckel bleibt rund (0,3) statt mit scharfer Ecke in den Nutbogen
  const k = sbPlan({ deckel: "schiebe", stapeln: "aus", spiel: 0.05, radius: 1.9 }).plan.box;
  nahe(k.Ri, 0.3, 1e-9);
  nahe(k.schiebe!.deckel.r, SB.RADIUS_MIN, 1e-12);
  // gerade Seitenwand: ab dem Schnitt bis zur Mitte mindestens 4,5 mm, sonst Absage am Deckel
  abgelehnt(SB.stapelboxPlanen(sbw({ deckel: "schiebe", tiefe: 30, radius: 14 })), "deckel", /gerade Seitenwände/);
  abgelehnt(SB.stapelboxPlanen(sbw({ deckel: "schiebe", stapeln: "aus", tiefe: 20, breite: 60, wand: 3, spiel: 1, radius: 0 })), "deckel", /gerade Seitenwände/); // 10 − (3 + 2,5) < 5
  // Mit Stapelrand steht die nächste Box auf dem Rand (ihr Fuß ist breiter als die Öffnung), nicht auf dem Deckel
  const h = sbPlan({ deckel: "schiebe" }).hinweise;
  assert.ok(h.includes("Schiebedeckel: oben keine Stapelaufnahme – die nächste Box steht ohne Führung auf dem Rand, nicht auf dem Deckel"), h.join(" | "));
  assert.ok(!h.some((x) => /stehen auf dem Deckel/.test(x)));
  const sp = sbPlan({ deckel: "schiebe" }).plan.box;
  assert.ok(sp.B / 2 - sp.fuss!.c > sp.B / 2 - sp.w - sp.schiebe!.g, "Fuß breiter als die Öffnung zwischen den Lippen");
  assert.ok(SB.STAPELBOX_SKRIPT.hinweise.some((x) => /steht die nächste Box ohne Führung auf dem Rand/.test(x)));
});

await test("Engste Stelle: Gridfinity und Maß innen messen den Durchgang – mit Schiebedeckel zwischen den Leisten 42 · n + 1", () => {
  for (const [zx, zy, x] of [[2, 1, { mass: "innen", hoehe: 45, stapeln: "aus", deckel: "schiebe" }], [3, 2, { deckel: "schiebe" }], [3, 2, { deckel: "schiebe", wand: 0.8 }], [1, 1, { deckel: "schiebe", wand: 2.5 }], [2, 2, {}]] as [number, number, Werte][]) {
    const r = sbPlan({ raster: "gridfinity", zellenX: zx, zellenY: zy, ...x });
    const g = r.plan.box, c = g.fuss ? g.fuss.c : 0, gs = g.schiebe ? g.schiebe.g : 0;
    // Boden (über dem Fuß) und Leisten: beide mindestens 42 · n + 1, das Engere genau
    const engX = Math.min(g.B - 2 * (g.w + c), g.schiebe ? g.B - 2 * (g.w + gs) : Infinity), engY = Math.min(g.T - 2 * (g.w + c), g.schiebe ? g.T - 2 * (g.w + gs) : Infinity);
    nahe(engX, 42 * zx + 1, 1e-9);
    nahe(engY, 42 * zy + 1, 1e-9);
    const wo = gs > c ? "zwischen den Leisten" : "am Boden";
    assert.equal(SB.engsterEinzug(sbw({ raster: "gridfinity", ...x })).wo, wo);
    assert.ok(r.info.some((i) => i.name === "Gridfinity" && i.wert.startsWith(`${zx} × ${zy} Zellen: innen ${wo} ${42 * zx + 1} × ${42 * zy + 1} mm`)), JSON.stringify(r.info));
  }
  // Beispiel 4 (2 × 1 Zellen mit Schiebedeckel): 91,9 × 49,9 außen, 85 × 43 zwischen den Leisten
  const b4 = SB.stapelboxPlanen(sbw({ raster: "gridfinity", zellenX: 2, zellenY: 1, mass: "innen", hoehe: 45, stapeln: "aus", deckel: "schiebe" }));
  assert.ok(b4.ok);
  assert.deepEqual([b4.plan.box.B, b4.plan.box.T].map((v) => Math.round(v * 1000) / 1000), [91.9, 49.9]);
  assert.ok(b4.info.some((i) => i.name === "Innen" && i.wert === "88,7 × 46,7 × 45 mm am Boden · zwischen den Leisten 85 × 43"), JSON.stringify(b4.info));
  // Maß innen mit Schiebedeckel: die getippte Weite ist der Durchgang
  const i = sbPlan({ mass: "innen", breite: 100, tiefe: 50, hoehe: 40, stapeln: "aus", deckel: "schiebe" }).plan.box;
  nahe(i.B - 2 * (i.w + i.schiebe!.g), 100, 1e-9);
  nahe(i.T - 2 * (i.w + i.schiebe!.g), 50, 1e-9);
});

await test("Gridfinity-Ecken: innen höchstens 4,5 mm rund (Klemmen mit Hinweis) – Behälter und Grundplatte haben an den Ecken die Luft der Seiten, geschlossen und in 1200 Zufallsplänen", () => {
  const hinweis = /^Eckradius auf \S+ mm begrenzt \(Gridfinity: an der engsten Stelle innen höchstens 4,5 mm, sonst stoßen Behälter an den Ecken an\)$/;
  assert.deepEqual([SB.RASTER_ECKE, SB.RASTER_ECKE], [GF.zellenEcke + 0.5, GF.ecke + 0.75]);
  // Geschlossen: außen höchstens Wand + Einzug der engsten Stelle + 4,5 (Fuß: Wand + Spiel, Leisten: Spiel + 1,5; 4,5 =
  // Zellen-Ecke 4 + 0,5 Luft = Behälter-Ecke 3,75 + 0,75 Luft)
  const faelle: [Werte, number][] = [
    [{ zellenX: 1, zellenY: 1, stapeln: "aus", radius: 20 }, 1.6 + 4.5], // Regression: innen 43 × 43 mit Radius 18,4
    [{ zellenX: 2, zellenY: 1, radius: 30 }, 1.6 + 1.95 + 4.5],
    [{ zellenX: 2, zellenY: 1, stapeln: "aus", deckel: "schiebe", radius: 12 }, 1.6 + 1.85 + 4.5],
    [{ zellenX: 2, zellenY: 2, deckel: "schiebe", radius: 15 }, 1.6 + 1.95 + 4.5],
    [{ zellenX: 3, zellenY: 2, deckel: "schiebe", wand: 0.8, radius: 9 }, 0.8 + 1.85 + 4.5], // Leisten enger als der Fuß (1,15)
    [{ zellenX: 1, zellenY: 2, stapeln: "aus", deckel: "auflage", radius: 25 }, 1.6 + 4.5],
  ];
  for (const [x, R] of faelle) {
    const r = sbPlan({ raster: "gridfinity", ...x }), g = r.plan.box, wo = JSON.stringify(x);
    nahe(g.R, R, 1e-9);
    assert.equal(r.hinweise.filter((h) => hinweis.test(h)).length, 1, `${wo}: ${r.hinweise.join(" | ")}`);
    assert.ok(r.info.some((i) => i.name === "Hinweis" && hinweis.test(i.wert)), wo);
    geoPruefen(g, wo);
    // Eckfreiheit, unabhängig vom Plan: Behälter (42 · n − 0,5, Ecken 3,75) im Hohlraum über alle Höhen ringsum 0,75 mm
    // – die Luft der Seiten (innen 42 · n + 1 an der engsten Stelle); die Grundplatte (42 · n, Ecken 4) 0,5 mm
    nahe(luftImHohlraum(g, gfBehaelter(Number(x.zellenX), Number(x.zellenY))), 0.75, 1e-9);
    nahe(luftImHohlraum(g, gfPlatte(Number(x.zellenX), Number(x.zellenY))), 0.5, 1e-9);
  }
  assert.ok(sbPlan({ raster: "gridfinity", zellenX: 1, zellenY: 1, stapeln: "aus", radius: 20 }).hinweise.includes("Eckradius auf 6,1 mm begrenzt (Gridfinity: an der engsten Stelle innen höchstens 4,5 mm, sonst stoßen Behälter an den Ecken an)"));
  // Die Diagonale von Hand (1 × 1 ohne Stapelrand): Hohlraum (21,5 − Ri) · √2 + Ri gegen Behälter 17 · √2 + 3,75 –
  // mit Ri 18,4 (Radius 20 ungeklemmt) ragte die Behälter-Ecke 5,008 mm in die Wand, mit Ri 4,5 bleiben 0,75 mm
  const diagonale = (Ri: number) => (21.5 - Ri) * Math.SQRT2 + Ri - (17 * Math.SQRT2 + 3.75);
  nahe(diagonale(18.4), -5.008, 1e-3);
  nahe(diagonale(sbPlan({ raster: "gridfinity", zellenX: 1, zellenY: 1, stapeln: "aus", radius: 20 }).plan.box.Ri), 0.75, 1e-9);
  // An der Grenze bleibt der Radius, darüber wird geklemmt; kleinere Radien und Boxen ohne Raster bleiben unberührt
  for (const [radius, R, klemmt] of [[6.1, 6.1, false], [6.15, 6.1, true], [4, 4, false], [0, 0, false]] as const) {
    const r = sbPlan({ raster: "gridfinity", zellenX: 1, zellenY: 1, stapeln: "aus", radius });
    nahe(r.plan.box.R, R, 1e-12);
    assert.equal(r.hinweise.some((h) => hinweis.test(h)), klemmt, `Radius ${radius}: ${r.hinweise.join(" | ")}`);
  }
  assert.equal(sbPlan({ breite: 46.2, tiefe: 46.2, stapeln: "aus", radius: 20 }).plan.box.R, 20); // dieselbe Box ohne Raster
  // Auflagedeckel ohne Fuß bei dicker Wand: 0 oder mindestens 2 · 5 + 1 + 0,3 = 11,3 (Stapelregel) – mehr als die
  // Grenze 5 + 4,5, also scharf; der Deckel bekommt dieselbe Ecke
  const scharf = "Eckradius scharf – mit Stapelrand 0 oder mindestens 2 × Wand + Spiel + 0,3 mm (Wand an den Ecken gleich dick) – für Gridfinity-Behälter wäre das zu rund";
  for (const radius of [15, 2]) {
    const dick = sbPlan({ raster: "gridfinity", zellenX: 2, zellenY: 2, stapeln: "aus", deckel: "auflage", wand: 5, spiel: 1, radius });
    assert.equal(dick.plan.box.R, 0);
    assert.equal((dick.plan.deckel as { geo: Geo }).geo.R, 0);
    assert.ok(dick.hinweise.includes(scharf) && dick.hinweise.some((h) => hinweis.test(h)) === radius > 9.5, dick.hinweise.join(" | "));
    nahe(luftImHohlraum(dick.plan.box, gfBehaelter(2, 2)), 0.75, 1e-9);
  }
  // dieselbe Box ohne Raster hebt weiter auf 11,3 an (innen 6,3: einem Behälter blieben an der Ecke nur 0,005 mm Luft)
  const frei = sbPlan({ breite: 95, tiefe: 95, stapeln: "aus", deckel: "auflage", wand: 5, spiel: 1, radius: 2 });
  nahe(frei.plan.box.R, 11.3, 1e-12);
  assert.ok(!frei.hinweise.some((h) => /Gridfinity/.test(h)), frei.hinweise.join(" | "));
  nahe(luftImHohlraum(frei.plan.box, gfBehaelter(2, 2)), (6.3 - 3.75) * (1 - Math.SQRT2) + 0.75 * Math.SQRT2, 1e-9);
  // Radius 30 an einer Zelle mit Schiebedeckel lehnte der Plan ab („gerade Seitenwände“): jetzt geklemmt und gebaut
  nahe(sbPlan({ raster: "gridfinity", zellenX: 1, zellenY: 1, radius: 30, deckel: "schiebe" }).plan.box.R, 8.05, 1e-9);
  // Zufall (ohne Fächer – die teilen den Raum ohnehin): im Raster plant jede Box (Klemmen statt Ablehnen), und der
  // Behälter hat nirgends weniger Luft als an den Seiten der engsten Stelle (0,75 mm; mehr nur, wo ein dicker Boden den
  // Fußraum schluckt)
  const z = zufall(4242);
  let geklemmt = 0, genau = 0;
  for (let i = 0; i < 1200; i++) {
    const p: Werte = { ...zufallsWerte(z, SB.STAPELBOX_VORGABEN), raster: "gridfinity", faecherX: 1, faecherY: 1 };
    const r = SB.stapelboxPlanen(p);
    if (!r.ok) assert.fail(`${r.fehler} @${r.feld} für ${JSON.stringify(p)}`);
    geklemmt += +r.hinweise.some((h) => hinweis.test(h));
    geoPruefen(r.plan.box, JSON.stringify(p));
    const luft = luftImHohlraum(r.plan.box, gfBehaelter(Number(p.zellenX), Number(p.zellenY)));
    assert.ok(luft >= 0.75 - 1e-9, `${JSON.stringify(p)}: Luft um den Behälter nur ${luft} mm (Seiten 0,75)`);
    genau += +(luft <= 0.75 + 1e-9);
  }
  console.log(`  Zufallspläne im Raster: ${geklemmt}× Eckradius geklemmt, ${genau}× genau 0,75 mm Luft`);
  assert.ok(geklemmt > 200 && genau > 800, `${geklemmt}× geklemmt, ${genau}× genau`);
});

await test("Fehler mit Feld: zu schmal (breite/zellenX), Schiebedeckel ohne gerade Wand, Typen und Grenzen; Einsatz nx/ny/nz", () => {
  abgelehnt(SB.stapelboxPlanen(sbw({ breite: 20, wand: 5 })), "breite", /Zu schmal/);
  abgelehnt(SB.stapelboxPlanen(sbw({ tiefe: 20, wand: 3 })), "tiefe", /Zu kurz/);
  abgelehnt(SB.stapelboxPlanen(sbw({ deckel: "schiebe", tiefe: 30, radius: 14 })), "deckel", /gerade Seitenwände/);
  abgelehnt(SB.stapelboxPlanen(sbw({ hoehe: 401 })), "hoehe", /höchstens 400/);
  abgelehnt(SB.stapelboxPlanen(sbw({ faecherX: 2.5 })), "faecherX", /ganze Zahl/);
  abgelehnt(SB.stapelboxPlanen(sbw({ wand: Number.NaN })), "wand", /Zahl erwartet/);
  abgelehnt(SB.stapelboxPlanen(sbw({ deckel: "klapp" })), "deckel");
  assert.equal(SB.stapelboxPlanen(null as unknown as Werte).ok, false);
  abgelehnt(SB.einsatzPlanen(esw({ fachBreite: 100, nx: 10 })), "nx", /höchstens 4 Boxen nebeneinander/);
  abgelehnt(SB.einsatzPlanen(esw({ fachTiefe: 60, ny: 3 })), "ny");
  abgelehnt(SB.einsatzPlanen(esw({ fachHoehe: 40, nz: 10 })), "nz", /Fach zu niedrig für 10 Lagen/);
  // Steht die Teilung schon auf 1, liegt es am Fach: dort markiert die Absage (und spricht nicht von „1 Lagen“)
  abgelehnt(SB.einsatzPlanen(esw({ fachBreite: 30, nx: 1, wand: 5, nz: 2, spiel: 1 })), "fachBreite", /Zu schmal/);
  abgelehnt(SB.einsatzPlanen(esw({ fachTiefe: 30, ny: 1, wand: 5, nz: 2, spiel: 1 })), "fachTiefe", /Zu kurz/);
  abgelehnt(SB.einsatzPlanen(esw({ fachHoehe: 10, luft: 9, nz: 1 })), "fachHoehe", /^Fach zu niedrig: je Box 1 mm, mindestens/);
  abgelehnt(SB.einsatzPlanen(esw({ fachBreite: 60, nx: 2, wand: 5, nz: 2, spiel: 1 })), "nx", /Zu schmal: innen am Boden 6,5 mm/);
  // Eingabe bleibt unberührt
  const ein = Object.freeze(sbw({ faecherX: 3 }));
  SB.stapelboxPlanen(ein);
  assert.deepEqual(ein, sbw({ faecherX: 3 }));
});

await test("Grenzwerte: kleinste und größte Box, alle Wahlen an der Grenze planen (oder lehnen mit Feld ab)", () => {
  const grenzen: Werte[] = [{ breite: 20, tiefe: 20, hoehe: 10, wand: 0.8, boden: 0.8, radius: 0, spiel: 0 }, { breite: 600, tiefe: 600, hoehe: 400, wand: 5, boden: 5, radius: 30, spiel: 1, ueberdeckung: 15 }];
  for (const x of grenzen) {
    for (const deckel of ["aus", "auflage", "schiebe"])
      for (const stapeln of ["aus", "rand"]) {
        const r = SB.stapelboxPlanen(sbw({ ...x, deckel, stapeln, griff: "loch", front: "offen", etikett: "feld", faecherX: 10, faecherY: 10 }));
        if (!r.ok) assert.ok(r.feld && Object.hasOwn(SB.STAPELBOX_VORGABEN, r.feld), r.fehler);
        else assert.ok(r.plan.soll.volumen > 0 && Number.isFinite(r.plan.soll.volumen));
      }
  }
  const gross = esPlan({ fachBreite: 1000, fachTiefe: 1000, fachHoehe: 600, nx: 10, ny: 10, nz: 10 });
  assert.equal(gross.plan.soll.neu, 1000);
  const klein = esPlan({ fachBreite: 30, fachTiefe: 30, fachHoehe: 10, nx: 1, ny: 1, nz: 1, luft: 0, wand: 0.8, boden: 0.8, radius: 0 });
  assert.equal(klein.plan.soll.neu, 1);
});

await test("Passprobe rechnerisch: Fuß passt mit Spiel in die Öffnung, sitzt auf der Aufnahme; Deckel passen", () => {
  const faelle: Werte[] = [{}, { radius: 0 }, { radius: 1 }, { radius: 2.2 }, { radius: 3.6 }, { wand: 0.8, spiel: 0 }, { wand: 3, spiel: 0.6, radius: 10 }, { spiel: 1, ueberdeckung: 10 }];
  for (const x of faelle) {
    const g = sbPlan(x).plan.box, f = g.fuss!, s = g.spiel;
    // Fuß der oberen Box (über der Fase unten) gegen den Hauptraum der unteren: ringsum genau das Spiel – konzentrisch
    // oder beide scharf (die Radius-Regel lässt nichts dazwischen)
    const fuss = { a: g.B / 2 - f.c, b: g.T / 2 - f.c, r: f.Rf }, oeffnung = { a: g.B / 2 - g.w, b: g.T / 2 - g.w, r: g.Ri };
    assert.ok((f.Rf > 0 && g.Ri > 0 && SB.fasenArt(g.R, f.c) === "rund" && SB.fasenArt(g.Ri, f.c) === "rund") || (g.R === 0 && f.Rf === 0 && g.Ri === 0), JSON.stringify(x));
    const abstand = Math.min(...randPunkte(fuss).map(([px, py]) => randAbstand(oeffnung, px, py)));
    nahe(abstand, s, 1e-9);
    nahe(randAbstand(oeffnung, 0, fuss.b), s, 1e-9);
    // Im Stapelband deckt sich der Übergang der oberen Box mit der Aufnahme der unteren (gleiche Umrisse je Höhe)
    for (let t = 0; t <= 1; t += 0.25) {
      const z = g.H - g.aufnahme!.k * (1 - t);
      nahe(SB.umrissFlaeche(SB.aussenBei(g, z - (g.H - g.ueb))), SB.umrissFlaeche(SB.hohlBei(g, z)!), 1e-9, 1e-11);
    }
    // Sitz: Stapelschritt H − ü; der 45°-Übergang der oberen deckt sich mit der 45°-Aufnahme der unteren (Einzug w … w − k)
    const k = g.aufnahme!.k, z0 = g.H - g.ueb;
    nahe(z0 + f.f + (f.c - g.w), g.H - k, 1e-9);
    nahe(z0 + f.f + (f.c - (g.w - k)), g.H, 1e-9);
    // der Fuß bleibt über dem Innenübergang der unteren Box
    assert.ok(z0 >= g.kav.zs + g.kav.cs + Math.min(s, 0.2) - 1e-9);
  }
  // Auflagedeckel: derselbe Fuß wie die Box, oben dieselbe Aufnahme – die nächste Box sitzt darauf
  const d = sbPlan({ deckel: "auflage" }).plan;
  const lid = (d.deckel as { geo: Geo }).geo;
  assert.deepEqual([lid.B, lid.T, lid.R, lid.fuss, lid.aufnahme, lid.ueb], [d.box.B, d.box.T, d.box.R, d.box.fuss, d.box.aufnahme, d.box.ueb]);
  assert.ok(lid.H < 15 && lid.H - lid.b >= lid.ueb, `Deckel ${lid.H} mm hoch`);
  // Schiebedeckel: Spiel zur Wand, unter der Lippe gehalten (Überdeckung 1,5), Lippe ≥ 2 · Spiel über der Fase
  const sp = sbPlan({ deckel: "schiebe" }).plan.box, sc = sp.schiebe!, pl = sc.deckel;
  nahe(sp.B / 2 - sp.w - pl.a, sp.spiel, 1e-12);
  nahe(sc.g - sp.spiel, SB.SCHIEBE.fuehrung, 1e-12);
  const lippeAmRand = sc.zU + (sp.B / 2 - sp.w - pl.a); // Unterseite der Lippe über der Deckelkante (45°)
  nahe(lippeAmRand - (sc.zL + (pl.dicke - pl.fase)), 2 * sp.spiel, 1e-9);
  assert.ok(sc.zL + pl.dicke < sp.H && sc.zU + sc.g + SB.SCHIEBE.lippe <= sp.H + 1e-9);
  assert.ok(pl.dicke - pl.fase >= 0.5, "Fase an der Platte mit Überstand");
});

await test("Stapelaufnahme: in ihrer 45°-Fase läuft die Wand oben auf die halbe Dicke aus – bei der kleinsten Wand 0,4 mm, eine Bahn; die Info nennt die Wand an der Oberkante", () => {
  // Regression: Wand 0,8 → an der Oberkante 0,4 mm, bei H − 0,1 noch 0,5. Das ist die Einführschräge und zugleich
  // der Sitz der nächsten Box (halbe Wand, 45°) – eine kürzere Fase nähme dem Sitz die Fläche. Der Plan sagt es jetzt
  for (const [x, w] of [[{ wand: 0.8 }, 0.8], [{ wand: 1.2 }, 1.2], [{}, 1.6], [{ wand: 3 }, 3], [{ wand: 0.8, stapeln: "aus", deckel: "auflage" }, 0.8]] as [Werte, number][]) {
    const r = sbPlan(x), g = r.plan.box;
    // Restwand auf der Geraden (Außen − Hohlraum), geschlossen: w bis H − w/2, dann 45° nach außen bis w/2 an der Oberkante
    const restwand = (z: number) => SB.aussenBei(g, z).a - SB.hohlBei(g, z)!.a;
    for (const [dz, soll] of [[w / 2 + 0.5, w], [w / 2, w], [w / 4, 0.75 * w], [0.1, w / 2 + 0.1], [0, w / 2]]) nahe(restwand(g.H - dz), soll, 1e-9);
    const stapeln = r.info.find((i) => i.name === "Stapeln")!.wert;
    assert.ok(stapeln.endsWith(` · Wand an der Oberkante ${String(w / 2).replace(".", ",")} mm`), stapeln);
  }
  assert.equal(sbPlan({ wand: 0.8 }).info.find((i) => i.name === "Stapeln")!.wert, "Stapelschritt 56 mm · Überdeckung 4 · Spiel 0,35 je Seite · Wand an der Oberkante 0,4 mm");
  // Die kleinste einstellbare Wand lässt an der Oberkante eine Bahn der 0,4-mm-Düse stehen – wer die Untergrenze der
  // Wand senkt, muss die Fase der Aufnahme begrenzen
  assert.ok(SB.ZAHLEN.wand[0] / 2 >= 0.4 - 1e-12, `kleinste Wand ${SB.ZAHLEN.wand[0]}`);
  // Fach-Teiler mit Lagen: dieselbe Angabe; ohne Aufnahme (kein Stapelrand, Schiebedeckel) entfällt sie
  assert.ok(esPlan().info.some((i) => i.name === "Anzahl" && /Überdeckung 4, Wand an der Oberkante 0,8 mm$/.test(i.wert)), JSON.stringify(esPlan().info));
  assert.ok(!esPlan({ nz: 1 }).info.some((i) => /Wand an der Oberkante/.test(i.wert)));
  assert.ok(!sbPlan({ stapeln: "aus" }).info.some((i) => /Wand an der Oberkante/.test(i.wert)));
  assert.ok(!sbPlan({ deckel: "schiebe" }).info.some((i) => /Wand an der Oberkante/.test(i.wert)));
  assert.ok(SB.STAPELBOX_SKRIPT.hinweise.some((h) => /^Stapelrand:/.test(h) && /an der Oberkante bleibt die halbe Wand stehen/.test(h)));
});

await test("Fragen: Raster, Maß, Stapelrand, Deckel, Front und Fächer blenden aus; Grenzen der Fächer", () => {
  const f = SB.stapelboxFragen(sbw());
  assert.deepEqual(f.verstecken, ["zellenX", "zellenY", "oeffnung", "trennwand"]);
  assert.deepEqual(SB.stapelboxFragen(sbw({ raster: "gridfinity", stapeln: "aus", front: "offen", faecherX: 2 })).verstecken, ["breite", "tiefe", "ueberdeckung", "spiel"]);
  assert.deepEqual(SB.stapelboxFragen(sbw({ stapeln: "aus", deckel: "auflage" })).verstecken, ["zellenX", "zellenY", "oeffnung", "trennwand"]);
  assert.deepEqual(SB.stapelboxFragen(sbw({ stapeln: "aus", deckel: "schiebe" })).verstecken, ["zellenX", "zellenY", "ueberdeckung", "oeffnung", "trennwand"]);
  assert.equal(SB.stapelboxFragen(sbw({ mass: "innen" })).felder!.hoehe.name, "Höhe innen");
  assert.equal(f.felder!.faecherX.max, 10);
  // Grenze der Fächer wie im Plan: ohne Stapelrand ⌊(l + t) / (5 + t)⌋, mit Stapelrand zählt der Fußraum (Wand + Spiel
  // = 1,95 je Seite) mit
  assert.equal(SB.stapelboxFragen(sbw({ breite: 30, stapeln: "aus" })).felder!.faecherX.max, Math.floor((30 - 3.2 + 1.2) / 6.2));
  assert.equal(SB.stapelboxFragen(sbw({ breite: 30 })).felder!.faecherX.max, Math.floor((30 - 3.2 + 1.2) / (5 + 1.95 + 1.2)));
  assert.equal(SB.stapelboxFragen(sbw({ deckel: "schiebe" })).optionen!.front.offen.gesperrt, true);
  assert.equal(SB.stapelboxFragen(sbw()).optionen, undefined);
  assert.deepEqual(SB.einsatzFragen(esw({ nz: 1 })).verstecken, ["ueberdeckung", "spiel"]);
  assert.deepEqual(SB.einsatzFragen(esw()).verstecken, []);
  assert.equal(SB.einsatzFragen(esw({ fachBreite: 100 })).felder!.nx.max, 4);
});

await test("Einsatz: Maß je Box, Anzahl, Füllgrad, Anordnung wie im Fach (mittig, Lagen gestapelt), ohne Rand bei nz = 1", () => {
  const r = esPlan();
  const g = r.plan.box;
  nahe(g.B, (330 - 2 - 1) / 2, 1e-12);
  nahe(g.T, (380 - 2 - 1) / 2, 1e-12);
  nahe(g.H, (328 + 4) / 2, 1e-12);
  assert.equal(r.plan.soll.neu, 8);
  assert.deepEqual([r.plan.soll.min, r.plan.soll.max], [[-164, -189, 0], [164, 189, 328]]);
  // Lage der Boxen: X ± (B + 1)/2, Y ± (T + 1)/2, Z 0 und Stapelschritt
  const lagen = new Set(r.plan.teile.map((t) => t.anordnung[14]));
  assert.deepEqual([...lagen], [0, g.H - g.ueb]);
  assert.deepEqual(new Set(r.plan.teile.map((t) => t.anordnung[12])), new Set([-(g.B + 1) / 2, (g.B + 1) / 2]));
  assert.equal(new Set(r.plan.teile.map((t) => t.rolle)).size, 8);
  nahe(r.plan.soll.volumen, 8 * stapelSoll(g.B, g.T, g.H, 1.6, 1.2, 4, 4, 0.35), 1e-5, 1e-10);
  // Füllgrad = Innenraum aller Boxen ohne die Zone, in der der Fuß der oberen Lage steckt (Fuß + Übergang bis ü,
  // geschlossen gerechnet) / Fach
  const c = 1.95, f = 4 - 0.35 - 0.8, P = g.B / 2, Q = g.T / 2;
  const fussZone = stumpf(P - c, Q - c, 4 - c, 0.4, 0.4, 0) + (f - 0.4) * rr(P - c, Q - c, 4 - c) + stumpf(P, Q, 4, 4 - f, c, c - (4 - f));
  nahe(SB.fussVolumen(g), fussZone, 1e-6, 1e-10);
  nahe(r.plan.fuellgrad!, (8 * SB.innenVolumen(g) - 4 * fussZone) / (330 * 380 * 330), 1e-12);
  assert.ok(r.info.some((x) => x.name === "Füllgrad" && /^\d+,\d % /.test(x.wert)));
  const ohne = esPlan({ nz: 1 }).plan.box;
  assert.equal(ohne.fuss, null);
  assert.equal(ohne.H, 328);
  // Etikett: das Modul (Box + Rahmen) füllt die Tiefe
  const e = esPlan({ etikett: "feld" });
  nahe(e.plan.box.T + SB.ETIKETT.tiefe, 188.5, 1e-12);
  assert.deepEqual([e.plan.soll.min[1], e.plan.soll.max[1]], [-189, 189]);
  // wird die Box nur durch den Rahmen zu kurz, entfällt das Etikett (Box nimmt die ganze Modultiefe), statt abzulehnen
  const kurz = esPlan({ fachTiefe: 34.5, ny: 1, wand: 5, spiel: 1, etikett: "feld" });
  assert.equal(kurz.plan.box.etikett, null);
  nahe(kurz.plan.box.T, 32.5, 1e-12);
  assert.ok(kurz.hinweise.some((h) => /Etikettfeld entfällt: Box zu kurz/.test(h)), kurz.hinweise.join(" | "));
});

await test("Skript-Hilfen: 2–4 Beispiele je Erzeuger mit „fertig“, Sollwerte = Pläne, Antworten setzen jede Wahl", () => {
  for (const s of [SB.STAPELBOX_SKRIPT, SB.EINSATZ_SKRIPT]) {
    assert.ok(s.beispiele.length >= 2 && s.beispiele.length <= 4 && s.ablauf.length >= 1 && s.hinweise.length >= 3);
    for (const b of s.beispiele) {
      assert.equal(b.antworten.at(-1), "fertig");
      assert.ok(b.erwartet.neu >= 1 && b.erwartet.volumen > 0 && b.erwartet.min.length === 3 && b.erwartet.max.length === 3);
    }
  }
  assert.deepEqual(SB.STAPELBOX_SKRIPT.beispiele.map((b) => b.erwartet.neu), [1, 2, 1, 2]);
  assert.deepEqual(SB.EINSATZ_SKRIPT.beispiele.map((b) => b.erwartet.neu), [8, 6]);
  nahe(SB.STAPELBOX_SKRIPT.beispiele[0].erwartet.volumen, einfachSoll(100, 60, 40, 1.6, 1.2, 4), 1e-6, 1e-10);
  // Beispiel 2: Box + Auflagedeckel, beide geschlossen gerechnet
  const lid = (sbPlan({ breite: 140, tiefe: 90, hoehe: 70, deckel: "auflage" }).plan.deckel as { geo: Geo }).geo;
  nahe(SB.STAPELBOX_SKRIPT.beispiele[1].erwartet.volumen, stapelSoll(140, 90, 70, 1.6, 1.2, 4, 4, 0.35) + stapelSoll(140, 90, lid.H, 1.6, 1.2, 4, 4, 0.35), 1e-6, 1e-10);
  // Leistenmaße der Beispiele ≠ Vorgaben (sonst wäre das Tippen Enter)
  for (const [s, v] of [[SB.STAPELBOX_SKRIPT, SB.STAPELBOX_VORGABEN], [SB.EINSATZ_SKRIPT, SB.EINSATZ_VORGABEN]] as const)
    for (const b of s.beispiele)
      for (const a of b.antworten) {
        const [k, x] = String(a).split("=");
        if (["breite", "tiefe", "hoehe", "zellenX", "zellenY", "fachBreite", "fachTiefe", "fachHoehe"].includes(k)) assert.notEqual(Number(x), v[k], `${k}=${x}`);
      }
  const e2 = SB.EINSATZ_SKRIPT.beispiele[1].erwartet;
  nahe(e2.volumen, 6 * einfachSoll((300 - 2 - 2) / 3, (400 - 2 - 1) / 2, 78, 1.6, 1.2, 3), 1e-6, 1e-10);
  // Maße am Objekt: die Hilfe sagt, was sie tun und wo (noch) nicht – bis Formwerk sie je Wertesatz und Teil abbildet
  assert.ok(SB.STAPELBOX_SKRIPT.hinweise.some((h) => /^Maße am Objekt/.test(h) && /Gridfinity-Raster ändern Breite und Tiefe die Box nicht/.test(h) && /am Deckel-Teil ändert die Höhe die Box/.test(h)));
});

await test("Plan-Neuberechnung ohne Kern: schlechtester von 300 Läufen < 50 ms (mit allen Ausstattungen)", () => {
  let max = 0;
  for (let i = 0; i < 300; i++) {
    const t0 = performance.now();
    SB.stapelboxPlanen(sbw({ hoehe: 40 + (i % 50), griff: "loch", front: "offen", etikett: "feld", faecherX: 4, faecherY: 3, radius: 1 + (i % 7) }));
    max = Math.max(max, performance.now() - t0);
  }
  console.log(`  Plan-Neuberechnung Maximum ${max.toFixed(2)} ms (ohne Kern, ${process.arch})`);
  assert.ok(max < 50, `${max} ms`);
});

// ── 2. Kern ──────────────────────────────────────────────────────────────────────────────────────────────────

if (process.argv.includes("--rein")) {
  console.log(`\n${n} Stapelboxen-Tests bestanden (rein).`);
  process.exit(0);
}
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
const stapelboxen = await zellenPluginLaden("stapelboxen");
const BOX = erzeugerDef(ART_BOX)!, EIN = erzeugerDef(ART_EINSATZ)!;
assert.ok(BOX && EIN, "das Plugin meldet beide Erzeuger an");
assert.deepEqual(BOX.plugin, { id: "stapelboxen", name: "Stapelboxen", version: "1.0.0" });
const info = (h: Handle) => kern.anfrage("info", { handle: h });
type KernInfo = Awaited<ReturnType<typeof info>>;
const schnitt = async (a: Handle, b: Handle) => (await info((await kern.anfrage("boolean", { art: "schneiden", ziel: a, werkzeuge: [b] })).koerper)).volumen;
const abstand = async (a: Handle, b: Handle) => (await kern.anfrage("messen", { a: { handle: a }, b: { handle: b } })).abstand;
const verschoben = async (h: Handle, d: Vec3) => (await kern.anfrage("einbacken", { handle: h, matrix: verschiebung(d) })).handle;
const quader = async (ecke: Vec3, groesse: Vec3) => (await kern.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
// Prüfkörper mit runden Ecken (Rundrechteck breite × tiefe um die Z-Achse, von z0 um hoehe nach oben)
async function rundquader(breite: number, tiefe: number, radius: number, z0: number, hoehe: number) {
  const r = await rundquaderBauen(kern, { ebene: { ursprung: [0, 0, z0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, mitte: [0, 0], breite, tiefe, radius, hoehe });
  if (r.zwischen.length) await kern.anfrage("freigeben", { handles: r.zwischen });
  return r.handle;
}
// Punktprobe im gebauten Körper: im Stoff (innen) oder frei – dann mit dem Abstand zur nächsten Fläche
const punktProbe = (h: Handle, p: Vec3) => kern.anfrage("messen", { a: { punkt: p }, b: { handle: h } });
const wb = new Werkzeugbau(kern, { lebend: () => [] });
const sitzung = wb.sitzung();
type Def = typeof BOX;
async function bauen(def: Def, p: Werte, o: { signal?: AbortSignal; belegen?: (h: Handle) => void; kern?: KernV2 } = {}) {
  const r = await def.plan({ ...p } as Parameter);
  if (!r.ok) assert.fail(`${r.fehler} @${r.feld}`);
  const roh = (r.plan as ZellPlan).roh as BoxPlan;
  const bau = await def.bauen(o.kern ?? kern, r.plan, { signal: o.signal ?? new AbortController().signal, cache: sitzung, belegen: o.belegen ?? (() => {}) } satisfies BauOptionen);
  return { bau, plan: roh, zell: r.plan as ZellPlan };
}
// Ohne Stützen und ohne Splitter druckbar: ebene Flächen, die steiler als 45° nach unten zeigen (Normale außen), nur
// auf dem Bett (Z = 0) oder als Brücke über einem Griffloch (waagrecht, höchstens 2 · 5 mm breit, so tief wie die Wand);
// keine Fläche unter 0,01 mm²
function druckPruefen(i: KernInfo, g: Geo | null, name: string) {
  for (const f of i.flaechen) {
    assert.ok(f.flaeche >= 0.01, `${name}: Splitterfläche (${f.typ}, ${f.flaeche.toExponential(3)} mm² bei ${f.mitte.map((x) => x.toFixed(3))})`);
    if (f.typ !== "eben" || !f.ebene || f.ebene.normale[2] >= -0.7072 || Math.abs(f.mitte[2]) < 1e-6) continue;
    const gr = g?.griff;
    const bruecke = !!gr && Math.abs(f.mitte[2] - gr.z2) < 1e-6 && f.ebene.normale[2] < -0.9999 && f.flaeche <= 2 * gr.ht * g!.w + 1e-6 && 2 * gr.ht <= 10 + 1e-9;
    assert.ok(bruecke, `${name}: Unterseite steiler als 45° (n_z ${f.ebene.normale[2].toFixed(4)}) bei z ${f.mitte[2].toFixed(3)}, ${f.flaeche.toFixed(3)} mm²`);
  }
}
const geoVon = (plan: BoxPlan, rolle: string): Geo | null => (rolle !== "deckel" ? plan.box : plan.deckel?.art === "auflage" ? plan.deckel.geo : null);
// Splitter sind auch lange, schmale Streifen (großer Inhalt): Breite einer Fläche ≈ Inhalt / Diagonale ihrer Netz-Hülle.
// Kanten rasten auf 0 oder ≥ RAST (0,1 mm) ein – schmaler als 0,07 mm darf keine Fläche sein
async function schmalsteFlaeche(h: Handle) {
  const netz = await kern.anfrage("tessellieren", { handle: h, qualitaet: "anzeige" });
  const P = netz.positionen, I = netz.indizes;
  let min = { breite: Infinity, mitte: [0, 0, 0] };
  for (const f of netz.flaechen) {
    let a = 0;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = f.start; k < f.start + f.anzahl; k += 3) {
      const q = [I[k] * 3, I[k + 1] * 3, I[k + 2] * 3];
      const u = [0, 1, 2].map((i) => P[q[1] + i] - P[q[0] + i]), v = [0, 1, 2].map((i) => P[q[2] + i] - P[q[0] + i]);
      a += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      for (const s of q)
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i], P[s + i]);
          hi[i] = Math.max(hi[i], P[s + i]);
        }
    }
    const breite = a / Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if (a > 0 && breite < min.breite) min = { breite, mitte: lo.map((x, i) => (x + hi[i]) / 2) };
  }
  return min;
}
// Jeder Körper gültig und EIN Körper, druckbar (s. o.); Volumen je Teil = Plan; Welthülle aller Teile = Plan
async function pruefen(bau: BauErgebnis, plan: BoxPlan, tol = { abs: 0.01, rel: 2e-6 }) {
  assert.equal(bau.teile.length, plan.soll.neu);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  const infos = new Map<Handle, KernInfo>();
  for (const t of bau.teile) {
    if (!infos.has(t.handle)) {
      const i = await info(t.handle);
      assert.ok(i.gueltig, `${t.name} ungültig`);
      assert.equal(i.koerper, 1, `${t.name}: ${i.koerper} Körper`);
      druckPruefen(i, geoVon(plan, t.rolle), t.name);
      const s = await schmalsteFlaeche(t.handle);
      assert.ok(s.breite >= 0.07, `${t.name}: Splitterfläche ${s.breite.toFixed(4)} mm schmal bei ${s.mitte.map((x) => x.toFixed(3))}`);
      infos.set(t.handle, i);
    }
    const i = infos.get(t.handle)!;
    volumen += i.volumen;
    assert.deepEqual(t.druckOben, [0, 0, 1]);
    for (const p of [anwenden(t.anordnung, i.min), anwenden(t.anordnung, i.max)])
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
  }
  nahe(volumen, plan.soll.volumen, tol.abs, tol.rel);
  for (let k = 0; k < 3; k++) {
    nahe(min[k], plan.soll.min[k], 1e-4);
    nahe(max[k], plan.soll.max[k], 1e-4);
  }
  return [...infos.values()];
}

let bauzeit = { box: 0, einsatz: 0 };
await test(`[${kernArt}] Stapelbox: Vorgabe, einfach, scharf, kleine Radien (Schnitt-Fasen) – gültig, Volumen = Formel bzw. Plan, Hülle`, async () => {
  const t0 = performance.now();
  const v = await bauen(BOX, sbw());
  bauzeit.box = performance.now() - t0;
  await pruefen(v.bau, v.plan);
  nahe((await info(v.bau.teile[0].handle)).volumen, stapelSoll(120, 80, 60, 1.6, 1.2, 4, 4, 0.35), 0.01, 1e-7);
  const e = await bauen(BOX, sbw({ breite: 100, tiefe: 60, hoehe: 40, stapeln: "aus" }));
  nahe((await pruefen(e.bau, e.plan))[0].volumen, einfachSoll(100, 60, 40, 1.6, 1.2, 4), 0.01, 1e-7);
  // kleine Radien ohne Stapelrand: Fase unten als „scharf ∩ rund“ (R 0,5), knapp über der Wand angehoben (1 → 1,1);
  // mit Stapelrand scharf oder auf 2 · Wand + Spiel + 0,3 = 3,85 angehoben – dann alles konzentrisch, Volumen = Formel
  const radien: Werte[] = [{ radius: 0.5, stapeln: "aus" }, { radius: 1, stapeln: "aus", wand: 0.8 }, { radius: 0 }, { radius: 2.25 }, { radius: 3.4 }];
  for (const x of radien) {
    const r = await bauen(BOX, sbw(x));
    const [i] = await pruefen(r.bau, r.plan);
    if (x.radius === 2.25 || x.radius === 3.4) nahe(i.volumen, stapelSoll(120, 80, 60, 1.6, 1.2, 3.85, 4, 0.35), 0.01, 1e-7);
  }
  assert.equal(SB.fasenArt(sbPlan({ radius: 3.4 }).plan.box.Ri, 1.95), "rund"); // vorher „scharf ∩ rund“: Ecke dünner als die Wand
  // gleicher Plan → gleicher Körper aus dem Teil-Cache
  assert.equal((await bauen(BOX, sbw())).bau.teile[0].handle, v.bau.teile[0].handle);
});

await test(`[${kernArt}] Stapelbox mit allem: Fächer, Grifflöcher, Sichtöffnung, Etikett; Schiebedeckel; Auflagedeckel; Gridfinity`, async () => {
  const ausstattungen: Werte[] = [
    { faecherX: 3, faecherY: 2, griff: "loch", front: "offen", etikett: "feld" },
    { breite: 150, tiefe: 220, hoehe: 120, griff: "loch", front: "offen", etikett: "feld", faecherX: 2, radius: 6 },
    { deckel: "schiebe", faecherX: 2, faecherY: 2, griff: "loch", etikett: "feld" },
    { deckel: "schiebe", stapeln: "aus", radius: 1 },
    { deckel: "auflage", stapeln: "aus", radius: 0 },
    { deckel: "auflage", faecherX: 4, faecherY: 3, trennwand: 0.8 },
    { raster: "gridfinity", zellenX: 2, zellenY: 2, mass: "innen", hoehe: 50, faecherX: 2 },
    { breite: 60, tiefe: 40, hoehe: 30, radius: 12, griff: "loch", etikett: "feld", front: "offen" },
  ];
  for (const x of ausstattungen) {
    const r = await bauen(BOX, sbw(x));
    await pruefen(r.bau, r.plan);
  }
});

await test(`[${kernArt}] Fach-Teiler: Regalfach 2 × 2 × 2 (EIN Körper, acht Teile) und 3 × 2 × 1 ohne Rand – Volumen = Formel, Hülle = Fach`, async () => {
  const t0 = performance.now();
  const r = await bauen(EIN, esw());
  bauzeit.einsatz = performance.now() - t0;
  const [i] = await pruefen(r.bau, r.plan);
  assert.equal(new Set(r.bau.teile.map((t) => t.handle)).size, 1, "gleiche Boxen = EIN Körper");
  nahe(i.volumen, stapelSoll(r.plan.box.B, r.plan.box.T, r.plan.box.H, 1.6, 1.2, 4, 4, 0.35), 0.01, 1e-7);
  const s = await bauen(EIN, esw({ fachBreite: 300, fachTiefe: 400, fachHoehe: 80, nx: 3, ny: 2, nz: 1, radius: 3 }));
  nahe((await pruefen(s.bau, s.plan))[0].volumen, einfachSoll(296 / 3, 198.5, 78, 1.6, 1.2, 3), 0.01, 1e-7);
  const e = await bauen(EIN, esw({ griff: "loch", etikett: "feld", nz: 3 }));
  await pruefen(e.bau, e.plan);
});

await test(`[${kernArt}] Passprobe im Kern: gestapelte Boxen und Deckel berühren sich, ohne sich zu schneiden; Schiebedeckel läuft`, async () => {
  for (const [x, seitlich] of [[{}, true], [{ radius: 0 }, true], [{ radius: 1.7, wand: 1.2, spiel: 0.2 }, true], [{ radius: 3.4 }, true]] as const) {
    const { bau, plan } = await bauen(BOX, sbw(x));
    const unten = bau.teile[0].handle, schritt = plan.box.H - plan.box.ueb;
    const oben = await verschoben(unten, [0, 0, schritt]);
    nahe(await schnitt(unten, oben), 0, 1e-4);
    nahe(await abstand(unten, oben), 0, 1e-4);
    // 0,2 tiefer schneidet die obere Box die Aufnahme der unteren: die Boxen sitzen wirklich aufeinander
    assert.ok((await schnitt(unten, await verschoben(unten, [0, 0, schritt - 0.2]))) > 1, JSON.stringify(x));
    // um das Spiel zur Seite gedrückt, gleitet die obere Box die 45°-Aufnahme um dasselbe Maß hoch: Fuß und Übergang
    // liegen dann an, ohne zu schneiden
    if (seitlich) nahe(await schnitt(unten, await verschoben(unten, [plan.box.spiel, 0, schritt + plan.box.spiel])), 0, 1e-3);
  }
  const a = await bauen(BOX, sbw({ deckel: "auflage" }));
  const box = a.bau.teile[0].handle, lid = a.bau.teile[1].handle, g = a.plan.box;
  const lidAuf = await verschoben(lid, [0, 0, g.H - g.ueb]);
  nahe(await schnitt(box, lidAuf), 0, 1e-4);
  nahe(await abstand(box, lidAuf), 0, 1e-4);
  const lidHoehe = (a.plan.deckel as { geo: Geo }).geo.H;
  const boxAufLid = await verschoben(box, [0, 0, g.H - g.ueb + lidHoehe - g.ueb]);
  nahe(await schnitt(lidAuf, boxAufLid), 0, 1e-4);
  nahe(await abstand(lidAuf, boxAufLid), 0, 1e-4);
  // Schiebedeckel: liegt geschlossen auf den Leisten, schneidet nichts – auch halb herausgezogen nicht
  const sch = await bauen(BOX, sbw({ deckel: "schiebe" }));
  const sb = sch.plan.box, platte = sch.bau.teile[1].handle;
  for (const dy of [0, -20, -sb.T / 2]) {
    const zu = await verschoben(platte, [0, dy, sb.schiebe!.zL]);
    nahe(await schnitt(sch.bau.teile[0].handle, zu), 0, 1e-4);
    if (dy === 0) nahe(await abstand(sch.bau.teile[0].handle, zu), 0, 1e-4);
  }
  // nach oben gezogen hält die Lippe den Deckel: 1 mm höher schneidet er die Box
  assert.ok((await schnitt(sch.bau.teile[0].handle, await verschoben(platte, [0, 0, sb.schiebe!.zL + 1]))) > 1);
});

await test(`[${kernArt}] Schiebedeckel bei kleinem Eckradius, dickem Boden und kleinem Spiel: vorn kein Riegel, der Deckel läuft ohne anzustoßen`, async () => {
  for (const x of [{ stapeln: "aus", radius: 0, boden: 2 }, { stapeln: "aus", radius: 1, boden: 2 }, { stapeln: "aus", radius: 2.5, boden: 2 }, { radius: 0, boden: 2 }, { stapeln: "aus", spiel: 0.05, radius: 1.9 }] as Werte[]) {
    const { bau, plan } = await bauen(BOX, sbw({ deckel: "schiebe", ...x }));
    await pruefen(bau, plan);
    const g = plan.box, sc = g.schiebe!, box = bau.teile[0].handle, platte = bau.teile[1].handle;
    // vor der Innenkante der vorderen Lippe steht über der Leiste nichts (sonst ein Riegel über die ganze Breite)
    const vorn = await quader([-g.B / 2 - 1, -g.T / 2 - 1, sc.zL + 1e-3], [g.B + 2, g.w + sc.g + 1, g.H + 1 - sc.zL]);
    nahe(await schnitt(box, vorn), 0, 1e-6);
    // geschlossen, ein Viertel und halb herausgezogen: kein Schnitt mit der Box (auch nicht an der Ecke der Nut)
    for (const dy of [0, -g.T / 4, -g.T / 2]) nahe(await schnitt(box, await verschoben(platte, [0, dy, sc.zL])), 0, 1e-6);
  }
});

await test(`[${kernArt}] Schiebedeckel mit Stapelrand: die nächste Box steht auf dem Rand (nicht auf dem Deckel) und wird seitlich nicht geführt`, async () => {
  const { bau, plan } = await bauen(BOX, sbw({ deckel: "schiebe" }));
  const g = plan.box, box = bau.teile[0].handle, deckel = await verschoben(bau.teile[1].handle, [0, 0, g.schiebe!.zL]);
  const oben = await verschoben(box, [0, 0, g.H]);
  nahe(await schnitt(box, oben), 0, 1e-6);
  nahe(await abstand(box, oben), 0, 1e-4);
  assert.ok((await abstand(deckel, oben)) > 2, "Abstand zum Deckel");
  assert.ok((await schnitt(box, await verschoben(box, [0, 0, g.H - 0.2]))) > 1, "tiefer geht nicht: sie steht auf dem Rand");
  nahe(await schnitt(box, await verschoben(box, [3, 0, g.H])), 0, 1e-6); // ohne Führung verschiebbar
});

await test(`[${kernArt}] Gridfinity-Box: ein Behälter mit n Zellen (42 · n − 0,5) geht senkrecht hinein – auch mit Schiebedeckel und Stapelrand`, async () => {
  for (const x of [{ zellenX: 2, zellenY: 1, mass: "innen", hoehe: 45, stapeln: "aus", deckel: "schiebe" }, { zellenX: 3, zellenY: 2, deckel: "schiebe" }, { zellenX: 2, zellenY: 2, deckel: "schiebe", wand: 0.8 }, { zellenX: 2, zellenY: 1 }] as Werte[]) {
    const { bau, plan } = await bauen(BOX, sbw({ raster: "gridfinity", ...x }));
    const g = plan.box, W = 42 * Number(x.zellenX) - 0.5, D = 42 * Number(x.zellenY) - 0.5;
    // Behälter als scharfkantiger Quader (ungünstiger als seine runden Ecken), vom Boden bis über die Oberkante
    nahe(await schnitt(bau.teile[0].handle, await quader([-W / 2, -D / 2, g.b + 0.01], [W, D, g.H + 5 - g.b])), 0, 1e-6);
  }
});

await test(`[${kernArt}] Gridfinity-Box mit großem Eckradius: Behälter (Ecken 3,75) und Grundplatte (Ecken 4) gehen senkrecht hinein – an den Ecken bleibt die Luft der Seiten (0,75 mm)`, async () => {
  const faelle: Werte[] = [
    { zellenX: 1, zellenY: 1, stapeln: "aus", radius: 20 }, // Regression: innen 43 × 43 mit Radius 18,4 – der Behälter schnitt 5559 mm³ aus den Ecken
    { zellenX: 2, zellenY: 1, radius: 30 }, // mit Stapelrand: die engste Stelle ist der Fußraum
    { zellenX: 2, zellenY: 1, stapeln: "aus", deckel: "schiebe", radius: 12 }, // … die Öffnung zwischen den Leisten
    { zellenX: 2, zellenY: 2, deckel: "schiebe", wand: 0.8, radius: 20 }, // Fuß und Leisten, die Leisten enger
    { zellenX: 1, zellenY: 2, stapeln: "aus", deckel: "auflage", radius: 25 },
  ];
  for (const x of faelle) {
    const { bau, plan } = await bauen(BOX, sbw({ raster: "gridfinity", ...x }));
    await pruefen(bau, plan);
    const g = plan.box, box = bau.teile[0].handle, wo = JSON.stringify(x);
    const W = GF.raster * Number(x.zellenX), D = GF.raster * Number(x.zellenY), z0 = g.b + 0.01, h = g.H + 5 - g.b;
    // der Behälter mit seinen runden Ecken, vom Boden bis über die Oberkante: kein Schnitt
    nahe(await schnitt(box, await rundquader(W - 0.5, D - 0.5, GF.ecke, z0, h)), 0, 1e-6);
    // Lehre: der Behälter ringsum 0,74 mm größer (Ecken 3,75 + 0,74) geht noch hinein, 0,76 mm größer nicht mehr – die
    // Luft ist rundum 0,75 mm, auch an den Ecken
    nahe(await schnitt(box, await rundquader(W + 0.98, D + 0.98, GF.ecke + 0.74, z0, h)), 0, 1e-6);
    assert.ok((await schnitt(box, await rundquader(W + 1.02, D + 1.02, GF.ecke + 0.76, z0, h))) > 0.05, wo);
    // die Grundplatte (42 · n, Ecken 4 mm, 5 mm hoch) liegt frei auf dem Boden – die Lehre oben ist zugleich sie + 0,49
    nahe(await schnitt(box, await rundquader(W, D, GF.zellenEcke, z0, 5)), 0, 1e-6);
    // Punktprobe am Scheitel der Behälter-Ecke (auf der Diagonalen, hinten rechts) in den engen Zonen – Fußraum, Mitte,
    // zwischen den Leisten: frei, und zur Wand bleiben mindestens 0,75 mm; in der engsten Zone genau 0,75
    const ex = W / 2 - 0.25 - GF.ecke * (1 - Math.SQRT1_2), ey = D / 2 - 0.25 - GF.ecke * (1 - Math.SQRT1_2);
    let luft = Infinity;
    for (const z of [g.H / 2, ...(g.kav.fc ? [(g.b + g.kav.zs) / 2] : []), ...(g.schiebe ? [g.H - 0.5] : [])]) {
      const m = await punktProbe(box, [ex, ey, z]);
      assert.ok(!m.innen, `${wo}: die Behälter-Ecke steckt bei z ${z} in der Wand`);
      luft = Math.min(luft, m.abstand);
    }
    nahe(luft, 0.75, 1e-5);
  }
  // unter der Grenze (ohne Stapelrand Radius 6,1: innen 4,5) bleibt die Box, wie sie eingestellt ist
  const klein = await bauen(BOX, sbw({ raster: "gridfinity", zellenX: 1, zellenY: 1, stapeln: "aus", radius: 4 }));
  assert.equal(klein.plan.box.R, 4);
  // Radius 4 → innen 2,4: auf der Diagonalen (21,5 − 2,4) · √2 + 2,4 − (17 · √2 + 3,75) = 1,62 mm bis zur Wand
  const scheitel = 20.75 - GF.ecke * (1 - Math.SQRT1_2);
  nahe((await punktProbe(klein.bau.teile[0].handle, [scheitel, scheitel, 30])).abstand, (21.5 - 2.4) * Math.SQRT2 + 2.4 - (17 * Math.SQRT2 + 3.75), 1e-5);
});

// Wanddicke an der Ecke: Abstand jedes Netzpunkts der Hohlraumhaut im Eckbereich (+x/+y, vom Boden bis unter die
// Aufnahme) zu jeder Außenfläche dort – außen/innen nach der Netznormale relativ zur Eckachse
async function eckDicke(h: Handle, g: Geo) {
  const cx = g.B / 2 - g.R, cy = g.T / 2 - g.R, zOben = g.H - (g.aufnahme ? g.aufnahme.k : 0) - 0.5;
  const netz = await kern.anfrage("tessellieren", { handle: h, qualitaet: "export" });
  const P = netz.positionen, I = netz.indizes, N = netz.normalen;
  const radial = (v: number) => {
    const dx = P[v] - cx, dy = P[v + 1] - cy, l = Math.hypot(dx, dy);
    return l < 1e-9 ? (N[v] + N[v + 1]) / Math.SQRT2 : (N[v] * dx + N[v + 1] * dy) / l;
  };
  const aussen = new Set<number>(), punkte = new Map<string, Vec3>();
  for (const f of netz.flaechen) {
    let summe = 0, n = 0;
    const eigene: Vec3[] = [];
    for (let k = f.start; k < f.start + f.anzahl; k++) {
      const v = I[k] * 3;
      if (!(P[v] > cx - 1.5 && P[v + 1] > cy - 1.5 && P[v + 2] > 0.01)) continue;
      const r = radial(v);
      summe += r;
      n++;
      if (r < -0.05 && P[v + 2] > g.b - 1e-6 && P[v + 2] < zOben) eigene.push([P[v], P[v + 1], P[v + 2]]);
    }
    if (!n) continue;
    if (summe / n > 0.05) aussen.add(f.tag);
    else for (const q of eigene) punkte.set(q.map((x) => x.toFixed(4)).join(","), q);
  }
  assert.ok(aussen.size >= 3 && punkte.size >= 10, `${aussen.size} Außenflächen, ${punkte.size} Hohlraumpunkte`);
  let d = Infinity;
  for (const q of punkte.values())
    for (const tag of aussen) {
      const r = await kern.anfrage("messen", { a: { punkt: q }, b: { handle: h, tag } });
      if (r.abstand > 1e-6) d = Math.min(d, r.abstand);
    }
  return d;
}
await test(`[${kernArt}] Wanddicke an den Ecken = Wand: Fuß, Fußraum, Übergang (gestapelt) und senkrechte Ecke ohne Stapelrand`, async () => {
  // vorher 0,51 / 1,31 / 0,67 / 0,72 mm (Übergang „scharf ∩ rund“, Fußraum scharf, innen scharf bei Radius knapp über der Wand)
  for (const x of [{ wand: 0.8, radius: 2.2 }, { radius: 3 }, { wand: 0.8, radius: 1 }, { stapeln: "aus", wand: 0.8, radius: 1 }] as Werte[]) {
    const { bau, plan } = await bauen(BOX, sbw(x));
    const d = await eckDicke(bau.teile[0].handle, plan.box);
    assert.ok(d >= plan.box.w - 1e-3, `${JSON.stringify(x)}: Ecke ${d.toFixed(4)} mm bei Wand ${plan.box.w}`);
  }
});

await test(`[${kernArt}] Stapelaufnahme bei der kleinsten Wand (0,8): die Wand läuft in der 45°-Fase auf 0,4 mm aus (eine Bahn), nirgends dünner – und trägt die nächste Box`, async () => {
  // Die Eckprobe oben endet unter der Aufnahme. Hier der Rand selbst (Regression: 0,4 mm an der Oberkante, 0,5 bei
  // H − 0,1): Vorgabe 120 × 80 × 60, Radius 4, Wand 0,8 → Fase der Aufnahme 0,4 (halbe Wand, 45°)
  const { bau, plan } = await bauen(BOX, sbw({ wand: 0.8 }));
  await pruefen(bau, plan);
  const box = bau.teile[0].handle, H = 60;
  // Restwand = Stoff quer durch die rechte Wand in einer dünnen Scheibe (0,02 breit, 0,002 hoch): 0,8 bis H − 0,4, dann
  // je 0,1 mm Höhe 0,1 mm weniger, an der Oberkante 0,4 – geschlossen aus Wand und Fase
  const restwand = async (z: number) => (await schnitt(box, await quader([0, -0.01, z - 0.001], [61, 0.02, 0.002]))) / (0.02 * 0.002);
  for (const [dz, soll] of [[1, 0.8], [0.4, 0.8], [0.3, 0.7], [0.2, 0.6], [0.1, 0.5], [0.001, 0.401]]) nahe(await restwand(H - dz), soll, 1e-3);
  // Punktproben knapp unter der Oberkante (dort 0,405 mm Rand): 0,2 mm unter der Außenfläche liegt Stoff, 0,45 mm
  // darunter ist frei – an den Seiten und an der runden Ecke (Achse bei 56/36)
  const stoff = async (p: Vec3) => (await punktProbe(box, p)).innen === true;
  const z = H - 0.005, e = (4 - 0.2) * Math.SQRT1_2, f = (4 - 0.45) * Math.SQRT1_2;
  assert.deepEqual([await stoff([60 - 0.2, 0, z]), await stoff([60 - 0.45, 0, z]), await stoff([0, 40 - 0.2, z]), await stoff([0, 40 - 0.45, z]), await stoff([56 + e, 36 + e, z]), await stoff([56 + f, 36 + f, z])], [true, false, true, false, true, false]);
  // Sitz wie in der Passprobe: beim Stapelschritt Höhe − Überdeckung = 56 berühren sich die Boxen ohne Schnitt, 0,2 tiefer
  // schneidet die obere die Aufnahme, um das Spiel zur Seite gleitet sie die Fase hoch
  nahe(await schnitt(box, await verschoben(box, [0, 0, 56])), 0, 1e-4);
  nahe(await abstand(box, await verschoben(box, [0, 0, 56])), 0, 1e-4);
  assert.ok((await schnitt(box, await verschoben(box, [0, 0, 56 - 0.2]))) > 1);
  nahe(await schnitt(box, await verschoben(box, [0.35, 0, 56 + 0.35])), 0, 1e-3);
});

await test(`[${kernArt}] Keine Splitterflächen an den Grenzfällen der Prüfung (Fuß, Fußfase, Fächer am Fußraum, Mini-Fußraum, Öffnungskanten)`, async () => {
  const faelle: Werte[] = [
    { wand: 2.4, spiel: 0.35, ueberdeckung: 2, breite: 100, tiefe: 100 }, // Fuß 0,05 mm senkrecht
    { wand: 5, spiel: 1, ueberdeckung: 2, breite: 100, tiefe: 100 }, // Fußfase „scharf ∩ rund“ bei Rf 0,3
    // vier Fächer hätten die Trennwand 0,0005 mm neben die Fußraumwand gestellt – jetzt zwei, die Trennwand 7 mm davor
    { breite: 37.002, tiefe: 80, hoehe: 60, wand: 5, spiel: 1, faecherX: 4, trennwand: 1 },
    { breite: 36.99, tiefe: 80, hoehe: 60, wand: 5, spiel: 1, faecherX: 4, trennwand: 1 },
    { boden: 3.46 }, // Fußraum 0,053 mm hoch
    // Kante der Sichtöffnung 0,044 / 0,022 / 0,05 mm vor einer Trennwand, die nach außen weiterläuft: ihre Stirn läge
    // als langer Streifen frei – mit Stapelrand …
    { breite: 80, faecherX: 9, trennwand: 1, radius: 8.6, front: "offen" },
    { breite: 80, faecherX: 9, trennwand: 0.8, radius: 8.6, front: "offen" },
    { breite: 70, faecherX: 8, trennwand: 0.8, radius: 8.4, front: "offen" },
    // … und ohne (0,044 / 0,022 / 0,049 mm; mit Stapelrand hätten diese Boxen jetzt weniger Fächer)
    { breite: 60, faecherX: 9, trennwand: 1.2, radius: 6.4, front: "offen", stapeln: "aus" },
    { breite: 60, faecherX: 10, trennwand: 1, radius: 6.4, front: "offen", stapeln: "aus" },
    { breite: 50, faecherX: 6, trennwand: 1.5, radius: 8, front: "offen", stapeln: "aus" },
    { tiefe: 80, faecherY: 4, trennwand: 1, griff: "loch" }, // Griffloch 0,05 mm neben einer Trennwand
  ];
  for (const x of faelle) {
    const r = await bauen(BOX, sbw(x));
    // gültig, ein Körper, Volumen = Plan, keine Fläche unter 0,01 mm² oder schmaler als 0,07 mm, Unterseiten ≤ 45°
    await pruefen(r.bau, r.plan);
  }
});

await test(`[${kernArt}] Fächer am Boden: in jedem Randfach steht ein 5 mm breiter Prüfkörper auf dem Boden, ohne die Box zu schneiden – lichte Weite dort = geschlossene Formel`, async () => {
  // Regression: 40 mm breit, Trennwand 4, Stapelrand. Jetzt drei Fächer à 9,6: Trennwände um ±6,8 (Flächen ±4,8
  // und ±8,8), die Wand des Fußraums bei ±(20 − 1,6 − 1,95) = ±16,45, Boden 1,2. Vorher vier Fächer: Trennwände um 0 und
  // ±10,2 – das Randfach reichte am Boden von 12,2 bis 16,45 (4,25 mm)
  const { bau, plan } = await bauen(BOX, sbw({ breite: 40, faecherX: 10, trennwand: 4 }));
  await pruefen(bau, plan);
  const box = bau.teile[0].handle, z = 1.2 + 0.02;
  for (const s of [-1, 1]) {
    // Prüfkörper der Breite b, mit einer Seite bei ±x0 (zur Mitte hin), 1 mm tief und 0,3 hoch knapp über dem Boden –
    // 0,005 mm vor der Trennwand-Fläche bei 8,8
    const pruefkoerper = (x0: number, b: number) => quader([s > 0 ? x0 : -x0 - b, -0.5, z], [b, 1, 0.3]);
    nahe(await schnitt(box, await pruefkoerper(8.805, SB.FACH_MIN)), 0, 1e-9);
    // die ganze lichte Weite 16,45 − 8,8 = 7,65 ist frei – und endet an der Fußraumwand (0,01 mm weiter: 0,01 · 1 · 0,3 mm³)
    nahe(await schnitt(box, await pruefkoerper(8.805, 7.64)), 0, 1e-9);
    nahe(await schnitt(box, await pruefkoerper(8.805, 7.655)), 0.01 * 1 * 0.3, 1e-6);
  }
  nahe(await schnitt(box, await quader([-4.795, -0.5, z], [9.59, 1, 0.3])), 0, 1e-9); // das mittlere Fach, 9,6 breit
  // Vorgabe 120 × 80 mit 10 × 10 Fächern: in Y jetzt neun à (76,8 − 8 · 1,2) / 9 = 7,47; das Randfach reicht am Boden von
  // der äußeren Trennwand (Fläche bei 38,4 − 7,47 = 30,93) bis zur Fußraumwand bei 36,45 – 5,52 mm (vorher zehn à 6,6, am
  // Rand unten 4,65). Der Prüfkörper steht im Fach zwischen den X-Trennwänden um 0 und 11,8
  const v = await bauen(BOX, sbw({ faecherX: 10, faecherY: 10 }));
  await pruefen(v.bau, v.plan);
  const y0 = 38.4 - (76.8 - 8 * 1.2) / 9 + 0.005; // 0,005 mm vor der äußeren Trennwand-Fläche
  for (const s of [-1, 1]) nahe(await schnitt(v.bau.teile[0].handle, await quader([5.4, s > 0 ? y0 : -y0 - SB.FACH_MIN, z], [1, SB.FACH_MIN, 0.3])), 0, 1e-9);
});

await test(`[${kernArt}] Teil-Cache: gleiche Maße, andere Ausstattung (Etikett, Griff, Sichtöffnung) → anderer Körper`, async () => {
  const basis = await bauen(BOX, sbw({ hoehe: 50 }));
  const v0 = (await info(basis.bau.teile[0].handle)).volumen;
  for (const x of [{ etikett: "feld" }, { griff: "loch" }, { front: "offen" }] as Werte[]) {
    const r = await bauen(BOX, sbw({ hoehe: 50, ...x }));
    assert.deepEqual([r.plan.box.B, r.plan.box.T, r.plan.box.H], [basis.plan.box.B, basis.plan.box.T, basis.plan.box.H]);
    assert.notEqual(r.bau.teile[0].handle, basis.bau.teile[0].handle, JSON.stringify(x));
    assert.ok(Math.abs((await info(r.bau.teile[0].handle)).volumen - v0) > 1, JSON.stringify(x));
    nahe((await info(r.bau.teile[0].handle)).volumen, r.plan.soll.volumen, 0.01, 2e-6);
  }
});

await test(`[${kernArt}] Zwischenkörper gibt das Plugin selbst und früh frei: für den Vermittler bleibt nach dem Bau nichts, höchstens die Hälfte lebt gleichzeitig`, async () => {
  // Was das Plugin am Bauende noch hält (weder freigegeben noch Ergebnis oder Cache), gibt der Vermittler in schliessen()
  // frei – sein Zähler handles sagt, wie viele das wären
  const schliessen = Vermittler.prototype.schliessen;
  const reste: number[] = [];
  Vermittler.prototype.schliessen = function (this: Vermittler) {
    if (!this.geschlossen) reste.push(this.handles);
    return schliessen.call(this);
  };
  // Kern-Hülle zwischen Vermittler und Kern: zählt angelegte und freigegebene Handles (der Teil-Cache baut am Kern vorbei)
  let lebend = 0, spitze = 0, angelegt = 0;
  const huelle = {
    anfrage: async (art: string, d: { handles?: Handle[] }, o?: unknown) => {
      const r = (await (kern.anfrage as (a: string, d: unknown, o?: unknown) => Promise<Record<string, unknown>>)(art, d, o)) ?? {};
      if (art === "freigeben") lebend -= d.handles!.length;
      else if (art !== "info" && art !== "messen" && art !== "status") {
        const neu = ["koerper", "handle", "kurve"].filter((k) => typeof r[k] === "number").length + (Array.isArray(r.regionen) ? r.regionen.length : 0);
        lebend += neu;
        angelegt += neu;
      }
      spitze = Math.max(spitze, lebend);
      return r;
    },
  } as unknown as KernV2;
  try {
    // eigene Maße: nichts davon liegt schon im Teil-Cache dieser Sitzung (die Deckelplatte hängt nicht von der Höhe ab)
    for (const x of [{ breite: 121.3, faecherX: 4, faecherY: 3, griff: "loch", front: "offen", etikett: "feld" }, { breite: 121.3, deckel: "schiebe", radius: 1, stapeln: "aus" }] as Werte[]) {
      const vorher = angelegt;
      const { bau, plan } = await bauen(BOX, sbw(x), { kern: huelle });
      await pruefen(bau, plan);
      console.log(`  ${JSON.stringify(x)}: ${angelegt - vorher} Handles angelegt, höchstens ${spitze} gleichzeitig, am Ende ${lebend} (Ergebnis im Teil-Cache)`);
      assert.ok(angelegt - vorher > 10 && spitze <= (angelegt - vorher) / 2, `${spitze} von ${angelegt - vorher} gleichzeitig`);
      assert.equal(lebend, new Set(bau.teile.map((t) => t.handle)).size, "am Ende leben nur die Körper der Teile");
      lebend = spitze = 0;
    }
  } finally {
    Vermittler.prototype.schliessen = schliessen;
  }
  assert.deepEqual(reste, [0, 0], "nach dem Bau hatte der Vermittler noch etwas abzuräumen");
});

await test(`[${kernArt}] Umriss (Vorschau-Stufe): je Teil die Hülle als Rundquader aus dem Cache – Volumen = Rundquader`, async () => {
  const quelle = readFileSync(join(pluginOrdner("stapelboxen"), "plugin.js"), "utf8");
  assert.ok(quelle.includes("export default function (fw) {"));
  await zellenPluginAusCode({
    id: "sbprobe", name: "Stapelboxen-Probe", mitgeliefert: true,
    code: `${quelle.replace("export default function (fw) {", "function stapelboxenAnmelden(fw) {")}
export default function (fw) {
  fw.erzeuger({ art: "sb-probe", version: 1, name: "SB-Probe", parameter: {}, async bauen(a, kern, o) { return umrissTeile(kern, a.plan, o); } });
}`,
  });
  const PROBE = erzeugerDef("sbprobe--sb-probe")!; // Probe-Zelle: Art mit Namensraum
  for (const [def, p] of [[BOX, sbw({ deckel: "auflage" })], [BOX, sbw({ deckel: "schiebe" })], [EIN, esw()]] as const) {
    const r = await def.plan({ ...p } as Parameter);
    assert.ok(r.ok);
    const plan = (r.plan as ZellPlan).roh as BoxPlan;
    const u = await PROBE.bauen(kern, { roh: { plan }, vorschau: "voll" } satisfies ZellPlan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} });
    assert.equal(u.teile.length, plan.soll.neu);
    for (const t of u.teile) {
      const um = plan.umriss[plan.teile.find((x) => x.rolle === t.rolle)!.bau === "deckel" ? 1 : 0];
      nahe((await info(t.handle)).volumen, rr(um.breite / 2, um.tiefe / 2, um.radius) * um.hoehe, 1e-3, 1e-9);
    }
  }
  // Budget: bis 16 Fächer voll, darüber Umriss bis V; Fach-Teiler bis 64 Boxen voll
  const vorschau = async (def: Def, p: Werte) => ((await def.plan(p as Parameter)) as { ok: true; plan: ZellPlan }).plan.vorschau;
  assert.equal(sbPlan({ faecherX: 4, faecherY: 4 }).plan.auto, true);
  assert.equal(sbPlan({ faecherX: 5, faecherY: 4 }).plan.auto, false);
  assert.equal(await vorschau(BOX, sbw({ faecherX: 4, faecherY: 4 })), "voll");
  assert.equal(await vorschau(BOX, sbw({ faecherX: 5, faecherY: 4 })), "umriss");
  assert.deepEqual([esPlan({ nx: 8, ny: 8, nz: 1 }).plan.auto, esPlan({ nx: 10, ny: 7, nz: 1 }).plan.auto, esPlan({ nx: 4, ny: 4, nz: 4 }).plan.auto], [true, false, true]);
  assert.equal(await vorschau(EIN, esw({ nx: 8, ny: 8, nz: 1 })), "voll");
  assert.equal(await vorschau(EIN, esw({ nx: 10, ny: 7, nz: 1 })), "umriss");
});

await test(`[${kernArt}] Absagen über die echte Zelle: fw.fehler mit Feld (Stapelbox, Deckel, Fach-Teiler) – ohne Programmstelle; im Gridfinity-Raster Klemmen statt Absage`, async () => {
  const absage = async (def: Def, p: Werte, feld: string, muster: RegExp) => {
    const r = await def.plan({ ...p } as Parameter);
    if (r.ok) assert.fail(`Absage erwartet (${feld})`);
    assert.equal(r.feld, feld, r.fehler);
    assert.match(r.fehler, muster);
    assert.doesNotMatch(r.fehler, /plugin\.js|\(\w+:\d+\)/, "Absage für den Nutzer, kein Programmfehler");
  };
  await absage(BOX, sbw({ breite: 20, wand: 5 }), "breite", /^Zu schmal/);
  await absage(BOX, sbw({ tiefe: 20, wand: 3 }), "tiefe", /^Zu kurz/);
  await absage(BOX, sbw({ deckel: "schiebe", tiefe: 30, radius: 14 }), "deckel", /gerade Seitenwände/);
  await absage(BOX, sbw({ deckel: "auflage", stapeln: "aus", breite: 20, tiefe: 40, wand: 4 }), "breite", /^Auflagedeckel: Zu schmal/);
  // Im Gridfinity-Raster begrenzt der Plan den Eckradius (Ecken der Behälter) – Radius 30 an einer Zelle mit
  // Schiebedeckel war eine Absage am Deckel („gerade Seitenwände“), jetzt ein Hinweis
  const gf = await BOX.plan({ ...sbw({ raster: "gridfinity", zellenX: 1, zellenY: 1, radius: 30, deckel: "schiebe" }) } as Parameter);
  assert.ok(gf.ok && gf.hinweise?.some((h) => /^Eckradius auf 8,05 mm begrenzt \(Gridfinity/.test(h)), JSON.stringify(gf));
  await absage(EIN, esw({ fachBreite: 100, nx: 10 }), "nx", /höchstens 4 Boxen nebeneinander/);
  await absage(EIN, esw({ fachHoehe: 40, nz: 10 }), "nz", /Fach zu niedrig für 10 Lagen/);
  await absage(EIN, esw({ fachHoehe: 10, luft: 9, nz: 1 }), "fachHoehe", /^Fach zu niedrig: je Box/);
  await absage(EIN, esw({ fachBreite: 30, nx: 1, wand: 5, nz: 2, spiel: 1 }), "fachBreite", /^Zu schmal/);
});

// Zufallsprobe: feste Saat, Werte über den ganzen Bereich mit Grenzwerten – Plan (über die Zelle, gleich dem reinen
// Plan) ok oder Absage mit Feld; wenn ok, ist jeder Körper gültig, EIN Körper je Teil, Volumen und Hülle wie geplant,
// ohne Splitterflächen und Unterseiten steiler als 45°. Dazu je Art Wertesätze, die abgelehnt werden müssen
const ERZWUNGEN_BOX: Werte[] = [
  { raster: "frei", mass: "aussen", breite: 20, wand: 5, stapeln: "rand" },
  { raster: "frei", mass: "aussen", tiefe: 20, wand: 3, stapeln: "rand" },
  { raster: "frei", mass: "aussen", breite: 20, tiefe: 40, wand: 4, deckel: "auflage", stapeln: "aus" }, // der Deckel hat einen Fuß: innen zu schmal
  { raster: "frei", mass: "aussen", breite: 100, tiefe: 30, radius: 14, wand: 1.6, deckel: "schiebe", stapeln: "aus" },
];
const ERZWUNGEN_EINSATZ: Werte[] = [{ fachBreite: 100, nx: 10 }, { fachHoehe: 10, luft: 9, nz: 1 }, { fachTiefe: 30, ny: 1, nz: 2, wand: 5, spiel: 1 }];
for (const [def, vorgaben, planen, saat, name, anzahl, erzwungen] of [
  [BOX, SB.STAPELBOX_VORGABEN, SB.stapelboxPlanen, 20261116, "Stapelbox", 30, ERZWUNGEN_BOX],
  [EIN, SB.EINSATZ_VORGABEN, SB.einsatzPlanen, 611, "Fach-Teiler", 40, ERZWUNGEN_EINSATZ], // zufällige Teilungen sprengen oft das Fach
] as const) {
  await test(`[${kernArt}] Zufallsprobe ${name}: ${anzahl} Wertesätze mit Grenzwerten und ${erzwungen.length} Absagen – Plan über die Zelle ok oder Feld; gebaut gültig, ein Körper je Teil, druckbar`, async () => {
    const z = zufall(saat);
    let gebaut = 0, abgesagt = 0;
    for (let i = 0; i < anzahl + erzwungen.length; i++) {
      const p = { ...zufallsWerte(z, vorgaben), ...(i >= anzahl ? erzwungen[i - anzahl] : {}) };
      // über die echte Zelle: dieselbe Antwort wie der reine Plan, eine Absage kommt mit Feld an
      const direkt = planen(p), r = await def.plan({ ...p } as Parameter);
      assert.equal(r.ok, direkt.ok, JSON.stringify(p));
      if (!r.ok) {
        assert.ok(r.feld && Object.hasOwn(vorgaben, r.feld) && !direkt.ok && r.feld === direkt.feld, `${JSON.stringify(p)}: ${r.fehler} @${r.feld}`);
        abgesagt++;
        continue;
      }
      assert.ok(i < anzahl, `Absage erwartet: ${JSON.stringify(p)}`);
      try {
        const b = await bauen(def, p);
        await pruefen(b.bau, b.plan, { abs: 0.05, rel: 1e-5 });
      } catch (e) {
        console.error(`  Wertesatz ${i}: ${JSON.stringify(p)}`);
        throw e;
      }
      gebaut++;
    }
    console.log(`  ${gebaut} gebaut, ${abgesagt} mit Feld abgesagt`);
    assert.ok(gebaut >= 20 && abgesagt >= erzwungen.length, `nur ${gebaut} gebaut, ${abgesagt} abgesagt`);
  });
}

await test(`[${kernArt}] Abbruch vor dem Bau: nichts belegt, kein Kernaufruf`, async () => {
  for (const [def, p] of [[BOX, sbw({ deckel: "auflage", faecherX: 3 })], [EIN, esw()]] as const) {
    const r = await def.plan({ ...p, hoehe: 77 } as Parameter);
    assert.ok(r.ok);
    const c = new AbortController();
    c.abort();
    const belegt: Handle[] = [];
    await assert.rejects(() => def.bauen(kern, r.plan, { signal: c.signal, cache: sitzung, belegen: (h) => belegt.push(h) }));
    assert.deepEqual(belegt, []);
  }
});

await test(`[${kernArt}] Bauzeit der Vorgabe (neu, ohne Cache)`, () => {
  console.log(`  Stapelbox 120 × 80 × 60 mit Stapelrand: ${bauzeit.box.toFixed(0)} ms · Fach-Teiler 2 × 2 × 2: ${bauzeit.einsatz.toFixed(0)} ms (${kernArt})`);
  assert.ok(bauzeit.box > 0 && bauzeit.einsatz > 0 && bauzeit.box < (kernArt === "nativ" ? 5000 : 15000));
});

sitzung.abgeben();
await wb.leeren(); // vor dem Aufräumen der Szene (aufraeumen {lebend: []} gäbe sonst Cache-Handles frei)
await kern.anfrage("aufraeumen", { lebend: [] });

// ── 3. Erzeuger-Rahmen: der echte Befehl ─────────────────────────────────────────────────────────────────────

kernSetzen(kern);
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
katalogAnmelden();
grundwerkzeugeAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
vorschauKernSetzen("wasm");
assert.deepEqual([befehl(BEFEHL_BOX)?.name, befehl(BEFEHL_BOX)?.symbol, befehl(BEFEHL_EINSATZ)?.name], ["Stapelbox", "▭", "Fach-Teiler"]);
assert.deepEqual(befehl(BEFEHL_BOX)?.skript?.beispiele, SB.STAPELBOX_SKRIPT.beispiele);
assert.deepEqual(befehl(BEFEHL_EINSATZ)?.skript?.beispiele, SB.EINSATZ_SKRIPT.beispiele);
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 120000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function ruhe() {
  await schlaf(50);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value && stapelboxen.leitung.offen === 0, "Ruhe");
  await schlaf(10);
}
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const neueSzene = async () => {
  laden(leererZustand());
  await ruhe();
  gesehen.clear();
  await kern.anfrage("aufraeumen", { lebend: [] });
  einstellen("befehlsVorgaben", {});
};
async function bedienen(id: string, texte: readonly SkriptAntwort[], o: Parameters<typeof starten>[1] = { quelle: "fern" }) {
  const lauf = starten(id, o);
  for (const a of texte) {
    const f = await warteAuf(() => anforderung.value, `Anforderung für ${String(a)}`);
    const x = antwortAuslegen(a, f);
    assert.ok(x.ok, `${String(a)}: ${!x.ok && x.grund}`);
    antworten(x.antwort);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(r.status, "fertig", JSON.stringify(r));
  await ruhe();
}
async function szeneSoll() {
  let v = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const o of koerperListe()) {
    const i = await info(o.handle);
    assert.ok(i.gueltig);
    assert.equal(i.koerper, 1);
    v += i.volumen;
    for (const p of [anwenden(o.platzierung, i.min), anwenden(o.platzierung, i.max)])
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
  }
  return { neu: koerperListe().length, volumen: v, min, max };
}
for (const [id, skript] of [[BEFEHL_BOX, SB.STAPELBOX_SKRIPT], [BEFEHL_EINSATZ, SB.EINSATZ_SKRIPT]] as const) {
  await test(`[${kernArt}] Skript-Beispiele ${id} über den echten Befehl: Objekte, Volumen und Hülle wie erwartet`, async () => {
    for (const bsp of skript.beispiele) {
      await neueSzene();
      await bedienen(id, bsp.antworten);
      const ist = await szeneSoll();
      assert.equal(ist.neu, bsp.erwartet.neu, bsp.ergebnis);
      nahe(ist.volumen, bsp.erwartet.volumen, 0.01, 2e-6);
      for (let k = 0; k < 3; k++) {
        nahe(ist.min[k], bsp.erwartet.min[k], 1e-3);
        nahe(ist.max[k], bsp.erwartet.max[k], 1e-3);
      }
      for (const o of koerperListe()) {
        assert.equal(o.erzeuger?.plugin?.id, "stapelboxen");
        assert.deepEqual(o.druckOben, [0, 0, 1]);
      }
    }
  });
}

await test(`[${kernArt}] Parameter ändern (erzeuger.bearbeiten), Speichern/Laden, Weiterbearbeiten und Undo`, async () => {
  await neueSzene();
  await bedienen(BEFEHL_BOX, SB.STAPELBOX_SKRIPT.beispiele[0].antworten);
  const [alt] = koerperListe();
  assert.equal(alt.erzeuger?.art, ART_BOX);
  assert.equal(alt.erzeuger?.version, 1);
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["hoehe=70", "fertig"], { parameter: { id: alt.id } });
  const neu = koerperListe()[0];
  assert.equal(neu.id, alt.id);
  assert.deepEqual(neu.platzierung, alt.platzierung);
  assert.equal(neu.erzeuger!.parameter.hoehe, 70);
  nahe((await info(neu.handle)).volumen, einfachSoll(100, 60, 70, 1.6, 1.2, 4), 0.01, 1e-7);
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const datei = await projektSchreiben(zustand.peek());
  laden(alsZustand(await projektLesen(datei)));
  await ruhe();
  const geladen = koerperListe()[0];
  assert.equal(geladen.id, alt.id);
  assert.deepEqual(geladen.erzeuger, neu.erzeuger);
  nahe((await info(geladen.handle)).volumen, einfachSoll(100, 60, 70, 1.6, 1.2, 4), 0.01, 1e-7);
  uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [geladen.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["stapeln=rand", "ueberdeckung=4", "spiel=0.35", "hoehe=60", "breite=120", "tiefe=80", "fertig"], { parameter: { id: geladen.id } });
  nahe((await info(koerperListe()[0].handle)).volumen, stapelSoll(120, 80, 60, 1.6, 1.2, 4, 4, 0.35), 0.01, 1e-7);
  rueckgaengig();
  nahe((await info(koerperListe()[0].handle)).volumen, einfachSoll(100, 60, 70, 1.6, 1.2, 4), 0.01, 1e-7);
});

await test(`[${kernArt}] Maße am Objekt: Breite der freien Box parametrisch; im Gridfinity-Raster und am Deckel-Teil noch ohne passende Abbildung (festgehalten)`, async () => {
  const masz = async (o: K) => {
    const i = await info(o.handle);
    const a = anwenden(o.platzierung, i.min), b = anwenden(o.platzierung, i.max);
    return [b[0] - a[0], b[1] - a[1], b[2] - a[2]].map((v) => Math.round(v * 1000) / 1000);
  };
  const mass = async (o: K, achse: "x" | "y" | "z", wert: number) => {
    assert.equal((await starten("bearbeiten.mass", { parameter: { id: o.id, achse, wert } })).status, "fertig");
    await ruhe();
  };
  const finde = (name: RegExp) => koerperListe().find((o) => name.test(o.name))!;
  // frei: Breite 100 → 120 setzt breite, die Box wird neu gerechnet
  await neueSzene();
  await bedienen(BEFEHL_BOX, SB.STAPELBOX_SKRIPT.beispiele[0].antworten);
  await mass(koerperListe()[0], "x", 120);
  const breiter = koerperListe()[0];
  assert.equal(breiter.erzeuger!.parameter.breite, 120);
  nahe((await info(breiter.handle)).volumen, einfachSoll(120, 60, 40, 1.6, 1.2, 4), 0.01, 1e-7);
  // Gridfinity: die Abbildung x → breite trifft einen versteckten Parameter – die Box bleibt, breite springt (Formwerk
  // bildet Maße noch nicht je Wertesatz ab, etwa x → zellenX in Schritten von 42 mm; Hilfe nennt das)
  await neueSzene();
  await bedienen(BEFEHL_BOX, SB.STAPELBOX_SKRIPT.beispiele[3].antworten);
  const gf = finde(/^Stapelbox/), vorher = await masz(gf);
  await mass(gf, "x", vorher[0] + 42);
  assert.deepEqual(await masz(finde(/^Stapelbox/)), vorher);
  assert.equal(finde(/^Stapelbox/).erzeuger!.parameter.breite, Number(SB.STAPELBOX_VORGABEN.breite) + 42);
  // Auflagedeckel: die Höhe am Deckel-Teil ändert hoehe, also die Box (noch keine Abbildung je Teil)
  await neueSzene();
  await bedienen(BEFEHL_BOX, SB.STAPELBOX_SKRIPT.beispiele[1].antworten);
  const deckel = finde(/^Auflagedeckel/), dh = (await masz(deckel))[2];
  await mass(deckel, "z", 20);
  nahe((await masz(finde(/^Stapelbox/)))[2], 70 + 20 - dh, 1e-3);
  nahe((await masz(finde(/^Auflagedeckel/)))[2], dh, 1e-3);
});

await test(`[${kernArt}] Esc während der Vorschau: Szene unverändert, keine Reste`, async () => {
  await neueSzene();
  const vorher = zustand.value.szene;
  const lauf = starten(BEFEHL_BOX);
  await warteAuf(() => anforderung.value, "Frage");
  const f = anforderung.value;
  assert.ok(antworten({ art: "wahl", gruppe: "deckel", wert: "auflage" }));
  await warteAuf(() => anforderung.value !== f && anforderung.value, "neue Frage");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  await ruhe();
  assert.equal(zustand.value.szene, vorher);
  assert.equal(koerperListe().length, 0);
});

vorschauKernSetzen(null);
await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${n} Stapelboxen-Tests bestanden (${kernArt}).`);
process.exit(0);
