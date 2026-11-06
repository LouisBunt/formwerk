// Kontur2D und Profilbau (Plan „Ideen 1–10“ §2.1 G9a, Paket W0-4). Sollwerte analytisch, nie aus dem Code selbst.
// 1. rein (ohne Kern): Versatz am Quadrat (spitz exakt, rund gegen Bogenformel und Sehnenfehler), Löcher und
//    Inseln, Orientierung, Splitter, Vereinfachen, Sehnenzüge, Band, Raster
// 2. Kern: Ring mit Loch hochziehen, Volumen analytisch; Regionen-Wahl, Ebenen, Boolean, Handles, Fehler
//   node scripts/kontur2d-test.ts               → 1 + 2 mit WASM, danach 2 mit fwkern (eigener Prozess)
//   node scripts/kontur2d-test.ts --kern=nativ  → nur 2 mit fwkern
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  abziehen,
  ausRingen,
  band,
  bogen,
  bogen3,
  enthaelt,
  flaeche,
  grenzen,
  type Kontur2D,
  KonturFehler,
  kreis,
  normalisieren,
  orientieren,
  type P2,
  PRAEZISION,
  rechteck,
  type Ring,
  ringFlaeche,
  ringUmfang,
  runden,
  schneiden,
  sehnenAnzahl,
  splitterEntfernen,
  teil,
  umfang,
  vereinfachen,
  vereinigen,
  versetzen,
} from "../src/geometrie/kontur2d.ts";
import { konturFlaechen, konturHochziehen } from "../src/geometrie/profilbau.ts";
import { type Anfragen, type Art, type Ebene, type Handle, KernFehler, type KernV2, type Vec3 } from "../src/kern2/protokoll.ts";

const kernArg = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1];
const kernArt = kernArg ?? "wasm";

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
// Ringe sind zyklisch: gleich, wenn sie ab irgendeinem Startpunkt Punkt für Punkt übereinstimmen
function ringGleich(ist: Ring, soll: Ring, was: string) {
  assert.equal(ist.length, soll.length, `${was}: ${ist.length} statt ${soll.length} Punkte – ${JSON.stringify(ist)}`);
  const s = ist.findIndex((p) => nahe(p[0], soll[0][0]) && nahe(p[1], soll[0][1]));
  assert.ok(s >= 0, `${was}: Startpunkt ${soll[0]} fehlt in ${JSON.stringify(ist)}`);
  soll.forEach((p, i) => {
    const q = ist[(s + i) % ist.length];
    assert.ok(nahe(q[0], p[0]) && nahe(q[1], p[1]), `${was}: Punkt ${i} ist ${q}, soll ${p}`);
  });
}
// Abstand eines Punkts zum Quadrat [x0, x1]² (außen; innen 0)
const abstandQuadrat = ([x, y]: P2, a0: number, a1: number) => Math.hypot(Math.max(a0 - x, 0, x - a1), Math.max(a0 - y, 0, y - a1));
const wirftKontur = (f: () => unknown, was: string) => assert.throws(f, (e: unknown) => e instanceof KonturFehler && e.code === "ungueltige_eingabe", was);

const Q = (x0: number, y0: number, x1: number, y1: number): Kontur2D => teil(rechteck(x0, y0, x1, y1));
const Q10 = Q(0, 0, 10, 10);
const RING = abziehen(Q(0, 0, 40, 40), Q(10, 10, 30, 30)); // 1600 − 400 = 1200

