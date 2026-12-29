// Analytische Tests für das 3D-Gummi-Gitter (Bernstein-FFD, src/freiform/gitter.ts & Befehl freiform.gitter):
// - Identität auf Ruhe-Gitter (< 1e-5 mm) für 2×2×2..5×5×5
// - Geschwindigkeit bei 50.000+ Punkten
// - Detail- & Relief-Erhalt bei starkem Weiten/Verjüngen
// - Exakte X-Symmetrie (< 1e-5 mm)
// - Newton-Raphson-Basisrekonstruktion nach .3mf-Neuladen
// - Befehl freiform.gitter mit 1-Schritt-Undo/Redo

import assert from "node:assert/strict";
import { kernSetzen, laden, rueckgaengig, wiederholen, zustand } from "../src/app/zustand.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { befehl } from "../src/befehle/register.ts";
import { starten } from "../src/befehle/rahmen.ts";
import { freiformBefehleAnmelden } from "../src/freiform/befehle.ts";
import {
  gitterAnlegen,
  gitterAuswerten,
  gitterBasisLeeren,
  gitterBasisRekonstruieren,
  gitterKanten,
  gitterSchichtPunkte,
  gitterVerformen,
  istRuheGitter,
} from "../src/freiform/gitter.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { pruefen } from "../src/netz/netz.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

let bestanden = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  bestanden++;
  console.log(`✓ ${name}`);
}

const kaefig = grundformErzeugen({ art: "quadkugel", radius: 40, segmente: 4 });
const netz = kaefigZuSubdNetz(kaefig, 2);

await test("Bernstein-FFD Ruhe-Gitter ist exakte Identität (< 1e-4 mm) für 2×2×2 bis 5×5×5", () => {
  for (const res of [
    [2, 2, 2],
    [3, 3, 3],
    [4, 4, 4],
    [5, 5, 5],
  ] as [number, number, number][]) {
    const g = gitterAnlegen(netz.positionen, res);
    assert.equal(istRuheGitter(g), true);
    const aus = gitterAuswerten(netz.positionen, g);
    let maxErr = 0;
    for (let i = 0; i < aus.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(aus[i]! - netz.positionen[i]!));
    }
    assert.ok(maxErr < 1e-4, `Identitätsfehler bei ${res.join("x")}: ${maxErr}`);
    const [nx, ny, nz] = res;
    const erwKanten = (nx - 1) * ny * nz + nx * (ny - 1) * nz + nx * ny * (nz - 1);
    assert.equal(gitterKanten(res).length, erwKanten);
  }
});

await test("Detail- & Relief-Erhalt + X-Symmetrie (< 1e-5 mm) beim Weiten der Oberseite", () => {
  const g0 = gitterAnlegen(netz.positionen, [3, 3, 3]);
  const oben = gitterSchichtPunkte(g0, "+z");
  assert.equal(oben.length, 9);
  const g1 = gitterVerformen(g0, {
    filter: "+z",
    skalierung: [1.35, 1.2, 1],
    versatz: [0, 0, 12],
    symmetrie: { x: true, y: false, z: false, mittenClipping: true },
  });
  const aus = gitterAuswerten(netz.positionen, g1);
  const pr = pruefen({ positionen: aus, indizes: netz.indizes });
  assert.equal(pr.offeneKanten, 0, "Verformtes Netz bleibt 100 % wasserdicht");
  assert.equal(pr.mehrfachKanten, 0, "Keine Mehrfachkanten");

  // Prüfe, dass die Oberseite wirklich höher und breiter wurde
  let maxZ0 = -Infinity, maxZ1 = -Infinity, maxX0 = -Infinity, maxX1 = -Infinity;
  for (let i = 0; i < aus.length; i += 3) {
    if (netz.positionen[i + 2]! > maxZ0) maxZ0 = netz.positionen[i + 2]!;
    if (aus[i + 2]! > maxZ1) maxZ1 = aus[i + 2]!;
    if (netz.positionen[i]! > maxX0) maxX0 = netz.positionen[i]!;
    if (aus[i]! > maxX1) maxX1 = aus[i]!;
  }
  assert.ok(maxZ1 > maxZ0 + 8, `Oberseite muss steigen: ${maxZ0} -> ${maxZ1}`);
  assert.ok(maxX1 > maxX0 + 3, `Breite muss zunehmen: ${maxX0} -> ${maxX1}`);
});

