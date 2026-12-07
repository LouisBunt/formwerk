// Funde der Ende-zu-Ende-Probe 3 (offen 1 und 2), rein ohne Kern:
//   1. Lange, flache Stücke bekommen eine Rechenweite: aufloesungWaehlen wird auch gröber, solange eine Achse mehr als
//      256 Gitterpunkte bräuchte. Streifen 20 × 200 × 20 und Stück 60 × 200,5 × 43 (Wand 2,4) gehen durch; jedes Teil
//      mit allen Kanten bis groessteKante geht, und die Meldung „zu groß“ nennt Würfel und schmales Stück.
//   2. Gegensinnige Doppelflächen („Karten“: geschlossen, Volumen ≈ 0) werden beidseitig wie eine offene Fläche verdickt:
//      dünnste Wand ≈ Wand statt 0, nichts verschwindet – allein, mit verschieden triangulierten Seiten, neben einem echten
//      Körper (der bleibt nach innen verdickt) und über eine gemeinsame Kante an ihm hängend. An einem offenen Stück ist
//      ohnehin alles Fläche (Ist-Zustand, 2c). Liegt eine Karte in oder an der Körperwand, überdecken sich die Hüllen:
//      Wand je Hülle gemessen, Volumen der Vereinigung (2g, 2h).
//   node scripts/probe3-funde-test.ts
import assert from "node:assert/strict";
import { aufloesungWaehlen, doppelflaechenTrennen, druckfertigRechnen, groessteKante, groessteLaenge, ueberlappungsVolumen } from "../src/netz/druckfertig.ts";
import type { NetzDaten } from "../src/netz/typen.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  const t0 = performance.now();
  try {
    f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, rel: number, was = "") => assert.ok(Math.abs(ist - soll) <= rel * Math.abs(soll), `${was}: ist ${ist}, soll ${soll} (± ${rel * 100} %)`);
const OPT = { innenEntfernen: false, dicke: 2.4, richtung: "innen" as const, aufloesung: 0, mindest: 0.9 };

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
/** Netz aus Punktliste und Dreiecken (Punktnummern) – ohne aufbereiten, die Duplikate bleiben so stehen. */
const netz = (punkte: number[][], dreiecke: number[][]): NetzDaten => ({ positionen: Float32Array.from(punkte.flat()), indizes: Uint32Array.from(dreiecke.flat()) });
/** Quader a × b × c (Ecke bei o), Windung nach außen. */
function quader(a: number, b: number, c: number, o = [0, 0, 0]): { punkte: number[][]; dreiecke: number[][] } {
  const punkte = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [o[0] + (i & 1 ? a : 0), o[1] + (i & 2 ? b : 0), o[2] + (i & 4 ? c : 0)]);
  const q = (p: number, r: number, s: number, t: number) => [[p, r, s], [p, s, t]];
  return { punkte, dreiecke: [...q(0, 2, 3, 1), ...q(4, 5, 7, 6), ...q(0, 1, 5, 4), ...q(2, 6, 7, 3), ...q(0, 4, 6, 2), ...q(1, 3, 7, 5)] };
}
/** Karte: regelmäßiges k-Eck (Radius r, Mitte m, Ebene z = m[2]) als zwei gegensinnige Dreiecksfächer. `gleich`: beide
 *  Seiten als Fächer um die Mitte (exakte gegensinnige Duplikat-Paare); sonst die Rückseite als Fächer von Ecke 0 aus
 *  (gleiche Fläche, andere Dreiecke – kein einziges Duplikat). */
function karte(r: number, k: number, gleich: boolean, m = [0, 0, 0], basis = 0): { punkte: number[][]; dreiecke: number[][] } {
  const punkte = [m, ...Array.from({ length: k }, (_, i) => [m[0] + r * Math.cos((2 * Math.PI * i) / k), m[1] + r * Math.sin((2 * Math.PI * i) / k), m[2]])];
  const vorne = Array.from({ length: k }, (_, i) => [basis, basis + 1 + i, basis + 1 + ((i + 1) % k)]);
  const hinten = gleich
    ? vorne.map(([a, b, c]) => [a, c, b])
    : Array.from({ length: k - 2 }, (_, i) => [basis + 1, basis + 3 + i, basis + 2 + i]);
  return { punkte, dreiecke: [...vorne, ...hinten] };
}
const kEckFlaeche = (r: number, k: number) => (k / 2) * r * r * Math.sin((2 * Math.PI) / k);
const kEckUmfang = (r: number, k: number) => 2 * k * r * Math.sin(Math.PI / k);
/** Volumen der Schale um eine ebene, konvexe Fläche (Steiner): A·d + U·π(d/2)²/2 + 4/3·π(d/2)³. */
const schalenVolumen = (A: number, U: number, d: number) => A * d + (U * Math.PI * (d / 2) ** 2) / 2 + (4 / 3) * Math.PI * (d / 2) ** 3;

