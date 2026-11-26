// Stempel-Maker – Logik (src/stempel/stempel.ts): Spiegelung, Windung außen, Bild-Umriss, SVG, Steg-/Spaltprüfung
// und Volumen/Höhen analytisch – Sollwerte aus Formeln, nie aus dem eigenen Ergebnis.
// node scripts/stempel-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { flaeche, grenzen, type Kontur2D, normalisieren, type P2, rechteck, type Ring, ringFlaeche } from "../src/geometrie/kontur2d.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { testbild } from "../src/relief/bild.ts";
import { aufBreite, bildUmriss, LINIE, mittig, SPALT_MIN, spiegeln, STEG_MIN, STEG_WARNUNG, stempelBauen, StempelFehler, stempelGeometrie, type StempelMasse, stempelNetzPruefen, stempelPruefen, stempelVorgaben, svgUmriss } from "../src/stempel/stempel.ts";
import { schriftAusDaten } from "../src/text/schriften.ts";
import { textKontur } from "../src/text/textkontur.ts";
import { FLAECHE, testTtf } from "../src/text/testschrift.ts";
import { STARTWERTE } from "../src/daten/startwerte.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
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
const nah = (ist: number, soll: number, tol: number, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was} ist ${ist}, soll ${soll} ± ${tol}`);
const teil = (aussen: Ring, loecher: Ring[] = []): Kontur2D => normalisieren([{ aussen, loecher }]);
const masse = (p: Partial<StempelMasse> = {}): StempelMasse => ({ ...stempelVorgaben(), griff: "ohne", ...p });
// L-Form (lesbar): Fuß unten, Stamm links – asymmetrisch in x
const L: Ring = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
const punkteMenge = (k: Kontur2D) => new Set(k.flatMap((t) => [t.aussen, ...t.loecher]).flat().map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`));

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────

await test("Grenzen aus der Linienbreite der Startwerte: Linie 0,45 → Steg/Spalt 0,9 (2 Linien), Warnung 1,2", () => {
  assert.equal(STARTWERTE.grenze.wand, 0.9);
  nah(LINIE, 0.45, 1e-12);
  nah(STEG_MIN, 0.9, 1e-12);
  nah(SPALT_MIN, 0.9, 1e-12);
  assert.equal(STEG_WARNUNG, 1.2);
  const v = stempelVorgaben();
  assert.equal(v.minSteg, STEG_MIN);
  assert.equal(v.minSpalt, SPALT_MIN);
});

await test("Spiegeln: x ↦ −x, Fläche gleich, außen CCW und Löcher CW, zweimal = Original", () => {
  const k = teil(L);
  const s = spiegeln(k);
  nah(flaeche(s), flaeche(k), 1e-12, "Fläche");
  const g = grenzen(s)!;
  assert.deepEqual([g.min, g.max], [[-10, 0], [0, 10]]);
  for (const t of s) assert.ok(ringFlaeche(t.aussen) > 0, "außen gegen den Uhrzeigersinn");
  // jeder Punkt gespiegelt vorhanden
  const m = punkteMenge(s);
  for (const [x, y] of L) assert.ok(m.has(`${(-x).toFixed(4)},${y.toFixed(4)}`), `(${-x}, ${y}) fehlt`);
  assert.deepEqual(punkteMenge(spiegeln(s)), punkteMenge(k));
  // Ring mit Loch („O“): das Loch bleibt Loch (CW) und an der gespiegelten Stelle
  const o = teil(rechteck(0, 0, 10, 14), [rechteck(2, 2, 6, 12)]);
  const so = spiegeln(o);
  assert.equal(so.length, 1);
  assert.equal(so[0].loecher.length, 1);
  assert.ok(ringFlaeche(so[0].aussen) > 0 && ringFlaeche(so[0].loecher[0]) < 0);
  const gl = grenzen([{ aussen: so[0].loecher[0], loecher: [] }])!;
  assert.deepEqual([gl.min, gl.max], [[-6, 2], [-2, 12]]);
  nah(flaeche(so), 140 - 40, 1e-12);
});

// Schachbrett 256 × 256 px, 8 × 8 Felder à 32 px, oben links schwarz – 32 dunkle Felder. Marching Squares auf den
// Pixelmitten schneidet jede konvexe Feldecke (auch am Bildrand und im Sattel) mit einem Dreieck der Schenkel ½ px ab:
// je Feld 32² − 4 · ⅛ px².
const SCHACH = testbild("schachbrett");
const feldSoll = (s: number) => (32 * 32 - 4 / 8) * s * s;

await test("Bild-Umriss Schachbrett: 32 Felder, Fläche 32·(32² − ½)·s², Hülle = Bildkante, Sattel getrennt", () => {
  const u = bildUmriss(SCHACH, { breite: 64, schwelle: 0.5, invertieren: false });
  nah(u.pixel, 0.25, 1e-12, "mm je Pixel");
  assert.equal(u.px, 256);
  assert.equal(u.kontur.length, 32, "32 getrennte Felder (Sattel nicht verbunden)");
  for (const t of u.kontur) nah(flaeche([t]), feldSoll(0.25), 1e-6, "Feld");
  nah(flaeche(u.kontur), 32 * feldSoll(0.25), 1e-5, "gesamt");
  const g = grenzen(u.kontur)!;
  nah(g.min[0], -32, 1e-9); nah(g.max[0], 32, 1e-9); // Spalte 0 und 7 haben dunkle Felder (Zeilen 0/2/4/6 bzw. 1/3/5/7)
  nah(g.max[1], 32, 1e-9); nah(g.min[1], -32, 1e-9);
  // invertiert: die 32 hellen Felder, gleiche Fläche
  const w = bildUmriss(SCHACH, { breite: 64, schwelle: 0.5, invertieren: true });
  assert.equal(w.kontur.length, 32);
  nah(flaeche(w.kontur), 32 * feldSoll(0.25), 1e-5);
  // feste Auflösung: 2 px/mm halbiert das Raster (Flächenmittel) – die Felder bleiben, Pixel 0,5 mm
  const grob = bildUmriss(SCHACH, { breite: 64, schwelle: 0.5, invertieren: false, aufloesung: 2 });
  assert.equal(grob.px, 128);
  nah(flaeche(grob.kontur), 32 * (16 * 16 - 0.5) * 0.25, 1e-5);
});

