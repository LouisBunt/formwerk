// SVG-Pfad, Pol der Unzugänglichkeit und Machbarkeit – rein, ohne Kern.
// Sollwerte analytisch (Flächen, Innenkreise, Breiten aus der Geometrie, Bézier-Flächen per exakter Gauß-Quadratur),
// nie aus dem Code selbst. Abnahme: Steg 0,4 bei Düse 0,5 → nicht machbar; Spalt 0,4 bei Düse 0,5 → Warnung.
// Seit 0.8.6 (druckerfrei) prüft Formwerk mit festen Grenzen (Steg 0,4 · Spalt 0,4 · Wand 0,9); die Verfahrens-Tests
// laufen mit den früheren Grenzsätzen der 0,5er- und 1,0er-Düse als Zahlen weiter.
//   node scripts/machbarkeit-test.ts
import assert from "node:assert/strict";
import { ParamWert } from "../src/daten/schema.ts";
import { alleRinge, flaeche, type Kontur2D, KonturFehler, kreis, type P2, rechteck, ringAnzahl, ringFlaeche, SEHNEN_TOLERANZ, teil, vereinigen, versetzen } from "../src/geometrie/kontur2d.ts";
import { breitePruefen, ECKEN_FAKTOR, FESTE_GRENZEN, machbarkeit, mindestFaktor, polLabel, polLabelMit, randAbstand } from "../src/geometrie/machbarkeit.ts";
import { svgLesen, svgSchreiben, svgZahl, svgZuege } from "../src/geometrie/svg.ts";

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
const nahe = (ist: number, soll: number, abs = 1e-9, rel = 0) => Math.abs(ist - soll) <= abs + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, abs = 1e-9, rel = 0) => assert.ok(nahe(ist, soll, abs, rel), `${was}: ist ${ist}, soll ${soll}`);
const wirft = (f: () => unknown, was: string) => assert.throws(f, (e: unknown) => e instanceof KonturFehler, was);
const streifen = (b: number, l = 20, x0 = 0, y0 = 0): Kontur2D => teil(rechteck(x0, y0, x0 + l, y0 + b));
const punkteSortiert = (k: Kontur2D) => alleRinge(k).flat().map(([x, y]) => `${x},${y}`).sort();

// Grenzsätze wie früher aus den Profilen (0,96 × Düse, 1,0 × Düse, 2 Linien)
const DUESE_05 = { stegMin: 0.48, spaltMin: 0.5, minWand: 1, duese: 0.5 }; // Düse 0,5 (Linie 0,5)
const DUESE_10 = { stegMin: 0.96, spaltMin: 1, minWand: 2.1, duese: 1 }; // Düse 1,0 (Linie 1,05)
const OHNE_KLEINTEIL = { kleinteil: false } as const; // schmale Streifen haben Innenkreis-Ø < 2 (Kleinteil, weich)

// ── 1. SVG-Pfad ─────────────────────────────────────────────────────────────
await test("SVG: Zahlen mit höchstens 4 Nachkommastellen, kanonisch", () => {
  assert.equal(svgZahl(1.23456), "1.2346");
  assert.equal(svgZahl(2.5), "2.5");
  assert.equal(svgZahl(3), "3");
  assert.equal(svgZahl(-1.5), "-1.5");
  assert.equal(svgZahl(-0.00004), "0", "kein „-0“");
  assert.equal(svgZahl(-0.00005), "0", "−0,5 Rastereinheiten runden auf −0 → 0");
  assert.equal(svgZahl(0.00005), "0.0001");
  assert.equal(svgZahl(123456.78905), "123456.7891");
  assert.equal(svgZahl(0.1 + 0.2), "0.3", "Gleitkomma-Rest fällt weg");
  wirft(() => svgZahl(NaN), "NaN");
  wirft(() => svgZahl(Infinity), "unendlich");
});

await test("SVG schreiben: „M x y L … Z“ je Ring, Normalform-Kontur", () => {
  assert.equal(svgSchreiben([{ aussen: rechteck(0, 0, 10, 5), loecher: [] }]), "M 0 0 L 10 0 10 5 0 5 Z");
  assert.equal(svgSchreiben([]), "");
  const k = teil(rechteck(0, 0, 40, 40), [rechteck(10, 10, 30, 30)]);
  const t = svgSchreiben(k);
  assert.equal((t.match(/M /g) ?? []).length, 2, "Außenring und Loch");
  assert.ok(/^M [^MZ]+Z M [^MZ]+Z$/.test(t), t);
});