function volumen(m: NetzDaten): number {
  const q = m.positionen, ix = m.indizes;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => [q[3 * ix[t + j]], q[3 * ix[t + j] + 1], q[3 * ix[t + j] + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
function dicht(m: NetzDaten) {
  const kanten = new Map<string, number>(), zahl = new Map<string, number>();
  for (let i = 0; i < m.indizes.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = m.indizes[i + j], b = m.indizes[i + ((j + 1) % 3)], s = `${Math.min(a, b)},${Math.max(a, b)}`;
      kanten.set(s, (kanten.get(s) ?? 0) + (a < b ? 1 : -1));
      zahl.set(s, (zahl.get(s) ?? 0) + 1);
    }
  assert.ok([...zahl.values()].every((x) => x === 2), "jede Kante gehört zu genau zwei Dreiecken");
  assert.ok([...kanten.values()].every((x) => x === 0), "gegensinnig durchlaufen");
  assert.ok(volumen(m) > 0, "Windung nach außen");
}
const huelle = (m: NetzDaten) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const benutzt = new Set(m.indizes);
  for (const i of benutzt) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], m.positionen[3 * i + a]); max[a] = Math.max(max[a], m.positionen[3 * i + a]); }
  return { min, max, mass: max.map((v, a) => v - min[a]) };
};

// ── 1. Rechenweite für lange, flache Stücke ──────────────────────────────────────────────────────────────────
test("1a. Streifen 20 × 200 × 20 und Stück 60 × 200,5 × 43 bekommen bei 2,4 mm Wand eine Rechenweite (≤ halbe Wand)", () => {
  for (const a of [[20, 200, 20], [60, 200.5, 43], [187.1, 200.5, 15.1], [200.5, 20, 20]]) {
    const h = aufloesungWaehlen(a, 2.4);
    assert.ok(h !== null && h >= 0.8 - 1e-9 && h <= 1.2 + 1e-9, `${a.join(" × ")}: Rechenweite ${h}`);
    for (let k = 0; k < 3; k++) assert.ok(Math.ceil((a[k] + 2 * (2.4 + 2 * h)) / h) + 1 <= 256, `${a.join(" × ")}: Achse ${k} höchstens 256 Punkte`);
  }
  // Kleine Teile bleiben bei der Wunschweite Wand/3
  nahe(aufloesungWaehlen([20, 150, 20], 2.4)!, 0.8, 1e-9, "Wand/3");
});

test("1b. Jedes Teil mit allen Kanten bis zur genannten Würfelkante geht; schmale Stücke bis zur genannten Länge", () => {
  for (const d of [1, 2, 2.4, 5]) {
    const w = groessteKante(d), l = groessteLaenge(d);
    assert.ok(l >= w, `d = ${d}: schmales Stück ${l} ≥ Würfel ${w}`);
    for (const a of [[w, w, w], [w, 1, 1], [w, w, 1], [1, w, w / 3], [w * 0.99, 10, w * 0.5]]) assert.ok(aufloesungWaehlen(a, d) !== null, `d = ${d}: ${a.join(" × ")} unter der Würfelkante ${w}`);
    assert.ok(aufloesungWaehlen([l, 1, 1], d) !== null && aufloesungWaehlen([l + 2, 1, 1], d) === null, `d = ${d}: Länge ${l}`);
  }
});

