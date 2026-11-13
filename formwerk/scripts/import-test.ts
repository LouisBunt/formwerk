// STEP-Import der Oberfläche 2.0 (Plan „Ideen 1–10“ G19a, Paket W0-6): Befehl datei.importieren und die
// Oberflächen-Seite der Fern-Methode datei.importieren – gegen WASM oder fwkern:
//   node scripts/import-test.ts [--kern=nativ]
// Sollwerte analytisch (Quader, Zylinder, Kugel), Körperzahl unabhängig aus dem STEP-Text (Baugruppen-Graph,
// stepSolidsZaehlen unten), für Louis' echte Datei das Gesamtvolumen aus PrusaSlicer (eigener Leser, Netz).
// Gutachten W0-6: lose Flächen (WASM-COMPOUND), Info-Cache (Anfragen gezählt, WASM-Heap gemessen), Einpassen und
// „nicht darstellbar“ gegen eine Ansicht-Attrappe für bindung2.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ansichtBinden2, zeichnet } from "../src/app/ansicht/bindung2.ts";
import { aufraeumenPlanen, k, kernSetzen, offeneAnfragen, rueckgaengig, schrittName, stand, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, meldung, naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { FernFehler, type FernKontext } from "../src/fern/verteiler.ts";
import type { Info, KernV2, Matrix4, Primitiv, Vec3 } from "../src/kern2/protokoll.ts";
import { leererZustand, mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import { dateiAnmelden, dateiImportieren, einpassenZeiten, importFern, importName, importNamen, stepKopfPruefen } from "../src/werkzeuge/datei.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, EINS, verschiebung } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
let heapMB = (): number | null => null; // WASM: Größe des Heaps (wächst nur, gibt nie zurück)
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  heapMB = () => (oc as unknown as { wasmMemory: WebAssembly.Memory }).wasmMemory.buffer.byteLength / 2 ** 20;
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
// Hinter dem echten Kern Haken vor jeder Anfrage und nach jeder Antwort (Esc/Fern-Abbruch an fester Stelle auslösen),
// ein Zähler je Art und ein Eingriff, der eine Anfrage verzögert oder scheitern lässt (Ansicht-Test)
const roh = await kernLaden();
let beiAnfrage: ((art: string) => void) | null = null;
let nachAntwort: ((art: string) => void) | null = null;
let eingriff: ((art: string) => Promise<unknown> | null) | null = null;
const anfragen = new Map<string, number>();
kernSetzen({
  anfrage: (art, daten, o) => {
    beiAnfrage?.(art);
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    const weiter = () => roh.anfrage(art, daten, o).then((x) => (nachAntwort?.(art), x));
    const e = eingriff?.(art);
    return e ? e.then(weiter) : weiter();
  },
} as KernV2);

katalogAnmelden();
// Bis der Integrator die Katalog-Zeile einträgt, hier genau diese Zeile (katalog.ts nutzt B = befehlAnmelden)
const KATALOG_DA = !!befehl("datei.importieren");
if (!KATALOG_DA) befehlAnmelden({ id: "datei.importieren", name: "Importieren", suchbegriffe: ["import", "step", "stp", "einlesen", "cad"], gruppe: "datei", typ: "werkzeug", kategorie: "bearbeiten", symbol: "⇩", beschreibung: "STEP-Datei als Körper einfügen (je Solid ein Körper)" });
grundwerkzeugeAnmelden();
dateiAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const nahe = (ist: number, soll: number, rel = 1e-6, abs = 1e-6) => Math.abs(ist - soll) <= abs + rel * Math.abs(soll);
const naheMeldung = (ist: number, soll: number, rel = 1e-6, abs = 1e-6) => assert.ok(nahe(ist, soll, rel, abs), `${ist} ≠ ${soll} (rel ${rel})`);
type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Koerper => o.art === "koerper");
const info = (h: number): Promise<Info> => k().anfrage("info", { handle: h });
async function weltBox(o: Koerper) {
  const i = await info(o.handle);
  const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((e) => anwenden(o.platzierung, [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]]));
  return { min: [0, 1, 2].map((a) => Math.min(...ecken.map((p) => p[a]))) as Vec3, max: [0, 1, 2].map((a) => Math.max(...ecken.map((p) => p[a]))) as Vec3, i };
}
async function huelle(os: Koerper[]) {
  const bs = await Promise.all(os.map(weltBox));
  return { min: [0, 1, 2].map((a) => Math.min(...bs.map((b) => b.min[a]))) as Vec3, max: [0, 1, 2].map((a) => Math.max(...bs.map((b) => b.max[a]))) as Vec3 };
}
// Handles nach dem Aufräumen (Esc/Fehler ohne Reste). Ein schon geplantes Aufräumen, das auf das Ende eines Befehls
// wartete, versucht es alle 50 ms neu – darum nach dem Anstoßen länger warten, dann bis keine Anfrage mehr offen ist.
async function ruhig() {
  for (let i = 0; i < 500 && (offeneAnfragen() > 0 || aktiv.peek()); i++) await schlaf(10);
}
async function handlesNachAufraeumen(): Promise<number> {
  await ruhig();
  aufraeumenPlanen();
  await schlaf(150);
  await ruhig();
  return (await k().anfrage("status", {})).handles;
}
const leeren = () => uebernehmen("Leeren", leererZustand());
const fernKontext = (signal = new AbortController().signal): FernKontext => ({ methode: "datei.importieren", signal, client: { id: 1, name: "test", cwd: null }, zeitlimitMs: 300_000 });

// STEP aus Kern-Körpern (je Körper eine Platzierung) – so wie export.datei schreibt
async function stepAus(teile: { def: Primitiv; matrix?: Matrix4 }[]): Promise<{ daten: Uint8Array; volumen: number[] }> {
  await ruhig(); // ein geplantes Aufräumen soll die losen Test-Körper nicht mitten im Bau erwischen
  const handles: number[] = [];
  for (const t of teile) handles.push((await k().anfrage("primitiv", { def: t.def })).koerper);
  const volumen = await Promise.all(handles.map(async (h) => (await info(h)).volumen));
  const { daten } = await k().anfrage("exportieren", { format: "step", handles, matrizen: teile.map((t) => t.matrix ?? EINS) });
  return { daten, volumen };
}

