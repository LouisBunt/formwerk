// Netzkörper und ihre Reparatur.
// Rein (ohne OCCT-Kern): Verschweißen/Aufräumen, Kanten-Prüfung, Volumen, Reparaturkette, manifold-3d (Boolean,
// Ebenen-Schnitt), Anzeige-Aufbereitung, Grenzen, 1 Mio. Dreiecke. Mit Kern (WASM bzw. --kern=nativ): Körper ↔ Netz,
// Szene (anlegen, Boolean, reparieren, schneiden, Undo), Speichern/Laden bitgleich, Druck-Check und Export am Netz.
// Sollwerte analytisch: Würfel 20 = 8000 mm³, Kugel r 8 = 4/3·π·512, Tetraeder = 1/6 bzw. 1000/6, Quader-Hälften.
//   node scripts/netz-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { geschlossenheit, ueberhaenge } from "../src/analyse/netz.ts";
import { alsZustand, autosaveJetzt, gespeicherterZustand, nachfrage, ohneBezugText, ohneBezugVon, projektLesen, projektName, projektPfad, projektSchreiben, ungespeichert, ungespeichertKlaeren } from "../src/app/projekt.ts";
import { k, kernSetzen, laden, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { anzeigeNetz } from "../src/netz/anzeigenetz.ts";
import { netzDienst } from "../src/netz/dienst.ts";
import { fehlerUebersetzen, manifoldLaden, manifoldMasse, netzBoolean as mfBoolean, netzEbenenSchnitt } from "../src/netz/manifold.ts";
import { aufbereiten, laengenPruefen, maengelText, pruefen, transformieren, volumen } from "../src/netz/netz.ts";
import { netzAnlegen, netzBerichtVon, netzBoolean, netzObjekt, netzReparieren, netzSchneiden, type NetzObjekt } from "../src/netz/objekte.ts";
import { reparieren } from "../src/netz/reparatur.ts";
import { GRENZE_DREIECKE, NetzFehler } from "../src/netz/typen.ts";
import { LEERE_AUSWAHL, leereSzene, type SzObjekt } from "../src/szene/szene.ts";
import { drehung, matMal, skalierung, verschiebung } from "../src/werkzeuge/mathe.ts";
import { exportDaten } from "../src/werkzeuge/export.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const relativ = (ist: number, soll: number) => Math.abs(ist - soll) / Math.abs(soll);
const KUGEL = (r: number) => (4 / 3) * Math.PI * r ** 3;

// ── Testnetze (Dreieckssuppen, wie STL) ─────────────────────────────────────────────────────────────────────
const ECKEN = (a: Vec3, b: Vec3) => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
const QUADER_DREIECKE = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
function quaderSuppe(a: Vec3, b: Vec3, ohne = 0): Float32Array {
  const p = ECKEN(a, b);
  return new Float32Array(QUADER_DREIECKE.slice(0, 12 - ohne).flatMap((t) => t.flatMap((i) => p[i])));
}
// UV-Kugel, Naht über i % nu bitgleich geschlossen
function kugelSuppe(r: number, nu: number, nv: number, m: Vec3 = [0, 0, 0]): Float32Array {
  const aus: number[] = [];
  const P = (i: number, j: number) => {
    const th = (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
    const p = j === 0 ? [0, 0, r] : j === nv ? [0, 0, -r] : [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)];
    return [p[0] + m[0], p[1] + m[1], p[2] + m[2]];
  };
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
      if (j !== 0) aus.push(...a, ...b, ...d);
      if (j !== nv - 1) aus.push(...b, ...c, ...d);
    }
  return new Float32Array(aus);
}
const welded = (s: Float32Array) => aufbereiten(s).netz;
const M = await manifoldLaden();

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("Verschweißen: Würfel als Suppe (36 Punkte) → 8 Punkte, 28 verschweißt; −0 = +0; NaN, Index, entartet, doppelt verworfen; gegensinnig nur gezählt", () => {
  const w = aufbereiten(quaderSuppe([-10, -10, -10], [10, 10, 10]));
  assert.equal(w.netz.positionen.length / 3, 8);
  assert.equal(w.netz.indizes.length / 3, 12);
  assert.equal(w.aufbereitung.verschweisst, 28);
  // −0 und +0
  const z = aufbereiten(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -0, -0, -0, 0, 1, 0, 0, 0, 1]));
  assert.equal(z.netz.positionen.length / 3, 4); // (0,0,0) = (−0,−0,−0), (0,1,0) doppelt
  // Indexliste mit NaN-Punkt, Index außerhalb, entartetem und doppeltem Dreieck, gegensinnigem Paar
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, Number.NaN, 0, 0]);
  const ix = new Uint32Array([0, 1, 2, /* NaN */ 0, 1, 4, /* außerhalb */ 0, 1, 9, /* entartet */ 0, 0, 1, /* doppelt (zyklisch) */ 1, 2, 0, /* gegensinnig */ 0, 2, 1, 0, 1, 3]);
  const r = aufbereiten(pos, ix);
  assert.deepEqual(r.aufbereitung, { verschweisst: 0, nichtEndlich: 1, indexFehler: 1, degeneriert: 1, doppelt: 1, gegensinnig: 1, losePunkte: 0 });
  assert.equal(r.netz.indizes.length / 3, 3);
  assert.equal(r.netz.positionen.length / 3, 4); // der NaN-Punkt fällt als loser Punkt weg (nie verschweißt)
  assert.throws(() => aufbereiten(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0])), (e: NetzFehler) => e.art === "leer");
});

await test("Tetraeder exakt: Volumen 1/6 und (Kante 10, versetzt) 1000/6 bitgenau, Fläche analytisch, geschlossen, manifold-3d gleich", () => {
  const t = (s: number, o: Vec3) => {
    const p = [[0, 0, 0], [s, 0, 0], [0, s, 0], [0, 0, s]].map((q) => [q[0] + o[0], q[1] + o[1], q[2] + o[2]]);
    return new Float32Array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]].flatMap((d) => d.flatMap((i) => p[i])));
  };
  const a = welded(t(1, [0, 0, 0]));
  const pa = pruefen(a);
  assert.equal(pa.volumen, 1 / 6);
  assert.ok(pa.geschlossen && pa.teile === 1 && pa.punkte === 4);
  assert.ok(Math.abs(pa.flaeche - (1.5 + Math.sqrt(3) / 2)) < 1e-12);
  const b = welded(t(10, [5, -3, 2]));
  assert.ok(relativ(volumen(b), 1000 / 6) < 1e-12);
  assert.ok(relativ(manifoldMasse(M, b).volumen, 1000 / 6) < 1e-9);
});