await test("Abdruck: gespiegeltes Relief zurückgespiegelt = Eingabe-Bitmap an allen Pixelmitten (IoU 1)", () => {
  const u = bildUmriss(SCHACH, { breite: 64, schwelle: 0.5, invertieren: false });
  const geo = stempelGeometrie(u.kontur, masse());
  // Motiv mittig auf seine Hülle (hier = Bildkante); zurück ins Bild über die Bildmitte
  const versatz = (grenzen(u.kontur)!.min[0] + grenzen(u.kontur)!.max[0]) / 2;
  const innen = (k: Kontur2D, p: P2) => k.some((t) => imRing(p, t.aussen) && !t.loecher.some((l) => imRing(p, l)));
  let schnitt = 0, vereint = 0;
  for (let j = 0; j < 256; j += 1)
    for (let i = 0; i < 256; i += 1) {
      const x = (i + 0.5) * 0.25 - 32, y = 32 - (j + 0.5) * 0.25;
      // Abdruck an (x, y) = Relief an (−x, y) im Stempel (Motiv mittig: x − versatz)
      const relief = innen(geo.gespiegelt, [-(x - versatz), y]);
      const dunkel = SCHACH.grau[j * 256 + i] < 0.5;
      if (relief && dunkel) schnitt++;
      if (relief || dunkel) vereint++;
    }
  assert.equal(schnitt / vereint, 1);
});
function imRing(p: P2, r: Ring) {
  let innen = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > p[1] !== r[j][1] > p[1] && p[0] < ((r[j][0] - r[i][0]) * (p[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) innen = !innen;
  return innen;
}

await test("Bild-Rauschen: einzelne Pixel fallen als Krümel weg, ein Bild ohne Motiv meldet sich", () => {
  const grau = new Float32Array(64 * 64).fill(1);
  grau[10 * 64 + 10] = 0; // ein dunkles Pixel
  for (let j = 30; j < 50; j++) for (let i = 20; i < 40; i++) grau[j * 64 + i] = 0; // 20 × 20 px Feld
  const u = bildUmriss({ breite: 64, hoehe: 64, grau }, { breite: 64, schwelle: 0.5, invertieren: false });
  assert.equal(u.kontur.length, 1);
  assert.equal(u.kruemel, 1);
  nah(flaeche(u.kontur), 400 - 0.5, 1e-6);
  const leer = bildUmriss({ breite: 8, hoehe: 8, grau: new Float32Array(64).fill(1) }, { breite: 8, schwelle: 0.5, invertieren: false });
  assert.equal(leer.kontur.length, 0);
  assert.throws(() => stempelGeometrie(leer.kontur, masse()), (e: unknown) => e instanceof StempelFehler && e.feld === "quelle");
});

await test("SVG: Rahmen mit Loch (even-odd), Y nach oben, auf Breite skaliert; nur Linien = Fehler", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><path d="M0 0H40V20H0Z M10 5H30V15H10Z"/><line x1="0" y1="0" x2="5" y2="5"/></svg>`;
  const r = svgUmriss(svg, "test.svg");
  assert.equal(r.offen, 1);
  nah(flaeche(r.kontur), 800 - 200, 1e-9);
  assert.equal(r.kontur[0].loecher.length, 1);
  const k = aufBreite(r.kontur, 80);
  nah(flaeche(k), 4 * 600, 1e-6);
  const g = grenzen(k)!;
  assert.deepEqual([g.min, g.max], [[-40, -20], [40, 20]]);
  assert.throws(() => svgUmriss(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><line x1="0" y1="0" x2="5" y2="5"/></svg>`), (e: unknown) => e instanceof StempelFehler && e.feld === "kontur");
});

const PLATTE = (b: number, t: number): Kontur2D => [{ aussen: rechteck(-b / 2, -t / 2, b / 2, t / 2), loecher: [] }];
const G = { minSteg: STEG_MIN, minSpalt: SPALT_MIN };
await test("Stegprüfung: Balken 0,3 mm zu fein (hart), 1,0 mm Warnung (zart), 1,5 mm in Ordnung", () => {
  const balken = (w: number) => teil(rechteck(-w / 2, -5, w / 2, 5));
  const fein = stempelPruefen(balken(0.3), PLATTE(10, 20), G);
  assert.equal(fein.stufe, "zu_fein");
  assert.ok(fein.befunde.some((b) => b.art === "steg" && b.hart));
  assert.ok(fein.hinweise.some((h) => /fallen im Druck weg/.test(h)));
  const zart = stempelPruefen(balken(1.0), PLATTE(10, 20), G);
  assert.equal(zart.stufe, "warnung");
  assert.deepEqual(zart.befunde.map((b) => b.art), ["zart"]);
  const gut = stempelPruefen(balken(1.5), PLATTE(10, 20), G);
  assert.equal(gut.stufe, "ok");
  assert.equal(gut.befunde.length, 0);
  // Grenze als Parameter: mit minSteg 0,2 ist 0,3 kein harter Fund mehr (aber zart)
  assert.equal(stempelPruefen(balken(0.3), PLATTE(10, 20), { ...G, minSteg: 0.2 }).stufe, "warnung");
});

await test("Spaltprüfung: zwei Balken mit 0,3 mm Spalt → Warnung, mit 1,5 mm keine", () => {
  const paar = (spalt: number) => normalisieren([...teil(rechteck(-spalt / 2 - 2, -5, -spalt / 2, 5)), ...teil(rechteck(spalt / 2, -5, spalt / 2 + 2, 5))]);
  const eng = stempelPruefen(paar(0.3), PLATTE(16, 20), G);
  assert.equal(eng.stufe, "warnung");
  assert.ok(eng.befunde.some((b) => b.art === "spalt" && !b.hart));
  nah(eng.befunde.find((b) => b.art === "spalt")!.breite, 0.3, 0.02, "gemessene Spaltbreite");
  assert.ok(eng.hinweise.some((h) => /laufen vermutlich zu/.test(h)));
  const weit = stempelPruefen(paar(1.5), PLATTE(16, 20), G);
  assert.equal(weit.stufe, "ok");
  // Rand zur Plattenkante zählt als Spalt: Motiv bis 0,3 mm an die Kante
  const amRand = stempelPruefen(teil(rechteck(-4.85, -5, 4.85, 5)), PLATTE(10.3, 20), G);
  assert.ok(amRand.befunde.some((b) => b.art === "spalt"));
});