// ── Unabhängiger Sollwert: Volumenkörper aus dem STEP-Text ───────────────────────────────────────────────
// Entwurf GPT (gpt-6.1-sol, 19.10.), gegengeprüft: Part-21-Sätze zerlegen, Produkt-Graph (PRODUCT_DEFINITION_SHAPE →
// SHAPE_DEFINITION_REPRESENTATION → Repräsentation, einfache SHAPE_REPRESENTATION_RELATIONSHIP = dasselbe Produkt,
// mit Transformation = Baugruppen-Platzierung), je NEXT_ASSEMBLY_USAGE_OCCURRENCE eine Instanz, MAPPED_ITEM
// mitgezählt. Ergebnis = Σ über Wurzel-Produkte. Ohne Geometrie – also unabhängig vom Kern.
type Wert = string | Wert[];
type Instanz = Map<string, Wert[]>;
function* saetze(text: string): Generator<string> {
  let start = 0;
  let teile: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") {
      let zu = false;
      while (++i < text.length) {
        if (text[i] !== "'") continue;
        if (text[i + 1] === "'") {
          i++;
          continue;
        }
        zu = true;
        break;
      }
      if (!zu) throw new Error("Nicht abgeschlossene STEP-Zeichenkette");
    } else if (text[i] === "/" && text[i + 1] === "*") {
      teile.push(text.slice(start, i), " ");
      const ende = text.indexOf("*/", i + 2);
      if (ende < 0) throw new Error("Nicht abgeschlossener STEP-Kommentar");
      i = ende + 1;
      start = i + 1;
    } else if (text[i] === ";") {
      teile.push(text.slice(start, i));
      yield teile.join("").trim();
      teile = [];
      start = i + 1;
    }
  }
}
function instanzLesen(text: string): Instanz {
  const t = text.match(/'(?:[^']|'')*'|#[0-9]+|[A-Za-z_][A-Za-z_0-9]*|[(),]|[^\s(),]+/g) ?? [];
  let pos = 0;
  const liste = (): Wert[] => {
    if (t[pos++] !== "(") throw new Error("STEP-Argumentliste erwartet");
    const werte: Wert[] = [];
    while (t[pos] !== ")") {
      if (pos >= t.length) throw new Error("Unvollständige STEP-Argumentliste");
      if (t[pos] === ",") pos++;
      else if (t[pos] === "(") werte.push(liste());
      else {
        const x = t[pos++];
        werte.push(t[pos] === "(" ? [x, liste()] : x);
      }
    }
    pos++;
    return werte;
  };
  const aus: Instanz = new Map();
  const komplex = t[pos] === "(";
  if (komplex) pos++;
  while (pos < t.length && t[pos] !== ")") {
    aus.set(t[pos++].toUpperCase(), liste());
    if (!komplex) break;
  }
  return aus;
}
const ref = (w: Wert | undefined) => (typeof w === "string" && /^#[0-9]+$/.test(w) ? w : undefined);
const pflicht = (w: Wert | undefined) => ref(w) ?? assert.fail("STEP-Referenz erwartet");
const dazu = (m: Map<string, string[]>, a: string, b: string) => (m.get(a) ?? m.set(a, []).get(a)!).push(b);
function stepSolidsZaehlen(text: string): { solids: number; breps: number } {
  const breps = new Set<string>(), produkte = new Set<string>(), kinder = new Set<string>();
  const pds = new Map<string, string>(), reps = new Map<string, string[]>(), nachbarn = new Map<string, string[]>(), einsaetze = new Map<string, string[]>();
  const maps = new Map<string, string>(), mapped = new Map<string, string>();
  const sdr: [string, string][] = [];
  let data = false;
  for (const satz of saetze(text)) {
    if (/^DATA(?:\s*\(|$)/i.test(satz)) data = true;
    else if (/^ENDSEC$/i.test(satz)) data = false;
    if (!data || !satz.startsWith("#")) continue;
    const [, id, inhalt] = /^(#[0-9]+)\s*=\s*([\s\S]+)$/.exec(satz) ?? assert.fail(`Satz ${satz.slice(0, 40)}`);
    if (!/\b(?:MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS|FACETED_BREP|PRODUCT_DEFINITION(?:_SHAPE)?|NEXT_ASSEMBLY_USAGE_OCCURRENCE|REPRESENTATION_MAP|MAPPED_ITEM|[A-Z_]*REPRESENTATION[A-Z_]*)\s*\(/i.test(inhalt)) continue;
    const x = instanzLesen(inhalt);
    if (["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP"].some((typ) => x.has(typ))) breps.add(id);
    if (x.has("PRODUCT_DEFINITION")) produkte.add(id);
    const pdsArgs = x.get("PRODUCT_DEFINITION_SHAPE");
    if (pdsArgs && ref(pdsArgs[2])) pds.set(id, ref(pdsArgs[2])!);
    const sdrArgs = x.get("SHAPE_DEFINITION_REPRESENTATION");
    if (sdrArgs) sdr.push([pflicht(sdrArgs[0]), pflicht(sdrArgs[1])]);
    const nauo = x.get("NEXT_ASSEMBLY_USAGE_OCCURRENCE");
    if (nauo) {
      const b = nauo.length >= 5 ? nauo : x.get("PRODUCT_DEFINITION_RELATIONSHIP");
      const [eltern, kind] = [pflicht(b?.[3]), pflicht(b?.[4])];
      produkte.add(eltern).add(kind);
      kinder.add(kind);
      dazu(einsaetze, eltern, kind);
    }
    if (x.has("SHAPE_REPRESENTATION_RELATIONSHIP") && !x.has("REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION")) {
      const r = x.get("REPRESENTATION_RELATIONSHIP") ?? x.get("SHAPE_REPRESENTATION_RELATIONSHIP")!;
      dazu(nachbarn, pflicht(r[2]), pflicht(r[3]));
      dazu(nachbarn, pflicht(r[3]), pflicht(r[2]));
    }
    for (const [typ, args] of x) if ((typ === "REPRESENTATION" || typ.endsWith("_REPRESENTATION")) && Array.isArray(args[1])) reps.set(id, args[1].map(ref).filter((r): r is string => !!r));
    const map = x.get("REPRESENTATION_MAP");
    if (map) maps.set(id, pflicht(map[1]));
    const mi = x.get("MAPPED_ITEM");
    if (mi) mapped.set(id, pflicht(mi[mi.length >= 3 ? 1 : 0]));
  }
  // Repräsentationen, die über einfache SRR zusammenhängen, gehören zu einem Produkt
  const items = (start: string) => {
    const aus = new Set<string>(), gesehen = new Set([start]), offen = [start];
    while (offen.length) {
      const r = offen.pop()!;
      for (const i of reps.get(r) ?? []) aus.add(i);
      for (const z of nachbarn.get(r) ?? []) if (!gesehen.has(z)) gesehen.add(z), offen.push(z);
    }
    return aus;
  };
  const zaehlen = (its: Set<string>, tiefe = 0): number => {
    assert.ok(tiefe < 100, "Zyklus in MAPPED_ITEM");
    let s = 0;
    for (const i of its) s += (breps.has(i) ? 1 : 0) + (mapped.has(i) ? zaehlen(items(maps.get(mapped.get(i)!) ?? assert.fail("REPRESENTATION_MAP fehlt")), tiefe + 1) : 0);
    return s;
  };
  if (!produkte.size) return { solids: breps.size, breps: breps.size };
  const repsJe = new Map<string, string[]>();
  for (const [s, r] of sdr) if (pds.has(s) && produkte.has(pds.get(s)!)) dazu(repsJe, pds.get(s)!, r);
  const memo = new Map<string, number>();
  const produkt = (pd: string, pfad = new Set<string>()): number => {
    assert.ok(!pfad.has(pd), `Zyklus in der Baugruppe bei ${pd}`);
    if (memo.has(pd)) return memo.get(pd)!;
    const its = new Set<string>();
    for (const r of repsJe.get(pd) ?? []) for (const i of items(r)) its.add(i);
    const v = zaehlen(its) + (einsaetze.get(pd) ?? []).reduce((s, c) => s + produkt(c, new Set([...pfad, pd])), 0);
    memo.set(pd, v);
    return v;
  };
  return { solids: [...produkte].filter((p) => !kinder.has(p)).reduce((s, p) => s + produkt(p), 0), breps: breps.size };
}

console.log(`Kern: ${kernArt}${KATALOG_DA ? "" : " (Katalog-Zeile datei.importieren noch nicht eingetragen – hier nachgebildet)"}`);

// ── Rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test("Name aus der Datei: Pfad und Endung weg, leer → Import", () => {
  assert.equal(importName("/home/nutzer/3D-Druck/Halter v2.STEP"), "Halter v2");
  assert.equal(importName("C:\\Teile\\deckel.stp"), "deckel");
  assert.equal(importName("ohne-endung"), "ohne-endung");
  assert.equal(importName(".step"), "Import");
  assert.equal(importName(`${"x".repeat(300)}.step`).length, 180);
});

await test("Namen: ein Solid ohne Nummer, sonst 1…n an belegten vorbei", () => {
  assert.deepEqual(importNamen([], "deckel", 1), ["deckel"]);
  assert.deepEqual(importNamen(["deckel"], "deckel", 1), ["deckel 2"]);
  assert.deepEqual(importNamen(["deckel", "deckel 2"], "deckel", 1), ["deckel 3"]);
  assert.deepEqual(importNamen([], "box", 3), ["box 1", "box 2", "box 3"]);
  assert.deepEqual(importNamen(["box 2", "box"], "box", 3), ["box 1", "box 3", "box 4"]);
});

await test("STEP-Kopf: leer, gepackt, fremd → verständliche Ablehnung; BOM und Kommentar davor gehen", () => {
  const t = (s: string) => new TextEncoder().encode(s);
  assert.throws(() => stepKopfPruefen("a.step", new Uint8Array()), /leer/);
  assert.throws(() => stepKopfPruefen("a.step", new Uint8Array([0x50, 0x4b, 3, 4, 0])), /gepackt/);
  assert.throws(() => stepKopfPruefen("a.step", new Uint8Array([0x1f, 0x8b, 8, 0])), /gepackt/);
  assert.throws(() => stepKopfPruefen("a.step", t("solid ascii\nfacet normal 0 0 1")), (e: Error & { code?: string }) => /keine STEP-Datei/.test(e.message) && e.code === "ungueltige_eingabe");
  stepKopfPruefen("a.step", t("\uFEFFISO-10303-21;\nHEADER;"));
  stepKopfPruefen("a.step", t("/* Kommentar */\nISO-10303-21;"));
});

await test("Unabhängiger Zähler: zwei Solids in einem Produkt = 2, ein Teil zweimal eingesetzt = 2, Transformation ≠ Teil", () => {
  const step = (d: string) => `ISO-10303-21; HEADER; ENDSEC; DATA; ${d} ENDSEC; END-ISO-10303-21;`;
  const teil = "#1=PRODUCT_DEFINITION('T','',#90,#91); #2=PRODUCT_DEFINITION_SHAPE('','',#1); #3=SHAPE_DEFINITION_REPRESENTATION(#2,#4); #4=ADVANCED_BREP_SHAPE_REPRESENTATION('T',(#5),#92); #5=MANIFOLD_SOLID_BREP('K',#93);";
  assert.deepEqual(stepSolidsZaehlen(step(`${teil.replace("(#5)", "(#5,#6)")} #6=MANIFOLD_SOLID_BREP('K2;''x',#94);`)), { solids: 2, breps: 2 });
  assert.deepEqual(stepSolidsZaehlen(step(`${teil} #10=PRODUCT_DEFINITION('B','',#90,#91); #11=NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','','',#10,#1,$); #12=NEXT_ASSEMBLY_USAGE_OCCURRENCE('2','','',#10,#1,$);`)), { solids: 2, breps: 1 });
  assert.deepEqual(stepSolidsZaehlen(step(`${teil} #6=FACETED_BREP('',#94); #7=SHAPE_REPRESENTATION('',(#6),#92); #8=(REPRESENTATION_RELATIONSHIP('','',#4,#7)REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#95)SHAPE_REPRESENTATION_RELATIONSHIP());`)), { solids: 1, breps: 2 });
});

// ── Kern ─────────────────────────────────────────────────────────────────────────────────────────────────

const V_QUADER = 20 * 30 * 10;
const V_ZYLINDER = Math.PI * 5 ** 2 * 10; // r 5, h 10
const V_KUGEL = (4 / 3) * Math.PI * 6 ** 3; // r 6
// Drei getrennte Solids an bekannten Stellen (Export mit Platzierung wie export.datei)
// Quader x 100…120 y 0…30 z 2…12 · Zylinder x 145…155 y 35…45 z 3…13 · Kugel x 74…86 y −26…−14 z 14…26
const probe = await stepAus([
  { def: { art: "quader", ecke: [0, 0, 0], groesse: [20, 30, 10] }, matrix: verschiebung([100, 0, 2]) },
  { def: { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 5, hoehe: 10 }, matrix: verschiebung([150, 40, 3]) },
  { def: { art: "kugel", mitte: [0, 0, 0], radius: 6 }, matrix: verschiebung([80, -20, 20]) },
]);

await test("Selbst exportiertes STEP: 3 Solids → 3 Körper, Volumen = Original = analytisch, Lage zueinander bleibt", async () => {
  assert.equal(stepSolidsZaehlen(new TextDecoder().decode(probe.daten)).solids, 3, "Zähler im Text");
  const vorher = schrittName.value.zurueck;
  const texte: string[] = [];
  const aus = meldung.subscribe((m) => m && texte.push(m.text));
  const e = await dateiImportieren({ name: "/tmp/probe.step", daten: probe.daten });
  aus();
  assert.ok(texte.some((t) => /„probe\.step“ wird gelesen \(\d+ kB\)/.test(t)), `Fortschritt fehlt: ${texte.join(" | ")}`);
  assert.equal(e.koerper.length, 3);
  assert.deepEqual(e.warnungen, []);
  const ks = koerper();
  assert.equal(ks.length, 3);
  assert.deepEqual(ks.map((o) => o.name), ["probe 1", "probe 2", "probe 3"]);
  assert.deepEqual(zustand.value.auswahl.objekte, ks.map((o) => o.id), "Import ist ausgewählt");
  const soll = [V_QUADER, V_ZYLINDER, V_KUGEL];
  const ist = await Promise.all(ks.map(async (o) => (await info(o.handle)).volumen));
  // Reihenfolge der Solids folgt der Datei – zugeordnet über das Volumen (alle drei verschieden)
  for (const s of soll) assert.ok(ist.some((v) => nahe(v, s)), `Volumen ${s} fehlt in ${ist}`);
  for (const v of probe.volumen) assert.ok(ist.some((x) => nahe(x, v, 1e-9)), `Original ${v} ≠ Import`);
  for (const o of e.koerper) assert.ok(nahe(o.volumen, ist[ks.findIndex((x) => x.id === o.id)]), "Ergebnis-Volumen");
  // Leere Szene: Import mittig aufs Bett, Unterseite Z = 0. Gruppe im STEP: x 74…155, y −26…45, z 2…26
  const h = await huelle(ks);
  naheMeldung(h.min[2], 0, 0, 1e-6);
  naheMeldung((h.min[0] + h.max[0]) / 2, 0, 0, 1e-6);
  naheMeldung((h.min[1] + h.max[1]) / 2, 0, 0, 1e-6);
  naheMeldung(h.max[0] - h.min[0], 155 - 74, 1e-9);
  naheMeldung(h.max[1] - h.min[1], 45 - -26, 1e-9);
  naheMeldung(h.max[2] - h.min[2], 26 - 2, 1e-9);
  // Alle drei um denselben Vektor verschoben (Baugruppe bleibt, wie sie war)
  assert.ok(ks.every((o) => o.platzierung.every((x, i) => x === ks[0].platzierung[i])), "gleiche Platzierung");
  assert.equal(schrittName.value.zurueck, "Import probe.step", "genau ein Verlaufsschritt");
  assert.notEqual(vorher, schrittName.value.zurueck);
  assert.match(meldung.value?.text ?? "", /probe\.step“ importiert – 3 Körper/);
});

await test("Rückgängig nimmt den ganzen Import zurück, Wiederholen bringt ihn wieder", async () => {
  const ids = koerper().map((o) => o.id);
  assert.ok(rueckgaengig());
  assert.equal(koerper().length, 0);
  assert.ok(wiederholen());
  assert.deepEqual(koerper().map((o) => o.id), ids);
  const v = await Promise.all(koerper().map(async (o) => (await info(o.handle)).volumen));
  naheMeldung(v.reduce((s, x) => s + x, 0), V_QUADER + V_ZYLINDER + V_KUGEL);
});

const wuerfel = await stepAus([{ def: { art: "quader", ecke: [-3, 7, 2], groesse: [12, 12, 12] } }]);
// Ablage rechts (G8 ablageRechts, F1 §4.11): Lücke 15 mm hinter x_max der Szene, vorn bündig (y_min), z_min 0
const LUECKE = 15;
await test("Zweiter Import landet rechts der Szene (Lücke 15 mm), vorn bündig, auf dem Bett; ein Solid ohne Nummer", async () => {
  const szene = await huelle(koerper());
  const e = await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
  assert.equal(e.koerper.length, 1);
  assert.equal(e.koerper[0].name, "würfel");
  naheMeldung(e.koerper[0].volumen, 12 ** 3);
  const neu = koerper().find((o) => o.id === e.koerper[0].id)!;
  const b = await weltBox(neu);
  naheMeldung(b.min[0], szene.max[0] + LUECKE);
  naheMeldung(b.min[1], szene.min[1]);
  naheMeldung(b.min[2], 0);
  // Noch einmal: „würfel 2“, wieder rechts von allem
  const alle = await huelle(koerper());
  const e2 = await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
  assert.equal(e2.koerper[0].name, "würfel 2");
  naheMeldung((await weltBox(koerper().find((o) => o.id === e2.koerper[0].id)!)).min[0], alle.max[0] + LUECKE);
});

// Gutachten W0-6: die Szenen-Hülle las früher bei jedem Import die volle Info jedes Szenenobjekts (Pi-5-Szene: ~2 s
// für einen Würfel). Soll: je Handle einmal – gezählt an den info-Anfragen, die beim Kern ankommen.
await test("Info-Cache: der nächste Import fragt den Kern nur nach seinen neuen Körpern, nicht nach der ganzen Szene", async () => {
  await handlesNachAufraeumen(); // kein geplantes Aufräumen erwischt die losen Quader mitten im Bau
  let szene = zustand.value.szene;
  for (let i = 0; i < 20; i++) {
    const h = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [i * 15, 100, 0], groesse: [10, 10, 10] } })).koerper;
    szene = mitObjekt(szene, { id: neueId(), name: `q${i}`, art: "koerper", handle: h, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
  }
  uebernehmen("20 Quader", { ...zustand.value, szene });
  const vorher = koerper().length;
  anfragen.clear();
  await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
  assert.equal(anfragen.get("info"), 20 + 1, "20 noch unbekannte Szenenkörper + der neue Würfel");
  anfragen.clear();
  const e = await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
  assert.equal(anfragen.get("info"), 1, "nur der neue Würfel");
  assert.equal(koerper().length, vorher + 2);
  // Die Hülle aus dem Cache ist dieselbe: wieder 15 mm rechts von allem
  const alle = await huelle(koerper().filter((o) => o.id !== e.koerper[0].id));
  naheMeldung((await weltBox(koerper().find((o) => o.id === e.koerper[0].id)!)).min[0], alle.max[0] + LUECKE);
});

