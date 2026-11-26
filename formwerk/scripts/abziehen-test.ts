// Abziehen bei Bedienung durch den Nutzer: fehlt ein Teil, fragt der Befehl danach, statt zu scheitern; bliebe nichts übrig,
// bietet er „Tauschen“ an. Die Fernsteuerung bekommt weiter genau das alte Verhalten (Fehler statt Frage). Dazu die
// Auswahl der Werkzeuge im Kontextmenü (rein, aus den Daten der Befehle) und „Hochziehen“ mit echten gezeichneten
// Flächen: angeboten und gestartet nur mit einer geschlossenen. Sollwerte analytisch.
//   node scripts/abziehen-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { regionen, regionenAktuell, regionenRechnen, regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { auswahlLage, KONTEXTMENUE_MAX, kontextmenueWerkzeuge, kontextWerkzeuge, passendeWerkzeuge } from "../src/befehle/kontext.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { alleBefehle, type Befehl } from "../src/befehle/register.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, antworten, belegteHandles, meldung, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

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
const test = async (name: string, f: () => Promise<void> | void) => {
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
type K = Extract<SzObjekt, { art: "koerper" }>;
const klick = (p: Vec3, objekt?: string) => ({ art: "punkt" as const, punkt: { p, ...(objekt && { objekt }) } });
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
const volumen = async (id: string) => (await k().anfrage("info", { handle: (zustand.value.szene.objekte.get(id) as K).handle })).volumen;
const nahe = (a: number, b: number, rel = 1e-4) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);
const waehlen = (...ids: string[]) => uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: ids, teile: [] } }, true);

async function frageDa(was: string): Promise<Anforderung> {
  return warteAuf(() => anforderung.value, `Frage ${was}`);
}
// Erzeugt einen Körper über den Befehl und benennt ihn
async function neuerKoerper(id: string, name: string, ...antw: Parameters<typeof antworten>[0][]): Promise<K> {
  const vorher = new Set(koerper().map((o) => o.id));
  const lauf = starten(id);
  for (const a of antw) {
    const f = await frageDa(id);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  await lauf;
  const o = koerper().find((x) => !vorher.has(x.id))!;
  uebernehmen("Name", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, name }) });
  return koerper().find((x) => x.id === o.id)!;
}
const tippen = (...werte: number[]) => ({ art: "werte" as const, werte });
const quader = (name: string, ecke: Vec3, b: number, t: number, h: number) => neuerKoerper("koerper.quader", name, klick(ecke), tippen(b, t), tippen(h));
const zylinder = (name: string, mitte: Vec3, r: number, h: number) => neuerKoerper("koerper.zylinder", name, klick(mitte), tippen(r), tippen(h));
const neueSzene = async () => {
  const l = starten("datei.neu");
  await l;
  assert.equal(koerper().length, 0);
};
// Blendet ein Teil aus (es bleibt in der Szene, ist aber nicht sichtbar)
const verstecken = (id: string) => uebernehmen("Ausblenden", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...(zustand.value.szene.objekte.get(id) as K), sichtbar: false }) });
// Ein Kreis auf dem Boden: ein Objekt, das kein Körper ist
async function kreis(name: string, mitte: Vec3, r: number): Promise<string> {
  const vorher = new Set(zustand.value.szene.objekte.keys());
  const lauf = starten("kurven.kreis");
  for (const a of [klick(mitte), tippen(r)]) {
    const f = await frageDa("kurven.kreis");
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  await lauf;
  const o = [...zustand.value.szene.objekte.values()].find((x) => !vorher.has(x.id))!;
  assert.notEqual(o.art, "koerper");
  uebernehmen("Name", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, name } as SzObjekt) });
  return o.id;
}
console.log(`Kern: ${kernArt}`);

