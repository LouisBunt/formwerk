// Wand ziehen (Push/Pull eben) – gegen den Kern, wie per Fern bedient (befehl.ausfuehren mit Flächen als
// Auswahl, Antwort „5“). Quader 20 × 20 × 10 mit Ecke im Ursprung. Sollwerte analytisch:
//   1. Oberseite +5 → V 6 000; −3 → 2 800; −10 → abgelehnt („höchstens −10 mm“)
//   2. Platte mit Durchgangsbohrung Ø 6 mittig, Oberseite +5 → V = 6 000 − 135π = 5 575,88, die Bohrung wächst mit
//   3. Tags von Ober- und Seitenflächen bleiben; eine Ebene auf der Oberseite folgt (z = 15)
//   4. WASM: Fase an der Oberkante, Oberseite −1 → nicht unterstützt; nativ → V 3 590
//   5. Zugmathe des Pfeils: 37 px bei 0,1 mm/px → 3,7 → Raster 4; fein → 3,7; Fang auf eine Ecke bei z = 12 → +2
//   6. Zeit ≤ 150 ms nativ (WASM ≤ 400) je Vorschau-Rechnung
//   rund: Bohrung Ø 6 +1 → Ø 4 (4 000 − 40π), Ø neu 8 → 4 000 − 160π, +3 abgelehnt; Zylinder r 5 +1 → 360π;
//   Kugel nur nativ (r 6); Helfer für Radius, Ø und den radialen Pfeil
//   node scripts/pushpull-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { ebenenAktuell } from "../src/app/ebenen.ts";
import { infoVon } from "../src/app/infos.ts";
import { k, kernSetzen, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, type Antwort, antworten, meldung, type Punkt, starten } from "../src/befehle/rahmen.ts";
import { vorschauErsetztListe, vorschauListe } from "../src/app/hilfen.ts";
import { loadavg } from "node:os";
import { skriptAnmelden, SKRIPTE } from "../src/befehle/skript.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { bearbeitenAnmelden } from "../src/erzeuger/bearbeiten.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import type { Info, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { ebenenBefehleAnmelden } from "../src/werkzeuge/ebenen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { kantenMass, koerperMass, massMessen, massSchrittName, massSchritte, punktMass } from "../src/werkzeuge/koerpermass.ts";
import { anwenden, invers } from "../src/werkzeuge/mathe.ts";
import { objektSymbol } from "../src/app/ui/symbole.ts";
import { abstandBisPunkt, griffWert, massName, radial, type Rund, rundAbstand, rundAusDurchmesser, rundDurchmesser, rundText, versatzName, wandZiel } from "../src/werkzeuge/pushpull.ts";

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
ebenenBefehleAnmelden();
bearbeitenAnmelden();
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

const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "pushpull-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
type Teil = { objekt: string; art: "flaeche" | "kante"; tag: number };
// Fehler des Befehls (befehl_fehler) als Ergebnis mit status „fehler“ – die Tests prüfen den Text
const befehl = async (id: string, antworten: string[], auswahl?: { objekte?: string[]; teile?: Teil[] }): Promise<BefehlErgebnis | { status: "fehler"; fehler: string }> => {
  meldung.value = null;
  try {
    return await rufen("befehl.ausfuehren", { id, antworten, ...(auswahl && { auswahl: { objekte: auswahl.objekte ?? [], teile: auswahl.teile ?? [] } }) });
  } catch (e) {
    return { status: "fehler", fehler: (e as Error).message };
  }
};
const fertig = async (id: string, antworten: string[], auswahl?: { objekte?: string[]; teile?: Teil[] }) => {
  const r = await befehl(id, antworten, auswahl);
  assert.equal(r.status, "fertig", `${id}: ${JSON.stringify(r).slice(0, 500)}`);
  return r as BefehlErgebnis;
};
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "koerper" }>;
const geo = async (id: string) => (await objektGeometrie(zustand.peek().szene.objekte.get(id)!))!;
const info = async (id: string): Promise<Info> => k().anfrage("info", { handle: objekt(id).handle });
const neu = async () => rufen("projekt.neu", { verwerfen: true });
// Fläche mit lokaler Normale n (die Quader liegen achsparallel)
const flaeche = (i: Info, nn: Vec3, z?: number) => i.flaechen.find((f) => f.ebene && f.ebene.normale.every((x, j) => Math.abs(x - nn[j]) < 1e-9) && (z === undefined || Math.abs(f.mitte[2] - z) < 1e-6))!;
async function quader(): Promise<string> {
  const r = await fertig("koerper.quader", ["@0,0,0", "20 20", "10"]);
  return r.neu[0];
}
const oben = async (id: string): Promise<Teil> => ({ objekt: id, art: "flaeche", tag: flaeche(await info(id), [0, 0, 1]).tag });

await test("5. Zugmathe: 37 px · 0,1 mm/px = 3,7 → Raster 4, fein 3,7, frei 3,7; Fang auf eine Ecke bei z = 12 → +2; Namen", () => {
  const roh = 37 * 0.1;
  assert.equal(griffWert(roh, { raster: 1 }), 4);
  assert.equal(griffWert(roh, { raster: 1, fein: true }), 3.7);
  nahe(griffWert(roh, { raster: 1, frei: true }), 3.7, 1e-12);
  assert.equal(griffWert(-2.6, { raster: 1 }), -3);
  assert.equal(abstandBisPunkt([10, 10, 10], [0, 0, 1], [20, 20, 12]), 2);
  assert.equal(versatzName(5), "Wand verschieben +5 mm");
  assert.equal(versatzName(-2.5, 3), "Wände verschieben −2,5 mm (3)");
  assert.deepEqual([massName([0, 0, 1]), massName([-1, 0, 0]), massName([0, 1, 0]), massName([0.6, 0.8, 0])], ["Höhe", "Breite", "Tiefe", "Dicke"]);
});

