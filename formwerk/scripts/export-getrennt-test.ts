// Aufgetrennte Kanten bleiben auch im Export getrennt: „Netz reparieren“ trennt Kanten mit mehr als zwei Flächen auf,
// indem es Punkte verdoppelt (bitgleiche Kopien). analyse/netz.ts verschweissen (Geschlossenheit, 3MF, OBJ, PLY, AMF)
// schweißt auf einem eigenen Raster – es muss die Kopien nach derselben Regel wie netz/netz.ts aufbereiten getrennt
// halten. Sonst meldet die Geschlossenheit das reparierte Teil als offen, und die Datei hat die Mehrfachkante wieder.
// Probe: zwei Würfel 100³, die sich nur entlang einer Kante berühren (2 000 000 mm³). Eine STL-Suppe und eine
// Körper-Tessellierung (je Fläche eigene Punkte) werden weiter verschweißt. STL selbst kann getrennte bitgleiche Punkte
// nicht darstellen – dort gibt es nichts zu prüfen.
// Gegenprobe (verschweissen ohne Getrennthalten): rot sind Geschlossenheit und alle Exporte.
//   node scripts/export-getrennt-test.ts
import assert from "node:assert/strict";
import { geschlossenheit, verschweissen } from "../src/analyse/netz.ts";
import { netzSchnitt, zEbene } from "../src/analyse/schnitt.ts";
import { laden, zustand } from "../src/app/zustand.ts";
import { dreiMf } from "../src/daten/dreimf.ts";
import { amfText, objText, plyBinaer } from "../src/export/netzformate.ts";
import { plyLesen } from "../src/import/drei.ts";
import { amfLesen, dreimfLesen } from "../src/import/dreimf.ts";
import { objLesen } from "../src/import/obj.ts";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { aufbereiten, pruefen, volumen } from "../src/netz/netz.ts";
import { netzAnlegen, netzReparieren, type NetzObjekt } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { LEERE_AUSWAHL, leereSzene } from "../src/szene/szene.ts";

let n = 0, rot = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    rot++;
    console.log(`✗ ${name}\n  ${(e as Error).message.split("\n")[0]}`);
    return;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const relativ = (ist: number, soll: number) => Math.abs(ist - soll) / Math.abs(soll);

const ECKEN = (a: Vec3, b: Vec3) => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
const QUADER_DREIECKE = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const quaderSuppe = (a: Vec3, b: Vec3) => QUADER_DREIECKE.flatMap((t) => t.flatMap((i) => ECKEN(a, b)[i]));
// Zwei Würfel 100³ mit gemeinsamer senkrechter Kante x = y = 100 – als Dreieckssuppe wie aus einer STL
const KANTENPAAR = () => new Float32Array([...quaderSuppe([0, 0, 0], [100, 100, 100]), ...quaderSuppe([100, 100, 0], [200, 200, 100])]);
const V_PAAR = 2 * 100 ** 3;
const folge = (k: number) => new Uint32Array(k).map((_, i) => i);

// Datei-Inhalt so prüfen, wie er dasteht (Indizes aus der Datei, nicht neu verschweißt) und nach dem Aufbereiten beim
// Wiederimport: keine Mehrfachkante, dicht, Volumen gleich
const dateiPruefen = (p: Float32Array, ix: Uint32Array, was: string) => {
  const roh = pruefen({ positionen: p, indizes: ix });
  assert.equal(roh.mehrfachKanten, 0, `${was}: Mehrfachkanten in der Datei`);
  assert.ok(roh.geschlossen, `${was}: Datei nicht dicht (${roh.offeneKanten} offen, ${roh.falscheKanten} verdreht)`);
  const wieder = pruefen(aufbereiten(p, ix).netz);
  assert.equal(wieder.mehrfachKanten, 0, `${was}: Mehrfachkanten nach dem Wiederimport`);
  assert.ok(wieder.geschlossen, `${was}: nach dem Wiederimport nicht dicht`);
  assert.ok(relativ(wieder.volumen, V_PAAR) < 1e-6, `${was}: Volumen ${wieder.volumen}`);
};

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("STL-Suppe und Körper-Tessellierung werden weiter verschweißt", () => {
  const s = KANTENPAAR();
  const v = verschweissen(s, folge(s.length / 3));
  assert.equal(v.punkte.length / 3, 14); // 2 × 8 Ecken, 2 davon gemeinsam – die Mehrfachkante bleibt (Suppe hat keine Topologie)
  const g = geschlossenheit(s, folge(s.length / 3));
  assert.equal(g.offeneKanten, 1, "die eine Kante mit vier Flächen zählt als Mangel");
  // Würfel mit je Fläche eigenen Punkten (wie OpenCascade): 8 Punkte, geschlossen
  const w = new Float32Array(quaderSuppe([0, 0, 0], [10, 10, 10]));
  assert.equal(verschweissen(w, folge(w.length / 3)).punkte.length / 3, 8);
  assert.equal(geschlossenheit(w, folge(w.length / 3)).offeneKanten, 0);
  // Raster: Abweichungen unter 1e-5 mm werden weiter zusammengelegt
  const z = Float64Array.from(w, (x, i) => (i % 7 === 0 ? x + 3e-7 : x));
  assert.equal(verschweissen(z, folge(z.length / 3)).punkte.length / 3, 8);
});

