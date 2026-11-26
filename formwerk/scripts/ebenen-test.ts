// Konstruktionsebenen ohne Oberfläche, gegen WASM oder fwkern –
// Quader 20 × 20 × 10 mit der Ecke im Ursprung, Sollwerte analytisch:
// 1. versetzt: Oberseite +5 → n = (0,0,1), Ursprung (0,0,15); Bett −3 → z = −3; Vorauswahl, Enter = 10 mm
// 2. mittig: Ober-/Unterseite → z = 5; Oberseite/rechte Seite → n = (−1,0,1)/√2, die Kante (20, y, 10) liegt darin
// 3. Winkel 30° an der oberen Vorderkante (Bezug Oberseite) → n = (0, −1/2, √3/2), (0,0,10) liegt darin; 90° → (0,−1,0);
//    „f“ = Bezug Vorderseite
// 4. folgen: verschoben (5,0,0) → Ursprung (5,0,15); um Z gedreht → xRichtung mit; Rundung an einer fremden Kante →
//    Bezug 1:1, Ebene unverändert; Ebene auf Ebene (Kette)
// 5. verwaist: Oberseite weggeschnitten bzw. Körper gelöscht → verwaist, Lage bitgleich zur letzten, Hinweis; Undo →
//    folgt wieder; Gehäuse Breite +20 → die Ebene folgt der Rolle „wand-rechts“ (x = 60 + Wand → 70 + Wand)
// 6. Rechteck auf der Ebene z = 15 → kurve.ebene = die Ebene; Speichern/Laden → bezug und verwaist bitgleich; Schema
//    lehnt einen Bezug auf einen unbekannten Tag ohne verwaist ab; Fixieren
// 7. Zeit: Ableiten (Info zwischengespeichert) p95 ≤ 30 ms
//   node scripts/ebenen-test.ts [--kern=nativ]
import { weltHuelle } from "../src/skizze/skizze.ts";
import assert from "node:assert/strict";
import { ebenenAktuell, ebenenAnzeige, ebenenStarten, quelleFuer } from "../src/app/ebenen.ts";
import { infoVon } from "../src/app/infos.ts";
import { alsZustand, projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { ebenenHilfeSetzen, kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { hilfslinien, zugAnzeige } from "../src/app/hilfen.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, type Antwort, antworten, meldung, type Punkt, starten } from "../src/befehle/rahmen.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { projektPruefen } from "../src/daten/schema.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { GEHAEUSE_BEFEHL, gehaeuseAnmelden } from "../src/erzeuger/gehaeuse/befehl.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import type { Ebene, KernV2, Tag, Vec3 } from "../src/kern2/protokoll.ts";
import { ebeneAbleiten, type EbenenObjekt } from "../src/szene/ebenen.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { ebeneFixieren, ebenenBefehleAnmelden } from "../src/werkzeuge/ebenen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { drehung, matMal } from "../src/werkzeuge/mathe.ts";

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
ebenenBefehleAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
gehaeuseAnmelden();
regionenStarten();
ebenenStarten();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ [${kernArt}] ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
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
// Befehl starten und der Reihe nach beantworten; Fehler des Befehls werfen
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
const wahl = (wert: string): Antwort => ({ art: "wahl", wert });
type K = Extract<SzObjekt, { art: "koerper" }>;
const objekte = () => [...zustand.value.szene.objekte.values()];
const neueste = <T extends SzObjekt["art"]>(art: T) => objekte().filter((o): o is Extract<SzObjekt, { art: T }> => o.art === art).at(-1)!;
const ebeneVon = (id: string) => zustand.value.szene.objekte.get(id) as EbenenObjekt;
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol);
const istEbene = (e: Ebene, ursprung: Vec3, normale: Vec3, was: string, tol = 1e-9) => {
  assert.ok(nahe(e.normale, normale, tol), `${was}: Normale ${JSON.stringify(e.normale)}, erwartet ${JSON.stringify(normale)}`);
  assert.ok(nahe(e.ursprung, ursprung, Math.max(tol, 1e-9 * 100)), `${was}: Ursprung ${JSON.stringify(e.ursprung)}, erwartet ${JSON.stringify(ursprung)}`);
};
const enthaelt = (e: Ebene, p: Vec3, tol = 1e-9) => Math.abs((p[0] - e.ursprung[0]) * e.normale[0] + (p[1] - e.ursprung[1]) * e.normale[1] + (p[2] - e.ursprung[2]) * e.normale[2]) <= tol;
async function ruhe() {
  await schlaf(20);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
}
async function neueSzene() {
  laden(alsZustand(leereSzene()));
  await ruhe();
}
// Platte 20 × 20 × 10 an der Ecke (x, y) als flacher Körper mit Platzierung EINS (Rechteck hochgezogen): lokal = Welt,
// die Ebenen-Ursprünge sind das Lot vom Welt-Ursprung. (Ein Quader-Erzeuger liegt im Rahmen seiner
// Grundflächen-Mitte – dazu der eigene Test am Ende.)
async function quader(x = 0, y = 0): Promise<K> {
  await bedienen("kurven.rechteck", {}, klick([x, y, 0]), tippen(20, 20));
  const r = neueste("skizze"); // Rechteck = Skizze
  await ruhe(); // Regionen des neuen Rechtecks
  await bedienen("koerper.hochziehen", {}, tippen(10));
  const o = neueste("koerper");
  // das Rechteck wieder weg – sonst teilen sich spätere Rechtecke auf dem Boden seine Regionen-Ebene
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [r.id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  await ruhe();
  assert.deepEqual(o.platzierung, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return o;
}
// Flächen und Kanten eines Körpers nach Lage (lokal = Welt bei Platzierung EINS)
async function flaeche(o: K, n: Vec3, auf: Vec3): Promise<Tag> {
  const i = await infoVon(o.handle);
  const f = i.flaechen.find((x) => x.typ === "eben" && x.ebene && nahe(x.ebene.normale, n, 1e-9) && enthaelt(x.ebene, auf, 1e-9));
  assert.ok(f, `Fläche mit Normale ${n} durch ${auf}`);
  return f!.tag;
}
async function kante(o: K, a: Vec3, b: Vec3): Promise<Tag> {
  const i = await infoVon(o.handle);
  const e = i.kanten.find((x) => x.typ === "linie" && ((nahe(x.a, a, 1e-9) && nahe(x.b, b, 1e-9)) || (nahe(x.a, b, 1e-9) && nahe(x.b, a, 1e-9))));
  assert.ok(e, `Kante ${a}–${b}`);
  return e!.tag;
}
const waehlenTeile = (teile: { objekt: string; art: "flaeche" | "kante"; tag: Tag }[]) => uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile } }, true);
const SQ3 = Math.sqrt(3);