test("1c. Druckfertig rechnet die geschlossenen Streifen durch; „zu groß“ nennt Würfel und Länge des schmalen Stücks", () => {
  for (const [a, b, c] of [[20, 200, 20], [60, 200.5, 43]]) {
    const q = quader(a, b, c);
    const r = druckfertigRechnen(netz(q.punkte, q.dreiecke), OPT);
    dicht(r.netz);
    assert.ok(r.bericht.aufloesung <= 1.2 + 1e-9);
    nahe(r.bericht.wandPerzentil1!, 2.4, 0.15, `${a} × ${b} × ${c}: Wand (1-%-Wert)`);
    nahe(huelle(r.netz).mass[1], b, 0.01, "Länge bleibt (nach innen verdickt)");
  }
  const lang = quader(20, 400, 20);
  assert.throws(() => druckfertigRechnen(netz(lang.punkte, lang.dreiecke), OPT), new RegExp(`Würfel bis etwa ${groessteKante(2.4)} mm Kantenlänge geht, ein schmales Stück bis etwa ${groessteLaenge(2.4)} mm Länge`));
});

// ── 2. Gegensinnige Doppelflächen ────────────────────────────────────────────────────────────────────────────
test("2a. Karte aus zwei gleichen, gegensinnigen Fächern: beidseitig verdickt, dünnste Wand ≈ Wand, nichts verschwunden", () => {
  const k = karte(20, 12, true);
  const t = doppelflaechenTrennen({ positions: Float32Array.from(k.punkte.flat()), indices: Uint32Array.from(k.dreiecke.flat()) })!;
  assert.equal(t.anzahl, 1);
  assert.equal(t.rest, null);
  assert.equal(t.karten.indices.length / 3, 12, "von jedem Duplikat-Paar bleibt genau eine Kopie");
  for (const richtung of ["innen", "aussen"] as const) {
    const r = druckfertigRechnen(netz(k.punkte, k.dreiecke), { ...OPT, richtung });
    dicht(r.netz);
    nahe(r.bericht.duennste!, 2.4, 0.15, `${richtung}: dünnste Wand`);
    assert.equal(r.bericht.doppelflaechen, 1);
    assert.equal(r.bericht.geschlossen, false, "wie eine offene Fläche verdickt");
    assert.equal(r.bericht.anteilUnterMindest, 0);
    nahe(volumen(r.netz), schalenVolumen(kEckFlaeche(20, 12), kEckUmfang(20, 12), 2.4), 0.05, `${richtung}: Volumen der Schale um die ganze Karte`);
    const h = huelle(r.netz);
    nahe(h.mass[0], 40 + 2.4, 0.02, "Karte in X ganz da");
    nahe(h.mass[2], 2.4, 0.05, "Wand in Z beidseitig");
  }
});

test("2b. Karte mit verschieden triangulierten Seiten (kein Duplikat): ebenfalls beidseitig, nichts verschwunden", () => {
  const k = karte(20, 12, false);
  const r = druckfertigRechnen(netz(k.punkte, k.dreiecke), OPT);
  dicht(r.netz);
  nahe(r.bericht.duennste!, 2.4, 0.15, "dünnste Wand");
  assert.equal(r.bericht.doppelflaechen, 1);
  nahe(volumen(r.netz), schalenVolumen(kEckFlaeche(20, 12), kEckUmfang(20, 12), 2.4), 0.05, "Volumen der Schale um die ganze Karte");
});

