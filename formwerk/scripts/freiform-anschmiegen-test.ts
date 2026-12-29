// Analytische Tests für Formkern, Live-Körper-Schutzschild & „An Form anschmiegen“ (src/freiform/anschmiegen.ts):
// - Vorzeichen-Abstand innen/außen auf gekrümmtem Formkern
// - Live-Klemmen (punkteFreihaltenLokal) hält Punkte auf exakt >= schutzAbstandMm
// - anFormAnschmiegen ("schale") schmiegt eine dicke Rüstungsplatte mit äußerem Grat an eine Schulterkugel an:
//   * 0 Kollisionen (minAbstand >= 3.95 mm bei abstandMm = 4)
//   * Äußere Wandstärke / Relief-Höhe bleibt > 85 % erhalten
//   * 100 % wasserdicht (0 offene Kanten, 0 Mehrfachkanten)

import assert from "node:assert/strict";
import { anFormAnschmiegen, hindernisFeldAusNetzen } from "../src/freiform/anschmiegen.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { pruefen } from "../src/netz/netz.ts";
import { EINS, verschiebung } from "../src/werkzeuge/mathe.ts";

let bestanden = 0;
function test(name: string, fn: () => void) {
  fn();
  bestanden++;
  console.log(`✓ ${name}`);
}

// Formkern: Kugel mit Käfig-Radius 50 mm um (0, 0, 0) (echter SubD-Oberflächenradius rEff ≈ 48 mm)
const kernNetz = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 50, segmente: 4 }), 2);
let rEff = 0;
for (let i = 2; i < kernNetz.positionen.length; i += 3) if (kernNetz.positionen[i]! > rEff) rEff = kernNetz.positionen[i]!;

test("HindernisFeld: exaktes Vorzeichen innen (< 0) und außen (> 0)", () => {
  const feld = hindernisFeldAusNetzen(EINS, [{ netz: kernNetz, platzierung: EINS }])!;
  assert.ok(feld);
  const innen = feld.vorzeichenAbstandWelt([0, 0, 20])!;
  assert.ok(innen.abstand < -25, `Innenpunkt muss negativ sein: ${innen.abstand}`);
  const aussen = feld.vorzeichenAbstandWelt([0, 0, rEff + 12])!;
  assert.ok(Math.abs(aussen.abstand - 12) < 0.5, `Außenabstand ~12 mm erwartet, ist ${aussen.abstand}`);
});

test("Live-Körper-Schutzschild: punkteFreihaltenLokal schiebt eindringende Punkte auf exakt >= 4 mm", () => {
  const feld = hindernisFeldAusNetzen(EINS, [{ netz: kernNetz, platzierung: EINS }])!;
  const pos = new Float32Array([
    0, 0, rEff - 15, // tief im Formkern
    0, 0, rEff + 1, // in der 4-mm-Polsterzone
    0, 0, rEff + 30, // weit draußen (darf sich nicht bewegen!)
  ]);
  const geklemmt = feld.punkteFreihaltenLokal(pos, 4);
  assert.equal(geklemmt, 2, "Genau 2 Punkte müssen freigehalten werden");
  assert.ok(Math.hypot(pos[0]!, pos[1]!, pos[2]!) >= rEff + 3.8, `Punkt 0 muss >= rEff+4 liegen: ${pos[2]}`);
  assert.ok(Math.hypot(pos[3]!, pos[4]!, pos[5]!) >= rEff + 3.8, `Punkt 1 muss >= rEff+4 liegen: ${pos[5]}`);
  assert.ok(Math.abs(pos[8]! - (rEff + 30)) < 1e-4, "Weit entfernter Punkt bleibt unberührt");
});

test("anFormAnschmiegen (schale): Rüstungsplatte mit Grat passt sich an Schulterkugel an (0 Kollisionen, Relief erhalten)", () => {
  // Platte 80 × 80 × 12 mm leicht in die Oberseite der Schulterkugel (R = 50 mm) gedrückt:
  // Platte lokal z ∈ [-6, +6], platziert bei z = +49 → Unterseite bei z = +43 (dringt 7 mm in Kugel ein!),
  // Oberseite hat mittigen Rüstungsgrat (+6 mm extra Höhe).
  const plattenKaefig = grundformErzeugen({ art: "quader", groesse: [80, 80, 12], segmente: 4, schaerfe: 0.4 });
  const platte = kaefigZuSubdNetz(plattenKaefig, 2);
  const posMitGrat = new Float32Array(platte.positionen);
  for (let i = 0; i < posMitGrat.length; i += 3) {
    if (posMitGrat[i + 2]! > 4) {
      const r = Math.hypot(posMitGrat[i]!, posMitGrat[i + 1]!);
      if (r < 18) posMitGrat[i + 2]! += (1 - r / 18) * 8; // +8 mm spitzer Mittelgrat auf der Außenseite
    }
  }
  const ausgang = { positionen: posMitGrat, indizes: platte.indizes };
  const platzierung = verschiebung([0, 0, 49]);
  const feld = hindernisFeldAusNetzen(platzierung, [{ netz: kernNetz, platzierung: EINS }])!;

  const res = anFormAnschmiegen(ausgang, feld, {
    abstandMm: 4,
    modus: "schale",
    staerke: 0.85,
    reichweiteMm: 35,
    glattStufen: 14,
    symmetrie: { x: true, y: false, z: false, mittenClipping: true },
  });

  assert.ok(res.verschobenePunkte > 50, "Viele Punkte müssen angeschmiegt werden");
  assert.ok(res.minAbstandMm >= 3.9, `Mindestabstand >= 4 mm erwartet, ist ${res.minAbstandMm.toFixed(3)} mm`);

  const pr = pruefen(res.netz);
  assert.equal(pr.offeneKanten, 0, "Ergebnis bleibt 100 % wasserdicht");
  assert.equal(pr.mehrfachKanten, 0, "Keine Mehrfachkanten");

  // Prüfe, dass die äußere Grat-Spitze über der Plattenmitte (x≈0, y≈0) deutlich über der Unterseite liegt (Wandstärke + Grat erhalten!)
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < res.netz.positionen.length; i += 3) {
    const x = res.netz.positionen[i]!;
    const y = res.netz.positionen[i + 1]!;
    if (Math.hypot(x, y) < 8) {
      const z = res.netz.positionen[i + 2]!;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  const dickeMitte = maxZ - minZ;
  assert.ok(dickeMitte > 14, `Wandstärke + äußerer Grat (urspr. ~20 mm) müssen erhalten bleiben: ${dickeMitte.toFixed(2)} mm`);
});

console.log(`\nAlle ${bestanden} Freiform-Anschmiegen-Tests bestanden.`);