// Rechteck-Motiv 20 × 10, Rand 3, Platte 3, Relief 2, Ecke 2: Platte 26 × 16 mit Rundecken
const R20 = teil(rechteck(0, 0, 20, 10));
const vRecht = (26 * 16 - (4 - Math.PI) * 4) * 3 + 200 * 2;
// Knauf an 50 × 30 (Platte 56 × 36): Stiel r 10, Kragen bis R = min(56, 36)/2 − 1 = 17 → 7 hoch (≤ 30/2), Stiel 23
const R50 = teil(rechteck(0, 0, 50, 30));
const vKnaufGriff = Math.PI * 100 * 23 + (Math.PI * 7 * (100 + 170 + 289)) / 3;
const vKnauf = (56 * 36 - (4 - Math.PI) * 4) * 3 + 1500 * 2 + vKnaufGriff;

await test("Geometrie rein: Platte, Höhen, Volumen analytisch; Knauf mit 45°-Kragen; zu dicker Griff wird begrenzt", () => {
  const g = stempelGeometrie(R20, masse());
  assert.deepEqual([g.platte.breite, g.platte.tiefe, g.platte.ecke], [26, 16, 2]);
  assert.deepEqual(g.z, { platte: 0, relief: 3, oben: 5 });
  nah(g.flaecheMotiv, 200, 1e-12);
  nah(g.volumen, vRecht, 1e-9);
  const k = stempelGeometrie(R50, masse({ griff: "knauf" }));
  assert.deepEqual(k.griff && [k.griff.radius, k.griff.kragen, k.griff.kragenRadius, k.griff.stiel], [10, 7, 17, 23]);
  assert.deepEqual(k.z, { platte: 30, relief: 33, oben: 35 });
  nah(k.volumen, vKnauf, 1e-9);
  assert.ok(k.hinweise.some((h) => /Stützen/.test(h)));
  // Griff breiter als die Platte (26 × 16): auf Ø 14 begrenzt (halbe kurze Seite 8 − 1), Kragen 0, mit Hinweis
  const eng = stempelGeometrie(R20, masse({ griff: "knauf" }));
  assert.deepEqual(eng.griff && [eng.griff.radius, eng.griff.kragen, eng.griff.stiel], [7, 0, 30]);
  nah(eng.volumen, vRecht + Math.PI * 49 * 30, 1e-9);
  assert.ok(eng.hinweise.some((h) => /Griff auf Ø 14 mm begrenzt/.test(h)));
  // Platte kleiner als Ø 6: ohne Griff
  const winzig = stempelGeometrie(teil(rechteck(0, 0, 2, 2)), masse({ griff: "knauf", rand: 1 }));
  assert.equal(winzig.griff, null);
  assert.equal(winzig.z.platte, 0);
  // rund: Radius = weitester Motivpunkt + Rand
  const r = stempelGeometrie(teil(rechteck(0, 0, 20, 20)), masse({ form: "rund" }));
  nah(r.platte.breite, 2 * (Math.SQRT2 * 10 + 3), 1e-9);
  nah(r.volumen, Math.PI * (Math.SQRT2 * 10 + 3) ** 2 * 3 + 400 * 2, 1e-9);
  // Hinweise: Relief außerhalb 0,6–3, Rand unter 2
  const h = stempelGeometrie(R20, masse({ relief: 4, rand: 1 })).hinweise.join(" ");
  assert.match(h, /außerhalb/);
  assert.match(h, /Rand 1 mm/);
});

// Regressionen
await test("Vorgaben (Knauf Ø20) mit kleinem Text „HI“ Höhe 8 bauen ohne Fehler – Griff begrenzt", async () => {
  const font = await schriftAusDaten(testTtf({ familie: "Formwerk Test", stil: "Regular" }));
  const v = stempelVorgaben();
  const k = textKontur(font, "HI", { hoehe: v.hoehe }).kontur;
  const g = stempelGeometrie(k, v);
  // Text 750 × 700 Einheiten · 8/700 → 8,571 × 8; Platte 14,571 × 14 → halbe kurze Seite 7 − 1 = 6
  nah(g.platte.tiefe, 14, 1e-9);
  assert.equal(g.griff?.radius, 6);
  assert.ok(g.hinweise.some((h) => /Griff auf Ø 12 mm begrenzt/.test(h)));
});
await test("Eckradius so begrenzt, dass die Motiv-Hülle auf der Platte bleibt (rand ≥ e·(1 − 1/√2))", () => {
  const null0 = stempelGeometrie(R20, masse({ rand: 0, ecke: 5 }));
  assert.equal(null0.platte.ecke, 0);
  assert.ok(null0.hinweise.some((h) => /Plattenecke/.test(h)));
  nah(null0.volumen, 200 * 3 + 200 * 2, 1e-9);
  const eins = stempelGeometrie(R20, masse({ rand: 1, ecke: 5 }));
  const e = 1 / (1 - Math.SQRT1_2);
  nah(eins.platte.ecke, e, 1e-12);
  nah(eins.volumen, (22 * 12 - (4 - Math.PI) * e * e) * 3 + 200 * 2, 1e-9);
  assert.equal(stempelGeometrie(R20, masse({ rand: 3, ecke: 2 })).platte.ecke, 2);
});
await test("zarte Striche auch neben zu feinen; übersprungene Prüfung ist eine Warnung", () => {
  const zwei = normalisieren([...teil(rechteck(-5, -5, -4.7, 5)), ...teil(rechteck(2, -5, 3, 5))]);
  const r = stempelPruefen(zwei, PLATTE(14, 16), G);
  assert.equal(r.stufe, "zu_fein");
  assert.deepEqual(r.befunde.map((b) => b.art).sort(), ["steg", "zart"]);
  const viele: Ring = Array.from({ length: 60_001 }, (_, i): P2 => [10 * Math.cos((2 * Math.PI * i) / 60_001), 10 * Math.sin((2 * Math.PI * i) / 60_001)]);
  const u = stempelPruefen([{ aussen: viele, loecher: [] }], null, G);
  assert.equal(u.stufe, "warnung");
  assert.equal(u.uebersprungen, true);
  assert.ok(u.hinweise.some((h) => /übersprungen/.test(h)));
});
await test("grobes Raster behält das Seitenverhältnis (Höhe exakt, Pixel nicht quadratisch)", () => {
  const u = bildUmriss({ breite: 100, hoehe: 3, grau: new Float32Array(300) }, { breite: 100, schwelle: 0.5, invertieren: false, aufloesung: 0.1 });
  assert.deepEqual([u.px, u.py], [10, 2]);
  const g = grenzen(u.kontur)!;
  nah(g.max[1] - g.min[1], 3, 1e-9, "Höhe");
  nah(g.max[0] - g.min[0], 100, 1e-9, "Breite");
  // ganz dunkel: Rechteck minus vier Eckschnitte à ⅛ Pixel (10 × 1,5 mm)
  nah(flaeche(u.kontur), 300 - 4 * (1 / 8) * 10 * 1.5, 1e-6);
});