await test("Projekt speichern und öffnen: importierte Körper bleiben (Name, Platzierung, Volumen)", async () => {
  const { projektLesen, projektSchreiben } = await import("../src/app/projekt.ts");
  const vorher = koerper();
  const szene = await projektLesen(await projektSchreiben());
  const nachher = [...szene.objekte.values()].filter((o): o is Koerper => o.art === "koerper");
  assert.deepEqual(nachher.map((o) => [o.name, o.platzierung]), vorher.map((o) => [o.name, o.platzierung]));
  for (const [i, o] of nachher.entries()) naheMeldung((await info(o.handle)).volumen, (await info(vorher[i].handle)).volumen, 1e-9);
});

// Kaputte Dateien: Fehler-Meldung, kein Schritt, keine Reste im Kern
async function ablehnung(name: string, daten: Uint8Array, muster: RegExp) {
  const handles = await handlesNachAufraeumen();
  const objekte = zustand.value.szene.objekte.size;
  const schritt = schrittName.value.zurueck;
  await assert.rejects(dateiImportieren({ name, daten }), (e: Error) => muster.test(e.message));
  assert.equal(meldung.value?.art, "fehler");
  assert.match(meldung.value!.text, muster);
  assert.equal(zustand.value.szene.objekte.size, objekte);
  assert.equal(schrittName.value.zurueck, schritt, "kein Verlaufsschritt");
  assert.equal(aktiv.value, null);
  assert.equal(await handlesNachAufraeumen(), handles, "Handles nach dem Aufräumen wie vorher");
}
const text = (s: string) => new TextEncoder().encode(s);

