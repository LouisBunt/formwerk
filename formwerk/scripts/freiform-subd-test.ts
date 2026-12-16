// Analytische Tests für Etappe 2: Catmull-Clark Subdivision Surface (Stufe 0..4), Semi-Sharp Creases,
// 6 Grundformen, Euler-Charakteristik χ = V - E + F, 0 offene Kanten, Box-Modeling-Operatoren & X-Symmetrie (< 1e-6 mm).

import assert from "node:assert/strict";
import { kaefigAuswaehlen } from "../src/freiform/auswahl.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { kaefigPruefen, spiegelPartnerFinden } from "../src/freiform/kaefig.ts";
import { berechneFreiformNormalen, catmullClarkUnterteilen, kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { deformerAnwenden, weicherZugAnwenden } from "../src/freiform/verformen.ts";
import {
  kaefigBruecke,
  kaefigExtrudieren,
  kaefigFase,
  kaefigInnenversatz,
  kaefigLoeschen,
  kaefigSchaerfeSetzen,
  kaefigSchleife,
} from "../src/freiform/werkzeuge-kaefig.ts";
import { pruefen } from "../src/netz/netz.ts";

let bestanden = 0;
function test(name: string, fn: () => void) {
  const t0 = performance.now();
  fn();
  bestanden++;
  console.log(`✓ ${name} (${Math.round(performance.now() - t0)} ms)`);
}

function maxXSymmetrieFehler(pos: ArrayLike<number>): number {
  const partner = spiegelPartnerFinden(pos, 0, 1e-3);
  let maxErr = 0;
  for (let i = 0; i < partner.length; i++) {
    const j = partner[i]!;
    assert.ok(j >= 0, `Punkt ${i} hat keinen X-Spiegelpartner`);
    const io = i * 3;
    const jo = j * 3;
    const err = Math.hypot(pos[io]! + pos[jo]!, pos[io + 1]! - pos[jo + 1]!, pos[io + 2]! - pos[jo + 2]!);
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

test("Alle 6 Grundformen sind reine Quad-Käfige, 100 % geschlossen und erfüllen Euler χ = 2 - 2g", () => {
  for (const art of ["quadkugel", "quader", "zylinder", "torus", "schale", "schaedel"] as const) {
    const k = grundformErzeugen({ art });
    const p = kaefigPruefen(k);
    const sollEuler = art === "torus" ? 0 : 2;
    assert.equal(p.geschlossen, true, `${art} muss geschlossen sein`);
    assert.equal(p.offeneKanten, 0, `${art}: 0 offene Kanten`);
    assert.equal(p.mehrfachKanten, 0, `${art}: 0 Mehrfachkanten`);
    assert.equal(p.nurQuads, true, `${art}: reine Quads ohne Pol-Dreiecke`);
    assert.equal(p.euler, sollEuler, `${art}: Euler-Charakteristik χ = ${sollEuler}`);
    assert.ok(maxXSymmetrieFehler(k.positionen) < 1e-6, `${art}: X-Symmetrie < 1e-6 mm`);
  }
});

test("Catmull-Clark Topologie: exakt F0 * 4^k Quads, konstante Euler-Charakteristik & 0 offene Kanten auf Stufe 0..4", () => {
  // Symmetrie-Quader hat mindestens 2×2 Quads je Seite: F0 = 24, E0 = 48, V0 = 26, χ = 2
  const wuerfel = grundformErzeugen({ art: "quader", radius: 10, segmente: 2 });
  const p0 = kaefigPruefen(wuerfel);
  assert.equal(p0.flaechen, 24);
  assert.equal(p0.kanten, 48);
  assert.equal(p0.punkte, 26);
  assert.equal(p0.euler, 2);

  for (const stufe of [1, 2, 3, 4] as const) {
    const s = catmullClarkUnterteilen(wuerfel, stufe);
    const p = kaefigPruefen(s);
    const sollF: number = p0.flaechen * 4 ** stufe;
    assert.equal(p.flaechen, sollF, `Stufe ${stufe}: exakt ${sollF} Quads`);
    assert.equal(p.kanten, sollF * 2, `Stufe ${stufe}: geschlossenes Quad-Netz hat E = 2F`);
    assert.equal(p.punkte, sollF + 2, `Stufe ${stufe}: geschlossene Sphäre hat V = F + 2`);
    assert.equal(p.euler, 2, `Stufe ${stufe}: χ = 2`);
    assert.equal(p.geschlossen, true);
    const n = kaefigZuSubdNetz(wuerfel, stufe);
    const pn = pruefen(n);
    assert.equal(pn.offeneKanten, 0);
    assert.equal(pn.mehrfachKanten, 0);
    assert.equal(pn.dreiecke, sollF * 2);
  }

  // Torus: χ = 0 bleibt über alle Stufen invariant
  const torus = grundformErzeugen({ art: "torus", segmente: 4 });
  const t0 = kaefigPruefen(torus);
  const t2 = kaefigPruefen(catmullClarkUnterteilen(torus, 2));
  assert.equal(t0.euler, 0);
  assert.equal(t2.euler, 0);
  assert.equal(t2.flaechen, t0.flaechen * 16);
});

test("Semi-Sharp Crease (DeRose): crease = 0 konvergiert glatt, crease = 1 erhält exakte Würfelkante, crease = 0.5 liegt dazwischen", () => {
  const glatt = grundformErzeugen({ art: "quader", radius: 10, segmente: 1, schaerfe: 0 });
  const halb = grundformErzeugen({ art: "quader", radius: 10, segmente: 1, schaerfe: 0.5 });
  const scharf = grundformErzeugen({ art: "quader", radius: 10, segmente: 1, schaerfe: 1.0 });

  const maxKoord = (pos: ArrayLike<number>) => {
    let m = 0;
    for (let i = 0; i < pos.length; i++) m = Math.max(m, Math.abs(pos[i]!));
    return m;
  };
  const maxEcke = (pos: ArrayLike<number>) => {
    let m = 0;
    for (let i = 0; i < pos.length; i += 3) m = Math.max(m, Math.hypot(pos[i]!, pos[i + 1]!, pos[i + 2]!));
    return m;
  };

  const sGlatt = catmullClarkUnterteilen(glatt, 3);
  const sHalb = catmullClarkUnterteilen(halb, 3);
  const sScharf = catmullClarkUnterteilen(scharf, 3);

  // 2×2-Symmetrie-Würfel [-10, 10]^3:
  // - crease = 1.0: alle Ecken bleiben exakt bei (±10, ±10, ±10) -> Abstand √300 ≈ 17.3205 mm
  // - crease = 0.0: Catmull-Clark zieht Ecken deutlich rund ein (~13.0 mm < 14 mm)
  // - crease = 0.5: liegt streng zwischen glatt und scharf!
  const rGlatt = maxEcke(sGlatt.positionen);
  const rHalb = maxEcke(sHalb.positionen);
  const rScharf = maxEcke(sScharf.positionen);

  assert.ok(Math.abs(rScharf - Math.sqrt(300)) < 1e-6, `crease=1 muss exakte Ecke behalten: ${rScharf}`);
  assert.ok(Math.abs(maxKoord(sScharf.positionen) - 10) < 1e-6, "crease=1 muss Kanten auf ±10 mm halten");
  assert.ok(rGlatt < 14, `crease=0 muss stark abrunden: ${rGlatt}`);
  assert.ok(rHalb > rGlatt + 0.5 && rHalb < rScharf - 0.5, `crease=0.5 muss zwischen glatt (${rGlatt}) und scharf (${rScharf}) liegen: ${rHalb}`);

  // Normalen-Schwellenwinkel: scharfer Würfel hat 90°-Kanten -> getrennte Flächennormalen
  const normRes = berechneFreiformNormalen(kaefigZuSubdNetz(scharf, 1), 45);
  assert.equal(normRes.normalen.length, normRes.positionen.length);
});

test("Box-Modeling-Operatoren erhalten 2-Manifoldness, Euler-Wechsel bei Brücke (χ: 2 → 0) & X-Symmetrie (< 1e-6 mm)", () => {
  const sym = { x: true, y: false, z: false, mittenClipping: true };
  const q = grundformErzeugen({ art: "quader", radius: 20, segmente: 2 });

  // Extrude oben (+Z)
  const oben = kaefigAuswaehlen(q, { art: "flaeche", richtung: "+z" }).elemente;
  const ex = kaefigExtrudieren(q, oben, { abstand: 15, skalierung: 0.6, symmetrie: sym }).kaefig;
  assert.equal(kaefigPruefen(ex).geschlossen, true);
  assert.equal(kaefigPruefen(ex).euler, 2);
  assert.ok(maxXSymmetrieFehler(ex.positionen) < 1e-6);

  // Inset
  const ins = kaefigInnenversatz(q, oben, { faktor: 0.3, tiefe: -4, symmetrie: sym }).kaefig;
  assert.equal(kaefigPruefen(ins).geschlossen, true);
  assert.ok(maxXSymmetrieFehler(ins.positionen) < 1e-6);

  // Loop-Cut
  const sl = kaefigSchleife(q, 0, { anzahl: 2, verschiebung: 0.25, symmetrie: sym }).kaefig;
  assert.equal(kaefigPruefen(sl).geschlossen, true);
  assert.equal(kaefigPruefen(sl).euler, 2);

  // Fase (Bevel)
  const obenKanten = kaefigAuswaehlen(q, { art: "kante", richtung: "+z" }).elemente;
  const fs = kaefigFase(q, obenKanten.slice(0, 2), { breite: 3, symmetrie: sym }).kaefig;
  assert.equal(kaefigPruefen(fs).geschlossen, true);
  assert.equal(kaefigPruefen(fs).euler, 2);

  // Brücke (Durchbruch zwischen +Z und -Z -> Geschlecht g=1, Euler χ=0!)
  const q1 = grundformErzeugen({ art: "quader", radius: 20, segmente: 1 });
  const fOben = kaefigAuswaehlen(q1, { art: "flaeche", richtung: "+z" }).elemente[0]!;
  const fUnten = kaefigAuswaehlen(q1, { art: "flaeche", richtung: "-z" }).elemente[0]!;
  const br = kaefigBruecke(q1, fOben, fUnten, { segmente: 2, symmetrie: sym }).kaefig;
  const pBr = kaefigPruefen(br);
  assert.equal(pBr.geschlossen, true);
  assert.equal(pBr.euler, 0, "Durchbruch-Brücke muss Euler χ von 2 auf 0 senken");
  assert.ok(maxXSymmetrieFehler(br.positionen) < 1e-6);

  // Loch löschen & wieder schließen
  const offen = kaefigLoeschen(q1, "flaeche", [fOben]).kaefig;
  assert.equal(kaefigPruefen(offen).geschlossen, false);
  const wiederZu = kaefigLoeschen(offen, "lochSchliessen", []).kaefig;
  assert.equal(kaefigPruefen(wiederZu).geschlossen, true);

  // Schärfe symmetrisch setzen
  const sch = kaefigSchaerfeSetzen(q, { art: "kante", elemente: [0], wert: 0.85, symmetrie: sym }).kaefig;
  assert.ok(sch.kantenSchaerfe.length >= 1);

  // Weicher Zug & Deformer (Verjüngen, Biegen, Verdrehen) mit X-Symmetrie
  const zug = grundformErzeugen({ art: "quadkugel", radius: 30, segmente: 4 });
  weicherZugAnwenden(zug.positionen, { anker: [15, 0, 20], versatz: [5, 0, 10], radius: 18, kurve: "glatt", symmetrie: sym });
  assert.ok(maxXSymmetrieFehler(zug.positionen) < 1e-6, "Weicher Zug muss X-Symmetrie exakt halten");

  const horn = grundformErzeugen({ art: "zylinder", radius: 12, hoehe: 60, segmente: 4 });
  deformerAnwenden(horn.positionen, { art: "verjuengen", achse: "z", faktorStart: 1, faktorEnde: 0.15 });
  deformerAnwenden(horn.positionen, { art: "biegen", achse: "z", biegeRichtung: "y", winkelGrad: 45 });
  deformerAnwenden(horn.positionen, { art: "verdrehen", achse: "z", winkelGrad: 60 });
  assert.equal(kaefigPruefen(horn).geschlossen, true);
});

console.log(`\nAlle ${bestanden} Freiform-SubD-Tests bestanden.`);
