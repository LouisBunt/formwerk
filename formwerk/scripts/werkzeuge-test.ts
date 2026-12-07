// Abnahme der Grundwerkzeuge auf Logikebene (ohne Oberfläche): die Befehle werden wie vom Nutzer bedient –
// Klicks und getippte Zahlen beantworten die Anforderungen des Rahmens. Läuft gegen WASM oder fwkern.
//   node scripts/werkzeuge-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { hilfslinien, vorschauKoerper } from "../src/app/hilfen.ts";
import { regionen, regionenAktuell, regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { befehlAnmelden } from "../src/befehle/register.ts";
import { abbrechen, aktiv, type Anforderung, type Antwort, anforderung, antworten, meldung, rueckgaengigAntwort, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, invers, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";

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
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
regionenStarten();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 5000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"}, aktiv: ${aktiv.value?.id ?? "–"})`);
    await schlaf(2);
  }
}
// Befehl starten und der Reihe nach beantworten (wie Klicks/Tippen). Liefert die beantworteten Anforderungen
// und die danach (falls der Befehl noch eine stellte) – für Prüfungen von abgelehnt, info, gruppen.
async function bedienen(id: string, ...antworten_: Antwort[]) {
  meldung.value = null;
  const lauf = starten(id);
  const gesehen: Anforderung[] = [];
  for (const a of antworten_) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    gesehen.push(f);
    if (a.art === "werte") f.beiEingabe?.(a.werte); // Vorschau wie beim Tippen
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  await lauf;
  const m = meldung.peek() as { text: string; art: string } | null; // nach dem Lauf neu lesen
  if (m?.art === "fehler") throw new Error(`${id}: ${m.text}`);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return gesehen;
}
const klick = (p: Vec3, extra: Partial<{ objekt: string; tag: number; fang: string }> = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const objekte = () => [...zustand.value.szene.objekte.values()];
const koerper = () => objekte().filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
async function weltBox(o: Extract<SzObjekt, { art: "koerper" }>) {
  const i = await k().anfrage("info", { handle: o.handle });
  // Alle acht Ecken der lokalen Hülle: Grundkörper liegen im Rahmen ihrer Zeichenebene, nach unten gedreht
  // vertauschen sich min und max
  const ecken = Array.from({ length: 8 }, (_, e) => anwenden(o.platzierung, [e & 1 ? i.max[0] : i.min[0], e & 2 ? i.max[1] : i.min[1], e & 4 ? i.max[2] : i.min[2]]));
  const min = [0, 1, 2].map((a) => Math.min(...ecken.map((p) => p[a]))) as Vec3;
  const max = [0, 1, 2].map((a) => Math.max(...ecken.map((p) => p[a]))) as Vec3;
  return { min, max, i };
}
const nahe = (a: number, b: number, rel = 1e-4) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);

console.log(`Kern: ${kernArt}`);
let vorUndo: typeof zustand.value;

await test("Rechteck „40 ⇥ 20 ⏎“ → eine Region", async () => {
  await bedienen("kurven.rechteck", klick([0, 0, 0]), tippen(40, 20));
  assert.equal(objekte().length, 1);
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  assert.ok(nahe((await k().anfrage("info", { handle: rs[0].handle })).flaeche, 800));
  assert.deepEqual(hilfslinien.value, [], "Gummiband nicht aufgeräumt");
});

await test("Hochziehen „10 ⏎“ → Volumen 8000 ± 0,01 %", async () => {
  await bedienen("koerper.hochziehen", tippen(10));
  const [b] = koerper();
  assert.ok(b, "kein Körper");
  assert.ok(nahe((await weltBox(b)).i.volumen, 8000));
  assert.deepEqual(zustand.value.auswahl.objekte, [b.id], "Ergebnis sollte ausgewählt sein");
  assert.equal(vorschauKoerper.value, null);
});

await test("Obere Kantenkette runden „2 ⏎“ → gültiger Körper", async () => {
  const [b] = koerper();
  const oben = (await k().anfrage("info", { handle: b.handle })).kanten.filter((e) => nahe(e.a[2], 10) && nahe(e.b[2], 10));
  assert.equal(oben.length, 4);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: oben.map((e) => ({ objekt: b.id, art: "kante" as const, tag: e.tag })) } }, true);
  await bedienen("bearbeiten.rundung", tippen(2));
  const [r] = koerper();
  const i = await k().anfrage("info", { handle: r.handle });
  assert.ok(i.gueltig);
  assert.ok(i.volumen < 8000 && i.volumen > 7800);
  assert.equal(r.id, b.id, "Objekt-Id bleibt beim Runden");
});

await test("G X „15 ⏎“ → Hüllquader um 15 verschoben", async () => {
  const [b] = koerper();
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [b.id], teile: [] } }, true);
  const vorher = await weltBox(b);
  await bedienen("transform.verschieben", { art: "achse", achse: "x" }, tippen(15));
  const nachher = await weltBox(koerper()[0]);
  assert.ok(nahe(nachher.min[0], vorher.min[0] + 15) && nahe(nachher.max[0], vorher.max[0] + 15));
  assert.ok(nahe(nachher.min[1], vorher.min[1]) && nahe(nachher.min[2], vorher.min[2]));
  vorUndo = zustand.value;
});

await test("4× Rückgängig → leer, 4× Wiederholen → identisch", async () => {
  for (let i = 0; i < 4; i++) rueckgaengig();
  // Auswahlschritte zählen mit (zusammengefasst je Folge) – bis zur leeren Szene zurück
  while (objekte().length > 0) rueckgaengig();
  assert.equal(objekte().length, 0);
  for (let i = 0; i < 12 && zustand.value !== vorUndo; i++) wiederholen();
  assert.equal(zustand.value, vorUndo, "Wiederholen ergibt nicht denselben Zustand");
});

// Kreise einer Skizze (Kreise sind Skizzenelemente)
const skizzenKreise = (id: string) => {
  const o = zustand.value.szene.objekte.get(id);
  return o?.art === "skizze" ? o.modell.elemente.filter((e) => e.art === "kreis").length : -1;
};

await test("Auto-Boolean: Rechteck auf der Oberseite, +5 vereint, −3 zieht ab", async () => {
  // neue Szene: Platte 60×40×5
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(60, 40), tippen(5));
  const platte = koerper()[0];
  assert.ok(nahe((await weltBox(platte)).i.volumen, 12000));
  const { konstruktionsEbene } = await import("../src/app/hilfen.ts");
  const oben = (await k().anfrage("info", { handle: platte.handle })).flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!;
  // Klick auf die Oberseite: das Rechteck entsteht dort (Ebene der Fläche), nicht auf dem Bett
  await bedienen("kurven.rechteck", klick([10, 10, 5], { objekt: platte.id, tag: oben.tag }), tippen(10, 10));
  // das Rechteck ist eine Skizze auf der Oberseite (Bezug Fläche)
  const kurve = objekte().find((o) => o.art === "skizze") as Extract<SzObjekt, { art: "skizze" }>;
  assert.ok(nahe(kurve.ebene.ursprung[2], 5), "Rechteck nicht auf der Oberseite");
  assert.equal(kurve.bezug?.art, "flaeche");
  assert.equal(konstruktionsEbene.value.ursprung[2], 0, "Konstruktionsebene nicht zurückgesetzt");
  await bedienen("koerper.hochziehen", tippen(5));
  assert.equal(koerper().length, 1, "sollte mit der Platte vereint sein");
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, 12000 + 500));
  rueckgaengig();
  await bedienen("koerper.hochziehen", tippen(-3));
  assert.equal(koerper().length, 1);
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, 12000 - 300));
});

await test("Abbrechen mitten im Befehl: keine Änderung, alles aufgeräumt, Kern ohne Reste", async () => {
  const vorher = zustand.value;
  const lauf = starten("kurven.rechteck");
  const f = await warteAuf(() => anforderung.value, "erste Ecke");
  antworten(klick([0, 0, 0]));
  await warteAuf(() => anforderung.value && anforderung.value !== f, "zweite Ecke");
  anforderung.value!.beiBewegung?.({ p: [5, 5, 0] });
  assert.ok(hilfslinien.value.length > 0);
  abbrechen();
  await lauf;
  assert.equal(zustand.value, vorher);
  assert.equal(anforderung.value, null);
  assert.deepEqual(hilfslinien.value, []);
  // Rundung mit Vorschau, dann abbrechen: Vorschau-Handles müssen nach dem Aufräumen weg sein
  const [b] = koerper();
  const kante = (await k().anfrage("info", { handle: b.handle })).kanten[0].tag;
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: [{ objekt: b.id, art: "kante", tag: kante }] } }, true);
  const lauf2 = starten("bearbeiten.rundung");
  const g = await warteAuf(() => anforderung.value, "Radius");
  g.beiEingabe?.([0.5]);
  await warteAuf(() => vorschauKoerper.value, "Vorschau");
  abbrechen();
  await lauf2;
  assert.equal(vorschauKoerper.value, null);
  await schlaf(150); // geplantes Aufräumen läuft nach Befehlsende
  await regionenAktuell();
  await schlaf(150);
  const status = await k().anfrage("status", {});
  const lebend = new Set([...zustand.value.szene.objekte.values()].flatMap((o) => ("handle" in o ? [o.handle] : [])));
  assert.ok(status.handles <= lebend.size + regionen.value.length + 40, `Kern hält ${status.handles} Handles`);
});

