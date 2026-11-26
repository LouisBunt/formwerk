// Drehknopf-Fabrik: Erzeuger, Kern-Bau,
// Serie, Bearbeiten, Überhang in Drucklage, Skript-Hilfe. Seit 0.8.6 (druckerfrei) ohne Wellenprobe und Einmessen, mit
// den Startwerten (Lochzugabe 0,2, Kerbe 0,8, Höhe ohne Raster). Sollwerte analytisch (Zylinder, Kegelstumpf,
// Kreissegment, Torus-Viertel, Kreislinse), nie aus dem Code selbst. Drei Kern-Fälle tragen feste Nummern (T1, T2,
// T4); zeitbudget.ts nennt T4.
// Gegen das Zell-Plugin plugins/drehknopf: die reinen Funktionen kommen aus plugin.js, Dialog
// und Normalisieren über Zelle, Leitung und Brücke wie in der App, Kernbau über eine Probe-Zelle (derselbe Code samt
// einem Probe-Erzeuger). Die Bauzeit misst den Bau über die Zelle mit warmem Teil-Cache (Werkzeuge liegen dann schon
// im Cache, es bleibt der Haupt-Boolean) – wirksame Dauer wie vorher (zeitbudget.ts).
// Aus einer Prüfung dazu: zweiter Bau im selben Teil-Cache = frischer Bau, Fern-Aufträge mit Vorlage und Maß zugleich,
// alte Knöpfe ohne Plugin-Angabe bleiben „unverändert“.
//   node scripts/drehknopf-test.ts               → rein + Kern WASM
//   node scripts/drehknopf-test.ts --kern=nativ  → rein + Kern fwkern
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { effect } from "@preact/signals";
import { netzPruefen } from "./netzpruefung.ts";
import { dauerGrenze, rechenLastJetzt, wirksameStoppuhr } from "./zeitbudget.ts";
import { pluginOrdner, zellenPluginAusCode, zellenPluginLaden } from "./zellen-plugin.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen, laden, rueckgaengig, schrittName, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, type Anforderung, anforderung, anforderungsTasten, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl } from "../src/befehle/register.ts";
import { nachschlagen, standardBelegung } from "../src/befehle/tasten.ts";
import { ALT_MIGRATIONEN } from "../src/daten/migration.ts";
import { erzeugerMethodenAnmelden, planen } from "../src/erzeuger/ablauf.ts";
import { ALT_ARTEN, bearbeitbar, erzeugerDef, erzeugerLesbar, erzeugerTitel } from "../src/erzeuger/registry.ts";
import type { BauErgebnis, BauOptionen, Fragen, Parameter } from "../src/erzeuger/typen.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import type { Art, Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import type { ZellPlan } from "../src/plugins/bruecke.ts";
import { handlesVon, leereSzene, type SzObjekt } from "../src/szene/szene.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { eigentumEinrichten, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellungen } from "../src/zustand/einstellungen.ts";

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}
const nah = (ist: number, soll: number, tol = 1e-7, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was} ${ist} ≠ ${soll} (± ${tol})`);

// ── Das Plugin als Modul (eine Datei ohne Importe): seine reinen Funktionen – die Formen hier geben ihnen Typen ──
type P2 = [number, number];
type DrehProfil = { start: P2; segmente: ({ art: "linie"; nach: P2 } | { art: "bogen"; ueber: P2; nach: P2 })[] };
interface KnopfParameter {
  vorlage: "s" | "m" | "l" | "pedal"; durchmesser: number; hoehe: number; oben: "flach" | "fase" | "rund"; obenMass: number;
  schuerze: "keine" | "fase"; schuerzeDurchmesser: number; schuerzeHoehe: number;
  welle: "d6" | "t18" | "t24" | "gemessen"; wellenDurchmesser: number; dFlaeche: number; dLaenge: number; wellenFase: number; welleFrei: number; abstand: number;
  tasche: "keine" | "rogan" | "m7" | "frei"; taschenDurchmesser: number; taschenTiefe: number; passung: number; zugabe: number;
  griff: "glatt" | "rippen"; rillenTiefe: number; rippen: number;
  zeiger: "oben" | "schuerze" | "keiner"; zeigerwinkel: number; zeigerBreite: number; kerbenTiefe: number;
  lage: "auto" | "fuss" | "kopf"; anzahl: number; serienAbstand: number;
}
type KnopfWerkzeug =
  | { art: "bohrung"; profil: DrehProfil; schluessel: { profil: DrehProfil; halbBreite: number; winkel: number } | null }
  | { art: "rille"; profil: DrehProfil; mitte: number; winkel: number }
  | { art: "zeiger"; min: Vec3; max: Vec3 };
interface KnopfPlan {
  gueltig: boolean; parameter: KnopfParameter; fehler: { feld: string; text: string }[]; warnungen: { feld: string; text: string }[];
  lochDurchmesser: number; lochFlaeche: number; hoehe: number; lage: "fuss" | "kopf"; dachansatz: number; spitze: number; kerbenTiefe: number;
  rillen: { radius: number; mitte: number; nut: number; steg: number } | null; kontur: DrehProfil; werkzeuge: KnopfWerkzeug[]; huellvolumen: number;
}
type DrehknopfWerte = KnopfParameter & { vorlage: KnopfParameter["vorlage"] | "frei"; vorlageAngewandt: string; durchmesserAngewandt: number; welleAngewandt: string; uebernommen: string };
interface Beispiel { antworten: (string | number)[]; ergebnis: string; erwartet?: { neu?: number; volumen?: number; min?: Vec3; max?: Vec3 } }
const DK = (await import("../plugins/drehknopf/plugin.js" as string)) as {
  knopfPlan(a: Partial<KnopfParameter>): KnopfPlan;
  drehknopfVorgaben(): DrehknopfWerte;
  drehknopfPlanen(p: DrehknopfWerte): { ok: true; plan: KnopfPlan; info: { name?: string; wert: string }[]; hinweise: string[] } | { ok: false; fehler: string; feld?: string };
  wechselAnwenden(p: DrehknopfWerte): DrehknopfWerte;
  PASSUNG_STUFE: number;
  DREHKNOPF_SKRIPT: { ablauf: string[]; hinweise: string[]; beispiele: Beispiel[] };
};
const { knopfPlan, drehknopfVorgaben, PASSUNG_STUFE, DREHKNOPF_SKRIPT } = DK;
const DREHKNOPF_BEFEHL = "bauteile.drehknopf";

// Das mitgelieferte Plugin wie in der App: Zelle, Leitung, Brücke; Erzeuger, Befehl, Taste und Skript-Hilfe sind danach angemeldet
const entladen = await zellenPluginLaden("drehknopf");
const DEF = erzeugerDef("drehknopf")!;
assert.ok(DEF, "das Plugin meldet den Drehknopf an");
const werte = (x: Partial<DrehknopfWerte> = {}) => ({ ...drehknopfVorgaben(), ...x }) as unknown as Parameter;
// Werte angleichen wie der Rahmen (normalisieren in der Zelle, geprüft mit dem Schema der Brücke)
const norm = (p: Parameter) => DEF.normalisieren!(p) as Promise<Parameter & DrehknopfWerte>;
// Der Dialog zu Werten: wie im Rahmen erst der Plan (er bringt fragen(p) mit), dann die Fragen
async function fragenZu(p: Parameter): Promise<Fragen> {
  await DEF.plan(p);
  return DEF.fragen!(p);
}
const roh = (r: Awaited<ReturnType<typeof DEF.plan>>) => (r.ok ? ((r.plan as ZellPlan).roh as KnopfPlan) : null);

// ── Analytische Bausteine ────────────────────────────────────────────────────────────────────────────────────
const kreis = (r: number) => Math.PI * r * r;
const segment = (r: number, h: number) => (h >= r ? 0 : r * r * Math.acos(h / r) - h * Math.sqrt(r * r - h * h)); // jenseits x = h
const dFlaeche = (r: number, h: number) => kreis(r) - segment(r, h);
const stumpf = (r1: number, r2: number, hoehe: number) => (Math.PI * hoehe / 3) * (r1 * r1 + r1 * r2 + r2 * r2);
// Fasenrest der Einführfase 0,5 über einem Zylinder r (Kegelstumpf r + 0,5 → r minus Zylinder)
const fasenRest = (r: number) => stumpf(r + 0.5, r, 0.5) - kreis(r) * 0.5;
// Material im D-Schlüssel (x ≥ h, Unterkante z = z_k + r − x, oben bis T): A_seg·(T − z_k − r) + ⅔(r² − h²)^{3/2}
const schluesselVolumen = (r: number, h: number, T: number, zk: number) => segment(r, h) * (T - zk - r) + (2 / 3) * (r * r - h * h) ** 1.5;
// Linse: Fläche von Kreis (0, R) ∩ Kreis (c, ρ)
function linse(R: number, rho: number, c: number): number {
  const a = Math.acos((c * c + R * R - rho * rho) / (2 * c * R)), b = Math.acos((c * c + rho * rho - R * R) / (2 * c * rho));
  return R * R * a + rho * rho * b - 0.5 * Math.sqrt((-c + R + rho) * (c + R - rho) * (c - R + rho) * (c + R + rho));
}
// Hülle der Vorlage M (unabhängig von drehprofil.ts): Schürze, 45°-Fase, Körper, Rundung m (Torus-Viertel)
function huelleM(R: number, Rs: number, hs: number, H: number, m: number): number {
  const za = hs + Rs - R;
  return kreis(Rs) * hs + stumpf(Rs, R, za - hs) + kreis(R) * (H - m - za) + kreis(R - m) * m + (Math.PI ** 2 * m * m * (R - m)) / 2 + (2 * Math.PI * m ** 3) / 3;
}

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════════

await test("Mitgeliefert: Art drehknopf v2, Befehl bauteile.drehknopf (ALT_ARTEN), Plugin-Angabe, Maße und Mehrteil-Vorschau wie bisher", () => {
  assert.deepEqual([DEF.art, DEF.version, DEF.befehl, DEF.name], ["drehknopf", 2, DREHKNOPF_BEFEHL, "Drehknopf"]);
  assert.deepEqual(DEF.plugin, { id: "drehknopf", name: "Drehknopf", version: "1.0.0" });
  assert.deepEqual(ALT_ARTEN.drehknopf, { id: "drehknopf", name: "Drehknopf", befehl: DREHKNOPF_BEFEHL, titel: "Drehknopf" });
  assert.equal(ALT_MIGRATIONEN.drehknopf.version, 2, "die Migration v1 → v2 bleibt im Kern");
  assert.deepEqual(DEF.masse, { x: { param: "durchmesser", faktor: 1 }, y: { param: "durchmesser", faktor: 1 }, z: { param: "hoehe", faktor: 1 } });
  assert.equal(DEF.mehrteilVorschau, true);
  // alle 34 Schlüssel 1:1, Startwerte = Vorgaben des Plugins
  assert.deepEqual(Object.keys(DEF.vorgaben()).sort(), Object.keys(drehknopfVorgaben()).sort());
  assert.equal(Object.keys(DEF.vorgaben()).length, 34);
  assert.deepEqual({ ...DEF.vorgaben() }, { ...drehknopfVorgaben() });
  const k = befehl(DREHKNOPF_BEFEHL)!;
  assert.deepEqual([k.name, k.symbol, k.gruppe, k.kategorie], ["Drehknopf", "◉", "erzeuger", "vorlagen"]);
  assert.ok(k.suchbegriffe.includes("poti") && k.suchbegriffe.includes("eurorack knopf"));
});

await test("Normalisieren: Vorlage/Welle setzen ihre Werte nur beim Wechsel, Schürze folgt dem Ø; S mit rundem Dach gesperrt mit Grund", async () => {
  const v = werte();
  assert.equal(await norm(v), v, "nichts zu tun: dasselbe Objekt (Brücke)");
  const l = await norm({ ...v, vorlage: "l" });
  assert.deepEqual([l.durchmesser, l.hoehe, l.schuerzeDurchmesser, l.rippen, l.vorlageAngewandt], [20, 16, 24, 24, "l"]);
  assert.equal(await norm(l), l, "idempotent");
  const getippt = await norm({ ...l, durchmesser: 22 });
  assert.deepEqual([getippt.durchmesser, getippt.schuerzeDurchmesser], [22, 24], "getippter Wert bleibt, Schürze 24 ≥ 23 bleibt");
  const breiter = await norm({ ...v, durchmesser: 14 });
  assert.deepEqual([breiter.durchmesser, breiter.schuerzeDurchmesser, breiter.durchmesserAngewandt], [14, 16.5, 14], "Schürze folgt dem Ø mit Überstand 2,5");
  assert.equal((await norm({ ...v, durchmesser: 14, schuerzeDurchmesser: 20 })).schuerzeDurchmesser, 20, "ausdrücklich gesetzt bleibt");
  const s = await norm({ ...v, vorlage: "s" });
  assert.deepEqual([s.welle, s.schuerze, s.zeiger, s.welleAngewandt, s.wellenDurchmesser], ["t18", "keine", "oben", "t18", 6]);
  assert.equal((await norm({ ...v, zeiger: "schuerze", vorlage: "pedal" })).zeiger, "oben", "ohne Schürze wird die Schürzenlinie zur Kerbe oben");
  const t24 = await norm({ ...v, welle: "t24" });
  nah(t24.wellenDurchmesser, 6.35); assert.equal(t24.welleAngewandt, "t24");
  // gemessen übernimmt die Maße der bisherigen Welle zum Überschreiben, nur freie Länge und Zeigerwinkel kommen neu
  const gem = await norm({ ...t24, welle: "gemessen", welleFrei: 7 });
  assert.deepEqual([gem.wellenDurchmesser, gem.welleFrei, gem.welleAngewandt], [6.35, 10, "gemessen"]);
  // planen (Rahmen) plant mit den angeglichenen Werten und nennt sie
  const r = await planen(DEF, { ...v, vorlage: "l" });
  assert.ok(r.ok && r.werte);
  assert.equal(r.ok && (r.werte as Parameter).durchmesser, 20);
  // S: T 9 + Wellenende 2,5 = Spitze 11,5 > Höhe 11 → Deckel −0,5 < 1,5 (Widerspruch der Vorlage, rund); flach geht
  const og = (await fragenZu(v)).gruppen!.find((g) => g.id === "vorlage")!.optionen.find((o) => o.wert === "s")!;
  assert.equal(og.gesperrt, true); assert.match(og.hinweis ?? "", /Deckel -0,5 kleiner als 1,5/);
  assert.equal((await DEF.plan(s)).ok, false);
  const flach = (await fragenZu(werte({ oben: "flach" }))).gruppen!.find((g) => g.id === "vorlage")!.optionen.find((o) => o.wert === "s")!;
  assert.equal(flach.gesperrt, undefined, flach.hinweis);
  assert.match(flach.hinweis ?? "", /^Ø10 × 11, 15 Rippen, Rändel 18 Z$/);
});

await test("Fragen: Tastensatz V W G M O S N P L ohne Konflikt; Felder zeigen Parameter; Passung ±0,1 und Zugabe mit Startwert", async () => {
  const v = werte();
  for (const f of [await fragenZu(v), await fragenZu(werte({ welle: "gemessen", welleAngewandt: "gemessen", tasche: "frei", oben: "flach" }))]) {
    const t = anforderungsTasten({ felder: f.felder, gruppen: f.gruppen });
    for (const g of f.gruppen ?? []) assert.ok(Object.hasOwn(v, g.id), g.id);
    for (const x of f.felder) assert.ok(x.id && Object.hasOwn(v, x.id), x.id);
    assert.ok(t.size >= 4);
  }
  const f = await fragenZu(v);
  const keys = [...anforderungsTasten({ felder: [], gruppen: f.gruppen }).keys()].filter((k) => !k.startsWith("Umschalt"));
  assert.deepEqual(keys.sort(), ["g", "l", "m", "n", "o", "p", "s", "v", "w"]);
  assert.deepEqual(f.gruppen!.map((g) => g.id), ["vorlage", "welle", "griff", "zeiger", "oben", "schuerze", "tasche", "passung", "lage"]);
  assert.deepEqual(f.gruppen!.find((g) => g.id === "passung")!.optionen.map((o) => [Number(o.wert), o.name]), [[-PASSUNG_STUFE, "fester"], [0, "Sitz"], [PASSUNG_STUFE, "lockerer"]]);
  const zug = f.felder.find((x) => x.id === "zugabe")!; assert.equal(zug.startwert, 0.2); assert.equal(zug.abschnitt, "Zugaben");
  for (const [id, start] of [["kerbenTiefe", .8], ["rillenTiefe", .5], ["zeigerBreite", .9], ["passung", 0]] as const) assert.equal(f.felder.find((x) => x.id === id)!.startwert, start, id);
  // Leiste: Ø und Höhe (die getippten Zahlen „Ø H“); Grenzen aus fragen(p): Rippen bis n_max, Rundung bis Ø/4
  assert.deepEqual(f.felder.filter((x) => x.ort !== "seite").map((x) => [x.id, x.min, x.max]), [["durchmesser", 2, 80], ["hoehe", 5, 60]]);
  assert.deepEqual([f.felder.find((x) => x.id === "rippen")!.max, f.felder.find((x) => x.id === "obenMass")!.max], [18, 3]);
  // was nicht gilt, steht nicht da: flach ohne Rundung, ohne Schürze keine Schürzenmaße, Zeiger keiner ohne Zeigermaße
  const g = await fragenZu(werte({ oben: "flach", schuerze: "keine", zeiger: "keiner", griff: "glatt" }));
  for (const id of ["obenMass", "schuerzeDurchmesser", "schuerzeHoehe", "zeigerwinkel", "zeigerBreite", "kerbenTiefe", "rippen", "rillenTiefe", "wellenDurchmesser", "taschenTiefe"]) assert.ok(!g.felder.some((x) => x.id === id), id);
  assert.equal(g.gruppen!.find((x) => x.id === "zeiger")!.optionen.find((o) => o.wert === "schuerze")!.gesperrt, true, "Schürzenlinie nur mit Schürze");
  assert.equal(g.gruppen!.find((x) => x.id === "lage")!.optionen.find((o) => o.wert === "kopf")!.hinweis, undefined);
  assert.equal(f.gruppen!.find((x) => x.id === "lage")!.optionen.find((o) => o.wert === "kopf")!.hinweis, "Rundung am Boden – Überhang");
});

await test("Plan-Anbindung (Brücke): Loch = Welle + Zugabe + Sitz in der Info, Zugabe 0 = Normmaß, Fehler mit Feld", async () => {
  const v = werte();
  const q = await DEF.plan(v); assert.ok(q.ok); nah(roh(q)!.lochDurchmesser, 6.2);
  assert.ok(q.info?.some((i) => i.name === "Passung" && i.wert === "Loch Ø6,2 = Welle 6 + Zugabe 0,2 + Sitz 0"), JSON.stringify(q.info));
  assert.ok(!q.info?.some((i) => /eingemessen|druckfreigegeben|Drucker|Profil/.test(i.wert)), "keine Drucker-Infos mehr");
  const l = await DEF.plan(werte({ passung: PASSUNG_STUFE })); assert.ok(l.ok); nah(roh(l)!.lochDurchmesser, 6.3, 1e-9);
  assert.ok(l.info?.some((i) => i.name === "Passung" && / \+ 0,1$/.test(i.wert)));
  // Tasche ohne Platz für die Abflachung → Fehler am Feld Tasche, kein Kernaufruf
  // T = 4 − 1 + 2 = 5, Ansatz 5 − (3,1 − 2,5) = 4,4; Decke endet bei 2 + 4,5 − 3,1 = 3,4 → Schlüssel ab 3,7 + 1,5 = 5,2 > 4,4 − 0,3
  const eng = await DEF.plan(werte({ tasche: "frei", taschenDurchmesser: 9, taschenTiefe: 2, welleFrei: 4 }));
  assert.ok(!eng.ok); assert.equal(eng.feld, "tasche");
  const aus = await DEF.plan(werte({ zugabe: 0 })); assert.ok(aus.ok); nah(roh(aus)!.lochDurchmesser, 6);
  const f = await DEF.plan(werte({ durchmesser: 7 })); assert.ok(!f.ok); assert.equal(f.feld, "durchmesser");
  assert.match(f.ok ? "" : f.fehler, /^Ø7 zu klein \(min 8,6\)/);
  // Grenzen prüft der Plan, nicht das Schema (wie bis 1.2): außerhalb kommt die Absage des Plans mit Feld
  assert.ok(DEF.schema.safeParse(werte({ durchmesser: 100 })).success);
  const zuGross = await DEF.plan(werte({ durchmesser: 100 })); assert.ok(!zuGross.ok); assert.equal(zuGross.feld, "durchmesser");
});

await test("Planer: Schlüssel nie auf Fase/Taschendecke, Kerbe 0,3 vor den Rillen, Kopf-Lage-Raster", () => {
  // Tasche Rogan, D-Länge 9 → z_k = 11,3 − 9 + 0,2 = 2,5 < Decke 2,3 + 5,2 − 3,1 = 4,4 + 0,3 → 4,7
  const t = knopfPlan({ tasche: "rogan", welle: "gemessen", dLaenge: 9 }); assert.ok(t.gueltig, JSON.stringify(t.fehler));
  const b = t.werkzeuge[0]; assert.ok(b.art === "bohrung" && b.schluessel);
  if (b.art === "bohrung" && b.schluessel) nah(b.schluessel.profil.segmente[0].nach[1], 4.7 + t.lochDurchmesser / 2 - (t.lochDurchmesser / 2 + 0.5), 1e-9);
  // ohne Tasche, Ansatz 0,7 < 0,8 → ganz D
  const g = knopfPlan({ welle: "gemessen", dLaenge: 8.5 });
  const gb = g.werkzeuge[0]; if (gb.art === "bohrung") nah(gb.schluessel!.profil.start[1], -0.5);
  const m = knopfPlan({}), k = m.werkzeuge.find((w) => w.art === "zeiger")!;
  // Steg 1,05 bei Breite 0,9: Abstand der Seiten zu den Rillen 6,0236·sin 10° − 0,5236 − 0,45 = 0,072 < 0,3 → Kerbe endet bei R − t − 0,3 = 5,2
  if (k.art === "zeiger") nah(k.max[0], 6 - 0.5 - 0.3, 1e-9);
  const glatt = knopfPlan({ griff: "glatt" }).werkzeuge.find((w) => w.art === "zeiger")!;
  if (glatt.art === "zeiger") nah(glatt.max[0], 6.5, 1e-9);
});

// ══ Kern ═════════════════════════════════════════════════════════════════════════════════════════════════════

let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
kernSetzen(kern);
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
const wb = new Werkzeugbau(kern, { lebend: () => gesehen });
const info = (h: Handle) => kern.anfrage("info", { handle: h });

// Kernbau über eine Probe-Zelle: derselbe Plugin-Code, dazu ein Erzeuger „dk-probe“, der seine Bausteine aufruft – so
// rechnet jeder Bau über die echte Laufzeit der Zelle, die Leitung und den Vermittler (das Plugin sieht keinen Kern)
const quelle = readFileSync(join(pluginOrdner("drehknopf"), "plugin.js"), "utf8");
assert.ok(quelle.includes("export default function (fw) {"));
await zellenPluginAusCode({ id: "dkprobe", name: "Drehknopf-Probe", mitgeliefert: true, code: `${quelle.replace("export default function (fw) {", "function drehknopfAnmelden(fw) {")}
export default function (fw) {
  fw.erzeuger({ art: "dk-probe", version: 1, name: "DK-Probe", parameter: {}, async bauen(a, kern, o) {
    if (a.was === "knopf") return { teile: [{ rolle: "probe", name: "Probe", handle: await knopfBauen(kern, a.plan, o) }] };
    if (a.was === "drehprofil") return { teile: [{ rolle: "probe", name: "Probe", handle: await drehprofilBauen(kern, a.profil) }] };
    if (a.was === "teile") return drehknopfBauen(kern, a.plan, o);
    throw new Error("unbekannte Probe " + a.was);
  } });
}` });
const PROBE = erzeugerDef("dkprobe--dk-probe")!; // Probe-Zelle: neue Art mit Namensraum (nur ausgezogene Arten bleiben)
async function probe(r: object, cache: ReturnType<Werkzeugbau["sitzung"]>): Promise<BauErgebnis> {
  return PROBE.bauen(kern, { roh: r, vorschau: "voll" } satisfies ZellPlan, { signal: new AbortController().signal, cache, belegen: () => {} } satisfies BauOptionen);
}

async function knopf(a: Partial<KnopfParameter>, zeiten?: { boolean?: number }) {
  const q = knopfPlan(a); assert.ok(q.gueltig, JSON.stringify(q.fehler));
  // eigener Cache je Knopf: das Aufräumen der Oberfläche (nach laden) kennt Cache-Handles außerhalb eines Befehls nicht
  const s = new Werkzeugbau(kern, { lebend: () => gesehen }).sitzung();
  try {
    let h = (await probe({ was: "knopf", plan: q }, s)).teile[0].handle;
    if (zeiten) {
      // Bauzeit: derselbe Knopf noch einmal mit warmem Teil-Cache – Hülle, Bohrwerkzeug, Rillen und Zeiger kommen aus dem
      // Cache, es bleibt der Haupt-Boolean (und die Lage); gemessen wird die wirksame Dauer des ganzen Baus über die Zelle
      await kern.anfrage("freigeben", { handles: [h] });
      const uhr = wirksameStoppuhr();
      h = (await probe({ was: "knopf", plan: q }, s)).teile[0].handle;
      zeiten.boolean = uhr();
    }
    gesehen.add(h);
    return { q, h, i: await info(h) };
  } finally {
    s.abgeben();
  }
}

await test(`[${kernArt}] Drehkörper analytisch: Hülle Vorlage M = Zylinder + Kegelstumpf + Torus-Viertel (Höhe 16, Rundung 1,1 und 0,6)`, async () => {
  for (const a of [{}, { obenMass: 0.6 }] as Partial<KnopfParameter>[]) {
    const q = knopfPlan(a), s = wb.sitzung();
    try {
      const h = (await probe({ was: "drehprofil", profil: q.kontur }, s)).teile[0].handle; // das Drehprofil des Plugins
      nah(q.hoehe, 16);
      const soll = huelleM(6, 7.25, 2.5, 16, q.parameter.obenMass);
      nah((await info(h)).volumen, soll, 1e-6 * soll, JSON.stringify(a)); nah(q.huellvolumen, soll, 1e-9 * soll, "Pappus-Info");
      const w = await s.werkzeug({ art: "drehprofil", profil: q.kontur }); // gleiche Geometrie wie das Drehprofil des Kerns
      nah((await info(w)).volumen, (await info(h)).volumen, 1e-9 * soll, "wie der Werkzeugbau des Kerns");
      await kern.anfrage("freigeben", { handles: [h] });
    } finally {
      s.abgeben();
    }
  }
});

await test(`[${kernArt}] T1 rund 6,25, T 10, Kopf unten, Zugabe 0: π·7,5²·16 − π r² T − Fasenrest`, async () => {
  const { i } = await knopf({ durchmesser: 15, hoehe: 16, oben: "flach", schuerze: "keine", griff: "glatt", zeiger: "keiner", welle: "gemessen", wellenDurchmesser: 6.25, dFlaeche: 6.25, zugabe: 0, welleFrei: 11, abstand: 1, lage: "kopf" });
  const r = 3.125, soll = kreis(7.5) * 16 - kreis(r) * 10 - fasenRest(r);
  nah(soll + fasenRest(r), 2520.637, 0.001, "T1 ohne Fase");
  assert.ok(i.gueltig); assert.equal(i.koerper, 1); nah(i.volumen, soll, 1e-4);
  nah(i.min[2], 0, 1e-6); nah(i.max[2], 16, 1e-6);
});

await test(`[${kernArt}] T2 D 6,25/4,75, T 9, D-Länge 7, Schlüssel ab 2,2 mit 45° (Kopf unten) = 2584,803 − Fasenrest`, async () => {
  const { i } = await knopf({ durchmesser: 15, hoehe: 16, oben: "flach", schuerze: "keine", griff: "glatt", zeiger: "keiner", welle: "gemessen", wellenDurchmesser: 6.25, dFlaeche: 4.75, dLaenge: 7, zugabe: 0, welleFrei: 10, abstand: 1, lage: "kopf" });
  const r = 3.125, h = 4.75 - r;
  const ohneFase = kreis(7.5) * 16 - (kreis(r) * 9 - schluesselVolumen(r, h, 9, 2.2));
  nah(ohneFase, 2584.803, 0.001, "T2");
  nah(i.volumen, ohneFase - fasenRest(r), 1e-4);
});

await test(`[${kernArt}] T4 Vorlage M (Startwerte) komplett: 1 Körper, z_min 0, Volumen in den Rillenschranken, Bau mit warmem Cache ≤ ${kernArt === "nativ" ? "0,65" : "1"} s`, async () => {
  // Leistung: bestes von drei Läufen (der erste wärmt JIT und Kern auf), bis zu fünf, solange das beste über der Grenze
  // liegt, je die wirksame Dauer – unter Last die CPU-Zeit statt der Wandzeit (zeitbudget.ts), die Grenze mit Lastfaktor.
  // Grenze nativ 650 ms: gemessen 494–512 ms bei Load 4–8 (16 Kerne, daneben läuft die Prüfung anderer Stufen), 450 ms im
  // Leerlauf – 500 ms ließen keine Reserve. WASM 1000 ms bei gemessen 607–640 ms.
  const grenzeMs = kernArt === "nativ" ? 650 : 1000;
  const zeiten: { boolean?: number } = {};
  let best = Infinity;
  for (let lauf = 0; lauf < 5 && !(lauf >= 3 && best <= dauerGrenze(grenzeMs)); lauf++) {
    await knopf({}, zeiten);
    best = Math.min(best, zeiten.boolean!);
  }
  zeiten.boolean = best;
  const { q, i } = await knopf({});
  assert.ok(i.gueltig); assert.equal(i.koerper, 1);
  nah(i.min[2], 0, 1e-6); nah(i.max[2], 16, 1e-6); nah(i.max[0], 7.25, 1e-6); nah(i.min[1], -7.25, 1e-6);
  const r = q.lochDurchmesser / 2, h = q.lochFlaeche - r, R = 6, m = q.parameter.obenMass;
  const huelle = huelleM(R, 7.25, 2.5, q.hoehe, m);
  const rillen = q.rillen!, n = q.parameter.rippen, l = linse(R, rillen.radius, rillen.mitte);
  const za = 2.5 + 1.25, bohrMin = dFlaeche(r, h) * q.dachansatz, bohrMax = kreis(r + 0.5) * q.spitze;
  const ober = huelle - bohrMin - n * l * (q.hoehe - m - za), unter = huelle - bohrMax - n * l * q.hoehe - q.parameter.zeigerBreite * R * q.kerbenTiefe;
  assert.ok(i.volumen < ober && i.volumen > unter, `${unter} < ${i.volumen} < ${ober}`);
  assert.ok(zeiten.boolean! <= dauerGrenze(grenzeMs), `Bau ${zeiten.boolean!.toFixed(0)} ms (wirksam, Rechen-Lastfaktor ${rechenLastJetzt().toFixed(2)})`);
  console.log(`   Bau mit warmem Cache ${zeiten.boolean!.toFixed(0)} ms, V ${i.volumen.toFixed(3)} mm³`);
});

await test(`[${kernArt}] Matrix: Lage × Tasche × Welle × Zeiger × Schürze × Zugabe – je 1 gültiger Körper auf dem Boden`, async () => {
  const faelle: Partial<KnopfParameter>[] = [
    { tasche: "rogan" }, { oben: "flach", tasche: "rogan" }, { welle: "t18" }, { welle: "t24", oben: "fase", obenMass: 0.8 },
    { zeiger: "schuerze" }, { vorlage: "l", tasche: "m7" }, { vorlage: "pedal", zeigerwinkel: 90 }, { vorlage: "s", oben: "flach" },
    { griff: "glatt", lage: "kopf" }, { zugabe: 0.45, rillenTiefe: 0.675 }, { vorlage: "l", welle: "t18", passung: 0.1 }, { welle: "gemessen", dLaenge: 12 },
  ];
  for (const a of faelle) {
    const zeiten: { boolean?: number } = {};
    const { q, i } = await knopf(a, zeiten);
    // eine einzelne Messung kann eine Lastspitze treffen: über der Grenze bis zu zweimal neu bauen, die beste zählt
    const grenze = dauerGrenze(kernArt === "nativ" ? 1500 : 3000);
    for (let nochmal = 0; nochmal < 2 && zeiten.boolean! >= grenze; nochmal++) {
      const z2: { boolean?: number } = {};
      await knopf(a, z2);
      zeiten.boolean = Math.min(zeiten.boolean!, z2.boolean!);
    }
    assert.ok(i.gueltig && i.koerper === 1, JSON.stringify(a));
    nah(i.min[2], 0, 1e-6, JSON.stringify(a)); nah(i.max[2], q.hoehe, 1e-6, JSON.stringify(a));
    assert.ok(i.volumen < q.huellvolumen && i.volumen > 0.5 * q.huellvolumen, JSON.stringify(a));
    assert.ok(zeiten.boolean! < grenze, `${JSON.stringify(a)}: ${zeiten.boolean!.toFixed(0)} ms (wirksam)`);
  }
});

await test(`[${kernArt}] Bau über den Erzeuger: Teile knopf-1 … mit EINEM Körper in Drucklage, Volumen-Info, Hinweis der Serie; Werkzeuge aus dem Cache`, async () => {
  const s = wb.sitzung();
  try {
    const q = knopfPlan({ anzahl: 3 });
    const r = await probe({ was: "teile", plan: q }, s);
    assert.deepEqual(r.teile.map((t) => [t.rolle, t.name, t.druckOben, t.druckbar]), [1, 2, 3].map((i) => [`knopf-${i}`, "Drehknopf", [0, 0, 1], true]));
    assert.equal(new Set(r.teile.map((t) => t.handle)).size, 1, "ein gemeinsamer Körper");
    // mittig um den Ursprung: Raster 14,5 + 5, drei in einer Reihe (⌈√3,6⌉ = 2 Spalten → 2 × 2, mittig)
    assert.deepEqual(r.teile.map((t) => [t.anordnung[12], t.anordnung[13]]), [[-9.75, -9.75], [9.75, -9.75], [-9.75, 9.75]]);
    const i = await info(r.teile[0].handle);
    assert.equal(r.info?.[0].name, "Volumen");
    assert.match(r.info![0].wert, new RegExp(`^${String(Math.round(i.volumen / 100) / 10).replace(".", ",")} cm³ je Knopf \\(`));
    assert.deepEqual(r.hinweise, ["Drehknopf-Serie (3): ein gemeinsamer Körper, Bearbeiten ändert alle"]);
    // derselbe Knopf als Einzelstück im selben Cache: gleiches Volumen, keine Serie (ob die Werkzeuge wirklich aus dem
    // Cache kommen und stimmen, prüft der nächste Test)
    const z = (await probe({ was: "teile", plan: knopfPlan({ anzahl: 1 }) }, s));
    nah((await info(z.teile[0].handle)).volumen, i.volumen, 1e-9 * i.volumen);
    assert.deepEqual(z.hinweise, []);
  } finally {
    s.abgeben();
  }
});

// Aus einer Prüfung: der Teil-Cache eines Befehlslaufs hält die Werkzeuge über alle Vorschauen. Die Schlüssel setzt das
// Plugin selbst zusammen (Drehkörper, Bohrung samt Schlüsselprisma, Rillen) – fehlt darin ein Maß, holt die nächste
// Vorschau ein altes Werkzeug, und Enter übernähme falsche Geometrie. Darum: der zweite Bau im selben Cache gleicht dem
// frischen Bau (symmetrische Differenz – ein gedrehter D-Schlüssel ändert das Volumen nicht), und derselbe Plan noch
// einmal stellt nur noch den Haupt-Boolean.
await test(`[${kernArt}] Teil-Cache: zweiter Bau im selben Cache = frischer Bau (Höhe, Schürzenhöhe, Zeigerwinkel, D-Länge); derselbe Plan noch einmal nur mit dem Haupt-Boolean`, async () => {
  const differenz = async (a: Handle, b: Handle) => {
    let v = 0;
    for (const [x, y] of [[a, b], [b, a]]) {
      const r = await kern.anfrage("boolean", { art: "abziehen", ziel: x, werkzeuge: [y] });
      v += (await info(r.koerper)).volumen;
      await kern.anfrage("freigeben", { handles: [r.koerper] });
    }
    return v;
  };
  const weg: Handle[] = [];
  const geteilt = new Werkzeugbau(kern, { lebend: () => gesehen });
  const s = geteilt.sitzung();
  try {
    weg.push((await probe({ was: "knopf", plan: knopfPlan({}) }, s)).teile[0].handle); // die erste Vorschau (Vorlage M)
    // Rillen: Höhe und Schürzenhöhe ändern ihr Profil; Bohrung: Zeigerwinkel und D-Länge nur das Schlüsselprisma (glatt: schneller)
    for (const a of [{ hoehe: 20 }, { schuerzeHoehe: 3.5 }, { griff: "glatt", zeigerwinkel: 90 }, { griff: "glatt", welle: "gemessen", dLaenge: 5 }] as Partial<KnopfParameter>[]) {
      const q = knopfPlan(a);
      assert.ok(q.gueltig, JSON.stringify(q.fehler));
      const imSelben = (await probe({ was: "knopf", plan: q }, s)).teile[0].handle;
      const frischWb = new Werkzeugbau(kern, { lebend: () => gesehen });
      const f = frischWb.sitzung();
      try {
        weg.push(imSelben, (await probe({ was: "knopf", plan: q }, f)).teile[0].handle);
      } finally {
        f.abgeben();
      }
      const d = await differenz(imSelben, weg.at(-1)!);
      assert.ok(d < 1e-6, `${JSON.stringify(a)}: ${d} mm³ Unterschied zum frischen Bau – ein Cache-Schlüssel nennt ein Maß nicht`);
      await frischWb.leeren();
    }
    // der erste Plan noch einmal im selben Cache: Hülle, Bohrung, Rillen und Zeiger aus dem Cache – nur der Boolean
    const arten: Art[] = [];
    const zaehlend: KernV2 = { anfrage: ((art: Art, d: unknown, o?: { signal?: AbortSignal }) => (arten.push(art), kern.anfrage(art, d as never, o))) as KernV2["anfrage"] };
    const nochmal = await PROBE.bauen(zaehlend, { roh: { was: "knopf", plan: knopfPlan({}) }, vorschau: "voll" } satisfies ZellPlan, { signal: new AbortController().signal, cache: s, belegen: () => {} } satisfies BauOptionen);
    weg.push(nochmal.teile[0].handle);
    assert.deepEqual(arten.filter((x) => x !== "freigeben"), ["boolean"], "alle Werkzeuge aus dem Teil-Cache");
  } finally {
    s.abgeben();
    await geteilt.leeren();
    await kern.anfrage("freigeben", { handles: weg });
  }
});

// Überhang in Drucklage: Fuß unten ohne Überhang; Kopf unten nur die Kerbendecke
type K = Extract<SzObjekt, { art: "koerper" }>;
// druckerfrei: ohne Druck-Check – dieselbe Überhang-Prüfung direkt auf dem Netz in Drucklage (analyse/netz.ts, 44,5°)
await test(`[${kernArt}] Überhang in Drucklage: M (Fuß unten, Tasche Rogan) und L ohne Überhang über der Wellentasche; Kopf unten nur Kerbendecke`, async () => {
  for (const a of [{ tasche: "rogan" }, { vorlage: "l" }] as Partial<KnopfParameter>[]) {
    const { h } = await knopf(a);
    const c = await netzPruefen(kern, h);
    assert.deepEqual([c.offeneKanten, c.falschOrientiert], [0, 0], `${JSON.stringify(a)}: dicht`);
    assert.equal(c.ueberhangFlaechen, 0, `${JSON.stringify(a)}: Überhang ${c.ueberhangMm2} mm²`);
    assert.equal(c.ueberhangZ.length, 0);
  }
  const { q, h } = await knopf({ oben: "flach", tasche: "rogan" });
  assert.equal(q.lage, "kopf");
  const c = await netzPruefen(kern, h);
  // Flacher Bohrungsboden nach oben offen, Taschendecke 45°: höchstens die Decke der Kerbe (kurze Brücke) zählt
  for (const zz of c.ueberhangZ) nah(zz, q.kerbenTiefe, 1e-5, "Überhang nur an der Kerbendecke");
  assert.equal(c.ueberhangFlaechen, 0);
});

// ══ Erzeuger-Lauf über die Fernsteuerung (Skript-Hilfe als Test), Serie, Bearbeiten ═════════════════════════════

katalogAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden(); // erzeuger.anlegen
erzeugerMethodenAnmelden();
const kx = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "drehknopf-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async (p: Record<string, unknown>) => (await ausfuehren("befehl.ausfuehren", p, kx)) as BefehlErgebnis;
const setzen = async (id: string, parameter: Record<string, unknown>) => (await ausfuehren("erzeuger.setzen", { id, parameter }, { ...kx, methode: "erzeuger.setzen" } satisfies FernKontext)) as { geaendert: string[] };
const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
async function weltBox(ids: readonly string[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  for (const id of ids) {
    const o = objekt(id), x = await info(o.handle);
    volumen += x.volumen;
    for (const ecke of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const p = anwenden(o.platzierung, [ecke & 1 ? x.max[0] : x.min[0], ecke & 2 ? x.max[1] : x.min[1], ecke & 4 ? x.max[2] : x.min[2]]);
      for (let j = 0; j < 3; j++) { min[j] = Math.min(min[j], p[j]); max[j] = Math.max(max[j], p[j]); }
    }
  }
  return { min, max, volumen };
}
const neuesProjekt = () => laden(alsZustand(leereSzene()));
const waehlen = (objekte: string[]) => uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte, teile: [] } }, true);

await test(`[${kernArt}] Skript-Hilfe Drehknopf: alle Beispiele per befehl.ausfuehren mit erwartet (Anzahl, Hülle, Volumen); Taste K`, async () => {
  const skript = befehl(DREHKNOPF_BEFEHL)?.skript;
  assert.ok(skript && skript.beispiele.length >= 2);
  assert.deepEqual(skript.beispiele, DREHKNOPF_SKRIPT.beispiele, "die Beispiele des Plugins");
  assert.deepEqual(skript.ablauf, DREHKNOPF_SKRIPT.ablauf);
  assert.equal(nachschlagen(standardBelegung(), "k", false), DREHKNOPF_BEFEHL);
  for (const [nr, b] of skript.beispiele.entries()) {
    neuesProjekt();
    const r = await rufen({ id: DREHKNOPF_BEFEHL, antworten: b.antworten });
    assert.equal(r.status, "fertig", `#${nr + 1}`);
    assert.deepEqual(r.warnungen, [], `#${nr + 1}`);
    const e = b.erwartet!;
    assert.equal(r.neu.length, e.neu, `#${nr + 1}`);
    const w = await weltBox(r.neu);
    e.min!.forEach((v, j) => nah(w.min[j], v, 0.001, `#${nr + 1} min[${j}]`));
    e.max!.forEach((v, j) => nah(w.max[j], v, 0.001, `#${nr + 1} max[${j}]`));
    if (e.volumen !== undefined) nah(w.volumen, e.volumen, 1e-4 * e.volumen, `#${nr + 1} Volumen`);
  }
  assert.equal(einstellungen.value.befehlsVorgaben[DREHKNOPF_BEFEHL]?.anzahl, undefined, "per Fern nicht gemerkt");
});