await test("Kaputte Datei: kein STEP, leerer DATA-Teil, abgeschnitten → Fehlermeldung, nichts geändert", async () => {
  await ablehnung("notiz.step", text("hallo welt"), /keine STEP-Datei/);
  await ablehnung("leer.step", new Uint8Array(), /ist leer/);
  await ablehnung("hohl.step", text("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n"), /ließ sich nicht lesen/);
  // Echte Datei, mitten im DATA-Teil abgeschnitten (Download abgebrochen)
  const halb = probe.daten.subarray(0, Math.floor(probe.daten.byteLength * 0.4));
  await ablehnung("halb.step", halb, /ließ sich nicht lesen|keine Volumenkörper/);
});

// Quadratische Fläche 10 × 10 bei x0 (lose, nicht in der Szene)
async function flaecheBei(x0: number): Promise<number> {
  const kurve = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[x0, 0, 0], [x0 + 10, 0, 0], [x0 + 10, 10, 0], [x0, 10, 0]], geschlossen: true } })).kurve;
  return (await k().anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] })).regionen[0];
}

await test("Nur Flächen im STEP → „keine Volumenkörper“, nichts übernommen", async () => {
  await ruhig();
  const flaeche = await flaecheBei(0);
  assert.equal((await info(flaeche)).art, "flaeche");
  const { daten } = await k().anfrage("exportieren", { format: "step", handles: [flaeche] });
  await ablehnung("blech.step", daten, /keine Volumenkörper/);
});