// ══ 1. versetzt ══════════════════════════════════════════════════════════════════════════════════════════════════
let platte: K, oben: Tag, ebeneOben = "";
await test("1 versetzt: Oberseite +5 → n (0,0,1), Ursprung (0,0,15); Bett −3 → z = −3; Vorauswahl + Enter = 10 mm", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([7, 3, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const e = neueste("ebene");
  ebeneOben = e.id;
  assert.equal(e.name, "Ebene 1");
  istEbene(e.ebene, [0, 0, 15], [0, 0, 1], "Oberseite +5");
  assert.deepEqual(e.ebene.xRichtung, [1, 0, 0]);
  assert.deepEqual(e.bezug, { art: "flaeche", ziele: [{ objekt: platte.id, tag: oben }], versatz: 5 });
  assert.deepEqual(zustand.value.auswahl.objekte, [e.id], "die neue Ebene ist gewählt");
  // Bett (ohne Vorauswahl – eine gewählte Ebene wäre sonst der Bezug)
  waehlenTeile([]);
  await bedienen("ebene.versetzt", {}, klick([40, 40, 0]), tippen(-3));
  istEbene(neueste("ebene").ebene, [0, 0, -3], [0, 0, 1], "Bett −3");
  assert.equal(neueste("ebene").bezug?.art, "bett");
  // Vorauswahl einer Fläche, Enter ohne Eingabe = Vorgabe 10 mm; Punkt anklicken = Versatz bis zu ihm
  const rechts = await flaeche(platte, [1, 0, 0], [20, 0, 0]);
  waehlenTeile([{ objekt: platte.id, art: "flaeche", tag: rechts }]);
  await bedienen("ebene.versetzt", {}, { art: "fertig" });
  istEbene(neueste("ebene").ebene, [30, 0, 0], [1, 0, 0], "rechte Seite +10 (Vorgabe)");
  waehlenTeile([]);
  await bedienen("ebene.versetzt", {}, klick([10, 0, 5], { objekt: platte.id, tag: await flaeche(platte, [0, -1, 0], [0, 0, 0]) }), klick([3, -7.25, 2]));
  istEbene(neueste("ebene").ebene, [0, -7.25, 0], [0, -1, 0], "Vorderseite bis zum Punkt (y = −7,25)");
  // Ebene als Bezug: parallel um ihren Versatz
  waehlenTeile([]);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [ebeneOben], teile: [] } }, true);
  await bedienen("ebene.versetzt", {}, tippen(2.5));
  const kette = neueste("ebene");
  istEbene(kette.ebene, [0, 0, 17.5], [0, 0, 1], "Ebene auf Ebene +2,5");
  assert.equal(kette.bezug?.art, "ebene");
  // eine Fläche, die nicht eben ist, lehnt der Befehl ab (der Befehl läuft weiter)
});

