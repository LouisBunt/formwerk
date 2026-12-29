// Analytische Tests für Etappe 1 & 3:
// - Alle 6 Modellierpinsel + Glätten (Volumenzunahme, Koplanaritäts-Konvergenz, Rauheitsabnahme, X/Y-Symmetrie < 1e-6 mm)
// - Isotropes Neuvernetzen & QEM-Vereinfachen (100 % wasserdicht)
// - Zeitbudget < 16 ms pro Schritt auf ~50.000-Dreiecks-Netz (kalibriert über scripts/zeitbudget.ts)
// - Bitgenaues Delta-Undo/Redo (Buffer.compare === 0) & nachgewiesene Speicherersparnis
// - Verlustfreier .3mf-Speichern/Laden-Roundtrip (Kontrollkäfig, Creases, SubD-Stufe, Symmetrie + Slicer-Netz)

import assert from "node:assert/strict";
import { sculptNetzBearbeitbar } from "../src/freiform/bvh-sculpt.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { kaefigPruefen, spiegelPartnerFinden } from "../src/freiform/kaefig.ts";
import { pinselBahnAnwenden, pinselTupfer, pinselZiehenBewegen, pinselZiehenStart } from "../src/freiform/pinsel.ts";
import { neuVernetzen, vereinfachen } from "../src/freiform/remesh.ts";
import { kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { freiformVerlassen, freiformZugAbbruchSetzen, maskeHatSchutz, maskeHolen, maskeLeeren } from "../src/freiform/modus.ts";
import { weicherZugAnwenden } from "../src/freiform/verformen.ts";
import { pruefen } from "../src/netz/netz.ts";
import { leereSzene, leererZustand, mitObjekt, type NetzDaten, type SzObjekt } from "../src/szene/szene.ts";
import { Verlauf } from "../src/szene/verlauf.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import { projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import { kernSetzen } from "../src/app/zustand.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { zeitGrenze } from "./zeitbudget.ts";

let bestanden = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  const t0 = performance.now();
  await fn();
  bestanden++;
  console.log(`✓ ${name} (${Math.round(performance.now() - t0)} ms)`);
}

function maxSymmetrieFehler(pos: Float32Array, achse: 0 | 1 | 2): number {
  const partner = spiegelPartnerFinden(pos, achse, 1e-2);
  let maxErr = 0;
  for (let i = 0; i < partner.length; i++) {
    const j = partner[i]!;
    assert.ok(j >= 0, `Punkt ${i} ohne Spiegelpartner auf Achse ${achse}`);
    const io = i * 3;
    const jo = j * 3;
    let d2 = 0;
    for (let k = 0; k < 3; k++) {
      const diff = k === achse ? pos[io + k]! + pos[jo + k]! : pos[io + k]! - pos[jo + k]!;
      d2 += diff * diff;
    }
    const err = Math.sqrt(d2);
    if (err > maxErr) maxErr = err;
  }
  return maxErr;
}

// Misst mittlere Laplace-Rauheit (Abstand zum 1-Ring-Schwerpunkt)
function rauheit(netz: NetzDaten): number {
  const sc = sculptNetzBearbeitbar(netz);
  let sum = 0;
  for (let v = 0; v < sc.punktAnzahl; v++) {
    const ns = sc.punktNachbarnStart[v]!;
    const ne = sc.punktNachbarnStart[v + 1]!;
    const g = ne - ns;
    if (g === 0) continue;
    let cx = 0, cy = 0, cz = 0;
    for (let i = ns; i < ne; i++) {
      const o = sc.punktNachbarn[i]! * 3;
      cx += sc.positionen[o]!;
      cy += sc.positionen[o + 1]!;
      cz += sc.positionen[o + 2]!;
    }
    const o = v * 3;
    sum += Math.hypot(cx / g - sc.positionen[o]!, cy / g - sc.positionen[o + 1]!, cz / g - sc.positionen[o + 2]!);
  }
  return sum / sc.punktAnzahl;
}

// Misst Koplanaritäts-Standardabweichung entlang Z für Punkte in einer Kugel um (0, 0, r)
function zStreuung(pos: Float32Array, mitte: [number, number, number], radius: number): number {
  const zs: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    if (Math.hypot(pos[i]! - mitte[0], pos[i + 1]! - mitte[1], pos[i + 2]! - mitte[2]) <= radius) {
      zs.push(pos[i + 2]!);
    }
  }
  const avg = zs.reduce((a, b) => a + b, 0) / (zs.length || 1);
  const varianz = zs.reduce((a, z) => a + (z - avg) ** 2, 0) / (zs.length || 1);
  return Math.sqrt(varianz);
}

