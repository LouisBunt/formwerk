// Spiegeln und Muster – gegen den Kern, wie per Fern bedient. Sollwerte analytisch:
// Spiegeln
//   1. L-Profil (0,0)…(30,20) hochgezogen 10, an X durch x = 15, kopie=aus → Ecke (5, 20) ↦ (25, 20), V 2 250, det −1
//   2. Ohne Angabe (Standard Kopie) an der Fläche bei x = 0 → Original bleibt, Kopie-Hülle x −30 … 0
//   3. STL-Export des gespiegelten Körpers: Volumen > 0 (Windung gedreht), 0 offene Kanten
//   4. Erzeuger → gesperrt mit Grund
// Muster
//   1. Quader 10×10×5, linear X, 4 × 15 → 4 Körper, Hülle x 0 … 55, Gruppe „Muster 1“
//   2. Abstand 10 + vereinen → 1 Körper, V 2 000, 6 Flächen
//   3. Würfel 10 mit Mitte (20, 0, 5), Kreis um Z durch (0, 0), 6 × 360 → Mitte der Kopie 3 = (−20, 0, 5) exakt
//   4. 3 × 90° → Schritte 45°; Anzahl 201 → abgelehnt
//   node scripts/anordnen-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { geschlossenheit } from "../src/analyse/netz.ts";
import { kernSetzen, rueckgaengig, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { SKRIPTE, skriptAnmelden } from "../src/befehle/skript.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { bearbeitbar } from "../src/erzeuger/registry.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { musterMatrizen, musterSchritt, spiegelMatrix } from "../src/werkzeuge/anordnen.ts";
import { exportDaten } from "../src/werkzeuge/export.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";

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
(await import("../src/app/regionen.ts")).regionenStarten();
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
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-6) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol), `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "anordnen-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const befehl = async (id: string, antworten: string[], objekte?: string[]) => {
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id, antworten, ...(objekte && { auswahl: { objekte, teile: [] } }) });
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r).slice(0, 400)}`);
  assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
  return r;
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "koerper" }>;
const geo = async (id: string) => (await objektGeometrie(objekt(id)))!;
const neu = async () => rufen("projekt.neu", { verwerfen: true });
const det = (m: readonly number[]) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

// L-Profil 30 × 20, Schenkel 5, hochgezogen 10 (Fläche 30·5 + 5·15 = 225, V 2 250)
async function lProfil(): Promise<string> {
  await befehl("kurven.polylinie", ["@0,0,0", "@30,0,0", "@30,5,0", "@5,5,0", "@5,20,0", "@0,20,0", "@0,0,0"]);
  const r = await befehl("koerper.hochziehen", ["10"]);
  return r.neu[0];
}

await test("Reine Helfer: spiegelMatrix an x = 15 (det −1, (5,20,0) ↦ (25,20,0)); Muster-Schritte 360/6 = 60°, 90/(3−1) = 45°", () => {
  const s = spiegelMatrix([1, 0, 0], [15, 0, 0]);
  assert.deepEqual(anwenden(s, [5, 20, 0]), [25, 20, 0]);
  assert.equal(det(s), -1);
  assert.equal(musterSchritt(360, 6), 60);
  assert.equal(musterSchritt(90, 3), 45);
  const k = musterMatrizen({ art: "kreis", achse: [0, 0, 1], punkt: [0, 0, 0], winkel: 360, anzahl: 6 });
  assert.equal(k.length, 5);
  assert.deepEqual(anwenden(k[2], [20, 0, 5]), [-20, 0, 5], "Kopie 3 exakt (gesäubert)");
});

await test("Spiegeln 1: L-Profil an X durch x = 15, kopie=aus → (5, 20) ↦ (25, 20), V 2 250, det −1, ein Schritt", async () => {
  await neu();
  const id = await lProfil();
  nahe((await geo(id)).volumen, 2250);
  const vorher = zustand.peek().szene;
  await befehl("transform.spiegeln", ["ebene=x", "kopie=aus", "fertig"], [id]);
  const o = objekt(id);
  assert.equal(det(o.platzierung), -1);
  naheVec(anwenden(o.platzierung, [5, 20, 0]), [25, 20, 0]);
  nahe((await geo(id)).volumen, 2250);
  assert.equal([...zustand.peek().szene.objekte.values()].filter((x) => x.art === "koerper").length, 1);
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
});

