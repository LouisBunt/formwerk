// Tests für src/skizze/geom2d.ts – Ausführung: node scripts/geom2d-test.ts
import assert from "node:assert/strict";
import {
  EPS, abstand, bogenDreiPunkte, bogenMittelpunkt, bogenRadius, bogenTangential, endpunkte,
  flaecheGeschlossen, glatt, istFehler, laenge, naechster, polylinie, punktBei, schnitte,
  sweep, tangente, tangenteAmEnde, teilstueck, trimmen, umkreis, winkelFolgen, winkelVon,
} from "../src/skizze/geom2d.ts";
import type { Bogen, Form2, P2 } from "../src/skizze/geom2d.ts";

let anzahl = 0;
const test = (name: string, fn: () => void): void => {
  fn();
  anzahl++;
  console.log(`✓ ${name}`);
};
const nahe = (a: P2, b: P2, tol = 1e-9) => assert.ok(abstand(a, b) <= tol, `${a} ≉ ${b}`);
const fast = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const bogenVon = (x: unknown): Bogen => {
  assert.ok(!istFehler(x), "unerwarteter Fehler");
  const f = x as Form2;
  assert.equal(f.art, "bogen");
  return f as Bogen;
};
const ok = <T>(x: T | { fehler: string }): T => {
  assert.ok(!istFehler(x), `unerwarteter Fehler: ${JSON.stringify(x)}`);
  return x as T;
};
const fehlerText = (x: unknown): string => {
  assert.ok(istFehler(x), "Fehler erwartet");
  return (x as { fehler: string }).fehler;
};

const L = (a: P2, b: P2): Form2 => ({ art: "linie", a, b });
const K = (m: P2, r: number): Form2 => ({ art: "kreis", m, r });
const B = (m: P2, r: number, a: P2, b: P2): Bogen => ({ art: "bogen", m, r, a, b });

// ---- Hilfen ----
test("EPS, glatt, istFehler", () => {
  assert.equal(EPS, 1e-9);
  assert.equal(glatt(10 - 1e-13), 10);
  assert.equal(glatt(-1e-15), 0);
  assert.ok(Object.is(glatt(-1e-15), 0));
  assert.equal(glatt(0.5), 0.5);
  assert.ok(istFehler({ fehler: "x" }));
  assert.ok(!istFehler([1, 2]));
});
test("abstand, winkelVon", () => {
  assert.equal(abstand([0, 0], [3, 4]), 5);
  fast(winkelVon([0, 0], [0, 1]), Math.PI / 2);
  fast(winkelVon([0, 0], [0, -1]), (3 * Math.PI) / 2);
  assert.equal(winkelVon([0, 0], [1, 0]), 0);
});
test("laenge, sweep, endpunkte, punktBei, tangente", () => {
  fast(laenge(K([0, 0], 2)), 4 * Math.PI);
  fast(laenge(L([0, 0], [3, 4])), 5);
  const b = B([0, 0], 10, [10, 0], [-10, 0]);
  fast(sweep(b), Math.PI);
  fast(laenge(b), 10 * Math.PI);
  assert.deepEqual(endpunkte(K([0, 0], 1)), []);
  assert.deepEqual(endpunkte(b), [[10, 0], [-10, 0]]);
  assert.deepEqual(punktBei(b, Math.PI / 2), [0, 10]);
  assert.deepEqual(tangente(L([0, 0], [0, 5]), 0.3), [0, 1]);
  assert.deepEqual(tangente(b, 0), [0, 1]);
  assert.deepEqual(tangente(K([0, 0], 3), Math.PI), [0, -1]);
});
test("naechster: Linie, Kreis, Bogen (geklemmt, Vergleich der Enden)", () => {
  const l = L([0, 0], [10, 0]);
  assert.deepEqual(naechster(l, [4, 3]), { t: 0.4, punkt: [4, 0], abstand: 3 });
  assert.equal(naechster(l, [-5, 2]).t, 0);
  assert.equal(naechster(l, [15, 0]).t, 1);
  const k = naechster(K([0, 0], 10), [0, 4]);
  assert.deepEqual(k.punkt, [0, 10]);
  fast(k.abstand, 6);
  const b = B([0, 0], 10, [10, 0], [-10, 0]); // obere Hälfte
  const n1 = naechster(b, [0, 20]);
  assert.deepEqual(n1.punkt, [0, 10]);
  const n2 = naechster(b, [3, -20]); // unten → näher an a
  assert.equal(n2.t, 0);
  assert.deepEqual(n2.punkt, [10, 0]);
  const n3 = naechster(b, [-3, -20]);
  fast(n3.t, Math.PI);
  assert.deepEqual(n3.punkt, [-10, 0]);
});

