// Die Teile der Referenzteile-Prüfung (scripts/oracle/), die ohne Kern laufen: Formeln, Lesen und Prüfen der Fälle,
// Vergleich mit Toleranzen, Status, Netzmaße und Formabgleich, Formbaum (manifold-3d) samt Fehlerschranke und teil.scad,
// Bericht – und dass alle Fälle in tests/oracle/ gültig sind (teil.scad passt zur Form). Dazu der Läufer selbst (WASM)
// gegen Abstürze, Hänger und absichtlich falsche Sollwerte, auch in Kopien echter Fälle. Sollwerte analytisch.
//   node scripts/oracle-test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Messung } from "./oracle/arbeiter.ts";
import { formel, FormelFehler, werteAuswerten } from "./oracle/ausdruck.ts";
import { berichtPfad, berichtText, fallRot, type Lauf } from "./oracle/bericht.ts";
import { type Erwartet, erwartetLesen, FallFehler, faelleLesen, rezeptLesen } from "./oracle/fall.ts";
import { formNetz, groessterRadius, pfeilhoehe, SCAD_FN, scadText, segmenteFuer } from "./oracle/form.ts";
import { formabgleich, netzMasse } from "./oracle/netzmass.ts";
import { type Abweichung, formFormelnPruefen, kernListe, kernePruefen, messungPruefen, roundtripPruefen, scadPruefen, statusVon, vieleckFehlbetrag } from "./oracle/vergleich.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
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
const nahe = (a: number, b: number, tol = 1e-9, was = "") => assert.ok(Math.abs(a - b) <= tol, `${was} ${a} ≠ ${b} ± ${tol}`);
const FORMWERK = fileURLToPath(new URL("..", import.meta.url));
const FAELLE = join(FORMWERK, "tests", "oracle");
const fallRoh = (name: string) => JSON.parse(readFileSync(join(FAELLE, name, "erwartet.json"), "utf8")) as Record<string, any>;

// Ein Quader 40 × 30 × 20 als Sollwert (Fall 01) und eine passende Messung
const QUADER = { quelle: "analytisch", methode: "Quader a × b × c: V = abc", werte: { a: 40, b: 30, c: 20 }, koerper: 1, volumen: "a*b*c", flaeche: "2*(a*b + b*c + c*a)", schwerpunkt: ["a/2", "b/2", "c/2"], huelle: { min: [0, 0, 0], max: ["a", "b", "c"] }, flaechen: 6 };
const soll = (roh: Record<string, unknown> = {}): Erwartet => erwartetLesen({ ...QUADER, ...roh }, "test").erwartet;
const messung = (m: Partial<Messung> = {}): Messung => ({ objekte: 1, koerper: 1, volumen: 24000, flaeche: 5200, schwerpunkt: [20, 15, 10], huelle: { min: [0, 0, 0], max: [40, 30, 20] }, flaechen: 6, gueltig: true, netz: false, ...m });

// Würfel [0, 1]³ als Dreiecksnetz (12 Dreiecke, außen gewunden)
function wuerfel(k = 1, um: [number, number, number] = [0, 0, 0]) {
  const p: number[] = [];
  for (let i = 0; i < 8; i++) p.push(((i & 1) ? k : 0) + um[0], ((i & 2) ? k : 0) + um[1], ((i & 4) ? k : 0) + um[2]);
  const f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const ix: number[] = [];
  for (const [a, b, c, d] of f) ix.push(a!, b!, c!, a!, c!, d!);
  return { positionen: new Float32Array(p), indizes: new Uint32Array(ix) };
}

// ══ Formeln ══════════════════════════════════════════════════════════════════════════════════════════════

await test("Formeln: Vorrang, rechtsbindendes ^, Vorzeichen, Funktionen in Grad, Konstanten, typografische Zeichen", () => {
  nahe(formel("2 + 3*4"), 14);
  nahe(formel("(2 + 3)*4"), 20);
  nahe(formel("2^3^2"), 512);
  nahe(formel("-2^2"), -4);
  nahe(formel("2^-1"), 0.5);
  nahe(formel("4/3*pi*r^3", { r: 2 }), (4 / 3) * Math.PI * 8);
  nahe(formel("sin(30) + cos(60) + tan(45)"), 2, 1e-12);
  nahe(formel("atan2(1, 1)"), 45, 1e-12);
  nahe(formel("asin(0.5)"), 30, 1e-12);
  nahe(formel("sqrt(2)*cbrt(27)"), 3 * Math.SQRT2, 1e-12);
  nahe(formel("min(3, 1, 2) + max(1, 5) + abs(-2)"), 8);
  nahe(formel("rad(180)"), Math.PI, 1e-15);
  nahe(formel("1.5e2 + .5"), 150.5);
  nahe(formel("6 × 2 − 1 · 2"), 10);
  nahe(formel("e"), Math.E);
});

await test("Formeln: unbekannter Name, unbekannte Funktion, falsche Argumentzahl, Division durch 0, Syntax, nicht endlich → FormelFehler", () => {
  assert.throws(() => formel("a + 1"), /unbekannter Name „a“/);
  assert.throws(() => formel("foo(1)"), /unbekannte Funktion „foo“/);
  assert.throws(() => formel("sin(1, 2)"), /nimmt 1–1 Argumente/);
  assert.throws(() => formel("1/0"), /Division durch 0/);
  assert.throws(() => formel("(1 + 2"), /„\)“ fehlt/);
  assert.throws(() => formel("1 +"), /endet zu früh/);
  assert.throws(() => formel("2 3"), /unerwartet „3“/);
  assert.throws(() => formel("sqrt(-1)"), FormelFehler);
});

await test("werte: der Reihe nach, spätere nutzen frühere; reservierte und ungültige Namen werden abgelehnt", () => {
  assert.deepEqual(werteAuswerten({ a: 2, b: "a*3", c: "a + b" }), { a: 2, b: 6, c: 8 });
  assert.throws(() => werteAuswerten({ b: "a*3", a: 2 }), /unbekannter Name „a“/);
  assert.throws(() => werteAuswerten({ pi: 3 }), /ungültiger Name „pi“/);
  assert.throws(() => werteAuswerten({ sin: 3 }), /ungültiger Name/);
  assert.throws(() => werteAuswerten({ "1a": 3 }), /ungültiger Name/);
});

// ══ Fälle lesen ══════════════════════════════════════════════════════════════════════════════════════════

