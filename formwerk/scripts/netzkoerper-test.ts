// STL → echter Körper (0.96, „netz.umwandeln“, src/umwandeln/). Sollwerte analytisch:
//   1. Quader 40 × 30 × 5 als Netz (12 Dreiecke und fein unterteilt) → 6 ebene Flächen, Volumen exakt 6 000 (rel. 1e-12)
//   2. Platte 40 × 30 × 5 − Bohrung Ø10 durch (Körper tesselliert) → 6 Ebenen + 1 Zylinder r = 5 ± 0,01, Achse ∥ Z
//      durch (20, 15) ± 0,01, Bohrung; V = 6 000 − 125π (Zylinder wieder echt, rel. 1e-6); danach Push/Pull am
//      Zylinder (+1 → r 4: V = 6 000 − 80π), an der Deckfläche (+2: V = (1 200 − 25π)·7) und eine Fase am Lochrand
//   3. Bolzen Ø8 × 6 auf der Platte, Langloch (zwei Halbzylinder + Flanken), gerundete Ecken → Teilzylinder
//   4. Kugel (UV, r 10) und Torus-Wulst → facettiert, gültig, Volumen = Netzvolumen (± Schranke)
//   5. Senkbohrung (Kegel an der Bohrung) → Zylinder bleibt facettiert, Meldung; Netz mit Hohlraum → ein Solid mit
//      zwei Schalen; zwei getrennte Würfel → zwei Körper
//   6. Grenzen: offenes Netz → „nicht geschlossen … Netz reparieren“, Dreiecks-Grenze mit Startwert, Toleranz außerhalb
//   7. Echtes STL (nur mit Umgebungsvariable FORMWERK_NETZKOERPER_STL=<pfad[:pfad…]>, Dateien nicht im Repo):
//      gültig, Volumen in der Schranke, Erkennungsquote im Protokoll
//   8. Befehl über Fern: Suche, ein Schritt, gleiche Id, Rückgängig bringt das Netz zurück, Fehler ohne Schritt
//   9. Review-Funde: Hohlraum in verschachtelten Körpern, Teilzylinder mit Lücke < 45°, leicht geneigte Kappe, schräge
//      Achse weit vom Ursprung, erzwungener Rückfall, maxDreiecke NaN, Laufzeit bei ~50 000 Dreiecken (nur gemessen;
//      Kern-Teil nur mit FORMWERK_NETZKOERPER_LAST=1)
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
import { aufbereiten } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { koerperAusNetz, netzZuKoerper } from "../src/umwandeln/ablauf.ts";
import { DREIECKE_MAX, netzAnalysieren, UMWANDELN_START } from "../src/umwandeln/analyse.ts";
import { brepBauen } from "../src/umwandeln/brep.ts";
import { umwandelnRechnen } from "../src/umwandeln/rechnen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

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
function kugelNetz(R: number, nu: number, nv: number): NetzDaten {
  const p = (j: number, i: number): number[] => {
    if (j === 0 || j === nv) return [0, 0, j === 0 ? -R : R];
    const th = -Math.PI / 2 + (Math.PI * j) / nv, ph = (2 * Math.PI * (i % nu)) / nu;
    return [R * Math.cos(th) * Math.cos(ph), R * Math.cos(th) * Math.sin(ph), R * Math.sin(th)];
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
await test("5. Senkbohrung → Zylinder facettiert + Meldung; Würfel mit Hohlraum → 1 Solid; zwei Würfel → 2 Körper", async () => {
  // Bohrung Ø6 mit Kegelsenkung Ø12 (90°) oben
  const senk = await bool("vereinen", await zylinder([20, 15, -1], 3, 7), [await prim({ art: "kegel", basis: [20, 15, 2], achse: [0, 0, 1], radius1: 3, radius2: 6, hoehe: 3 }), await zylinder([20, 15, 5], 6, 1)]);
  const p = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [senk]);
  const an = netzAnalysieren(await netzAusKern(p), {});
  assert.equal(an.zahlen.zylinder, 0, "Zylinder an der Senkung bleibt facettiert");
  assert.ok(an.meldungen.some((m) => /Rand nicht kreisförmig/.test(m)), an.meldungen.join("; "));
  const rs = await netzZuKoerper(kern, await netzAusKern(p));
  assert.equal(rs.infos[0].gueltig, true);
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
  assert.throws(() => netzAnalysieren(offen), (e: Error & { art?: string; reparierbar?: boolean }) => e.art === "nicht-manifold" && e.reparierbar === true && /nicht geschlossen.*Netz reparieren/.test(e.message));
  const fein = quaderNetz([10, 10, 10], 30); // 10 800 Dreiecke
  assert.throws(() => netzAnalysieren(fein, { maxDreiecke: 5000 }), (e: Error & { art?: string }) => e.art === "zu-gross" && /10\.800 Dreiecke.*höchstens 5\.000.*Startwert 50\.000/.test(e.message));
  assert.equal(UMWANDELN_START.maxDreiecke, 50_000);
  assert.ok(DREIECKE_MAX >= 200_000);
  assert.throws(() => netzAnalysieren(q, { toleranz: 2 }), /Toleranz 2 mm geht nicht/);
  // Nach innen gewendet (alle Dreiecke umgedreht)
  const ix = new Uint32Array(q.indizes);
  for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  assert.throws(() => umwandelnRechnen({ positionen: q.positionen, indizes: ix }), /nach innen gewendet.*Netz reparieren/);
  // nur Ebenen: die Bohrung bleibt facettiert, gültig, Volumen = Netz (± Schranke)
  const p = await bool("abziehen", await quader([0, 0, 0], [40, 30, 5]), [await zylinder([20, 15, -1], 5, 7)]);
  const netz = await netzAusKern(p);
  const r = await netzZuKoerper(kern, netz, { nurEben: true });
  assert.equal(r.infos[0].gueltig, true);
  assert.equal(typen(r.infos[0]).zylinder ?? 0, 0);
  assert.ok(r.bericht.anteile.facettiert > 0);
  assert.ok(Math.abs(r.infos[0].volumen - netzVolumen(netz)) <= r.bericht.volumenToleranz);
});

// ── 9. Review-Funde (Regression) ────────────────────────────────────────────────────────────────────────────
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


console.log(`\n${n} Tests grün (Kern ${kernArt})`);
process.exit(0);