// ══ Szene: reparieren, prüfen, exportieren, wieder einlesen ═════════════════════════════════════════════

laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
const id = await netzAnlegen("Kantenpaar", KANTENPAAR());
const b = await netzReparieren([id]);
assert.ok(b.get(id)!.nachher.geschlossen, "Reparatur schließt das Kantenpaar nicht");
const netz = (zustand.peek().szene.objekte.get(id) as NetzObjekt).netz as NetzDaten;
assert.equal(pruefen(netz).mehrfachKanten, 0);
assert.ok(relativ(volumen(netz), V_PAAR) < 1e-6);
const teil = { name: "Kantenpaar", positionen: netz.positionen, indizes: netz.indizes };

await test("Geschlossenheit meldet das reparierte Teil als geschlossen", () => {
  const g = geschlossenheit(netz.positionen, netz.indizes);
  assert.equal(g.offeneKanten, 0);
  assert.equal(g.falschOrientiert, 0);
  // in Lage gebracht (Float64 wie die Export-Pipeline, leicht verschoben): weiter geschlossen
  const p = Float64Array.from(netz.positionen, (x, i) => x + [12.5, -3.25, 0.1][i % 3]);
  assert.equal(geschlossenheit(p, netz.indizes).offeneKanten, 0);
});

await test("3MF: Datei ohne Mehrfachkante, Wiederimport dicht, Volumen gleich", () => {
  const t = dreimfLesen(dreiMf([teil])).teile;
  assert.equal(t.length, 1);
  dateiPruefen(t[0].positionen, t[0].indizes!, "3MF");
});

await test("OBJ: Datei ohne Mehrfachkante, Wiederimport dicht, Volumen gleich", () => {
  const t = objLesen(new TextDecoder().decode(objText([teil]))).teile;
  assert.equal(t.length, 1);
  dateiPruefen(t[0].positionen, t[0].indizes!, "OBJ");
});

await test("PLY: Datei ohne Mehrfachkante, Wiederimport dicht, Volumen gleich", async () => {
  const t = await plyLesen(plyBinaer([teil]));
  assert.equal(t.length, 1);
  dateiPruefen(t[0].positionen, t[0].indizes!, "PLY");
});

await test("AMF: Datei ohne Mehrfachkante, Wiederimport dicht, Volumen gleich", () => {
  const t = amfLesen(amfText([teil])).teile;
  assert.equal(t.length, 1);
  dateiPruefen(t[0].positionen, t[0].indizes!, "AMF");
});

await test("STL-Suppe im 3MF wird weiter verschweißt (14 Punkte, Mehrfachkante bleibt sichtbar)", () => {
  const s = KANTENPAAR();
  const t = dreimfLesen(dreiMf([{ name: "Suppe", positionen: s, indizes: folge(s.length / 3) }])).teile[0];
  assert.equal(t.positionen.length / 3, 14);
  assert.equal(pruefen({ positionen: t.positionen, indizes: t.indizes! }).mehrfachKanten, 1);
});

// Netz-Ebenenschnitt (analyse/schnitt.ts) schweißt weiter auf dem Raster, ohne Getrennthalten: an einer Kante mit mehr
// als zwei Dreiecken wählt die Verkettung die stärkste Linkswendung, Körper, die sich nur berühren, bleiben getrennte
// Schleifen. Der Fall sichert das für das reparierte Teil ab (keine Gegenprobe – es war schon vorher richtig).
await test("Schnitt durch das reparierte Teil: zwei geschlossene Quadrate, nichts offen", () => {
  const s = netzSchnitt({ positionen: netz.positionen, indizes: netz.indizes }, zEbene(50));
  assert.equal(s.offen.length, 0);
  assert.equal(s.schleifen.length, 2);
  for (const q of s.schleifen) assert.ok(!q.loch && relativ(q.flaeche, 100 * 100) < 1e-9, `Fläche ${q.flaeche}`);
});

if (rot) {
  console.log(`\n${rot} Tests rot, ${n} grün`);
  process.exit(1);
}
console.log(`\n${n} Tests grün`);