// ---- Schnitte ----
test("Schnitte Linie×Linie exakt [10,10]", () => {
  const s = schnitte(L([0, 0], [20, 20]), L([0, 20], [20, 0]));
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].punkt, [10, 10]);
  assert.equal(s[0].punkt[0], 10);
  assert.equal(s[0].punkt[1], 10);
  assert.equal(s[0].t1, 0.5);
  assert.equal(s[0].t2, 0.5);
});
test("Schnitte Kreis×Linie exakt (−10,0) und (10,0)", () => {
  const s = schnitte(K([0, 0], 10), L([-20, 0], [20, 0]));
  assert.equal(s.length, 2);
  const ps = s.map((x) => x.punkt).sort((p, q) => p[0] - q[0]);
  assert.deepEqual(ps, [[-10, 0], [10, 0]]);
  const rev = schnitte(L([-20, 0], [20, 0]), K([0, 0], 10));
  assert.equal(rev.length, 2);
  for (const x of rev) { // t1 gehört zur Linie, t2 zum Kreis
    nahe(punktBei(L([-20, 0], [20, 0]), x.t1), x.punkt);
    nahe(punktBei(K([0, 0], 10), x.t2), x.punkt);
  }
});
test("Schnitte Kreis×Kreis (4, ±3) exakt", () => {
  const s = schnitte(K([0, 0], 5), K([8, 0], 5));
  assert.equal(s.length, 2);
  const ps = s.map((x) => x.punkt).sort((p, q) => p[1] - q[1]);
  assert.deepEqual(ps, [[4, -3], [4, 3]]);
});
test("Schnitte: Bogen×Linie, Kreisschnitt außerhalb des Bogenbereichs entfällt", () => {
  const bogen = B([0, 0], 10, [10, 0], [-10, 0]); // obere Hälfte
  const s = schnitte(bogen, L([5, -20], [5, 20]));
  assert.equal(s.length, 1);
  fast(s[0].punkt[0], 5);
  fast(s[0].punkt[1], Math.sqrt(75));
  const s2 = schnitte(L([5, -20], [5, 20]), bogen);
  assert.equal(s2.length, 1);
  assert.ok(s2[0].punkt[1] > 0);
  fast(s2[0].t2, Math.acos(0.5)); // Winkel ab a (0°) → 60°
});
test("Schnitte Bogen×Bogen berücksichtigt beide Bereiche", () => {
  const b1 = B([0, 0], 5, [5, 0], [-5, 0]); // oben
  const b2 = B([8, 0], 5, [13, 0], [3, 0]); // oben (CCW von rechts nach links)
  assert.equal(schnitte(b1, b2).length, 1);
  const b3 = B([8, 0], 5, [3, 0], [13, 0]); // unten
  assert.equal(schnitte(b1, b3).length, 0);
});
test("Schnitte: Berührung Linie y=10 an Kreis r10 → genau 1 Punkt (0,10)", () => {
  const s = schnitte(L([-20, 10], [20, 10]), K([0, 0], 10));
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].punkt, [0, 10]);
  const k = schnitte(K([0, 0], 5), K([10, 0], 5)); // Kreise berühren sich außen
  assert.equal(k.length, 1);
  assert.deepEqual(k[0].punkt, [5, 0]);
});
test("Schnitte: gemeinsamer Endpunkt → 1 Punkt mit t1 = 1, t2 = 0", () => {
  const s = schnitte(L([0, 0], [10, 0]), L([10, 0], [10, 10]));
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].punkt, [10, 0]);
  assert.equal(s[0].t1, 1);
  assert.equal(s[0].t2, 0);
});
test("Schnitte: parallel, überlappend, gleiche Kreise, getrennt → leer", () => {
  assert.deepEqual(schnitte(L([0, 0], [10, 0]), L([0, 1], [10, 1])), []);
  assert.deepEqual(schnitte(L([0, 0], [10, 0]), L([5, 0], [15, 0])), []);
  assert.deepEqual(schnitte(K([0, 0], 5), K([0, 0], 5)), []);
  assert.deepEqual(schnitte(K([0, 0], 5), K([0, 0], 3)), []);
  assert.deepEqual(schnitte(K([0, 0], 5), K([20, 0], 5)), []);
  assert.deepEqual(schnitte(L([0, 0], [10, 0]), L([20, -5], [20, 5])), []);
  assert.deepEqual(schnitte(L([-20, 11], [20, 11]), K([0, 0], 10)), []);
});