await test(`[${kernArt}] Serie 8: EIN Handle, EIN Satz, EIN Schritt, Gruppe; Bearbeiten Ø 12 → 14 für alle mit gleichen Ids; Rückgängig`, async () => {
  neuesProjekt();
  const r = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["anzahl=8", "fertig"] });
  assert.equal(r.neu.length, 8);
  assert.equal(schrittName.value.zurueck, "Drehknopf");
  const os = r.neu.map(objekt);
  assert.equal(new Set(os.map((o) => o.handle)).size, 1, "gemeinsames Handle");
  assert.equal(new Set(os.map((o) => o.erzeuger!.satz!.id)).size, 1, "eine Satz-Id");
  assert.deepEqual(os.map((o) => o.erzeuger!.satz!.rolle), Array.from({ length: 8 }, (_, i) => `knopf-${i + 1}`));
  assert.ok(os.every((o) => o.gruppe && o.gruppe === os[0].gruppe));
  const vorher = os.map((o) => o.platzierung.join(","));
  // Einstieg (a): genau ein Knopf der Serie gewählt → der Befehl bearbeitet ihn, die Serie rechnet mit
  waehlen([r.neu[3]]);
  const b = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["durchmesser=14", "fertig"] });
  assert.equal(b.geaendert.length, 8); assert.equal(b.neu.length, 0);
  assert.equal(schrittName.value.zurueck, "Drehknopf geändert");
  const nachher = r.neu.map(objekt);
  assert.equal(new Set(nachher.map((o) => o.handle)).size, 1);
  assert.notEqual(nachher[0].handle, os[0].handle);
  assert.deepEqual(nachher.map((o) => o.platzierung.join(",")), vorher, "Platzierung bleibt");
  assert.ok(nachher.every((o) => o.erzeuger!.parameter.durchmesser === 14));
  const x = await info(nachher[0].handle); nah(x.min[2], 0, 1e-6); nah(x.max[0], 8.25, 1e-6, "Schürze folgt: Ø16,5");
  rueckgaengig();
  assert.ok(r.neu.map(objekt).every((o) => o.erzeuger!.parameter.durchmesser === 12));
  rueckgaengig(); // der Auswahl-Schritt (Einstieg a)
  assert.equal(r.neu.filter((id) => objekt(id)).length, 8);
  rueckgaengig();
  assert.equal([...zustand.value.szene.objekte.values()].filter((o) => o.art === "koerper").length, 0, "Rückgängig entfernt alle 8");
});

