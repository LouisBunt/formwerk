// Export schlicht: Exporteinheiten, Flach legen, Feinheit,
// Geschlossenheit je Teil, Hinweise aus den Einlagen („Pause bei Z …“ statt Slicer-XML), Netzkörper ohne ids, Fern
// export.datei, Export-Dialog. Rein (ohne Kern) und gegen den Kern (WASM und --kern=nativ). Sollwerte analytisch.
//   node scripts/export-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { geschlossenheit } from "../src/analyse/netz.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, laden, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { alleBeispiele } from "../src/befehle/skript.ts";
import { dreiMf, stlBinaer } from "../src/daten/dreimf.ts";
import { type EinheitObjekt, exportEinheiten, istPlatzhalter, stellungsMatrix } from "../src/daten/exporteinheiten.ts";
import type { Einlage } from "../src/daten/schema.ts";
import { FEINHEIT_QUALITAET } from "../src/export/formate.ts";
import { einlageLage, einlagenHalte, einlagenHinweise } from "../src/export/hinweise.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { AuswahlVorgabe, BefehlErgebnis, Ergebnis, Methode, SkriptBeispiel } from "../src/fern/protokoll.ts";
import { ausfuehren, paramsGeprueft } from "../src/fern/verteiler.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { netzObjekt } from "../src/netz/objekte.ts";
import { LEERE_AUSWAHL, leereSzene, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { boxNetz } from "../src/werkzeuge/ausschnitt-plan.ts";
import { EXPORT_ABSTAND, exportDaten, exportErstellen, exportKoerper, exportMeldung, NICHTS_ZU_EXPORTIEREN } from "../src/werkzeuge/export.ts";
import { drehung, EINS, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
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
const nahe = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

// Einlage: Magnettasche unter der Deckfläche (mitte auf der Fügefläche, Achse aus ihr heraus)
const magnet = (mitte: Vec3, unten: number, oben: number, extra: Partial<Einlage> = {}): Einlage => ({
  id: `m${Math.round(mitte[0] * 10)}_${Math.round(mitte[1] * 10)}`, art: "magnet", mitte, achse: [0, 0, 1], unten, oben, radius: 4.175, eingeschlossen: true, parameter: { text: "Magnete+Kleber 4x8x3" }, ...extra,
});

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("Einlage in Exportlage: senkrecht exakt; umgedreht; gekippt mit Hüllradius; Farbwechsel an mitte + oben·achse", () => {
  const e = magnet([20, 20, 10], -4.3, -0.8);
  const l = einlageLage(e, EINS);
  assert.ok(nahe(l.zOben, 9.2, 1e-12) && nahe(l.zUnten, 5.7, 1e-12) && !l.schraeg && nahe(l.achseZ, 1, 1e-12));
  // 180° um X: Fügefläche unten, Tasche von −9,2 … −5,7 relativ – mit z-Verschiebung 10 wieder 0,8 … 4,3
  const um = matMal(verschiebung([0, 0, 10]), drehung([1, 0, 0], 180));
  const u = einlageLage(e, um);
  assert.ok(nahe(u.zOben, 4.3, 1e-9) && nahe(u.zUnten, 0.8, 1e-9) && nahe(u.achseZ, -1, 1e-12));
  // 30° gekippt: Decke = max der Achsenenden + r·sin 30°
  const g = einlageLage({ ...e, mitte: [0, 0, 0] }, drehung([1, 0, 0], 30));
  const hoch = Math.max(-4.3, -0.8) * Math.cos(Math.PI / 6) + 4.175 * 0.5;
  assert.ok(nahe(g.zOben, hoch, 1e-9) && g.schraeg, `${g.zOben} ≠ ${hoch}`);
  const fw = einlageLage({ ...e, ereignis: "farbwechsel", unten: 0, oben: 2.5, mitte: [0, 0, 0] }, EINS);
  assert.ok(nahe(fw.zOben, 2.5, 1e-12));
});

await test("Hinweise aus Einlagen: nur eingeschlossene und Farbwechsel; gleiche Höhe zusammengefasst; je Teil eine Zeile „Pause bei Z … mm“", () => {
  const e = magnet([20, 20, 10], -4.3, -0.8);
  const halte = einlagenHalte([e, { ...e, id: "zwei", mitte: [5, 5, 10] }, { ...e, id: "offen", eingeschlossen: false }, { ...e, id: "fw", ereignis: "farbwechsel", eingeschlossen: false, unten: 0, oben: 0.6, mitte: [0, 0, 0], parameter: {} }], EINS, 0);
  assert.deepEqual(halte, [
    { art: "farbwechsel", z: 0.6, texte: [] },
    { art: "pause", z: 9.2, texte: ["Magnete+Kleber 4x8x3"] },
  ]);
  assert.deepEqual(einlagenHinweise("Kasten", [e, { ...e, id: "m2", parameter: {} }], EINS, 0), ["Kasten: Pause bei Z 9,2 mm (Magnete+Kleber 4x8x3 + Magnete einlegen)"]);
  assert.deepEqual(einlagenHinweise("Relief", [{ id: "fw", art: "farbwechsel", ereignis: "farbwechsel", mitte: [0, 0, 0], achse: [0, 0, 1], unten: 0, oben: 0.6, eingeschlossen: false, parameter: {} }], EINS, 0), ["Relief: Farbwechsel bei Z 0,6 mm"]);
  // gemessen ab der Unterkante der Einheit (z_min 2 → 7,2)
  assert.deepEqual(einlagenHinweise("K", [e], EINS, 2), ["K: Pause bei Z 7,2 mm (Magnete+Kleber 4x8x3)"]);
  // Decke auf/unter der Unterkante: kein Halt, „Lage prüfen“
  assert.deepEqual(einlagenHinweise("Q", [e], EINS, 9.2), ["Q: Einlage auf der Unterkante – Lage prüfen"]);
  assert.deepEqual(einlagenHinweise("Q", [{ ...e, eingeschlossen: false }], EINS, 0), []);
});

const obj = (id: string, extra: Partial<EinheitObjekt> & Record<string, unknown> = {}): EinheitObjekt => ({ id, art: "koerper", name: id.toUpperCase(), sichtbar: true, druckbar: true, platzierung: [...EINS], ...extra });
const karte = (...os: EinheitObjekt[]) => new Map(os.map((o) => [o.id, o]));

await test("exportEinheiten: starre Einheit hält zusammen (auch ausgeblendet, mit Hinweis), Inlays nur gewählt, „Im Export“ aus nur gewählt, Netzkörper dabei, Reihenfolge der Szene", () => {
  const m = karte(
    obj("a"),
    obj("p1", { einheit: "pip" }),
    obj("p2", { einheit: "pip", sichtbar: false }),
    obj("inl", { erzeuger: { art: "inlay" } }),
    obj("aus", { druckbar: false }),
    obj("kurve", { art: "kurve" }),
    obj("netz", { art: "netz" }),
  );
  const r = exportEinheiten(m);
  assert.deepEqual(r.einheiten.map((e) => [e.id, e.teile]), [["a", ["a"]], ["pip", ["p1", "p2"]], ["netz", ["netz"]]]);
  assert.deepEqual(r.weggelassen.map((w) => [w.id, w.grund]), [["inl", "inlay"]]);
  assert.ok(r.hinweise.some((h) => /1 Inlay nicht exportiert – sie liegen in ihrer Tasche/.test(h)) && r.hinweise.some((h) => /„P2“/.test(h)));
  assert.equal(r.einheiten[1].name, "P1 (+1)");
  // Inlay und nicht exportiertes Teil ausdrücklich gewählt → dabei
  assert.deepEqual(exportEinheiten(m, { ids: ["inl", "aus", "p2"] }).einheiten.map((e) => e.id), ["pip", "inl", "aus"]);
});

await test("exportEinheiten: Platzhalter-Stab der Armierung (Erzeuger armierungsstab) nie – auch gewählt, mit „Im Export“ an oder in einer Einheit; Hinweis „n Platzhalter nicht exportiert“ nur, wenn er zur Wahl stand", () => {
  const stab = (id: string, extra: Partial<EinheitObjekt> = {}) => obj(id, { druckbar: false, erzeuger: { art: "armierungsstab" }, ...extra });
  const m = karte(obj("a"), stab("s1"), stab("s2", { druckbar: true }), obj("b", { einheit: "e" }), stab("s3", { einheit: "e", druckbar: true }));
  // ohne Auswahl: s1 (Im Export aus) still weg, s2 (an) und s3 (in der Einheit) mit Hinweis
  const ohne = exportEinheiten(m);
  assert.deepEqual(ohne.einheiten.map((e) => [e.id, e.teile]), [["a", ["a"]], ["e", ["b"]]]);
  assert.deepEqual(ohne.weggelassen.map((w) => [w.id, w.grund]), [["s2", "platzhalter"], ["s3", "platzhalter"]]);
  assert.ok(ohne.hinweise.includes("2 Platzhalter nicht exportiert – Armierungsstäbe sind Halbzeug, kein Druckteil"), ohne.hinweise.join("\n"));
  // ausdrücklich gewählt (Strg+A): Teile ja, Stäbe nein
  const gew = exportEinheiten(m, { ids: ["a", "s1", "s2"] });
  assert.deepEqual(gew.einheiten.map((e) => e.id), ["a"]);
  assert.ok(gew.hinweise.some((h) => /^2 Platzhalter nicht exportiert/.test(h)));
  // nur der Stab gewählt → nichts; ohne Platzhalter in der Szene kein Hinweis
  assert.equal(exportEinheiten(m, { ids: ["s1"] }).einheiten.length, 0);
  assert.ok(!exportEinheiten(karte(obj("a"), stab("s1"))).hinweise.some((h) => /Platzhalter/.test(h)));
});

await test("Flachlage: oben aus druckOben (Welt, mit Platzierung) bzw. aus den Einlagen; schon oben → keine Drehung; 180°-Fall um X", () => {
  const gedreht = drehung([0, 1, 0], 90); // lokales +X zeigt nach −Z … lokales +Z nach +X
  const r = exportEinheiten(karte(obj("a", { druckOben: [0, 0, -1] }), obj("b", { druckOben: [1, 0, 0], platzierung: gedreht }), obj("c", { einlagen: [magnet([0, 0, 0], -3, -1, { druckOben: [0, 0, 1] })] }), obj("d")));
  const [a, b, c, d] = r.einheiten;
  assert.deepEqual(a.oben, [0, 0, -1]);
  assert.ok(b.oben && nahe(b.oben[0], 0, 1e-12) && nahe(b.oben[2], -1, 1e-12), `${b.oben}`);
  assert.deepEqual([c.oben, d.oben], [[0, 0, 1], null]);
  assert.deepEqual(stellungsMatrix(a), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
  assert.equal(stellungsMatrix(c), null);
  assert.equal(stellungsMatrix(d), null);
});

await test("STL binär: Kopf, Dreieckszahl, Normale aus der Windung; 3MF nur Modell, Beziehungen, Typen – keine Slicer-Metadaten", () => {
  const stl = stlBinaer([{ name: "t", positionen: [0, 0, 0, 1, 0, 0, 0, 1, 0], indizes: [0, 1, 2] }]);
  const dv = new DataView(stl.buffer);
  assert.equal(stl.length, 84 + 50);
  assert.equal(dv.getUint32(80, true), 1);
  assert.deepEqual([dv.getFloat32(84, true), dv.getFloat32(88, true), dv.getFloat32(92, true)], [0, 0, 1]);
  const z = unzipSync(dreiMf([{ name: "w", positionen: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], indizes: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }]));
  assert.deepEqual(Object.keys(z).sort(), ["3D/3dmodel.model", "[Content_Types].xml", "_rels/.rels"]);
  assert.doesNotMatch(strFromU8(z["[Content_Types].xml"]), /Extension="xml"/);
});

// ══ Kern ═════════════════════════════════════════════════════════════════════════════════════════════════

async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
(await import("../src/werkzeuge/grundwerkzeuge.ts")).grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/formen.ts")).formenAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/werkzeuge/loch.ts")).lochAnmelden();
(await import("../src/erzeuger/magnet/befehl.ts")).magnetAnmelden();
(await import("../src/erzeuger/bajonett/befehl.ts")).bajonettAnmelden();
(await import("../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("vase"); // die Vase ist ein Zell-Plugin (plugins/vase)
(await import("../src/stempel/befehl.ts")).stempelAnmelden();
(await import("../src/erzeuger/inlay/befehl.ts")).inlayAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
(await import("../src/relief/befehl.ts")).reliefAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
(await import("../src/werkzeuge/ausschnitt.ts")).ausschnittAnmelden();
(await import("../src/werkzeuge/armierung.ts")).armierungAnmelden(); // Armierung
(await import("../src/werkzeuge/ebenen.ts")).ebenenBefehleAnmelden();
(await import("../src/zerleger/befehl.ts")).zerlegerAnmelden(); // 0.95 STL-Zerleger
(await import("../src/werkzeuge/kollision.ts")).kollisionAnmelden(); // 1.1 Kollisionen prüfen (Skript-Beispiele)
(await import("../src/skizze/befehle.ts")).skizzenBefehleAnmelden(); // Skizzenbefehle (Skript-Beispiele)
if (!(await (await import("../src/skizze/modell.ts")).loeserLaden())) throw new Error("Löser lädt nicht");
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
(await import("../src/netz/befehle.ts")).netzBefehleAnmelden();

const kontext = () => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "export-test", cwd: null }, zeitlimitMs: 0 });
const rufen = async <M extends Methode>(m: M, p: Record<string, unknown> = {}): Promise<Ergebnis<M>> => (await ausfuehren(m, p, kontext())) as Ergebnis<M>;
const befehlRufen = (p: Record<string, unknown>) => rufen("befehl.ausfuehren", p) as Promise<BefehlErgebnis>;

