// G5 – Werkzeugbau, Teil-Cache, Handle-Eigentum, Muster, Drehprofil, Rundrechteck, Überstand (Plan „Ideen 1–10“
// §2.1 G5, §1.3 Nr. 10 und 15; Paket W1-6). Sollwerte analytisch, nie aus dem Code selbst.
//   node scripts/werkzeugbau-test.ts               → 1 rein, 2 Kern (WASM), 3 Worker (PortKern + K6-Haken), dann 2 nativ
//   node scripts/werkzeugbau-test.ts --kern=nativ  → nur 2 mit fwkern
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startZugabe } from "../src/daten/startwerte.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { flaeche, rechteck, teil, abziehen as konturAbziehen } from "../src/geometrie/kontur2d.ts";
import { type Anfragen, type Art, type Handle, KernFehler, type KernV2, type Vec3 } from "../src/kern2/protokoll.ts";
import { lochAufbau, lochSystem, tropfenPunkte, werkzeuge as lochWerkzeuge } from "../src/werkzeuge/bohrgeometrie.ts";
import { bogenDurch, drehprofilAusEcken, drehprofilPruefen, type DrehProfil, eckeRunden, pappusVolumen } from "../src/werkzeuge/drehprofil.ts";
import { anwenden, istEins, verschiebung } from "../src/werkzeuge/mathe.ts";
import { kreisMuster, linearMuster, listenMuster, musterAnwenden, musterBauen, rasterMuster } from "../src/werkzeuge/muster.ts";
import { ebenenFase, ebenenRundung, faseErlaubt, rundrechteckFlaeche, rundrechteckKurven, rundrechteckPruefen, rundrechteckPunkte, rundrechteckStuecke, rundrechteckUmfang } from "../src/werkzeuge/rundrechteck.ts";
import {
  achteckPunkte,
  eigentumEinrichten,
  quaderEbenen,
  sicherFreigeben,
  teilCacheLeeren,
  ueberstandPruefen,
  type Werkzeug,
  Werkzeugbau,
  werkzeugBauen,
  werkzeugVolumen,
} from "../src/werkzeuge/werkzeugbau.ts";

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
const nahe = (ist: number, soll: number, rel = 1e-9, abs = 1e-9) => Math.abs(ist - soll) <= abs + rel * Math.abs(soll);
const istNahe = (ist: number, soll: number, was: string, rel = 1e-9, abs = 1e-9) => assert.ok(nahe(ist, soll, rel, abs), `${was}: ist ${ist}, soll ${soll} (Δ ${ist - soll})`);
// Fläche eines Vielecks (Schnürsenkel, Ebene u/v)
const vieleckFlaeche = (p: readonly [number, number][]) => Math.abs(p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2;

// Profile (r, z) – Sollwerte aus F03 §„Rein drehprofil-test“ und dem K1-Vertrag
const RECHTECK_RING: DrehProfil = drehprofilAusEcken([[5, 0], [10, 0], [10, 10], [5, 10]]); // 750π (K1)
const ZYLINDER = drehprofilAusEcken([[0, 0], [7.5, 0], [7.5, 16], [0, 16]]); // π·7,5²·16 = 2827,433
const ZYLINDER_RUND = drehprofilAusEcken([[0, 0], [7.5, 0], [7.5, 16, 1.5], [0, 16]]); // 2805,696
const KNOPF = drehprofilAusEcken([[0, 0], [11, 0], [11, 2.5], [7.5, 6], [7.5, 16, 1.5], [0, 16]]); // 3647,774

// ── 1. rein ────────────────────────────────────────────────────────────────────────────────────────────────
if (!kernArg) {
  await test("Drehprofil: Pappus über Green – K1 750π, F03 2827,433 / 2805,696 / 3647,774, Teilwinkel", () => {
    istNahe(pappusVolumen(RECHTECK_RING), 750 * Math.PI, "Ring r 5…10, h 10");
    istNahe(pappusVolumen(RECHTECK_RING, 90), (750 * Math.PI) / 4, "90°");
    istNahe(pappusVolumen(ZYLINDER), Math.PI * 7.5 * 7.5 * 16, "Zylinder R 7,5 H 16");
    assert.equal(pappusVolumen(ZYLINDER).toFixed(3), "2827.433");
    // Rundung r an der Ecke (7,5|16): Zwickel r²(1 − π/4) mit Schwerpunkt r(10 − 3π)/(3(4 − π)) vor der Ecke
    const r = 1.5, zwickel = r * r * (1 - Math.PI / 4), d = (r * (10 - 3 * Math.PI)) / (3 * (4 - Math.PI));
    const soll = Math.PI * 7.5 * 7.5 * 16 - 2 * Math.PI * (7.5 - d) * zwickel;
    istNahe(pappusVolumen(ZYLINDER_RUND), soll, "Zylinder mit Rundung oben", 1e-12);
    assert.equal(pappusVolumen(ZYLINDER_RUND).toFixed(3), "2805.696");
    // Knopf: Schürze Ø22 × 2,5 + 45°-Fase auf Ø15 + Zylinder bis 16 mit Rundung 1,5
    const knopf = Math.PI * 121 * 2.5 + ((Math.PI * 3.5) / 3) * (121 + 11 * 7.5 + 56.25) + Math.PI * 56.25 * 10 - 2 * Math.PI * (7.5 - d) * zwickel;
    istNahe(pappusVolumen(KNOPF), knopf, "Knopfprofil", 1e-12);
    assert.equal(pappusVolumen(KNOPF).toFixed(3), "3647.774");
    // Orientierung egal (im Uhrzeigersinn gleiches Volumen)
    const umgekehrt = drehprofilAusEcken([[0, 16], [7.5, 16], [7.5, 0], [0, 0]]);
    istNahe(pappusVolumen(umgekehrt), Math.PI * 7.5 * 7.5 * 16, "im Uhrzeigersinn");
  });

  await test("Drehprofil: Torus aus zwei Halbkreisen = 2π²·c·R²; Bogen durch drei Punkte (Richtung), Ecke runden", () => {
    const c = 10, R = 2;
    const torus: DrehProfil = { start: [c + R, 0], segmente: [{ art: "bogen", ueber: [c, R], nach: [c - R, 0] }, { art: "bogen", ueber: [c, -R], nach: [c + R, 0] }] };
    assert.equal(drehprofilPruefen(torus), null);
    istNahe(pappusVolumen(torus), 2 * Math.PI * Math.PI * c * R * R, "Torus", 1e-12);
    const g = bogenDurch([1, 0], [0, 1], [-1, 0])!;
    istNahe(g.radius, 1, "Radius");
    istNahe(g.bis - g.von, Math.PI, "gegen den Uhrzeigersinn über (0|1)");
    const h = bogenDurch([1, 0], [0, -1], [-1, 0])!;
    istNahe(h.bis - h.von, -Math.PI, "im Uhrzeigersinn über (0|−1)");
    assert.equal(bogenDurch([0, 0], [1, 1], [2, 2]), null, "drei Punkte auf einer Geraden");
    const e = eckeRunden([7.5, 6], [7.5, 16], [0, 16], 1.5);
    assert.deepEqual(e.von, [7.5, 14.5]);
    assert.deepEqual(e.bis, [6, 16]);
    istNahe(Math.hypot(e.ueber[0] - 6, e.ueber[1] - 14.5), 1.5, "Bogenmitte auf dem Kreis um (6|14,5)", 1e-12);
  });

  await test("Drehprofil prüfen: r < 0, Länge 0, entarteter Bogen, Bogen über die Achse, zu wenig Kanten", () => {
    assert.match(drehprofilPruefen(drehprofilAusEcken([[-1, 0], [5, 0], [5, 5]])) ?? "", /jenseits der Achse/);
    assert.match(drehprofilPruefen({ start: [0, 0], segmente: [{ art: "linie", nach: [0, 0] }, { art: "linie", nach: [5, 5] }] }) ?? "", /Länge 0/);
    assert.match(drehprofilPruefen({ start: [1, 0], segmente: [{ art: "bogen", ueber: [2, 0], nach: [3, 0] }, { art: "linie", nach: [3, 3] }] }) ?? "", /entartet/);
    // Bogen um (0,5|0), Radius 1, von 100° über 105° bis 255°: alle drei Punkte bei r ≥ 0, der Bogen reicht bis r = −0,5
    const w = (g: number): [number, number] => [0.5 + Math.cos((g * Math.PI) / 180), Math.sin((g * Math.PI) / 180)];
    assert.match(drehprofilPruefen({ start: w(100), segmente: [{ art: "bogen", ueber: w(105), nach: w(255) }, { art: "linie", nach: [2, 0] }] }) ?? "", /über die Achse/);
    assert.equal(drehprofilPruefen({ start: w(-80), segmente: [{ art: "bogen", ueber: w(0), nach: w(80) }, { art: "linie", nach: [0.3, 0] }] }), null, "Bogen rechts herum bleibt bei r ≥ 0");
    assert.match(drehprofilPruefen({ start: [1, 0], segmente: [{ art: "linie", nach: [2, 0] }] }) ?? "", /mindestens drei/);
    // Radius 5e-8 neben der Achse zählt als Achse (DREHEN_ACHSE) und wird 0
    const p = drehprofilAusEcken([[5e-8, 0], [5, 0], [5, 5], [5e-8, 5]]);
    assert.equal(p.start[0], 0);
  });

  await test("Rundrechteck: Fläche/Umfang exakt, Kontur geschlossen, Grenzfälle Radius 0 und Vollkreis, Prüfung", () => {
    const r = { mitte: [3, -2] as [number, number], breite: 20, tiefe: 10, radius: 2 };
    istNahe(rundrechteckFlaeche(r), 200 - (4 - Math.PI) * 4, "Fläche");
    istNahe(rundrechteckUmfang(r), 60 - (8 - 2 * Math.PI) * 2, "Umfang");
    const st = rundrechteckStuecke(r);
    assert.equal(st.length, 8);
    st.forEach((s, i) => assert.deepEqual(s.b, st[(i + 1) % st.length].a, `Stück ${i} schließt nicht an`));
    // Vieleck konvergiert gegen die exakte Fläche (Sehnenfehler je Viertel ~ r²·(π/4 − sin(π/2)/2·… ) → klein)
    istNahe(vieleckFlaeche(rundrechteckPunkte(r, 256)), rundrechteckFlaeche(r), "Vieleck 256 Sehnen", 1e-5);
    assert.ok(vieleckFlaeche(rundrechteckPunkte(r, 4)) < rundrechteckFlaeche(r), "Sehnen liegen innen");
    const eckig = rundrechteckStuecke({ ...r, radius: 0 });
    assert.equal(eckig.length, 4);
    assert.equal(rundrechteckKurven({ ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, { ...r, radius: 0 })[0].art, "polylinie");
    const kreis = { mitte: [0, 0] as [number, number], breite: 6, tiefe: 6, radius: 3 };
    assert.ok(rundrechteckStuecke(kreis).every((s) => s.art === "bogen"));
    assert.equal(rundrechteckKurven({ ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kreis)[0].art, "kreis");
    istNahe(rundrechteckFlaeche(kreis), Math.PI * 9, "Vollkreis");
    assert.match(rundrechteckPruefen({ ...r, radius: 5.1 }) ?? "", /größer als die halbe kürzere Seite/);
    assert.match(rundrechteckPruefen({ ...r, breite: 0 }) ?? "", /größer als 0/);
    assert.equal(rundrechteckPruefen({ ...r, radius: 5 }), null, "Radius = halbe Tiefe geht");
    assert.ok(faseErlaubt(2.1, 1.6) && !faseErlaubt(2.0, 1.6), "Überstandsregel: Seite ≥ Fase + 0,5");
  });

  await test("Werkzeugvolumen analytisch: Achteck = 8·tan(π/8)·r²·h (= Vieleck), Tropfen = (3π/4 + 1)·r²·h, Prisma = Fläche·h", () => {
    const a: Werkzeug = { art: "achteck", basis: [1, 2, 3], achse: [0, 0, 2], u: [1, 0, 0], r: 4.325, hoehe: 90 };
    const pk = achteckPunkte(a as Extract<Werkzeug, { art: "achteck" }>);
    istNahe(vieleckFlaeche(pk.map((p) => [p[0], p[1]] as [number, number])) * 90, werkzeugVolumen(a), "Achteck = Vieleck", 1e-12);
    istNahe(werkzeugVolumen(a), 8 * Math.tan(Math.PI / 8) * 4.325 ** 2 * 90, "Achteck F9");
    // Flächen quer zu u: zwei Ecken liegen auf x = basis + r (Fläche ⊥ u)
    assert.equal(pk.filter((p) => nahe(p[0], 1 + 4.325, 0, 1e-12)).length, 2, "Achteckfläche quer zu u");
    // Tropfen und Prisma aus der Bohrung: Werkzeuge aus lochAufbau
    const m = lochMasse("M3", "mutter", { passung: "normal" }, startZugabe());
    const ws = lochWerkzeuge(lochAufbau(m, { T: 10, durch: true, aZ: 0, tropfen: "an" }).segmente, lochSystem([0, 0, 0], [0, -1, 0]));
    const tropfen = ws.find((w) => w.art === "tropfen")!, prisma = ws.find((w) => w.art === "prisma")!;
    const rT = m.schaft.d / 2;
    istNahe(werkzeugVolumen(tropfen), ((3 * Math.PI) / 4 + 1) * rT * rT * tropfen.hoehe, "Tropfen", 1e-12);
    istNahe(vieleckFlaeche(tropfenPunkte(rT, 4096)) * tropfen.hoehe, werkzeugVolumen(tropfen), "Tropfen ≈ feines Vieleck", 1e-6);
    istNahe(werkzeugVolumen(prisma), ((3 * Math.sqrt(3)) / 2) * (m.mutter!.sw / Math.sqrt(3)) ** 2 * prisma.hoehe, "Sechskant", 1e-12);
  });

  await test("Muster rein: linear, Raster, Kreis (voll, Teilbogen, Phase), Liste prüft starr", () => {
    const l = linearMuster(3, [5, 0, 0], [1, 1, 0]);
    assert.deepEqual(l.map((m) => [m[12], m[13], m[14]]), [[1, 1, 0], [6, 1, 0], [11, 1, 0]]);
    assert.equal(rasterMuster(3, 2, [10, 0, 0], [0, 7, 0]).length, 6);
    assert.deepEqual(rasterMuster(3, 2, [10, 0, 0], [0, 7, 0])[4].slice(12, 15), [10, 7, 0], "Zeile für Zeile");
    const k = kreisMuster(6, { punkt: [20, 20, 0], richtung: [0, 0, 1] });
    const p = k.map((m) => anwenden(m, [30, 20, 0]));
    p.forEach((q, i) => {
      istNahe(q[0], 20 + 10 * Math.cos((i * Math.PI) / 3), `Kopie ${i} bei ${i * 60}° (x)`, 0, 1e-12);
      istNahe(q[1], 20 + 10 * Math.sin((i * Math.PI) / 3), `Kopie ${i} bei ${i * 60}° (y)`, 0, 1e-12);
    });
    assert.ok(istEins(k[0]), "erste Kopie ohne Phase an Ort und Stelle");
    const t = kreisMuster(3, { punkt: [0, 0, 0], richtung: [0, 0, 1] }, { winkel: 90, phase: 10 }).map((m) => anwenden(m, [1, 0, 0]));
    [10, 55, 100].forEach((w, i) => istNahe(Math.atan2(t[i][1], t[i][0]), (w * Math.PI) / 180, `Teilbogen ${w}°`, 0, 1e-12));
    assert.throws(() => kreisMuster(0, { punkt: [0, 0, 0], richtung: [0, 0, 1] }), /ganze Zahl/);
    assert.throws(() => listenMuster([[2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]]), /nicht starr/);
    assert.equal(listenMuster([verschiebung([1, 2, 3])])[0][14], 3);
  });

  await test("Überstand-Prüfer (§1.3 Nr. 10): Bohrungswerkzeuge treten nur an den Austrittsflächen 0,5 aus, Mantel exakt", () => {
    const platte = quaderEbenen([0, 0, 0], [40, 40, 10]);
    const zug = startZugabe();
    // senkrecht von oben durch die Platte (T = 10), alle Typen: kein Befund
    const sys = lochSystem([20, 20, 10], [0, 0, 1]);
    for (const typ of ["durchgang", "senkkopf", "zylinderkopf", "mutter", "einschmelz"] as const) {
      const ws = lochWerkzeuge(lochAufbau(lochMasse("M3", typ, { passung: "normal" }, zug), { T: 10, durch: true, aZ: -1 }).segmente, sys);
      for (const w of ws) assert.deepEqual(ueberstandPruefen(w, platte), [], `${typ}/${w.art} (${w.rolle})`);
    }
    // Schaft eines Durchgangs: Austritt oben und unten je genau 0,5 – und der Radius ist das Nennmaß + Zugabe
    const m = lochMasse("M3", "durchgang", { passung: "normal" }, zug);
    const schaft = lochWerkzeuge(lochAufbau(m, { T: 10, durch: true, aZ: -1 }).segmente, sys)[0];
    assert.equal(schaft.art, "zylinder");
    if (schaft.art === "zylinder") {
      istNahe(schaft.radius, m.schaft.d / 2, "Radius = Lochmaß, wächst nicht");
      istNahe(schaft.hoehe, 11, "10 + 2 × 0,5");
      istNahe(schaft.basis[2], 10.5, "0,5 über der Oberseite");
    }
    // Fehlbilder: Ende in der Bodenfläche, zu kurzer Austritt, tangentialer Mantel, Prisma-Kante in der Wand, Anbau
    const zyl = (basisZ: number, hoehe: number, x = 20, r = 1.5): Werkzeug => ({ art: "zylinder", basis: [x, 20, basisZ], achse: [0, 0, -1], radius: r, hoehe, rolle: "schaft" });
    assert.deepEqual(ueberstandPruefen(zyl(10.5, 10.5), platte).map((b) => b.art), ["deckungsgleich"], "endet genau im Boden");
    const kurz = ueberstandPruefen(zyl(10.2, 10.7), platte);
    assert.deepEqual(kurz.map((b) => b.art), ["ueberstand"]);
    istNahe(kurz[0].ist!, 0.2, "Austritt oben");
    assert.deepEqual(ueberstandPruefen(zyl(10.5, 11, 1.5), platte).map((b) => b.art), ["tangential"], "Mantel berührt x = 0");
    const kante: Werkzeug = { art: "prisma", ebene: { ursprung: [0, 0, 10.5], normale: [0, 0, -1], xRichtung: [1, 0, 0] }, punkte: [[0, 5, 10.5], [4, 5, 10.5], [4, 9, 10.5], [0, 9, 10.5]], richtung: [0, 0, -1], hoehe: 3, rolle: "schaft" };
    assert.ok(ueberstandPruefen(kante, platte).some((b) => b.art === "deckungsgleich"), "Taschenwand in der Körperwand");
    const anbau = (z0: number): Werkzeug => ({ art: "zylinder", basis: [20, 20, z0], achse: [0, 0, 1], radius: 3, hoehe: 5, rolle: "schaft" });
    assert.deepEqual(ueberstandPruefen(anbau(10 - 0.01), platte, { art: "anbau" }), [], "Dom 0,01 versenkt");
    assert.deepEqual(ueberstandPruefen(anbau(10 - 0.005), platte, { art: "anbau" }).map((b) => b.art), ["ueberstand"], "0,005 versenkt ist zu wenig");
  });
}

// ── 2. Kern ────────────────────────────────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
const anfragen = new Map<string, number>();
const k: KernV2 = {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], o?: Parameters<KernV2["anfrage"]>[2]) {
    anfragen.set(art, (anfragen.get(art) ?? 0) + 1);
    return roh.anfrage(art, daten, o);
  },
};
const zahl = (art: string) => anfragen.get(art) ?? 0;
const info = (h: Handle) => k.anfrage("info", { handle: h });
const handleZahl = async () => (await k.anfrage("status", {})).handles;
async function wirftKern(p: Promise<unknown>, code: KernFehler["code"]) {
  try {
    await p;
  } catch (e) {
    assert.equal((e as KernFehler).code, code, `falscher Fehlercode: ${(e as KernFehler).code} – ${(e as Error).message}`);
    return;
  }
  assert.fail(`erwartet: Fehler ${code}`);
}
const REL = 1e-6; // Vertragsmaß (K1: WASM = nativ rel. 1e-6)
const quader = async (ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
// Lebend-Menge der Tests (Szene + Verlauf gespielt): was hier steht, darf K0 nie treffen
const lebend = new Set<Handle>();
const aufraeumen = () => k.anfrage("aufraeumen", { lebend: [...lebend] });

await test(`[${kernArt}] Jede Werkzeug-Art: ein gültiger Körper, Volumen analytisch (rel 1e-6)`, async () => {
  const zug = startZugabe();
  const loch = lochWerkzeuge(lochAufbau(lochMasse("M3", "mutter", { passung: "normal" }, zug), { T: 10, durch: true, aZ: 0, tropfen: "an" }).segmente, lochSystem([0, 0, 0], [0, -1, 0]));
  const xy = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const schraeg = { ursprung: [5, 5, 5] as Vec3, normale: [0, -Math.SQRT1_2, Math.SQRT1_2] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const ring = konturAbziehen(teil(rechteck(0, 0, 30, 20)), teil(rechteck(5, 5, 25, 15)));
  const faelle: [string, Werkzeug][] = [
    ["zylinder", { art: "zylinder", basis: [1, 2, 3], achse: [0, 1, 0], radius: 2.5, hoehe: 7, rolle: "schaft" }],
    ["kegel", { art: "kegel", basis: [0, 0, 0], achse: [0, 0, 1], radius1: 3, radius2: 1, hoehe: 4, rolle: "kopf" }],
    ["quader", { art: "quader", ecke: [-1, -2, -3], groesse: [4, 5, 6] }],
    ...loch.filter((w) => w.art === "tropfen" || w.art === "prisma").map((w): [string, Werkzeug] => [w.art, w]),
    ["achteck", { art: "achteck", basis: [0, 0, 0], achse: [1, 0, 0], u: [0, 0, 1], r: 4.325, hoehe: 90 }],
    ["rundquader", { art: "rundquader", ebene: xy, mitte: [3, 4], breite: 20, tiefe: 10, radius: 2, hoehe: 5 }],
    ["rundquader eckig", { art: "rundquader", ebene: xy, mitte: [0, 0], breite: 8, tiefe: 6, radius: 0, hoehe: 2 }],
    ["rundquader Vollkreis", { art: "rundquader", ebene: schraeg, mitte: [0, 0], breite: 6, tiefe: 6, radius: 3, hoehe: -4 }],
    ["umriss Ring", { art: "umriss", ebene: xy, kontur: ring, hoehe: 3 }],
    ["drehprofil Knopf", { art: "drehprofil", profil: KNOPF }],
    ["drehprofil 90°", { art: "drehprofil", profil: ZYLINDER_RUND, winkel: 90, start: 30, system: { ursprung: [10, 0, 0], achse: [0, 1, 0], x: [0, 0, 1] } }],
  ];
  assert.equal(faelle.filter(([a]) => a === "tropfen" || a === "prisma").length, 2, "Tropfen und Sechskant aus der Bohrung");
  for (const [name, w] of faelle) {
    const g = await werkzeugBauen(k, w);
    const i = await info(g.handle);
    assert.ok(i.gueltig && i.koerper === 1, `${name}: gültig, ein Körper`);
    istNahe(i.volumen, werkzeugVolumen(w), `${name}: Volumen`, REL);
  }
  istNahe(werkzeugVolumen(faelle[faelle.length - 2][1]), 3647.774, "Knopf = F03-Sollwert", 0, 1e-3);
  istNahe(flaeche(ring), 600 - 200, "Ringfläche");
  await aufraeumen();
});

await test(`[${kernArt}] Teil-Cache: Treffer ohne Kernaufruf, Zwischenstände sofort frei, leeren → Handle-Zahl wie vorher`, async () => {
  eigentumEinrichten(() => lebend);
  await aufraeumen();
  const vorher = await handleZahl();
  const wb = new Werkzeugbau(k);
  const tropfen = lochWerkzeuge(lochAufbau(lochMasse("M4", "durchgang", { passung: "normal" }, startZugabe()), { T: 8, durch: true, aZ: 0, tropfen: "an" }).segmente, lochSystem([0, 0, 4], [0, -1, 0]))[0];
  assert.equal(tropfen.art, "tropfen");
  const s = wb.sitzung();
  const a = await s.werkzeug(tropfen);
  const kurvenVorher = zahl("kurve"), regionenVorher = zahl("regionen");
  const b = await s.werkzeug(tropfen);
  const c = await s.werkzeug({ ...tropfen });
  assert.equal(a, b);
  assert.equal(a, c, "gleiche Daten ⇒ gleiches Handle");
  assert.equal(zahl("kurve") - kurvenVorher + zahl("regionen") - regionenVorher, 0, "Treffer ohne Kernaufruf");
  assert.equal(wb.bauten, 1);
  assert.equal(wb.treffer, 2);
  await new Promise((r) => setTimeout(r, 20)); // Zwischenstände gehen asynchron
  assert.equal(await handleZahl(), vorher + 1, "Kurven und Region sind schon frei – nur das Werkzeug lebt");
  s.abgeben();
  const frei = await wb.leeren();
  assert.deepEqual(frei, [a]);
  assert.equal(await handleZahl(), vorher, "Handle-Zahl vorher = nachher");
  await wirftKern(info(a), "nicht_gefunden");
  eigentumEinrichten(null);
});

await test(`[${kernArt}] Eigentum: ohne lebend-Menge kein K0; lebend, gehalten und übernommen bleiben; Serie mit gemeinsamem Handle`, async () => {
  eigentumEinrichten(null);
  const f0 = zahl("freigeben");
  const x = await quader([0, 0, 0], [1, 1, 1]);
  assert.deepEqual(await sicherFreigeben(k, [x]), [], "ohne Quelle nichts");
  assert.equal(zahl("freigeben"), f0, "kein freigeben gesendet");
  eigentumEinrichten(() => lebend);
  // Szene: zwei Objekte teilen sich das Handle der Serie
  const wb = new Werkzeugbau(k);
  const s = wb.sitzung();
  const knopf = await s.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 4] });
  const szene = [{ id: "a", handle: knopf }, { id: "b", handle: knopf }];
  for (const o of szene) lebend.add(o.handle);
  s.uebernehmen([knopf]);
  // „a“ gelöscht – „b“ hält das Handle noch
  const nachLoeschen = szene.filter((o) => o.id !== "a");
  lebend.clear();
  for (const o of nachLoeschen) lebend.add(o.handle);
  assert.deepEqual(await sicherFreigeben(k, [knopf]), [], "Serie: das andere Teil hält es");
  await wb.leeren();
  istNahe((await info(knopf)).volumen, 400, "nach leeren und Löschen eines Teils gültig", REL);
  // Gehalten (Sitzung offen) schützt auch ohne lebend
  const wb2 = new Werkzeugbau(k);
  const s2 = wb2.sitzung();
  const y = await s2.werkzeug({ art: "quader", ecke: [5, 5, 5], groesse: [1, 2, 3] });
  assert.deepEqual(await sicherFreigeben(k, [y, x]), [x], "gehaltener Cache-Eintrag bleibt, x geht");
  await wirftKern(info(x), "nicht_gefunden");
  s2.abgeben();
  assert.deepEqual(await sicherFreigeben(k, [y]), [y], "nach abgeben frei");
  await wb2.leeren();
  // Übernommen: leeren gibt es nicht frei, auch wenn es inzwischen nicht mehr lebend ist (das räumt aufraeumen)
  const wb3 = new Werkzeugbau(k);
  const s3 = wb3.sitzung();
  const z = await s3.werkzeug({ art: "quader", ecke: [0, 0, 0], groesse: [2, 2, 2] });
  s3.uebernehmen([z]);
  assert.deepEqual(await wb3.leeren(), []);
  istNahe((await info(z)).volumen, 8, "übernommen", REL);
  // K0 von außen auf einen ungenutzten Cache-Eintrag: der Cache vergisst ihn, der nächste Bau ist neu (GPT-Fund W1-6)
  const wb4 = new Werkzeugbau(k);
  const s4 = wb4.sitzung();
  const w4: Werkzeug = { art: "quader", ecke: [7, 7, 7], groesse: [1, 1, 2] };
  const h4 = await s4.werkzeug(w4);
  s4.abgeben();
  assert.deepEqual(await sicherFreigeben(k, [h4]), [h4]);
  assert.equal(wb4.groesse, 0, "Eintrag vergessen");
  const h5 = await wb4.werkzeug(w4);
  assert.notEqual(h5, h4, "kein Treffer auf das tote Handle");
  istNahe((await info(h5)).volumen, 2, "neu gebaut", REL);
  await wb4.leeren();
  lebend.clear();
  await aufraeumen();
  eigentumEinrichten(null);
});

