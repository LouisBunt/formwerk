// F7: analytische Planmaße, echte BRep-Paare, BVH-Distanzen und Befehls-/G1-Verhalten.
import assert from "node:assert/strict";
import { durchmesserAuto, PASSUNG_SPALT, SCHARNIER_START, scharnierPlan, scharnierBauen, profilUmriss, schliesshuelle, type ScharnierQuelle, type ScharnierEingabe } from "../src/werkzeuge/scharniergeometrie.ts";
import { bewegungPruefen } from "../src/analyse/bewegung.ts";
import type { Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let n = 0, fernPhase = false;
async function test(name: string, f: () => unknown | Promise<unknown>) { if (process.argv.includes("--nur-fern") && !fernPhase) return; const filter = process.argv.find(a => a.startsWith("--testfilter="))?.slice(13); if (filter && !new RegExp(filter).test(name)) return; await f(); n++; console.log(`✓ ${name}`); }
const nah = (ist: number, soll: number, tol = 1e-7) => assert.ok(Math.abs(ist - soll) <= tol, `${ist} ≠ ${soll}`);
function quellen(Ha = 8, Hb = 8, s = 2, L = 50): [ScharnierQuelle, ScharnierQuelle] { return [{ id: "a", min: [-21, 0, 0], max: [-s / 2, L, Ha], kante: { typ: "linie", a: [-s / 2, 0, Ha], b: [-s / 2, L, Ha] } }, { id: "b", min: [s / 2, 0, 0], max: [21, L, Hb], kante: { typ: "linie", a: [s / 2, 0, Hb], b: [s / 2, L, Hb] } }]; }
const base = { situation: "S1" as const, quellen: quellen(), durchmesser: 8, anzahl: 5, laenge: 40 };
// F13 (druckerfrei): Spalt 0,3 (Passung normal), Zugabe 0,2, axialer Mindestspalt 0,4, Mindestwand 0,9 – Startwerte
// Neuer Fall 6: Segmentspalt = aufrunden(max(0,3·√2; 0,4); 0,05) = aufrunden(0,4243) = 0,45
await test("Startwerte: g=0,3; a=0,45; ℓ=(40−4·0,45)/5=7,64; r_k=4−0,9=3,1; Grundteil hat Außenknöchel", () => { const p = scharnierPlan(base); nah(p.spalt, .3); nah(p.segmentspalt, .45); nah(p.segmentlaenge, 7.64); nah(p.kegelRadius, 3.1); assert.deepEqual(p.segmente.map(s => s.rolle), [0, 1, 0, 1, 0]); nah(p.achse[1], 5); assert.deepEqual(SCHARNIER_START, { spalt: .3, zugabe: .2, axialMin: .4, wand: .9, stift: 1.75 }); });
await test("Passung und Parameter: straff 0,25 → a 0,4 · leicht 0,4 → a 0,6; axialMin, Wand, Zugabe frei; Ø auto 6", () => {
  assert.deepEqual(PASSUNG_SPALT, { straff: .25, normal: .3, leicht: .4 });
  nah(scharnierPlan({ ...base, spalt: PASSUNG_SPALT.straff }).segmentspalt, .4); // max(0,354; 0,4) = 0,4
  nah(scharnierPlan({ ...base, spalt: PASSUNG_SPALT.leicht }).segmentspalt, .6); // aufrunden(0,566) = 0,6
  nah(scharnierPlan({ ...base, axialMin: .6 }).segmentspalt, .6);
  nah(scharnierPlan({ ...base, wand: 1 }).kegelRadius, 3);
  for (const g of [.1, .3, .5, 1.5]) { const p = scharnierPlan({ ...base, spalt: g, durchmesser: 12, anzahl: 3 }); nah(p.spalt, g); assert.ok(p.segmentspalt / Math.SQRT2 >= p.spalt - 1e-8); assert.ok(p.segmentspalt >= .4 - 1e-9); }
  assert.throws(() => scharnierPlan({ ...base, spalt: .05 }), /Spalt/);
  nah(durchmesserAuto(.9), 6); nah(durchmesserAuto(2), 8);
  nah(scharnierPlan({ ...base, durchmesser: undefined, anzahl: 3 }).durchmesser, 6);
  nah(scharnierPlan({ ...base, wand: 2, durchmesser: undefined, anzahl: 3 }).durchmesser, 8);
  const st = scharnierPlan({ ...base, bauart: "stift", zugabe: .3 }); nah(st.teile[0].bohrRadius * 2, 2.05); nah(st.teile[1].bohrRadius * 2, 2.1);
});
await test("S1 hohe Kiste/flache Klappe erhält Schließhüllen-Steg", () => { const p = scharnierPlan({ ...base, quellen: quellen(30, 4, 15) }); nah(p.achse[2], 17); nah(p.teile[1].steg!, 8 / Math.SQRT2); assert.equal(p.teile[0].steg, null); });
await test("S2 spiegelt geschlossene Klappe auf den Boden; Achshöhe=(0+34)/2", () => { const qs = quellen(30, 4); qs[1] = { id: "b", min: [-21, 0, 30], max: [-1, 50, 34], kante: { ...qs[0].kante } }; const p = scharnierPlan({ ...base, quellen: qs, situation: "S2" }); nah(p.achse[2], 17); nah(p.teile[1].oberkante, -13); nah(p.teile[1].druckMatrix[14], 34); });
await test("Ablehnungen: gleicher Körper, gerade/parallel/waagrecht, Achstiefe, gerades n, Spalt, Überlappung, Steg", () => { assert.throws(() => scharnierPlan({ ...base, quellen: [base.quellen[0], base.quellen[0]] }), /verschiedene/); assert.throws(() => scharnierPlan({ ...base, anzahl: 4 }), /ungerade/); assert.throws(() => scharnierPlan({ ...base, spalt: NaN }), /endlich/); assert.throws(() => scharnierPlan({ ...base, quellen: quellen(2, 2) }), /tief/); assert.throws(() => scharnierPlan({ ...base, quellen: quellen(30, 4, 1) }), /Steg/); assert.throws(() => scharnierPlan({ ...base, laenge: 60 }), /kurz/); const qs = quellen(); qs[1].kante.typ = "kreis"; assert.throws(() => scharnierPlan({ ...base, quellen: qs }), /gerade/); });
await test("F7 §8 Test 6 Schließhülle (Startwerte g 0,3 · Wand 0,9): s_min-Grenze 1,50, Steg 3,40 im Streifen, 4/30 und S2-Steg, alte Lasche → Verstoß mit Ort", () => {
  assert.throws(() => scharnierPlan({ ...base, quellen: quellen(30, 4, 1) }), /Wandspalt 1,0 < 1,50 mm/);
  // Grenzfall genau s_min = Mindestwand + 2g = 1,50: Steg 2·(0,75 − 0,3) = 0,9 = Mindestwand, Abstand geschlossen E − b_s = g
  nah(scharnierPlan({ ...base, quellen: quellen(30, 4, 1.5) }).teile[1].steg!, .9, 1e-9);
  assert.throws(() => scharnierPlan({ ...base, quellen: quellen(30, 4, 1.49) }), /Wandspalt 1,49 < 1,50 mm/);
  const p = scharnierPlan({ ...base, quellen: quellen(30, 4, 4) }); nah(p.teile[1].steg!, 3.4, 1e-9); assert.equal(p.teile[0].steg, null);
  const ueber = p.teile[1].lasche.filter(q => q[1] > p.teile[1].oberkante + 1e-9); assert.ok(ueber.length >= 2);
  for (const q of ueber) assert.ok(Math.abs(q[0]) <= 1.7 + 1e-9, `Laschenpunkt ${q} außerhalb |w| ≤ 1,7`);
  assert.deepEqual(schliesshuelle(p), []);
  const q = scharnierPlan({ ...base, quellen: quellen(4, 30, 4) }); nah(q.teile[0].steg!, 3.4, 1e-9); assert.equal(q.teile[1].steg, null); assert.deepEqual(schliesshuelle(q), []);
  const s2 = scharnierPlan({ ...base, situation: "S2", quellen: s2Quellen(), laenge: 50 }); nah(s2.teile[1].steg!, 4 * Math.SQRT2, 1e-9); assert.deepEqual(schliesshuelle(s2), []);
  assert.deepEqual(schliesshuelle(scharnierPlan(base)), []);
  // Testschalter „alte Lasche“: überall 45°-Lasche bis ü unter die eigene Oberkante → die Klappenlasche füllt über der
  // eigenen Oberkante (h −13 … 0) w bis −ρ_max + 13 + 1 = 8,343 > E = 2 und läge geschlossen im Grundteil {w ≥ 2, −13 ≤ h ≤ 17}.
  assert.throws(() => scharnierPlan({ ...base, quellen: quellen(30, 4, 4), alteLasche: true }), /Schließhülle verletzt: Lasche der Klappe trifft geschlossen das Grundteil bei x .* \(Abstand 0,00 < 0,30 mm\)/);
  const altPlan = scharnierPlan({ ...base, quellen: quellen(30, 4, 4), alteLasche: true, ohneSchliesshuelle: true }), alt = schliesshuelle(altPlan);
  nah(altPlan.teile[1].reichweite, 14 - 4 * Math.SQRT2, 1e-9); nah(altPlan.teile[0].reichweite, 4 * Math.SQRT2 + .3 + 1, 1e-9); assert.equal(altPlan.teile[1].steg, null);
  assert.ok(alt.length > 0);
  for (const v of alt) { assert.equal(v.lage, "geschlossen"); assert.equal(v.lasche, 1); nah(v.abstand, 0); assert.ok(v.punkt[0] >= 2 - 1e-9 && v.punkt[1] > -13 && v.punkt[1] <= 0, `Ort ${v.punkt}`); nah(v.ort[0], v.punkt[0]); nah(v.ort[2], 17 + v.punkt[1]); }
  assert.throws(() => scharnierPlan({ ...base, quellen: quellen(4, 30, 4), alteLasche: true }), /Lasche des Grundteils trifft geschlossen die Klappe/);
});
await test("Exakte Tropfen-/Laschenvereinigung: geschlossener Rand, echte Kreisbögen und 45°-Flanken", () => { for (const [h, steg] of [[0, null], [-13, 8 / Math.SQRT2]] as const) { const u = profilUmriss(4, 9, h, steg); assert.ok(u.some(s => s.art === "bogen")); for (let i = 0; i < u.length; i++) { nah(Math.hypot(u[i].b[0] - u[(i + 1) % u.length].a[0], u[i].b[1] - u[(i + 1) % u.length].a[1]), 0); const r = u[i]; if (r.art === "bogen") { nah(Math.hypot(...r.a), 4); nah(Math.hypot(...r.b), 4); nah(Math.hypot(...r.mitte), 4); } } } });
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else { const { setOC } = await import("replicad"); setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} })); kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern(); }
async function box(min: Vec3, max: Vec3) { return (await kern.anfrage("primitiv", { def: { art: "quader", ecke: min, groesse: max.map((v, i) => v - min[i]) as Vec3 } })).koerper; }
async function baue(e: ScharnierEingabe = base) { const p = scharnierPlan(e), hs = await Promise.all(e.quellen.map(q => box(q.min, q.max))) as [Handle, Handle]; const b = await scharnierBauen(kern, p, hs); return { p, b }; }
let erstes: Awaited<ReturnType<typeof baue>>;
await test("WASM/nativ: Kegel-PiP ist gültig, je ein Solid, z_min=0, gemessener Kegelnormalspalt 0,45/√2", async () => { erstes = await baue(); const { b } = erstes; for (const i of b.info) { assert.equal(i.koerper, 1); assert.ok(i.gueltig); nah(i.min[2], 0); } nah(b.mindestspalt, .45 / Math.SQRT2, 1e-5); });
await test("Bewegung auf echter Geometrie 0–180°, Δφ≤g/(4rmax), kein Gelenk ausgeblendet", async () => { const { p, b } = erstes; const [a, c] = await Promise.all(b.koerper.map(handle => kern.anfrage("tessellieren", { handle, qualitaet: "export" }))); const r = bewegungPruefen({ grund: a, klappe: c, achse: p.achse, richtung: p.richtung, spalt: .3, drehsinn: p.drehsinn }); console.log(`  Bewegung: ${JSON.stringify(r)}`); assert.ok(r.bis >= 179.5, `Kontakt erst nahe 180°, tatsächlich ${r.bis}`); assert.ok(r.frei); assert.ok(r.schritt * Math.PI / 180 <= .3 / (4 * r.radiusMax) + 1e-12); assert.ok(r.kleinsterSpalt >= .95 * .3); });
await test("Stift: Klemmbohrung Ø1,75 + 0,2 = 1,95, Drehbohrung + 0,05 = 2,00 und echte druckbare Tropfen", async () => { const e = { ...base, bauart: "stift" as const }; const { p, b } = await baue(e); nah(p.teile[0].bohrRadius * 2, 1.95); nah(p.teile[1].bohrRadius * 2, 2); assert.ok(b.info.every(i => i.gueltig && i.koerper === 1)); });
await test("BVH misst unabhängige Quader: Abstand 1 mm; vollständiger Einschluss wird als Kollision erkannt", async () => { const a = await kern.anfrage("tessellieren", { handle: await box([-2, -2, -2], [2, 2, 2]), qualitaet: "export" }); const b = await kern.anfrage("tessellieren", { handle: await box([3, -1, -1], [4, 1, 1]), qualitaet: "export" }); const r = bewegungPruefen({ grund: a, klappe: b, achse: [0, 0, 0], richtung: [1, 0, 0], spalt: .35, ziel: 30 }); nah(r.kleinsterSpalt, 1); const c = await kern.anfrage("tessellieren", { handle: await box([-.5, -.5, -.5], [.5, .5, .5]), qualitaet: "export" }); const innen = bewegungPruefen({ grund: a, klappe: c, achse: [0, 0, 0], richtung: [1, 0, 0], spalt: .35 }); assert.equal(innen.frei, false); nah(innen.kleinsterSpalt, 0); });

