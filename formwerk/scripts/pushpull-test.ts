// Wand ziehen (F13 A4, Push/Pull eben) – gegen den Kern, wie per Fern bedient (befehl.ausfuehren mit Flächen als
// Auswahl, Antwort „5“). Quader 20 × 20 × 10 mit Ecke im Ursprung. Sollwerte analytisch:
//   1. Oberseite +5 → V 6 000; −3 → 2 800; −10 → abgelehnt („höchstens −10 mm“)
//   2. Platte mit Durchgangsbohrung Ø 6 mittig, Oberseite +5 → V = 6 000 − 135π = 5 575,88, die Bohrung wächst mit
//   3. Tags von Ober- und Seitenflächen bleiben; eine Ebene auf der Oberseite folgt (z = 15)
//   4. WASM: Fase an der Oberkante, Oberseite −1 → nicht unterstützt; nativ → V 3 590 (F11 B6 Nr. 3)
//   5. Zugmathe des Pfeils: 37 px bei 0,1 mm/px → 3,7 → Raster 4; fein → 3,7; Fang auf eine Ecke bei z = 12 → +2
//   6. Zeit ≤ 150 ms nativ (WASM ≤ 400) je Vorschau-Rechnung
//   F11 B6 rund: Bohrung Ø 6 +1 → Ø 4 (4 000 − 40π), Ø neu 8 → 4 000 − 160π, +3 abgelehnt; Zylinder r 5 +1 → 360π;
//   Kugel nur nativ (r 6); Helfer für Radius, Ø und den radialen Pfeil
//   node scripts/pushpull-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { ebenenAktuell } from "../src/app/ebenen.ts";
import { k, kernSetzen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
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

await test("F11 B6 rund: Helfer – Bohrung r 3 bei Punkt r 2 → +1, Bolzen r 5 bei r 6 → +1; Ø neu ↔ Abstand; Pfeil radial an der Zeigerstelle", () => {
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

await test("F11 B6 Nr. 2 rund: Platte mit Bohrung Ø 6 – Wand +1 → Ø 4 (4 000 − 40π), Ø neu 8 → 4 000 − 160π; ein Schritt; Tag bleibt", async () => {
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

await test("F11 B6 rund: Zylinder r 5 Mantel +1 → V 360π (Erzeuger wird flach); Kugel → WASM „nur im Desktop-Kern“, nativ r 6", async () => {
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

// ── F11 B3 Körpermaße (B6 Nr. 5) ───────────────────────────────────────────────────────────────────────────
const masse = () => [...zustand.peek().szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "mass" }> => o.art === "mass");

await test("B3 Helfer: Abstand oben/unten 10 → 15 bewegt die zweite +5 (erste die untere, beide je Δ/2); Ø 6 → 5 = Bohrung +0,5; Winkel und Länge nur Anzeige", () => {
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

await test("B6 Nr. 5 Körpermaß: Abstand Ober-/Unterseite 10 → 15 → V 6 000 (ein Schritt, Maß bleibt); Bohrung Ø 6 → 5 → V 4 000 − 62,5π; Enter unverändert legt nur das Maß an", async () => {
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

// ── F11 B3 messen.abstand und Körpermaß-Ergänzungen (Strang K2) ────────────────────────────────────────────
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

await test("B3 Helfer: zwei Kanten → Winkel 90° (gemeinsame Ecke) bzw. 45° spitz ohne Ecke; parallel → Abstand 20; zwei Punkte → Abstand; Maß-Objekt mit Punkten folgt dem Körper", () => {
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

await test("B3 messen.abstand: Ober-/Unterseite → Abstand 10, a legt das Körpermaß an; Kante → Länge 20, zweite Kante → Winkel 90°; Bohrung → Ø und R; zwei Ecken → 30 mm, a = Punktmaß; Punkte per Fern wie bisher", async () => {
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
  // Review masse: Ecke, dann Fläche ohne Punktfang – gemessen wird zum Trefferpunkt, ein Punktmaß gibt es nicht
  const f6 = await bedienen("messen.abstand", {}, eckeKlick(id, [0, 0, 0]), flaecheKlick(id, ob.tag, [10, 10, 10]), ENTER);
  assert.match(f6[2].hinweis, /^Abstand 17,321 mm/);
  assert.ok(!f6[2].wahl?.length, "kein Punktmaß zu einem beliebigen Flächenpunkt");
  // Fern: Punkte mit Fläche bleiben Punkte (Kurzschrift wie bisher)
  const r = await fertig("messen.abstand", [`@0,0,10|${id}|${ob.tag}`, "@30,40,10"]);
  assert.equal(r.status, "fertig");
  assert.match(meldung.value?.text ?? "", /^Abstand 50 mm/);
  // Fern: vorgewählte Teile werden sofort gemessen
  await fertig("messen.abstand", [], { teile: [{ objekt: id, art: "flaeche", tag: zyl.tag }] });
  assert.match(meldung.value?.text ?? "", /^Durchmesser Ø 6 mm/);
  void lokal;
});

await test("Zusammenführung f11-rest (Abnahme B8.2): messen.mass – Zentrum-Fang auf der Bohrungswand meint die Wand (Ø), Zentrum auf der Oberseite startet das Punktmaß", async () => {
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

await test("B3 Körpermaß: zwei Ecken (Fang) → Abstand, nur Anzeige; Vorschau-Körper vor Enter (Esc verwirft, Enter übernimmt dieselbe Geometrie)", async () => {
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
  // Review masse: ein gesperrter Körper zeigt keine Vorschau (Enter lehnt ohnehin ab)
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
