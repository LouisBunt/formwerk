// Rundes Loch (koerper.loch) wie vom Nutzer bedient: Fläche anklicken, Durchmesser tippen, „Loch bohren“ – durchgehend
// bis zur Gegenseite. Sollwerte analytisch (Quader 40 × 20 × 15 minus Zylinder bzw. Tropfen). Läuft gegen WASM oder fwkern.
//   node scripts/loch-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hilfslinien, vorschauKoerper, vorschauMatrix } from "../src/app/hilfen.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, schrittName, uebernehmen, verlaufEintraege, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, type Antwort, anforderung, antworten, belegteHandles, infoZeilen, meldung, starten } from "../src/befehle/rahmen.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { LOCH_ID, LOCH_VORGABE, lochAnmelden, lochSegmente, TROPFEN_SATZ } from "../src/werkzeuge/loch.ts";
import { KoerperCache, NICHT_FLACH, ortAusPunkt } from "../src/werkzeuge/bohrung-ort.ts";
import { anwenden, EINS } from "../src/werkzeuge/mathe.ts";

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
lochAnmelden();
regionenStarten();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 8000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"}, aktiv: ${aktiv.value?.id ?? "–"})`);
    await schlaf(2);
  }
}
type K = Extract<SzObjekt, { art: "koerper" }>;
const klick = (p: Vec3, objekt?: string): Antwort => ({ art: "punkt", punkt: { p, ...(objekt && { objekt }) } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const info = async (o: K) => k().anfrage("info", { handle: o.handle });
const nahe = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const frage = () => warteAuf(() => anforderung.value, "Frage");
// Eine Antwort geben und auf die nächste Frage (oder das Ende) warten
async function geben(a: Antwort): Promise<Anforderung | null> {
  const f = await frage();
  if (a.art === "werte") f.beiEingabe?.(a.werte); // Vorschau wie beim Tippen
  antworten(a);
  await warteAuf(() => (anforderung.value && anforderung.value !== f) || !aktiv.value, "nächste Frage");
  return aktiv.value ? anforderung.value : null;
}
async function neueSzene() {
  await starten("datei.neu");
  assert.equal(koerper().length, 0);
}
// Quader 40 × 20 × 15 an der Ecke 0,0,0 über den Befehl
async function quader(): Promise<K> {
  const lauf = starten("koerper.quader");
  await geben(klick([0, 0, 0]));
  await geben(tippen(40, 20));
  await geben(tippen(15));
  await lauf;
  assert.equal(koerper().length, 1);
  return koerper()[0];
}
const VOLL = 40 * 20 * 15;
const zylinderLoch = (d: number, h: number) => Math.PI * (d / 2) ** 2 * h;
const tropfenLoch = (d: number, h: number) => (0.75 * Math.PI + 1) * (d / 2) ** 2 * h;
const verlaufLaenge = () => verlaufEintraege().aktuell;
const aktuell = (id: string) => zustand.value.szene.objekte.get(id) as K;

console.log(`Kern: ${kernArt}`);

await test("Start: Schritt 1 von 2, Feld „Durchmesser“ 5, OK-Text „Loch bohren“, noch kein Bohren ohne Stelle", async () => {
  await neueSzene();
  await quader();
  const lauf = starten(LOCH_ID);
  const f = await frage();
  assert.deepEqual(f.schritt, { nummer: 1, von: 2 });
  assert.equal(f.okText, "Loch bohren");
  assert.equal(f.felder.length, 1);
  assert.equal(f.felder[0].name, "Durchmesser");
  assert.equal(f.felder[0].id, "durchmesser");
  assert.equal(f.felder[0].wert, LOCH_VORGABE);
  assert.equal(LOCH_VORGABE, 5);
  assert.equal(f.fertigErlaubt, false);
  assert.equal(f.punkt, true);
  assert.equal(f.hinweis, "Klick auf die Fläche, in die das Loch soll");
  abbrechen();
  await lauf;
});

await test("Oberseite anklicken → Schritt 2 von 2, „6“ tippen bohrt: ein Schritt „Loch Ø 6“, Volumen 11 575,885, Rolle bohrung-1.wand", async () => {
  await neueSzene();
  const q = await quader();
  const vorher = verlaufLaenge();
  const huelle = await info(q);
  const lauf = starten(LOCH_ID);
  const f2 = await geben(klick([20, 10, 15]));
  assert.ok(f2);
  assert.equal(f2.abgelehnt, undefined);
  assert.deepEqual(f2.schritt, { nummer: 2, von: 2 });
  assert.equal(f2.fertigErlaubt, true);
  assert.equal(f2.hinweis, "Durchmesser tippen – „Loch bohren“ bohrt durch");
  assert.ok(!infoZeilen(f2.info).some((z) => z.wert.includes(TROPFEN_SATZ)), "senkrechtes Loch: kein Satz zur Spitze");
  assert.equal(await geben(tippen(6)), null);
  // Das Laufergebnis nennt Durchmesser und Tiefe (bis zur Gegenseite: 15 mm) – Skripte lesen sie dort
  assert.deepEqual((await lauf).daten?.loch, { durchmesser: 6, tiefe: 15 });
  assert.equal(verlaufLaenge(), vorher + 1);
  assert.equal(schrittName.value.zurueck, "Loch Ø 6");
  const o = aktuell(q.id);
  const i = await info(o);
  assert.notEqual(Math.round(i.volumen), VOLL, "Gegenprobe: das Loch hat getroffen");
  assert.ok(nahe(i.volumen, VOLL - zylinderLoch(6, 15), 0.01), `Volumen ${i.volumen}`);
  assert.ok(nahe(i.volumen, 11575.885, 0.01));
  for (const a of [0, 1, 2]) {
    assert.ok(nahe(i.min[a], huelle.min[a], 1e-6) && nahe(i.max[a], huelle.max[a], 1e-6), "Hülle unverändert");
  }
  assert.ok(o.rollen?.some((r) => r.name === "bohrung-1.wand" && r.tags.length > 0), JSON.stringify(o.rollen));
  assert.deepEqual(zustand.value.auswahl.objekte, [q.id], "das Teil bleibt gewählt");
  assert.deepEqual(belegteHandles(), []);
});

await test("Klick neben den Quader: abgelehnt, kein Schritt; danach geht die Oberseite (Gegenprobe)", async () => {
  await neueSzene();
  const q = await quader();
  const vorher = verlaufLaenge();
  const lauf = starten(LOCH_ID);
  const f = await geben(klick([60, 10, 0]));
  assert.ok(f?.abgelehnt, "abgelehnt");
  assert.deepEqual(f.schritt, { nummer: 1, von: 2 });
  assert.equal(verlaufLaenge(), vorher);
  const f2 = await geben(klick([20, 10, 15]));
  assert.equal(f2?.abgelehnt, undefined);
  assert.deepEqual(f2?.schritt, { nummer: 2, von: 2 });
  await geben({ art: "fertig" });
  await lauf;
  assert.equal(verlaufLaenge(), vorher + 1);
  assert.ok(nahe((await info(aktuell(q.id))).volumen, VOLL - zylinderLoch(5, 15), 0.01));
});

// Die Seite eines Zylinders ist rund: der Satz sagt in Alltagssprache, wohin man klickt – ohne Versionsnummer und ohne
// den Namen der Flächenart; die Oberseite geht danach (Gegenprobe)
await test("Klick auf die runde Seite eines Zylinders: ein Satz mit Rat (oben, unten, gerade Seite), kein „v1“, kein Flächenname; oben geht es", async () => {
  await neueSzene();
  const lauf0 = starten("koerper.zylinder");
  await geben(klick([0, 0, 0]));
  await geben(tippen(10));
  await geben(tippen(20));
  await lauf0;
  const z = koerper()[0];
  const i = await info(z);
  const seite = i.flaechen.find((f) => f.typ === "zylinder");
  assert.ok(seite, "Mantel des Zylinders");
  const lauf = starten(LOCH_ID);
  const f = await geben({ art: "punkt", punkt: { p: [10, 0, 10], objekt: z.id, tag: seite.tag } });
  assert.equal(f?.abgelehnt?.grund, NICHT_FLACH);
  assert.match(NICHT_FLACH, /oben, unten oder auf eine gerade Seite/);
  assert.doesNotMatch(NICHT_FLACH, /v1|zylinder|eben/i);
  assert.deepEqual(f?.schritt, { nummer: 1, von: 2 });
  const f2 = await geben(klick([0, 0, 20]));
  assert.equal(f2?.abgelehnt, undefined, "Gegenprobe: die flache Oberseite geht");
  assert.deepEqual(f2?.schritt, { nummer: 2, von: 2 });
  abbrechen();
  await lauf;
});

await test("Klick auf ein STL-Teil: abgelehnt mit dem Hinweis auf „Loch für eine Schraube“, nichts geändert", async () => {
  await neueSzene();
  const netz = { id: "nLoch", name: "Figur", art: "netz", netz: { positionen: new Float32Array([0, 0, 0, 6, 0, 0, 0, 6, 0, 0, 0, 6]), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) }, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true } as unknown as SzObjekt;
  uebernehmen("Netz", { szene: mitObjekt(zustand.peek().szene, netz), auswahl: { objekte: [], teile: [] } });
  const vorher = verlaufLaenge();
  const lauf = starten(LOCH_ID);
  const f = await geben(klick([1, 1, 0], "nLoch"));
  assert.match(f?.abgelehnt?.grund ?? "", /STL-Teil.*Loch für eine Schraube/);
  assert.equal(verlaufLaenge(), vorher);
  abbrechen();
  await lauf;
});

await test("Zwei Klicks nacheinander: genau ein Loch an der zweiten Stelle", async () => {
  await neueSzene();
  const q = await quader();
  const lauf = starten(LOCH_ID);
  await geben(klick([10, 10, 15]));
  await geben(klick([30, 10, 15]));
  await geben(tippen(6));
  await lauf;
  const i = await info(aktuell(q.id));
  assert.ok(nahe(i.volumen, VOLL - zylinderLoch(6, 15), 0.01), `Volumen ${i.volumen}`);
  const zyl = i.flaechen.filter((f) => f.typ === "zylinder");
  assert.equal(zyl.length, 1, "genau eine Lochwand");
  const a = zyl[0].achse!;
  const w = anwenden(aktuell(q.id).platzierung, a.punkt); // lokal → Welt
  assert.ok(nahe(w[0], 30, 1e-6) && nahe(w[1], 10, 1e-6), `Achse bei ${w}`);
  assert.ok(nahe(a.radius, 3, 1e-6));
});

await test("„fertig“ ohne Tippen bohrt mit Ø 5; „durchmesser=6“ als Feld geht auch", async () => {
  await neueSzene();
  const q = await quader();
  let lauf = starten(LOCH_ID);
  await geben(klick([20, 10, 15]));
  await geben({ art: "fertig" });
  await lauf;
  assert.equal(schrittName.value.zurueck, "Loch Ø 5");
  assert.ok(nahe((await info(aktuell(q.id))).volumen, VOLL - zylinderLoch(5, 15), 0.01));
  // Feld-Antwort (Fern-Kurzschrift „durchmesser=6“) an anderer Stelle; die Rollen zählen weiter
  lauf = starten(LOCH_ID);
  await geben(klick([5, 5, 15]));
  await geben({ art: "feld", feld: "durchmesser", wert: 6 });
  await lauf;
  const o = aktuell(q.id);
  assert.ok(nahe((await info(o)).volumen, VOLL - zylinderLoch(5, 15) - zylinderLoch(6, 15), 0.02));
  assert.ok(o.rollen?.some((r) => r.name === "bohrung-2.wand"), JSON.stringify(o.rollen?.map((r) => r.name)));
});

// Erst tippen, dann klicken: der getippte, noch nicht bestätigte Durchmesser gilt für die Stelle (Vorschau und Loch)
await test("„8“ getippt vor dem Klick (ohne Enter): Vorschau-Kreis und Loch haben Ø 8, nicht die Vorgabe 5", async () => {
  await neueSzene();
  const q = await quader();
  const lauf = starten(LOCH_ID);
  (await frage()).beiEingabe?.([8]);
  const f2 = await geben(klick([20, 10, 15]));
  assert.ok(f2 && !f2.abgelehnt);
  assert.equal(f2.felder[0].wert, 8, "das Feld zeigt den getippten Durchmesser");
  const ring = hilfslinien.value[0] ?? [];
  assert.ok(ring.length > 3 && ring.every((p) => nahe(Math.hypot(p[0] - 20, p[1] - 10), 4, 1e-6)), "Kreis der Vorschau mit Radius 4");
  await geben({ art: "fertig" });
  await lauf;
  assert.equal(schrittName.value.zurueck, "Loch Ø 8");
  assert.ok(nahe((await info(aktuell(q.id))).volumen, VOLL - zylinderLoch(8, 15), 0.01));
});

await test("Seitenfläche (Achse waagrecht): Tropfen mit Spitze nach oben, Satz dazu im zweiten Schritt, mehr Volumen als ein Zylinder", async () => {
  await neueSzene();
  const q = await quader();
  // rein: lochSegmente liefert für die waagrechte Achse einen Tropfen
  const kx = { kern: k(), signal: new AbortController().signal, zustand: () => zustand.value } as unknown as Parameters<typeof ortAusPunkt>[0];
  const cache = new KoerperCache(kx);
  const r = await ortAusPunkt(kx, cache, { p: [20, 0, 7.5] });
  assert.ok(!("grund" in r), "grund" in r ? r.grund : "");
  const daten = await cache.holen(r.ziel.handle);
  const s = lochSegmente({ ziel: r.ziel, daten, ort: r.ort, d: 6 });
  assert.ok(!("grund" in s));
  assert.equal(s.segmente.length, 1);
  assert.equal(s.segmente[0].form, "tropfen");
  assert.ok(nahe(s.T, 20, 1e-3), `T ${s.T}`);
  const oben = await ortAusPunkt(kx, cache, { p: [20, 10, 15] });
  assert.ok(!("grund" in oben));
  const so = lochSegmente({ ziel: oben.ziel, daten, ort: oben.ort, d: 6 });
  assert.ok(!("grund" in so) && so.segmente[0].form === "zylinder", "Gegenprobe: senkrecht bleibt rund");
  // bedient
  const lauf = starten(LOCH_ID);
  const f2 = await geben(klick([20, 0, 7.5]));
  assert.ok(f2 && !f2.abgelehnt);
  assert.ok(infoZeilen(f2.info).some((z) => z.wert === TROPFEN_SATZ), `Satz zur Spitze fehlt: ${JSON.stringify(f2.info)}`);
  await geben(tippen(6));
  await lauf;
  const i = await info(aktuell(q.id));
  assert.ok(i.volumen < VOLL - zylinderLoch(6, 20) - 1, "größer als ein Zylinder gleichen Durchmessers");
  assert.ok(nahe(i.volumen, VOLL - tropfenLoch(6, 20), 0.05), `Volumen ${i.volumen} statt ${VOLL - tropfenLoch(6, 20)}`);
});

// Seitliches Loch, dessen Austritt schräg nach hinten oben läuft: Die Rückseite des Quaders ist unten auf 14 mm
// angeschrägt (Austritt y = 6 + z). Der Austritt der Spitze (z = 7,5 + 3·√2) liegt tiefer als der des runden Teils –
// das Werkzeug muss bis hinter ihn reichen, sonst bliebe an der Spitze eine Haut. Es beginnt vor der Fläche und endet
// hinter dem Austritt. Soll: (40·20·15 − 40·14²/2) − ∫(6 + z) dA über den Tropfen = A·13,5 + √2/6·r³ (Schwerpunkt).
await test("Tropfen durch eine schräge Rückseite: Werkzeug von vor der Fläche bis hinter den Austritt der Spitze, keine Haut (Volumen gegen Handrechnung)", async () => {
  await neueSzene();
  const q = await quader();
  const iq = await info(q);
  const kante = iq.kanten.find((x) => {
    const w = anwenden(q.platzierung, x.mitte);
    return nahe(w[0], 20, 1e-6) && nahe(w[1], 20, 1e-6) && nahe(w[2], 0, 1e-6);
  });
  assert.ok(kante, "hintere untere Kante");
  const lauf0 = starten("bearbeiten.fase", { parameter: { objekt: q.id, kanten: [kante.tag] } });
  await geben(tippen(14));
  await lauf0;
  const RUMPF = VOLL - (40 * 14 * 14) / 2;
  assert.ok(nahe((await info(aktuell(q.id))).volumen, RUMPF, 1e-3), "angeschrägt");
  const r = 3;
  const kx = { kern: k(), signal: new AbortController().signal, zustand: () => zustand.value } as unknown as Parameters<typeof ortAusPunkt>[0];
  const cache = new KoerperCache(kx);
  const ort = await ortAusPunkt(kx, cache, { p: [20, 0, 7.5] });
  assert.ok(!("grund" in ort), "grund" in ort ? ort.grund : "");
  const s = lochSegmente({ ziel: ort.ziel, daten: await cache.holen(ort.ziel.handle), ort: ort.ort, d: 2 * r });
  assert.ok(!("grund" in s));
  const seg = s.segmente[0];
  assert.equal(seg.form, "tropfen");
  assert.ok(nahe(s.T, 13.5, 1e-3), `Austritt an der Achse ${s.T}`);
  assert.ok(seg.von < 0, `Werkzeug beginnt vor der Fläche (von ${seg.von})`);
  const spitze = 6 + 7.5 + r * Math.SQRT2; // Austritt der Spitze
  assert.ok(seg.bis >= spitze - 0.1, `Werkzeug reicht bis hinter den Austritt der Spitze (bis ${seg.bis}, Spitze ${spitze.toFixed(3)})`);
  // gerader Austritt: auch dort endet das Werkzeug hinter der Gegenseite
  const q2 = await zweiterQuader(100);
  const ort2 = await ortAusPunkt(kx, cache, { p: [120, 0, 7.5] });
  assert.ok(!("grund" in ort2));
  const s2 = lochSegmente({ ziel: ort2.ziel, daten: await cache.holen(q2.handle), ort: ort2.ort, d: 2 * r });
  assert.ok(!("grund" in s2) && s2.segmente[0].bis > s2.T + 1e-3 && s2.segmente[0].von < 0, "gerade Rückseite: Werkzeug ragt hinten hinaus");
  const ort3 = await ortAusPunkt(kx, cache, { p: [120, 10, 15] }); // von oben: rundes Loch
  assert.ok(!("grund" in ort3));
  const s3 = lochSegmente({ ziel: ort3.ziel, daten: await cache.holen(q2.handle), ort: ort3.ort, d: 2 * r });
  assert.ok(!("grund" in s3) && s3.segmente[0].form === "zylinder");
  assert.ok(s3.segmente[0].von < 0 && s3.segmente[0].bis > s3.T + 1e-3, `rundes Loch: von ${s3.segmente[0].von}, bis ${s3.segmente[0].bis}, T ${s3.T}`);
  // bedient: das Loch geht ganz durch
  const lauf = starten(LOCH_ID);
  await geben(klick([20, 0, 7.5]));
  await geben(tippen(2 * r));
  await lauf;
  const A = (0.75 * Math.PI + 1) * r * r;
  const soll = RUMPF - (A * 13.5 + (Math.SQRT2 / 6) * r ** 3);
  const v = (await info(aktuell(q.id))).volumen;
  assert.ok(nahe(v, soll, 0.05), `Volumen ${v} statt ${soll} – an der Spitze blieb Material stehen`);
});

await test("Esc mitten drin (Vorschau steht): kein Schritt, keine belegten Teile, keine Vorschau", async () => {
  await neueSzene();
  const q = await quader();
  const vorher = verlaufLaenge();
  const lauf = starten(LOCH_ID);
  await geben(klick([20, 10, 15]));
  await warteAuf(() => vorschauKoerper.value !== null, "Vorschau");
  const f = await frage();
  f.beiEingabe?.([8]); // getippt, nicht bestätigt
  await schlaf(50);
  abbrechen();
  await lauf;
  await warteAuf(() => belegteHandles().length === 0, "belegte Teile frei");
  assert.equal(verlaufLaenge(), vorher);
  assert.equal(vorschauKoerper.value, null);
  assert.ok(nahe((await info(aktuell(q.id))).volumen, VOLL, 1e-6));
});

await test("Ablehnungen: Durchmesser 0 und über 500, „fertig“ ohne Stelle; der Befehl läuft weiter", async () => {
  await neueSzene();
  await quader();
  const lauf = starten(LOCH_ID);
  let f = await geben({ art: "fertig" });
  assert.equal(f?.abgelehnt?.grund, "Erst die Fläche anklicken, in die das Loch soll");
  // Grenzen des Feldes prüft schon der Rahmen (min 0,1, max 500)
  f = await geben(tippen(0));
  assert.match(f?.abgelehnt?.grund ?? "", /Durchmesser.*0,1/);
  f = await geben(tippen(600));
  assert.match(f?.abgelehnt?.grund ?? "", /Durchmesser.*500/);
  // ohne Stelle merkt sich eine gültige Zahl nur
  f = await geben(tippen(4));
  assert.equal(f?.abgelehnt, undefined);
  assert.equal(f?.felder[0].wert, 4);
  assert.deepEqual(f?.schritt, { nummer: 1, von: 2 });
  abbrechen();
  await lauf;
});

// Die Grenzen selbst gelten: 500 mm geht (höchstens 500), 0,1 mm auch; was darunter getippt wird, sagt sofort den
// Grund – wie der Rahmen beim Bestätigen (kleinster Wert 0,1), statt eine Vorschau mit 0,1 zu zeigen
await test("Durchmesser genau 500 und 0,1 gehen; 0,05 getippt: sofort der Grund „mindestens 0,1 mm“, keine Vorschau", async () => {
  await neueSzene();
  await quader();
  const lauf = starten(LOCH_ID);
  let f = await geben(tippen(500));
  assert.equal(f?.abgelehnt, undefined, "500 liegt in der Grenze");
  assert.equal(f?.felder[0].wert, 500);
  f = await geben(tippen(0.1));
  assert.equal(f?.abgelehnt, undefined, "0,1 liegt in der Grenze");
  f = await geben(klick([20, 10, 15]));
  assert.ok(f && !f.abgelehnt);
  await warteAuf(() => vorschauKoerper.value !== null, "Vorschau mit Ø 0,1");
  f.beiEingabe?.([0.05]);
  assert.match(anforderung.value?.abgelehnt?.grund ?? "", /mindestens 0,1 mm/);
  assert.equal(vorschauKoerper.value, null, "keine Vorschau für einen zu kleinen Durchmesser");
  f.beiEingabe?.([6]);
  assert.equal(anforderung.value?.abgelehnt, undefined, "gültig: der Grund ist zurückgenommen");
  abbrechen();
  await lauf;
});

// Ein weiterer Quader 40 × 20 × 15 mit der Ecke bei (x, 0, 0)
async function zweiterQuader(x: number): Promise<K> {
  const lauf = starten("koerper.quader");
  await geben(klick([x, 0, 0]));
  await geben(tippen(40, 20));
  await geben(tippen(15));
  await lauf;
  return koerper()[koerper().length - 1];
}

await test("Zielwechsel: die Vorschau des alten Teils verschwindet und steht nie an der Platzierung des neuen – auch wenn dessen Rechnung scheitert", async () => {
  await neueSzene();
  const a = await quader();
  const b = await zweiterQuader(100);
  assert.notDeepEqual(a.platzierung, b.platzierung, "zwei verschieden platzierte Teile");
  const kern = k();
  const roh = kern.anfrage;
  let scheitern = false;
  kern.anfrage = ((art: string, ...rest: unknown[]) =>
    art === "boolean" && scheitern ? Promise.reject(new Error("Probe: Rechnung scheitert")) : (roh as (...x: unknown[]) => unknown).call(kern, art, ...rest)) as typeof roh;
  try {
    const lauf = starten(LOCH_ID);
    await geben(klick([20, 10, 15]));
    await warteAuf(() => vorschauKoerper.value !== null, "Vorschau auf dem ersten Teil");
    const altesHandle = vorschauKoerper.value;
    assert.deepEqual(vorschauMatrix.value, a.platzierung);
    scheitern = true;
    await geben(klick([120, 10, 15]));
    await schlaf(60);
    assert.deepEqual(vorschauMatrix.value, b.platzierung, "Platzierung des neuen Teils");
    assert.equal(vorschauKoerper.value, null, "keine Vorschau des alten Teils an der neuen Platzierung");
    scheitern = false;
    (await frage()).beiEingabe?.([6]);
    await warteAuf(() => vorschauKoerper.value !== null, "Vorschau auf dem zweiten Teil");
    assert.notEqual(vorschauKoerper.value, altesHandle);
    assert.deepEqual(vorschauMatrix.value, b.platzierung);
    abbrechen();
    await lauf;
  } finally {
    kern.anfrage = roh;
  }
  await warteAuf(() => belegteHandles().length === 0, "belegte Teile frei");
  assert.equal(vorschauKoerper.value, null);
  assert.equal(vorschauMatrix.value, null);
});

await test("Ganz weggebohrt: Quader 10 × 10 × 10 mit Ø 20 wird abgelehnt (ein Satz), das Teil bleibt, kein Schritt, nichts belegt – Vorschau, Eingabe und Feld-Antwort", async () => {
  await neueSzene();
  const lauf0 = starten("koerper.quader");
  await geben(klick([0, 0, 0]));
  await geben(tippen(10, 10));
  await geben(tippen(10));
  await lauf0;
  const q = koerper()[0];
  const handle = q.handle;
  const vorher = verlaufLaenge();
  const SATZ = /größer als das Teil.*kleineren Durchmesser/;
  const lauf = starten(LOCH_ID);
  const f2 = await geben(klick([5, 5, 10]));
  assert.ok(f2 && !f2.abgelehnt);
  // Eingabe mit der Maustaste/Enter („werte“): abgelehnt, der Befehl läuft weiter
  let f = await geben(tippen(20));
  assert.match(f?.abgelehnt?.grund ?? "", SATZ);
  assert.ok(aktiv.value, "der Befehl läuft weiter");
  assert.equal(verlaufLaenge(), vorher);
  assert.equal(aktuell(q.id).handle, handle, "das Teil ist unverändert");
  assert.ok(nahe((await info(aktuell(q.id))).volumen, 1000, 1e-6));
  // Fern-/Skript-Weg: die Feld-Antwort
  f = await geben({ art: "feld", feld: "durchmesser", wert: 20 });
  assert.match(f?.abgelehnt?.grund ?? "", SATZ);
  assert.equal(verlaufLaenge(), vorher);
  // die Vorschau zeigt nie einen leeren Körper
  await schlaf(50);
  if (vorschauKoerper.value !== null) assert.ok((await k().anfrage("info", { handle: vorschauKoerper.value })).volumen > 1, "Vorschau ist nicht leer");
  // Gegenprobe: ein kleineres Loch geht danach
  assert.equal(await geben(tippen(6)), null);
  await lauf;
  assert.equal(verlaufLaenge(), vorher + 1);
  assert.ok(nahe((await info(aktuell(q.id))).volumen, 1000 - zylinderLoch(6, 10), 0.01));
  await warteAuf(() => belegteHandles().length === 0, "belegte Teile frei");
});

await test("Eingabe nicht ausführbar: die Vorschau verschwindet sofort und der Grund steht da (derselbe Satz wie bei der Ablehnung); gültig → Vorschau wieder da", async () => {
  await neueSzene();
  const lauf0 = starten("koerper.quader");
  await geben(klick([0, 0, 0]));
  await geben(tippen(10, 10));
  await geben(tippen(10));
  await lauf0;
  const q = koerper()[0];
  const vorher = verlaufLaenge();
  // Der Grund steht an der Frage (die Leiste zeigt ihn beim Feld), nicht in der Meldungszeile oben
  const grund = () => {
    assert.equal(meldung.value, null, "der Grund steht nicht in der Meldungszeile");
    return anforderung.value?.abgelehnt?.grund ?? null;
  };
  const kern = k();
  const roh = kern.anfrage;
  let scheitern = false;
  kern.anfrage = ((art: string, ...rest: unknown[]) =>
    art === "boolean" && scheitern ? Promise.reject(new Error("Probe: Rechnung scheitert")) : (roh as (...x: unknown[]) => unknown).call(kern, art, ...rest)) as typeof roh;
  try {
    const lauf = starten(LOCH_ID);
    await geben(klick([5, 5, 10]));
    const f = await frage();
    const gueltig = async (x: number | null) => {
      f.beiEingabe?.([x]);
      await warteAuf(() => vorschauKoerper.value !== null && grund() === null, `Vorschau für ${x}`);
    };
    await gueltig(6);
    // Zu groß für das Teil: der Kern rechnet es erst, dann verschwindet die Vorschau
    f.beiEingabe?.([20]);
    await warteAuf(() => grund() !== null, "Grund für Ø 20");
    assert.equal(grund(), "Das Loch wäre größer als das Teil – nimm einen kleineren Durchmesser");
    assert.equal(vorschauKoerper.value, null, "keine Vorschau eines anderen Durchmessers");
    await gueltig(6);
    // Nicht sinnvolle Zahlen: sofort weg, mit eigenem Satz
    const unsinn: [number, RegExp][] = [
      [0, /größer als 0/],
      [-4, /größer als 0/],
      [Number.NaN, /größer als 0/],
      [600, /höchstens 500/],
      [Number.POSITIVE_INFINITY, /höchstens 500/],
    ];
    for (const [x, satz] of unsinn) {
      f.beiEingabe?.([x]);
      assert.equal(vorschauKoerper.value, null, `Ø ${x}: keine Vorschau`);
      assert.match(grund() ?? "", satz, `Ø ${x}: Grund`);
      await schlaf(40);
      assert.equal(vorschauKoerper.value, null, `Ø ${x}: auch später keine Vorschau`);
      await gueltig(6);
    }
    // Leeres Feld: wieder der gesetzte Durchmesser, ohne Grund
    f.beiEingabe?.([20]);
    await warteAuf(() => grund() !== null, "Grund für Ø 20");
    f.beiEingabe?.([null]);
    await warteAuf(() => vorschauKoerper.value !== null && grund() === null, "Vorschau bei leerem Feld");
    // Eine überholte Rechnung bringt keine Vorschau zurück
    f.beiEingabe?.([6]);
    f.beiEingabe?.([0]);
    await schlaf(150);
    assert.equal(vorschauKoerper.value, null);
    assert.ok(grund());
    await gueltig(6);
    // Die Rechnung scheitert: derselbe Weg
    scheitern = true;
    f.beiEingabe?.([7]);
    await warteAuf(() => grund() !== null, "Grund bei scheiternder Rechnung");
    assert.match(grund()!, /^Das Loch ging hier nicht: .*Probe: Rechnung scheitert/);
    assert.equal(vorschauKoerper.value, null);
    scheitern = false;
    await gueltig(7);
    // Enter mit zu großem Durchmesser: dieselbe Zeile wie schon vorher
    f.beiEingabe?.([20]);
    await warteAuf(() => grund() !== null, "Grund für Ø 20");
    const live = grund();
    const a = await geben(tippen(20));
    assert.equal(a?.abgelehnt?.grund, live, "Ablehnung und Vorschau sagen dasselbe");
    assert.equal(verlaufLaenge(), vorher);
    abbrechen();
    await lauf;
  } finally {
    kern.anfrage = roh;
  }
  await warteAuf(() => belegteHandles().length === 0, "belegte Teile frei");
  assert.equal(vorschauKoerper.value, null);
  assert.equal(meldung.value, null, "der Grund bleibt nicht nach dem Ende stehen");
  assert.equal(aktuell(q.id).handle, q.handle);
});

await test("Texte von loch.ts ohne Fachwort (wie der Wächter, hier lesbar)", () => {
  const quelle = readFileSync(new URL("../src/werkzeuge/loch.ts", import.meta.url), "utf8")
    .split("\n")
    .map((z) => z.replace(/^\s*\/\/.*$/, "").replace(/\s\/\/ .*$/, ""))
    .join("\n");
  const texte = [...quelle.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2]).filter((t) => /[a-zäöü]{3}/i.test(t));
  assert.ok(texte.some((t) => t.includes("Loch bohren")));
  const funde = texte.flatMap((t) => fachwoerterIn(t).map((f) => `${f.wort}: ${t}`));
  assert.deepEqual(funde, []);
});

console.log(`\n${n} Tests grün (Kern: ${kernArt})`);
process.exit(0);