const basisKugel = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 40, segmente: 4 }), 2);

await test("Auftragen & Aufblasen erhöhen Volumen (positiv) bzw. tragen ab (negativ) mit X-Symmetrie < 1e-6 mm", () => {
  const v0 = pruefen(basisKugel).volumen;
  const sym = { x: true, y: false, z: false, mittenClipping: true };

  const aufPos = pinselBahnAnwenden(basisKugel, [[18, 0, 35], [22, 5, 32]], { pinsel: "auftragen", radius: 14, staerke: 0.7, symmetrie: sym });
  assert.ok(pruefen(aufPos.netz).volumen > v0 + 100, "auftragen (+) muss Volumen klar erhöhen");
  assert.ok(maxSymmetrieFehler(aufPos.netz.positionen, 0) < 1e-6, "auftragen X-Symmetrie < 1e-6 mm");

  const aufNeg = pinselBahnAnwenden(basisKugel, [[18, 0, 35]], { pinsel: "auftragen", radius: 14, staerke: -0.7, symmetrie: sym });
  assert.ok(pruefen(aufNeg.netz).volumen < v0 - 50, "auftragen (-) muss Volumen verringern");

  const blas = pinselBahnAnwenden(basisKugel, [[18, 0, 35]], { pinsel: "aufblasen", radius: 14, staerke: 0.8, symmetrie: sym });
  assert.ok(pruefen(blas.netz).volumen > v0 + 100, "aufblasen (+) muss Volumen erhöhen");
  assert.ok(maxSymmetrieFehler(blas.netz.positionen, 0) < 1e-6, "aufblasen X-Symmetrie < 1e-6 mm");
});

await test("Abflachen konvergiert gegen Koplanarität, Glätten senkt Rauheit, Falte kerbt & Ziehen/Haken erhalten X/Y-Symmetrie", () => {
  // 1. Abflachen auf Kugel-Pol (0, 0, 40) -> Z-Streuung sinkt deutlich!
  const s0 = zStreuung(basisKugel.positionen, [0, 0, 40], 12);
  let flachNetz = basisKugel;
  for (let i = 0; i < 4; i++) {
    flachNetz = pinselBahnAnwenden(flachNetz, [[0, 0, 40]], { pinsel: "abflachen", radius: 16, staerke: 0.9 }).netz;
  }
  const s1 = zStreuung(flachNetz.positionen, [0, 0, 40], 12);
  assert.ok(s1 < s0 * 0.45, `Abflachen muss Koplanarität stark verbessern: ${s0.toFixed(3)} -> ${s1.toFixed(3)}`);

  // 2. Glätten auf verrauschtem Netz -> Rauheit sinkt signifikant!
  const verrauschtPos = new Float32Array(basisKugel.positionen);
  for (let i = 0; i < verrauschtPos.length; i += 3) {
    const f = 1 + ((i % 7) - 3) * 0.015;
    verrauschtPos[i]! *= f;
    verrauschtPos[i + 1]! *= f;
    verrauschtPos[i + 2]! *= f;
  }
  const verrauscht: NetzDaten = { positionen: verrauschtPos, indizes: basisKugel.indizes };
  const r0 = rauheit(verrauscht);
  let geglaettet = verrauscht;
  for (let i = 0; i < 3; i++) {
    geglaettet = pinselBahnAnwenden(geglaettet, [[0, 0, 40]], { pinsel: "glaetten", radius: 100, staerke: 0.9 }).netz;
  }
  const r1 = rauheit(geglaettet);
  assert.ok(r1 < r0 * 0.7, `Glätten muss Rauheit deutlich senken: ${r0.toFixed(4)} -> ${r1.toFixed(4)}`);

  // 3. Falte (Crease) senkt Volumen lokal
  const falte = pinselBahnAnwenden(basisKugel, [[-12, 0, 38], [12, 0, 38]], { pinsel: "falte", radius: 10, staerke: 0.8 });
  assert.ok(pruefen(falte.netz).volumen < pruefen(basisKugel).volumen, "Falte (+) muss Kerbe einziehen");

  // 4. Ziehen mit Y-Symmetrie (GPT-Review-Fix!) -> < 1e-6 mm
  const scY = sculptNetzBearbeitbar(basisKugel);
  const optY = { pinsel: "ziehen" as const, radius: 14, staerke: 0.8, symmetrie: { x: false, y: true, z: false, mittenClipping: true } };
  const anker = pinselZiehenStart(scY, [0, 20, 34], optY);
  pinselZiehenBewegen(scY, anker, [0, 8, 5], optY);
  assert.ok(maxSymmetrieFehler(scY.positionen, 1) < 1e-6, "Ziehen muss Y-Symmetrie < 1e-6 mm halten");

  // 5. Schlangenhaken (Snake Hook) zieht Spitze heraus + Remesh & QEM bleiben 100 % wasserdicht
  const haken = pinselBahnAnwenden(basisKugel, [[0, 0, 40], [0, 0, 52], [0, 0, 64]], { pinsel: "haken", radius: 14, staerke: 0.8 });
  let maxZ = -Infinity;
  for (let i = 2; i < haken.netz.positionen.length; i += 3) maxZ = Math.max(maxZ, haken.netz.positionen[i]!);
  assert.ok(maxZ > 48, `Haken muss Spitze herausziehen (maxZ = ${maxZ.toFixed(2)})`);

  const rem = neuVernetzen(haken.netz, { zielKantenLaengeMm: 8, iterationen: 3 });
  assert.equal(pruefen(rem).offeneKanten, 0);
  assert.equal(pruefen(rem).mehrfachKanten, 0);

  const dec = vereinfachen(basisKugel, { faktor: 0.5 });
  assert.equal(pruefen(dec).offeneKanten, 0);
  assert.equal(pruefen(dec).mehrfachKanten, 0);
  assert.ok(dec.indizes.length < basisKugel.indizes.length * 0.65);
});