await test("1. Oberseite +5 → V 6 000 (ein Schritt, Quader-Erzeuger wird flach); −3 → 2 800; −10 → abgelehnt; 0 → kein Schritt", async () => {
  await neu();
  const id = await quader();
  assert.ok(objekt(id).erzeuger, "Quader ist ein Erzeuger");
  const vorher = zustand.peek();
  const r = await fertig("bearbeiten.versatz", ["5"], { teile: [await oben(id)] });
  assert.deepEqual(r.geaendert, [id]);
  const g = await geo(id);
  nahe(g.volumen, 6000);
  naheVec(g.min, [0, 0, 0]);
  naheVec(g.max, [20, 20, 15]);
  assert.equal(objekt(id).erzeuger, undefined, "Direktbearbeitung macht flach");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher.szene, "ein Schritt (die Auswahl setzt Fern davor eigens)");
  await fertig("bearbeiten.versatz", ["-3"], { teile: [await oben(id)] });
  nahe((await geo(id)).volumen, 2800);
  rueckgaengig();
  const f = await befehl("bearbeiten.versatz", ["-10"], { teile: [await oben(id)] });
  assert.notEqual(f.status, "fertig");
  assert.match(JSON.stringify(f), /höchstens −10 mm/);
  assert.equal(zustand.peek().szene, vorher.szene, "abgelehnt: nichts geändert");
  await fertig("bearbeiten.versatz", ["0"], { teile: [await oben(id)] });
  assert.equal(zustand.peek().szene, vorher.szene, "Abstand 0: kein Schritt");
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test("1b. Netzkörper: Wand ziehen mit gewähltem Netz lehnt ab – Werkstatt „Netzkörper: erst in Körper umwandeln“, „Geführt“ „STL-Teil: erst in einen Körper umwandeln“, keine Versionsnummer", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  await neu();
  const { netzAnlegen } = await import("../src/netz/objekte.ts");
  const stl = await netzAnlegen("Figur", new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]));
  try {
    anordnungSetzen("werkstatt");
    assert.equal(((await befehl("bearbeiten.versatz", ["5"], { objekte: [stl] })) as { fehler?: string }).fehler, "Wand ziehen: Netzkörper: erst in Körper umwandeln");
    anordnungSetzen("gefuehrt");
    assert.equal(((await befehl("bearbeiten.versatz", ["5"], { objekte: [stl] })) as { fehler?: string }).fehler, "Wand ziehen: STL-Teil: erst in einen Körper umwandeln");
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("1c. Maße an einem Netzkörper lehnen ab – Werkstatt „Netzkörper: erst in Körper umwandeln“, „Geführt“ „STL-Teil: …“ (ohne Versionsnummer)", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  await neu();
  const { netzAnlegen } = await import("../src/netz/objekte.ts");
  const stl = await netzAnlegen("Figur", new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]));
  uebernehmen("Fläche gewählt", { ...zustand.peek(), auswahl: { objekte: [], teile: [{ objekt: stl, art: "flaeche", tag: 1 }] } }); // an einem Netzkörper gibt es keine Flächen zum Anklicken – die Auswahl wird gesetzt
  try {
    anordnungSetzen("werkstatt");
    let t = JSON.stringify(await befehl("messen.mass", []));
    assert.match(t, /Netzkörper: erst in Körper umwandeln/);
    assert.doesNotMatch(t, /STL-Teil|0\.95/);
    anordnungSetzen("gefuehrt");
    t = JSON.stringify(await befehl("messen.mass", []));
    assert.match(t, /STL-Teil: erst in einen Körper umwandeln/);
    assert.doesNotMatch(t, /Netzkörper|0\.95/);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("1d. Anordnung „Geführt“: Hinweise zu Teilen mit Maßen und zum Abstand zweier Kanten ohne Push/Pull, Erzeuger und parametrisch – die Werkstatt behält ihre Wörter", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
  const { kantenAbstandGrund, koerperFlachHinweis } = await import("../src/werkzeuge/koerpermass.ts");
  const { flachHinweis } = await import("../src/werkzeuge/pushpull.ts");
  try {
    anordnungSetzen("werkstatt");
    assert.equal(flachHinweis("Platte"), "macht ‚Platte‘ flach – Maß/Parameter ändern hält es parametrisch");
    assert.equal(koerperFlachHinweis("Platte"), "‚Platte‘ wird flach – stattdessen Parameter ändern (Umschalt+E)");
    assert.equal(kantenAbstandGrund(), "Abstand zweier Kanten – nur Anzeige (für Push/Pull zwei Flächen wählen)");
    anordnungSetzen("gefuehrt");
    const texte = [flachHinweis("Platte"), koerperFlachHinweis("Platte"), kantenAbstandGrund()];
    assert.deepEqual(texte, [
      "macht ‚Platte‘ flach – mit „Einstellungen des Teils ändern“ bleiben die Maße änderbar",
      "‚Platte‘ wird flach – ändere stattdessen die Einstellungen des Teils (Umschalt+E)",
      "Abstand zweier Kanten – nur Anzeige (zum Ändern zwei Flächen wählen)",
    ]);
    assert.deepEqual(texte.flatMap((t) => fachwoerterIn(t).map((f) => f.treffer)), []);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("2. Platte mit Bohrung Ø 6 mittig: Oberseite +5 → V = 6 000 − 135π = 5 575,88, die Bohrung wächst mit (ein Zylinder)", async () => {
  await neu();
  const id = await quader();
  // Durchgang M5 mittel 5,5 + Zugabe 0,5 = Ø 6 (die Zugabe wird gemerkt – in diesem Lauf bohrt danach nichts mehr)
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]);
  const i = await info(id);
  nahe(i.volumen, 4000 - 90 * Math.PI, 1e-6);
  await fertig("bearbeiten.versatz", ["5"], { teile: [await oben(id)] });
  const j = await info(id);
  nahe(j.volumen, 6000 - 135 * Math.PI, 1e-6);
  const zyl = j.flaechen.filter((f) => f.typ === "zylinder");
  assert.equal(zyl.length, 1);
  nahe(zyl[0].flaeche, 2 * Math.PI * 3 * 15, 1e-6);
});

await test("3. Tags von Ober- und Seitenflächen bleiben; eine Ebene auf der Oberseite folgt (z = 15)", async () => {
  await neu();
  const id = await quader();
  const i0 = await info(id);
  const ob = flaeche(i0, [0, 0, 1]), vorn = flaeche(i0, [0, -1, 0]);
  const e = await fertig("ebene.versetzt", ["@10,10,10", "0"]);
  const ebene = e.neu[0];
  naheVec((await ebenenAktuell()).get(ebene)!.ebene.ursprung.slice(2), [10]);
  await fertig("bearbeiten.versatz", ["5"], { teile: [{ objekt: id, art: "flaeche", tag: ob.tag }] });
  const i1 = await info(id);
  assert.ok(i1.flaechen.some((f) => f.tag === ob.tag && Math.abs(f.mitte[2] - 15) < 1e-9), "Oberseite behält ihren Tag");
  assert.ok(i1.flaechen.some((f) => f.tag === vorn.tag && Math.abs(f.flaeche - 300) < 1e-6), "Vorderseite behält ihren Tag");
  const lage = (await ebenenAktuell()).get(ebene)!;
  assert.equal(lage.grund, undefined, "Ebene nicht verwaist");
  nahe(lage.ebene.ursprung[2], 15);
});

await test("4. Fase an der Oberkante, Oberseite −1 → WASM „nur im Desktop-Kern“, nativ V 3 590", async () => {
  await neu();
  const id = await quader();
  const i0 = await info(id);
  const kante = i0.kanten.find((x) => Math.abs(x.mitte[1] - -10) < 1e-6 && Math.abs(x.mitte[2] - 10) < 1e-6)!; // lokal: Mitte der Grundfläche im Ursprung
  await fertig("bearbeiten.fase", ["2"], { teile: [{ objekt: id, art: "kante", tag: kante.tag }] });
  nahe((await info(id)).volumen, 3960);
  const r = await befehl("bearbeiten.versatz", ["-1"], { teile: [await oben(id)] });
  if (kernArt !== "nativ") {
    assert.notEqual(r.status, "fertig");
    assert.match(JSON.stringify(r), /nur im Desktop-Kern/);
    return;
  }
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  nahe((await info(id)).volumen, 3590, 1e-6);
});

await test("rund: Helfer – Bohrung r 3 bei Punkt r 2 → +1, Bolzen r 5 bei r 6 → +1; Ø neu ↔ Abstand; Pfeil radial an der Zeigerstelle", () => {
  const bohrung: Rund = { punkt: [10, 10, 0], achse: [0, 0, 1], radius: 3, bohrung: true };
  const bolzen: Rund = { punkt: [0, 0, 0], achse: [0, 0, 1], radius: 5, bohrung: false };
  nahe(rundAbstand(bohrung, [12, 10, 7]), 1);
  nahe(rundAbstand(bolzen, [0, 6, 3]), 1);
  nahe(rundDurchmesser(bohrung, 1), 4);
  nahe(rundDurchmesser(bolzen, 1), 12);
  nahe(rundAusDurchmesser(bohrung, 8), -1);
  nahe(rundAusDurchmesser(bolzen, 8), -1);
  assert.equal(rundText(bohrung, 1), "Bohrung Ø 6 → 4");
  assert.equal(rundText(bolzen, -0.5), "Bolzen Ø 10 → 9");
  naheVec(radial(bohrung, [10, 14, 3]), [0, 1, 0]);
  const info = { flaechen: [{ tag: 7, typ: "zylinder", flaeche: 1, mitte: [10, 10, 5], achse: { punkt: [10, 10, 0], richtung: [0, 0, 1], radius: 3, bohrung: true } }] } as unknown as Info;
  const z = wandZiel(info, 7, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [13, 10, 8])!;
  naheVec(z.punkt, [13, 10, 8]);
  naheVec(z.richtung, [-1, 0, 0]); // Bohrung: Außennormale zeigt zur Achse
  const ohne = wandZiel(info, 7, [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1])!; // doppelt skaliert: r 6 in Welt
  nahe(Math.hypot(ohne.punkt[0] - 20, ohne.punkt[1] - 20), 6);
  nahe(ohne.punkt[2], 10);
});

await test("rund: Platte mit Bohrung Ø 6 – Wand +1 → Ø 4 (4 000 − 40π), Ø neu 8 → 4 000 − 160π; ein Schritt; Tag bleibt", async () => {
  await neu();
  const id = await quader();
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]);
  const i0 = await info(id);
  const zyl = i0.flaechen.find((f) => f.typ === "zylinder")!;
  assert.equal(zyl.achse!.bohrung, true);
  const vorher = zustand.peek().szene;
  const teil: Teil = { objekt: id, art: "flaeche", tag: zyl.tag };
  await fertig("bearbeiten.versatz", ["1"], { teile: [teil] });
  const i1 = await info(id);
  nahe(i1.volumen, 4000 - 40 * Math.PI, 1e-6);
  const z1 = i1.flaechen.find((f) => f.tag === zyl.tag)!;
  nahe(z1.achse!.radius, 2);
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein Schritt");
  // Ø neu als Feld (Fern-Kurzschrift id=wert), dann Enter
  await fertig("bearbeiten.versatz", ["durchmesser=8", "fertig"], { teile: [teil] });
  nahe((await info(id)).volumen, 4000 - 160 * Math.PI, 1e-6);
  rueckgaengig();
  const f = await befehl("bearbeiten.versatz", ["3"], { teile: [teil] });
  assert.notEqual(f.status, "fertig");
  assert.match(JSON.stringify(f), /höchstens \+3 mm/);
});