// Ist-Zustand, kein Beleg für doppelflaechenTrennen: Ein offener Eingang wird ganz als Fläche verdickt, die Karte also
// schon immer beidseitig. Der neue Weg (geschlossener Körper plus Karte) steht in 2d, 2f und 2g.
test("2c. Karte an einem offenen Stück hängend (gemeinsame Kante, Ist-Zustand): Wand ≈ Wand, die Karte ist im Ergebnis", () => {
  // Offene Platte 40 × 40 in z = 0, längs y = 20 geteilt; darauf senkrecht die Karte 40 × 20 in y = 20 (zwei Seiten)
  const punkte = [[0, 0, 0], [40, 0, 0], [40, 20, 0], [0, 20, 0], [40, 40, 0], [0, 40, 0], [40, 20, 20], [0, 20, 20]];
  const platte = [[0, 1, 2], [0, 2, 3], [3, 2, 4], [3, 4, 5]];
  const kartenSeite = [[3, 2, 6], [3, 6, 7]];
  const m = netz(punkte, [...platte, ...kartenSeite, ...kartenSeite.map(([a, b, c]) => [a, c, b])]);
  const r = druckfertigRechnen(m, OPT);
  dicht(r.netz);
  assert.equal(r.bericht.geschlossen, false);
  nahe(r.bericht.wandPerzentil1!, 2.4, 0.15, "Wand (1-%-Wert)");
  assert.ok(r.bericht.duennste! >= 0.75 * 2.4, `dünnste Wand ${r.bericht.duennste}`);
  const h = huelle(r.netz);
  nahe(h.max[2], 20 + 1.2, 0.02, "Karte steht noch: Oberkante 20 mm plus halbe Wand");
  nahe(h.min[2], -1.2, 0.05, "Platte beidseitig");
  // Volumen: Platte plus Karte (je beidseitig), abzüglich der Überdeckung am Stoß – deutlich mehr als die Platte allein
  const nurPlatte = druckfertigRechnen(netz(punkte.slice(0, 6), platte), OPT);
  assert.ok(volumen(r.netz) > volumen(nurPlatte.netz) + 0.8 * 40 * 20 * 2.4, `Volumen ${volumen(r.netz)} gegen Platte ${volumen(nurPlatte.netz)}`);
});

test("2d. Karte neben einem echten Körper: der Körper bleibt nach innen verdickt, die Karte beidseitig", () => {
  const q = quader(20, 20, 20);
  const k = karte(10, 8, true, [50, 10, 10], q.punkte.length);
  const r = druckfertigRechnen(netz([...q.punkte, ...k.punkte], [...q.dreiecke, ...k.dreiecke]), { ...OPT, dicke: 2 });
  dicht(r.netz);
  nahe(r.bericht.duennste!, 2, 0.15, "dünnste Wand");
  assert.equal(r.bericht.doppelflaechen, 1);
  assert.equal(r.bericht.geschlossen, true, "der Körper ist geschlossen");
  const soll = 20 ** 3 - 16 ** 3 + schalenVolumen(kEckFlaeche(10, 8), kEckUmfang(10, 8), 2);
  nahe(volumen(r.netz), soll, 0.05, "Volumen: hohler Würfel plus Schale um die Karte");
  const h = huelle(r.netz);
  assert.ok(Math.abs(h.min[0]) < 0.05, `Würfel nach innen: links bündig (${h.min[0]})`);
  nahe(h.max[0], 60 + 1, 0.01, "Karte ganz da: rechts 60 mm plus halbe Wand");
  assert.ok(r.bericht.vorlageUnterMindest !== null && r.bericht.vorlageUnterMindest < 0.01, `Vorlage nur am Körper gemessen: ${r.bericht.vorlageUnterMindest}`);
});

test("2e. Echte geschlossene Körper (auch dünne Platten) gelten nicht als Doppelfläche", () => {
  const q = quader(20, 20, 0.5);
  assert.equal(doppelflaechenTrennen({ positions: Float32Array.from(q.punkte.flat()), indices: Uint32Array.from(q.dreiecke.flat()) }), null);
  const r = druckfertigRechnen(netz(q.punkte, q.dreiecke), { ...OPT, richtung: "aussen" });
  assert.equal(r.bericht.doppelflaechen, undefined);
  nahe(huelle(r.netz).mass[2], 0.5 + 2 * 2.4, 0.05, "nach außen verdickt wie bisher");
  assert.equal(r.bericht.geschlossen, true);
});

test("2f. Karte über eine gemeinsame Kante an einem geschlossenen Körper: Karte beidseitig, Wand ≈ Wand, nichts verschwunden", () => {
  // Würfel 20³; an seiner oberen Kante x = 20 (Punkte 5 und 7) eine Finne 20 × 20 in z = 20, die nach +x ragt
  const q = quader(20, 20, 20);
  const seite = [[5, 8, 9], [5, 9, 7]];
  const m = netz([...q.punkte, [40, 0, 20], [40, 20, 20]], [...q.dreiecke, ...seite, ...seite.map(([a, b, c]) => [a, c, b])]);
  const r = druckfertigRechnen(m, { ...OPT, dicke: 2 });
  assert.ok((r.bericht.doppelflaechen ?? 0) >= 1, "die Finne gilt als Karte");
  assert.equal(r.bericht.geschlossen, true, "der Würfel bleibt geschlossen (nach innen)");
  nahe(r.bericht.duennste!, 2, 0.15, "dünnste Wand (je Hülle gemessen, nicht über die Überdeckung an der Kante)");
  assert.equal(r.bericht.stellenUnterMindest, 0);
  const h = huelle(r.netz);
  nahe(h.max[0], 40 + 1, 0.01, "Finne ganz da: 40 mm plus halbe Wand");
  assert.ok(Math.abs(h.min[0]) < 0.05, `Würfel nach innen: links bündig (${h.min[0]})`);
});