await test("SVG – getrennte, überlappende Formen vereinigen sich (je Element even-odd, Loch im Pfad bleibt)", () => {
  // Quadrat 20 × 20 und Kreis r 3 darin (zwei Elemente): volles Quadrat, kein Loch
  const voll = svgUmriss(`<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 0 20 20"><rect width="20" height="20"/><circle cx="10" cy="10" r="3"/></svg>`);
  nah(flaeche(voll.kontur), 400, 1e-9);
  assert.equal(voll.kontur[0].loecher.length, 0);
  // Zwei Rechtecke überlappen 10 × 10: Vereinigung 2 · 400 − 100
  const zwei = svgUmriss(`<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="30mm" viewBox="0 0 30 30"><rect width="20" height="20"/><rect x="10" y="10" width="20" height="20"/></svg>`);
  nah(flaeche(zwei.kontur), 700, 1e-9);
  // Ein Pfad mit zwei Teilpfaden bleibt Rahmen mit Loch
  const rahmen = svgUmriss(`<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 0 20 20"><path d="M0 0H20V20H0Z M5 5H15V15H5Z"/></svg>`);
  nah(flaeche(rahmen.kontur), 300, 1e-9);
});
await test("leeres Motiv nennt das Feld der Quelle", () => {
  for (const feld of ["text", "bild", "kontur"])
    assert.throws(() => stempelGeometrie([], masse(), feld), (e: unknown) => e instanceof StempelFehler && e.feld === feld);
});
await test("Spaltprüfung gegen die runde Plattenecke – Motivecke am Eckbogen meldet einen Spalt", () => {
  const g = stempelGeometrie(R20, masse({ rand: 1, ecke: 5 }));
  nah(flaeche(g.platte.kontur), 22 * 12 - (4 - Math.PI) * g.platte.ecke ** 2, 0.1, "Umriss ≈ Rundrechteck (Sehnen innen)");
  const r = stempelPruefen(g.motiv, g.platte.kontur, { minSteg: 0, minSpalt: 0.9 });
  assert.ok(r.befunde.some((b) => b.art === "spalt"), JSON.stringify(r.befunde.map((b) => b.text)));
});

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);

async function bauePruefe(motiv: Kontur2D, p: StempelMasse, soll: { volumen: number; min: number[]; max: number[] }) {
  const geo = stempelGeometrie(motiv, p);
  nah(geo.volumen, soll.volumen, 1e-9 * soll.volumen, "Soll-Volumen der Geometrie");
  const b = await stempelBauen(kern, geo, { belegen: () => {} });
  const info = await kern.anfrage("info", { handle: b.handle });
  assert.equal(info.gueltig, true, "gültiger Körper");
  assert.equal(info.koerper, 1, "ein Körper");
  nah(info.volumen, soll.volumen, 1e-6 * soll.volumen, "Volumen");
  for (let i = 0; i < 3; i++) {
    nah(info.min[i], soll.min[i], 1e-5, `min[${i}]`);
    nah(info.max[i], soll.max[i], 1e-5, `max[${i}]`);
  }
  const netz = await stempelNetzPruefen(kern, b.handle);
  assert.equal(netz.geschlossen, true, `Netz geschlossen (offen ${netz.offeneKanten}, mehrfach ${netz.mehrfachKanten}, falsch ${netz.falscheKanten})`);
  assert.equal(netz.falscheKanten, 0, "Windung einheitlich");
  assert.ok(netz.volumen > 0, "Windung außen (vorzeichenbehaftetes Volumen > 0)");
  nah(netz.volumen, info.volumen, 2e-3 * info.volumen, "Netzvolumen ≈ Körper");
  return { geo, b, info };
}

await test("Kern: Rechteck-Stempel ohne Griff – Volumen, Hülle, Höhe, Windung außen", async () => {
  await bauePruefe(R20, masse(), { volumen: vRecht, min: [-13, -8, 0], max: [13, 8, 5] });
});

await test("Kern: Knauf (Stiel + 45°-Kragen als Drehkörper) – Volumen analytisch, Gesamthöhe 35", async () => {
  await bauePruefe(R50, masse({ griff: "knauf" }), { volumen: vKnauf, min: [-28, -18, 0], max: [28, 18, 35] });
});

await test("Kern: runde Platte – Volumen π·R²·t + A·h", async () => {
  const R = Math.SQRT2 * 10 + 3;
  await bauePruefe(teil(rechteck(0, 0, 20, 20)), masse({ form: "rund" }), { volumen: Math.PI * R * R * 3 + 400 * 2, min: [-R, -R, 0], max: [R, R, 5] });
});

await test("Kern: Spiegelung am Körper – Schwerpunkt der Reliefoberseite liegt gespiegelt", async () => {
  const k = teil(L);
  const { b } = await bauePruefe(k, masse({ rand: 3 }), { volumen: (16 * 16 - (4 - Math.PI) * 4) * 3 + 36 * 2, min: [-8, -8, 0], max: [8, 8, 5] });
  // Lesbar (mittig): Schwerpunkt x der L-Fläche
  const m = mittig(k);
  const sx = (r: Ring) => r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + (x + x2) * (x * y2 - x2 * y); }, 0) / (6 * ringFlaeche(r));
  const lesbar = sx(m[0].aussen);
  assert.ok(lesbar < -1, `lesbar links schwer (${lesbar})`);
  const netz = await kern.anfrage("tessellieren", { handle: b.handle, qualitaet: "export" });
  let a = 0, ax = 0;
  for (let i = 0; i < netz.indizes.length; i += 3) {
    const p = [0, 1, 2].map((q) => [...netz.positionen.subarray(3 * netz.indizes[i + q], 3 * netz.indizes[i + q] + 3)]);
    if (!p.every((x) => Math.abs(x[2] - 5) < 1e-4)) continue;
    const fl = ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
    assert.ok(fl > 0, "Oberseite zeigt nach oben (Windung)");
    a += fl;
    ax += (fl * (p[0][0] + p[1][0] + p[2][0])) / 3;
  }
  nah(a, 36, 1e-3, "Fläche der Reliefoberseite");
  nah(ax / a, -lesbar, 1e-3, "Schwerpunkt gespiegelt");
});