await test("erwartet.json: Formeln ausgerechnet; Standard-Toleranzen rel 1e-6 und abs 0,01 mm; vergleich ohne flaechen, wenn sie fehlen", () => {
  const e = soll();
  assert.equal(e.volumen, 24000);
  assert.equal(e.flaeche, 5200);
  assert.deepEqual(e.schwerpunkt, [20, 15, 10]);
  assert.deepEqual(e.huelle?.max, [40, 30, 20]);
  assert.equal(e.toleranz.rel, 1e-6);
  assert.equal(e.toleranz.abs, 0.01);
  assert.deepEqual(e.vergleich, ["koerper", "volumen", "flaeche", "schwerpunkt", "huelle", "flaechen"]);
  assert.deepEqual(e.roundtrip, ["step", "brep", "stl", "3mf"]);
  const ohne = erwartetLesen({ ...QUADER, flaechen: undefined }, "test").erwartet;
  assert.ok(!ohne.vergleich.includes("flaechen"));
  assert.deepEqual(soll({ toleranz: { rel: "2e-4", abs: 0.01 } }).toleranz, { rel: 2e-4, abs: 0.01, kerne: 1e-6 });
  assert.equal(soll({ toleranz: { kerne: 2e-3 } }).toleranz.kerne, 2e-3);
});

await test("erwartet.json: bekannt mit befund und betrifft (beide Kerne oder je Kern), kerne mit Begründung, roundtrip-Liste, Form mit Formeln", () => {
  const b = { befund: "Kern rundet die Ecke anders", betrifft: ["volumen", "flaeche", "volumen"] };
  assert.deepEqual(soll({ bekannt: b }).bekannt, { wasm: { befund: b.befund, betrifft: ["volumen", "flaeche"] }, nativ: { befund: b.befund, betrifft: ["volumen", "flaeche"] } });
  assert.deepEqual(soll({ bekannt: { nativ: { befund: "nur nativ, Plan: C++", betrifft: ["form"] } } }).bekannt, { nativ: { befund: "nur nativ, Plan: C++", betrifft: ["form"] } });
  assert.deepEqual(soll({ kerne: { wasm: { vergleich: ["volumen"], notiz: "Eckflicken anders gebaut" } } }).kerne.wasm, { vergleich: ["volumen"], notiz: "Eckflicken anders gebaut" });
  assert.deepEqual(soll({ kerne: { wasm: { fehler: "Desktop-Kern", notiz: "nur fwkern versetzt Kugeln" } } }).kerne.wasm, { fehler: "Desktop-Kern", notiz: "nur fwkern versetzt Kugeln" });
  assert.throws(() => soll({ kerne: { wasm: { fehler: "Desktop-Kern", vergleich: ["volumen"], notiz: "beides geht nicht" } } }), /fehler oder vergleich, nicht beides/);
  assert.throws(() => soll({ kerne: { wasm: { fehlr: "x", notiz: "Tippfehler im Feld" } } }), /unbekanntes Feld „fehlr“/);
  assert.deepEqual(soll({ roundtrip: [] }).roundtrip, []);
  assert.deepEqual(soll({ form: { quader: ["a", "b", "c"], um: [0, 0, "-c/2"] } }).form, { quader: [40, 30, 20], um: [0, 0, -10] });
});

await test("erwartet.json: unbekannte Felder, fehlende Quelle/Methode, falsche Körperzahl, verkehrte Hülle, vergleich mit flaechen ohne Sollwert, kerne ohne Begründung → FallFehler", () => {
  const fehler = (roh: Record<string, unknown>, muster: RegExp) => assert.throws(() => erwartetLesen({ ...QUADER, ...roh }, "x"), (e: unknown) => e instanceof FallFehler && muster.test((e as Error).message));
  fehler({ volumn: 1 }, /unbekanntes Feld „volumn“/);
  fehler({ quelle: "" }, /quelle fehlt/);
  fehler({ methode: "kurz" }, /methode fehlt/);
  fehler({ koerper: 1.5 }, /koerper: ganze Zahl/);
  fehler({ huelle: { min: [0, 0, 0], max: [-1, 30, 20] } }, /max\[0\] < min\[0\]/);
  fehler({ flaechen: undefined, vergleich: ["flaechen"] }, /flaechen fehlt/);
  fehler({ vergleich: ["gewicht"] }, /vergleich: Liste aus/);
  fehler({ kerne: { wasm: { vergleich: ["volumen"] } } }, /notiz \(Begründung\) fehlt/);
  fehler({ kerne: { gpu: { notiz: "unbekannter Kern hier" } } }, /unbekannter Kern „gpu“/);
  fehler({ volumen: "a*b*d" }, /volumen: „a\*b\*d“: unbekannter Name „d“/);
  fehler({ toleranz: { rel: 0.5 } }, /toleranz: rel in/);
  fehler({ roundtrip: ["obj"] }, /roundtrip: Liste aus/);
  // Schwerpunkt und Hülle: Pflicht, wenn verglichen – ein Sollwert ohne Vergleich wäre ein Platzhalter
  fehler({ schwerpunkt: undefined }, /schwerpunkt fehlt – oder in vergleich weglassen/);
  fehler({ huelle: undefined, schwerpunkt: undefined, flaechen: undefined, vergleich: ["volumen", "huelle"] }, /vergleich nennt huelle, aber huelle fehlt/);
  fehler({ vergleich: ["koerper", "volumen", "flaeche", "flaechen"] }, /schwerpunkt steht da, wird aber nicht verglichen/);
  fehler({ vergleich: ["koerper", "volumen", "flaeche"], schwerpunkt: undefined, huelle: undefined }, /flaechen steht da, wird aber nicht verglichen/);
  fehler({ vergleich: ["volumen"], schwerpunkt: undefined, huelle: undefined, flaechen: undefined, kerne: { wasm: { vergleich: ["volumen", "schwerpunkt"], notiz: "mehr als der Fall vergleicht" } } }, /kerne\.wasm\.vergleich: nur Größen aus vergleich/);
  // bekannt: nur mit Befund und betrifft – ein bloßer Text erklärte sonst jede Abweichung
  fehler({ bekannt: "Befund X ohne betrifft" }, /bekannt: \{befund, betrifft: \[\.\.\.\]\}/);
  fehler({ bekannt: { befund: "Kern rundet anders", betrifft: [] } }, /bekannt\.betrifft: Liste aus koerper, volumen/);
  fehler({ bekannt: { befund: "Kern rundet anders", betrifft: ["absturz"] } }, /bekannt\.betrifft: Liste aus/);
  fehler({ bekannt: { wasm: { befund: "kurz", betrifft: ["volumen"] } } }, /bekannt\.wasm\.befund: der Befund in Worten/);
  const ohne = erwartetLesen({ ...QUADER, schwerpunkt: undefined, huelle: undefined, vergleich: ["koerper", "volumen", "flaeche", "flaechen"] }, "x").erwartet;
  assert.ok(!("schwerpunkt" in ohne) && !("huelle" in ohne), "ohne Vergleich kein Sollwert");
});

