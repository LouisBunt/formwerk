// Ein Fall der Referenzteile-Prüfung (Oracle): Ordner tests/oracle/<nn-name>/ mit
//   rezept.json   – der Teil in Formwerks eigenem Ablauf: Schritte wie formwerk_stapel ({befehl, antworten | parameter,
//                   auswahl, als}, {objekt}, {erzeuger}, {pruefe}) – oder ein Rezept {name, parameter, schritte, ergebnis}
//                   für rezept.anlegen; optional eingabe (STL aus einer Form, wird vorher importiert: Alias $eingabe)
//   erwartet.json – Sollwerte mit Quelle und Formeln (siehe README.md im Ordner tests/oracle)
//   teil.scad     – optional, aus „form“ erzeugt (--scad-schreiben): derselbe Teil für OpenSCAD
// Rein bis auf das Lesen der Dateien.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FormelFehler, tiefAuswerten, wert, werteAuswerten } from "./ausdruck.ts";

export type Vec3 = [number, number, number];
export type Kern = "wasm" | "nativ";
export const KERNE: readonly Kern[] = ["wasm", "nativ"];
export type Format = "step" | "brep" | "stl" | "3mf";
export const FORMATE: readonly Format[] = ["step", "brep", "stl", "3mf"];
// Was verglichen werden kann (erwartet.json „vergleich“ schränkt ein)
export const GROESSEN = ["koerper", "volumen", "flaeche", "schwerpunkt", "huelle", "flaechen"] as const;
export type Groesse = (typeof GROESSEN)[number];
// Was ein bekannter Befund erklären darf (bekannt.betrifft): die Größen, die Gültigkeit, den Formabgleich, den Roundtrip
// und einen Fehler beim Abspielen oder Messen – nie einen Absturz oder Hänger des Arbeiters
export const BEKANNT_ARTEN = [...GROESSEN, "gueltig", "form", "roundtrip", "fehler"] as const;
export type BekanntArt = (typeof BEKANNT_ARTEN)[number];
export interface Bekannt {
  befund: string; // der Fehler in Worten, mit Plan
  betrifft: BekanntArt[]; // nur diese Abweichungen zählen als bekannt, alles andere bleibt rot
}

// Standard-Toleranzen: Volumen und Fläche rechnet der Kern aus dem B-Rep (Gauß-Integration) auf ≤ 1e-8 genau, den
// Schwerpunkt misst er am feinen Netz auf ≤ 0,003 mm, die Hülle genau – ein Vieleck (Netzkörper) braucht eine eigene,
// in der Methode begründete Toleranz
export const TOLERANZ_REL = 1e-6;
export const TOLERANZ_ABS = 0.01;

export interface Huelle {
  min: Vec3;
  max: Vec3;
}

// Formbaum (CSG) – Referenznetz über manifold-3d und teil.scad für OpenSCAD (form.ts)
export type FormKnoten = Record<string, unknown>;

export interface RezeptDatei {
  notiz?: string;
  // Stapel (stapel.ausfuehren) – oder Rezept (rezept.anlegen), wenn ergebnis gesetzt ist
  schritte: Record<string, unknown>[];
  name?: string;
  parameter?: Record<string, unknown>;
  ergebnis?: string[];
  // STL aus einer Form, vor den Schritten importiert (datei.importieren, Lage aus der Datei) – Alias $eingabe
  eingabe?: { form: FormKnoten; segmente?: number; werte?: Record<string, unknown> };
  // Nur beim Rezept: Stapel-Schritte danach, z. B. {setzen: {id: "<Rezeptname>", parameter}} – spielt das Rezept mit
  // neuen Werten neu ab; gemessen wird erst danach
  danach?: Record<string, unknown>[];
}

export interface Erwartet {
  quelle: string; // „analytisch“
  methode: string; // Formeln in Worten
  koerper: number;
  volumen: number;
  flaeche: number;
  schwerpunkt?: Vec3; // Pflicht, wenn verglichen; sonst fehlt es (kein Platzhalter)
  huelle?: Huelle; // ebenso
  flaechen?: number;
  vergleich: Groesse[]; // was verglichen wird (Standard: alles, was angegeben ist)
  toleranz: { rel: number; abs: number; oberflaeche?: number; kerne: number };
  // legitime Kernunterschiede: nur diese Größen vergleichen, oder dieser Kern kann es (noch) nicht – dann wird ein Fehler
  // mit diesem Teiltext erwartet (gelingt es doch, ist der Fall rot: die Einschränkung ist veraltet)
  kerne: Partial<Record<Kern, { vergleich?: Groesse[]; fehler?: string; notiz: string }>>;
  bekannt: Partial<Record<Kern, Bekannt>>; // bekannter Fehler je Kern (was er betrifft, zählt getrennt und bricht nicht ab)
  roundtrip: Format[];
  form?: FormKnoten; // ausgewertet (Zahlen)
  segmente?: number; // Feinheit des Referenznetzes (Standard aus der Sehne)
  notiz?: string;
}

