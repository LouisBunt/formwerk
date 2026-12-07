// Import aller Formate gegen WASM oder fwkern:
//   node scripts/import2-test.ts [--kern=nativ]
// Je Format eine kleine, selbst erzeugte Datei (scripts/daten/import/) → Objekt; Maße und Volumen analytisch, Einheiten
// und Achsen, Mehrteil, kaputte Dateien → Meldung, binäre STL mit Fülldaten (wie Blender sie liest), OBJ mit Y oben,
// DXF mit Bulge → Bogen exakt (Regionsfläche 800 + 100π), SVG-Pfad mit Bézier (Fläche 1200 mm² analytisch), .scad über
// OpenSCAD, Dialog (Einheit wählen, gemerkt), mehrere Dateien mit Fehlerbericht, ein Verlaufsschritt je Datei, Fern.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { k, kernSetzen, rueckgaengig, schrittName, stand, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { aktiv, antworten, type Anforderung, meldung, naechsteAnforderung, abbrechen } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { FernFehler, type FernKontext } from "../src/fern/verteiler.ts";
import { bildKopfLesen } from "../src/import/bildkopf.ts";
import { dateienImportieren, dateiImportieren, importFern } from "../src/import/ablauf.ts";
import { formatErkennen, IMPORT_ENDUNGEN, kopfErkennen } from "../src/import/formate.ts";
import { netzBox } from "../src/import/hilfen.ts";
import { bulgeBogen, bulgeRadius, kreisMitte, kurvenBox, type P2 } from "../src/import/kurven.ts";
import { openscadHaken } from "../src/import/lesen.ts";
import { referenzbilder, referenzbilderEntfernen } from "../src/import/referenzbild.ts";
import { stlLesen } from "../src/import/stl.ts";
import { objLesen } from "../src/import/obj.ts";
import { gltfLesen, plyLesen } from "../src/import/drei.ts";
import { dxfLesen } from "../src/import/dxf.ts";
import { svgDokumentLesen } from "../src/import/svgdatei.ts";
import { dreimfLesen } from "../src/import/dreimf.ts";
import { zipSync } from "fflate";
import type { Info, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { leererZustand, type SzObjekt } from "../src/szene/szene.ts";
import { einstellungen } from "../src/zustand/einstellungen.ts";
import { dateiAnmelden } from "../src/werkzeuge/datei.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
if (!befehl("datei.importieren")) befehlAnmelden({ id: "datei.importieren", name: "Importieren", suchbegriffe: ["import"], gruppe: "datei", typ: "werkzeug", kategorie: "bearbeiten", symbol: "⇩", beschreibung: "Dateien einfügen" });
grundwerkzeugeAnmelden();
dateiAnmelden();
const require = createRequire(import.meta.url);
const { openscadRendern, openscadFinden } = require("../electron/openscad.cjs") as {
  openscadRendern: (a: Record<string, unknown>) => Promise<{ daten: Uint8Array; format: "stl" | "svg"; meldungen: string[] }>;
  openscadFinden: (umgebung?: Record<string, string | undefined>) => string | null;
};
openscadHaken.rendern = (auftrag, o) => openscadRendern({ ...auftrag, signal: o.signal, fortschritt: o.fortschritt });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const DATEN = new URL("./daten/import/", import.meta.url);
const datei = (name: string) => ({ name, pfad: new URL(name, DATEN).pathname, daten: new Uint8Array(readFileSync(new URL(name, DATEN))) });
const text = (s: string) => new TextEncoder().encode(s);
const nahe = (ist: number, soll: number, rel = 1e-6, abs = 1e-6) => assert.ok(Math.abs(ist - soll) <= abs + rel * Math.abs(soll), `${ist} ≠ ${soll}`);
const leeren = () => uebernehmen("Leeren", leererZustand());
const objekt = (id: string) => zustand.value.szene.objekte.get(id)!;
const info = (h: number): Promise<Info> => k().anfrage("info", { handle: h });
type Box = { min: Vec3; max: Vec3 };
function weltNetzBox(o: SzObjekt): Box {
  assert.equal(o.art, "netz");
  const b = netzBox((o as Extract<SzObjekt, { art: "netz" }>).netz)!;
  const t = (p: Vec3) => anwenden(o.platzierung, p);
  return { min: t(b.min), max: t(b.max) };
}
const masse = (b: Box) => [0, 1, 2].map((a) => b.max[a] - b.min[a]);
const XY = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
async function regionsFlaechen(ids: string[]): Promise<number[]> {
  const kurven = ids.map((id) => (objekt(id) as Extract<SzObjekt, { art: "kurve" }>).handle);
  const r = await k().anfrage("regionen", { ebene: XY, kurven });
  return (await Promise.all(r.regionen.map((h) => info(h)))).map((i) => i.flaeche).sort((a, b) => a - b);
}
// Ablehnung: Fehlermeldung, kein Schritt, nichts geändert
async function ablehnung(d: { name: string; daten: Uint8Array }, muster: RegExp) {
  const objekte = zustand.value.szene.objekte.size;
  const schritt = schrittName.value.zurueck;
  await assert.rejects(dateiImportieren(d), (e: Error) => muster.test(e.message));
  assert.equal(meldung.value?.art, "fehler");
  assert.match(meldung.value!.text, muster);
  assert.equal(zustand.value.szene.objekte.size, objekte);
  assert.equal(schrittName.value.zurueck, schritt, "kein Verlaufsschritt");
  assert.equal(aktiv.value, null);
}

console.log(`Kern: ${kernArt}`);

// ── Erkennung ───────────────────────────────────────────────────────────────────────────────────────────────
await test("Erkennung über Endung UND Kopf: starke Kennung schlägt falsche Endung, schwache nur ohne Endung", () => {
  assert.equal(formatErkennen("a.stl", datei("wuerfel-binaer.stl").daten).format.id, "stl");
  assert.equal(kopfErkennen(datei("wuerfel-binaer.stl").daten)?.format, "stl"); // Größe 84 + 50·12
  assert.equal(kopfErkennen(datei("zwei-teile.3mf").daten)?.format, "3mf");
  assert.equal(kopfErkennen(datei("klotz.glb").daten)?.format, "gltf");
  assert.equal(kopfErkennen(datei("formen.svg").daten)?.format, "svg");
  assert.equal(kopfErkennen(datei("langloch-bulge.dxf").daten)?.format, "dxf");
  assert.equal(kopfErkennen(datei("raster.png").daten)?.format, "bild");
  assert.equal(kopfErkennen(datei("wuerfel.fbx").daten)?.format, "fbx");
  assert.equal(kopfErkennen(datei("wuerfel-zoll.amf").daten)?.format, "amf");
  assert.equal(kopfErkennen(datei("zylinder.igs").daten)?.format, "iges");
  // PLY-Inhalt mit Endung .stl: als PLY gelesen, mit Warnung
  const e = formatErkennen("scan.stl", datei("wuerfel.ply").daten);
  assert.equal(e.format.id, "ply");
  assert.match(e.warnung!, /Endung \.stl passt nicht zum Inhalt – als PLY gelesen/);
  // Ohne Endung: schwache Kennungen (OBJ-Zeilen, OpenSCAD)
  assert.equal(formatErkennen("ohne", datei("zwei-teile-yoben.obj").daten).format.id, "obj");
  assert.equal(formatErkennen("ohne", datei("quader.scad").daten).format.id, "scad");
  assert.throws(() => formatErkennen("x.xyz", text("irgendwas")), /Format nicht erkannt \(Endung \.xyz\)/);
  assert.throws(() => formatErkennen("leer.stl", new Uint8Array()), /ist leer/);
  // Endungsliste im Hauptprozess (Dateidialog) = Liste der Oberfläche
  const main = readFileSync(new URL("../electron/main.cjs", import.meta.url), "utf8");
  const liste = JSON.parse(/const IMPORT_ENDUNGEN = (\[[^\]]*\])/.exec(main)![1]);
  assert.deepEqual(liste, [...IMPORT_ENDUNGEN]);
});

