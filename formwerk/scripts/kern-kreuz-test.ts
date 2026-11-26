// Kerne über Kreuz: Der eingebaute WASM-Kern liest, was der native Kern geschrieben hat (brep-bin – so speichert die
// Desktop-App Projekte und Autosaves), und der native liest, was der WASM-Kern schreibt (brep-text). Entscheidend sind
// die Tags: Jede Fläche und jede Kante muss im anderen Kern unter DERSELBEN Nummer stehen – sonst zeigten Maße,
// Merkmale und Auswahlen nach dem Öffnen auf andere Flächen, ohne dass etwas auffällt. Geprüft wird je Tag die
// Geometrie (Typ, Fläche bzw. Länge, Schwerpunkt, Endpunkte), unabhängig von der Reihenfolge der Listen.
//   node scripts/kern-kreuz-test.ts --kern=nativ     (braucht beide Kerne; ohne nativen Kern übersprungen)
import assert from "node:assert/strict";
import type { Handle, Info, KernV2, Vec3 } from "../src/kern2/protokoll.ts";

if (!process.argv.includes("--kern=nativ") || process.env.FORMWERK_OHNE_NATIV === "1") {
  console.log("kern-kreuz-test: übersprungen (nur mit --kern=nativ und nativem Kern)");
  process.exit(0);
}

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};

const nativ = (await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern()) as KernV2;
const { setOC } = await import("replicad");
setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
const wasm: KernV2 = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();

const nahe = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const naheV = (a: Vec3, b: Vec3, tol: number) => a.every((x, i) => nahe(x, b[i], tol));
// Endpunkte einer Kante: die Richtung darf je Kern verschieden sein
const endenGleich = (a1: Vec3, b1: Vec3, a2: Vec3, b2: Vec3, tol: number) => (naheV(a1, a2, tol) && naheV(b1, b2, tol)) || (naheV(a1, b2, tol) && naheV(b1, a2, tol));

// Je Tag dieselbe Geometrie in beiden Kernen
function gleich(a: Info, b: Info, was: string) {
  const tol = 1e-6;
  assert.ok(nahe(a.volumen, b.volumen, 1e-6 * Math.max(1, Math.abs(a.volumen))), `${was}: Volumen ${a.volumen} / ${b.volumen}`);
  assert.ok(naheV(a.min, b.min, tol) && naheV(a.max, b.max, tol), `${was}: Hülle`);
  assert.deepEqual([b.gueltig, b.koerper, b.flaechen.length, b.kanten.length], [a.gueltig, a.koerper, a.flaechen.length, a.kanten.length], `${was}: Zahl der Teile`);
  const fb = new Map(b.flaechen.map((f) => [f.tag, f]));
  for (const f of a.flaechen) {
    const g = fb.get(f.tag);
    assert.ok(g, `${was}: Flächen-Tag ${f.tag} fehlt`);
    assert.equal(g.typ, f.typ, `${was}: Fläche ${f.tag} Typ`);
    assert.ok(nahe(g.flaeche, f.flaeche, 1e-6 * Math.max(1, f.flaeche)), `${was}: Fläche ${f.tag} Inhalt ${f.flaeche} / ${g.flaeche}`);
    assert.ok(naheV(g.mitte, f.mitte, 1e-5), `${was}: Fläche ${f.tag} Schwerpunkt ${f.mitte} / ${g.mitte}`);
  }
  const kb = new Map(b.kanten.map((k) => [k.tag, k]));
  for (const k of a.kanten) {
    const g = kb.get(k.tag);
    assert.ok(g, `${was}: Kanten-Tag ${k.tag} fehlt`);
    assert.equal(g.typ, k.typ, `${was}: Kante ${k.tag} Typ`);
    assert.ok(nahe(g.laenge, k.laenge, 1e-6 * Math.max(1, k.laenge)), `${was}: Kante ${k.tag} Länge`);
    assert.ok(endenGleich(k.a, k.b, g.a, g.b, 1e-6), `${was}: Kante ${k.tag} Endpunkte`);
  }
  assert.equal(new Set(a.flaechen.map((f) => f.tag)).size, a.flaechen.length, `${was}: Flächen-Tags eindeutig`);
}