await test("Kern: Kontur mit Loch („O“) – Loch bleibt im Relief offen, Volumen (A_außen − A_Loch)·h, Netz geschlossen", async () => {
  const o = teil(rechteck(0, 0, 10, 14), [rechteck(2, 2, 6, 12)]);
  await bauePruefe(o, masse(), { volumen: (16 * 20 - (4 - Math.PI) * 4) * 3 + (140 - 40) * 2, min: [-8, -10, 0], max: [8, 10, 5] });
});

await test("Kern: Text „HI“ (Testschrift, Versalhöhe 7) – Fläche aus den Glyphen, Volumen, Höhe", async () => {
  const font = await schriftAusDaten(testTtf({ familie: "Formwerk Test", stil: "Regular" }));
  const satz = textKontur(font, "HI", { hoehe: 7 });
  const s = 7 / 700;
  nah(flaeche(satz.kontur), (FLAECHE.H + FLAECHE.I()) * s * s, 1e-9, "Glyphenfläche");
  // H 50…550, I ab Vorschub 600: 700…800 → 750 × 700 Einheiten
  const b = 750 * s + 6, t = 7 + 6;
  await bauePruefe(satz.kontur, masse(), { volumen: (b * t - (4 - Math.PI) * 4) * 3 + 24 * 2, min: [-b / 2, -t / 2, 0], max: [b / 2, t / 2, 5] });
});

await test("Kern – Motiv mit Loch („O“): Volumen (A_außen − A_Loch)·h, Windung auch im Loch außen", async () => {
  const o = teil(rechteck(0, 0, 10, 14), [rechteck(3, 3, 7, 11)]);
  await bauePruefe(o, masse(), { volumen: (16 * 20 - (4 - Math.PI) * 4) * 3 + (140 - 32) * 2, min: [-8, -10, 0], max: [8, 10, 5] });
});
await test("Kern – runde Platte mit Knauf", async () => {
  const R = Math.SQRT2 * 15 + 3, r = 10, halb = R - 1, kragen = Math.min(halb - r, 15), RK = r + kragen;
  const griff = Math.PI * r * r * (30 - kragen) + (Math.PI * kragen * (r * r + r * RK + RK * RK)) / 3;
  await bauePruefe(teil(rechteck(0, 0, 30, 30)), masse({ form: "rund", griff: "knauf" }), { volumen: Math.PI * R * R * 3 + 900 * 2 + griff, min: [-R, -R, 0], max: [R, R, 35] });
});
await test("Kern: Bild-Stempel Schachbrett – 32 Felder als ein Körper, Volumen analytisch", async () => {
  const u = bildUmriss(SCHACH, { breite: 64, schwelle: 0.5, invertieren: false });
  // Hülle der dunklen Felder: das ganze Bild 64 × 64 mm, Platte 70 × 70
  await bauePruefe(u.kontur, masse(), { volumen: (70 * 70 - (4 - Math.PI) * 4) * 3 + 32 * feldSoll(0.25) * 2, min: [-35, -35, 0], max: [35, 35, 5] });
});

// ── 3. Erzeuger-Rahmen: der echte Befehl (Panel/Fern), Skript-Beispiele, Parameter ändern, Speichern ────────
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { createRequire } = await import("node:module");
const Z = await import("../src/app/zustand.ts");
const R = await import("../src/befehle/rahmen.ts");
const B = await import("../src/befehle/register.ts");
const A = await import("../src/erzeuger/ablauf.ts");
const S = await import("../src/stempel/befehl.ts");
const SC = await import("../src/text/schriften.ts");
const { STEMPEL_SKRIPT } = await import("../src/stempel/skript.ts");
const { antwortAuslegen } = await import("../src/fern/antwort.ts");
type SkriptAntwort = import("../src/fern/protokoll.ts").SkriptAntwort;
// Schriften: nur die Testschrift (wie scripts/text-test.ts)
const ordner = await mkdtemp(join(tmpdir(), "formwerk-stempel-"));
await writeFile(join(ordner, "FormwerkTest.ttf"), testTtf({ familie: "Formwerk Test", stil: "Regular" }));
const sc = createRequire(import.meta.url)("../electron/schriften.cjs") as { schriftenEinlesen(o: { ordner: string[] }): Promise<never> };
const { readFile } = await import("node:fs/promises");
SC.schriftQuelleSetzen({ liste: () => sc.schriftenEinlesen({ ordner: [ordner] }), lesen: async (p: string) => new Uint8Array(await readFile(p)) });
await SC.schriftenEinlesen();
Z.kernSetzen(kern);
if (!B.befehl(S.STEMPEL_BEFEHL)) B.befehlAnmelden(S.STEMPEL_KATALOG);
S.stempelAnmelden();
S.stempelAnmelden(); // zweimal: nichts doppelt
if (!B.befehl("erzeuger.bearbeiten")) B.befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Parameter ändern", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "", suchbegriffe: [] });
A.erzeugerBearbeitenAnmelden();