// ── STL (wie Blender: Fülldaten, ASCII und binär) ──────────────────────────────────────────────────────────
await test("STL binär: Würfel 10 mm → ein Netzkörper, Volumen 1000 mm³, mittig aufs Bett, 28 Punkte verschweißt", async () => {
  leeren();
  const e = await dateiImportieren(datei("wuerfel-binaer.stl"));
  assert.equal(e.format, "stl");
  assert.equal(e.koerper.length, 1);
  nahe(e.koerper[0].volumen, 1000);
  const o = objekt(e.koerper[0].id);
  assert.equal(o.art, "netz");
  assert.equal(o.name, "wuerfel-binaer");
  const b = weltNetzBox(o);
  assert.deepEqual(masse(b), [10, 10, 10]);
  assert.deepEqual(b.min, [-5, -5, 0], "Bettmitte = Ursprung, Unterseite auf Z = 0");
  assert.ok(e.warnungen.some((w) => /28 Punkte verschweißt/.test(w)), e.warnungen.join(" | "));
  assert.deepEqual(zustand.value.auswahl.objekte, [o.id]);
});
// Entscheidung zur Alltagssprache: die Werkstatt behält „Netzkörper“ – richtig auch für OBJ, 3MF, PLY und glTF –,
// „Geführt“ sagt „STL-Teil“
await test("Meldung nach dem Import eines Netzes: die Werkstatt sagt „1 Netzkörper“ bzw. „2 Netzkörper“ (auch für OBJ), „Geführt“ „1 STL-Teil“ bzw. „2 STL-Teile“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const importiert = async (name: string) => {
    leeren();
    await dateiImportieren(datei(name));
    return meldung.value?.text ?? "";
  };
  try {
    anordnungSetzen("werkstatt");
    assert.match(await importiert("wuerfel-binaer.stl"), /^„wuerfel-binaer\.stl“ importiert – 1 Netzkörper, /);
    const obj = await importiert("zwei-teile-yoben.obj");
    assert.match(obj, /^„zwei-teile-yoben\.obj“ importiert – 2 Netzkörper, /);
    assert.doesNotMatch(obj, /STL/, "eine OBJ-Datei heißt in der Werkstatt nicht STL");
    anordnungSetzen("gefuehrt");
    const text1 = await importiert("wuerfel-binaer.stl");
    assert.match(text1, /^„wuerfel-binaer\.stl“ importiert – 1 STL-Teil, /);
    const text2 = await importiert("zwei-teile-yoben.obj");
    assert.match(text2, /importiert – 2 STL-Teile, /);
    assert.ok(!/Netz/.test(text1 + text2), `${text1} | ${text2}`);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("STL binär mit „solid“-Kopf und 37 Byte Fülldaten → binär gelesen, Fülldaten gemeldet; abgeschnitten → Teil + Warnung; leer → Fehler", async () => {
  const f = datei("wuerfel-fuell.stl");
  const r = stlLesen(f.daten);
  assert.equal(r.binaer, true);
  assert.equal(r.dreiecke, 12);
  assert.match(r.warnungen.join(), /37 Byte Fülldaten/);
  const halb = stlLesen(f.daten.subarray(0, 84 + 50 * 5 + 20));
  assert.equal(halb.dreiecke, 5);
  assert.match(halb.warnungen.join(), /abgeschnitten: 5 von 12/);
  assert.throws(() => stlLesen(text("solid leer\nendsolid leer\n")), /keine Dreiecke/);
  const e = await dateiImportieren(f);
  nahe(e.koerper[0].volumen, 1000);
  assert.ok(e.warnungen.some((w) => /Fülldaten/.test(w)));
});

await test("STL ASCII 20 × 10 × 5 → 1000 mm³; Einheit Zoll ×25,4³, Maßstab 2 ×8; ein Verlaufsschritt je Import", async () => {
  leeren();
  const e = await dateiImportieren(datei("quader-ascii.stl"));
  nahe(e.koerper[0].volumen, 1000);
  assert.deepEqual(masse(weltNetzBox(objekt(e.koerper[0].id))), [20, 10, 5]);
  const z = await dateiImportieren(datei("quader-ascii.stl"), { optionen: { einheit: "zoll" } });
  nahe(z.koerper[0].volumen, 1000 * 25.4 ** 3, 1e-5);
  const m = await dateiImportieren(datei("quader-ascii.stl"), { optionen: { massstab: 2 } });
  nahe(m.koerper[0].volumen, 8000, 1e-6);
  assert.equal(objekt(m.koerper[0].id).name, "quader-ascii 3", "Name an belegten vorbei");
  // rechts neben die Szene, vorn bündig, auf dem Bett
  const b1 = weltNetzBox(objekt(z.koerper[0].id)), b2 = weltNetzBox(objekt(m.koerper[0].id));
  nahe(b2.min[0], b1.max[0] + 15);
  assert.equal(b2.min[2], 0);
  assert.match(schrittName.value.zurueck ?? "", /Import quader-ascii\.stl/);
  rueckgaengig();
  assert.equal(zustand.value.szene.objekte.has(m.koerper[0].id), false);
  assert.equal(zustand.value.szene.objekte.has(z.koerper[0].id), true, "nur der letzte Import ist weg");
  await assert.rejects(dateiImportieren(datei("quader-ascii.stl"), { optionen: { einheit: "datei" } }), /einheit:/);
});

// ── OBJ (Y oben), 3MF (Mehrteil, Einheit), PLY, glTF, AMF, FBX ─────────────────────────────────────────────
await test("OBJ mit Y oben: zwei Objekte → zwei Netzkörper „Fuss“/„Kopf“, Y→Z gedreht; achse z lässt sie stehen; zusammen → einer", async () => {
  leeren();
  const e = await dateiImportieren(datei("zwei-teile-yoben.obj"));
  assert.deepEqual(e.koerper.map((x) => x.name), ["Fuss", "Kopf"]);
  nahe(e.koerper[0].volumen, 20 * 4 * 10);
  nahe(e.koerper[1].volumen, 216);
  assert.deepEqual(masse(weltNetzBox(objekt(e.koerper[0].id))), [20, 10, 4], "Y oben: Höhe 4 wird Z");
  // Kopf sitzt auf dem Fuß (Lage zueinander bleibt): Unterseite Kopf = Oberseite Fuß
  nahe(weltNetzBox(objekt(e.koerper[1].id)).min[2], 4);
  const z = await dateiImportieren(datei("zwei-teile-yoben.obj"), { optionen: { achse: "z" } });
  assert.deepEqual(masse(weltNetzBox(objekt(z.koerper[0].id))), [20, 4, 10]);
  const eins = await dateiImportieren(datei("zwei-teile-yoben.obj"), { optionen: { teile: "zusammen" } });
  assert.equal(eins.koerper.length, 1);
  nahe(eins.koerper[0].volumen, 800 + 216);
});

await test("3MF (Einheit Zentimeter, Komponente mit Maßstab 2, zwei Build-Items) → „Klein“ 1000 mm³ und „Gross“ 8000 mm³, Lage zueinander bleibt", async () => {
  leeren();
  const e = await dateiImportieren(datei("zwei-teile.3mf"));
  assert.deepEqual(e.koerper.map((x) => x.name), ["Klein", "Gross"]);
  nahe(e.koerper[0].volumen, 1000, 1e-6);
  nahe(e.koerper[1].volumen, 8000, 1e-6);
  const a = weltNetzBox(objekt(e.koerper[0].id)), b = weltNetzBox(objekt(e.koerper[1].id));
  nahe(a.min[0] - b.min[0], 50, 1e-6, 1e-4); // Item 1 bei x = 5 cm, Item 2 bei y = 3 cm
  nahe(b.min[1] - a.min[1], 30, 1e-6, 1e-4);
  assert.deepEqual(masse(b).map((x) => Math.round(x * 1e4) / 1e4), [20, 20, 20]);
  // Einheit überschreiben: „mm“ statt der Datei-Einheit → zehnmal kleiner
  const mm = await dateiImportieren(datei("zwei-teile.3mf"), { optionen: { einheit: "mm" } });
  nahe(mm.koerper[0].volumen, 1, 1e-6);
});

await test("PLY (Quads) → 512 mm³; glTF/GLB (Meter, Y oben, Knoten-Verschiebung) → 20 × 30 × 10 mm; AMF (Zoll) → 25,4³; FBX (cm, Y oben) → 20³", async () => {
  leeren();
  nahe((await dateiImportieren(datei("wuerfel.ply"))).koerper[0].volumen, 512);
  const g = await dateiImportieren(datei("klotz.glb"));
  assert.equal(g.koerper[0].name, "klotz", "ein Teil heißt wie die Datei");
  nahe(g.koerper[0].volumen, 20 * 10 * 30, 1e-5);
  assert.deepEqual(masse(weltNetzBox(objekt(g.koerper[0].id))).map((x) => Math.round(x * 1e3) / 1e3), [20, 30, 10]);
  // Lage aus der Datei, nicht aufs Bett: die Knoten-Verschiebung x = 1 m bleibt
  const d = await dateiImportieren(datei("klotz.glb"), { optionen: { ablage: "datei", aufsBett: false } });
  nahe(weltNetzBox(objekt(d.koerper[0].id)).min[0], 1000, 1e-6, 1e-3);
  nahe((await dateiImportieren(datei("wuerfel-zoll.amf"))).koerper[0].volumen, 25.4 ** 3, 1e-5);
  const f = await dateiImportieren(datei("wuerfel.fbx"));
  nahe(f.koerper[0].volumen, 8000, 1e-5);
});

// ── Kurven: DXF (Bulge exakt, Block in Zoll), SVG (Bézier, Kreis, Rechteck) ──────────────────────────────
await test("DXF mit Bulge → Bögen exakt: Langloch-Region 800 + 100π, Kreis 25π; Bulge-Formel R = (s² + a²)/(2s)", async () => {
  // Formel gegen die Kreismitte aus den drei Punkten (positiver Bulge = gegen den Uhrzeigersinn)
  for (const bulge of [0.25, 1, -0.6, 2.5]) {
    const a: P2 = [3, 1], b: P2 = [11, 7];
    const k2 = bulgeBogen(a, b, bulge);
    assert.equal(k2.art, "bogen");
    const m = (k2 as { m: P2 }).m;
    const c = kreisMitte(a, m, b)!;
    nahe(Math.hypot(a[0] - c[0], a[1] - c[1]), bulgeRadius(10, bulge), 1e-12);
    // eingeschlossener Winkel 4·atan(bulge), Richtung: Kreuzprodukt (a−c)×(b−c) > 0 ⇔ gegen den Uhrzeigersinn (≤ 180°)
    const kreuz = (a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0]);
    if (Math.abs(bulge) < 1) assert.equal(Math.sign(kreuz), Math.sign(bulge));
  }
  leeren();
  const e = await dateiImportieren(datei("langloch-bulge.dxf"), { optionen: { ablage: "datei" } });
  assert.equal(e.format, "dxf");
  assert.equal(e.objekte.length, 7, "2 Linien + 2 Bögen (Langloch), Kreis, Bogen, Linie");
  assert.ok(e.objekte.every((o) => o.art === "kurve"));
  const fl = await regionsFlaechen(e.objekte.map((o) => o.id));
  assert.equal(fl.length, 2);
  nahe(fl[0], 25 * Math.PI, 1e-7);
  nahe(fl[1], 800 + 100 * Math.PI, 1e-7);
  const gruppe = (objekt(e.objekte[0].id) as { gruppe?: string }).gruppe;
  assert.ok(gruppe && zustand.value.szene.gruppen.some((g) => g.id === gruppe && g.name === "langloch-bulge"), "Kurven als Gruppe");
});