// ══ 2. mittig ════════════════════════════════════════════════════════════════════════════════════════════════════
await test("2 mittig: Ober-/Unterseite → z = 5; Oberseite/rechte Seite → n = (−1,0,1)/√2 durch die Kante (20, y, 10); zweimal dieselbe → abgelehnt", async () => {
  const unten = await flaeche(platte, [0, 0, -1], [0, 0, 0]);
  const rechts = await flaeche(platte, [1, 0, 0], [20, 0, 0]);
  await bedienen("ebene.mittig", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), klick([5, 5, 0], { objekt: platte.id, tag: unten }));
  istEbene(neueste("ebene").ebene, [0, 0, 5], [0, 0, 1], "Mitte oben/unten");
  waehlenTeile([{ objekt: platte.id, art: "flaeche", tag: oben }, { objekt: platte.id, art: "flaeche", tag: rechts }]);
  await bedienen("ebene.mittig");
  const e = neueste("ebene").ebene;
  istEbene(e, [5, 0, -5], [-Math.SQRT1_2, 0, Math.SQRT1_2], "Winkelhalbierende", 1e-12);
  for (const y of [0, 7, 20]) assert.ok(enthaelt(e, [20, y, 10], 1e-12), `Kante (20, ${y}, 10) liegt in der Ebene`);
  // zweimal dieselbe Fläche: abgelehnt, die Frage bleibt
  waehlenTeile([]);
  const lauf = starten("ebene.mittig");
  await warteAuf(() => anforderung.value, "erste Fläche");
  antworten(klick([5, 5, 10], { objekt: platte.id, tag: oben }));
  const f2 = await warteAuf(() => anforderung.value?.hinweis.startsWith("Zweite") && anforderung.value, "zweite Fläche");
  antworten(klick([6, 6, 10], { objekt: platte.id, tag: oben }));
  const abgelehnt = await warteAuf(() => anforderung.value !== f2 && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung");
  assert.equal(abgelehnt.abgelehnt!.grund, "zweimal dieselbe Fläche");
  antworten(klick([5, 5, 0], { objekt: platte.id, tag: unten }));
  assert.equal((await lauf).status, "fertig");
});

// ══ 3. Winkel ════════════════════════════════════════════════════════════════════════════════════════════════════
await test("3 Winkel 30° an der oberen Vorderkante (Bezug Oberseite) → n (0, −1/2, √3/2) durch (0,0,10); 90° → (0,−1,0); „f“ → Bezug Vorderseite", async () => {
  const vk = await kante(platte, [0, 0, 10], [20, 0, 10]);
  await bedienen("ebene.winkel", {}, klick([10, 0, 10], { objekt: platte.id, tag: vk }), tippen(30));
  const e = neueste("ebene");
  istEbene(e.ebene, [0, 0, 10], [0, -0.5, SQ3 / 2], "30° zur Oberseite", 1e-12);
  assert.ok(enthaelt(e.ebene, [20, 0, 10], 1e-12), "enthält die Kante");
  assert.equal(Math.abs(e.ebene.xRichtung[0]), 1, "xRichtung = Kante");
  assert.deepEqual(e.bezug?.ziele.map((z) => z.tag), [vk, oben]);
  await bedienen("ebene.winkel", {}, klick([10, 0, 10], { objekt: platte.id, tag: vk }), { art: "fertig" });
  istEbene(neueste("ebene").ebene, [0, 0, 10], [0, -1, 0], "90° (Vorgabe)");
  // „f“: die andere Nachbarfläche (Vorderseite) ist der Bezug – 30° klappt aus ihr nach oben weg vom Material
  await bedienen("ebene.winkel", {}, klick([10, 0, 10], { objekt: platte.id, tag: vk }), wahl("flaeche"), tippen(30));
  istEbene(neueste("ebene").ebene, [0, 0, 10], [0, -SQ3 / 2, 0.5], "30° zur Vorderseite", 1e-12);
  // keine gerade Kante: abgelehnt
});

// ══ 4. folgen ════════════════════════════════════════════════════════════════════════════════════════════════════
await test("4 folgen: verschoben (5,0,0) → (5,0,15); um Z gedreht → xRichtung mit; Rundung an einer fremden Kante → Bezug 1:1, Ebene gleich; Kette folgt", async () => {
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [platte.id], teile: [] } }, true);
  await bedienen("transform.verschieben", {}, tippen(5, 0, 0));
  istEbene(ebeneVon(ebeneOben).ebene, [5, 0, 15], [0, 0, 1], "verschoben");
  assert.deepEqual(ebeneVon(ebeneOben).ebene.xRichtung, [1, 0, 0]);
  const kette = objekte().find((o): o is EbenenObjekt => o.art === "ebene" && o.bezug?.art === "ebene")!;
  istEbene(kette.ebene, [5, 0, 17.5], [0, 0, 1], "Kette folgt im selben Schritt");
  rueckgaengig();
  istEbene(ebeneVon(ebeneOben).ebene, [0, 0, 15], [0, 0, 1], "Undo: zurück");
  wiederholen();
  // 90° um Z um (15, 10, 0): Platzierung gedreht – xRichtung dreht mit, der Ursprung ist das Lot des neuen Nullpunkts
  const p = zustand.value.szene.objekte.get(platte.id) as K;
  const m = matMal(drehung([0, 0, 1], 90, [15, 10, 0]), p.platzierung);
  uebernehmen("Drehen Z +90°", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...p, platzierung: m }) });
  const g = ebeneVon(ebeneOben).ebene;
  istEbene(g, [25, 0, 15], [0, 0, 1], "gedreht");
  assert.ok(nahe(g.xRichtung, [0, 1, 0]), `xRichtung ${g.xRichtung}`);
  rueckgaengig();
  // Rundung an einer Unterkante (fremd für die Oberseite): Bezug 1:1, Ebene unverändert
  const plt = zustand.value.szene.objekte.get(platte.id) as K;
  const vorher = ebeneVon(ebeneOben);
  const uk = await kante({ ...plt, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }, [0, 0, 0], [20, 0, 0]);
  waehlenTeile([{ objekt: platte.id, art: "kante", tag: uk }]);
  await bedienen("bearbeiten.rundung", {}, tippen(2));
  const nach = ebeneVon(ebeneOben);
  assert.notEqual((zustand.value.szene.objekte.get(platte.id) as K).handle, plt.handle, "neue Geometrie");
  assert.deepEqual(nach.bezug, vorher.bezug, "Bezug 1:1");
  assert.ok(!nach.verwaist);
  istEbene(nach.ebene, [5, 0, 15], [0, 0, 1], "Ebene unverändert");
  // … und nach dem Ableiten aus der neuen Info ebenso (Anzeige)
  const lagen = await ebenenAktuell();
  istEbene(lagen.get(ebeneOben)!.ebene, [5, 0, 15], [0, 0, 1], "abgeleitet nach der Rundung");
});