const quader = async (ecke: Vec3, groesse: Vec3): Promise<Handle> => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinder = async (basis: Vec3, radius: number, hoehe: number): Promise<Handle> => (await k().anfrage("primitiv", { def: { art: "zylinder", basis, achse: [0, 0, 1], radius, hoehe } })).koerper;
const boolesch = async (art: "vereinen" | "abziehen", ziel: Handle, werkzeuge: Handle[]) => (await k().anfrage("boolean", { art, ziel, werkzeuge })).koerper;
const volumen = async (h: Handle) => (await k().anfrage("info", { handle: h })).volumen;
type K = Extract<SzObjekt, { art: "koerper" }>;
const koerper = (id: string, handle: Handle, extra: Partial<K> = {}): K => ({ id, name: id, art: "koerper", handle, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra }) as K;
function szene(...os: SzObjekt[]): Szene {
  const s = { ...leereSzene(), objekte: new Map(os.map((o) => [o.id, o])) };
  laden({ szene: s, auswahl: LEERE_AUSWAHL }); // Handles lebend halten (Kern-Aufräumen)
  return s;
}
// 3MF lesen: je Objekt Punkte und Dreiecke (dazu alle Dateien im Paket)
function modell(daten: Uint8Array) {
  const z = unzipSync(daten);
  const xml = strFromU8(z["3D/3dmodel.model"]);
  const objekte = [...xml.matchAll(/<object id="\d+" type="model" name="([^"]*)"><mesh><vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/g)].map((m) => ({
    name: m[1],
    p: [...m[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((v) => [Number(v[1]), Number(v[2]), Number(v[3])] as Vec3),
    t: [...m[3].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((v) => [Number(v[1]), Number(v[2]), Number(v[3])]),
  }));
  return { objekte, dateien: Object.keys(z) };
}
const ohneSlicerXml = (daten: Uint8Array) => assert.ok(!modell(daten).dateien.some((d) => /Prusa_Slicer_custom_gcode|Metadata\//.test(d)), "3MF ohne Slicer-Metadaten");
const vorzeichenVolumen = (p: Vec3[], t: number[][]) => t.reduce((s, [a, b, c]) => s + (p[a][0] * (p[b][1] * p[c][2] - p[b][2] * p[c][1]) - p[a][1] * (p[b][0] * p[c][2] - p[b][2] * p[c][0]) + p[a][2] * (p[b][0] * p[c][1] - p[b][1] * p[c][0])) / 6, 0);
const huelle = (p: Vec3[]) => ({ min: [0, 1, 2].map((a) => Math.min(...p.map((q) => q[a]))), max: [0, 1, 2].map((a) => Math.max(...p.map((q) => q[a]))) });
const offeneKanten = (o: { p: Vec3[]; t: number[][] }) => geschlossenheit(o.p.flat(), o.t.flat()).offeneKanten;

// Platte 40 × 40 × 10 mit eingeschlossener Tasche Ø 8,35 von 5,7 bis 9,2
async function platteMitTasche(x0: number, y0: number): Promise<Handle> {
  return boolesch("abziehen", await quader([x0, y0, 0], [40, 40, 10]), [await zylinder([x0 + 20, y0 + 20, 5.7], 4.175, 3.5)]);
}
const VOL_PLATTE = 16000 - Math.PI * 4.175 ** 2 * 3.5;

await test(`[${kernArt}] Flach legen: Deckel (druckOben −Z) gedreht, jede Einheit z_min = 0, 10 mm Abstand, Reihe ≤ 300 mittig um den Ursprung, starre Einheit bleibt zusammen; Vorgabe aus = Szenenlage`, async () => {
  // Deckel: Platte 40 × 30 × 6 mit Zapfen r 5, h 4 oben – flach gelegt umgedreht (Zapfen nach unten), schwebt bei z = 20
  const deckel = await boolesch("vereinen", await quader([0, 0, 0], [40, 30, 6]), [await zylinder([20, 15, 6], 5, 4)]);
  const kasten = await quader([60, 0, 0], [20, 20, 10]);
  const c = await quader([0, 50, 0], [10, 10, 5]), d = await quader([20, 50, 3], [10, 10, 7]); // Einheit e1: 10 mm Lücke, d schwebt 3 mm
  const s = szene(
    koerper("deckel", deckel, { druckOben: [0, 0, -1], platzierung: verschiebung([0, 0, 20]) }),
    koerper("kasten", kasten),
    koerper("c", c, { einheit: "e1" }),
    koerper("d", d, { einheit: "e1" }),
  );
  const e = await exportErstellen("3mf", null, { szene: s, flach: true });
  assert.equal(e.flach, true);
  ohneSlicerXml(e.daten);
  const { objekte } = modell(e.daten);
  assert.deepEqual(objekte.map((o) => o.name), ["deckel", "kasten", "c (+1)"]);
  const h = objekte.map((o) => huelle(o.p));
  for (const [i, b] of h.entries()) assert.ok(nahe(b.min[2], 0, 1e-5), `${objekte[i].name}: z_min ${b.min[2]}`);
  // Deckel umgedreht: unten (z ≈ 0) nur der Zapfen-Kreis r 5, oben (z = 10) die Platte 40 × 30
  const dk = objekte[0], unten = dk.p.filter((q) => q[2] < 1e-4), oben = dk.p.filter((q) => q[2] > 10 - 1e-4);
  const mx = (h[0].min[0] + h[0].max[0]) / 2, my = (h[0].min[1] + h[0].max[1]) / 2;
  assert.ok(unten.length > 8 && unten.every((q) => Math.hypot(q[0] - mx, q[1] - my) <= 5 + 1e-4), "Zapfen liegt unten");
  assert.ok(nahe(h[0].max[2], 10, 1e-5) && nahe(Math.max(...oben.map((q) => q[0])) - Math.min(...oben.map((q) => q[0])), 40, 1e-4));
  assert.ok(e.einheiten[0].gedreht && !e.einheiten[1].gedreht);
  assert.ok(e.hinweise.some((x) => /^Flach gelegt – gedreht: „deckel“$/.test(x)), e.hinweise.join("\n"));
  // eine Reihe (40 + 10 + 20 + 10 + 30 = 110 ≤ 300), 10 mm Abstand, mittig um den Ursprung
  const reihe = [...h].sort((a, b) => a.min[0] - b.min[0]);
  for (let i = 1; i < reihe.length; i++) assert.ok(nahe(reihe[i].min[0] - reihe[i - 1].max[0], EXPORT_ABSTAND, 1e-4), `Abstand ${reihe[i].min[0] - reihe[i - 1].max[0]}`);
  assert.ok(nahe(reihe[0].min[0] + reihe.at(-1)!.max[0], 0, 1e-4), "mittig in X");
  // Einheit e1: ein Objekt, d bleibt 3 mm über c und 20 mm rechts davon (starre Lage)
  const e1 = objekte[2].p;
  const dTeil = e1.filter((q) => q[2] > 5 + 1e-4);
  assert.ok(nahe(Math.min(...dTeil.map((q) => q[0])) - Math.min(...e1.map((q) => q[0])), 20, 1e-4) && nahe(Math.max(...e1.map((q) => q[2])), 10, 1e-5));
  // Vorgabe (aus): Szenenlage – der Deckel schwebt bei 20, nichts gedreht
  const w = await exportErstellen("3mf", null, { szene: s });
  assert.equal(w.flach, false);
  assert.ok(nahe(huelle(modell(w.daten).objekte[0].p).min[2], 20, 1e-5));
  // STEP/glTF: Flach legen gibt es dort nicht (Hinweis), Lage wie in der Szene
  assert.ok((await exportErstellen("glb", null, { szene: s, flach: true })).hinweise.some((x) => /GLB bleibt in Szenenlage/.test(x)));
});

await test(`[${kernArt}] Gehäuse flach gelegt: Deckel in Einbaulage auf dem Boden → umgedreht, z_min = 0, Abstand 10, Volumen erhalten`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const r = await befehlRufen({ id: "erzeuger.gehaeuse", antworten: ["110 70 40", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 300));
  const z0 = zustand.peek();
  const [boden, deckel] = r.neu.map((id) => z0.szene.objekte.get(id) as K);
  assert.ok(/^Boden/.test(boden.name) && /^Deckel/.test(deckel.name), `${boden.name}, ${deckel.name}`);
  // Deckel in Einbaulage: 180° um X über die eigene Mitte, auf den Boden gesetzt (Einbaulage wie nach dem Zusammenstecken)
  const gb = (await objektGeometrie(boden))!, gd = (await objektGeometrie(deckel))!;
  const um = matMal(drehung([1, 0, 0], 180), deckel.platzierung);
  const nachher = matMal(verschiebung([gb.min[0] - gd.min[0], 0, 0]), um);
  laden({ szene: { ...z0.szene, objekte: new Map(z0.szene.objekte).set(deckel.id, { ...deckel, platzierung: nachher }) }, auswahl: LEERE_AUSWAHL });
  const ge = (await objektGeometrie(zustand.peek().szene.objekte.get(deckel.id)!))!;
  const hoch: Matrix4 = verschiebung([0, 0, gb.max[2] - ge.min[2]]);
  laden({ szene: { ...zustand.peek().szene, objekte: new Map(zustand.peek().szene.objekte).set(deckel.id, { ...deckel, platzierung: matMal(hoch, nachher) }) }, auswahl: LEERE_AUSWAHL });
  const e = await exportErstellen("3mf", null, { flach: true });
  const { objekte } = modell(e.daten);
  assert.deepEqual(objekte.map((o) => o.name), [boden.name, deckel.name]);
  assert.deepEqual(e.einheiten.map((x) => x.gedreht), [false, true]);
  const [hb, hd] = objekte.map((o) => huelle(o.p));
  assert.ok(nahe(hb.min[2], 0, 1e-5) && nahe(hd.min[2], 0, 1e-5));
  assert.ok(nahe(hd.min[0] - hb.max[0], EXPORT_ABSTAND, 1e-4), `Abstand ${hd.min[0] - hb.max[0]}`);
  // umgedreht = wieder wie der Erzeuger ihn gebaut hat (Drucklage): gleiche Höhe wie vorher, Volumen erhalten
  assert.ok(nahe(hd.max[2] - hd.min[2], gd.max[2] - gd.min[2], 1e-4));
  for (const [i, o] of [boden, deckel].entries()) {
    const v = (await objektGeometrie(o))!.volumen;
    assert.ok(Math.abs(vorzeichenVolumen(objekte[i].p, objekte[i].t) - v) <= 2e-3 * v, `${o.name}: Volumen`);
    assert.equal(offeneKanten(objekte[i]), 0);
  }
});

await test(`[${kernArt}] Gespiegelter Körper: Dreieckswindung im 3MF und STL zeigt nach außen (Vorzeichen-Volumen = +V), flach und in Szenenlage`, async () => {
  const q = await quader([0, 0, 0], [20, 10, 5]);
  const spiegel: Matrix4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1];
  const s = szene(koerper("gespiegelt", q, { platzierung: spiegel }));
  for (const flach of [false, true]) {
    const m = modell((await exportErstellen("3mf", null, { szene: s, flach })).daten).objekte[0];
    assert.ok(nahe(vorzeichenVolumen(m.p, m.t), 1000, 1e-6), `3MF: ${vorzeichenVolumen(m.p, m.t)}`);
  }
  const stl = (await exportErstellen("stl", null, { szene: s })).daten;
  const dv = new DataView(stl.buffer, stl.byteOffset);
  const nT = dv.getUint32(80, true);
  let v = 0;
  const c = [40, 5, 2.5]; // Mitte des gespiegelten Quaders
  for (let i = 0; i < nT; i++) {
    const o = 84 + 50 * i, f = (j: number) => dv.getFloat32(o + 4 * j, true);
    const p = [3, 6, 9].map((j) => [f(j), f(j + 1), f(j + 2)] as Vec3);
    v += vorzeichenVolumen(p, [[0, 1, 2]]);
    const schwer = [0, 1, 2].map((a) => (p[0][a] + p[1][a] + p[2][a]) / 3);
    assert.ok(f(0) * (schwer[0] - c[0]) + f(1) * (schwer[1] - c[1]) + f(2) * (schwer[2] - c[2]) > 0, "Normale zeigt nach innen");
  }
  assert.ok(nahe(v, 1000, 1e-3), `STL: ${v}`);
  const plain = modell(await exportDaten("3mf", [koerper("p", q)])).objekte[0];
  assert.ok(nahe(vorzeichenVolumen(plain.p, plain.t), 1000, 1e-6));
});

// Randpunkte des Deckelkreises eines Zylinders r um die Z-Achse (Höhe h): Winkel sortiert → Segmente und größte
// Sehnenabweichung r(1 − cos(Δφ/2))
function kreisRand(o: { p: Vec3[] }, r: number, h: number) {
  const w = [...new Set(o.p.filter((q) => nahe(q[2], h, 1e-4) && nahe(Math.hypot(q[0], q[1]), r, 1e-4)).map((q) => Math.round(Math.atan2(q[1], q[0]) * 1e9)))].map((x) => x / 1e9).sort((a, b) => a - b);
  let gross = 2 * Math.PI - (w.at(-1)! - w[0]);
  for (let i = 1; i < w.length; i++) gross = Math.max(gross, w[i] - w[i - 1]);
  return { segmente: w.length, abweichung: r * (1 - Math.cos(gross / 2)) };
}

await test(`[${kernArt}] Feinheit: Zylinder r 10 h 10 – fein ≥ 72 Segmente, Sehnenabweichung ≤ 0,01 (r(1 − cos 2,5°) = 0,0095); normal ≥ 45; sehr fein ≥ 120, ≤ 0,002; geschlossen`, async () => {
  const s = szene(koerper("Zylinder", await zylinder([0, 0, 0], 10, 10)));
  assert.ok(nahe(10 * (1 - Math.cos((2.5 * Math.PI) / 180)), 0.0095, 5e-5));
  const ergebnis: Record<string, { segmente: number; abweichung: number }> = {};
  let alterKern = false;
  for (const feinheit of ["normal", "fein", "sehrFein"] as const) {
    const e = await exportErstellen("3mf", null, { szene: s, feinheit });
    assert.equal(e.feinheit, feinheit);
    const o = modell(e.daten).objekte[0];
    assert.equal(offeneKanten(o), 0, `${feinheit}: offen`);
    assert.ok(nahe(vorzeichenVolumen(o.p, o.t), 1000 * Math.PI, 2e-3 * 1000 * Math.PI), `${feinheit}: V ${vorzeichenVolumen(o.p, o.t)}`);
    ergebnis[feinheit] = kreisRand(o, 10, 10);
    if (e.warnungen.some((x) => /kennt die Feinheit/.test(x))) alterKern = true;
  }
  console.log(`  Segmente/Abweichung: ${JSON.stringify(ergebnis)}`);
  assert.ok(ergebnis.normal.segmente >= 45, `normal: ${ergebnis.normal.segmente}`);
  if (alterKern) {
    // nur ein nativer Kern, der vor 0.8.6 gebaut wurde – WASM kennt die Feinheit immer
    assert.equal(kernArt, "nativ", "WASM muss „fein“ kennen");
    console.log("  Hinweis: nativer Kern ohne „fein“/„sehrFein“ (Build vor 0.8.6) – Feinheit hier mit „normal“ vernetzt");
    return;
  }
  assert.ok(ergebnis.fein.segmente >= 72 && ergebnis.fein.abweichung <= 0.01 + 1e-9, `fein: ${JSON.stringify(ergebnis.fein)}`);
  assert.ok(ergebnis.sehrFein.segmente >= 120 && ergebnis.sehrFein.abweichung <= 0.002 + 1e-9, `sehr fein: ${JSON.stringify(ergebnis.sehrFein)}`);
  // Kern: Toleranz fein = min(normal; 0,01), sehr fein = min(normal; 0,002) – hier ist normal (Diagonale 30 → 16 · 2e-4) schon feiner
  const t = async (q: "export" | "fein" | "sehrFein") => (await k().anfrage("tessellieren", { handle: (s.objekte.get("Zylinder") as K).handle, qualitaet: q })).toleranz;
  assert.ok(nahe(await t("export"), 16 * 2e-4, 1e-9) && nahe(await t(FEINHEIT_QUALITAET.fein), 16 * 2e-4, 1e-9) && nahe(await t(FEINHEIT_QUALITAET.sehrFein), 0.002, 1e-9));
  // großer Körper (Diagonale > 50): normal gröber als 0,01 → fein klemmt auf 0,01
  const gross = await quader([0, 0, 0], [200, 100, 50]);
  assert.ok(nahe((await k().anfrage("tessellieren", { handle: gross, qualitaet: "export" })).toleranz, 128 * 2e-4, 1e-9) && nahe((await k().anfrage("tessellieren", { handle: gross, qualitaet: "fein" })).toleranz, 0.01, 1e-9));
});

await test(`[${kernArt}] Netzkörper ohne ids: exportKoerper, UI-Pfad und Fern nehmen ihn mit; offenes Netz → „4 offene Kanten – Netz reparieren“; leer → „${NICHTS_ZU_EXPORTIEREN}“`, async () => {
  const { netzDienst, netzDienstSetzen } = await import("../src/netz/dienst.ts");
  const { ausfuehren: netzAusfuehren } = await import("../src/netz/logik.ts");
  const { manifoldLaden } = await import("../src/netz/manifold.ts");
  netzDienstSetzen({ anfrage: async (art, daten) => (await netzAusfuehren(art, daten as never, () => manifoldLaden())).ergebnis as never } as Parameters<typeof netzDienstSetzen>[0] & object);
  const bn = boxNetz({ min: [0, 0, 0], max: [20, 10, 5] });
  const dicht = netzObjekt("Netzquader", (await netzDienst().anfrage("anlegen", { positionen: bn.positionen, indizes: bn.indizes })).netz);
  // offen: Quader ohne Deckel (die zwei oberen Dreiecke fehlen) → vier offene Kanten
  const oben = [...Array(bn.indizes.length / 3).keys()].filter((t) => [0, 1, 2].every((j) => bn.positionen[3 * bn.indizes[3 * t + j] + 2] === 5));
  assert.equal(oben.length, 2);
  const ix = Uint32Array.from([...bn.indizes].filter((_, i) => !oben.includes(Math.floor(i / 3))));
  const offen = { ...netzObjekt("Offen", { ...dicht.netz, indizes: ix }), platzierung: verschiebung([40, 0, 0]) } as SzObjekt;
  szene(dicht);
  assert.deepEqual(exportKoerper().map((t) => t.id), [dicht.id]);
  const e = await exportErstellen("stl", null, {});
  assert.deepEqual(e.koerper, [dicht.id]);
  assert.deepEqual(e.warnungen, []);
  // Fern ohne ids
  const ordner = mkdtempSync(join(tmpdir(), "export-test-"));
  try {
    const f = (await ausfuehren("_intern.exportDaten", { params: { pfad: join(ordner, "n.3mf") } }, kontext())) as { koerper: string[]; hinweise: string[] };
    assert.deepEqual(f.koerper, [dicht.id]);
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
  szene(dicht, offen);
  const o = await exportErstellen("3mf", null, {});
  assert.deepEqual(o.warnungen, ["„Offen“: 4 offene Kanten – Netz reparieren"]);
  assert.match(exportMeldung(o, "Gespeichert: /x/a.3mf"), /^Gespeichert: \/x\/a\.3mf \([\d,]+ kB\) · ⚠ „Offen“: 4 offene Kanten – Netz reparieren$/);
  // nichts sichtbar, nichts gewählt
  szene({ ...dicht, sichtbar: false } as SzObjekt);
  await assert.rejects(exportErstellen("3mf", null, {}), new RegExp(NICHTS_ZU_EXPORTIEREN));
});

await test(`[${kernArt}] Pause aus Einlagen: Platte 40 × 40 × 8 mit eingeschlossenem Magnet 8 × 3 (druck.magnet) → „Pause bei Z 7,6 mm“ (8 − Decke 0,4); kein Slicer-XML`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "40 40", "8"] });
  assert.equal(p.status, "fertig");
  const m = await befehlRufen({ id: "druck.magnet", antworten: ["g=8x3", "t=eingeschlossen", "@20,20,8", "fertig"] });
  assert.equal(m.status, "fertig", JSON.stringify(m).slice(0, 400));
  const platte = zustand.peek().szene.objekte.get(p.neu[0]) as K;
  assert.equal(platte.einlagen?.length, 1);
  const e = await exportErstellen("3mf", null, {});
  ohneSlicerXml(e.daten);
  assert.ok(e.hinweise.some((h) => new RegExp(`^${platte.name}: Pause bei Z 7,6 mm`).test(h)), e.hinweise.join("\n"));
  assert.match(exportMeldung(e, "Gespeichert: /x/p.3mf"), /Pause bei Z 7,6 mm/);
  // kopfüber in der Szene + Flach legen: die Pause bleibt bei 7,6 (gemessen in Exportlage)
  const um = matMal(verschiebung([0, 0, 8]), drehung([1, 0, 0], 180));
  laden({ szene: { ...zustand.peek().szene, objekte: new Map(zustand.peek().szene.objekte).set(platte.id, { ...platte, platzierung: um, druckOben: [0, 0, 1] }) }, auswahl: LEERE_AUSWAHL });
  const f = await exportErstellen("stl", null, { flach: true });
  assert.ok(f.hinweise.some((h) => /Pause bei Z 7,6 mm/.test(h)), f.hinweise.join("\n"));
  // ohne Flach legen: Höhe in Szenenlage – kopfüber liegt die Tasche bei 0,4 … 3,8 (8 − 7,6 … 8 − 4,2), geschlossen
  // wird sie oben bei 3,8 – dazu der Hinweis auf die Lage
  const g = await exportErstellen("stl", null, {});
  assert.ok(g.hinweise.some((h) => /Pause bei Z 3,8 mm/.test(h)) && g.hinweise.some((h) => /Höhen gelten für die Lage in der Szene/.test(h)), g.hinweise.join("\n"));
});