await test("DXF in Zoll: INSERT (Maßstab 2, 90°) → senkrechte Linie 50,8 mm; TEXT gemeldet", async () => {
  leeren();
  const e = await dateiImportieren(datei("block-zoll.dxf"), { optionen: { ablage: "datei" } });
  assert.equal(e.objekte.length, 1);
  const i = await info((objekt(e.objekte[0].id) as Extract<SzObjekt, { art: "kurve" }>).handle);
  nahe(i.max[0] - i.min[0], 0, 0, 1e-6);
  nahe(i.max[1] - i.min[1], 50.8, 1e-9);
  nahe(i.min[0], 5 * 25.4, 1e-9);
  assert.ok(e.warnungen.some((w) => /1× TEXT/.test(w)), e.warnungen.join(" | "));
});

await test("SVG (100 × 50 mm, viewBox 200 × 100): Bézier-Fläche 1200 mm² (∫y dx analytisch), Kreis r 10 exakt, Rechteck 20 × 5, <text> gemeldet", async () => {
  leeren();
  const e = await dateiImportieren(datei("formen.svg"), { optionen: { ablage: "datei" } });
  assert.equal(e.objekte.length, 3);
  const fl = await regionsFlaechen(e.objekte.map((o) => o.id));
  assert.equal(fl.length, 3);
  nahe(fl[0], 100, 1e-9); // Rechteck 20 × 5
  nahe(fl[1], 100 * Math.PI, 1e-9); // Kreis exakt (kein Sehnenzug)
  nahe(fl[2], 1200, 1e-3); // Sehnen ≤ 0,01 mm
  // Höhe des Bézier-Buckels: ¾ · 80 Einheiten · 0,5 mm = 30 mm; Y zeigt nach oben (Datei: y nach unten)
  const i = await info((objekt(e.objekte[0].id) as Extract<SzObjekt, { art: "kurve" }>).handle);
  nahe(i.max[1] - i.min[1], 30, 0, 0.011);
  nahe(i.min[1], -50, 0, 1e-9);
  assert.ok(e.warnungen.some((w) => /<text>/.test(w)));
});

