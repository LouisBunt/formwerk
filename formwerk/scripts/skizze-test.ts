// Skizzen ohne Oberfläche, gegen WASM oder fwkern. Die Tests sind gegliedert: Skizze und Rechteck, Bedingungen,
// Maße, Bögen, Trimmen, Ecken und Versatz, Abnahme; dazu die Bedienung: Sperre, Trimmen per
// Ziehen und Maßbild, Messen und Behalten, Ecken an Bögen und Versatz. Sollwerte analytisch:
// Skizze und Rechteck: 1. Rechteck (0,0)–(40,20) auf dem Bett → eine Skizze, 4 Punkte, 4 Linien, 4 automatische Bedingungen; Region
//       800 mm², hochgezogen 10 → 8 000 mm³; Status 4 Freiheitsgrade (Löser)
//    2. zweites, getrenntes Rechteck in derselben Ebene → dieselbe Skizze (geändert), 2 Regionen
//    3. Skizze auf der Oberseite eines Quaders, Quader um (5,0,0) verschoben → Elemente in Weltlage +5 in x, Modell
//       bitgleich
//    4. Speichern/Laden → Modell bitgleich, Regionen gleich
//    5. skizze.uebernehmen einer freien Dreiecks-Polylinie → 3 Linien, 3 Punkte, gleiche Region
//    6. letztes Element löschen → Skizze weg, Undo stellt sie her
// Bögen: 3-Punkt (0,0),(20,0),(10,10) → m (10,0), r 10 · Mittelpunkt m (0,0), a (10,0), 90° → b (0,10), Länge 5π ·
//    tangential an (0,0)–(10,0), Ende (20,10) → m (10,10), r 10 · Polylinie mit a: Region 100 + 25π, hochgezogen 1
// Trimmen: Kreuz (0,0)–(20,20) × (0,20)–(20,0), obere Hälfte trimmen → Endpunkt (10,10) exakt · Kreis r 10 × Linie, obere
//    Hälfte → Bogen (−10,0) → (10,0) über (0,−10) · Linie ohne Schnitt → gelöscht · je Klick ein Schritt, Strg+Z im Befehl
//   node scripts/skizze-test.ts [--kern=nativ] [--nur=Muster]
import assert from "node:assert/strict";
import { infoVon } from "../src/app/infos.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { type Region, regionenAktuell, regionenStarten } from "../src/app/regionen.ts";
import { ebenenStarten } from "../src/app/ebenen.ts";
import { k, kernSetzen, laden, lebendeHandles, mitEntsperren, offeneAnfragen, rueckgaengig, schrittName, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, type Antwort, antworten, meldung, type Punkt, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, ohneObjekte, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { skizzenBefehleAnmelden } from "../src/skizze/befehle.ts";
import { warteFrist, warteRuhig } from "./zeitbudget.ts";
import { loeserLaden, skizzenStatus, statusText, statusTextAlltag } from "../src/skizze/modell.ts";
import { bedingungAnlegen, getriebenUmschalten, istwert, massAendern, massAnlegen, regelnLoeschen } from "../src/skizze/bedingungen.ts";
import { eckeFasen, eckeRunden, versatzAnlegen } from "../src/skizze/ecken.ts";
import { massVorschlag, type Teil } from "../src/skizze/werkzeuge.ts";
import { skizzeAktiv, skizzeBetreten } from "../src/skizze/modus.ts";
import { Bau, formVon, type SkizzenObjekt, trimmen as trimmenModell, weltHuelle, weltPolylinien } from "../src/skizze/skizze.ts";
import { leeresModell } from "../src/skizze/modell.ts";
import { skizzenModellFehler } from "../src/daten/schema.ts";
import * as G from "../src/skizze/geom2d.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
assert.equal(await loeserLaden(), true, "Löser lädt");
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
skizzenBefehleAnmelden();
(await import("../src/werkzeuge/ebenen.ts")).ebenenBefehleAnmelden();
regionenStarten();
ebenenStarten();

let anzahl = 0;
// --nur=<Muster> bzw. NUR=<Text>: nur passende Tests (zum Eingrenzen; die Abnahme läuft ohne)
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const nurText = process.env.NUR; // NUR=Trimmen node scripts/skizze-test.ts: nur Tests, deren Name es enthält
const test = async (name: string, f: () => Promise<void>) => {
  if (nur && !new RegExp(nur).test(name)) return;
  if (nurText && !name.includes(nurText)) return;
  const t0 = performance.now();
  await f();
  anzahl++;
  console.log(`✓ [${kernArt}] ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const frist = warteFrist(ms); // zählt nur eigene Wartezeit: unter Last verlängert sie sich (zeitbudget.ts)
  for (;;) {
    const v = f();
    if (v) return v;
    if (frist.abgelaufen()) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"}, aktiv: ${aktiv.value?.id ?? "–"})`);
    await schlaf(2);
  }
}
async function bedienen(id: string, o: { parameter?: unknown } = {}, ...liste: Antwort[]): Promise<Anforderung[]> {
  meldung.value = null;
  const lauf = starten(id, o);
  const gesehen: Anforderung[] = [];
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    gesehen.push(f);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  if (r.status !== "fertig") throw new Error(`${id}: ${r.status} ${r.meldung ?? ""}`);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return gesehen;
}
const klick = (p: Vec3, extra: Partial<Punkt> = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const wahl = (gruppe: string, wert: string): Antwort => ({ art: "wahl", gruppe, wert });
const objekte = () => [...zustand.value.szene.objekte.values()];
const alle = <T extends SzObjekt["art"]>(art: T) => objekte().filter((o): o is Extract<SzObjekt, { art: T }> => o.art === art);
const neueste = <T extends SzObjekt["art"]>(art: T) => alle(art).at(-1)!;
const skizze = (id: string) => zustand.value.szene.objekte.get(id) as SkizzenObjekt;
const punktLageVon = (m: SkizzenObjekt["modell"], n: number): G.P2 => { const p = m.punkte.find((x) => x.n === n)!; return [p.u, p.v]; };
// Argumente für istwert aus dem Vorschlag (zwei Linien, Platzierung)
function massVorschlagArgs(o: SkizzenObjekt, a: number, b: number, lage: G.P2): [number[], Record<string, unknown>] {
  const teil = (n: number): Teil => ({ art: "element", n, e: o.modell.elemente.find((e) => e.n === n)! });
  const v = massVorschlag(o.modell, teil(a), teil(b), lage);
  if (typeof v === "string") throw new Error(v);
  return [v.refs, v.extra ?? {}];
}
// Der (einzige) Körper nach einem Boolean – die Id kann wechseln
const skizzePlatte = (_id: string) => neueste("koerper");
const nahe = (ist: number, soll: number, tol = 1e-6, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was} ${ist} statt ${soll}`);
// Ruhe: keine offene Kernanfrage und kein laufender Befehl, 20 ms lang ohne Unterbrechung (zählt nur eigene Wartezeit)
const ruhe = () => warteRuhig(() => offeneAnfragen() === 0 && !aktiv.value, 20, "Ruhe");
async function neueSzene() {
  laden(alsZustand(leereSzene()));
  skizzeAktiv.value = null;
  await ruhe();
}
const flaecheVon = async (r: Region) => (await infoVon(r.handle)).flaeche;
async function regionenSumme(): Promise<number[]> {
  const rs = await regionenAktuell();
  return Promise.all(rs.map(flaecheVon));
}
// Region zum Hochziehen anklicken (ihre Mitte), Höhe tippen
async function hochziehen(r: Region, h: number) {
  const i = await infoVon(r.handle);
  const mitte: Vec3 = [(i.min[0] + i.max[0]) / 2, (i.min[1] + i.max[1]) / 2, (i.min[2] + i.max[2]) / 2];
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [r.id], teile: [] } }, true);
  await bedienen("koerper.hochziehen", {}, tippen(h));
  void mitte;
  return neueste("koerper");
}

// ══ Skizze und Rechteck ══════════════════════════════════════════════════════════════════════════════════════════════════════════
await test("Rechteck (0,0)–(40,20) → Skizze 4/4/4, Region 800, hochgezogen 10 → 8000, 4 Freiheitsgrade", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  assert.equal(alle("skizze").length, 1, "eine Skizze");
  assert.equal(alle("kurve").length, 0, "keine freie Kurve mehr");
  const o = neueste("skizze");
  assert.equal(o.name, "Skizze 1");
  assert.equal(o.modell.punkte.length, 4);
  assert.equal(o.modell.elemente.filter((e) => e.art === "linie").length, 4);
  assert.deepEqual(o.modell.bedingungen.map((b) => [b.art, b.auto]), [["waagrecht", true], ["senkrecht", true], ["waagrecht", true], ["senkrecht", true]]);
  assert.deepEqual(o.modell.punkte.map((p) => [p.u, p.v]), [[0, 0], [40, 0], [40, 20], [0, 20]]);
  assert.equal(o.bezug, undefined, "auf dem Bett frei");
  assert.equal(statusText(skizzenStatus(o.modell)), "4 Freiheitsgrade");
  assert.equal(statusTextAlltag(skizzenStatus(o.modell)), "noch beweglich");
  await ruhe();
  const f = await regionenSumme();
  assert.equal(f.length, 1);
  nahe(f[0], 800, 1e-6, "Region");
  const rs = await regionenAktuell();
  assert.deepEqual(rs[0].kurven, [o.id], "Region nennt die Skizze");
  const kp = await hochziehen(rs[0], 10);
  nahe((await infoVon(kp.handle)).volumen, 8000, 1e-6, "Volumen");
  assert.ok(zustand.value.szene.objekte.has(o.id), "Hochziehen verbraucht die Skizze nicht");
});

await test("zweites getrenntes Rechteck → dieselbe Skizze (geändert), 2 Regionen", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  const vorher = zustand.value.szene;
  await bedienen("kurven.rechteck", {}, klick([60, 0, 0]), tippen(10, 10));
  assert.equal(alle("skizze").length, 1, "dieselbe Skizze");
  const o = neueste("skizze");
  assert.notEqual(vorher.objekte.get(o.id), o, "geändert");
  assert.equal(o.modell.elemente.length, 8);
  assert.equal(o.modell.punkte.length, 8);
  await ruhe();
  const f = (await regionenSumme()).sort((a, b) => a - b);
  assert.equal(f.length, 2);
  nahe(f[0], 100, 1e-6);
  nahe(f[1], 800, 1e-6);
});

await test("Skizze auf der Quader-Oberseite folgt dem Quader (+5 in x), Modell bitgleich", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), tippen(20, 20));
  await ruhe();
  const quader = await hochziehen((await regionenAktuell())[0], 10);
  // Die Bett-Skizze weg, sonst teilt sie die Regionen-Ebene
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [neueste("skizze").id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  const i = await infoVon(quader.handle);
  const oben = i.flaechen.find((x) => x.typ === "eben" && x.ebene && x.ebene.normale[2] > 0.5 && Math.abs(x.ebene.ursprung[2] - 10) < 1e-9)!.tag;
  await bedienen("kurven.kreis", {}, klick([10, 10, 10], { objekt: quader.id, tag: oben }), tippen(4));
  const o = neueste("skizze");
  assert.deepEqual(o.bezug, { art: "flaeche", ziele: [{ objekt: quader.id, tag: oben }], versatz: 0 });
  const modell = o.modell;
  const vorher = weltPolylinien(o)[0].punkte;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [quader.id], teile: [] } }, true);
  await bedienen("transform.verschieben", {}, klick([0, 0, 0]), klick([5, 0, 0]));
  const n = skizze(o.id);
  assert.equal(n.modell, modell, "Modell bitgleich (dasselbe Objekt)");
  const nachher = weltPolylinien(n)[0].punkte;
  for (let j = 0; j < vorher.length; j += 3) {
    nahe(nachher[j], vorher[j] + 5, 1e-5, "x");
    nahe(nachher[j + 1], vorher[j + 1], 1e-5, "y");
    nahe(nachher[j + 2], vorher[j + 2], 1e-5, "z");
  }
  nahe(n.ebene.ursprung[2], 10, 1e-9, "Ebene auf der Oberseite");
});

await test("Speichern/Laden → Modell bitgleich, Regionen gleich", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  await bedienen("kurven.kreis", {}, klick([20, 10, 0]), tippen(5));
  const o = neueste("skizze");
  await ruhe();
  const vorher = (await regionenSumme()).sort((a, b) => a - b);
  const daten = await projektSchreiben(zustand.value);
  laden(alsZustand(await projektLesen(daten)));
  await ruhe();
  const n = skizze(o.id);
  assert.deepEqual(JSON.parse(JSON.stringify(n.modell)), JSON.parse(JSON.stringify(o.modell)), "Modell bitgleich");
  assert.deepEqual(n.ebene, o.ebene);
  const nachher = (await regionenSumme()).sort((a, b) => a - b);
  assert.equal(nachher.length, vorher.length);
  nachher.forEach((x, i) => nahe(x, vorher[i], 1e-6));
  nahe(vorher[0], 25 * Math.PI, 1e-3, "Kreis");
  nahe(vorher[1], 800 - 25 * Math.PI, 1e-3, "Rechteck mit Loch");
});

await test("letztes Element löschen → Skizze weg, Undo stellt sie her", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(5));
  const o = neueste("skizze");
  const e = o.modell.elemente[0].n;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [{ objekt: o.id, art: "element", tag: e }] } }, true);
  await bedienen("bearbeiten.loeschen");
  assert.equal(zustand.value.szene.objekte.has(o.id), false, "Skizze weg");
  rueckgaengig();
  assert.equal(skizze(o.id)?.modell.elemente.length, 1, "Undo stellt sie her");
});

// ══ Bögen ══════════════════════════════════════════════════════════════════════════════════════════════════════════
await test("Polylinie mit a: Quadrat + Viertelkreis-Sektor = 100 + 25π, hochgezogen 1", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([10, 0, 0]), wahl("segment", "bogen"), klick([20, 10, 0]), wahl("segment", "linie"), klick([0, 10, 0]), klick([0, 0, 0]));
  const o = neueste("skizze");
  const bogen = o.modell.elemente.find((e) => e.art === "bogen")!;
  const f = formVon(o.modell, bogen) as G.Bogen;
  assert.deepEqual(f.m, [10, 10]);
  assert.equal(f.r, 10);
  assert.equal(o.modell.elemente.length, 4);
  assert.equal(o.modell.punkte.length, 5, "4 Ecken + Bogenmitte, geteilte Punkte");
  await ruhe();
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  nahe(await flaecheVon(rs[0]), 100 + 25 * Math.PI, 1e-3, "Region");
  const kp = await hochziehen(rs[0], 1);
  nahe((await infoVon(kp.handle)).volumen, 100 + 25 * Math.PI, 1e-3, "Volumen");
});

await test("skizze.uebernehmen: freie Dreiecks-Polylinie → 3 Linien, 3 Punkte, gleiche Region", async () => {
  await neueSzene();
  const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [30, 0, 0], [0, 20, 0]], geschlossen: true } })).kurve;
  const frei: SzObjekt = { id: "frei1", name: "Polylinie 1", art: "kurve", handle: h, platzierung: EINS, sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } };
  uebernehmen("Kurve", { szene: mitObjekt(zustand.value.szene, frei), auswahl: { objekte: ["frei1"], teile: [] } });
  await ruhe();
  nahe((await regionenSumme())[0], 300, 1e-6, "vorher");
  await bedienen("skizze.uebernehmen");
  assert.equal(alle("kurve").length, 0, "freie Kurve übernommen");
  const o = neueste("skizze");
  assert.equal(o.modell.elemente.length, 3);
  assert.equal(o.modell.punkte.length, 3, "Ecken geteilt");
  await ruhe();
  const f = await regionenSumme();
  assert.equal(f.length, 1);
  nahe(f[0], 300, 1e-6, "gleiche Region");
});

// Bögen über den Befehl
async function bogenTest(art: string, ...klicks: Antwort[]) {
  await neueSzene();
  await bedienen("kurven.bogen", {}, wahl("art", art), ...klicks);
  const o = neueste("skizze");
  const b = o.modell.elemente.find((e) => e.art === "bogen")!;
  return { o, f: formVon(o.modell, b) as G.Bogen };
}
await test("3-Punkt (0,0), (20,0), (10,10) → m (10,0), r 10", async () => {
  const { f } = await bogenTest("dreipunkt", klick([0, 0, 0]), klick([20, 0, 0]), klick([10, 10, 0]));
  assert.deepEqual(f.m, [10, 0]);
  assert.equal(f.r, 10);
  assert.ok(G.naechster(f, [10, 10]).abstand < 1e-9, "durch (10,10)");
});
await test("Mittelpunkt m (0,0), a (10,0), 90° → b (0,10), Bogenlänge 5π", async () => {
  const { f } = await bogenTest("mitte", klick([0, 0, 0]), klick([10, 0, 0]), tippen(90));
  assert.deepEqual(f.b, [0, 10]);
  nahe(G.laenge(f), 5 * Math.PI, 1e-9, "Länge");
});
await test("tangential an (0,0)–(10,0), Ende (20,10) → m (10,10), r 10, Startpunkt geteilt; ohne Anschluss abgelehnt", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([10, 0, 0]), { art: "fertig" });
  await bedienen("kurven.bogen", {}, wahl("art", "tangential"), klick([10, 0, 0]), klick([20, 10, 0]));
  const o = neueste("skizze");
  const b = o.modell.elemente.find((e) => e.art === "bogen")!;
  const l = o.modell.elemente.find((e) => e.art === "linie")!;
  const f = formVon(o.modell, b) as G.Bogen;
  assert.deepEqual(f.m, [10, 10]);
  assert.equal(f.r, 10);
  assert.ok(b.p.includes(l.p[1]), "Startpunkt mit der Linie geteilt");
  await assert.rejects(bedienen("kurven.bogen", {}, wahl("art", "tangential"), klick([50, 50, 0])), /an einem Linienende beginnen/);
  abbrechen();
});
await test("Grenzfälle: kollinear, Radius zu klein, Ende = Start", async () => {
  assert.equal((G.bogenDreiPunkte([0, 0], [20, 0], [10, 0]) as { fehler: string }).fehler, "Punkte liegen auf einer Linie");
  assert.equal((G.bogenRadius([0, 0], [15, 0], 5, [7, 3], false) as { fehler: string }).fehler, "Radius zu klein (min 7,5 mm)");
  assert.equal((G.bogenDreiPunkte([3, 3], [3, 3], [5, 0]) as { fehler: string }).fehler, "Start und Ende sind gleich");
});

// ══ Trimmen ══════════════════════════════════════════════════════════════════════════════════════════════════
async function trimmenKlicks(o: SkizzenObjekt, ...ziele: [number, Vec3][]) {
  skizzeBetreten(o.id);
  await bedienen("kurven.trimmen", {}, ...ziele.map(([n, p]) => klick(p, { objekt: o.id, tag: n })), { art: "fertig" });
}
await test("Kreuz: obere Hälfte der ersten Linie trimmen → Endpunkt (10,10) exakt, punktAufKurve", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([20, 20, 0]), { art: "fertig" });
  await bedienen("kurven.polylinie", {}, klick([0, 20, 0]), klick([20, 0, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const erste = o.modell.elemente[0];
  const stand = zustand.value.szene;
  await trimmenKlicks(o, [erste.n, [15, 15, 0]]);
  const n = skizze(o.id);
  const l = formVon(n.modell, n.modell.elemente.find((e) => e.n === erste.n)!) as G.Linie;
  assert.deepEqual(l.a, [0, 0]);
  assert.deepEqual(l.b, [10, 10], "exakt");
  assert.deepEqual(n.modell.bedingungen.map((b) => b.art), ["punktAufKurve"]);
  rueckgaengig();
  assert.equal(zustand.value.szene, stand, "ein Schritt je Klick");
});
await test("Kreis r 10 × Linie, obere Hälfte trimmen → Bogen (−10,0) → (10,0) über (0,−10)", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(10));
  await bedienen("kurven.polylinie", {}, klick([-20, 0, 0]), klick([20, 0, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const kreis = o.modell.elemente.find((e) => e.art === "kreis")!;
  await trimmenKlicks(o, [kreis.n, [0, 10, 0]]);
  const n = skizze(o.id);
  const b = n.modell.elemente.find((e) => e.n === kreis.n)!;
  assert.equal(b.art, "bogen");
  const f = formVon(n.modell, b) as G.Bogen;
  assert.deepEqual(f.m, [0, 0]);
  assert.deepEqual(f.a, [-10, 0]);
  assert.deepEqual(f.b, [10, 0]);
  const mitte = G.punktBei(f, G.sweep(f) / 2);
  nahe(mitte[0], 0, 1e-9);
  nahe(mitte[1], -10, 1e-9);
});
await test("Linie ohne Schnitt → gelöscht; letzte Linie weg → Skizze weg; Strg+Z im Befehl nimmt das letzte zurück", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([10, 0, 0]), { art: "fertig" });
  await bedienen("kurven.polylinie", {}, klick([0, 5, 0]), klick([10, 5, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const [a, b] = o.modell.elemente;
  skizzeBetreten(o.id);
  const lauf = starten("kurven.trimmen");
  const f1 = await warteAuf(() => anforderung.value, "Frage 1");
  antworten(klick([5, 0, 0], { objekt: o.id, tag: a.n }));
  const f2 = await warteAuf(() => anforderung.value !== f1 && anforderung.value, "Frage 2");
  assert.equal(skizze(o.id).modell.elemente.length, 1, "ohne Schnitt gelöscht");
  assert.equal(f2.rueckgaengig, "zurueck");
  antworten({ art: "wahl", wert: "zurueck" });
  const f3 = await warteAuf(() => anforderung.value !== f2 && anforderung.value, "Frage 3");
  assert.equal(skizze(o.id).modell.elemente.length, 2, "zurückgenommen, Befehl läuft weiter");
  antworten(klick([5, 0, 0], { objekt: o.id, tag: a.n }));
  const f4 = await warteAuf(() => anforderung.value !== f3 && anforderung.value, "Frage 4");
  antworten(klick([5, 5, 0], { objekt: o.id, tag: b.n }));
  await lauf;
  assert.equal(zustand.value.szene.objekte.has(o.id), false, "Skizze weg");
  assert.equal(skizzeAktiv.value, null, "Modus aus");
  void f4;
});

await test("Kurven alter Modelle überleben Aufräumen: Rechteck, zweites Rechteck, aufräumen, Undo → Region 800", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  await ruhe();
  nahe((await regionenSumme())[0], 800, 1e-6);
  await bedienen("kurven.rechteck", {}, klick([60, 0, 0]), tippen(10, 10));
  await ruhe();
  await k().anfrage("aufraeumen", { lebend: lebendeHandles() });
  rueckgaengig();
  await ruhe();
  const f = await regionenSumme();
  assert.equal(f.length, 1);
  nahe(f[0], 800, 1e-6, "Region aus den Kurven des alten Modells");
});

await test("Trimmen: Maße und „gleich“ am gekürzten Element fallen weg, das zweite Stück erbt „waagrecht“", async () => {
  const b = new Bau(leeresModell());
  const a = b.punkt([0, 0]), c = b.punkt([30, 0]);
  const l = b.linie(a, c);
  b.bedingung("waagrecht", [l], true);
  const m1 = b.punkt([10, -5]), m2 = b.punkt([10, 5]), q1 = b.punkt([20, -5]), q2 = b.punkt([20, 5]);
  const s1 = b.linie(m1, m2);
  b.linie(q1, q2);
  b.bedingung("gleich", [l, s1]);
  const m = { ...b.modell, masse: [{ n: b.nummer(), art: "laenge" as const, refs: [l], wert: 30, lage: [15, 2] as [number, number] }] };
  const r = trimmenModell(m, l, [15, 0])!;
  assert.equal(r.entfernt, 2, "laenge und gleich");
  const stuecke = r.modell.elemente.filter((e) => e.art === "linie" && (e.n === l || !m.elemente.some((x) => x.n === e.n)));
  assert.equal(stuecke.length, 2, "geteilt");
  assert.deepEqual(r.modell.bedingungen.filter((x) => x.art === "waagrecht").map((x) => x.refs[0]).sort(), stuecke.map((e) => e.n).sort());
  assert.deepEqual(skizzenModellFehler(r.modell), []);
});

await test("Freie Skizze skalieren ×2 um die Mitte: Ebenenkoordinaten und Radien ×2, Hülle doppelt", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  await bedienen("kurven.kreis", {}, klick([20, 10, 0]), tippen(5));
  const o = neueste("skizze");
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [] } }, true);
  const { matrixAnwenden } = await import("../src/werkzeuge/transform.ts");
  const m = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, -20, -10, 0, 1];
  const sz = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [o.id], m);
  const n = sz.objekte.get(o.id) as SkizzenObjekt;
  const h = weltHuelle(n)!;
  assert.deepEqual([h.min, h.max], [[-20, -10, 0], [60, 30, 0]]);
  assert.equal(n.modell.elemente.find((e) => e.art === "kreis")!.r, 10);
});


// ══ Teil 2: Bedingungen ═════════════════════════════════════════════════════════════════════════════════════
// Rechteck auf leerer Szene: Punkte 1–4 (0,0) (40,0) (40,20) (0,20), Linien 5 unten, 6 rechts, 7 oben, 8 links
const an = (o: SkizzenObjekt, n: number, p: Vec3): Antwort => klick(p, { objekt: o.id, tag: n });
const fg = (id: string) => skizzenStatus(skizze(id).modell).freiheitsgrade;
const lagen = (id: string, ns: number[]) => ns.map((n) => { const p = skizze(id).modell.punkte.find((x) => x.n === n)!; return [p.u, p.v]; });
async function rechteck4020(): Promise<SkizzenObjekt> {
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([40, 20, 0]));
  return neueste("skizze");
}
// Ecke (0,0) fest, Länge unten 40, Länge rechts 20 → voll bestimmt
async function vollBestimmt(o: SkizzenObjekt) {
  await bedienen("skizze.bedingung", { parameter: { art: "fest" } }, an(o, 5, [0.1, 0, 0]), { art: "fertig" });
  await bedienen("messen.mass", {}, an(o, 5, [20, 0, 0]), klick([20, -6, 0]), tippen(40), { art: "fertig" });
  await bedienen("messen.mass", {}, an(o, 6, [40, 10, 0]), klick([46, 10, 0]), tippen(20), { art: "fertig" });
}

await test("Rechteck → 4 Freiheitsgrade; Ecke fest + Maße 40 und 20 → 0, Ecken exakt; „waagrecht“ löschen → 1", async () => {
  await neueSzene();
  const o = await rechteck4020();
  assert.equal(fg(o.id), 4);
  await vollBestimmt(o);
  assert.equal(fg(o.id), 0);
  assert.equal(statusText(skizzenStatus(skizze(o.id).modell)), "voll bestimmt · 0 Freiheitsgrade");
  assert.equal(statusTextAlltag(skizzenStatus(skizze(o.id).modell)), "alles festgelegt");
  assert.deepEqual(lagen(o.id, [1, 2, 3, 4]), [[0, 0], [40, 0], [40, 20], [0, 20]], "exakt");
  const w = skizze(o.id).modell.bedingungen.find((b) => b.art === "waagrecht")!;
  await bedienen("skizze.regelLoeschen", { parameter: { skizze: o.id, n: w.n } });
  assert.equal(fg(o.id), 1, "ein Freiheitsgrad mehr");
  assert.equal(zustand.value.szene.objekte.get(o.id) && skizze(o.id).modell.bedingungen.some((b) => b.n === w.n), false);
  rueckgaengig();
  assert.equal(fg(o.id), 0, "Undo");
});

await test("Fang: Skizzenpunkt → deckungsgleich, Skizzenlinie → punktAufKurve, u-Hilfslinie → waagrecht, Merkpunkt → waagrechtPunkte", async () => {
  await neueSzene();
  const o = await rechteck4020();
  // Start auf der Ecke (40,20), Ende rechts davon
  await bedienen("kurven.polylinie", {}, an(o, 7, [40, 20, 0]), klick([60, 20, 0], { fang: "Hilfslinie", quelle: { art: "hilfslinie", richtung: [1, 0, 0], von: [40, 20, 0] } }), { art: "fertig" });
  let m = skizze(o.id).modell;
  const neu1 = m.elemente.at(-1)!;
  assert.deepEqual(m.bedingungen.filter((b) => b.refs.includes(neu1.n) || b.refs.includes(neu1.p[0])).map((b) => [b.art, b.refs]), [["deckungsgleich", [neu1.p[0], 3]], ["waagrecht", [neu1.n]]]);
  // Start auf der rechten Linie (40,5): punktAufKurve; Ende (55,0) an der u-Hilfslinie vom Rechteckpunkt (0,0):
  // waagrechtPunkte
  await bedienen("kurven.polylinie", {}, an(o, 6, [40, 5, 0]), klick([55, 0, 0], { fang: "Hilfslinie", quelle: { art: "hilfslinie", richtung: [1, 0, 0], von: [0, 0, 0] } }), { art: "fertig" });
  m = skizze(o.id).modell;
  const neu2 = m.elemente.at(-1)!;
  const arten = m.bedingungen.filter((b) => b.refs.includes(neu2.n) || b.refs.some((r) => neu2.p.includes(r))).map((b) => [b.art, b.refs]);
  assert.deepEqual(arten, [["punktAufKurve", [neu2.p[0], 6]], ["waagrechtPunkte", [1, neu2.p[1]]]]);
  assert.ok(m.bedingungen.every((b) => b.auto), "alles automatisch");
  // Mitte der unteren Linie → mittelpunkt
  await bedienen("kurven.polylinie", {}, an(o, 5, [20, 0, 0]), klick([20, -10, 0]), { art: "fertig" });
  m = skizze(o.id).modell;
  const neu3 = m.elemente.at(-1)!;
  assert.deepEqual(m.bedingungen.filter((b) => b.refs.includes(neu3.p[0])).map((b) => [b.art, b.refs]), [["mittelpunkt", [neu3.p[0], 5]]]);
  assert.ok(m.bedingungen.some((b) => b.art === "senkrecht" && b.refs[0] === neu3.n), "senkrecht");
});

await test("„senkrecht“ auf eine waagrechte Linie → abgelehnt mit ihrer Id, Modell unverändert; zweites „waagrecht“ → schon bestimmt", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const vorher = skizze(o.id).modell;
  const w = vorher.bedingungen.find((b) => b.art === "waagrecht" && b.refs[0] === 5)!;
  const f = await bedienen("skizze.bedingung", { parameter: { art: "senkrecht" } }, an(o, 5, [20, 0, 0]), { art: "fertig" });
  assert.match(f[1].abgelehnt?.grund ?? "", /widerspricht ‚waagrecht‘ an Linie 5/);
  assert.equal(skizze(o.id).modell, vorher, "Modell unverändert");
  const r = bedingungAnlegen(vorher, "senkrecht", [5]);
  assert.ok(!r.ok && r.regeln?.includes(w.n), "nennt die Id der waagrecht-Bedingung");
  const g = await bedienen("skizze.bedingung", { parameter: { art: "waagrecht" } }, an(o, 5, [20, 0, 0]), { art: "fertig" });
  assert.equal(g[1].abgelehnt?.grund, "schon bestimmt");
  assert.equal(skizze(o.id).modell, vorher);
  // parallel + rechtwinklig an denselben Linien meldet der Löser selbst
  const p = bedingungAnlegen(vorher, "rechtwinklig", [5, 7]);
  assert.ok(!p.ok && /widerspricht/.test(p.fehler), p.ok ? "" : p.fehler);
});

await test("manuell: Wahl schaltet die Art, Teile anklicken, ein Schritt je Bedingung; gleich + konzentrisch an Kreisen", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(5));
  await bedienen("kurven.kreis", {}, klick([20, 0, 0]), tippen(3));
  const o = neueste("skizze");
  const [k1, k2] = o.modell.elemente.map((e) => e.n);
  const vor = fg(o.id);
  const stand = zustand.value.szene;
  await bedienen("skizze.bedingung", {}, wahl("art", "gleich"), an(o, k1, [5, 0, 0]), an(o, k2, [23, 0, 0]), wahl("art", "konzentrisch"), an(o, k1, [5, 0, 0]), an(o, k2, [23, 0, 0]), { art: "fertig" });
  assert.equal(fg(o.id), vor - 3);
  const m = skizze(o.id).modell;
  const r = (n: number) => m.elemente.find((e) => e.n === n)!.r!;
  nahe(r(k1), r(k2), 1e-9, "gleicher Radius");
  const [m1, m2] = lagen(o.id, [m.elemente[0].p[0], m.elemente[1].p[0]]);
  nahe(m1[0], m2[0], 1e-9, "gleiche Mitte u");
  nahe(m1[1], m2[1], 1e-9, "gleiche Mitte v");
  rueckgaengig();
  rueckgaengig();
  assert.equal(zustand.value.szene, stand, "zwei Schritte");
});

// ══ Skizzenmaße ═════════════════════════════════════════════════════════════════════════════════════════════
await test("voll bestimmtes Rechteck: Breite 40 → 50 → Ecke (50,0) exakt, Region 1 000; Diagonale → getrieben √2000", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await vollBestimmt(o);
  const breite = skizze(o.id).modell.masse.find((x) => x.art === "laenge" && x.refs[0] === 5)!;
  // Diagonale (0,0)–(40,20): zwei Punkte, schräg platziert, Enter mit dem Istwert → getrieben
  await bedienen("messen.mass", {}, an(o, 5, [0.2, 0, 0]), an(o, 6, [40, 19.9, 0]), klick([18, 12, 0]), { art: "fertig" }, { art: "fertig" });
  const diag = skizze(o.id).modell.masse.at(-1)!;
  assert.equal(diag.art, "abstand");
  assert.equal(diag.getrieben, true, "getrieben");
  nahe(diag.wert, Math.sqrt(2000), 1e-9, "√2000");
  await bedienen("skizze.massAendern", { parameter: { skizze: o.id, n: breite.n, wert: 50 } });
  assert.deepEqual(lagen(o.id, [2]), [[50, 0]], "exakt");
  nahe(skizze(o.id).modell.masse.find((x) => x.n === diag.n)!.wert, Math.sqrt(2900), 1e-9, "getrieben folgt");
  await ruhe();
  const f = await regionenSumme();
  assert.equal(f.length, 1);
  nahe(f[0], 1000, 1e-6, "Region");
  // getriebenes Maß lässt sich nicht ändern, Werte ≤ 0 abgelehnt
  const m = skizze(o.id).modell;
  assert.equal(massAendern(m, diag.n, 60).ok, false);
  assert.equal(massAendern(m, breite.n, 0).ok, false);
  assert.equal(massAendern(m, breite.n, -5).ok, false);
});

await test("Winkel 30° zwischen zwei Linien → Richtung der zweiten exakt (cos 30°, sin 30°); Quadrant nach Maus", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([20, 0, 0]), { art: "fertig" });
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([10, 10, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const [l1, l2] = o.modell.elemente;
  assert.ok(o.modell.bedingungen.some((b) => b.art === "deckungsgleich"), "gemeinsamer Anfang");
  await bedienen("skizze.bedingung", { parameter: { art: "fest" } }, an(o, l1.n, [0.1, 0, 0]), { art: "fertig" });
  await bedienen("messen.mass", {}, an(o, l1.n, [10, 0, 0]), an(o, l2.n, [5, 5, 0]), klick([8, 2, 0]), tippen(30), { art: "fertig" });
  const m = skizze(o.id).modell;
  const w = m.masse.at(-1)!;
  assert.equal(w.art, "winkel");
  assert.equal(w.wert, 30);
  const f = formVon(m, m.elemente[1]) as G.Linie;
  const l = G.abstand(f.a, f.b);
  nahe((f.b[0] - f.a[0]) / l, Math.cos(Math.PI / 6), 1e-9, "cos");
  nahe((f.b[1] - f.a[1]) / l, Math.sin(Math.PI / 6), 1e-9, "sin");
  // Maus im Nebenquadranten → der Ergänzungswinkel (150°) als Istwert
  const o2 = skizze(o.id);
  assert.equal(istwert(o2.modell, "winkel", ...(massVorschlagArgs(o2, l1.n, l2.n, [-8, 2]))), 150);
});

await test("Kreis → Durchmesser (Tab: Radius), Linie → Länge, Punkt + Linie → Abstand", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await bedienen("kurven.kreis", {}, klick([20, 10, 0]), tippen(4));
  const k = neueste("skizze").modell.elemente.at(-1)!.n;
  await bedienen("messen.mass", {}, an(o, k, [24, 10, 0]), klick([30, 15, 0]), tippen(10), { art: "fertig" });
  let m = skizze(o.id).modell;
  assert.deepEqual([m.masse.at(-1)!.art, m.masse.at(-1)!.wert, m.elemente.find((e) => e.n === k)!.r], ["durchmesser", 10, 5]);
  await bedienen("messen.mass", {}, an(o, k, [25, 10, 0]), klick([30, 15, 0]), wahl("rund", "radius"), tippen(6), { art: "fertig" });
  m = skizze(o.id).modell;
  assert.equal(m.masse.at(-1)!.getrieben, true, "Radius nach Durchmesser: getrieben");
  // Mittelpunkt des Kreises zur linken Linie: Abstand Punkt–Linie
  const mp = m.elemente.find((e) => e.n === k)!.p[0];
  const r = massAnlegen(m, "abstand", [mp, 8], 15, [10, 10]);
  assert.ok(r.ok);
  nahe(r.modell.punkte.find((p) => p.n === mp)!.u - r.modell.punkte.find((p) => p.n === 1)!.u, 15, 1e-9, "Abstand zur linken Linie");
});

// ══ Ecken und Versatz ═══════════════════════════════════════════════════════════════════════════════════════
await test("Ecke (40,20) R5 → Mitte (35,15), Tangentenpunkte (40,15)/(35,20); Region 794,635, hochgezogen 10 → 7 946,35", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const vor = fg(o.id);
  await bedienen("kurven.ecke", { parameter: { art: "rundung" } }, tippen(5), an(o, 6, [40, 19.9, 0]), { art: "fertig" });
  const m = skizze(o.id).modell;
  const b = m.elemente.find((e) => e.art === "bogen")!;
  const f = formVon(m, b) as G.Bogen;
  assert.deepEqual(f.m, [35, 15]);
  assert.deepEqual([f.a, f.b], [[40, 15], [35, 20]]);
  assert.equal(f.r, 5);
  assert.equal(fg(o.id), vor, "Freiheitsgrade unverändert (Radius-Maß)");
  assert.ok(m.masse.some((x) => x.art === "radius" && x.wert === 5));
  assert.equal(m.bedingungen.filter((x) => x.art === "tangential").length, 2);
  assert.equal(m.punkte.find((p) => p.n === 3)?.hilfs, true, "virtuelle Ecke");
  await ruhe();
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  nahe(await flaecheVon(rs[0]), 800 - (25 - (25 * Math.PI) / 4), 1e-6, "Region");
  const kp = await hochziehen(rs[0], 10);
  nahe((await infoVon(kp.handle)).volumen, 10 * (800 - (25 - (25 * Math.PI) / 4)), 1e-5, "Volumen");
});

await test("Fase 5 → 787,5 mm² bzw. 7 875 mm³; zu groß → passt nicht (max …)", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const f = await bedienen("kurven.ecke", { parameter: { art: "fase" } }, tippen(25), an(o, 6, [40, 19.9, 0]), tippen(5), an(o, 6, [40, 19.9, 0]), { art: "fertig" });
  assert.equal(f[2].abgelehnt?.grund, "passt nicht (max 20 mm)");
  const m = skizze(o.id).modell;
  assert.equal(m.elemente.length, 5);
  assert.equal(fg(o.id), 4);
  await ruhe();
  const rs = await regionenAktuell();
  nahe(await flaecheVon(rs[0]), 787.5, 1e-6, "Region");
  const kp = await hochziehen(rs[0], 10);
  nahe((await infoVon(kp.handle)).volumen, 7875, 1e-5, "Volumen");
});

await test("Versatz: Rechteck 40×20, 2 nach außen → 44×24 (1 056), 2 nach innen → 36×16 (576), parametrisch; zu groß → max", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await vollBestimmt(o);
  const ziel = (id: string, alt: number) => {
    const m = skizze(id).modell;
    const neu = m.elemente.filter((e) => e.n > alt && e.art === "linie");
    const formen = neu.map((e) => formVon(m, e));
    const us = formen.flatMap((x) => [(x as G.Linie).a[0], (x as G.Linie).b[0]]), vs = formen.flatMap((x) => [(x as G.Linie).a[1], (x as G.Linie).b[1]]);
    return { b: Math.max(...us) - Math.min(...us), h: Math.max(...vs) - Math.min(...vs), flaeche: G.flaecheGeschlossen(formen) };
  };
  const stand = zustand.value.szene;
  const alt = skizze(o.id).modell.naechste;
  await bedienen("kurven.versatz", {}, an(o, 5, [20, 0, 0]), wahl("seite", "aussen"), tippen(2));
  let z = ziel(o.id, alt);
  assert.deepEqual([z.b, z.h], [44, 24]);
  nahe(Math.abs(z.flaeche), 1056, 1e-6, "außen");
  assert.equal(fg(o.id), 0, "Ziele sind bestimmt");
  // parametrisch: Versatz-Maß 2 → 3, Breite 40 → 50
  const v = skizze(o.id).modell.masse.find((x) => x.art === "versatz")!;
  await bedienen("skizze.massAendern", { parameter: { skizze: o.id, n: v.n, wert: 3 } });
  z = ziel(o.id, alt);
  assert.deepEqual([z.b, z.h], [46, 26]);
  const breite = skizze(o.id).modell.masse.find((x) => x.art === "laenge" && x.refs[0] === 5)!;
  await bedienen("skizze.massAendern", { parameter: { skizze: o.id, n: breite.n, wert: 50 } });
  z = ziel(o.id, alt);
  assert.deepEqual([z.b, z.h], [56, 26], "folgt der Quelle");
  laden(alsZustand(stand));
  skizzeBetreten(o.id);
  await bedienen("kurven.versatz", {}, an(o, 5, [20, 0, 0]), wahl("seite", "innen"), tippen(2));
  z = ziel(o.id, alt);
  assert.deepEqual([z.b, z.h], [36, 16]);
  nahe(Math.abs(z.flaeche), 576, 1e-6, "innen");
  const r = versatzAnlegen(skizze(o.id).modell, 5, 12, "innen");
  assert.ok("fehler" in r && /^zu groß \(max 9,99\d? mm\)$/.test(r.fehler), JSON.stringify(r));
  // Kette löschen: die Ziele werden frei
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [{ objekt: o.id, art: "element", tag: 5 }] } }, true);
  await bedienen("bearbeiten.loeschen");
  assert.equal(skizze(o.id).modell.masse.some((x) => x.art === "versatz"), false, "Versatz löst sich");
});

// ══ Abnahme (Skizzen-Teil) automatisch ═══════════════════════════════════════════════════════════════════════
await test("Halterplatte: Rechteck 60×40 mit Maßen, Ecken R5, Bohrung konzentrisch zum Eckbogen → voll bestimmt; Bedingung löschen → +1", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([58, 39, 0]));
  const o = neueste("skizze");
  await bedienen("skizze.bedingung", { parameter: { art: "fest" } }, an(o, 5, [0.1, 0, 0]), { art: "fertig" });
  await bedienen("messen.mass", {}, an(o, 5, [20, 0, 0]), klick([20, -6, 0]), tippen(60), { art: "fertig" });
  await bedienen("messen.mass", {}, an(o, 6, [60, 10, 0]), klick([66, 10, 0]), tippen(40), { art: "fertig" });
  assert.deepEqual(lagen(o.id, [3]), [[60, 40]]);
  // alle Ecken R5 in einem Lauf (die erste mit Radius-Maß, die weiteren „gleich“)
  await bedienen("kurven.ecke", { parameter: { art: "rundung" } }, tippen(5), an(o, 5, [0.1, 0, 0]), an(o, 5, [59.9, 0, 0]), an(o, 7, [59.9, 40, 0]), an(o, 7, [0.1, 40, 0]), { art: "fertig" });
  let m = skizze(o.id).modell;
  assert.equal(m.elemente.filter((e) => e.art === "bogen").length, 4);
  assert.equal(m.masse.filter((x) => x.art === "radius").length, 1);
  assert.equal(m.bedingungen.filter((x) => x.art === "gleich").length, 3);
  assert.equal(fg(o.id), 0, "nach den Rundungen weiter voll bestimmt");
  // Bohrung: Kreis um die Mitte des Eckbogens (5,5) – Fang „Zentrum“ → konzentrisch, dann Ø 6,4
  const eck = m.elemente.find((e) => e.art === "bogen" && G.abstand(punktLageVon(m, e.p[0]), [5, 5]) < 1e-9)!;
  await bedienen("kurven.kreis", {}, klick([5, 5, 0], { objekt: o.id, tag: eck.p[0], fang: "Zentrum" }), tippen(3));
  m = skizze(o.id).modell;
  const loch = m.elemente.at(-1)!;
  assert.deepEqual(m.bedingungen.filter((b) => b.refs.includes(loch.n)).map((b) => [b.art, b.refs]), [["konzentrisch", [loch.n, eck.n]]]);
  await bedienen("messen.mass", {}, an(o, loch.n, [8, 5, 0]), klick([12, 12, 0]), tippen(6.4), { art: "fertig" });
  assert.equal(fg(o.id), 0);
  assert.equal(statusText(skizzenStatus(skizze(o.id).modell)), "voll bestimmt · 0 Freiheitsgrade", "Statusleiste 0");
  await ruhe();
  const platte = 2400 - 4 * (25 - (25 * Math.PI) / 4) - Math.PI * 3.2 * 3.2;
  const rs = await regionenAktuell();
  const fl = await Promise.all(rs.map(flaecheVon));
  const i = fl.findIndex((x) => Math.abs(x - platte) < 1e-4);
  assert.ok(i >= 0, `Platte ${platte} in ${fl}`);
  const kp = await hochziehen(rs[i], 5);
  nahe((await infoVon(kp.handle)).volumen, 5 * platte, 1e-4, "Volumen");
  // eine Bedingung löschen → ein Freiheitsgrad mehr
  const g = skizze(o.id).modell.bedingungen.find((b) => b.art === "gleich")!;
  await bedienen("skizze.regelLoeschen", { parameter: { skizze: o.id, n: g.n } });
  assert.equal(fg(o.id), 1);
});

await test("Ebene mittig in der Platte, zweite Skizze mit tangentialem Bogen und Trimmen, abgezogen", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([60, 40, 0]));
  await ruhe();
  const platte = await hochziehen((await regionenAktuell())[0], 5);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [neueste("skizze").id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  const i = await infoVon(platte.handle);
  const tag = (z: number) => i.flaechen.find((x) => x.typ === "eben" && x.ebene && Math.abs(Math.abs(x.ebene.normale[2]) - 1) < 1e-9 && Math.abs(x.ebene.ursprung[2] - z) < 1e-9)!.tag;
  await bedienen("ebene.mittig", {}, klick([5, 5, 5], { objekt: platte.id, tag: tag(5) }), klick([5, 5, 0], { objekt: platte.id, tag: tag(0) }));
  const ebene = neueste("ebene");
  nahe(ebene.ebene.ursprung[2], 2.5, 1e-9, "mittig");
  // (10,10) → (30,10), tangentialer Bogen bis (40,20), Linie nach (10,20), zu; dazu eine Querlinie x = 20
  await bedienen("kurven.polylinie", {}, klick([10, 10, 2.5], { objekt: ebene.id }), klick([30, 10, 2.5]), wahl("segment", "bogen"), klick([40, 20, 2.5]), wahl("segment", "linie"), klick([10, 20, 2.5]), klick([10, 10, 2.5]));
  const o = neueste("skizze");
  assert.equal(o.bezug?.art, "ebene");
  assert.ok(o.modell.bedingungen.some((b) => b.art === "tangential"), "tangential automatisch");
  await bedienen("kurven.polylinie", {}, klick([20, 5, 2.5], { objekt: o.id }), klick([20, 25, 2.5]), { art: "fertig" });
  const quer = skizze(o.id).modell.elemente.at(-1)!;
  skizzeBetreten(o.id);
  await trimmenKlicks(skizze(o.id), [quer.n, [20, 24, 2.5]], [quer.n, [20, 6, 2.5]]);
  await ruhe();
  const alleR = await regionenAktuell();
  const rs = alleR.filter((r) => Math.abs(r.ebene.ursprung[2] - 2.5) < 1e-6 || r.kurven.includes(o.id));
  const fl = (await Promise.all(rs.map(flaecheVon))).sort((a, b) => a - b);
  assert.equal(fl.length, 2, `zwei Regionen: ${fl}`);
  nahe(fl[0], 100, 1e-4);
  nahe(fl[1], 100 + 25 * Math.PI, 1e-3);
  const rechts = rs[(await Promise.all(rs.map(flaecheVon))).findIndex((x) => x > 150)];
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [rechts.id], teile: [] } }, true);
  await bedienen("koerper.hochziehen", { parameter: { boolean: "abziehen" } }, tippen(5));
  const vol = (await infoVon(skizzePlatte(platte.id).handle)).volumen;
  nahe(vol, 60 * 40 * 5 - (100 + 25 * Math.PI) * 2.5, 1e-3, "abgezogen");
});


// ══ Regressionen ════════════════════════════════════════════════════════════════════════════════
await test("Kreis-Versatz außen 2 → r 12, innen 2 → r 8, innen 12 → zu groß; Versatz eines Versatzes folgt der Basis", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(10));
  const o = neueste("skizze");
  const k = o.modell.elemente[0].n;
  const r = (m: SkizzenObjekt["modell"], n: number) => m.elemente.find((e) => e.n === n)!.r!;
  const aus = versatzAnlegen(o.modell, k, 2, "aussen");
  const inn = versatzAnlegen(o.modell, k, 2, "innen");
  assert.ok(!("fehler" in aus) && !("fehler" in inn));
  nahe(r(aus.modell, aus.ziele[0]), 12, 1e-9, "außen");
  nahe(r(inn.modell, inn.ziele[0]), 8, 1e-9, "innen");
  const zu = versatzAnlegen(o.modell, k, 12, "innen");
  assert.ok("fehler" in zu && /^zu groß \(max /.test(zu.fehler), JSON.stringify(zu));
  // Kette: Versatz (12) des Versatzes (aus) – Basisradius 10 → 15 per Maß
  const zweit = versatzAnlegen(aus.modell, aus.ziele[0], 3, "aussen");
  assert.ok(!("fehler" in zweit));
  const mit = massAnlegen(zweit.modell, "radius", [k], 15, [0, 0]);
  assert.ok(mit.ok, mit.ok ? "" : mit.fehler);
  nahe(r(mit.modell, aus.ziele[0]), 17, 1e-9, "erster Versatz folgt");
  nahe(r(mit.modell, zweit.ziele[0]), 20, 1e-9, "zweiter Versatz folgt in einem Lösen");
});

await test("1.1 Ecke am Versatz-Ziel: R ≥ Abstand → über die Quelle (R − 2 außen, R + 2 innen), der Versatz bleibt; sonst und bei Fasen wird er gelöst; an der Quelle bleibt er; Fase-Hilfspunkt verschwindet mit seinen Regeln", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const v = versatzAnlegen(skizze(o.id).modell, 5, 2, "aussen");
  assert.ok(!("fehler" in v));
  const zielPunkt = v.modell.elemente.find((e) => e.n === v.ziele[0])!.p[1];
  const radius = (m: typeof v.modell, n: number) => {
    const e = m.elemente.find((x) => x.n === n)!;
    const lage = (k: number) => m.punkte.find((p) => p.n === k)!;
    return Math.hypot(lage(e.p[0]).u - lage(e.p[1]).u, lage(e.p[0]).v - lage(e.p[1]).v);
  };
  // R 5 am Versatz (außen, Abstand 2): die Quelle bekommt R 3 (eigenes Maß), der versetzte Bogen genau R 5, der Versatz
  // bleibt; `bogen` ist der Bogen am Ziel (der angeklickten Ecke), ohne eigenes Maß
  const r5 = eckeRunden(v.modell, zielPunkt, 5);
  assert.ok(!("fehler" in r5), JSON.stringify(r5));
  assert.match(r5.hinweis ?? "", /über die Quelle gerundet: dort R 3, am Versatz R 5/);
  const x5 = r5.modell.masse.find((x) => x.art === "versatz")!;
  assert.ok(x5, "der Versatz bleibt");
  nahe(radius(r5.modell, r5.bogen!), 5, 1e-9, "Versatz R 5");
  const quellBogen = x5.quellen![x5.ziele!.indexOf(r5.bogen!)];
  nahe(radius(r5.modell, quellBogen), 3, 1e-9, "Quelle R 3");
  assert.ok(r5.modell.masse.some((x) => x.art === "radius" && x.refs[0] === quellBogen && x.wert === 3), "Radius-Maß an der Quelle");
  assert.ok(!r5.modell.masse.some((x) => x.refs.includes(r5.bogen!) && x.art === "radius"), "kein Maß am Ziel-Bogen");
  // R 1 < Abstand 2 außen: an der Quelle unmöglich → Versatz gelöst, die Ecke nur am (nun freien) Ziel
  const r1 = eckeRunden(v.modell, zielPunkt, 1);
  assert.ok(!("fehler" in r1), JSON.stringify(r1));
  assert.match(r1.hinweis ?? "", /Versatz gelöst/);
  assert.ok(!r1.modell.masse.some((x) => x.art === "versatz"));
  nahe(radius(r1.modell, r1.bogen!), 1, 1e-9, "R 1 am früheren Ziel");
  // innen (Abstand 2): R 1 am Versatz → Quelle R 3
  const vi = versatzAnlegen(skizze(o.id).modell, 5, 2, "innen");
  assert.ok(!("fehler" in vi));
  const innenPunkt = vi.modell.elemente.find((e) => e.n === vi.ziele[0])!.p[1];
  const ri = eckeRunden(vi.modell, innenPunkt, 1);
  assert.ok(!("fehler" in ri), JSON.stringify(ri));
  assert.match(ri.hinweis ?? "", /dort R 3, am Versatz R 1/);
  const xi = ri.modell.masse.find((x) => x.art === "versatz")!;
  nahe(radius(ri.modell, ri.bogen!), 1, 1e-9, "innen R 1");
  nahe(radius(ri.modell, xi.quellen![xi.ziele!.indexOf(ri.bogen!)]), 3, 1e-9, "Quelle R 3");
  // Fase am Ziel: Versatz gelöst, Fase am früheren Ziel
  const fz = eckeFasen(v.modell, zielPunkt, 2);
  assert.ok(!("fehler" in fz) && /Versatz gelöst/.test(fz.hinweis ?? "") && !fz.modell.masse.some((x) => x.art === "versatz"), JSON.stringify("fehler" in fz ? fz : fz.hinweis));
  const r2 = eckeRunden(v.modell, 3, 1);
  assert.ok(!("fehler" in r2) && r2.modell.masse.some((x) => x.art === "versatz") && r2.entfernt === 0, "Versatz bleibt (Ecke an der Quelle)");
  const f = eckeFasen(skizze(o.id).modell, 3, 5);
  assert.ok(!("fehler" in f));
  const regeln = [...f.modell.bedingungen.filter((b) => b.refs.includes(3) && b.art === "punktAufKurve"), ...f.modell.masse.filter((x) => x.refs.includes(3))].map((x) => x.n);
  assert.equal(regeln.length, 4);
  const ohne = regelnLoeschen(regelnLoeschen(f.modell, regeln.slice(0, 2)), regeln.slice(2));
  assert.equal(ohne.punkte.some((p) => p.n === 3), false, "virtuelle Ecke weg");
});

await test("Ecken-Lauf mit einer Ecke am Versatz-Ziel – die nächste Ecke bekommt R 5 (nicht den Radius der Quelle), in beiden Reihenfolgen; die Linien bleiben", async () => {
  // Rechteck 40 × 20 mit Versatz außen 2, daneben ein zweites (100, 0)–(140, 20); ein Lauf R 5 über die Ziel-Ecke (−2, −2)
  // und die Ecke (100, 0). Soll: Ziel-Bogen R 5 (Quelle R 3, eigenes Maß), Bogen an (100, 0) R 5 mit Mitte (105, 5) und
  // Tangentenpunkten (105, 0) / (100, 5) – nicht „gleich“ zur Quelle (R 3, die Linien rückten um 0,75 mm)
  const radiusVon = (m: SkizzenObjekt["modell"], n: number) => {
    const e = m.elemente.find((x) => x.n === n)!;
    return G.abstand(punktLageVon(m, e.p[0]), punktLageVon(m, e.p[1]));
  };
  for (const reihenfolge of ["ziel zuerst", "ziel danach"] as const) {
    await neueSzene();
    const o = await rechteck4020();
    await bedienen("kurven.rechteck", {}, klick([100, 0, 0]), klick([140, 20, 0]));
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: [] } }, true);
    await bedienen("kurven.versatz", {}, an(o, 5, [20, 0, 0]), wahl("seite", "aussen"), tippen(2));
    const m0 = skizze(o.id).modell;
    const x0 = m0.masse.find((x) => x.art === "versatz")!;
    const lage = (e: number) => m0.elemente.find((x) => x.n === e)!.p.map((n) => punktLageVon(m0, n));
    const zielUnten = x0.ziele!.find((n) => lage(n).every((q) => Math.abs(q[1] + 2) < 1e-9))!;
    const zweitUnten = m0.elemente.find((e) => e.art === "linie" && lage(e.n).every((q) => Math.abs(q[1]) < 1e-9 && q[0] >= 99))!.n;
    const zielKlick = an(o, zielUnten, [-1.9, -2, 0]), zweitKlick = an(o, zweitUnten, [100.1, 0, 0]);
    const klicks = reihenfolge === "ziel zuerst" ? [zielKlick, zweitKlick] : [zweitKlick, zielKlick];
    await bedienen("kurven.ecke", { parameter: { art: "rundung" } }, tippen(5), ...klicks, { art: "fertig" });
    const m = skizze(o.id).modell;
    const x = m.masse.find((y) => y.art === "versatz");
    assert.ok(x, `${reihenfolge}: der Versatz bleibt (Meldung: ${meldung.value?.text ?? "–"})`);
    const boegen = m.elemente.filter((e) => e.art === "bogen");
    const zweit = boegen.find((e) => punktLageVon(m, e.p[0])[0] > 99)!;
    assert.ok(zweit, `${reihenfolge}: Bogen an (100, 0)`);
    nahe(radiusVon(m, zweit.n), 5, 1e-6, `${reihenfolge}: R 5 an (100, 0)`);
    const [mi, a, b] = zweit.p.map((n) => punktLageVon(m, n));
    nahe(G.abstand(mi, [105, 5]), 0, 1e-6, `${reihenfolge}: Mitte (105, 5)`);
    nahe(Math.min(G.abstand(a, [105, 0]) + G.abstand(b, [100, 5]), G.abstand(a, [100, 5]) + G.abstand(b, [105, 0])), 0, 1e-6, `${reihenfolge}: Tangentenpunkte`);
    const zielB = x!.ziele!.find((n) => m.elemente.find((e) => e.n === n)?.art === "bogen")!;
    nahe(radiusVon(m, zielB), 5, 1e-6, `${reihenfolge}: Ziel R 5`);
    nahe(radiusVon(m, x!.quellen![x!.ziele!.indexOf(zielB)]), 3, 1e-6, `${reihenfolge}: Quelle R 3`);
    assert.ok(!m.bedingungen.some((y) => y.art === "gleich" && y.refs.includes(x!.quellen![x!.ziele!.indexOf(zielB)])), `${reihenfolge}: die Quelle ist an nichts „gleich“`);
  }
});

await test("zwei Versätze derselben Quelle (außen und innen 2) – eine Ecke am Außen-Ziel löst nur den Außen-Versatz, der innere bleibt; der Hinweis sagt warum", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const aussen = versatzAnlegen(skizze(o.id).modell, 5, 2, "aussen");
  assert.ok(!("fehler" in aussen));
  const beide = versatzAnlegen(aussen.modell, 5, 2, "innen");
  assert.ok(!("fehler" in beide));
  const m = beide.modell;
  const ecke = m.elemente.find((e) => e.n === aussen.ziele[0])!.p[1];
  // R 3 außen hieße Quelle R 1, innen dann R −1: der Innen-Versatz könnte nicht folgen (früher still gelöst, Hinweis
  // „der Versatz bleibt“)
  const r = eckeRunden(m, ecke, 3);
  assert.ok(!("fehler" in r), JSON.stringify(r));
  assert.match(r.hinweis ?? "", /Versatz gelöst \(ein weiterer Versatz derselben Quelle/);
  const versaetze = r.modell.masse.filter((x) => x.art === "versatz");
  assert.deepEqual(versaetze.map((x) => x.n), [beide.n], "nur der innere bleibt");
  assert.equal(r.modell.elemente.filter((e) => e.art === "bogen").length, 1, "die Quelle bleibt eckig");
  nahe(G.abstand(punktLageVon(r.modell, r.modell.elemente.find((e) => e.n === r.bogen)!.p[0]), punktLageVon(r.modell, r.modell.elemente.find((e) => e.n === r.bogen)!.p[1])), 3, 1e-9, "R 3 am früheren Außen-Ziel");
  // R 5 außen (Quelle R 3, innen R 1) geht weiter über die Quelle, beide Versätze bleiben
  const r5 = eckeRunden(m, ecke, 5);
  assert.ok(!("fehler" in r5) && /der Versatz bleibt/.test(r5.hinweis ?? ""), JSON.stringify("fehler" in r5 ? r5 : r5.hinweis));
  assert.equal(r5.modell.masse.filter((x) => x.art === "versatz").length, 2);
});

await test("überbestimmendes Maß mit anderem Wert → getrieben; Platzierung am eigenen Endpunkt bleibt Länge; Winkel > 180° treibend", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await vollBestimmt(o);
  const g = massAnlegen(skizze(o.id).modell, "laenge", [7], 50, [20, 25]);
  assert.ok(g.ok && g.getrieben, "getrieben");
  nahe(g.modell.masse.at(-1)!.wert, 40, 1e-9, "misst 40");
  await bedienen("messen.mass", {}, an(o, 7, [20, 20, 0]), an(o, 7, [39.5, 20, 0]), { art: "fertig" }, { art: "fertig" });
  const x = skizze(o.id).modell.masse.at(-1)!;
  assert.deepEqual([x.art, x.refs, x.getrieben], ["laenge", [7], true]);
  // getriebener Winkel 270° → treibend als 90° in Gegenrichtung
  const m0 = skizze(o.id).modell;
  const w = massAnlegen(m0, "winkel", [6, 5], undefined, [30, 10]);
  assert.ok(w.ok);
  const wm = w.modell.masse.find((y) => y.n === w.n)!;
  const um = getriebenUmschalten({ ...w.modell, masse: w.modell.masse.map((y) => (y.n === w.n ? { ...y, getrieben: true as const, wert: 270 } : y)) }, w.n);
  if (um.ok) {
    const y = um.modell.masse.find((z) => z.n === w.n)!;
    assert.ok(y.wert > 0 && y.wert < 180, `${y.wert}`);
  } else assert.match(um.fehler, /überbestimmen/);
  void wm;
});

// ══ Weitere Regressionen: Ziehen, Skalieren, Versatz, Fase, Spiegeln ═══════════════════════════════════════════════════════════════════════════════════════
await test("Ziehen am Umfang verschiebt um den Mausweg (Kreis springt nicht um seinen Radius)", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(10));
  const o = neueste("skizze");
  const kreis = o.modell.elemente[0];
  await bedienen("skizze.ziehen", { parameter: { skizze: o.id, element: kreis.n, start: [10, 0, 0] } }, klick([12, 0, 0]));
  const m = skizze(o.id).modell;
  const mp = punktLageVon(m, kreis.p[0]);
  nahe(mp[0], 2, 1e-6, "Mitte x");
  nahe(mp[1], 0, 1e-6, "Mitte y");
  nahe(m.elemente[0].r!, 10, 1e-6, "Radius");
});

await test("freie Skizze skalieren nimmt die Maße mit – erneutes Lösen hält die Größe", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await bedienen("messen.mass", {}, an(o, 5, [20, 0, 0]), klick([20, -6, 0]), tippen(40), { art: "fertig" });
  const { matrixAnwenden } = await import("../src/werkzeuge/transform.ts");
  const sz = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [o.id], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]);
  const n = sz.objekte.get(o.id) as SkizzenObjekt;
  const mass = n.modell.masse.find((x) => x.art === "laenge")!;
  assert.equal(mass.wert, 80);
  assert.deepEqual(mass.lage, [40, -12]);
  const { loesenUebernehmen } = await import("../src/skizze/modell.ts");
  const g = loesenUebernehmen(n.modell)!;
  const unten = g.elemente.find((e) => e.n === 5)!;
  nahe(G.abstand(punktLageVon(g, unten.p[0]), punktLageVon(g, unten.p[1])), 80, 1e-9, "Länge nach dem Lösen");
});

await test("Versatz mit der Maus – Kreis r 10, Klick außen (12,0) → r 12, innen (8,0) → r 8", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([0, 0, 0]), tippen(10));
  const o = neueste("skizze");
  const kreis = o.modell.elemente[0].n;
  await bedienen("kurven.versatz", {}, an(o, kreis, [10, 0, 0]), klick([12, 0, 0]));
  assert.equal(skizze(o.id).modell.elemente.at(-1)!.r, 12);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [] } }, true);
  await bedienen("kurven.versatz", {}, an(o, kreis, [10, 0, 0]), klick([8, 0, 0]));
  assert.equal(skizze(o.id).modell.elemente.at(-1)!.r, 8);
});

await test("Linienzug ab einem Bogenende der Skizze (deckungsgleich) bekommt „tangential“", async () => {
  await neueSzene();
  await bedienen("kurven.bogen", {}, wahl("art", "mitte"), klick([0, 0, 0]), klick([10, 0, 0]), tippen(90));
  const o = neueste("skizze");
  const bogen = o.modell.elemente.find((e) => e.art === "bogen")!;
  const ende = o.modell.punkte.find((p) => p.n === bogen.p[2])!;
  assert.deepEqual([ende.u, ende.v], [0, 10]);
  await bedienen("kurven.polylinie", {}, klick([0, 10, 0], { objekt: o.id, tag: bogen.p[2] }), klick([-10, 10, 0]), { art: "fertig" });
  const m = skizze(o.id).modell;
  const linie = m.elemente.at(-1)!;
  assert.equal(linie.art, "linie");
  assert.ok(m.bedingungen.some((b) => b.art === "deckungsgleich" && b.refs.includes(linie.p[0])), "deckungsgleich am Start");
  assert.ok(m.bedingungen.some((b) => b.art === "tangential" && b.refs.includes(bogen.n) && b.refs.includes(linie.n)), JSON.stringify(m.bedingungen));
});

await test("Fase an gerade weiterlaufenden Linien → keine Ecke", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([10, 0, 0]), klick([20, 0, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const mitte = o.modell.punkte.find((p) => p.u === 10 && p.v === 0)!.n;
  const f = eckeFasen(o.modell, mitte, 2);
  assert.ok("fehler" in f && /keine Ecke/.test(f.fehler), JSON.stringify("fehler" in f ? f.fehler : "angelegt"));
});

await test("Entf mit nur einem gewählten Punkt löscht nicht die ganze Skizze", async () => {
  await neueSzene();
  const o = await rechteck4020();
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [{ objekt: o.id, art: "element", tag: 1 }] } }, true);
  await assert.rejects(bedienen("bearbeiten.loeschen"), /Punkt|Element/);
  abbrechen();
  await ruhe();
  assert.ok(zustand.value.szene.objekte.has(o.id), "Skizze noch da");
  assert.equal(skizze(o.id).modell.elemente.length, 4);
});

await test("freie Skizze spiegeln (x → −x) legt die Elemente gespiegelt ab", async () => {
  await neueSzene();
  await bedienen("kurven.kreis", {}, klick([30, 5, 0]), tippen(2));
  const o = neueste("skizze");
  const { matrixAnwenden } = await import("../src/werkzeuge/transform.ts");
  const sz = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [o.id], [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const h = weltHuelle(sz.objekte.get(o.id) as SkizzenObjekt)!;
  nahe((h.min[0] + h.max[0]) / 2, -30, 1e-6, "Mitte x");
  nahe((h.min[1] + h.max[1]) / 2, 5, 1e-6, "Mitte y");
  // Viertelbogen (10,0) → (0,10) um (0,0): gespiegelt (−10,0) … (0,10), nicht der lange Dreiviertelbogen
  await neueSzene();
  await bedienen("kurven.bogen", {}, wahl("art", "mitte"), klick([0, 0, 0]), klick([10, 0, 0]), tippen(90));
  const b = neueste("skizze");
  const sb = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [b.id], [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const hb = weltHuelle(sb.objekte.get(b.id) as SkizzenObjekt)!;
  assert.deepEqual([hb.min.map((x) => Math.round(x * 1e6) / 1e6 + 0), hb.max.map((x) => Math.round(x * 1e6) / 1e6 + 0)], [[-10, 0, 0], [0, 10, 0]]);
  // Rechteck mit Versatz 2 außen: gespiegelt und neu gelöst bleibt der Versatz außen (44 × 24)
  await neueSzene();
  const r = await rechteck4020();
  const v = versatzAnlegen(skizze(r.id).modell, 5, 2, "aussen");
  assert.ok(!("fehler" in v));
  uebernehmen("Versatz", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(r.id), modell: v.modell }) });
  const sr = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [r.id], [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const gr = sr.objekte.get(r.id) as SkizzenObjekt;
  const { loesenUebernehmen } = await import("../src/skizze/modell.ts");
  const hr = weltHuelle({ ...gr, modell: loesenUebernehmen(gr.modell)! })!;
  assert.deepEqual([hr.min.map((x) => Math.round(x * 1e6) / 1e6 + 0), hr.max.map((x) => Math.round(x * 1e6) / 1e6 + 0)], [[-42, -2, 0], [2, 22, 0]]);
});

await test("Grenzen: zu große Skizze → Meldung statt Löser (Status, Lösen, Ziehen); zu langsamer Aufruf sperrt gleich große", async () => {
  const { loeserGrenzenSetzen, loesenMitBefund } = await import("../src/skizze/modell.ts");
  await neueSzene();
  const o = await rechteck4020(); // 4 Linien + 4 automatische Bedingungen = 8
  try {
    loeserGrenzenSetzen({ groesse: 7 });
    const m = { ...skizze(o.id).modell }; // neues Objekt: nicht aus dem Status-Zwischenspeicher
    assert.equal(statusText(skizzenStatus(m)), "Skizze zu groß für den Löser (8 Elemente und Bedingungen, höchstens 7)");
    assert.equal(statusTextAlltag(skizzenStatus(m)), "Die Skizze ist zu groß zum Berechnen");
    const l = loesenMitBefund(m)!;
    assert.ok(!l.ok && /zu groß für den Löser/.test(l.fehler ?? ""), JSON.stringify(l.fehler));
    const zug = await starten("skizze.ziehen", { parameter: { skizze: o.id, element: 5, start: [20, 0, 0] } });
    assert.ok(zug.status !== "fertig" && /zu groß für den Löser/.test(zug.meldung ?? ""), JSON.stringify(zug));
    // Zeitgrenze: jeder Aufruf gilt als zu langsam → danach ist diese Größe gesperrt, eine kleinere nicht
    loeserGrenzenSetzen({ zeitMs: -1, abGroesse: 0 });
    assert.equal(skizzenStatus({ ...m }).grenze, undefined, "erster Aufruf läuft");
    assert.match(statusText(skizzenStatus({ ...m })), /^Skizze zu groß für den Löser \(8 Elemente und Bedingungen brauchten \d+ ms\)$/);
    const kleiner = { ...m, bedingungen: m.bedingungen.slice(1) };
    assert.equal(skizzenStatus(kleiner).grenze, undefined, "kleinere Skizze rechnet weiter");
  } finally {
    loeserGrenzenSetzen();
  }
  assert.equal(skizzenStatus({ ...skizze(o.id).modell }).freiheitsgrade, 4, "nach dem Zurücksetzen wieder normal");
});

await test("Ungleichmäßig skalieren: Rechteck x × 2 exakt (Maße neu), z × 3 lässt die Bett-Skizze gleich; Kreis, rechtwinklig schräg und Scherung → abgelehnt", async () => {
  const { matrixAnwenden } = await import("../src/werkzeuge/transform.ts");
  const { loesenUebernehmen } = await import("../src/skizze/modell.ts");
  const kx = { kern: k(), signal: new AbortController().signal };
  await neueSzene();
  const o = await rechteck4020();
  await vollBestimmt(o);
  const x2 = await matrixAnwenden(kx, zustand.value.szene, [o.id], [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const n = x2.objekte.get(o.id) as SkizzenObjekt;
  assert.deepEqual(n.ebene, o.ebene);
  assert.deepEqual(n.modell.punkte.map((p) => [p.u, p.v]), [[0, 0], [80, 0], [80, 20], [0, 20]]);
  assert.deepEqual(n.modell.masse.map((x) => x.wert), [80, 20], "Längen neu gemessen");
  assert.deepEqual(loesenUebernehmen(n.modell)!.punkte.map((p) => [p.u, p.v]), [[0, 0], [80, 0], [80, 20], [0, 20]], "Lösen hält die Form");
  // z × 3 (Maßstab in der Ebene 1, ∛3 wäre falsch)
  const z3 = await matrixAnwenden(kx, zustand.value.szene, [o.id], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1]);
  assert.equal((z3.objekte.get(o.id) as SkizzenObjekt).modell, skizze(o.id).modell, "Modell unverändert");
  // Kreis → abgelehnt
  await bedienen("kurven.kreis", {}, klick([60, 10, 0]), tippen(5));
  await assert.rejects(matrixAnwenden(kx, zustand.value.szene, [o.id], [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), /Ungleichmäßig skalieren geht hier nicht: Kreise und Bögen würden zu Ellipsen/);
  // Scherung u += v: „senkrecht“ gälte nicht mehr
  await neueSzene();
  const r = await rechteck4020();
  await assert.rejects(matrixAnwenden(kx, zustand.value.szene, [r.id], [1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), /„senkrecht“ gälte danach nicht mehr \(2 Bedingungen\)/);
  // schräges Rechteck (45°, rechtwinklig) × (2, 1) → abgelehnt; ohne Bedingungen geht es (Parallelogramm)
  const b = new Bau(leeresModell());
  const p = [b.punkt([0, 0]), b.punkt([10, 10]), b.punkt([0, 20]), b.punkt([-10, 10])];
  const l = [0, 1, 2, 3].map((j) => b.linie(p[j], p[(j + 1) % 4]));
  b.bedingung("rechtwinklig", [l[0], l[1]]);
  const schief: SkizzenObjekt = { ...r, modell: b.modell };
  const sz = mitObjekt(zustand.value.szene, schief);
  await assert.rejects(matrixAnwenden(kx, sz, [r.id], [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), /„rechtwinklig“ gälte danach nicht mehr/);
  const ohne = await matrixAnwenden(kx, mitObjekt(sz, { ...schief, modell: { ...b.modell, bedingungen: [] } }), [r.id], [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual((ohne.objekte.get(r.id) as SkizzenObjekt).modell.punkte.map((q) => [q.u, q.v]), [[0, 0], [20, 10], [0, 20], [-20, 10]]);
  // gespiegelt und ungleichmäßig (x × −2): Lage exakt, Ebene gespiegelt wie beim reinen Spiegeln
  const sp = await matrixAnwenden(kx, mitObjekt(sz, { ...schief, modell: { ...b.modell, bedingungen: [] } }), [r.id], [-2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const spo = sp.objekte.get(r.id) as SkizzenObjekt;
  assert.deepEqual(weltPolylinien(spo).map((x) => [...x.punkte.slice(0, 3)].map((v) => v + 0)), [[0, 0, 0], [-20, 10, 0], [0, 20, 0], [20, 10, 0]]);
});

await test("skizze.uebernehmen: schiefes Viereck → 4 blasse Vorschläge (2× waagrecht, 2× senkrecht), unwirksam; ✓ macht es zum Rechteck, × verwirft", async () => {
  const viereck = async () => {
    await neueSzene();
    const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [40, 0.5, 0], [40.3, 20, 0], [0, 20.2, 0]], geschlossen: true } })).kurve;
    const frei: SzObjekt = { id: "frei1", name: "Polylinie 1", art: "kurve", handle: h, platzierung: EINS, sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } };
    uebernehmen("Kurve", { szene: mitObjekt(zustand.value.szene, frei), auswahl: { objekte: ["frei1"], teile: [] } });
    await ruhe();
    await bedienen("skizze.uebernehmen");
    return neueste("skizze");
  };
  let o = await viereck();
  assert.match(meldung.value?.text ?? "", /^4 Vorschläge \(blass\): ✓ übernimmt, × verwirft$/);
  const vs = o.modell.bedingungen.filter((b) => b.vorschlag);
  assert.deepEqual(vs.map((b) => b.art).sort(), ["senkrecht", "senkrecht", "waagrecht", "waagrecht"]);
  assert.ok(vs.every((b) => b.auto), "blass = automatisch");
  assert.deepEqual(o.modell.punkte.map((p) => [p.u, p.v]), [[0, 0], [40, 0.5], [40.3, 20], [0, 20.2]], "Geometrie unverändert");
  assert.equal(fg(o.id), 8, "Vorschläge wirken noch nicht");
  assert.deepEqual(skizzenModellFehler(o.modell), []);
  await bedienen("skizze.vorschlag", { parameter: { skizze: o.id } });
  const m = skizze(o.id).modell;
  assert.equal(m.bedingungen.filter((b) => b.vorschlag).length, 0);
  assert.equal(fg(o.id), 4, "übernommen: 4 Freiheitsgrade wie ein gezeichnetes Rechteck");
  for (const e of m.elemente) {
    const [a, b] = e.p.map((n) => punktLageVon(m, n));
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9 || Math.abs(a[1] - b[1]) < 1e-9, `Linie ${e.n} achsparallel`);
  }
  // einzeln: einen verwerfen, einen übernehmen
  o = await viereck();
  const [erst, zweit] = o.modell.bedingungen.filter((b) => b.vorschlag);
  await bedienen("skizze.vorschlag", { parameter: { skizze: o.id, n: erst.n, verwerfen: true } });
  assert.equal(skizze(o.id).modell.bedingungen.some((b) => b.n === erst.n), false, "verworfen");
  await bedienen("skizze.vorschlag", { parameter: { skizze: o.id, n: zweit.n } });
  const m2 = skizze(o.id).modell;
  assert.equal(m2.bedingungen.filter((b) => b.vorschlag).length, 2);
  assert.equal(fg(o.id), 7);
  const l = m2.elemente.find((e) => e.n === zweit.refs[0])!;
  const [a, b] = l.p.map((n) => punktLageVon(m2, n));
  nahe(zweit.art === "waagrecht" ? b[1] - a[1] : b[0] - a[0], 0, 1e-9, "übernommener Vorschlag wirkt");
});

// ── Ecken an Bögen, Fase mit zwei Schenkeln, Versatz × Ecke ───────────────────────────────────────────────────
// Fläche einer geschlossenen Kontur aus Linien und Bögen (gegen den Uhrzeigersinn), ∮ (x dy − y dx)/2 – unabhängig
// von skizze/ecken.ts
type Stueck = { linie: [G.P2, G.P2] } | { bogen: G.P2; r: number; von: number; bis: number };
const konturFlaeche = (teile: Stueck[]) =>
  teile.reduce((f, t) => {
    if ("linie" in t) return f + (t.linie[0][0] * t.linie[1][1] - t.linie[0][1] * t.linie[1][0]) / 2;
    const { bogen: c, r, von, bis } = t;
    return f + (r * r * (bis - von) + c[0] * r * (Math.sin(bis) - Math.sin(von)) - c[1] * r * (Math.cos(bis) - Math.cos(von))) / 2;
  }, 0);
// D-Form: Linie (−10,0)–(10,0) und Halbkreis m (0,0) r 10 von (10,0) über (0,10) nach (−10,0); Ecke (10,0)
function dForm(): { m: SkizzenObjekt["modell"]; ecke: number; linie: number; bogen: number } {
  const b = new Bau(leeresModell());
  const p1 = b.punkt([-10, 0]), p2 = b.punkt([10, 0]), mm = b.punkt([0, 0]);
  const linie = b.linie(p1, p2), bogen = b.bogen(mm, p2, p1);
  return { m: b.modell, ecke: p2, linie, bogen };
}
// Linse: Bögen r 10 um (6,0) (links) und (−6,0) (rechts), Ecken (0, ±8)
function linse(): { m: SkizzenObjekt["modell"]; oben: number } {
  const b = new Bau(leeresModell());
  const oben = b.punkt([0, 8]), unten = b.punkt([0, -8]);
  b.bogen(b.punkt([6, 0]), oben, unten);
  b.bogen(b.punkt([-6, 0]), unten, oben);
  return { m: b.modell, oben };
}
async function alsSkizze(m: SkizzenObjekt["modell"]): Promise<SkizzenObjekt> {
  await neueSzene();
  const o = { ...neueSzeneSkizze(), modell: m };
  uebernehmen("Skizze", { szene: mitObjekt(zustand.value.szene, o), auswahl: { objekte: [o.id], teile: [] } });
  await ruhe();
  return skizze(o.id);
}
function neueSzeneSkizze(): SkizzenObjekt {
  return { id: "sk1", name: "Skizze 1", art: "skizze", platzierung: EINS, sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, modell: leeresModell() } as SkizzenObjekt;
}
const eckErgebnis = (e: ReturnType<typeof eckeRunden>) => {
  if ("fehler" in e) throw new Error(e.fehler);
  return e;
};

await test("Rundung Linie × Bogen: D-Form, Ecke (10,0) R 2 → Mitte (√60, 2), Tangentenpunkte exakt, Fläche analytisch, Freiheitsgrade gleich", async () => {
  const d = dForm();
  const o = await alsSkizze(d.m);
  const vor = fg(o.id);
  const e = eckErgebnis(eckeRunden(o.modell, d.ecke, 2));
  const f = formVon(e.modell, e.modell.elemente.find((x) => x.n === e.bogen)!) as G.Bogen;
  const w = Math.sqrt(60);
  nahe(f.m[0], w, 1e-9, "Mitte x");
  nahe(f.m[1], 2, 1e-9, "Mitte y");
  nahe(f.r, 2, 1e-9, "Radius");
  const t2: G.P2 = [(10 * w) / 8, 2.5];
  const [a, b] = [f.a, f.b];
  nahe(G.abstand(a, [w, 0]), 0, 1e-9, "Tangentenpunkt Linie");
  nahe(G.abstand(b, t2), 0, 1e-9, "Tangentenpunkt Bogen");
  assert.equal(e.modell.bedingungen.filter((x) => x.art === "tangential").length, 2);
  assert.ok(e.modell.masse.some((x) => x.art === "radius" && x.wert === 2));
  assert.equal(e.modell.punkte.find((p) => p.n === d.ecke)?.hilfs, true, "virtuelle Ecke");
  assert.deepEqual(skizzenModellFehler(e.modell), []);
  uebernehmen("Ecke", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, modell: e.modell }) });
  assert.equal(fg(o.id), vor, "Freiheitsgrade unverändert");
  await ruhe();
  const soll = konturFlaeche([
    { linie: [[-10, 0], [w, 0]] },
    { bogen: [w, 2], r: 2, von: -Math.PI / 2, bis: Math.atan2(0.5, w / 4) },
    { bogen: [0, 0], r: 10, von: Math.atan2(2.5, (10 * w) / 8), bis: Math.PI },
  ]);
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  nahe(await flaecheVon(rs[0]), soll, 1e-6, "Region");
  // Ziehen hält die Rundung tangential (Löser) – der Halbkreis-Mittelpunkt wandert, der Rundungsradius bleibt
  const { loesenUebernehmen } = await import("../src/skizze/modell.ts");
  const g = loesenUebernehmen(e.modell)!;
  assert.equal(g, e.modell, "exakt: Lösen bewegt nichts");
  // zu groß → passt nicht (max …)
  const zu = eckeRunden(o.modell, d.ecke, 20);
  assert.ok("fehler" in zu && /^passt nicht \(max \d+(,\d+)? mm\)$/.test(zu.fehler), JSON.stringify(zu));
});

await test("Rundung Bogen × Bogen: Linse r 10 um (±6,0), Ecke (0,8) R 1 → Mitte (0, √45), Fläche analytisch", async () => {
  const l = linse();
  const o = await alsSkizze(l.m);
  const e = eckErgebnis(eckeRunden(o.modell, l.oben, 1));
  const f = formVon(e.modell, e.modell.elemente.find((x) => x.n === e.bogen)!) as G.Bogen;
  nahe(f.m[0], 0, 1e-9, "Mitte x");
  nahe(f.m[1], Math.sqrt(45), 1e-9, "Mitte y");
  const ty = (10 / 9) * Math.sqrt(45);
  nahe(G.abstand(f.a, [2 / 3, ty]), 0, 1e-9, "Tangentenpunkt rechts");
  nahe(G.abstand(f.b, [-2 / 3, ty]), 0, 1e-9, "Tangentenpunkt links");
  uebernehmen("Ecke", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, modell: e.modell }) });
  await ruhe();
  const soll = konturFlaeche([
    { bogen: [-6, 0], r: 10, von: Math.atan2(-8, 6), bis: Math.atan2(ty, 6 + 2 / 3) },
    { bogen: [0, Math.sqrt(45)], r: 1, von: Math.atan2(ty - Math.sqrt(45), 2 / 3), bis: Math.atan2(ty - Math.sqrt(45), -2 / 3) },
    { bogen: [6, 0], r: 10, von: Math.atan2(ty, -6 - 2 / 3), bis: Math.atan2(-8, -6) + 2 * Math.PI },
  ]);
  const rs = await regionenAktuell();
  nahe(await flaecheVon(rs[0]), soll, 1e-6, "Region");
  const g = (await import("../src/skizze/modell.ts")).loesenMitBefund(e.modell)!;
  assert.ok(g.ok, g.fehler);
});

await test("Fase mit zwei Schenkeln: Rechteck-Ecke (40,20) 5 × 3 (angeklickt oben) → (35,20)/(40,17), 792,5 mm², hochgezogen 10 → 7 925; Fase an der D-Form (Bogen)", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await bedienen("kurven.ecke", { parameter: { art: "fase" } }, tippen(5, 3), an(o, 7, [39.9, 20, 0]), { art: "fertig" });
  const m = skizze(o.id).modell;
  const fase = m.elemente.at(-1)!;
  assert.equal(fase.art, "linie");
  const pts = fase.p.map((n) => punktLageVon(m, n));
  assert.deepEqual(pts.map((q) => q.map((x) => Math.round(x * 1e9) / 1e9)).sort(), [[35, 20], [40, 17]]);
  assert.deepEqual(m.masse.filter((x) => x.art === "abstand").map((x) => x.wert).sort(), [3, 5]);
  assert.equal(fg(o.id), 4);
  await ruhe();
  const rs = await regionenAktuell();
  nahe(await flaecheVon(rs[0]), 792.5, 1e-6, "Region");
  const kp = await hochziehen(rs[0], 10);
  nahe((await infoVon(kp.handle)).volumen, 7925, 1e-5, "Volumen");
  // Modell-Funktion: ohne angeklicktes Element gilt der erste Schenkel fürs erste Element (Linie 6 rechts)
  const f2 = eckErgebnis(eckeFasen((await rechteckModell()), 3, 5, 3));
  const l2 = f2.modell.elemente.find((e) => e.n === f2.bogen)!;
  assert.deepEqual(l2.p.map((n) => punktLageVon(f2.modell, n)).sort(), [[37, 20], [40, 15]]);
  // an einem Bogen: D-Form, Ecke (10,0), 2 × 2 → (8,0) und auf dem Halbkreis im Sehnenabstand 2
  const d = dForm();
  const fd = eckErgebnis(eckeFasen(d.m, d.ecke, 2));
  const ld = fd.modell.elemente.find((e) => e.n === fd.bogen)!;
  const [q1, q2] = ld.p.map((n) => punktLageVon(fd.modell, n));
  const phi = 2 * Math.asin(0.1);
  nahe(G.abstand(q1, [8, 0]), 0, 1e-9, "Linie");
  nahe(G.abstand(q2, [10 * Math.cos(phi), 10 * Math.sin(phi)]), 0, 1e-9, "Bogen");
  assert.ok((await import("../src/skizze/modell.ts")).loesenMitBefund(fd.modell)!.ok);
});
async function rechteckModell() {
  await neueSzene();
  return (await rechteck4020()).modell;
}

await test("Versatz × Ecke: Versatz außen 2, dann Quell-Ecken R 5, R 5 (gleich) und Fase 4 → Versatz bleibt, Ziele folgen (Bogen r 7 um (35,15)); Maß 2 → 3 → r 8; innen zu klein gerundet → Versatz löst sich", async () => {
  await neueSzene();
  const o = await rechteck4020();
  await vollBestimmt(o);
  const v0 = versatzAnlegen(skizze(o.id).modell, 5, 2, "aussen");
  assert.ok(!("fehler" in v0));
  // dazu ein Versatz des Versatzes (außen 2): er folgt jeder Ecke an der Quelle mit
  const v = versatzAnlegen(v0.modell, v0.ziele[0], 2, "aussen");
  assert.ok(!("fehler" in v));
  const r1 = eckErgebnis(eckeRunden(v.modell, 3, 5));
  const vm = () => r1.modell.masse.find((x) => x.art === "versatz")!;
  assert.equal(vm().quellen!.length, 5);
  assert.equal(vm().ziele!.length, 5);
  const zielBogen = (m: SkizzenObjekt["modell"], i = 0) => m.elemente.filter((e) => e.art === "bogen" && m.masse.filter((x) => x.art === "versatz")[i].ziele!.includes(e.n)).map((e) => formVon(m, e) as G.Bogen);
  for (const [i, r] of [[0, 7], [1, 9]]) {
    const zb = zielBogen(r1.modell, i);
    assert.equal(zb.length, 1);
    nahe(zb[0].m[0], 35, 1e-9, `Ziel-Mitte x (Versatz ${i + 1})`);
    nahe(zb[0].m[1], 15, 1e-9, `Ziel-Mitte y (Versatz ${i + 1})`);
    nahe(zb[0].r, r, 1e-9, `Ziel-Radius (Versatz ${i + 1})`);
  }
  assert.deepEqual(skizzenModellFehler(r1.modell), []);
  // zweite Rundung (gleich zur ersten) und eine Fase an derselben Quelle
  const r2 = eckErgebnis(eckeRunden(r1.modell, 1, 5, r1.bogen));
  const r3 = eckErgebnis(eckeFasen(r2.modell, 2, 4));
  const x3 = r3.modell.masse.find((x) => x.art === "versatz")!;
  for (const x of r3.modell.masse.filter((y) => y.art === "versatz")) {
    assert.equal(x.quellen!.length, 7);
    assert.equal(x.ziele!.length, 7);
  }
  assert.equal(zielBogen(r3.modell, 1).length, 2);
  assert.equal(skizzenStatus(r3.modell).freiheitsgrade, 0, "voll bestimmt");
  // parametrisch: Versatz 2 → 3
  uebernehmen("Ecken", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(o.id), modell: r3.modell }) });
  await bedienen("skizze.massAendern", { parameter: { skizze: o.id, n: x3.n, wert: 3 } });
  assert.deepEqual(zielBogen(skizze(o.id).modell).map((b) => Math.round(b.r * 1e9) / 1e9), [8, 8]);
  assert.deepEqual(zielBogen(skizze(o.id).modell, 1).map((b) => Math.round(b.r * 1e9) / 1e9), [10, 10], "Versatz des Versatzes folgt");
  // innen 2, Quell-Ecke R 1 → Ziel-Bogen r −1: der Versatz löst sich (entfernt 1)
  await neueSzene();
  const o2 = await rechteck4020();
  const vi = versatzAnlegen(skizze(o2.id).modell, 5, 2, "innen");
  assert.ok(!("fehler" in vi));
  const ri = eckeRunden(vi.modell, 3, 1);
  assert.ok(!("fehler" in ri) && !ri.modell.masse.some((x) => x.art === "versatz") && ri.entfernt === 1, JSON.stringify("fehler" in ri ? ri : ri.entfernt));
});

await test("Versatz einer D-Form (Ring aus zwei Elementen) folgt Rundungen an beiden Ecken; Skalieren übergeht unbestätigte Vorschläge", async () => {
  const d = dForm();
  const v = versatzAnlegen(d.m, d.linie, 1, "aussen");
  assert.ok(!("fehler" in v), JSON.stringify(v));
  const r1 = eckErgebnis(eckeRunden(v.modell, d.ecke, 2));
  const links = d.m.punkte.find((p) => p.u === -10)!.n;
  const r2 = eckErgebnis(eckeRunden(r1.modell, links, 2, r1.bogen));
  const x = r2.modell.masse.find((y) => y.art === "versatz");
  assert.ok(x, "Versatz bleibt");
  assert.equal(x.quellen!.length, 4);
  assert.equal(x.ziele!.length, 4);
  const w = Math.sqrt(60);
  const zb = r2.modell.elemente.filter((e) => e.art === "bogen" && x.ziele!.includes(e.n)).map((e) => formVon(r2.modell, e) as G.Bogen);
  const mitte = zb.map((b) => [Math.round(b.m[0] * 1e6) / 1e6, Math.round(b.m[1] * 1e6) / 1e6, Math.round(b.r * 1e6) / 1e6]).sort((a, b) => a[0] - b[0]);
  const rw = Math.round(w * 1e6) / 1e6;
  assert.deepEqual(mitte, [[-rw, 2, 3], [0, 0, 11], [rw, 2, 3]], "Ziel-Bögen: Rundungen r 3 konzentrisch, Halbkreis r 11");
  assert.deepEqual(skizzenModellFehler(r2.modell), []);
  // Skalieren x × 2 eines Vierecks mit unbestätigtem „waagrecht“-Vorschlag an einer schiefen Linie: kein Einwand
  const { skizzeAbbilden } = await import("../src/skizze/abbilden.ts");
  const b = new Bau(leeresModell());
  const p = [b.punkt([0, 0]), b.punkt([40, 0.5]), b.punkt([40, 20])];
  const l = b.linie(p[0], p[1]);
  b.linie(p[1], p[2]);
  b.modell.bedingungen.push({ n: b.nummer(), art: "waagrecht", refs: [l], auto: true, vorschlag: true });
  const r = skizzeAbbilden({ ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, b.modell, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.ok(!("fehler" in r), JSON.stringify(r));
});

await test("Schutz: Bedingung/Maß mit unpassenden Bezügen wird nicht angelegt (wie das Schema beim Laden)", async () => {
  const d = dForm();
  const w = bedingungAnlegen(d.m, "waagrecht", [d.bogen]);
  assert.ok(!w.ok && w.fehler === "waagrecht: Bezüge passen nicht (Linie)", JSON.stringify(w));
  const r = massAnlegen(d.m, "radius", [d.linie], 5, [0, 0]);
  assert.ok(!r.ok && /^Radius: Bezüge passen nicht/.test(r.fehler), JSON.stringify(r));
  const p = bedingungAnlegen(d.m, "parallel", [d.linie, d.linie]);
  assert.ok(!p.ok && /Bezug doppelt/.test(p.fehler));
});

// Zeitbudgets (robust gegen Last: scripts/zeitbudget.ts) an einer Skizze mit 50 Elementen: 10 Rechtecke
// 8×6 mit Ecke fest, Breite und Höhe (voll bestimmt) und 10 Kreise r 2 mit Radius-Maß, Mitte frei
function skizze50(): SkizzenObjekt["modell"] {
  const b = new Bau(leeresModell());
  for (let i = 0; i < 10; i++) {
    const x = i * 12;
    const p = [b.punkt([x, 0]), b.punkt([x + 8, 0]), b.punkt([x + 8, 6]), b.punkt([x, 6])];
    const l = [0, 1, 2, 3].map((j) => b.linie(p[j], p[(j + 1) % 4]));
    b.bedingung("waagrecht", [l[0]], true);
    b.bedingung("senkrecht", [l[1]], true);
    b.bedingung("waagrecht", [l[2]], true);
    b.bedingung("senkrecht", [l[3]], true);
    b.bedingung("fest", [p[0]]);
    b.modell.masse.push({ n: b.nummer(), art: "laenge", refs: [l[0]], wert: 8, lage: [x + 4, -2] }, { n: b.nummer(), art: "laenge", refs: [l[1]], wert: 6, lage: [x + 10, 3] });
    const kr = b.kreis(b.punkt([x + 4, 12]), 2);
    b.modell.masse.push({ n: b.nummer(), art: "radius", refs: [kr], wert: 2, lage: [x + 6, 12] });
  }
  return b.modell;
}
await test("Zeitbudget: Skizze ziehen je Bild (Löser + Anzeige, 50 Elemente) ≤ 8 ms", async () => {
  const { zeitBudget } = await import("./zeitbudget.ts");
  const { ziehen } = await import("../src/skizze/modell.ts");
  const m = skizze50();
  assert.equal(m.elemente.length, 50);
  const ebene = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  const kreis = m.elemente.find((e) => e.art === "kreis")!;
  let i = 0;
  zeitBudget("Skizze ziehen (50 Elemente)", 8, () => {
    const z = ziehen(m, kreis.n, [4 + (i++ % 7) * 0.3, 12.5]);
    assert.ok(z, "Zug gelöst");
    weltPolylinien({ ebene, modell: z });
  });
});
await test("Zeitbudget: Kern-Kurven einer Skizze neu bauen (50 Elemente) ≤ 150 ms (WASM ≤ 300)", async () => {
  const { zeitBudgetAsync } = await import("./zeitbudget.ts");
  const { skizzenKurven } = await import("../src/skizze/kurven.ts");
  const m = skizze50();
  const ebene = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  await zeitBudgetAsync(`Kern-Kurven bauen (50 Elemente, ${kernArt})`, kernArt === "wasm" ? 300 : 150, async () => {
    const h = await skizzenKurven(k(), { ebene, modell: { ...m } }); // neues Modell-Objekt: kein Zwischenspeicher
    assert.equal(h.size, 50);
    await k().anfrage("freigeben", { handles: [...h.values()] });
  }, { laeufe: 9, aufwaermen: 1 });
});


// ── Ecken: Versatz-Ketten, Zeitbudget, Vorschläge, Skalieren ──────────────────────────────────────────────────────────────────────────────────────────────────
await test("umgekehrt aufgezählte Versatz-Kette (200 × Versatz vom Versatz) löst in einem Durchgang, Lage wie geordnet", async () => {
  const { zeitBudget } = await import("./zeitbudget.ts");
  const { loesenMitBefund } = await import("../src/skizze/modell.ts");
  const N = 200;
  const b = new Bau(leeresModell());
  const L: number[] = [];
  for (let i = 0; i <= N; i++) L.push(b.linie(b.punkt([0, i * 2]), b.punkt([10, i * 2])));
  const vs = L.slice(0, -1).map((q, i) => ({ n: b.nummer(), art: "versatz" as const, refs: [q, L[i + 1]], wert: 2.5, lage: [0, 0] as [number, number], quellen: [q], ziele: [L[i + 1]], seite: 1 as const }));
  const geordnet: SkizzenObjekt["modell"] = { ...b.modell, masse: vs };
  const umgekehrt: SkizzenObjekt["modell"] = { ...b.modell, masse: [...vs].reverse() };
  assert.deepEqual(skizzenModellFehler(umgekehrt), []);
  let r: ReturnType<typeof loesenMitBefund> = null;
  zeitBudget("Versatz-Kette 200 umgekehrt lösen", 500, () => (r = loesenMitBefund({ ...umgekehrt })), { laeufe: 5, aufwaermen: 1, versuche: 2 });
  if (!r) r = loesenMitBefund({ ...umgekehrt }); // Messung übersprungen (Load)
  const soll = loesenMitBefund(geordnet)!;
  assert.ok(r!.ok && soll.ok, r!.fehler);
  assert.deepEqual(r!.modell.punkte, soll.modell.punkte);
  nahe(r!.modell.punkte.at(-1)!.v, N * 2.5, 1e-6, "letzte Linie bei 200 × 2,5");
});

await test("Zeitsperre bleibt nicht im Status-Zwischenspeicher hängen (dasselbe Modell rechnet nach Ablauf wieder)", async () => {
  const { loeserGrenzenSetzen } = await import("../src/skizze/modell.ts");
  await neueSzene();
  const o = await rechteck4020();
  const m2 = { ...skizze(o.id).modell };
  try {
    loeserGrenzenSetzen({ zeitMs: -1, abGroesse: 0 });
    assert.equal(skizzenStatus({ ...m2 }).grenze, undefined, "erster Aufruf läuft und sperrt");
    assert.match(skizzenStatus(m2).grenze ?? "", /zu groß für den Löser/);
  } finally {
    loeserGrenzenSetzen(); // wie der Ablauf der 30 s: Sperre weg
  }
  assert.equal(skizzenStatus(m2).grenze, undefined, "dasselbe Modell-Objekt nach Ablauf der Sperre");
  assert.equal(skizzenStatus(m2).freiheitsgrade, 4);
});

await test("Vorschläge nur bis 1 000 Punkte (erkennen ist paarweise, 2 000 brauchten ~1 s im Hauptfaden)", async () => {
  const { vorschlaegeErkennen, VORSCHLAG_GRENZE } = await import("../src/skizze/modell.ts");
  const { vorschlaegeAnlegen } = await import("../src/skizze/vorschlaege.ts");
  assert.equal(VORSCHLAG_GRENZE, 1000);
  const b = new Bau(leeresModell());
  for (let i = 0; i < 600; i++) b.linie(b.punkt([i * 3, 0.01 * (i % 3)]), b.punkt([i * 3 + 2, 0.02 * (i % 5)]));
  assert.equal(b.modell.punkte.length, 1200);
  assert.equal(vorschlaegeErkennen(b.modell), null);
  const v = vorschlaegeAnlegen(b.modell, new Set(b.modell.elemente.map((e) => e.n)));
  assert.equal(v.anzahl, 0);
  assert.equal(v.grund, "zu viele Elemente für Vorschläge");
});

await test("ungleichmäßig skalieren prüft große Skizzen linear (4 000 Linien, 8 000 Bedingungen < 300 ms)", async () => {
  const { zeitBudget } = await import("./zeitbudget.ts");
  const { skizzeAbbilden } = await import("../src/skizze/abbilden.ts");
  const b = new Bau(leeresModell());
  const ls: number[] = [];
  for (let i = 0; i < 4000; i++) ls.push(b.linie(b.punkt([0, i]), b.punkt([5, i])));
  b.modell.bedingungen = ls.flatMap((l, i) => [{ n: b.nummer(), art: "waagrecht" as const, refs: [l] }, ...(i ? [{ n: b.nummer(), art: "parallel" as const, refs: [ls[0], l] }] : [])]);
  b.modell.masse = ls.map((l) => ({ n: b.nummer(), art: "laenge" as const, refs: [l], wert: 5, lage: [2.5, 0] as [number, number] }));
  const ebene = { ursprung: [0, 0, 0] as Vec3, normale: [0, 0, 1] as Vec3, xRichtung: [1, 0, 0] as Vec3 };
  let r: ReturnType<typeof skizzeAbbilden> | null = null;
  zeitBudget("4 000 Linien x × 2", 300, () => (r = skizzeAbbilden(ebene, b.modell, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])), { laeufe: 5, aufwaermen: 1, versuche: 2 });
  r ??= skizzeAbbilden(ebene, b.modell, [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); // Messung übersprungen (Load)
  const rr = r as ReturnType<typeof skizzeAbbilden> | null;
  assert.ok(rr && !("fehler" in rr), JSON.stringify(rr && "fehler" in rr ? rr.fehler : null));
  assert.ok(rr.modell.masse.every((x) => x.wert === 10), "Längen neu gemessen");
});

await test("Rundung an einem nach außen gewölbten Bogen (R + r) und Fase am b-Ende eines Bogens", async () => {
  // Linie (−10,0)–(0,0), Bogen um (10,0) R 10 von oben nach (0,0) (b-Ende): die Ecke liegt außen am Bogenkreis
  const b = new Bau(leeresModell());
  const p0 = b.punkt([0, 0]);
  b.linie(b.punkt([-10, 0]), p0);
  b.bogen(b.punkt([10, 0]), b.punkt([10 - 10 * Math.cos(1), 10 * Math.sin(1)]), p0);
  const o = await alsSkizze(b.modell);
  const e = eckErgebnis(eckeRunden(o.modell, p0, 2));
  const f = formVon(e.modell, e.modell.elemente.find((x) => x.n === e.bogen)!) as G.Bogen;
  const mx = 10 - Math.sqrt(140); // Mitte auf y = 2 im Abstand R + r = 12 von (10,0)
  nahe(f.m[0], mx, 1e-9, "Mitte x");
  nahe(f.m[1], 2, 1e-9, "Mitte y");
  nahe(G.abstand(f.a, [mx, 0]), 0, 1e-9, "Tangentenpunkt Linie");
  nahe(G.abstand(f.b, [10 + (10 * (mx - 10)) / 12, 10 * 2 / 12]), 0, 1e-9, "Tangentenpunkt Bogen");
  nahe(G.sweep(f), Math.PI / 2 - Math.asin(2 / 12), 1e-9, "Rundungsbogen 90° − asin(r/(R+r)) (der der Ecke zugewandte)");
  const g = (await import("../src/skizze/modell.ts")).loesenMitBefund(e.modell)!;
  assert.ok(g.ok, g.fehler);
  assert.ok(g.modell.punkte.every((p, i) => Math.hypot(p.u - e.modell.punkte[i].u, p.v - e.modell.punkte[i].v) <= 1e-9), "Lösen bewegt nichts");
  const fz = eckeFasen(o.modell, p0, 3);
  assert.ok(!("fehler" in fz), JSON.stringify(fz));
  const [q1, q2] = fz.modell.punkte.slice(-2);
  nahe(Math.hypot(q1.u, q1.v), 3, 1e-9, "Fase auf der Linie");
  nahe(Math.hypot(q2.u, q2.v), 3, 1e-9, "Fase am Bogen: Sehne 3");
  nahe(Math.hypot(q2.u - 10, q2.v), 10, 1e-9, "Fasenpunkt auf dem Bogen");
  assert.ok(q2.v > 0, "auf dem Bogen, nicht auf seiner Verlängerung");
});

await test("Zeitbudget misst p95 – seltene Spitzen fallen auf, der Median übersähe sie", async () => {
  const { zeitBudget, LAST_GRENZE } = await import("./zeitbudget.ts");
  const { loadavg } = await import("node:os");
  if (loadavg()[0] > LAST_GRENZE) return console.log("  übersprungen (Load)");
  let i = 0;
  const spitze = () => {
    if (i++ % 5 === 4) for (const t = performance.now(); performance.now() - t < 40; );
  };
  // Budget 1 ms: die Spitzen von 40 ms liegen auch mit Lastfaktor und FORMWERK_ZEITFAKTOR (CI: zusammen ×6,6) darüber
  assert.throws(() => zeitBudget("Spitzen p95", 1, spitze, { laeufe: 20, aufwaermen: 0, versuche: 1 }), /p95/);
  i = 0;
  zeitBudget("Spitzen Median", 1, spitze, { laeufe: 20, aufwaermen: 0, versuche: 1, kennzahl: "median" });
});

await test("messen.abstand in der Skizze: Linie → Länge 40, zwei Linien → Winkel 90°; a legt das Skizzenmaß an (treibend, ein Schritt)", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const masse0 = skizze(o.id).modell.masse.length;
  const f = await bedienen("messen.abstand", {}, an(o, 5, [20, 0, 0]), an(o, 6, [40, 10, 0]), { art: "fertig" });
  assert.match(f[1].hinweis, /^Länge 40 mm – a: als Maß behalten · zweites Teil: beide messen/);
  assert.match(f[2].hinweis, /^Winkel 90° – a: als Maß behalten/);
  assert.equal(skizze(o.id).modell.masse.length, masse0, "Enter legt nichts an");
  const fg0 = fg(o.id);
  await bedienen("messen.abstand", {}, an(o, 5, [20, 0, 0]), { art: "wahl", wert: "behalten" });
  const m = skizze(o.id).modell.masse;
  assert.equal(m.length, masse0 + 1);
  assert.equal(m.at(-1)!.art, "laenge");
  assert.equal(m.at(-1)!.wert, 40);
  assert.ok(!m.at(-1)!.getrieben, "treibend");
  assert.equal(fg(o.id), fg0 - 1, "ein Freiheitsgrad weniger");
});

await test("messen.abstand zweier Skizzenpunkte misst den echten Abstand (nicht waagrecht), a legt ein schräges Maß an", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([20, 8, 0]), { art: "fertig" });
  const o = neueste("skizze") as SkizzenObjekt;
  const n = (u: number, v: number) => o.modell.punkte.find((p) => Math.abs(p.u - u) < 1e-6 && Math.abs(p.v - v) < 1e-6)!.n;
  const [p0, p1] = [n(0, 0), n(20, 8)];
  uebernehmen("Auswahl leer", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } }, true); // sonst misst m die gewählte Linie
  const f = await bedienen("messen.abstand", {}, an(o, p0, [0, 0, 0]), an(o, p1, [20, 8, 0]), { art: "wahl", wert: "behalten" });
  assert.match(f[2].hinweis, /^Abstand 21,541 mm – a: als Maß behalten/);
  const m = skizze(o.id).modell.masse.at(-1)!;
  assert.equal(m.art, "abstand");
  nahe(m.wert, Math.hypot(20, 8));
});

await test("messen.abstand in der offenen Skizze – erst eine Körperecke, dann ein Skizzenpunkt → Abstand Punkt–Punkt (wie bis 1.0, nicht „nicht mischen“)", async () => {
  await neueSzene();
  await bedienen("koerper.quader", {}, klick([50, 0, 0]), tippen(20, 20), tippen(10)); // Welt [50, 70] × [0, 20] × [0, 10]
  const q = neueste("koerper");
  uebernehmen("Auswahl leer", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } }, true);
  const o = await rechteck4020(); // die Skizze ist offen
  assert.equal(skizzeAktiv.value, o.id);
  uebernehmen("Auswahl leer", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } }, true);
  const p2 = o.modell.punkte.find((p) => Math.abs(p.u - 40) < 1e-9 && Math.abs(p.v) < 1e-9)!.n;
  const f = await bedienen("messen.abstand", {}, klick([50, 0, 10], { fang: "Ecke", objekt: q.id, quelle: { objekt: q.id, art: "punkt" } }), an(o, p2, [40, 0, 0]), { art: "fertig" });
  assert.match(f[2].hinweis, new RegExp(`^Abstand ${Math.hypot(10, 10).toLocaleString("de-DE", { maximumFractionDigits: 3 })} mm\\s+·\\s+Δx`), f[2].hinweis);
  assert.equal(f[2].abgelehnt, undefined);
});

// ══ Skizze-Bedienung (0.9.x) ════════════════════════════════════════════════════════════════════════════════════
// Ein Befehl, der scheitern soll: die Fragen der Reihe nach beantworten, bis er endet; zurück kommt seine Meldung
async function scheitert(id: string, o: { parameter?: unknown } = {}, ...liste: Antwort[]): Promise<string> {
  meldung.value = null;
  const lauf = starten(id, o);
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value ?? (!aktiv.value && "aus"), `Anforderung in ${id}`);
    if (f === "aus") break;
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  assert.equal(r.status, "fehler", `${id} sollte scheitern: ${r.status}`);
  return r.meldung ?? "";
}

await test("Sperre: gesperrte Skizze im Skizzenmodus – jede Änderung gemeldet, Modell gleich; Messen und Auswählen gehen", async () => {
  await neueSzene();
  const o0 = await rechteck4020();
  await vollBestimmt(o0);
  const o = skizze(o0.id);
  uebernehmen("Sperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, gesperrt: true }) });
  skizzeBetreten(o.id);
  const stand = zustand.value.szene;
  const mass = o.modell.masse[0];
  const sperre = /„Skizze 1“ ist gesperrt/;
  const faelle: [string, { parameter?: unknown }, ...Antwort[]][] = [
    ["kurven.trimmen", {}],
    ["skizze.bedingung", { parameter: { art: "waagrecht" } }],
    ["messen.mass", {}],
    ["kurven.ecke", {}],
    ["kurven.versatz", {}],
    ["skizze.massAendern", { parameter: { skizze: o.id, n: mass.n, wert: 55 } }],
    ["skizze.getrieben", { parameter: { skizze: o.id, n: mass.n } }],
    ["skizze.regelLoeschen", { parameter: { skizze: o.id, n: o.modell.bedingungen[0].n } }],
    ["skizze.ziehen", { parameter: { skizze: o.id, element: 5, start: [20, 0, 0] } }],
    ["kurven.rechteck", {}, klick([50, 50, 0])], // in der Ebene der offenen, gesperrten Skizze: keine stille zweite
    ["kurven.polylinie", {}, klick([20, 0, 0], { objekt: o.id, tag: 5 })], // Klick auf ihr Element
  ];
  for (const [id, par, ...liste] of faelle) {
    const text = await scheitert(id, par, ...liste);
    assert.match(text, sperre, `${id}: ${text}`);
    assert.equal(zustand.value.szene, stand, `${id} ändert nichts`);
  }
  assert.match(await scheitert("messen.mass", {}), /Abstand messen/, "Maß nennt den Weg zum Messen");
  // Entf mit gewähltem Element
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [o.id], teile: [{ objekt: o.id, art: "element", tag: 5 }] } }, true);
  assert.match(await scheitert("bearbeiten.loeschen"), sperre);
  assert.equal(zustand.value.szene, stand, "Entf ändert nichts");
  assert.equal(zustand.value.auswahl.teile.length, 1, "Auswählen geht");
  assert.equal(skizzeAktiv.value, o.id, "Modus bleibt offen");
  assert.equal(statusText(skizzenStatus(skizze(o.id).modell)), "voll bestimmt · 0 Freiheitsgrade", "Lesen geht");
  // Messen (m) geht: zwei Punkte → Abstand (wartet messen.abstand nach dem Ergebnis auf „fertig“; ohne
  // Auswahl, sonst misst es die gewählte Linie)
  uebernehmen("Auswahl leer", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } }, true);
  const gemessen = await bedienen("messen.abstand", {}, klick([0, 0, 0]), klick([40, 0, 0]), { art: "fertig" });
  assert.match(gemessen[2].hinweis, /^Abstand 40 mm/, gemessen[2].hinweis);
  assert.equal(zustand.value.szene.objekte.get(o.id), stand.objekte.get(o.id), "Messen lässt die Skizze");
  // Entsperrt geht es wieder
  mitEntsperren(() => uebernehmen("Entsperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(o.id), gesperrt: false }) })); // 1.0: entsperren nur ausdrücklich
  await bedienen("skizze.massAendern", { parameter: { skizze: o.id, n: mass.n, wert: 55 } });
  nahe(skizze(o.id).modell.masse[0].wert, 55, 1e-9, "nach dem Entsperren");
});

// Trimmen per Ziehen: Rechteck (0,0)–(40,20), drei senkrechte Linien x = 10/20/30 von y −5 bis 25
async function rechteckMitStaeben(): Promise<{ o: SkizzenObjekt; staebe: number[] }> {
  const o0 = await rechteck4020();
  for (const x of [10, 20, 30]) await bedienen("kurven.polylinie", {}, klick([x, -5, 0]), klick([x, 25, 0]), { art: "fertig" });
  const o = skizze(o0.id);
  return { o, staebe: o.modell.elemente.slice(-3).map((e) => e.n) };
}
const strich = (o: SkizzenObjekt, ...pts: (Vec3 | [Vec3, number])[]): Antwort => ({
  art: "strich",
  punkte: pts.map((x) => (typeof x[0] === "number" ? { p: x as Vec3 } : { p: (x as [Vec3, number])[0], objekt: o.id, tag: (x as [Vec3, number])[1] })),
});
const endenVon = (o: SkizzenObjekt, n: number) => {
  const f = formVon(o.modell, o.modell.elemente.find((e) => e.n === n)!) as G.Linie;
  return [f.a, f.b].map((p) => [p[0] + 0, p[1] + 0]);
};

await test("Trimmen per Ziehen: Strich über drei Stäbe → alle oberen Enden weg, ein Schritt „Trimmen (3 Stücke)“, exakt bei y = 20", async () => {
  await neueSzene();
  const { o, staebe } = await rechteckMitStaeben();
  const vorher = zustand.value.szene;
  skizzeBetreten(o.id);
  const a = strich(o, [5, 22, 0], [18, 23, 0], [35, 22, 0]);
  await bedienen("kurven.trimmen", {}, a, { art: "fertig" });
  const n = skizze(o.id);
  for (const [i, x] of [10, 20, 30].entries()) assert.deepEqual(endenVon(n, staebe[i]), [[x, -5], [x, 20]], `Stab ${x}`);
  assert.equal(n.modell.elemente.length, o.modell.elemente.length, "keine Linie ganz weg");
  assert.equal(n.modell.bedingungen.filter((b) => b.art === "punktAufKurve").length, o.modell.bedingungen.filter((b) => b.art === "punktAufKurve").length + 3);
  // Rezepte: dieselbe Wirkung als drei Klicks
  assert.equal(a.art === "strich" && a.klicks?.length, 3, "Klicks für Rezepte");
  assert.equal(schrittName.value.zurueck, "Trimmen (3 Stücke)");
  rueckgaengig();
  assert.equal(zustand.value.szene, vorher, "ein Schritt");
});

await test("Trimmen per Ziehen: zweimal dieselbe Linie (geteilt) und ein Druck ohne Bewegung; Strich ins Leere → abgelehnt", async () => {
  await neueSzene();
  const { o } = await rechteckMitStaeben();
  // Querlinie y = 10 von x 0 bis 40 (zerfällt an den Stäben in vier Stücke)
  await bedienen("kurven.polylinie", {}, klick([0, 10, 0], { objekt: o.id, tag: 8 }), klick([40, 10, 0], { objekt: o.id, tag: 6 }), { art: "fertig" });
  const quer = skizze(o.id).modell.elemente.at(-1)!.n;
  skizzeBetreten(o.id);
  // Zickzack kreuzt die Querlinie bei x = 5 und x = 15 → die Stücke 0–10 und 10–20 fallen weg
  await bedienen("kurven.trimmen", {}, strich(o, [5, 12, 0], [5, 8, 0], [15, 8, 0], [15, 12, 0]), { art: "fertig" });
  let n = skizze(o.id);
  const rest = n.modell.elemente.filter((e) => e.art === "linie" && endenVon(n, e.n).every((p) => p[1] === 10)).map((e) => endenVon(n, e.n));
  assert.deepEqual(rest.sort(), [[[20, 10], [40, 10]]].sort(), `Querlinie: ${JSON.stringify(rest)}`);
  assert.ok(n.modell.elemente.some((e) => e.n === quer), "das Element behält seine Nummer");
  // Druck ohne Bewegung auf einem Stab (nur der Punkt unter dem Zeiger): wie ein Klick
  const stab = n.modell.elemente.find((e) => e.art === "linie" && endenVon(n, e.n)[0][0] === 30)!.n;
  await bedienen("kurven.trimmen", {}, strich(o, [[30, 23, 0], stab]), { art: "fertig" });
  n = skizze(o.id);
  assert.deepEqual(endenVon(n, stab), [[30, -5], [30, 20]]);
  // ins Leere: abgelehnt, Modell gleich
  const stand = zustand.value.szene;
  const fragen = await bedienen("kurven.trimmen", {}, strich(o, [50, 50, 0], [60, 55, 0]), { art: "fertig" });
  assert.equal(fragen[1].abgelehnt?.grund, "Der Strich trifft kein Element dieser Skizze");
  assert.equal(zustand.value.szene, stand);
});

await test("Strg+Z im Trimmen: eigener Schritt (auch ein Strich) zurück, Befehl läuft; fremder Schritt obenauf → normales Rückgängig mit Hinweis", async () => {
  await neueSzene();
  const { o } = await rechteckMitStaeben();
  skizzeBetreten(o.id);
  const vorher = zustand.value.szene;
  const lauf = starten("kurven.trimmen");
  const f1 = await warteAuf(() => anforderung.value, "Frage 1");
  assert.equal(f1.rueckgaengig, undefined, "ohne eigenen Schritt kein Befehls-Undo");
  antworten(strich(o, [5, 22, 0], [35, 22, 0]));
  const f2 = await warteAuf(() => anforderung.value !== f1 && anforderung.value, "Frage 2");
  assert.equal(f2.rueckgaengig, "zurueck");
  antworten({ art: "wahl", wert: "zurueck" });
  const f3 = await warteAuf(() => anforderung.value !== f2 && anforderung.value, "Frage 3");
  assert.equal(zustand.value.szene, vorher, "Strich zurückgenommen");
  assert.equal(aktiv.value?.id, "kurven.trimmen", "Befehl läuft weiter");
  antworten(klick([10, 23, 0], { objekt: o.id, tag: o.modell.elemente.at(-3)!.n }));
  const f4 = await warteAuf(() => anforderung.value !== f3 && anforderung.value, "Frage 4");
  const getrimmt = zustand.value.szene;
  // ein fremder Schritt dazwischen (Fern/Live): Strg+Z nimmt ihn zurück wie sonst und beendet das Trimmen
  uebernehmen("Fremd", { ...zustand.value, auswahl: { objekte: [], teile: [] } });
  antworten({ art: "wahl", wert: "zurueck" });
  const r = await lauf;
  assert.equal(r.status === "abgebrochen" || r.status === "fertig", true, `beendet: ${r.status}`);
  assert.equal(aktiv.value, null);
  assert.equal(zustand.value.szene, getrimmt, "der Trimm-Schritt bleibt");
  assert.match(meldung.value?.text ?? "", /„Fremd“ war kein Trimm-Schritt/);
  void f4;
});

await test("Hilfslinien-Schnitt: jede Linie wird zur Bedingung – vom vorigen Punkt senkrecht, vom Merkpunkt waagrechtPunkte; zwei Merkpunkte → beide", async () => {
  await neueSzene();
  const o0 = await rechteck4020();
  await bedienen("kurven.rechteck", {}, klick([60, 30, 0]), klick([70, 40, 0]));
  const o = skizze(o0.id);
  const nr = (m: SkizzenObjekt["modell"], u: number, v: number) => m.punkte.find((p) => p.u === u && p.v === v)!.n;
  // (50,−10) → (50,20): v-Hilfslinie vom vorigen Punkt (zuerst gemeldet) × u-Hilfslinie von der Ecke (40,20)
  const schnitt1 = klick([50, 20, 0], { fang: "Hilfslinie", quelle: { art: "hilfslinie", richtung: [0, 1, 0], von: [50, -10, 0], zweiteLinie: { von: [40, 20, 0], richtung: [1, 0, 0] } } });
  await bedienen("kurven.polylinie", {}, klick([50, -10, 0]), schnitt1, { art: "fertig" });
  let m = skizze(o.id).modell;
  const l1 = m.elemente.at(-1)!;
  const an1 = m.bedingungen.filter((b) => b.refs.includes(l1.n) || b.refs.includes(l1.p[1])).map((b) => [b.art, b.refs]);
  assert.deepEqual(an1, [["waagrechtPunkte", [nr(m, 40, 20), l1.p[1]]], ["senkrecht", [l1.n]]], JSON.stringify(an1));
  // (45,45) → (40,30): v-Linie von (40,0) × u-Linie von (60,30) – zwei Merkpunkte, zwei Bedingungen
  const schnitt2 = klick([40, 30, 0], { fang: "Hilfslinie", quelle: { art: "hilfslinie", richtung: [0, 1, 0], von: [40, 0, 0], zweiteLinie: { von: [60, 30, 0], richtung: [1, 0, 0] } } });
  await bedienen("kurven.polylinie", {}, klick([45, 45, 0]), schnitt2, { art: "fertig" });
  m = skizze(o.id).modell;
  const l2 = m.elemente.at(-1)!;
  const an2 = m.bedingungen.filter((b) => b.refs.includes(l2.p[1])).map((b) => [b.art, b.refs]);
  assert.deepEqual(an2, [["senkrechtPunkte", [nr(m, 40, 0), l2.p[1]]], ["waagrechtPunkte", [nr(m, 60, 30), l2.p[1]]]], JSON.stringify(an2));
  // Hilfslinie × Kante (eines Körpers, nicht der Skizze): die u-Linie von der Ecke (0,20) gibt waagrechtPunkte
  const schnitt3 = klick([65, 20, 0], { fang: "Hilfslinie", quelle: { objekt: o.id, art: "kante", richtung: [1, 0, 0], von: [0, 20, 0] } });
  const kante = klick([65, 50, 0]);
  await bedienen("kurven.polylinie", {}, kante, schnitt3, { art: "fertig" });
  m = skizze(o.id).modell;
  const l3 = m.elemente.at(-1)!;
  assert.ok(m.bedingungen.some((b) => b.art === "waagrechtPunkte" && b.refs[0] === nr(m, 0, 20) && b.refs[1] === l3.p[1]), "waagrechtPunkte aus Hilfslinie × Kante");
});

await test("Maßbild: Länge mit Hilfslinien und Pfeilen nach außen, Abstand waagrecht, Radius/Durchmesser am Umfang, Winkelbogen im Feld der Zahl", async () => {
  const { massBild } = await import("../src/skizze/massbild.ts");
  await neueSzene();
  const o = await rechteck4020();
  const r = (v: readonly number[]) => v.map((x) => Math.round(x * 1e9) / 1e9 + 0);
  const bild = (art: string, refs: number[], lage: [number, number], extra = {}) => massBild(skizze(o.id).modell, { n: 99, art: art as "laenge", refs, wert: 1, lage, ...extra })!;
  // Länge der unteren Linie (5), Zahl bei (20, −6): Maßlinie y = −6, Hilfslinien von den Ecken, Pfeile nach außen
  const l = bild("laenge", [5], [20, -6]);
  assert.deepEqual(l.linien.map((x) => x.map(r)), [[[0, -6], [40, -6]], [[0, 0], [0, -6]], [[40, 0], [40, -6]]]);
  assert.deepEqual(l.pfeile.map((f) => [r(f.spitze), r(f.richtung)]), [[[0, -6], [-1, 0]], [[40, -6], [1, 0]]]);
  // Zahl rechts neben der Strecke: die Maßlinie reicht bis zu ihr
  assert.deepEqual(r(bild("laenge", [5], [50, -6]).linien.at(-1)!.flat()), [40, -6, 50, -6]);
  // waagrechter Abstand der Ecken (0,0) und (40,20), Zahl oben: Maßlinie y = 26 von x 0 bis 40
  const ecke = (u: number, v: number) => skizze(o.id).modell.punkte.find((p) => p.u === u && p.v === v)!.n;
  const ax = bild("abstandX", [ecke(0, 0), ecke(40, 20)], [20, 26]);
  assert.deepEqual(ax.linien[0].map(r), [[0, 26], [40, 26]]);
  // Punkt (0,20) – Linie unten: Lot auf y = 0
  assert.deepEqual(bild("abstand", [ecke(0, 20), 5], [-5, 10]).linien[0].map(r), [[-5, 20], [-5, 0]]);
  // Kreis m (60,0) r 10: Radius Richtung (80,0) → Pfeil bei (70,0) nach außen; Durchmesser → zwei Pfeile
  await bedienen("kurven.kreis", {}, klick([60, 0, 0]), tippen(10));
  const kreis = skizze(o.id).modell.elemente.at(-1)!.n;
  const rad = bild("radius", [kreis], [80, 0]);
  assert.deepEqual(rad.pfeile.map((f) => [r(f.spitze), r(f.richtung)]), [[[70, 0], [1, 0]]]);
  assert.deepEqual(rad.linien.map((x) => x.map(r)), [[[60, 0], [80, 0]]]);
  const dm = bild("durchmesser", [kreis], [60, 15]);
  assert.deepEqual(dm.pfeile.map((f) => r(f.spitze)), [[60, 10], [60, -10]]);
  // Winkel unten (5) / rechts (6) mit der Zahl innen bei (35,5): Bogen um (40,0) gegen den Uhrzeigersinn von (40,R)
  // bis (40−R,0), die Pfeile tangential nach außen
  const w = bild("winkel", [5, 6], [35, 5]);
  const R = Math.hypot(5, 5);
  assert.deepEqual(w.pfeile.map((f) => [r(f.spitze), r(f.richtung)]), [[r([40, R]), [1, 0]], [r([40 - R, 0]), [0, -1]]]);
  assert.ok(w.linien.every(([a, b]) => Math.abs(G.abstand([40, 0], a) - R) < 1e-9 && Math.abs(G.abstand([40, 0], b) - R) < 1e-9), "Bogen um den Schnittpunkt");
  // Bogen m (0,0) von (10,0) bis (0,10): Zahl unten (0,−20) außerhalb des Bogens → Pfeil am näheren Ende (10,0)
  const { o: ob, f: fb } = await bogenTest("mitte", klick([0, 0, 0]), klick([10, 0, 0]), tippen(90));
  const bogenN = ob.modell.elemente.find((e) => e.art === "bogen")!.n;
  const rb = massBild(skizze(ob.id).modell, { n: 99, art: "radius", refs: [bogenN], wert: 10, lage: [0, -20] })!;
  assert.deepEqual(rb.pfeile.map((f) => [r(f.spitze), r(f.richtung)]), [[r(fb.a), [1, 0]]]);
  // innerhalb (Zahl bei 45°): Pfeil dort am Umfang
  const ri = massBild(skizze(ob.id).modell, { n: 99, art: "radius", refs: [bogenN], wert: 10, lage: [20, 20] })!;
  assert.deepEqual(r(ri.pfeile[0].spitze), r([10 * Math.SQRT1_2, 10 * Math.SQRT1_2]));
  // Versatz bzw. ein Maß ohne Teile: kein Maßbild
  assert.equal(massBild(skizze(ob.id).modell, { n: 99, art: "laenge", refs: [777], wert: 1, lage: [0, 0] }), null);
});

await test("Abziehen aus einer Ebene mitten im Körper nach Push/Pull: die Region gilt als berührend (Auto-Boolean)", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), klick([60, 40, 0]));
  await ruhe();
  const platte = await hochziehen((await regionenAktuell())[0], 5);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [neueste("skizze").id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  const tag = async (z: number) => (await infoVon(skizzePlatte(platte.id).handle)).flaechen.find((x) => x.typ === "eben" && x.ebene && Math.abs(Math.abs(x.ebene.normale[2]) - 1) < 1e-9 && Math.abs(x.ebene.ursprung[2] - z) < 1e-9)!.tag;
  // Push/Pull der Oberseite +1 → Dicke 6
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: [{ objekt: skizzePlatte(platte.id).id, art: "flaeche", tag: await tag(5) }] } }, true);
  await bedienen("bearbeiten.versatz", {}, tippen(1));
  const p6 = skizzePlatte(platte.id);
  nahe((await infoVon(p6.handle)).volumen, 60 * 40 * 6, 1e-6, "Dicke 6");
  await bedienen("ebene.mittig", {}, klick([5, 5, 6], { objekt: p6.id, tag: await tag(6) }), klick([5, 5, 0], { objekt: p6.id, tag: await tag(0) }));
  const ebene = neueste("ebene");
  nahe(ebene.ebene.ursprung[2], 3, 1e-9, "mittig");
  await bedienen("kurven.rechteck", {}, klick([10, 10, 3], { objekt: ebene.id }), klick([20, 20, 3]));
  await ruhe();
  const r = (await regionenAktuell()).find((x) => Math.abs(x.ebene.ursprung[2] - 3) < 1e-6)!;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [r.id], teile: [] } }, true);
  await bedienen("koerper.hochziehen", {}, tippen(2)); // ohne Vorgabe: automatisch
  assert.equal(alle("koerper").length, 1, "kein zweiter Körper");
  nahe((await infoVon(skizzePlatte(platte.id).handle)).volumen, 60 * 40 * 6 - 100 * 2, 1e-6, "abgezogen");
});

await test("ein Strich entfernt genau die Stücke seiner Vorschau – auch wenn ein früheres Stück den Schnitt mitnimmt", async () => {
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([20, 0, 0]), { art: "fertig" });
  await bedienen("kurven.polylinie", {}, klick([10, -10, 0]), klick([10, 10, 0]), { art: "fertig" });
  const o = neueste("skizze");
  const [waag, senk] = o.modell.elemente.map((e) => e.n);
  skizzeBetreten(o.id);
  // über die obere und untere Hälfte der Senkrechten (links um die Waagrechte herum), dann über deren rechte Hälfte
  const a = strich(o, [12, 5, 0], [8, 5, 0], [-5, 5, 0], [-5, -5, 0], [8, -5, 0], [12, -5, 0], [15, -5, 0], [15, 5, 0]);
  const { ueberstricheneStuecke } = await import("../src/skizze/skizze.ts");
  const vorschau = ueberstricheneStuecke(o.modell, (a as Extract<Antwort, { art: "strich" }>).punkte.map((p) => ({ uv: [p.p[0], p.p[1]] as const })));
  assert.equal(vorschau.length, 3, "Vorschau: drei Stücke");
  await bedienen("kurven.trimmen", {}, a, { art: "fertig" });
  const n = skizze(o.id);
  assert.equal(n.modell.elemente.some((e) => e.n === senk), false, "die Senkrechte ganz weg");
  assert.deepEqual(endenVon(n, waag), [[0, 0], [10, 0]], "von der Waagrechten bleibt die linke Hälfte");
  // Rezepte: die Klicks des Strichs, als gewöhnliche Klicks nacheinander, ergeben dasselbe Modell
  const klicks = (a as Extract<Antwort, { art: "strich" }>).klicks!;
  let m = o.modell;
  for (const c of klicks) m = trimmenModell(m, c.tag!, [c.p[0], c.p[1]])!.modell;
  assert.deepEqual(m.elemente.map((e) => formVon(m, e)), n.modell.elemente.map((e) => formVon(n.modell, e)), "Klicks gleichwertig");
});

await test("gesperrt mitten im Befehl – Trimmen (Klick, Strich) und Zeichnen in die Skizze übernehmen nichts; Skizze weg → Trimmen endet still", async () => {
  await neueSzene();
  const { o, staebe } = await rechteckMitStaeben();
  skizzeBetreten(o.id);
  const sperren = (gesperrt: boolean) => mitEntsperren(() => uebernehmen(gesperrt ? "Sperren" : "Entsperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(o.id), gesperrt }) })); // 1.0: entsperren nur ausdrücklich
  const sperre = /„Skizze 1“ ist gesperrt/;
  // Die Frage steht, dann sperrt jemand (Szenenbaum, Fern) – die Antwort darf nichts mehr ändern
  for (const a of [klick([10, 23, 0], { objekt: o.id, tag: staebe[0] }), strich(o, [5, 22, 0], [35, 22, 0])]) {
    meldung.value = null;
    const lauf = starten("kurven.trimmen");
    await warteAuf(() => anforderung.value, "Trimm-Frage");
    sperren(true);
    const stand = zustand.value.szene;
    antworten(a);
    await warteAuf(() => !aktiv.value && "aus", `${a.art}: der Befehl endet mit der Sperre`, 5000);
    const r = await lauf;
    assert.equal(r.status, "fehler", `${a.art}: ${r.status}`);
    assert.match(r.meldung ?? "", sperre);
    assert.equal(zustand.value.szene, stand, `${a.art} ändert nichts`);
    sperren(false);
  }
  // Rechteck: erste Ecke auf einem Element der Skizze (Ziel = diese Skizze), dann gesperrt, dann die zweite Ecke
  const lauf = starten("kurven.rechteck");
  const f1 = await warteAuf(() => anforderung.value, "erste Ecke");
  antworten(klick([20, 0, 0], { objekt: o.id, tag: o.modell.elemente[0].n }));
  await warteAuf(() => anforderung.value !== f1 && anforderung.value, "zweite Ecke");
  sperren(true);
  const stand = zustand.value.szene;
  antworten(klick([30, 10, 0]));
  await warteAuf(() => !aktiv.value && "aus", "Rechteck endet", 5000);
  const r = await lauf;
  assert.equal(r.status, "fehler", `Rechteck: ${r.status}`);
  assert.match(r.meldung ?? "", sperre);
  assert.equal(zustand.value.szene, stand, "Rechteck ändert nichts");
  sperren(false);
  // Die Skizze verschwindet, während das Trimmen fragt: kein TypeError, der Befehl endet
  const lauf2 = starten("kurven.trimmen");
  await warteAuf(() => anforderung.value, "Trimm-Frage");
  uebernehmen("Weg", { ...zustand.value, szene: ohneObjekte(zustand.value.szene, [o.id]), auswahl: { objekte: [], teile: [] } });
  antworten(strich(o, [5, 22, 0], [35, 22, 0]));
  const r2 = await lauf2;
  assert.notEqual(r2.status, "fehler", `ohne Skizze: ${r2.status} ${r2.meldung ?? ""}`);
});

// ══ Zusammenspiel: Sperre × Messen/Behalten × Vorschläge ═════════════════════════════════════════════
await test("Zusammenspiel: gesperrte Skizze – messen.abstand misst ohne „a“, gesperrt nach der Messung lehnt „a“ ab; Vorschläge bleiben unbestätigt", async () => {
  await neueSzene();
  const o = await rechteck4020();
  const masse0 = skizze(o.id).modell.masse.length;
  const sperren = (gesperrt: boolean) => mitEntsperren(() => uebernehmen(gesperrt ? "Sperren" : "Entsperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(o.id), gesperrt }) })); // 1.0: entsperren nur ausdrücklich
  // schon gesperrt: messen geht, „als Maß behalten“ wird nicht angeboten
  sperren(true);
  const stand = zustand.value.szene;
  const f = await bedienen("messen.abstand", {}, an(o, 5, [20, 0, 0]), { art: "fertig" });
  assert.match(f[1].hinweis, /^Länge 40 mm – (?!a:)/, f[1].hinweis);
  assert.deepEqual(f[1].wahl ?? [], [], "keine Wahl „behalten“");
  assert.equal(zustand.value.szene, stand, "Messen ändert nichts");
  // erst nach der Messung gesperrt (Szenenbaum, Fern): „a“ lehnt ab, das Ergebnis bleibt stehen
  sperren(false);
  meldung.value = null;
  const lauf = starten("messen.abstand", {});
  const a1 = await warteAuf(() => anforderung.value, "erster Klick");
  antworten(an(o, 5, [20, 0, 0]));
  const a2 = await warteAuf(() => anforderung.value !== a1 && anforderung.value, "Ergebnis");
  assert.match(a2.hinweis, /a: als Maß behalten/);
  sperren(true);
  const gesperrt = zustand.value.szene;
  antworten({ art: "wahl", wert: "behalten" });
  const a3 = await warteAuf(() => anforderung.value?.abgelehnt && anforderung.value, "Ablehnung");
  assert.match(a3.abgelehnt!.grund, /„Skizze 1“ ist gesperrt/);
  antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
  assert.equal(zustand.value.szene, gesperrt, "kein Maß angelegt");
  assert.equal(skizze(o.id).modell.masse.length, masse0);
  // Vorschläge von skizze.uebernehmen an einer gesperrten Skizze: weder übernehmen noch verwerfen
  await neueSzene();
  const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [40, 0.5, 0], [40.3, 20, 0], [0, 20.2, 0]], geschlossen: true } })).kurve;
  const frei: SzObjekt = { id: "frei1", name: "Polylinie 1", art: "kurve", handle: h, platzierung: EINS, sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } };
  uebernehmen("Kurve", { szene: mitObjekt(zustand.value.szene, frei), auswahl: { objekte: ["frei1"], teile: [] } });
  await ruhe();
  await bedienen("skizze.uebernehmen");
  const v = neueste("skizze");
  assert.equal(v.modell.bedingungen.filter((b) => b.vorschlag).length, 4);
  uebernehmen("Sperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...v, gesperrt: true }) });
  const vorher = zustand.value.szene;
  assert.match(await scheitert("skizze.vorschlag", { parameter: { skizze: v.id } }), /ist gesperrt/);
  assert.match(await scheitert("skizze.vorschlag", { parameter: { skizze: v.id, verwerfen: true } }), /ist gesperrt/);
  assert.equal(zustand.value.szene, vorher, "Vorschläge unverändert");
});

await test("gesperrt mitten im Befehl – Ecke und Bedingung übernehmen nichts und heben die Sperre nicht auf", async () => {
  await neueSzene();
  const o = await rechteck4020();
  skizzeBetreten(o.id);
  const sperren = (gesperrt: boolean) => mitEntsperren(() => uebernehmen(gesperrt ? "Sperren" : "Entsperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...skizze(o.id), gesperrt }) })); // 1.0: entsperren nur ausdrücklich
  const ecke = o.modell.punkte.find((p) => p.u === 0 && p.v === 0)!.n;
  const faelle: [string, { parameter?: unknown }, Antwort][] = [
    ["kurven.ecke", { parameter: { art: "fase", wert: 2 } }, klick([0, 0, 0], { objekt: o.id, tag: ecke })],
    ["kurven.ecke", {}, klick([0, 0, 0], { objekt: o.id, tag: ecke })],
    ["skizze.bedingung", { parameter: { art: "fest" } }, an(o, 5, [0.1, 0, 0])],
  ];
  for (const [id, par, a] of faelle) {
    uebernehmen("Auswahl leer", { ...zustand.peek(), auswahl: { objekte: [], teile: [] } }, true);
    meldung.value = null;
    const lauf = starten(id, par);
    await warteAuf(() => anforderung.value, `${id}: Frage`);
    sperren(true);
    const stand = skizze(o.id);
    antworten(a);
    await warteAuf(() => !aktiv.value && "aus", `${id}: endet mit der Sperre`, 5000);
    const r = await lauf;
    assert.equal(r.status, "fehler", `${id}: ${r.status} ${r.meldung ?? ""}`);
    assert.match(r.meldung ?? "", /„Skizze 1“ ist gesperrt/);
    assert.equal(skizze(o.id), stand, `${id}: Skizze unverändert, weiter gesperrt`);
    sperren(false);
  }
});

await test("Fase an der D-Form, die den Halbkreis ganz aufbrauchte (Sehne 20 = Durchmesser) → passt nicht statt Vollkreis", async () => {
  const { m, ecke, linie } = dForm();
  const e = eckeFasen(m, ecke, 2, 20, linie);
  assert.ok("fehler" in e && /passt nicht/.test(e.fehler), JSON.stringify("fehler" in e ? e.fehler : "angenommen"));
  const g = eckErgebnis(eckeFasen(m, ecke, 2, 19, linie));
  const rest = g.modell.elemente.find((x) => x.art === "bogen")!;
  assert.ok(G.sweep(formVon(g.modell, rest) as G.Bogen) < Math.PI, "Restbogen bleibt kürzer als der Halbkreis");
});

await test("Maßbild Winkel – nach Wertänderung steht die Zahl im Nachbarfeld, gezeichnet wird der bemaßte Winkel (10°, nicht 170°)", async () => {
  const { massBild } = await import("../src/skizze/massbild.ts");
  const b = new Bau(leeresModell());
  const w = (10 * Math.PI) / 180;
  const s0 = b.punkt([0, 0]);
  const l1 = b.linie(s0, b.punkt([10, 0])), l2 = b.linie(s0, b.punkt([10 * Math.cos(w), 10 * Math.sin(w)]));
  const x = { n: 99, art: "winkel" as const, refs: [l1, l2], wert: 10, lage: [8, 4] as [number, number] };
  const bild = massBild(b.modell, x)!;
  const pkt = [bild.linien[0][0], ...bild.linien.map((l) => l[1])];
  const spanne = Math.abs(Math.atan2(pkt.at(-1)![1], pkt.at(-1)![0]) - Math.atan2(pkt[0][1], pkt[0][0]));
  nahe((spanne * 180) / Math.PI, 10, 1e-6, "Bogen über 10°");
  // steht die Zahl im bemaßten Feld, bleibt es wie bisher
  const drin = massBild(b.modell, { ...x, lage: [9, 0.5] })!;
  const q = [drin.linien[0][0], ...drin.linien.map((l) => l[1])];
  nahe((Math.abs(Math.atan2(q.at(-1)![1], q.at(-1)![0]) - Math.atan2(q[0][1], q[0][0])) * 180) / Math.PI, 10, 1e-6);
});

console.log(`\n${anzahl} Skizzen-Tests bestanden [${kernArt}]`);
abbrechen();
process.exit(0);
