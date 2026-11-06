// Vorschau-Takt: neueste Anfrage gewinnt, letzte gültige bleibt, Abbruch verwirft späte Ergebnisse.
import assert from "node:assert/strict";
import { Vorschau } from "../src/befehle/vorschau.ts";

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
console.log(`\nAlle ${n} Vorschau-Tests bestanden.`);
