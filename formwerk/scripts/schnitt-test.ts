// Netzschnitt und BVH (Plan „Ideen 1–10“ §2.1 G10a, Paket W2-3). Sollwerte analytisch: Flächen regelmäßiger
// Vielecke, Kreis-Schranken aus der Netz-Toleranz, Quader-Maße – nie aus dem Code selbst.
// Abnahme W2-3: Zylindernetz-Schnitt Kreisfläche ± 0,1 %; Ecke liegt in der Ebene; koplanare Dreiecke, Löcher und
// offene Netze → saubere Schleifen bzw. klare Meldung.
// 1. rein (ohne Kern): handgebaute Netze (je Fläche eigene Eckpunkte wie der Kern), BVH-Abfragen, Cache mit
//    Schein-Kern, Glätten, Nachabtasten, Fingerabdruck
// 2. Kern: Zylinder, schräge Ebene, Stufe, Durchgangsloch, Strahl und nächster Punkt über bvhVon
//   node scripts/schnitt-test.ts               → 1 + 2 mit WASM, danach 2 mit fwkern (eigener Prozess)
//   node scripts/schnitt-test.ts --kern=nativ  → nur 2 mit fwkern
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bvhCacheStand, bvhVergessen, bvhVon, BVH_MAX, dreieckNormale, ersterTreffer, naechsterPunkt, NetzFehler, type NetzQuelle, netzBvh, strahl } from "../src/analyse/bvh.ts";
import { geschlossenheit } from "../src/analyse/netz.ts";
import { fingerabdruck, fingerabdruckGleich, glaetten, nachabtasten, netzSchnitt, type SchnittErgebnis, schweissen, zEbene } from "../src/analyse/schnitt.ts";
import { flaeche, type Kontur2D, type P2, rechteck, teil } from "../src/geometrie/kontur2d.ts";
import { type Anfragen, type Art, type Ebene, type Handle, KernFehler, type KernV2, type Matrix4, type Netz, type Vec3 } from "../src/kern2/protokoll.ts";
import { drehung, verschiebung } from "../src/werkzeuge/mathe.ts";
import { strahlTreffer } from "../src/werkzeuge/strahl.ts";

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
const vieleck = (nEcken: number, r: number) => (nEcken / 2) * r * r * Math.sin((2 * Math.PI) / nEcken); // regelmäßiges n-Eck, Umkreis r
const doppelte = (s: P2[]) => s.filter((p, i) => { const q = s[(i + 1) % s.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9; }).length;

// ── Handgebaute Netze: je Fläche eigene Eckpunkte (wie der Kern), außen gegen den Uhrzeigersinn ─────────────────
class Bau {
  p: number[] = [];
  i: number[] = [];
  ecke(v: Vec3) {
    this.p.push(...v);
    return this.p.length / 3 - 1;
  }
  // Viereck a-b-c-d (gegen den Uhrzeigersinn von außen) als zwei Dreiecke, eigene Eckpunkte
  viereck(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
    const [ia, ib, ic, id] = [a, b, c, d].map((v) => this.ecke(v));
    this.i.push(ia, ib, ic, ia, ic, id);
  }
  netz(): NetzQuelle {
    return { positionen: Float32Array.from(this.p), indizes: Uint32Array.from(this.i) };
  }
}
function quader(b: Bau, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3, ohne: string[] = []) {
  const f: Record<string, [Vec3, Vec3, Vec3, Vec3]> = {
    unten: [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    oben: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    vorne: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    hinten: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
    links: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    rechts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
  };
  for (const [name, v] of Object.entries(f)) if (!ohne.includes(name)) b.viereck(...v);
  return b;
}
const quaderNetz = (a: Vec3, e: Vec3, ohne: string[] = []) => quader(new Bau(), a, e, ohne).netz();
// Rohr (Außen R, innen r; r = 0: Vollzylinder mit Fächer-Deckeln), n Ecken, Achse z
function rohrNetz(R: number, r: number, nEcken: number, z0: number, z1: number): NetzQuelle {
  const b = new Bau();
  const p = (rad: number, k: number, z: number): Vec3 => [rad * Math.cos((2 * Math.PI * k) / nEcken), rad * Math.sin((2 * Math.PI * k) / nEcken), z];
  for (let k = 0; k < nEcken; k++) {
    b.viereck(p(R, k, z0), p(R, k + 1, z0), p(R, k + 1, z1), p(R, k, z1));
    if (r > 0) {
      b.viereck(p(r, k + 1, z0), p(r, k, z0), p(r, k, z1), p(r, k + 1, z1));
      b.viereck(p(r, k, z1), p(R, k, z1), p(R, k + 1, z1), p(r, k + 1, z1));
      b.viereck(p(r, k + 1, z0), p(R, k + 1, z0), p(R, k, z0), p(r, k, z0));
    }
  }
  if (r === 0)
    for (const [z, auf] of [[z1, true], [z0, false]] as const) {
      const m = b.ecke([0, 0, z]), ring = Array.from({ length: nEcken }, (_, k) => b.ecke(p(R, k, z)));
      for (let k = 0; k < nEcken; k++) b.i.push(...(auf ? [m, ring[k], ring[(k + 1) % nEcken]] : [m, ring[(k + 1) % nEcken], ring[k]]));
    }
  return b.netz();
}
const umgedreht = (q: NetzQuelle): NetzQuelle => {
  const i = Uint32Array.from(q.indizes);
  for (let t = 0; t < i.length; t += 3) [i[t + 1], i[t + 2]] = [i[t + 2], i[t + 1]];
  return { positionen: q.positionen, indizes: i };
};
const schleifenFlaechen = (e: SchnittErgebnis) => e.schleifen.map((s) => s.flaeche).sort((a, b) => a - b);

if (!kernArg) {
  // ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────
  await test("Prüfnetze sind geschlossen und außen gerichtet (Gegenprobe mit analyse/netz.ts)", () => {
    for (const q of [quaderNetz([0, 0, 0], [60, 30, 6]), rohrNetz(10, 0, 24, 0, 30), rohrNetz(10, 6, 24, 0, 5)]) {
      const g = geschlossenheit(q.positionen, q.indizes);
      assert.equal(g.offeneKanten, 0);
      assert.equal(g.falschOrientiert, 0);
    }
  });

  await test("F10-R1: Quader 60×30×6 bei z 0,1 → 1 Schleife CCW, Fläche 1800, 4 Ecken", () => {
    const e = netzSchnitt(quaderNetz([0, 0, 0], [60, 30, 6]), zEbene(0.1));
    assert.equal(e.schleifen.length, 1);
    const s = e.schleifen[0];
    assert.equal(s.loch, false);
    assert.equal(s.tiefe, 0);
    istNahe(s.flaeche, 1800, "Fläche > 0 (CCW)", 1e-9);
    assert.equal(s.punkte.length, 4, "Diagonalen-Punkte weggeglättet");
    assert.deepEqual(s.punkte.map((p) => `${p[0]},${p[1]}`).sort(), ["0,0", "0,30", "60,0", "60,30"]);
    istNahe(flaeche(e.kontur), 1800, "Fuß", 1e-6);
    istNahe(flaeche(e.huelle), 1800, "Hülle", 1e-6);
    assert.deepEqual(e.meldungen, []);
    assert.deepEqual(e.offen, []);
    assert.equal(s.dreiecke.length, s.punkte.length, "ein Quelldreieck je Strecke");
  });

  await test("Rohr: Außen- und Lochschleife (CW), Flächen = regelmäßige Vielecke, Fuß und Hülle", () => {
    const e = netzSchnitt(rohrNetz(10, 6, 48, 0, 5), zEbene(2.5));
    assert.equal(e.schleifen.length, 2);
    const [loch, aussen] = [...e.schleifen].sort((a, b) => a.flaeche - b.flaeche);
    assert.ok(loch.loch && loch.tiefe === 1 && aussen.tiefe === 0);
    // Netz in Float32 wie vom Kern: Ecken auf ~6e-8 relativ gerundet → Flächen rel. 1e-6
    istNahe(aussen.flaeche, vieleck(48, 10), "außen", 0, 1e-6);
    istNahe(loch.flaeche, -vieleck(48, 6), "Loch (CW)", 0, 1e-6);
    assert.equal(aussen.punkte.length, 48);
    istNahe(flaeche(e.kontur), vieleck(48, 10) - vieleck(48, 6), "Fuß = außen − Loch", 1e-3);
    istNahe(flaeche(e.huelle), vieleck(48, 10), "Hülle = Außen gefüllt", 1e-3);
  });

  await test("F10-R3 Ecke in der Ebene: gestapelte Quader (Stufe bei z 0,1), oben/unten, koplanar gemeldet", () => {
    const b = new Bau();
    quader(b, [0, 0, 0], [60, 30, 0.1]);
    quader(b, [0, 0, 0.1], [30, 30, 6]);
    const q = b.netz();
    const oben = netzSchnitt(q, zEbene(0.1));
    assert.equal(oben.schleifen.length, 1);
    istNahe(oben.schleifen[0].flaeche, 1800, "Eckpunkte in der Ebene zählen nach oben: Schnitt knapp darunter", 1e-3);
    assert.equal(doppelte(oben.schleifen[0].punkte), 0, "keine doppelten Punkte");
    assert.equal(oben.koplanar, 4, "Deckel unten + Boden oben");
    assert.equal(oben.aufEbene, 6, "4 Ecken des unteren Deckels + 4 des oberen Bodens, 2 davon gemeinsam (verschweißt)");
    assert.ok(oben.meldungen.some((m) => m.includes("4 Dreiecke liegen in der Schnittebene") && m.includes("darunter")), oben.meldungen.join(" | "));
    const unten = netzSchnitt(q, zEbene(0.1), { aufEbene: "unten" });
    assert.equal(unten.schleifen.length, 1);
    istNahe(unten.schleifen[0].flaeche, 900, "Regel „unten“: Schnitt knapp darüber", 1e-3);
    // Schnitt genau durch eine Ecke eines schrägen Dreiecks: Pyramide, Ebene durch die Spitze → leer, durch die
    // Grundfläche → Quadrat
    const pyr = new Bau();
    const s: Vec3 = [5, 5, 10], g: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]];
    pyr.viereck(g[0], g[3], g[2], g[1]);
    for (let k = 0; k < 4; k++) {
      const [a, c, d] = [pyr.ecke(g[k]), pyr.ecke(g[(k + 1) % 4]), pyr.ecke(s)];
      pyr.i.push(a, c, d);
    }
    assert.equal(netzSchnitt(pyr.netz(), zEbene(10)).schleifen.length, 0, "nur die Spitze liegt in der Ebene");
    istNahe(netzSchnitt(pyr.netz(), zEbene(5)).schleifen[0].flaeche, 25, "halbe Höhe: 5×5", 1e-6);
    const grund = netzSchnitt(pyr.netz(), zEbene(0));
    assert.equal(grund.schleifen.length, 0, "Grundfläche in der Ebene, darunter nichts");
    assert.ok(grund.meldungen[0].startsWith("Die Ebene berührt das Netz nur"), grund.meldungen[0]);
    istNahe(netzSchnitt(pyr.netz(), zEbene(0), { aufEbene: "unten" }).schleifen[0].flaeche, 100, "Regel unten: die Grundfläche", 1e-6);
  });

  await test("Offenes Netz: offene Kette mit klarer Meldung; kleiner Riss wird überbrückt", () => {
    const offen = netzSchnitt(quaderNetz([0, 0, 0], [60, 30, 6], ["rechts"]), zEbene(3));
    assert.equal(offen.schleifen.length, 0);
    assert.equal(offen.offen.length, 1);
    istNahe(offen.offen[0].luecke, 30, "Lücke = fehlende Seite", 1e-9);
    assert.deepEqual(offen.kontur, [], "keine Fläche aus offenen Ketten");
    assert.ok(offen.meldungen.some((m) => m.startsWith("Netz nicht geschlossen: 1 offene Schnittkette") && m.includes("30,00 mm")), offen.meldungen.join(" | "));
    // Riss: ein Eckpunkt der rechten Seite 5e-4 versetzt (über dem Schweißraster) → Kette reißt, Lücke 5e-4
    const q = quaderNetz([0, 0, 0], [60, 30, 6]);
    const p = Float32Array.from(q.positionen);
    for (let v = 0; v < p.length / 3; v++) if (p[3 * v] === 60 && p[3 * v + 1] === 0 && p[3 * v + 2] === 6 && v >= 20) p[3 * v + 1] = 5e-4; // nur in der rechten Fläche
    const riss = { positionen: p, indizes: q.indizes };
    const zu = netzSchnitt(riss, zEbene(3));
    assert.equal(zu.schleifen.length, 1, "über LUECKE geschlossen");
    istNahe(Math.abs(zu.schleifen[0].flaeche), 1800, "Fläche bis auf den Riss", 0.1);
    assert.ok(zu.meldungen.some((m) => m.includes("Lücke(n) im Netz überbrückt")), zu.meldungen.join(" | "));
    // ungeglättet bleibt die überbrückte Strecke sichtbar (geglättet geht das 5e-4-Stück im Nachbarn auf)
    assert.ok(netzSchnitt(riss, zEbene(3), { glaetten: false }).schleifen[0].dreiecke.includes(-1), "überbrückte Strecke ohne Quelldreieck");
    const ohne = netzSchnitt(riss, zEbene(3), { luecke: 0 });
    assert.equal(ohne.schleifen.length, 0);
    assert.equal(ohne.offen.length, 1);
  });

  await test("Umgedrehtes Netz und nicht mannigfaltige Kante: gerichtet bzw. getrennt, mit Meldung", () => {
    const e = netzSchnitt(umgedreht(quaderNetz([0, 0, 0], [60, 30, 6])), zEbene(3));
    assert.equal(e.schleifen.length, 1);
    istNahe(e.schleifen[0].flaeche, 1800, "nach der Verschachtelung CCW", 1e-9);
    assert.ok(e.meldungen.some((m) => m.startsWith("Netz innen nach außen")), e.meldungen.join(" | "));
    // Zwei Würfel, die sich in einer senkrechten Kante berühren (4 Dreiecke an der Kante)
    const b = new Bau();
    quader(b, [0, 0, 0], [1, 1, 1]);
    quader(b, [1, 1, 0], [2, 2, 1]);
    const w = netzSchnitt(b.netz(), zEbene(0.5));
    assert.deepEqual(schleifenFlaechen(w).map((a) => Math.round(a * 1e9) / 1e9), [1, 1], "zwei getrennte Quadrate");
    assert.ok(w.meldungen.some((m) => m.startsWith("Netz nicht mannigfaltig")), w.meldungen.join(" | "));
  });

  await test("Schräge Ebene (45°) durch ein Prisma: Fläche = Vieleck / cos 45°, CCW von +n, Rahmen normiert", () => {
    const q = rohrNetz(10, 0, 36, 0, 30);
    const s = Math.SQRT1_2;
    const e = netzSchnitt(q, { ursprung: [0, 0, 15], normale: [0, 2, 2], xRichtung: [1, 0, 0] });
    assert.equal(e.schleifen.length, 1);
    istNahe(e.schleifen[0].flaeche, vieleck(36, 10) / s, "Ellipsen-Vieleck", 0, 1e-6);
    istNahe(Math.hypot(...e.rahmen.normale), 1, "Normale normiert");
    assert.deepEqual(e.rahmen.normale.map((v) => Math.round(v * 1e12) / 1e12), [0, s, s].map((v) => Math.round(v * 1e12) / 1e12));
    // Gegenrichtung der Normale: gleiche Fläche, wieder CCW (Sicht von der anderen Seite)
    const g = netzSchnitt(q, { ursprung: [0, 0, 15], normale: [0, -1, -1], xRichtung: [1, 0, 0] });
    istNahe(g.schleifen[0].flaeche, vieleck(36, 10) / s, "Gegenrichtung", 0, 1e-6);
    // xRichtung parallel zur Normale: wird ersetzt
    const z = netzSchnitt(q, { ursprung: [0, 0, 15], normale: [0, 0, 1], xRichtung: [0, 0, 1] });
    istNahe(z.schleifen[0].flaeche, vieleck(36, 10), "Ersatz-xRichtung", 0, 1e-6);
    assert.throws(() => netzSchnitt(q, { ursprung: [0, 0, 0], normale: [0, 0, 0], xRichtung: [1, 0, 0] }), NetzFehler);
    assert.throws(() => netzSchnitt({ positionen: [0, 0], indizes: [] }, zEbene(0)), NetzFehler);
    assert.throws(() => netzSchnitt({ positionen: [0, 0, 0], indizes: [0, 0, 5] }, zEbene(0)), NetzFehler);
  });

  await test("BVH-Schnitt = Schnitt ohne BVH (gleiche Schleifen), Verschweißen gemerkt", () => {
    const q = rohrNetz(10, 6, 40, 0, 20);
    const nb = netzBvh(q);
    for (const eb of [zEbene(7.3), zEbene(0), { ursprung: [1, 2, 10], normale: [0.3, -0.2, 1], xRichtung: [1, 0, 0] } as Ebene]) {
      const ohne = netzSchnitt(q, eb), mit = netzSchnitt(nb, eb);
      assert.deepEqual(mit.schleifen, ohne.schleifen);
      assert.deepEqual(mit.meldungen, ohne.meldungen);
      assert.equal(mit.aufEbene, ohne.aufEbene);
    }
    const sw = schweissen(q.positionen);
    assert.equal(sw.anzahl, 4 * 40, "Rohr: 40 Ecken × 4 Ringe nach dem Verschweißen");
    // Viele Schnitte durch dasselbe Netz (F9-Stationen): BVH spart die Dreiecke außerhalb
    const gross = rohrNetz(10, 6, 2000, 0, 200);
    const nbG = netzBvh(gross);
    netzSchnitt(nbG, zEbene(1));
    const t0 = performance.now();
    for (let z = 0.5; z < 200; z += 2) netzSchnitt(nbG, zEbene(z));
    const mitBvh = performance.now() - t0;
    assert.ok(mitBvh < 2000, `100 Schnitte durch 16 000 Dreiecke: ${mitBvh.toFixed(0)} ms`);
  });

  await test("Weltlage: Verschiebung, Drehung (Normalen), Spiegelung (Windung umgedreht)", () => {
    const q = quaderNetz([0, 0, 0], [60, 30, 6]);
    const nb = netzBvh(q, verschiebung([100, 0, 0]));
    assert.deepEqual(nb.min, [100, 0, 0]);
    assert.deepEqual(nb.max, [160, 30, 6]);
    assert.equal(nb.dreiecke, 12);
    const sp: Matrix4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const ms = netzBvh(q, sp);
    assert.equal(ms.gespiegelt, true);
    const e = netzSchnitt(ms, zEbene(3));
    istNahe(e.schleifen[0].flaeche, 1800, "gespiegelt: weiter CCW", 1e-9);
    assert.deepEqual(e.meldungen, [], "keine Orientierungs-Meldung");
    assert.equal(geschlossenheit(ms.positionen, ms.indizes).falschOrientiert, 0);
    istNahe(dreieckNormale(ms, 0)[2], -1, "Boden zeigt weiter nach unten");
    // Normalen mit der Drehung: +x wird +y (90° um z)
    const mitN: NetzQuelle = { ...q, normalen: Float32Array.from({ length: q.positionen.length }, (_, i) => (i % 3 === 0 ? 1 : 0)) };
    const dn = netzBvh(mitN, drehung([0, 0, 1], 90));
    istNahe(dn.normalen![1], 1, "n_y");
    istNahe(dn.normalen![0], 0, "n_x", 1e-7);
    // gleichmäßig skaliert: Toleranz wächst mit
    istNahe(netzBvh({ ...q, toleranz: 0.01 }, [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]).toleranz, 0.02, "Toleranz × 2");
    assert.throws(() => netzBvh(q, [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), NetzFehler, "singulär");
    assert.throws(() => netzBvh({ positionen: [], indizes: [] }), NetzFehler, "leer");
  });

  await test("Strahl und nächster Punkt: Quader analytisch, gleiche Treffer wie strahlTreffer ohne BVH", () => {
    const q = quaderNetz([0, 0, 0], [60, 30, 6]);
    const flaechen = [0, 1, 2, 3, 4, 5].map((k) => ({ tag: 100 + k, start: 6 * k, anzahl: 6 }));
    const nb = netzBvh({ ...q, flaechen });
    const h = strahl(nb, [30, 15, -5], [0, 0, 2]);
    assert.deepEqual(h.map((t) => [t.t, t.austritt]), [[5, false], [11, true]]);
    assert.deepEqual(h.map((t) => t.tag), [100, 101], "Boden, dann Deckel");
    assert.equal(ersterTreffer(nb, [30, 15, -5], [0, 0, 1])!.t, 5);
    assert.equal(ersterTreffer(nb, [30, 15, -5], [0, 0, -1]), null);
    // Zufallsstrahlen (fester Seed): BVH-Treffer = Treffer aus dem ganzen Netz
    let seed = 7;
    const zufall = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const rohr = rohrNetz(10, 6, 30, 0, 20), nbR = netzBvh(rohr);
    for (let k = 0; k < 200; k++) {
      const o: Vec3 = [zufall() * 15, zufall() * 15, 10 + zufall() * 15], d: Vec3 = [zufall(), zufall(), zufall()];
      const a = strahl(nbR, o, d), b = strahlTreffer({ positionen: rohr.positionen as Float32Array, indizes: rohr.indizes as Uint32Array }, o, d);
      assert.deepEqual(a.map((t) => [t.t, t.dreieck, t.austritt]), b.map((t) => [t.t, t.dreieck, t.austritt]), `Strahl ${k}`);
    }
    const np = naechsterPunkt(nb, [30, 15, 10])!;
    assert.deepEqual(np.punkt, [30, 15, 6]);
    assert.equal(np.abstand, 4);
    assert.deepEqual(np.normale, [0, 0, 1]);
    assert.equal(np.tag, 101);
    assert.equal(naechsterPunkt(nb, [30, 15, 10], { maxAbstand: 3 }), null);
    assert.equal(naechsterPunkt(nb, [-3, 15, 3])!.abstand, 3, "seitlich");
    // Regression (GPT-Review W2-3, Fund 1): kleines Netz = ein Blatt an der Wurzel – maxAbstand gilt trotzdem
    const eins = netzBvh({ positionen: [0, 0, 0, 1, 0, 0, 0, 1, 0], indizes: [0, 1, 2] });
    assert.equal(naechsterPunkt(eins, [0, 0, 100], { maxAbstand: 1 }), null);
    assert.equal(naechsterPunkt(eins, [0, 0, 100])!.abstand, 100);
  });

  await test("Regression (GPT-Review W2-3, Fund 3): Ebenen-Toleranz hängt nicht an fernen x/y-Lagen", () => {
    // Würfel 10³ bei x = y = 1e6 (Float32 dort auf 0,0625 genau): waagrechter Schnitt bei z 0,1 bleibt 10 × 10
    const b = new Bau();
    quader(b, [1e6, 1e6, 0], [1e6 + 10, 1e6 + 10, 10]);
    const q = b.netz();
    for (const e of [netzSchnitt(q, zEbene(0.1)), netzSchnitt(netzBvh(q), zEbene(0.1))]) {
      assert.equal(e.schleifen.length, 1, e.meldungen.join(" | "));
      istNahe(e.schleifen[0].flaeche, 100, "Fläche", 1e-6);
      assert.equal(e.aufEbene, 0, "der Boden bei z 0 liegt nicht „in der Ebene“");
    }
    // Ebene in großer Höhe: Float32(1000,1) liegt 2,4e-5 neben 1000,1 – zählt trotzdem als „in der Ebene“
    const h = new Bau();
    quader(h, [0, 0, 990], [10, 10, 1000.1]);
    const d = netzSchnitt(h.netz(), zEbene(1000.1));
    assert.equal(d.koplanar, 2, "Deckel in der Ebene");
    istNahe(d.schleifen[0].flaeche, 100, "Schnitt knapp unter dem Deckel", 1e-6);
  });

  await test("bvhVon: Cache je Kern, Handle und Matrix; Netz geteilt; Abbruch; Verdrängen; Fehler", async () => {
    const rufe = new Map<Handle, number>(), rufe2 = new Map<Handle, number>();
    const scheinKern = (rufe: Map<Handle, number>): KernV2 => ({
      anfrage<A extends Art>(art: A, daten: Anfragen[A]): Promise<never> {
        assert.equal(art, "tessellieren");
        const h = (daten as Anfragen["tessellieren"]).handle;
        rufe.set(h, (rufe.get(h) ?? 0) + 1);
        if (h === 99) return Promise.reject(new KernFehler({ code: "nicht_gefunden", text: "weg" }));
        const q = quaderNetz([0, 0, 0], [h, 1, 1]);
        const netz: Netz = { positionen: q.positionen as Float32Array, normalen: new Float32Array(0), indizes: q.indizes as Uint32Array, flaechen: [], kanten: [], fangpunkte: [], toleranz: 0.001 };
        return Promise.resolve(netz as never);
      },
    });
    const k1 = scheinKern(rufe), k2 = scheinKern(rufe2);
    const a = await bvhVon(k1, 5), b = await bvhVon(k1, 5);
    assert.equal(a, b, "gleicher Eintrag");
    assert.equal(rufe.get(5), 1);
    const c = await bvhVon(k1, 5, { matrix: verschiebung([0, 0, 10]) });
    assert.notEqual(c, a);
    assert.equal(rufe.get(5), 1, "Netz geteilt, nur das BVH neu");
    assert.deepEqual(c.min, [0, 0, 10]);
    assert.equal(await bvhVon(k1, 5, { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), a, "Einheitsmatrix = ohne");
    assert.notEqual(await bvhVon(k2, 5), a, "anderer Kern, eigene Ablage");
    assert.equal(rufe2.get(5), 1);
    bvhVergessen(k1, 5);
    await bvhVon(k1, 5);
    assert.equal(rufe.get(5), 2, "nach Vergessen neu geholt");
    // Abbruch: nur der Wartende endet, der Eintrag bleibt
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(bvhVon(k1, 6, { signal: ac.signal }), (e: unknown) => (e as KernFehler).code === "abgebrochen");
    const ac2 = new AbortController();
    const laeuft = bvhVon(k1, 7, { signal: ac2.signal });
    ac2.abort();
    await assert.rejects(laeuft, (e: unknown) => (e as KernFehler).code === "abgebrochen");
    await bvhVon(k1, 7);
    assert.equal(rufe.get(7), 1, "abgebrochenes Warten verwirft das Netz nicht");
    // Fehler des Kerns: weitergereicht, nicht gemerkt
    await assert.rejects(bvhVon(k1, 99), (e: unknown) => (e as KernFehler).code === "nicht_gefunden");
    await bvhVon(k1, 99).catch(() => {});
    assert.equal(rufe.get(99), 2, "kein gemerkter Fehler");
    // Verdrängen: höchstens BVH_MAX Einträge
    for (let h = 10; h < 10 + BVH_MAX + 5; h++) await bvhVon(k1, h);
    const stand = bvhCacheStand(k1);
    assert.equal(stand.eintraege, BVH_MAX);
    assert.equal(stand.dreiecke, BVH_MAX * 12);
    assert.ok(stand.netze <= 4);
    bvhVergessen(k1);
    assert.deepEqual(bvhCacheStand(k1), { eintraege: 0, dreiecke: 0, netze: 0 });
  });

  await test("Glätten, Nachabtasten, Fingerabdruck (F10)", () => {
    // Knick < 0,5° fällt weg, 1° bleibt; Stücke unter 0,01 fallen weg
    const w = (g: number): P2 => [10 + 10 * Math.cos((g * Math.PI) / 180), 10 * Math.sin((g * Math.PI) / 180)];
    const ring: P2[] = [[0, 0], [5, 0], [10, 0.0001], [10, 0], [20, 0], [20, 10], [0, 10]];
    assert.deepEqual(glaetten(ring).map((p) => `${p[0]},${p[1]}`).sort(), ["0,0", "0,10", "20,0", "20,10"], "kollineare und fast doppelte Punkte weg");
    const sanft: P2[] = [[0, 0], [10, 0], w(-89), w(-88.6), w(-88.2), w(-87.8), w(0), [20, 10], [0, 10]];
    assert.ok(glaetten(sanft).length < sanft.length, "0,4°-Knicke zusammengefasst");
    assert.equal(glaetten([[0, 0], [1e-3, 0], [0, 1e-3]]).length < 3, true, "winziger Ring entartet");
    // Nachabtasten: Quadrat 10×10 → 160 Punkte im Abstand 0,25
    const q = nachabtasten([[0, 0], [10, 0], [10, 10], [0, 10]], 0.25);
    assert.equal(q.length, 160);
    for (let i = 0; i < q.length; i++) istNahe(Math.hypot(q[(i + 1) % q.length][0] - q[i][0], q[(i + 1) % q.length][1] - q[i][1]), 0.25, `Abstand ${i}`, 1e-9);
    // Fingerabdruck: Rechteck 60×30 – Fläche, Umfang, Schwerpunkt, Hauptmomente b·h³/12
    const r: Kontur2D = teil(rechteck(0, 0, 60, 30));
    const f = fingerabdruck(r);
    istNahe(f.flaeche, 1800, "Fläche");
    istNahe(f.umfang, 180, "Umfang");
    assert.deepEqual(f.schwerpunkt, [30, 15]);
    istNahe(f.momente[0], (60 * 30 ** 3) / 12, "kleines Moment", 1e-6);
    istNahe(f.momente[1], (30 * 60 ** 3) / 12, "großes Moment", 1e-6);
    assert.equal(f.schleifen, 1);
    // Gleich nach Drehen um 90° (Momente drehfest) bei gleichem Schwerpunkt; verschieden mit Loch
    const gedreht = fingerabdruck(teil(rechteck(15, -15, 45, 45)));
    assert.ok(fingerabdruckGleich(f, gedreht), "gedreht um den Schwerpunkt");
    const mitLoch = fingerabdruck(teil(rechteck(0, 0, 60, 30), [rechteck(1, 1, 3, 3)]));
    assert.equal(mitLoch.schleifen, 2);
    istNahe(mitLoch.flaeche, 1796, "Loch abgezogen");
    assert.equal(fingerabdruckGleich(f, mitLoch), false, "Loch an der Ecke = echte Änderung");
    assert.equal(fingerabdruckGleich(f, fingerabdruck(teil(rechteck(0.01, 0, 60.01, 30)))), true, "0,01 verschoben: im Rahmen");
    assert.equal(fingerabdruckGleich(f, fingerabdruck(teil(rechteck(0.1, 0, 60.1, 30)))), false, "0,1 verschoben: Schwerpunkt außerhalb ±0,05");
  });
}

// ── 2. Kern ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const k = await kernLaden();
const quaderK = async (ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinderK = async (basis: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
const abziehen = async (ziel: Handle, werkzeug: Handle) => (await k.anfrage("boolean", { art: "abziehen", ziel, werkzeuge: [werkzeug] })).koerper;
const exportNetz = (h: Handle) => k.anfrage("tessellieren", { handle: h, qualitaet: "export" });
// Einbeschriebenes Vieleck mit Pfeilhöhe ≤ tol: Fehlbetrag ≤ ⁴⁄₃ · tol/r (erste Ordnung; 1 % Spielraum für Glieder höherer Ordnung)
const kreisSchranke = (r: number, tol: number) => Math.PI * r * r * (1 - (4 / 3) * (tol / r) * 1.01);

await test(`[${kernArt}] Abnahme: Zylindernetz-Schnitt = Kreisfläche ± 0,1 % (gerade und 45° schräg)`, async () => {
  const z = await zylinderK([0, 0, 0], 10, 30);
  const netz = await exportNetz(z);
  const g = geschlossenheit(netz.positionen, netz.indizes);
  assert.equal(g.offeneKanten, 0, "Exportnetz geschlossen");
  const e = netzSchnitt(netz, zEbene(15));
  assert.equal(e.schleifen.length, 1);
  const a = e.schleifen[0].flaeche, soll = 100 * Math.PI;
  assert.ok(Math.abs(a - soll) <= 1e-3 * soll, `Kreisfläche ± 0,1 %: ${a} statt ${soll} (Toleranz ${netz.toleranz})`);
  assert.ok(a <= soll * (1 + 1e-6) && a >= kreisSchranke(10, netz.toleranz), `Sehnen-Schranke: ${a}`);
  console.log(`  ↳ Netz-Toleranz ${netz.toleranz}, ${e.schleifen[0].punkte.length} Ecken, Abweichung ${((a / soll - 1) * 100).toFixed(4)} %`);
  assert.deepEqual(e.meldungen, []);
  // 45° schräg durch die Mitte: Ellipse π·r·(r/cos 45°)
  const s = netzSchnitt(netz, { ursprung: [0, 0, 15], normale: [0, 1, 1], xRichtung: [1, 0, 0] });
  assert.equal(s.schleifen.length, 1);
  const sollS = soll * Math.SQRT2;
  assert.ok(Math.abs(s.schleifen[0].flaeche - sollS) <= 1e-3 * sollS, `Ellipse: ${s.schleifen[0].flaeche} statt ${sollS}`);
  // dasselbe über bvhVon (Cache, Weltlage verschoben)
  const nb = await bvhVon(k, z, { matrix: verschiebung([0, 0, 100]) });
  const w = netzSchnitt(nb, zEbene(115));
  istNahe(w.schleifen[0].flaeche, a, "verschoben: gleiche Fläche", 1e-6, 1e-9);
});

await test(`[${kernArt}] Quader: Ebene durch den Deckel (koplanar) und durch den Boden (nur berührt)`, async () => {
  const q = await quaderK([0, 0, 0], [60, 30, 6]);
  const netz = await exportNetz(q);
  const deckel = netzSchnitt(netz, zEbene(6));
  assert.equal(deckel.schleifen.length, 1);
  istNahe(deckel.schleifen[0].flaeche, 1800, "Deckel: Schnitt knapp darunter", 1e-6);
  assert.ok(deckel.koplanar >= 2, `koplanar: ${deckel.koplanar}`);
  assert.ok(deckel.meldungen.some((m) => m.includes("liegen in der Schnittebene")), deckel.meldungen.join(" | "));
  const boden = netzSchnitt(netz, zEbene(0));
  assert.equal(boden.schleifen.length, 0);
  assert.ok(boden.meldungen[0].startsWith("Die Ebene berührt das Netz nur"), boden.meldungen[0]);
  istNahe(flaeche(netzSchnitt(netz, zEbene(0), { aufEbene: "unten" }).kontur), 1800, "Regel unten: Boden", 1e-6);
});

await test(`[${kernArt}] Abnahme: Ecke liegt in der Ebene – Stufe bei z 0,1 (Boolean), saubere Schleifen`, async () => {
  const q = await quaderK([0, 0, 0], [60, 30, 6]);
  const w = await quaderK([30, -1, 0.1], [31, 32, 7]); // Werkzeug tritt aus (§1.3 Nr. 10), nur die Stufe bei 0,1 ist maßgebend
  const stufe = await abziehen(q, w);
  const netz = await exportNetz(stufe);
  const oben = netzSchnitt(netz, zEbene(0.1));
  assert.equal(oben.schleifen.length, 1);
  istNahe(oben.schleifen[0].flaeche, 1800, "oben: Fuß der Stufe 60×30", 1e-3);
  assert.equal(doppelte(oben.schleifen[0].punkte), 0, "keine doppelten Punkte");
  assert.ok(oben.aufEbene >= 4, `Ecken in der Ebene: ${oben.aufEbene}`);
  assert.ok(oben.koplanar >= 2, `Stufenfläche koplanar: ${oben.koplanar}`);
  const unten = netzSchnitt(netz, zEbene(0.1), { aufEbene: "unten" });
  assert.equal(unten.schleifen.length, 1);
  istNahe(unten.schleifen[0].flaeche, 900, "unten: nur der hohe Teil 30×30", 1e-3);
  assert.equal(doppelte(unten.schleifen[0].punkte), 0);
  const nb = await bvhVon(k, stufe);
  assert.deepEqual(netzSchnitt(nb, zEbene(0.1)).schleifen.map((s) => s.flaeche), oben.schleifen.map((s) => s.flaeche), "BVH-Weg gleich");
});

await test(`[${kernArt}] Abnahme: Loch – Quader mit Durchgangsloch r 2 bei (4,4): Loch CW, Fläche in der Sehnen-Schranke`, async () => {
  const q = await quaderK([0, 0, 0], [60, 30, 6]);
  const z = await zylinderK([4, 4, -1], 2, 8);
  const h = await abziehen(q, z);
  const netz = await exportNetz(h);
  const e = netzSchnitt(netz, zEbene(3));
  assert.equal(e.schleifen.length, 2);
  const loch = e.schleifen.find((s) => s.loch)!, aussen = e.schleifen.find((s) => !s.loch)!;
  istNahe(aussen.flaeche, 1800, "außen", 1e-6);
  assert.ok(loch.flaeche < 0 && loch.tiefe === 1, "Loch im Uhrzeigersinn");
  const a = -loch.flaeche;
  assert.ok(a <= 4 * Math.PI * (1 + 1e-6) && a >= kreisSchranke(2, netz.toleranz), `Lochfläche ${a} (Toleranz ${netz.toleranz})`);
  istNahe(flaeche(e.kontur), 1800 - a, "Fuß = außen − Loch", 1e-3);
  istNahe(flaeche(e.huelle), 1800, "Hülle ohne Loch", 1e-3);
  // Strahl durchs Loch: nichts; daneben: Boden und Deckel; nächster Punkt von der Lochmitte ≈ r
  const nb = await bvhVon(k, h);
  assert.deepEqual(strahl(nb, [4, 4, -5], [0, 0, 1]), []);
  const t = strahl(nb, [30, 15, -5], [0, 0, 1]);
  assert.deepEqual(t.map((x) => [Math.round(x.t * 1e6) / 1e6, x.austritt]), [[5, false], [11, true]]);
  assert.ok(t.every((x) => x.tag !== undefined), "Treffer kennen ihre Fläche");
  const np = naechsterPunkt(nb, [4, 4, 3])!;
  assert.ok(np.abstand <= 2 + 1e-6 && np.abstand >= 2 - netz.toleranz - 1e-6, `Abstand zur Lochwand ${np.abstand}`);
  assert.ok(Math.abs(np.normale[2]) < 1e-6, "Lochwand senkrecht");
});

console.log(`\nAlle ${n} Schnitt-Tests bestanden (${kernArg ? `Kern: ${kernArt}` : "rein + Kern: wasm"}).`);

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