// ── 1. rein ────────────────────────────────────────────────────────────────
if (!kernArg) {
  await test("Versatz spitz am Quadrat: exakt (außen, innen, Bruchteile, ganz weg)", () => {
    const aussen = versetzen(Q10, 2, { ecken: "spitz" });
    assert.equal(aussen.length, 1);
    assert.equal(aussen[0].loecher.length, 0);
    ringGleich(aussen[0].aussen, [[-2, -2], [12, -2], [12, 12], [-2, 12]], "+2 spitz");
    assert.equal(flaeche(aussen), 196); // (10 + 2·2)²
    const innen = versetzen(Q10, -2, { ecken: "spitz" });
    ringGleich(innen[0].aussen, [[2, 2], [8, 2], [8, 8], [2, 8]], "−2 spitz");
    assert.equal(flaeche(innen), 36);
    istNahe(flaeche(versetzen(Q10, 0.35, { ecken: "spitz" })), 10.7 * 10.7, "+0,35 spitz", 1e-9);
    istNahe(flaeche(versetzen(Q10, -0.0001, { ecken: "spitz" })), 9.9998 * 9.9998, "−1 Raster spitz", 1e-9);
    assert.deepEqual(versetzen(Q10, -5, { ecken: "spitz" }), [], "Quadrat 10 um 5 nach innen ist leer");
    ringGleich(versetzen(Q10, 0, { ecken: "spitz" })[0].aussen, [[0, 0], [10, 0], [10, 10], [0, 10]], "Versatz 0 ändert nichts");
  });

  await test("Versatz rund am Quadrat: Kanten exakt, Ecken als Bogen r = d, Sehnenfehler ≤ Toleranz, Fläche analytisch", () => {
    const d = 2, tol = 0.01;
    const k = versetzen(Q10, d, { ecken: "rund", toleranz: tol });
    assert.equal(k.length, 1);
    assert.equal(k[0].loecher.length, 0);
    const r = k[0].aussen;
    assert.ok(ringFlaeche(r) > 0, "außen gegen den Uhrzeigersinn");
    // Die geraden Kanten verschieben sich exakt um d
    for (const p of [[12, 0], [12, 10], [10, 12], [0, 12], [-2, 10], [-2, 0], [0, -2], [10, -2]] as P2[])
      assert.ok(r.some((q) => nahe(q[0], p[0]) && nahe(q[1], p[1])), `Kantenpunkt ${p} fehlt`);
    // Jede Ecke liegt im Abstand d (bis aufs Raster), jede Sehne höchstens tol innerhalb
    for (const p of r) istNahe(abstandQuadrat(p, 0, 10), d, `Abstand von ${p}`, PRAEZISION);
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const m: P2 = [(r[i][0] + r[j][0]) / 2, (r[i][1] + r[j][1]) / 2];
      assert.ok(abstandQuadrat(m, 0, 10) >= d - tol - PRAEZISION, `Sehne ${r[j]}–${r[i]} weicht mehr als ${tol} ab`);
    }
    // Fläche: a² + 4ad + πd², die Sehnen nehmen höchstens Bogenlänge · tol weg (Ecken liegen auf dem Bogen)
    const soll = 100 + 4 * 10 * d + Math.PI * d * d, raster = umfang(k) * PRAEZISION;
    const ist = flaeche(k);
    assert.ok(ist <= soll + raster && ist >= soll - 2 * Math.PI * d * tol - raster, `Fläche ${ist}, analytisch ${soll}`);
    // Nach innen bleibt ein konvexes Quadrat spitz – das ist der exakte Parallelabstand
    ringGleich(versetzen(Q10, -2, { ecken: "rund" })[0].aussen, [[2, 2], [8, 2], [8, 8], [2, 8]], "−2 rund");
    // Gröbere Toleranz → weniger Ecken, Fehler wächst, bleibt aber unter der Toleranz
    const grob = versetzen(Q10, d, { ecken: "rund", toleranz: 0.1 })[0].aussen;
    assert.ok(grob.length < r.length, "gröbere Toleranz braucht weniger Ecken");
    // Feiner als das Raster geht nicht: wirksam ist dann PRAEZISION (Clipper nähme sonst still |d|·0,002)
    const fein = versetzen(Q10, d, { ecken: "rund", toleranz: 1e-6 })[0].aussen;
    for (let i = 0, j = fein.length - 1; i < fein.length; j = i++)
      assert.ok(abstandQuadrat([(fein[i][0] + fein[j][0]) / 2, (fein[i][1] + fein[j][1]) / 2], 0, 10) >= d - 2 * PRAEZISION, "Sehne bei feinster Toleranz");
  });

  await test("Ring mit Loch versetzen: Außenrand wächst, Loch schrumpft, Lochecken bleiben spitz, Loch schließt sich", () => {
    const spitz = versetzen(RING, 2, { ecken: "spitz" });
    assert.equal(spitz.length, 1);
    ringGleich(spitz[0].aussen, [[-2, -2], [42, -2], [42, 42], [-2, 42]], "außen spitz");
    ringGleich(spitz[0].loecher[0], [[12, 12], [12, 28], [28, 28], [28, 12]], "Loch spitz (CW)");
    assert.equal(flaeche(spitz), 44 * 44 - 16 * 16);
    const rund = versetzen(RING, 2, { ecken: "rund", toleranz: 0.01 });
    // Konkave Ecken (im Loch) bleiben beim runden Versatz spitz: das Loch ist exakt dasselbe
    ringGleich(rund[0].loecher[0], [[12, 12], [12, 28], [28, 28], [28, 12]], "Loch rund");
    assert.ok(ringFlaeche(rund[0].loecher[0]) < 0, "Loch im Uhrzeigersinn");
    const zu = versetzen(RING, 10.5, { ecken: "spitz" });
    assert.equal(zu[0].loecher.length, 0, "Loch 20 schließt sich bei +10,5");
    assert.equal(flaeche(zu), 61 * 61);
    // Nach innen: Loch wächst, Außenrand schrumpft
    assert.equal(flaeche(versetzen(RING, -2, { ecken: "spitz" })), 36 * 36 - 24 * 24);
  });

  await test("Boolesche Operationen: vereinigen, abziehen (Loch, Teilung), schneiden", () => {
    const u = vereinigen(Q10, Q(5, 5, 15, 15));
    assert.equal(u.length, 1);
    assert.equal(u[0].aussen.length, 8, "L-Doppelquadrat hat 8 Ecken");
    assert.equal(flaeche(u), 175);
    assert.equal(flaeche(schneiden(Q10, Q(5, 5, 15, 15))), 25);
    assert.equal(RING.length, 1);
    assert.equal(RING[0].loecher.length, 1);
    assert.equal(ringFlaeche(RING[0].aussen), 1600, "außen CCW");
    assert.equal(ringFlaeche(RING[0].loecher[0]), -400, "Loch CW");
    assert.equal(flaeche(RING), 1200);
    const geteilt = abziehen(Q(0, 0, 30, 10), Q(10, -1, 20, 11));
    assert.equal(geteilt.length, 2);
    assert.equal(flaeche(geteilt), 200);
    assert.equal(flaeche(vereinigen(RING, Q(10, 10, 30, 30))), 1600, "Teil füllt das Loch eines anderen");
    assert.deepEqual(abziehen(Q10, Q(-1, -1, 11, 11)), []);
  });

  await test("Orientierung: falsch herum, NonZero/EvenOdd, Löcher außerhalb und überlappend", () => {
    const cw = rechteck(0, 0, 40, 40).slice().reverse(), ccwLoch = rechteck(10, 10, 30, 30);
    assert.ok(ringFlaeche(cw) < 0 && ringFlaeche(ccwLoch) > 0);
    const eo = ausRingen([cw, ccwLoch], "evenodd");
    assert.ok(ringFlaeche(eo[0].aussen) > 0 && ringFlaeche(eo[0].loecher[0]) < 0);
    assert.equal(flaeche(eo), 1200);
    assert.equal(flaeche(ausRingen([cw, ccwLoch])), 1200, "NonZero: gegenläufig = Loch");
    assert.equal(flaeche(ausRingen([cw, ccwLoch.slice().reverse()])), 1600, "NonZero: beide im Uhrzeigersinn = gefüllt");
    assert.equal(flaeche(ausRingen([rechteck(0, 0, 40, 40), ccwLoch])), 1600, "NonZero: gleichläufig = gefüllt");
    assert.equal(flaeche(teil(cw, [ccwLoch])), 1200, "teil(): Orientierung egal");
    const aussenLoch = teil(rechteck(0, 0, 10, 10), [rechteck(20, 20, 30, 30)]);
    assert.equal(aussenLoch[0].loecher.length, 0, "Loch außerhalb fällt weg");
    assert.equal(flaeche(aussenLoch), 100);
    // Löcher wirken nur im eigenen Teil: A hat ein Loch genau dort, wo Teil B liegt
    const A = { aussen: rechteck(0, 0, 10, 10), loecher: [rechteck(20, 20, 30, 30)] }, B = { aussen: rechteck(20, 20, 30, 30), loecher: [] };
    assert.equal(flaeche(normalisieren([A, B])), 200);
    assert.equal(flaeche(vereinigen([A], [B])), 200);
    assert.equal(flaeche(abziehen([B], [A])), 100, "A zieht nur sich selbst ab");
    // Gegenläufige, überlappende Löcher heben sich nicht auf: 100 − (16 + 16 − 8) = 76
    const gegen = teil(rechteck(0, 0, 10, 10), [rechteck(2, 2, 6, 6), rechteck(4, 2, 8, 6).slice().reverse()]);
    assert.equal(flaeche(gegen), 76);
    assert.equal(enthaelt(gegen, [5, 4]), "aussen", "Überlappung der Löcher ist Loch");
    const doppel = teil(rechteck(0, 0, 40, 40), [rechteck(5, 5, 20, 20), rechteck(15, 15, 30, 30)]);
    assert.equal(doppel[0].loecher.length, 1, "überlappende Löcher verschmelzen");
    assert.equal(flaeche(doppel), 1600 - (225 + 225 - 25));
    // orientieren() richtet nur, ohne zu runden
    const roh: Kontur2D = [{ aussen: [[0, 0], [0, 1.123456], [1, 1.123456], [1, 0]], loecher: [] }];
    const o = orientieren(roh);
    assert.ok(ringFlaeche(o[0].aussen) > 0);
    assert.ok(o[0].aussen.some((p) => p[1] === 1.123456), "orientieren rundet nicht");
    assert.equal(normalisieren(roh)[0].aussen.find((p) => p[1] > 1)?.[1], 1.1235, "normalisieren rundet aufs Raster");
  });

  await test("Selbstschneidende Außenringe: NonZero je Teil – mit und ohne Löcher, jede Orientierung gleich", () => {
    // Acht: Diagonalen kreuzen in (5, 5), zwei Dreiecke je ½ · 10 · 5 = 25, gegenläufig umlaufen
    const acht: Ring = [[0, 0], [10, 10], [10, 0], [0, 10]];
    for (const [name, k] of [
      ["ohne Loch", teil(acht)],
      ["umgedreht", teil(acht.slice().reverse())],
      ["mit Loch weit draußen", teil(acht, [rechteck(100, 100, 101, 101)])],
      ["über ausRingen (NonZero)", ausRingen([acht])],
      ["vereinigen", vereinigen([{ aussen: acht, loecher: [] }])],
    ] as const) {
      assert.equal(flaeche(k), 50, `Acht ${name}`);
      assert.equal(enthaelt(k, [2, 5]), "innen", `Acht ${name}: linke Schleife`);
      assert.equal(enthaelt(k, [8, 5]), "innen", `Acht ${name}: rechte Schleife`);
    }
    // abziehen rechnet über dieselben Pfade: die rechte Schleife (x 5…10) fällt weg, die linke bleibt
    assert.equal(flaeche(abziehen([{ aussen: acht, loecher: [] }], Q(5, -1, 11, 11))), 25);
    // Rechteck 20 × 10 mit gegenläufiger Schleife 4 × 4 über der Oberkante (Zug kreuzt sich einmal): 200 + 16
    const schlaufe: Ring = [[0, 0], [20, 0], [20, 10], [12, 10], [12, 14], [16, 14], [16, 10], [8, 10], [0, 10]];
    assert.equal(flaeche(teil(schlaufe)), 216);
    assert.equal(flaeche(teil(schlaufe.slice().reverse())), 216, "umgedreht");
    assert.equal(flaeche(teil(schlaufe, [rechteck(2, 2, 3, 3)])), 215, "mit Loch 1 × 1 innen");
    assert.equal(enthaelt(teil(schlaufe), [14, 12]), "innen", "Schleife ist Material");
    // Loch als Acht (Dreiecke oben und unten, je ½ · 6 · 3 = 9): 100 − 18 – auch doppelt und gegenläufig angegeben
    // (je Loch für sich umgedreht höben sich die Schleifen auf)
    const lochAcht: Ring = [[2, 2], [8, 8], [2, 8], [8, 2]];
    for (const [name, loecher] of [["einfach", [lochAcht]], ["umgedreht", [lochAcht.slice().reverse()]], ["doppelt gegenläufig", [lochAcht, lochAcht.slice().reverse()]]] as const) {
      const k = teil(rechteck(0, 0, 10, 10), [...loecher]);
      assert.equal(flaeche(k), 82, `Loch-Acht ${name}`);
      assert.equal(enthaelt(k, [5, 7]), "aussen", `Loch-Acht ${name}: obere Schleife ist Loch`);
      assert.equal(enthaelt(k, [5, 3]), "aussen", `Loch-Acht ${name}: untere Schleife ist Loch`);
      assert.equal(enthaelt(k, [3, 5]), "innen", `Loch-Acht ${name}: daneben Material`);
    }
  });

  await test("Inseln im Loch: eigenes Teil, Fläche, Lage von Punkten", () => {
    const k = ausRingen([rechteck(0, 0, 60, 60), rechteck(10, 10, 50, 50), rechteck(20, 20, 40, 40)], "evenodd");
    assert.equal(k.length, 2);
    const ring = k.find((t) => t.loecher.length === 1)!, insel = k.find((t) => t.loecher.length === 0)!;
    assert.equal(flaeche([ring]), 3600 - 1600);
    assert.equal(flaeche([insel]), 400);
    assert.equal(flaeche(k), 2400);
    assert.equal(enthaelt(k, [5, 30]), "innen");
    assert.equal(enthaelt(k, [15, 30]), "aussen", "im Loch");
    assert.equal(enthaelt(k, [30, 30]), "innen", "auf der Insel");
    assert.equal(enthaelt(k, [0, 30]), "rand");
    assert.equal(enthaelt(k, [10, 30]), "rand", "Lochrand");
    assert.equal(enthaelt(k, [70, 30]), "aussen");
    assert.deepEqual(grenzen(k), { min: [0, 0], max: [60, 60] });
    assert.equal(grenzen([]), null);
  });

  await test("Splitter: dünne Teile und Löcher fallen weg, dünner Hals und Rest bleiben unverändert", () => {
    const splitter = abziehen(Q10, Q(0.0003, 0, 10, 10)); // Rest 0,0003 × 10 wie nach fast deckungsgleichen Kanten
    assert.equal(splitter.length, 1);
    istNahe(flaeche(splitter), 0.003, "Splitter-Fläche", 1e-12);
    assert.deepEqual(splitterEntfernen(splitter, { minBreite: 0.01 }), []);
    const mit = vereinigen(splitter, Q(20, 0, 30, 10));
    assert.equal(mit.length, 2);
    const ohne = splitterEntfernen(mit, { minBreite: 0.01 });
    assert.equal(ohne.length, 1);
    ringGleich(ohne[0].aussen, [[20, 0], [30, 0], [30, 10], [20, 10]], "Rest unverändert");
    // Schlitz-Loch 0,0003 breit → wird gefüllt
    const schlitz = abziehen(Q(0, 0, 40, 40), Q(10, 20, 30, 20.0003));
    assert.equal(schlitz[0].loecher.length, 1);
    const gefuellt = splitterEntfernen(schlitz, { minBreite: 0.01 });
    assert.equal(gefuellt[0].loecher.length, 0);
    assert.equal(flaeche(gefuellt), 1600);
    // Hantel mit Hals 0,004: ganz dünn ist sie nirgends → bleibt vollständig
    const hantel = vereinigen(Q10, Q(20, 0, 30, 10), Q(10, 4.998, 20, 5.002));
    istNahe(flaeche(splitterEntfernen(hantel, { minBreite: 0.01 })), 200 + 10 * 0.004, "Hantel", 1e-9);
    // Mindestfläche: Krümel 0,01² fällt weg, Loch 0,05² wird gefüllt
    const kruemel = vereinigen(Q10, Q(20, 20, 20.01, 20.01));
    assert.equal(splitterEntfernen(kruemel, { minFlaeche: 1e-3 }).length, 1);
    const pore = abziehen(Q10, Q(5, 5, 5.05, 5.05));
    assert.equal(splitterEntfernen(pore, { minFlaeche: 1e-2 })[0].loecher.length, 0);
    assert.equal(splitterEntfernen(pore, { minFlaeche: 1e-3 })[0].loecher.length, 1, "Loch 0,0025 > 0,001 bleibt");
    assert.throws(() => splitterEntfernen(pore, { minBreite: -1 }), KonturFehler);
  });

  await test("Vereinfachen: kollineare Punkte, feiner Kreis → grober Zug innerhalb der Toleranz", () => {
    const k = ausRingen([[[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [0, 10]]]);
    assert.equal(k[0].aussen.length, 4, "kollineare Punkte entfernt");
    const fein = teil(kreis([0, 0], 10, { toleranz: 1e-4 }));
    const eps = 0.05;
    const grob = vereinfachen(fein, eps);
    assert.ok(grob[0].aussen.length < fein[0].aussen.length / 3, `${grob[0].aussen.length} von ${fein[0].aussen.length} Punkten`);
    // Alle Punkte bleiben auf dem Kreis (es fallen nur Punkte weg), jede Sehne weicht höchstens eps ab
    // (+ Sehnenfehler des feinen Kreises 1e-4 + Raster)
    for (const p of grob[0].aussen) istNahe(Math.hypot(...p), 10, "Punkt auf dem Kreis", PRAEZISION);
    for (const e of [0.01, eps, 0.2]) {
      const r = vereinfachen(fein, e)[0].aussen;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++)
        assert.ok(10 - Math.hypot((r[i][0] + r[j][0]) / 2, (r[i][1] + r[j][1]) / 2) <= e + 1e-4 + 2 * PRAEZISION, `Sehne weicht mehr als ${e} ab`);
    }
    // Ein echter Knick bleibt, auch wenn er klein ist – aber größer als die Toleranz
    const knick = vereinfachen(teil([[0, 0], [10, 0], [10, 10], [5, 10.2], [0, 10]]), 0.1);
    assert.equal(knick[0].aussen.length, 5, "Knick 0,2 > 0,1 bleibt");
    assert.equal(vereinfachen(teil([[0, 0], [10, 0], [10, 10], [5, 10.05], [0, 10]]), 0.1)[0].aussen.length, 4, "Knick 0,05 fällt weg");
    assert.throws(() => vereinfachen(fein, 0), KonturFehler);
  });

  await test("Sehnen: Kreis innen/außen, Mindestzahl, Bogen, Bogen durch drei Punkte", () => {
    const r = 10, tol = 0.01;
    const k = kreis([0, 0], r, { toleranz: tol });
    const soll = Math.ceil(Math.PI / Math.acos(1 - tol / r)); // Pfeilhöhe r(1 − cos(π/n)) ≤ tol
    assert.equal(k.length, soll);
    assert.ok(r * (1 - Math.cos(Math.PI / (soll - 1))) > tol, "eine Ecke weniger wäre zu grob");
    for (const p of k) istNahe(Math.hypot(...p), r, "Ecke auf dem Kreis", 1e-12);
    istNahe(ringFlaeche(k), (soll / 2) * r * r * Math.sin((2 * Math.PI) / soll), "Fläche des n-Ecks", 1e-9);
    assert.ok(Math.PI * r * r - ringFlaeche(k) <= 2 * Math.PI * r * tol, "Flächenfehler ≤ Umfang · tol");
    // Außen: Kanten tangieren den Kreis r + z (z = Rasterzugabe 1e-4), Ecken höchstens tol außerhalb von r
    const z = 1e-4;
    const a = kreis([3, 4], r, { toleranz: tol, lage: "aussen" });
    assert.equal(a.length, Math.ceil(Math.PI / Math.acos((r + z) / (r + tol))));
    for (let i = 0, j = a.length - 1; i < a.length; j = i++)
      istNahe(Math.hypot((a[i][0] + a[j][0]) / 2 - 3, (a[i][1] + a[j][1]) / 2 - 4), r + z, "Kante berührt den Kreis r + z", 1e-9);
    for (const p of a) assert.ok(Math.hypot(p[0] - 3, p[1] - 4) <= r + tol + 1e-12, "Ecke höchstens tol außen");
    assert.ok(ringFlaeche(a) >= Math.PI * r * r, "Außen-Zug enthält den Kreis");
    // … auch nach dem Runden aufs Raster: kein Punkt einer Kante liegt näher als r am Mittelpunkt
    for (const rr of [1, 0.5, 3.3]) {
      const g = teil(kreis([0.12345, 0.6789], rr, { lage: "aussen" }))[0].aussen;
      for (let i = 0, j = g.length - 1; i < g.length; j = i++) {
        const [ax, ay] = [g[j][0] - 0.12345, g[j][1] - 0.6789], [bx, by] = [g[i][0] - 0.12345, g[i][1] - 0.6789];
        const t = Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        assert.ok(Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)) >= rr, `r ${rr}: Kante ${g[j]}–${g[i]} schneidet in den Kreis`);
      }
    }
    wirftKontur(() => kreis([0, 0], 5, { lage: "aussen", toleranz: 1e-4 }), "außen: Toleranz muss über der Rasterzugabe liegen");
    assert.equal(kreis([0, 0], 0.1, { toleranz: 0.05 }).length, 8, "Mindestens 8 Ecken");
    assert.equal(sehnenAnzahl(r, Math.PI / 2, { toleranz: tol }), Math.ceil(Math.PI / 2 / (2 * Math.acos(1 - tol / r))));

    const viertel = bogen([0, 0], 5, 0, 90);
    assert.deepEqual(viertel[0], [5, 0]);
    istNahe(viertel.at(-1)![0], 0, "Viertel Ende x", 1e-12);
    istNahe(viertel.at(-1)![1], 5, "Viertel Ende y", 1e-12);
    for (const p of viertel) assert.ok(nahe(Math.hypot(...p), 5, 1e-12) && p[0] >= -1e-12 && p[1] >= -1e-12, `${p} nicht im 1. Quadranten auf r = 5`);
    const rueck = bogen([0, 0], 5, 90, 0);
    assert.ok(nahe(rueck[0][1], 5, 1e-12) && nahe(rueck.at(-1)![0], 5, 1e-12), "Bogen im Uhrzeigersinn");

    const oben = bogen3([10, 0], [0, 10], [-10, 0]);
    assert.deepEqual(oben[0], [10, 0]);
    assert.deepEqual(oben.at(-1), [-10, 0]);
    for (const p of oben) assert.ok(nahe(Math.hypot(...p), 10, 1e-9) && p[1] >= -1e-9, `${p}: oberer Halbkreis`);
    assert.ok(bogen3([10, 0], [0, -10], [-10, 0]).every((p) => p[1] <= 1e-9), "durch m = unten → unterer Halbkreis");
    // Mitte (4, 2), r = 3; Bogen über m = (4, 5)
    for (const p of bogen3([1, 2], [4, 5], [7, 2])) istNahe(Math.hypot(p[0] - 4, p[1] - 2), 3, "Bogen3 um (4,2)", 1e-9);
    // Weit draußen (Mitte 1e6, r 0,1): ohne Verschieben löschen sich die Quadrate aus (Fehler ~1e-3)
    const w = 1e6;
    for (const p of bogen3([w + 0.1, w], [w, w + 0.1], [w - 0.1, w], { toleranz: 1e-4 })) istNahe(Math.hypot(p[0] - w, p[1] - w), 0.1, "Bogen3 weit draußen", 1e-8);
    wirftKontur(() => bogen3([0, 0], [1, 1], [2, 2]), "kollineare Punkte");
    wirftKontur(() => bogen3([0, 0], [0, 0], [2, 2]), "doppelter Punkt");
    // Sehr flacher Bogen (Pfeilhöhe 1e-4 auf 1e8): eine Sehne genügt – kein „zu fein“ durch Auslöschung
    assert.equal(bogen3([0, 0], [5e7, 1e-4], [1e8, 0]).length, 2);
    // D-Form aus Bogen + Gerade: halbe Kreisfläche (n-Eck-Anteil)
    const d = teil(oben);
    assert.ok(nahe(flaeche(d), (Math.PI * 100) / 2, Math.PI * 10 * 0.01 + umfang(d) * PRAEZISION), `D-Form ${flaeche(d)}`);
  });

  await test("Band aus offener Linie: flach exakt, eckig, rund, Ecke spitz", () => {
    const flach = band([[0, 0], [10, 0]], 2, { enden: "flach" });
    assert.equal(flaeche(flach), 20);
    assert.deepEqual(grenzen(flach), { min: [0, -1], max: [10, 1] });
    assert.equal(flaeche(band([[0, 0], [10, 0]], 2, { enden: "eckig" })), 24);
    const tol = 0.01, rund = flaeche(band([[0, 0], [10, 0]], 2, { enden: "rund", toleranz: tol }));
    assert.ok(rund <= 20 + Math.PI && rund >= 20 + Math.PI - 2 * Math.PI * tol, `rund ${rund}`);
    assert.equal(flaeche(band([[0, 0], [10, 0], [10, 10]], 2, { enden: "flach", ecken: "spitz" })), 40, "Mittellinie 20 × Breite 2");
    wirftKontur(() => band([[0, 0]], 2), "ein Punkt");
    wirftKontur(() => band([[0, 0], [1, 0]], 0), "Breite 0");
  });

  await test("Raster 1e-4: Rundung, Ungültiges, Bereich", () => {
    const k = teil(rechteck(0.00004, 0, 1.23456, 1));
    assert.deepEqual(grenzen(k), { min: [0, 0], max: [1.2346, 1] });
    istNahe(flaeche(k), 1.2346, "gerundete Fläche", 1e-12);
    assert.equal(runden(0.1 + 0.2), 0.3);
    assert.equal(runden(-2.00004), -2);
    wirftKontur(() => teil(rechteck(0, 0, NaN, 1)), "NaN");
    wirftKontur(() => teil(rechteck(0, 0, Infinity, 1)), "unendlich");
    wirftKontur(() => teil(rechteck(0, 0, 1e13, 1)), "zu groß für das Raster");
    wirftKontur(() => versetzen(Q10, NaN), "Versatz NaN");
    wirftKontur(() => kreis([0, 0], 0), "Radius 0");
    wirftKontur(() => kreis([0, 0], 1e9, { toleranz: 1e-9 }), "Toleranz zu fein (sonst endlos)");
    assert.deepEqual(ausRingen([]), []);
    assert.deepEqual(ausRingen([[[0, 0], [1, 1]]]), [], "zwei Punkte sind keine Fläche");
    istNahe(ringUmfang(rechteck(0, 0, 3, 4)), 14, "Umfang");
  });

  await test("Grenzwerte: unendlich und riesig → KonturFehler statt leerer Kontur oder vollem Speicher", () => {
    wirftKontur(() => band([[0, 0], [1, 0]], Infinity), "Bandbreite unendlich");
    assert.throws(() => band([[0, 0], [1, 0]], Infinity), /Bandbreite/, "die Meldung nennt die Breite, nicht den Rechenbereich");
    wirftKontur(() => band([[0, 0], [1, 0]], NaN), "Bandbreite NaN");
    wirftKontur(() => band([[0, 0], [1, 0], [1, 1]], 1, { ecken: "spitz", gehrung: 0.5 }), "Band: Gehrung unter 1");
    wirftKontur(() => vereinfachen(Q10, Infinity), "Vereinfachen: Toleranz unendlich");
    // Runde Ecken: Clipper2 rechnete π / acos(1 − tol/|d|) Sehnen – bei 1e20 mm unendlich viele (Speicher voll)
    wirftKontur(() => versetzen(Q10, 1e20), "Versatz 1e20 rund");
    wirftKontur(() => band([[0, 0], [1, 0]], 2e20, { enden: "rund" }), "Band 2e20 rund");
    // Skaliert unendlich (1e305 · 1e4): Clipper2 verwürfe das still → leere Kontur; nach innen genauso ein Fehler
    wirftKontur(() => versetzen(Q10, 1e305, { toleranz: 1e305 }), "Versatz 1e305");
    wirftKontur(() => versetzen(Q10, -1e305, { ecken: "spitz" }), "Versatz −1e305");
    wirftKontur(() => band([[0, 0], [1, 0]], 1e305, { ecken: "spitz" }), "Band 1e305 spitz");
    // Rund im Bereich, aber zu viele Sehnen: π / acos(1 − 0,01/3e7) ≈ 1,2e5 je Vollkreis > 1e5 (Grenze der Sehnenzüge)
    assert.ok(Math.PI / Math.acos(1 - 0.01 / 3e7) > 1e5);
    wirftKontur(() => versetzen(Q10, 3e7), "Versatz 3e7 rund");
    // Versatz selbst im Bereich, Ergebnis nicht: Rechteck bei 8e11 mm + 2e11 mm Versatz
    wirftKontur(() => versetzen(teil(rechteck(8e11, 0, 8e11 + 10, 10)), 2e11, { ecken: "spitz" }), "Ergebnis 1e12 mm");
    // Spitz: Ergebnis 1e12 mm liegt außerhalb des Rasters (± 9e11 mm)
    wirftKontur(() => versetzen(Q10, 1e12, { ecken: "spitz" }), "Versatz 1e12 spitz");
    wirftKontur(() => band([[0, 0], [1, 0]], 2e12, { enden: "flach", ecken: "spitz" }), "Band 2e12 flach");
    // Groß, aber im Bereich, geht weiter: Kanten exakt um d verschoben
    assert.deepEqual(grenzen(versetzen(Q10, 1e6)), { min: [-1e6, -1e6], max: [1e6 + 10, 1e6 + 10] });
    assert.deepEqual(grenzen(versetzen(Q10, 1e8, { ecken: "spitz" })), { min: [-1e8, -1e8], max: [1e8 + 10, 1e8 + 10] });
    // Winzig bleibt leer (unter dem Raster), kein Fehler
    assert.deepEqual(band([[0, 0], [1, 0]], 1e-5, { enden: "rund" }), []);
  });
}

