// Fast achsparallele Werkzeuge vor dem Boolean angleichen (werkzeugAngleichen in
// src/werkzeuge/werkzeugbau.ts, aufgerufen von werkzeugBauen). Rein: was angeglichen wird (Neigung bis ANGLEICH_WINKEL,
// Versatz bis ANGLEICH_VERSATZ), was bleibt (genau achsparallel, gewollte Neigungen), dass jede Ecke höchstens den
// Versatz wandert und das Profil eben bleibt. Kern (beide): der gemeldete Fall „Prisma 0,002°“ als Werkzeug – über
// werkzeugBauen und den Teil-Cache stimmt das Volumen in beiden Kernen (ohne Angleich ließen beide das Werkzeug still
// weg; seit der Ergebnisprüfung im Boolean lehnt der WASM-Kern es ab, der native lässt es weiter weg).
//   node scripts/angleich-test.ts               → rein + WASM, dann nativ in eigenem Prozess
//   node scripts/angleich-test.ts --kern=nativ  → nur der Kern-Teil mit fwkern (FW_ADDON_PATH)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Ebene, Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { einheit, kreuz, mal, minus, plus, punkt } from "../src/werkzeuge/mathe.ts";
import { ANGLEICH_VERSATZ, ANGLEICH_WINKEL, achteckPunkte, type Werkzeug, Werkzeugbau, werkzeugAngleichen, werkzeugBauen, werkzeugVolumen } from "../src/werkzeuge/werkzeugbau.ts";
import { rohrPrismaSchnitt } from "./rohrschnitt.ts";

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
const GRAD = Math.PI / 180;
const abstand = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const BETT: Ebene = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
// Größte Verschiebung zwischen einander entsprechenden Punkten
const weiteste = (vorher: Vec3[], nachher: Vec3[]) => Math.max(...vorher.map((p, i) => abstand(p, nachher[i])));
// Ecken eines Prismas: Profil und Ende der Hochzieh-Richtung (der Kern normiert die Richtung)
const prismaEcken = (w: Werkzeug) => (w.art === "prisma" ? [...w.punkte, ...w.punkte.map((p) => plus(p, mal(einheit(w.richtung), w.hoehe)))] : []);
// Punkt (u, v, Höhe) im Ebenensystem wie rundrechteck.ts/profilbau.ts: X senkrecht zur Normale projiziert, Y = N × X
function imRahmen(e: Ebene, [u, v, h]: Vec3): Vec3 {
  const n = einheit(e.normale), x = einheit(minus(e.xRichtung, mal(n, punkt(e.xRichtung, n))));
  return plus(e.ursprung, plus(mal(x, u), plus(mal(kreuz(n, x), v), mal(n, h))));
}

// Der gemeldete Fall (Volumenbilanz Fall 322, vertrag-test „Prisma 0,002°“): Rohr und ein Prisma radial durch die Wand,
// die kurze Seite (0,72 mm, Ecken 1 → 2) um 0,002° aus der Senkrechten geneigt
const ROHR = { ra: 68.74786030966789, ri: 66.41800571908243, h: 25.08147400803864 };
const P322: Vec3[] = [[-57.83238318387418, 33.183998331757934, 3.788701630408359], [-66.67638029705269, 0.15033459804889304, 3.788701630408359], [-66.67638675261303, 0.15031048555691484, 4.503801695334201], [-62.25438174046343, 16.667166464903413, 21.602333975983857], [-57.83238318387418, 33.183998331757934, 4.503801695334201]];
const N322: Vec3 = [-0.965979511910888, 0.2586186044514249, 0];
const prisma322 = (punkte: Vec3[] = P322): Werkzeug => ({ art: "prisma", ebene: { ursprung: punkte[0], normale: N322, xRichtung: [-N322[1], N322[0], 0] }, punkte, richtung: N322, hoehe: 5.7793650780804455, rolle: "schaft" });
const punkteVon = (w: Werkzeug) => (w.art === "prisma" ? w.punkte : []);