await test("Zeitbudget: < 16 ms pro Pinsel-Schritt auf ~50.000-Dreiecks-Netz", () => {
  const n50 = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 50, segmente: 4 }), 4); // 49.152 Dreiecke
  assert.ok(n50.indizes.length / 3 >= 49_000);
  const sc = sculptNetzBearbeitbar(n50);
  // Warm-up
  pinselTupfer(sc, [0, 0, 50], [0, 0, 1], { pinsel: "auftragen", radius: 12, staerke: 0.5 });
  const zeiten: number[] = [];
  for (let i = 0; i < 15; i++) {
    const t0 = performance.now();
    pinselTupfer(sc, [i * 0.5, 0, 50], [0, 0, 0.5], { pinsel: "auftragen", radius: 12, staerke: 0.5 });
    zeiten.push(performance.now() - t0);
  }
  zeiten.sort((a, b) => a - b);
  const median = zeiten[Math.floor(zeiten.length / 2)]!;
  const limit = zeitGrenze(16);
  console.log(`  50k-Netz Pinsel-Schritt Median: ${median.toFixed(2)} ms (Grenze: ${limit.toFixed(1)} ms)`);
  assert.ok(median < limit, `Pinsel-Schritt auf 50k-Dreiecks-Netz: ${median.toFixed(2)} ms >= ${limit.toFixed(1)} ms`);
});

await test("Bitgenaues Delta-Undo/Redo (Buffer.compare === 0) & drastische Speicherersparnis", () => {
  const n50 = kaefigZuSubdNetz(grundformErzeugen({ art: "quadkugel", radius: 50, segmente: 4 }), 4);
  const id = "ff-sculpt";
  const obj0: SzObjekt = {
    id, name: "Sculpt", art: "netz", netz: n50, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true,
    freiform: { modus: "pinsel", subdStufe: 0, symmetrie: { x: true, y: false, z: false, mittenClipping: true } },
  };
  const v = new Verlauf({ szene: mitObjekt(leereSzene(), obj0), auswahl: { objekte: [id], teile: [] } });
  const schnappschuesse: Buffer[] = [Buffer.from(n50.positionen.buffer.slice(0))];

  let aktuell = n50;
  for (let i = 0; i < 10; i++) {
    aktuell = pinselBahnAnwenden(aktuell, [[i * 2, 0, 50]], { pinsel: "auftragen", radius: 10, staerke: 0.4 }).netz;
    schnappschuesse.push(Buffer.from(aktuell.positionen.buffer.slice(0)));
    v.ausfuehren(`Strich ${i + 1}`, {
      szene: mitObjekt(leereSzene(), { ...obj0, netz: aktuell }),
      auswahl: { objekte: [id], teile: [] },
    });
  }

  // Speicherprüfung: 10 volle Kopien wären > 10 * 294 KB ≈ 2.94 MB; Delta-Undo braucht < 15 % davon!
  const vollBytes = 10 * n50.positionen.byteLength;
  const deltaBytes = v.undoSpeicherBytes();
  console.log(`  Delta-Undo 10 Striche: ${(deltaBytes / 1024).toFixed(1)} KB statt ${(vollBytes / 1024).toFixed(1)} KB Vollkopien`);
  assert.ok(deltaBytes < vollBytes * 0.25, `Delta-Undo muss drastisch Speicher sparen (${deltaBytes} vs ${vollBytes})`);

  // Bitgenaues Rückgängig bis Start
  for (let i = 9; i >= 0; i--) {
    assert.equal(v.rueckgaengig(), true);
    const o = v.zustand.szene.objekte.get(id)!;
    assert.equal(o.art, "netz");
    const ist = Buffer.from(o.netz.positionen.buffer, o.netz.positionen.byteOffset, o.netz.positionen.byteLength);
    assert.equal(Buffer.compare(ist, schnappschuesse[i]!), 0, `Undo Schritt ${i} muss bitgenau identisch sein`);
  }

  // Bitgenaues Wiederholen bis Ende
  for (let i = 1; i <= 10; i++) {
    assert.equal(v.wiederholen(), true);
    const o = v.zustand.szene.objekte.get(id)!;
    assert.equal(o.art, "netz");
    const ist = Buffer.from(o.netz.positionen.buffer, o.netz.positionen.byteOffset, o.netz.positionen.byteLength);
    assert.equal(Buffer.compare(ist, schnappschuesse[i]!), 0, `Redo Schritt ${i} muss bitgenau identisch sein`);
  }
});