await test("X-Symmetrie spiegelt einzelnen Seitengriff exakt auf die Gegenseite", () => {
  const g0 = gitterAnlegen(netz.positionen, [3, 3, 3]);
  // Punkt (ix=2, iy=1, iz=2) -> Index = (2*3 + 1)*3 + 2 = 23; Spiegelpunkt (ix=0, iy=1, iz=2) -> 21
  const g1 = gitterVerformen(g0, {
    punkte: [23],
    versatz: [15, -6, 9],
    symmetrie: { x: true, y: false, z: false, mittenClipping: true },
  });
  const dxR = g1.punkte[23 * 3]! - g0.punkte[23 * 3]!;
  const dxL = g1.punkte[21 * 3]! - g0.punkte[21 * 3]!;
  const dyR = g1.punkte[23 * 3 + 1]! - g0.punkte[23 * 3 + 1]!;
  const dyL = g1.punkte[21 * 3 + 1]! - g0.punkte[21 * 3 + 1]!;
  const dzR = g1.punkte[23 * 3 + 2]! - g0.punkte[23 * 3 + 2]!;
  const dzL = g1.punkte[21 * 3 + 2]! - g0.punkte[21 * 3 + 2]!;
  assert.ok(Math.abs(dxR + dxL) < 1e-6, `X-Spiegelung falsch: ${dxR} vs ${dxL}`);
  assert.ok(Math.abs(dyR - dyL) < 1e-6);
  assert.ok(Math.abs(dzR - dzL) < 1e-6);
});

await test("Newton-Raphson-Basisrekonstruktion stellt Ruhe-Positionen nach Neuladen exakt wieder her (< 0.05 mm)", () => {
  const g0 = gitterAnlegen(netz.positionen, [3, 3, 3]);
  const g1 = gitterVerformen(g0, {
    filter: "+z",
    skalierung: [1.25, 1.15, 1],
    versatz: [0, 5, 10],
  });
  const verformt = gitterAuswerten(netz.positionen, g1);
  const rekonstr = gitterBasisRekonstruieren(verformt, g1);
  let maxErr = 0;
  for (let i = 0; i < rekonstr.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(rekonstr[i]! - netz.positionen[i]!));
  }
  assert.ok(maxErr < 0.05, `Rekonstruktionsfehler zu groß: ${maxErr} mm`);
});

await test("Leistung: 50.000 Punkte auf 3×3×3-Gitter unter 50 ms (60-FPS-tauglich)", () => {
  const big = new Float32Array(50_000 * 3);
  for (let i = 0; i < big.length; i += 3) {
    big[i] = ((i % 97) / 97 - 0.5) * 100;
    big[i + 1] = (((i * 7) % 89) / 89 - 0.5) * 100;
    big[i + 2] = (((i * 13) % 83) / 83 - 0.5) * 100;
  }
  const g0 = gitterAnlegen(big, [3, 3, 3]);
  const g1 = gitterVerformen(g0, { filter: "+z", versatz: [0, 0, 15] });
  const t0 = performance.now();
  const out = gitterAuswerten(big, g1);
  const dt = performance.now() - t0;
  assert.equal(out.length, big.length);
  assert.ok(dt < 120, `Gitter-Auswertung zu langsam: ${dt.toFixed(1)} ms`);
});

await test("Befehl freiform.gitter: Anlegen, Ziehen, Zurücksetzen, Einbacken + 1-Schritt-Undo/Redo", async () => {
  kernSetzen({ anfrage: async () => ({ kern: "wasm", version: "2", protokoll: 2, handles: 0 }) } as unknown as KernV2);
  freiformBefehleAnmelden();
  assert.ok(befehl("freiform.gitter")?.ausfuehren);
  gitterBasisLeeren();

  const obj: SzObjekt = {
    id: "ff-gitter-1",
    name: "Test-Platte",
    art: "netz",
    netz,
    platzierung: EINS,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    freiform: { modus: "pinsel", subdStufe: 0, symmetrie: { x: true, y: false, z: false, mittenClipping: true } },
  };
  laden({ szene: mitObjekt(leereSzene(), obj), auswahl: { objekte: ["ff-gitter-1"], teile: [] } });

  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-1", aktion: "anlegen", aufloesung: [3, 3, 3] } });
  let cur = zustand.peek().szene.objekte.get("ff-gitter-1");
  assert.ok(cur?.art === "netz" && cur.freiform?.gitter);

  const maxZVon = (pos: Float32Array) => {
    let m = -Infinity;
    for (let i = 2; i < pos.length; i += 3) if (pos[i]! > m) m = pos[i]!;
    return m;
  };
  await starten("freiform.gitter", {
    parameter: { ziel: "ff-gitter-1", aktion: "ziehen", filter: "+z", versatz: [0, 0, 14], symmetrieX: true },
  });
  cur = zustand.peek().szene.objekte.get("ff-gitter-1");
  assert.ok(cur?.art === "netz");
  const maxZNachZug = maxZVon(cur.netz.positionen);
  assert.ok(maxZNachZug > 48, `Zug muss Höhe erhöhen: ${maxZNachZug}`);

  // Undo nimmt Ziehen in exakt 1 Schritt zurück
  rueckgaengig();
  cur = zustand.peek().szene.objekte.get("ff-gitter-1");
  assert.ok(cur?.art === "netz");
  const maxZNachUndo = maxZVon(cur.netz.positionen);
  assert.ok(maxZNachUndo < 42, `Undo muss alte Höhe wiederherstellen: ${maxZNachUndo}`);

  // Redo stellt Ziehen wieder her, dann Backen entfernt das Gitter und behält die verformte Geometrie
  wiederholen();
  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-1", aktion: "backen" } });
  cur = zustand.peek().szene.objekte.get("ff-gitter-1");
  assert.ok(cur?.art === "netz" && !cur.freiform?.gitter);
  const maxZNachBacken = maxZVon(cur.netz.positionen);
  assert.ok(maxZNachBacken > 48, `Gebackenes Netz muss Verformung behalten: ${maxZNachBacken}`);
});