await test(`[${kernArt}] Skalierter Körper mit Passungen → Export-Hinweis; ohne Passungen nichts`, async () => {
  const q = await quader([0, 0, 0], [10, 10, 10]);
  const skal: Matrix4 = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
  const erz = { art: "quader", version: 1, parameter: {} };
  const e = await exportErstellen("3mf", null, { szene: szene(koerper("Box", q, { platzierung: skal, erzeuger: erz })) });
  assert.ok(e.warnungen.some((h) => /„Box“ ist skaliert – Passmaße ungültig/.test(h)));
  const ohne = await exportErstellen("3mf", null, { szene: szene(koerper("Frei", q, { platzierung: matMal(verschiebung([40, 0, 0]), skal) })) });
  assert.ok(!ohne.hinweise.some((h) => /skaliert/.test(h)), ohne.hinweise.join("\n"));
});

await test(`[${kernArt}] Platzhalter-Stab der Armierung: Export „alles“ und gewählt ohne den Stab, Warnung „1 Platzhalter nicht exportiert“; nur der Stab gewählt → „${NICHTS_ZU_EXPORTIEREN}“ mit Grund`, async () => {
  const teil = koerper("Teil", await quader([0, 0, 0], [20, 20, 20]));
  const stab = koerper("Stab CFK Ø8 × 100 mm", await zylinder([10, 10, -40], 4, 100), { druckbar: false, erzeuger: { art: "armierungsstab", version: 1, parameter: {} } });
  const s = szene(teil, stab);
  const alle = await exportErstellen("3mf", null, { umfang: "alle" });
  assert.deepEqual(alle.koerper, [teil.id]);
  assert.equal(modell(alle.daten).objekte.length, 1);
  assert.ok(alle.warnungen.includes("1 Platzhalter nicht exportiert – Armierungsstäbe sind Halbzeug, kein Druckteil"), alle.warnungen.join("\n"));
  laden({ szene: s, auswahl: { ...LEERE_AUSWAHL, objekte: [teil.id, stab.id] } });
  const gew = await exportErstellen("stl", null, { umfang: "auswahl" });
  assert.deepEqual(gew.koerper, [teil.id]);
  assert.ok(gew.warnungen.some((h) => /^1 Platzhalter nicht exportiert/.test(h)));
  // ohne Auswahl, Stab „Im Export“ aus: still weg
  laden({ szene: s, auswahl: LEERE_AUSWAHL });
  assert.ok(!(await exportErstellen("3mf", null, {})).warnungen.some((h) => /Platzhalter/.test(h)));
  await assert.rejects(exportErstellen("3mf", [stab], {}), /Nichts zu exportieren – 1 Platzhalter nicht exportiert/);
});