await test("rezept.json: Stapel oder Rezept (mit ergebnis), eingabe nur im Stapel, danach nur nach einem Rezept, unbekannte Felder abgelehnt", () => {
  const s = { schritte: [{ befehl: "koerper.quader", parameter: { ecke: [0, 0, 0], groesse: [1, 1, 1] } }] };
  assert.equal(rezeptLesen(s, "x").schritte.length, 1);
  assert.deepEqual(rezeptLesen({ ...s, name: "R", parameter: { a: 1 }, ergebnis: ["$t"] }, "x").ergebnis, ["$t"]);
  assert.throws(() => rezeptLesen({ schritte: [] }, "x"), /schritte: Liste/);
  assert.throws(() => rezeptLesen({ ...s, parameter: { a: 1 } }, "x"), /nur für ein Rezept/);
  assert.throws(() => rezeptLesen({ ...s, ergebnis: ["teil"] }, "x"), /ergebnis: Liste von Aliasen/);
  assert.throws(() => rezeptLesen({ ...s, ergebnis: ["$t"], eingabe: { form: { quader: [1, 1, 1] } } }, "x"), /eingabe gilt nur für Stapel/);
  assert.throws(() => rezeptLesen({ ...s, schritt: [] }, "x"), /unbekanntes Feld „schritt“/);
  assert.equal(rezeptLesen({ ...s, ergebnis: ["$t"], danach: [{ setzen: { id: "R", parameter: { a: 2 } } }] }, "x").danach?.length, 1);
  assert.throws(() => rezeptLesen({ ...s, danach: [{ setzen: {} }] }, "x"), /danach: Stapel-Schritte nach einem Rezept/);
  assert.throws(() => rezeptLesen({ ...s, ergebnis: ["$t"], danach: [] }, "x"), /danach: Stapel-Schritte/);
});

// ══ Vergleich ════════════════════════════════════════════════════════════════════════════════════════════

await test("Vergleich: genau → keine Abweichung; Volumen 2e-6 daneben, Schwerpunkt oder Hülle um mehr als 0,01 mm, Körper, Flächen, ungültig → je eine Abweichung mit ihrer Art", () => {
  const e = soll();
  assert.deepEqual(messungPruefen(messung(), e, e.vergleich), []);
  assert.deepEqual(messungPruefen(messung({ volumen: 24000 * (1 + 9e-7), schwerpunkt: [20, 15, 10.009] }), e, e.vergleich), [], "innerhalb rel 1e-6 und 0,01 mm");
  const was = (m: Partial<Messung>, liste = e.vergleich) => messungPruefen(messung(m), e, liste).map((a) => a.was);
  assert.deepEqual(was({ volumen: 24000 * (1 + 2e-6) }), ["Volumen mm³"]);
  assert.deepEqual(was({ flaeche: 5200 * (1 - 2e-6) }), ["Fläche mm²"]);
  assert.deepEqual(was({ schwerpunkt: [20, 15, 10 + 0.011] }), ["Schwerpunkt"]);
  assert.deepEqual(was({ huelle: { min: [0, 0, 0], max: [40, 30.011, 20] } }), ["Hülle max"]);
  assert.deepEqual(messungPruefen(messung({ volumen: 1, gueltig: false, huelle: { min: [1, 0, 0], max: [40, 30, 20] } }), e, e.vergleich).map((a) => a.art), ["gueltig", "volumen", "huelle"]);
  assert.match(messungPruefen(messung({ volumen: 24000.05 }), e, e.vergleich)[0]!.ist, /^24000,05$/, "genug Stellen für rel 1e-6");
  assert.deepEqual(was({ koerper: 2 }), ["Körper"]);
  assert.deepEqual(was({ flaechen: 7 }), ["Flächen"]);
  assert.deepEqual(was({ flaechen: null, netz: true }), ["Flächen"]);
  assert.deepEqual(was({ gueltig: false }), ["gültig"]);
  assert.deepEqual(was({ schwerpunkt: null }), ["Schwerpunkt"]);
  // die Vergleichsliste schränkt ein – ungültig zählt immer
  assert.deepEqual(was({ schwerpunkt: [0, 0, 0], flaechen: 9 }, ["volumen"]), []);
  assert.deepEqual(was({ gueltig: false }, ["volumen"]), ["gültig"]);
});

await test("Roundtrip: B-Rep-Formate genau (rel 1e-6), STL mit Sehnen-Toleranz; Körper, Flächen, Ladefehler", () => {
  const e = soll();
  const vorher = messung();
  const rt = (format: "step" | "stl" | "3mf", m: Partial<Messung>, ok = true) => roundtripPruefen({ format, ok, mass: messung(m), ms: 1 }, vorher, e, 0.01).map((a) => a.was);
  assert.deepEqual(rt("step", {}), []);
  assert.deepEqual(rt("step", { volumen: 24000 * (1 + 2e-6) }), ["STEP Volumen"]);
  assert.deepEqual(rt("3mf", { flaechen: 7 }), ["3MF-Projekt Flächen"]);
  // STL: 3 × Sehne × Fläche / Volumen = 3 · 0,01 · 5200 / 24000 = 6,5e-3 > rel 1e-3
  assert.deepEqual(rt("stl", { volumen: 24000 * (1 - 6e-3), flaechen: null, netz: true }), []);
  assert.deepEqual(rt("stl", { volumen: 24000 * (1 - 7e-3), flaechen: null, netz: true }), ["STL Volumen"]);
  assert.deepEqual(rt("stl", { koerper: 2, flaechen: null }), ["STL Körper"]);
  assert.deepEqual(roundtripPruefen({ format: "brep", ok: false, fehler: "Import: kaputt", ms: 1 }, vorher, e, 0.01).map((a) => a.ist), ["Import: kaputt"]);
});