// ══ 5. verwaist ══════════════════════════════════════════════════════════════════════════════════════════════════
await test("5 verwaist: Oberseite weggeschnitten bzw. Körper gelöscht → verwaist, Lage bitgleich, Hinweis; Undo folgt wieder", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const id = neueste("ebene").id;
  const lage = structuredClone(ebeneVon(id).ebene);
  await ruhe();
  // Oberseite wegschneiden: Werkzeug über die ganze Oberseite, abziehen (Boolean in Weltlage)
  await bedienen("koerper.quader", {}, klick([-5, -5, 0]), tippen(30, 30), tippen(20));
  const werkzeug = neueste("koerper");
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [werkzeug.id], teile: [] } }, true);
  await bedienen("transform.verschieben", {}, tippen(0, 0, 8));
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [platte.id, werkzeug.id], teile: [] } }, true);
  await bedienen("koerper.abziehen");
  const e = ebeneVon(id);
  assert.equal(e.verwaist, true, "verwaist");
  assert.deepEqual(e.ebene, lage, "Lage bitgleich zur letzten");
  assert.match(meldung.value?.text ?? "", /Ebene 1 verwaist \(Fläche entfernt\)/);
  rueckgaengig();
  assert.ok(!ebeneVon(id).verwaist, "Undo: folgt wieder");
  assert.deepEqual(ebeneVon(id).ebene, lage);
  // Körper gelöscht (neue Szene: Platte und Ebene)
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const id2 = neueste("ebene").id;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [platte.id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  assert.equal(ebeneVon(id2).verwaist, true);
  assert.deepEqual(ebeneVon(id2).ebene, lage);
  assert.match(meldung.value?.text ?? "", /Ebene 1 verwaist \(Körper gelöscht\)/);
  rueckgaengig();
  assert.ok(!ebeneVon(id2).verwaist, "Undo: der Körper ist wieder da, die Ebene folgt");
});

await test("5b Gehäuse Breite 100 → 120: die Ebene an der rechten Wand folgt der Rolle „wand-rechts“ (+10 in x), nicht verwaist", async () => {
  await neueSzene();
  await bedienen(GEHAEUSE_BEFEHL, {}, tippen(110, 70, 40), tippen(100, 60, 40), { art: "fertig" }); // wie gehaeuse-test D1
  const boden = objekte().find((o): o is K => o.art === "koerper" && o.erzeuger?.satz?.rolle === "boden")!;
  const wand = boden.erzeuger!.bezugsFlaechen!.find((b) => b.rolle === "wand-rechts")!;
  assert.ok(wand, "Rolle wand-rechts");
  await bedienen("ebene.versetzt", {}, klick([0, 0, 0], { objekt: boden.id, tag: wand.tag }), tippen(0));
  const id = neueste("ebene").id;
  assert.equal(ebeneVon(id).bezug?.ziele[0].rolle, "wand-rechts");
  const x0 = ebeneVon(id).ebene.ursprung[0];
  assert.deepEqual(ebeneVon(id).ebene.normale, [1, 0, 0]);
  const kx: FernKontext = { methode: "erzeuger.setzen", signal: new AbortController().signal, client: { id: 7, name: "test", cwd: null }, zeitlimitMs: 0 };
  await ausfuehren("erzeuger.setzen", { id: boden.id, parameter: { breite: 120 } }, kx);
  await ruhe();
  const e = ebeneVon(id);
  const bodenNeu = zustand.value.szene.objekte.get(boden.id) as K;
  assert.ok(!e.verwaist, "nicht verwaist");
  assert.equal(e.bezug?.ziele[0].tag, bodenNeu.erzeuger!.bezugsFlaechen!.find((b) => b.rolle === "wand-rechts")!.tag, "Tag der Rolle nach dem Neurechnen");
  // Die Wand rückt um die halbe Breitenänderung nach außen; der Boden selbst kann beim Neuanordnen mitwandern
  const dx = bodenNeu.platzierung[12] - boden.platzierung[12];
  assert.ok(Math.abs(e.ebene.ursprung[0] - (x0 + 10 + dx)) <= 1e-9, `x ${e.ebene.ursprung[0]}, erwartet ${x0 + 10 + dx}`);
  assert.deepEqual(e.ebene.normale, [1, 0, 0]);
});

