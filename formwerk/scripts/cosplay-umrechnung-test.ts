// Skelett-Umrechnung (src/cosplay/umrechnung.ts): node scripts/cosplay-umrechnung-test.ts
// Sollwerte analytisch aus den Knochenlagen. Die Fälle stammen aus dem geprüften Entwurf (Y oben, darum `oben: 1`),
// dazu Formwerk-Lage (Z oben, Standard) und Kantenfälle.
import assert from "node:assert/strict";
import { knochenSkalierung, lbs, transformiere, umrechnen, type Gewicht, type UmrechnungsSkelett } from "../src/cosplay/umrechnung.ts";

let anzahl = 0;
const T = 1e-4;
function nah(a: ArrayLike<number>, b: ArrayLike<number>, msg: string) {
  assert.equal(a.length, b.length, `${msg}: Länge`);
  for (let i = 0; i < b.length; i++) assert.ok(Math.abs(a[i] - b[i]) < T, `${msg}: [${i}] ${a[i]} != ${b[i]}`);
}
function test(name: string, fn: () => void) {
  fn();
  anzahl++;
  console.log("✓ " + name);
}
type K = { kopf: [number, number, number]; ende: [number, number, number]; breite: number; tiefe: number; eltern: string | null };
const skel = (): Record<string, K> => ({
  huefte: { kopf: [0, 0, 0], ende: [0, 1, 0], breite: 0.4, tiefe: 0.2, eltern: null },
  arm: { kopf: [0, 1, 0], ende: [0, 2, 0], breite: 0.2, tiefe: 0.1, eltern: "huefte" },
});
const zu = { huefte: "huefte", arm: "arm" };
const Y = { oben: 1 as const };
const punkte = new Float32Array([0.1, 0.5, 0.05, 0.1, 1.5, 0.05, -0.2, 1.8, 0.1, 0.3, 0.2, -0.1]);
const gw: Gewicht[][] = [[{ knochen: "huefte", gewicht: 1 }], [{ knochen: "arm", gewicht: 1 }], [{ knochen: "arm", gewicht: 0.5 }, { knochen: "huefte", gewicht: 0.5 }], [{ knochen: "huefte", gewicht: 1 }]];

for (const h of [0, 0.5, 1]) test(`Identität bei gleichen Skeletten, h=${h}`, () => nah(umrechnen(punkte, gw, skel(), skel(), zu, h, Y), punkte, "identisch"));

for (const h of [0, 0.5, 1])
  test(`Reine gleichmäßige Skalierung ×2,5, h=${h}`, () => {
    const k = 2.5, z = skel();
    for (const b of Object.values(z)) {
      b.kopf = b.kopf.map((c) => c * k) as K["kopf"];
      b.ende = b.ende.map((c) => c * k) as K["ende"];
      b.breite *= k;
      b.tiefe *= k;
    }
    nah(umrechnen(punkte, gw, skel(), z, zu, h, Y), punkte.map((c) => c * k), "skaliert");
  });

test("Ein Knochen 1,5× entlang der Achse: nur gewichtete Punkte bewegen sich", () => {
  const z = skel();
  z.arm.ende = [0, 2.5, 0]; // Länge 1 → 1,5
  const r = umrechnen(punkte, gw, skel(), z, zu, 0, Y);
  nah(r.slice(0, 3), [0.1, 0.5, 0.05], "Hüfte-Punkt fest");
  nah(r.slice(9, 12), [0.3, 0.2, -0.1], "Hüfte-Punkt 2 fest");
  nah(r.slice(3, 6), [0.1, 1 + 0.5 * 1.5, 0.05], "Arm-Punkt gestreckt");
  // 50/50: Mittel aus gestreckt (y = 1 + 0,8 · 1,5 = 2,2) und unverändert (1,8)
  nah(r.slice(6, 9), [-0.2, 2.0, 0.1], "Mischgewicht");
});

test("Gewichte mit Summe ≠ 1 werden normiert; Summe 0 bleibt unverändert", () => {
  const z = skel();
  z.arm.ende = [0, 2.5, 0];
  const m = knochenSkalierung(skel(), z, zu, 0, Y);
  const p = new Float32Array([0.1, 1.5, 0.05, 0.1, 1.5, 0.05, 0.1, 1.5, 0.05]);
  const r = lbs(p, [[{ knochen: "arm", gewicht: 0.25 }], [{ knochen: "arm", gewicht: 2 }], []], m);
  nah(r.slice(0, 3), [0.1, 1.75, 0.05], "Summe 0,25 → 1");
  nah(r.slice(3, 6), [0.1, 1.75, 0.05], "Summe 2 → 1");
  nah(r.slice(6, 9), [0.1, 1.5, 0.05], "ohne Gewicht");
});

test("Heldenhaftigkeit 0/1/0,5: Querschnitt", () => {
  const z = skel();
  z.arm.breite = 0.1; // halbe Breite (X), gleiche Höhe
  const p = new Float32Array([0.1, 1.5, 0]);
  const g = [[{ knochen: "arm", gewicht: 1 }]];
  nah(umrechnen(p, g, skel(), z, zu, 0, Y), [0.05, 1.5, 0], "h=0 halbe Breite");
  nah(umrechnen(p, g, skel(), z, zu, 1, Y), [0.1, 1.5, 0], "h=1 Quellproportion");
  nah(umrechnen(p, g, skel(), z, zu, 0.5, Y), [0.075, 1.5, 0], "h=0,5 Mitte");
});