// Gutachten W0-6: zwei lose Flächen kommen im WASM-Kern als ein COMPOUND zurück, dessen op_info „koerper“ sagt
// (mit 0 Solids) – früher als Körper mit Volumen 0 übernommen. Soll: kein Solid in der Datei → Ablehnung.
await test("Zwei lose Flächen in einem STEP (WASM: ein COMPOUND) → „keine Volumenkörper“, nichts übernommen", async () => {
  await ruhig();
  const handles = [await flaecheBei(0), await flaecheBei(30)];
  const { daten } = await k().anfrage("exportieren", { format: "step", handles });
  assert.equal(stepSolidsZaehlen(new TextDecoder().decode(daten)).solids, 0, "Zähler im Text: kein Solid");
  // Der Kern liest sie (kein Lesefehler) – aber nichts davon enthält ein Solid
  const gelesen = (await k().anfrage("importieren", { format: "step", daten })).koerper;
  assert.ok(gelesen.length > 0);
  for (const h of gelesen) assert.equal((await info(h)).koerper, 0, "kein Solid im gelesenen Shape");
  await ablehnung("zwei-flaechen.step", daten, /keine Volumenkörper/);
});

await test("Esc während des Vermessens: abgebrochen, kein Schritt, Handles wie vorher", async () => {
  const handles = await handlesNachAufraeumen();
  const objekte = zustand.value.szene.objekte.size;
  beiAnfrage = (art) => {
    if (art !== "info") return;
    beiAnfrage = null;
    abbrechen("nutzer");
  };
  await assert.rejects(dateiImportieren({ name: "probe.step", daten: probe.daten }), (e: Error & { grund?: string }) => e.grund === "nutzer");
  assert.equal(beiAnfrage, null, "Haken ausgelöst");
  assert.equal(zustand.value.szene.objekte.size, objekte);
  assert.equal(await handlesNachAufraeumen(), handles);
});

await test("Läuft ein Befehl, importiert dateiImportieren nicht (belegt) und bricht ihn nicht ab", async () => {
  const lauf = starten("koerper.quader");
  await naechsteAnforderung(undefined, 2000);
  await assert.rejects(dateiImportieren({ name: "probe.step", daten: probe.daten }), (e: Error & { code?: string }) => e.code === "belegt");
  assert.equal(aktiv.value?.id, "koerper.quader");
  abbrechen();
  await lauf;
});

// Große STEP-Baugruppe (Pi-5-Gehäuse rpi5-x100-case-v14.step, Fusion-Export, 4,8 MB – nicht im Repo, fremdes Modell):
// nur mit FORMWERK_GROSSE_STEP=<pfad> geprüft, sonst übersprungen. Die Sollwerte gelten für genau diese Datei.
const GROSSE_STEP = process.env.FORMWERK_GROSSE_STEP ?? "";
await test("Esc während der Kern die STEP-Datei liest: nichts übernommen, Handles wie vorher (große STEP-Baugruppe, FORMWERK_GROSSE_STEP)", async () => {
  if (!GROSSE_STEP || !existsSync(GROSSE_STEP)) return console.log("  (übersprungen: FORMWERK_GROSSE_STEP nicht gesetzt)");
  const handles = await handlesNachAufraeumen();
  const objekte = zustand.value.szene.objekte.size;
  // nativ (eigener Thread): Esc nach 300 ms, mitten in TransferRoots. WASM rechnet hier im selben Thread ohne Pause –
  // dort kommt Esc, sobald die Antwort da ist (wie eine späte Antwort des Workers): die Handles sind dann schon belegt.
  if (kernArt === "nativ") beiAnfrage = (art) => art === "importieren" && ((beiAnfrage = null), setTimeout(() => abbrechen("nutzer"), 300));
  else nachAntwort = (art) => art === "importieren" && ((nachAntwort = null), abbrechen("nutzer"));
  await assert.rejects(dateiImportieren({ name: GROSSE_STEP, daten: new Uint8Array(readFileSync(GROSSE_STEP)) }), (e: Error & { grund?: string }) => e.grund === "nutzer");
  assert.equal(zustand.value.szene.objekte.size, objekte);
  assert.equal(await handlesNachAufraeumen(), handles);
});