await test("rund: Zylinder r 5 Mantel +1 → V 360π (Erzeuger wird flach); Kugel → WASM „nur im Desktop-Kern“, nativ r 6", async () => {
  await neu();
  const z = await fertig("koerper.zylinder", ["@0,0,0", "5", "10"]);
  const mantel = (await info(z.neu[0])).flaechen.find((f) => f.typ === "zylinder")!;
  await fertig("bearbeiten.versatz", ["1"], { teile: [{ objekt: z.neu[0], art: "flaeche", tag: mantel.tag }] });
  nahe((await info(z.neu[0])).volumen, 360 * Math.PI, 1e-6);
  assert.equal(objekt(z.neu[0]).erzeuger, undefined);
  const kg = await fertig("koerper.kugel", ["@30,0,5", "5"]);
  const kf = (await info(kg.neu[0])).flaechen[0];
  const r = await befehl("bearbeiten.versatz", ["1"], { teile: [{ objekt: kg.neu[0], art: "flaeche", tag: kf.tag }] });
  if (kernArt !== "nativ") {
    assert.notEqual(r.status, "fertig");
    assert.match(JSON.stringify(r), /nur im Desktop-Kern/);
  } else {
    assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 300));
    nahe((await info(kg.neu[0])).volumen, (4 / 3) * Math.PI * 216, 1e-6);
  }
});

// ── Körpermaße ─────────────────────────────────────────────────────────────────────────────────────────────
const masse = () => [...zustand.peek().szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "mass" }> => o.art === "mass");

await test("Körpermaß-Helfer: Abstand oben/unten 10 → 15 bewegt die zweite +5 (erste die untere, beide je Δ/2); Ø 6 → 5 = Bohrung +0,5; Winkel und Länge nur Anzeige", () => {
  const eins = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const info = {
    flaechen: [
      { tag: 1, typ: "eben", flaeche: 400, mitte: [10, 10, 0], ebene: { ursprung: [10, 10, 0], normale: [0, 0, -1], xRichtung: [1, 0, 0] } },
      { tag: 2, typ: "eben", flaeche: 400, mitte: [10, 10, 10], ebene: { ursprung: [10, 10, 10], normale: [0, 0, 1], xRichtung: [1, 0, 0] } },
      { tag: 3, typ: "eben", flaeche: 200, mitte: [10, 0, 5], ebene: { ursprung: [10, 0, 5], normale: [0, -1, 0], xRichtung: [1, 0, 0] } },
      { tag: 4, typ: "zylinder", flaeche: 1, mitte: [10, 10, 5], achse: { punkt: [10, 10, 0], richtung: [0, 0, 1], radius: 3, bohrung: true } },
    ],
    kanten: [
      { tag: 5, typ: "linie", laenge: 20, a: [0, 0, 10], b: [20, 0, 10], mitte: [10, 0, 10] },
      { tag: 6, typ: "kreis", laenge: 6 * Math.PI, a: [13, 10, 10], b: [13, 10, 10], mitte: [13, 10, 10], kreis: { mitte: [10, 10, 10], normale: [0, 0, 1], radius: 3 } },
    ],
  } as unknown as Info;
  const ab = koerperMass(info, eins, [{ tag: 1 }, { tag: 2 }]);
  assert.equal(ab.massArt, "abstand");
  nahe(ab.wert, 10);
  assert.deepEqual(massSchritte(ab, 15), [{ tag: 2, abstand: 5 }]);
  assert.deepEqual(massSchritte(ab, 15, "a"), [{ tag: 1, abstand: 5 }]);
  assert.deepEqual(massSchritte(ab, 8, "beide"), [{ tag: 2, abstand: -1 }, { tag: 1, abstand: -1 }]);
  const d = koerperMass(info, eins, [{ tag: 4 }]);
  assert.equal(d.massArt, "durchmesser");
  nahe(d.wert, 6);
  assert.deepEqual(massSchritte(d, 5), [{ tag: 4, abstand: 0.5 }]);
  const rr = koerperMass(info, eins, [{ tag: 4 }], { rund: "radius" });
  assert.deepEqual(massSchritte(rr, 4), [{ tag: 4, abstand: -1 }]);
  const kreis = koerperMass(info, eins, [{ tag: 6 }]);
  assert.ok(kreis.aenderbar && kreis.zylinder?.tag === 4, "Kreiskante → Zylinderfläche gleicher Achse");
  const w = koerperMass(info, eins, [{ tag: 2 }, { tag: 3 }]);
  assert.equal(w.massArt, "winkel");
  nahe(w.wert, 90);
  assert.throws(() => massSchritte(w, 45), /nur Anzeige/);
  const l = koerperMass(info, eins, [{ tag: 5 }]);
  assert.equal(l.massArt, "laenge");
  nahe(l.wert, 20);
  assert.equal(l.aenderbar, false);
  assert.throws(() => massSchritte(ab, 0), /größer als 0/);
  assert.throws(() => koerperMass(info, eins, [{ tag: 2 }]), /nur bei Bohrungen und Bolzen/);
  assert.equal(massSchrittName("abstand", 10, 15), "Maß 10 → 15 mm");
});