await test("Kerne untereinander: über alle gemessenen Größen, auch ohne Sollwert; nur Kern-Einschränkungen und bekannte Befunde nehmen aus", () => {
  const e = soll();
  const tol = { kerne: 1e-6, abs: 0.01 };
  const alle = kernListe(e);
  assert.deepEqual(alle, ["koerper", "volumen", "flaeche", "schwerpunkt", "huelle", "flaechen"]);
  assert.deepEqual(kernePruefen(messung(), messung(), alle, tol), []);
  assert.deepEqual(kernePruefen(messung({ volumen: 24000 * (1 + 5e-7), schwerpunkt: [20, 15, 10.005] }), messung(), alle, tol), []);
  const was = (w: Partial<Messung>, liste = alle, n: Partial<Messung> = {}) => kernePruefen(messung(w), messung(n), liste, tol).map((a) => a.was);
  assert.deepEqual(was({ volumen: 24000 * (1 + 2e-6) }), ["Volumen mm³ (± 0,0001 %)"]);
  assert.deepEqual(was({ koerper: 2, flaechen: 7 }), ["Körper", "Flächen"]);
  assert.deepEqual(was({ schwerpunkt: [20, 15.02, 10] }), ["Schwerpunkt (± 0,01)"]);
  assert.deepEqual(was({ huelle: { min: [0, 0, 0], max: [40, 30, 20.001] } }), ["Hülle max (± 0,0001)"]);
  assert.deepEqual(was({ flaechen: null }), ["Flächen"], "ein Kern liefert einen Netzkörper, der andere nicht");
  assert.deepEqual(was({ flaechen: null }, alle, { flaechen: null }), [], "beide Netzkörper");
  // Fall ohne Sollwert für die Flächenzahl (wie 05, 19, 31): die Kerne vergleichen sie trotzdem
  const ohneFlaechen = erwartetLesen({ ...QUADER, flaechen: undefined }, "x").erwartet;
  assert.ok(!ohneFlaechen.vergleich.includes("flaechen") && kernListe(ohneFlaechen).includes("flaechen"));
  // Kern-Einschränkung (beide müssen die Größe vergleichen) und bekannter Befund nehmen aus
  assert.deepEqual(kernListe(soll({ kerne: { wasm: { vergleich: ["koerper", "volumen"], notiz: "Eckflicken anders gebaut" } } })), ["koerper", "volumen"]);
  assert.deepEqual(kernListe(e, [undefined, { befund: "nativ rundet anders", betrifft: ["flaeche", "form"] }]), ["koerper", "volumen", "schwerpunkt", "huelle", "flaechen"]);
});

await test("Status: rot ohne bekannt; bekannt nur für das, was der Befund betrifft – andere Größen, ein Fehler ohne „fehler“ und jeder Absturz bleiben rot", () => {
  const v: Abweichung[] = [{ was: "Volumen", ist: "1", soll: "2", art: "volumen" }];
  const sp: Abweichung[] = [{ was: "Schwerpunkt", ist: "(0; 0; 0)", soll: "(1; 1; 1)", art: "schwerpunkt" }];
  const b = (...betrifft: ("volumen" | "fehler" | "form")[]) => ({ befund: "Testbefund mit Plan", betrifft });
  assert.deepEqual(statusVon(undefined, [], undefined), { status: "ok" });
  assert.deepEqual(statusVon(undefined, v, undefined), { status: "abweichung" });
  assert.deepEqual(statusVon("Abspielen: kaputt", [], undefined), { status: "fehler" });
  assert.deepEqual(statusVon(undefined, v, b("volumen")), { status: "bekannt" });
  assert.deepEqual(statusVon(undefined, [...v, ...sp], b("volumen")), { status: "abweichung" }, "eine andere Größe weicht ab");
  assert.deepEqual(statusVon("Abspielen: kaputt", [], b("volumen")), { status: "fehler" }, "Fehler, den der Befund nicht nennt");
  assert.deepEqual(statusVon("Abspielen: kaputt", [], b("fehler")), { status: "bekannt" });
  assert.deepEqual(statusVon("Arbeiter abgestürzt (Code 70) bei diesem Fall", [], b("fehler", "volumen", "form"), true), { status: "fehler" }, "Absturz erklärt kein Befund");
  assert.deepEqual(statusVon(undefined, [], b("volumen")), { status: "ok", bekanntBestanden: true });
});

await test("OpenSCAD-Toleranz: mit Form die Schranke der Vielecke für $fn + 1e-5 (STL mit 6 Stellen), ohne Form 3 × n-Eck-Fehlbetrag; Hülle mit doppelter Pfeilhöhe", () => {
  nahe(vieleckFehlbetrag(4), 1 - Math.sin(Math.PI / 2) / (Math.PI / 2), 1e-15);
  const th = (2 * Math.PI) / 96;
  nahe(vieleckFehlbetrag(96), th ** 2 / 6 - th ** 4 / 120, 1e-10); // Reihe: θ²/6 − θ⁴/120 + …
  const e = soll();
  const h = { min: [0, 0, 0] as [number, number, number], max: [40, 30, 20] as [number, number, number] };
  // ohne Form (teil.scad von Hand): aus $fn
  const t = scadPruefen({ volumen: 24000, huelle: h }, e, 96, 0.05);
  assert.deepEqual(t.abweichungen, []);
  nahe(t.toleranzRel, 3 * vieleckFehlbetrag(96) + 1e-4, 1e-15);
  assert.equal(scadPruefen({ volumen: 24000 * (1 - 3e-3), huelle: h }, e, 96, 0).abweichungen.length, 1);
  assert.equal(scadPruefen({ volumen: 24000, huelle: { min: [0, 0, 0], max: [40, 30, 20.2] } }, e, 96, 0.05).abweichungen.length, 1);
  // mit Form: Schranke in mm³ (nur Ebenen: 0 – CGAL rechnet genau, es bleiben die 6 Stellen im STL: 1e-5)
  assert.equal(scadPruefen({ volumen: 24000 * (1 + 2e-5), huelle: h }, e, 96, 0, 0).abweichungen.length, 1);
  assert.equal(scadPruefen({ volumen: 24000 * (1 + 5e-6), huelle: h }, e, 96, 0, 0).abweichungen.length, 0);
  const s = scadPruefen({ volumen: 24000 - 2, huelle: h }, e, 96, 0, 2);
  assert.deepEqual(s.abweichungen, []);
  nahe(s.toleranzRel, 2 / 24000 + 1e-5, 1e-15);
  assert.deepEqual(scadPruefen({ volumen: 24000 - 2.5, huelle: h }, e, 96, 0, 2).abweichungen.map((a) => a.art), ["openscad"]);
  // ohne Sollhülle (nicht verglichen) keine Hüllenprüfung
  const ohne = erwartetLesen({ ...QUADER, huelle: undefined, vergleich: ["koerper", "volumen", "flaeche", "schwerpunkt", "flaechen"] }, "x").erwartet;
  assert.deepEqual(scadPruefen({ volumen: 24000, huelle: { min: [5, 5, 5], max: [6, 6, 6] } }, ohne, 96, 0, 0).abweichungen, []);
});