await test("Fehler landen als Meldung, nicht als Absturz", async () => {
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: [] } }, true);
  await starten("bearbeiten.rundung");
  assert.match(meldung.value?.text ?? "", /Erst Kanten auswählen/); // Werkstatt-Wortlaut (ohne Einstellungen gilt die Werkstatt)
  // Noch nicht gebaut: eine nur hier angemeldete Id ohne Ausführung (transform.drehen ist inzwischen gebaut)
  befehlAnmelden({ id: "test.spaeter", name: "Später", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test" });
  await starten("test.spaeter");
  assert.match(meldung.value?.text ?? "", /späteren Schritt/);
});

await test("Polylinie: Dreieck geschlossen → Region; offen mit Enter → keine Region", async () => {
  await bedienen("datei.neu");
  await bedienen("kurven.polylinie", klick([0, 0, 0]), klick([30, 0, 0]), klick([0, 20, 0]), klick([0, 0, 0]));
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  assert.ok(nahe((await k().anfrage("info", { handle: rs[0].handle })).flaeche, 300));
  await bedienen("kurven.polylinie", klick([50, 0, 0]), klick([60, 0, 0]), tippen(5), { art: "fertig" });
  assert.equal(objekte().length, 1, "beide in derselben Skizze");
  const sk = objekte()[0];
  assert.equal(sk.art === "skizze" && sk.modell.elemente.length, 5);
  assert.equal((await regionenAktuell()).length, 1, "offene Linie bildet keine neue Region");
});

await test("Zylinder (Radius 5, Höhe 10) und Kugel (Radius 3)", async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.zylinder", klick([0, 0, 0]), tippen(5), tippen(10));
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, Math.PI * 25 * 10));
  await bedienen("koerper.zylinder", klick([30, 0, 0]), tippen(5), tippen(-4)); // nach unten
  const unten = await weltBox(koerper()[1]);
  assert.ok(nahe(unten.min[2], -4) && nahe(unten.max[2], 0));
  await bedienen("koerper.kugel", klick([60, 0, 0]), tippen(3));
  assert.ok(nahe((await weltBox(koerper()[2])).i.volumen, (4 / 3) * Math.PI * 27, 1e-3));
});

await test("Boolean: Ziel + Werkzeug gewählt, A = Abziehen, Enter → ein Körper", async () => {
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(40, 40), tippen(10));
  await bedienen("koerper.zylinder", klick([20, 20, -1]), tippen(5), tippen(12));
  const [platte, stift] = koerper();
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [platte.id, stift.id], teile: [] } }, true);
  await bedienen("koerper.boolean", { art: "wahl", wert: "abziehen" }, { art: "fertig" });
  assert.equal(koerper().length, 1);
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, 16000 - Math.PI * 25 * 10, 1e-4));
  assert.equal(koerper()[0].id, platte.id, "das Ziel behält seine Id");
});

await test("Messen: Abstand zweier Punkte als Meldung", async () => {
  meldung.value = null;
  const lauf = starten("messen.abstand");
  for (const p of [[0, 0, 0], [3, 4, 0]] as Vec3[]) {
    const f = await warteAuf(() => anforderung.value, "Messpunkt");
    antworten(klick(p));
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "weiter");
  }
  // inzwischen bleibt das Ergebnis stehen (a / Klick / Enter) – Enter beendet
  const ergebnis = await warteAuf(() => anforderung.value, "Ergebnis");
  assert.match(ergebnis.hinweis, /^Abstand 5 mm/);
  antworten({ art: "fertig" });
  await lauf;
  assert.match((meldung.peek() as { text: string } | null)?.text ?? "", /Abstand 5 mm/);
});

await test("Export: 3MF mit einem Objekt je Körper, STL und STEP", async () => {
  const { exportDaten } = await import("../src/werkzeuge/export.ts");
  const { unzipSync, strFromU8 } = await import("fflate");
  await bedienen("koerper.kugel", klick([80, 0, 0]), tippen(4));
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: [] } }, true);
  const modell = strFromU8(unzipSync(await exportDaten("3mf"))["3D/3dmodel.model"]);
  assert.equal((modell.match(/<object /g) ?? []).length, koerper().length);
  assert.equal((modell.match(/<item /g) ?? []).length, koerper().length);
  const stl = await exportDaten("stl");
  assert.equal(stl.length, 84 + 50 * new DataView(stl.buffer, stl.byteOffset).getUint32(80, true));
  assert.ok(new TextDecoder().decode((await exportDaten("step")).slice(0, 12)).startsWith("ISO-10303-21"));
});

await test("drei schnelle Starts → nur der letzte läuft, Abbruch beendet alle", async () => {
  const a = starten("kurven.rechteck");
  const b = starten("kurven.kreis");
  const c = starten("koerper.kugel");
  await warteAuf(() => aktiv.value?.id === "koerper.kugel" && anforderung.value, "Kugel aktiv");
  await schlaf(20);
  assert.equal(aktiv.value?.id, "koerper.kugel");
  abbrechen();
  await Promise.race([Promise.all([a, b, c]), schlaf(2000).then(() => assert.fail("ein Start hängt"))]);
  assert.equal(aktiv.value, null);
  assert.equal(anforderung.value, null);
});

await test("Regionen-Handles überleben schnelle Kurvenänderungen und Aufräumen", async () => {
  await bedienen("datei.neu");
  for (let i = 0; i < 6; i++) await Promise.all([bedienen("kurven.rechteck", klick([i * 15, 0, 0]), tippen(10, 10)), schlaf(i)]);
  await schlaf(100);
  const rs = await regionenAktuell();
  assert.equal(rs.length, 6);
  const { aufraeumenPlanen } = await import("../src/app/zustand.ts");
  aufraeumenPlanen();
  await schlaf(200);
  for (const r of regionen.value) await k().anfrage("info", { handle: r.handle }); // wirft nicht_gefunden, wenn freigegeben
});

await test("Projekt v2: speichern → leeren → öffnen ergibt dieselbe Szene samt Tags und Platzierung", async () => {
  const { projektSchreiben, projektLesen } = await import("../src/app/projekt.ts");
  const { laden } = await import("../src/app/zustand.ts");
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(30, 20), tippen(10));
  const b = koerper()[0];
  const kanten = (await k().anfrage("info", { handle: b.handle })).kanten.filter((e) => nahe(e.mitte[2], 10)).map((e) => e.tag);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [], teile: kanten.map((tag) => ({ objekt: b.id, art: "kante" as const, tag })) } }, true);
  await bedienen("bearbeiten.rundung", tippen(1.5));
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [b.id], teile: [] } }, true);
  await bedienen("transform.verschieben", tippen(5, 6, 0));
  await bedienen("kurven.kreis", klick([50, 0, 0]), tippen(4));
  const ohneHandle = () => JSON.parse(JSON.stringify(objekte().map((o) => ({ ...o, handle: undefined })))); // undefined-Felder zählen nicht
  const vorher = { objekte: ohneHandle(), info: await k().anfrage("info", { handle: koerper()[0].handle }) };
  const datei = await projektSchreiben();
  await bedienen("datei.neu");
  assert.equal(objekte().length, 0);
  const { unzipSync, strFromU8 } = await import("fflate");
  assert.match(strFromU8(unzipSync(datei)["3D/3dmodel.model"]), /<object id="1"/, "Slicer-Netz fehlt");
  laden({ szene: await projektLesen(datei), auswahl: { objekte: [], teile: [] } });
  assert.deepEqual(ohneHandle(), vorher.objekte);
  const nachher = await k().anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(nachher.volumen, vorher.info.volumen, 1e-9));
  assert.deepEqual(nachher.flaechen.map((f) => f.tag), vorher.info.flaechen.map((f) => f.tag), "Tags nach dem Öffnen anders");
  // Beschädigte Datei → verständlicher Fehler
  const teile = unzipSync(datei);
  const shape = Object.keys(teile).find((x) => x.startsWith("Formwerk/shapes/"))!;
  teile[shape] = teile[shape].slice(0, 100);
  const { zipSync } = await import("fflate");
  await assert.rejects(projektLesen(zipSync(teile)), /beschädigt/);
});