await test(`[${kernArt}] Normalisieren im Rahmen: vorlage=l setzt ihre Werte, Passung über die Wahl „fester“; erzeuger.setzen Ø 30 zieht die Schürze nach, dieselbe Vorlage noch einmal ist unverändert`, async () => {
  neuesProjekt();
  const r = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["vorlage=l", "passung=-0.1", "fertig"] });
  assert.equal(r.status, "fertig");
  const o = objekt(r.neu[0]);
  const p = o.erzeuger!.parameter;
  assert.deepEqual([p.vorlage, p.vorlageAngewandt, p.durchmesser, p.durchmesserAngewandt, p.schuerzeDurchmesser, p.rippen, p.passung], ["l", "l", 20, 20, 24, 24, -0.1]);
  const i = await info(o.handle); nah(i.max[0], 12, 1e-6, "Schürze Ø24");
  // Fern ohne Dialog: Ø 21 → die Schürze (24 ≥ 22) bleibt; Ø 30 → sie folgt mit ihrem Überstand zum zuletzt
  // angewandten Ø (24 − 21 = 3 → 33)
  assert.deepEqual((await setzen(o.id, { durchmesser: 21 })).geaendert, [o.id]);
  assert.deepEqual([objekt(o.id).erzeuger!.parameter.schuerzeDurchmesser, objekt(o.id).erzeuger!.parameter.durchmesserAngewandt], [24, 21]);
  assert.deepEqual((await setzen(o.id, { durchmesser: 30 })).geaendert, [o.id]);
  assert.deepEqual([objekt(o.id).erzeuger!.parameter.schuerzeDurchmesser, objekt(o.id).erzeuger!.parameter.durchmesserAngewandt], [33, 30]);
  // dieselbe Vorlage noch einmal: angeglichen wie gespeichert – kein Schritt
  assert.deepEqual((await setzen(o.id, { vorlage: "l" })).geaendert, []);
  assert.equal(objekt(o.id).erzeuger!.parameter.durchmesser, 30, "getippter Ø bleibt, solange die Vorlage nicht wechselt");
});