await test(`[${kernArt}] Fern export.datei (Protokoll 2): flach statt druckstellung, Ergebnis ohne pausen, Objekte über den Namen`, async () => {
  assert.equal(paramsGeprueft("export.datei", { pfad: "a.3mf", flach: true }).flach, true);
  assert.throws(() => paramsGeprueft("export.datei", { pfad: "a.3mf", flach: "ja" }));
  assert.throws(() => paramsGeprueft("export.datei", { pfad: "a.3mf", druckstellung: true }), "v2: druckstellung heißt flach");
  szene(koerper("Kasten", await platteMitTasche(0, 0), { einlagen: [magnet([20, 20, 10], -4.3, -0.8)] }));
  assert.ok(nahe(await volumen((zustand.peek().szene.objekte.get("Kasten") as K).handle), VOL_PLATTE, 1e-6 * VOL_PLATTE), "Kern: Platte mit Tasche analytisch");
  const ordner = mkdtempSync(join(tmpdir(), "export-test-"));
  try {
    const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "export-test", cwd: null }, zeitlimitMs: 0 };
    type Bild = { daten: Uint8Array; koerper: string[]; flach: boolean; hinweise: string[]; pausen?: unknown };
    // Standard: Lage wie in der Szene – auch mit Einlagen (kein „auto“ mehr, seit 0.8.6)
    const r = (await ausfuehren("_intern.exportDaten", { params: { pfad: join(ordner, "k.3mf") } }, kontext)) as Bild;
    assert.deepEqual([r.koerper, r.flach], [["Kasten"], false]);
    assert.equal("pausen" in r, false, "v2: keine Pausen im Ergebnis");
    assert.ok(r.hinweise.includes("Kasten: Pause bei Z 9,2 mm (Magnete+Kleber 4x8x3)"), r.hinweise.join("\n"));
    ohneSlicerXml(r.daten);
    assert.equal(paramsGeprueft("export.datei", { pfad: "a.3mf", feinheit: "sehr fein" }).feinheit, "sehr fein");
    const f = (await ausfuehren("_intern.exportDaten", { params: { pfad: join(ordner, "f.3mf"), flach: true } }, kontext)) as Bild;
    assert.equal(f.flach, true);
    const w = (await ausfuehren("_intern.exportDaten", { params: { pfad: join(ordner, "k.stl"), ids: ["Kasten"], flach: false } }, kontext)) as Bild;
    assert.equal(w.flach, false);
    assert.deepEqual(w.koerper, ["Kasten"], "ids nehmen auch den Namen");
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
});