// ── 1. rein ────────────────────────────────────────────────────────────────────────────────────────────────
if (!kernArg) {
  await test("Schwellen: Winkel 1e-3 rad (Flächen-Vereinen der Kerne), Versatz 1e-4 mm (10 × Fuzzy, 1/10 der Anzeige)", () => {
    assert.equal(ANGLEICH_WINKEL, 1e-3);
    assert.equal(ANGLEICH_VERSATZ, 1e-4);
  });

  await test("Genau achsparallele Werkzeuge bleiben unverändert (dasselbe Objekt)", () => {
    const ws: Werkzeug[] = [
      { art: "zylinder", basis: [1, 2, 3], achse: [0, 0, 1], radius: 3, hoehe: 10, rolle: "schaft" },
      { art: "zylinder", basis: [1, 2, 3], achse: [0, -1, 0], radius: 3, hoehe: 10, rolle: "schaft" },
      { art: "kegel", basis: [0, 0, 0], achse: [1, 0, 0], radius1: 3, radius2: 1, hoehe: 4, rolle: "fase" },
      { art: "quader", ecke: [0, 0, 0], groesse: [1, 2, 3] },
      { art: "prisma", ebene: BETT, punkte: [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], richtung: [0, 0, 1], hoehe: 5, rolle: "mutter" },
      // schräg gewollt: 30° und 45° – weit über der Schwelle
      { art: "zylinder", basis: [0, 0, 0], achse: [0, Math.sin(30 * GRAD), Math.cos(30 * GRAD)], radius: 2, hoehe: 8, rolle: "schaft" },
      { art: "prisma", ebene: BETT, punkte: [[0, 0, 0], [3, 3, 0], [0, 6, 0]], richtung: [0, 0, 1], hoehe: 5, rolle: "mutter" },
      { art: "achteck", basis: [0, 0, 0], achse: [0, 0, 1], u: [1, 0, 0], r: 4, hoehe: 3 },
      { art: "rundquader", ebene: BETT, mitte: [2, 3], breite: 10, tiefe: 6, radius: 1, hoehe: 4 },
      { art: "drehprofil", profil: { start: [0, 0], segmente: [{ art: "linie", nach: [5, 0] }, { art: "linie", nach: [5, 5] }, { art: "linie", nach: [0, 5] }] } },
    ];
    for (const w of ws) assert.equal(werkzeugAngleichen(w), w, `${w.art}: verändert`);
  });

  await test("Prisma 0,002° (Fall 322): die kurze Seite wird genau senkrecht, eine Ecke wandert 2,5e-5 mm, das Profil bleibt eben", () => {
    const w = prisma322(), g = werkzeugAngleichen(w);
    assert.notEqual(g, w, "nicht angeglichen");
    const p = punkteVon(g);
    assert.equal(p.length, 5);
    // Ecken 1 und 2 haben jetzt dieselbe Lage quer (x und y), die Höhen bleiben
    assert.ok(Math.abs(p[1][0] - p[2][0]) < 1e-12 && Math.abs(p[1][1] - p[2][1]) < 1e-12, `Seite nicht senkrecht: ${JSON.stringify([p[1], p[2]])}`);
    assert.equal(p[1][2], P322[1][2]);
    assert.equal(p[2][2], P322[2][2]);
    // jede Ecke höchstens ANGLEICH_VERSATZ; die anderen drei unverändert
    const versatz = p.map((q, i) => abstand(q, P322[i]));
    assert.ok(Math.max(...versatz) <= ANGLEICH_VERSATZ, `Versatz ${versatz}`);
    assert.ok(Math.max(...versatz) > 1e-5, "kaum bewegt – war die Seite geneigt?");
    for (const i of [0, 3, 4]) assert.deepEqual(p[i], P322[i], `Ecke ${i}`);
    // eben: alle Ecken in derselben Ebene ⊥ richtung (die Richtung ist waagrecht und bleibt)
    const rho = (q: Vec3) => q[0] * N322[0] + q[1] * N322[1] + q[2] * N322[2];
    for (const q of p) assert.ok(Math.abs(rho(q) - rho(p[0])) < 1e-12, "Profil nicht mehr eben");
    assert.deepEqual(g.art === "prisma" && g.richtung, N322);
    // Volumen fast gleich: eine Ecke um δ verschoben ändert die Fläche höchstens um δ · |Nachbar davor − Nachbar danach| / 2
    const grenze = 5.78 * versatz.reduce((s, d, i) => s + (d * abstand(P322[(i + 1) % 5], P322[(i + 4) % 5])) / 2, 0);
    const dv = Math.abs(werkzeugVolumen(g) - werkzeugVolumen(w));
    assert.ok(dv > 0 && dv <= grenze, `Volumen ändert sich um ${dv} (Grenze ${grenze})`);
  });

  await test("Gewollte Neigung bleibt: dieselbe 0,002° an einer 20 mm langen Seite (Versatz 7e-4 mm), 0,1° an einer 5 µm kurzen (Winkel über der Schwelle)", () => {
    const lang: Vec3[] = [[0, 0, 0], [10, 0, 0], [10 + 20 * Math.tan(0.002 * GRAD), 0, 20], [0, 0, 20]];
    const w1: Werkzeug = { art: "prisma", ebene: { ursprung: [0, 0, 0], normale: [0, 1, 0], xRichtung: [1, 0, 0] }, punkte: lang, richtung: [0, 1, 0], hoehe: 4, rolle: "schaft" };
    assert.equal(werkzeugAngleichen(w1), w1, "20 mm-Seite angeglichen");
    const x = 10 + 0.005 * Math.tan(0.1 * GRAD);
    const kurz: Vec3[] = [[0, 0, 0], [10, 0, 0], [x, 0, 0.005], [x, 0, 6], [0, 0, 6]];
    const w2: Werkzeug = { ...w1, punkte: kurz } as Werkzeug;
    assert.equal(werkzeugAngleichen(w2), w2, "0,1° angeglichen");
  });

  await test("Rechteck um 0,002° gedreht (2 × 1 mm): achsparallel, Mittelpunkt bleibt, Versatz unter der Schwelle", () => {
    const w = 0.002 * GRAD, c = Math.cos(w), s = Math.sin(w);
    const ecken: Vec3[] = [[-1, -0.5, 7], [1, -0.5, 7], [1, 0.5, 7], [-1, 0.5, 7]].map(([x, y, z]) => [5 + c * x - s * y, 3 + s * x + c * y, z]);
    const wz: Werkzeug = { art: "prisma", ebene: { ...BETT, ursprung: [5, 3, 7] }, punkte: ecken, richtung: [0, 0, -1], hoehe: 4, rolle: "mutter" };
    const p = punkteVon(werkzeugAngleichen(wz));
    assert.equal(p.length, 4);
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4];
      assert.ok(a[0] === b[0] || a[1] === b[1], `Kante ${i} nicht achsparallel: ${JSON.stringify([a, b])}`);
      assert.ok(abstand(a, ecken[i]) <= ANGLEICH_VERSATZ, `Ecke ${i} wandert ${abstand(a, ecken[i])}`);
      assert.equal(a[2], 7);
    }
    const mx = p.reduce((x, q) => x + q[0], 0) / 4, my = p.reduce((x, q) => x + q[1], 0) / 4;
    assert.ok(Math.abs(mx - 5) < 1e-12 && Math.abs(my - 3) < 1e-12, "Mittelpunkt gewandert");
  });

  await test("Richtungen: Zylinder-Achse 0,001° (h 5, r 1: Versatz 8,9e-5) → genau Z; bei h 10 bleibt sie; Rauschen 6e-17 → 0", () => {
    const a: Vec3 = [Math.sin(0.001 * GRAD), 0, Math.cos(0.001 * GRAD)];
    const z5 = werkzeugAngleichen({ art: "zylinder", basis: [0, 0, 0], achse: a, radius: 1, hoehe: 5, rolle: "schaft" });
    assert.deepEqual(z5.art === "zylinder" && z5.achse, [0, 0, 1]);
    const z10: Werkzeug = { art: "zylinder", basis: [0, 0, 0], achse: a, radius: 1, hoehe: 10, rolle: "schaft" };
    assert.equal(werkzeugAngleichen(z10), z10);
    const rauschen = werkzeugAngleichen({ art: "zylinder", basis: [0, 0, 0], achse: [Math.cos(90 * GRAD), 0, 1], radius: 3, hoehe: 40, rolle: "schaft" });
    assert.deepEqual(rauschen.art === "zylinder" && rauschen.achse, [0, 0, 1]);
    // Länge der Richtung bleibt (die Kerne normieren selbst)
    const lang = werkzeugAngleichen({ art: "kegel", basis: [0, 0, 0], achse: [0, 2 * Math.sin(1e-6), -2], radius1: 1, radius2: 0.5, hoehe: 2, rolle: "fase" });
    assert.deepEqual(lang.art === "kegel" && lang.achse, [0, 0, -2]);
    // fast waagrecht (Z-Anteil winzig): nur dieser Anteil fällt weg
    const wag = werkzeugAngleichen({ art: "zylinder", basis: [0, 0, 0], achse: [0.6, 0.8, 1e-7], radius: 2, hoehe: 30, rolle: "schaft" });
    assert.deepEqual(wag.art === "zylinder" && wag.achse, [0.6, 0.8, 0]);
  });

  await test("Gesamtwinkel: zwei Anteile, die einzeln unter der Schwelle liegen, zusammen aber darüber (je 0,9 · sin 0,001 rad → 1,27e-3 rad), bleiben – auch wenn das kleine Werkzeug den Versatz verkraften würde", () => {
    const klein = 0.9 * Math.sin(ANGLEICH_WINKEL);
    const gesamt = Math.hypot(klein, klein);
    assert.ok(gesamt > ANGLEICH_WINKEL && klein < Math.sin(ANGLEICH_WINKEL), "Annahme des Falls");
    // Reichweite 0,054 mm: bei 1,27e-3 rad wandert höchstens 6,9e-5 mm – das Budget allein ließe den Angleich zu
    const z: Werkzeug = { art: "zylinder", basis: [0, 0, 0], achse: [klein, klein, 1], radius: 0.02, hoehe: 0.05, rolle: "schaft" };
    assert.equal(werkzeugAngleichen(z), z, "Zylinder: Gesamtwinkel über der Schwelle, trotzdem angeglichen");
    const kegel: Werkzeug = { art: "kegel", basis: [0, 0, 0], achse: [klein, -klein, 1], radius1: 0.02, radius2: 0.01, hoehe: 0.05, rolle: "fase" };
    assert.equal(werkzeugAngleichen(kegel), kegel, "Kegel: Gesamtwinkel über der Schwelle, trotzdem angeglichen");
    // Gegenstück: ein Anteil allein (derselbe Betrag) wird angeglichen – es liegt am Zusammenwirken
    const senkrecht = (w: Werkzeug) => (w.art === "zylinder" || w.art === "kegel") && w.achse[0] === 0 && w.achse[1] === 0 && w.achse[2] > 0;
    assert.ok(senkrecht(werkzeugAngleichen({ ...z, achse: [klein, 0, 1] } as Werkzeug)), "ein einzelner Anteil gleicher Größe wird angeglichen");
    // Knapp darunter: zwei Anteile mit zusammen 0,98 · Schwelle werden angeglichen
    const knapp = (0.98 * Math.sin(ANGLEICH_WINKEL)) / Math.SQRT2;
    assert.ok(senkrecht(werkzeugAngleichen({ ...z, achse: [knapp, knapp, 1] } as Werkzeug)), "knapp unter der Schwelle wird angeglichen");
  });

  await test("Kegel: die Reichweite richtet sich nach dem größeren Radius, gleich auf welcher Seite er liegt – Neigung 5e-5 rad mit Radius 200 mm bleibt, derselbe Winkel am Kegel mit Radien 1 und 1,1 wird angeglichen", () => {
    const neigung: Vec3 = [5e-5, 0, 1];
    for (const [r1, r2] of [[1, 200], [200, 1]] as const) {
      const w: Werkzeug = { art: "kegel", basis: [0, 0, 0], achse: neigung, radius1: r1, radius2: r2, hoehe: 1, rolle: "fase" };
      assert.equal(werkzeugAngleichen(w), w, `Radien ${r1} und ${r2}: der Rand des großen Kreises wüchse um 0,01 mm`);
    }
    const klein = werkzeugAngleichen({ art: "kegel", basis: [0, 0, 0], achse: neigung, radius1: 1, radius2: 1.1, hoehe: 1, rolle: "fase" });
    assert.ok(klein.art === "kegel" && klein.achse[0] === 0 && klein.achse[1] === 0 && klein.achse[2] > 0, "kleiner Kegel: angeglichen");
  });

  await test("Achteck, Rundquader, Umriss, Tropfen und Drehprofil: Ebenen und Achsen um 1e-6 rad → genau achsparallel, Punkte mitgedreht", () => {
    const e = 1e-6;
    const acht = werkzeugAngleichen({ art: "achteck", basis: [0, 0, 0], achse: [e, 0, 1], u: [1, e, 0], r: 4, hoehe: 3 });
    assert.ok(acht.art === "achteck");
    assert.deepEqual([acht.achse, acht.u], [[0, 0, 1], [1, 0, 0]]);
    for (const p of achteckPunkte(acht)) assert.equal(p[2], 0);
    const rq = werkzeugAngleichen({ art: "rundquader", ebene: { ursprung: [0, 0, 2], normale: [0, e, 1], xRichtung: [1, 0, -e] }, mitte: [1, 1], breite: 10, tiefe: 6, radius: 1, hoehe: 4 });
    assert.ok(rq.art === "rundquader");
    assert.deepEqual([rq.ebene.normale, rq.ebene.xRichtung, rq.ebene.ursprung], [[0, 0, 1], [1, 0, 0], [0, 0, 2]]);
    const um = werkzeugAngleichen({ art: "umriss", ebene: { ursprung: [0, 0, 0], normale: [e, 0, 1], xRichtung: [1, 0, -e] }, kontur: [{ aussen: [[0, 0], [10, 0], [10, 5], [0, 5]], loecher: [] }], hoehe: 2 });
    assert.ok(um.art === "umriss");
    assert.deepEqual([um.ebene.normale, um.ebene.xRichtung], [[0, 0, 1], [1, 0, 0]]);
    const dreh = werkzeugAngleichen({ art: "drehprofil", profil: { start: [0, 0], segmente: [{ art: "linie", nach: [5, 0] }, { art: "linie", nach: [5, 5] }, { art: "linie", nach: [0, 5] }] }, system: { ursprung: [1, 1, 1], achse: [0, e, 1], x: [1, 0, 0] } });
    assert.ok(dreh.art === "drehprofil");
    assert.deepEqual([dreh.system?.achse, dreh.system?.x], [[0, 0, 1], [1, 0, 0]]);
    // Tropfen: Ebene ⊥ Y, um 1e-6 gekippt – Bogen, Spitze und Punkte landen in der neuen Ebene
    const kipp = (p: Vec3): Vec3 => [p[0], p[1] + e * p[2], p[2]];
    const tropfen: Werkzeug = { art: "tropfen", ebene: { ursprung: [0, 0, 0], normale: [0, 1, -e], xRichtung: [1, 0, 0] }, bogen: { a: kipp([-2, 0, 0]), m: kipp([0, 0, -2]), b: kipp([2, 0, 0]) }, spitze: kipp([0, 0, 2.83]), punkte: [kipp([-2, 0, 0]), kipp([0, 0, -2]), kipp([2, 0, 0]), kipp([0, 0, 2.83])], richtung: [0, 1, -e], hoehe: 6, rolle: "schaft" };
    const t = werkzeugAngleichen(tropfen);
    assert.ok(t.art === "tropfen");
    assert.deepEqual([t.ebene.normale, t.richtung], [[0, 1, 0], [0, 1, 0]]);
    for (const p of [t.bogen.a, t.bogen.m, t.bogen.b, t.spitze, ...t.punkte]) assert.ok(Math.abs(p[1]) < 1e-12, `Tropfen-Punkt nicht in der Ebene: ${p}`);
  });

  // Ein Budget für alles: Profil und Richtung (bzw. Normale und X-Richtung, Achse und u) wandern zusammen, die Enden der
  // Hochzieh-Richtung eingeschlossen – getrennt geprüft hätte jeder Teil sein eigenes ANGLEICH_VERSATZ
  await test("Gesamtverschiebung je Punkt höchstens ANGLEICH_VERSATZ, auch am Ende des Prismas (Quadrat ±0,05 um 0,0009 rad gedreht, Richtung 0,0009 rad geneigt, Höhe 0,1)", () => {
    const t = 0.0009, c = Math.cos(t), s = Math.sin(t);
    const ecken: Vec3[] = [[-0.05, -0.05, 0], [0.05, -0.05, 0], [0.05, 0.05, 0], [-0.05, 0.05, 0]].map(([x, y, z]) => [c * x - s * y, s * x + c * y, z]);
    const w: Werkzeug = { art: "prisma", ebene: BETT, punkte: ecken, richtung: [s, 0, c], hoehe: 0.1, rolle: "mutter" };
    const g = werkzeugAngleichen(w);
    assert.notEqual(g, w, "gar nicht angeglichen – Profil oder Richtung allein passt ins Budget");
    const weg = weiteste(prismaEcken(w), prismaEcken(g));
    assert.ok(weg <= ANGLEICH_VERSATZ, `eine Ecke wandert ${weg.toExponential(3)} mm (Profil und Richtung zusammen)`);
  });

  await test("Gesamtverschiebung: Ebene (Normale und X-Richtung je 7e-5 rad), Achteck (Achse und u), Tropfen (Normale und Richtung), Drehprofil (Achse und x) – zusammen höchstens ANGLEICH_VERSATZ", () => {
    const e = 7e-5, ce = Math.cos(e), se = Math.sin(e);
    // Rundquader 2 × 2 × 0,1: Normale um X gekippt, X-Richtung in der Ebene gedreht – je für sich 9,9e-5 mm
    const n: Vec3 = [0, -se, ce], x: Vec3 = [ce, se * ce, se * se];
    const rq: Werkzeug = { art: "rundquader", ebene: { ursprung: [0, 0, 0], normale: n, xRichtung: x }, mitte: [0, 0], breite: 2, tiefe: 2, radius: 0.2, hoehe: 0.1 };
    const kasten: Vec3[] = [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [0, 0.1].map((h): Vec3 => [a, b, h])));
    const rqg = werkzeugAngleichen(rq);
    assert.ok(rqg.art === "rundquader" && rq.art === "rundquader");
    assert.notEqual(rqg, rq, "Rundquader gar nicht angeglichen");
    const wegRq = weiteste(kasten.map((q) => imRahmen(rq.ebene, q)), kasten.map((q) => imRahmen(rqg.ebene, q)));
    assert.ok(wegRq <= ANGLEICH_VERSATZ, `Rundquader: eine Ecke wandert ${wegRq.toExponential(3)} mm`);
    // Umriss: dieselbe Ebene, Kontur 2 × 2 um den Ursprung, Höhe 0,1
    const um: Werkzeug = { art: "umriss", ebene: rq.ebene, kontur: [{ aussen: [[-1, -1], [1, -1], [1, 1], [-1, 1]], loecher: [] }], hoehe: 0.1 };
    const umg = werkzeugAngleichen(um);
    assert.ok(umg.art === "umriss");
    const wegUm = weiteste(kasten.map((q) => imRahmen(rq.ebene, q)), kasten.map((q) => imRahmen(umg.ebene, q)));
    assert.ok(wegUm <= ANGLEICH_VERSATZ, `Umriss: eine Ecke wandert ${wegUm.toExponential(3)} mm`);
    // Achteck r 1, Höhe 0,1: Achse um Y gekippt, u um die Achse gedreht – je für sich unter 1e-4 mm
    const a9 = 9e-5;
    const acht: Werkzeug = { art: "achteck", basis: [0, 0, 0], achse: [Math.sin(a9), 0, Math.cos(a9)], u: [Math.cos(a9) * Math.cos(a9), Math.sin(a9), -Math.sin(a9) * Math.cos(a9)], r: 1, hoehe: 0.1 };
    const achtEcken = (w: Werkzeug) => (w.art === "achteck" ? achteckPunkte(w).flatMap((p) => [p, plus(p, mal(einheit(w.achse), w.hoehe))]) : []);
    const achtg = werkzeugAngleichen(acht);
    assert.notEqual(achtg, acht, "Achteck gar nicht angeglichen");
    const wegAcht = weiteste(achtEcken(acht), achtEcken(achtg));
    assert.ok(wegAcht <= ANGLEICH_VERSATZ, `Achteck: eine Ecke wandert ${wegAcht.toExponential(3)} mm`);
    // Tropfen in der Ebene ⊥ Y um 6e-5 gekippt (weitester Punkt 1,41 mm), Richtung um 9e-5 geneigt, Höhe 1
    const t6 = 6e-5, kipp = (p: Vec3): Vec3 => [p[0], p[1] + t6 * p[2], p[2]];
    const tropfen: Werkzeug = { art: "tropfen", ebene: { ursprung: [0, 0, 0], normale: [0, 1, -t6], xRichtung: [1, 0, 0] }, bogen: { a: kipp([-1, 0, 0]), m: kipp([0, 0, -1]), b: kipp([1, 0, 0]) }, spitze: kipp([0, 0, 1.41]), punkte: [kipp([-1, 0, 0]), kipp([0, 0, -1]), kipp([1, 0, 0]), kipp([0, 0, 1.41])], richtung: [0, 1, -a9], hoehe: 1, rolle: "schaft" };
    const tropfenPunkte = (w: Werkzeug) => (w.art === "tropfen" ? [w.bogen.a, w.bogen.m, w.bogen.b, w.spitze, ...w.punkte].flatMap((p) => [p, plus(p, mal(einheit(w.richtung), w.hoehe))]) : []);
    const tg = werkzeugAngleichen(tropfen);
    assert.notEqual(tg, tropfen, "Tropfen gar nicht angeglichen");
    const wegT = weiteste(tropfenPunkte(tropfen), tropfenPunkte(tg));
    assert.ok(wegT <= ANGLEICH_VERSATZ, `Tropfen: ein Punkt wandert ${wegT.toExponential(3)} mm`);
    // Drehprofil (r, z) 1 × 0,1: Achse um Y gekippt, x um die Achse gedreht; Punkte des Drehkörpers je 22,5°
    const dreh: Werkzeug = { art: "drehprofil", profil: { start: [0, 0], segmente: [{ art: "linie", nach: [1, 0] }, { art: "linie", nach: [1, 0.1] }, { art: "linie", nach: [0, 0.1] }] }, system: { ursprung: [0, 0, 0], achse: [Math.sin(a9), 0, Math.cos(a9)], x: [Math.cos(a9) * Math.cos(a9), Math.sin(a9), -Math.sin(a9) * Math.cos(a9)] } };
    const drehPunkte = (w: Werkzeug) => {
      if (w.art !== "drehprofil" || !w.system) return [];
      const a = einheit(w.system.achse), xr = einheit(minus(w.system.x, mal(a, punkt(w.system.x, a)))), yr = kreuz(a, xr);
      return Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).flatMap((f) => [[1, 0], [1, 0.1]].map(([r, z]) => plus(w.system!.ursprung, plus(mal(xr, r * Math.cos(f)), plus(mal(yr, r * Math.sin(f)), mal(a, z))))));
    };
    const dg = werkzeugAngleichen(dreh);
    assert.notEqual(dg, dreh, "Drehprofil gar nicht angeglichen");
    const wegD = weiteste(drehPunkte(dreh), drehPunkte(dg));
    assert.ok(wegD <= ANGLEICH_VERSATZ, `Drehprofil: ein Punkt wandert ${wegD.toExponential(3)} mm`);
  });
}