// ── 2. Kern ────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
// Zählt Anfragen je Art (Gegenprobe: ohne Löcher kein info)
const anfragen = new Map<string, number>();
const k: KernV2 = {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) {
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    return roh.anfrage(art, daten, o);
  },
};
const info = (h: Handle) => k.anfrage("info", { handle: h });
const handleZahl = async () => (await k.anfrage("status", {})).handles;
// Wie wirftKern, verlangt aber die Klasse KernFehler (Fern unterscheidet daran kern_fehler von intern)
async function wirftKernFehler(p: Promise<unknown>, code: KernFehler["code"]) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof KernFehler, `${(e as Error)?.constructor?.name} statt KernFehler: ${(e as Error)?.message}`);
    assert.equal(e.code, code, `falscher Fehlercode: ${e.code} – ${e.message}`);
    return;
  }
  assert.fail(`erwartet: KernFehler ${code}`);
}
async function wirftKern(p: Promise<unknown>, code: KernFehler["code"]) {
  try {
    await p;
  } catch (e) {
    assert.equal((e as KernFehler).code, code, `falscher Fehlercode: ${(e as KernFehler).code} – ${(e as Error).message}`);
    return;
  }
  assert.fail(`erwartet: Fehler ${code}`);
}
const nahe3 = (a: Vec3, b: Vec3, tol = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const REL = 1e-6; // Vertragsmaß für ebene Körper (vertrag-test.ts)

await test(`[${kernArt}] Quadrat-Ring hochziehen: V = (40² − 20²)·5, ein gültiger Körper, 10 Flächen`, async () => {
  const vor = new Map(anfragen);
  const r = await konturHochziehen(k, RING, { hoehe: 5 });
  assert.equal(r.koerper.length, 1);
  const i = await info(r.koerper[0]);
  istNahe(i.volumen, 1200 * 5, "Volumen", 0, REL);
  assert.equal(i.koerper, 1);
  assert.ok(i.gueltig);
  assert.equal(i.flaechen.length, 10, "4 außen + 4 innen + Boden + Deckel");
  assert.ok(nahe3(i.min, [0, 0, 0]) && nahe3(i.max, [40, 40, 5]), `Box ${i.min} … ${i.max}`);
  assert.equal((anfragen.get("regionen") ?? 0) - (vor.get("regionen") ?? 0), 1, "EIN regionen-Aufruf");
  assert.equal((anfragen.get("info") ?? 0) - (vor.get("info") ?? 0), 2 + 1, "info je Region (Ring + Loch-Scheibe), hier + 1 Prüfung");
});

await test(`[${kernArt}] Ring mit Kreisloch: Volumen = (1600 − n-Eck)·h, n-Eck gegen πr²`, async () => {
  const r = 8, tol = 0.01, h = 3;
  const loch = kreis([20, 20], r, { toleranz: tol });
  const kontur = teil(rechteck(0, 0, 40, 40), [loch]);
  const nEck = Math.ceil(Math.PI / Math.acos(1 - tol / r));
  const aN = (nEck / 2) * r * r * Math.sin((2 * Math.PI) / nEck); // analytisch, ohne Raster
  assert.ok(Math.PI * r * r - aN <= 2 * Math.PI * r * tol, "n-Eck innerhalb der Sehnentoleranz");
  const rasterFehler = ringUmfang(loch) * PRAEZISION;
  istNahe(flaeche(kontur), 1600 - aN, "2D-Fläche", rasterFehler);
  const e = await konturHochziehen(k, kontur, { hoehe: h });
  const i = await info(e.koerper[0]);
  istNahe(i.volumen, flaeche(kontur) * h, "Volumen = Fläche · h", 0, REL);
  istNahe(i.volumen, (1600 - aN) * h, "Volumen analytisch", rasterFehler * h);
  assert.equal(i.koerper, 1);
  assert.equal(kontur[0].loecher[0].length, nEck, "das Raster verschluckt keine Ecke");
  assert.equal(i.flaechen.length, 4 + nEck + 2);
});

await test(`[${kernArt}] Insel im Loch: zwei Körper, Volumen (3600 − 1600 + 400)·h, vereint und einzeln`, async () => {
  const k3 = ausRingen([rechteck(0, 0, 60, 60), rechteck(10, 10, 50, 50), rechteck(20, 20, 40, 40)], "evenodd");
  const ein = await konturHochziehen(k, k3, { hoehe: 2 });
  assert.equal(ein.koerper.length, 1);
  const i = await info(ein.koerper[0]);
  istNahe(i.volumen, 2400 * 2, "vereint", 0, REL);
  assert.equal(i.koerper, 2, "Ring und Insel sind getrennte Volumenkörper");
  const einzeln = await konturHochziehen(k, k3, { hoehe: 2, vereinen: false });
  assert.equal(einzeln.koerper.length, 2);
  const v = (await Promise.all(einzeln.koerper.map(info))).map((x) => x.volumen).sort((a, b) => a - b);
  istNahe(v[0], 400 * 2, "Insel", 0, REL);
  istNahe(v[1], 2000 * 2, "Ring", 0, REL);
  const f = await konturFlaechen(k, k3);
  assert.equal(f.flaechen.length, 2);
  const fl = (await Promise.all(f.flaechen.map(info))).map((x) => x.flaeche);
  istNahe(fl[0], flaeche([k3[0]]), "Fläche 1 in Teil-Reihenfolge", 0, REL);
  istNahe(fl[1], flaeche([k3[1]]), "Fläche 2 in Teil-Reihenfolge", 0, REL);
});

await test(`[${kernArt}] Verwechslung: Loch-Scheibe so groß wie ein anderes Teil → das Teil wird gewählt`, async () => {
  // Teil A: 30² mit Loch 10² (Loch-Scheibe 100), Teil B: 10² bei x 40…50 (auch 100)
  const kontur = vereinigen(abziehen(Q(0, 0, 30, 30), Q(10, 10, 20, 20)), Q(40, 10, 50, 20));
  const e = await konturHochziehen(k, kontur, { hoehe: 4, vereinen: false });
  const infos = await Promise.all(e.koerper.map(info));
  const b = infos.find((x) => nahe(x.volumen, 400, 0, REL));
  assert.ok(b, "Körper B fehlt");
  assert.ok(nahe3(b.min, [40, 10, 0]) && nahe3(b.max, [50, 20, 4]), `B liegt bei ${b.min} … ${b.max} statt im Loch von A`);
  istNahe(infos.reduce((s, x) => s + x.volumen, 0), (800 + 100) * 4, "Summe", 0, REL);
});

await test(`[${kernArt}] Berührungen: Loch berührt Außenrand (T-Stoß, Kante geteilt), Löcher und Teile an einer Ecke`, async () => {
  // Raute von Unter- bis Oberkante: Clipper liefert EINEN Außenring mit doppeltem Knoten (kein Loch). fwkern
  // teilt ihn in zwei Regionen (beide gehören zum Teil – Zuordnung über die Lage, nicht 1 Region je Teil),
  // WASM (Fuzzy) lässt eine Fläche mit Berührpunkt. Beides ist richtig, solange die Fläche stimmt.
  const raute = abziehen(Q(0, 0, 20, 20), teil([[10, 0], [15, 10], [10, 20], [5, 10]]));
  assert.equal(raute.length, 1);
  assert.equal(raute[0].loecher.length, 0);
  istNahe(flaeche(raute), 300, "Raute 2D", 1e-9);
  const rf = await konturFlaechen(k, raute);
  assert.equal(rf.flaechen.length, kernArt === "nativ" ? 2 : 1, "Regionen der Raute");
  istNahe((await Promise.all(rf.flaechen.map(info))).reduce((s, i) => s + i.flaeche, 0), 300, "Regionen-Fläche", 0, REL);
  istNahe((await info((await konturHochziehen(k, raute, { hoehe: 1 })).koerper[0])).volumen, 400 - 100, "Raute", 0, REL);
  // Dreiecksloch mit Spitze (10, 0) auf der Unterkante: der Kern teilt die Außenkante dort (Rückfall-Zuordnung)
  const t = abziehen(Q(0, 0, 20, 20), teil([[10, 0], [15, 10], [5, 10]]));
  assert.equal(t[0].loecher.length, 1, "Clipper liefert das berührende Loch als Loch");
  istNahe((await info((await konturHochziehen(k, t, { hoehe: 1 })).koerper[0])).volumen, 400 - 50, "T-Stoß", 0, REL);
  const zwei = abziehen(Q(0, 0, 30, 30), vereinigen(Q(5, 5, 15, 15), Q(15, 15, 25, 25)));
  assert.equal(zwei[0].loecher.length, 2);
  istNahe((await info((await konturHochziehen(k, zwei, { hoehe: 1 })).koerper[0])).volumen, 900 - 200, "Löcher an einer Ecke", 0, REL);
  const ecke = vereinigen(Q10, Q(10, 10, 20, 20));
  assert.equal(ecke.length, 2);
  istNahe((await info((await konturHochziehen(k, ecke, { hoehe: 1 })).koerper[0])).volumen, 200, "Teile an einer Ecke", 0, REL);
});

await test(`[${kernArt}] Ebenen: senkrecht (x = 5), negativ, schief – Volumen und Lage`, async () => {
  const seite: Ebene = { ursprung: [5, 5, 5], normale: [1, 0, 0], xRichtung: [0, 1, 0] }; // v = n × x = +z
  const a = await info((await konturHochziehen(k, RING, { ebene: seite, hoehe: 5 })).koerper[0]);
  istNahe(a.volumen, 6000, "senkrecht", 0, REL);
  assert.ok(nahe3(a.min, [5, 5, 5]) && nahe3(a.max, [10, 45, 45]), `Box ${a.min} … ${a.max}`);
  const b = await info((await konturHochziehen(k, RING, { ebene: seite, hoehe: -5 })).koerper[0]);
  assert.ok(nahe3(b.min, [0, 5, 5]) && nahe3(b.max, [5, 45, 45]), `negativ: Box ${b.min} … ${b.max}`);
  const s3 = 1 / Math.sqrt(3), s2 = 1 / Math.sqrt(2);
  const schief: Ebene = { ursprung: [1, 2, 3], normale: [s3, s3, s3], xRichtung: [s2, -s2, 0] };
  const c = await konturHochziehen(k, RING, { ebene: schief, hoehe: 2.5 });
  const ci = await info(c.koerper[0]);
  istNahe(ci.volumen, 3000, "schief", 0, REL);
  // Der Boden liegt in der Ebene: Abstand des Ursprungs zur Bodenfläche 0 (Ecke (0,0) des Rings)
  const m = await k.anfrage("messen", { a: { punkt: [1, 2, 3] }, b: { handle: c.koerper[0] } });
  assert.ok(m.abstand < 1e-6, `Ursprung liegt nicht auf dem Körper (${m.abstand})`);
  await wirftKern(konturHochziehen(k, RING, { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 1] }, hoehe: 1 }), "ungueltige_eingabe");
  await wirftKern(konturHochziehen(k, RING, { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0.01] }, hoehe: 1 }), "ungueltige_eingabe");
});