await test("Nur die Platte gewählt: Frage nach dem Teil, Klick auf die Platte und ins Leere abgelehnt, Klick auf den Stift zieht ab (ein Schritt)", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const stift = await zylinder("Stift", [20, 20, -5], 3, 20);
  waehlen(platte.id);
  const lauf = starten("koerper.abziehen");
  let f = await frageDa("Teil");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  assert.equal(f.punkt, true);
  assert.equal(f.fertigErlaubt, false);
  antworten(klick([5, 5, 5], platte.id));
  f = await warteAuf(() => anforderung.value?.abgelehnt && anforderung.value, "Ablehnung Platte");
  assert.equal(f.abgelehnt!.grund, "Das ist das Teil, von dem abgezogen wird – klick ein anderes an");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  assert.equal(koerper().length, 2, "nichts geändert");
  const g = f;
  antworten(klick([100, 100, 0]));
  f = await warteAuf(() => anforderung.value !== g && anforderung.value, "Ablehnung Leere");
  assert.equal(f.abgelehnt!.grund, "Dort ist kein Teil – klick das Teil an, das weg soll");
  antworten(klick([20, 20, 10], stift.id));
  const e = await lauf;
  assert.equal(e.status, "fertig");
  assert.deepEqual(e.schritte, ["1 Körper abziehen"], "ein Verlaufsschritt");
  assert.deepEqual(koerper().map((o) => o.id), [platte.id], "Stift verbraucht");
  assert.ok(nahe(await volumen(platte.id), 8000 - Math.PI * 9 * 5), `Volumen ${await volumen(platte.id)}`);
  assert.deepEqual(zustand.value.auswahl.objekte, [platte.id]);
  rueckgaengig();
  assert.equal(koerper().length, 2, "ein Undo stellt beide her");
});

await test("Gegenprobe Fern: dieselbe Lage über die Fernsteuerung → Fehler wie bisher, keine Frage", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  await zylinder("Stift", [20, 20, -5], 3, 20);
  waehlen(platte.id);
  const e = await starten("koerper.abziehen", { quelle: "fern" });
  assert.equal(e.status, "fehler");
  assert.match(e.meldung ?? "", /^Erst den Körper wählen, von dem abgezogen wird, dann mit ⇧ die abzuziehenden$/);
  assert.equal(anforderung.value, null);
  assert.equal(koerper().length, 2);
  // und ohne jede Auswahl dasselbe
  waehlen();
  const e2 = await starten("koerper.abziehen", { quelle: "fern" });
  assert.equal(e2.status, "fehler");
});

await test("Gegenprobe Fern: bliebe nichts übrig → Fehler wie bisher statt „Tauschen“", async () => {
  await neueSzene();
  const gross = await quader("Gross", [0, 0, 0], 40, 40, 40);
  const klein = await quader("Klein", [10, 10, 10], 10, 10, 10);
  waehlen(klein.id, gross.id);
  const e = await starten("koerper.abziehen", { quelle: "fern" });
  assert.equal(e.status, "fehler");
  assert.equal(e.meldung ?? "", "Abziehen ließe vom Ziel nichts übrig");
  assert.equal(koerper().length, 2);
  assert.deepEqual(belegteHandles(), []);
});

await test("Nichts gewählt: erst das Teil, von dem abgezogen wird, dann das abzuziehende", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const stift = await zylinder("Stift", [20, 20, -5], 3, 20);
  waehlen();
  const lauf = starten("koerper.abziehen");
  let f = await frageDa("Ziel");
  assert.equal(f.hinweis, "Klick auf das Teil, von dem etwas abgezogen wird");
  antworten(klick([100, 100, 0]));
  f = await warteAuf(() => anforderung.value?.abgelehnt && anforderung.value, "Ablehnung Leere");
  assert.match(f.abgelehnt!.grund, /^Dort ist kein Teil/);
  const g = f;
  antworten(klick([5, 5, 5], platte.id));
  f = await warteAuf(() => anforderung.value !== g && anforderung.value, "zweite Frage");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  antworten(klick([20, 20, 10], stift.id));
  const e = await lauf;
  assert.equal(e.status, "fertig");
  assert.deepEqual(e.schritte, ["1 Körper abziehen"]);
  assert.ok(nahe(await volumen(platte.id), 8000 - Math.PI * 9 * 5));
});