await test("Greifen: Zug übernehmen (1 Schritt), Vereinen und Abziehen per Ein-Klick, Auf Bett legen", async () => {
  const { verschiebenUebernehmen } = await import("../src/werkzeuge/transform.ts");
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(20, 20), tippen(10));
  await bedienen("koerper.quader", klick([10, 10, 0]), tippen(20, 20), tippen(10));
  const [a, b] = koerper();
  const vorZug = zustand.value;
  assert.equal(await verschiebenUebernehmen([b.id], [5, -2.5, 0]), true);
  const b2 = koerper().find((o) => o.id === b.id)!;
  // Quader-Erzeuger: Platzierung = Rahmen an der Grundflächen-Mitte (20, 20, 0) – der Zug verschiebt sie um
  // (5, −2,5, 0)
  assert.deepEqual([b.platzierung[12], b.platzierung[13], b.platzierung[14]], [20, 20, 0]);
  assert.deepEqual([b2.platzierung[12], b2.platzierung[13], b2.platzierung[14]], [25, 17.5, 0]);
  rueckgaengig();
  assert.equal(zustand.value, vorZug, "ein Zug = genau ein Rückgängig-Schritt");
  wiederholen();
  // Vereinen: überlappende Quader (20×20×10, um 15/7,5 versetzt) → Volumen analytisch
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [a.id, b.id], teile: [] } }, true);
  await bedienen("koerper.vereinen");
  assert.equal(koerper().length, 1);
  const ueberlapp = (20 - 15) * (20 - 7.5) * 10;
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, 2 * 4000 - ueberlapp));
  rueckgaengig();
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [a.id, b.id], teile: [] } }, true);
  await bedienen("koerper.abziehen");
  assert.ok(nahe((await weltBox(koerper()[0])).i.volumen, 4000 - ueberlapp));
  // Auf Bett legen: angehobener Körper landet auf Z = 0
  await bedienen("datei.neu");
  await bedienen("koerper.quader", klick([0, 0, 0]), tippen(10, 10), tippen(5));
  const c = koerper()[0];
  await verschiebenUebernehmen([c.id], [0, 0, 7]);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [c.id], teile: [] } }, true);
  await bedienen("transform.aufBett");
  assert.ok(nahe((await weltBox(koerper()[0])).min[2], 0));
  // Skizzen wandern mit ihrer Ebene, die Region mit
  await bedienen("kurven.rechteck", klick([30, 0, 0]), tippen(10, 10));
  const kurve = objekte().find((o) => o.art === "skizze")!;
  await verschiebenUebernehmen([kurve.id], [0, 20, 0]);
  const rs = await regionenAktuell();
  assert.ok(nahe((await k().anfrage("info", { handle: rs[0].handle })).min[1], 20), "Region nicht mitverschoben");
});