// ══ 6. Zeichnen, Speichern/Laden, Schema, Fixieren ═══════════════════════════════════════════════════════════════
await test("6 Rechteck auf der Ebene z = 15 → kurve.ebene = die Ebene; Speichern/Laden bitgleich; Schema; Fixieren", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const id = neueste("ebene").id;
  // Klick auf die Konstruktionsebene: dort wird gezeichnet, das Raster läuft in ihren Koordinaten
  await bedienen("kurven.rechteck", {}, klick([2, 3, 15], { objekt: id }), tippen(10, 6));
  // eine Skizze auf der Ebene (Bezug „ebene“), Rahmen = die Ebene
  const r = neueste("skizze");
  assert.deepEqual(r.ebene, ebeneVon(id).ebene, "skizze.ebene = die Ebene");
  assert.deepEqual(r.bezug, { art: "ebene", ziele: [{ objekt: id }], versatz: 0 });
  const info = weltHuelle(r)!;
  assert.ok(nahe(info.min, [2, 3, 15], 1e-6) && nahe(info.max, [12, 9, 15], 1e-6), JSON.stringify(info));
  // eine verwaiste dazu (Körper gelöscht, dann ein zweiter Körper)
  const zweit = await quader(40, 0);
  const zo = await flaeche(zweit, [0, 0, 1], [40, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([45, 5, 10], { objekt: zweit.id, tag: zo }), tippen(1));
  const verwaist = neueste("ebene").id;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [zweit.id], teile: [] } }, true);
  await bedienen("bearbeiten.loeschen");
  assert.equal(ebeneVon(verwaist).verwaist, true);
  const vorher = objekte().filter((o) => o.art === "ebene").map((o) => structuredClone(o));
  const daten = await projektSchreiben(zustand.value);
  const s = await projektLesen(daten);
  const nachher = [...s.objekte.values()].filter((o) => o.art === "ebene");
  assert.deepEqual(nachher.map((o) => [o.id, (o as EbenenObjekt).bezug, (o as EbenenObjekt).verwaist, (o as EbenenObjekt).ebene]), vorher.map((o) => [o.id, (o as EbenenObjekt).bezug, (o as EbenenObjekt).verwaist, (o as EbenenObjekt).ebene]), "bezug, verwaist und Lage bitgleich");
  laden(alsZustand(s));
  await ruhe();
  // Schema: Bezug auf einen unbekannten Tag nur mit verwaist
  const projekt = JSON.parse(new TextDecoder().decode((await import("fflate")).unzipSync(daten)["Metadata/formwerk.json"]));
  const eb = projekt.objekte.find((o: { id: string }) => o.id === id);
  eb.bezug.ziele[0].tag = 987654;
  assert.throws(() => projektPruefen(projekt), /Fläche 987654 gibt es an/);
  eb.verwaist = true;
  projektPruefen(projekt);
  eb.bezug.ziele = [];
  assert.throws(() => projektPruefen(projekt), /braucht 1 Ziel/);
  // Fixieren: der Bezug fällt weg, die Ebene bleibt, wo sie ist (samt Größe); danach verschiebt G sie
  uebernehmen("Fixieren", { ...zustand.value, szene: ebeneFixieren(zustand.value.szene, id) });
  const f = ebeneVon(id);
  assert.equal(f.bezug, undefined);
  istEbene(f.ebene, [0, 0, 15], [0, 0, 1], "fixiert");
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [id], teile: [] } }, true);
  await bedienen("transform.verschieben", {}, tippen(0, 0, 3));
  istEbene(ebeneVon(id).ebene, [0, 0, 18], [0, 0, 1], "fixiert verschoben");
});

// ══ 7. Zeit ══════════════════════════════════════════════════════════════════════════════════════════════════════
await test("7 Zeit: Ableiten (Kern-Info zwischengespeichert) p95 ≤ 30 ms", async () => {
  const s = zustand.value.szene;
  const e = objekte().find((o): o is EbenenObjekt => o.art === "ebene" && !!o.bezug && !o.verwaist) ?? null;
  // eine Ebene mit Bezug: aus Test 6 die verwaiste; sonst neu an der Platte
  let b = e?.bezug;
  if (!b) {
    platte = neueste("koerper");
    b = { art: "flaeche", ziele: [{ objekt: platte.id, tag: await flaeche(platte, [0, 0, 1], [0, 0, 10]) }], versatz: 5 };
  }
  await infoVon((s.objekte.get(b.ziele[0].objekt) as K).handle);
  const zeiten: number[] = [];
  for (let i = 0; i < 200; i++) {
    const t0 = performance.now();
    const r = ebeneAbleiten(b, quelleFuer(zustand.value.szene));
    zeiten.push(performance.now() - t0);
    assert.ok(r && "ebene" in r);
  }
  zeiten.sort((x, y) => x - y);
  const p95 = zeiten[Math.floor(0.95 * zeiten.length)];
  console.log(`  p95 ${p95.toFixed(3)} ms`);
  assert.ok(p95 <= 30, `p95 ${p95} ms`);
  assert.ok(ebenenAnzeige.value.size > 0, "Anzeige-Daten vorhanden");
});

