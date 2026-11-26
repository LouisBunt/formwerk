// Vorschau-Takt: neueste Anfrage gewinnt, letzte gültige bleibt, Abbruch verwirft späte Ergebnisse.
import assert from "node:assert/strict";
import { Vorschau } from "../src/befehle/vorschau.ts";
import { KernFehler } from "../src/kern2/protokoll.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void>) => (await f(), n++, console.log(`✓ ${name}`));
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));

await test("Zwischenstände fallen weg, der neueste wird gerechnet", async () => {
  const gerechnet: number[] = [];
  const v = new Vorschau(async (p: number) => (gerechnet.push(p), await schlaf(10), p * 2));
  for (let i = 1; i <= 20; i++) v.setze(i); // schneller Zug am Griff
  await v.untaetig();
  assert.deepEqual(gerechnet, [1, 20]);
  assert.equal(v.zustand.ergebnis, 40);
});

await test("Fehler: letzte gültige Vorschau bleibt stehen", async () => {
  const v = new Vorschau(async (r: number) => {
    if (r > 5) throw new Error("Rundung zu groß");
    return r;
  });
  v.setze(2);
  await v.untaetig();
  v.setze(9);
  await v.untaetig();
  assert.equal(v.zustand.ergebnis, 2);
  assert.match(v.zustand.fehler!.message, /zu groß/);
  v.setze(3);
  await v.untaetig();
  assert.equal(v.zustand.ergebnis, 3);
  assert.equal(v.zustand.fehler, null);
});

await test("Freigeben: ersetzte und verspätete Ergebnisse werden freigegeben, übernommene nicht", async () => {
  const frei: number[] = [];
  const v = new Vorschau(async (p: number) => (await schlaf(5), p), (e) => frei.push(e));
  v.setze(1);
  await v.untaetig();
  v.setze(2);
  await v.untaetig();
  assert.deepEqual(frei, [1]);
  v.setze(3);
  v.verwerfen(); // Abbrechen, während 3 noch rechnet
  await v.untaetig();
  assert.deepEqual(frei, [1, 2, 3]);
  assert.equal(v.zustand.ergebnis, null);
  v.setze(4);
  await v.untaetig();
  assert.equal(v.uebernehmen(), 4);
  v.verwerfen();
  assert.deepEqual(frei, [1, 2, 3]);
});

// Derselbe Parameter noch einmal: beim Ziehen meldet die Ansicht je Bild einen Wert, und im selben Rasterschritt ist es
// derselbe – gerechnet wird er einmal. Sollwerte: die Folge der Rechnungen, wie sie ohne Wiederholung sein muss.
await test("Derselbe Parameter rechnet nicht neu – weder während seine Rechnung läuft noch wenn sein Ergebnis steht", async () => {
  const gerechnet: number[] = [];
  let meldungen = 0;
  const v = new Vorschau(async (p: number) => (gerechnet.push(p), await schlaf(5), p * 2));
  v.onAenderung = () => meldungen++;
  v.setze(3);
  v.setze(3); // nächstes Zeigerbild im selben Rasterschritt, die Rechnung läuft noch
  await v.untaetig();
  v.setze(3); // und noch eins, das Ergebnis steht schon
  await v.untaetig();
  assert.deepEqual(gerechnet, [3]);
  assert.equal(meldungen, 1, "eine Rechnung, eine Meldung");
  assert.ok(v.passtZu(3));
  assert.equal(v.zustand.ergebnis, 6);
});

await test("Die neueste gewinnt auch zurück: läuft 1 und wartet 2, gilt nach einem weiteren „1“ die laufende – 2 fällt weg", async () => {
  const gerechnet: number[] = [];
  const v = new Vorschau(async (p: number) => (gerechnet.push(p), await schlaf(5), p));
  v.setze(1);
  v.setze(2);
  assert.equal(v.zustand.veraltet, true);
  v.setze(1);
  assert.equal(v.zustand.veraltet, false, "nichts wartet mehr");
  await v.untaetig();
  assert.deepEqual(gerechnet, [1]);
  assert.ok(v.passtZu(1));
});

await test("Kein Ergebnis mehr, also neu rechnen: nach verwerfen (auch mitten in der Rechnung) und nach uebernehmen", async () => {
  const gerechnet: number[] = [], frei: number[] = [];
  const v = new Vorschau(async (p: number) => (gerechnet.push(p), await schlaf(5), p), (e) => frei.push(e));
  v.setze(4);
  await v.untaetig();
  v.verwerfen();
  v.setze(4);
  await v.untaetig();
  assert.deepEqual(gerechnet, [4, 4]);
  v.setze(5);
  v.verwerfen(); // die laufende Rechnung für 5 ist damit abgebrochen – ihr Ergebnis zählt nicht
  v.setze(5);
  await v.untaetig();
  assert.deepEqual(gerechnet, [4, 4, 5, 5]);
  assert.deepEqual(frei, [4, 4, 5], "das abgebrochene Ergebnis wird freigegeben, das neue steht");
  assert.equal(v.uebernehmen(), 5);
  v.setze(5);
  await v.untaetig();
  assert.deepEqual(gerechnet, [4, 4, 5, 5, 5], "das übernommene Ergebnis gehört dem Aufrufer – die Vorschau rechnet ihr eigenes");
});