await test(`[${kernArt}] Verdrängen über der Grenze: älteste ungenutzte zuerst, gehaltene nie; Bau scheitert → Reste frei`, async () => {
  eigentumEinrichten(() => lebend);
  await aufraeumen();
  const vorher = await handleZahl();
  const wb = new Werkzeugbau(k, { grenze: 3 });
  const halter = wb.sitzung();
  const fest = await halter.werkzeug({ art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 1, rolle: "schaft" });
  const lose: Handle[] = [];
  for (let i = 1; i <= 5; i++) lose.push(await wb.werkzeug({ art: "quader", ecke: [i, 0, 0], groesse: [1, 1, 1] }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(wb.groesse, 3, "Cache auf der Grenze");
  await info(fest); // gehalten: nicht verdrängt
  for (const h of lose.slice(0, 3)) await wirftKern(info(h), "nicht_gefunden");
  for (const h of lose.slice(3)) await info(h);
  assert.equal(await handleZahl(), vorher + 3, "nur was im Cache steht, lebt");
  // Scheiternder Bau (Kegel mit Radius < 0): kein Eintrag, keine Reste
  await wirftKern(wb.werkzeug({ art: "kegel", basis: [0, 0, 0], achse: [0, 0, 1], radius1: -1, radius2: 1, hoehe: 2, rolle: "kopf" }), "ungueltige_eingabe");
  const kaputt = { art: "drehprofil" as const, profil: { start: [1, 0] as [number, number], segmente: [{ art: "linie" as const, nach: [3, 0] as [number, number] }, { art: "linie" as const, nach: [2, 2] as [number, number] }, { art: "linie" as const, nach: [3, 4] as [number, number] }, { art: "linie" as const, nach: [1, 4] as [number, number] }, { art: "linie" as const, nach: [4, 2] as [number, number] }] } };
  await assert.rejects(wb.werkzeug(kaputt)); // überschneidet sich selbst: Kern oder Regionen lehnen ab
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(wb.groesse, 3);
  assert.equal(await handleZahl(), vorher + 3, "Kurven/Regionen des gescheiterten Baus sind frei");
  halter.abgeben();
  await wb.leeren();
  assert.equal(await handleZahl(), vorher);
  eigentumEinrichten(null);
});

await test(`[${kernArt}] Muster: Kreis 6× und linear 3× als EIN Boolean, ΔV analytisch; Kopien im Cache ohne zweites einbacken`, async () => {
  eigentumEinrichten(() => lebend);
  const platte = await quader([0, 0, 0], [40, 40, 10]);
  lebend.add(platte);
  const wb = new Werkzeugbau(k);
  const s = wb.sitzung();
  const stift = await s.werkzeug({ art: "zylinder", basis: [30, 20, -0.5], achse: [0, 0, 1], radius: 1, hoehe: 11, rolle: "schaft" });
  const b0 = zahl("boolean");
  const r = await musterAnwenden(k, platte, stift, kreisMuster(6, { punkt: [20, 20, 0], richtung: [0, 0, 1] }), { cache: s });
  assert.equal(zahl("boolean") - b0, 1, "ein Boolean");
  istNahe((await info(r.koerper)).volumen, 16000 - 6 * Math.PI * 10, "6 Löcher r 1 durch 10", REL);
  const e0 = zahl("einbacken");
  const kopien = await musterBauen(k, stift, kreisMuster(6, { punkt: [20, 20, 0], richtung: [0, 0, 1] }), { cache: s });
  assert.equal(zahl("einbacken"), e0, "zweites Mal: alle Kopien aus dem Cache");
  assert.equal(kopien[0], stift, "Einheitsmatrix: das Werkzeug selbst");
  assert.equal(new Set(kopien).size, 6);
  const lin = await musterAnwenden(k, platte, stift, linearMuster(3, [0, 5, 0], [-15, -10, 0]), { cache: s });
  istNahe((await info(lin.koerper)).volumen, 16000 - 3 * Math.PI * 10, "3 Löcher linear", REL);
  s.abgeben();
  await wb.leeren();
  lebend.delete(platte);
  await aufraeumen();
  eigentumEinrichten(null);
});

await test(`[${kernArt}] Überstand ändert nichts am Maß: V(Platte ∩ Werkzeug) = πr²T, Δ beim Abziehen gleich (Mantel exakt)`, async () => {
  const platte = await quader([0, 0, 0], [40, 40, 10]);
  const m = lochMasse("M3", "durchgang", { passung: "normal" }, startZugabe());
  const [w] = lochWerkzeuge(lochAufbau(m, { T: 10, durch: true, aZ: -1 }).segmente, lochSystem([20, 20, 10], [0, 0, 1]));
  const h = (await werkzeugBauen(k, w)).handle;
  const r = m.schaft.d / 2;
  const schnitt = await k.anfrage("boolean", { art: "schneiden", ziel: platte, werkzeuge: [h] });
  istNahe((await info(schnitt.koerper)).volumen, Math.PI * r * r * 10, "Schnittmenge", REL);
  const ab = await k.anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: [h] });
  istNahe(16000 - (await info(ab.koerper)).volumen, Math.PI * r * r * 10, "ΔV", REL);
  istNahe(werkzeugVolumen(w) - Math.PI * r * r * 10, Math.PI * r * r * 1, "nur die zwei Überstände à 0,5 liegen außen");
  await aufraeumen();
});