// Gewollte Änderung (docs/plugins.md#normalisieren): ein Fern-Auftrag mit Vorlage UND einem ihrer Maße. Bis 1.2
// glich erzeugerParameter vorab gegen die Startwerte an (z.preprocess, Vorlage M) und ließ das Maß still fallen;
// jetzt gleicht normalisieren erst vor dem Plan an – gegen die Werte des Objekts, wie im Dialog und im Stapel-Schritt
// {erzeuger}.
await test(`[${kernArt}] Fern mit Vorlage und Maß zugleich: erzeuger.anlegen {vorlage l, Ø 25} → Ø 25, Schürze 29; erzeuger.setzen {vorlage l, Ø 23} am L-Knopf → Ø 23; {welle t18, frei 12} am T18-Knopf → 12`, async () => {
  neuesProjekt();
  await ausfuehren("erzeuger.anlegen", { art: "drehknopf", parameter: { vorlage: "l", durchmesser: 25 } }, { ...kx, methode: "erzeuger.anlegen" } satisfies FernKontext);
  const knoepfe = () => [...zustand.value.szene.objekte.values()].filter((x): x is K => x.art === "koerper" && x.erzeuger?.art === "drehknopf");
  assert.equal(knoepfe().length, 1);
  const a = knoepfe()[0], pa = a.erzeuger!.parameter;
  // die Antworten der Reihe nach wie in der Leiste: Vorlage L (Ø 20, Schürze 24), dann Ø 25 – die Schürze folgt mit Überstand 4
  assert.deepEqual([pa.vorlage, pa.vorlageAngewandt, pa.durchmesser, pa.schuerzeDurchmesser, pa.durchmesserAngewandt], ["l", "l", 25, 29, 25]);
  const ia = await info(a.handle);
  nah(ia.max[0] - ia.min[0], 29, 1e-6, "Hülle: Schürze Ø29"); nah(ia.max[2] - ia.min[2], 16, 1e-6);
  // ein L-Knopf aus dem Dialog (Ø 20): dieselbe Vorlage mit Ø 23 setzt den Ø – bis 1.2 „unverändert“ mit Ø 20
  neuesProjekt(); // ohne Auswahl: K legt neu an (sonst bearbeitete er den gewählten Knopf)
  const l = objekt((await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["vorlage=l", "fertig"] })).neu[0]);
  assert.equal(l.erzeuger!.parameter.durchmesser, 20);
  assert.deepEqual((await setzen(l.id, { vorlage: "l", durchmesser: 23 })).geaendert, [l.id]);
  assert.deepEqual([objekt(l.id).erzeuger!.parameter.durchmesser, objekt(l.id).erzeuger!.parameter.schuerzeDurchmesser], [23, 24]);
  nah((await info(objekt(l.id).handle)).max[0], 12, 1e-6, "Schürze Ø24 (≥ Ø + 1) bleibt");
  // die Welle ebenso: T18 noch einmal mit freier Länge 12 setzt die freie Länge – bis 1.2 blieb sie 10
  assert.deepEqual((await setzen(l.id, { welle: "t18" })).geaendert, [l.id]);
  assert.equal(objekt(l.id).erzeuger!.parameter.welleFrei, 10);
  assert.deepEqual((await setzen(l.id, { welle: "t18", welleFrei: 12 })).geaendert, [l.id]);
  assert.equal(objekt(l.id).erzeuger!.parameter.welleFrei, 12);
  // eine andere Vorlage im selben Auftrag setzt dagegen ihre Werte (der Wechsel gewinnt, wie im Dialog)
  assert.deepEqual((await setzen(l.id, { vorlage: "m", durchmesser: 25 })).geaendert, [l.id]);
  assert.deepEqual([objekt(l.id).erzeuger!.parameter.durchmesser, objekt(l.id).erzeuger!.parameter.schuerzeDurchmesser], [12, 14.5]);
});