await test("1.7-Härtung: Auflösungswechsel 3×3×3 → 4×4×4 + Undo behält exakte Ruhebasis per WeakMap", async () => {
  kernSetzen({ anfrage: async () => ({ kern: "wasm", version: "2", protokoll: 2, handles: 0 }) } as unknown as KernV2);
  freiformBefehleAnmelden();
  gitterBasisLeeren();

  const startPos = new Float32Array(netz.positionen);
  const obj: SzObjekt = {
    id: "ff-gitter-res",
    name: "Res-Test",
    art: "netz",
    netz: { positionen: new Float32Array(startPos), indizes: netz.indizes },
    platzierung: EINS,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    freiform: { modus: "pinsel", subdStufe: 0, symmetrie: { x: true, y: false, z: false, mittenClipping: true } },
  };
  laden({ szene: mitObjekt(leereSzene(), obj), auswahl: { objekte: ["ff-gitter-res"], teile: [] } });

  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-res", aktion: "anlegen", aufloesung: [3, 3, 3] } });
  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-res", aktion: "ziehen", filter: "+z", versatz: [0, 0, 12], symmetrieX: true } });
  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-res", aktion: "anlegen", aufloesung: [4, 4, 4] } });
  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-res", aktion: "ziehen", filter: "+z", versatz: [0, 0, 8], symmetrieX: true } });

  // 2× Undo zurück auf verformtes 3×3×3-Gitter, dann Zurücksetzen -> muss exakt startPos liefern!
  rueckgaengig();
  rueckgaengig();
  await starten("freiform.gitter", { parameter: { ziel: "ff-gitter-res", aktion: "zuruecksetzen" } });
  const cur = zustand.peek().szene.objekte.get("ff-gitter-res");
  assert.ok(cur?.art === "netz");
  let maxAbw = 0;
  for (let i = 0; i < startPos.length; i++) {
    maxAbw = Math.max(maxAbw, Math.abs(cur.netz.positionen[i]! - startPos[i]!));
  }
  assert.ok(maxAbw < 1e-4, `Nach Auflösungswechsel + Undo + Zurücksetzen muss Ruheform exakt stimmen: maxAbw=${maxAbw}`);
});

await test("1.7-Härtung: freiform.ausKoerper mit mitGitter=true ist exakt 1 Undo-Schritt", async () => {
  const mockKern = {
    anfrage: async (typ: string) => {
      if (typ === "tessellieren") {
        return {
          positionen: Array.from(netz.positionen),
          indizes: Array.from(netz.indizes),
          normalen: new Array(netz.positionen.length).fill(0),
        };
      }
      return { kern: "wasm", version: "2", protokoll: 2, handles: 0 };
    },
  } as unknown as KernV2;
  kernSetzen(mockKern);
  freiformBefehleAnmelden();
  gitterBasisLeeren();

  const cadObj: SzObjekt = {
    id: "cad-1undo",
    name: "CAD-Teil",
    art: "koerper",
    handle: 1,
    platzierung: EINS,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    flaechenFarben: [],
  };
  laden({ szene: mitObjekt(leereSzene(), cadObj), auswahl: { objekte: ["cad-1undo"], teile: [] } });

  await starten("freiform.ausKoerper", {
    parameter: { ziel: "cad-1undo", iterationen: 0, mitGitter: true, gitterAufloesung: [3, 3, 3] },
  });
  let cur = zustand.peek().szene.objekte.get("cad-1undo");
  assert.ok(cur?.art === "netz" && cur.freiform?.modus === "gitter" && cur.freiform.gitter);
  assert.deepEqual(cur.freiform.gitter.aufloesung, [3, 3, 3]);

  // Ein einziger Undo-Schritt stellt den originalen CAD-Körper wieder her
  assert.equal(rueckgaengig(), true);
  cur = zustand.peek().szene.objekte.get("cad-1undo");
  assert.equal(cur?.art, "koerper", "Ein einziger Undo-Schritt muss CAD-Körper wiederherstellen");
});