await test(`[${kernArt}] Rundquader + FU/RU (F04): Fase der Oberkante ΔV = s²/2·(P − 2πs/3), Rundung gültig, Überstandsregel`, async () => {
  const xy = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const rq = (await werkzeugBauen(k, { art: "rundquader", ebene: xy, mitte: [0, 0], breite: 20, tiefe: 10, radius: 2, hoehe: 5 })).handle;
  const v0 = (await info(rq)).volumen;
  istNahe(v0, (200 - (4 - Math.PI) * 4) * 5, "Rundquader", REL);
  const s = 0.5;
  const P = rundrechteckUmfang({ breite: 20, tiefe: 10, radius: 2 });
  const f = await ebenenFase(k, rq, s, { ebene: xy, hoehe: 5, seitenHoehe: 5 });
  const vf = await info(f.koerper);
  assert.ok(vf.gueltig);
  istNahe(v0 - vf.volumen, ((s * s) / 2) * (P - (2 * Math.PI * s) / 3), "Fase oben (Pappus je Ecke)", 1e-5);
  const ru = await ebenenRundung(k, rq, 1, { ebene: xy, hoehe: 0 });
  const vr = await info(ru.koerper);
  assert.ok(vr.gueltig && vr.volumen < v0 && vr.volumen > v0 - P * 1, "Rundung unten");
  await wirftKern(ebenenFase(k, rq, 1.6, { ebene: xy, hoehe: 5, seitenHoehe: 2.0 }), "ungueltige_eingabe");
  await wirftKern(ebenenFase(k, rq, 0.5, { ebene: xy, hoehe: 2.5 }), "ungueltige_eingabe"); // keine Kanten in halber Höhe
  await aufraeumen();
});