// ── 2. Kern ────────────────────────────────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const k = await kernLaden();
const volumen = async (h: Handle) => (await k.anfrage("info", { handle: h })).volumen;
const nahe = (ist: number, soll: number, rel = 1e-6) => Math.abs(ist - soll) <= rel * Math.max(1, Math.abs(soll));
const zylinder = async (r: number, z0: number, h: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [0, 0, z0], achse: [0, 0, 1], radius: r, hoehe: h } })).koerper;
const rohr = (await k.anfrage("boolean", { art: "abziehen", ziel: await zylinder(ROHR.ra, 0, ROHR.h), werkzeuge: [await zylinder(ROHR.ri, -1, ROHR.h + 2)] })).koerper;
const vRohr = Math.PI * (ROHR.ra ** 2 - ROHR.ri ** 2) * ROHR.h;

// Alle drei Booleans gegen die Sollwerte (scripts/rohrschnitt.ts, aus den ungeänderten Ecken – der Angleich verschiebt
// eine Ecke um 2,5e-5 mm, das ändert das Volumen um ~1e-5 mm³, weit unter rel. 1e-6)
async function dreiBooleans(werkzeug: Handle): Promise<string> {
  const r = rohrPrismaSchnitt(P322, N322, 5.7793650780804455, ROHR.ra, ROHR.ri);
  const aus: string[] = [], falsch: string[] = [];
  for (const [art, soll] of [["abziehen", vRohr - r.schnitt], ["schneiden", r.schnitt], ["vereinen", vRohr + r.prisma - r.schnitt]] as const) {
    const v = await volumen((await k.anfrage("boolean", { art, ziel: rohr, werkzeuge: [werkzeug] })).koerper);
    if (!nahe(v, soll)) falsch.push(`${art} ${v.toFixed(6)} statt ${soll.toFixed(6)}`);
    aus.push(`${art} ${v.toFixed(3)}`);
  }
  assert.equal(falsch.length, 0, `Werkzeug weggelassen – ${falsch.join("; ")}`);
  return aus.join(", ");
}