// ── Bohrungs-Assistent (alle 7 Testvorgaben und die Abnahme) ──────────────────────────────────────────────
// Maße immer aus lochMasse(…, Startzugaben), nie fest kodiert; vor jedem Test die Standard-Vorgaben.
{
  (await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
  const { einstellen, einstellungen } = await import("../src/zustand/einstellungen.ts");
  const { BohrungVorgabenSchema } = await import("../src/daten/schema.ts");
  const { lochMasse, zahl } = await import("../src/daten/normteile.ts");
  const { startZugabe } = await import("../src/daten/startwerte.ts");
  const { strahlTreffer } = await import("../src/werkzeuge/strahl.ts");
  const { schrittName } = await import("../src/app/zustand.ts");
  const { anforderungsTasten, infoZeilen } = await import("../src/befehle/rahmen.ts");
  const { mitObjekt } = await import("../src/szene/szene.ts");
  type LochTyp = Parameters<typeof lochMasse>[1];
  type Koerper = Extract<SzObjekt, { art: "koerper" }>;

  const STANDARD = BohrungVorgabenSchema.parse({});
  const ZUGABE = startZugabe(); // druckerfrei: Startwerte (0,4er), kein Druckerprofil mehr
  const standard = () => {
    einstellen("bohrung", STANDARD);
  };
  const masse = (typ: LochTyp, groesse: Parameters<typeof lochMasse>[0] = "M3") => lochMasse(groesse, typ, { passung: "normal" }, ZUGABE);
  const kegelstumpf = (R: number, r: number, h: number) => ((Math.PI * h) / 3) * (R * R + R * r + r * r);
  const wahl = (gruppe: string, wert: string): Antwort => ({ art: "wahl", gruppe, wert });
  const fertig: Antwort = { art: "fertig" };
  const volumen = async (o: Koerper) => (await k().anfrage("info", { handle: o.handle })).volumen;
  const zeile = (f: Anforderung, name: string) => infoZeilen(f.info).filter((z) => z.name === name).map((z) => z.wert);

  // Platte 40 × 40 × 10 auf dem Bett, mit einem Erzeuger (muss nach dem Bohren weg sein)
  async function platte() {
    standard();
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(40, 40), tippen(10));
    const roh = koerper()[0];
    const p: Koerper = { ...roh, erzeuger: { art: "quader", version: 1, parameter: { breite: 40, tiefe: 40, hoehe: 10 } } };
    uebernehmen("Testzustand", { szene: mitObjekt(zustand.value.szene, p), auswahl: { objekte: [], teile: [] } });
    const i = await k().anfrage("info", { handle: p.handle });
    const oben = i.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99)!;
    const unten = i.flaechen.find((f) => f.ebene && f.ebene.normale[2] < -0.99)!;
    return { p, oben, unten, handle: p.handle };
  }
  const platzieren = (o: Koerper, platzierung: number[]) => {
    const neu = { ...o, platzierung };
    uebernehmen("Testzustand", { szene: mitObjekt(zustand.value.szene, neu), auswahl: { objekte: [], teile: [] } });
    return neu;
  };

  await test("Bohrung 1: M3 Durchgang – Volumen, erzeuger weg, Platzierung, Oberseiten-Tag, eine Zylinderfläche", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const [b] = koerper();
    const rs = masse("durchgang").schaft.d / 2;
    const i = await k().anfrage("info", { handle: b.handle });
    assert.ok(i.gueltig);
    assert.ok(nahe(i.volumen, 16000 - Math.PI * rs * rs * 10), `V ${i.volumen}`);
    assert.equal(b.id, pl.p.id);
    assert.equal(b.erzeuger, undefined, "erzeuger beschreibt den Quader ohne Loch");
    assert.deepEqual(b.platzierung, pl.p.platzierung);
    assert.ok(i.flaechen.some((f) => f.tag === pl.oben.tag && f.typ === "eben"), "Tag der Oberseite überlebt nicht");
    const zyl = i.flaechen.filter((f) => f.typ === "zylinder");
    assert.equal(zyl.length, 1, "genau eine neue Zylinderfläche");
    assert.ok(nahe(zyl[0].achse!.radius, rs));
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Durchgang");
    assert.deepEqual(zustand.value.auswahl.objekte, [b.id]);
    assert.equal(vorschauKoerper.value, null);
    assert.deepEqual(hilfslinien.value, []);
  });

  await test("Bohrung 2: M3 Senkkopf – Kegelsenkung nach DIN 74 + Zugabe", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "senkkopf"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const m = masse("senkkopf");
    const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
    const h = rk - rs;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rs * rs * 10 - (kegelstumpf(rk, rs, h) - Math.PI * rs * rs * h)));
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Senkkopf");
  });

  await test("Bohrung 3: Mutterfalle hier – Sechskantprisma, Tiefe = Mutterhöhe + Zugabe (kein Schichtraster)", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "mutter"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const m = masse("mutter");
    const rs = m.schaft.d / 2;
    const { sw, tiefe: tm } = m.mutter!;
    // ISO 4032 M3: s 5,5 · m 2,4; Zugaben 0,25 (Schlüsselweite) und 0,3 (Tiefe) – wie eingegeben, nicht gerastet
    assert.ok(Math.abs(sw - (5.5 + 0.25)) < 1e-12 && Math.abs(tm - (2.4 + 0.3)) < 1e-12, `sw ${sw} tm ${tm}`);
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rs * rs * 10 - ((Math.sqrt(3) / 2) * sw * sw * tm - Math.PI * rs * rs * tm)));
  });

  await test("Bohrung 4: Opferschicht – Zylinderkopf von unten (zum Bett), Schicht bleibt stehen", async () => {
    const pl = await platte();
    const gesehen = await bedienen("koerper.bohrung", wahl("typ", "zylinderkopf"), klick([20, 20, 0], { objekt: pl.p.id, tag: pl.unten.tag }), fertig);
    const m = masse("zylinderkopf");
    const [rs, rk, tk, s] = [m.schaft.d / 2, m.kopf!.d / 2, m.kopf!.tiefe, ZUGABE.opferschicht];
    const [b] = koerper();
    assert.ok(nahe(await volumen(b), 16000 - Math.PI * rk * rk * tk - Math.PI * rs * rs * (10 - tk - s)));
    assert.ok(zeile(gesehen.at(-1)!, "Hinweis").some((h) => /Opferschicht/.test(h)), "Hinweis Opferschicht fehlt");
    // Strahl von unten durch die Lochmitte: Senkungsgrund (Eintritt), Schicht, Austritt in den Schaft – kein Durchgang
    const netz = await k().anfrage("tessellieren", { handle: b.handle, qualitaet: "anzeige" });
    // Das Netz ist lokal (Quader-Erzeuger: Rahmen an der Grundflächen-Mitte) – Strahl in dessen Lage
    const h = strahlTreffer(netz, anwenden(invers(b.platzierung), [20, 20, -1]), [0, 0, 1]);
    assert.equal(h.length, 2, `Treffer ${JSON.stringify(h.map((x) => [x.t, x.austritt]))}`);
    assert.ok(!h[0].austritt && nahe(h[0].t, 1 + tk, 1e-3) && h[1].austritt && nahe(h[1].t, 1 + tk + s, 1e-3));
  });

  await test("Bohrung 5: Klick daneben → abgelehnt, Lochanzahl gleich, keine Fehler-Meldung; Skript-Punkt ohne Objekt", async () => {
    const pl = await platte();
    const gesehen = await bedienen(
      "koerper.bohrung",
      klick([60, 60, 0]), // aufs Bett neben die Platte
      klick([10, 10, 10], { objekt: pl.p.id, tag: pl.oben.tag }),
      klick([70, 20, 10]), // in die Luft
      klick([30, 30, 10]), // wie „@30,30,10“: Fläche per messen gesucht
      fertig,
    );
    assert.match(gesehen[1].abgelehnt?.grund ?? "", /Daneben/);
    assert.deepEqual(zeile(gesehen[1], "Löcher"), ["0"]);
    assert.equal(gesehen[2].abgelehnt, undefined);
    assert.match(gesehen[3].abgelehnt?.grund ?? "", /Daneben/);
    assert.deepEqual(zeile(gesehen[3], "Löcher"), ["1"]);
    assert.deepEqual(zeile(gesehen[4], "Löcher"), ["2"]);
    // Mit Tag, aber außerhalb der begrenzten Fläche (Skript mit falschem Tag): ebenso abgelehnt
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    antworten(klick([60, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "Ablehnung");
    assert.match(f.abgelehnt?.grund ?? "", /Daneben/);
    abbrechen();
    await lauf;
    assert.notEqual(meldung.value?.art, "fehler");
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 2 * Math.PI * rs * rs * 10));
  });

  await test("Bohrung 6: gedrehter Körper (90° um X) – Loch senkrecht zur Fläche, Tropfen nach oben, Platzierung bleibt", async () => {
    const pl = await platte();
    const RX90 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 5, 0, 0, 1]; // lokal Z → Welt −Y, lokal Y → Welt Z; +5 in X
    const gedreht = platzieren(pl.p, RX90);
    // Mitte der Oberseite lokal (0, 0, 10) (Quader-Erzeuger: Grundflächen-Mitte im Ursprung) → Welt (5, −10, 0);
    // waagerechte Achse → Tropfen automatisch
    await bedienen("koerper.bohrung", klick([5, -10, 0], { objekt: gedreht.id, tag: pl.oben.tag }), fertig);
    const [b] = koerper();
    assert.deepEqual(b.platzierung, RX90);
    const rs = masse("durchgang").schaft.d / 2;
    const i = await k().anfrage("info", { handle: b.handle });
    assert.ok(i.gueltig);
    assert.ok(nahe(i.volumen, 16000 - (0.75 * Math.PI + 1) * rs * rs * 10), `V ${i.volumen}`);
    const zyl = i.flaechen.find((f) => f.typ === "zylinder")!;
    assert.ok(Math.abs(Math.abs(zyl.achse!.richtung[2]) - 1) < 1e-6, "Lochachse nicht senkrecht zur angeklickten Fläche");
    // Achse durch lokal (0, 0): Punkt auf der Achse muss auf der lokalen Z-Achse liegen
    assert.ok(Math.hypot(zyl.achse!.punkt[0], zyl.achse!.punkt[1]) < 1e-6);
    // Tropfenspitze zeigt nach Welt-Z = lokal +Y: dort Luft, gegenüber Material
    const netz = await k().anfrage("tessellieren", { handle: b.handle, qualitaet: "anzeige" });
    assert.equal(strahlTreffer(netz, [0, 1.2 * rs, -1], [0, 0, 1]).length, 0, "Spitze zeigt nicht nach oben");
    assert.equal(strahlTreffer(netz, [0, -1.2 * rs, -1], [0, 0, 1]).length, 2);
  });

  await test("Bohrung 7: ungleichmäßige Matrix → klare Ablehnung, Körper unverändert", async () => {
    const pl = await platte();
    const gestreckt = platzieren(pl.p, [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const vorher = zustand.value;
    const lauf = starten("koerper.bohrung");
    const f = await warteAuf(() => anforderung.value, "Bohrung");
    antworten(klick([0, 0, 10], { objekt: gestreckt.id, tag: pl.oben.tag })); // lokal (0, 0, 10) = Mitte der Oberseite
    const g = await warteAuf(() => anforderung.value !== f && anforderung.value, "Ablehnung");
    assert.match(g.abgelehnt?.grund ?? "", /ungleichmäßig skaliert/);
    assert.deepEqual(zeile(g, "Löcher"), ["0"]);
    abbrechen();
    assert.equal((await lauf).status, "abgebrochen");
    assert.equal(zustand.value, vorher);
    assert.equal(koerper()[0].handle, pl.handle);
  });

  await test("Bohrung: Mutterfalle gegenüber – Sechskant an der Unterseite, zum Bett mit Opferschicht", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "mutter"), wahl("seite", "gegenueber"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const m = masse("mutter");
    const rs = m.schaft.d / 2;
    const { sw, tiefe: tm } = m.mutter!;
    const i = await k().anfrage("info", { handle: koerper()[0].handle });
    // Die Tasche öffnet zum Bett: eine Schicht über ihr bleibt stehen, der Schaft endet davor
    assert.ok(nahe(i.volumen, 16000 - Math.PI * rs * rs * (10 - tm - ZUGABE.opferschicht) - (Math.sqrt(3) / 2) * sw * sw * tm), `V ${i.volumen}`);
    const flaeche = (tag: number) => i.flaechen.find((f) => f.tag === tag)!.flaeche;
    assert.ok(nahe(flaeche(pl.oben.tag), 1600 - Math.PI * rs * rs, 1e-3), "Oberseite: nur der Schaft");
    assert.ok(nahe(flaeche(pl.unten.tag), 1600 - (Math.sqrt(3) / 2) * sw * sw), "Unterseite: Sechskant");
    // Gegenüber geht nur durch: mit getippter Tiefe ist die Option gesperrt und wird abgelehnt
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    for (const a of [wahl("seite", "hier"), tippen(5), wahl("seite", "gegenueber")]) {
      antworten(a);
      f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
    }
    assert.match(f.abgelehnt?.grund ?? "", /Nur bei durchgehender Bohrung/);
    abbrechen();
    assert.equal((await lauf).status, "abgebrochen");
  });

  await test("Bohrung: Sackloch mit gemerkter Gegenseite – es gilt „hier“, die Wahl bleibt gemerkt", async () => {
    const pl = await platte();
    einstellen("bohrung", { ...STANDARD, typ: "mutter", seite: "gegenueber" });
    const g = await bedienen("koerper.bohrung", tippen(6), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    assert.equal(g[1].abgelehnt, undefined, g[1].abgelehnt?.grund);
    assert.equal(g[1].gruppen!.find((x) => x.id === "seite")!.optionen.find((o) => o.an)!.wert, "hier");
    const m = masse("mutter");
    const rs = m.schaft.d / 2;
    const { sw, tiefe: tm } = m.mutter!;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - (Math.sqrt(3) / 2) * sw * sw * tm - Math.PI * rs * rs * (6 - tm)));
    assert.equal(einstellungen.value.bohrung.seite, "gegenueber", "die Wahl für durchgehende Löcher ging verloren");
  });

  await test("Bohrung: Vorschau (neueste gewinnt) wird übernommen; Abbruch räumt Vorschau, Linien und Kern auf", async () => {
    const pl = await platte();
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    for (const [x, y] of [[8, 20], [20, 20], [32, 20]]) {
      antworten(klick([x, y, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
      f = await warteAuf(() => anforderung.value !== f && anforderung.value, "nächster Ort");
    }
    const vorschau = await warteAuf(() => vorschauKoerper.value, "Vorschau");
    await schlaf(50);
    const { vorschauMatrix, vorschauErsetzt } = await import("../src/app/hilfen.ts");
    assert.deepEqual(vorschauMatrix.value, pl.p.platzierung);
    assert.equal(vorschauErsetzt.value, null, "Ziel ausgeblendet – weitere Klicks träfen es nicht mehr");
    assert.ok(hilfslinien.value.length >= 3 * 7, "Drahtmodell der Werkzeuge fehlt"); // je Loch 2 Querschnitte + 4 Mantellinien + Achse
    const neueste = vorschauKoerper.value;
    antworten(fertig);
    await lauf;
    assert.ok(vorschau);
    assert.equal(koerper()[0].handle, neueste, "fertige Vorschau nicht übernommen, sondern neu gerechnet");
    // Abbruch mit Vorschau (Tropfen: Kurven und Regionen als Zwischen-Handles)
    const vorher = zustand.value;
    const lauf2 = starten("koerper.bohrung");
    f = await warteAuf(() => anforderung.value, "Bohrung");
    antworten(wahl("tropfen", "an"));
    f = await warteAuf(() => anforderung.value !== f && anforderung.value, "Tropfen an");
    antworten(klick([10, 30, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    await warteAuf(() => vorschauKoerper.value && vorschauKoerper.value !== neueste, "Vorschau Tropfen");
    abbrechen();
    assert.equal((await lauf2).status, "abgebrochen");
    assert.equal(zustand.value, vorher);
    assert.equal(vorschauKoerper.value, null);
    assert.deepEqual(hilfslinien.value, []);
    await schlaf(200);
    const status = await k().anfrage("status", {});
    const lebend = new Set([...zustand.value.szene.objekte.values()].flatMap((o) => ("handle" in o ? [o.handle] : [])));
    assert.ok(status.handles <= lebend.size + regionen.value.length + 40, `Kern hält ${status.handles} Handles`);
  });

  await test("Bohrung: 4 Orte = ein Verlaufsschritt, Rückgängig stellt den Körper her", async () => {
    const pl = await platte();
    const orte = [[10, 10], [30, 10], [10, 30], [30, 30]].map(([x, y]) => klick([x, y, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    const vorher = zustand.value;
    const gesehen = await bedienen("koerper.bohrung", ...orte, fertig);
    assert.doesNotThrow(() => anforderungsTasten(gesehen.at(-1)!), "Tasten mit gesetzten Löchern (⌫)");
    assert.equal(schrittName.value.zurueck, "Bohrung 4× M3 Durchgang");
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 4 * Math.PI * rs * rs * 10));
    rueckgaengig();
    assert.equal(zustand.value, vorher, "ein Rückgängig = vor der Bohrung");
    assert.equal(koerper()[0].handle, pl.handle);
    assert.ok(nahe(await volumen(koerper()[0]), 16000));
    // ⌫ und Klick auf ein gesetztes Loch nehmen Orte weg
    await bedienen("koerper.bohrung", ...orte.slice(0, 3), { art: "wahl", wert: "zurueck" }, klick([10.5, 10, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Durchgang");
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rs * rs * 10));
  });

  await test("Bohrung: Senkung nachträglich – Fang auf die Mitte eines vorhandenen Lochs", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    await bedienen("koerper.bohrung", wahl("groesse", "M4"), wahl("typ", "senkkopf"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag, fang: "Zentrum" }), fertig);
    const m = lochMasse("M4", "senkkopf", { passung: "normal" }, ZUGABE);
    const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
    const h = rk - rs;
    const i = await k().anfrage("info", { handle: koerper()[0].handle });
    assert.ok(i.gueltig);
    assert.ok(nahe(i.volumen, 16000 - Math.PI * rs * rs * 10 - (kegelstumpf(rk, rs, h) - Math.PI * rs * rs * h)), `V ${i.volumen}`);
  });

  // Antwort geben und auf die nächste Frage warten (Ablehnung = neue Frage mit `abgelehnt`)
  const weiter = async (f: Anforderung, a: Antwort) => {
    antworten(a);
    return await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
  };

  // Senkung auf das Deckel-Loch einer geschlossenen Kiste. Der Zeiger liegt beim Fang
  // „Zentrum“ IM Loch: getroffen sind Bett, Lochwand oder Kreiskante – jede Variante muss den Ort finden, und
  // „durch Wand“ heißt der 2-mm-Deckel, nicht der Boden darunter.
  await test("Bohrung: Senkung nachträglich im Hohlkörper – jede Treffervariante, Boden bleibt heil", async () => {
    standard();
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(40, 40), tippen(20));
    await bedienen("koerper.quader", klick([2, 2, 0]), tippen(36, 36), tippen(16));
    const [aussen, innen0] = koerper();
    const innen = platzieren(innen0, matMal(verschiebung([0, 0, 2]), innen0.platzierung)); // 2 mm angehoben
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [aussen.id, innen.id], teile: [] } }, true);
    await bedienen("koerper.boolean", { art: "wahl", wert: "abziehen" }, fertig);
    const kiste = koerper()[0];
    const i0 = await k().anfrage("info", { handle: kiste.handle });
    assert.ok(nahe(i0.volumen, 40 * 40 * 20 - 36 * 36 * 16), `Kiste V ${i0.volumen}`);
    const deckel = i0.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && Math.abs(f.ebene.ursprung[2] - 20) < 1e-6)!;
    await bedienen("koerper.bohrung", klick([20, 20, 20], { objekt: kiste.id, tag: deckel.tag }), fertig);
    const rs = masse("durchgang").schaft.d / 2;
    const gelocht = koerper()[0];
    const i1 = await k().anfrage("info", { handle: gelocht.handle });
    assert.ok(nahe(i1.volumen, i0.volumen - Math.PI * rs * rs * 2), "Deckel-Loch");
    const zyl = i1.flaechen.find((f) => f.typ === "zylinder")!;
    const kreis = i1.kanten.find((x) => x.kreis && Math.abs(x.kreis.mitte[2] - 20) < 1e-6)!;
    const m = masse("senkkopf");
    const [rk, rsk] = [m.kopf!.d / 2, m.schaft.d / 2];
    assert.equal(rsk, rs, "Senkkopf-Schaft wie das vorhandene Loch (sonst rechnet die Erwartung falsch)");
    const senkung = kegelstumpf(rk, rs, rk - rs) - Math.PI * rs * rs * (rk - rs);
    const vorher = zustand.value;
    for (const [name, extra] of [
      ["Bett (kein Objekt)", { fang: "Zentrum" }],
      ["Lochwand", { objekt: gelocht.id, tag: zyl.tag, fang: "Zentrum" }],
      ["Kreiskante", { objekt: gelocht.id, tag: kreis.tag, fang: "Zentrum" }],
      ["Deckel", { objekt: gelocht.id, tag: deckel.tag, fang: "Zentrum" }],
    ] as const) {
      const g = await bedienen("koerper.bohrung", wahl("typ", "senkkopf"), klick([20, 20, 20], extra), fertig);
      assert.equal(g[2].abgelehnt, undefined, `${name}: ${g[2].abgelehnt?.grund}`);
      assert.deepEqual(zeile(g[2], "Ende"), ["durch die Wand (2 mm)"], name);
      const b = koerper()[0];
      assert.ok(nahe(await volumen(b), i1.volumen - senkung), `${name}: ΔV ${i1.volumen - (await volumen(b))} statt ${senkung}`);
      const netz = await k().anfrage("tessellieren", { handle: b.handle, qualitaet: "anzeige" });
      assert.equal(strahlTreffer(netz, [20, 20, -1], [0, 0, 1]).length, 2, `${name}: Boden durchbohrt`); // Boden rein und raus, dann durchs Deckel-Loch
      rueckgaengig();
      assert.equal(zustand.value, vorher);
    }
    // Sackloch über dem Loch, tiefer als der Deckel: durchgehend durch den Deckel – nicht 5 mm in die Kiste
    const g = await bedienen("koerper.bohrung", wahl("typ", "senkkopf"), tippen(5), klick([20, 20, 20], { fang: "Zentrum" }), fertig);
    assert.deepEqual(zeile(g[3], "Ende"), ["durch die Wand (2 mm)"]);
    assert.ok(nahe(await volumen(koerper()[0]), i1.volumen - senkung));
  });

  // Fang auf den Kreis am Fuß eines Zapfens: die Fläche ist an der Mitte verdeckt – ablehnen statt unter den Zapfen
  // zu bohren. Der Kreis oben auf dem Zapfen ist ein gewöhnlicher Ort.
  await test("Bohrung: Fang Zentrum am Fuß eines Zapfens → abgelehnt, oben auf dem Zapfen → Ort", async () => {
    const pl = await platte();
    await bedienen("koerper.zylinder", klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(4), tippen(5));
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: koerper().map((o) => o.id), teile: [] } }, true);
    await bedienen("koerper.boolean", { art: "wahl", wert: "vereinen" }, fertig);
    assert.equal(koerper().length, 1);
    const b = koerper()[0];
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    f = await weiter(f, klick([20, 20, 10], { objekt: b.id, tag: pl.oben.tag, fang: "Zentrum" }));
    assert.match(f.abgelehnt?.grund ?? "", /Daneben/);
    assert.deepEqual(zeile(f, "Löcher"), ["0"]);
    f = await weiter(f, klick([20, 20, 15], { fang: "Zentrum" }));
    assert.equal(f.abgelehnt, undefined, f.abgelehnt?.grund);
    assert.deepEqual(zeile(f, "Ende"), ["durch die Wand (15 mm)"]);
    abbrechen();
    assert.equal((await lauf).status, "abgebrochen");
  });

  // Eine abgelehnte Tiefe bleibt nicht stehen; Meldung und Prüfung nennen dieselbe Grenze
  await test("Bohrung: zu kurze Tiefe für den Einsatz → abgelehnt, Zustand unverändert, Grenze = Einsatzlänge", async () => {
    const m = masse("einschmelz", "M4");
    const { laenge, d, tiefe: te } = m.einsatz!;
    let pl = await platte();
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    for (const a of [wahl("groesse", "M4"), wahl("typ", "einschmelz"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag })]) f = await weiter(f, a);
    f.beiEingabe?.([7]);
    f = await weiter(f, tippen(7));
    assert.match(f.abgelehnt?.grund ?? "", new RegExp(`mindestens ${zahl(laenge)} mm`));
    assert.equal(f.felder[0].wert, undefined, "abgelehnte Tiefe steht im Feld");
    assert.equal(f.felder[0].platzhalter, "durch");
    assert.deepEqual(zeile(f, "Fehler"), []);
    assert.deepEqual(zeile(f, "Ende").map((x) => x.split(" (")[0]), ["durch die Wand"]);
    antworten(fertig);
    assert.equal((await lauf).status, "fertig");
    assert.equal(schrittName.value.zurueck, "Bohrung M4 Einschmelzmutter");
    // Zwischen Einsatzlänge und empfohlener Tasche: geht (Einsatzloch über die ganze Tiefe)
    const t = Math.round(((laenge + te) / 2) * 10) / 10;
    assert.ok(laenge < t && t < te, `${laenge} < ${t} < ${te}`);
    pl = await platte();
    await bedienen("koerper.bohrung", wahl("groesse", "M4"), wahl("typ", "einschmelz"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(t));
    const [re, fa] = [d / 2, m.fase];
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - kegelstumpf(re + fa, re, fa) - Math.PI * re * re * (t - fa)));
  });

  // Die Kegelsenkung läuft vor der Fläche nur 0,1 mm weiter – eine Rippe
  // 0,3 mm neben dem Senkungsrand bleibt unberührt (mit 0,5 mm Überstand fräste der Kegel eine Kerbe hinein)
  await test("Bohrung: Senkung neben einer Rippe – keine Kerbe vor der Fläche", async () => {
    standard();
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(40, 40), tippen(10));
    await bedienen("koerper.quader", klick([24, 0, 0]), tippen(4, 40), tippen(20));
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: koerper().map((o) => o.id), teile: [] } }, true);
    await bedienen("koerper.boolean", { art: "wahl", wert: "vereinen" }, fertig);
    const b0 = koerper()[0];
    const i0 = await k().anfrage("info", { handle: b0.handle });
    const oben = i0.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && Math.abs(f.ebene.ursprung[2] - 10) < 1e-6)!;
    const rippe = (i: typeof i0) => i.flaechen.filter((f) => f.ebene && f.ebene.normale[0] < -0.99 && Math.abs(f.ebene.ursprung[0] - 24) < 1e-6);
    assert.equal(rippe(i0).length, 1);
    const m = masse("senkkopf");
    const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
    await bedienen("koerper.bohrung", wahl("typ", "senkkopf"), klick([24 - rk - 0.3, 20, 10], { objekt: b0.id, tag: oben.tag }), fertig);
    const i1 = await k().anfrage("info", { handle: koerper()[0].handle });
    const loch = Math.PI * rs * rs * 10 + kegelstumpf(rk, rs, rk - rs) - Math.PI * rs * rs * (rk - rs);
    assert.ok(nahe(i0.volumen - i1.volumen, loch, 1e-5), `ΔV ${i0.volumen - i1.volumen} statt ${loch}`);
    assert.deepEqual(rippe(i1).map((f) => f.flaeche.toFixed(4)), [rippe(i0)[0].flaeche.toFixed(4)], "Rippenwand angefräst");
    assert.equal(i1.flaechen.filter((f) => f.typ === "kegel").length, i0.flaechen.filter((f) => f.typ === "kegel").length + 1, "nur die eine Senkung");
  });

  // Getippte, nicht bestätigte Tiefe übersteht den nächsten Klick (die Vorschau zeigte sie
  // schon); der Hinweis wechselt mit der Lochzahl nicht (er setzte das Feld zurück); der Platzhalter sagt, was ein
  // leeres Feld + Enter bohrt
  await test("Bohrung: getippte Tiefe gilt beim Weiterklicken, Platzhalter nach Zustand", async () => {
    const pl = await platte();
    const lauf = starten("koerper.bohrung");
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    f.beiEingabe?.([6]); // getippt vor dem ersten Klick, ohne Enter
    f = await weiter(f, klick([10, 10, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    assert.equal(f.felder[0].wert, 6);
    assert.equal(f.felder[0].platzhalter, "Sackloch 6");
    const hinweis1 = f.hinweis;
    f.beiEingabe?.([4]); // nach dem ersten Klick geändert, wieder ohne Enter
    f = await weiter(f, klick([30, 30, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    assert.equal(f.hinweis, hinweis1, "Hinweis wechselt mit der Lochzahl");
    assert.deepEqual(zeile(f, "Löcher"), ["2"]);
    assert.equal(f.felder[0].wert, 4);
    assert.deepEqual(zeile(f, "Ende"), ["Sackloch 4 mm (4 mm beim ersten Loch)"]);
    f.beiEingabe?.([null]); // Feld geleert: es bleibt bei 4 (das sagt der Platzhalter)
    f = await weiter(f, klick([10, 30, 10], { objekt: pl.p.id, tag: pl.oben.tag }));
    assert.equal(f.felder[0].wert, 4);
    antworten(fertig);
    assert.equal((await lauf).status, "fertig");
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 3 * Math.PI * rs * rs * 4));
  });

  await test("Bohrung: Sackloch – Tiefe tippen, dann Ort, Enter", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", tippen(6), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const rs = masse("durchgang").schaft.d / 2;
    const [b] = koerper();
    assert.ok(nahe(await volumen(b), 16000 - Math.PI * rs * rs * 6));
    const unten = (await k().anfrage("info", { handle: b.handle })).flaechen.find((f) => f.tag === pl.unten.tag)!;
    assert.ok(nahe(unten.flaeche, 1600), "Boden ist durchbohrt");
  });

  await test("Bohrung: Kreise als Orte – Mittelpunkte, Kreise im selben Schritt weg; „Kreise behalten“", async () => {
    const pl = await platte();
    for (const [x, y] of [[10, 10], [30, 25]]) await bedienen("kurven.kreis", klick([x, y, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(2));
    // beide Kreise liegen in derselben Skizze der Oberseite; gewählt wird die Skizze
    const kreise = objekte().filter((o) => o.art === "skizze").map((o) => o.id);
    assert.equal(kreise.length, 1);
    assert.equal(skizzenKreise(kreise[0]), 2);
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: kreise, teile: [] } }, true);
    const vorher = zustand.value;
    const gesehen = await bedienen("koerper.bohrung", fertig);
    assert.deepEqual(zeile(gesehen[0], "Löcher"), ["2"]);
    assert.ok(gesehen[0].gruppen?.some((g) => g.id === "kreise"), "Gruppe „Kreise“ fehlt");
    assert.doesNotThrow(() => anforderungsTasten(gesehen[0]));
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 2 * Math.PI * rs * rs * 10));
    assert.equal(objekte().filter((o) => o.art === "skizze").length, 0, "Kreise nicht entfernt (samt der leeren Skizze)");
    // Löcher sitzen in den Kreismitten: Strahl durch die Mitte trifft nichts
    const netz = await k().anfrage("tessellieren", { handle: koerper()[0].handle, qualitaet: "anzeige" });
    assert.equal(strahlTreffer(netz, [30, 25, 11], [0, 0, -1]).length, 0);
    rueckgaengig();
    assert.equal(zustand.value, vorher, "Kreise und Körper in einem Schritt zurück");
    await bedienen("koerper.bohrung", wahl("kreise", "behalten"), fertig);
    assert.equal(skizzenKreise(kreise[0]), 2, "„Kreise behalten“ hat sie entfernt");
    // Sperre: aus einer gesperrten Skizze wird gebohrt, ihre Kreise bleiben
    rueckgaengig();
    const sk = zustand.value.szene.objekte.get(kreise[0])!;
    uebernehmen("Sperren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...sk, gesperrt: true }) });
    const gesperrt = zustand.value.szene.objekte.get(kreise[0]);
    await bedienen("koerper.bohrung", fertig);
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 2 * Math.PI * rs * rs * 10), "gebohrt");
    assert.equal(zustand.value.szene.objekte.get(kreise[0]), gesperrt, "gesperrte Skizze unverändert");
  });

  await test("Bohrung: Einschmelzmutter M3 (ruthex) – durch und als Sackloch", async () => {
    const m = masse("einschmelz");
    assert.equal(m.einsatz!.quelle, "ruthex M3×5,7");
    const [re, rs, te, f] = [m.einsatz!.d / 2, m.schaft.d / 2, m.einsatz!.tiefe, m.fase];
    const tasche = kegelstumpf(re + f, re, f) + Math.PI * re * re * (te - f);
    let pl = await platte();
    const gesehen = await bedienen("koerper.bohrung", wahl("typ", "einschmelz"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    assert.ok(zeile(gesehen.at(-1)!, "Einsatz").some((z) => z.includes("ruthex M3×5,7")), "Norm-Quelle fehlt in der Info");
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - tasche - Math.PI * rs * rs * (10 - te)));
    pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "einschmelz"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(8)); // Zahl + Enter übernimmt
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Einschmelzmutter");
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - tasche - Math.PI * rs * rs * (8 - te)));
  });

  await test("Bohrung: letzte Wahl gemerkt (M4 Senkkopf), Tasche zu tief → abgelehnt statt Fehler", async () => {
    const pl = await platte();
    await bedienen("koerper.bohrung", wahl("groesse", "M4"), wahl("typ", "senkkopf"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    assert.equal(einstellungen.value.bohrung.groesse, "M4");
    assert.equal(einstellungen.value.bohrung.typ, "senkkopf");
    const lauf = starten("koerper.bohrung");
    const f = await warteAuf(() => anforderung.value, "Bohrung");
    const an = (g: string) => f.gruppen?.find((x) => x.id === g)?.optionen.find((o) => o.an)?.wert;
    assert.equal(an("groesse"), "M4");
    assert.equal(an("typ"), "senkkopf");
    abbrechen();
    await lauf;
    // Einschmelz M8 (Tasche 13,5) in 10 mm Wand: der Klick wird abgelehnt
    standard();
    const ort = klick([10, 10, 10], { objekt: koerper()[0].id, tag: pl.oben.tag });
    const g = await bedienen("koerper.bohrung", wahl("groesse", "M8"), wahl("typ", "einschmelz"), ort, wahl("groesse", "M3"), ort, fertig);
    assert.match(g[3].abgelehnt?.grund ?? "", /kürzer als der Einsatz/);
    assert.notEqual(meldung.value?.art, "fehler");
  });

  // druckerfrei: Was das Druckerprofil lieferte, sind Felder im Abschnitt „Zugaben“ (Startwerte 0,4er, gemerkt in den
  // Bohrungs-Vorgaben); „Zugaben aus (Normmaß)“ bohrt die Normtabelle (ISO 273 mittel M3 = 3,4)
  await test("Bohrung: Zugaben als Felder – Loch 0,4 gilt sofort und bleibt gemerkt; ungültig abgelehnt; „Zugaben aus“ = Normmaß", async () => {
    let pl = await platte();
    const ort = () => klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag });
    const g = await bedienen("koerper.bohrung", { art: "feld", feld: "zugabeLoch", wert: 3 }, { art: "feld", feld: "zugabeLoch", wert: 0.4 }, ort(), fertig);
    const feld0 = g[0].felder.find((f) => f.id === "zugabeLoch")!;
    assert.equal(feld0.abschnitt, "Zugaben");
    assert.equal(feld0.startwert, 0.2, "Startwert 0,2 (0,4er)");
    assert.equal(feld0.wert, 0.2);
    assert.match(g[1].abgelehnt?.grund ?? "", /Loch.*über dem größten Wert 2/);
    assert.equal(g[2].felder.find((f) => f.id === "zugabeLoch")!.wert, 0.4);
    const rs = (3.4 + 0.4) / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rs * rs * 10), "Ø 3,4 + 0,4");
    assert.equal(einstellungen.value.bohrung.zugabe.loch, 0.4, "Zugabe nicht gemerkt");
    assert.ok(zeile(g.at(-1)!, "Zugaben").length === 0, "Zugaben an: keine Zeile „aus“");
    // Zugaben aus: Normmaß, Zeile in der Info, Schalter gemerkt
    pl = await platte();
    const g2 = await bedienen("koerper.bohrung", { art: "feld", feld: "zugabenAus", wert: true }, ort(), fertig);
    assert.match(zeile(g2.at(-1)!, "Zugaben")[0] ?? "", /^aus – Normmaße/);
    const r0 = 3.4 / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * r0 * r0 * 10), "Normmaß 3,4");
    assert.equal(einstellungen.value.bohrung.zugabenAus, true);
    standard();
  });

  // Geschlossene Kiste 40 × 40 × 20 mit Wandstärke w ringsum (Quader minus innerer Quader)
  async function kiste(w: number) {
    standard();
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), tippen(40, 40), tippen(20));
    await bedienen("koerper.quader", klick([w, w, 0]), tippen(40 - 2 * w, 40 - 2 * w), tippen(20 - 2 * w));
    const [aussen, innen0] = koerper();
    const innen = platzieren(innen0, matMal(verschiebung([0, 0, w]), innen0.platzierung)); // um die Wand angehoben
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [aussen.id, innen.id], teile: [] } }, true);
    await bedienen("koerper.boolean", { art: "wahl", wert: "abziehen" }, fertig);
    const b = koerper()[0];
    const i = await k().anfrage("info", { handle: b.handle });
    assert.ok(nahe(i.volumen, 40 * 40 * 20 - (40 - 2 * w) ** 2 * (20 - 2 * w)), `Kiste V ${i.volumen}`);
    const deckel = i.flaechen.find((f) => f.ebene && f.ebene.normale[2] > 0.99 && Math.abs(f.ebene.ursprung[2] - 20) < 1e-6)!;
    return { b, V: i.volumen, ort: klick([20, 20, 20], { objekt: b.id, tag: deckel.tag }) };
  }

  // „Durch alles“ quert im Hohlkörper zwei Wände – jede Tasche muss in IHRE Wand
  // passen (vorher nur gegen die ganze Achse geprüft: Kopf, Mutter und Einsatz brachen still in den Hohlraum durch)
  await test("Bohrung: „Durch alles“ im Hohlkörper – Taschen tiefer als ihre Wand abgelehnt, Durchgang durch beide Wände", async () => {
    const ki = await kiste(2);
    const vorher = zustand.value;
    for (const [name, optionen, grund] of [
      ["Zylinderkopf", [wahl("typ", "zylinderkopf")], /Kopfsenkung .* Wand an der Fläche \(2 mm\)/],
      ["Mutterfalle hier", [wahl("typ", "mutter")], /Mutterfalle .* Wand an der Fläche \(2 mm\)/],
      ["Mutterfalle gegenüber", [wahl("typ", "mutter"), wahl("seite", "gegenueber")], /Mutterfalle .* Wand am Austritt \(2 mm\)/],
      ["Zylinderkopf mit Mutter", [wahl("typ", "zylinderkopf"), wahl("mutter", "mit")], /Kopfsenkung .* Wand an der Fläche/],
      ["Einsatz gegenüber", [wahl("typ", "einschmelz"), wahl("seite", "gegenueber")], /Einsatz .* länger als die Wand am Austritt \(2 mm\)/],
    ] as const) {
      const lauf = starten("koerper.bohrung");
      let f = await warteAuf(() => anforderung.value, "Bohrung");
      for (const a of [...optionen, wahl("ende", "alles"), ki.ort]) f = await weiter(f, a);
      assert.match(f.abgelehnt?.grund ?? "", grund, `${name}: ${f.abgelehnt?.grund}`);
      assert.deepEqual(zeile(f, "Löcher"), ["0"], name);
      assert.ok(!zeile(f, "Hinweis").some((h) => /Opferschicht \d/.test(h)), `${name}: Opferschicht-Hinweis ohne Loch`);
      abbrechen();
      assert.equal((await lauf).status, "abgebrochen");
      assert.equal(zustand.value, vorher, name);
      standard();
    }
    // Ohne Taschen: durch Deckel und Boden; „durch Wand“ (Standard) nur durch den Deckel
    const rs = masse("durchgang").schaft.d / 2;
    const g = await bedienen("koerper.bohrung", wahl("ende", "alles"), ki.ort, fertig);
    assert.deepEqual(zeile(g[2], "Ende"), ["durch alles (20 mm)"]);
    assert.ok(nahe(await volumen(koerper()[0]), ki.V - 2 * Math.PI * rs * rs * 2));
    const netz = await k().anfrage("tessellieren", { handle: koerper()[0].handle, qualitaet: "anzeige" });
    assert.equal(strahlTreffer(netz, [20, 20, -1], [0, 0, 1]).length, 0, "Boden nicht durchbohrt");
    rueckgaengig();
    standard();
    await bedienen("koerper.bohrung", ki.ort, fertig);
    assert.ok(nahe(await volumen(koerper()[0]), ki.V - Math.PI * rs * rs * 2));
    rueckgaengig();
    // Kegelsenkung M3 (rk − rs < 2 mm) passt in den Deckel: durch beide Wände, Senkung nur oben
    standard();
    const g2 = await bedienen("koerper.bohrung", wahl("typ", "senkkopf"), wahl("ende", "alles"), ki.ort, fertig);
    assert.equal(g2[3].abgelehnt, undefined, g2[3].abgelehnt?.grund);
    const m = masse("senkkopf");
    const [rk, h] = [m.kopf!.d / 2, m.kopf!.d / 2 - rs];
    assert.ok(h < 2);
    assert.ok(nahe(ki.V - (await volumen(koerper()[0])), kegelstumpf(rk, rs, h) - Math.PI * rs * rs * h + 2 * Math.PI * rs * rs * 2, 1e-5));
  });

  await test("Bohrung: „Durch alles“ im Hohlkörper – Kopf im Deckel, Mutter im Boden (je 5 mm), Opferschicht nur mit Wand", async () => {
    const m = lochMasse("M3", "zylinderkopf", { passung: "normal", mitMutter: true }, ZUGABE);
    const [rs, rk, tk, s] = [m.schaft.d / 2, m.kopf!.d / 2, m.kopf!.tiefe, ZUGABE.opferschicht];
    const { sw, tiefe: tm } = m.mutter!;
    const sechskant = (Math.sqrt(3) / 2) * sw * sw * tm;
    let ki = await kiste(5);
    const g = await bedienen("koerper.bohrung", wahl("typ", "zylinderkopf"), wahl("mutter", "mit"), wahl("ende", "alles"), ki.ort, fertig);
    assert.equal(g[4].abgelehnt, undefined, g[4].abgelehnt?.grund);
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Zylinderkopf mit Mutter");
    assert.ok(zeile(g[4], "Hinweis").some((h) => /^Opferschicht \d/.test(h)), "Mutter zeigt zum Bett: Opferschicht");
    // Deckel: Kopf + Schaft; Boden: Schaft bis zur Schicht, Schicht, Sechskant
    const loch = Math.PI * rk * rk * tk + Math.PI * rs * rs * (5 - tk) + Math.PI * rs * rs * (5 - tm - s) + sechskant;
    const b = koerper()[0];
    assert.ok(nahe(ki.V - (await volumen(b)), loch, 1e-5), `ΔV ${ki.V - (await volumen(b))} statt ${loch}`);
    // Neben dem Schaft, innerhalb von Kopf und Sechskant, von unten: Boden ab der Mutter, Deckel bis zum Kopf
    const netz = await k().anfrage("tessellieren", { handle: b.handle, qualitaet: "anzeige" });
    const h = strahlTreffer(netz, [20 + rs + 0.4, 20, -1], [0, 0, 1]).map((x) => x.t);
    assert.equal(h.length, 4, `Treffer ${h}`);
    [1 + tm, 6, 16, 21 - tk].forEach((t, i) => assert.ok(nahe(h[i], t, 1e-3), `Treffer ${i}: ${h[i]} statt ${t}`));
    // Wand 2,9 mm: die Mutter (2,4 + 0,3 = 2,7) passt, für die Opferschicht (0,2) bleibt keine Wand – weggelassen wie in lochAufbau
    ki = await kiste(2.9);
    const g2 = await bedienen("koerper.bohrung", wahl("typ", "mutter"), wahl("seite", "gegenueber"), wahl("ende", "alles"), ki.ort, fertig);
    const mm = masse("mutter");
    assert.equal(mm.mutter!.tiefe, tm);
    assert.ok(zeile(g2[4], "Hinweis").includes("Opferschicht weggelassen – die Wand unter der Tasche ist dünner als eine Schicht"), zeile(g2[4], "Hinweis").join(" | "));
    assert.ok(!zeile(g2[4], "Hinweis").some((x) => /^Opferschicht \d/.test(x)));
    const loch2 = Math.PI * mm.schaft.d ** 2 / 4 * (2.9 + 2.9 - mm.mutter!.tiefe) + (Math.sqrt(3) / 2) * mm.mutter!.sw ** 2 * mm.mutter!.tiefe;
    assert.ok(nahe(ki.V - (await volumen(koerper()[0])), loch2, 1e-5), `ΔV ${ki.V - (await volumen(koerper()[0]))} statt ${loch2}`);
  });

  await test("Bohrung: Volumen für Kernloch, Eindrehloch, Linsenkopf und Zylinderkopf mit Mutter (eine Wand)", async () => {
    for (const art of ["schneiden", "eindrehen"] as const) {
      const pl = await platte();
      await bedienen("koerper.bohrung", wahl("typ", "gewinde"), wahl("gewindeArt", art), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
      const m = lochMasse("M3", "gewinde", { passung: "normal", gewindeArt: art }, ZUGABE);
      const [rs, f] = [m.schaft.d / 2, m.fase];
      assert.ok(f > 0, "Gewindeloch ohne Einführfase");
      assert.ok(nahe(await volumen(koerper()[0]), 16000 - kegelstumpf(rs + f, rs, f) - Math.PI * rs * rs * (10 - f)), art);
      assert.equal(schrittName.value.zurueck, art === "schneiden" ? "Bohrung M3 Kernloch" : "Bohrung M3 Eindrehloch");
    }
    assert.notEqual(lochMasse("M3", "gewinde", { passung: "normal", gewindeArt: "schneiden" }, ZUGABE).schaft.d, lochMasse("M3", "gewinde", { passung: "normal", gewindeArt: "eindrehen" }, ZUGABE).schaft.d);
    let pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "linsenkopf"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const lk = masse("linsenkopf");
    assert.equal(lk.kopf!.form, "zylinder");
    const [rs, rk, tk] = [lk.schaft.d / 2, lk.kopf!.d / 2, lk.kopf!.tiefe];
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rk * rk * tk - Math.PI * rs * rs * (10 - tk)));
    assert.equal(schrittName.value.zurueck, "Bohrung M3 Linsenkopf");
    pl = await platte();
    await bedienen("koerper.bohrung", wahl("typ", "zylinderkopf"), wahl("mutter", "mit"), klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), fertig);
    const zm = lochMasse("M3", "zylinderkopf", { passung: "normal", mitMutter: true }, ZUGABE);
    const [zs, zk, zt, s] = [zm.schaft.d / 2, zm.kopf!.d / 2, zm.kopf!.tiefe, ZUGABE.opferschicht];
    const { sw, tiefe: tm } = zm.mutter!;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * zk * zk * zt - Math.PI * zs * zs * (10 - zt - tm - s) - (Math.sqrt(3) / 2) * sw * sw * tm));
  });

  // konzentrische Kreise sind ein Ort (verschwinden aber alle); Gründe mehrerer
  // Kreise kommen zusammen an
  await test("Bohrung: konzentrische Kreise = ein Loch, alle Kreise weg; Gründe mehrerer Kreise gesammelt", async () => {
    const pl = await platte();
    for (const r of [2, 4]) await bedienen("kurven.kreis", klick([20, 20, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(r));
    await bedienen("kurven.kreis", klick([10, 10, 10], { objekt: pl.p.id, tag: pl.oben.tag }), tippen(2));
    for (const x of [60, 70]) await bedienen("kurven.kreis", klick([x, 60, 0]), tippen(2)); // auf dem Bett neben der Platte
    // zwei Skizzen – Oberseite (3 Kreise) und Bett (2 Kreise)
    const skizzen = objekte().filter((o): o is Extract<SzObjekt, { art: "skizze" }> => o.art === "skizze");
    assert.deepEqual(skizzen.map((o) => o.modell.elemente.length), [3, 2]);
    const kreise = skizzen.flatMap((o) => o.modell.elemente.map((e) => ({ name: `${o.name} · Kreis ${e.n}`, skizze: o.id })));
    uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: skizzen.map((o) => o.id), teile: [] } }, true);
    const g = await bedienen("koerper.bohrung", fertig);
    assert.deepEqual(zeile(g[0], "Löcher"), ["2"]);
    const gruende = (g[0].abgelehnt?.grund ?? "").split("; ");
    assert.equal(gruende.length, 2, g[0].abgelehnt?.grund);
    for (const [i, kr] of kreise.slice(3).entries()) assert.ok(gruende[i].startsWith(`Kreis „${kr.name}“: Daneben`), gruende[i]);
    assert.equal(schrittName.value.zurueck, "Bohrung 2× M3 Durchgang");
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - 2 * Math.PI * rs * rs * 10));
    assert.deepEqual(objekte().filter((o) => o.art === "skizze").map((o) => o.id), [skizzen[1].id], "nur die genutzten Kreise sind weg");
    assert.equal(skizzenKreise(skizzen[1].id), 2);
  });

  // Ein Skript-Punkt auf einem gesetzten Loch nimmt es nicht still weg
  await test("Bohrung: per Fernsteuerung entfernt ein Punkt auf einem gesetzten Loch nichts – Ablehnung, „zurueck“ geht", async () => {
    const pl = await platte();
    const ort = (x: number) => klick([x, 10, 10], { objekt: pl.p.id, tag: pl.oben.tag });
    const lauf = starten("koerper.bohrung", { quelle: "fern" });
    let f = await warteAuf(() => anforderung.value, "Bohrung");
    assert.equal(rueckgaengigAntwort(f), null, "ohne Loch bleibt Strg+Z das Verlaufs-Undo");
    f = await weiter(f, ort(10));
    assert.deepEqual(rueckgaengigAntwort(f), { art: "wahl", wert: "zurueck" }, "Befehls-Undo: Strg+Z nimmt das letzte Loch");
    f = await weiter(f, ort(11));
    assert.match(f.abgelehnt?.grund ?? "", /sitzt schon Loch 1 .*„zurueck“/);
    assert.deepEqual(zeile(f, "Löcher"), ["1"]);
    f = await weiter(f, ort(30));
    f = await weiter(f, { art: "wahl", wert: "zurueck" });
    assert.deepEqual(zeile(f, "Löcher"), ["1"]);
    antworten(fertig);
    assert.equal((await lauf).status, "fertig");
    const rs = masse("durchgang").schaft.d / 2;
    assert.ok(nahe(await volumen(koerper()[0]), 16000 - Math.PI * rs * rs * 10));
  });

  await test("Grundkörper: Mauszug weit Richtung Horizont deckelt auf 10000 mm, getippte Werte > 10000 bleiben abgewiesen", async () => {
    await bedienen("datei.neu");
    await bedienen("koerper.zylinder", klick([0, 0, 0]), klick([25000, 0, 0]), klick([0, 0, 20]));
    const zyl = koerper()[0];
    assert.equal(zyl.erzeuger?.art, "zylinder");
    assert.equal(zyl.erzeuger?.parameter.radius, 10000);
    assert.equal(zyl.erzeuger?.parameter.hoehe, 20);
    await bedienen("datei.neu");
    await bedienen("koerper.kugel", klick([0, 0, 0]), klick([40000, 0, 0]));
    const kug = koerper()[0];
    assert.equal(kug.erzeuger?.art, "kugel");
    assert.equal(kug.erzeuger?.parameter.radius, 10000);
    await bedienen("datei.neu");
    await bedienen("koerper.quader", klick([0, 0, 0]), klick([25000, 30000, 0]), klick([0, 0, 15000]));
    const qua = koerper()[0];
    assert.equal(qua.erzeuger?.art, "quader");
    assert.equal(qua.erzeuger?.parameter.breite, 10000);
    assert.equal(qua.erzeuger?.parameter.tiefe, 10000);
    assert.equal(qua.erzeuger?.parameter.hoehe, 10000);
    // Getippte Zahl > 10000 wird weiterhin durch das Schema abgelehnt
    await bedienen("datei.neu");
    const lauf = starten("koerper.kugel");
    let f = await warteAuf(() => anforderung.value, "Kugel Mitte");
    f = await weiter(f, klick([0, 0, 0]));
    antworten(tippen(25000));
    const erg = await lauf;
    assert.equal(erg.status, "fehler");
    assert.match(erg.meldung ?? "", /höchstens 10000 mm/);
  });
}

console.log(`\nAlle ${n} Werkzeug-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