const objekte = () => [...Z.zustand.peek().szene.objekte.values()].filter((o) => o.art === "koerper");
const leeren = () => Z.uebernehmen("Leeren", { szene: { ...Z.zustand.peek().szene, objekte: new Map() }, auswahl: { objekte: [], teile: [] } });
async function warte(f: () => boolean, text: string) {
  const ende = Date.now() + 60000;
  while (!f()) {
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung ${text}: ${R.meldung.peek()?.text}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
let letzteInfo: string[] = [];
async function bedienen(id: string, texte: SkriptAntwort[], quelle: "nutzer" | "fern" = "fern") {
  const lauf = R.starten(id, { quelle });
  for (const text of texte) {
    await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Anforderung");
    const frage = R.anforderung.peek();
    if (process.env.STEMPEL_DEBUG) console.log("FRAGE", text, frage?.abgelehnt, R.infoZeilen(frage?.info).map((z) => z.wert).join(" | "));
    assert.ok(frage, `${id} vorzeitig beendet: ${R.meldung.peek()?.text}`);
    letzteInfo = R.infoZeilen(frage.info).map((z) => `${z.name ?? ""}: ${z.wert}`);
    const a = antwortAuslegen(text, frage);
    assert.ok(a.ok, JSON.stringify(a));
    if (quelle === "fern") frage.beantworten(a.antwort);
    else R.antworten(a.antwort);
    await warte(() => R.anforderung.peek() !== frage || !R.aktiv.peek(), "Antwort");
  }
  const r = await lauf;
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r)} – ${R.meldung.peek()?.text ?? ""}`);
  assert.ok(!r.abgelehnt, JSON.stringify(r));
  return r;
}
const volumenVon = async (h: number) => (await kern.anfrage("info", { handle: h })).volumen;
async function huellePruefen(h: number, min: number[], max: number[]) {
  const i = await kern.anfrage("info", { handle: h });
  for (let k = 0; k < 3; k++) {
    nah(i.min[k], min[k], 1e-5, `min[${k}]`);
    nah(i.max[k], max[k], 1e-5, `max[${k}]`);
  }
}

await test("Katalog „Stempel“ in der Gruppe Erzeuger, Skript-Hilfe mit ≥ 2 Beispielen", () => {
  const b = B.befehl(S.STEMPEL_BEFEHL)!;
  assert.equal(b.gruppe, "erzeuger");
  assert.ok(b.ausfuehren, "Ausführung angemeldet");
  assert.ok(STEMPEL_SKRIPT.beispiele.length >= 2);
});

await test("alle Skript-Beispiele über den echten Befehl – Volumen und Hülle analytisch", async () => {
  for (const b of STEMPEL_SKRIPT.beispiele) {
    leeren();
    await bedienen(S.STEMPEL_BEFEHL, b.antworten);
    const os = objekte();
    assert.equal(os.length, b.erwartet!.neu);
    nah(await volumenVon(os[0].handle), b.erwartet!.volumen!, 1e-6 * b.erwartet!.volumen!, b.ergebnis);
    await huellePruefen(os[0].handle, b.erwartet!.min!, b.erwartet!.max!);
    assert.equal(os[0].erzeuger?.art, "stempel");
    assert.ok(os[0].name.startsWith("Stempel „Testbild Schachbrett“"), os[0].name);
  }
});

const RELIEF1 = 32 * feldSoll(0.25);
await test("Parameter ändern (Relief 3) behält die ID, ein Undo nimmt es zurück, Redo bringt es wieder", async () => {
  const alt = objekte()[0];
  const v0 = await volumenVon(alt.handle);
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } });
  await bedienen("erzeuger.bearbeiten", ["relief=3", "fertig"]);
  const neu = objekte()[0];
  assert.equal(neu.id, alt.id);
  assert.equal(neu.erzeuger!.parameter.relief, 3);
  nah(await volumenVon(neu.handle), v0 + RELIEF1, 1e-6 * v0, "ein mm mehr Relief");
  await huellePruefen(neu.handle, [-35, -35, 0], [35, 35, 6]);
  Z.rueckgaengig();
  nah(await volumenVon(objekte()[0].handle), v0, 1e-6 * v0);
  Z.wiederholen();
  assert.equal(objekte()[0].erzeuger!.parameter.relief, 3);
});

await test("Esc nach Änderung lässt die Szene unverändert", async () => {
  const vorher = Z.zustand.peek().szene;
  const lauf = R.starten(S.STEMPEL_BEFEHL);
  await warte(() => !!R.anforderung.peek(), "Frage");
  const f = R.anforderung.peek();
  R.antworten({ art: "feld", feld: "relief", wert: 1 });
  await warte(() => R.anforderung.peek() !== f && !!R.anforderung.peek(), "neue Frage");
  R.abbrechen("Test-Esc");
  await lauf;
  assert.equal(Z.zustand.peek().szene, vorher);
});

await test("Text-Stempel „HI“ mit der Testschrift – Fläche der Glyphen, Platte, kein Griff", async () => {
  leeren();
  await bedienen(S.STEMPEL_BEFEHL, ["text=HI", "schrift=Formwerk Test Regular", "griff=ohne", "7 2", "fertig"]);
  assert.ok(letzteInfo.some((z) => /Motiv: 7,5 × 7 mm/.test(z)), letzteInfo.join("\n"));
  const o = objekte()[0];
  const s = 7 / 700, b = 750 * s + 6, t = 7 + 6;
  nah(await volumenVon(o.handle), (b * t - (4 - Math.PI) * 4) * 3 + 24 * 2, 1e-5, "Volumen");
  await huellePruefen(o.handle, [-b / 2, -t / 2, 0], [b / 2, t / 2, 5]);
  assert.ok(o.name.startsWith("Stempel „HI“"), o.name);
});

await test("Bild über Pfad (Haken) – zu feine Linie steht in Meldung und Plan, gebaut wird trotzdem", async () => {
  leeren();
  // 100 × 50 px auf 50 mm (0,5 mm/px): Block 40 × 20 px und eine Linie 1 px (0,5 mm) breit, 30 px lang
  const grau = new Float32Array(100 * 50).fill(1);
  for (let j = 10; j < 30; j++) for (let i = 10; i < 50; i++) grau[j * 100 + i] = 0;
  for (let j = 10; j < 40; j++) grau[j * 100 + 70] = 0;
  S.stempelHaken.lesen = async (pfad) => ({ name: pfad.split("/").pop()!, pfad, daten: new Uint8Array(0) });
  S.stempelHaken.dekodieren = async (d) => ({ breite: 100, hoehe: 50, grau, name: d.name, pfad: d.pfad, quelle: { breite: 100, hoehe: 50 } });
  try {
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=bild", "bild=/tmp/linie.png", "griff=ohne", "50 2", "fertig"], "nutzer"); // der Nutzer tippt den Pfad
    // Die Info der Frage kennt das Bild erst nach dem ersten Bau; beim Übernehmen steht der Befund in der Meldung
    assert.match(R.meldung.peek()?.text ?? "", /1 Strich unter 0,9 mm fallen im Druck weg/);
    // … und im Plan, sobald das Bild geladen ist (nächste Frage)
    const pl = S.stempelPlan({ ...stempelVorgaben(), quelle: "bild", bild: "/tmp/linie.png", breite: 50, griff: "ohne" });
    assert.ok(pl.ok && pl.info!.some((z) => z.name === "Zu fein" && /Strich zu fein: 0,\d+ mm < 0,9 mm/.test(z.wert)), JSON.stringify(pl));
    const o = objekte()[0];
    assert.ok(o.name.startsWith("Stempel „linie.png“"), o.name);
    const i = await kern.anfrage("info", { handle: o.handle });
    assert.ok(i.gueltig && i.koerper === 1);
  } finally {
    S.stempelHaken.lesen = undefined;
    S.stempelHaken.dekodieren = undefined;
  }
});

await test("SVG-Kontur über Pfad – Rahmen 40 × 20 mit Loch, auf 40 mm, Volumen analytisch", async () => {
  leeren();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40"><path d="M0 0H80V40H0Z M20 10H60V30H20Z"/></svg>`;
  S.stempelHaken.lesen = async (pfad, endungen) => {
    assert.deepEqual([...endungen], [".svg"]);
    return { name: "rahmen.svg", pfad, daten: new TextEncoder().encode(svg) };
  };
  try {
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=kontur", "kontur=/tmp/rahmen.svg", "griff=ohne", "40 2", "fertig"], "nutzer");
    const o = objekte()[0];
    nah(await volumenVon(o.handle), (46 * 26 - (4 - Math.PI) * 4) * 3 + 600 * 2, 1e-5);
    await huellePruefen(o.handle, [-23, -13, 0], [23, 13, 5]);
    // Kontur wie Bild: ein falscher Pfad wird beim Plan abgelehnt
    const p = S.stempelPlan({ ...stempelVorgaben(), quelle: "kontur", kontur: "/tmp/x.png" });
    assert.ok(!p.ok && p.feld === "kontur");
  } finally {
    S.stempelHaken.lesen = undefined;
  }
});