await test("Würfel − Kugel (r 8, UV 128×64) mit manifold-3d: 8000 − 4/3·π·512 ± 0,5 %; geschlossen, Hohlraum als zweite Hülle", () => {
  const w = welded(quaderSuppe([-10, -10, -10], [10, 10, 10]));
  const s = welded(kugelSuppe(8, 128, 64));
  assert.ok(pruefen(s).geschlossen);
  const d = mfBoolean(M, "abziehen", [{ netz: w }, { netz: s }]);
  const p = pruefen(d);
  const soll = 8000 - KUGEL(8);
  assert.ok(relativ(p.volumen, soll) < 0.005, `${p.volumen} gegen ${soll}`);
  assert.ok(p.geschlossen);
  assert.equal(p.teile, 2); // Würfelhülle + innere Kugelwand (Hohlraum)
  // Netz ∪ Netz: zwei überlappende Würfel 10³, um 5 versetzt → 15·10·10
  const a = welded(quaderSuppe([0, 0, 0], [10, 10, 10]));
  const u = mfBoolean(M, "vereinen", [{ netz: a }, { netz: a, matrix: verschiebung([5, 0, 0]) }]);
  assert.ok(relativ(volumen(u), 1500) < 1e-9);
  const x = mfBoolean(M, "schneiden", [{ netz: a }, { netz: a, matrix: verschiebung([5, 0, 0]) }]);
  assert.ok(relativ(volumen(x), 500) < 1e-9);
  assert.throws(() => mfBoolean(M, "schneiden", [{ netz: a }, { netz: a, matrix: verschiebung([50, 0, 0]) }]), (e: NetzFehler) => e.art === "leer");
});

await test("Nicht-manifold → klare Meldung je Operand (offene Kanten gezählt), Reparatur schließt das Loch exakt (8000 mm³)", () => {
  const w = welded(quaderSuppe([-10, -10, -10], [10, 10, 10]));
  const offen = welded(quaderSuppe([-10, -10, -10], [10, 10, 10], 2)); // Deckel (2 Dreiecke) fehlt
  const p = pruefen(offen);
  assert.deepEqual([p.offeneKanten, p.mehrfachKanten, p.falscheKanten, p.geschlossen], [4, 0, 0, false]);
  assert.equal(maengelText(p), "4 offene Kanten");
  assert.throws(
    () => mfBoolean(M, "vereinen", [{ netz: w }, { netz: offen }]),
    (e: NetzFehler) => e instanceof NetzFehler && e.art === "nicht-manifold" && e.operand === 1 && e.reparierbar && /Eingang 2 ist nicht geschlossen \(4 offene Kanten\)/.test(e.message),
  );
  const r = reparieren(offen);
  assert.deepEqual([r.bericht.schritte.loecher, r.bericht.schritte.lochDreiecke, r.bericht.nachher.geschlossen], [1, 2, true]);
  assert.equal(r.bericht.nachher.volumen, 8000);
  assert.equal(r.bericht.vorher.offeneKanten, 4);
});

await test("Reparaturkette: Innenflächen (gegensinniges Paar zweier Tetraeder) weg, Windung angeglichen, negatives Volumen gewendet, Nahschweißen", () => {
  // Zwei Tetraeder auf gemeinsamer Grundfläche: Doppelwand innen
  const p = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]];
  const tris = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3], /* unten */ [0, 1, 2], [0, 4, 1], [0, 2, 4], [1, 4, 2]];
  const suppe = new Float32Array(tris.flatMap((d) => d.flatMap((i) => p[i])));
  const a = aufbereiten(suppe);
  assert.equal(a.aufbereitung.gegensinnig, 1);
  assert.equal(pruefen(a.netz).geschlossen, false); // Kanten der Grundfläche haben 4 Dreiecke
  const r = reparieren(a.netz);
  assert.equal(r.bericht.schritte.innenflaechen, 2);
  assert.ok(r.bericht.nachher.geschlossen);
  assert.ok(Math.abs(r.bericht.nachher.volumen - 2 / 6) < 1e-12);
  // Würfel mit 3 verdrehten Dreiecken und ganz nach innen gewendet
  const w = welded(quaderSuppe([0, 0, 0], [20, 20, 20]));
  const ix = new Uint32Array(w.indizes);
  for (const d of [1, 4, 7]) [ix[3 * d + 1], ix[3 * d + 2]] = [ix[3 * d + 2], ix[3 * d + 1]];
  const verdreht = { positionen: w.positionen, indizes: ix };
  assert.equal(pruefen(verdreht).geschlossen, false);
  const r2 = reparieren(verdreht);
  assert.ok(r2.bericht.nachher.geschlossen);
  assert.equal(r2.bericht.nachher.volumen, 8000);
  const innen = transformieren(w, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const gewendet = { positionen: innen.positionen, indizes: Uint32Array.from(innen.indizes, (_, i, a = innen.indizes) => a[i - (i % 3) + [0, 2, 1][i % 3]]) };
  assert.equal(volumen(gewendet), -8000);
  const r3 = reparieren(gewendet);
  assert.deepEqual([r3.bericht.schritte.teileGewendet, r3.bericht.nachher.volumen], [1, 8000]);
  // Riss: eine Würfelecke um 1e-6 mm verschoben (nicht bitgleich) → nach Abstand verschweißt
  const s = quaderSuppe([0, 0, 0], [20, 20, 20]);
  s[0] += 1e-6;
  const riss = aufbereiten(s).netz;
  assert.equal(pruefen(riss).geschlossen, false);
  const r4 = reparieren(riss);
  assert.ok(r4.bericht.schritte.nahGeschweisst >= 1 && r4.bericht.nachher.geschlossen && r4.bericht.nachher.punkte === 8);
});

await test("Hohlraum bleibt negativ (20³ − 10³ = 7000), flaches T-Stoß-Dreieck aufgelöst (dicht, 8000), Loch neben verdrehtem Dreieck gefüllt, Duplikat je Windung", () => {
  // 1. Würfel mit Hohlraum (innere Hülle gegensinnig): gültig, Reparatur ändert nichts am Vorzeichen
  const aussen = quaderSuppe([-10, -10, -10], [10, 10, 10]);
  const innen = quaderSuppe([-5, -5, -5], [5, 5, 5]);
  for (let i = 0; i < innen.length; i += 9) for (let k = 0; k < 3; k++) [innen[i + 3 + k], innen[i + 6 + k]] = [innen[i + 6 + k], innen[i + 3 + k]];
  const hohl = welded(new Float32Array([...aussen, ...innen]));
  assert.deepEqual([pruefen(hohl).geschlossen, volumen(hohl)], [true, 7000]);
  const rh = reparieren(hohl);
  assert.deepEqual([rh.bericht.schritte.teileGewendet, rh.bericht.nachher.volumen], [0, 7000]);
  // falsch gewendeter Hohlraum (innen positiv) wird nach Verschachtelung negativ
  const falsch = reparieren(welded(new Float32Array([...aussen, ...quaderSuppe([-5, -5, -5], [5, 5, 5])])));
  assert.deepEqual([falsch.bericht.schritte.teileGewendet, falsch.bericht.nachher.volumen], [1, 7000]);
  // 2. Flaches Dreieck am T-Stoß: Deckel (4 5 6 | 4 6 7) mit Mittelpunkt m der Diagonale 4–6 – dicht, aber flach
  const e = ECKEN([0, 0, 0], [20, 20, 20]);
  const pos = [...e.flat(), 10, 10, 20]; // m = 8
  const tris = QUADER_DREIECKE.filter((t) => !(t[0] === 4 && t[1] === 5)).flat();
  tris.push(4, 5, 8, 8, 5, 6, 4, 8, 6); // (4 5 6) geteilt, dazu das flache (4 m 6)
  const t = aufbereiten(new Float32Array(pos), new Uint32Array(tris)).netz;
  const pt = pruefen(t);
  assert.deepEqual([pt.geschlossen, pt.flach], [true, 1]);
  const rt = reparieren(t);
  assert.deepEqual([rt.bericht.schritte.flach, rt.bericht.nachher.geschlossen, rt.bericht.nachher.flach, rt.bericht.nachher.volumen], [1, true, 0, 8000]);
  // allein stehendes flaches Dreieck: nichts Gültiges übrig
  assert.throws(() => reparieren({ positionen: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]), indizes: new Uint32Array([0, 1, 2]) }), (x: NetzFehler) => x.art === "leer");
  // 3. Ein Dreieck fehlt, der Nachbar ist verdreht: Windung zuerst, dann füllt die Lochsuche
  const w = welded(quaderSuppe([0, 0, 0], [20, 20, 20]));
  const ix = Array.from(w.indizes.subarray(3)); // Dreieck 0 weg
  [ix[1], ix[2]] = [ix[2], ix[1]]; // Dreieck 1 (gleiche Fläche) verdreht
  const r3 = reparieren({ positionen: w.positionen, indizes: Uint32Array.from(ix) });
  assert.deepEqual([r3.bericht.nachher.geschlossen, r3.bericht.nachher.volumen], [true, 8000]);
  // 4. Duplikate je Windung: (0 1 2), (0 2 1), (0 2 1) → 1 doppelt, 1 gegensinnig, 2 bleiben
  const d = aufbereiten(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2, 0, 2, 1, 0, 2, 1]));
  assert.deepEqual([d.aufbereitung.doppelt, d.aufbereitung.gegensinnig, d.netz.indizes.length / 3], [1, 1, 2]);
});