await test("SVG: Kontur → Pfadtext → Kontur verlustfrei (Fläche, Ringe, jede Ecke) und als ParamWert gültig", () => {
  // Quadrat mit Loch, Insel im Loch und ein Kreis-Teil (Sehnenzug, krumme Koordinaten auf dem Raster)
  const k = vereinigen(teil(rechteck(0, 0, 40, 40), [rechteck(10, 10, 30, 30)]), teil(rechteck(15, 15, 25, 25)), teil(kreis([60, 20], 7.3)));
  const text = svgSchreiben(k);
  const zurueck = svgLesen(text);
  const soll = 40 * 40 - 20 * 20 + 10 * 10 + Math.abs(ringFlaeche(kreis([60, 20], 7.3)));
  istNahe(flaeche(k), soll, "Fläche vorher", 1e-3);
  istNahe(flaeche(zurueck), flaeche(k), "Fläche nachher (rel. 1e-6)", 0, 1e-6);
  assert.equal(ringAnzahl(zurueck), ringAnzahl(k), "gleiche Ringzahl");
  assert.equal(zurueck.reduce((s, t) => s + t.loecher.length, 0), 1, "gleiche Lochzahl");
  assert.deepEqual(punkteSortiert(zurueck), punkteSortiert(k), "jede Ecke gleich (Raster 1e-4 = 4 Stellen)");
  assert.equal(svgSchreiben(svgLesen(text)).length, text.length, "zweiter Durchlauf gleich lang");
  assert.ok(ParamWert.safeParse(text).success, "schema.ts nimmt den Pfadtext als ParamWert");
});

await test("SVG lesen: M/L/H/V/Z absolut und relativ, implizites L, kompakte Zahlen", () => {
  istNahe(flaeche(svgLesen("M10 10 h 10 v 10 H 10 z")), 100, "h/v/H");
  istNahe(flaeche(svgLesen("m 0 0 l 10 0 l 0 10 l -10 0 z")), 100, "relativ");
  istNahe(flaeche(svgLesen("M0,0 10,0 10,10 0,10z")), 100, "implizites L nach M");
  istNahe(flaeche(svgLesen("M0,0L1e1,0,10,10,.5e1,10,0,10z")), 100, "1e1 und .5e1");
  const z = svgZuege("M0 0L1.5.5-.25-1e-1");
  assert.deepEqual(z, [{ punkte: [[0, 0], [1.5, 0.5], [-0.25, -0.1]], geschlossen: false }], "„1.5.5“ = 1.5 und .5; „-.25-1e-1“");
  assert.deepEqual(svgZuege("M0 0 L10 0"), [{ punkte: [[0, 0], [10, 0]], geschlossen: false }], "offener Teilpfad");
  assert.deepEqual(svgZuege("M0 0 L10 0 L10 10 Z"), [{ punkte: [[0, 0], [10, 0], [10, 10]], geschlossen: true }]);
  assert.deepEqual(svgZuege("M0 0 L10 0 10 10 0 0")[0].punkte.length, 3, "ausdrücklich zurück zum Start: Startpunkt nicht doppelt");
  // Nach Z ohne M beginnt der nächste Teilpfad am Startpunkt; relatives m nach Z bezieht sich auf ihn
  const zz = svgZuege("M0 0 L10 0 L10 10 Z L -10 0 L -10 -10 Z");
  assert.deepEqual(zz[1].punkte[0], [0, 0]);
  assert.deepEqual(svgZuege("M10 10 L20 10 L20 20 Z m5 5 l1 0 l0 1 z")[1].punkte[0], [15, 15]);
  assert.deepEqual(svgZuege(""), []);
  assert.deepEqual(svgLesen("  \n\t "), []);
  // Füllregel
  const zwei = "M0 0 L10 0 L10 10 L0 10 Z M2 2 L8 2 L8 8 L2 8 Z"; // beide gegen den Uhrzeigersinn
  istNahe(flaeche(svgLesen(zwei)), 100, "nonzero: gleich gerichtet = gefüllt");
  istNahe(flaeche(svgLesen(zwei, { regel: "evenodd" })), 64, "evenodd: Loch");
});

await test("SVG lesen: Fehler mit Stelle statt still falscher Kontur", () => {
  wirft(() => svgZuege("L 1 2"), "ohne M");
  wirft(() => svgZuege("M 1"), "Zahl fehlt");
  wirft(() => svgZuege("M 1 2 X 3"), "unbekannter Befehl");
  wirft(() => svgZuege("M1 2 Z 3"), "Zahl nach Z");
  wirft(() => svgZuege("M1 2 A 1 1 0 2 0 3 3"), "Bogen-Flag 2");
  wirft(() => svgZuege("M1 2 L 3e"), "Exponent ohne Ziffer");
  wirft(() => svgZuege("M0 0 L1 1", { toleranz: 0 }), "Toleranz 0");
  assert.throws(() => svgZuege("12"), /Stelle 1/);
});