// Körper mit unterscheidbaren Flächen: nichts ist symmetrisch genug, dass vertauschte Tags gleiche Geometrie träfen
async function koerper(k: KernV2): Promise<[string, Handle][]> {
  const quader = async (ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
  const zyl = async (basis: Vec3, radius: number, hoehe: number) => (await k.anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
  const aus: [string, Handle][] = [];
  const q = await quader([0, 0, 0], [31, 19, 11]);
  aus.push(["Quader 31×19×11", q]);
  const q2 = await quader([0, 0, 0], [31, 19, 11]);
  const oben = (await k.anfrage("info", { handle: q2 })).kanten.filter((e) => nahe(e.mitte[2], 11, 1e-9)).map((e) => e.tag);
  aus.push(["Quader mit Rundung r 2 oben", (await k.anfrage("rundung", { koerper: q2, kanten: oben, radius: 2 })).koerper]);
  const q3 = await quader([0, 0, 0], [40, 26, 12]);
  const loch = await zyl([9, 7, -1], 3.5, 14);
  const loch2 = await zyl([27, 17, -1], 2.25, 14);
  aus.push(["Platte mit zwei Bohrungen", (await k.anfrage("boolean", { art: "abziehen", ziel: q3, werkzeuge: [loch, loch2] })).koerper]);
  const q4 = await quader([0, 0, 0], [20, 14, 8]);
  const kanten = (await k.anfrage("info", { handle: q4 })).kanten.filter((e) => nahe(e.mitte[0], 0, 1e-9) && nahe(e.mitte[2], 8, 1e-9)).map((e) => e.tag);
  aus.push(["Quader mit Fase 1,5", (await k.anfrage("fase", { koerper: q4, kanten, breite: 1.5 })).koerper]);
  aus.push(["Kugel r 7", (await k.anfrage("primitiv", { def: { art: "kugel", mitte: [3, 4, 5], radius: 7 } })).koerper]);
  return aus;
}

await test("nativ → WASM (brep-bin): Volumen, Hülle und jede Fläche und Kante unter demselben Tag", async () => {
  for (const [name, h] of await koerper(nativ)) {
    const vorher = await nativ.anfrage("info", { handle: h });
    const s = await nativ.anfrage("schreiben", { handle: h });
    assert.equal(s.format, "brep-bin", "der native Kern schreibt brep-bin");
    const gelesen = await wasm.anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags });
    gleich(vorher, await wasm.anfrage("info", { handle: gelesen.handle }), name);
    // und zurück: was der WASM-Kern davon schreibt (brep-text), liest der native wieder mit denselben Tags
    const t = await wasm.anfrage("schreiben", { handle: gelesen.handle });
    assert.equal(t.format, "brep-text");
    const zurueck = await nativ.anfrage("lesen", { daten: t.daten, format: t.format, flaechenTags: t.flaechenTags, kantenTags: t.kantenTags });
    gleich(vorher, await nativ.anfrage("info", { handle: zurueck.handle }), `${name} (zurück)`);
  }
});

await test("WASM → nativ (brep-text): dasselbe in der anderen Richtung", async () => {
  for (const [name, h] of await koerper(wasm)) {
    const vorher = await wasm.anfrage("info", { handle: h });
    const s = await wasm.anfrage("schreiben", { handle: h });
    const gelesen = await nativ.anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags });
    gleich(vorher, await nativ.anfrage("info", { handle: gelesen.handle }), name);
  }
});

await test("WASM liest brep-bin streng: Beschädigtes und falsche Tag-Zahlen werden abgelehnt, nichts bleibt liegen", async () => {
  const q = (await nativ.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
  const s = await nativ.anfrage("schreiben", { handle: q });
  const vorher = (await wasm.anfrage("status", {})).handles;
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? "fehler");
  for (const anteil of [0, 0.1, 0.5, 0.9]) {
    const daten = s.daten.slice(0, Math.floor(s.daten.byteLength * anteil));
    assert.equal(await code(wasm.anfrage("lesen", { daten, format: "brep-bin", flaechenTags: s.flaechenTags, kantenTags: s.kantenTags })), "ungueltige_eingabe", `abgeschnitten bei ${anteil}`);
  }
  assert.equal(await code(wasm.anfrage("lesen", { daten: new TextEncoder().encode("kein BRep"), format: "brep-bin" })), "ungueltige_eingabe");
  assert.equal(await code(wasm.anfrage("lesen", { daten: s.daten, format: "brep-bin", flaechenTags: s.flaechenTags!.slice(1), kantenTags: s.kantenTags })), "ungueltige_eingabe");
  assert.equal(await code(wasm.anfrage("lesen", { daten: s.daten, format: "brep-xml" as never })), "nicht_unterstuetzt");
  assert.equal((await wasm.anfrage("status", {})).handles, vorher, "abgelehntes Lesen hinterlässt kein Handle");
  // ohne Tags gelesen: frische, eindeutige Tags
  const ohne = await wasm.anfrage("lesen", { daten: s.daten, format: "brep-bin" });
  const i = await wasm.anfrage("info", { handle: ohne.handle });
  assert.equal(i.volumen > 5999.999 && i.volumen < 6000.001, true);
  assert.equal(new Set([...i.flaechen, ...i.kanten].map((x) => x.tag)).size, i.flaechen.length + i.kanten.length);
});

console.log(`kern-kreuz-test: ${n}/${n} grün`);
process.exit(0);