export interface Fall {
  name: string; // Ordnername, z. B. „04-quader-durchgangsloch“
  ordner: string;
  rezept: RezeptDatei;
  erwartet: Erwartet;
  werte: Record<string, number>;
  scad: string | null; // Pfad zu teil.scad, falls vorhanden
}

export class FallFehler extends Error {
  constructor(fall: string, text: string) {
    super(`${fall}: ${text}`);
    this.name = "FallFehler";
  }
}

const istVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every((v) => typeof v === "number" && Number.isFinite(v));
const ERWARTET_SCHLUESSEL = new Set(["quelle", "methode", "werte", "koerper", "volumen", "flaeche", "schwerpunkt", "huelle", "flaechen", "vergleich", "toleranz", "kerne", "bekannt", "roundtrip", "form", "segmente", "notiz"]);
const REZEPT_SCHLUESSEL = new Set(["notiz", "schritte", "name", "parameter", "ergebnis", "eingabe", "danach"]);

function json(datei: string, fall: string): Record<string, unknown> {
  let roh: unknown;
  try {
    roh = JSON.parse(readFileSync(datei, "utf8"));
  } catch (e) {
    throw new FallFehler(fall, `${datei.split("/").at(-1)} ist kein gültiges JSON: ${(e as Error).message}`);
  }
  if (!roh || typeof roh !== "object" || Array.isArray(roh)) throw new FallFehler(fall, `${datei.split("/").at(-1)} muss ein Objekt sein`);
  return roh as Record<string, unknown>;
}