await test(`[${kernArt}] Ebenen mit gerundeter X-Richtung (Fern 6 Stellen, n·x ≠ 0) werden angenommen`, async () => {
  // n·x = 1e-6/√(1 + 1e-12): x wird auf die Ebene projiziert → (1, 0, 0), der Ring liegt wie auf dem Bett
  const fast: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 1e-6] };
  const a = await info((await konturHochziehen(k, RING, { ebene: fast, hoehe: 5 })).koerper[0]);
  istNahe(a.volumen, 6000, "fast in der Ebene", 0, REL);
  assert.ok(nahe3(a.min, [0, 0, 0]) && nahe3(a.max, [40, 40, 5]), `Box ${a.min} … ${a.max}`);
  // n = (1, 2, 3)/√14, x = (13, −2, −3)/√182 (Projektion von +x), beide auf 6 Nachkommastellen gerundet
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const n: Vec3 = [1, 2, 3].map((v) => r6(v / Math.sqrt(14))) as Vec3, x: Vec3 = [13, -2, -3].map((v) => r6(v / Math.sqrt(182))) as Vec3;
  assert.ok(Math.abs(n[0] * x[0] + n[1] * x[1] + n[2] * x[2]) > 1e-7, "Vorbedingung: gerundet nicht mehr senkrecht");
  const b = await info((await konturHochziehen(k, RING, { ebene: { ursprung: [1, 2, 3], normale: n, xRichtung: x }, hoehe: 5 })).koerper[0]);
  istNahe(b.volumen, 6000, "gerundete Ebene", 0, REL);
});