// ---- Bögen konstruieren ----
test("umkreis und kollinear", () => {
  const u = ok(umkreis([0, 0], [20, 0], [10, 10]));
  assert.deepEqual(u.m, [10, 0]);
  assert.equal(u.r, 10);
  assert.equal(fehlerText(umkreis([0, 0], [1, 1], [2, 2])), "Punkte liegen auf einer Linie");
});
test("bogenDreiPunkte: (0,0),(20,0),(10,10) → m (10,0), r 10, p liegt auf dem Bogen", () => {
  const b = ok(bogenDreiPunkte([0, 0], [20, 0], [10, 10]));
  assert.deepEqual(b.m, [10, 0]);
  assert.equal(b.r, 10);
  assert.equal(b.umgekehrt, true); // CCW verläuft ende → start
  assert.deepEqual(b.a, [20, 0]);
  assert.deepEqual(b.b, [0, 0]);
  fast(sweep(b), Math.PI);
  nahe(punktBei(b, sweep(b) / 2), [10, 10]);
  const b2 = ok(bogenDreiPunkte([0, 0], [20, 0], [10, -10]));
  assert.equal(b2.umgekehrt, false);
  assert.deepEqual(b2.a, [0, 0]);
  nahe(punktBei(b2, sweep(b2) / 2), [10, -10]);
  assert.equal(fehlerText(bogenDreiPunkte([1, 1], [1, 1], [5, 5])), "Start und Ende sind gleich");
  assert.equal(fehlerText(bogenDreiPunkte([0, 0], [10, 0], [5, 0])), "Punkte liegen auf einer Linie");
});
test("bogenRadius: kleiner Bogen beide Seiten", () => {
  const oben = ok(bogenRadius([0, 0], [10, 0], 13, [5, 5], false));
  assert.deepEqual(oben.m, [5, -12]);
  assert.equal(oben.r, 13);
  assert.equal(oben.umgekehrt, true);
  assert.deepEqual(oben.a, [10, 0]);
  assert.ok(sweep(oben) < Math.PI);
  nahe(punktBei(oben, sweep(oben) / 2), [5, 1]);
  const unten = ok(bogenRadius([0, 0], [10, 0], 13, [5, -5], false));
  assert.deepEqual(unten.m, [5, 12]);
  assert.equal(unten.umgekehrt, false);
  assert.deepEqual(unten.a, [0, 0]);
  assert.ok(sweep(unten) < Math.PI);
  nahe(punktBei(unten, sweep(unten) / 2), [5, -1]);
});
test("bogenRadius: gross, gleiche Seite, sweep ≥ π", () => {
  const g = ok(bogenRadius([0, 0], [10, 0], 13, [5, 5], true));
  assert.deepEqual(g.m, [5, 12]);
  assert.ok(sweep(g) > Math.PI);
  nahe(punktBei(g, sweep(g) / 2), [5, 25]);
  const g2 = ok(bogenRadius([0, 0], [10, 0], 13, [5, -5], true));
  assert.deepEqual(g2.m, [5, -12]);
  nahe(punktBei(g2, sweep(g2) / 2), [5, -25]);
  const halb = ok(bogenRadius([0, 0], [20, 0], 10, [10, 3], false));
  fast(sweep(halb), Math.PI);
  assert.deepEqual(halb.m, [10, 0]);
});
test("bogenRadius: Fehlertexte exakt", () => {
  assert.equal(fehlerText(bogenRadius([0, 0], [15, 0], 5, [1, 1], false)), "Radius zu klein (min 7,5 mm)");
  assert.equal(fehlerText(bogenRadius([0, 0], [20, 0], 5, [1, 1], false)), "Radius zu klein (min 10 mm)");
  assert.equal(fehlerText(bogenRadius([0, 0], [0, 0], 5, [1, 1], false)), "Start und Ende sind gleich");
  ok(bogenRadius([0, 0], [20, 0], 10, [1, 1], false)); // r = |ab|/2 ist erlaubt
  // aufgerundeter Mindestradius wird akzeptiert
  assert.equal(fehlerText(bogenRadius([0, 0], [4.0004, 0], 1, [1, 1], false)), "Radius zu klein (min 2,001 mm)");
  ok(bogenRadius([0, 0], [4.0004, 0], 2.001, [1, 1], false));
  // seite genau auf der Sehne: Wölbung nach links (deterministisch)
  const mitte = ok(bogenRadius([0, 0], [10, 0], 13, [5, 0], false));
  assert.deepEqual(mitte.m, [5, -12]);
});
test("bogenMittelpunkt: 90° → b exakt [0,10], Länge 5π", () => {
  const b = ok(bogenMittelpunkt([0, 0], [10, 0], 90));
  assert.deepEqual(b.a, [10, 0]);
  assert.deepEqual(b.b, [0, 10]);
  assert.equal(b.umgekehrt, false);
  fast(laenge(b), 5 * Math.PI);
  const n = ok(bogenMittelpunkt([0, 0], [10, 0], -90));
  assert.deepEqual(n.a, [0, -10]);
  assert.deepEqual(n.b, [10, 0]);
  assert.equal(n.umgekehrt, true);
  fast(sweep(n), Math.PI / 2);
});
test("bogenMittelpunkt: Fehlertexte exakt", () => {
  assert.equal(fehlerText(bogenMittelpunkt([1, 1], [1, 1], 90)), "Start liegt auf der Mitte");
  for (const w of [0, 360, -360, 400, NaN])
    assert.equal(fehlerText(bogenMittelpunkt([0, 0], [10, 0], w)), "Winkel muss zwischen 0 und 360° liegen");
});
test("winkelFolgen: Ziehen über 180° hinaus (90, 170, 190, 260 → 260, nicht −100)", () => {
  const m: P2 = [0, 0], start: P2 = [10, 0];
  const maus = (g: number): P2 => [10 * Math.cos((g * Math.PI) / 180), 10 * Math.sin((g * Math.PI) / 180)];
  let w = 0;
  const erwartet = [90, 170, 190, 260];
  for (const [i, g] of [90, 170, 190, 260].entries()) {
    w = winkelFolgen(w, m, start, maus(g));
    fast(w, erwartet[i], 1e-9);
  }
  // zurück über 180° und in den negativen Bereich
  w = winkelFolgen(w, m, start, maus(170));
  fast(w, 170);
  fast(winkelFolgen(0, m, start, maus(-170)), -170);
  fast(winkelFolgen(-170, m, start, maus(170)), -190);
  assert.ok(Math.abs(winkelFolgen(350, m, start, maus(5))) < 360);
});
test("bogenTangential: start (10,0), richtung (1,0), ende (20,10) → m [10,10], r 10, umgekehrt false", () => {
  const b = ok(bogenTangential([10, 0], [1, 0], [20, 10]));
  assert.deepEqual(b.m, [10, 10]);
  assert.equal(b.r, 10);
  assert.equal(b.umgekehrt, false);
  assert.deepEqual(b.a, [10, 0]);
  assert.deepEqual(b.b, [20, 10]);
  const n = ok(bogenTangential([10, 0], [1, 0], [20, -10]));
  assert.deepEqual(n.m, [10, -10]);
  assert.equal(n.umgekehrt, true);
  assert.deepEqual(n.a, [20, -10]);
  assert.deepEqual(n.b, [10, 0]);
  assert.equal(fehlerText(bogenTangential([10, 0], [1, 0], [30, 0])), "Punkte liegen auf einer Linie");
  assert.equal(fehlerText(bogenTangential([10, 0], [1, 0], [10, 0])), "Start und Ende sind gleich");
});
test("tangenteAmEnde: Linie und Bogen", () => {
  const l = L([0, 0], [0, 5]);
  assert.deepEqual(tangenteAmEnde(l, "b"), [0, 1]);
  assert.deepEqual(tangenteAmEnde(l, "a"), [0, -1]);
  const b = B([0, 0], 10, [10, 0], [-10, 0]);
  assert.deepEqual(tangenteAmEnde(b, "a"), [0, -1]); // Gegenrichtung der CCW-Tangente (0,1)
  assert.deepEqual(tangenteAmEnde(b, "b"), [0, -1]); // CCW-Tangente bei (−10,0)
  const b2 = B([0, 0], 10, [10, 0], [0, 10]);
  assert.deepEqual(tangenteAmEnde(b2, "b"), [-1, 0]);
  assert.deepEqual(tangenteAmEnde(b2, "a"), [0, -1]);
});