await test("Ebenen-Schnitt (manifold-3d splitByPlane): Würfel 20 bei z = 5 → 2000 + 6000 mm³, beide geschlossen; daneben → eine Hälfte leer", () => {
  const w = welded(quaderSuppe([-10, -10, -10], [10, 10, 10]));
  const r = netzEbenenSchnitt(M, w, { normale: [0, 0, 2], abstand: 10 }); // Normale ungleich 1: Abstand wird mitskaliert
  assert.equal(volumen(r.oben!), 2000);
  assert.equal(volumen(r.unten!), 6000);
  assert.ok(pruefen(r.oben!).geschlossen && pruefen(r.unten!).geschlossen);
  const leer = netzEbenenSchnitt(M, w, { normale: [0, 0, 1], abstand: 50 });
  assert.equal(leer.oben, null);
  assert.equal(volumen(leer.unten!), 8000);
});

await test("Transformieren: Spiegelung dreht die Windung (Volumen bleibt positiv), Drehung erhält das Volumen", () => {
  const w = welded(quaderSuppe([0, 0, 0], [10, 20, 30]));
  assert.equal(volumen(transformieren(w, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])), 6000);
  assert.ok(relativ(volumen(transformieren(w, drehung([1, 2, 3], 37))), 6000) < 1e-6);
  assert.ok(relativ(volumen(transformieren(w, skalierung(2))), 48000) < 1e-12);
});

await test("Anzeige: Würfel 24 Punkte (je Ecke 3 Normalen) + 12 Kantenlinien; Kugel glatt (Punkte = verschweißt, keine Kante); offene Kanten sichtbar", () => {
  const w = anzeigeNetz(welded(quaderSuppe([0, 0, 0], [10, 10, 10])));
  assert.deepEqual([w.positionen.length / 3, w.indizes.length / 3, w.kanten.length / 6, w.kantenGekappt], [24, 12, 12, false]);
  for (let i = 0; i < w.normalen.length; i += 3) assert.ok(Math.abs(Math.hypot(w.normalen[i], w.normalen[i + 1], w.normalen[i + 2]) - 1) < 1e-6);
  const s = welded(kugelSuppe(8, 64, 32));
  const a = anzeigeNetz(s);
  assert.deepEqual([a.positionen.length, a.kanten.length], [s.positionen.length, 0]);
  const offen = anzeigeNetz(welded(quaderSuppe([0, 0, 0], [10, 10, 10], 2)));
  assert.equal(offen.kanten.length / 6, 12); // 4 offene + 8 scharfe (die Diagonale des fehlenden Deckels gibt es nicht)
});

await test("Anzeige: Kegel mit 20 000 Segmenten (Spitze mit Valenz 20 000) bleibt linear – Spitze in 8–9 Gruppen ≤ 30°, Boden eben", () => {
  const seg = 20_000, r = 10, h = 10;
  const p: number[] = [0, 0, h, 0, 0, 0];
  for (let i = 0; i < seg; i++) p.push(r * Math.cos((2 * Math.PI * i) / seg), r * Math.sin((2 * Math.PI * i) / seg), 0);
  const ix: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = 2 + i, b = 2 + ((i + 1) % seg);
    ix.push(0, a, b, 1, b, a);
  }
  const t0 = performance.now();
  const a = anzeigeNetz({ positionen: new Float32Array(p), indizes: new Uint32Array(ix) });
  assert.ok(performance.now() - t0 < 1000);
  // Spitze: Mantelnormalen 45° geneigt, über 360° verteilt. Zwei liegen ≤ 30° auseinander, wenn ihr Azimut-Abstand
  // φ ≤ acos((cos 30° − ½)/½) = 42,94° ist → 360/42,94 = 8,4 → 8 oder 9 Gruppen. Bodenmitte: 1. Rand: Mantel + Boden.
  const spitze = [], boden = [];
  for (let i = 0; i < a.positionen.length; i += 3) {
    if (a.positionen[i + 2] === h) spitze.push(i);
    else if (a.positionen[i] === 0 && a.positionen[i + 1] === 0) boden.push(i);
  }
  assert.ok(spitze.length >= 8 && spitze.length <= 9, `${spitze.length}`);
  assert.equal(boden.length, 1);
  assert.equal(a.positionen.length / 3, spitze.length + 1 + 2 * seg);
});

await test(`Grenzen: mehr als ${GRENZE_DREIECKE.toLocaleString("de-DE")} Dreiecke → „zu-gross“ mit Meldung, ohne zu rechnen; krumme Längen → „ungueltig“`, () => {
  const lang = { length: 9 * (GRENZE_DREIECKE + 1) } as ArrayLike<number>;
  assert.throws(() => laengenPruefen(lang), (e: NetzFehler) => e.art === "zu-gross" && /Netz zu groß/.test(e.message) && !e.reparierbar);
  assert.throws(() => laengenPruefen(new Float32Array(10)), (e: NetzFehler) => e.art === "ungueltig");
  assert.throws(() => laengenPruefen(new Float32Array(9), new Uint32Array(4)), (e: NetzFehler) => e.art === "ungueltig");
});

await test("1 Mio. Dreiecke (Kugel-Suppe) anlegen < 3 s: verschweißen + prüfen + Volumen; dazu Anzeige und manifold-3d gemessen", async () => {
  const suppe = kugelSuppe(50, 1000, 501);
  assert.equal(suppe.length / 9, 1_000_000);
  const heap0 = process.memoryUsage();
  const t0 = performance.now();
  const r = await netzDienst().anfrage("anlegen", { positionen: suppe });
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `anlegen ${ms.toFixed(0)} ms`);
  assert.ok(r.bericht.geschlossen && r.bericht.dreiecke === 1_000_000 && r.bericht.punkte === 1000 * 500 + 2);
  assert.ok(relativ(r.bericht.volumen, KUGEL(50)) < 1e-3);
  const t1 = performance.now();
  const a = anzeigeNetz(r.netz);
  const t2 = performance.now();
  const mm = manifoldMasse(M, r.netz);
  const t3 = performance.now();
  assert.ok(relativ(mm.volumen, r.bericht.volumen) < 1e-9);
  const heap1 = process.memoryUsage();
  console.log(`    anlegen ${ms.toFixed(0)} ms · Anzeige ${(t2 - t1).toFixed(0)} ms (${a.positionen.length / 3} Punkte) · manifold ${(t3 - t2).toFixed(0)} ms · JS-Heap +${((heap1.heapUsed - heap0.heapUsed) / 2 ** 20).toFixed(0)} MiB, außerhalb (Typed Arrays, WASM) +${((heap1.arrayBuffers - heap0.arrayBuffers) / 2 ** 20).toFixed(0)} MiB, RSS ${(heap1.rss / 2 ** 20).toFixed(0)} MiB`);
});