// ── 3. Worker: Teil-Cache über PortKern, Abbruch, K6-Haken (nur im WASM-Hauptlauf) ──────────────────────────
if (!kernArg) {
  const { portKernStarten, wasmEndpunkt } = await import("./vertrag-worker-test.ts");
  const lauf = await portKernStarten("wasm", { neustart: { erzeugen: wasmEndpunkt, automatisch: false } });
  const pk = lauf.kern;
  const zahlPk = async () => (await pk.anfrage("status", {})).handles;
  const szene = new Set<Handle>();
  eigentumEinrichten(() => szene);

  await test("[PortKern] Abbruch mitten im Bau: Eintrag weg, keine Reste, späte Antwort verworfen; danach gleicher Bau neu", async () => {
    await pk.anfrage("aufraeumen", { lebend: [] });
    const vorher = await zahlPk();
    const ab = new AbortController();
    const wb = new Werkzeugbau(pk, { signal: ab.signal });
    const w: Werkzeug = { art: "drehprofil", profil: KNOPF };
    const p = wb.werkzeug(w);
    setTimeout(() => ab.abort(), 1); // während Kurven/Regionen/drehen
    await assert.rejects(p, (e: unknown) => (e as KernFehler).code === "abgebrochen");
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(wb.groesse, 0, "kein Eintrag für den abgebrochenen Bau");
    assert.equal(await zahlPk(), vorher, "Teilstände frei, späte Antwort ohne Handle");
    const wb2 = new Werkzeugbau(pk);
    const h = await wb2.werkzeug(w);
    istNahe((await pk.anfrage("info", { handle: h })).volumen, pappusVolumen(KNOPF), "neu gebaut", REL);
    await wb2.leeren();
    assert.equal(await zahlPk(), vorher);
  });

  await test("[PortKern] K6: vorNeustart = teilCacheLeeren – Cache-Handles werden nicht gerettet, Szene schon", async () => {
    pk.vorNeustart = teilCacheLeeren;
    const s = await pk.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [3, 4, 5] } });
    szene.add(s.koerper);
    const wb = new Werkzeugbau(pk);
    const c1 = await wb.werkzeug({ art: "quader", ecke: [9, 9, 9], groesse: [1, 1, 1] });
    const c2 = await wb.werkzeug({ art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: 1, hoehe: 2, rolle: "schaft" });
    // Wie im Lauf belegt: K6 bekommt sie in der lebend-Menge, der Haken nimmt sie heraus
    const b = await pk.neustarten([s.koerper, c1, c2]);
    assert.ok(b.ok, b.fehler);
    assert.equal(b.handles, 1, "nur die Szene gerettet");
    assert.equal(wb.groesse, 0, "Cache geleert");
    istNahe((await pk.anfrage("info", { handle: s.koerper })).volumen, 60, "Szene gerettet", REL);
    await wirftKernPk(pk.anfrage("info", { handle: c1 }));
    // Der Cache arbeitet danach weiter (neue Einträge, neue Nummern)
    const c3 = await wb.werkzeug({ art: "quader", ecke: [9, 9, 9], groesse: [1, 1, 1] });
    assert.ok(c3 > c2, "neue Nummer nach dem Neustart");
    await wb.leeren();
    pk.vorNeustart = undefined;
  });

  // GPT-Fund Integration W1: teilCacheLeeren meldete auch von einer Sitzung gehaltene Handles als entbehrlich – ein
  // neustarten() mitten im Lauf hätte das Werkzeug verloren, mit dem der Befehl gleich seinen Boolean rechnet
  await test("[PortKern] K6 mitten im Lauf: von einer Sitzung gehaltene Werkzeuge bleiben gerettet und im Cache, ungenutzte nicht", async () => {
    pk.vorNeustart = teilCacheLeeren;
    const wb = new Werkzeugbau(pk);
    const s = wb.sitzung();
    const quader: Werkzeug = { art: "quader", ecke: [0, 0, 0], groesse: [2, 3, 4] };
    const gehalten = await s.werkzeug(quader);
    const frei = await wb.werkzeug({ art: "quader", ecke: [9, 9, 9], groesse: [1, 1, 1] }); // ohne Sitzung
    // wie aufraeumen: die belegten Handles des laufenden Befehls stehen in der lebend-Menge
    const b = await pk.neustarten([gehalten, frei]);
    assert.ok(b.ok, b.fehler);
    assert.equal(b.handles, 1, "nur das gehaltene Werkzeug gerettet");
    istNahe((await pk.anfrage("info", { handle: gehalten })).volumen, 24, "gehaltenes Werkzeug lebt (2 × 3 × 4)", REL);
    await wirftKernPk(pk.anfrage("info", { handle: frei }));
    assert.ok(wb.hat(gehalten) && !wb.hat(frei) && wb.groesse === 1, "gehaltener Eintrag bleibt im Cache, ungenutzter weg");
    const bauten = wb.bauten;
    assert.equal(await wb.werkzeug(quader), gehalten, "Treffer nach dem Neustart");
    assert.equal(wb.bauten, bauten, "ohne Kernaufruf");
    s.abgeben();
    await wb.leeren();
    await wirftKernPk(pk.anfrage("info", { handle: gehalten })); // abgegeben, nicht übernommen → leeren gibt es frei
    pk.vorNeustart = undefined;
  });
  async function wirftKernPk(p: Promise<unknown>) {
    try {
      await p;
    } catch (e) {
      assert.equal((e as KernFehler).code, "nicht_gefunden");
      return;
    }
    assert.fail("erwartet: nicht_gefunden");
  }
  eigentumEinrichten(null);
  await lauf.beenden();
}

console.log(`\nAlle ${n} Werkzeugbau-Tests bestanden (Kern: ${kernArt}).`);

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