await test(`[${kernArt}] Export-Dialog: Format f, Was w, Flach legen l, Feinheit n, Dateien j bei 3MF; STEP ohne Lage/Feinheit/Einheit; STL mit Einheit e; GLB ohne Flach legen; Tasten ohne Konflikt`, async () => {
  const { abbrechen, anforderungsTasten, antworten, naechsteAnforderung, starten } = await import("../src/befehle/rahmen.ts");
  const { wahlLesen, wahlVergessen } = await import("../src/export/befehl.ts");
  wahlVergessen();
  laden({ szene: szene(koerper("Kasten", await quader([0, 0, 0], [10, 10, 10]))), auswahl: LEERE_AUSWAHL });
  const lauf = starten("datei.exportieren");
  const f1 = (await naechsteAnforderung())!;
  assert.match(f1.hinweis, /^1 Teil exportieren als 3MF \(fein\) – Enter speichert$/);
  assert.deepEqual(f1.gruppen?.map((g) => [g.id, g.taste, g.optionen.find((o) => o.an)?.wert]), [["format", "f", "3mf"], ["umfang", "w", "sichtbar"], ["flach", "l", "aus"], ["feinheit", "n", "fein"], ["dateien", "j", "eine"]]);
  assert.equal(f1.gruppen?.[0].optionen.length, 12);
  assert.ok(f1.gruppen?.[1].optionen.find((o) => o.wert === "auswahl")?.gesperrt, "ohne Auswahl ist „Auswahl“ gesperrt");
  assert.doesNotThrow(() => anforderungsTasten(f1));
  antworten({ art: "wahl", gruppe: "flach", wert: "an" });
  const f2 = (await naechsteAnforderung(f1))!;
  assert.match(f2.hinweis, /als 3MF \(fein\) flach gelegt – Enter/);
  antworten({ art: "wahl", gruppe: "feinheit", wert: "sehrFein" });
  const f2b = (await naechsteAnforderung(f2))!;
  assert.equal(f2b.gruppen?.find((g) => g.id === "feinheit")?.optionen.find((o) => o.an)?.name, "sehr fein");
  antworten({ art: "wahl", gruppe: "format", wert: "step" });
  const f3 = (await naechsteAnforderung(f2b))!;
  assert.match(f3.hinweis, /^1 Teil exportieren als STEP – Enter/);
  assert.deepEqual(f3.gruppen?.map((g) => g.id), ["format", "umfang", "dateien"]);
  antworten({ art: "wahl", wert: "stl" }); // alte Form ohne Gruppe: Format
  const f4 = (await naechsteAnforderung(f3))!;
  assert.deepEqual(f4.gruppen?.map((g) => [g.id, g.taste]), [["format", "f"], ["umfang", "w"], ["einheit", "e"], ["flach", "l"], ["feinheit", "n"], ["dateien", "j"]]);
  assert.doesNotThrow(() => anforderungsTasten(f4));
  antworten({ art: "wahl", gruppe: "format", wert: "glb" });
  const f4b = (await naechsteAnforderung(f4))!;
  assert.deepEqual(f4b.gruppen?.map((g) => g.id), ["format", "umfang", "feinheit", "dateien"]);
  antworten({ art: "wahl", gruppe: "format", wert: "svg" });
  const f5 = (await naechsteAnforderung(f4b))!;
  assert.match(f5.hinweis, /Umriss exportieren als SVG \(mm\)/);
  assert.deepEqual(f5.gruppen?.map((g) => g.id), ["format", "umfang", "einheit"]);
  // Enter ohne Kurven: abgelehnt mit Grund, der Dialog bleibt offen
  antworten({ art: "fertig" });
  const f6 = (await naechsteAnforderung(f5))!;
  assert.match(f6.abgelehnt?.grund ?? "", /Kurven wählen/);
  abbrechen();
  await lauf;
  // Vorgaben: Flach legen aus, Feinheit fein
  wahlVergessen();
  assert.deepEqual(wahlLesen("3mf").wahl, { einheit: "mm", flach: false, feinheit: "fein", jeObjekt: false });
});