// ══ Mit Kern: Szene, Körper ↔ Netz, Speichern, Druck-Check, Export ═══════════════════════════════════════

async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
const leer = () => laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
const objekt = (id: string) => zustand.peek().szene.objekte.get(id);
const netzVon = (id: string) => (objekt(id) as NetzObjekt).netz;

await test(`[${kernArt}] netzAnlegen: Objekt „netz“ mit Platzierung, gewählt, ein Verlaufsschritt; Bericht abrufbar; Undo/Redo`, async () => {
  leer();
  const id = await netzAnlegen("Würfel", quaderSuppe([0, 0, 0], [20, 20, 20]), undefined, { platzierung: verschiebung([5, 0, 0]) });
  const o = objekt(id)!;
  assert.equal(o.art, "netz");
  assert.deepEqual(o.platzierung, verschiebung([5, 0, 0]));
  assert.deepEqual(zustand.peek().auswahl.objekte, [id]);
  const b = netzBerichtVon(id)!;
  assert.deepEqual([b.punkte, b.dreiecke, b.volumen, b.geschlossen, b.aufbereitung.verschweisst], [8, 12, 8000, true, 28]);
  assert.ok(rueckgaengig());
  assert.equal(objekt(id), undefined);
  assert.ok(wiederholen());
  assert.equal(objekt(id)?.art, "netz");
  await assert.rejects(netzAnlegen("leer", new Float32Array(0)), (e: NetzFehler) => e.art === "leer");
});

await test(`[${kernArt}] Körper ↔ Netz: Quader-Körper 20³ − Netz-Kugel r 8 (verschoben) → Netzkörper 8000 − 4/3·π·512 ± 0,5 %, Werkzeug weg, ein Schritt`, async () => {
  leer();
  const h = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [-10, -10, -10], groesse: [20, 20, 20] } })).koerper;
  const koerper = { id: "q", name: "Quader", art: "koerper", handle: h, platzierung: verschiebung([30, 0, 10]), sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as SzObjekt;
  laden({ szene: { ...leereSzene(), objekte: new Map([["q", koerper]]) }, auswahl: LEERE_AUSWAHL });
  const kugel = await netzAnlegen("Kugel", kugelSuppe(8, 128, 64), undefined, { platzierung: verschiebung([30, 0, 10]) });
  const id = await netzBoolean("abziehen", ["q", kugel]);
  assert.equal(id, "q");
  const o = objekt("q") as NetzObjekt;
  assert.equal(o.art, "netz");
  assert.deepEqual(o.platzierung, verschiebung([30, 0, 10])); // Ergebnis in der Lage des Ziels
  assert.equal(objekt(kugel), undefined);
  const p = pruefen(o.netz);
  assert.ok(p.geschlossen);
  assert.ok(relativ(p.volumen, 8000 - KUGEL(8)) < 0.005, `${p.volumen}`);
  assert.ok(rueckgaengig());
  assert.equal(objekt("q")?.art, "koerper");
  assert.equal(objekt(kugel)?.art, "netz");
  // Netz − Körper (Ziel Netz): Kugel minus Quader-Hälfte z > 0 → Halbkugel
  const h2 = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 20] } })).koerper;
  const s = zustand.peek().szene;
  laden({ szene: { ...s, objekte: new Map([...s.objekte, ["h", { ...koerper, id: "h", name: "Hälfte", handle: h2 } as SzObjekt]]) }, auswahl: LEERE_AUSWAHL });
  await netzBoolean("abziehen", [kugel, "h"]);
  const halb = pruefen(netzVon(kugel));
  assert.ok(halb.geschlossen && relativ(halb.volumen, KUGEL(8) / 2) < 0.005, `${halb.volumen}`);
});