// ══ Netze, Formabgleich, Formbaum ════════════════════════════════════════════════════════════════════════

await test("Netzmaße: Würfel k = 2 ab (1, 2, 3) → V = 8, A = 24, Schwerpunkt (2, 3, 4), Hülle", () => {
  const m = netzMasse(wuerfel(2, [1, 2, 3]));
  nahe(m.volumen, 8, 1e-9);
  nahe(m.flaeche, 24, 1e-9);
  m.schwerpunkt.forEach((v, i) => nahe(v, [2, 3, 4][i]!, 1e-9));
  assert.deepEqual(m.huelle, { min: [1, 2, 3], max: [3, 4, 5] });
  assert.equal(m.dreiecke, 12);
});

await test("Formabgleich: gleiches Netz → 0; um 0,1 verschoben → 0,1 in beide Richtungen (Würfelflächen ⟂ X)", () => {
  const a = wuerfel(10);
  const gleich = formabgleich(a, wuerfel(10), 2000);
  assert.ok(gleich.max < 1e-6, `${gleich.max}`);
  const b = formabgleich(a, wuerfel(10, [0.1, 0, 0]), 2000);
  nahe(b.max, 0.1, 1e-5);
  nahe(b.hin.max, 0.1, 1e-5);
  nahe(b.zurueck.max, 0.1, 1e-5);
  assert.ok(b.mittel > 0 && b.mittel < 0.1);
});

await test("Formbaum: Quader genau; Zylinder mit n Segmenten = n-Eck-Prisma (n/2·r²·sin(2π/n)·h); abziehen, um; Pfeilhöhe und Segmente aus der Sehne", async () => {
  const q = await formNetz({ quader: [40, 30, 20], um: [1, 2, 3] });
  nahe(q.volumen, 24000, 1e-6);
  nahe(q.flaeche, 5200, 1e-6);
  const m = netzMasse(q);
  m.schwerpunkt.forEach((v, i) => nahe(v, [21, 17, 13][i]!, 1e-4));
  const z = await formNetz({ zylinder: { r: 10, h: 5 } }, { segmente: 64 });
  nahe(z.volumen, (64 / 2) * 100 * Math.sin((2 * Math.PI) / 64) * 5, 1e-6);
  nahe(z.pfeilhoehe, pfeilhoehe(10, 64), 1e-12);
  const d = await formNetz({ abziehen: [{ quader: [20, 20, 10] }, { quader: [10, 10, 20], um: [5, 5, -5] }] });
  nahe(d.volumen, 4000 - 1000, 1e-6);
  assert.equal(segmenteFuer(10, 0.002), Math.ceil(Math.PI / Math.acos(1 - 0.0002)));
  assert.ok(pfeilhoehe(10, segmenteFuer(10, 0.002)) <= 0.002);
  assert.equal(groessterRadius({ vereinen: [{ zylinder: { r: 3, h: 1 } }, { kugel: 7 }, { torus: { R: 4, r: 1 } }] }), 7);
  await assert.rejects(formNetz({ wuerfel: 3 } as never), /genau eine Art/);
  await assert.rejects(formNetz({ quader: [1, 2] }), /\[x, y, z\] erwartet/);
});

await test("Formbaum: Schranke des Volumenfehlers = Spalt × gekrümmte Fläche je Grundkörper (Kopien einzeln, Hülle über ihre Fläche) – für das Netz und für $fn; das echte Netz liegt darunter", async () => {
  const q = await formNetz({ quader: [40, 30, 20] });
  assert.equal(q.schranke, 0);
  assert.equal(q.schrankeScad, 0);
  const z = await formNetz({ zylinder: { r: 10, h: 5 } }, { segmente: 64 });
  nahe(z.schranke, pfeilhoehe(10, 64) * 2 * Math.PI * 10 * 5, 1e-12);
  nahe(z.schrankeScad, pfeilhoehe(10, SCAD_FN) * 2 * Math.PI * 10 * 5, 1e-12);
  assert.ok(Math.PI * 100 * 5 - z.volumen <= z.schranke, "n-Eck-Prisma unter der Schranke");
  const k = await formNetz({ kugel: 5 }, { segmente: 64 });
  nahe(k.schranke, 3 * pfeilhoehe(5, 64) * 4 * Math.PI * 25, 1e-12);
  nahe(k.schrankeScad, 2 * pfeilhoehe(5, SCAD_FN) * 4 * Math.PI * 25, 1e-12);
  assert.ok((4 / 3) * Math.PI * 125 - k.volumen <= k.schranke);
  const t = await formNetz({ torus: { R: 12, r: 3 } }, { segmente: 48 });
  nahe(t.schranke, 1.05 * (pfeilhoehe(3, 48) + pfeilhoehe(15, 48)) * 4 * Math.PI ** 2 * 36, 1e-9);
  assert.ok(2 * Math.PI ** 2 * 12 * 9 - t.volumen <= t.schranke);
  // Kegelstumpf: Mantel π(r + r2)·Mantellinie; Kopien zählen einzeln, Abziehen addiert
  const kegel = await formNetz({ zylinder: { r: 6, r2: 3, h: 4 } }, { segmente: 40 });
  nahe(kegel.schranke, pfeilhoehe(6, 40) * Math.PI * 9 * 5, 1e-12);
  const m = await formNetz({ abziehen: [{ quader: [100, 100, 5] }, { kreismuster: { n: 6, teil: { zylinder: { r: 4, h: 7 }, um: [30, 0, -1] } } }] }, { segmente: 32 });
  nahe(m.schranke, 6 * pfeilhoehe(4, 32) * 2 * Math.PI * 4 * 7, 1e-9);
  // Hülle: 2 × größter Spalt der Teile × Fläche der Hülle
  const h = await formNetz({ huelle: [{ kugel: 2, um: [2, 2, 2] }, { kugel: 2, um: [10, 2, 2] }] }, { segmente: 32 });
  nahe(h.schranke, 2 * 3 * pfeilhoehe(2, 32) * h.flaeche, 1e-9);
  const genau = Math.PI * 4 * 8 + (4 / 3) * Math.PI * 8; // Kapsel: Zylinder r 2 × 8 plus Kugel r 2
  assert.ok(Math.abs(genau - h.volumen) <= h.schranke);
});