await test("Per Fern ohne vorgegebene Datei: kein Dialog, sondern Fehler mit Hinweis auf datei.importieren", async () => {
  const r = await starten("datei.importieren", { quelle: "fern" });
  assert.equal(r.status, "fehler");
  assert.match(r.meldung ?? "", /datei\.importieren \{pfad\}/);
});

// ── Ansicht (bindung2 mit Attrappe): Einpassen nach dem Zeichnen, nicht darstellbare Körper ───────────────

// Ansicht-Attrappe (Node ohne WebGL): merkt gezeichnete Körper, jedes Einpassen und den Kamera-Endstand; alles
// andere, was bindung2 aufruft oder setzt, schluckt sie
function attrappe() {
  const gezeichnet = new Set<string>();
  const huellen = new Map<string, string | null>(); // je Körper die zuletzt gezeichnete Darstellung (null = Netz)
  const z = { alles: 0, kamera: 0 };
  const teile: Record<string | symbol, unknown> = {
    koerperSetzen: (id: string, _netz: unknown, _platz: unknown, o?: { huelle?: string }) => (gezeichnet.add(id), huellen.set(id, o?.huelle ?? null)),
    entfernen: (id: string) => (gezeichnet.delete(id), huellen.delete(id)),
    ids: () => [...gezeichnet],
    koerperAnzahl: () => gezeichnet.size,
    alles: () => (z.alles++, z.kamera++),
    kameraLesen: () => ({ position: [z.kamera, 0, 0] }),
  };
  const ansicht = new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  return { ansicht: ansicht as unknown as Parameters<typeof ansichtBinden2>[0], gezeichnet, huellen, z };
}
// Bis alle Netze da sind und der letzte Prüftakt von nachZeichnen (datei.ts) gelaufen ist
async function fertigGezeichnet() {
  for (let i = 0; i < 3000 && zeichnet.peek() > 0; i++) await schlaf(5);
  assert.equal(zeichnet.peek(), 0, "Netze nach 15 s noch nicht da");
  await schlaf(einpassenZeiten.takt * 5);
}

await test("Ansicht: über die frühe Grenze hinaus auf alle Netze warten, am Ende noch einmal einpassen – nicht, wenn Louis die Kamera bewegt hat", async () => {
  leeren();
  await handlesNachAufraeumen();
  const v = attrappe();
  const los = ansichtBinden2(v.ansicht);
  const zeiten = { ...einpassenZeiten };
  Object.assign(einpassenZeiten, { takt: 10, frueh: 150, hoechstens: 60_000 });
  try {
    // Ein Körper liegt schon (sonst zoomt bindung2 beim ersten Teil selbst heran)
    await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
    await fertigGezeichnet();
    assert.equal(v.gezeichnet.size, 1);
    // Netze brauchen länger als die frühe Grenze (große Datei auf dem WASM-Worker): das erste nach 20 ms, die beiden
    // anderen nach 600 ms. Früher: nach der Grenze einmal einpassen und aufhören – die späten Körper blieben draußen.
    for (const louisDreht of [false, true]) {
      v.z.alles = 0;
      let n = 0;
      eingriff = (art) => (art === "tessellieren" ? schlaf(n++ === 0 ? 20 : 600) : null);
      const e = await dateiImportieren({ name: "probe.step", daten: probe.daten });
      for (let i = 0; i < 100 && v.z.alles === 0; i++) await schlaf(10);
      assert.equal(v.z.alles, 1, "früh eingepasst (Grenze 150 ms)");
      assert.ok(zeichnet.peek() > 0, "beim frühen Einpassen fehlen noch Netze");
      if (louisDreht) v.z.kamera++;
      await fertigGezeichnet();
      eingriff = null;
      assert.ok(e.koerper.every((x) => v.gezeichnet.has(x.id)), "alle drei gezeichnet");
      assert.equal(v.z.alles, louisDreht ? 1 : 2, louisDreht ? "Kamera bewegt → kein zweites Einpassen" : "am Ende noch einmal eingepasst");
      assert.match(meldung.value?.text ?? "", /„probe\.step“ importiert – 3 Körper/, "keine Meldung „nicht darstellbar“");
    }
  } finally {
    eingriff = null;
    Object.assign(einpassenZeiten, zeiten);
    los();
  }
});

// Gutachten W0-6: fwkern lehnte einen Körper ab, wenn eine Fläche kein Dreiecksnetz bekam (Louis' USB-Buchsen) –
// er blieb unsichtbar, ohne Meldung. Seit W0 repariert fwkern solche Flächen (ShapeFix) oder lässt sie aus wie WASM
// (Vertrag: „Fläche ohne Dreiecksnetz“); scheitert eine Tessellierung
// trotzdem (Kernfehler, Abbruch), meldet die App es. Hier lässt der Eingriff genau die zweite Tessellierung scheitern.
await test("Ansicht: ein nicht vernetzbarer Körper wird gemeldet („1 von 3 Körpern nicht darstellbar“), die anderen gezeichnet", async () => {
  leeren();
  await handlesNachAufraeumen();
  const v = attrappe();
  const los = ansichtBinden2(v.ansicht);
  const zeiten = { ...einpassenZeiten };
  einpassenZeiten.takt = 10;
  // bindung2 lässt die Ablehnung unbehandelt (void zeichneObjekt) – in Node beendete das den Prozess
  const unbehandelt: unknown[] = [];
  const fang = (e: unknown) => void unbehandelt.push(e);
  process.on("unhandledRejection", fang);
  try {
    let n = 0;
    eingriff = (art) => (art === "tessellieren" && n++ === 1 ? Promise.reject(new Error("Eine Fläche besitzt nach der Vernetzung kein Dreiecksnetz.")) : null);
    const e = await dateiImportieren({ name: "/tmp/probe.step", daten: probe.daten });
    await fertigGezeichnet();
    assert.equal(n, 3, "drei Tessellierungen");
    assert.deepEqual(e.koerper.map((x) => v.gezeichnet.has(x.id)), [true, false, true]);
    assert.equal(meldung.value?.art, "fehler");
    assert.equal(meldung.value?.text, "„probe.step“: 1 von 3 Körpern nicht darstellbar – der Kern konnte sie nicht vernetzen");
    assert.ok(unbehandelt.length <= 1 && unbehandelt.every((x) => /kein Dreiecksnetz/.test(String((x as Error)?.message))), String(unbehandelt));
  } finally {
    eingriff = null;
    Object.assign(einpassenZeiten, zeiten);
    process.off("unhandledRejection", fang);
    los();
  }
});