await test(`[${kernArt}] EIN Boolean: Ring-Tasche 3 tief aus Quader, Ohren mit vereinen an einen Körper`, async () => {
  const quader = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [50, 50, 10] } })).koerper;
  const oben: Ebene = { ursprung: [5, 5, 10], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
  const vor = anfragen.get("boolean") ?? 0;
  const t = await konturHochziehen(k, RING, { ebene: oben, hoehe: -3, boolean: { art: "abziehen", ziel: quader } });
  assert.equal((anfragen.get("boolean") ?? 0) - vor, 1, "genau ein Boolean");
  const i = await info(t.koerper[0]);
  istNahe(i.volumen, 25000 - 1200 * 3, "Tasche", 0, REL);
  assert.equal(i.koerper, 1);
  assert.ok(t.historie && t.historie.abbildung.length > 0, "Historie des Booleans");
  // Zwei Ohren (Kreise r 5 an zwei Ecken) mit dem Quader vereinen. Das n-Eck (Ecke bei 0°, n = 50) ist
  // achsensymmetrisch (180°/7,2° ganzzahlig) → je Viertel A_n/4; je Ohr liegt ein Viertel im Quader:
  // V = 25000 + 2 · ¾ · A_n · 0,4, Raster-Budget Umfang · 1e-4 · 0,4
  const nOhr = Math.ceil(Math.PI / Math.acos(1 - 0.01 / 5));
  assert.equal(nOhr, 50);
  const aOhr = (nOhr / 2) * 25 * Math.sin((2 * Math.PI) / nOhr);
  const ohren = vereinigen(teil(kreis([0, 0], 5)), teil(kreis([50, 50], 5)));
  const u = await konturHochziehen(k, ohren, { hoehe: 0.4, boolean: { art: "vereinen", ziel: quader } });
  const ui = await info(u.koerper[0]);
  istNahe(ui.volumen, 25000 + 1.5 * aOhr * 0.4, "Ohren analytisch", umfang(ohren) * PRAEZISION * 0.4);
  assert.equal(ui.koerper, 1);
});