// ══ 8. Randfälle: Neu anhängen ohne Kreis, Winkel an L/U, Esc ohne Reste, Bearbeiten ohne Bezugsfläche, Fern ═════
await test("8 Neu anhängen: die Ebene selbst und eine, die ihr folgt, sind kein Bezug (kein Kreis A → B → A); danach speicherbar", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const a = neueste("ebene").id;
  await bedienen("ebene.versetzt", {}, tippen(3)); // A ist gewählt: B folgt A (z = 18)
  const b = neueste("ebene").id;
  assert.equal(ebeneVon(b).bezug?.ziele[0].objekt, a);
  const lauf = starten("ebene.versetzt", { parameter: { id: a, neu: true } });
  const f1 = await warteAuf(() => anforderung.value, "Bezug");
  antworten(klick([5, 5, 18], { objekt: b }));
  const f2 = await warteAuf(() => anforderung.value !== f1 && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung B");
  assert.equal(f2.abgelehnt!.grund, "‚Ebene 2‘ folgt dieser Ebene – sie kann nicht ihr Bezug sein");
  antworten(klick([5, 5, 15], { objekt: a }));
  const f3 = await warteAuf(() => anforderung.value !== f2 && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung A");
  assert.equal(f3.abgelehnt!.grund, "Eine Ebene kann nicht sich selbst folgen");
  antworten(klick([40, 40, 0])); // der Boden
  await warteAuf(() => anforderung.value?.hinweis.startsWith("Versatz") && anforderung.value, "Versatz");
  antworten(tippen(2));
  assert.equal((await lauf).status, "fertig");
  assert.equal(ebeneVon(a).bezug?.art, "bett");
  istEbene(ebeneVon(a).ebene, [0, 0, 2], [0, 0, 1], "A am Boden +2");
  istEbene(ebeneVon(b).ebene, [0, 0, 5], [0, 0, 1], "B folgt A im selben Schritt (+3)");
  projektPruefen(JSON.parse(new TextDecoder().decode((await import("fflate")).unzipSync(await projektSchreiben(zustand.value))["Metadata/formwerk.json"])));
});

await test("9 Winkel an der Innenkante eines L (Schwerpunkt der Oberseite jenseits der Kante) und am koplanaren Schenkel eines U: Seite und Nachbarfläche aus dem Netz", async () => {
  await neueSzene();
  // L: 40 × 40, Schenkel 10 breit, 10 hoch – Oberseite 700 mm², Schwerpunkt (13,57; 13,57) liegt bei y > 10
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([40, 0, 0]), klick([40, 10, 0]), klick([10, 10, 0]), klick([10, 40, 0]), klick([0, 40, 0]), klick([0, 0, 0]));
  await bedienen("koerper.hochziehen", {}, tippen(10));
  const l = neueste("koerper");
  const ik = await kante(l, [10, 10, 10], [40, 10, 10]);
  await bedienen("ebene.winkel", {}, klick([25, 10, 10], { objekt: l.id, tag: ik }), tippen(30));
  const e = neueste("ebene");
  assert.equal(e.bezug?.ziele[1].tag, await flaeche(l, [0, 0, 1], [0, 0, 10]), "Bezug = Oberseite (die größte Nachbarfläche)");
  // Die Oberseite liegt an dieser Kante bei y < 10: t = −y, n = cos 30° · z − sin 30° · t = (0, 1/2, √3/2)
  istEbene(e.ebene, [0, 10, 10], [0, 0.5, SQ3 / 2], "30° an der Innenkante des L", 1e-12);
  istEbene((await ebenenAktuell()).get(e.id)!.ebene, [0, 10, 10], [0, 0.5, SQ3 / 2], "abgeleitet (Anzeige/Speichern) gleich", 1e-12);
  // U: linker Schenkel 10 breit, rechter 40 breit, Öffnung bei y = 40. Die senkrechte Kante (10, 40, z) grenzt an die
  // Innenwand x = 10 (300 mm²) und die Stirn des linken Schenkels (100 mm²); die Stirn des rechten Schenkels (400 mm²)
  // liegt nur in derselben Ebene y = 40 – sie ist kein Nachbar
  await neueSzene();
  await bedienen("kurven.polylinie", {}, klick([0, 0, 0]), klick([80, 0, 0]), klick([80, 40, 0]), klick([40, 40, 0]), klick([40, 10, 0]), klick([10, 10, 0]), klick([10, 40, 0]), klick([0, 40, 0]), klick([0, 0, 0]));
  await bedienen("koerper.hochziehen", {}, tippen(10));
  const u = neueste("koerper");
  const sk = await kante(u, [10, 40, 0], [10, 40, 10]);
  await bedienen("ebene.winkel", {}, klick([10, 40, 5], { objekt: u.id, tag: sk }), tippen(30));
  const g = neueste("ebene");
  assert.equal(g.bezug?.ziele[1].tag, await flaeche(u, [1, 0, 0], [10, 20, 5]), "Bezug = Innenwand x = 10, nicht die Stirn des rechten Schenkels");
  // Innenwand n_f = +x, sie liegt bei y < 40: t = −y → n = (√3/2, 1/2, 0)
  istEbene(g.ebene, [10, 40, 0], [SQ3 / 2, 0.5, 0], "30° an der Innenwand des U", 1e-12);
});