// ── Bilder ──────────────────────────────────────────────────────────────────────────────────────────────────
await test("PNG mit pHYs → Referenzbild 40 × 20 mm, kein Verlaufsschritt; Breite vorgegeben → 80 × 40; JPEG/WebP-Kopf", async () => {
  leeren();
  const s = stand.peek();
  const e = await dateiImportieren(datei("raster.png"));
  assert.equal(e.objekte[0].art, "referenzbild");
  const r = referenzbilder.value.at(-1)!;
  assert.deepEqual([r.breite, r.hoehe], [40, 20]);
  assert.equal(stand.peek(), s, "kein Verlaufsschritt");
  await dateiImportieren(datei("raster.png"), { optionen: { bildBreite: 80, ebene: "xz" } });
  const r2 = referenzbilder.value.at(-1)!;
  assert.deepEqual([r2.breite, r2.hoehe, r2.ebene], [80, 40, "xz"]);
  nahe(r2.mitte[2], 20, 0, 1e-9); // XZ: Unterkante auf dem Bett
  assert.equal(referenzbilderEntfernen(), 2);
  // JPEG: SOI, APP0 JFIF 300 dpi, SOF0 640 × 480
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1, 0x2c, 1, 0x2c, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 0xe0, 2, 0x80, 3]);
  const j = bildKopfLesen(jpg);
  assert.deepEqual([j.breite, j.hoehe], [640, 480]);
  nahe(j.pxJeMm!, 300 / 25.4);
  const webp = new Uint8Array(30);
  webp.set(text("RIFF"), 0);
  webp.set(text("WEBPVP8X"), 8);
  webp.set([0x3f, 0x01, 0x00, 0xc7, 0x00, 0x00], 24); // 320 × 200
  assert.deepEqual([bildKopfLesen(webp).breite, bildKopfLesen(webp).hoehe], [320, 200]);
});