await test("Vorbedingungen der Frage: ein ausgeblendetes Teil zählt nicht als gewählt und nicht als Ziel; ein gewählter Kreis zählt nicht als Körper", async () => {
  // Nur ein ausgeblendetes Teil gewählt: die erste Frage kommt, Klicks auf das ausgeblendete Teil werden abgelehnt
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const stift = await zylinder("Stift", [20, 20, -5], 3, 20);
  verstecken(stift.id);
  waehlen(stift.id);
  let lauf = starten("koerper.abziehen");
  let f = await frageDa("erste Frage");
  assert.equal(f.hinweis, "Klick auf das Teil, von dem etwas abgezogen wird");
  const f0 = f;
  antworten(klick([20, 20, 10], stift.id));
  f = await warteAuf(() => anforderung.value !== f0 && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung des ausgeblendeten Teils");
  assert.equal(f.abgelehnt!.grund, "Dort ist kein Teil – klick das Teil an, von dem etwas abgezogen wird");
  const f1 = f;
  antworten(klick([5, 5, 5], platte.id));
  f = await warteAuf(() => anforderung.value !== f1 && anforderung.value, "zweite Frage");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  const f2 = f;
  antworten(klick([20, 20, 10], stift.id));
  f = await warteAuf(() => anforderung.value !== f2 && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung des ausgeblendeten Teils (zweite Frage)");
  assert.equal(f.abgelehnt!.grund, "Dort ist kein Teil – klick das Teil an, das weg soll");
  assert.equal(koerper().length, 2, "nichts geändert");
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  // Ein Körper und ein Kreis gewählt: nur der Körper zählt, also kommt die Frage nach dem Teil, das weg soll
  await neueSzene();
  const p2 = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const s2 = await zylinder("Stift", [20, 20, -5], 3, 20);
  const k2 = await kreis("Kreis", [100, 100, 0], 5);
  waehlen(p2.id, k2);
  lauf = starten("koerper.abziehen");
  f = await frageDa("Frage bei Körper und Kreis");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  antworten(klick([20, 20, 10], s2.id));
  const e = await lauf;
  assert.equal(e.status, "fertig");
  assert.deepEqual(e.schritte, ["1 Körper abziehen"]);
  assert.ok(nahe(await volumen(p2.id), 8000 - Math.PI * 9 * 5));
  assert.ok(zustand.value.szene.objekte.has(k2), "der Kreis bleibt");
  // Nur ein Kreis gewählt: kein Körper, also die erste Frage
  waehlen(k2);
  lauf = starten("koerper.abziehen");
  f = await frageDa("Frage bei nur einem Kreis");
  assert.equal(f.hinweis, "Klick auf das Teil, von dem etwas abgezogen wird");
  abbrechen();
  await lauf;
});

await test("Bliebe nichts übrig: Frage mit „Tauschen“ (Taste T), Tauschen zieht andersherum ab – ein Schritt", async () => {
  await neueSzene();
  const gross = await quader("Gross", [0, 0, 0], 40, 40, 40);
  const klein = await quader("Klein", [10, 10, 10], 10, 10, 10);
  waehlen(klein.id, gross.id);
  const lauf = starten("koerper.abziehen");
  const f = await frageDa("Tauschen");
  assert.equal(f.hinweis, "Abziehen ließe von „Klein“ nichts übrig – andersherum?");
  assert.equal(f.punkt, false);
  assert.deepEqual(f.wahl?.map((w) => [w.wert, w.name, w.taste]), [["tauschen", "Tauschen", "t"]]);
  assert.equal(koerper().length, 2, "bis zur Antwort nichts geändert");
  antworten({ art: "wahl", wert: "tauschen" });
  const e = await lauf;
  assert.equal(e.status, "fertig");
  assert.equal((e.schritte ?? []).length, 1, "ein Verlaufsschritt");
  assert.deepEqual(koerper().map((o) => o.id), [gross.id]);
  assert.ok(nahe(await volumen(gross.id), 64000 - 1000), `Volumen ${await volumen(gross.id)}`);
});

await test("Antworten, die nichts bedeuten, lassen die Frage stehen: bei der Teil-Frage und bei „Tauschen“ – nichts geht verloren, nichts bleibt belegt", async () => {
  // Teil-Frage: Enter ohne Klick (oder eine Zahl) ist keine Antwort – dieselbe Frage kommt wieder
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const stift = await zylinder("Stift", [20, 20, -5], 3, 20);
  waehlen();
  let lauf = starten("koerper.abziehen");
  let f = await frageDa("Ziel");
  for (const a of [{ art: "fertig" }, { art: "werte", werte: [5] }] as Parameters<typeof antworten>[0][]) {
    const vorher = f;
    antworten(a);
    f = await warteAuf(() => anforderung.value !== vorher && anforderung.value, `neue Frage nach ${a.art}`);
    assert.equal(f.hinweis, "Klick auf das Teil, von dem etwas abgezogen wird", a.art);
    assert.ok(aktiv.value, `der Befehl läuft nach ${a.art} weiter`);
  }
  let vorher = f;
  antworten(klick([5, 5, 5], platte.id));
  f = await warteAuf(() => anforderung.value !== vorher && anforderung.value, "zweite Frage");
  assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird");
  for (const a of [{ art: "fertig" }, { art: "werte", werte: [5] }] as Parameters<typeof antworten>[0][]) {
    vorher = f;
    antworten(a);
    f = await warteAuf(() => anforderung.value !== vorher && anforderung.value, `neue zweite Frage nach ${a.art}`);
    assert.equal(f.hinweis, "Klick auf das Teil, das von „Platte“ abgezogen wird", a.art);
    assert.ok(aktiv.value, `der Befehl läuft nach ${a.art} weiter`);
  }
  antworten(klick([20, 20, 10], stift.id));
  assert.equal((await lauf).status, "fertig");

  // „Tauschen“: nur diese eine Wahl dreht um; eine andere Wahl fragt noch einmal. Das leere Ergebnis ist freigegeben.
  await neueSzene();
  const gross = await quader("Gross", [0, 0, 0], 40, 40, 40);
  const klein = await quader("Klein", [10, 10, 10], 10, 10, 10);
  waehlen(klein.id, gross.id);
  lauf = starten("koerper.abziehen");
  f = await frageDa("Tauschen");
  // festgehalten sind nur Ziel und Werkzeug in Weltlage, nicht das leere Ergebnis des ersten Versuchs
  assert.equal(belegteHandles().length, 2, `belegt: ${belegteHandles()}`);
  vorher = f;
  antworten({ art: "wahl", wert: "irgendwas" });
  f = await warteAuf(() => anforderung.value !== vorher && anforderung.value, "neue Frage nach fremder Wahl");
  assert.equal(f.hinweis, "Abziehen ließe von „Klein“ nichts übrig – andersherum?", "nicht getauscht");
  assert.equal(koerper().length, 2, "nichts geändert");
  antworten({ art: "wahl", wert: "tauschen" });
  const e = await lauf;
  assert.equal(e.status, "fertig");
  assert.deepEqual(koerper().map((o) => o.id), [gross.id]);
});

await test("Gegenprobe Esc: bei der Frage abbrechen → abgebrochen, Szene gleich, keine belegten Handles", async () => {
  await neueSzene();
  const gross = await quader("Gross", [0, 0, 0], 40, 40, 40);
  const klein = await quader("Klein", [10, 10, 10], 10, 10, 10);
  waehlen(klein.id, gross.id);
  const vorher = zustand.value;
  const lauf = starten("koerper.abziehen");
  await frageDa("Tauschen");
  abbrechen();
  const e = await lauf;
  assert.equal(e.status, "abgebrochen");
  assert.equal((e.schritte ?? []).length, 0);
  assert.equal(zustand.value, vorher, "Szene unverändert");
  assert.deepEqual(belegteHandles(), []);
  assert.equal(aktiv.value, null);
});

await test("Auch andersherum nichts übrig (zwei gleiche Teile): Frage bleibt mit Begründung, Esc beendet", async () => {
  await neueSzene();
  const a = await quader("A", [0, 0, 0], 10, 10, 10);
  const b = await quader("B", [0, 0, 0], 10, 10, 10);
  waehlen(a.id, b.id);
  const lauf = starten("koerper.abziehen");
  const f = await frageDa("Tauschen");
  antworten({ art: "wahl", wert: "tauschen" });
  const g = await warteAuf(() => anforderung.value !== f && anforderung.value?.abgelehnt && anforderung.value, "Ablehnung");
  assert.equal(g.abgelehnt!.grund, "Auch andersherum bleibt nichts übrig – Esc bricht ab");
  assert.equal(koerper().length, 2);
  abbrechen();
  assert.equal((await lauf).status, "abgebrochen");
  assert.deepEqual(belegteHandles(), []);
});

await test("Werkstatt-Weg: zwei gewählt, Ergebnis nicht leer → sofort ein Schritt, keine Frage", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const stift = await zylinder("Stift", [20, 20, -5], 3, 20);
  waehlen(platte.id, stift.id);
  const lauf = starten("koerper.abziehen");
  const e = await lauf;
  assert.equal(anforderung.value, null);
  assert.equal(e.status, "fertig");
  assert.deepEqual(e.schritte, ["1 Körper abziehen"]);
  assert.ok(nahe(await volumen(platte.id), 8000 - Math.PI * 9 * 5));
  assert.deepEqual(zustand.value.auswahl.objekte, [platte.id]);
});

await test("Drei Teile gewählt, Ergebnis nicht leer → ein Schritt „2 Körper abziehen“", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  const s1 = await zylinder("S1", [10, 20, -5], 3, 20);
  const s2 = await zylinder("S2", [30, 20, -5], 3, 20);
  waehlen(platte.id, s1.id, s2.id);
  const e = await starten("koerper.abziehen");
  assert.equal(e.status, "fertig");
  assert.deepEqual(e.schritte, ["2 Körper abziehen"]);
  assert.ok(nahe(await volumen(platte.id), 8000 - 2 * Math.PI * 9 * 5));
});