await test("9b Ebene versetzt ohne Bezug: die Frage sagt in „Geführt“ „Hilfsebene“, in der Werkstatt „Konstruktionsebene“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const frage = async () => {
    await neueSzene();
    const lauf = starten("ebene.versetzt");
    const a = await warteAuf(() => anforderung.value, "erste Frage");
    const hinweis = a.hinweis;
    abbrechen("nutzer");
    await lauf;
    await ruhe();
    return hinweis;
  };
  try {
    anordnungSetzen("werkstatt");
    assert.equal(await frage(), "Fläche, Konstruktionsebene oder Boden anklicken – die Ebene liegt parallel dazu");
    anordnungSetzen("gefuehrt");
    assert.equal(await frage(), "Fläche, Hilfsebene oder Boden anklicken – die Ebene liegt parallel dazu");
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("10 Esc ohne Reste: versetzt und im Winkel nach dem ersten Klick – keine Vorschau, keine Zahl am Zeiger, kein Schritt", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  const vk = await kante(platte, [0, 0, 10], [20, 0, 10]);
  for (const [id, erst, folge] of [
    ["ebene.versetzt", klick([5, 5, 10], { objekt: platte.id, tag: oben }), "Versatz"],
    ["ebene.winkel", klick([10, 0, 10], { objekt: platte.id, tag: vk }), "Um die Kante"],
  ] as const) {
    const vorher = zustand.value;
    const lauf = starten(id);
    await warteAuf(() => anforderung.value, `${id}: erste Frage`);
    antworten(erst);
    await warteAuf(() => anforderung.value?.hinweis.startsWith(folge) && anforderung.value, `${id}: zweite Frage`);
    assert.ok(hilfslinien.value.length > 0, `${id}: Vorschau sichtbar`);
    abbrechen("nutzer");
    assert.equal((await lauf).status, "abgebrochen");
    await ruhe();
    assert.deepEqual(hilfslinien.value, [], `${id}: Vorschau weg`);
    assert.equal(zugAnzeige.value, null, `${id}: Zahl am Zeiger weg`);
    assert.equal(zustand.value, vorher, `${id}: kein Schritt`);
  }
});

await test("11 Bearbeiten einer Winkel-Ebene, deren Bezugsfläche nicht mehr an der Kante liegt: Meldung statt Absturz", async () => {
  const vk = await kante(platte, [0, 0, 10], [20, 0, 10]);
  await bedienen("ebene.winkel", {}, klick([10, 0, 10], { objekt: platte.id, tag: vk }), tippen(45));
  const e = neueste("ebene");
  const unten = await flaeche(platte, [0, 0, -1], [0, 0, 0]);
  uebernehmen("Bezug verbogen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...e, bezug: { ...e.bezug!, ziele: [e.bezug!.ziele[0], { objekt: platte.id, tag: unten }] } } as SzObjekt) });
  const r = await starten("ebene.winkel", { parameter: { id: e.id } });
  assert.notEqual(r.status, "fertig");
  assert.equal(r.meldung, "Die Bezugsfläche gibt es nicht mehr – neu anhängen");
});

await test("12 Fern objekt.info: eine Ebene mit Bezug in ihrer abgeleiteten Lage, auch wenn die Szene sie noch nicht nachgeführt hat", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: platte.id, tag: oben }), tippen(5));
  const id = neueste("ebene").id;
  ebenenHilfeSetzen(null); // ohne Kern-Info beim Übernehmen: die Ebene bleibt im Schritt stehen (wie nach neuer Geometrie)
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [platte.id], teile: [] } }, true);
  await bedienen("transform.verschieben", {}, tippen(5, 0, 0));
  ebenenStarten();
  istEbene(ebeneVon(id).ebene, [0, 0, 15], [0, 0, 1], "Szene: noch die vorige Lage");
  methodenSzeneAnmelden();
  const kx: FernKontext = { methode: "objekt.info", signal: new AbortController().signal, client: { id: 8, name: "test", cwd: null }, zeitlimitMs: 0 };
  const info = (await ausfuehren("objekt.info", { id }, kx)) as { objekt: { ebene: { ursprung: Vec3; normale: Vec3 }; verwaist?: true } };
  istEbene(info.objekt.ebene as Ebene, [5, 0, 15], [0, 0, 1], "objekt.info: abgeleitet");
  assert.equal(info.objekt.verwaist, undefined);
});