// Jedes Beispiel der Skript-Hilfen, das Körper baut oder ändert, exportiert dicht (0 offene Kanten,
// Feinheit fein) und mit dem Volumen des Kerns (rel. ≤ 2e-3)
async function beispielAusfuehren(id: string, b: SkriptBeispiel): Promise<BefehlErgebnis> {
  await rufen("projekt.neu", { verwerfen: true });
  const gewaehlt: string[] = [];
  let erstesNeues: string | undefined;
  for (const s of b.aufbau ?? []) {
    const r = await befehlRufen({ id: s.id, antworten: s.antworten, ...(s.auswahl && { auswahl: s.auswahl }) });
    assert.equal(r.status, "fertig", `Aufbau ${s.id}`);
    erstesNeues ??= r.neu[0];
    for (const id of r.entfernt) { const i = gewaehlt.indexOf(id); if (i >= 0) gewaehlt.splice(i, 1); }
    if (s.auswaehlen) gewaehlt.push(...new Set([...r.neu, ...r.geaendert].filter((id) => !gewaehlt.includes(id))));
  }
  let auswahl: AuswahlVorgabe | undefined;
  if (b.teile) {
    const t = await rufen("teile.suchen", { objekt: erstesNeues, art: b.teile.art, filter: b.teile.filter });
    auswahl = { teile: t.tags.map((tag) => ({ objekt: erstesNeues!, art: b.teile!.art, tag })) };
  } else if (b.aufbau?.length) auswahl = { objekte: gewaehlt };
  return befehlRufen({ id, ...(b.parameter ? { parameter: b.parameter } : { antworten: b.antworten }), ...(auswahl && { auswahl }) });
}
await test(`[${kernArt}] Alle Skript-Beispiele: jeder gebaute bzw. geänderte Körper exportiert dicht (fein, 0 offene Kanten), Volumen rel. ≤ 2e-3 zum Kern`, async () => {
  let geprueft = 0;
  const bericht: string[] = [];
  for (const { id, nr, beispiel } of alleBeispiele()) {
    const r = await beispielAusfuehren(id, beispiel);
    assert.equal(r.status, "fertig", `${id} #${nr + 1}`);
    const teile = [...r.neu, ...r.geaendert].map((x) => zustand.peek().szene.objekte.get(x)).filter((o): o is K => o?.art === "koerper" && !istPlatzhalter(o)); // Platzhalter-Stäbe: nie im Export
    if (!teile.length) continue;
    // je Exporteinheit ein Objekt (starre Paare wie das Print-in-Place-Scharnier zusammen): Volumen = Summe der Teile
    const e = await exportErstellen("3mf", teile, { feinheit: "fein" });
    const objekte = modell(e.daten).objekte;
    assert.equal(objekte.length, e.einheiten.length);
    for (const [i, einheit] of e.einheiten.entries()) {
      let v = 0;
      for (const t of einheit.teile) v += (await objektGeometrie(zustand.peek().szene.objekte.get(t)!))!.volumen;
      const vn = vorzeichenVolumen(objekte[i].p, objekte[i].t);
      const offen = offeneKanten(objekte[i]);
      if (offen > 0 || Math.abs(vn - v) > 2e-3 * Math.abs(v)) bericht.push(`${id} #${nr + 1} „${einheit.name}“: ${offen} offene Kanten, V ${vn.toFixed(3)} statt ${v.toFixed(3)}`);
      geprueft += einheit.teile.length;
    }
    if (e.warnungen.some((w) => /Vernetzung offen|blieben Lücken/.test(w))) bericht.push(`${id} #${nr + 1}: ${e.warnungen.join("; ")}`);
  }
  console.log(`  ${geprueft} Körper aus ${alleBeispiele().length} Beispielen geprüft`);
  assert.ok(geprueft >= 20, `nur ${geprueft} Körper`);
  assert.deepEqual(bericht, []);
});

console.log(`\n${n} Tests grün (${kernArt})`);
process.exit(0);