/** erwartet.json lesen, prüfen und alle Formeln ausrechnen. */
export function erwartetLesen(roh: Record<string, unknown>, fall: string): { erwartet: Erwartet; werte: Record<string, number> } {
  const f = (text: string): never => {
    throw new FallFehler(fall, `erwartet.json: ${text}`);
  };
  for (const k of Object.keys(roh)) if (!ERWARTET_SCHLUESSEL.has(k)) f(`unbekanntes Feld „${k}“`);
  try {
    const werte = werteAuswerten(roh.werte as Record<string, unknown> | undefined);
    const zahl = (x: unknown, wo: string) => wert(x, werte, wo);
    const vec = (x: unknown, wo: string): Vec3 => {
      if (!Array.isArray(x) || x.length !== 3) f(`${wo}: [x, y, z] erwartet`);
      return (x as unknown[]).map((v, i) => zahl(v, `${wo}[${i}]`)) as Vec3;
    };
    if (typeof roh.quelle !== "string" || !roh.quelle) f("quelle fehlt (z. B. „analytisch“)");
    if (typeof roh.methode !== "string" || roh.methode.length < 10) f("methode fehlt – die Formeln in Worten");
    const koerper = zahl(roh.koerper, "koerper");
    if (!Number.isInteger(koerper) || koerper < 1) f("koerper: ganze Zahl ≥ 1");
    let huelle: Huelle | undefined;
    if (roh.huelle !== undefined) {
      const h = roh.huelle as { min?: unknown; max?: unknown };
      if (!h || typeof h !== "object") f("huelle: {min, max}");
      huelle = { min: vec(h.min, "huelle.min"), max: vec(h.max, "huelle.max") };
      for (let i = 0; i < 3; i++) if (!(huelle.max[i]! >= huelle.min[i]!)) f(`huelle: max[${i}] < min[${i}]`);
    }
    const schwerpunkt = roh.schwerpunkt === undefined ? undefined : vec(roh.schwerpunkt, "schwerpunkt");
    const flaechen = roh.flaechen === undefined ? undefined : zahl(roh.flaechen, "flaechen");
    if (flaechen !== undefined && (!Number.isInteger(flaechen) || flaechen < 1)) f("flaechen: ganze Zahl ≥ 1");
    const liste = (x: unknown, wo: string): Groesse[] => {
      if (!Array.isArray(x) || !x.length || x.some((g) => !(GROESSEN as readonly string[]).includes(g))) f(`${wo}: Liste aus ${GROESSEN.join(", ")}`);
      return x as Groesse[];
    };
    const vergleich = roh.vergleich === undefined ? GROESSEN.filter((g) => g !== "flaechen" || flaechen !== undefined) : liste(roh.vergleich, "vergleich");
    // Ein Sollwert, der nicht verglichen wird, wäre ein Platzhalter (er stünde trotzdem im Bericht) – also weglassen
    for (const [g, x] of [["flaechen", flaechen], ["schwerpunkt", schwerpunkt], ["huelle", huelle]] as const) {
      if (vergleich.includes(g) && x === undefined) f(roh.vergleich !== undefined ? `vergleich nennt ${g}, aber ${g} fehlt` : `${g} fehlt – oder in vergleich weglassen`);
      if (!vergleich.includes(g) && x !== undefined) f(`${g} steht da, wird aber nicht verglichen – ohne Vergleich weglassen (kein Platzhalter)`);
    }
    const t = (roh.toleranz ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(t)) if (!["rel", "abs", "oberflaeche", "kerne"].includes(k)) f(`toleranz: unbekanntes Feld „${k}“ (rel, abs, oberflaeche, kerne)`);
    const toleranz = {
      rel: t.rel === undefined ? TOLERANZ_REL : zahl(t.rel, "toleranz.rel"),
      abs: t.abs === undefined ? TOLERANZ_ABS : zahl(t.abs, "toleranz.abs"),
      ...(t.oberflaeche !== undefined && { oberflaeche: zahl(t.oberflaeche, "toleranz.oberflaeche") }),
      // WASM und fwkern rechnen dasselbe OpenCascade: Volumen und Fläche untereinander relativ so genau (Kern-Vertrag)
      kerne: t.kerne === undefined ? 1e-6 : zahl(t.kerne, "toleranz.kerne"),
    };
    if (!(toleranz.rel > 0 && toleranz.rel < 0.1) || !(toleranz.abs > 0)) f("toleranz: rel in (0; 0,1), abs > 0");
    const kerne: Erwartet["kerne"] = {};
    for (const [k, v] of Object.entries((roh.kerne ?? {}) as Record<string, { vergleich?: unknown; fehler?: unknown; notiz?: unknown }>)) {
      if (!(KERNE as readonly string[]).includes(k)) f(`kerne: unbekannter Kern „${k}“`);
      if (typeof v?.notiz !== "string" || v.notiz.length < 10) f(`kerne.${k}: notiz (Begründung) fehlt`);
      for (const x of Object.keys(v)) if (!["vergleich", "fehler", "notiz"].includes(x)) f(`kerne.${k}: unbekanntes Feld „${x}“ (vergleich, fehler, notiz)`);
      if (v.fehler !== undefined && (typeof v.fehler !== "string" || v.fehler.length < 3)) f(`kerne.${k}.fehler: Teiltext der erwarteten Fehlermeldung`);
      if (v.fehler !== undefined && v.vergleich !== undefined) f(`kerne.${k}: fehler oder vergleich, nicht beides`);
      const eigen = v.vergleich === undefined ? undefined : liste(v.vergleich, `kerne.${k}.vergleich`);
      if (eigen?.some((g) => !vergleich.includes(g))) f(`kerne.${k}.vergleich: nur Größen aus vergleich (${vergleich.join(", ")})`);
      kerne[k as Kern] = { ...(eigen && { vergleich: eigen }), ...(typeof v.fehler === "string" && { fehler: v.fehler }), notiz: v.notiz as string };
    }
    // bekannt: {befund, betrifft} für beide Kerne oder {wasm|nativ: {befund, betrifft}} – betrifft nennt, welche
    // Abweichungen der Befund erklärt; alles andere (und jeder Absturz) bleibt rot
    const bekanntLesen = (x: unknown, wo: string): Bekannt => {
      const b = x as { befund?: unknown; betrifft?: unknown };
      if (!b || typeof b !== "object" || Array.isArray(b)) f(`${wo}: {befund, betrifft: [...]} – betrifft nennt, was der Befund erklärt (${BEKANNT_ARTEN.join(", ")})`);
      for (const k of Object.keys(b)) if (k !== "befund" && k !== "betrifft") f(`${wo}: unbekanntes Feld „${k}“ (befund, betrifft)`);
      if (typeof b.befund !== "string" || b.befund.length < 10) f(`${wo}.befund: der Befund in Worten, mit Plan`);
      if (!Array.isArray(b.betrifft) || !b.betrifft.length || b.betrifft.some((a) => !(BEKANNT_ARTEN as readonly string[]).includes(a))) f(`${wo}.betrifft: Liste aus ${BEKANNT_ARTEN.join(", ")}`);
      return { befund: b.befund as string, betrifft: [...new Set(b.betrifft as BekanntArt[])] };
    };
    const bekannt: Erwartet["bekannt"] = {};
    const bRoh = roh.bekannt as Record<string, unknown> | undefined;
    if (bRoh !== undefined) {
      const jeKern = !!bRoh && typeof bRoh === "object" && !Array.isArray(bRoh) && Object.keys(bRoh).length > 0 && Object.keys(bRoh).every((k) => (KERNE as readonly string[]).includes(k));
      if (jeKern) for (const [k, v] of Object.entries(bRoh)) bekannt[k as Kern] = bekanntLesen(v, `bekannt.${k}`);
      else {
        const b = bekanntLesen(bRoh, "bekannt");
        for (const k of KERNE) bekannt[k] = b;
      }
    }
    const roundtrip = roh.roundtrip === undefined ? [...FORMATE] : (roh.roundtrip as Format[]);
    if (!Array.isArray(roundtrip) || roundtrip.some((x) => !FORMATE.includes(x))) f(`roundtrip: Liste aus ${FORMATE.join(", ")} (leer = keiner)`);
    const form = roh.form === undefined ? undefined : (tiefAuswerten(roh.form, werte, "form", () => true) as FormKnoten);
    const segmente = roh.segmente === undefined ? undefined : zahl(roh.segmente, "segmente");
    return {
      werte,
      erwartet: {
        quelle: roh.quelle as string,
        methode: roh.methode as string,
        koerper,
        volumen: zahl(roh.volumen, "volumen"),
        flaeche: zahl(roh.flaeche, "flaeche"),
        ...(schwerpunkt && { schwerpunkt }),
        ...(huelle && { huelle }),
        ...(flaechen !== undefined && { flaechen }),
        vergleich,
        toleranz,
        kerne,
        bekannt,
        roundtrip,
        ...(form && { form }),
        ...(segmente !== undefined && { segmente }),
        ...(typeof roh.notiz === "string" && { notiz: roh.notiz }),
      },
    };
  } catch (e) {
    if (e instanceof FormelFehler) f(e.message);
    throw e;
  }
}