await test("Spiegeln 2: Standard Kopie an der Fläche bei x = 0 → Original bleibt, Kopie-Hülle x −30 … 0", async () => {
  await neu();
  const id = await lProfil();
  const r = await befehl("transform.spiegeln", ["@0,10,5", "fertig"], [id]);
  assert.equal(r.neu.length, 1);
  const g = await geo(r.neu[0]);
  naheVec(g.min, [-30, 0, 0]);
  naheVec(g.max, [0, 20, 10]);
  naheVec((await geo(id)).min, [0, 0, 0]);
  assert.deepEqual(zustand.peek().auswahl.objekte, r.neu, "die Kopie ist gewählt");
});

await test("Spiegeln 3: STL des gespiegelten Körpers – Volumen > 0 (Windung gedreht), 0 offene Kanten", async () => {
  const s = [...zustand.peek().szene.objekte.values()].filter((x) => x.art === "koerper");
  const gespiegelt = s.find((x) => det(x.platzierung) < 0)!;
  const d = await exportDaten("stl", [gespiegelt]);
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nT = dv.getUint32(80, true);
  const pos = new Float32Array(nT * 9);
  let v = 0;
  for (let i = 0; i < nT; i++) {
    const f = (j: number) => dv.getFloat32(84 + 50 * i + 4 * j, true);
    const [a, b, c] = [[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]];
    for (let j = 0; j < 9; j++) pos[9 * i + j] = [...a, ...b, ...c][j];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  assert.ok(v > 0, `Volumen ${v}`);
  nahe(v, 2250, 1e-3);
  const idx = Uint32Array.from({ length: nT * 3 }, (_, i) => i);
  assert.equal(geschlossenheit(pos, idx).offeneKanten, 0);
});

await test("Spiegeln 4: Quader-Erzeuger gespiegelt → gesperrt mit Grund (das Original der Kopie nicht)", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "20 10", "5"])).neu[0];
  const r = await befehl("transform.spiegeln", ["ebene=x", "fertig"], [id]);
  assert.ok(bearbeitbar(objekt(id)).ok, "Original bleibt bearbeitbar");
  const b = bearbeitbar(objekt(r.neu[0]));
  assert.equal(b.ok, false);
  assert.match((b as { grund: string }).grund, /gespiegelt/);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test("Meldungen zu Netzkörpern: ohne Auswahl, Schale, Muster mit Vereinen – die Werkstatt sagt „Netzkörper“ wie bisher, „Geführt“ „STL-Teil“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  await neu();
  const netz = await netzAnlegen("Würfel", new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]));
  const text = async (id: string, antworten: string[], objekte?: string[]) => {
    try {
      await rufen("befehl.ausfuehren", { id, antworten, ...(objekte && { auswahl: { objekte, teile: [] } }) });
    } catch (e) {
      const d = (e as { daten?: { text?: string } }).daten;
      return d?.text ?? (e as Error).message;
    }
    return assert.fail(`${id}: hätte ablehnen müssen`);
  };
  const texte = async () => [
    await text("transform.spiegeln", ["ebene=x", "fertig"], []),
    await text("transform.muster", ["art=linear", "richtung=x", "anzahl=2", "abstand=15", "vereinen=an", "fertig"], [netz]),
    await text("bearbeiten.schale", ["2"], [netz]),
  ];
  try {
    anordnungSetzen("werkstatt");
    assert.deepEqual(await texte(), [
      "Erst Objekte auswählen (Körper, Netzkörper, Kurven)",
      "Netzkörper vereinen: über Netz-Boolean (erst Kopien, dann Netz → Boolean)",
      "Netzkörper: Schale geht nur mit Körpern",
    ]);
    anordnungSetzen("gefuehrt");
    assert.deepEqual(await texte(), [
      "Erst Objekte auswählen (Körper, STL-Teile, Kurven)",
      "STL-Teile vereinen: erst die Kopien anlegen, dann die STL-Teile verbinden (Befehl „STL-Teile verbinden oder abziehen“)",
      "STL-Teil: Schale geht nur mit Körpern",
    ]);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Anordnung „Geführt“: Spiegeln und Muster sagen Hilfsebene, änderbare Maße und „STL-Teile verbinden oder abziehen“ – die Werkstatt behält Konstruktionsebene, Erzeuger und Netz-Boolean", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
  const { musterKopienHinweis, spiegelEbeneHinweis } = await import("../src/werkzeuge/anordnen.ts");
  const stl = async () => {
    await neu();
    const netz = await netzAnlegen("Würfel", new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]));
    try {
      await rufen("befehl.ausfuehren", { id: "transform.muster", antworten: ["art=linear", "richtung=x", "anzahl=2", "abstand=15", "vereinen=an", "fertig"], auswahl: { objekte: [netz], teile: [] } });
    } catch (e) {
      return (e as { daten?: { text?: string } }).daten?.text ?? (e as Error).message;
    }
    return assert.fail("hätte ablehnen müssen");
  };
  try {
    anordnungSetzen("werkstatt");
    assert.equal(spiegelEbeneHinweis(), "Eine ebene Fläche oder Konstruktionsebene anklicken – oder X/Y/Z");
    assert.equal(musterKopienHinweis(), "n − 1 Kopien in einer Gruppe (Erzeuger bleiben parametrisch)");
    assert.equal(await stl(), "Netzkörper vereinen: über Netz-Boolean (erst Kopien, dann Netz → Boolean)");
    anordnungSetzen("gefuehrt");
    const texteGefuehrt = [spiegelEbeneHinweis(), musterKopienHinweis(), await stl()];
    assert.deepEqual(texteGefuehrt, [
      "Eine ebene Fläche oder Hilfsebene anklicken – oder X/Y/Z",
      "n − 1 Kopien in einer Gruppe (die Maße der Kopien bleiben änderbar)",
      "STL-Teile vereinen: erst die Kopien anlegen, dann die STL-Teile verbinden (Befehl „STL-Teile verbinden oder abziehen“)",
    ]);
    assert.deepEqual(texteGefuehrt.flatMap((t) => fachwoerterIn(t).map((f) => f.treffer)), [], "kein Fachwort in „Geführt“");
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Muster 1: Quader 10×10×5 linear X 4 × 15 → 4 Körper, Hülle x 0 … 55, Gruppe „Muster 1“", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "10 10", "5"])).neu[0];
  const r = await befehl("transform.muster", ["art=linear", "richtung=x", "anzahl=4", "abstand=15", "fertig"], [id]);
  assert.equal(r.neu.length, 3);
  const koerper = [...zustand.peek().szene.objekte.values()].filter((x) => x.art === "koerper");
  assert.equal(koerper.length, 4);
  const max = Math.max(...(await Promise.all(koerper.map(async (x) => (await geo(x.id)).max[0]))));
  const min = Math.min(...(await Promise.all(koerper.map(async (x) => (await geo(x.id)).min[0]))));
  assert.deepEqual([min, max], [0, 55]);
  const g = zustand.peek().szene.gruppen.find((x) => x.name === "Muster 1");
  assert.ok(g, "Gruppe Muster 1");
  for (const k of r.neu) assert.equal(objekt(k).gruppe, g!.id);
  for (const k of r.neu) assert.ok(bearbeitbar(objekt(k)).ok, "Kopien bleiben parametrisch");
});

