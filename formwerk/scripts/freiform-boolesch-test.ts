// Analytische Tests für Etappe 4: CAD ↔ Freiform-Brücke (`freiform.ausKoerper`),
// absturzfreie Manifold-Boolesche gegen CAD-Körper (inkl. streifender Kanten!),
// Gliederpuppen-Spielraum-Freischnitt (0 Kollisionen!), Verdicken & Stücklisten-Volumen/Masse.

import assert from "node:assert/strict";
import { kernSetzen } from "../src/app/zustand.ts";
import { freiformBooleschRechnen, freiformVerdickenRechnen, koerperZuFreiformNetz } from "../src/freiform/bruecke.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { pruefen } from "../src/netz/netz.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { KOLLISION_START, kollisionenSzene } from "../src/werkzeuge/kollision-szene.ts";
import { EINS, verschiebung } from "../src/werkzeuge/mathe.ts";
import { stuecklisteBerechnen } from "../src/werkzeuge/stueckliste.ts";

let bestanden = 0;
async function test(name: string, fn: () => Promise<void>) {
  const t0 = performance.now();
  await fn();
  bestanden++;
  console.log(`✓ ${name} (${Math.round(performance.now() - t0)} ms)`);
}

const { setOC } = await import("replicad");
setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
const kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
kernSetzen(kern);

await test("freiform.ausKoerper wandelt CAD-Körper verlustfrei in gleichmäßiges, wasserdichtes Freiformnetz um", async () => {
  const { koerper: handle } = await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } });
  const cadObj: Extract<SzObjekt, { art: "koerper" }> = {
    id: "cad1", name: "CAD-Block", art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [],
  };
  // Exakte Umwandlung ohne Remesh erhält analytisches Sollvolumen 40 * 30 * 20 = 24.000 mm³
  const exakt = await koerperZuFreiformNetz(kern, cadObj, { iterationen: 0 });
  assert.equal(exakt.pruefung.offeneKanten, 0);
  assert.equal(exakt.pruefung.mehrfachKanten, 0);
  assert.equal(exakt.pruefung.geschlossen, true);
  assert.ok(Math.abs(exakt.pruefung.volumen - 24_000) < 10, `Exakt-Volumen ${exakt.pruefung.volumen} ≈ 24000 mm³`);

  // Mit isotropem Neuvernetzen entsteht ein dichtes, gleichmäßiges, wasserdichtes Sculpt-Netz
  const res = await koerperZuFreiformNetz(kern, cadObj, { zielKantenLaengeMm: 5, iterationen: 2 });
  assert.equal(res.pruefung.offeneKanten, 0);
  assert.equal(res.pruefung.mehrfachKanten, 0);
  assert.equal(res.pruefung.geschlossen, true);
  assert.ok(res.pruefung.dreiecke > exakt.pruefung.dreiecke * 8, `Remesh muss fein unterteilen: ${res.pruefung.dreiecke}`);
  assert.ok(Math.abs(res.pruefung.volumen - 24_000) / 24_000 < 0.12, `Remesh-Volumen ${res.pruefung.volumen} nahe 24000 mm³`);
});

await test("Manifold-Boolesch (abziehen, vereinen, schneiden) zwischen Freiform & CAD inkl. streifender Kanten", async () => {
  // Freiform-Quader [-20, 20]^3 (V = 64.000 mm³)
  const ffNetz = kaefigZuSubdNetz(grundformErzeugen({ art: "quader", radius: 20, segmente: 2, schaerfe: 1 }), 1);
  const ffObj: Extract<SzObjekt, { art: "netz" }> = {
    id: "ff1", name: "Freiform", art: "netz", netz: ffNetz, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true,
  };
  // CAD-Quader [0, 20] × [-20, 20] × [-20, 20] – teilt exakt 5 koplanare/streifende Flächen mit ff1! (V = 32.000 mm³)
  const { koerper: hCad } = await kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [20, 40, 40] } });
  const cadObj: Extract<SzObjekt, { art: "koerper" }> = {
    id: "cad2", name: "Streifer", art: "koerper", handle: hCad, platzierung: verschiebung([0, -20, -20]), sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [],
  };

  const diff = await freiformBooleschRechnen(kern, ffObj, [cadObj], { art: "abziehen" });
  assert.equal(diff.pruefung.offeneKanten, 0);
  assert.equal(diff.pruefung.geschlossen, true);
  assert.ok(Math.abs(diff.pruefung.volumen - 32_000) < 200, `Abzug mit streifenden Kanten: ${diff.pruefung.volumen} ≈ 32000`);

  const schnitt = await freiformBooleschRechnen(kern, ffObj, [cadObj], { art: "schneiden" });
  assert.equal(schnitt.pruefung.offeneKanten, 0);
  assert.ok(Math.abs(schnitt.pruefung.volumen - 32_000) < 200, `Schnitt: ${schnitt.pruefung.volumen} ≈ 32000`);

  const vereint = await freiformBooleschRechnen(kern, ffObj, [cadObj], { art: "vereinen" });
  assert.equal(vereint.pruefung.offeneKanten, 0);
  assert.ok(Math.abs(vereint.pruefung.volumen - 64_000) < 200, `Vereinen: ${vereint.pruefung.volumen} ≈ 64000`);
});