export function rezeptLesen(roh: Record<string, unknown>, fall: string): RezeptDatei {
  const f = (text: string): never => {
    throw new FallFehler(fall, `rezept.json: ${text}`);
  };
  for (const k of Object.keys(roh)) if (!REZEPT_SCHLUESSEL.has(k)) f(`unbekanntes Feld „${k}“`);
  if (!Array.isArray(roh.schritte) || !roh.schritte.length || roh.schritte.some((s) => !s || typeof s !== "object" || Array.isArray(s))) f("schritte: Liste von Schritten wie formwerk_stapel");
  if (roh.ergebnis !== undefined && (!Array.isArray(roh.ergebnis) || !roh.ergebnis.every((a) => typeof a === "string" && a.startsWith("$")))) f("ergebnis: Liste von Aliasen wie [\"$teil\"]");
  if ((roh.parameter !== undefined || roh.name !== undefined) && roh.ergebnis === undefined) f("parameter und name gelten nur für ein Rezept (mit ergebnis)");
  const e = roh.eingabe as RezeptDatei["eingabe"];
  if (e !== undefined && (!e || typeof e !== "object" || !e.form || typeof e.form !== "object")) f("eingabe: {form, segmente?, werte?}");
  if (e && roh.ergebnis !== undefined) f("eingabe gilt nur für Stapel-Fälle");
  if (roh.danach !== undefined && (roh.ergebnis === undefined || !Array.isArray(roh.danach) || !roh.danach.length || roh.danach.some((s) => !s || typeof s !== "object" || Array.isArray(s)))) f("danach: Stapel-Schritte nach einem Rezept (nur mit ergebnis)");
  return roh as unknown as RezeptDatei;
}

/** Einen Fall-Ordner lesen und prüfen. */
export function fallLesen(ordner: string): Fall {
  const name = ordner.split("/").filter(Boolean).at(-1)!;
  if (!/^\d{2,3}-[a-z0-9-]+$/.test(name)) throw new FallFehler(name, "Ordnername „nn-name“ (zwei oder drei Ziffern, Kleinbuchstaben, Bindestriche)");
  for (const d of ["rezept.json", "erwartet.json"]) if (!existsSync(join(ordner, d))) throw new FallFehler(name, `${d} fehlt`);
  const rezept = rezeptLesen(json(join(ordner, "rezept.json"), name), name);
  const { erwartet, werte } = erwartetLesen(json(join(ordner, "erwartet.json"), name), name);
  const scad = join(ordner, "teil.scad");
  return { name, ordner, rezept, erwartet, werte, scad: existsSync(scad) ? scad : null };
}

/** Alle Fälle unter `wurzel` (Ordner nn-name), nach Namen sortiert; `nur` filtert nach Nummer (genau) oder Namensteil. */
export function faelleLesen(wurzel: string, nur: readonly string[] = []): Fall[] {
  const namen = readdirSync(wurzel, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{2,3}-/.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]) || a.localeCompare(b));
  // „4“ und „04“ treffen genau den Fall 04, sonst zählt ein Namensteil („quader“)
  const passt = (n: string) => !nur.length || nur.some((w) => (/^\d+$/.test(w) ? Number(n.split("-")[0]) === Number(w) : n.includes(w)));
  return namen.filter(passt).map((n) => fallLesen(join(wurzel, n)));
}

export { istVec3 };