// 1.1: Großer Import ist zäh → gleich „Hüllkörper zeigen“. Der Quader (aus der gemerkten Hülle) ist vor dem Netz fertig;
// das spät fertige Netz darf ihn nicht ersetzen – und zurück auf normal zeichnet es dann doch.
await test("Ansicht: Hüllquader, bevor die Netze da sind – die späten Netze ersetzen sie nicht; normal danach wieder", async () => {
  leeren();
  await handlesNachAufraeumen();
  const v = attrappe();
  const los = ansichtBinden2(v.ansicht);
  const zeiten = { ...einpassenZeiten };
  einpassenZeiten.takt = 10;
  try {
    eingriff = (art) => (art === "tessellieren" ? schlaf(300) : null);
    const e = await dateiImportieren({ name: "probe.step", daten: probe.daten });
    const ids = e.koerper.map((x) => x.id);
    assert.ok(zeichnet.peek() > 0, "Netze noch in Arbeit");
    const darstellen = (d: "quader" | null) => {
      const z0 = zustand.peek();
      let szene = z0.szene;
      for (const id of ids) {
        const { darstellung: _d, ...o } = szene.objekte.get(id) as Extract<SzObjekt, { art: "koerper" }>;
        szene = mitObjekt(szene, d ? { ...o, darstellung: d } : o);
      }
      uebernehmen(d ? "Hüllquader" : "Normal", { ...z0, szene });
    };
    darstellen("quader");
    await fertigGezeichnet();
    assert.deepEqual(ids.map((id) => v.huellen.get(id)), ["quader", "quader", "quader"]);
    darstellen(null);
    await fertigGezeichnet();
    assert.deepEqual(ids.map((id) => v.huellen.get(id)), [null, null, null]);
  } finally {
    eingriff = null;
    Object.assign(einpassenZeiten, zeiten);
    los();
  }
});

// ── Fern (Oberflächen-Seite von datei.importieren) ──────────────────────────────────────────────────────

await test("Fern: importiert mit Pfad-Namen, liefert Ids/Volumen/Stand; quelle fern", async () => {
  leeren();
  let quelle: string | undefined;
  const aus = aktiv.subscribe((a) => a && (quelle = a.quelle));
  const r = await importFern({ params: { pfad: "/home/nutzer/teile/probe.step" }, daten: probe.daten }, fernKontext());
  aus();
  assert.equal(quelle, "fern");
  assert.equal(r.pfad, "/home/nutzer/teile/probe.step");
  assert.deepEqual(r.koerper.map((x) => x.name), ["probe 1", "probe 2", "probe 3"]);
  naheMeldung(r.koerper.reduce((s, x) => s + x.volumen, 0), V_QUADER + V_ZYLINDER + V_KUGEL);
  assert.equal(r.stand, stand.peek());
  assert.deepEqual(koerper().map((o) => o.id), r.koerper.map((x) => x.id));
});

await test("Fern: veralteter Stand, laufender Nutzerbefehl, kaputte Datei, Abbruch durch den Client", async () => {
  const fehlerCode = (code: string) => (e: unknown) => e instanceof FernFehler && e.kuerzel === code;
  await assert.rejects(importFern({ params: { pfad: "/x/a.step", erwarteterStand: stand.peek() - 1 }, daten: probe.daten }, fernKontext()), fehlerCode("stand_veraltet"));
  await assert.rejects(importFern({ params: { pfad: "/x/a.step" } }, fernKontext()), fehlerCode("params"));
  // Louis zeichnet gerade einen Quader: Fern wartet nicht und bricht ihm nichts ab
  const lauf = starten("koerper.quader");
  await naechsteAnforderung(undefined, 2000);
  await assert.rejects(importFern({ params: { pfad: "/x/a.step" }, daten: probe.daten }, fernKontext()), fehlerCode("belegt"));
  assert.equal(aktiv.value?.id, "koerper.quader", "Nutzerbefehl läuft weiter");
  abbrechen();
  await lauf;
  // Kaputt → befehl_fehler mit Text (und Kern-Code, wo der Kern ablehnte)
  await assert.rejects(importFern({ params: { pfad: "/x/kaputt.step" }, daten: text("kein step") }, fernKontext()), (e: unknown) => fehlerCode("befehl_fehler")(e) && /keine STEP-Datei/.test((e as FernFehler).message));
  await assert.rejects(
    importFern({ params: { pfad: "/x/hohl.step" }, daten: text("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n") }, fernKontext()),
    (e: unknown) => fehlerCode("befehl_fehler")(e) && (e as FernFehler).daten?.kernCode !== undefined,
  );
  // Client bricht ab, während der Kern vermisst → abgebrochen {durch: client}, nichts übernommen
  const handles = await handlesNachAufraeumen();
  const objekte = zustand.value.szene.objekte.size;
  const ac = new AbortController();
  beiAnfrage = (art) => art === "info" && ((beiAnfrage = null), ac.abort("client"));
  await assert.rejects(importFern({ params: { pfad: "/x/probe.step" }, daten: probe.daten }, fernKontext(ac.signal)), (e: unknown) => fehlerCode("abgebrochen")(e) && (e as FernFehler).daten?.durch === "client");
  assert.equal(zustand.value.szene.objekte.size, objekte);
  assert.equal(await handlesNachAufraeumen(), handles);
});

// ── Eingebunden (nach den Integrator-Zeilen): Katalog, Taste, Suche, Skript-Hilfe ─────────────────────────