await test("Prüfungs-Cache folgt dem Eckradius – Rand 1, Ecke 0 → 3 bringt die Spaltwarnung", async () => {
  leeren();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><path d="M0 0H40V20H0Z"/></svg>`;
  S.stempelHaken.lesen = async (pfad) => ({ name: "block.svg", pfad, daten: new TextEncoder().encode(svg) });
  try {
    // Die Datei hat der Nutzer gewählt (Lauf des Nutzers) – danach liest sie auch der Fern-Lauf
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=kontur", "kontur=/tmp/block.svg", "griff=ohne", "30 1", "fertig"], "nutzer");
    leeren();
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=kontur", "kontur=/tmp/block.svg", "griff=ohne", "rand=1", "ecke=0", "40 2", "fertig"]);
    const plan = (ecke: number) => S.stempelPlan({ ...stempelVorgaben(), quelle: "kontur", kontur: "/tmp/block.svg", breite: 40, griff: "ohne", rand: 1, ecke });
    const spalt = (pl: ReturnType<typeof plan>) => !!pl.ok && !!pl.plan?.stand && pl.plan.stand.pruefung.befunde.length > 0;
    const p0 = plan(0), p3 = plan(3);
    assert.ok(p0.ok && p3.ok, JSON.stringify([p0, p3]));
    assert.ok(!spalt(p0), JSON.stringify(p0));
    // Ecke 3 bei Rand 1: die Rundecke rückt bis (3 − 1)·(1 − 1/√2) ≈ 0,59 mm an die Motivecke heran (< 0,9)
    assert.ok(spalt(p3), JSON.stringify(p3));
  } finally {
    S.stempelHaken.lesen = undefined;
  }
});

// Ein Lauf, der an Enter scheitert: bis zur Frage danach bedienen, ihren Grund zurückgeben, abbrechen
async function scheitert(id: string, texte: SkriptAntwort[], quelle: "nutzer" | "fern" = "fern"): Promise<string> {
  const lauf = R.starten(id, { quelle });
  try {
    for (const text of texte) {
      await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Anforderung");
      const frage = R.anforderung.peek();
      assert.ok(frage, `${id} vorzeitig beendet: ${R.meldung.peek()?.text}`);
      const a = antwortAuslegen(text, frage);
      assert.ok(a.ok, JSON.stringify(a));
      if (quelle === "fern") frage.beantworten(a.antwort);
      else R.antworten(a.antwort);
      await warte(() => R.anforderung.peek() !== frage || !R.aktiv.peek(), "Antwort");
    }
    await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Frage nach Enter");
    return R.anforderung.peek()?.abgelehnt?.grund ?? `nicht abgelehnt (${R.aktiv.peek() ? "läuft" : `beendet: ${R.meldung.peek()?.text ?? ""}`})`;
  } finally {
    R.abbrechen("nutzer");
    await lauf;
  }
}

await test("Dateien nur vom Nutzer: per Fern – so spielen auch Rezepte ab, etwa eines aus einer fremden Datei – liest der Stempel weder Bild noch SVG, die der Nutzer nicht selbst gewählt hat (Grund an Enter mit vollem Pfad und dem Weg zur Freigabe, keine Datei angefasst, nichts gebaut); Testbilder gehen; was der Nutzer gewählt hat, geht auch per Fern (über einen Neustart: rezept-test)", async () => {
  leeren();
  const gelesen: string[] = [];
  const grau = new Float32Array(100 * 50).fill(1);
  for (let j = 10; j < 30; j++) for (let i = 10; i < 50; i++) grau[j * 100 + i] = 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><path d="M0 0H40V20H0Z"/></svg>`;
  S.stempelHaken.lesen = async (pfad, endungen) => {
    gelesen.push(pfad);
    return { name: pfad.split("/").pop()!, pfad, daten: endungen.includes(".svg") ? new TextEncoder().encode(svg) : new Uint8Array(0) };
  };
  S.stempelHaken.dekodieren = async (d) => ({ breite: 100, hoehe: 50, grau, name: d.name, pfad: d.pfad, quelle: { breite: 100, hoehe: 50 } });
  try {
    for (const [antworten, pfad, motiv, feld] of [
      [["quelle=bild", "bild=/tmp/fremd-bild-ä.png", "griff=ohne", "50 2", "fertig"], "/tmp/fremd-bild-ä.png", "Bild", "Bild"],
      [["quelle=kontur", "kontur=/tmp/fremd-kontur.svg", "griff=ohne", "40 2", "fertig"], "/tmp/fremd-kontur.svg", "Kontur", "SVG-Datei"],
    ] as const) {
      const grund = await scheitert(S.STEMPEL_BEFEHL, [...antworten]);
      // Der volle Pfad – gemerkt wird er Zeichen für Zeichen, der Name allein hülfe nicht – und wie man ihn freigibt
      assert.ok(grund.includes(`„${pfad}“ nicht gelesen:`), grund);
      assert.ok(grund.includes(`Stempel öffnen (Befehlssuche „Stempel“), Motiv „${motiv}“, bei „${feld}“ auf „Wählen …“ und diese Datei nehmen`), grund);
    }
    assert.deepEqual(gelesen, [], "eine Datei aus einem fremden Lauf wurde gelesen");
    assert.equal(objekte().length, 0, "gebaut");
    // Eingebaute Testbilder brauchen keine Datei
    await bedienen(S.STEMPEL_BEFEHL, STEMPEL_SKRIPT.beispiele[0].antworten);
    assert.equal(objekte().length, 1, "Testbild");
    // Der Nutzer wählt die Datei (Lauf des Nutzers): gelesen – danach geht derselbe Pfad auch per Fern
    leeren();
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=bild", "bild=/tmp/eigen.png", "griff=ohne", "50 2", "fertig"], "nutzer");
    assert.deepEqual([gelesen, objekte().length], [["/tmp/eigen.png"], 1]);
    leeren();
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=bild", "bild=/tmp/eigen.png", "griff=ohne", "60 2", "fertig"]);
    assert.equal(objekte().length, 1, "per Fern gebaut");
  } finally {
    S.stempelHaken.lesen = undefined;
    S.stempelHaken.dekodieren = undefined;
  }
});