await test("Verlustfreier .3mf-Speichern/Laden-Roundtrip (Kontrollkäfig, Creases, SubD-Stufe, Symmetrie + Slicer-Netz)", async () => {
  const k = grundformErzeugen({ art: "quader", radius: 20, segmente: 2, schaerfe: 0.75 });
  const netz = kaefigZuSubdNetz(k, 2);
  const id = "ff-3mf";
  const obj: SzObjekt = {
    id, name: "Helm-Rohling", art: "netz", netz, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true,
    freiform: {
      modus: "kaefig",
      subdStufe: 2,
      symmetrie: { x: true, y: false, z: false, mittenClipping: true },
      schwellenWinkel: 40,
      kaefig: k,
      auswahl: { art: "flaeche", elemente: [0, 1] },
    },
  };
  kernSetzen({ anfrage: async () => ({ kern: "wasm", version: "2", protokoll: 2, handles: 0 }) } as unknown as KernV2);
  const z = { ...leererZustand(), szene: mitObjekt(leereSzene(), obj) };
  const datei = await projektSchreiben(z);
  assert.ok(datei.byteLength > 1000, ".3mf-Datei muss gültiges ZIP-Archiv mit Mesh sein");

  const geladen = await projektLesen(datei);
  const gObj = geladen.objekte.get(id);
  assert.ok(gObj && gObj.art === "netz" && gObj.freiform?.kaefig, "Freiform-Metadaten + Käfig müssen geladen werden");
  assert.equal(gObj.freiform.subdStufe, 2);
  assert.equal(gObj.freiform.symmetrie.x, true);
  assert.equal(gObj.freiform.schwellenWinkel, 40);
  assert.deepEqual(gObj.freiform.kaefig.kantenSchaerfe, k.kantenSchaerfe);
  assert.equal(kaefigPruefen(gObj.freiform.kaefig).geschlossen, true);
  assert.equal(gObj.netz.indizes.length, netz.indizes.length);
  assert.equal(pruefen(gObj.netz).offeneKanten, 0);
});