await test(`[${kernArt}] Ohne Löcher kein info; Versatz → hochziehen (spitz exakt, rund = 2D-Fläche)`, async () => {
  const zwei = vereinigen(Q10, Q(20, 0, 30, 10));
  const vor = anfragen.get("info") ?? 0;
  const e = await konturHochziehen(k, zwei, { hoehe: 1 });
  assert.equal((anfragen.get("info") ?? 0) - vor, 0, "ohne Löcher fragt der Profilbau kein info");
  istNahe((await info(e.koerper[0])).volumen, 200, "zwei Quadrate", 0, REL);
  const spitz = await info((await konturHochziehen(k, versetzen(Q10, 2, { ecken: "spitz" }), { hoehe: 2 })).koerper[0]);
  istNahe(spitz.volumen, 196 * 2, "spitz", 0, REL);
  const rundK = versetzen(Q10, 2, { ecken: "rund", toleranz: 0.01 });
  const rund = await info((await konturHochziehen(k, rundK, { hoehe: 2 })).koerper[0]);
  istNahe(rund.volumen, flaeche(rundK) * 2, "rund = 2D-Fläche · h", 0, REL);
  const analytisch = (100 + 80 + Math.PI * 4) * 2;
  assert.ok(rund.volumen <= analytisch && rund.volumen >= analytisch - 2 * Math.PI * 2 * 0.01 * 2 - 1e-3, `rund ${rund.volumen} gegen ${analytisch}`);
});