if (KATALOG_DA) {
  await test("Eingebunden: Strg+I startet datei.importieren, Suche „import“/„step“ findet es, Fern über datei.importieren", async () => {
    const { nachschlagen, STANDARD, konflikte } = await import("../src/befehle/tasten.ts");
    const { suchen } = await import("../src/befehle/register.ts");
    const { SKRIPTE } = await import("../src/befehle/skript.ts");
    assert.ok(befehl("datei.importieren")?.ausfuehren, "Ausführung angemeldet");
    assert.equal(nachschlagen(STANDARD, "Strg+i", false), "datei.importieren");
    assert.equal(nachschlagen(STANDARD, "Strg+i", true), "datei.importieren", "global: auch während eines Befehls");
    assert.deepEqual(konflikte(STANDARD), []);
    assert.equal(suchen("import")[0]?.id, "datei.importieren");
    assert.equal(suchen("step")[0]?.id, "datei.importieren");
    const s = (SKRIPTE as Record<string, { fern?: boolean; stattdessen?: string }>)["datei.importieren"];
    assert.deepEqual([s?.fern, s?.stattdessen], [false, "datei.importieren"]);
  });
}

// ── Louis' echte Datei (nur lesen) ───────────────────────────────────────────────────────────────────────

// PrusaSlicer 2.9 `--info` (eigener STEP-Leser, Volumen aus dem Netz) am 19.10.2026: volume = 65013.746094,
// number_of_parts = 56. Netz gegen exakte B-Rep: Toleranz 0,1 %.
const GROSSE_STEP_V_PRUSA = 65013.746094;
if (GROSSE_STEP && existsSync(GROSSE_STEP)) {
  await test("Große STEP-Baugruppe (Pi-5-Gehäuse, Fusion, 4,8 MB): Körper = Solids aus dem Text, Volumen ≈ PrusaSlicer", async () => {
    leeren();
    const daten = new Uint8Array(readFileSync(GROSSE_STEP));
    const soll = stepSolidsZaehlen(new TextDecoder().decode(daten));
    assert.deepEqual(soll, { solids: 56, breps: 50 }, "50 Solid-Entitäten, mehrfach eingesetzte Teile → 56");
    const heap = (vorher: number | null) => (vorher === null ? "" : `, WASM-Heap ${vorher.toFixed(0)} → ${heapMB()!.toFixed(0)} MB`);
    const h0 = heapMB();
    const t0 = performance.now();
    const e = await dateiImportieren({ name: GROSSE_STEP, daten });
    console.log(`    ${e.koerper.length} Körper in ${((performance.now() - t0) / 1000).toFixed(1)} s, Warnungen: ${e.warnungen.join("; ") || "–"}${heap(h0)}`);
    assert.equal(e.koerper.length, soll.solids);
    // 1.1: eine Baugruppe – Namen aus ihren Produkten (die erste Platine 28-mal, das Gehäuse am Ende), alle 56 Instanzen
    // zugeordnet (Ecken bis zur Unsicherheit 0,01 mm der Datei neben ihren Kurven), als Bezug ohne „Im Export“
    assert.equal(e.koerper[0].name, "PCB_for REF 060923 1");
    assert.equal(e.koerper.at(-1)!.name, "Spacer 4");
    assert.ok(!e.warnungen.some((w) => /ohne Platz/.test(w)), e.warnungen.join("; "));
    const ks = koerper();
    assert.ok(ks.every((o) => o.druckbar === false), "Bezug: Im Export aus");
    for (const o of ks) assert.ok((await info(o.handle)).gueltig, `${o.name} ungültig`);
    naheMeldung(e.koerper.reduce((s, x) => s + x.volumen, 0), GROSSE_STEP_V_PRUSA, 1e-3);
    assert.ok(e.koerper.every((x) => x.volumen > 0));
    naheMeldung((await huelle(ks)).min[2], 0);
    // Die zwei „USB for REF“ (je 608 Flächen, zwei davon vernetzt BRepMesh nicht): jede Qualität klappt, fwkern
    // repariert beide Flächen, WASM lässt sie aus
    const usb = ks.filter((x) => /^USB for REF \d$/.test(x.name));
    assert.equal(usb.length, 2);
    for (const o of usb) {
      const fl = (await info(o.handle)).flaechen.length;
      assert.equal(fl, 608, `${o.name}: nicht die USB-Buchse`);
      for (const qualitaet of ["vorschau", "anzeige", "export"] as const) {
        const netz = await k().anfrage("tessellieren", { handle: o.handle, qualitaet });
        assert.ok(netz.flaechen.length >= (kernArt === "nativ" ? fl : fl - 2), `${o.name} ${qualitaet}: ${netz.flaechen.length} von ${fl} Flächen`);
      }
    }
    // Würfel in die volle Szene (Gutachten W0-6, früher ~2 s und +36 MB WASM-Heap): nur seine eigene Info
    anfragen.clear();
    const h1 = heapMB();
    const t1 = performance.now();
    await dateiImportieren({ name: "würfel.stp", daten: wuerfel.daten });
    console.log(`    Würfel in die Szene mit 56 Körpern: ${(performance.now() - t1).toFixed(0)} ms, ${anfragen.get("info")} info-Anfrage${heap(h1)}`);
    assert.equal(anfragen.get("info"), 1);
    // Rundreise: die importierten Körper (mit Platzierung) als STEP schreiben und wieder lesen → dieselben Volumen.
    // Je Körper rel. 1e-4: OCCT integriert Volumen von B-Spline-Flächen numerisch, und verschoben (Platzierung
    // eingebacken) rechnet es leicht anders – gemessen bis 5,6e-5 an kleinen Fusion-Teilen. Die Summe bleibt enger.
    const { daten: zurueck } = await k().anfrage("exportieren", { format: "step", handles: ks.map((o) => o.handle), matrizen: ks.map((o) => o.platzierung) });
    assert.equal(stepSolidsZaehlen(new TextDecoder().decode(zurueck)).solids, 56);
    const h2 = heapMB();
    const e2 = await dateiImportieren({ name: "rundreise.step", daten: zurueck });
    console.log(`    Rundreise (56 Körper in eine Szene mit 57)${heap(h2)}`);
    assert.equal(e2.koerper.length, 56);
    for (const [i, x] of e.koerper.entries()) naheMeldung(e2.koerper[i].volumen, x.volumen, 1e-4); // Reihenfolge bleibt
    naheMeldung(e2.koerper.reduce((s, x) => s + x.volumen, 0), e.koerper.reduce((s, x) => s + x.volumen, 0), 1e-5);
  });
} else console.log("  (übersprungen: FORMWERK_GROSSE_STEP nicht gesetzt)");

console.log(`\n${n} Import-Tests grün (${kernArt})`);
process.exit(0);