await test("Vereinen und Schneiden fragen nicht: ein Körper gewählt → Fehler wie bisher", async () => {
  await neueSzene();
  const platte = await quader("Platte", [0, 0, 0], 40, 40, 5);
  waehlen(platte.id);
  for (const id of ["koerper.vereinen", "koerper.schneiden"]) {
    const e = await starten(id);
    assert.equal(e.status, "fehler", id);
    assert.match(e.meldung ?? "", /mindestens zwei Körper wählen/);
    assert.equal(anforderung.value, null);
  }
});

await test("Vereinen getrennter Körper: zwei Teile, die sich nicht berühren, ergeben einen Hinweis; berühren sie sich, keinen", async () => {
  await neueSzene();
  const a = await quader("A", [0, 0, 0], 10, 10, 10);
  const b = await quader("B", [50, 0, 0], 10, 10, 10);
  waehlen(a.id, b.id);
  const e = await starten("koerper.vereinen");
  assert.equal(e.status, "fertig");
  assert.equal(meldung.value?.text, "Die Körper berühren sich nicht – ein Objekt aus 2 Teilen");
  // Gegenprobe: sich überlappende Teile ergeben ein Teil und keinen Hinweis
  await neueSzene();
  const c = await quader("C", [0, 0, 0], 10, 10, 10);
  const d = await quader("D", [5, 0, 0], 10, 10, 10);
  waehlen(c.id, d.id);
  assert.equal((await starten("koerper.vereinen")).status, "fertig");
  assert.equal(koerper().length, 1);
  assert.ok(!/berühren sich nicht/.test(meldung.value?.text ?? ""), meldung.value?.text);
});