await test(`[${kernArt}] Fehler je Operand: offenes Netz im Boolean → „„Deckel fehlt“ ist nicht geschlossen (4 offene Kanten)“; netzReparieren, dann klappt es`, async () => {
  leer();
  const a = await netzAnlegen("Block", quaderSuppe([0, 0, 0], [20, 20, 20]));
  const b = await netzAnlegen("Deckel fehlt", quaderSuppe([10, 10, 10], [30, 30, 30], 2));
  assert.equal(netzBerichtVon(b)!.offeneKanten, 4);
  await assert.rejects(netzBoolean("vereinen", [a, b]), (e: NetzFehler) => e.operand === 1 && e.reparierbar && /^„Deckel fehlt“ ist nicht geschlossen \(4 offene Kanten\)/.test(e.message));
  const r = await netzReparieren([b]);
  assert.ok(r.get(b)!.nachher.geschlossen);
  await netzBoolean("vereinen", [a, b]);
  assert.equal(volumen(netzVon(a)), 8000 + 8000 - 1000);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test(`[${kernArt}] Meldungen: die Werkstatt sagt Netzkörper, Netz, Normale und Netz-Kern wie bisher, „Geführt“ sagt „STL-Teil“ – falsche Auswahl, Schnitt daneben, Mängel und Rechenfehler`, async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  leer();
  const id = await netzAnlegen("Würfel", quaderSuppe([-10, -10, -10], [10, 10, 10]));
  const text = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      return (e as Error).message;
    }
    return assert.fail("hätte werfen müssen");
  };
  const textVon = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return (e as Error).message;
    }
    return assert.fail("hätte werfen müssen");
  };
  const meldungen = async () => ({
    fehler: [
      await text(() => netzReparieren([])),
      await text(() => netzSchneiden("gibt-es-nicht", { punkt: [0, 0, 0], normale: [0, 0, 1] })),
      await text(() => netzSchneiden(id, { punkt: [0, 0, 500], normale: [0, 0, 1] })),
      await text(() => netzBoolean("vereinen", [id])),
      await text(() => netzBoolean("vereinen", [id, "gibt-es-nicht"])),
    ],
    roh: [
      fehlerUebersetzen(Object.assign(new Error("x"), { code: "ResultTooLarge" })).message,
      fehlerUebersetzen(new RangeError("Array buffer allocation failed")).message,
      fehlerUebersetzen(new Error("kaputt")).message,
      fehlerUebersetzen(Object.assign(new Error("x"), { code: "NonFiniteVertex" }), 0).message,
      fehlerUebersetzen(Object.assign(new Error("x"), { code: "NotManifold" })).message,
    ],
    weitere: [
      textVon(() => mfBoolean(M, "vereinen", [{ netz: welded(quaderSuppe([0, 0, 0], [1, 1, 1])) }])),
      textVon(() => netzEbenenSchnitt(M, welded(quaderSuppe([0, 0, 0], [1, 1, 1])), { normale: [0, 0, 0], abstand: 0 })),
      textVon(() => aufbereiten(new Float32Array(0))),
      textVon(() => laengenPruefen(new Float32Array(10))),
      maengelText({ geschlossen: true, volumen: -5, offeneKanten: 0, mehrfachKanten: 0, falscheKanten: 0 }),
      maengelText({ geschlossen: false, volumen: 0, offeneKanten: 1, mehrfachKanten: 2, falscheKanten: 3 }),
    ],
  });
  try {
    anordnungSetzen("werkstatt");
    const w = await meldungen();
    assert.deepEqual(w.fehler, [
      "Kein Netzkörper gewählt",
      "Nur Netzkörper lassen sich so schneiden",
      "Die Ebene schneidet das Netz nicht",
      "Mindestens zwei Körper oder Netze wählen – das erste ist das Ziel",
      "Objekt gibt-es-nicht gibt es nicht",
    ]);
    assert.deepEqual(w.roh.slice(0, 3), ["Das Ergebnis ist zu groß für den Netz-Kern", "Der Speicher des Netz-Kerns reicht nicht – kleinere Netze verwenden oder die App neu starten", "Netz-Kern: kaputt"]);
    assert.match(w.roh[3], /^Eingang 1 enthält ungültige Punkte/);
    assert.match(w.roh[4], /^Das Netz ist nicht geschlossen/);
    assert.deepEqual(w.weitere, [
      "Ein Boolean braucht mindestens zwei Netze",
      "Die Schnittebene braucht eine Normale",
      "Das Netz enthält keine Dreiecke",
      "Netz ungültig: 10 Koordinaten sind keine ganze Zahl Punkte",
      "Windung nach innen (negatives Volumen)",
      "1 offene Kante, 2 Kanten mit mehr als zwei Flächen, 3 Kanten mit verdrehter Windung",
    ]);
    anordnungSetzen("gefuehrt");
    const g = await meldungen();
    assert.deepEqual(g.fehler, [
      "Kein STL-Teil gewählt",
      "Nur STL-Teile lassen sich so schneiden",
      "Die Ebene schneidet das STL-Teil nicht",
      "Mindestens zwei Körper oder STL-Teile wählen – das erste ist das Ziel",
      "Objekt gibt-es-nicht gibt es nicht",
    ]);
    assert.deepEqual(g.roh.slice(0, 3), [
      "Das Ergebnis ist zu groß zum Rechnen mit STL-Teilen",
      "Der Speicher reicht nicht für die Rechnung – kleinere STL-Teile verwenden oder Formwerk neu starten",
      "Rechnung mit STL-Teilen fehlgeschlagen: kaputt",
    ]);
    assert.match(g.roh[3], /^Teil 1 enthält ungültige Punkte/);
    assert.match(g.roh[4], /^Das STL-Teil ist nicht geschlossen/);
    assert.deepEqual(g.weitere, [
      "Zum Verbinden oder Abziehen braucht es mindestens zwei STL-Teile",
      "Die Schnittebene braucht eine Richtung",
      "Das STL-Teil enthält keine Dreiecke",
      "Das STL-Teil ist ungültig: 10 Koordinaten gehen nicht in ganze Punkte auf",
      "Flächen zeigen nach innen",
      "1 offene Kante, 2 Kanten mit mehr als zwei Flächen, 3 Kanten mit gegeneinander zeigenden Flächen",
    ]);
    for (const t of [...g.fehler, ...g.roh, ...g.weitere]) assert.ok(!/Netz|Normale|Kern|Boolean|Windung/.test(t), `Fachwort in „${t}“`);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test(`[${kernArt}] Netz schneiden (Weltebene, gedrehte Platzierung): zwei Netzkörper „… oben/unten“ mit 2000 + 6000 mm³, Original weg`, async () => {
  leer();
  const id = await netzAnlegen("Würfel", quaderSuppe([-10, -10, -10], [10, 10, 10]), undefined, { platzierung: matMal(verschiebung([0, 0, 10]), drehung([0, 0, 1], 90)) });
  const [o, u] = await netzSchneiden(id, { punkt: [0, 0, 15], normale: [0, 0, 1] });
  assert.equal(objekt(id), undefined);
  assert.deepEqual([objekt(o)!.name, objekt(u)!.name], ["Würfel oben", "Würfel unten"]);
  assert.ok(relativ(volumen(netzVon(o)), 2000) < 1e-6 && relativ(volumen(netzVon(u)), 6000) < 1e-6);
});

await test(`[${kernArt}] Netz-Boolean mit einem Körper als Ziel: seine Maße (Flächen-Tags, Punkte) fallen weg, Maße an anderen Körpern bleiben; Speichern/Laden geht, Rückgängig bringt sie zurück`, async () => {
  leer();
  const quader = async (ecke: Vec3, groesse: Vec3) => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
  const koerper = (id: string, handle: number) => ({ id, name: id, art: "koerper", handle, platzierung: verschiebung([0, 0, 0]), sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as SzObjekt;
  const [ha, hb, hc] = [await quader([0, 0, 0], [20, 20, 10]), await quader([5, 5, -10], [5, 5, 30]), await quader([50, 0, 0], [10, 10, 10])];
  laden({ szene: { ...leereSzene(), objekte: new Map([["a", koerper("a", ha)], ["b", koerper("b", hb)], ["c", koerper("c", hc)]]) }, auswahl: LEERE_AUSWAHL });
  const flaechenZ = async (h: number) => (await k().anfrage("info", { handle: h })).flaechen.filter((f) => f.typ === "eben" && Math.abs(f.ebene!.normale[2]) > 0.99).map((f) => f.tag);
  const [a1, a2] = await flaechenZ(ha), [c1, c2] = await flaechenZ(hc);
  const mass = (id: string, ziele: unknown[]) => ({ id, name: id, art: "mass", massArt: "abstand", wert: 10, ziele, position: [0, 0, 20], sichtbar: true, gesperrt: false }) as SzObjekt;
  const s0 = zustand.peek().szene;
  const mitMassen = new Map([
    ...s0.objekte,
    ["mTag", mass("mTag", [{ objekt: "a", tag: a1 }, { objekt: "a", tag: a2 }])], // Abstand Ober-/Unterseite von a
    ["mPunkt", mass("mPunkt", [{ objekt: "a", punkt: [0, 0, 0] }, { objekt: "a", punkt: [20, 0, 0] }])],
    ["mQuer", mass("mQuer", [{ objekt: "a", punkt: [0, 0, 0] }, { objekt: "c", punkt: [50, 0, 0] }])], // Punktmaß a–c: mit a nicht mehr messbar
    ["mC", mass("mC", [{ objekt: "c", tag: c1 }, { objekt: "c", tag: c2 }])], // an c: bleibt
  ]);
  laden({ szene: { ...s0, objekte: mitMassen }, auswahl: LEERE_AUSWAHL });
  await projektSchreiben(); // vorher speicherbar
  await netzBoolean("abziehen", ["a", "b"]);
  const s = zustand.peek().szene;
  assert.equal(s.objekte.get("a")?.art, "netz");
  assert.ok(relativ(volumen(netzVon("a")), 20 * 20 * 10 - 5 * 5 * 10) < 1e-6);
  assert.deepEqual([...s.objekte.values()].filter((o) => o.art === "mass").map((o) => o.id), ["mC"]);
  const wieder = await projektLesen(await projektSchreiben()); // scheiterte: „Tag … gibt es an a nicht“
  assert.deepEqual([...wieder.objekte.values()].map((o) => `${o.art}:${o.name}`).sort(), ["koerper:c", "mass:mC", "netz:a"]);
  assert.ok(rueckgaengig());
  assert.deepEqual([...zustand.peek().szene.objekte.values()].filter((o) => o.art === "mass").map((o) => o.id).sort(), ["mC", "mPunkt", "mQuer", "mTag"]);
  // Ziel schon ein Netz (Werkzeug ein Körper mit Maß): nur das Maß am verbrauchten Werkzeug fällt weg
  leer();
  const n = await netzAnlegen("Block", quaderSuppe([0, 0, 0], [20, 20, 20]));
  const s1 = zustand.peek().szene;
  const [hb2, hc2] = [await quader([5, 5, -10], [5, 5, 30]), await quader([50, 0, 0], [10, 10, 10])]; // frisch: leer() gab die alten frei
  laden({ szene: { ...s1, objekte: new Map([...s1.objekte, ["c", koerper("c", hc2)], ["b", koerper("b", hb2)]]) }, auswahl: LEERE_AUSWAHL });
  const [d1, d2] = await flaechenZ(hc2);
  const s2 = zustand.peek().szene;
  laden({ szene: { ...s2, objekte: new Map([...s2.objekte, ["mC", mass("mC", [{ objekt: "c", tag: d1 }, { objekt: "c", tag: d2 }])]]) }, auswahl: LEERE_AUSWAHL });
  await netzBoolean("abziehen", [n, "b"]);
  assert.deepEqual([...zustand.peek().szene.objekte.keys()].sort(), [n, "c", "mC"].sort());
  await projektSchreiben();
});

// 1.1.1: das Netz unter den beiden behobenen Auslösern (Netz-Boolean oben, Erzeuger-Neubau). Ein Maß, dessen Bezug es
// nicht mehr gibt, ließ projektSchreiben an der eigenen Prüfung scheitern („Tag … gibt es an … nicht“) – weder Strg+S
// noch die automatische Sicherung gingen. Jetzt bleibt es aus der Datei, die Szene bleibt, wie sie ist.
const quaderKern = async (ecke: Vec3, groesse: Vec3) => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const koerperObjekt = (id: string, handle: number) => ({ id, name: id, art: "koerper", handle, platzierung: verschiebung([0, 0, 0]), sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as SzObjekt;
const flaechenZ = async (h: number) => (await k().anfrage("info", { handle: h })).flaechen.filter((f) => f.typ === "eben" && Math.abs(f.ebene!.normale[2]) > 0.99).map((f) => f.tag);
const massObjekt = (id: string, ziele: unknown[], mehr: Record<string, unknown> = {}) => ({ id, name: `Maß ${id}`, art: "mass", massArt: "abstand", wert: 10, ziele, position: [0, 0, 20], platzierung: verschiebung([0, 0, 0]), sichtbar: true, gesperrt: false, ...mehr }) as SzObjekt;

await test(`[${kernArt}] Speichern mit Maßen ohne Bezug (Ziel kein Körper mehr, Tag weg, Ziel fehlt, Maß an so einem Maß): sie stehen nicht in der Datei, die Szene bleibt; nach dem Öffnen fehlen genau sie, Rückgängig bringt den Stand davor samt Maß; andere Fehler bleiben Fehler`, async () => {
  leer();
  const [ha, hc] = [await quaderKern([0, 0, 0], [20, 20, 10]), await quaderKern([50, 0, 0], [10, 10, 10])];
  laden({ szene: { ...leereSzene(), objekte: new Map([["a", koerperObjekt("a", ha)], ["c", koerperObjekt("c", hc)]]) }, auswahl: LEERE_AUSWAHL });
  const [a1, a2] = await flaechenZ(ha), [c1, c2] = await flaechenZ(hc);
  // Stand „Maße“: beide Maße haben ihren Bezug – speichert ohne Hinweis
  const s0 = zustand.peek().szene;
  uebernehmen("Maße", { szene: { ...s0, objekte: new Map([...s0.objekte, ["mA", massObjekt("mA", [{ objekt: "a", tag: a1 }, { objekt: "a", tag: a2 }])], ["mC", massObjekt("mC", [{ objekt: "c", tag: c1 }, { objekt: "c", tag: c2 }])]]) }, auswahl: LEERE_AUSWAHL });
  const s1 = zustand.peek().szene;
  assert.equal(ohneBezugText(await projektSchreiben()), null);
  // Stand „Umbau“: a ist (unter gleicher Id) ein Netz – mA verliert seine Flächen; dazu ein Maß an einem Tag, den es an
  // c nicht gibt, eins an einem Objekt, das fehlt, und (vor mA in der Liste) eins, das an mA hängt. mC und das
  // Punktmaß mPunkt haben ihren Bezug. Die Komponente nennt ein Maß ohne und eins mit Bezug.
  const objekte = new Map<string, SzObjekt>([
    ["mKette", massObjekt("mKette", [{ objekt: "mA", punkt: [0, 0, 0] }, { objekt: "c", punkt: [50, 0, 0] }])],
    ["a", netzObjekt("a", welded(quaderSuppe([0, 0, 0], [20, 20, 10])), { id: "a" })],
    ["c", s1.objekte.get("c")!],
    ["mA", s1.objekte.get("mA")!],
    ["mC", s1.objekte.get("mC")!],
    ["mTag", massObjekt("mTag", [{ objekt: "c", tag: 987654 }, { objekt: "c", tag: c1 }])],
    ["mFehlt", massObjekt("mFehlt", [{ objekt: "gibtsNicht", punkt: [0, 0, 0] }, { objekt: "c", punkt: [50, 0, 0] }])],
    ["mPunkt", massObjekt("mPunkt", [{ objekt: "c", punkt: [50, 0, 0] }, { objekt: "c", punkt: [60, 0, 0] }])],
  ]);
  uebernehmen("Umbau", { szene: { ...s1, objekte, komponenten: [{ id: "k1", name: "K", objekte: ["c", "mTag", "mC"] }] }, auswahl: LEERE_AUSWAHL });
  const jetzt = zustand.peek();
  const daten = await projektSchreiben(); // scheiterte: „mA: Tag … gibt es an a nicht“
  assert.equal(zustand.peek(), jetzt, "die Szene im Programm bleibt unverändert");
  assert.deepEqual([...jetzt.szene.objekte.keys()], ["mKette", "a", "c", "mA", "mC", "mTag", "mFehlt", "mPunkt"]);
  assert.deepEqual(ohneBezugVon(daten).map((m) => m.id), ["mKette", "mA", "mTag", "mFehlt"]);
  assert.equal(ohneBezugText(daten), "4 Maße ohne Bezug wurden nicht gespeichert: „Maß mKette“, „Maß mA“, „Maß mTag“ und 1 weiteres");
  // Geöffnet fehlen genau diese vier – Reihenfolge, die übrigen Maße und die Komponente (ohne den Verweis) sonst gleich
  const wieder = await projektLesen(daten);
  assert.deepEqual([...wieder.objekte.keys()], ["a", "c", "mC", "mPunkt"]);
  assert.deepEqual([wieder.objekte.get("a")!.art, wieder.objekte.get("c")!.art], ["netz", "koerper"]);
  assert.deepEqual(wieder.objekte.get("mC"), jetzt.szene.objekte.get("mC"));
  assert.deepEqual(wieder.objekte.get("mPunkt"), jetzt.szene.objekte.get("mPunkt"));
  assert.deepEqual(wieder.komponenten, [{ id: "k1", name: "K", objekte: ["c", "mC"] }]);
  // Verlauf in der Datei: der Schritt davor ist der Stand „Maße“ – a wieder ein Körper, mA mit seinen Flächen (stand
  // der Unterschied gegen die Szene im Programm statt gegen die geschriebene, fehlte mA hier still)
  laden(alsZustand(wieder));
  assert.ok(rueckgaengig(), "Verlauf aus der Datei");
  const davor = zustand.peek().szene;
  assert.deepEqual([...davor.objekte.keys()], ["a", "c", "mA", "mC"]);
  assert.equal(davor.objekte.get("a")!.art, "koerper");
  assert.deepEqual((davor.objekte.get("mA") as { ziele: unknown }).ziele, [{ objekt: "a", tag: a1 }, { objekt: "a", tag: a2 }]);
  assert.deepEqual(davor.komponenten, []);
  assert.equal(ohneBezugText(await projektSchreiben()), null, "der Stand davor speichert ohne Hinweis");
  assert.ok(wiederholen());
  assert.deepEqual([...zustand.peek().szene.objekte.keys()], ["a", "c", "mC", "mPunkt"]);
  assert.equal(ohneBezugText(await projektSchreiben()), null);
  // Alles andere lehnt die Prüfung weiter ab: ein Maß, das auf sich selbst zeigt; ein Radius mit zwei Zielen
  const s2 = zustand.peek().szene;
  laden({ szene: { ...s2, objekte: new Map([...s2.objekte, ["mSelbst", massObjekt("mSelbst", [{ objekt: "mSelbst", punkt: [0, 0, 0] }, { objekt: "c", punkt: [50, 0, 0] }])]]) }, auswahl: LEERE_AUSWAHL });
  await assert.rejects(projektSchreiben(), /mSelbst: Maß zeigt auf sich selbst/);
  laden({ szene: { ...s2, objekte: new Map([...s2.objekte, ["mRadius", massObjekt("mRadius", [{ objekt: "c", tag: c1 }, { objekt: "c", tag: c2 }], { massArt: "radius" })]]) }, auswahl: LEERE_AUSWAHL });
  await assert.rejects(projektSchreiben(), /mRadius: radius braucht genau eine Fläche oder Kante/);
});

await test(`[${kernArt}] Netz schneiden an einem Netz, das allein in seiner Gruppe liegt: die Gruppe bleibt, beide Hälften liegen darin; Speichern/Laden geht`, async () => {
  leer();
  const id = await netzAnlegen("Würfel", quaderSuppe([0, 0, 0], [10, 10, 10]));
  const s0 = zustand.peek().szene;
  laden({ szene: { ...s0, objekte: new Map([[id, { ...objekt(id)!, gruppe: "g1" } as SzObjekt]]), gruppen: [{ id: "g1", name: "Muster 1", offen: true }] }, auswahl: LEERE_AUSWAHL });
  const [o, u] = await netzSchneiden(id, { punkt: [0, 0, 5], normale: [0, 0, 1] });
  const s = zustand.peek().szene;
  assert.deepEqual(s.gruppen.map((g) => g.id), ["g1"]);
  assert.deepEqual([objekt(o)!.gruppe, objekt(u)!.gruppe, objekt(id)], ["g1", "g1", undefined]);
  assert.deepEqual([volumen(netzVon(o)), volumen(netzVon(u))], [500, 500]);
  const wieder = await projektLesen(await projektSchreiben()); // scheiterte: „Gruppe g1 fehlt“
  assert.deepEqual([...wieder.objekte.values()].map((x) => [x.name, x.gruppe]), [["Würfel oben", "g1"], ["Würfel unten", "g1"]]);
});

await test(`[${kernArt}] Speichern/Laden gleich: Netz bitgleich, Platzierung, Name, Druckfelder; 3MF enthält das Netz; Wiederspeichern ergibt dieselben Netz-Bytes`, async () => {
  leer();
  const id = await netzAnlegen("Kugel", kugelSuppe(8, 32, 16), undefined, { platzierung: verschiebung([1, 2, 8]) });
  const datei = await projektSchreiben();
  const teile = unzipSync(datei);
  const netze = Object.keys(teile).filter((p) => p.startsWith("Formwerk/netze/"));
  assert.equal(netze.length, 1);
  assert.ok(strFromU8(teile["3D/3dmodel.model"]).includes("<triangle"));
  const s = await projektLesen(datei);
  const o = s.objekte.get(id) as NetzObjekt;
  const v = netzVon(id);
  assert.deepEqual([o.art, o.name, o.platzierung, o.druckbar], ["netz", "Kugel", verschiebung([1, 2, 8]), true]);
  assert.deepEqual(new Uint8Array(o.netz.positionen.buffer), new Uint8Array(v.positionen.buffer, v.positionen.byteOffset, v.positionen.byteLength));
  assert.deepEqual(o.netz.indizes, v.indizes);
  laden({ szene: s, auswahl: LEERE_AUSWAHL });
  const nochmal = unzipSync(await projektSchreiben());
  assert.deepEqual(nochmal[netze[0]], teile[netze[0]]);
});

// druckerfrei: ohne Druck-Check – dieselben Netzprüfungen direkt (analyse/netz.ts: geschlossen, Überhang 44,5°)
await test(`[${kernArt}] Netzprüfung: dichter Würfel → dicht; offener Würfel → 4 offene Kanten; T-Form hat Überhang`, async () => {
  const netzVon = () => [...zustand.peek().szene.objekte.values()].find((o) => o.art === "netz")!.netz!;
  const pruefen = () => {
    const n = netzVon();
    let zMin = Infinity;
    for (let i = 2; i < n.positionen.length; i += 3) zMin = Math.min(zMin, n.positionen[i]);
    return { ...geschlossenheit(n.positionen, n.indizes), ueberhang: ueberhaenge(n.positionen, n.indizes, [{ start: 0, count: n.indizes.length, faceId: 0 }], 44.5, zMin, 0.1).flaechen };
  };
  leer();
  await netzAnlegen("Würfel", quaderSuppe([-10, -10, 0], [10, 10, 20]));
  assert.deepEqual([pruefen().offeneKanten, pruefen().ueberhang], [0, 0]);
  leer();
  await netzAnlegen("offen", quaderSuppe([-10, -10, 0], [10, 10, 20], 2));
  assert.equal(pruefen().offeneKanten, 4);
  // T-Form: Steg 4×20×10 auf dem Boden, Platte 20×20×2 oben drauf → Überhang (Unterseite der Platte minus Steg)
  leer();
  const t = new Float32Array([...quaderSuppe([-2, -10, 0], [2, 10, 10]), ...quaderSuppe([-10, -10, 10], [10, 10, 12])]);
  const u = mfBoolean(M, "vereinen", [{ netz: welded(t.subarray(0, 108)) }, { netz: welded(t.subarray(108)) }]);
  await netzAnlegen("T", u.positionen, u.indizes);
  assert.equal(pruefen().offeneKanten, 0);
  assert.ok(pruefen().ueberhang > 0, "Plattenunterseite hängt über");
});

await test(`[${kernArt}] Export als Netz (STL): Normalen neu, Dreiecke wie im Netz, wieder eingelesen gleiches Volumen; gespiegelte Platzierung mit gedrehter Windung`, async () => {
  leer();
  const id = await netzAnlegen("Quader", quaderSuppe([0, 0, 0], [10, 20, 30]), undefined, { platzierung: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  const stl = await exportDaten("stl", [objekt(id)!]);
  const dv = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const zahl = dv.getUint32(80, true);
  assert.equal(zahl, 12);
  const suppe = new Float32Array(zahl * 9);
  for (let d = 0; d < zahl; d++) for (let i = 0; i < 9; i++) suppe[9 * d + i] = dv.getFloat32(84 + 50 * d + 12 + 4 * i, true);
  const wieder = welded(suppe);
  assert.ok(pruefen(wieder).geschlossen);
  assert.ok(relativ(volumen(wieder), 6000) < 1e-6, `${volumen(wieder)}`); // positiv trotz Spiegelung
});

// Kommt zuletzt: meldet den Befehlskatalog an und stellt für die Dauer des Tests eine Desktop-Brücke hin (window.formwerk)
await test(`[${kernArt}] Maße ohne Bezug melden: Speichern von Hand jedes Mal als Warnung hinter „Gespeichert: …“, die automatische Sicherung je Stand einmal (ihre Info zählt nur, was in der Sicherung steht); Speichern über die Ungespeichert-Nachfrage hält einmal an; ohne solche Maße bleibt es bei der Info und die Nachfrage macht weiter`, async () => {
  (await import("../src/befehle/katalog.ts")).katalogAnmelden();
  (await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
  const { meldung, starten } = await import("../src/befehle/rahmen.ts");
  leer();
  const hc = await quaderKern([0, 0, 0], [10, 10, 10]);
  laden({ szene: { ...leereSzene(), objekte: new Map([["c", koerperObjekt("c", hc)]]) }, auswahl: LEERE_AUSWAHL });
  const [c1, c2] = await flaechenZ(hc);
  const s0 = zustand.peek().szene;
  laden({ szene: { ...s0, objekte: new Map([...s0.objekte, ["mC", massObjekt("mC", [{ objekt: "c", tag: c1 }, { objekt: "c", tag: c2 }])], ["mWeg", massObjekt("mWeg", [{ objekt: "c", tag: 987654 }, { objekt: "c", tag: c1 }])]]) }, auswahl: LEERE_AUSWAHL });
  const dateien: Uint8Array[] = [], sitzungen: Uint8Array[] = [], infos: { objekte: number }[] = [];
  const w = globalThis as { window?: unknown };
  w.window = { formwerk: { speichern: async (_vorschlag: string, daten: Uint8Array) => (dateien.push(daten), "/tmp/probe.3mf"), sitzungSchreiben: async (daten: Uint8Array, info: string) => void (sitzungen.push(daten), infos.push(JSON.parse(info))), sitzungLoeschen: async () => {} } };
  const warnung = "1 Maß ohne Bezug wurde nicht gespeichert: „Maß mWeg“";
  const ids = async (d: Uint8Array) => [...(await projektLesen(d, { verlauf: false })).objekte.keys()];
  try {
    // automatische Sicherung: geht (scheiterte bisher an jedem Versuch), meldet je Stand einmal
    assert.equal(await autosaveJetzt(), true);
    assert.deepEqual(meldung.peek(), { text: `Automatische Sicherung: ${warnung}`, art: "warnung" });
    assert.deepEqual(await ids(sitzungen[0]!), ["c", "mC"]);
    assert.equal(infos[0]!.objekte, 2, "die Info fürs Startfenster zählt das weggelassene Maß nicht mit");
    meldung.value = null;
    assert.equal(await autosaveJetzt(), true);
    assert.equal(meldung.peek(), null, "derselbe Stand: nicht noch einmal");
    const s1 = zustand.peek().szene;
    uebernehmen("Umbenennen", { szene: { ...s1, objekte: new Map([...s1.objekte, ["c", { ...s1.objekte.get("c")!, name: "Klotz" }]]) }, auswahl: LEERE_AUSWAHL });
    assert.equal(await autosaveJetzt(), true);
    assert.deepEqual(meldung.peek(), { text: `Automatische Sicherung: ${warnung}`, art: "warnung" }, "neuer Stand: wieder");
    // Speichern über die Ungespeichert-Nachfrage (Beenden, Neu, Öffnen, Update): gespeichert, aber es geht nicht sofort
    // weiter – sonst wäre das Fenster zu, bevor die Warnung zu lesen ist. Beim zweiten Mal ohne Nachfrage weiter.
    const klaeren = async (wahl: "speichern" | "verwerfen" | "abbrechen") => {
      const p = ungespeichertKlaeren("Beenden");
      assert.equal(nachfrage.peek()?.was, "Beenden");
      nachfrage.peek()!.antworten(wahl);
      return p;
    };
    assert.equal(ungespeichert.peek(), true);
    assert.equal(await klaeren("speichern"), false, "Maß ohne Bezug: erst die Warnung zeigen");
    assert.deepEqual(meldung.peek(), { text: `Gespeichert: /tmp/probe.3mf · ${warnung} – „Beenden“ angehalten, noch einmal wählen macht weiter`, art: "warnung" });
    assert.deepEqual(await ids(dateien[0]!), ["c", "mC"]);
    assert.equal(ungespeichert.peek(), false, "gespeichert ist der Stand trotzdem");
    assert.equal(await ungespeichertKlaeren("Beenden"), true);
    assert.equal(nachfrage.peek(), null, "nichts mehr zu verlieren: keine zweite Nachfrage");
    // Speichern von Hand: jedes Mal; der Stand gilt als gespeichert, die Szene behält das Maß
    for (let i = 0; i < 2; i++) {
      assert.equal((await starten("datei.speichern")).status, "fertig");
      assert.deepEqual(meldung.peek(), { text: `Gespeichert: /tmp/probe.3mf · ${warnung}`, art: "warnung" });
    }
    assert.equal(gespeicherterZustand.peek(), zustand.peek());
    assert.ok(zustand.peek().szene.objekte.has("mWeg"));
    assert.deepEqual(await ids(dateien[2]!), ["c", "mC"]);
    // ohne das Maß: schlichte Info, die automatische Sicherung meldet nichts
    const s2 = zustand.peek().szene;
    uebernehmen("Maß löschen", { szene: { ...s2, objekte: new Map([...s2.objekte].filter(([id]) => id !== "mWeg")) }, auswahl: LEERE_AUSWAHL });
    meldung.value = null;
    assert.equal(await autosaveJetzt(), true);
    assert.equal(meldung.peek(), null);
    assert.equal(infos.at(-1)!.objekte, 2);
    assert.equal(await klaeren("speichern"), true, "ohne Maß ohne Bezug geht es nach dem Speichern gleich weiter");
    assert.deepEqual(meldung.peek(), { text: "Gespeichert: /tmp/probe.3mf", art: "info" });
    assert.deepEqual(await ids(dateien.at(-1)!), ["c", "mC"]);
    assert.equal((await starten("datei.speichern")).status, "fertig");
    assert.deepEqual(meldung.peek(), { text: "Gespeichert: /tmp/probe.3mf", art: "info" });
  } finally {
    delete w.window;
    projektPfad.value = null;
    projektName.value = "Neues Projekt";
    gespeicherterZustand.value = null;
    meldung.value = null;
  }
});

console.log(`\nAlle ${n} Netz-Tests bestanden (${kernArt}).`);