test("2g. Karte in oder an der Körperwand: Wand je Hülle gemessen, Volumen der Vereinigung (Überdeckung einmal)", () => {
  const q = quader(20, 20, 20);
  const mitKarte = (r: number, z: number) => {
    const k = karte(r, 8, true, [10, 10, z], q.punkte.length);
    return druckfertigRechnen(netz([...q.punkte, ...k.punkte], [...q.dreiecke, ...k.dreiecke]), { ...OPT, dicke: 2 });
  };
  const nurWuerfel = druckfertigRechnen(netz(q.punkte, q.dreiecke), { ...OPT, dicke: 2 }).bericht.volumen;
  // Karte ganz in der Bodenwand (z = 1, Rand bis 9 mm von der Mitte): sie ändert am gedruckten Teil nichts
  const boden = mitKarte(8, 1).bericht;
  nahe(boden.volumen, nurWuerfel, 0.01, "Karte in der Wand: Volumen wie der Würfel allein");
  assert.ok(boden.ueberlappung! > 0.9 * schalenVolumen(kEckFlaeche(8, 8), kEckUmfang(8, 8), 2), `Überdeckung ≈ ganze Kartenschale: ${boden.ueberlappung}`);
  assert.equal(boden.ungueltigeStellen, 0, "keine verdeckten Stellen: jede Hülle für sich gemessen");
  nahe(boden.duennste!, 2, 0.15, "dünnste Wand");
  // Karte im Hohlraum, ihr Rand ragt in die Seitenwände: keine Splitter-„Wand“ aus der Überdeckung
  const mitte = mitKarte(8, 10).bericht;
  nahe(mitte.duennste!, 2, 0.15, "dünnste Wand (gemeinsam gemessen waren es 0,03 mm)");
  assert.equal(mitte.stellenUnterMindest, 0);
  const summe = nurWuerfel + schalenVolumen(kEckFlaeche(8, 8), kEckUmfang(8, 8), 2);
  assert.ok(mitte.ueberlappung! > 0 && mitte.volumen < summe - 0.5 * mitte.ueberlappung!, `Volumen ${mitte.volumen} kleiner als die Summe ${summe}`);
  // Frei im Hohlraum: keine Überdeckung, Volumen = Summe
  const frei = mitKarte(5, 10).bericht;
  assert.equal(frei.ueberlappung, undefined);
  nahe(frei.volumen, nurWuerfel + schalenVolumen(kEckFlaeche(5, 8), kEckUmfang(5, 8), 2), 0.03, "frei: Würfel plus Kartenschale");
});

test("2h. ueberlappungsVolumen: zwei Würfel mit bekannter Überdeckung, getrennte Würfel 0", () => {
  const dn = (m: { punkte: number[][]; dreiecke: number[][] }) => ({ positions: Float32Array.from(m.punkte.flat()), indices: Uint32Array.from(m.dreiecke.flat()) });
  nahe(ueberlappungsVolumen(dn(quader(10, 10, 10)), dn(quader(10, 10, 10, [5, 5, 5])), 0.25), 125, 0.03, "Überdeckung 5³");
  nahe(ueberlappungsVolumen(dn(quader(10, 10, 10)), dn(quader(4, 4, 4, [3, 3, 3])), 0.25), 64, 0.03, "ganz innen: 4³");
  assert.equal(ueberlappungsVolumen(dn(quader(10, 10, 10)), dn(quader(10, 10, 10, [20, 0, 0])), 0.25), 0);
});

console.log(`${n} Prüfungen „Probe-3-Funde“ bestanden.`);
process.exit(0);