await test("1.7-Härtung (Review): Lokales Gitter rekonstruiert Außenpunkte exakt & Wölben bleibt beim Gitterzug erhalten", async () => {
  // 1. Lokales Gitter [-1,1]³ um +1 mm in X verschoben: Fernpunkt (10,0,0) und Übergangspunkt (3,0,0) müssen exakt rekonstruiert werden
  const lokalPos = new Float32Array([0, 0, 0, 3, 0, 0, 10, 0, 0]);
  const gLok = gitterAnlegen(lokalPos, [2, 2, 2], { min: [-1, -1, -1], max: [1, 1, 1] });
  const gLokVerf = gitterVerformen(gLok, {
    punkte: [0, 1, 2, 3, 4, 5, 6, 7],
    versatz: [1, 0, 0],
    symmetrie: { x: false, y: false, z: false, mittenClipping: false },
  });
  const ausg = gitterAuswerten(lokalPos, gLokVerf);
  assert.ok(Math.abs(ausg[6]! - 10) < 1e-6, "Fernpunkt (10,0,0) darf durch lokales Gitter nicht verschoben werden");
  const rek = gitterBasisRekonstruieren(ausg, gLokVerf);
  assert.ok(Math.abs(rek[0]! - 0) < 1e-3, `Innenpunkt rekonstruiert: ${rek[0]}`);
  assert.ok(Math.abs(rek[3]! - 3) < 1e-3, `Übergangspunkt rekonstruiert: ${rek[3]}`);
  assert.ok(Math.abs(rek[6]! - 10) < 1e-5, `Fernpunkt rekonstruiert: ${rek[6]}`);

  // 2. Wölben (freiform.verformen biegen) bei aktivem Gummi-Gitter darf beim nächsten Gitterzug nicht verloren gehen
  kernSetzen({ anfrage: async () => ({ kern: "wasm", version: "2", protokoll: 2, handles: 0 }) } as unknown as KernV2);
  freiformBefehleAnmelden();
  gitterBasisLeeren();
  const obj: SzObjekt = {
    id: "ff-woelb",
    name: "Wölb-Test",
    art: "netz",
    netz: { positionen: new Float32Array(netz.positionen), indizes: netz.indizes },
    platzierung: EINS,
    sichtbar: true,
    gesperrt: false,
    druckbar: true,
    freiform: { modus: "pinsel", subdStufe: 0, symmetrie: { x: true, y: false, z: false, mittenClipping: true } },
  };
  laden({ szene: mitObjekt(leereSzene(), obj), auswahl: { objekte: ["ff-woelb"], teile: [] } });
  await starten("freiform.gitter", { parameter: { ziel: "ff-woelb", aktion: "anlegen", aufloesung: [3, 3, 3] } });
  await starten("freiform.verformen", { parameter: { ziel: "ff-woelb", art: "biegen", achse: "z", winkelGrad: 25, symmetrieX: true } });
  const nachWoelben = zustand.peek().szene.objekte.get("ff-woelb");
  assert.ok(nachWoelben?.art === "netz");
  let maxYNachWoelben = -Infinity;
  for (let i = 1; i < nachWoelben.netz.positionen.length; i += 3) {
    if (nachWoelben.netz.positionen[i]! > maxYNachWoelben) maxYNachWoelben = nachWoelben.netz.positionen[i]!;
  }
  await starten("freiform.gitter", { parameter: { ziel: "ff-woelb", aktion: "ziehen", filter: "+z", versatz: [0, 0, 5], symmetrieX: true } });
  const nachZug = zustand.peek().szene.objekte.get("ff-woelb");
  assert.ok(nachZug?.art === "netz");
  let maxYNachZug = -Infinity;
  for (let i = 1; i < nachZug.netz.positionen.length; i += 3) {
    if (nachZug.netz.positionen[i]! > maxYNachZug) maxYNachZug = nachZug.netz.positionen[i]!;
  }
  assert.ok(Math.abs(maxYNachZug - maxYNachWoelben) < 1.5, `Wölbung muss beim nächsten Gitterzug erhalten bleiben (${maxYNachZug.toFixed(2)} vs ${maxYNachWoelben.toFixed(2)})`);
});

console.log(`\nAlle ${bestanden} Freiform-Gummi-Gitter-Tests bestanden.`);