// fwkern legte in „regionen“ früher den ganzen Splitter-Stand als eigenes Handle ab (geometry.cpp, allPieces), das
// keine Antwort nannte. Seit W0 löscht der Kern ihn selbst – beide Kerne halten genau die gemeldeten Handles.
const verborgenJeRegionen = 0;
await test(`[${kernArt}] Handles: alles gemeldet, Ergebnis + zwischen = gemeldet, nichts Eigenes verborgen`, async () => {
  const k3 = ausRingen([rechteck(0, 0, 60, 60), rechteck(10, 10, 50, 50), rechteck(20, 20, 40, 40)], "evenodd");
  const vorher = await handleZahl();
  const belegt: Handle[] = [];
  const e = await konturHochziehen(k, k3, { hoehe: 1, belegen: (h) => belegt.push(h) });
  assert.equal(new Set(belegt).size, belegt.length, "kein Handle doppelt gemeldet");
  assert.deepEqual([...e.koerper, ...e.zwischen].sort((a, b) => a - b), [...belegt].sort((a, b) => a - b));
  const mehr = (await handleZahl()) - vorher;
  assert.ok(mehr >= belegt.length && mehr <= belegt.length + verborgenJeRegionen, `Kern hält ${mehr} Handles mehr, gemeldet ${belegt.length}`);
  // Flächen allein
  const vor2 = await handleZahl(), b2: Handle[] = [];
  const f = await konturFlaechen(k, RING, { belegen: (h) => b2.push(h) });
  assert.deepEqual([...f.flaechen, ...f.zwischen].sort((a, b) => a - b), [...b2].sort((a, b) => a - b));
  const mehr2 = (await handleZahl()) - vor2;
  assert.ok(mehr2 >= b2.length && mehr2 <= b2.length + verborgenJeRegionen, `Flächen: ${mehr2} statt ${b2.length}`);
  assert.equal(f.zwischen.length, 2 + 1, "2 Kurven + Loch-Scheibe");
  await k.anfrage("aufraeumen", { lebend: [] });
});