// Exakte Fläche eines geschlossenen Pfads aus Strecken und kubischen/quadratischen Béziers: Green ½∮(x dy − y dx),
// je Stück 3-Punkt-Gauß-Legendre (exakt bis Grad 5; x·y' ist bei kubischen Kurven Grad 5)
type Stueck = P2[]; // 2 Punkte = Strecke, 3 = quadratisch, 4 = kubisch
function bez(p: Stueck, t: number): P2 {
  const s = 1 - t;
  if (p.length === 2) return [s * p[0][0] + t * p[1][0], s * p[0][1] + t * p[1][1]];
  if (p.length === 3) return [s * s * p[0][0] + 2 * s * t * p[1][0] + t * t * p[2][0], s * s * p[0][1] + 2 * s * t * p[1][1] + t * t * p[2][1]];
  const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
}
function bezAbl(p: Stueck, t: number): P2 {
  const g = p.length - 1;
  const q: Stueck = p.slice(1).map((v, i) => [g * (v[0] - p[i][0]), g * (v[1] - p[i][1])]);
  return q.length === 1 ? q[0] : bez(q, t);
}
function exakteFlaeche(stuecke: Stueck[]): number {
  const gx = [0.5 - Math.sqrt(0.15), 0.5, 0.5 + Math.sqrt(0.15)], gw = [5 / 18, 8 / 18, 5 / 18];
  let a = 0;
  for (const p of stuecke)
    for (let i = 0; i < 3; i++) {
      const [x, y] = bez(p, gx[i]), [dx, dy] = bezAbl(p, gx[i]);
      a += gw[i] * (x * dy - y * dx);
    }
  return a / 2;
}
const laenge = (stuecke: Stueck[]) => stuecke.reduce((s, p) => {
  let l = 0;
  for (let k = 0; k < 2000; k++) {
    const a = bez(p, k / 2000), b = bez(p, (k + 1) / 2000);
    l += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s + l;
}, 0);
// Abstand eines Punkts zur Kurve (dicht abgetastet, danach lokal verfeinert)
function kurvenAbstand(p: Stueck, q: P2): number {
  let best = Infinity, tb = 0;
  for (let k = 0; k <= 4000; k++) {
    const [x, y] = bez(p, k / 4000), d = Math.hypot(x - q[0], y - q[1]);
    if (d < best) [best, tb] = [d, k / 4000];
  }
  for (let h = 1 / 4000; h > 1e-12; h /= 2)
    for (const t of [tb - h, tb + h]) {
      if (t < 0 || t > 1) continue;
      const [x, y] = bez(p, t), d = Math.hypot(x - q[0], y - q[1]);
      if (d < best) [best, tb] = [d, t];
    }
  return best;
}
// Größte Abweichung Sehnenzug ↔ Kurve: Mitte jeder Sehne gegen die Kurve
const sehnenFehler = (p: Stueck, punkte: P2[]) => Math.max(...punkte.slice(1).map((b, i) => kurvenAbstand(p, [(punkte[i][0] + b[0]) / 2, (punkte[i][1] + b[1]) / 2])));

await test("SVG lesen: Q/T und C/S mit Spiegelung, Abweichung ≤ Toleranz, Fläche nach Green", () => {
  // Q (0,0)-(5,10)-(10,0), dann T: Kontrollpunkt gespiegelt an (10,0) → (15,−10)
  const q1: Stueck = [[0, 0], [5, 10], [10, 0]], q2: Stueck = [[10, 0], [15, -10], [20, 0]];
  const zq = svgZuege("M0 0 Q5 10 10 0 T20 0 L20 -10 L0 -10 Z")[0].punkte;
  const i10 = zq.findIndex((p) => p[0] === 10 && p[1] === 0), i20 = zq.findIndex((p) => p[0] === 20 && p[1] === 0);
  assert.ok(i10 > 0 && i20 > i10, "Endpunkte der Kurven liegen exakt im Zug");
  assert.ok(sehnenFehler(q1, zq.slice(0, i10 + 1)) <= SEHNEN_TOLERANZ + 1e-9, "Q: Abweichung ≤ Toleranz");
  assert.ok(sehnenFehler(q2, zq.slice(i10, i20 + 1)) <= SEHNEN_TOLERANZ + 1e-9, "T: Abweichung ≤ Toleranz");
  // Scheitel der gespiegelten Parabel bei (15, −5): der Zug kommt ihm bis auf die Sehnentoleranz nahe
  istNahe(Math.min(...zq.slice(i10, i20 + 1).map((p) => p[1])), -5, "T gespiegelt: Scheitel bei y = −5", SEHNEN_TOLERANZ);
  // Der Pfad läuft im Uhrzeigersinn (oben nach rechts, unten zurück): Betrag der vorzeichenbehafteten Fläche
  const sollQ = -exakteFlaeche([q1, q2, [[20, 0], [20, -10]], [[20, -10], [0, -10]], [[0, -10], [0, 0]]]);
  istNahe(sollQ, 200, "Gegenprobe Green: Parabelbögen heben sich auf", 1e-9);
  // Sehnenzug innerhalb der Bögen: Flächenfehler ≤ ⅔ · Toleranz · Bogenlänge (+ Raster)
  istNahe(flaeche(svgLesen("M0 0 Q5 10 10 0 T20 0 L20 -10 L0 -10 Z")), sollQ, "Fläche Q/T", (2 / 3) * SEHNEN_TOLERANZ * laenge([q1, q2]) + 1e-3);
  // C, dann S: Kontrollpunkt (10,10) an (10,0) gespiegelt → (10,−10)
  const c1: Stueck = [[0, 0], [0, 10], [10, 10], [10, 0]], c2: Stueck = [[10, 0], [10, -10], [20, -10], [20, 0]];
  const pfad = "M0 0 C0 10 10 10 10 0 S20 -10 20 0 L20 -20 L0 -20 Z";
  const zc = svgZuege(pfad, { toleranz: 0.002 })[0].punkte;
  const j10 = zc.findIndex((p) => p[0] === 10 && p[1] === 0), j20 = zc.findIndex((p) => p[0] === 20 && p[1] === 0);
  assert.ok(sehnenFehler(c1, zc.slice(0, j10 + 1)) <= 0.002 + 1e-9, "C: Abweichung ≤ 0,002");
  assert.ok(sehnenFehler(c2, zc.slice(j10, j20 + 1)) <= 0.002 + 1e-9, "S: Abweichung ≤ 0,002");
  const sollC = -exakteFlaeche([c1, c2, [[20, 0], [20, -20]], [[20, -20], [0, -20]], [[0, -20], [0, 0]]]);
  istNahe(flaeche(svgLesen(pfad, { toleranz: 0.002 })), sollC, "Fläche C/S", (2 / 3) * 0.002 * laenge([c1, c2]) + 1e-3);
  // S ohne vorheriges C: erster Kontrollpunkt = aktueller Punkt (wie Q mit p1 = p0)
  const s0 = svgZuege("M0 0 S10 10 10 0", { toleranz: 0.002 })[0].punkte;
  assert.ok(sehnenFehler([[0, 0], [0, 0], [10, 10], [10, 0]], s0) <= 0.002 + 1e-9, "S ohne Vorgänger");
});

await test("SVG lesen: Bögen (Flags kompakt, zu kleiner Radius, Radius 0, Drehung)", () => {
  const kreis5 = svgLesen("M0 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0z");
  const a = flaeche(kreis5), soll = 25 * Math.PI;
  // einbeschriebener Sehnenzug: Fehlbetrag ≤ ⁴⁄₃ · tol/r (Pfeilhöhe ≤ tol), dazu das Raster
  assert.ok(a <= soll + 1e-3 && a >= soll * (1 - (4 / 3) * (SEHNEN_TOLERANZ / 5) * 1.05) - 1e-3, `Kreis aus zwei Bögen: ${a} statt ${soll}`);
  assert.deepEqual(svgZuege("M0 0a5 5 0 1010 0"), svgZuege("M0 0a5,5,0,1,0,10,0"), "Flags ohne Trenner");
  // Radius zu klein → hochskaliert auf den Halbkreis (Mitte (5,0), r 5); sweep 1 = wachsender Winkel → unten
  const halb = svgZuege("M0 0 A1 1 0 0 1 10 0")[0].punkte;
  for (const p of halb) istNahe(Math.hypot(p[0] - 5, p[1]), 5, "auf dem Kreis r 5", 1e-9);
  assert.ok(halb.every((p) => p[1] <= 1e-12), "sweep 1 läuft durch y < 0");
  istNahe(Math.min(...halb.map((p) => p[1])), -5, "tiefster Punkt", SEHNEN_TOLERANZ);
  istNahe(flaeche(svgLesen("M0 0 A1 1 0 0 1 10 0 Z")), 12.5 * Math.PI, "Halbkreis", 12.5 * Math.PI * (4 / 3) * (SEHNEN_TOLERANZ / 5) * 1.05 + 1e-3);
  assert.deepEqual(svgZuege("M0 0 A0 5 0 0 1 10 0")[0].punkte, [[0, 0], [10, 0]], "Radius 0 = Strecke");
  assert.deepEqual(svgZuege("M0 0 A5 5 0 0 1 0 0 L1 1")[0].punkte, [[0, 0], [1, 1]], "gleiche Endpunkte: Bogen entfällt");
  // Gedrehte Ellipse rx 6, ry 2, 30°: alle Punkte erfüllen die Ellipsengleichung um die Mitte
  const phi = Math.PI / 6, c = Math.cos(phi), s = Math.sin(phi);
  const p0: P2 = [6 * c, 6 * s], p1: P2 = [-6 * c, -6 * s]; // Enden der großen Achse → Mitte (0,0)
  const el = svgZuege(`M${p0[0]} ${p0[1]} A6 2 30 0 1 ${p1[0]} ${p1[1]}`)[0].punkte;
  for (const [x, y] of el) {
    const u = c * x + s * y, v = -s * x + c * y;
    istNahe((u * u) / 36 + (v * v) / 4, 1, "Ellipsengleichung", 1e-9);
  }
});

// ── 2. Pol der Unzugänglichkeit ─────────────────────────────────────────────
await test("polylabel: Quadrat, Rechteck, L-Form, Ring – Innenkreis analytisch", () => {
  const q = polLabel(teil(rechteck(0, 0, 10, 10)))!;
  istNahe(q.radius, 5, "Quadrat r", 1e-3);
  istNahe(Math.hypot(q.punkt[0] - 5, q.punkt[1] - 5), 0, "Quadrat Mitte", 2e-3);
  const r = polLabel(teil(rechteck(0, 0, 20, 4)))!;
  istNahe(r.radius, 2, "Rechteck 20×4 r", 1e-3);
  istNahe(r.punkt[1], 2, "Rechteck: auf der Mittellinie", 1e-3);
  // L aus zwei Armen der Breite 2: Kreis berührt beide Außenkanten und die Innenecke (2,2): c = √2·(2 − c)
  const l = polLabel(vereinigen(teil(rechteck(0, 0, 10, 2)), teil(rechteck(0, 0, 2, 10))))!;
  istNahe(l.radius, 4 - 2 * Math.SQRT2, "L-Form r = 4 − 2√2", 1e-3);
  // Ring R 10 / r 6: Innenkreis (R − r)/2 = 2 (Sehnenzüge innen, Abweichung ≤ Sehnentoleranz)
  const ring = polLabel(teil(kreis([0, 0], 10), [kreis([0, 0], 6)]))!;
  istNahe(ring.radius, 2, "Ring r", SEHNEN_TOLERANZ + 1e-3);
  istNahe(Math.hypot(...ring.punkt), 8, "Pol auf dem Mittelkreis", 2 * SEHNEN_TOLERANZ + 2e-3);
  assert.equal(polLabel([]), null, "leere Kontur");
});

await test("polylabel: eigene Abstandsfunktion (Freiraum), langer Streifen bricht ab", () => {
  const p = polLabelMit((q) => 3 - Math.hypot(q[0] - 1, q[1] - 2), { min: [-5, -5], max: [8, 8] });
  istNahe(p.radius, 3, "Kreis r 3", 1e-3);
  istNahe(Math.hypot(p.punkt[0] - 1, p.punkt[1] - 2), 0, "Mitte (1,2)", 1e-3);
  const t0 = performance.now();
  const s = polLabel(streifen(0.5, 1000))!;
  istNahe(s.radius, 0.25, "Streifen 1000 × 0,5", 1e-3);
  assert.ok(performance.now() - t0 < 3000, "Zellen-Obergrenze greift");
  // Randabstand: innen positiv, außen negativ, im Loch negativ
  const f = randAbstand(teil(rechteck(0, 0, 10, 10), [rechteck(4, 4, 6, 6)]));
  istNahe(f([1, 5]), 1, "innen");
  istNahe(f([-2, 5]), -2, "außen");
  istNahe(f([5, 5]), -1, "im Loch");
  wirft(() => polLabelMit(() => 0, { min: [0, 0], max: [1, 1] }, 0), "Genauigkeit 0");
});

await test("Regression: polylabel sucht nur im Rechteck", () => {
  // steigende Funktion: das Maximum im Rechteck [0,10]×[0,6] liegt am Rand x = 10 – nicht dahinter
  const p = polLabelMit(([x]) => x, { min: [0, 0], max: [10, 6] });
  assert.ok(p.punkt[0] <= 10 && p.punkt[0] >= 0 && p.punkt[1] >= 0 && p.punkt[1] <= 6, `im Rechteck: ${p.punkt}`);
  istNahe(p.radius, 10, "Maximum am Rand", 1e-3);
  // Startpunkt außerhalb wird ins Rechteck geholt
  const s = polLabelMit(([x, y]) => -Math.hypot(x - 50, y - 50), { min: [0, 0], max: [10, 6] }, 1e-3, [50, 50]);
  assert.ok(s.punkt[0] <= 10 && s.punkt[1] <= 6, `Start geklemmt: ${s.punkt}`);
  istNahe(s.radius, -Math.hypot(40, 44), "nächste Ecke (10,6)", 1e-3);
});

// ── 3. Machbarkeit ──────────────────────────────────────────────────────────
await test("Abnahme: Steg 0,4 bei Düse 0,5 → nicht machbar", () => {
  assert.equal(DUESE_05.duese, 0.5);
  istNahe(DUESE_05.stegMin, 0.48, "stegMin = 0,96 × Düse");
  const e = machbarkeit({ steg: streifen(0.4) }, DUESE_05);
  assert.equal(e.stufe, "nicht_machbar");
  assert.equal(e.machbar, false);
  const b = e.befunde[0];
  assert.equal(b.art, "steg");
  assert.equal(b.stufe, "hart");
  assert.equal(b.grund, "verschwindet");
  istNahe(b.breite, 0.4, "gemessene Breite", 2e-3);
  assert.equal(b.grenze, 0.48);
  assert.ok(b.text.includes("0,40 < 0,48"), b.text);
  assert.ok(!/Düse|Zaribo|Bear/.test(b.text), `ohne Druckerherkunft (druckerfrei): ${b.text}`);
  istNahe(flaeche(b.bereich), 0.4 * 20, "markiert den ganzen Streifen", 1e-6);
  assert.equal(e.befunde.filter((x) => x.art === "bahnen").length, 0, "kein doppelter Befund „unter 2 Bahnen“");
});

await test("Abnahme: Spalt 0,4 bei Düse 0,5 → Warnung (machbar)", () => {
  istNahe(DUESE_05.spaltMin, 0.5, "spaltMin = 1,0 × Düse");
  const e = machbarkeit({ spalt: streifen(0.4) }, DUESE_05);
  assert.equal(e.stufe, "warnung");
  assert.equal(e.machbar, true);
  assert.equal(e.befunde.length, 1);
  const b = e.befunde[0];
  assert.equal(b.art, "spalt");
  assert.equal(b.stufe, "weich");
  istNahe(b.breite, 0.4, "gemessene Breite", 2e-3);
  assert.ok(b.text.includes("0,40 < 0,50") && b.text.startsWith("Spalt zu schmal"), b.text);
  // Steg und Spalt zusammen: getrennt geprüft, Steg 0,6 hält, Spalt 0,4 warnt
  const beide = machbarkeit({ steg: streifen(0.6), spalt: streifen(0.4, 20, 0, 5) }, DUESE_05, { bahnen: false, kleinteil: false });
  assert.deepEqual(beide.befunde.map((x) => `${x.art}:${x.stufe}`), ["spalt:weich"]);
});

await test("Grenzen: Steg genau stegMin hält, knapp darunter nicht; Spalt ebenso", () => {
  assert.equal(machbarkeit({ steg: streifen(0.48) }, DUESE_05, { bahnen: false, ...OHNE_KLEINTEIL }).stufe, "ok", "0,48 = Grenze");
  assert.equal(machbarkeit({ steg: streifen(0.479) }, DUESE_05, { bahnen: false, ...OHNE_KLEINTEIL }).stufe, "nicht_machbar", "0,479");
  assert.equal(machbarkeit({ spalt: streifen(0.5) }, DUESE_05).stufe, "ok", "Spalt 0,5");
  assert.equal(machbarkeit({ spalt: streifen(0.499) }, DUESE_05).stufe, "warnung", "Spalt 0,499");
  assert.deepEqual(machbarkeit({}, DUESE_05), { stufe: "ok", machbar: true, befunde: [], grenzen: { steg: 0.48, spalt: 0.5, bahnen: 1 } });
});

await test("eckentolerant: Quadrat 20×20 ohne Fund, 90°-Ecken nie gemeldet", () => {
  for (const p of [DUESE_05, DUESE_10]) {
    const e = machbarkeit({ steg: teil(rechteck(0, 0, 20, 20)), spalt: teil(rechteck(30, 0, 50, 20)) }, p);
    assert.deepEqual(e.befunde, [], `Düse ${p.duese}: keine Befunde`);
  }
  // Begründung des Faktors: Ecke ab 90° liegt √2·r vom erodierten Eckpunkt – 1,42 > √2
  assert.ok(ECKEN_FAKTOR > Math.SQRT2 && ECKEN_FAKTOR < 1.5);
  // reine Öffnung (Faktor 1) fände an jeder Ecke (1 − π/4)·r² – die eckentolerante Prüfung nicht
  assert.deepEqual(breitePruefen(teil(rechteck(0, 0, 5, 5)), 2), []);
});

await test("Streifen 1,5 / 0,8 / 0,4: Düse 0,5 und Düse 1,0 mit Bahnen-Warnung", () => {
  const stufen = (b: number, p: typeof DUESE_05) => machbarkeit({ steg: streifen(b) }, p, OHNE_KLEINTEIL).befunde.map((x) => `${x.art}:${x.stufe}`);
  assert.deepEqual(stufen(1.5, DUESE_05), [], "1,5 bei Düse 0,5 ruhig (≥ 2 × 0,5)");
  assert.deepEqual(stufen(1.5, DUESE_10), ["bahnen:weich"], "1,5 bei Düse 1,0: unter 2 Bahnen (< 2,1)");
  assert.deepEqual(stufen(0.8, DUESE_10), ["steg:hart"], "0,8 bei Düse 1,0 verschwindet (< 0,96), keine Doppelmeldung");
  assert.deepEqual(stufen(0.8, DUESE_05), ["bahnen:weich"], "0,8 bei Düse 0,5: hält, aber unter 2 Bahnen (< 1,0)");
  assert.deepEqual(stufen(0.4, DUESE_05), ["steg:hart"], "0,4 bei Düse 0,5 hart");
  const b = machbarkeit({ steg: streifen(1.5) }, DUESE_10).befunde[0];
  istNahe(b.breite, 1.5, "Bahnen-Befund misst 1,5", 2e-3);
  assert.equal(b.grenze, 2.1);
});

await test("Hals 0,6 zwischen zwei Quadraten (Düse 1,0): zerfällt, Engstelle gemessen", () => {
  const hantel = vereinigen(teil(rechteck(0, 0, 5, 5)), teil(rechteck(7, 0, 12, 5)), teil(rechteck(4, 2.2, 8, 2.8)));
  const e = machbarkeit({ steg: hantel }, DUESE_10, { bahnen: false });
  assert.equal(e.stufe, "nicht_machbar");
  const b = e.befunde[0];
  assert.equal(b.grund, "zerfaellt");
  istNahe(b.breite, 0.6, "Halsbreite", 2e-3);
  assert.ok(b.ort[0] > 5 && b.ort[0] < 7 && nahe(b.ort[1], 2.5, 0.05), `Markierung im Hals: ${b.ort}`);
  assert.ok(b.text.includes("Engstelle 0,60 < 0,96"), b.text);
  // dieselbe Hantel mit Düse 0,5 (0,48): hält
  assert.equal(machbarkeit({ steg: hantel }, DUESE_05, { bahnen: false }).machbar, true);
});

await test("Inselsteg 0,9 im Ring (Düse 1,0): Fehlstelle > b² ist hart", () => {
  // Rahmen 10×10, Loch so, dass die rechte Wand nur 0,9 breit ist (sonst 3)
  const ring = teil(rechteck(0, 0, 10, 10), [rechteck(3, 3, 9.1, 7)]);
  const e = machbarkeit({ steg: ring }, DUESE_10, { bahnen: false });
  assert.equal(e.stufe, "nicht_machbar");
  const b = e.befunde.find((x) => x.stufe === "hart")!;
  assert.equal(b.grund, "fehlstelle", "zusammenhängend (C-Form), aber große Fehlstelle");
  assert.ok(b.flaeche > 0.96 * 0.96, `Fehlstelle ${b.flaeche} mm² > b²`);
  istNahe(b.breite, 0.9, "Wandbreite", 2e-3);
  assert.ok(b.ort[0] > 9.1 && b.ort[0] < 10, `Markierung in der dünnen Wand: ${b.ort}`);
});

await test("Dreieck mit 30°-Spitze: nur weich (spitze Ecke), ecken: false schweigt", () => {
  const h = 10 / Math.tan((15 * Math.PI) / 180);
  const dreieck = teil([[0, 0], [20, 0], [10, h]]);
  const e = machbarkeit({ steg: dreieck }, DUESE_10, { bahnen: false, kleinteil: false });
  assert.equal(e.machbar, true);
  assert.equal(e.stufe, "warnung");
  assert.ok(e.befunde.every((x) => x.grund === "ecke" && x.stufe === "weich"), JSON.stringify(e.befunde.map((x) => x.grund)));
  assert.ok(e.befunde.some((x) => x.ort[1] > h - 3), "an der 30°-Spitze");
  // Fläche der Spitzen-Fehlstelle analytisch: Scheitel bei 0, Halbwinkel α = 15°, erodierter Scheitel bei
  // D = r'/sin α (r' = r − 1e-4, Erosion wie im Kopf von machbarkeit.ts), R-Bogen um ihn mit ρ = 1,42·r. Der Bogen
  // schneidet die Kanten im Abstand s = D·cos α − √(ρ² − r'²) vom Scheitel; Fehlstelle = Dreieck (Scheitel, beide
  // Schnittpunkte) minus Kreisabschnitt jenseits der Sehne (Mittelpunktsabstand h = D − s·cos α).
  const a = (15 * Math.PI) / 180, rr = 0.48 - 1e-4, rho = ECKEN_FAKTOR * 0.48, D = rr / Math.sin(a);
  const sKante = D * Math.cos(a) - Math.sqrt(rho * rho - rr * rr), hS = D - sKante * Math.cos(a);
  const sollSpitze = 0.5 * sKante * sKante * Math.sin(2 * a) - (rho * rho * Math.acos(hS / rho) - hS * Math.sqrt(rho * rho - hS * hS));
  const spitze = e.befunde.find((x) => x.ort[1] > h - 3)!;
  istNahe(spitze.flaeche, sollSpitze, "Fehlstelle an der Spitze", 2e-3);
  assert.ok(spitze.flaeche < 0.96 * 0.96, "kleiner als b² → weich");
  assert.deepEqual(machbarkeit({ steg: dreieck }, DUESE_10, { bahnen: false, kleinteil: false, ecken: false }).befunde, []);
});

await test("Kleinteile: Fläche < 4 mm² oder Innenkreis Ø < 2 mm (weich), abschaltbar", () => {
  const k = (kt: Kontur2D) => machbarkeit({ steg: kt }, DUESE_05).befunde.map((x) => `${x.art}:${x.grund}`);
  assert.deepEqual(k(teil(rechteck(0, 0, 1.5, 1.5))), ["kleinteil:flaeche"], "1,5 × 1,5 = 2,25 mm²");
  assert.deepEqual(k(teil(rechteck(0, 0, 2.5, 2.5))), [], "2,5 × 2,5: Fläche 6,25, Ø 2,5");
  assert.deepEqual(k(teil(rechteck(0, 0, 1.8, 5))), ["kleinteil:innenkreis"], "1,8 × 5: Fläche 9, aber Ø 1,8");
  const b = machbarkeit({ steg: teil(rechteck(0, 0, 1.8, 5)) }, DUESE_05).befunde[0];
  istNahe(b.breite, 1.8, "Innenkreis-Ø", 2e-3);
  assert.deepEqual(machbarkeit({ steg: teil(rechteck(0, 0, 1.5, 1.5)) }, DUESE_05, { kleinteil: false }).befunde, []);
});

await test("Mehrere Teile: nur das schmale wird gemeldet, Teil-Index und Reihenfolge (hart zuerst)", () => {
  const k = vereinigen(streifen(2, 10), streifen(0.3, 10, 0, 5), streifen(1.5, 10, 0, 10));
  const e = machbarkeit({ steg: k, spalt: streifen(0.45, 10, 20, 0) }, DUESE_05, OHNE_KLEINTEIL);
  assert.deepEqual(e.befunde.map((x) => `${x.art}:${x.stufe}`), ["steg:hart", "spalt:weich"]);
  // mit Kleinteil-Prüfung: der 1,5-Streifen (Innenkreis Ø 1,5) warnt, der 2,0-Streifen (Ø genau 2) nicht
  const mit = machbarkeit({ steg: k }, DUESE_05).befunde.filter((x) => x.art === "kleinteil");
  assert.equal(mit.length, 1);
  istNahe(mit[0].breite, 1.5, "Ø des 1,5-Streifens", 2e-3);
  const hart = e.befunde[0];
  istNahe(flaeche(hart.bereich), 3, "der 0,3-Streifen", 1e-6);
  istNahe(flaeche([versetzen(k, 0)[hart.teil]]), 3, "teil zeigt auf ihn (Normalform)", 1e-6);
});

await test("Optionen: Grenzen aus dem Aufruf (Klemm-Sperre); feste Grenzen (druckerfrei) Steg 0,4 · Spalt 0,4 · Wand 0,9", () => {
  // Klemm-Sperre: r = Schwelle/2 → Steg-Grenze 1,6 (Düse 0,5); ein 1,5er Streifen ist dann hart
  const e = machbarkeit({ steg: streifen(1.5) }, DUESE_05, { stegMin: 1.6 });
  assert.equal(e.stufe, "nicht_machbar");
  assert.equal(e.grenzen.steg, 1.6);
  // feste Grenzen (Standard): ein 0,4er Steg hält, 0,399 nicht; Spalt 0,4 ruhig, darunter Warnung; 2 Bahnen 0,9
  assert.deepEqual(FESTE_GRENZEN, { stegMin: 0.4, spaltMin: 0.4, minWand: 0.9 });
  assert.deepEqual(machbarkeit({}).grenzen, { steg: 0.4, spalt: 0.4, bahnen: 0.9 });
  assert.equal(machbarkeit({ steg: streifen(0.4) }, undefined, { bahnen: false, ...OHNE_KLEINTEIL }).stufe, "ok", "Steg 0,4");
  assert.equal(machbarkeit({ steg: streifen(0.399) }, undefined, { bahnen: false, ...OHNE_KLEINTEIL }).stufe, "nicht_machbar", "Steg 0,399");
  assert.equal(machbarkeit({ spalt: streifen(0.4) }).stufe, "ok", "Spalt 0,4");
  assert.equal(machbarkeit({ spalt: streifen(0.39) }).stufe, "warnung", "Spalt 0,39");
  assert.deepEqual(machbarkeit({ steg: streifen(0.8) }, undefined, OHNE_KLEINTEIL).befunde.map((x) => `${x.art}:${x.stufe}`), ["bahnen:weich"], "0,8 < 2 Bahnen 0,9");
  assert.throws(() => machbarkeit({ steg: streifen(1) }, DUESE_05, { stegMin: NaN }), KonturFehler);
  assert.throws(() => breitePruefen(streifen(1), -1), KonturFehler);
  assert.deepEqual(breitePruefen(streifen(1), 0), [], "Breite 0 prüft nichts");
});

await test("Spalt mit Engstelle: Warnung „Engstelle“, nie hart", () => {
  const schlitz = vereinigen(teil(rechteck(0, 0, 4, 4)), teil(rechteck(6, 0, 10, 4)), teil(rechteck(3, 1.8, 7, 2.2)));
  const e = machbarkeit({ spalt: schlitz }, DUESE_05);
  assert.equal(e.stufe, "warnung");
  assert.equal(e.befunde[0].grund, "zerfaellt");
  istNahe(e.befunde[0].breite, 0.4, "Engstelle", 2e-3);
  assert.ok(e.befunde[0].text.includes("Engstelle 0,40 < 0,50"), e.befunde[0].text);
});

await test("Mindestgröße: Streifen 0,8, Tasche und Einleger mit Düse 1,0, Sitz Kleb (s 0,275) → f ≈ 1,544", () => {
  const s = 0.275;
  const f = mindestFaktor((f) => machbarkeit({ steg: versetzen(streifen(0.8 * f, 20 * f), -s / 2) }, DUESE_10, { bahnen: false, kleinteil: false }).machbar);
  // machbar ⇔ 0,8·f − s ≥ 0,96 (bis auf eine Rasterstufe je Seite) → f ≥ 1,235/0,8 = 1,54375
  assert.ok(f !== null && f >= (0.96 + s - 2e-4) / 0.8 && f <= (0.96 + s) / 0.8 + 0.01 + 1e-9, `f = ${f}`);
  assert.equal(mindestFaktor(() => true), 1, "schon bei 1 machbar");
  assert.equal(mindestFaktor(() => false), null, "auch bei 8 nicht");
  assert.throws(() => mindestFaktor(() => true, { von: 2, bis: 1 }), KonturFehler);
});

await test("Leistung: Text-ähnliche Kontur (40 Teile mit Löchern) unter 1 s", () => {
  const teile: Kontur2D[] = [];
  for (let i = 0; i < 40; i++) {
    const x = (i % 10) * 6, y = Math.floor(i / 10) * 8;
    teile.push(teil(kreis([x + 2.5, y + 3], 2.5), [kreis([x + 2.5, y + 3], 1.6)]));
  }
  const k = vereinigen(...teile);
  const t0 = performance.now();
  const e = machbarkeit({ steg: k }, DUESE_05);
  const ms = performance.now() - t0;
  assert.equal(e.machbar, true, "Ringbreite 0,9 > 0,48");
  assert.equal(e.befunde.filter((b) => b.art === "bahnen").length, 40, "je Ring „unter 2 Bahnen“ (0,9 < 1,0)");
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

console.log(`\nAlle ${n} Machbarkeits-Tests bestanden (SVG, polylabel, Steg/Spalt).`);