function s2Quellen(): [ScharnierQuelle, ScharnierQuelle] { return [
  { id: "a", quader: true, min: [-40, 0, 0], max: [0, 60, 30], kante: { typ: "linie", a: [0, 0, 30], b: [0, 60, 30] } },
  { id: "b", quader: true, min: [-40, 0, 30], max: [0, 60, 34], kante: { typ: "linie", a: [0, 0, 30], b: [0, 60, 30] } },
]; }
// Unabhängiges S2-Orakel durch Cavalieri: Grundteil-Lasche ist ein Trapez,
// Klappen-Lasche ein Rechteck plus abgeschnittenes rechtwinkliges Dreieck.
// Die Überschneidung mit dem Tropfen ist rechts unten (45°) bzw. 1,5R² (Steg).
function s2Soll(bauart: "kegel" | "stift") {
  // Startwerte: Spalt 0,3, Segmentspalt 0,45, Wand 0,9 → r_k 3,1; Versatz E = ρ + Spalt + 0,5
  const R = 4, rk = 4 - .9, ell = (50 - 4 * .45) / 5, E = 4 * Math.SQRT2 + .3 + .5, bs = 4 / Math.SQRT2;
  const fa = (5 * Math.PI / 8 + .5) * R ** 2 + Math.SQRT2 * R * E + E ** 2 / 2;
  const fb = (3 * Math.PI / 4 - .5) * R ** 2 + 30 * bs + 4 * E - 8;
  let A = 60 * 40 * 30 + 3 * ell * fa, B = 60 * 40 * 4 + 2 * ell * fb;
  if (bauart === "kegel") { const zapfen = Math.PI / 3 * .8 * rk ** 3 * (1 + .2 + .2 ** 2), aufnahme = Math.PI / 3 * rk ** 3; A += 2 * (zapfen - aufnahme); B += 2 * (zapfen - aufnahme); }
  else { const tropfen = 3 * Math.PI / 4 + 1; A -= 3 * ell * tropfen * .975 ** 2; B -= 2 * ell * tropfen * 1 ** 2; } // r_A (1,75 + 0,2)/2 · r_B + 0,05/2
  return [A, B];
}
let s2Kegel: Awaited<ReturnType<typeof baue>>;
await test("S2 Kiste 60×40×30 / Deckel 60×40×4: unabhängige analytische Sollvolumina und Klappe auf dem Boden", async () => {
  const e = { ...base, situation: "S2" as const, quellen: s2Quellen(), laenge: 50 };
  s2Kegel = await baue(e); const soll = s2Soll("kegel"); assert.ok(s2Kegel.p.sollVolumen); for (let i = 0; i < 2; i++) nah(s2Kegel.p.sollVolumen![i], soll[i], 1e-6);
  for (let i = 0; i < 2; i++) { console.log(`  S2 V${i}: ${s2Kegel.b.info[i].volumen} Soll ${soll[i]}`); nah(s2Kegel.b.info[i].volumen, soll[i], 1e-4 * soll[i]); nah(s2Kegel.b.info[i].min[2], 0); }
});
await test("S2 Stift: unabhängige Tropfenbohrungsvolumina (r_A 0,975 / r_B 1,000)", async () => {
  const e = { ...base, situation: "S2" as const, quellen: s2Quellen(), laenge: 50, bauart: "stift" as const };
  const { b } = await baue(e), soll = s2Soll("stift");
  for (let i = 0; i < 2; i++) nah(b.info[i].volumen, soll[i], 1e-4 * soll[i]);
});
await test("S2 Hauptfall 30/4: echte Bewegung erreicht mindestens 179,5° in höchstens 2 s", async () => {
  const { p, b } = s2Kegel; const [a, c] = await Promise.all(b.koerper.map(handle => kern.anfrage("tessellieren", { handle, qualitaet: "export" })));
  const r = bewegungPruefen({ grund: a, klappe: c, achse: p.achse, richtung: p.richtung, spalt: .3, drehsinn: p.drehsinn });
  console.log(`  S2 Bewegung ${r.bis}° in ${r.dauer.toFixed(0)}ms (${r.pruefungen} Proben)`); assert.ok(r.bis >= 179.5);
  // F7 §8 Test 18: Bewegung samt BVH Richtwert ≤ 1 s, harte Grenze doppelt
  assert.ok(r.dauer <= 2000, `Bewegungsprüfung ${r.dauer.toFixed(0)} ms > 2 s`);
});
await test("S1 Schließhülle beider Rollen: 30/4 und 4/30 bei 4 mm Wandspalt öffnen mindestens 179,5°", async () => {
  for (const [ha, hb] of [[30, 4], [4, 30]]) {
    const { p, b } = await baue({ ...base, quellen: quellen(ha, hb, 4) });
    const [a, c] = await Promise.all(b.koerper.map(handle => kern.anfrage("tessellieren", { handle, qualitaet: "export" })));
    const r = bewegungPruefen({ grund: a, klappe: c, achse: p.achse, richtung: p.richtung, spalt: p.spalt, drehsinn: p.drehsinn });
    console.log(`  S1 ${ha}/${hb}: ${r.bis}° (${r.dauer.toFixed(0)} ms)`); assert.ok(r.bis >= 179.5, `${ha}/${hb}: ${r.bis}°`);
  }
});
await test("F7 §8 Test 12: S1 10/10 Wandspalt 1 schließt 180,00 ± 0,05° (θ_min ≤ 0); alte Lasche 30/4 blockiert bei 93,44° < 100°", async () => {
  const qs: [ScharnierQuelle, ScharnierQuelle] = [{ id: "a", min: [-30, 0, 0], max: [-.5, 40, 10], kante: { typ: "linie", a: [-.5, 0, 10], b: [-.5, 40, 10] } }, { id: "b", min: [.5, 0, 0], max: [30.5, 40, 10], kante: { typ: "linie", a: [.5, 0, 10], b: [.5, 40, 10] } }];
  const bewegung = async ({ p, b }: Awaited<ReturnType<typeof baue>>) => { const [a, c] = await Promise.all(b.koerper.map(handle => kern.anfrage("tessellieren", { handle, qualitaet: "export" }))); return bewegungPruefen({ grund: a, klappe: c, achse: p.achse, richtung: p.richtung, spalt: p.spalt, drehsinn: p.drehsinn, rueckwaerts: -90 }); };
  const r = await bewegung(await baue({ ...base, quellen: qs, laenge: 36 }));
  console.log(`  S1 10/10: ${r.von}° … ${r.bis}°`); assert.ok(Math.abs(r.bis - 180) <= .05, `${r.bis}°`); assert.ok(r.von <= 0);
  // Alte Lasche 30/4 mit Wandspalt 1 (ohne Steg-Regel baubar): die äußere Oberkante der Klappenlasche (w′, 0) mit
  // w′ = −ρ_max + 13 + ü = 8,343 läuft auf dem Kreis w′ um die Achse und erreicht die Grundteilwand w = E = 0,5 bei
  // θ = arccos(−E/w′) = 93,44° – alle anderen Laschenpunkte liegen tiefer (größerer Winkel bis zur Wand).
  assert.throws(() => scharnierPlan({ ...base, quellen: quellen(30, 4, 1), alteLasche: true }), /Schließhülle verletzt: Lasche der Klappe trifft geschlossen/);
  const altBau = await baue({ ...base, quellen: quellen(30, 4, 1), alteLasche: true, ohneSchliesshuelle: true }), alt = await bewegung(altBau);
  const soll = Math.acos(-.5 / altBau.p.teile[1].reichweite) * 180 / Math.PI;
  console.log(`  alte Lasche 30/4: ${alt.von}° … ${alt.bis}° (analytisch ${soll}°)`); assert.ok(alt.bis < 100, `alte Lasche schließt bis ${alt.bis}°`); assert.equal(alt.frei, false);
  nah(altBau.p.teile[1].reichweite, 14 - 4 * Math.SQRT2, 1e-9); assert.ok(Math.abs(alt.bis - soll) <= .05, `${alt.bis}° ≠ ${soll}°`);
});
await test("F7 §8 Test 18 Leistung: Platte 60×80×4 mit Rundung 1,5 und 64 Löchern auf Kiste 60×80×30 (S2) – Vorschau, Bewegung samt BVH, messen im Zeitbudget", async () => {
  // Richtwerte F7 §8: Vorschau ≤ 4 s WASM bzw. ≤ 2 s nativ, Bewegung samt BVH ≤ 1 s, messen ≤ 0,5 s; harte Grenze je doppelt.
  // Unter Last wird eine Überschreitung genau einmal wiederholt, die Grenze nie gelockert.
  const richt = { vorschau: kernArt === "nativ" ? 2000 : 4000, bewegung: 1000, messen: 500 };
  const platte = async () => {
    const roh = await box([0, 0, 30], [60, 80, 34]), info = await kern.anfrage("info", { handle: roh });
    assert.equal(info.kanten.length, 12);
    const rund = (await kern.anfrage("rundung", { koerper: roh, kanten: info.kanten.map(k => k.tag), radius: 1.5 })).koerper;
    const loecher: Handle[] = [];
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) loecher.push((await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [3.75 + 7.5 * i, 5 + 10 * j, 29], achse: [0, 0, 1], radius: 1.5, hoehe: 6 } })).koerper);
    const h = (await kern.anfrage("boolean", { art: "abziehen", ziel: rund, werkzeuge: loecher })).koerper, fertig = await kern.anfrage("info", { handle: h });
    // 6 Plattenflächen + 12 Kantenrundungen + 8 Eckkugeln + 64 Bohrungen = 90 Flächen (F7 §14: „≈ 90 Flächen“)
    assert.equal(fertig.flaechen.length, 90); assert.ok(fertig.gueltig); assert.equal(fertig.koerper, 1);
    return h;
  };
  const quellen: [ScharnierQuelle, ScharnierQuelle] = [
    { id: "kiste", min: [0, 0, 0], max: [60, 80, 30], kante: { typ: "linie", a: [0, 0, 30], b: [60, 0, 30] } },
    { id: "platte", min: [0, 0, 30], max: [60, 80, 34], kante: { typ: "linie", a: [0, 0, 30], b: [60, 0, 30] } },
  ];
  const plan = scharnierPlan({ situation: "S2", quellen, durchmesser: 8 });
  const messung = async () => {
    const basis: [Handle, Handle] = [await box([0, 0, 0], [60, 80, 30]), await platte()];
    let t = performance.now(); const b = await scharnierBauen(kern, plan, basis); const vorschau = performance.now() - t;
    for (const i of b.info) { assert.ok(i.gueltig); assert.equal(i.koerper, 1); nah(i.min[2], 0, 1e-6); }
    t = performance.now(); const m = await kern.anfrage("messen", { a: { handle: b.koerper[0] }, b: { handle: b.koerper[1] } }); const messen = performance.now() - t;
    assert.ok(m.abstand >= .95 * plan.spalt, `Mindestspalt ${m.abstand}`);
    t = performance.now(); const [a, c] = await Promise.all(b.koerper.map(handle => kern.anfrage("tessellieren", { handle, qualitaet: "export" }))); const netz = performance.now() - t;
    const r = bewegungPruefen({ grund: a, klappe: c, achse: plan.achse, richtung: plan.richtung, spalt: plan.spalt, drehsinn: plan.drehsinn });
    assert.ok(r.bis >= 179.5, `Bewegung ${r.bis}°`);
    console.log(`  ${kernArt}: Vorschau ${vorschau.toFixed(0)} ms (Richtwert ${richt.vorschau}) · Bewegung samt BVH ${r.dauer.toFixed(0)} ms (${richt.bewegung}; Netze ${netz.toFixed(0)} ms) · messen ${messen.toFixed(0)} ms (${richt.messen}) · ${r.bis.toFixed(2)}°`);
    return { vorschau, bewegung: r.dauer, messen };
  };
  const ueber = (x: Record<keyof typeof richt, number>) => (Object.keys(richt) as (keyof typeof richt)[]).filter(k => x[k] > 2 * richt[k]);
  let x = await messung();
  if (ueber(x).length) { console.log(`  über der harten Grenze (${ueber(x).join(", ")}) – einmal wiederholen`); x = await messung(); }
  for (const k of Object.keys(richt) as (keyof typeof richt)[]) assert.ok(x[k] <= 2 * richt[k], `${k} ${x[k].toFixed(0)} ms > ${2 * richt[k]} ms (Richtwert ${richt[k]} ms, harte Grenze doppelt)`);
});
await kern.anfrage("aufraeumen", { lebend: [] });