await test("Pfad nur aus den Parametern eines geladenen Teils: der Nutzer-Lauf liest ihn, merkt ihn aber nicht dauerhaft – getippter oder gewählter Pfad wird gemerkt", async () => {
  leeren();
  const G = await import("../src/stempel/gewaehlt.ts");
  const grau = new Float32Array(100 * 50).fill(1);
  for (let j = 10; j < 30; j++) for (let i = 10; i < 50; i++) grau[j * 100 + i] = 0;
  const gelesen: string[] = [];
  S.stempelHaken.lesen = async (pfad) => (gelesen.push(pfad), { name: pfad.split("/").pop()!, pfad, daten: new Uint8Array(0) });
  S.stempelHaken.dekodieren = async (d) => ({ breite: 100, hoehe: 50, grau, name: d.name, pfad: d.pfad, quelle: { breite: 100, hoehe: 50 } });
  try {
    // Ein Teil mit Stempel-Parametern, dessen Pfad der Nutzer nie selbst gewählt hat (wie aus einem fremden Projekt)
    await bedienen(S.STEMPEL_BEFEHL, ["quelle=bild", "bild=/tmp/start.png", "griff=ohne", "50 2"], "nutzer");
    const alt = objekte()[0];
    const fremd = "/tmp/fremdes-projekt-bild.png";
    const o = Z.zustand.peek().szene.objekte;
    Z.uebernehmen("Fremder Pfad", { szene: { ...Z.zustand.peek().szene, objekte: new Map(o).set(alt.id, { ...alt, erzeuger: { ...alt.erzeuger!, parameter: { ...alt.erzeuger!.parameter, bild: fremd } } }) }, auswahl: { objekte: [alt.id], teile: [] } });
    assert.equal(G.selbstGewaehlt(fremd), false, "Ausgangslage");
    // Nutzer-Lauf ohne Änderung des Pfads: gelesen (er sieht ihn im Panel), aber nicht gemerkt
    await bedienen("erzeuger.bearbeiten", ["relief=3", "fertig"], "nutzer");
    assert.ok(gelesen.includes(fremd), "im Nutzer-Lauf gelesen");
    assert.equal(G.selbstGewaehlt(fremd), false, "aus den Parametern gelesen: nicht gemerkt");
    // Ein Wert im Panel ändern und abbrechen: der Pfad bleibt ungemerkt
    const lauf = R.starten("erzeuger.bearbeiten", { quelle: "nutzer" });
    await warte(() => !!R.anforderung.peek(), "Frage");
    const f = R.anforderung.peek();
    R.antworten({ art: "feld", feld: "relief", wert: 1.5 });
    await warte(() => R.anforderung.peek() !== f && !!R.anforderung.peek(), "neue Frage");
    R.abbrechen("Test-Esc");
    await lauf;
    assert.equal(G.selbstGewaehlt(fremd), false, "nach Abbruch nicht gemerkt");
    // Getippt (anderer Pfad im Feld) bzw. gewählt: gemerkt
    await bedienen("erzeuger.bearbeiten", ["bild=/tmp/getippt.png", "fertig"], "nutzer");
    assert.equal(G.selbstGewaehlt("/tmp/getippt.png"), true, "getippt");
    assert.equal(G.selbstGewaehlt(fremd), false, "der fremde bleibt ungemerkt");
  } finally {
    S.stempelHaken.lesen = undefined;
    S.stempelHaken.dekodieren = undefined;
  }
});

await test("Gemerkte Dateien: höchstens 100 Pfade – der am längsten nicht gelesene fällt zuerst weg, ein erneut gelesener rückt nach hinten; Leeres, Überlanges und Pfade mit Steuerzeichen merkt Formwerk nicht", async () => {
  const G = await import("../src/stempel/gewaehlt.ts");
  const p = (i: number) => `/tmp/gemerkt-${i}.png`;
  for (let i = 0; i < G.GEWAEHLT_HOECHSTENS; i++) G.gewaehltMerken(p(i));
  assert.ok(G.selbstGewaehlt(p(0)) && G.selbstGewaehlt(p(99)), "100 passen");
  G.gewaehltMerken(p(0)); // erneut gelesen – rückt nach hinten
  G.gewaehltMerken(p(100)); // der 101.: der am längsten nicht gelesene (jetzt p(1)) fällt weg
  assert.deepEqual([0, 1, 2, 100].map((i) => G.selbstGewaehlt(p(i))), [true, false, true, true]);
  for (const schlecht of ["", "/tmp/a\nb.png", `/tmp/${"x".repeat(5000)}.png`]) {
    G.gewaehltMerken(schlecht);
    assert.equal(G.selbstGewaehlt(schlecht), false, JSON.stringify(schlecht.slice(0, 24)));
  }
  assert.ok(G.selbstGewaehlt(p(2)), "nichts verdrängt");
});

await test("Speichern/Laden bewahrt die Parameter; Bearbeiten nach dem Laden", async () => {
  leeren();
  await bedienen(S.STEMPEL_BEFEHL, STEMPEL_SKRIPT.beispiele[0].antworten);
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const alt = objekte()[0];
  const szene = await projektLesen(await projektSchreiben(Z.zustand.peek()));
  Z.laden(alsZustand(szene));
  const geladen = objekte()[0];
  assert.equal(geladen.id, alt.id);
  assert.deepEqual(geladen.erzeuger, alt.erzeuger);
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [geladen.id], teile: [] } });
  await bedienen("erzeuger.bearbeiten", ["platte=4", "fertig"]);
  nah(await volumenVon(objekte()[0].handle), STEMPEL_SKRIPT.beispiele[0].erwartet!.volumen! + (70 * 70 - (4 - Math.PI) * 4), 1e-4);
});
await rm(ordner, { recursive: true, force: true });

await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${n} Stempel-Tests bestanden (${kernArt}).`);