await test(`[${kernArt}] Alte Knöpfe (bis 1.2 ohne Plugin-Angabe gespeichert) bleiben bearbeitbar; Projekt-Rundlauf; Wellenprobe und Einmessen entfallen`, async () => {
  neuesProjekt();
  for (const id of ["druck.wellenprobe", "druck.wellenprobeEinmessen"]) assert.equal(befehl(id), undefined, `${id} gibt es seit 0.8.6 nicht mehr`);
  const neu = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["fertig"] });
  const o = objekt(neu.neu[0]);
  assert.deepEqual(o.erzeuger!.plugin, { id: "drehknopf", name: "Drehknopf", version: "1.0.0" }, "neue Knöpfe nennen ihr Plugin");
  const pAlt = await DEF.plan(DEF.schema.parse(o.erzeuger!.parameter));
  assert.ok(pAlt.ok); nah(roh(pAlt)!.lochDurchmesser, 6.2, 1e-9);
  // ein Knopf von vor dem Umzug: ohne `plugin`, die Parameter in der alten Reihenfolge – über ALT_ARTEN bearbeitbar
  const { plugin: _p, ...ohnePlugin } = o.erzeuger!;
  void _p;
  const alteReihenfolge = Object.fromEntries(Object.entries(o.erzeuger!.parameter).sort(([a], [b]) => a.localeCompare(b)));
  const alt = { ...o, erzeuger: { ...ohnePlugin, parameter: alteReihenfolge } } as K;
  const b = bearbeitbar(alt);
  assert.ok(b.ok, b.ok ? "" : b.grund);
  assert.equal(b.ok && b.def, DEF);
  // Projekt-Rundlauf: Parameter bitgleich
  const zurueck = alsZustand(await projektLesen(await projektSchreiben(zustand.value)));
  for (const id of neu.neu) assert.deepEqual(zurueck.szene.objekte.get(id)?.art === "koerper" && (zurueck.szene.objekte.get(id) as K).erzeuger?.parameter, objekt(id).erzeuger!.parameter);
  // … und gleiche Werte rechnen nichts neu (Prüfung: bei Gridfinity rechnete jedes alte Objekt bei erzeuger.setzen
  // neu): der alte Knopf in der Szene, dann über Fern derselbe Ø und alle 34 Werte in umgekehrter Reihenfolge, dann
  // Enter im Dialog ohne Änderung – nie ein Schritt, das Objekt bleibt dasselbe (ohne Plugin-Angabe, alte Reihenfolge)
  laden(alsZustand({ ...zustand.value.szene, objekte: new Map([[alt.id, alt]]) }));
  assert.deepEqual((await setzen(alt.id, { durchmesser: 12 })).geaendert, [], "derselbe Ø");
  const umgekehrt = Object.fromEntries(Object.entries(alt.erzeuger!.parameter).reverse());
  assert.equal(Object.keys(umgekehrt).length, 34);
  assert.deepEqual((await setzen(alt.id, umgekehrt)).geaendert, [], "alle Werte, umgekehrte Reihenfolge");
  assert.equal(objekt(alt.id), alt);
  waehlen([alt.id]);
  const vorEnter = schrittName.value.zurueck;
  const enter = await rufen({ id: DREHKNOPF_BEFEHL, antworten: ["fertig"] });
  assert.deepEqual([enter.status, enter.neu, enter.geaendert], ["fertig", [], []], "Enter ohne Änderung");
  assert.equal(schrittName.value.zurueck, vorEnter, "kein Verlaufsschritt");
  assert.equal(objekt(alt.id), alt, "das alte Objekt steht unverändert da");
});