// Vollständiger Fernrahmen: echte Kantenfindung, Befehl, Vorschau, Übernahme,
// gespeicherte G1-Daten und atomare Änderung des Paars.
const { kernSetzen, rueckgaengig, wiederholen, zustand } = await import("../src/app/zustand.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { grundwerkzeugeAnmelden } = await import("../src/werkzeuge/grundwerkzeuge.ts");
const { methodenSzeneAnmelden } = await import("../src/fern/methoden-szene.ts");
const { methodenBefehlAnmelden } = await import("../src/fern/methoden-befehl.ts");
const { erzeugerMethodenAnmelden } = await import("../src/erzeuger/ablauf.ts");
const { ausfuehren } = await import("../src/fern/verteiler.ts");
const { aktiv, anforderung, belegteHandles } = await import("../src/befehle/rahmen.ts");
const { scharnierAnmelden, SCHARNIER_SKRIPT } = await import("../src/erzeuger/scharnier/befehl.ts");
const { projektSchreiben, projektLesen } = await import("../src/app/projekt.ts");
kernSetzen(kern); katalogAnmelden(); grundwerkzeugeAnmelden(); (await import("../src/werkzeuge/transform.ts")).transformAnmelden(); scharnierAnmelden(); methodenSzeneAnmelden(); methodenBefehlAnmelden(); erzeugerMethodenAnmelden();
fernPhase = true;
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 73, name: "scharnier-test", cwd: null }, zeitlimitMs: 0 };
async function fern<M extends import("../src/fern/protokoll.ts").Methode>(m: M, p: Record<string, unknown> = {}): Promise<import("../src/fern/protokoll.ts").Ergebnis<M>> { return await ausfuehren(m, p, kontext) as import("../src/fern/protokoll.ts").Ergebnis<M>; }
const befehl = (p: Record<string, unknown>) => fern("befehl.ausfuehren", p);
async function hilfe(id: string, beispiel: import("../src/fern/protokoll.ts").SkriptBeispiel) {
  await fern("projekt.neu", { verwerfen: true });
  let erstes: string | undefined; const gewaehlt: string[] = [];
  for (const a of beispiel.aufbau ?? []) { const r = await befehl({ id: a.id, antworten: a.antworten }); assert.equal(r.status, "fertig"); erstes ??= r.neu[0]; if (a.auswaehlen) gewaehlt.push(...r.neu); }
  let auswahl: Record<string, unknown> = { objekte: gewaehlt };
  if (beispiel.teile) { const t = await fern("teile.suchen", { objekt: erstes, art: beispiel.teile.art, filter: beispiel.teile.filter }); assert.equal(t.tags.length, 1, "S2-Kante eindeutig"); auswahl = { teile: t.tags.map(tag => ({ objekt: erstes, art: "kante", tag })) }; }
  const r = await befehl({ id, antworten: beispiel.antworten, auswahl }); assert.equal(r.status, "fertig"); assert.equal(r.verbraucht, beispiel.antworten.length);
  const e = beispiel.erwartet!; if (e.neu !== undefined) assert.equal(r.neu.length, e.neu); if (e.geaendert !== undefined) assert.equal(r.geaendert.length, e.geaendert);
  if (e.meldung) assert.ok(r.meldung?.text.includes(e.meldung));
  const ids = [...r.neu, ...r.geaendert]; let volumen = 0; const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) { const o = zustand.peek().szene.objekte.get(id); assert.equal(o?.art, "koerper"); if (o?.art !== "koerper") continue; const info = await kern.anfrage("info", { handle: o.handle }); volumen += info.volumen;
    for (const x of [info.min[0], info.max[0]]) for (const y of [info.min[1], info.max[1]]) for (const z of [info.min[2], info.max[2]]) { const q = (await import("../src/werkzeuge/mathe.ts")).anwenden(o.platzierung, [x, y, z]); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k]); max[k] = Math.max(max[k], q[k]); } }
  }
  if (e.volumen !== undefined) nah(volumen, e.volumen, 1e-4 * e.volumen);
  for (let k = 0; k < 3; k++) { if (e.min) nah(min[k], e.min[k], .001); if (e.max) nah(max[k], e.max[k], .001); }
  assert.equal(aktiv.peek(), null); assert.equal(anforderung.peek(), null); assert.deepEqual(belegteHandles(), []);
  return r;
}
let letztesPaar: string[] = [];
for (const [i, b] of SCHARNIER_SKRIPT.beispiele.entries()) await test(`Fern-Hauptbeispiel ${i + 1}: S2-Kantenfindung, analytisches Volumen und Welthülle`, async () => { const r = await hilfe("druck.scharnier", b); letztesPaar = r.geaendert; });
await test("G1-Paar: Quelle Version 1, ohne Profil-Schnappschuss, ein Undo/Redo für beide Körper und neue S2-Drucklage", async () => {
  const vorher = letztesPaar.map(id => zustand.peek().szene.objekte.get(id)!);
  for (const o of vorher) { assert.equal(o.art, "koerper"); if (o.art !== "koerper") continue; assert.ok(!Object.hasOwn(o.erzeuger ?? {}, "profil"), "ohne Profil-Schnappschuss (F13)"); assert.equal(o.erzeuger?.art, "scharnier"); assert.equal(o.basisHandle, undefined); const q = JSON.parse(String(o.erzeuger!.parameter.quelle)); assert.equal(q.version, 1); assert.ok(q.brep.every((b: string) => b.includes("CASCADE Topology"))); }
  // Vor dem Scharnier waren es die Quader des Aufbaus – seit F13 A3 Quader-Erzeuger
  rueckgaengig(); for (const id of letztesPaar) { const o = zustand.peek().szene.objekte.get(id); assert.equal(o?.art === "koerper" ? o.erzeuger?.art : null, "quader"); }
  wiederholen(); for (const [i, id] of letztesPaar.entries()) assert.equal(zustand.peek().szene.objekte.get(id), vorher[i]);
});
await test("G1 Fern erzeuger.setzen ersetzt beide Partner gemeinsam; Undo stellt beide wieder her", async () => {
  const vorher = letztesPaar.map(id => zustand.peek().szene.objekte.get(id)!);
  const r = await fern("erzeuger.setzen", { id: letztesPaar[0], parameter: { durchmesser: 10 } }); assert.deepEqual(new Set(r.geaendert), new Set(letztesPaar));
  for (const id of letztesPaar) { const o = zustand.peek().szene.objekte.get(id); assert.equal(o?.art === "koerper" ? o.erzeuger?.parameter.durchmesser : 0, 10); }
  rueckgaengig(); for (const [i, id] of letztesPaar.entries()) assert.equal(zustand.peek().szene.objekte.get(id), vorher[i]);
});
await test("Projekt Speichern/Laden bewahrt beide G1-BREP-Basen und den Parametersatz", async () => {
  const vorher = zustand.peek(), daten = await projektSchreiben(vorher), sz = await projektLesen(daten);
  for (const id of letztesPaar) { const alt = vorher.szene.objekte.get(id), neu = sz.objekte.get(id); assert.equal(alt?.art, "koerper"); assert.equal(neu?.art, "koerper"); if (alt?.art !== "koerper" || neu?.art !== "koerper") continue; assert.deepEqual(neu.erzeuger, alt.erzeuger); const a = await kern.anfrage("info", { handle: alt.handle }), b = await kern.anfrage("info", { handle: neu.handle }); nah(a.volumen, b.volumen, a.volumen * 1e-6); }
});
await test("F7 §1.4 Anschlag vor dem Ziel: Pfosten 2 mm hoch, 10 mm hinter der Achse stoppt bei 180° − atan2(2, 10); Kontakt als Hilfspunkt und Warnung", async () => {
  const { uebernehmen } = await import("../src/app/zustand.ts"), { mitObjekt } = await import("../src/szene/szene.ts");
  const { hilfspunkte } = await import("../src/app/hilfen.ts"), { meldung } = await import("../src/befehle/rahmen.ts"), { EINS } = await import("../src/werkzeuge/mathe.ts");
  const { ansichtBinden2 } = await import("../src/app/ansicht/bindung2.ts");
  await fern("projekt.neu", { verwerfen: true });
  // Grundteil 20×50×8 links der Achse (x = 0, z = 8) mit Pfosten x −12 … −10, y 10 … 40, z 8 … 10; Klappe 20×50×8 rechts.
  // Die Klappenoberseite liegt in der Ebene durch die Achse und trifft die Pfostenkante (x −10, z 10) bei 180° − atan2(2, 10).
  const quader = async (ecke: Vec3, groesse: Vec3) => (await kern.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
  const grund = (await kern.anfrage("boolean", { art: "vereinen", ziel: await quader([-21, 0, 0], [20, 50, 8]), werkzeuge: [await quader([-12, 10, 8], [2, 30, 2])] })).koerper, klappe = await quader([1, 0, 0], [20, 50, 8]);
  const kante = async (handle: Handle, x: number) => (await kern.anfrage("info", { handle })).kanten.find(e => e.typ === "linie" && [e.a, e.b].every(p => Math.abs(p[0] - x) < 1e-6 && Math.abs(p[2] - 8) < 1e-6) && Math.abs(e.a[1] - e.b[1]) > 49)!.tag;
  let sz = zustand.peek().szene;
  for (const [id, handle] of [["pfosten-a", grund], ["pfosten-b", klappe]] as const) sz = mitObjekt(sz, { id, art: "koerper", name: id, handle, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
  uebernehmen("Pfosten-Aufbau", { szene: sz, auswahl: { objekte: [], teile: [] } });
  const gezeichnet: Vec3[][] = [], ansicht = new Proxy({ hilfspunkteSetzen: (p: Vec3[]) => gezeichnet.push([...p]), ids: () => [], koerperAnzahl: () => 0 } as Record<string | symbol, unknown>, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
  const los = ansichtBinden2(ansicht as unknown as Parameters<typeof ansichtBinden2>[0]);
  try {
    const soll = 180 - Math.atan2(2, 10) * 180 / Math.PI;
    const amPfosten = (p: Vec3 | undefined) => { assert.ok(p, "Kontaktpunkt fehlt"); assert.ok(Math.abs(p[0] + 10) <= .05 && Math.abs(p[2] - 10) <= .05 && p[1] >= 10 - .05 && p[1] <= 40 + .05, `Kontakt ${p} nicht an der Pfostenkante x −10 · z 10`); };
    const r = await befehl({ id: "druck.scharnier", antworten: ["8 5 40 0.35", "aktion=pruefen"], auswahl: { teile: [{ objekt: "pfosten-a", art: "kante", tag: await kante(grund, -1) }, { objekt: "pfosten-b", art: "kante", tag: await kante(klappe, 1) }] }, offenLassen: true });
    assert.equal(r.status, "wartet");
    assert.equal(hilfspunkte.peek().length, 1); amPfosten(hilfspunkte.peek()[0]); amPfosten(gezeichnet.at(-1)?.[0]);
    assert.ok(r.anforderung?.info.some(z => z.name === "Bewegung" && /Anschlag bei x -10/.test(z.wert)), JSON.stringify(r.anforderung?.info));
    const fertig = await fern("befehl.antworten", { antworten: ["fertig"] }); assert.equal(fertig.status, "fertig"); assert.equal(fertig.geaendert.length, 2);
    const m = meldung.peek(); assert.equal(m?.art, "warnung"); amPfosten(m?.punkt);
    const bis = Number(/Schließt nur bis ([\d.,]+)°/.exec(m!.text)?.[1].replace(/\./g, "").replace(",", "."));
    console.log(`  Anschlag ${bis}° (analytisch ${soll}°) bei ${m?.punkt}`); assert.ok(Math.abs(bis - soll) <= .02, `${bis}° ≠ ${soll}°`);
    assert.deepEqual(hilfspunkte.peek(), []); assert.equal(gezeichnet.at(-1)?.length, 1, "Hilfspunkt der Meldung bleibt nach dem Befehlsende sichtbar"); amPfosten(gezeichnet.at(-1)![0]);
    meldung.value = null; assert.deepEqual(gezeichnet.at(-1), []);
  } finally { los(); }
});
console.log(`\n${n} Scharnier-Tests bestanden (${kernArt}).`);