await test("kontextmenueWerkzeuge: höchstens 4, nur formen/kanten/kombinieren, leer → nichts, Netz nur Bohrung; Kontextleiste unberührt", () => {
  // Alle Werkzeuge als gebaut gedacht (wie in befehle-test.ts)
  const alle = alleBefehle().map((b) => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }) as Befehl);
  // mit einer gezeichneten, geschlossenen Fläche (sonst fehlt „Hochziehen“ – der Test danach)
  const ids = (lage: Parameters<typeof kontextmenueWerkzeuge>[0]["lage"], anordnung: Parameters<typeof kontextmenueWerkzeuge>[2] = "klassisch") => kontextmenueWerkzeuge({ lage, geschlossen: true }, alle, anordnung).map((b) => b.id);
  assert.equal(KONTEXTMENUE_MAX, 4);
  for (const lage of ["leer", "koerper", "mehrere", "eben", "rund", "kante", "kurve", "netz"] as const) {
    const l = kontextmenueWerkzeuge({ lage }, alle);
    assert.ok(l.length <= 4, `${lage}: ${l.length}`);
    for (const b of l) assert.ok(["formen", "kanten", "kombinieren"].includes(b.kategorie), `${lage}: ${b.id} ist ${b.kategorie}`);
  }
  assert.deepEqual(ids("leer"), []);
  assert.deepEqual(ids("koerper"), ["koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"]);
  assert.deepEqual(ids("mehrere"), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden"]);
  assert.deepEqual(ids("kante"), ["bearbeiten.rundung", "bearbeiten.fase"]);
  assert.deepEqual(ids("eben"), ["bearbeiten.versatz", "koerper.hochziehen", "koerper.bohrung", "bearbeiten.schale"], "bei fünf passenden nur die ersten vier");
  assert.deepEqual(ids("netz"), ["koerper.bohrung"]);
  assert.deepEqual(ids("koerper", "gefuehrt"), ["koerper.loch", "koerper.bohrung", "bearbeiten.schale", "bearbeiten.ausschnitt"], "nur in „Geführt“ steht das runde Loch im Menü");
  // ohne gezeichnete Fläche kein „Hochziehen“ – Wand ziehen, Bohrung, Schale bleiben vorn
  const ohneFlaeche = kontextmenueWerkzeuge({ lage: "eben", geschlossen: false }, alle, "klassisch").map((b) => b.id);
  assert.ok(!ohneFlaeche.includes("koerper.hochziehen"), ohneFlaeche.join(", "));
  assert.deepEqual(ohneFlaeche.slice(0, 3), ["bearbeiten.versatz", "koerper.bohrung", "bearbeiten.schale"]);
  // Nicht gebaut → nie im Menü
  assert.deepEqual(kontextmenueWerkzeuge({ lage: "kante" }, alle.map((b) => (b.id === "bearbeiten.rundung" ? { ...b, ausfuehren: undefined } : b))).map((b) => b.id), ["bearbeiten.fase"]);
});

