// Schale (F13 A7, bearbeiten.schale) – gegen den Kern, wie per Fern bedient (Körper + offene Fläche gewählt, „2“,
// „richtung=…“, „fertig“). Der Kernvertrag `schale` steht in vertrag-test.ts. Sollwerte analytisch:
//   1. Quader 40×20×10, Oberseite offen, 2 innen → V = 8 000 − 36·16·8 = 3 392
//   2. Außen → V = 44·24·12 − 8 000 = 4 672
//   3. Geschlossen (keine offene Fläche) → abgelehnt „mindestens eine Fläche öffnen“ (der Hohlkörper ist nicht gebaut)
//   4. Zylinder r 10 h 20, Deckel offen, 1 innen → V = 461π = 1 448,27
//   5. Wand 6 bei 10 mm Höhe → Fehler „Wand zu dick“
//   node scripts/schale-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { k, kernSetzen, rueckgaengig, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { skriptAnmelden } from "../src/befehle/skript.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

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
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
skriptAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
erzeugerMethodenAnmelden();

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
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "schale-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
type Teil = { objekt: string; art: "flaeche"; tag: number };
const befehl = async (id: string, antworten: string[], auswahl?: { objekte?: string[]; teile?: Teil[] }) => {
  meldung.value = null;
  try {
    return await rufen("befehl.ausfuehren", { id, antworten, ...(auswahl && { auswahl: { objekte: auswahl.objekte ?? [], teile: auswahl.teile ?? [] } }) });
  } catch (e) {
    return { status: "fehler" as const, fehler: (e as Error).message };
  }
};
const fertig = async (id: string, antworten: string[], auswahl?: { objekte?: string[]; teile?: Teil[] }) => {
  const r = await befehl(id, antworten, auswahl);
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r).slice(0, 400)}`);
  assert.deepEqual((r as BefehlErgebnis).warnungen, []);
  return r as BefehlErgebnis;
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "koerper" }>;
const geo = async (id: string) => (await objektGeometrie(objekt(id)))!;
const neu = async () => rufen("projekt.neu", { verwerfen: true });
// Fläche mit der Normale (0,0,1) ganz oben
async function deckel(id: string): Promise<Teil> {
  const i = await k().anfrage("info", { handle: objekt(id).handle });
  const f = i.flaechen.filter((x) => x.ebene && x.ebene.normale[2] > 0.99).sort((a, b) => b.mitte[2] - a.mitte[2])[0];
  return { objekt: id, art: "flaeche", tag: f.tag };
}

await test("1./2. Quader 40×20×10 oben offen: 2 innen → 3 392 (ein Schritt, flach); außen → 4 672, Hülle (−2,−2,−2)–(42,22,10)", async () => {
  await neu();
  const id = (await fertig("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const vorher = zustand.peek().szene;
  const r = await fertig("bearbeiten.schale", ["2", "richtung=innen", "fertig"], { teile: [await deckel(id)] });
  assert.deepEqual(r.geaendert, [id]);
  nahe((await geo(id)).volumen, 8000 - 36 * 16 * 8);
  assert.equal(objekt(id).erzeuger, undefined, "Erzeuger werden flach");
  assert.match(r.lauf?.schritte?.join("|") ?? JSON.stringify(r), /Schale 2 mm/);
  rueckgaengig();
  assert.equal(zustand.peek().szene.objekte.get(id), vorher.objekte.get(id));
  await fertig("bearbeiten.schale", ["2", "richtung=aussen", "fertig"], { teile: [await deckel(id)] });
  const g = await geo(id);
  nahe(g.volumen, 44 * 24 * 12 - 8000);
  assert.deepEqual([g.min, g.max], [[-2, -2, -2], [42, 22, 10]]);
});

await test("Offene Fläche als Punkt („@20,10,10“ ohne Tag, wie ein Fang auf die Flächenmitte) → V 3 392", async () => {
  await neu();
  const id = (await fertig("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  await fertig("bearbeiten.schale", ["@20,10,10", "fertig"], { objekte: [id] });
  nahe((await geo(id)).volumen, 8000 - 36 * 16 * 8);
});

await test("3. Geschlossen (keine offene Fläche) → abgelehnt „mindestens eine Fläche öffnen“", async () => {
  await neu();
  const id = (await fertig("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const r = await befehl("bearbeiten.schale", ["2", "fertig"], { objekte: [id] });
  assert.notEqual(r.status, "fertig");
  assert.match(JSON.stringify(r), /mindestens eine Fläche öffnen/);
});

await test("4. Zylinder r 10 h 20, Deckel offen, 1 innen → V = 461π", async () => {
  await neu();
  const id = (await fertig("koerper.zylinder", ["@0,0,0", "10", "20"])).neu[0];
  await fertig("bearbeiten.schale", ["1", "fertig"], { teile: [await deckel(id)] });
  nahe((await geo(id)).volumen, 461 * Math.PI, 1e-6);
});

await test("5. Wand 6 bei 10 mm Höhe → Fehler „Wand zu dick“, nichts geändert", async () => {
  await neu();
  const id = (await fertig("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const vorher = zustand.peek().szene;
  const r = await befehl("bearbeiten.schale", ["6", "fertig"], { teile: [await deckel(id)] });
  assert.notEqual(r.status, "fertig");
  assert.match(JSON.stringify(r), /Wand zu dick/);
  assert.equal(zustand.peek().szene, vorher);
});

console.log(`\nAlle ${n} Schalen-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