await test("Form gegen Formeln: echte Fälle (58 Opferschicht, 65 Kernloch) innerhalb der Schranke; Gegenproben – Form ohne Opferschicht (3,5 mm³) und Kernloch r 1,9 statt 1,25 – fallen auf", async () => {
  const pruefe = async (name: string, aendern: (e: Record<string, any>) => void = () => {}) => {
    const roh = fallRoh(name);
    aendern(roh);
    const e = erwartetLesen(roh, name).erwartet;
    return formFormelnPruefen(await formNetz(e.form!, { sehne: 0.002 }), e);
  };
  for (const n of ["58-bohrung-von-unten-opferschicht", "65-bohrung-gewinde-kernloch-m3"]) assert.ok((await pruefe(n)).ok, n);
  // Form ohne Opferschicht: der Schaft beginnt direkt an der Kopftasche – π rs² s = π · 2,35² · 0,2 ≈ 3,47 mm³ mehr Loch
  const o = await pruefe("58-bohrung-von-unten-opferschicht", (e) => (e.form.abziehen[2] = { zylinder: { r: "rs", h: "c - t + 1" }, um: [20, 15, "t"] }));
  assert.ok(!o.ok && o.unterschied > 3 && o.toleranz < 1, `${o.unterschied} / ${o.toleranz}`);
  const r = await pruefe("65-bohrung-gewinde-kernloch-m3", (e) => (e.form.abziehen[1].zylinder.r = 1.9));
  assert.ok(!r.ok && r.unterschied > 50, `${r.unterschied}`);
});

await test("teil.scad: Zusätze außen (translate, rotate, mirror), Kegel mit r1/r2, Muster als for-Schleife, $fn im Kopf", () => {
  const t = scadText({ abziehen: [{ quader: [10, 10, 5] }, { zylinder: { r: 2, r2: 3, h: 6 }, um: [5, 5, -0.5], drehen: [0, 0, 45] }, { kreismuster: { n: 4, teil: { kugel: 1, um: [3, 0, 5] } } }] }, ["Kopf"]);
  assert.equal(
    t,
    "// Kopf\n$fn = 96;\n\ndifference() {\n  cube([10, 10, 5]);\n  translate([5, 5, -0.5]) rotate([0, 0, 45]) cylinder(h = 6, r1 = 2, r2 = 3);\n  for (i = [0 : 3]) rotate([0, 0, i * 360 / 4]) {\n    translate([3, 0, 5]) sphere(r = 1);\n  }\n}\n",
  );
});