await test("13 Winkel: Klick mitten auf die Kante (Fang „Mitte“, unter dem Zeiger die Oberseite) → diese Kante; die Bezugsfragen fangen nur Kante/Mitte bzw. Fläche/Raster", async () => {
  await neueSzene();
  platte = await quader();
  oben = await flaeche(platte, [0, 0, 1], [0, 0, 10]);
  const vk = await kante(platte, [0, 0, 10], [20, 0, 10]);
  const lauf = starten("ebene.winkel");
  const f = await warteAuf(() => anforderung.value, "Kante");
  assert.deepEqual(f.fang, ["Kante", "Mitte"]);
  antworten(klick([10, 0, 10], { objekt: platte.id, tag: oben, fang: "Mitte", quelle: { objekt: platte.id, art: "punkt", tag: vk } }));
  const g = await warteAuf(() => anforderung.value !== f && anforderung.value, "Winkel");
  assert.equal(g.abgelehnt, undefined, `nicht abgelehnt: ${g.abgelehnt?.grund}`);
  assert.match(g.hinweis, /^Um die Kante/);
  antworten(tippen(30));
  assert.equal((await lauf).status, "fertig");
  const e = neueste("ebene");
  assert.deepEqual(e.bezug?.ziele.map((z) => z.tag), [vk, oben]);
  istEbene(e.ebene, [0, 0, 10], [0, -0.5, SQ3 / 2], "30° an der Vorderkante", 1e-12);
  // Fläche anklicken: eine gefangene Ecke läge auf mehreren Flächen – nur Fläche (und Raster auf Bett/Ebene)
  waehlenTeile([]);
  uebernehmen("Auswahl leer", { ...zustand.value, auswahl: { objekte: [], teile: [] } }, true);
  for (const [id, fang] of [["ebene.versetzt", ["Fläche", "Raster"]], ["ebene.mittig", ["Fläche"]]] as const) {
    const l = starten(id);
    assert.deepEqual((await warteAuf(() => anforderung.value, id)).fang, fang, id);
    abbrechen("nutzer");
    await l;
  }
});

await test("14 Winkel ziehen: das Raster gilt absolut (Zeiger 37° → 30°, 52° → 45°), Umschalt fein ab dem sichtbaren Wert, Strg frei", async () => {
  await neueSzene();
  platte = await quader();
  const vk = await kante(platte, [0, 0, 10], [20, 0, 10]);
  const lauf = starten("ebene.winkel");
  await warteAuf(() => anforderung.value, "Kante");
  antworten(klick([10, 0, 10], { objekt: platte.id, tag: vk }));
  const f = await warteAuf(() => anforderung.value?.hinweis.startsWith("Um die Kante") && anforderung.value, "Winkel");
  // Zeiger im Winkel φ um die Kante: ihre Mitte (10,0,10) + cos φ · t + sin φ · n_f (t = +y in die Oberseite, n_f = +z)
  const um = (g: number, mod: Partial<Punkt> = {}) => f.beiBewegung!({ p: [10, Math.cos((g * Math.PI) / 180), 10 + Math.sin((g * Math.PI) / 180)], ...mod });
  um(37);
  assert.equal(zugAnzeige.value?.text, "Winkel 30°");
  um(52);
  assert.equal(zugAnzeige.value?.text, "Winkel 45°");
  um(52, { fein: true });
  assert.equal(zugAnzeige.value?.text, "Winkel 45° · fein");
  um(72, { fein: true }); // 20° Maus → 2°
  assert.equal(zugAnzeige.value?.text, "Winkel 47° · fein");
  um(73.3, { frei: true });
  assert.equal(zugAnzeige.value?.text, "Winkel 73,3° · frei");
  um(52);
  assert.equal(zugAnzeige.value?.text, "Winkel 45°");
  antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
  istEbene(neueste("ebene").ebene, [0, 0, 10], [0, -Math.SQRT1_2, Math.SQRT1_2], "45° gezogen", 1e-12);
});

// ══ 15. Quader-Erzeuger ══════════════════════════════════════════════════════════════════════════════════════════
await test("15 Quader-Erzeuger: Ebene 5 über der Oberseite → Ursprung über der Grundflächen-Mitte (10, 10, 15); Höhe 12 → folgt (z = 17)", async () => {
  await neueSzene();
  await bedienen("koerper.quader", {}, klick([0, 0, 0]), tippen(20, 20), tippen(10));
  const q = neueste("koerper");
  assert.deepEqual(q.platzierung, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 10, 0, 1], "Rahmen an der Grundflächen-Mitte");
  const i = await infoVon(q.handle);
  const ob = i.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!;
  await bedienen("ebene.versetzt", {}, klick([5, 5, 10], { objekt: q.id, tag: ob.tag }), tippen(5));
  const e = neueste("ebene");
  istEbene(e.ebene, [10, 10, 15], [0, 0, 1], "Ebene über dem Quader");
  assert.equal(e.bezug?.art, "flaeche");
  // Umschalt+E: Höhe 12 – neu gerechnet (neue Tags), die Ebene folgt der Rolle „oben“
  await bedienen("erzeuger.bearbeiten", { parameter: { id: q.id } }, { art: "feld", feld: "hoehe", wert: 12 }, { art: "fertig" });
  assert.notEqual((zustand.value.szene.objekte.get(q.id) as K).handle, q.handle, "neu gerechnet");
  const nach = ebeneVon(e.id);
  assert.ok(!nach.verwaist, "folgt der Rolle „oben“");
  istEbene(nach.ebene, [10, 10, 17], [0, 0, 1], "Höhe 12 → z = 17");
  await ruhe(); // die Anzeige leitet noch nach (Kern-Info) – nicht mit offener Anfrage beenden
});

console.log(`\nAlle ${n} Ebenen-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