// ── Kern-Formate ────────────────────────────────────────────────────────────────────────────────────────────
await test("IGES: nativ → Zylinder π·25·10 mm³; WASM → verständlich „geht nur mit dem nativen Kern“", async () => {
  leeren();
  if (kernArt === "nativ") {
    const e = await dateiImportieren(datei("zylinder.igs"));
    assert.equal(e.format, "iges");
    nahe(e.koerper[0].volumen, 250 * Math.PI, 1e-4);
  } else await ablehnung(datei("zylinder.igs"), /IGES geht nur mit dem nativen Kern/);
});

await test("BREP aus dem Kern → Körper, Volumen gleich; Maßstab 2 und Y oben über „einbacken“ (×8, Höhe ↔ Tiefe)", async () => {
  leeren();
  const h = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [10, 20, 30] } })).koerper;
  const { daten } = await k().anfrage("exportieren", { format: "brep", handles: [h] });
  const e = await dateiImportieren({ name: "quader.brep", daten });
  nahe(e.koerper[0].volumen, 6000, 1e-9);
  const y = await dateiImportieren({ name: "quader.brep", daten }, { optionen: { massstab: 2, achse: "y" } });
  nahe(y.koerper[0].volumen, 48000, 1e-9);
  const o = objekt(y.koerper[0].id) as Extract<SzObjekt, { art: "koerper" }>;
  const i = await info(o.handle);
  assert.deepEqual([0, 1, 2].map((a) => Math.round((i.max[a] - i.min[a]) * 1e6) / 1e6), [20, 60, 40], "Y oben: (x, y, z) → (x, −z, y)");
});

// ── OpenSCAD ────────────────────────────────────────────────────────────────────────────────────────────────
await test("OpenSCAD suchen: relative PATH-Einträge und ein relativer FORMWERK_OPENSCAD zählen nicht, gestartet wird der aufgelöste absolute Pfad", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, chmodSync, symlinkSync, realpathSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join, isAbsolute } = await import("node:path");
  const o = mkdtempSync(join(tmpdir(), "formwerk-scad-suche-"));
  const vorher = process.cwd();
  try {
    mkdirSync(join(o, "bin"));
    writeFileSync(join(o, "bin", "openscad"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(o, "bin", "openscad"), 0o755);
    process.chdir(o); // „bin“ und „.“ zeigten jetzt auf die fremde Datei
    const r = openscadFinden({ PATH: ["bin", ".", ""].join(":"), FORMWERK_OPENSCAD: "bin/openscad" });
    assert.ok(r === null || (isAbsolute(r) && !r.startsWith(realpathSync(o))), `relativ gefunden: ${r}`);
    // Ein absoluter Verweis wird aufgelöst: gestartet wird die echte Datei
    symlinkSync(join(o, "bin", "openscad"), join(o, "verweis"));
    assert.equal(openscadFinden({ PATH: "", FORMWERK_OPENSCAD: join(o, "verweis") }), realpathSync(join(o, "bin", "openscad")));
  } finally {
    process.chdir(vorher);
    rmSync(o, { recursive: true, force: true });
  }
});
await test("OpenSCAD: cube([10,20,30]) → Netzkörper 6000 mm³; 2D (square) → Kurven 12 × 5; fehlt OpenSCAD → Installationshinweis", async () => {
  if (!openscadFinden()) return console.log("  (übersprungen: OpenSCAD fehlt)");
  leeren();
  const e = await dateiImportieren(datei("quader.scad"));
  assert.equal(e.format, "scad");
  nahe(e.koerper[0].volumen, 6000, 1e-6);
  assert.deepEqual(masse(weltNetzBox(objekt(e.koerper[0].id))), [10, 20, 30]);
  // Ohne Pfad (Text, z. B. aus dem Browser) geht es auch
  const t = await dateiImportieren({ name: "quader.scad", daten: datei("quader.scad").daten });
  nahe(t.koerper[0].volumen, 6000, 1e-6);
  const f = await dateiImportieren(datei("flach.scad"), { optionen: { ablage: "datei" } });
  assert.ok(f.objekte.length >= 1 && f.objekte.every((o) => o.art === "kurve"));
  const fl = await regionsFlaechen(f.objekte.map((o) => o.id));
  nahe(fl[0], 60, 1e-6);
  await assert.rejects(openscadRendern({ text: "cube(1);", programm: "/nicht/da/openscad" }), (x: Error & { code?: string }) => x.code === "openscad_fehlt" && /nicht installiert.*pacman -S openscad/.test(x.message));
  await assert.rejects(dateiImportieren({ name: "kaputt.scad", daten: text("cube([1,2,3]") }), /OpenSCAD meldet einen Fehler/);
});