await test("Anforderung: K-Lauf zeigt Leiste Ø/Höhe und Info mit Quelle; Esc hinterlässt nichts", async () => {
  neuesProjekt();
  const lauf = starten(DREHKNOPF_BEFEHL);
  let f: Anforderung | null = null;
  for (let i = 0; i < 500 && !f; i++) { f = anforderung.value; if (!f) await new Promise((r) => setTimeout(r, 5)); }
  assert.ok(f, "Anforderung");
  assert.deepEqual(f!.felder.filter((x) => x.ort !== "seite").map((x) => x.id), ["durchmesser", "hoehe"]);
  assert.equal(f!.hinweis, "Drehknopf: Ø und Höhe tippen, Optionen wählen – Enter fertig");
  const info = (Array.isArray(f!.info) ? f!.info : []).map((x) => x.wert).join("\n");
  assert.match(info, /Loch Ø6,2, Fläche 4,7 \(Zugabe 0,2 \+ Sitz 0/);
  assert.doesNotMatch(info, /→ 15,95|Schicht|Raster/, "Höhe ohne Schichtraster");
  abbrechen();
  await lauf.catch(() => {});
  assert.equal(zustand.value.szene.objekte.size, 0);
  assert.equal(meldung.value?.art === "fehler", false);
});

await test("Plugin aus: Befehl und Taste K fehlen, alte Knöpfe sind nur lesbar und heißen weiter „Drehknopf“", () => {
  entladen();
  assert.equal(erzeugerDef("drehknopf"), undefined);
  assert.equal(befehl(DREHKNOPF_BEFEHL), undefined);
  assert.equal(nachschlagen(standardBelegung(), "k", false), null);
  assert.deepEqual(erzeugerLesbar({ art: "drehknopf", version: 2 }), { ok: false, sperre: "plugin_fehlt", grund: "Plugin „Drehknopf“ fehlt – nur lesbar" });
  assert.equal(erzeugerTitel("drehknopf"), "Drehknopf");
});

await wb.leeren();
console.log(`\n${anzahl} Drehknopf-Tests bestanden (${kernArt}).`);
process.exit(0);
