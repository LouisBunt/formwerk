// STL → echter Körper (0.96, „netz.umwandeln“, src/umwandeln/). Sollwerte analytisch:
//   1. Quader 40 × 30 × 5 als Netz (12 Dreiecke und fein unterteilt) → 6 ebene Flächen, Volumen exakt 6 000 (rel. 1e-12)
//   2. Platte 40 × 30 × 5 − Bohrung Ø10 durch (Körper tesselliert) → 6 Ebenen + 1 Zylinder r = 5 ± 0,01, Achse ∥ Z
//      durch (20, 15) ± 0,01, Bohrung; V = 6 000 − 125π (Zylinder wieder echt, rel. 1e-6); danach Push/Pull am
//      Zylinder (+1 → r 4: V = 6 000 − 80π), an der Deckfläche (+2: V = (1 200 − 25π)·7) und eine Fase am Lochrand
//   3. Bolzen Ø8 × 6 auf der Platte, Langloch (zwei Halbzylinder + Flanken), gerundete Ecken → Teilzylinder
//   4. Kugel (UV, r 10) und Torus-Wulst → facettiert, gültig, Volumen = Netzvolumen (± Schranke)
//   5. Kegelstumpf schräg angeschnitten → Kegel bleibt facettiert, Meldung; Netz mit Hohlraum → ein Solid mit zwei
//      Schalen; zwei getrennte Würfel → zwei Körper
//   6. Grenzen: offenes Netz → „nicht geschlossen … Netz reparieren“, Dreiecks-Grenze mit Startwert, Toleranz außerhalb
//   7. Echtes STL (nur mit Umgebungsvariable FORMWERK_NETZKOERPER_STL=<pfad[:pfad…]>, Dateien nicht im Repo):
//      gültig, Volumen in der Schranke, Erkennungsquote im Protokoll
//   8. Befehl über Fern: Suche, ein Schritt, gleiche Id, Rückgängig bringt das Netz zurück, Fehler ohne Schritt
//   9. Regressionen: Hohlraum in verschachtelten Körpern, Teilzylinder mit Lücke < 45°, leicht geneigte Kappe, schräge
//      Achse weit vom Ursprung, erzwungener Rückfall, maxDreiecke NaN, Laufzeit bei ~50 000 Dreiecken (nur gemessen;
//      Kern-Teil nur mit FORMWERK_NETZKOERPER_LAST=1)
//  10. Kegel (1.1): Senkbohrung 90° Ø6/Ø12 → Kegel + Zylinder, V = 6 000 − 81π (Bohrung 18π + Stumpf 63π); Fase 45° × 1
//      am Lochrand Ø10 (V = 6 000 − 125π − 16π/3) und am Bolzen Ø8 (V = 6 000 + 96π − 11π/3); Kegelstumpf r 10 → 5, h 8
//      (V = 1 400π/3, halber Öffnungswinkel atan(5/8), Spitze bei z = 16); Spitzkegel bleibt facettiert (Spitze); Senkung
//      gedreht/verschoben; Kegel-Saum der Fortschritt-Meldungen; Abbruch im Netz-Dienst; lange Bohrung mit kleiner
//      Fase und Senkung in dicker Platte (gemeinsamer Achspunkt jenseits der Kegelspitze); Esc, während der Kern misst;
//      schmale Fasen bei Toleranz bis 0,1 (kein Scheinzylinder), koaxiale Kegel mit flachem Knick, gefaste Rundecken
//      (Teilkegel über tangentiale Ebenen); 9g Laufzeit der Kegelsuche auf einem Ellipsoid
//  11. Rückfall in Stufen: erst ohne ungenaue Rundungen (Abweichung über ¼ Toleranz), dann nur Ebenen
//  12. Achse senkrecht auf die Kappe: kurze Bohrung mit leicht schiefem Netz bekommt die Plattennormale als Achse
//  13. Torus: Rundung r 1 am Bolzenkopf und Hohlkehle am Bolzenfuß, Volumen nach Pappus
//   node scripts/netzkoerper-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kernSetzen, rueckgaengig, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { suchen as befehleSuchen } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import { stlLesen } from "../src/import/stl.ts";
import type { Handle, Info, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { fortschrittDrossel } from "../src/netz/logik.ts";
import { aufbereiten } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { anteilText, flaechenText, koerperAusNetz, netzZuKoerper } from "../src/umwandeln/ablauf.ts";
import { DREIECKE_MAX, netzAnalysieren, UMWANDELN_START } from "../src/umwandeln/analyse.ts";
import { brepBauen } from "../src/umwandeln/brep.ts";
import { umwandelnRechnen } from "../src/umwandeln/rechnen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { LAST_GRENZE, lastFaktor, zeitGrenze } from "./zeitbudget.ts";
import { loadavg } from "node:os";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const kern = await kernLaden();
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
netzBefehleAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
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
const nahe = (a: number, b: number, rel: number, was = "") => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${was} ${a} ≠ ${b} (rel ${rel})`);
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "netzkoerper-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;

// ── Netze ────────────────────────────────────────────────────────────────────────────────────────────────────
// Körper aus dem Kern tessellieren (wie der Netz-Boolean) und exakt verschweißen
async function netzAusKern(h: Handle, qualitaet: "export" | "vorschau" = "export"): Promise<NetzDaten> {
  const t = await kern.anfrage("tessellieren", { handle: h, qualitaet });
  return aufbereiten(t.positionen, t.indizes).netz;
}
const prim = async (def: Parameters<KernV2["anfrage"]>[1] extends never ? never : object) => (await kern.anfrage("primitiv", { def } as never)).koerper as Handle;
const quader = (ecke: Vec3, groesse: Vec3) => prim({ art: "quader", ecke, groesse });
const zylinder = (basis: Vec3, radius: number, hoehe: number, achse: Vec3 = [0, 0, 1]) => prim({ art: "zylinder", basis, achse, radius, hoehe });
const bool = async (art: "vereinen" | "abziehen", ziel: Handle, werkzeuge: Handle[]) => (await kern.anfrage("boolean", { art, ziel, werkzeuge })).koerper;

// Quader als Dreiecksliste, jede Seite in m × m Quadrate unterteilt (Punkte auf ganzzahligem Raster → exakt geteilt)
function quaderNetz(g: Vec3, m: number): NetzDaten {
  const aus: number[] = [];
  const P = (a: number[], u: number, v: number, w: number) => {
    const p = [0, 0, 0];
    p[a[0]] = (u / m) * g[a[0]];
    p[a[1]] = (v / m) * g[a[1]];
    p[a[2]] = w * g[a[2]];
    return p;
  };
  for (const [a, w, dreh] of [[[0, 1, 2], 0, true], [[0, 1, 2], 1, false], [[1, 2, 0], 0, true], [[1, 2, 0], 1, false], [[2, 0, 1], 0, true], [[2, 0, 1], 1, false]] as const)
    for (let i = 0; i < m; i++)
      for (let j = 0; j < m; j++) {
        const [p, q, r, s] = [P([...a], i, j, w), P([...a], i + 1, j, w), P([...a], i + 1, j + 1, w), P([...a], i, j + 1, w)];
        if (dreh) aus.push(...p, ...r, ...q, ...p, ...s, ...r);
        else aus.push(...p, ...q, ...r, ...p, ...r, ...s);
      }
  return aufbereiten(new Float32Array(aus)).netz;
}
// UV-Kugel (Pole und Naht exakt gleich)
const kugelNetz = (R: number, nu: number, nv: number) => ellipsoidNetz([R, R, R], nu, nv);
// UV-Ellipsoid mit Halbachsen ra, rb, rc (Pole und Naht exakt gleich)
function ellipsoidNetz([ra, rb, rc]: Vec3, nu: number, nv: number): NetzDaten {
  const p = (j: number, i: number): number[] => {
    if (j === 0 || j === nv) return [0, 0, j === 0 ? -rc : rc];
    const th = -Math.PI / 2 + (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
    return [ra * Math.cos(th) * Math.cos(ph), rb * Math.cos(th) * Math.sin(ph), rc * Math.sin(th)];
  };
  const aus: number[] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = p(j, i), b = p(j, i + 1), c = p(j + 1, i + 1), d = p(j + 1, i);
      if (j > 0) aus.push(...a, ...b, ...c);
      if (j < nv - 1) aus.push(...a, ...c, ...d);
    }
  return aufbereiten(new Float32Array(aus)).netz;
}
function netzVolumen(n: NetzDaten): number {
  const q = n.positionen, ix = n.indizes;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => [q[3 * ix[t + j]], q[3 * ix[t + j] + 1], q[3 * ix[t + j] + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
const typen = (i: Info) => i.flaechen.reduce<Record<string, number>>((m, f) => ((m[f.typ] = (m[f.typ] ?? 0) + 1), m), {});

// ── 1. Quader ───────────────────────────────────────────────────────────────────────────────────────────────
await test("1. Quader 40 × 30 × 5 (12 Dreiecke und 6 × 8² Quadrate) → 6 ebene Flächen, Volumen exakt, gültig", async () => {
  for (const m of [1, 8]) {
    const netz = quaderNetz([40, 30, 5], m);
    const r = await netzZuKoerper(kern, netz);
    assert.equal(r.handles.length, 1);
    const i = r.infos[0];
    assert.equal(i.gueltig, true);
    assert.equal(i.koerper, 1);
    assert.deepEqual(typen(i), { eben: 6 }, `m = ${m}`);
    nahe(i.volumen, 6000, 1e-12, "Volumen");
    assert.deepEqual(i.min.map((x) => Math.round(x * 1e9) / 1e9), [0, 0, 0]);
    assert.deepEqual(i.max.map((x) => Math.round(x * 1e9) / 1e9), [40, 30, 5]);
    assert.equal(r.bericht.anteile.eben, 1);
    assert.equal(r.bericht.zahlen.eben, 6);
    assert.ok(r.bericht.toleranzMax <= 1e-6, `Toleranz ${r.bericht.toleranzMax}`);
  }
});

// ── 2. Platte mit Bohrung ───────────────────────────────────────────────────────────────────────────────────
let platte: { handle: Handle; info: Info } | null = null;
await test("2. Platte 40 × 30 × 5 − Bohrung Ø10 (tesselliert) → Zylinder r = 5 ± 0,01, Achse ∥ Z durch (20, 15), V = 6 000 − 125π", async () => {
  const p = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]);
  const netz = await netzAusKern(p);
  assert.ok(netz.indizes.length / 3 > 100, "Bohrung als Vieleck");
  const r = await netzZuKoerper(kern, netz);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.deepEqual(typen(i), { eben: 6, zylinder: 1 });
  const z = i.flaechen.find((f) => f.typ === "zylinder")!.achse!;
  assert.ok(Math.abs(z.radius - 5) <= 0.01, `Radius ${z.radius}`);
  assert.ok(Math.abs(Math.abs(z.richtung[2]) - 1) < 1e-9, `Achse ${z.richtung}`);
  // Achspunkt (beliebig auf der Achse): x, y = 20, 15
  const t = (z.punkt[2] - 0) / z.richtung[2];
  assert.ok(Math.hypot(z.punkt[0] - t * z.richtung[0] - 20, z.punkt[1] - t * z.richtung[1] - 15) <= 0.01, `Achspunkt ${z.punkt}`);
  assert.equal(z.bohrung, true);
  nahe(i.volumen, 6000 - 125 * Math.PI, 1e-6, "Volumen");
  assert.ok(Math.abs(i.volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz, "Volumen in der Schranke");
  assert.ok(Math.abs(r.bericht.anteile.facettiert) < 1e-12);
  assert.equal(r.bericht.zahlen.bohrungen, 1);
  platte = { handle: r.handles[0], info: i };
});

await test("2b. Danach Push/Pull: Bohrung +1 → r 4 (V = 6 000 − 80π), Deckfläche +2 (V = (1 200 − 25π)·7), Fase 0,5 am Lochrand", async () => {
  const { handle, info } = platte!;
  const zyl = info.flaechen.find((f) => f.typ === "zylinder")!;
  const enger = await kern.anfrage("flaechenVersetzen", { koerper: handle, flaechen: [zyl.tag], abstand: 1 });
  const ie = await kern.anfrage("info", { handle: enger.koerper });
  assert.equal(ie.gueltig, true);
  nahe(ie.volumen, 6000 - 80 * Math.PI, 1e-6, "Bohrung kleiner");
  assert.ok(Math.abs(ie.flaechen.find((f) => f.typ === "zylinder")!.achse!.radius - 4) < 0.011);
  const oben = info.flaechen.find((f) => f.typ === "eben" && f.ebene!.normale[2] > 0.99)!;
  const hoch = await kern.anfrage("flaechenVersetzen", { koerper: handle, flaechen: [oben.tag], abstand: 2 });
  const ih = await kern.anfrage("info", { handle: hoch.koerper });
  assert.equal(ih.gueltig, true);
  nahe(ih.volumen, (1200 - 25 * Math.PI) * 7, 1e-6, "Deckfläche");
  assert.ok(Math.abs(ih.max[2] - 7) < 1e-6);
  const rand = info.kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 5) < 1e-6).map((k) => k.tag);
  assert.ok(rand.length >= 1, "Kreiskante oben");
  const fase = await kern.anfrage("fase", { koerper: handle, kanten: rand, breite: 0.5 });
  const iff = await kern.anfrage("info", { handle: fase.koerper });
  assert.equal(iff.gueltig, true);
  // Fase 0,5 × 45° um r 5: Ring-Volumen π·(r·b² + b³/3) ≈ 0,5·π·(1,25 + 0,0417)
  nahe(info.volumen - iff.volumen, Math.PI * (5 * 0.25 + 0.125 / 3), 2e-3, "Fase");
});

// ── 3. Bolzen, Langloch, Rundungen ──────────────────────────────────────────────────────────────────────────
await test("3. Bolzen Ø8 × 6 (V = 6 000 + 96π), Langloch 20 × 6 (2 Halbzylinder r 3), Platte mit Eckrundung r 4 → Teilzylinder", async () => {
  const b = await bool("vereinen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([10, 10, 5], 4, 6)]);
  const rb = await netzZuKoerper(kern, await netzAusKern(b));
  assert.deepEqual(typen(rb.infos[0]), { eben: 7, zylinder: 1 });
  nahe(rb.infos[0].volumen, 6000 + 96 * Math.PI, 1e-6, "Bolzen");
  const zb = rb.infos[0].flaechen.find((f) => f.typ === "zylinder")!.achse!;
  assert.ok(Math.abs(zb.radius - 4) <= 0.01 && zb.bohrung === false);
  // Langloch: Quader 14 × 6 + zwei Zylinder r 3 abgezogen
  const loch = await bool("vereinen", await quader([13, 12, -1], [14, 6, 7]), [await zylinder([13, 15, -1], 3, 7), await zylinder([27, 15, -1], 3, 7)]);
  const lp = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [loch]);
  const rl = await netzZuKoerper(kern, await netzAusKern(lp));
  const il = rl.infos[0];
  assert.equal(il.gueltig, true);
  assert.equal(typen(il).zylinder, 2, JSON.stringify(typen(il)));
  for (const f of il.flaechen.filter((x) => x.typ === "zylinder")) assert.ok(Math.abs(f.achse!.radius - 3) <= 0.01 && f.achse!.bohrung);
  nahe(il.volumen, 6000 - (14 * 6 + 9 * Math.PI) * 5, 1e-6, "Langloch");
  assert.equal(rl.bericht.anteile.facettiert, 0);
  // Platte mit vier gerundeten senkrechten Ecken r 4
  const roh = await quader([0, 0, 0], [40, 30, 5]);
  const ri = await kern.anfrage("info", { handle: roh });
  const senk = ri.kanten.filter((k) => k.typ === "linie" && Math.abs(Math.abs(k.b[2] - k.a[2]) - 5) < 1e-9).map((k) => k.tag);
  const rund = (await kern.anfrage("rundung", { koerper: roh, kanten: senk, radius: 4 })).koerper;
  const rr = await netzZuKoerper(kern, await netzAusKern(rund));
  assert.deepEqual(typen(rr.infos[0]), { eben: 6, zylinder: 4 });
  nahe(rr.infos[0].volumen, (1200 - 4 * (16 - 4 * Math.PI)) * 5, 1e-6, "Eckrundung"); // je Ecke r² − πr²/4
});

// ── 4. Kugel, Wulst ─────────────────────────────────────────────────────────────────────────────────────────
await test("4. Kugel (UV r 10, 48 × 24), Kern-Kugel und Torus (Freiform) → facettiert, gültig, Volumen = Netzvolumen (± Schranke)", async () => {
  const k = kugelNetz(10, 48, 24);
  const r = await netzZuKoerper(kern, k);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.equal(i.koerper, 1);
  assert.equal(typen(i).zylinder ?? 0, 0);
  assert.ok(r.bericht.anteile.facettiert > 0.95, `facettiert ${r.bericht.anteile.facettiert}`);
  assert.ok(Math.abs(i.volumen - netzVolumen(k)) <= r.bericht.volumenToleranz);
  nahe(i.volumen, netzVolumen(k), 1e-6, "exakt (Facetten unverändert)");
  // Kugel aus dem Kern (andere Zerlegung) und Torus R 10, r 3 (Kreis gedreht)
  const kreis = (await kern.anfrage("kurve", { def: { art: "kreis", mitte: [10, 0, 0], normale: [0, 1, 0], radius: 3 } })).kurve;
  const torus = (await kern.anfrage("drehen", { profil: kreis, achse: { punkt: [0, 0, 0], richtung: [0, 0, 1] } })).koerper;
  for (const h of [await prim({ art: "kugel", mitte: [0, 0, 0], radius: 8 }), torus]) {
    const kk = await netzAusKern(h, "vorschau");
    const r2 = await netzZuKoerper(kern, kk);
    assert.equal(r2.infos[0].gueltig, true);
    assert.equal(r2.infos[0].koerper, 1);
    assert.ok(Math.abs(r2.infos[0].volumen - netzVolumen(kk)) <= r2.bericht.volumenToleranz);
    assert.ok(r2.bericht.anteile.facettiert > 0.9, `facettiert ${r2.bericht.anteile.facettiert}`);
  }
});

// ── 5. Senkung, Hohlraum, zwei Teile ────────────────────────────────────────────────────────────────────────
await test("5. Kegelstumpf schräg angeschnitten → Kegel facettiert + Meldung; Würfel mit Hohlraum → 1 Solid; zwei Würfel → 2 Körper", async () => {
  // Kegelstumpf r 10 → 5, h 8, oben von einer um ~17° geneigten Ebene gekappt: der obere Rand ist eine Ellipse
  const stumpf = await prim({ art: "kegel", basis: [0, 0, 0], achse: [0, 0, 1], radius1: 10, radius2: 5, hoehe: 8 });
  const p = await bool("abziehen", stumpf, [await zylinder([0, 0, 6], 50, 20, [0.3, 0, 1])]);
  const netz = await netzAusKern(p);
  const an = netzAnalysieren(netz, {});
  assert.equal(an.zahlen.kegel, 0, "schräg angeschnittener Kegel bleibt facettiert");
  assert.ok(an.meldungen.some((m) => /1 Kegel bleibt facettiert: Rand nicht kreisförmig/.test(m)), an.meldungen.join("; "));
  const rs = await netzZuKoerper(kern, netz);
  assert.equal(rs.infos[0].gueltig, true);
  assert.equal(rs.bericht.rueckfall, undefined);
  assert.ok(Math.abs(rs.infos[0].volumen - netzVolumen(netz)) <= rs.bericht.volumenToleranz);
  // Hohlraum: Würfel 20 mit innerem Würfel 10 (Windung nach innen) → eine Schale außen, eine innen
  const aussen = quaderNetz([20, 20, 20], 1), innen = quaderNetz([10, 10, 10], 1);
  const pos = new Float32Array([...aussen.positionen, ...innen.positionen.map((x) => x + 5)]);
  const ix = new Uint32Array([...aussen.indizes, ...[...innen.indizes].map((x) => x + aussen.positionen.length / 3)]);
  for (let t = aussen.indizes.length; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  const hohl = await netzZuKoerper(kern, { positionen: pos, indizes: ix });
  assert.equal(hohl.handles.length, 1);
  assert.equal(hohl.infos[0].gueltig, true);
  nahe(hohl.infos[0].volumen, 8000 - 1000, 1e-12, "Hohlraum");
  // Zwei getrennte Würfel
  const b = quaderNetz([10, 10, 10], 1);
  const pos2 = new Float32Array([...b.positionen, ...b.positionen.map((x, i) => (i % 3 === 0 ? x + 30 : x))]);
  const ix2 = new Uint32Array([...b.indizes, ...[...b.indizes].map((x) => x + b.positionen.length / 3)]);
  const zwei = await netzZuKoerper(kern, { positionen: pos2, indizes: ix2 });
  assert.equal(zwei.handles.length, 2);
  for (const i of zwei.infos) nahe(i.volumen, 1000, 1e-12);
  assert.equal(koerperAusNetz({ id: "n1", name: "Zwei", art: "netz", netz: b, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true }, zwei.handles).map((o) => o.name).join(", "), "Zwei, Zwei 2");
});

// ── 6. Grenzen ──────────────────────────────────────────────────────────────────────────────────────────────
await test("6. Grenzen: offenes Netz → Reparatur-Hinweis; Dreiecks-Grenze nennt Startwert; Toleranz außerhalb → abgelehnt", async () => {
  const q = quaderNetz([10, 10, 10], 1);
  const offen = { positionen: q.positionen, indizes: q.indizes.slice(0, q.indizes.length - 3) };
  assert.throws(() => netzAnalysieren(offen), (e: Error & { art?: string; reparierbar?: boolean }) => e.art === "nicht-manifold" && e.reparierbar === true && /nicht geschlossen.*„Netz reparieren“/.test(e.message));
  const fein = quaderNetz([10, 10, 10], 30); // 10 800 Dreiecke
  assert.throws(() => netzAnalysieren(fein, { maxDreiecke: 5000 }), (e: Error & { art?: string }) => e.art === "zu-gross" && /10\.800 Dreiecke.*höchstens 5\.000.*Startwert 50\.000/.test(e.message));
  assert.equal(UMWANDELN_START.maxDreiecke, 50_000);
  assert.ok(DREIECKE_MAX >= 200_000);
  assert.throws(() => netzAnalysieren(q, { toleranz: 2 }), /Toleranz 2 mm geht nicht/);
  // Nach innen gewendet (alle Dreiecke umgedreht)
  const ix = new Uint32Array(q.indizes);
  for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  assert.throws(() => umwandelnRechnen({ positionen: q.positionen, indizes: ix }), /nach innen gewendet.*„Netz reparieren“/);
  // nur Ebenen: die Bohrung bleibt facettiert, gültig, Volumen = Netz (± Schranke)
  const p = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]);
  const netz = await netzAusKern(p);
  const r = await netzZuKoerper(kern, netz, { nurEben: true });
  assert.equal(r.infos[0].gueltig, true);
  assert.equal(typen(r.infos[0]).zylinder ?? 0, 0);
  assert.ok(r.bericht.anteile.facettiert > 0);
  assert.ok(Math.abs(r.infos[0].volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test("6b. Meldungen der Umwandlung: die Werkstatt sagt „Netz“ wie bisher, „Geführt“ „STL-Teil“ – ohne Netz, Netzkörper, Kern und BRepCheck", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const q = quaderNetz([10, 10, 10], 1);
  const ix = new Uint32Array(q.indizes);
  for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  const meldungen = () => {
    const aus: string[] = [];
    const fange = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        aus.push(e instanceof Error ? e.message : String(e));
      }
    };
    fange(() => netzAnalysieren({ positionen: q.positionen, indizes: q.indizes.slice(0, q.indizes.length - 3) })); // offen
    fange(() => netzAnalysieren({ positionen: q.positionen, indizes: new Uint32Array(0) })); // leer
    fange(() => netzAnalysieren(quaderNetz([10, 10, 10], 30), { maxDreiecke: 5000 })); // zu viele Dreiecke
    fange(() => umwandelnRechnen({ positionen: q.positionen, indizes: ix })); // nach innen gewendet
    return aus;
  };
  try {
    anordnungSetzen("werkstatt");
    const w = meldungen();
    assert.equal(w.length, 4, w.join(" | "));
    assert.match(w[0], /^Das Netz ist nicht geschlossen \(.*\) – erst „Netz reparieren“, dann umwandeln$/);
    assert.equal(w[1], "Das Netz hat keine Dreiecke");
    assert.match(w[2], /^Das Netz hat 10\.800 Dreiecke – die Umwandlung nimmt höchstens 5\.000/);
    assert.equal(w[3], "Das Netz ist nach innen gewendet (negatives Volumen) – erst „Netz reparieren“");
    anordnungSetzen("gefuehrt");
    const g = meldungen();
    assert.equal(g.length, 4, g.join(" | "));
    for (const t of g) assert.ok(!/Netz|Kern|BRepCheck|Volumenkörper/.test(t) && /STL-Teil/.test(t), `Fachwort in „${t}“`);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

// ── 9. Regressionen ─────────────────────────────────────────────────────────────────────────────────────────
const zusammen = (...ns: NetzDaten[]): NetzDaten => {
  const pos: number[] = [], ix: number[] = [];
  for (const n of ns) {
    const o = pos.length / 3;
    pos.push(...n.positionen);
    for (const i of n.indizes) ix.push(i + o);
  }
  return { positionen: new Float32Array(pos), indizes: new Uint32Array(ix) };
};
// jedes Dreieck in genau einer Region (kein Stück in zwei Zylindern)
const einmal = (an: ReturnType<typeof netzAnalysieren>) => {
  const alle = an.regionen.flatMap((r) => r.dreiecke);
  assert.equal(alle.length, an.zahlen.dreiecke, "Dreiecke doppelt oder fehlend");
  assert.equal(new Set(alle).size, an.zahlen.dreiecke);
};
await test("9a. Hohlraum in verschachtelten Körpern: Rahmen 20 × 20 × 2 (Loch 18²) um Würfel 8³ mit Hohlraum 1³ → 2 Körper, V 152 und 511", async () => {
  const rahmen = await netzAusKern(await bool("abziehen", await quader([-10, -10, 0], [20, 20, 2]), [await quader([-9, -9, -1], [18, 18, 4])]));
  const wuerfel = await netzAusKern(await bool("abziehen", await quader([-4, -4, -3], [8, 8, 8]), [await quader([-0.5, -0.5, 0.5], [1, 1, 1])]));
  const r = await netzZuKoerper(kern, zusammen(rahmen, wuerfel));
  assert.equal(r.handles.length, 2);
  assert.ok(r.infos.every((i) => i.gueltig));
  assert.deepEqual(r.infos.map((i) => Math.round(i.volumen * 1e6) / 1e6).sort((a, b) => a - b), [152, 511]);
  assert.equal(r.bericht.rueckfall, undefined);
});

await test("9b. Teilzylinder mit kleiner Lücke: 330°-Segment r 5 h 5 (5°-Facetten), Welle Ø10 mit 0,25-mm-Abflachung → Zylinder erkannt", async () => {
  const aus: number[] = [];
  const w = (i: number) => (i * 5 * Math.PI) / 180;
  const P = (i: number, z: number) => [5 * Math.cos(w(i)), 5 * Math.sin(w(i)), z];
  for (let i = 0; i < 66; i++) {
    const [a0, a1, b0, b1] = [P(i, 0), P(i + 1, 0), P(i, 5), P(i + 1, 5)];
    aus.push(...a0, ...a1, ...b1, ...a0, ...b1, ...b0, 0, 0, 5, ...b0, ...b1, 0, 0, 0, ...a1, ...a0);
  }
  aus.push(0, 0, 0, ...P(0, 0), ...P(0, 5), 0, 0, 0, ...P(0, 5), 0, 0, 5, 0, 0, 0, ...P(66, 5), ...P(66, 0), 0, 0, 0, 0, 0, 5, ...P(66, 5));
  const seg = aufbereiten(new Float32Array(aus)).netz;
  const an = netzAnalysieren(seg);
  einmal(an);
  assert.deepEqual([an.zahlen.zylinder, an.zahlen.facettiert], [1, 0], an.meldungen.join("; "));
  const rs = await netzZuKoerper(kern, seg);
  assert.equal(rs.infos[0].gueltig, true);
  assert.deepEqual(typen(rs.infos[0]), { eben: 4, zylinder: 1 });
  nahe(rs.infos[0].volumen, (330 / 360) * Math.PI * 25 * 5, 1e-6, "330°-Segment");
  const welle = await bool("abziehen", await zylinder([0, 0, 0], 5, 10), [await quader([4.75, -6, -1], [5, 12, 12])]);
  const soll = (await kern.anfrage("info", { handle: welle })).volumen;
  const rw = await netzZuKoerper(kern, await netzAusKern(welle));
  assert.deepEqual(typen(rw.infos[0]), { eben: 3, zylinder: 1 });
  nahe(rw.infos[0].volumen, soll, 1e-6, "Welle");
  assert.equal(rw.bericht.anteile.facettiert, 0);
});

// Stabilitäts-Durchgang 1.1: war die Lücke eines Teilzylinders schmaler als eine Facette (Rippe, Schlitz), nahm die
// Naht-Suche irgendeine Facette als „Lücke“ – der Schnitt u = ±π lief durch die Fläche, der Kern lehnte den Körper
// ab und ALLE Rundungen fielen auf „nur eben“ zurück. Grundfläche: Sektor (π − d)·R² plus Rippe L²·sin(2d)/2.
await test("9h. Teilzylinder mit Lücke schmaler als eine Facette: Zylinder r 5 h 10 mit radialer Rippe (Lücke 10°), 24 Facetten je 14,6° und 35 je 10° → 1 Zylinder + 5 Ebenen, kein Rückfall", async () => {
  const rippe = (R: number, H: number, N: number, dGrad: number, L: number) => {
    const d = (dGrad * Math.PI) / 180, aus: number[] = [];
    const P = (r: number, w: number, z: number) => [r * Math.cos(w), r * Math.sin(w), z];
    const wi = (i: number) => d + (i * (2 * Math.PI - 2 * d)) / N;
    const tri = (a: number[], b: number[], c: number[]) => aus.push(...a, ...b, ...c);
    const quad = (a: number[], b: number[], c: number[], e: number[]) => (tri(a, b, c), tri(a, c, e));
    for (const [z, hoch] of [[0, false], [H, true]] as const) {
      const c = [0, 0, z];
      const t = (a: number[], b: number[], c2: number[]) => (hoch ? tri(a, b, c2) : tri(a, c2, b));
      for (let i = 0; i < N; i++) t(c, P(R, wi(i), z), P(R, wi(i + 1), z));
      const rm = P(R, wi(N), z), rp = P(R, wi(0), z), lm = P(L, -d, z), lp = P(L, d, z);
      t(rm, lm, lp);
      t(rm, lp, rp);
      t(c, rm, rp);
    }
    for (let i = 0; i < N; i++) quad(P(R, wi(i), 0), P(R, wi(i + 1), 0), P(R, wi(i + 1), H), P(R, wi(i), H));
    quad(P(R, wi(N), 0), P(L, -d, 0), P(L, -d, H), P(R, wi(N), H));
    quad(P(L, -d, 0), P(L, d, 0), P(L, d, H), P(L, -d, H));
    quad(P(L, d, 0), P(R, wi(0), 0), P(R, wi(0), H), P(L, d, H));
    return { netz: aufbereiten(new Float32Array(aus)).netz, V: ((Math.PI - d) * R * R + (L * L * Math.sin(2 * d)) / 2) * H };
  };
  for (const [N, toleranz] of [[24, 0.05], [35, 0.02], [72, 0.01]] as const) {
    const r = rippe(5, 10, N, 5, 8);
    const k = await netzZuKoerper(kern, r.netz, { toleranz });
    assert.equal(k.bericht.nurEben, false, `${N} Facetten: Rückfall – ${k.bericht.meldungen.join("; ")}`);
    assert.equal(k.infos[0].gueltig, true);
    assert.deepEqual(typen(k.infos[0]), { eben: 5, zylinder: 1 }, `${N} Facetten`);
    nahe(k.infos[0].volumen, r.V, 1e-6, `${N} Facetten`);
  }
});

// Stabilitäts-Durchgang 1.1: die Grenzen lagen genau auf üblichen Werten. 12 Segmente haben rechnerisch 30° Knick –
// aus Float32-Punkten mal knapp darüber, mal darunter (kein oder vier Teilzylinder); 0,5° Entformungsschräge lag genau
// auf der Kegel-Untergrenze. Jetzt 30,5° bzw. 0,45°.
// Analytische Netze um die Z-Achse (Punkte auf den Kreisen), um `d` verschoben
const ringPunkte = (r: number, z: number, N: number, ph: number, d: Vec3) => Array.from({ length: N }, (_, i) => [d[0] + r * Math.cos(ph + (2 * Math.PI * i) / N), d[1] + r * Math.sin(ph + (2 * Math.PI * i) / N), d[2] + z]);
// Drehkörper aus zwei Ringen (unten r0, oben r1), Deckel als Fächer
function stumpf(r0: number, r1: number, h: number, N: number, ph = 0, d: Vec3 = [0, 0, 0]): NetzDaten {
  const aus: number[] = [], u = ringPunkte(r0, 0, N, ph, d), o = ringPunkte(r1, h, N, ph, d);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    aus.push(...u[i], ...u[j], ...o[j], ...u[i], ...o[j], ...o[i], ...d, ...u[j], ...u[i], d[0], d[1], d[2] + h, ...o[i], ...o[j]);
  }
  return aufbereiten(new Float32Array(aus)).netz;
}
// Rohr: außen und innen gleich viele Segmente, Stirnflächen als Streifen
function rohr(ra: number, ri: number, h: number, N: number, ph = 0, d: Vec3 = [0, 0, 0]): NetzDaten {
  const aus: number[] = [], a0 = ringPunkte(ra, 0, N, ph, d), a1 = ringPunkte(ra, h, N, ph, d), i0 = ringPunkte(ri, 0, N, ph, d), i1 = ringPunkte(ri, h, N, ph, d);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    aus.push(...a0[i], ...a0[j], ...a1[j], ...a0[i], ...a1[j], ...a1[i], ...i0[j], ...i0[i], ...i1[i], ...i0[j], ...i1[i], ...i1[j]);
    aus.push(...i1[i], ...a1[i], ...a1[j], ...i1[i], ...a1[j], ...i1[j], ...i0[i], ...a0[j], ...a0[i], ...i0[i], ...i0[j], ...a0[j]);
  }
  return aufbereiten(new Float32Array(aus)).netz;
}
await test("9i. Grenzwerte: Bolzen und Rohr mit genau 12 Segmenten → je ein ganzer Zylinder (11 Segmente bleiben Vieleck), Schräge 0,5° → Kegel", async () => {
  // nur Analyse: drei Radien und Phasen (die Rundung der Punkte entscheidet, auf welcher Seite von 30° der Knick liegt)
  for (const [r, toleranz] of [[1.4, 0.01], [5, 0.05], [2, 0.02]] as const)
    for (const ph of [0, 0.1, 0.37]) {
      assert.deepEqual([netzAnalysieren(stumpf(r, r, 8, 12, ph), { toleranz }).zahlen.zylinder, netzAnalysieren(stumpf(r, r, 8, 11, ph), { toleranz }).zahlen.zylinder], [1, 0], `Bolzen r ${r}, Phase ${ph}`);
      const z = netzAnalysieren(rohr(3 * r, r, 8, 12, ph), { toleranz: 5 * toleranz }).zahlen;
      assert.deepEqual([z.zylinder, z.bohrungen, z.facettiert], [2, 1, 0], `Rohr r ${r}, Phase ${ph}`);
    }
  const b = await netzZuKoerper(kern, stumpf(1.4, 1.4, 8, 12, 0.1), { toleranz: 0.01 });
  assert.deepEqual(typen(b.infos[0]), { eben: 2, zylinder: 1 });
  nahe(b.infos[0].volumen, Math.PI * 1.4 ** 2 * 8, 1e-6, "Bolzen");
  const ro = await netzZuKoerper(kern, rohr(4.2, 1.4, 8, 12, 0.1), { toleranz: 0.05 });
  assert.deepEqual(typen(ro.infos[0]), { eben: 2, zylinder: 2 });
  nahe(ro.infos[0].volumen, Math.PI * (4.2 ** 2 - 1.4 ** 2) * 8, 1e-6, "Rohr");
  // Entformungsschräge 0,5°: r 5 → 5 − 10·tan 0,5°, V = πh(r0² + r0·r1 + r1²)/3
  const r1 = 5 - 10 * Math.tan((0.5 * Math.PI) / 180);
  const k = await netzZuKoerper(kern, stumpf(5, r1, 10, 64));
  assert.deepEqual(typen(k.infos[0]), { eben: 2, kegel: 1 });
  nahe(k.infos[0].volumen, (Math.PI * 10 * (25 + 5 * r1 + r1 * r1)) / 3, 1e-6, "Schräge 0,5°");
  nahe(Math.abs(k.infos[0].flaechen.find((f) => f.typ === "kegel")!.achse!.halbwinkel!), 0.5, 1e-4, "Halbwinkel in Grad");
});

// Stabilitäts-Durchgang 1.1: ab etwa 30 m vom Datei-Ursprung endete die Umwandlung mit „eine Fläche fällt zu einer
// Linie zusammen“ (Float32-Raster dort ≈ 0,004 mm, Facetten unter 0,36 mm gelten als hauchdünn und hingen sich ohne
// Prüfung an die Deckflächen). 1.1.1: Facetten, die höher sind als die Toleranz, bleiben eigene Stücke – die Bohrung
// (Facetten 0,29 mm) ist auch bei 30 m und 100 m wieder ein Zylinder. Nur Facetten schmaler als die Toleranz gehen
// weit draußen noch in den Nachbarn auf; die Meldung sagt dann, woran es liegt.
// Rohr Ø30/Ø6 × 5, 64 Segmente: V = π(15² − 3²)·5; Punkte bei 10 m auf ≈ 0,001 mm gerastert, bei 30 m auf ≈ 0,002,
// bei 100 m auf ≈ 0,008 – daher die wachsende Schranke fürs Volumen (Radien auf ± 0,0003 mm, gemessen 1e-5 und 7e-6).
await test("9j. Netz weit vom Datei-Ursprung: bei 10 m, 30 m und 100 m zwei Zylinder r 3 und r 15 mit V = 1 080π, auch gedreht; Facetten unter der Toleranz → Meldung mit Abstand", async () => {
  const soll = Math.PI * (15 ** 2 - 3 ** 2) * 5;
  for (const [d, rel, rTol] of [[10_000, 1e-5, 2e-4], [30_000, 3e-5, 5e-4], [100_000, 5e-5, 1e-3]] as const) {
    const netz = rohr(15, 3, 5, 64, 0, [d, d / 2, 0]);
    const an = netzAnalysieren(netz);
    einmal(an);
    assert.deepEqual([an.zahlen.eben, an.zahlen.zylinder, an.zahlen.bohrungen, an.zahlen.facettiert], [2, 2, 1, 0], `${d / 1000} m: Analyse`);
    const k = await netzZuKoerper(kern, netz);
    assert.equal(k.bericht.rueckfall, undefined, `${d / 1000} m: kein Rückfall`);
    assert.deepEqual(typen(k.infos[0]), { eben: 2, zylinder: 2 }, `${d / 1000} m`);
    nahe(k.infos[0].volumen, soll, rel, `${d / 1000} m`);
    const radien = k.infos[0].flaechen.filter((f) => f.typ === "zylinder").map((f) => f.achse!.radius).sort((a, b) => a - b);
    assert.ok(Math.abs(radien[0] - 3) <= rTol && Math.abs(radien[1] - 15) <= rTol, `${d / 1000} m: Radien ${radien}`);
  }
  // schräg im Raum (30° um X, 17° um Z) bei 30 m: alle Koordinaten gerastert, die Facetten sind nicht mehr exakt eben
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), cz = Math.cos((17 * Math.PI) / 180), sz = Math.sin((17 * Math.PI) / 180);
  const gerade = rohr(15, 3, 5, 64), pos = new Float32Array(gerade.positionen.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = gerade.positionen[i], y = c * gerade.positionen[i + 1] - s * gerade.positionen[i + 2], z = s * gerade.positionen[i + 1] + c * gerade.positionen[i + 2];
    [pos[i], pos[i + 1], pos[i + 2]] = [cz * x - sz * y + 30_000, sz * x + cz * y + 15_000, z + 10_000];
  }
  const schraeg = await netzZuKoerper(kern, aufbereiten(pos, gerade.indizes).netz);
  assert.equal(schraeg.bericht.rueckfall, undefined);
  assert.deepEqual(typen(schraeg.infos[0]), { eben: 2, zylinder: 2 }, "30 m, gedreht");
  nahe(schraeg.infos[0].volumen, soll, 3e-5, "30 m, gedreht");
  // Toleranz 0,3 über der Facettenbreite 0,29: am Ursprung zwei Zylinder, bei 30 m die Meldung (bekannte Grenze)
  assert.deepEqual(typen((await netzZuKoerper(kern, gerade, { toleranz: 0.3 })).infos[0]), { eben: 2, zylinder: 2 });
  await assert.rejects(
    netzZuKoerper(kern, rohr(15, 3, 5, 64, 0, [30_000, 15_000, 0]), { toleranz: 0.3 }),
    /liegt etwa 30 m vom Ursprung seiner Datei – .* zu grob gerastert für Facetten, die schmaler sind als die Toleranz \(0,3 mm\)\. Kleinere Toleranz versuchen/,
  );
});

// 1.2: um 100 m liegt das Float32-Raster (≈ 0,008 mm) in der Größe der Toleranz 0,01 – eine fein vernetzte, schräg
// liegende Platte zerfiel in 7 Ebenen und 45 facettierte Dreiecke. Die Ebenen-Prüfung rechnet das Raster jetzt ein
// (Toleranz + 2 × Rauschen). Platte 400 × 300 × 5, je Seite 40 × 40 Quadrate, 30° um X und 17° um Z gedreht.
await test("9k. Große Platte bei 100 m, schräg und fein vernetzt (19 200 Dreiecke) → genau 6 Ebenen, V = 600 000", async () => {
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), cz = Math.cos((17 * Math.PI) / 180), sz = Math.sin((17 * Math.PI) / 180);
  const gerade = quaderNetz([400, 300, 5], 40);
  for (const d of [[0, 0, 0], [100_000, 50_000, 30_000]] as const) {
    const pos = new Float32Array(gerade.positionen.length);
    for (let i = 0; i < pos.length; i += 3) {
      const x = gerade.positionen[i], y = c * gerade.positionen[i + 1] - s * gerade.positionen[i + 2], z = s * gerade.positionen[i + 1] + c * gerade.positionen[i + 2];
      [pos[i], pos[i + 1], pos[i + 2]] = [cz * x - sz * y + d[0], sz * x + cz * y + d[1], z + d[2]];
    }
    const netz = aufbereiten(pos, gerade.indizes).netz, wo = `${d[0] / 1000} m`;
    const an = netzAnalysieren(netz);
    assert.deepEqual([an.zahlen.eben, an.zahlen.zylinder, an.zahlen.facettiert], [6, 0, 0], `${wo}: Analyse`);
    const k = await netzZuKoerper(kern, netz);
    assert.equal(k.bericht.rueckfall, undefined, `${wo}: kein Rückfall`);
    assert.deepEqual(typen(k.infos[0]), { eben: 6 }, wo);
    nahe(k.infos[0].volumen, 600_000, d[0] ? 5e-5 : 1e-6, wo);
  }
});

await test("9c. Kappe 0,8° geneigt (r 50, feines Netz) neben Platte mit Bohrung → nur dieser Zylinder facettiert, Bohrung bleibt, kein Rückfall", async () => {
  const aus: number[] = [], N = 600, tg = Math.tan(0.8 * (Math.PI / 180));
  const P = (i: number, oben: boolean) => {
    const w = (2 * Math.PI * (i % N)) / N, x = 50 * Math.cos(w);
    return [x, 50 * Math.sin(w), oben ? 20 + x * tg : 0];
  };
  for (let i = 0; i < N; i++) {
    const [a0, a1, b0, b1] = [P(i, false), P(i + 1, false), P(i, true), P(i + 1, true)];
    aus.push(...a0, ...a1, ...b1, ...a0, ...b1, ...b0, 0, 0, 20, ...b0, ...b1, 0, 0, 0, ...a1, ...a0);
  }
  const platte = await netzAusKern(await bool("abziehen", await quader([200, 0, 0], [40, 30, 5]), [await zylinder([220, 15, -1], 5, 7)]));
  const r = await netzZuKoerper(kern, zusammen(aufbereiten(new Float32Array(aus)).netz, platte));
  assert.equal(r.bericht.rueckfall, undefined);
  assert.ok(r.infos.every((i) => i.gueltig));
  assert.equal(r.bericht.zahlen.zylinder, 1);
  assert.equal(r.bericht.zahlen.bohrungen, 1);
  assert.ok(r.bericht.meldungen.some((m) => /Rand nicht kreisförmig/.test(m)), r.bericht.meldungen.join("; "));
});

await test("9d. Schräge Achse: Platte mit Bohrung 30° um X gedreht und um 1 000 mm verschoben → Zylinder r 5, Achse gedreht, V = 6 000 − 125π", async () => {
  const netz = await netzAusKern(await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]));
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const pos = new Float32Array(netz.positionen.length);
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [netz.positionen[i], netz.positionen[i + 1], netz.positionen[i + 2]];
    [pos[i], pos[i + 1], pos[i + 2]] = [x + 1000, c * y - s * z + 1000, s * y + c * z + 1000];
  }
  const gedreht = { positionen: pos, indizes: netz.indizes };
  einmal(netzAnalysieren(gedreht));
  const r = await netzZuKoerper(kern, gedreht);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.deepEqual(typen(i), { eben: 6, zylinder: 1 });
  const z = i.flaechen.find((f) => f.typ === "zylinder")!.achse!;
  assert.ok(Math.abs(z.radius - 5) <= 0.01, `Radius ${z.radius}`);
  assert.ok(Math.abs(Math.abs(z.richtung[1] * -s + z.richtung[2] * c) - 1) < 1e-6, `Achse ${z.richtung}`);
  assert.equal(z.bohrung, true);
  nahe(i.volumen, 6000 - 125 * Math.PI, 1e-5, "Volumen");
  assert.ok(r.bericht.toleranzMax <= 0.01, `Toleranz ${r.bericht.toleranzMax}`);
});

await test("9e. Erzwungener Rückfall: Programmfehler im Zylinder-Aufbau und vom Kern abgelehnter Körper → „nur eben“ mit Grund; maxDreiecke NaN abgelehnt", async () => {
  const netz = await netzAusKern(await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]));
  const r = umwandelnRechnen(netz, {}, (an, o) => {
    if (!an.nurEben) throw new TypeError("kaputt");
    return brepBauen(an, o);
  });
  assert.equal(r.bericht.nurEben, true);
  assert.match(r.bericht.rueckfall ?? "", /unerwarteter Fehler.*kaputt/);
  const fertig = umwandelnRechnen(netz);
  const rk = await netzZuKoerper(kern, netz, { fertig: { ...fertig, brep: "kein BREP" } });
  assert.equal(rk.infos[0].gueltig, true);
  assert.equal(typen(rk.infos[0]).zylinder ?? 0, 0);
  assert.ok(rk.bericht.nurEben && rk.bericht.rueckfall, JSON.stringify(rk.bericht.rueckfall));
  assert.ok(Math.abs(rk.infos[0].volumen - netzVolumen(netz)) <= rk.bericht.volumenToleranz);
  assert.throws(() => netzAnalysieren(netz, { maxDreiecke: NaN }), /Grenze Dreiecke NaN geht nicht/);
});

await test("9f. Laufzeit: UV-Kugel mit 49 612 Dreiecken (Freiform, schlimmster Fall der Zylindersuche) – nur gemessen", async () => {
  const k = kugelNetz(10, 158, 158);
  const t0 = performance.now();
  const an = netzAnalysieren(k, {});
  const t1 = performance.now();
  einmal(an);
  // ganze Umwandlung mit Kern (BRepCheck über ~50 000 Flächen: WASM etwa 2 min) nur auf Wunsch
  if (!process.env.FORMWERK_NETZKOERPER_LAST) {
    console.log(`   ${an.zahlen.dreiecke} Dreiecke: Analyse ${(t1 - t0).toFixed(0)} ms (ganze Umwandlung mit FORMWERK_NETZKOERPER_LAST=1)`);
    return;
  }
  const r = await netzZuKoerper(kern, k);
  const t2 = performance.now();
  assert.equal(r.infos[0].gueltig, true);
  assert.ok(Math.abs(r.infos[0].volumen - netzVolumen(k)) <= r.bericht.volumenToleranz);
  console.log(`   ${an.zahlen.dreiecke} Dreiecke: Analyse ${(t1 - t0).toFixed(0)} ms, ganze Umwandlung (Analyse + BREP + Kern) ${(t2 - t1).toFixed(0)} ms`);
});

await test("9g. Laufzeit der Kegelsuche auf glatter Freiform: Ellipsoid 20 × 12 × 8 mit 24 864 Dreiecken – Schritt „Kegel suchen“ unter 2 s (vorher 14 s)", async () => {
  // Auf anisotrop gekrümmten Freiformen liegen die Normalen lange fast auf einem Kleinkreis – jede Saat
  // wuchs eine große Menge und glich sie bis zu zwölfmal aus, gescheitert zählte nur die Saat selbst als versucht
  const netz = ellipsoidNetz([20, 12, 8], 112, 112);
  if (loadavg()[0] > LAST_GRENZE) return void console.log(`   übersprungen (Load ${loadavg()[0].toFixed(1)} > ${LAST_GRENZE})`);
  const zeiten = new Map<string, number>();
  let t = performance.now(), schritt = "";
  const an = netzAnalysieren(netz, {
    fortschritt: (_a, text) => {
      const jetzt = performance.now();
      zeiten.set(schritt, (zeiten.get(schritt) ?? 0) + jetzt - t);
      (t = jetzt), (schritt = text);
    },
  });
  einmal(an);
  assert.deepEqual([an.zahlen.zylinder, an.zahlen.kegel, an.zahlen.torus], [0, 0, 0], "Freiform bleibt facettiert");
  const kegel = zeiten.get("Kegel suchen") ?? NaN, grenze = 2000 * lastFaktor();
  console.log(`   ${an.zahlen.dreiecke} Dreiecke: Kegel suchen ${kegel.toFixed(0)} ms (Grenze ${grenze.toFixed(0)} ms), Zylinder suchen ${(zeiten.get("Zylinder suchen") ?? NaN).toFixed(0)} ms`);
  assert.ok(kegel <= grenze, `Kegelsuche ${kegel.toFixed(0)} ms > ${grenze.toFixed(0)} ms`);
});

// ── 10. Kegel (1.1) ─────────────────────────────────────────────────────────────────────────────────────────
const kegelPrim = (basis: Vec3, r1: number, r2: number, h: number) => prim({ art: "kegel", basis, achse: [0, 0, 1], radius1: r1, radius2: r2, hoehe: h });
const kegelHalbwinkel = (i: Info) => i.flaechen.filter((f) => f.typ === "kegel").map((f) => Math.abs(f.achse?.halbwinkel ?? NaN));
async function senkPlatte(): Promise<Handle> {
  // Bohrung Ø6 durch, Kegelsenkung Ø6 → Ø12 von z = 2 bis 5 (90°), darüber ein Zylinder Ø12 als Auslauf
  const senk = await bool("vereinen", await zylinder([20, 15, -1], 3, 7), [await kegelPrim([20, 15, 2], 3, 6, 3), await zylinder([20, 15, 5], 6, 1)]);
  return bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [senk]);
}
const naheV = (a: readonly number[], b: readonly number[], tol: number, was: string) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tol, `${was} ${a} ≠ ${b}`);
await test("10a. Senkbohrung 90° (Bohrung Ø6, Senkung Ø12) → Kegel + Zylinder bleiben, V = 6 000 − 81π, Spitze (20, 15, −1), 45°", async () => {
  const netz = await netzAusKern(await senkPlatte());
  const r = await netzZuKoerper(kern, netz);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.equal(r.bericht.rueckfall, undefined);
  assert.deepEqual(typen(i), { eben: 6, zylinder: 1, kegel: 1 });
  // Bohrung π·3²·2 = 18π, Stumpf π·3/3·(3² + 3·6 + 6²) = 63π
  nahe(i.volumen, 6000 - 81 * Math.PI, 1e-6, "Volumen");
  assert.deepEqual([r.bericht.zahlen.zylinder, r.bericht.zahlen.bohrungen, r.bericht.zahlen.kegel, r.bericht.zahlen.senkungen], [1, 1, 1, 1]);
  assert.equal(r.bericht.anteile.facettiert, 0);
  const k = r.bericht.kegel[0];
  assert.ok(Math.abs(k.winkel - 45) < 0.01, `Winkel ${k.winkel}`);
  naheV(k.spitze, [20, 15, -1], 0.01, "Spitze");
  naheV(k.achse, [0, 0, 1], 1e-4, "Achse");
  assert.ok(Math.abs(k.rMin - 3) < 0.01 && Math.abs(k.rMax - 6) < 0.01 && k.bohrung, JSON.stringify(k));
  assert.deepEqual(kegelHalbwinkel(i).map((w) => Math.round(w * 1000) / 1000), [45]);
  // Zylinder und Kegel haben dieselbe Achse (angeglichen), der Zylinder r 3
  const z = r.bericht.zylinder[0];
  assert.ok(Math.abs(z.radius - 3) < 0.01 && z.bohrung);
  assert.ok(Math.hypot(...([0, 1, 2] as const).map((j) => z.achse[j] * (z.achse[2] < 0 ? -1 : 1) - k.achse[j])) < 1e-12, "gleiche Achse");
  assert.equal(flaechenText(r.bericht), "6 eben, 1 Zylinder (1 Bohrung), 1 Kegel (1 Senkung), 0 facettiert");
  assert.match(anteilText(r.bericht), /^\d+ % eben · \d+ % zylindrisch · \d+ % kegelig · 0 % facettiert$/);
  assert.ok(Math.abs(i.volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz, "Volumen in der Schranke");
});

await test("10b. Fase 45° × 1 am Lochrand Ø10 (V = 6 000 − 125π − 16π/3) und am Bolzen Ø8 × 6 (V = 6 000 + 96π − 11π/3)", async () => {
  // Fase am Loch: Stumpf r 5 → 6 über 1 mm minus Zylinder r 5: π/3·(25 + 30 + 36) − 25π = 16π/3
  const loch = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]);
  const kl = (await kern.anfrage("info", { handle: loch })).kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 5) < 1e-6).map((k) => k.tag);
  const rl = await netzZuKoerper(kern, await netzAusKern((await kern.anfrage("fase", { koerper: loch, kanten: kl, breite: 1 })).koerper));
  assert.equal(rl.infos[0].gueltig, true);
  assert.deepEqual(typen(rl.infos[0]), { eben: 6, zylinder: 1, kegel: 1 });
  nahe(rl.infos[0].volumen, 6000 - 125 * Math.PI - (16 * Math.PI) / 3, 1e-6, "Fase Loch");
  assert.ok(rl.bericht.kegel[0].bohrung && Math.abs(rl.bericht.kegel[0].winkel - 45) < 0.01);
  // Fase am Bolzen: Zylinder r 4 über 1 mm minus Stumpf r 4 → 3: 16π − π/3·(16 + 12 + 9) = 11π/3
  const bolzen = await bool("vereinen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([10, 10, 5], 4, 6)]);
  const kb = (await kern.anfrage("info", { handle: bolzen })).kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 11) < 1e-6).map((k) => k.tag);
  const rb = await netzZuKoerper(kern, await netzAusKern((await kern.anfrage("fase", { koerper: bolzen, kanten: kb, breite: 1 })).koerper));
  assert.equal(rb.infos[0].gueltig, true);
  assert.equal(rb.bericht.rueckfall, undefined);
  assert.deepEqual(typen(rb.infos[0]), { eben: 7, zylinder: 1, kegel: 1 });
  nahe(rb.infos[0].volumen, 6000 + 96 * Math.PI - (11 * Math.PI) / 3, 1e-6, "Fase Bolzen");
  const k = rb.bericht.kegel[0];
  assert.ok(!k.bohrung && Math.abs(k.winkel - 45) < 0.01);
  naheV(k.spitze, [10, 10, 14], 0.01, "Spitze über dem Bolzen"); // r 4 bei z 10, r 3 bei z 11 → r 0 bei z 14
  naheV(k.achse, [0, 0, -1], 1e-4, "Achse zum wachsenden Radius");
});

await test("10c. Kegelstumpf r 10 → 5, h 8 → 1 Kegel + 2 Ebenen, V = 1 400π/3, atan(5/8), Spitze z = 16; Spitzkegel bleibt facettiert", async () => {
  const netz = await netzAusKern(await kegelPrim([0, 0, 0], 10, 5, 8));
  const r = await netzZuKoerper(kern, netz);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.deepEqual(typen(i), { eben: 2, kegel: 1 });
  nahe(i.volumen, (1400 * Math.PI) / 3, 1e-6, "Kegelstumpf");
  const k = r.bericht.kegel[0];
  assert.ok(Math.abs(k.winkel - (Math.atan(5 / 8) * 180) / Math.PI) < 0.01, `Winkel ${k.winkel}`);
  naheV(k.spitze, [0, 0, 16], 0.01, "Spitze");
  assert.ok(Math.abs(k.rMin - 5) < 0.01 && Math.abs(k.rMax - 10) < 0.01 && !k.bohrung);
  // Spitzkegel (r 5 → 0): die Spitze läge in der Fläche – facettiert, gültig, Volumen = Netz
  const spitz = await netzAusKern(await kegelPrim([0, 0, 0], 5, 0, 8));
  const rs = await netzZuKoerper(kern, spitz);
  assert.equal(rs.infos[0].gueltig, true);
  assert.equal(rs.bericht.zahlen.kegel, 0);
  assert.ok(Math.abs(rs.infos[0].volumen - netzVolumen(spitz)) <= rs.bericht.volumenToleranz);
});

await test("10d. Senkbohrung 30° um X gedreht und um 1 000 mm verschoben → Kegel 45° + Zylinder, V = 6 000 − 81π", async () => {
  const netz = await netzAusKern(await senkPlatte());
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const pos = new Float32Array(netz.positionen.length);
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [netz.positionen[i], netz.positionen[i + 1], netz.positionen[i + 2]];
    [pos[i], pos[i + 1], pos[i + 2]] = [x + 1000, c * y - s * z + 1000, s * y + c * z + 1000];
  }
  const gedreht = { positionen: pos, indizes: netz.indizes };
  einmal(netzAnalysieren(gedreht));
  const r = await netzZuKoerper(kern, gedreht);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.deepEqual(typen(i), { eben: 6, zylinder: 1, kegel: 1 });
  nahe(i.volumen, 6000 - 81 * Math.PI, 1e-5, "Volumen");
  const k = r.bericht.kegel[0];
  assert.ok(Math.abs(k.winkel - 45) < 0.01, `Winkel ${k.winkel}`);
  naheV(k.achse, [0, -s, c], 1e-4, "Achse gedreht");
  assert.ok(r.bericht.toleranzMax <= 0.01, `Toleranz ${r.bericht.toleranzMax}`);
});

await test("10e. Fortschritt: Anteile steigen von 0 bis 1, Schritte Netz prüfen → Zylinder → Kegel → Ränder → Körper aufbauen", async () => {
  const netz = await netzAusKern(await senkPlatte());
  const liste: [number, string][] = [];
  umwandelnRechnen(netz, { fortschritt: (a, t) => liste.push([a, t]) });
  assert.ok(liste.length >= 6);
  assert.ok(liste.every(([a], j) => a >= 0 && a <= 1 && (j === 0 || a >= liste[j - 1][0])), JSON.stringify(liste));
  assert.deepEqual([liste[0][0], liste.at(-1)![0]], [0, 1]);
  const texte = [...new Set(liste.map(([, t]) => t))];
  for (const t of ["Netz prüfen", "Zylinder suchen", "Kegel suchen", "Ränder prüfen", "Körper aufbauen"]) assert.ok(texte.includes(t), `${t} fehlt in ${texte.join(", ")}`);
  // ein Beobachter, der wirft (Abbruch), beendet die Rechnung sofort
  let n = 0;
  assert.throws(() => umwandelnRechnen(netz, { fortschritt: () => { if (++n === 3) throw new Error("Abgebrochen"); } }), /Abgebrochen/);
  assert.equal(n, 3);
  // Drossel des Netz-Workers (sie verschluckte Schrittwechsel): auch wenn alles in derselben Millisekunde
  // kommt, erscheint jeder Schritt in seiner Reihenfolge und das Ende; derselbe Schritt erst nach 100 ms wieder
  const gesendet: [number, string][] = [];
  let uhr = 0;
  const drossel = fortschrittDrossel((a, t) => gesendet.push([a, t]), 100, () => uhr);
  for (const [a, t] of liste) drossel(a, t);
  assert.deepEqual(gesendet.map(([, t]) => t), texte, "je Schritt seine erste Meldung");
  assert.deepEqual(gesendet.at(-1), liste.at(-1));
  gesendet.length = 0;
  for (const [x, u] of [[0.1, 0], [0.2, 50], [0.3, 99], [0.4, 100], [0.5, 150], [1, 160]] as const) (uhr = u), drossel(x, "Zylinder suchen");
  assert.deepEqual(gesendet, [[0.1, "Zylinder suchen"], [0.4, "Zylinder suchen"], [1, "Zylinder suchen"]]);
});

await test("10f. Lange Bohrung, kleine Fase: Ø6 mit Fase 0,5 in 10-mm-Platte (V = 12 000 − 85,5π − 31,75π/6) und Senkbohrung Ø6/90° in 20-mm-Platte (V = 24 000 − 216π) → Zylinder + Kegel", async () => {
  // Der gemeinsame Achspunkt (Flächenmittel) lag unterhalb der Kegelspitze, der Kegel bekam dort einen
  // negativen Radius, die Achsen blieben getrennt und beide Flächen wurden facettiert
  const loch = await bool("abziehen", await quader([0, 0, 0], [40, 30, 10]), [await zylinder([13.7, 12.3, -1], 3, 12)]);
  const kl = (await kern.anfrage("info", { handle: loch })).kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 10) < 1e-6).map((k) => k.tag);
  // Fase am Loch: Bohrung r 3 bis z 9,5, darüber Stumpf r 3 → 3,5 über 0,5: π·0,5/3·(9 + 10,5 + 12,25)
  const senk = await bool("vereinen", await zylinder([20, 15, -1], 3, 19), [await kegelPrim([20, 15, 17], 3, 6, 3), await zylinder([20, 15, 20], 6, 1)]);
  const faelle: [Handle, number][] = [
    [(await kern.anfrage("fase", { koerper: loch, kanten: kl, breite: 0.5 })).koerper, 12000 - 85.5 * Math.PI - (31.75 * Math.PI) / 6],
    [await bool("abziehen", await quader([0, 0, 0], [40, 30, 20]), [senk]), 24000 - (9 * 17 + 63) * Math.PI],
  ];
  for (const [h, soll] of faelle) {
    const netz = await netzAusKern(h);
    const r = await netzZuKoerper(kern, netz);
    const i = r.infos[0];
    assert.equal(i.gueltig, true);
    assert.equal(r.bericht.rueckfall, undefined);
    assert.deepEqual(typen(i), { eben: 6, zylinder: 1, kegel: 1 }, r.bericht.meldungen.join("; "));
    nahe(i.volumen, soll, 1e-6, "Volumen");
    const k = r.bericht.kegel[0], z = r.bericht.zylinder[0];
    assert.ok(Math.abs(k.winkel - 45) < 0.01 && k.bohrung && z.bohrung && Math.abs(z.radius - 3) < 0.01, JSON.stringify([k, z]));
    assert.ok(Math.hypot(...([0, 1, 2] as const).map((j) => z.achse[j] * (z.achse[2] < 0 ? -1 : 1) - k.achse[j])) < 1e-12, "gleiche Achse");
    assert.ok(Math.abs(i.volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz, "Volumen in der Schranke");
  }
});

await test("10g. Esc, während der Kern den Körper misst: netzZuKoerper endet sofort, die Handles gibt der Kern nach der laufenden Rechnung frei", async () => {
  // Kern-Attrappe, die wie der WASM-Worker und fwkern der Reihe nach rechnet; „info“ läuft, bis der Test sie freigibt.
  // Der Abbruch wartete auf „freigeben“, das in der Kern-Reihe hinter der laufenden info steht
  let kette: Promise<unknown> = Promise.resolve();
  let infoFrei = () => {};
  const infoSperre = new Promise<void>((r) => (infoFrei = r));
  const freigegeben: number[] = [];
  const attrappe = {
    anfrage(art: string, daten: { handles?: number[] }) {
      const p = kette.then(async () => {
        if (art === "importieren") return { koerper: [9001] };
        if (art === "info") return (await infoSperre, { art: "koerper", gueltig: true, koerper: 1, volumen: 1000 });
        if (art === "freigeben") return (freigegeben.push(...daten.handles!), {});
        throw new Error(`unerwartet: ${art}`);
      });
      kette = p.catch(() => {});
      return p;
    },
  } as unknown as KernV2;
  const ac = new AbortController();
  const p = netzZuKoerper(attrappe, quaderNetz([10, 10, 10], 1), { signal: ac.signal, fortschritt: (_a, t) => void (t === "Kern misst den Körper" && queueMicrotask(() => ac.abort())) });
  const aus = await Promise.race([p.then(() => "fertig", (e: Error) => e.message), new Promise((r) => setTimeout(() => r("wartet auf den Kern"), zeitGrenze(2000)))]);
  assert.equal(aus, "Abgebrochen");
  assert.deepEqual(freigegeben, [], "info rechnet noch");
  infoFrei();
  await new Promise((r) => setTimeout(r, 0));
  await kette;
  assert.deepEqual(freigegeben, [9001], "danach frei");
});

await test("10h. Schmale Fase bei größerer Toleranz: Welle r 5 × 20 mit Fase 0,5 bei 0,02 / 0,05 / 0,1 und Welle r 3 mit Fase 0,3 bei 0,1 → Zylinder + Kegel, V = 20πr² − 2π(r − c/3)·c²/2", async () => {
  // Über einen Teil des Umfangs passt das schmale Kegelband auch auf einen schrägen Zylinder (Radius r/cos w);
  // die Zylindersuche nahm es, der Kegel bekam ein Loch, und die Randprüfung verwarf danach alles. Volumen nach Pappus:
  // Fasen-Dreieck c²/2 mit Schwerpunkt r − c/3 von der Achse
  for (const [r, c, toleranzen] of [[5, 0.5, [0.02, 0.05, 0.1]], [3, 0.3, [0.1]]] as const) {
    const z = await zylinder([0, 0, 0], r, 20);
    const oben = (await kern.anfrage("info", { handle: z })).kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 20) < 1e-6).map((k) => k.tag);
    const netz = await netzAusKern((await kern.anfrage("fase", { koerper: z, kanten: oben, breite: c })).koerper);
    for (const toleranz of toleranzen) {
      const was = `r ${r}, Fase ${c}, Toleranz ${toleranz}`;
      const rr = await netzZuKoerper(kern, netz, { toleranz });
      const i = rr.infos[0];
      assert.equal(i.gueltig, true, was);
      assert.equal(rr.bericht.rueckfall, undefined, was);
      assert.deepEqual(typen(i), { eben: 2, zylinder: 1, kegel: 1 }, `${was}: ${rr.bericht.meldungen.join("; ")}`);
      nahe(i.volumen, 20 * Math.PI * r * r - 2 * Math.PI * (r - c / 3) * ((c * c) / 2), 1e-6, `Volumen ${was}`);
      assert.ok(Math.abs(rr.bericht.kegel[0].winkel - 45) < 0.01 && Math.abs(rr.bericht.zylinder[0].radius - r) < 1e-3, was);
    }
  }
});

await test("10i. Koaxiale Kegel mit flachem Knick: 20° + 30° (Knick 10°), Stapel 26,6° + 45° + Zylinder, Kegelstumpf r 10 → 5 mit Fase 1 oben (Knick 29°) → jede Fläche ein Kegel", async () => {
  // Das Sammeln wuchs über den Kreis-Knick in den Nachbarkegel, bevor die Achse bestimmt war; die gemischte
  // Menge ließ sich nicht ausdünnen. Volumen je Stumpf π/3·h·(R² + Rr + r²); Fase am Stumpf (Abstand 1 auf beiden
  // Flächen): Dreieck 4/√89 mit Schwerpunkt (14 + 5/√89)/3 von der Achse, Fasenkegel atan((√89 + 5)/8)
  const stumpf = (h: number, R: number, r: number) => (Math.PI / 3) * h * (R * R + R * r + r * r);
  const r1 = 10 - 5 * Math.tan((20 * Math.PI) / 180), r2 = r1 - 4 * Math.tan((30 * Math.PI) / 180);
  const kegelStumpf = await kegelPrim([0, 0, 0], 10, 5, 8);
  const oben = (await kern.anfrage("info", { handle: kegelStumpf })).kanten.filter((k) => k.typ === "kreis" && Math.abs(k.mitte[2] - 8) < 1e-6).map((k) => k.tag);
  const grad = (x: number) => (x * 180) / Math.PI;
  const faelle: [string, Handle, number, Record<string, number>, number[]][] = [
    ["20° + 30°", await bool("vereinen", await kegelPrim([0, 0, 0], 10, r1, 5), [await kegelPrim([0, 0, 5], r1, r2, 4)]), stumpf(5, 10, r1) + stumpf(4, r1, r2), { eben: 2, kegel: 2 }, [20, 30]],
    ["Stapel", await bool("vereinen", await kegelPrim([0, 0, 0], 10, 8, 4), [await kegelPrim([0, 0, 4], 8, 5, 3), await zylinder([0, 0, 7], 5, 3)]), stumpf(4, 10, 8) + stumpf(3, 8, 5) + 75 * Math.PI, { eben: 2, zylinder: 1, kegel: 2 }, [grad(Math.atan(0.5)), 45]],
    ["Stumpf mit Fase", (await kern.anfrage("fase", { koerper: kegelStumpf, kanten: oben, breite: 1 })).koerper, stumpf(8, 10, 5) - 2 * Math.PI * ((14 + 5 / Math.sqrt(89)) / 3) * (4 / Math.sqrt(89)), { eben: 2, kegel: 2 }, [grad(Math.atan(5 / 8)), grad(Math.atan((Math.sqrt(89) + 5) / 8))]],
  ];
  for (const [name, h, soll, flaechen, winkel] of faelle) {
    const r = await netzZuKoerper(kern, await netzAusKern(h));
    const i = r.infos[0];
    assert.equal(i.gueltig, true, name);
    assert.equal(r.bericht.rueckfall, undefined, name);
    assert.deepEqual(typen(i), flaechen, `${name}: ${r.bericht.meldungen.join("; ")}`);
    nahe(i.volumen, soll, 1e-6, `Volumen ${name}`);
    const w = r.bericht.kegel.map((k) => k.winkel).sort((a, b) => a - b);
    assert.ok(w.length === winkel.length && w.every((x, j) => Math.abs(x - winkel[j]) < 0.01), `${name}: Winkel ${w} ≠ ${winkel}`);
  }
});

await test("10j. Rundrechteck 40 × 30 × 5 (Ecken R4) mit Fase 1 an allen oberen Kanten → 4 Teilzylinder + 4 Teilkegel (je 90°), V = 5 626 + 229π/3", async () => {
  // Die Kegel-Menge wuchs über die tangentialen Fasen-Ebenen durch alle vier Ecken (alle Normalen auf
  // demselben Kleinkreis); das Ausdünnen ließ von einer Ecke 66° übrig, ihr Rand lief neben der Mantellinie, und die
  // Eck-Zylinder fielen mit. Volumen: Rundrechteck (1 200 − 4·(16 − 4π))·5, Fase: Dreieck ½ längs 2·(32 + 22) = 108 mm
  // Geraden und an den Ecken Pappus mit Schwerpunkt 4 − ⅓ über einen Viertelkreis: 4·(π/2)·(11/3)·½
  const roh = await quader([0, 0, 0], [40, 30, 5]);
  const senk = (await kern.anfrage("info", { handle: roh })).kanten.filter((k) => k.typ === "linie" && Math.abs(Math.abs(k.b[2] - k.a[2]) - 5) < 1e-9).map((k) => k.tag);
  const rund = (await kern.anfrage("rundung", { koerper: roh, kanten: senk, radius: 4 })).koerper;
  const oben = (await kern.anfrage("info", { handle: rund })).kanten.filter((k) => Math.abs(k.a[2] - 5) < 1e-6 && Math.abs(k.b[2] - 5) < 1e-6).map((k) => k.tag);
  const netz = await netzAusKern((await kern.anfrage("fase", { koerper: rund, kanten: oben, breite: 1 })).koerper);
  const r = await netzZuKoerper(kern, netz);
  const i = r.infos[0];
  assert.equal(i.gueltig, true);
  assert.equal(r.bericht.rueckfall, undefined);
  assert.deepEqual(typen(i), { eben: 10, zylinder: 4, kegel: 4 }, r.bericht.meldungen.join("; "));
  nahe(i.volumen, (1200 - 4 * (16 - 4 * Math.PI)) * 5 - 108 / 2 - 4 * (Math.PI / 2) * (11 / 3) * 0.5, 1e-6, "Volumen");
  for (const k of r.bericht.kegel) assert.ok(Math.abs(k.winkel - 45) < 0.01 && Math.abs(k.rMin - 3) < 1e-3 && Math.abs(k.rMax - 4) < 1e-3 && !k.bohrung, JSON.stringify(k));
  assert.equal(r.bericht.anteile.facettiert, 0);
  assert.ok(Math.abs(i.volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz, "Volumen in der Schranke");
});

// ── 11. Rückfall in Stufen (1.1) ────────────────────────────────────────────────────────────────────────────
await test("11. Rückfall erst ohne ungenaue Rundungen: genaue Bohrung bleibt, die um 1,2 % gestreckte (Ellipse, Abweichung > ¼ Toleranz) wird facettiert", async () => {
  const platte = async (x: number) => netzAusKern(await bool("abziehen", await quader([x, 0, 0], [40, 30, 5]), [await zylinder([x + 20, 15, -1], 5, 7)]));
  const genau = await platte(0), roh = await platte(100);
  // zweite Platte in y um 1,2 % gestreckt: die Bohrung wird eine Ellipse (Halbachsen 5 und 5,06), die Ebenen bleiben eben
  const gestreckt = { positionen: roh.positionen.map((v, i) => (i % 3 === 1 ? v * 1.012 : v)), indizes: roh.indizes };
  const netz = zusammen(genau, gestreckt);
  const voll = netzAnalysieren(netz, { toleranz: 0.1 });
  assert.equal(voll.zahlen.zylinder, 2, "bei 0,1 mm Toleranz passt auch die Ellipse auf einen Zylinder");
  const streng = netzAnalysieren(netz, { toleranz: 0.1, streng: true });
  assert.equal(streng.zahlen.zylinder, 1);
  assert.ok(streng.meldungen.some((m) => /^1 ungenaue Rundungen facettiert/.test(m)), streng.meldungen.join("; "));
  assert.ok(Math.abs(streng.regionen.find((r) => r.zylinder)!.zylinder!.radius - 5) < 0.01, "die genaue Bohrung bleibt");
  // Scheitert der Aufbau mit allen Rundungen, folgt zuerst „ohne ungenaue Rundungen“ – nicht gleich „nur Ebenen“
  const r = umwandelnRechnen(netz, { toleranz: 0.1 }, (an, o) => {
    if (!an.nurEben && an.zahlen.zylinder > 1) throw new TypeError("kaputt");
    return brepBauen(an, o);
  });
  assert.deepEqual([r.bericht.nurEben, r.bericht.streng, r.bericht.zahlen.zylinder], [false, true, 1]);
  assert.match(r.bericht.rueckfall ?? "", /kaputt/);
  const k = await netzZuKoerper(kern, netz, { toleranz: 0.1, fertig: r });
  assert.ok(k.infos.every((i) => i.gueltig));
  assert.equal(k.handles.length, 2);
  assert.ok(Math.abs(k.infos.reduce((v, i) => v + i.volumen, 0) - netzVolumen(netz)) <= k.bericht.volumenToleranz);
});

await test("12. Kurze Bohrung mit schiefem Netz (oberer Kreis 0,004 mm versetzt, 0,15°) → Achse genau senkrecht auf die Platte, Kreisränder exakt in den Ebenen", async () => {
  const roh = await netzAusKern(await bool("abziehen", await quader([0, 0, 0], [40, 30, 1.5]), [await zylinder([20, 15, -1], 3, 4)]));
  const pos = Float32Array.from(roh.positionen);
  for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i + 2] - 1.5) < 1e-6 && Math.abs(Math.hypot(pos[i] - 20, pos[i + 1] - 15) - 3) < 1e-4) pos[i] += 0.004;
  const netz = { positionen: pos, indizes: roh.indizes };
  const r = await netzZuKoerper(kern, netz);
  assert.equal(r.bericht.rueckfall, undefined);
  assert.equal(r.bericht.zahlen.zylinder, 1);
  const a = r.bericht.zylinder[0].achse;
  assert.ok(Math.hypot(a[0], a[1]) < 1e-12, `Achse ${a}`);
  // oben um 0,004 versetzt, unten nicht: der senkrechte Zylinder liegt mitten dazwischen, höchstens 0,002 + Rundung daneben
  assert.ok(r.bericht.toleranzMax < 4e-3, `Toleranz ${r.bericht.toleranzMax}`);
  assert.equal(r.infos[0].gueltig, true);
  assert.ok(Math.abs(r.infos[0].volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz);
});

// ── 13. Torus (1.1) ─────────────────────────────────────────────────────────────────────────────────────────
// Rundung r 1 an der Kante eines Bolzens r 4: Querschnitt der Kehle A = r²(1 − π/4), ihr Schwerpunkt x̄ = r(10 − 3π)/(12 − 3π)
// von der Kante; Pappus: V = 2π·(4 ∓ x̄)·A (Kopf: weg, Fuß: dazu)
const KEHLE_A = 1 - Math.PI / 4, KEHLE_X = (10 - 3 * Math.PI) / (12 - 3 * Math.PI);
async function bolzenRund(z: number): Promise<Handle> {
  const p = await bool("vereinen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([10, 10, 5], 4, 6)]);
  const k = (await kern.anfrage("info", { handle: p })).kanten.filter((x) => x.typ === "kreis" && Math.abs(x.mitte[2] - z) < 1e-6).map((x) => x.tag);
  return (await kern.anfrage("rundung", { koerper: p, kanten: k, radius: 1 })).koerper;
}
await test("13. Rundung r 1 am Bolzenkopf (V = 6 000 + 96π − 2π(4 − x̄)A) und Hohlkehle am Fuß (+ 2π(4 + x̄)A) → Torus R 3 bzw. 5, r 1", async () => {
  for (const [z, R, soll, kehle] of [[11, 3, 6000 + 96 * Math.PI - 2 * Math.PI * (4 - KEHLE_X) * KEHLE_A, false], [5, 5, 6000 + 96 * Math.PI + 2 * Math.PI * (4 + KEHLE_X) * KEHLE_A, true]] as const) {
    const netz = await netzAusKern(await bolzenRund(z));
    const r = await netzZuKoerper(kern, netz);
    const i = r.infos[0];
    assert.equal(i.gueltig, true);
    assert.equal(r.bericht.rueckfall, undefined);
    assert.deepEqual(typen(i), { eben: 7, zylinder: 1, torus: 1 }, `Kante z = ${z}`);
    nahe(i.volumen, soll, 1e-6, `Volumen (Kante z = ${z})`);
    const t = r.bericht.torus[0];
    assert.ok(Math.abs(t.radius - R) < 0.01 && Math.abs(t.rohr - 1) < 0.01, JSON.stringify(t));
    assert.equal(t.bohrung, kehle);
    naheV(t.mitte, [10, 10, z === 11 ? 10 : 6], 0.01, "Mitte");
    assert.equal(r.bericht.zahlen.torus, 1);
    assert.equal(r.bericht.anteile.facettiert, 0);
    assert.ok(r.bericht.toleranzMax <= 0.01, `Toleranz ${r.bericht.toleranzMax}`);
    assert.match(anteilText(r.bericht), /^\d+ % eben · \d+ % zylindrisch · \d+ % gerundet · 0 % facettiert$/);
    assert.equal(flaechenText(r.bericht), "7 eben, 1 Zylinder, 1 Torus, 0 facettiert");
  }
});

// ── 7. Echtes STL (nur mit Umgebungsvariable; vor dem Befehls-Test: danach räumt die Szene den Kern auf) ───────────────────────────────────────────────────────────────
const pfade = (process.env.FORMWERK_NETZKOERPER_STL ?? "").split(":").filter(Boolean);
for (const pfad of pfade)
  await test(`7. Echtes STL ${pfad.split("/").pop()}: gültig, Volumen in der Schranke`, async () => {
    const st = stlLesen(new Uint8Array(readFileSync(pfad)));
    const { netz } = aufbereiten(st.positionen);
    const r = await netzZuKoerper(kern, netz, { maxDreiecke: DREIECKE_MAX });
    const v = r.infos.reduce((s, i) => s + i.volumen, 0);
    assert.ok(r.infos.every((i) => i.gueltig));
    assert.ok(Math.abs(v - r.bericht.volumenNetz) <= r.bericht.volumenToleranz);
    const b = r.bericht, p = (x: number) => `${(100 * x).toFixed(1)} %`;
    console.log(`   ${b.dreiecke} Dreiecke → ${b.flaechen} Flächen: ${p(b.anteile.eben)} eben, ${p(b.anteile.zylinder)} zylindrisch (${b.zahlen.zylinder}, davon ${b.zahlen.bohrungen} Bohrungen), ${p(b.anteile.facettiert)} facettiert; ΔV ${(v - b.volumenNetz).toFixed(3)} mm³ (Schranke ${b.volumenToleranz.toFixed(3)})${b.rueckfall ? `; Rückfall: ${b.rueckfall}` : ""}`);
  });
if (!pfade.length) console.log("  (kein echtes STL – FORMWERK_NETZKOERPER_STL=<pfad> setzen)");

// ── 8. Befehl ───────────────────────────────────────────────────────────────────────────────────────────────
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as SzObjekt;
await test("8. Befehl: Suche „in Körper umwandeln“/„STL zu Körper“, ein Schritt, gleiche Id, Rückgängig → Netz; offenes Netz ohne Schritt", async () => {
  for (const q of ["in Körper umwandeln", "STL zu Körper", "mesh to solid"]) assert.equal(befehleSuchen(q)[0]?.id, "netz.umwandeln", q);
  await rufen("projekt.neu", { verwerfen: true });
  const p = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]);
  const t = await kern.anfrage("tessellieren", { handle: p, qualitaet: "export" });
  const id = await netzAnlegen("Platte", t.positionen, t.indizes);
  const netzVorher = (objekt(id) as Extract<SzObjekt, { art: "netz" }>).netz;
  const vorher = zustand.peek().szene;
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [id] }, antworten: ["fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.deepEqual(r.geaendert, [id]);
  assert.deepEqual(r.warnungen, []);
  const o = objekt(id);
  assert.equal(o.art, "koerper");
  assert.equal(o.name, "Platte");
  const i = await kern.anfrage("info", { handle: (o as Extract<SzObjekt, { art: "koerper" }>).handle });
  nahe(i.volumen, 6000 - 125 * Math.PI, 1e-6);
  assert.match(meldung.peek()?.text ?? "", /ist jetzt ein Körper – 100 % erkannt \(6 eben, 1 Zylinder \(1 Bohrung\), 0 facettiert\)/);
  // Stabilitäts-Durchgang 1.1: der Fortschritt („… 40 % – Esc bricht ab“) füllte das Meldungs-Log (15 Zeilen je Lauf)
  // und weckte ereignisse.warten – er steht jetzt nur noch in der Meldungszeile; das Ergebnis bleibt im Log
  const log = (await rufen<{ meldungen: { text: string }[] }>("meldungen.lesen", { max: 100 })).meldungen.map((m) => m.text);
  assert.deepEqual(log.filter((t) => /^Umwandeln „Platte“/.test(t)), [], "keine Fortschrittszeilen im Log");
  assert.ok(log.some((t) => /„Platte“ ist jetzt ein Körper/.test(t)), log.join(" | "));
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein Schritt");
  assert.equal((objekt(id) as Extract<SzObjekt, { art: "netz" }>).netz, netzVorher, "Original-Netz zurück");
  // nur Ebenen per Kurzschrift
  const e = await rufen("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [id] }, antworten: ["erkennen=eben", "toleranz=0.02", "fertig"] });
  assert.equal(e.status, "fertig");
  const ie = await kern.anfrage("info", { handle: (objekt(id) as Extract<SzObjekt, { art: "koerper" }>).handle });
  assert.equal(typen(ie).zylinder ?? 0, 0);
  rueckgaengig();
  // offenes Netz: fertig abgelehnt, nichts geändert
  const q = quaderNetz([10, 10, 10], 1);
  const pos = new Float32Array([...q.indizes.slice(0, q.indizes.length - 3)].flatMap((x) => [q.positionen[3 * x], q.positionen[3 * x + 1], q.positionen[3 * x + 2]]));
  const offen = await netzAnlegen("Offen", pos);
  const s0 = zustand.peek().szene;
  const f = await rufen("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [offen] }, antworten: ["fertig"] }).catch((x: Error) => ({ status: "fehler", fehler: x.message }) as never);
  assert.notEqual((f as BefehlErgebnis).status, "fertig");
  assert.match(JSON.stringify(f), /nicht geschlossen/);
  assert.equal(objekt(offen).art, "netz");
  assert.equal(zustand.peek().szene.objekte.size, s0.objekte.size);
});

// Stabilitäts-Durchgang 1.1: grob vernetzte Rundungen (6 Reihen je Viertelkreis, 15°-Schritte) findet die Torus-Suche
// noch nicht – der Bolzen daneben bleibt dann facettiert. Der Hinweis nannte dafür „Fase, Senkung oder schräger
// Anschnitt“; jetzt nennt er die Rundung. (Erkennt eine spätere Suche den Torus, ist das hier ebenfalls recht.)
await test("13b. Bolzenkopf mit grober Rundung (r 4, Rundung r 1 in 6 Reihen): Torus erkannt oder der Hinweis nennt die Rundung", () => {
  const profil: [number, number][] = [[4, 0], ...Array.from({ length: 7 }, (_, i) => [3 + Math.cos((i * Math.PI) / 12), 5 + Math.sin((i * Math.PI) / 12)] as [number, number])];
  const N = 48, aus: number[] = [];
  const ringe = profil.map(([r, z]) => ringPunkte(r, z, N, 0, [0, 0, 0]));
  for (let k = 0; k + 1 < ringe.length; k++)
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      aus.push(...ringe[k][i], ...ringe[k][j], ...ringe[k + 1][j], ...ringe[k][i], ...ringe[k + 1][j], ...ringe[k + 1][i]);
    }
  const u = ringe[0], o = ringe[ringe.length - 1];
  for (let i = 0; i < N; i++) aus.push(0, 0, 0, ...u[(i + 1) % N], ...u[i], 0, 0, 6, ...o[i], ...o[(i + 1) % N]);
  const an = netzAnalysieren(aufbereiten(new Float32Array(aus)).netz, { toleranz: 0.01 });
  einmal(an);
  if (an.zahlen.torus === 1) assert.deepEqual([an.zahlen.zylinder, an.zahlen.facettiert], [1, 0]);
  else {
    assert.ok(an.meldungen.some((m) => /Rundung daneben nicht erkannt/.test(m)), an.meldungen.join(" | "));
    assert.ok(!an.meldungen.some((m) => /Fase, Senkung/.test(m)), an.meldungen.join(" | "));
  }
});

// Stabilitäts-Durchgang 1.1: „Skalieren“ ändert bei Netzkörpern nur die Platzierung. Die Umwandlung rechnete mit den
// lokalen Punkten – Toleranz, Ø und Volumen galten im lokalen Maß, der Körper wich um Faktor × Toleranz vom Netz ab.
// Jetzt wird im Weltmaß gerechnet: der Maßstab steckt danach in der Geometrie, die Platzierung ist starr.
await test("14. Skalierte Platzierung (Netz lokal in Zoll, × 25,4): Toleranz, Ø und Volumen gelten in der Welt – Ellipse 10 × 9,6 wird kein runder Zylinder, Bohrung heißt Ø10", async () => {
  const { skalierung, matMal, verschiebung } = await import("../src/werkzeuge/mathe.ts");
  const zoll = (netz: NetzDaten) => ({ positionen: netz.positionen.map((x) => x / 25.4), indizes: netz.indizes });
  const weltHuelle = async (id: string) => {
    const g = (await rufen<{ geometrie: { min: number[]; max: number[]; volumen: number; flaechen: { typ: string; achse?: { radius: number } }[] } }>("objekt.info", { id, flaechen: true })).geometrie;
    return g;
  };
  // (a) elliptischer Bolzen, Halbachsen 5 und 4,8, h 10, 96 Segmente: Abweichung vom Kreis ± 0,1 = 10 × Toleranz
  const aus: number[] = [];
  const P = (i: number, z: number) => [5 * Math.cos((2 * Math.PI * (i % 96)) / 96), 4.8 * Math.sin((2 * Math.PI * (i % 96)) / 96), z];
  for (let i = 0; i < 96; i++) aus.push(...P(i, 0), ...P(i + 1, 0), ...P(i + 1, 10), ...P(i, 0), ...P(i + 1, 10), ...P(i, 10), 0, 0, 0, ...P(i + 1, 0), ...P(i, 0), 0, 0, 10, ...P(i, 10), ...P(i + 1, 10));
  const ellipse = aufbereiten(new Float32Array(aus)).netz;
  await rufen("projekt.neu", { verwerfen: true });
  const lokal = zoll(ellipse);
  const lage = matMal(verschiebung([100, 0, 0]), skalierung(25.4));
  const id = await netzAnlegen("Ellipse", lokal.positionen, lokal.indizes, { platzierung: lage });
  const r = await rufen("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [id] }, antworten: ["fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 300));
  const k1 = objekt(id) as Extract<SzObjekt, { art: "koerper" }>;
  // Platzierung ohne Maßstab (nur die Verschiebung), Geometrie in mm
  assert.deepEqual(k1.platzierung.map((x) => Math.round(x * 1e9) / 1e9), verschiebung([100, 0, 0]));
  const g = await weltHuelle(id);
  // in der Toleranz 0,01 an der Ellipse (vorher ein Zylinder Ø9,8: ± 4,9 statt ± 5 / ± 4,8)
  for (const [ist, soll] of [[g.min[0], 95], [g.max[0], 105], [g.min[1], -4.8], [g.max[1], 4.8], [g.min[2], 0], [g.max[2], 10]]) assert.ok(Math.abs(ist - soll) <= 0.011, `Hülle ${ist} ≠ ${soll}`);
  assert.ok(!g.flaechen.some((f) => f.typ === "zylinder" && Math.abs(f.achse!.radius - 4.9) < 0.05), "kein runder Zylinder Ø9,8");
  nahe(g.volumen, Math.PI * 5 * 4.8 * 10, 2e-3, "Ellipse"); // 96-Eck bzw. Teilzylinder in der Toleranz
  rueckgaengig();
  assert.deepEqual((objekt(id) as Extract<SzObjekt, { art: "netz" }>).platzierung, lage, "Rückgängig: Netz mit alter Platzierung");
  // (b) Platte 40 × 30 × 5 mit Bohrung Ø10: Info nennt Welt-Ø und Welt-Volumen, der Zylinder hat r 5
  await rufen("projekt.neu", { verwerfen: true });
  const platte = zoll(await netzAusKern(await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)])));
  const pid = await netzAnlegen("Platte", platte.positionen, platte.indizes, { platzierung: skalierung(25.4) });
  const offen = await rufen<BefehlErgebnis & { anforderung: { info: { name?: string; wert: string }[] } }>("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [pid] }, antworten: [], offenLassen: true });
  const zeile = (name: string) => offen.anforderung.info.find((i) => i.name === name)?.wert ?? "";
  assert.match(zeile("Rund"), /^Bohrung Ø10$/);
  // Netzvolumen in mm³ der Welt: 6 000 − 125π = 5 607,3 (das Vieleck der Bohrung ist etwas kleiner → bis + 1 mm³); lokal wären es 0,34
  const vInfo = Number(zeile("Volumen").split(" mm³")[0].replace(/[^\d,]/g, "").replace(",", "."));
  assert.ok(Math.abs(vInfo - (6000 - 125 * Math.PI)) <= 1, zeile("Volumen"));
  const f = await rufen("befehl.antworten", { antworten: ["fertig"] });
  assert.equal(f.status, "fertig");
  const i = await kern.anfrage("info", { handle: (objekt(pid) as Extract<SzObjekt, { art: "koerper" }>).handle });
  nahe(i.volumen, 6000 - 125 * Math.PI, 1e-5);
  assert.deepEqual(i.flaechen.filter((x) => x.typ === "zylinder").map((x) => Math.round(x.achse!.radius * 100) / 100), [5]);
  // (c) ungleichmäßige Platzierung (nur per Fern setzbar): abgelehnt, nichts geändert
  await rufen("projekt.neu", { verwerfen: true });
  const q = quaderNetz([10, 10, 10], 1);
  const qid = await netzAnlegen("Gestreckt", q.positionen, q.indizes, { platzierung: [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  const u = await rufen("befehl.ausfuehren", { id: "netz.umwandeln", auswahl: { objekte: [qid] }, antworten: ["fertig"] }).catch((x: Error) => ({ status: "fehler", fehler: x.message }) as never);
  assert.notEqual((u as BefehlErgebnis).status, "fertig");
  assert.match(JSON.stringify(u), /ungleichmäßig/);
  assert.equal(objekt(qid).art, "netz");
});


console.log(`\n${n} Tests grün (Kern ${kernArt})`);
process.exit(0);