test("Heldenhaftigkeit 1 skaliert gleichmäßig auf die Zielhöhe", () => {
  const z = skel();
  for (const b of Object.values(z)) {
    b.kopf = b.kopf.map((c) => c * 0.5) as K["kopf"];
    b.ende = b.ende.map((c) => c * 0.5) as K["ende"];
  }
  z.arm.breite = 0.02; // bei h=1 ohne Wirkung
  nah(umrechnen(new Float32Array([0.1, 1.5, 0.2]), [[{ knochen: "arm", gewicht: 1 }]], skel(), z, zu, 1, Y), [0.05, 0.75, 0.1], "h=1");
});

test("Drehung eines Kindknochens", () => {
  const z = skel();
  z.arm.ende = [1, 1, 0]; // +Y → +X, gleiche Länge
  const p = new Float32Array([0, 1.5, 0, 0, 0.5, 0]);
  const g = [[{ knochen: "arm", gewicht: 1 }], [{ knochen: "huefte", gewicht: 1 }]];
  const r0 = umrechnen(p, g, skel(), z, zu, 0, Y);
  nah(r0.slice(0, 3), [0.5, 1, 0], "h=0");
  nah(r0.slice(3, 6), [0, 0.5, 0], "Elternknochen unverändert");
  // Zielhöhe 1 gegen Quellhöhe 2 → s = 0,5; (0, 0,5, 0) vom Gelenk → 0,25 lang, nach +X gedreht
  nah(umrechnen(p, g.slice(0, 1), skel(), z, zu, 1, Y).slice(0, 3), [0.25, 1, 0], "h=1");
});

test("Das Gelenk (kopf) landet bei h=0 und h=1 genau am Zielgelenk", () => {
  const z = skel();
  z.arm.kopf = [0.3, 1, 0];
  z.arm.ende = [0.3, 2, 0];
  for (const h of [0, 1]) nah(transformiere(knochenSkalierung(skel(), z, zu, h, Y).get("arm")!, 0, 1, 0), [0.3, 1, 0], `Kopf h=${h}`);
});

// ── Formwerk-Lage: Z oben (Standard) ──
const skelZ = (f = 1): UmrechnungsSkelett => ({
  rumpf: { kopf: [0, 0, 0], ende: [0, 0, 500 * f], breite: 300 * f, tiefe: 200 * f },
  unterarm: { kopf: [200 * f, 0, 400 * f], ende: [200 * f, 0, 150 * f], breite: 60 * f, tiefe: 50 * f, eltern: "rumpf" },
});
const zuZ = { rumpf: "rumpf", unterarm: "unterarm" };
test("Z oben: Heldenhaftigkeit 1 nimmt die Körperhöhe entlang Z (Standard)", () => {
  // Ziel halb so groß: Höhe 500 → 250; Punkt am Unterarm 50 mm unter dem Ellbogen, 20 mm seitlich
  const p = new Float32Array([220, 0, 350]);
  nah(umrechnen(p, [[{ knochen: "unterarm", gewicht: 1 }]], skelZ(), skelZ(0.5), zuZ, 1), [110, 0, 175], "h=1, Z oben");
});
test("Unterarm 1,2× länger: Punkt am Handgelenk wandert 50 mm nach unten, Rumpf bleibt", () => {
  const z = { ...skelZ(), unterarm: { ...skelZ().unterarm, ende: [200, 0, 100] as const } };
  const p = new Float32Array([200, 0, 150, 0, 0, 250]);
  const r = umrechnen(p, [[{ knochen: "unterarm", gewicht: 1 }], [{ knochen: "rumpf", gewicht: 1 }]], skelZ(), z, zuZ, 0);
  nah(r, [200, 0, 100, 0, 0, 250], "gestreckt");
});
test("Zuordnung als Map, unbekannte Knochen werden übergangen", () => {
  const m = knochenSkalierung(skelZ(), skelZ(), new Map([["unterarm", "unterarm"], ["fehlt", "rumpf"], ["rumpf", "fehlt"]]));
  assert.deepEqual([...m.keys()], ["unterarm"]);
});
test("Entarteter Knochen (Länge 0): nur verschoben", () => {
  const q: UmrechnungsSkelett = { a: { kopf: [1, 2, 3], ende: [1, 2, 3], breite: 1, tiefe: 1 } };
  const z: UmrechnungsSkelett = { a: { kopf: [4, 4, 4], ende: [4, 4, 9], breite: 1, tiefe: 1 } };
  nah(transformiere(knochenSkalierung(q, z, { a: "a" }).get("a")!, 1, 2, 3), [4, 4, 4], "verschoben");
});
test("Verhältnis der Körpergrößen vorgegeben: gilt statt der Ausdehnung (Haltung des Ziels zählt nicht); ungültige Vorgabe → Ausdehnung", () => {
  // gleiche Skelette (Ausdehnung 1:1), Vorgabe 2: bei h = 1 doppelt so weit vom Ellbogen
  const p = new Float32Array([220, 0, 350]), g = [[{ knochen: "unterarm", gewicht: 1 }]];
  nah(umrechnen(p, g, skelZ(), skelZ(), zuZ, 1, { verhaeltnis: 2 }), [240, 0, 300], "Vorgabe 2");
  for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) nah(umrechnen(p, g, skelZ(), skelZ(), zuZ, 1, { verhaeltnis: v }), p, `Vorgabe ${v} übergangen`);
});

console.log(`\n${anzahl} Tests bestanden`);