await test("Körpermaß: Abstand Ober-/Unterseite 10 → 15 → V 6 000 (ein Schritt, Maß bleibt); Bohrung Ø 6 → 5 → V 4 000 − 62,5π; Enter unverändert legt nur das Maß an", async () => {
  await neu();
  const id = await quader();
  const i0 = await info(id);
  const unten = flaeche(i0, [0, 0, -1]), ob = flaeche(i0, [0, 0, 1]);
  const vorher = zustand.peek().szene;
  const teile: Teil[] = [{ objekt: id, art: "flaeche", tag: unten.tag }, { objekt: id, art: "flaeche", tag: ob.tag }];
  const r = await fertig("messen.mass", ["15"], { teile });
  const g = await geo(id);
  nahe(g.volumen, 6000);
  naheVec(g.max, [20, 20, 15]);
  assert.equal(masse().length, 1, "Maß-Objekt angelegt");
  const m = masse()[0];
  assert.equal(m.massArt, "abstand");
  nahe(m.wert, 15);
  assert.deepEqual(m.ziele.map((z) => z.tag), [unten.tag, ob.tag], "Tags bleiben (Push/Pull behält sie)");
  assert.deepEqual(r.geaendert.includes(id), true);
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein Schritt aus Geometrie plus Maß");
  // Enter unverändert: nur das Maß (Geometrie gleich)
  await fertig("messen.mass", ["fertig"], { teile });
  assert.equal(masse().length, 1);
  nahe((await geo(id)).volumen, 4000);
  // vorhandenes Maß über {id, wert} (Etikett): 10 → 12, die zweite (Oberseite) wandert
  const mid = masse()[0].id;
  const l = await starten("messen.mass", { parameter: { id: mid, wert: 12 } });
  assert.equal(l.status, "fertig", JSON.stringify(l));
  naheVec((await geo(id)).max, [20, 20, 12]);
  nahe(masse()[0].wert, 12);
  assert.equal(masse().length, 1, "kein zweites Maß");
  // bewegt: beide → 12 → 14 je 1 mm nach außen, z ∈ [−1, 13]
  await fertig("messen.mass", ["bewegt=beide", "14"], { teile });
  const g2 = await geo(id);
  naheVec([g2.min[2], g2.max[2]], [-1, 13]);
  assert.equal(masse().find((x) => x.id !== mid)?.bewegt, "beide");
  // Bohrung Ø 6 → 5
  await neu();
  const p = await quader();
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]);
  const zyl = (await info(p)).flaechen.find((f) => f.typ === "zylinder")!;
  await fertig("messen.mass", ["5"], { teile: [{ objekt: p, art: "flaeche", tag: zyl.tag }] });
  nahe((await info(p)).volumen, 4000 - 62.5 * Math.PI, 1e-6);
  assert.equal(masse()[0].massArt, "durchmesser");
  nahe(masse()[0].wert, 5);
  // nur Anzeige: Winkel lehnt einen neuen Wert ab
  await neu();
  const w = await quader();
  const iw = await info(w);
  const f = await befehl("messen.mass", ["45"], { teile: [{ objekt: w, art: "flaeche", tag: flaeche(iw, [0, 0, 1]).tag }, { objekt: w, art: "flaeche", tag: flaeche(iw, [0, -1, 0]).tag }] });
  assert.notEqual(f.status, "fertig");
  assert.match(JSON.stringify(f), /nur Anzeige/);
});