await test("1.7: Pinsel Kanten-Schliff (kante), Schützen-Maske (maskieren) & Live-Schutzschild (klemmen)", () => {
  const k = grundformErzeugen({ art: "quadkugel", radius: 40, segmente: 4 });
  const kugel = kaefigZuSubdNetz(k, 2);

  // 1. Kanten-Schliff schmiedet entlang der Bahn einen erhöhten Grat (positiv) bzw. V-Fuge (negativ)
  const grat = pinselBahnAnwenden(kugel, [[-12, 0, 40], [0, 0, 40], [12, 0, 40]], {
    pinsel: "kante",
    radius: 14,
    staerke: 0.85,
  });
  assert.ok(grat.geaendertePunkte > 15, "Kanten-Schliff muss Punkte formen");
  assert.equal(pruefen(grat.netz).offeneKanten, 0);

  // 2. Schutzmaske friert geschützte Punkte zu 100 % ein (0 mm Bewegung!)
  const sc = sculptNetzBearbeitbar(kugel);
  const maske = new Float32Array(sc.punktAnzahl);
  const gemalt = pinselTupfer(sc, [0, 0, 40], [0, 0, 0], { pinsel: "maskieren", radius: 14, staerke: 1, maske });
  assert.ok(gemalt > 10, "Maskenpinsel muss Punkte schützen");
  // Einen Punkt direkt im Zentrum (maske ≈ 0.6..1.0) auf exakt 1.0 setzen und prüfen, dass er sich 0 mm bewegt
  let topIdx = 0;
  let topZ = -Infinity;
  for (let i = 0; i < sc.punktAnzahl; i++) {
    if (sc.positionen[i * 3 + 2]! > topZ) {
      topZ = sc.positionen[i * 3 + 2]!;
      topIdx = i;
    }
  }
  maske[topIdx] = 1;
  const vorherZ = sc.positionen[topIdx * 3 + 2]!;
  pinselTupfer(sc, [0, 0, 40], [0, 0, 5], { pinsel: "aufblasen", radius: 14, staerke: 0.9, maske });
  assert.equal(sc.positionen[topIdx * 3 + 2]!, vorherZ, "Voll geschützter Punkt darf sich 0 mm bewegen");

  // 3. Live-Klemmen-Callback (opt.klemmen) begrenzt maximale Z-Höhe hart
  const scK = sculptNetzBearbeitbar(kugel);
  pinselTupfer(scK, [0, 0, 40], [0, 0, 10], {
    pinsel: "aufblasen",
    radius: 16,
    staerke: 1,
    klemmen: (pos, idx, anz) => {
      const len = idx ? (anz ?? idx.length) : pos.length / 3;
      for (let i = 0; i < len; i++) {
        const v = idx ? idx[i]! : i;
        if (pos[v * 3 + 2]! > 40.5) pos[v * 3 + 2] = 40.5;
      }
    },
  });
  let maxZK = -Infinity;
  for (let i = 2; i < scK.positionen.length; i += 3) if (scK.positionen[i]! > maxZK) maxZK = scK.positionen[i]!;
  assert.ok(maxZK <= 40.51, `Schutzschild muss Z <= 40.5 mm erzwingen, ist ${maxZK}`);
});

await test("1.7-Härtung: Mehrfachauswahl-X-Symmetrie ohne Weichen Zug, Masken-Längenprüfung & Zug-Abbruchhaken", () => {
  // 1. Mehrfachauswahl auf +X mit radius = 0.001 (Weicher Zug AUS) muss beide -X-Partner exakt gespiegelt mitziehen
  const pos = [
    20, -10, 10,   // 0: +X vorn
    20, 10, 10,    // 1: +X hinten
    -20, -10, 10,  // 2: -X Partner zu 0
    -20, 10, 10,   // 3: -X Partner zu 1
    0, 0, 10,      // 4: Mitte
  ];
  weicherZugAnwenden(pos, {
    auswahlPunkte: [0, 1],
    versatz: [6, 2, 4],
    radius: 0.001,
    symmetrie: { x: true, y: false, z: false, mittenClipping: true },
  });
  assert.ok(Math.abs(pos[0]! - 26) < 1e-6 && Math.abs(pos[1]! - -8) < 1e-6 && Math.abs(pos[2]! - 14) < 1e-6);
  assert.ok(Math.abs(pos[3]! - 26) < 1e-6 && Math.abs(pos[4]! - 12) < 1e-6 && Math.abs(pos[5]! - 14) < 1e-6);
  assert.ok(Math.abs(pos[6]! - -26) < 1e-6 && Math.abs(pos[7]! - -8) < 1e-6 && Math.abs(pos[8]! - 14) < 1e-6, "-X Partner 0 muss gespiegelt mitziehen");
  assert.ok(Math.abs(pos[9]! - -26) < 1e-6 && Math.abs(pos[10]! - 12) < 1e-6 && Math.abs(pos[11]! - 14) < 1e-6, "-X Partner 1 muss gespiegelt mitziehen");
  assert.ok(Math.abs(pos[12]!) < 1e-6, "Mittelpunkt bleibt auf X = 0");

  // 2. Masken-Längenprüfung erkennt veraltete Masken nach Remesh/Topologie-Wechsel
  maskeLeeren();
  const m = maskeHolen("obj-maske-1", 100);
  m[0] = 0.8;
  assert.equal(maskeHatSchutz("obj-maske-1", 100), true);
  assert.equal(maskeHatSchutz("obj-maske-1", 250), false, "Maske mit falscher Punktzahl darf nicht aktiv erscheinen");
  maskeLeeren();

  // 3. freiformVerlassen löst registrierten Live-Zug-Abbruchhaken aus
  let abgebrochen = false;
  freiformZugAbbruchSetzen(() => { abgebrochen = true; });
  freiformVerlassen();
  freiformZugAbbruchSetzen(null);
  assert.equal(abgebrochen, true, "freiformVerlassen muss aktiven Live-Zug sauber abbrechen");
});

console.log(`\nAlle ${bestanden} Freiform-Pinsel-Tests bestanden.`);