// Was der Nutzer sieht und auslöst, wenn er eine Linie gezeichnet hat: die gezeichneten Flächen bestimmt die App
// (app/regionen.ts) – dieselben nehmen Kontextmenü, Kontextleiste und „Was möchtest du tun?“ und der Befehl selbst
await test("Hochziehen braucht eine geschlossene gezeichnete Fläche: offene Linie → nicht angeboten, gestartet endet es sofort mit einem Satz; mit Rechteck angeboten, es fragt nach der Höhe", async () => {
  await neueSzene();
  const zeichnen = async (id: string, ...antw: Parameters<typeof antworten>[0][]) => {
    const lauf = starten(id);
    for (const a of antw) {
      const f = await frageDa(id);
      antworten(a);
      await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
    }
    assert.equal((await lauf).status, "fertig", meldung.value?.text);
  };
  const angeboten = () => {
    const l = auswahlLage(zustand.value);
    return [...kontextmenueWerkzeuge(l, alleBefehle(), "klassisch"), ...kontextWerkzeuge(l, alleBefehle(), "gefuehrt"), ...passendeWerkzeuge(l.lage, alleBefehle(), "werkstatt")].map((b) => b.id);
  };
  // Linienzug mit zwei Punkten, Enter: offen – keine gezeichnete Fläche
  await zeichnen("kurven.polylinie", klick([0, 0, 0]), klick([30, 0, 0]), { art: "fertig" });
  await regionenAktuell();
  await warteAuf(() => !regionenRechnen.value, "gezeichnete Flächen bestimmt");
  assert.equal(regionen.value.length, 0);
  assert.equal(auswahlLage(zustand.value).lage, "kurve", "die Linie ist gewählt");
  assert.ok(!angeboten().includes("koerper.hochziehen"), angeboten().join(", "));
  // Trotzdem gestartet (Suche, Taste): sofort zu Ende, mit einem Satz in Alltagssprache – keine Frage nach einer Fläche
  const lauf = starten("koerper.hochziehen");
  const r = await Promise.race([lauf, schlaf(2000).then(() => null)]);
  const frage = anforderung.value?.hinweis ?? null;
  if (!r) {
    abbrechen();
    await lauf;
  }
  assert.equal(frage, null, "fragt nach einer gezeichneten Fläche, die es nicht gibt");
  assert.equal(r?.status, "fehler");
  assert.equal(r?.meldung, "Hochziehen geht nur mit einer geschlossenen Form – verbinde das Ende mit dem Anfang oder zeichne ein Rechteck.");
  assert.equal(meldung.value?.text, r?.meldung);
  assert.equal(koerper().length, 0);
  // Gegenprobe: ein Rechteck daneben – jetzt gibt es eine Fläche, Hochziehen steht zur Wahl und fragt nach der Höhe
  await zeichnen("kurven.rechteck", klick([0, 10, 0]), tippen(40, 20));
  await warteAuf(() => regionen.value.length === 1 && !regionenRechnen.value, "gezeichnete Fläche des Rechtecks");
  assert.equal(auswahlLage(zustand.value).lage, "kurve");
  assert.ok(angeboten().filter((id) => id === "koerper.hochziehen").length === 3, angeboten().join(", "));
  const hoch = starten("koerper.hochziehen");
  const f = await frageDa("Höhe");
  assert.deepEqual(f.felder.map((x) => x.name), ["Höhe"]);
  abbrechen();
  assert.equal((await hoch).status, "abgebrochen");
});

