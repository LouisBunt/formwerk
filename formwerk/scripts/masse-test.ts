// Maße am Objekt – bearbeiten.mass gegen den Kern, wie per Fern bedient („breite=60“, „anker=min“, „fertig“)
// bzw. wie das Etikett ({id, achse, wert, anker}). Sollwerte analytisch:
//   1. Quader-Erzeuger 40×20×10 (0…40): Breite 60 → x −10…50, V 12 000; Alt (Anker min) → x 0…60; Höhe 15 → z 0…15
//   2. Flache Platte 40×20×10 mit Bohrung Ø 6 mittig: Breite 50 → x −5…45, Bohrung bei x = 20, V = 10 000 − 90π;
//      Höhe 12 → V = 9 600 − 108π
//   3. Kugel r 10: Breite 30 → r 15, V = 4 500π
//   4. Netz-Würfel 20: Breite 30 → ×1,5, V 27 000
//   5. Gedrehter Quader (30° um Z) → Regel 3 (gleichmäßig) mit Hinweis
//   6. Gridfinity 2×1: Breite +40 → nx 3
//   7. Etikettenwahl: Kamera iso von vorn rechts → Breite an der Kante y = min, z = min
//   node scripts/masse-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { projektLesen } from "../src/app/projekt.ts";
import { k, kernSetzen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { SKRIPTE, skriptAnmelden } from "../src/befehle/skript.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { bearbeitenAnmelden } from "../src/erzeuger/bearbeiten.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { achsTreu, ankerVerschiebung, eckenTreu, erzeugerParameter, etikettenKanten, wandVersatz } from "../src/werkzeuge/masse.ts";
import { anwenden, drehung, matMal } from "../src/werkzeuge/mathe.ts";
import { starten } from "../src/befehle/rahmen.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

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
bohrungAnmelden();
await zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
bearbeitenAnmelden();
skriptAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
erzeugerMethodenAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();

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
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "masse-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const befehl = async (id: string, antworten: string[], objekte?: string[]) => {
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id, antworten, ...(objekte && { auswahl: { objekte, teile: [] } }) });
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r).slice(0, 400)}`);
  assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
  return r;
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as SzObjekt;
const geo = async (id: string) => (await objektGeometrie(objekt(id)))!;
const neu = async () => rufen("projekt.neu", { verwerfen: true });
// wie das Etikett: Befehl mit {id, achse, wert, anker} ohne Fragen
const etikett = async (id: string, achse: "x" | "y" | "z", wert: number, anker?: "mitte" | "min" | "max") => {
  meldung.value = null;
  const r = await starten("bearbeiten.mass", { parameter: { id, achse, wert, ...(anker && { anker }) } });
  assert.equal(r.status, "fertig", JSON.stringify(r));
};

await test("Reine Helfer: achsTreu, erzeugerParameter (Schritt 42), wandVersatz, ankerVerschiebung", () => {
  assert.deepEqual(achsTreu([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]), { lokal: { x: "x", y: "y", z: "z" }, s: 1 });
  assert.deepEqual(achsTreu([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])?.lokal, { x: "y", y: "x", z: "z" }); // 90° um Z
  assert.equal(achsTreu(drehung([0, 0, 1], 30)), null);
  assert.deepEqual(erzeugerParameter({ x: { param: "nx", faktor: 1 / 42, schritt: 42 } }, { nx: 2 }, "x", 40), { nx: 3 });
  assert.deepEqual(erzeugerParameter({ x: { param: "nx", faktor: 1 / 42, schritt: 42 } }, { nx: 2 }, "x", 20), { nx: 2 });
  assert.deepEqual(erzeugerParameter({ x: { param: "radius", faktor: 0.5 } }, { radius: 10 }, "x", 10), { radius: 15 });
  assert.equal(erzeugerParameter({ x: { param: "radius", faktor: 0.5 } }, { radius: 10 }, "z", 10), null);
  assert.deepEqual(wandVersatz("mitte", 10, { min: true, max: true }), { min: 5, max: 5 });
  assert.deepEqual(wandVersatz("mitte", 10, { min: false, max: true }), { min: 0, max: 10 });
  assert.deepEqual(wandVersatz("min", 10, { min: true, max: true }), { min: 0, max: 10 });
  assert.deepEqual(wandVersatz("max", 10, { min: true, max: true }), { min: 10, max: 0 });
  assert.equal(wandVersatz("mitte", 10, { min: false, max: false }), null);
  naheVec(ankerVerschiebung({ min: [0, 0, 0], max: [40, 20, 10] }, { min: [-10, -10, 0], max: [50, 30, 10] }, "x", "min"), [10, 0, 0]);
});

await test("7. Etikettenwahl: Kamera iso von vorn rechts → Breite an y = min, z = min; Tiefe an x = max; Höhe an (max, min)", () => {
  const e = etikettenKanten({ min: [0, 0, 0], max: [40, 20, 10] }, [150, -200, 150]);
  assert.deepEqual(e.x, [[0, 0, 0], [40, 0, 0]]);
  assert.deepEqual(e.y, [[40, 0, 0], [40, 20, 0]]);
  assert.deepEqual(e.z, [[40, 0, 0], [40, 0, 10]]);
});

await test("1. Quader-Erzeuger 40×20×10: Breite 60 → x −10…50, V 12 000, parametrisch; Anker min → x 0…60; Höhe 15 → z 0…15", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const r = await befehl("bearbeiten.mass", ["breite=60"], [id]);
  assert.deepEqual(r.geaendert, [id]);
  let g = await geo(id);
  naheVec(g.min, [-10, 0, 0]);
  naheVec(g.max, [50, 20, 10]);
  nahe(g.volumen, 12000);
  const o = objekt(id);
  assert.equal(o.art === "koerper" && o.erzeuger?.parameter.breite, 60, "parametrisch: breite 60");
  rueckgaengig();
  naheVec((await geo(id)).max, [40, 20, 10]);
  // Alt am Etikett: die linke Seite bleibt
  await etikett(id, "x", 60, "min");
  g = await geo(id);
  naheVec(g.min, [0, 0, 0]);
  naheVec(g.max, [60, 20, 10]);
  rueckgaengig();
  await etikett(id, "z", 15);
  g = await geo(id);
  naheVec(g.min, [0, 0, 0]);
  naheVec(g.max, [40, 20, 15]);
  assert.match(zustand.peek().szene.objekte.get(id)!.name, /Quader/);
});

await test("2. Flache Platte mit Bohrung Ø 6: Breite 50 → x −5…45, Bohrung bei x = 20, V = 10 000 − 90π; Höhe 12 → 9 600 − 108π", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  // Durchgang M5 mittel 5,5 + Zugabe 0,5 = Ø 6 – die Bohrung macht die Platte flach
  await befehl("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@20,10,10", "fertig"]);
  assert.equal((objekt(id) as Extract<SzObjekt, { art: "koerper" }>).erzeuger, undefined);
  nahe((await geo(id)).volumen, 8000 - 90 * Math.PI);
  await befehl("bearbeiten.mass", ["breite=50"], [id]);
  const g = await geo(id);
  naheVec(g.min, [-5, 0, 0]);
  naheVec(g.max, [45, 20, 10]);
  nahe(g.volumen, 10000 - 90 * Math.PI);
  const o = objekt(id) as Extract<SzObjekt, { art: "koerper" }>;
  const zyl = (await k().anfrage("info", { handle: o.handle })).flaechen.find((f) => f.typ === "zylinder")!;
  nahe(zyl.achse!.punkt[0] + o.platzierung[12], 20); // Achse bei x = 20 (Welt)
  rueckgaengig();
  await befehl("bearbeiten.mass", ["hoehe=12"], [id]);
  nahe((await geo(id)).volumen, 9600 - 108 * Math.PI);
  naheVec((await geo(id)).max, [40, 20, 12]);
});

await test("3. Kugel r 10: Breite 30 → r 15, V = 4 500π (parametrisch, Mitte bleibt in x/y)", async () => {
  await neu();
  const id = (await befehl("koerper.kugel", ["@0,0,0", "10"])).neu[0];
  await befehl("bearbeiten.mass", ["breite=30"], [id]);
  const g = await geo(id);
  nahe(g.volumen, 4500 * Math.PI, 1e-5);
  naheVec(g.min.slice(0, 2), [-15, -15], 1e-5);
  const o = objekt(id) as Extract<SzObjekt, { art: "koerper" }>;
  assert.equal(o.erzeuger?.parameter.radius, 15);
});

await test("4. Netz-Würfel 20: Breite 30 → ×1,5, V 27 000 (immer gleichmäßig), Hinweis", async () => {
  await neu();
  const ECK = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]];
  const D = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const id = await netzAnlegen("Würfel", new Float32Array(D.flatMap((t) => t.flatMap((i) => ECK[i]))));
  await befehl("bearbeiten.mass", ["breite=30"], [id]);
  // Netz in Weltlage: Volumen über die Dreiecke (Tetraeder zum Ursprung), Hülle über die Punkte
  const o = objekt(id) as Extract<SzObjekt, { art: "netz" }>;
  const q = o.netz.positionen, ix = o.netz.indizes;
  const w = (i: number) => anwenden(o.platzierung, [q[3 * i], q[3 * i + 1], q[3 * i + 2]]);
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [w(ix[t]), w(ix[t + 1]), w(ix[t + 2])];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  nahe(v, 27000, 1e-6);
  const ps = Array.from({ length: q.length / 3 }, (_, i) => w(i));
  naheVec([0, 1, 2].map((j) => Math.min(...ps.map((p) => p[j]))), [-5, -5, 0]);
  naheVec([0, 1, 2].map((j) => Math.max(...ps.map((p) => p[j]))), [25, 25, 30]);
  assert.match(meldung.peek()?.text ?? "", /^Netzkörper skaliert gleichmäßig ×1,5/);
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test("4b. Maße an etwas anderem als Körper oder Netzkörper: die Werkstatt sagt „Netzkörper“ wie bisher, „Geführt“ „STL-Teil“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  await neu();
  const kurve = (await befehl("kurven.kreis", ["@0,0,0", "5"])).neu[0];
  try {
    anordnungSetzen("werkstatt");
    await assert.rejects(befehl("bearbeiten.mass", ["breite=30"], [kurve]), /Maße gibt es für Körper und Netzkörper/);
    await assert.rejects(befehl("bearbeiten.mass", ["breite=30"], []), /Genau ein Objekt wählen \(Körper oder Netzkörper\)/);
    anordnungSetzen("gefuehrt");
    await assert.rejects(befehl("bearbeiten.mass", ["breite=30"], [kurve]), /Maße gibt es für Körper und STL-Teile/);
    await assert.rejects(befehl("bearbeiten.mass", ["breite=30"], []), /Genau ein Objekt wählen \(Körper oder STL-Teil\)/);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Anordnung „Geführt“: die Regel eines Teils mit Maßen heißt „Maße des Teils ändern“ – die Werkstatt behält „parametrisch (Erzeuger)“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
  const { erzeugerRegel } = await import("../src/werkzeuge/masse.ts");
  try {
    anordnungSetzen("werkstatt");
    assert.equal(erzeugerRegel(), "parametrisch (Erzeuger)");
    anordnungSetzen("gefuehrt");
    assert.equal(erzeugerRegel(), "Maße des Teils ändern");
    assert.deepEqual(fachwoerterIn(erzeugerRegel()), []);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("5. Gedrehter Quader (30° um Z): Regel 3 – gleichmäßig skaliert mit Hinweis „keine ebene Wand“", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["bezug=mitte", "@0,0,0", "40 20", "10"])).neu[0];
  await befehl("transform.drehen", ["30"], [id]);
  const g0 = await geo(id);
  const b0 = g0.max[0] - g0.min[0];
  await befehl("bearbeiten.mass", [`breite=${b0 * 1.25}`], [id]);
  const g = await geo(id);
  nahe(g.volumen, 8000 * 1.25 ** 3, 1e-6);
  nahe(g.max[0] - g.min[0], b0 * 1.25);
  assert.match(meldung.peek()?.text ?? "", /keine ebene Wand – skaliert gleichmäßig ×1,25/);
});

await test("5b. Kugel r 10, 45° um Z gedreht: Welt-Hülle exakt 20 (nicht 20·√2) – Breite 30 → ×1,5, Breite 30, V = 4 500π", async () => {
  await neu();
  const id = (await befehl("koerper.kugel", ["@0,0,0", "10"])).neu[0];
  await befehl("transform.drehen", ["45"], [id]);
  // exakte Welt-Hülle: eingebacken gemessen (objektGeometrie nimmt die Ecken der lokalen Hülle – bei Drehung zu groß)
  const exakt = async () => {
    const o = objekt(id) as Extract<SzObjekt, { art: "koerper" }>;
    const h = (await k().anfrage("einbacken", { handle: o.handle, matrix: o.platzierung })).handle;
    const i = await k().anfrage("info", { handle: h });
    await k().anfrage("freigeben", { handles: [h] });
    return i;
  };
  const g0 = await exakt();
  nahe(g0.max[0] - g0.min[0], 20, 1e-6);
  await befehl("bearbeiten.mass", ["breite=30"], [id]);
  const g = await exakt();
  nahe(g.max[0] - g.min[0], 30, 1e-6);
  nahe(g.volumen, 4500 * Math.PI, 1e-5);
  assert.match(meldung.peek()?.text ?? "", /skaliert gleichmäßig ×1,5/);
  assert.equal(eckenTreu((objekt(id) as Extract<SzObjekt, { art: "koerper" }>).platzierung), false);
  assert.equal(eckenTreu(drehung([0, 0, 1], 90)), true); // 90°: Achsen auf Achsen
});

await test("6. Gridfinity-Behälter 2×1: Breite +40 → nx 3 (Raster 42)", async () => {
  await neu();
  const id = (await befehl("gridfinity.behaelter", ["nx=2", "ny=1", "fertig"])).neu[0];
  const o = objekt(id) as Extract<SzObjekt, { art: "koerper" }>;
  assert.equal(o.erzeuger?.parameter.nx, 2);
  const g0 = await geo(id);
  await befehl("bearbeiten.mass", [`breite=${g0.max[0] - g0.min[0] + 40}`], [id]);
  assert.equal((objekt(id) as Extract<SzObjekt, { art: "koerper" }>).erzeuger?.parameter.nx, 3);
  const g = await geo(id);
  nahe(g.max[0] - g.min[0] - (g0.max[0] - g0.min[0]), 42, 1e-6);
});

await test("Neues Maß ≤ 0 → abgelehnt; Skript-Hilfe bearbeiten.mass mit den Beispielen 1 bis 4", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const r = await rufen("befehl.ausfuehren", { id: "bearbeiten.mass", antworten: ["breite=0"], auswahl: { objekte: [id], teile: [] } }).catch((e) => ({ status: "fehler", text: String(e) }));
  assert.notEqual((r as { status: string }).status, "fertig");
  const s = SKRIPTE["bearbeiten.mass"];
  assert.ok(s && s.beispiele.length >= 4);
  void matMal;
  void ([0, 0, 0] as Vec3);
});

// 1.1.1: Maßobjekt, dessen Bezug es nicht mehr gibt (hier ein Flächen-Tag, den der Körper nicht trägt). Die Prüfung beim
// Schreiben lehnte es ab – auch projekt.speichern der Fernsteuerung (_intern.projektDaten → _intern.projektGespeichert)
// scheiterte. Jetzt bleibt es aus der Datei und steht als Warnung in der Meldungszeile.
await test("Fern-Speichern mit einem Maß ohne Bezug: geht, zählt die geschriebenen Objekte, warnt in der Meldungszeile; die Szene behält das Maß – ohne es keine Warnung", async () => {
  await neu();
  const id = (await befehl("koerper.quader", ["@0,0,0", "40 20", "10"])).neu[0];
  const vor = zustand.peek();
  const mass = { id: "mWeg", name: "Breite alt", art: "mass", massArt: "abstand", wert: 40, ziele: [{ objekt: id, tag: 987654 }, { objekt: id, punkt: [0, 0, 0] }], position: [0, 0, 20], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false } as SzObjekt;
  uebernehmen("Maß", { szene: { ...vor.szene, objekte: new Map([...vor.szene.objekte, ["mWeg", mass]]) }, auswahl: vor.auswahl });
  type Daten = { daten: Uint8Array; objekte: number; marke: number };
  const d = await rufen<Daten>("_intern.projektDaten", { params: {} }); // scheiterte: „mWeg: Tag 987654 gibt es an … nicht“
  assert.equal(d.objekte, 1, "gezählt wird, was in der Datei steht");
  assert.deepEqual([...(await projektLesen(d.daten, { verlauf: false })).objekte.keys()], [id]);
  meldung.value = null;
  await rufen("_intern.projektGespeichert", { pfad: "/tmp/formwerk-masse-test.3mf", marke: d.marke });
  assert.deepEqual(meldung.peek(), { text: "1 Maß ohne Bezug wurde nicht gespeichert: „Breite alt“", art: "warnung" });
  assert.ok(zustand.peek().szene.objekte.has("mWeg"), "die Szene im Programm bleibt");
  assert.ok(rueckgaengig());
  assert.ok(!zustand.peek().szene.objekte.has("mWeg"));
  const d2 = await rufen<Daten>("_intern.projektDaten", { params: {} });
  assert.equal(d2.objekte, 1);
  meldung.value = null;
  await rufen("_intern.projektGespeichert", { pfad: "/tmp/formwerk-masse-test.3mf", marke: d2.marke });
  assert.equal(meldung.peek(), null);
  await neu();
});

console.log(`\nAlle ${n} Maß-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