await test(`[${kernArt}] Fehler: leer, Höhe 0, ungültige Koordinaten (als KernFehler), abgebrochen`, async () => {
  await wirftKern(konturHochziehen(k, [], { hoehe: 1 }), "ungueltige_eingabe");
  await wirftKern(konturFlaechen(k, splitterEntfernen(abziehen(Q10, Q(0.0003, 0, 10, 10)), { minBreite: 0.01 })), "ungueltige_eingabe");
  await wirftKern(konturHochziehen(k, RING, { hoehe: 0 }), "ungueltige_eingabe");
  // Ungültige Koordinaten kommen als KernFehler heraus, nicht als KonturFehler
  await wirftKernFehler(konturHochziehen(k, [{ aussen: [[0, 0], [NaN, 0], [1, 1]], loecher: [] }], { hoehe: 1 }), "ungueltige_eingabe");
  await wirftKernFehler(konturFlaechen(k, [{ aussen: rechteck(0, 0, 1e13, 1), loecher: [] }]), "ungueltige_eingabe");
  const ac = new AbortController();
  ac.abort();
  await wirftKern(konturHochziehen(k, RING, { hoehe: 1, signal: ac.signal }), "abgebrochen");
});

await test(`[${kernArt}] Tempo: 30 Ringe mit Loch (Text-Größenordnung)`, async () => {
  const viele = vereinigen(...Array.from({ length: 30 }, (_, i) => abziehen(Q((i % 6) * 12, Math.floor(i / 6) * 12, (i % 6) * 12 + 10, Math.floor(i / 6) * 12 + 10), Q((i % 6) * 12 + 3, Math.floor(i / 6) * 12 + 3, (i % 6) * 12 + 7, Math.floor(i / 6) * 12 + 7))));
  const t0 = performance.now();
  const e = await konturHochziehen(k, viele, { hoehe: 2 });
  const ms = performance.now() - t0;
  const i = await info(e.koerper[0]);
  istNahe(i.volumen, 30 * (100 - 16) * 2, "30 Ringe", 0, REL);
  assert.equal(i.koerper, 30);
  console.log(`  30 Ringe: ${ms.toFixed(0)} ms`);
  await k.anfrage("aufraeumen", { lebend: [] });
});

console.log(`\nAlle ${n} Kontur2D-Tests bestanden (${kernArg ? `Kern: ${kernArt}` : "rein + Kern: wasm"}).`);

if (!kernArg) {
  // fwkern in einem eigenen Prozess (eigener Worker, eigener Zustand)
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ"], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