// ── Kaputte Dateien ─────────────────────────────────────────────────────────────────────────────────────────
await test("Kaputt: leer, abgeschnittenes 3MF, OBJ ohne Flächen, DXF ohne ENTITIES, SVG ohne Formen, unbekannt → Meldung, nichts geändert", async () => {
  leeren();
  await ablehnung({ name: "leer.stl", daten: new Uint8Array() }, /ist leer/);
  const m = datei("zwei-teile.3mf").daten;
  await ablehnung({ name: "halb.3mf", daten: m.subarray(0, 300) }, /kein lesbares ZIP|3MF/);
  await ablehnung({ name: "punkte.obj", daten: text("v 0 0 0\nv 1 0 0\n") }, /keine Flächen \(nur 2 Punkte\)/);
  await ablehnung({ name: "x.dxf", daten: text("0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n") }, /kein ENTITIES-Abschnitt/);
  await ablehnung({ name: "leer.svg", daten: text('<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm"><text>x</text></svg>') }, /enthält keine Kurven/);
  await ablehnung({ name: "x.xyz", daten: text("hallo") }, /Format nicht erkannt/);
  await ablehnung({ name: "wolke.ply", daten: text("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n") }, /Punktwolke/);
});

// ── Mehrere Dateien, Dialog, Fern ───────────────────────────────────────────────────────────────────────────
await test("Mehrere Dateien: je Datei ein Verlaufsschritt, Fehlerbericht je Datei („2 von 3 Dateien importiert · leer.stl …“)", async () => {
  leeren();
  const s = stand.peek();
  const b = await dateienImportieren([datei("wuerfel-binaer.stl"), { name: "leer.stl", daten: new Uint8Array() }, datei("wuerfel.ply")]);
  assert.equal(b.ergebnisse.length, 2);
  assert.deepEqual(b.fehler.map((f) => f.datei), ["leer.stl"]);
  assert.equal(meldung.value?.art, "fehler");
  assert.match(meldung.value!.text, /2 von 3 Dateien importiert · „leer\.stl“ ist leer/);
  assert.equal(stand.peek(), s + 2);
  assert.equal(zustand.value.szene.objekte.size, 2);
  await assert.rejects(dateienImportieren([{ name: "a.stl", daten: new Uint8Array() }, { name: "b.xyz", daten: text("?") }]), /Keine der 2 Dateien importiert/);
});

async function frage(): Promise<Anforderung> {
  const f = await naechsteAnforderung(undefined, 20_000);
  assert.ok(f, "Dialog erwartet");
  return f;
}
const infoText = (f: Anforderung) => (Array.isArray(f.info) ? f.info.map((z) => `${z.name ?? ""}: ${z.wert}`).join(" | ") : String(f.info));

await test("Dialog: „Ergibt 10 × 10 × 10 mm“, Einheit cm → 100 × 100 × 100 mm, Enter importiert; die Wahl wird je Format gemerkt; Esc → nichts", async () => {
  leeren();
  einstellungen.value = { ...einstellungen.value, befehlsVorgaben: {} };
  const lauf = dateiImportieren(datei("wuerfel-binaer.stl"), { dialog: true });
  let f = await frage();
  assert.match(infoText(f), /Ergibt: 10 × 10 × 10 mm/);
  const einheit = f.gruppen!.find((g) => g.id === "einheit")!;
  assert.equal(einheit.optionen.find((o) => o.an)?.wert, "mm");
  assert.ok(f.gruppen!.some((g) => g.id === "achse") && f.felder.some((x) => x.id === "massstab" && x.ort === "seite"));
  antworten({ art: "wahl", gruppe: "einheit", wert: "cm" });
  f = await frage();
  assert.match(infoText(f), /Ergibt: 100 × 100 × 100 mm/);
  antworten({ art: "feld", feld: "massstab", wert: 0.5 });
  f = await frage();
  assert.match(infoText(f), /Ergibt: 50 × 50 × 50 mm/);
  antworten({ art: "fertig" });
  const e = await lauf;
  nahe(e.koerper[0].volumen, 125_000, 1e-6);
  // Nächster Dialog für STL: cm und 0,5 vorgewählt
  const lauf2 = dateiImportieren(datei("wuerfel-binaer.stl"), { dialog: true });
  f = await frage();
  assert.equal(f.gruppen!.find((g) => g.id === "einheit")!.optionen.find((o) => o.an)?.wert, "cm");
  assert.equal(f.felder.find((x) => x.id === "massstab")?.wert, 0.5);
  const objekte = zustand.value.szene.objekte.size;
  abbrechen("nutzer");
  await assert.rejects(lauf2, (x: Error & { grund?: string }) => x.grund === "nutzer");
  assert.equal(zustand.value.szene.objekte.size, objekte);
  // Ohne Dialog (Fern, Tests) gilt die Vorgabe, nicht das Gemerkte
  nahe((await dateiImportieren(datei("wuerfel-binaer.stl"))).koerper[0].volumen, 1000);
});