await test("Muster 2: Abstand 10 + vereinen → 1 Körper, V 2 000, 6 Flächen", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "10 10", "5"])).neu[0];
  const r = await befehl("transform.muster", ["art=linear", "richtung=x", "anzahl=4", "abstand=10", "vereinen=an", "fertig"], [id]);
  assert.deepEqual([r.neu.length, r.geaendert], [0, [id]]);
  const g = await geo(id);
  nahe(g.volumen, 2000);
  assert.equal(g.flaechenAnzahl, 6);
  assert.equal(objekt(id).erzeuger, undefined, "flach");
});

await test("Muster 3/4: Würfel (Mitte (20,0,5)) im Kreis um Z durch (0,0), 6 × 360 → Kopie 3 mittig (−20, 0, 5) exakt; 3 × 90° → 45°; 201 → abgelehnt", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@15,-5,0", "10 10", "10"])).neu[0];
  const r = await befehl("transform.muster", ["art=kreis", "achse=z", "@0,0,0", "anzahl=6", "winkel=360", "fertig"], [id]);
  assert.equal(r.neu.length, 5);
  const k3 = objekt(r.neu[2]);
  assert.deepEqual(anwenden(k3.platzierung, [0, 0, 5]), [-20, 0, 5]); // Rahmen an der Grundflächen-Mitte (lokal 0,0)
  await neu();
  const w = (await befehl("koerper.quader", ["@15,-5,0", "10 10", "10"])).neu[0];
  const r2 = await befehl("transform.muster", ["art=kreis", "achse=z", "@0,0,0", "anzahl=3", "winkel=90", "fertig"], [w]);
  const winkel = r2.neu.map((x) => Math.round((Math.atan2(objekt(x).platzierung[1], objekt(x).platzierung[0]) * 180) / Math.PI * 1e9) / 1e9);
  assert.deepEqual(winkel, [45, 90]);
  const zuviel = await rufen("befehl.ausfuehren", { id: "transform.muster", antworten: ["anzahl=201", "fertig"], auswahl: { objekte: [w], teile: [] } }).catch((e) => ({ status: "fehler", text: String(e) }));
  assert.notEqual((zuviel as { status: string }).status, "fertig");
  assert.match(JSON.stringify(zuviel), /200/);
});