// ---- Trimmen ----
test("trimmen: Linie mit Schnitt bei t=0,5, Zeiger (15,15) → Linie (0,0)–(10,10)", () => {
  const l = L([0, 0], [20, 20]);
  const s = schnitte(l, L([0, 20], [20, 0]));
  const st = teilstueck(l, s.map((x) => x.t1), [15, 15]);
  assert.deepEqual(st, { von: 0.5, bis: 1 });
  const rest = trimmen(l, st!);
  assert.equal(rest.length, 1);
  const r = rest[0];
  assert.equal(r.art, "linie");
  if (r.art === "linie") {
    assert.deepEqual(r.a, [0, 0]);
    assert.deepEqual(r.b, [10, 10]);
    assert.equal(r.b[0], 10);
  }
});
test("trimmen: Kreis, Schnitte mit Linie, Zeiger (0,9) → Bogen (−10,0)→(10,0) über (0,−10)", () => {
  const k = K([0, 0], 10);
  const s = schnitte(k, L([-20, 0], [20, 0]));
  const st = teilstueck(k, s.map((x) => x.t1), [0, 9]);
  assert.ok(st);
  const rest = trimmen(k, st!);
  assert.equal(rest.length, 1);
  const b = bogenVon(rest[0]);
  assert.deepEqual(b.m, [0, 0]);
  assert.equal(b.r, 10);
  assert.deepEqual(b.a, [-10, 0]);
  assert.deepEqual(b.b, [10, 0]);
  nahe(punktBei(b, sweep(b) / 2), [0, -10]);
});
test("teilstueck: Kreis mit <2 verschiedenen Schnitten → null; Teilstück über 0/2π → bis < von", () => {
  const k = K([0, 0], 10);
  assert.equal(teilstueck(k, [], [0, 10]), null);
  assert.equal(teilstueck(k, [1], [0, 10]), null);
  assert.equal(teilstueck(k, [1, 1 + 1e-12], [0, 10]), null);
  assert.equal(teilstueck(k, [0, 2 * Math.PI - 1e-12], [0, 10]), null);
  const st = teilstueck(k, [Math.PI / 2, (3 * Math.PI) / 2], [10, 0])!; // Zeiger bei 0°
  assert.ok(st.bis < st.von);
  fast(st.von, (3 * Math.PI) / 2);
  fast(st.bis, Math.PI / 2);
  const rest = bogenVon(trimmen(k, st)[0]);
  nahe(rest.a, [0, 10]);
  nahe(rest.b, [0, -10]);
  nahe(punktBei(rest, sweep(rest) / 2), [-10, 0]); // Rest liegt links
});
test("Linie ohne Schnitte → ganzes Element; trimmen → []", () => {
  const l = L([0, 0], [10, 0]);
  const st = teilstueck(l, [], [3, 1])!;
  assert.deepEqual(st, { von: 0, bis: 1 });
  assert.deepEqual(trimmen(l, st), []);
  assert.deepEqual(teilstueck(l, [0, 1, 1e-12], [3, 1]), { von: 0, bis: 1 }); // Enden zählen nicht
});
test("trimmen: Linie (0,0)–(30,0) mit Schnitten u=10, 20, Zeiger (15,1) → zwei Linien", () => {
  const l = L([0, 0], [30, 0]);
  const s = [...schnitte(l, L([20, -5], [20, 5])), ...schnitte(l, L([10, -5], [10, 5]))];
  const st = teilstueck(l, s.map((x) => x.t1).concat(s.map((x) => x.t1)), [15, 1])!;
  fast(st.von, 1 / 3);
  fast(st.bis, 2 / 3);
  const rest = trimmen(l, st);
  assert.deepEqual(rest, [L([0, 0], [10, 0]), L([20, 0], [30, 0])]);
});
test("teilstueck/trimmen: Bogen mit zwei inneren Schnitten", () => {
  const b = B([0, 0], 10, [10, 0], [-10, 0]);
  const st = teilstueck(b, [Math.PI / 3, (2 * Math.PI) / 3], [0, 10])!;
  fast(st.von, Math.PI / 3);
  fast(st.bis, (2 * Math.PI) / 3);
  const rest = trimmen(b, st);
  assert.equal(rest.length, 2);
  const [r1, r2] = [bogenVon(rest[0]), bogenVon(rest[1])];
  assert.deepEqual(r1.a, [10, 0]);
  nahe(r1.b, punktBei(b, Math.PI / 3));
  nahe(r2.a, punktBei(b, (2 * Math.PI) / 3));
  assert.deepEqual(r2.b, [-10, 0]);
  fast(sweep(r1), Math.PI / 3);
  assert.equal(r1.r, 10);
  assert.deepEqual(r1.m, [0, 0]);
});