await test("auswahlLage: eine gewählte Fläche ohne bekannte Flächenart zählt als eben, erst eine als rund gemeldete macht die Auswahl rund", () => {
  const koerper = { id: "a", name: "a", art: "koerper", handle: 1, sichtbar: true, gesperrt: false } as unknown as SzObjekt;
  const z = (teile: { objekt: string; art: "flaeche" | "kante"; tag: number }[]) => ({ szene: mitObjekt(leereSzene(), koerper), auswahl: { objekte: [], teile } }) as unknown as Parameters<typeof auswahlLage>[0];
  const flaechen = [{ objekt: "a", art: "flaeche" as const, tag: 1 }, { objekt: "a", art: "flaeche" as const, tag: 2 }];
  assert.equal(auswahlLage(z(flaechen)).lage, "eben", "ohne Auswahl-Info (Standard) eben");
  assert.equal(auswahlLage(z(flaechen), () => undefined).lage, "eben", "Art unbekannt → eben");
  assert.equal(auswahlLage(z(flaechen), (_o, t) => (t === 1 ? "eben" : undefined)).lage, "eben", "eine eben, eine unbekannt → eben");
  assert.equal(auswahlLage(z(flaechen), (_o, t) => (t === 2 ? "rund" : undefined)).lage, "rund", "eine rund, eine unbekannt → rund");
});

console.log(`${n} Tests bestanden`);
process.exit(0);