// ── messen.abstand und Körpermaß-Ergänzungen ───────────────────────────────────────────────────────────────
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"}, aktiv: ${aktiv.value?.id ?? "–"})`);
    await schlaf(2);
  }
}
// Oberfläche nachspielen: Befehl starten, die Antworten der Reihe nach auf die jeweils offene Frage
async function bedienen(id: string, o: { parameter?: unknown }, ...liste: Antwort[]): Promise<Anforderung[]> {
  meldung.value = null;
  const lauf = starten(id, o);
  const gesehen: Anforderung[] = [];
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Frage in ${id}`);
    gesehen.push(f);
    assert.ok(antworten(a), `Antwort passt nicht: ${JSON.stringify(a)} auf „${f.hinweis}“`);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(r.status, "fertig", `${id}: ${r.status} ${r.meldung ?? ""}`);
  return gesehen;
}
const klick = (p: Vec3, extra: Partial<Punkt> = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const flaecheKlick = (id: string, tag: number, p: Vec3) => klick(p, { fang: "Fläche", objekt: id, tag, quelle: { objekt: id, art: "flaeche", tag } });
const kanteKlick = (id: string, tag: number, p: Vec3) => klick(p, { fang: "Kante", objekt: id, tag, quelle: { objekt: id, art: "kante", tag } });
const eckeKlick = (id: string, p: Vec3) => klick(p, { fang: "Ecke", objekt: id, quelle: { objekt: id, art: "punkt" } });
const ENTER: Antwort = { art: "fertig" };
const BEHALTEN: Antwort = { art: "wahl", wert: "behalten" };
// Kante (lokal) mit beiden Enden in der Nähe der lokalen Punkte p, q (Quader-Erzeuger: Lage wie die Info)
const kanteZwischen = (i: Info, p: Vec3, q: Vec3) =>
  i.kanten.find((x) => x.typ === "linie" && ((naheV(x.a, p) && naheV(x.b, q)) || (naheV(x.a, q) && naheV(x.b, p))))!;
const naheV = (a: readonly number[], b: readonly number[]) => a.every((x, j) => Math.abs(x - b[j]) < 1e-6);
const welt = (id: string, p: Vec3) => anwenden(objekt(id).platzierung as Parameters<typeof anwenden>[0], p);
const lokal = (id: string, p: Vec3) => anwenden(invers(objekt(id).platzierung), p);

await test("Körpermaß-Helfer: zwei Kanten → Winkel 90° (gemeinsame Ecke) bzw. 45° spitz ohne Ecke; parallel → Abstand 20; zwei Punkte → Abstand; Maß-Objekt mit Punkten folgt dem Körper", () => {
  const w = kantenMass([[0, 0, 10], [20, 0, 10]], [[0, 0, 10], [0, 20, 10]]);
  assert.equal(w.massArt, "winkel");
  nahe(w.wert, 90);
  assert.equal(w.aenderbar, false);
  nahe(kantenMass([[0, 0, 0], [10, 0, 0]], [[20, 5, 0], [30, 15, 0]]).wert, 45);
  nahe(kantenMass([[0, 0, 0], [10, 0, 0]], [[0, 0, 0], [-10, 10, 0]]).wert, 135, 1e-9); // gemeinsame Ecke: stumpf bleibt stumpf
  const a = kantenMass([[0, 0, 10], [20, 0, 10]], [[20, 20, 10], [0, 20, 10]]);
  assert.equal(a.massArt, "abstand");
  nahe(a.wert, 20);
  assert.throws(() => kantenMass([[0, 0, 0], [10, 0, 0]], [[20, 0, 0], [30, 0, 0]]), /einer Geraden/);
  const p = punktMass([0, 0, 0], [30, 40, 0]);
  nahe(p.wert, 50);
  assert.equal(p.aenderbar, false);
  assert.throws(() => punktMass([1, 1, 1], [1, 1, 1]), /Abstand 0/);
  // gespeichertes Punktmaß in Körperkoordinaten: verschoben misst es weiter 50, die Linie wandert mit
  const k1 = { id: "k1", art: "koerper", sichtbar: true, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] } as unknown as SzObjekt;
  const m = { id: "m1", art: "mass", massArt: "abstand", sichtbar: true, ziele: [{ objekt: "k1", punkt: [0, 0, 0] }, { objekt: "k1", punkt: [30, 40, 0] }], wert: 50 } as unknown as Extract<SzObjekt, { art: "mass" }>;
  const r = massMessen(new Map([["k1", k1]]), m, () => null);
  assert.ok(r && r !== "warten");
  nahe(r.wert, 50);
  naheVec(r.linie[0], [5, 0, 0]);
  assert.equal(massMessen(new Map(), m, () => null), null, "Körper weg → nicht messbar");
  // eigenes Symbol im Szenenbaum je Maß-Art
  assert.equal(objektSymbol(m).zeichen, "⤢");
  const sym = (massArt: string) => objektSymbol({ ...m, massArt, ziele: [{ objekt: "k1", tag: 1 }] } as unknown as SzObjekt).zeichen;
  assert.deepEqual(["abstand", "durchmesser", "radius", "laenge", "winkel"].map(sym), ["↔", "⌀", "R", "⟷", "∠"]);
  assert.equal(objektSymbol(k1).zeichen, "◼");
});

await test("messen.abstand: Ober-/Unterseite → Abstand 10, a legt das Körpermaß an; Kante → Länge 20, zweite Kante → Winkel 90°; Bohrung → Ø und R; zwei Ecken → 30 mm, a = Punktmaß; Punkte per Fern wie bisher", async () => {
  await neu();
  const id = await quader();
  const i = await info(id);
  const ob = flaeche(i, [0, 0, 1]), un = flaeche(i, [0, 0, -1]);
  // zwei Flächen: die erste (eben) misst allein nichts und fragt nach der zweiten
  const fragen = await bedienen("messen.abstand", {}, flaecheKlick(id, ob.tag, [10, 10, 10]), flaecheKlick(id, un.tag, [10, 10, 0]), BEHALTEN);
  assert.match(fragen[1].hinweis, /Zweite Fläche/);
  assert.match(fragen[2].hinweis, /^Abstand 10 mm – a: als Maß behalten/);
  assert.equal(masse().length, 1, "a legt ein Maß an");
  assert.deepEqual(masse()[0].ziele.map((z) => z.tag), [ob.tag, un.tag]);
  assert.equal(masse()[0].massArt, "abstand");
  nahe(masse()[0].wert, 10);
  assert.match(meldung.value?.text ?? "", /Maß 10 mm angelegt/);
  rueckgaengig();
  assert.equal(masse().length, 0, "ein Schritt");
  // gerade Kante: Länge sofort; eine zweite Kante misst beide zusammen (Winkel an der gemeinsamen Ecke)
  const [x0, y0, z1] = [i.flaechen.reduce((m, f) => Math.min(m, f.mitte[0]), Infinity), i.flaechen.reduce((m, f) => Math.min(m, f.mitte[1]), Infinity), ob.mitte[2]];
  const vorne = kanteZwischen(i, [x0, y0, z1], [x0 + 20, y0, z1]), links = kanteZwischen(i, [x0, y0, z1], [x0, y0 + 20, z1]);
  assert.ok(vorne && links, "Kanten gefunden");
  const f2 = await bedienen("messen.abstand", {}, kanteKlick(id, vorne.tag, [10, 0, 10]), kanteKlick(id, links.tag, [0, 10, 10]), ENTER);
  assert.match(f2[1].hinweis, /^Länge 20 mm – a: als Maß behalten · zweites Teil: beide messen/);
  assert.match(f2[2].hinweis, /^Winkel 90° – a: als Maß behalten/);
  assert.equal(masse().length, 0, "Enter legt nichts an");
  // Bohrung: Ø und Radius
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]);
  const zyl = (await info(id)).flaechen.find((f) => f.typ === "zylinder")!;
  const f3 = await bedienen("messen.abstand", {}, flaecheKlick(id, zyl.tag, [10, 7, 5]), BEHALTEN);
  assert.match(f3[1].hinweis, /^Durchmesser Ø 6 mm · Radius R 3 mm/);
  assert.equal(masse()[0].massArt, "durchmesser");
  // zwei Ecken (Fang) → 30 mm; a = Punktmaß in Körperkoordinaten
  const f4 = await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 0]), eckeKlick(id, [20, 20, 10]), BEHALTEN);
  assert.match(f4[2].hinweis, /^Abstand 30 mm\s+·\s+Δx 20\s+Δy 20\s+Δz 10 – a: als Maß behalten/);
  const pm = masse().find((m) => m.ziele.every((z) => z.punkt))!;
  assert.ok(pm, "Punktmaß angelegt");
  naheVec(welt(id, pm.ziele[1].punkt as Vec3), [20, 20, 10]);
  // Punkt im Leeren: messen geht, behalten nicht
  const f5 = await bedienen("messen.abstand", {}, klick([0, 0, 0], { fang: "Raster" }), eckeKlick(id, [20, 0, 0]), ENTER);
  assert.ok(!f5[2].wahl?.length, "ohne a");
  // 1.1: Ecke, dann eine Fläche ohne Punktfang – Abstand Punkt–Fläche (lotrecht zur Oberseite z = 10), behaltbar
  const f6 = await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 0]), flaecheKlick(id, ob.tag, [10, 10, 10]), ENTER);
  assert.match(f6[2].hinweis, /^Abstand 10 mm\s+·\s+Punkt–Fläche – a: als Maß behalten/);
  // Fern: Punkte mit Fläche bleiben Punkte (Kurzschrift wie bisher)
  const r = await fertig("messen.abstand", [`@0,0,10|${id}|${ob.tag}`, "@30,40,10"]);
  assert.equal(r.status, "fertig");
  assert.match(meldung.value?.text ?? "", /^Abstand 50 mm/);
  // das Panel Messen nennt den Client, der gemessen hat (dort stand für jeden Fern-Client „Claude“)
  const { letzterMesswert } = await import("../src/werkzeuge/messen.ts");
  assert.deepEqual({ ...letzterMesswert.peek(), text: undefined }, { text: undefined, quelle: "fern", client: "pushpull-test" });
  // Fern: vorgewählte Teile werden sofort gemessen
  await fertig("messen.abstand", [], { teile: [{ objekt: id, art: "flaeche", tag: zyl.tag }] });
  assert.match(meldung.value?.text ?? "", /^Durchmesser Ø 6 mm/);
  void lokal;
});

await test("1.1 Punkt + Fläche: Abstand lotrecht zur Ebene, zur Zylinderwand, zur Kante; beide Reihenfolgen; a legt ein Maß an, das dem Push/Pull folgt", async () => {
  await neu();
  const id = await quader(); // Welt [0, 20]² × [0, 10]
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]); // Ø 6 bei (10, 10)
  const i = await info(id);
  const ob = flaeche(i, [0, 0, 1]), re = flaeche(i, [1, 0, 0]), zyl = i.flaechen.find((f) => f.typ === "zylinder")!;
  // Ecke (0, 0, 0) → rechte Seite x = 20: 20; Fläche zuerst, dann die Ecke (20, 20, 0) → Oberseite: 10
  const f1 = await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 0]), flaecheKlick(id, re.tag, [20, 5, 5]), ENTER);
  assert.match(f1[1].hinweis, /Zweiten Punkt oder eine Fläche/);
  assert.match(f1[2].hinweis, /^Abstand 20 mm\s+·\s+Punkt–Fläche/);
  const f2 = await bedienen("messen.abstand", {}, flaecheKlick(id, ob.tag, [5, 5, 10]), eckeKlick(id, [20, 20, 0]), ENTER);
  assert.match(f2[1].hinweis, /einen Punkt/);
  assert.match(f2[2].hinweis, /^Abstand 10 mm\s+·\s+Punkt–Fläche/);
  // Ecke (0, 0, 10) → Bohrungswand: Achse bei (10, 10), √200 − 3
  const soll = Math.sqrt(200) - 3;
  const f3 = await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 10]), flaecheKlick(id, zyl.tag, [10, 7, 5]), ENTER);
  assert.match(f3[2].hinweis, new RegExp(`^Abstand ${soll.toLocaleString("de-DE", { maximumFractionDigits: 3 })} mm`));
  // Ecke (20, 20, 0) → Kante vorne oben (y = 0, z = 10, längs x): √(20² + 10²)
  const lo = lokal(id, [0, 0, 10]), ro = lokal(id, [20, 0, 10]);
  const vorneOben = kanteZwischen(i, lo, ro);
  const f4 = await bedienen("messen.abstand", {}, eckeKlick(id, [20, 20, 0]), kanteKlick(id, vorneOben.tag, [10, 0, 10]), ENTER);
  assert.match(f4[2].hinweis, new RegExp(`^Abstand ${Math.sqrt(500).toLocaleString("de-DE", { maximumFractionDigits: 3 })} mm\\s+·\\s+Punkt–Kante`));
  // a: Ecke (0, 0, 0) ↔ Oberseite als Maß; Push/Pull der Oberseite +5 → 15 (die Fläche folgt über ihren Tag)
  await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 0]), flaecheKlick(id, ob.tag, [5, 5, 10]), BEHALTEN);
  const m = masse().at(-1)!;
  assert.equal(m.massArt, "abstand");
  assert.ok(m.ziele[0].punkt && m.ziele[0].anker?.art === "ecke" && m.ziele[1].tag === ob.tag, JSON.stringify(m.ziele));
  const jetzt = async () => {
    const r = massMessen(zustand.peek().szene.objekte, masse().find((x) => x.id === m.id)!, () => null);
    assert.equal(r, "warten", "ohne Info wartet das Maß");
    const ii = await info(id);
    const r2 = massMessen(zustand.peek().szene.objekte, masse().find((x) => x.id === m.id)!, () => ii);
    assert.ok(r2 && r2 !== "warten");
    return r2;
  };
  nahe((await jetzt()).wert, 10);
  await fertig("bearbeiten.versatz", ["5"], { teile: [await oben(id)] });
  nahe((await jetzt()).wert, 15);
  rueckgaengig();
  nahe((await jetzt()).wert, 10);
});

await test("1.1 Punktmaß folgt der Form: Ecken mit Anker wandern bei Push/Pull mit; Rundung an der Ecke → Bezug verloren (Hinweis, bleibt an der letzten Stelle)", async () => {
  await neu();
  const id = await quader(); // Welt [0, 20]² × [0, 10]
  await bedienen("messen.mass", {}, eckeKlick(id, [0, 0, 0]), eckeKlick(id, [20, 20, 10]), ENTER);
  const m0 = masse()[0];
  assert.deepEqual(m0.ziele.map((z) => z.anker?.art), ["ecke", "ecke"]);
  assert.equal(m0.ziele[1].anker!.kanten.length, 3, "drei Kanten an der Ecke");
  const wert = async () => {
    const ii = await info(id);
    const r = massMessen(zustand.peek().szene.objekte, masse()[0]!, () => ii);
    assert.ok(r && r !== "warten");
    return r;
  };
  nahe((await wert()).wert, Math.sqrt(20 * 20 + 20 * 20 + 10 * 10));
  // Oberseite +5: die obere Ecke steigt auf z = 15
  await fertig("bearbeiten.versatz", ["5"], { teile: [await oben(id)] });
  nahe((await wert()).wert, Math.sqrt(20 * 20 + 20 * 20 + 15 * 15));
  naheVec((await wert()).linie[1], [20, 20, 15]);
  // rechte Seite −3: x = 17
  const re = flaeche(await info(id), [1, 0, 0]);
  await fertig("bearbeiten.versatz", ["-3"], { teile: [{ objekt: id, art: "flaeche", tag: re.tag }] });
  nahe((await wert()).wert, Math.sqrt(17 * 17 + 20 * 20 + 15 * 15));
  assert.equal((await wert()).verloren, undefined);
  // Rundung an allen drei Kanten der oberen Ecke: die Ecke gibt es nicht mehr – Hinweis, das Maß bleibt stehen
  await infoVon(objekt(id).handle); // wie die Anzeige der Maße: die Info der alten Form liegt im Zwischenspeicher
  const kanten = masse()[0].ziele[1].anker!.kanten;
  meldung.value = null;
  await fertig("bearbeiten.rundung", ["2"], { teile: kanten.map((tag) => ({ objekt: id, art: "kante" as const, tag })) });
  const nach = masse()[0];
  assert.ok(nach, "das Maß bleibt");
  assert.equal(nach.ziele[1].verloren, true);
  assert.equal(nach.ziele[1].anker, undefined);
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /Bezugspunkt verloren/);
  // an der letzten Stelle (17, 20, 15), nicht an der, an der es angelegt wurde
  const r = await wert();
  assert.equal(r.verloren, true);
  naheVec(welt(id, nach.ziele[1].punkt as Vec3), [17, 20, 15]);
  // Die untere Ecke behält ihren Anker – die Rundung berührt ihre Kanten nicht (im WASM-Kern hielt IsDeleted sie
  // für gelöscht, die Ecke galt als verloren; ihre Lage allein zu prüfen verdeckte das, sie ändert sich hier nicht) …
  assert.equal(nach.ziele[0].verloren, undefined, JSON.stringify(nach.ziele[0]));
  assert.equal(nach.ziele[0].anker?.kanten.length, 3, JSON.stringify(nach.ziele[0]));
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /^„Maß 1“: Bezugspunkt verloren/, "nur die obere Ecke");
  naheVec(r.linie[0], [0, 0, 0]);
  rueckgaengig();
  assert.equal(masse()[0].ziele[1].verloren, undefined, "Rückgängig holt den Anker zurück");
  wiederholen();
  assert.equal(masse()[0].ziele[1].verloren, true, "Wiederholen: wieder verloren");
  // … und folgt weiter: linke Seite +2 → x = −2
  const li = flaeche(await info(id), [-1, 0, 0]);
  await fertig("bearbeiten.versatz", ["2"], { teile: [{ objekt: id, art: "flaeche", tag: li.tag }] });
  const r2 = await wert();
  naheVec(r2.linie[0], [-2, 0, 0]);
  naheVec(r2.linie[1], [17, 20, 15]);
  assert.equal(r2.verloren, true, "die obere bleibt verloren");
});

await test("Rundung an zwei von drei Kanten einer Ecke – Bezug verloren (Hinweis), das Maß springt nicht auf den Rundungsbeginn", async () => {
  await neu();
  const id = await quader(); // Welt [0, 20]² × [0, 10]
  await bedienen("messen.mass", {}, eckeKlick(id, [0, 0, 0]), eckeKlick(id, [20, 20, 10]), ENTER);
  const i = await info(id);
  const senkrecht = kanteZwischen(i, lokal(id, [20, 20, 0]), lokal(id, [20, 20, 10])), obenX = kanteZwischen(i, lokal(id, [0, 20, 10]), lokal(id, [20, 20, 10]));
  await infoVon(objekt(id).handle); // wie die Anzeige
  meldung.value = null;
  await fertig("bearbeiten.rundung", ["2"], { teile: [senkrecht, obenX].map((k0) => ({ objekt: id, art: "kante" as const, tag: k0.tag })) });
  // übrig bliebe nur die (verkürzte) Kante längs y – ihr Ende (20, 18, 10) ist nicht die Ecke
  const m = masse()[0];
  assert.equal(m.ziele[1].verloren, true, JSON.stringify(m.ziele[1]));
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /„Maß 1“: Bezugspunkt verloren/);
  const ii = await info(id);
  const r = massMessen(zustand.peek().szene.objekte, m, () => ii);
  assert.ok(r && r !== "warten");
  assert.equal(r.verloren, true);
  nahe(r.wert, Math.sqrt(20 * 20 + 20 * 20 + 10 * 10)); // die letzte Stelle, nicht 28,705 zum Rundungsbeginn
  naheVec(r.linie[1], [20, 20, 10]);
  assert.equal(m.ziele[0].verloren, undefined, "die untere Ecke bleibt");
});

await test("Naht-Ecke eines Zylinders – Anker aus Naht und Deckelkreis; Deckel +10 → die Ecke oben (√394), nicht die Unterkante", async () => {
  await neu();
  const z = (await fertig("koerper.zylinder", ["@0,0,0", "5", "3"])).neu[0]; // r 5, h 3
  const q = (await fertig("koerper.quader", ["@20,0,0", "10 10", "10"])).neu[0]; // Ecke (20, 0, 0)
  const iz = await info(z);
  const naht = iz.kanten.find((e) => e.typ === "linie")!;
  const obenW = welt(z, naht.a[2] > naht.b[2] ? naht.a : naht.b);
  naheVec(obenW, [5, 0, 3]);
  await bedienen("messen.mass", {}, eckeKlick(z, obenW), eckeKlick(q, [20, 0, 0]), ENTER);
  const m0 = masse()[0];
  assert.equal(m0.ziele[0].anker?.art, "ecke");
  const deckelKreis = iz.kanten.find((e) => e.typ === "kreis" && naheV(e.a, lokal(z, obenW)))!;
  assert.deepEqual(m0.ziele[0].anker!.kanten, [naht.tag, deckelKreis.tag].sort((x, y) => x - y), "Naht und geschlossener Deckelkreis");
  await infoVon(objekt(z).handle);
  await fertig("bearbeiten.versatz", ["10"], { teile: [{ objekt: z, art: "flaeche", tag: flaeche(await info(z), [0, 0, 1]).tag }] });
  const iz2 = await info(z), iq = await info(q);
  const r = massMessen(zustand.peek().szene.objekte, masse()[0]!, (o) => (o.id === z ? iz2 : iq));
  assert.ok(r && r !== "warten" && !r.verloren, JSON.stringify(r));
  naheVec(r.linie[0], [5, 0, 13]);
  nahe(r.wert, Math.hypot(15, 0, 13));
});

await test("Anker rein – zwei passende Enden nur mit der letzten Lage, zwei von drei Kanten genügen, eine weggerundete Ecke ist verloren, eine geteilte Kante geht mit ihrem Tag weiter", async () => {
  const { ankerNachfuehren, ankerPunkt } = await import("../src/werkzeuge/punktanker.ts");
  const kante = (tag: number, a: Vec3, b: Vec3, typ: "linie" | "kreis" = "linie") => ({ tag, typ, laenge: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), a, b, mitte: a });
  const mit = (...kanten: ReturnType<typeof kante>[]) => ({ kanten }) as unknown as Info;
  // eine Kante, ein Ende an der letzten Lage → dieses; beide Enden weg (die Kante hat sich geändert) → verloren
  assert.deepEqual(ankerPunkt(mit(kante(5, [5, 0, 0], [5, 0, 3])), { art: "ecke", kanten: [5] }, [5, 0, 3]), [5, 0, 3]);
  assert.equal(ankerPunkt(mit(kante(5, [5, 0, 0], [5, 0, 13])), { art: "ecke", kanten: [5] }, [5, 0, 3]), null, "früher: das nähere Ende (5, 0, 0)");
  // mit dem geschlossenen Kreis: sein Punkt entscheidet
  assert.deepEqual(ankerPunkt(mit(kante(5, [5, 0, 0], [5, 0, 13]), kante(7, [5, 0, 13], [5, 0, 13], "kreis")), { art: "ecke", kanten: [5, 7] }, [5, 0, 3]), [5, 0, 13]);
  // zwei von drei Kanten treffen sich noch (die dritte blieb als Naht stehen, Desktop-Kern nach einer Rundung) → dort
  const naht = mit(kante(7, [-2, 0, 15], [-2, 0, 0]), kante(10, [-2, 20, 0], [-2, 0, 0]), kante(15, [0, 0, 0], [17, 0, 0]));
  assert.deepEqual(ankerPunkt(naht, { art: "ecke", kanten: [7, 10, 15] }, [0, 0, 0]), [-2, 0, 0]);
  assert.equal(ankerPunkt(mit(kante(7, [-2, 0, 15], [-2, 0, 5]), kante(15, [0, 0, 0], [17, 0, 0])), { art: "ecke", kanten: [7, 15] }, [0, 0, 0]), null, "keine zwei treffen sich");
  // Historie: eine Ecken-Kante gelöscht, nur eine übrig → verloren; geteilt → geht mit dem Stück weiter, das den Tag
  // behielt, sonst fällt sie heraus; Zentrum und Mitte: geteilt = verloren
  assert.equal(ankerNachfuehren({ art: "ecke", kanten: [12, 13, 18] }, new Map([[13, []], [18, []]])), null);
  assert.deepEqual(ankerNachfuehren({ art: "ecke", kanten: [12, 13, 18] }, new Map([[13, []]])), { art: "ecke", kanten: [12, 18] });
  assert.deepEqual(ankerNachfuehren({ art: "ecke", kanten: [12, 13, 18] }, new Map([[13, [40, 41]], [18, [42, 43]]])), { art: "ecke", kanten: [12] }, "geteilt ohne den Tag: heraus, nichts gelöscht");
  assert.deepEqual(ankerNachfuehren({ art: "ecke", kanten: [7, 10, 15] }, new Map([[7, [7, 59]], [10, [10, 61]]])), { art: "ecke", kanten: [7, 10, 15] }, "geteilt mit dem Tag: weiter");
  assert.deepEqual(ankerNachfuehren({ art: "ecke", kanten: [12, 13] }, new Map([[12, [50]], [13, [50]]])), { art: "ecke", kanten: [50] }, "zusammengelegt: einmal");
  assert.equal(ankerNachfuehren({ art: "zentrum", kanten: [9] }, new Map([[9, []]])), null);
  assert.equal(ankerNachfuehren({ art: "mitte", kanten: [9] }, new Map([[9, [9, 20]]])), null, "die Mitte eines Stücks ist nicht die der Kante");
});

await test("Spitze mit 20 Kanten (Pyramide aus einem Netz) – der Anker nimmt höchstens 16 und findet die Spitze, das Projekt lässt sich speichern und laden", async () => {
  const { netzZuKoerper } = await import("../src/umwandeln/ablauf.ts");
  const { projektLesen, projektSchreiben } = await import("../src/app/projekt.ts");
  const { ANKER_KANTEN_MAX, ankerPunkt } = await import("../src/werkzeuge/punktanker.ts");
  await neu();
  // 20 Dreiecke zur Spitze (0, 0, 10), Grundfläche als Fächer um (0, 0, 0) – Windung nach außen
  const N = 20, pos = [0, 0, 10, 0, 0, 0];
  for (let j = 0; j < N; j++) pos.push(10 * Math.cos((2 * Math.PI * j) / N), 10 * Math.sin((2 * Math.PI * j) / N), 0);
  const ix: number[] = [];
  for (let j = 0; j < N; j++) ix.push(2 + j, 2 + ((j + 1) % N), 0, 1, 2 + ((j + 1) % N), 2 + j);
  const r = await netzZuKoerper(k(), { positionen: new Float32Array(pos), indizes: new Uint32Array(ix) });
  assert.equal(r.handles.length, 1);
  const o = { id: "pyr", name: "Pyramide", art: "koerper", handle: r.handles[0]!, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as SzObjekt;
  uebernehmen("Pyramide", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, o), auswahl: { objekte: [], teile: [] } });
  const i = await info("pyr");
  assert.equal(i.kanten.filter((e) => naheV(e.a, [0, 0, 10]) || naheV(e.b, [0, 0, 10])).length, N, "20 Kanten an der Spitze");
  const basis = [10, 0, 0] as Vec3;
  await bedienen("messen.mass", {}, eckeKlick("pyr", [0, 0, 10]), eckeKlick("pyr", basis), ENTER);
  const m = masse()[0];
  assert.equal(m.ziele[0].anker?.kanten.length, ANKER_KANTEN_MAX);
  naheVec(ankerPunkt(i, m.ziele[0].anker!, m.ziele[0].punkt as Vec3)!, [0, 0, 10], 1e-5);
  // Speichern und Laden gehen (vorher: „anker.kanten: Too big“, der Autosave scheiterte still)
  const daten = await projektSchreiben();
  const sz = await projektLesen(daten);
  const m2 = [...sz.objekte.values()].find((x) => x.art === "mass") as typeof m;
  assert.deepEqual(m2.ziele[0].anker, m.ziele[0].anker);
});

await test("1.1 Punktmaß nach einem Boolean in Weltlage: die gespeicherten Punkte wandern in die neue Lage, das Maß misst weiter", async () => {
  (await import("../src/werkzeuge/verbinden.ts")).verbindenAnmelden();
  await neu();
  const a = await quader(); // Welt [0, 20]² × [0, 10], Platzierung verschoben (Mitte)
  const b = (await fertig("koerper.quader", ["@15,0,0", "20 20", "10"])).neu[0];
  await bedienen("messen.mass", {}, eckeKlick(a, [0, 0, 0]), eckeKlick(a, [0, 20, 10]), ENTER);
  await fertig("koerper.vereinen", [], { objekte: [a, b] });
  const ziel = zustand.peek().szene.objekte.has(a) ? a : b;
  const m = masse()[0];
  assert.ok(m, "das Maß bleibt");
  assert.equal(m.ziele[0].objekt, ziel);
  naheVec(welt(ziel, m.ziele[0].punkt as Vec3), [0, 0, 0]);
  naheVec(welt(ziel, m.ziele[1].punkt as Vec3), [0, 20, 10]);
  const ii = await info(ziel);
  const r = massMessen(zustand.peek().szene.objekte, m, () => ii);
  assert.ok(r && r !== "warten" && !r.verloren);
  nahe(r.wert, Math.sqrt(500));
});

await test("Zusammenspiel Bohrung und Maß: messen.mass – Zentrum-Fang auf der Bohrungswand meint die Wand (Ø), Zentrum auf der Oberseite startet das Punktmaß", async () => {
  await neu();
  const id = await quader();
  await fertig("koerper.bohrung", ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "zugabeLoch=0.5", "@10,10,10", "fertig"]);
  const i = await info(id);
  const zyl = i.flaechen.find((f) => f.typ === "zylinder")!, ob = flaeche(i, [0, 0, 1]);
  const zentrum = (tag: number) => klick([10, 10, 10], { fang: "Zentrum", objekt: id, tag, quelle: { objekt: id, art: "punkt" } });
  meldung.value = null;
  const lauf = starten("messen.mass");
  const a1 = await warteAuf(() => anforderung.value, "erster Klick");
  antworten(zentrum(zyl.tag));
  const a2 = await warteAuf(() => anforderung.value !== a1 && anforderung.value, "nach der Wand");
  assert.match(a2.hinweis, /Durchmesser|Ø|Enter: Maß an diesem Teil/, a2.hinweis);
  assert.doesNotMatch(a2.hinweis, /Zweiten Punkt/);
  abbrechen();
  await lauf;
  // Zentrum über der ebenen Oberseite: weiter das Punktmaß
  const lauf2 = starten("messen.mass");
  const b1 = await warteAuf(() => anforderung.value, "erster Klick");
  antworten(zentrum(ob.tag));
  const b2 = await warteAuf(() => anforderung.value !== b1 && anforderung.value, "zweiter Punkt");
  assert.match(b2.hinweis, /^Zweiten Punkt anklicken/);
  abbrechen();
  await lauf2;
});

await test("Körpermaß: zwei Ecken (Fang) → Abstand, nur Anzeige; Vorschau-Körper vor Enter (Esc verwirft, Enter übernimmt dieselbe Geometrie)", async () => {
  await neu();
  const id = await quader();
  // zwei Punkte → Abstand 30 (Enter legt an), ein Wert wird nicht abgefragt
  const f = await bedienen("messen.mass", {}, eckeKlick(id, [0, 0, 0]), eckeKlick(id, [20, 20, 10]), ENTER);
  assert.match(f[2].hinweis, /^Abstand 30 mm – Enter legt das Maß an \(nur Anzeige\)/);
  assert.equal(masse().length, 1);
  assert.ok(masse()[0].ziele.every((z) => z.punkt && z.tag === undefined));
  // ein vorhandenes Punktmaß lässt sich nicht „ändern“
  const l = await starten("messen.mass", { parameter: { id: masse()[0].id, wert: 40 } });
  assert.notEqual(l.status, "fertig");
  // Vorschau: Abstand Ober-/Unterseite, 15 tippen → eigener Körper mit V 6 000, Original ausgeblendet; Esc → weg
  const i0 = await info(id);
  const teile: Teil[] = [{ objekt: id, art: "flaeche", tag: flaeche(i0, [0, 0, -1]).tag }, { objekt: id, art: "flaeche", tag: flaeche(i0, [0, 0, 1]).tag }];
  const vorher = zustand.peek().szene;
  const lauf = starten("messen.mass", { parameter: { teile } });
  const frage = await warteAuf(() => anforderung.value, "Frage Wert");
  frage.beiEingabe!([15]);
  await warteAuf(() => vorschauListe.value.length === 1 && vorschauListe.value, "Vorschau-Körper");
  assert.deepEqual(vorschauErsetztListe.value, [id]);
  nahe((await k().anfrage("info", { handle: vorschauListe.value[0].handle })).volumen, 6000);
  abbrechen();
  await lauf;
  assert.equal(vorschauListe.value.length, 0, "Esc verwirft die Vorschau");
  assert.equal(zustand.peek().szene, vorher, "Esc ändert nichts");
  // noch einmal: tippen, Enter → der Vorschau-Körper wird übernommen (kein Neurechnen)
  const lauf2 = starten("messen.mass", { parameter: { teile } });
  const frage2 = await warteAuf(() => anforderung.value, "Frage Wert");
  frage2.beiEingabe!([15]);
  const h = (await warteAuf(() => vorschauListe.value[0], "Vorschau 2")).handle;
  // bewegt umschalten: dieselbe Zahl, andere Geometrie (die untere wandert) – die Vorschau rechnet neu
  antworten({ art: "wahl", gruppe: "bewegt", wert: "a" });
  await warteAuf(() => vorschauListe.value[0] && vorschauListe.value[0].handle !== h && vorschauListe.value, "Vorschau bewegt a");
  const h2 = vorschauListe.value[0].handle;
  const frage3 = await warteAuf(() => anforderung.value !== frage2 && anforderung.value, "Frage nach Wahl");
  assert.equal(frage3.felder[0].wert, 15, "Getipptes bleibt stehen");
  antworten({ art: "werte", werte: [15] });
  assert.equal((await lauf2).status, "fertig");
  assert.equal(objekt(id).handle, h2, "Enter übernimmt den Vorschau-Körper");
  const g = await geo(id);
  nahe(g.volumen, 6000);
  naheVec([g.min[2], g.max[2]], [-5, 10]);
  assert.equal(vorschauListe.value.length, 0);
  // ein gesperrter Körper zeigt keine Vorschau (Enter lehnt ohnehin ab)
  uebernehmen("Sperren", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, { ...objekt(id), gesperrt: true }) });
  const lauf3 = starten("messen.mass", { parameter: { teile } });
  const frage4 = await warteAuf(() => anforderung.value, "Frage Wert gesperrt");
  frage4.beiEingabe!([12]);
  await schlaf(300);
  assert.equal(vorschauListe.value.length, 0, "keine Vorschau am gesperrten Körper");
  abbrechen();
  await lauf3;
});

await test("6. Zeit: Vorschau (Versetzen + Netz) eines Quaders ≤ 150 ms nativ (≤ 400 WASM), Median aus 7; bei Last > 15 übersprungen", async () => {
  const last = loadavg()[0];
  const lastMax = Number(process.env.ZEIT_LAST_MAX ?? 15); // ZEIT_LAST_MAX=99 misst auch unter Last
  if (last > lastMax) {
    console.log(`  ⚠ übersprungen: Last ${last.toFixed(1)} > ${lastMax} – Zeitmessung wäre nicht aussagekräftig`);
    return;
  }
  await neu();
  const id = await quader();
  const tag = (await oben(id)).tag;
  const h = objekt(id).handle;
  const zeiten: number[] = [];
  for (let i = 0; i < 8; i++) {
    const t0 = performance.now();
    const r = await k().anfrage("flaechenVersetzen", { koerper: h, flaechen: [tag], abstand: 1 + (i % 4) });
    await k().anfrage("tessellieren", { handle: r.koerper, qualitaet: "vorschau" });
    if (i > 0) zeiten.push(performance.now() - t0); // der erste Lauf wärmt auf
    await k().anfrage("freigeben", { handles: [r.koerper] });
  }
  zeiten.sort((a, b) => a - b);
  const median = zeiten[3];
  const grenze = kernArt === "nativ" ? 150 : 400;
  console.log(`  Median ${median.toFixed(1)} ms (Last ${last.toFixed(1)})`);
  assert.ok(median <= grenze, `Median ${median.toFixed(0)} ms > ${grenze} ms`);
});

await test("Skript-Hilfe bearbeiten.versatz: vorher, Antwort „5“, Beispiele 1 und 2 mit Volumen", () => {
  const s = SKRIPTE["bearbeiten.versatz"];
  assert.ok(s, "Skript-Hilfe fehlt");
  assert.match(s.vorher ?? "", /teile\.suchen/);
  assert.ok(s.beispiele.some((b) => b.antworten.join("|") === "5" && b.erwartet?.volumen === 6000));
  // Platte mit M5-Durchgang Ø 5,7 (Startwert-Zugabe 0,2): die Bohrung wächst mit
  assert.ok(s.beispiele.some((b) => b.erwartet?.volumen !== undefined && Math.abs(b.erwartet.volumen - (6000 - Math.PI * 2.85 ** 2 * 15)) < 1e-9));
});

console.log(`\nAlle ${n} Push/Pull-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