// ---- Anzeige ----
test("polylinie: Linie, Kreis (geschlossen), Bogen (Endpunkte exakt)", () => {
  assert.deepEqual(polylinie(L([0, 0], [1, 2])), [[0, 0], [1, 2]]);
  const k = polylinie(K([0, 0], 10));
  assert.equal(k.length, 65);
  assert.deepEqual(k[0], k[64]);
  assert.equal(polylinie(K([0, 0], 10), 3).length, 9); // mindestens 8 Segmente
  const b = B([0, 0], 10, [10, 0], [-10, 0]);
  const p = polylinie(b);
  assert.equal(p.length, 33);
  assert.equal(p[0], b.a);
  assert.equal(p[32], b.b);
  assert.equal(polylinie(B([0, 0], 10, [10, 0], [10, 0.001]), 64).length, 3); // mindestens 2 Segmente
});

// ---- Flächen ----
test("flaecheGeschlossen: Quadrat mit Bogen = 100 + 25π", () => {
  const kette: Form2[] = [
    L([0, 0], [10, 0]),
    B([10, 10], 10, [10, 0], [20, 10]),
    L([20, 10], [0, 10]),
    L([0, 10], [0, 0]),
  ];
  fast(Math.abs(flaecheGeschlossen(kette)), 100 + 25 * Math.PI);
  fast(Math.abs(flaecheGeschlossen(kette)), 178.5398163397448);
});
test("flaecheGeschlossen: Rechteck 40×20 = 800, rückwärts durchlaufene Formen", () => {
  const rechteck: Form2[] = [L([0, 0], [40, 0]), L([40, 0], [40, 20]), L([40, 20], [0, 20]), L([0, 20], [0, 0])];
  fast(flaecheGeschlossen(rechteck), 800);
  const gemischt: Form2[] = [L([0, 0], [40, 0]), L([40, 20], [40, 0]), L([40, 20], [0, 20]), L([0, 0], [0, 20])];
  fast(flaecheGeschlossen(gemischt), 800);
  fast(flaecheGeschlossen([...rechteck].reverse().map((f) => (f.art === "linie" ? L(f.b, f.a) : f))), -800);
  // Kette mit Bogen komplett rückwärts durchlaufen → umgekehrtes Vorzeichen
  const rueck: Form2[] = [L([0, 0], [0, 10]), L([0, 10], [20, 10]), B([10, 10], 10, [10, 0], [20, 10]), L([10, 0], [0, 0])];
  fast(flaecheGeschlossen(rueck), -(100 + 25 * Math.PI));
  fast(flaecheGeschlossen([K([0, 0], 2)]), 4 * Math.PI);
});

console.log(`${anzahl} geom2d-Tests bestanden`);