await test("Dialog bei mehreren Dateien: „So auch für die übrigen“ übernimmt die Wahl ohne weitere Frage", async () => {
  leeren();
  einstellungen.value = { ...einstellungen.value, befehlsVorgaben: {} };
  const lauf = dateienImportieren([datei("wuerfel-binaer.stl"), datei("quader-ascii.stl")], { dialog: true });
  let f = await frage();
  assert.ok(f.felder.some((x) => x.id === "alleGleich"));
  antworten({ art: "feld", feld: "massstab", wert: 2 });
  f = await frage();
  antworten({ art: "feld", feld: "alleGleich", wert: true });
  f = await frage();
  antworten({ art: "fertig" });
  const b = await lauf;
  assert.equal(b.ergebnisse.length, 2);
  nahe(b.ergebnisse[1].koerper[0].volumen, 8000);
});

const fernKontext = (signal = new AbortController().signal): FernKontext => ({ methode: "datei.importieren", signal, client: { id: 1, name: "test", cwd: null }, zeitlimitMs: 300_000 });
const fehlerCode = (code: string) => (e: unknown) => e instanceof FernFehler && e.kuerzel === code;

await test("Fern: datei.importieren {pfad, einheit, achse, teile} → Format, Objekte, Stand; ungültige Option → befehl_fehler", async () => {
  leeren();
  const d = datei("zwei-teile-yoben.obj");
  const r = await importFern({ params: { pfad: d.pfad, achse: "z", teile: "zusammen", einheit: "cm" }, daten: d.daten }, fernKontext());
  assert.equal(r.format, "obj");
  assert.equal(r.koerper.length, 1);
  nahe(r.koerper[0].volumen, 1016 * 1000, 1e-6);
  assert.deepEqual(r.objekte!.map((o) => o.art), ["netz"]);
  assert.equal(r.stand, stand.peek());
  await assert.rejects(importFern({ params: { pfad: "/x/a.svg", einheit: "zoll" }, daten: datei("formen.svg").daten }, fernKontext()), fehlerCode("befehl_fehler"));
});

// ── Regressionen ──────────────────────────────────────────────────────────────────────
await test("konkaves OBJ-Vieleck (U-Form, Fläche 7) wird per Ohrenschneiden zerlegt – Dreiecksfläche 7, nicht 11", () => {
  const r = objLesen("v 0 0 0\nv 3 0 0\nv 3 3 0\nv 2 3 0\nv 2 1 0\nv 1 1 0\nv 1 3 0\nv 0 3 0\nf 1 2 3 4 5 6 7 8\n");
  const p = r.teile[0].positionen, t = r.teile[0].indizes!;
  let flaeche = 0, vorzeichen = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((j) => [p[3 * j], p[3 * j + 1]]);
    const k2 = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    flaeche += Math.abs(k2);
    vorzeichen += Math.sign(k2);
  }
  nahe(flaeche, 7, 1e-12);
  assert.equal(vorzeichen, t.length / 3, "Windung bleibt gegen den Uhrzeigersinn");
});

await test("PLY mit Flächen-UVs (Lader liefert Dreieckssuppe ohne Index) ist keine Punktwolke", async () => {
  const ply = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nproperty list uchar float texcoord\nend_header\n0 0 0\n4 0 0\n0 3 0\n3 0 1 2 6 0 0 1 0 0 1\n";
  const t = await plyLesen(text(ply));
  assert.equal(t.length, 1);
  assert.equal((t[0].indizes?.length ?? t[0].positionen.length / 3) / 3, 1);
});