await test("Nach einem Fehler, der keine Ablehnung des Kerns ist, wird derselbe Parameter wieder versucht; der zuletzt gültige rechnet neu und nimmt den Fehler weg", async () => {
  const gerechnet: number[] = [];
  const v = new Vorschau(async (r: number) => {
    gerechnet.push(r);
    if (r > 5) throw new Error("Rundung zu groß");
    return r;
  });
  v.setze(2);
  await v.untaetig();
  v.setze(9);
  await v.untaetig();
  v.setze(9);
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, 9]);
  assert.match(v.zustand.fehler!.message, /zu groß/);
  v.setze(2); // steht noch als letzte gültige Vorschau da – aber mit dem Fehler von 9
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, 9, 2]);
  assert.equal(v.zustand.fehler, null);
  assert.ok(v.passtZu(2));
});

// Zieht jemand über die Grenze hinaus (Radius zu groß), meldet die Ansicht denselben nicht baubaren Wert viele Bilder
// lang. Sollwerte: die Folge der Rechnungen – der abgelehnte Wert einmal, nach jedem anderen Wert wieder neu.
await test("Vom Kern abgelehnt (Geometrie, Eingabe): derselbe Parameter rechnet nicht noch einmal, der Fehler bleibt stehen; nach einem anderen Wert, nach verwerfen und nach einer Unterbrechung des Kerns wird wieder gerechnet", async () => {
  const gerechnet: number[] = [];
  let unterbrochen = false, meldungen = 0;
  const v = new Vorschau(async (r: number) => {
    gerechnet.push(r);
    if (unterbrochen) throw new KernFehler({ code: "kern_abgestuerzt", text: "Der Rechenkern wurde unterbrochen." });
    if (r > 5) throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: "Rundung zu groß" });
    // der native Kern wirft einen Error mit `code`, ohne die Klasse KernFehler
    if (r < 0) throw Object.assign(new Error("Radius muss größer als 0 sein"), { code: "ungueltige_eingabe" });
    return r;
  });
  v.onAenderung = () => meldungen++;
  v.setze(2);
  await v.untaetig();
  for (let bild = 0; bild < 3; bild++) {
    v.setze(9);
    await v.untaetig();
  }
  assert.deepEqual(gerechnet, [2, 9]);
  assert.equal(meldungen, 2, "je Rechnung eine Meldung");
  assert.match(v.zustand.fehler!.message, /zu groß/);
  assert.equal(v.zustand.ergebnis, 2, "die letzte gültige Vorschau bleibt");
  assert.equal(v.passtZu(9), false);
  v.setze(-1);
  await v.untaetig();
  v.setze(-1);
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, -1]);
  v.setze(9); // ein anderer Wert lag dazwischen: gemerkt ist nur der zuletzt abgelehnte
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, -1, 9]);
  v.verwerfen();
  v.setze(9);
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, -1, 9, 9]);
  unterbrochen = true;
  v.setze(3);
  await v.untaetig();
  unterbrochen = false;
  v.setze(3); // die Unterbrechung lag nicht am Wert
  await v.untaetig();
  assert.deepEqual(gerechnet, [2, 9, -1, 9, 9, 3, 3]);
  assert.equal(v.zustand.fehler, null);
  assert.ok(v.passtZu(3));
});

await test("Kommt der abgelehnte Wert wieder, während ein anderer gerechnet wird, wartet er und wird noch einmal gerechnet – gemerkt ist nur der zuletzt abgelehnte", async () => {
  const gerechnet: number[] = [];
  const v = new Vorschau(async (r: number) => {
    gerechnet.push(r);
    await schlaf(5);
    if (r > 5) throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: "Rundung zu groß" });
    return r;
  });
  v.setze(9);
  await v.untaetig();
  v.setze(4); // läuft
  v.setze(9); // wartet: mit dem Ergebnis von 4 ist der Fehler von 9 nicht mehr der Stand der Vorschau
  await v.untaetig();
  assert.deepEqual(gerechnet, [9, 4, 9]);
  assert.match(v.zustand.fehler!.message, /zu groß/);
  assert.equal(v.zustand.ergebnis, 4);
});

await test("Objekte zählen nach Identität: dasselbe Objekt rechnet nicht neu, ein gleiches neues schon", async () => {
  let rechnungen = 0;
  const v = new Vorschau(async (p: { r: number }) => (rechnungen++, p.r));
  const plan = { r: 1 };
  v.setze(plan);
  await v.untaetig();
  v.setze(plan);
  await v.untaetig();
  assert.equal(rechnungen, 1);
  v.setze({ r: 1 });
  await v.untaetig();
  assert.equal(rechnungen, 2);
});
console.log(`\nAlle ${n} Vorschau-Tests bestanden.`);
