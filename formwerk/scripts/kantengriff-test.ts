// Kantengriff (F13 A6): Raute an der Kantenmitte, Zug entlang der Winkelhalbierenden = Radius (C = Fase). Gegen den
// Kern, bedient wie die Ansicht es tut (starten mit {objekt, kanten, griff, basis, richtung}, Punkte mit roh auf der
// Halbierenden, Loslassen = Punkt). Sollwerte analytisch:
//   1. Zugmathe: 23 px bei 0,1 mm/px entlang der Halbierenden → 2,3 → Raster 2,5; fein → 2,3
//   2. Würfel 20, eine Kante, Zug 2 → V = 8 000 − (4 − π)·20 = 7 982,83; mit C → Fase 2 → V 7 960
//   3. Halbierende einer 90°-Kante = (n₁ + n₂)/|…| (nach innen negativ); die Raute sitzt an der Kantenmitte
//   4. Würfel 20 gleichmäßig ×2 skaliert (Welt 40): Zug 2 mm (Welt) → Rundung r 2 in Welt-mm = lokal 1 →
//      V_lokal = 8 000 − (1 − π/4)·1²·20; getippt 3 (Welt) → lokal 1,5 → V_lokal = 8 000 − (1 − π/4)·2,25·20
//   node scripts/kantengriff-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { k, kernSetzen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, type Antwort, anforderung, antworten, meldung, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { halbierendeInnen, kantenWert, kantenZiel, nachbarNormalen } from "../src/werkzeuge/kantengriff.ts";
import { mal, matMal, plus, skalierung } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();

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
const nahe = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-9) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) <= tol), `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 5000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
async function bedienen(id: string, parameter: unknown, ...a: Antwort[]) {
  meldung.value = null;
  const lauf = starten(id, parameter === undefined ? undefined : { parameter });
  for (const x of a) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    if (x.art === "punkt") f.beiBewegung?.(x.punkt); // Vorschau wie bei der Mausbewegung
    antworten(x);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  await lauf;
  const m = meldung.peek() as { text: string; art: string } | null;
  if (m?.art === "fehler") throw new Error(`${id}: ${m.text}`);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
}
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
const volumen = async (o: Extract<SzObjekt, { art: "koerper" }>) => (await k().anfrage("info", { handle: o.handle })).volumen;

await test("1. Zugmathe: 23 px · 0,1 mm/px = 2,3 → Raster 2,5; fein 2,3; frei 2,3", () => {
  const roh = 23 * 0.1;
  assert.equal(kantenWert(roh), 2.5);
  assert.equal(kantenWert(roh, { fein: true }), 2.3);
  nahe(kantenWert(roh, { frei: true }), 2.3, 1e-12);
  assert.equal(kantenWert(2.2), 2);
});

await test("3. Halbierende einer 90°-Kante = −(n₁ + n₂)/|…|; Raute an der Kantenmitte, Richtung nach innen", async () => {
  naheVec(halbierendeInnen([0, 0, 1], [0, -1, 0])!, [0, Math.SQRT1_2, -Math.SQRT1_2]);
  assert.equal(halbierendeInnen([0, 0, 1], [0, 0, -1]), null);
  await bedienen("datei.neu", undefined);
  await bedienen("koerper.quader", undefined, { art: "punkt", punkt: { p: [0, 0, 0] } }, { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  const w = koerper()[0];
  const i = await k().anfrage("info", { handle: w.handle });
  // obere Vorderkante: Welt y = 0, z = 20 (lokal: Mitte der Grundfläche im Ursprung, y = −10)
  const kante = i.kanten.find((x) => Math.abs(x.mitte[1] + 10) < 1e-9 && Math.abs(x.mitte[2] - 20) < 1e-9)!;
  assert.equal(nachbarNormalen(i, kante).length, 2);
  const z = kantenZiel(i, kante.tag, w.platzierung)!;
  naheVec(z.punkt, [10, 0, 20]);
  naheVec(z.richtung, [0, Math.SQRT1_2, -Math.SQRT1_2]);
});

await test("2. Würfel 20, eine Kante: Zug 2 entlang der Halbierenden → Rundung r 2, V = 8 000 − (4 − π)·20; mit C → Fase 2, V 7 960; ein Schritt", async () => {
  const w = koerper()[0];
  const i = await k().anfrage("info", { handle: w.handle });
  const kante = i.kanten.find((x) => Math.abs(x.mitte[1] + 10) < 1e-9 && Math.abs(x.mitte[2] - 20) < 1e-9)!;
  const z = kantenZiel(i, kante.tag, w.platzierung)!;
  const parameter = { objekt: w.id, kanten: [kante.tag], griff: true, basis: z.punkt, richtung: z.richtung };
  // 2,1 mm entlang der Halbierenden → Raster 0,5 → 2
  const ende: Vec3 = plus(z.punkt, mal(z.richtung, 2.1));
  const vorher = zustand.value;
  await bedienen("bearbeiten.rundung", parameter, { art: "punkt", punkt: { p: ende, roh: ende } });
  nahe(await volumen(koerper()[0]), 8000 - (4 - Math.PI) * 20, 1e-6);
  assert.equal(koerper()[0].erzeuger, undefined, "der Quader wird flach");
  rueckgaengig();
  assert.equal(zustand.value.szene, vorher.szene, "ein Schritt");
  // C während des Ziehens → Fase
  await bedienen("bearbeiten.rundung", parameter, { art: "wahl", wert: "fase" }, { art: "punkt", punkt: { p: ende, roh: ende } });
  nahe(await volumen(koerper()[0]), 8000 - 0.5 * 2 * 2 * 20, 1e-6);
  rueckgaengig();
  // Umschalt (fein): 2,34 → 2,3
  const fein: Vec3 = plus(z.punkt, mal(z.richtung, 2.34));
  await bedienen("bearbeiten.rundung", parameter, { art: "punkt", punkt: { p: fein, roh: fein, fein: true } });
  nahe(await volumen(koerper()[0]), 8000 - (2.3 * 2.3 - (Math.PI * 2.3 * 2.3) / 4) * 20, 1e-6);
  rueckgaengig();
  // Ohne Zugweg: kein Schritt
  await bedienen("bearbeiten.rundung", parameter, { art: "punkt", punkt: { p: z.punkt, roh: z.punkt } });
  assert.equal(zustand.value.szene, vorher.szene);
});

await test("4. Würfel 20 skaliert ×2: Zug 2 mm (Welt) → Rundung r 2 Welt = lokal 1; getippt 3 → lokal 1,5; Schrittname in Welt-mm", async () => {
  const w0 = koerper()[0];
  uebernehmen("Skalieren ×2", { szene: mitObjekt(zustand.value.szene, { ...w0, platzierung: matMal(skalierung(2, [0, 0, 0]), w0.platzierung) }), auswahl: { objekte: [w0.id], teile: [] } });
  const w = koerper()[0];
  const i = await k().anfrage("info", { handle: w.handle });
  const kante = i.kanten.find((x) => Math.abs(x.mitte[1] + 10) < 1e-9 && Math.abs(x.mitte[2] - 20) < 1e-9)!;
  const z = kantenZiel(i, kante.tag, w.platzierung)!;
  naheVec(z.punkt, [20, 0, 40]); // Welt: Würfel 40, Vorderkante oben
  const parameter = { objekt: w.id, kanten: [kante.tag], griff: true, basis: z.punkt, richtung: z.richtung };
  const ende: Vec3 = plus(z.punkt, mal(z.richtung, 2.1)); // Welt 2,1 → Raster 2
  await bedienen("bearbeiten.rundung", parameter, { art: "punkt", punkt: { p: ende, roh: ende } });
  nahe(await volumen(koerper()[0]), 8000 - (1 - Math.PI / 4) * 1 * 20, 1e-6);
  const { schrittName } = await import("../src/app/zustand.ts");
  assert.equal(schrittName.value.zurueck, "Rundung 2 mm");
  rueckgaengig();
  await bedienen("bearbeiten.rundung", { objekt: w.id, kanten: [kante.tag] }, { art: "werte", werte: [3] });
  nahe(await volumen(koerper()[0]), 8000 - (1 - Math.PI / 4) * 2.25 * 20, 1e-6);
  rueckgaengig();
  rueckgaengig();
});

console.log(`\nAlle ${n} Kantengriff-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