// Kleines GLB: ein Dreieck, optional mit Instanzen (EXT_mesh_gpu_instancing, Verschiebungen)
function glb(instanzen: number[][] | null): Uint8Array {
  const f32 = (w: number[]) => new Uint8Array(new Float32Array(w).buffer);
  const pos = f32([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const inst = instanzen ? f32(instanzen.flat()) : new Uint8Array();
  const bin = new Uint8Array(pos.length + inst.length);
  bin.set(pos);
  bin.set(inst, pos.length);
  const json: Record<string, unknown> = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...(instanzen && { extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }) }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.length }, ...(instanzen ? [{ buffer: 0, byteOffset: pos.length, byteLength: inst.length }] : [])],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }, ...(instanzen ? [{ bufferView: 1, componentType: 5126, count: instanzen.length, type: "VEC3" }] : [])],
    ...(instanzen && { extensionsUsed: ["EXT_mesh_gpu_instancing"] }),
  };
  let j = text(JSON.stringify(json));
  if (j.length % 4) j = Uint8Array.from([...j, ...new Array(4 - (j.length % 4)).fill(0x20)]);
  const aus = new Uint8Array(12 + 8 + j.length + 8 + bin.length);
  const dv = new DataView(aus.buffer);
  aus.set(text("glTF"), 0);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, aus.length, true);
  dv.setUint32(12, j.length, true);
  aus.set(text("JSON"), 16);
  aus.set(j, 20);
  dv.setUint32(20 + j.length, bin.length, true);
  aus.set(text("BIN\0"), 24 + j.length);
  aus.set(bin, 28 + j.length);
  return aus;
}
await test("glTF-Instanzen (EXT_mesh_gpu_instancing, x = 0 und x = 10) → zwei Teile an beiden Stellen", async () => {
  const r = await gltfLesen(glb([[0, 0, 0], [10, 0, 0]]));
  assert.equal(r.teile.length, 2);
  const minX = r.teile.map((t) => Math.min(t.positionen[0], t.positionen[3], t.positionen[6])).sort((a, b) => a - b);
  assert.deepEqual(minX, [0, 10]);
  assert.equal((await gltfLesen(glb(null))).teile.length, 1);
});

await test("FBX mit UnitScaleFactor 100 → 1 m je Einheit (Würfel 2 → 2000 mm), Vorgabe „aus der Datei“", async () => {
  const roh = new TextDecoder().decode(datei("wuerfel.fbx").daten).replace('"UnitScaleFactor", "double", "Number", "",1', '"UnitScaleFactor", "double", "Number", "",100');
  const e = await dateiImportieren({ name: "meter.fbx", daten: text(roh) });
  nahe(e.koerper[0].volumen, 2000 ** 3, 1e-5);
});

await test("DXF – Viertelbogen unter INSERT (2 × 1) wird Ellipsenbogen (x²/4 + y² = 1); CIRCLE mit schräger Normale samt Erhebung", () => {
  const dxf = (teile: string[]) => ["0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "2", "B", "10", "0", "20", "0", "0", "ARC", "10", "0", "20", "0", "40", "1", "50", "0", "51", "90", "0", "ENDBLK", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", ...teile, "0", "ENDSEC", "0", "EOF"].join("\n");
  const r = dxfLesen(dxf(["0", "INSERT", "2", "B", "10", "0", "20", "0", "41", "2", "42", "1"]));
  const k2 = r.kurven[0];
  assert.equal(k2.art, "polylinie");
  for (const [x, y] of (k2 as { punkte: P2[] }).punkte) nahe((x / 2) ** 2 + y ** 2, 1, 0, 1e-9);
  // ähnlich (2 × 2, gedreht): bleibt ein exakter Bogen
  assert.equal(dxfLesen(dxf(["0", "INSERT", "2", "B", "41", "2", "42", "2", "50", "30"])).kurven[0].art, "bogen");
  // CIRCLE Mitte (0, 0, 10) im OCS, Normale (0; 0,6; 0,8): Weltmitte (0, 6, 8) → projiziert y = 6
  const c = dxfLesen(dxf(["0", "CIRCLE", "10", "0", "20", "0", "30", "10", "40", "2", "210", "0", "220", "0.6", "230", "0.8"])).kurven[0] as { punkte: P2[] };
  const ys = c.punkte.map((p) => p[1]);
  nahe((Math.max(...ys) + Math.min(...ys)) / 2, 6, 0, 1e-9);
  nahe(Math.max(...ys) - Math.min(...ys), 2 * 2 * 0.8, 0, 1e-9); // Kreis r 2, um 36,87° gekippt → Ellipse 4 × 3,2
});

await test("verschachteltes <svg> mit eigener viewBox (20 × 20 für 10 × 10) → Rechteck 20 × 20 mm", () => {
  const r = svgDokumentLesen('<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><svg x="5" y="5" width="20" height="20" viewBox="0 0 10 10"><rect width="10" height="10"/></svg></svg>');
  const b = kurvenBox(r.kurven)!;
  nahe(b.max[0] - b.min[0], 20, 1e-12);
  nahe(b.max[1] - b.min[1], 20, 1e-12);
  nahe(b.min[0], 5, 1e-12);
});

await test("3MF mit unit='inch' (einfache Anführungszeichen) → 25,4 mm je Einheit", () => {
  const modell = `<?xml version="1.0"?><model unit='inch' xmlns='http://schemas.microsoft.com/3dmanufacturing/core/2015/02'><resources><object id='1' type='model'><mesh><vertices><vertex x='0' y='0' z='0'/><vertex x='1' y='0' z='0'/><vertex x='0' y='1' z='0'/></vertices><triangles><triangle v1='0' v2='1' v3='2'/></triangles></mesh></object></resources><build><item objectid='1'/></build></model>`;
  const r = dreimfLesen(zipSync({ "3D/3dmodel.model": text(modell) }));
  assert.equal(r.mmJeEinheit, 25.4);
  assert.equal(r.teile.length, 1);
});

console.log(`\n${n} Import-Tests (alle Formate) grün (${kernArt})`);
if (!existsSync("/usr/bin/openscad")) console.log("  Hinweis: OpenSCAD fehlt – .scad nicht geprüft");
process.exit(0);