await test("Cosplay-Freischnitt mit spielraumMm ergibt 0 Kollisionen gegen Gliederpuppen-Kopf & korrektes Stücklisten-Gewicht", async () => {
  // Rüstungs-Helm (r = 50 mm) über Kopf-Dummy (CAD-Kugel r = 36 mm) mit 4 mm Spielraum freischneiden!
  const helmNetz = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 50, segmente: 4 }), 2);
  const helmObj: Extract<SzObjekt, { art: "netz" }> = {
    id: "helm", name: "Helm", art: "netz", netz: helmNetz, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, werkstoff: { id: "pla", name: "PLA", dichte: 1.24 },
  };
  const { koerper: hKopf } = await kern.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 0], radius: 36 } });
  const kopfObj: Extract<SzObjekt, { art: "koerper" }> = {
    id: "kopf", name: "Puppenkopf", art: "koerper", handle: hKopf, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [],
  };

  const frei = await freiformBooleschRechnen(kern, helmObj, [kopfObj], { art: "abziehen", spielraumMm: 4 });
  assert.equal(frei.pruefung.offeneKanten, 0);
  assert.equal(frei.pruefung.geschlossen, true);

  // Analytisches Sollvolumen: V(Helm) - 4/3 π (36 + 4)³
  const sollV = pruefen(helmNetz).volumen - (4 / 3) * Math.PI * (36 + 4) ** 3;
  assert.ok(Math.abs(frei.pruefung.volumen - sollV) / sollV < 0.02, `Freischnitt-Volumen ${frei.pruefung.volumen} nahe ${sollV.toFixed(0)}`);

  // Kollisionsprüfung gegen Puppenkopf: MUSS 0 Kollisionen ergeben!
  const helmFrei: Extract<SzObjekt, { art: "netz" }> = { ...helmObj, netz: frei.netz, freiform: frei.freiform };
  let sz = mitObjekt(leereSzene(), helmFrei);
  sz = mitObjekt(sz, kopfObj);
  const koll = await kollisionenSzene(sz, { ...KOLLISION_START, umfang: { art: "alle" } });
  assert.equal(koll.befunde.filter((b) => b.art === "kollision").length, 0, "Nach Spielraum-Freischnitt: 0 Kollisionen!");

  // Stückliste (BOM): Volumen & Masse für Freiform-Objekt vorhanden
  const bom = await stuecklisteBerechnen(kern, sz);
  const pos = bom.positionen.find((p) => p.name === "Helm");
  assert.ok(pos && pos.volumenCm3 > 180 && (pos.einzelMasseG ?? 0) > 220, `BOM muss Volumen & Masse für Freiform berechnen: ${JSON.stringify(pos)}`);
});

await test("freiform.verdicken verdickt Schale wasserdicht (0 offene Kanten)", async () => {
  const schale = kaefigZuSubdNetz(grundformErzeugen({ art: "schale", groesse: [60, 40, 60], wand: 3, segmente: 4 }), 1);
  const res = freiformVerdickenRechnen(schale, { wandMm: 3, richtung: "aussen" });
  assert.equal(res.pruefung.offeneKanten, 0);
  assert.equal(res.pruefung.geschlossen, true);
  assert.ok(res.pruefung.volumen > pruefen(schale).volumen);
});

await test("freiform.boolesch mit nahtGlaettenMm bereinigt Schnittnähte lokal und bleibt 100 % wasserdicht", async () => {
  const basis = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 36, segmente: 4 }), 2);
  const horn = kaefigZuSubdNetz(grundformErzeugen({ art: "zylinder", radius: 12, hoehe: 45, segmente: 4 }), 2);
  const basisObj: Extract<SzObjekt, { art: "netz" }> = {
    id: "naht-basis", name: "Basis", art: "netz", netz: basis, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true,
  };
  const hornObj: Extract<SzObjekt, { art: "netz" }> = {
    id: "naht-horn", name: "Horn", art: "netz", netz: horn, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 24, 1], sichtbar: true, gesperrt: false, druckbar: true,
  };
  const zaehleSplitter = (pos: Float32Array, ind: Uint32Array): number => {
    let c = 0;
    for (let i = 0; i < ind.length; i += 3) {
      const a = ind[i]! * 3, b = ind[i + 1]! * 3, d = ind[i + 2]! * 3;
      const lab = Math.hypot(pos[b]! - pos[a]!, pos[b + 1]! - pos[a + 1]!, pos[b + 2]! - pos[a + 2]!);
      const lbc = Math.hypot(pos[d]! - pos[b]!, pos[d + 1]! - pos[b + 1]!, pos[d + 2]! - pos[b + 2]!);
      const lca = Math.hypot(pos[a]! - pos[d]!, pos[a + 1]! - pos[d + 1]!, pos[a + 2]! - pos[d + 2]!);
      const maxL = Math.max(lab, lbc, lca);
      const minL = Math.min(lab, lbc, lca);
      if (maxL > 1e-6 && minL / maxL < 0.12) c++;
    }
    return c;
  };
  const roh = await freiformBooleschRechnen(kern, basisObj, [hornObj], { art: "vereinen", nahtGlaettenMm: 0 });
  const res = await freiformBooleschRechnen(kern, basisObj, [hornObj], { art: "vereinen", nahtGlaettenMm: 4 });
  const splitterVorher = zaehleSplitter(roh.netz.positionen, roh.netz.indizes);
  const splitterNachher = zaehleSplitter(res.netz.positionen, res.netz.indizes);
  assert.equal(res.pruefung.offeneKanten, 0, "Nahtgeglättetes Boolesch-Ergebnis muss 0 offene Kanten haben");
  assert.equal(res.pruefung.mehrfachKanten, 0, "Keine Mehrfachkanten nach Nahtglättung");
  assert.equal(res.pruefung.geschlossen, true);
  assert.ok(res.pruefung.volumen > pruefen(basis).volumen);
  assert.ok(splitterNachher < splitterVorher, `Nahtglättung muss Splitterdreiecke abbauen (${splitterNachher} < ${splitterVorher})`);
});

console.log(`\nAlle ${bestanden} Freiform-Boolesch-Tests bestanden.`);