await test(`[${kernArt}] Prisma 0,002° über werkzeugBauen: abziehen, schneiden, vereinen stimmen (vorher ließ der Kern das Werkzeug weg)`, async () => {
  const g = await werkzeugBauen(k, prisma322());
  console.log(`  ${await dreiBooleans(g.handle)}`);
});

await test(`[${kernArt}] Prisma 0,002° über den Teil-Cache (Werkzeugbau.werkzeug): ebenso angeglichen`, async () => {
  const wb = new Werkzeugbau(k);
  const h = await wb.werkzeug(prisma322());
  await dreiBooleans(h);
  assert.equal(await wb.werkzeug(prisma322()), h, "zweites gleiches Werkzeug ist ein Cache-Treffer");
});

console.log(`\nAlle ${n} Angleich-Tests bestanden (Kern: ${kernArt}).`);

// Der Hauptlauf (WASM) startet den nativen Durchlauf in einem eigenen Prozess
if (!kernArg) {
  const addon = fileURLToPath(new URL("../../native/build/Release/formwerk_native.node", import.meta.url));
  if (process.env.FORMWERK_OHNE_NATIV === "1") console.log("⚠ FORMWERK_OHNE_NATIV=1 – nativer Durchlauf übersprungen");
  else if (!existsSync(process.env.FW_ADDON_PATH ?? addon)) console.log("⚠ fwkern nicht gebaut (npm run build:kern) – nativer Durchlauf übersprungen");
  else {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--kern=nativ"], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
process.exit(0);