await test("Tasten: Spiegeln und Muster belegen keine reservierte Taste (x/y/z kommen als Achse)", async () => {
  const { abbrechen, anforderung, anforderungsTasten, starten } = await import("../src/befehle/rahmen.ts");
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "10 10", "5"])).neu[0];
  const { uebernehmen } = await import("../src/app/zustand.ts");
  for (const b of ["transform.spiegeln", "transform.muster"]) {
    uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: [id], teile: [] } }, true);
    const lauf = starten(b);
    for (let i = 0; i < 500 && !anforderung.peek(); i++) await new Promise((r) => setTimeout(r, 2));
    const f = anforderung.peek()!;
    assert.ok(f, b);
    assert.doesNotThrow(() => anforderungsTasten(f), b);
    if (b === "transform.spiegeln") assert.equal(f.achsen, true);
    abbrechen("nutzer");
    await lauf;
  }
});

await test("Skript-Hilfen: Spiegeln (Kopie, an Ort und Stelle, Fläche), Muster (linear, Kreis), Schale – je mit Hülle bzw. Volumen", () => {
  for (const id of ["transform.spiegeln", "transform.muster", "bearbeiten.schale"]) {
    const s = SKRIPTE[id];
    assert.ok(s && s.beispiele.length >= 2, id);
    for (const b of s.beispiele) assert.ok(b.erwartet?.volumen !== undefined && b.erwartet.min && b.erwartet.max, `${id}: ${b.ergebnis}`);
  }
  assert.ok(SKRIPTE["transform.muster"].beispiele.some((b) => b.antworten.join("|") === "art=linear|richtung=x|anzahl=4|abstand=15|fertig"));
  assert.ok(SKRIPTE["transform.muster"].beispiele.some((b) => b.antworten.join("|") === "art=kreis|achse=z|@0,0,0|anzahl=6|winkel=360|fertig"));
  void ([0, 0, 0] as Vec3);
});

console.log(`\nAlle ${n} Anordnen-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