await test("Bericht: Tabelle je Fall × Kern, Abweichungen mit ist/soll, bekannte Befunde getrennt (nur was sie betreffen), „–“ für nicht Verglichenes; Pfad je Worktree", () => {
  const fall = { name: "01-quader", ordner: "/x", rezept: { schritte: [{}] }, erwartet: soll(), werte: {}, scad: null };
  const kern = (status: "ok" | "abweichung" | "bekannt", abw: Abweichung[] = [], bekannt?: { befund: string; betrifft: ("volumen" | "flaeche")[] }) => ({ kern: "wasm" as const, status, abweichungen: abw, roundtrip: [], form: [], ms: 120, vergleich: soll().vergleich, mass: messung(), ...(bekannt && { bekannt }) });
  const lauf = (k: ReturnType<typeof kern>, f = fall): Lauf => ({ zeit: "jetzt", formwerk: "1.1.0", kerne: [{ kern: "wasm", version: "w", ladenMs: 1, ms: 2 }], ohneKern: [{ kern: "nativ", grund: "Addon fehlt" }], openscad: null, roundtrip: true, gesamtMs: 3000, befunde: [{ fall: f, kerne: [k], scad: { status: "uebersprungen", abweichungen: [], ms: 0 }, fallFehler: [], kernUnterschiede: [] }] });
  const gruen = berichtText(lauf(kern("ok")));
  assert.match(gruen, /\*\*1 \/ 1 Fälle grün\*\*/);
  assert.match(gruen, /\| 01-quader \| analytisch \| ✓ \| – \| 0 \/ 0 \/ 0,000 \|/);
  assert.match(gruen, /ohne nativ: Addon fehlt/);
  const v: Abweichung = { was: "Volumen mm³", ist: "1", soll: "2", art: "volumen" };
  const rot = lauf(kern("abweichung", [v]));
  assert.ok(fallRot(rot.befunde[0]!));
  assert.match(berichtText(rot), /## Abweichungen[\s\S]*\*\*WASM:\*\* Volumen mm³: ist 1, soll 2/);
  // bekannt: der Befund mit dem, was er betrifft; „(bekannt)“ nur an der erklärten Abweichung
  const bek = berichtText(lauf(kern("abweichung", [v, { was: "Schwerpunkt", ist: "a", soll: "b", art: "schwerpunkt" }], { befund: "Kern rundet die Ecke anders", betrifft: ["volumen"] })));
  assert.match(bek, /## Bekannte Befunde[\s\S]*01-quader \(WASM\):\*\* Kern rundet die Ecke anders \(betrifft volumen\)/);
  assert.match(bek, /\*\*WASM \(bekannt\):\*\* Volumen mm³/);
  assert.match(bek, /\*\*WASM:\*\* Schwerpunkt: ist a, soll b/);
  // ohne Sollwert für Schwerpunkt und Hülle (wie Fall 67): die Spalte zeigt „–“, auch wenn die Messung weit weg liegt
  const ohne = erwartetLesen({ ...QUADER, schwerpunkt: undefined, huelle: undefined, vergleich: ["koerper", "volumen", "flaeche", "flaechen"] }, "x").erwartet;
  const k67 = { ...kern("ok"), vergleich: ohne.vergleich, mass: messung({ schwerpunkt: [24.05, 15, 10] }) };
  assert.match(berichtText(lauf(k67, { ...fall, erwartet: ohne })), /\| 01-quader \| analytisch \| ✓ \| – \| 0 \/ 0 \/ – \|/);
  // Bericht ohne --bericht: je Worktree ein eigener Ordner
  const a = berichtPfad("/home/x/cad-baukasten-a/formwerk"), b = berichtPfad("/home/x/cad-baukasten-b/formwerk");
  assert.notEqual(a, b);
  assert.equal(a, berichtPfad("/home/x/cad-baukasten-a/formwerk"));
  assert.match(a, /formwerk-oracle\/cad-baukasten-a-[0-9a-f]{8}\/BERICHT\.md$/);
});

// ══ Die Fälle im Repo ════════════════════════════════════════════════════════════════════════════════════

await test("tests/oracle: mindestens 30 Fälle, alle lesbar, Quelle analytisch mit Methode, Nummern eindeutig, teil.scad passt zu jeder Form", () => {
  const wurzel = fileURLToPath(new URL("../tests/oracle", import.meta.url));
  const faelle = faelleLesen(wurzel);
  assert.ok(faelle.length >= 30, `nur ${faelle.length} Fälle`);
  const nummern = faelle.map((f) => Number(f.name.split("-")[0]));
  assert.equal(new Set(nummern).size, nummern.length, "doppelte Nummer");
  for (const f of faelle) {
    assert.equal(f.erwartet.quelle, "analytisch", f.name);
    if (f.erwartet.form) {
      assert.ok(f.scad, `${f.name}: teil.scad fehlt`);
      const kopf = readFileSync(join(f.ordner, "teil.scad"), "utf8").split("\n")[0]!;
      assert.match(kopf, new RegExp(`^// Referenzteil ${f.name} – erzeugt aus erwartet\\.json`), `${f.name}: teil.scad nicht erzeugt`);
    }
  }
});

// Läufer als eigener Prozess (WASM, ohne OpenSCAD und Roundtrip); Bericht und Fälle in einem eigenen Temp-Ordner
const laeufer = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ["--no-warnings", "scripts/oracle.ts", "--kern=wasm", "--ohne-openscad", "--ohne-roundtrip", ...args], { cwd: FORMWERK, encoding: "utf8", env: { ...process.env, ...env } });

await test("Läufer: Absturz (Code 70), stilles Ende mit Code 0 und Hänger mitten im Fall – genau dieser Fall ist rot, ein neuer Arbeiter macht weiter (Frist je Fall); unbekanntes Argument → Exit 2", () => {
  const ordner = mkdtempSync(join(tmpdir(), "formwerk-oracle-test-"));
  try {
    const bericht = join(ordner, "BERICHT.md");
    const t0 = performance.now();
    const r = laeufer(["--nur=1,2,3,4", `--bericht=${bericht}`], { FORMWERK_ORACLE_ABSTURZ: "wasm:01-quader,wasm:02-zylinder:0,wasm:03-kugel:haengt", FORMWERK_ORACLE_FRIST_MS: "5000" });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /Arbeiter wasm abgestürzt \(Code 70\) bei 01-quader/);
    assert.match(r.stderr, /Arbeiter wasm endete mitten im Fall ohne Ergebnis \(Code 0\) bei 02-zylinder/);
    assert.match(r.stderr, /Arbeiter wasm hängt \(länger als 5 s in einem Fall\) bei 03-kugel/);
    assert.match(r.stdout, /✗ 01-quader +wasm ✗/);
    assert.match(r.stdout, /wasm: Arbeiter abgestürzt \(Code 70\) bei diesem Fall/);
    assert.match(r.stdout, /✗ 02-zylinder +wasm ✗/);
    assert.match(r.stdout, /✗ 03-kugel +wasm ✗/);
    assert.match(r.stdout, /✓ 04-quader-durchgangsloch +wasm ✓/);
    assert.match(r.stdout, /oracle: 1\/4 Fälle grün, 3 rot/);
    assert.ok(performance.now() - t0 < 120_000, "die Frist gilt je Fall, nicht je Arbeiter");
    assert.match(readFileSync(bericht, "utf8"), /hängt \(länger als 5 s in einem Fall\)/);
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
  const u = spawnSync(process.execPath, ["--no-warnings", "scripts/oracle.ts", "--kern=gpu"], { cwd: FORMWERK, encoding: "utf8" });
  assert.equal(u.status, 2);
  assert.match(u.stderr, /--kern=gpu – wasm oder nativ/);
});

await test("Läufer gegen absichtlich falsche Sollwerte (WASM): Schwerpunkt und Flächenzahl daneben → rot mit ist/soll; Form ≠ Formeln → Fall unstimmig; teil.scad fehlt → rot; bekannt zählt nur, was es betrifft, und meldet sich, wenn grün; andere Größen und Absturz bleiben rot; ein erwarteter Kernfehler, der ausbleibt, ist rot", () => {
  const quelle = join(FAELLE, "01-quader");
  const faelle = mkdtempSync(join(tmpdir(), "formwerk-oracle-faelle-"));
  try {
    const kopie = (name: string, aendern: (e: Record<string, any>) => void, mitScad = true) => {
      const ziel = join(faelle, name);
      mkdirSync(ziel);
      copyFileSync(join(quelle, "rezept.json"), join(ziel, "rezept.json"));
      if (mitScad) copyFileSync(join(quelle, "teil.scad"), join(ziel, "teil.scad"));
      const e = JSON.parse(readFileSync(join(quelle, "erwartet.json"), "utf8"));
      aendern(e);
      writeFileSync(join(ziel, "erwartet.json"), JSON.stringify(e));
    };
    const env = { FORMWERK_ORACLE_FAELLE: faelle };
    kopie("01-falscher-schwerpunkt", (e) => ((e.schwerpunkt = ["a/2", "b/2 + 0.08", "c/2"]), (e.flaechen = 7), delete e.form));
    kopie("02-form-passt-nicht", (e) => (e.form = { quader: ["a", "b", "c + 1"] }), false);
    const r = laeufer(["--nur=1,2", `--bericht=${join(faelle, "BERICHT.md")}`], env);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /wasm: Schwerpunkt: ist \(20; 15; 10\), soll \(20; 15,08; 10\) ± 0,01/);
    assert.match(r.stdout, /wasm: Flächen: ist 6, soll 7/);
    assert.match(r.stdout, /Fall: teil\.scad fehlt/);
    assert.match(r.stdout, /Fall: Form und Formeln passen nicht zusammen: Referenznetz 25200\.000 mm³, Sollvolumen 24000\.000 mm³ \(Unterschied 1200 mm³, das Netz darf höchstens 0,024 mm³ abweichen\)/);
    assert.match(r.stdout, /oracle: 0\/2 Fälle grün, 2 rot/);
    assert.match(readFileSync(join(faelle, "BERICHT.md"), "utf8"), /## Abweichungen[\s\S]*01-falscher-schwerpunkt[\s\S]*\*\*WASM:\*\* Schwerpunkt/);

    // bekannt: was der Befund betrifft, zählt getrennt (Exit 0); grün mit Eintrag → Hinweis
    const befund = (betrifft: string[]) => ({ befund: "Testbefund: Volumen 1 % zu groß erwartet", betrifft });
    kopie("03-bekannt-rot", (e) => ((e.volumen = "a*b*c*1.01"), (e.bekannt = befund(["volumen"])), delete e.form));
    kopie("04-bekannt-gruen", (e) => ((e.bekannt = { wasm: { befund: "längst behoben, Eintrag veraltet", betrifft: ["volumen"] } }), delete e.form));
    const b = laeufer(["--nur=3,4", `--bericht=${join(faelle, "B2.md")}`], env);
    assert.equal(b.status, 0, b.stdout + b.stderr);
    assert.match(b.stdout, /≈ 03-bekannt-rot +wasm ≈/);
    assert.match(b.stdout, /oracle: 1\/2 Fälle grün, 1 bekannt/);
    assert.match(b.stdout, /Hinweis: 04-bekannt-gruen \(wasm\) ist als bekannt eingetragen, aber jetzt grün/);
    assert.match(readFileSync(join(faelle, "B2.md"), "utf8"), /## Bekannte Befunde[\s\S]*03-bekannt-rot \(WASM\):\*\* Testbefund: Volumen 1 % zu groß erwartet \(betrifft volumen\)/);

    // rot trotz bekannt: eine andere Größe weicht ab, der Arbeiter stürzt ab; erwarteter Kernfehler, der nicht kommt
    kopie("05-fehler-erwartet", (e) => ((e.kerne = { wasm: { fehler: "Desktop-Kern", notiz: "nur zum Test: der Quader gelingt in WASM" } }), delete e.form));
    kopie("06-bekannt-andere-groesse", (e) => ((e.volumen = "a*b*c*1.01"), (e.flaeche = "2*(a*b + b*c + c*a)*1.01"), (e.bekannt = befund(["volumen"])), delete e.form));
    kopie("07-bekannt-absturz", (e) => ((e.flaeche = "2*(a*b + b*c + c*a)*1.01"), (e.bekannt = befund(["flaeche", "fehler", "gueltig", "form"])), delete e.form));
    const f = laeufer(["--nur=5,6,7", `--bericht=${join(faelle, "B3.md")}`], { ...env, FORMWERK_ORACLE_ABSTURZ: "wasm:07-bekannt-absturz" });
    assert.equal(f.status, 1, f.stdout + f.stderr);
    assert.match(f.stdout, /wasm: erwarteter Fehler: ist gelungen – die Einschränkung in erwartet\.json ist veraltet, soll Fehler mit „Desktop-Kern“/);
    assert.match(f.stdout, /✗ 06-bekannt-andere-groesse +wasm ✗/);
    assert.match(f.stdout, /wasm \(bekannt\): Volumen mm³/);
    assert.match(f.stdout, /wasm: Fläche mm²: ist 5200, soll 5252/);
    assert.match(f.stdout, /✗ 07-bekannt-absturz +wasm ✗/);
    assert.match(f.stdout, /wasm: Arbeiter abgestürzt \(Code 70\) bei diesem Fall/);
    assert.match(f.stdout, /oracle: 0\/3 Fälle grün, 3 rot/);
  } finally {
    rmSync(faelle, { recursive: true, force: true });
  }
});

await test("Gegenproben an Kopien echter Fälle (WASM): 0,1 mm am Schlüssel, 0,3 mm Taschentiefe, fehlende Opferschicht, Ø 5,6 statt 5,7, 0,05 mm Schwerpunkt, 0,06 mm Hülle – jede fällt in der Messung auf, die echten Fälle bleiben grün", () => {
  const faelle = mkdtempSync(join(tmpdir(), "formwerk-oracle-gegen-"));
  try {
    // ohne Form: nur die Messung gegen die Formeln (Formabgleich und OpenSCAD fangen manches zusätzlich)
    const kopie = (nr: number, quelle: string, aendern: (e: Record<string, any>) => void) => {
      const ziel = join(faelle, `${nr}-${quelle.replace(/^\d+-/, "")}`);
      mkdirSync(ziel);
      copyFileSync(join(FAELLE, quelle, "rezept.json"), join(ziel, "rezept.json"));
      const e = fallRoh(quelle);
      delete e.form;
      aendern(e);
      writeFileSync(join(ziel, "erwartet.json"), JSON.stringify(e));
    };
    kopie(11, "51-bohrung-mutterfalle-m3", () => {});
    kopie(12, "51-bohrung-mutterfalle-m3", (e) => (e.werte.sw = "5.5 + 0.35"));
    kopie(13, "51-bohrung-mutterfalle-m3", (e) => (e.werte.t = "2.4 + 0.6"));
    kopie(14, "66-bohrung-kopf-und-mutter-m3", (e) => (e.werte.s = 0));
    kopie(15, "08-bohrung-durch-m5", (e) => (e.werte.d = "5.5 + 0.1"));
    kopie(16, "18-muster-kreis-flansch", (e) => (e.schwerpunkt = [0, 0.05, "h/2"]));
    kopie(17, "38-abziehen-teilt-koerper", (e) => (e.huelle.max = [80.06, "b", "c"]));
    const r = laeufer([`--bericht=${join(faelle, "BERICHT.md")}`], { FORMWERK_ORACLE_FAELLE: faelle });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /✓ 11-bohrung-mutterfalle-m3 +wasm ✓/);
    // je Fall seine Zeile und die eingerückten Zeilen darunter
    const zeilen = r.stdout.split("\n");
    const block = (nr: number) => {
      const i = zeilen.findIndex((z) => z.includes(` ${nr}-`));
      assert.ok(i >= 0, `${nr} fehlt in der Ausgabe`);
      const j = zeilen.findIndex((z, k) => k > i && !z.startsWith("    "));
      return zeilen.slice(i, j < 0 ? undefined : j).join("\n");
    };
    for (const nr of [12, 13, 14, 15, 16, 17]) assert.match(block(nr), /^✗ .* wasm ✗/, block(nr));
    for (const [nr, was] of [[12, "Volumen mm³"], [12, "Fläche mm²"], [13, "Volumen mm³"], [14, "Volumen mm³"], [15, "Volumen mm³"], [15, "Fläche mm²"], [16, "Schwerpunkt"], [17, "Hülle max"]] as const)
      assert.match(block(nr), new RegExp(`\\n    wasm: ${was}: ist`), `${nr}: ${was}\n${block(nr)}`);
    assert.match(r.stdout, /oracle: 1\/7 Fälle grün, 6 rot/);
    assert.ok(existsSync(join(faelle, "BERICHT.md")));
  } finally {
    rmSync(faelle, { recursive: true, force: true });
  }
});

console.log(`\noracle-test: ${n} Tests grün`);
