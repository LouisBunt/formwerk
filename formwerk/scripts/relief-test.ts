// Bild-Relief (BR v1, Paket W2-8): Höhenfeld-Netz, Wechselhöhe, 3MF/STL, Befehl über Rahmen und Fernsteuerung.
//   node scripts/relief-test.ts [--kern=wasm|nativ]
// Sollwerte analytisch aus der Definition der Testbilder (nicht aus dem Code): Volumen = Pixelfläche · Σ Höhe, Höhe =
// Basis + Relief · Ton. Netz: jede Kante genau zwei Dreiecke mit Gegenrichtung, Euler 2, kein entartetes Dreieck,
// Normalen außen (Volumen > 0). Seit F13 (druckerfrei): Wechselhöhe wie eingegeben (Vorgabe = Basis), 3MF und STL ohne
// Ereignis, der Wechsel steht als Hinweis „Farbwechsel bei Z … – im Slicer setzen“; Simulation stufenlos; Dreiecks-Budget.
// Der Befehl ruft den Kern nie: ohne --kern läuft er gegen einen Wächter-Kern, der jede Anfrage zählt (mit --kern
// gegen WASM bzw. nativ, ebenfalls gezählt).

import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { projektPfad } from "../src/app/projekt.ts";
import { kernSetzen } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, type Anforderung, anforderung, anforderungsTasten, antworten, type Feld, type LaufErgebnis, meldung, naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { befehl } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren, fehlerBild } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { dateiBasis, mitteVersatz, ordnerVon, reliefDateien } from "../src/relief/ausgabe.ts";
import { reliefAnmelden, reliefHaken } from "../src/relief/befehl.ts";
import { glaetten, testbild, tonwert, umrechnen } from "../src/relief/bild.ts";
import { dreieckeZahl, hoehenfeldNetz } from "../src/relief/netz.ts";
import { gitterWaehlen, planen, wechselHinweis } from "../src/relief/plan.ts";
import { RELIEF_SKRIPT } from "../src/relief/skript.ts";
import { aussehen, deckung, vorschauGeometrie } from "../src/relief/simulation.ts";
import { type Graubild, RELIEF_ID, type ReliefParameter, reliefVorschau, VORGABE } from "../src/relief/stand.ts";

const argv = process.argv.slice(2);
const kernArt = argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "waechter";

// ── Kern: Wächter (zählt, antwortet nie) oder echter Kern (gezählt) ──────────────────────────────────────────
let kernAnfragen: string[] = [];
// Haushalt des Zustands (Mark-and-Sweep nach jedem Befehlsende, app/zustand.ts) zählt nicht – nur, was der Befehl fragt
const befehlsAnfragen = () => kernAnfragen.filter((a) => a !== "aufraeumen");
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "waechter") return { anfrage: (art: string) => Promise.reject(new Error(`Relief darf den Kern nicht rufen (${art})`)) } as unknown as KernV2;
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden();
kernSetzen({
  anfrage(art, daten, o) {
    kernAnfragen.push(art);
    return roh.anfrage(art, daten, o);
  },
} as KernV2);
katalogAnmelden();
reliefAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel);

const P = (o: Partial<ReliefParameter> = {}): ReliefParameter => ({ ...VORGABE, ...o });

// Graubild aus einer Tonfunktion (Zeile 0 = oben)
function bildAus(breite: number, hoehe: number, ton: (i: number, j: number) => number, name = "test.png"): Graubild {
  const grau = new Float32Array(breite * hoehe);
  for (let j = 0; j < hoehe; j++) for (let i = 0; i < breite; i++) grau[j * breite + i] = ton(i, j);
  return { breite, hoehe, grau, name, quelle: { breite, hoehe } };
}

// Unabhängige Netzprüfung: Kanten, Windung, Euler, entartete Dreiecke, Volumen (Divergenzsatz), Hülle
function netzPruefen(pos: ArrayLike<number>, ix: ArrayLike<number>) {
  const nv = pos.length / 3, nt = ix.length / 3;
  const ungerichtet = new Map<number, number>(), gerichtet = new Set<number>();
  let doppeltGerichtet = 0, entartet = 0, volumen = 0;
  for (let t = 0; t < nt; t++) {
    const a = ix[3 * t], b = ix[3 * t + 1], c = ix[3 * t + 2];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const g = u * nv + v;
      if (gerichtet.has(g)) doppeltGerichtet++;
      gerichtet.add(g);
      const k = Math.min(u, v) * nv + Math.max(u, v);
      ungerichtet.set(k, (ungerichtet.get(k) ?? 0) + 1);
    }
    const ax = pos[3 * a], ay = pos[3 * a + 1], az = pos[3 * a + 2];
    const ux = pos[3 * b] - ax, uy = pos[3 * b + 1] - ay, uz = pos[3 * b + 2] - az;
    const vx = pos[3 * c] - ax, vy = pos[3 * c + 1] - ay, vz = pos[3 * c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-12) entartet++;
    volumen += (ax * nx + ay * ny + az * nz) / 6; // a · (u × v) / 6 = a · (b × c)/6 über a verschoben
  }
  let nichtZwei = 0;
  for (const z of ungerichtet.values()) if (z !== 2) nichtZwei++;
  // ohne doppelte Punkte (alle Punkte sind benutzt?)
  const benutzt = new Set<number>();
  for (let i = 0; i < ix.length; i++) benutzt.add(ix[i]);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], pos[3 * i + a])), (max[a] = Math.max(max[a], pos[3 * i + a]));
  return { volumen, nichtZwei, doppeltGerichtet, entartet, euler: benutzt.size - ungerichtet.size + nt, dreiecke: nt, min, max };
}
function geschlossen(name: string, r: ReturnType<typeof netzPruefen>) {
  assert.equal(r.nichtZwei, 0, `${name}: ${r.nichtZwei} Kanten nicht genau zweimal`);
  assert.equal(r.doppeltGerichtet, 0, `${name}: Windung uneinheitlich`);
  assert.equal(r.entartet, 0, `${name}: entartete Dreiecke`);
  assert.equal(r.euler, 2, `${name}: Euler ${r.euler}`);
  assert.ok(r.volumen > 0, `${name}: Normalen zeigen nach innen`);
}

// ══ Bilder ══════════════════════════════════════════════════════════════════════════════════════════════════

await test("Testbilder: Graukeil 10 Stufen, Verlauf 0 … 1, Schachbrett 8 × 8", () => {
  const g = testbild("graukeil");
  assert.deepEqual([g.breite, g.hoehe], [240, 48]);
  assert.deepEqual([0, 23, 24, 239].map((i) => g.grau[i]), [0, 0, Math.fround(1 / 9), 1]);
  const v = testbild("verlauf");
  assert.deepEqual([v.grau[0], v.grau[255], v.grau[64 * 256 - 1]], [0, 1, 1]);
  const s = testbild("schachbrett");
  assert.deepEqual([s.grau[0], s.grau[32], s.grau[32 * 256], s.grau[32 * 256 + 32]], [0, 1, 1, 0]);
});

await test("Umrechnen: gleiche Größe = Kopie; Verkleinern erhält Σ Ton · Fläche exakt; Vergrößern linear", () => {
  const b = bildAus(7, 5, (i, j) => (i * 3 + j * 5) % 7 / 6);
  assert.deepEqual([...umrechnen(b, 7, 5)], [...b.grau].map(Number));
  // Verkleinern 7 × 5 → 3 × 2 (nicht ganzzahlig): Mittelwert bleibt
  const mittel = (a: ArrayLike<number>) => Array.from(a).reduce((x, y) => x + y, 0) / a.length;
  assert.ok(nahe(mittel(umrechnen(b, 3, 2)), mittel(b.grau), 1e-12));
  // Vergrößern eines linearen Verlaufs (Pixelmitten): innen exakt linear
  const v = bildAus(4, 1, (i) => i / 4);
  const g = umrechnen(v, 8, 1); // Ziel j: x = (j+0,5)/2 − 0,5 → Ton x/4
  for (let j = 1; j < 7; j++) assert.ok(nahe(g[j], ((j + 0.5) / 2 - 0.5) / 4, 1e-12), `j=${j}: ${g[j]}`);
  // Glätten erhält eine Konstante und verwischt eine Kante symmetrisch
  const k = glaetten(new Float64Array(30).fill(0.4), 6, 5, 1.2);
  assert.ok(k.every((x) => nahe(x, 0.4, 1e-12)));
  const kante = glaetten(Float64Array.from({ length: 20 }, (_, i) => (i % 20 < 10 ? 0 : 1)), 20, 1, 1);
  assert.ok(nahe(kante[9] + kante[10], 1, 1e-12) && kante[9] > 0.1 && kante[10] < 0.9);
});

await test("Tonwerte: Kontrast um 0,5, Helligkeit, Gamma t^(1/γ), Invertieren, Begrenzung", () => {
  const t = (g: number, o: Partial<ReliefParameter>) => tonwert(g, P(o));
  assert.equal(t(0.3, {}), 0.3);
  assert.ok(nahe(t(0.75, { kontrast: 2 }), 1) && nahe(t(0.25, { kontrast: 2 }), 0) && nahe(t(0.6, { kontrast: 2 }), 0.7));
  assert.ok(nahe(t(0.3, { helligkeit: 0.2 }), 0.5) && t(0.9, { helligkeit: 0.5 }) === 1);
  assert.ok(nahe(t(0.25, { gamma: 2 }), 0.5) && nahe(t(0.25, { gamma: 0.5 }), 0.0625));
  assert.ok(nahe(t(0.25, { invertieren: true }), 0.75) && nahe(t(0.25, { gamma: 2, invertieren: true }), 0.5));
});

// ══ Netz und Volumen (analytisch) ═══════════════════════════════════════════════════════════════════════════

await test("Verlauf 256 × 64 bei 5 px/mm: V = A · (Basis + Relief/2), Netz geschlossen, Hülle, ohne Umrechnen", () => {
  const p = P({ breite: 51.2, pxProMm: 5, basis: 0.6, relief: 2 });
  const plan = planen(testbild("verlauf"), p);
  assert.deepEqual([plan.px, plan.py, plan.randX, plan.randY], [256, 64, 0, 0]);
  assert.ok(nahe(plan.pX, 0.2) && nahe(plan.pY, 0.2));
  const A = 51.2 * 12.8;
  // Spalte i hat Ton i/255 → Σ über die Zeile = 128 → Mittel 1/2 (das Bild speichert Float32: rel. 1e-7)
  const soll = A * (0.6 + 2 / 2);
  assert.ok(nahe(plan.volumen, soll, 1e-7), `plan ${plan.volumen} ≠ ${soll}`);
  const netz = hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY);
  const r = netzPruefen(netz.positionen, netz.indizes);
  geschlossen("Verlauf", r);
  assert.ok(nahe(r.volumen, soll, 1e-7) && nahe(r.volumen, plan.volumen, 1e-12), `Netz ${r.volumen} ≠ ${soll}`);
  assert.equal(r.dreiecke, dreieckeZahl(256, 64));
  assert.deepEqual(r.min.map((x) => +x.toFixed(9)), [0, 0, 0]);
  assert.deepEqual(r.max.map((x) => +x.toFixed(9)), [51.2, 12.8, 2.6]);
  // Bild nicht gespiegelt: links (x klein) dunkel = niedrig, rechts hoch
  const z = (x: number) => {
    let best = 0;
    for (let i = 0; i < netz.positionen.length; i += 3) if (Math.abs(netz.positionen[i] - x) < 1e-9 && netz.positionen[i + 2] > best) best = netz.positionen[i + 2];
    return best;
  };
  assert.ok(nahe(z(0.1), 0.6) && nahe(z(51.1), 2.6));
});

await test("Oben im Bild = hinten (+Y): obere Hälfte weiß, untere schwarz", () => {
  const b = bildAus(10, 10, (_, j) => (j < 5 ? 1 : 0));
  const plan = planen(b, P({ breite: 10, pxProMm: 1, basis: 1, relief: 1 }));
  const netz = hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY);
  for (let i = 0; i < netz.positionen.length; i += 3) {
    const y = netz.positionen[i + 1], z = netz.positionen[i + 2];
    if (z === 0) continue;
    if (y > 5.6) assert.equal(z, 2, `y ${y}`);
    if (y < 4.4) assert.equal(z, 1, `y ${y}`);
  }
});

await test("Schachbrett 3 × 3 (5 weiß) und Zufallsbild: V = p² · Σ h; Rahmen: + Rahmenfläche · Rahmenhöhe", () => {
  // 48 × 48 px, Felder 16 px, oben links weiß: 5 weiße Felder à 256 px
  const b = bildAus(48, 48, (i, j) => ((Math.floor(i / 16) + Math.floor(j / 16)) % 2 === 0 ? 1 : 0));
  const p = P({ breite: 9.6, pxProMm: 5, basis: 0.8, relief: 1.5 });
  const plan = planen(b, p);
  assert.deepEqual([plan.px, plan.py], [48, 48]);
  const soll = 0.2 * 0.2 * (48 * 48 * 0.8 + 1.5 * 5 * 256);
  const r = netzPruefen(...(Object.values(hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY)) as [Float64Array, Uint32Array]));
  geschlossen("Schachbrett", r);
  assert.ok(nahe(r.volumen, soll, 1e-11) && nahe(plan.volumen, soll, 1e-12), `${r.volumen} ≠ ${soll}`);

  // Rahmen 1 mm = 5 px je Seite, Höhe 3 → Rahmenfläche (58² − 48²) · 0,04 mm²
  const mit = planen(b, { ...p, rahmen: true, rahmenBreite: 1, rahmenHoehe: 3 });
  assert.deepEqual([mit.randX, mit.randY, mit.nx, mit.ny], [5, 5, 58, 58]);
  const sollR = soll + (58 * 58 - 48 * 48) * 0.04 * 3;
  const rr = netzPruefen(...(Object.values(hoehenfeldNetz(mit.hoehen, mit.nx, mit.ny, mit.pX, mit.pY)) as [Float64Array, Uint32Array]));
  geschlossen("Rahmen", rr);
  assert.ok(nahe(rr.volumen, sollR, 1e-11), `${rr.volumen} ≠ ${sollR}`);
  assert.ok(nahe(mit.aussenBreite, 11.6) && nahe(rr.max[2], 3));
  // Rahmen ohne Höhe = volle Höhe Basis + Relief
  assert.equal(planen(b, { ...p, rahmen: true, rahmenBreite: 1 }).rahmenHoehe, 2.3);

  // Zufallsbild (fester Keim), ungerade Maße: Netz-Volumen = p² · Σ h der Höhen
  let s = 12345;
  const zufall = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const z = bildAus(37, 23, () => zufall());
  const zp = planen(z, P({ breite: 37 * 0.3, pxProMm: 1 / 0.3, basis: 0.4, relief: 2.2, kontrast: 1.3, gamma: 1.4 }));
  assert.deepEqual([zp.px, zp.py], [37, 23]);
  const zr = netzPruefen(...(Object.values(hoehenfeldNetz(zp.hoehen, zp.nx, zp.ny, zp.pX, zp.pY)) as [Float64Array, Uint32Array]));
  geschlossen("Zufall", zr);
  let summe = 0;
  for (const h of zp.hoehen) summe += h;
  assert.ok(nahe(zr.volumen, summe * zp.pX * zp.pY, 1e-11));
});

await test("Verkleinerter Verlauf (256 → 100 px): Volumen bleibt A · (Basis + Relief/2)", () => {
  const plan = planen(testbild("verlauf"), P({ breite: 20, pxProMm: 5, basis: 0.5, relief: 1 }));
  assert.deepEqual([plan.px, plan.py], [100, 25]);
  const soll = 20 * 5 * (0.5 + 0.5);
  const r = netzPruefen(...(Object.values(hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY)) as [Float64Array, Uint32Array]));
  geschlossen("verkleinert", r);
  assert.ok(nahe(r.volumen, soll, 1e-7), `${r.volumen} ≠ ${soll}`); // Float32-Bild
});

await test("Dreiecks-Budget: Netz ≤ Budget, Zahl = Formel, Auflösung gesenkt und gemeldet", () => {
  const foto = bildAus(400, 300, (i, j) => ((i ^ j) & 15) / 15);
  for (const budget of [10_000, 50_000, 200_000, 1_000_000]) {
    const plan = planen(foto, P({ breite: 120, pxProMm: 10, budget, rahmen: true, rahmenBreite: 2 }));
    assert.ok(plan.dreiecke <= budget, `${plan.dreiecke} > ${budget}`);
    assert.equal(plan.dreiecke, dreieckeZahl(plan.nx, plan.ny));
    assert.ok(plan.gedrosselt && plan.pxProMm < 10);
    // nicht unnötig grob: ein Pixel mehr hätte das Budget gesprengt (bis auf das Seitenverhältnis-Runden)
    const g = gitterWaehlen(foto, { breite: 120, pxProMm: (plan.px + 2) / 120, budget: Infinity, rahmen: true, rahmenBreite: 2 });
    assert.ok(g.dreiecke > budget * 0.97, `zu grob: ${plan.px} px bei Budget ${budget}`);
    const netz = hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY);
    assert.equal(netz.indizes.length / 3, plan.dreiecke);
    assert.ok(nahe(plan.breite, 120, 1e-12), "Breite stimmt genau");
  }
  const klein = planen(foto, P({ breite: 30, pxProMm: 2 }));
  assert.equal(klein.gedrosselt, false);
  assert.deepEqual([klein.px, klein.py], [60, 45]);
});

await test("Streifenbilder (GPT-Fund): Budget auch bei 1 × 2048 px, Höhe exakt bei 2048 × 1 px – kein Verzerren durch ganze Pixel", () => {
  const hoch = bildAus(1, 2048, (_, j) => (j % 2) * 1);
  const ph = planen(hoch, P({ breite: 10, budget: 10_000 }));
  assert.ok(ph.dreiecke <= 10_000, `${ph.dreiecke} Dreiecke`);
  assert.ok(nahe(ph.breite, 10, 1e-12) && nahe(ph.hoehe, 20480, 1e-12), `${ph.breite} × ${ph.hoehe}`);
  const flach = bildAus(2048, 1, (i) => i / 2047);
  const pf = planen(flach, P({ breite: 100, basis: 0.5, relief: 1 }));
  assert.ok(nahe(pf.hoehe, 100 / 2048, 1e-12) && nahe(pf.breite, 100, 1e-12), `Höhe ${pf.hoehe} statt ${100 / 2048}`);
  const r = netzPruefen(...(Object.values(hoehenfeldNetz(pf.hoehen, pf.nx, pf.ny, pf.pX, pf.pY)) as [Float64Array, Uint32Array]));
  geschlossen("Streifen", r);
  assert.ok(nahe(r.max[1] - r.min[1], 100 / 2048, 1e-9), "Netz so tief wie das Bild");
  // Verkleinern 2048 → px erhält den Mittelwert 1/2: V = Breite · Höhe · (Basis + Relief/2)
  assert.ok(nahe(r.volumen, 100 * (100 / 2048) * (0.5 + 0.5), 1e-6), `${r.volumen}`);
  // fast quadratische Pixel bei normalen Bildern: pX und pY weichen nur um die Rundung ab
  const n = planen(testbild("schachbrett"), P({ breite: 33.3, pxProMm: 3 }));
  assert.ok(Math.abs(n.pX / n.pY - 1) < 0.01 && nahe(n.hoehe, 33.3, 1e-12));
});

// ══ Raster und Ereignis ═════════════════════════════════════════════════════════════════════════════════════

await test("Wechselhöhe wie eingegeben (F13): folgt der Basis, eigener Wunsch ungerundet, über dem Relief und beim Lithophan kein Wechsel; Hinweis statt Ereignis", () => {
  const v = testbild("verlauf");
  assert.equal(planen(v, P({ breite: 40 })).wechsel, 0.6, "Basis 0,6");
  assert.equal(planen(v, P({ breite: 40, basis: 0.45 })).wechsel, 0.45, "nicht auf ein Schichtraster gerundet");
  assert.equal(planen(v, P({ breite: 40, wechsel: 1.13 })).wechsel, 1.13);
  assert.equal(planen(v, P({ breite: 40, wechsel: 0 })).wechsel, 0.6, "0 folgt der Basis");
  assert.equal(planen(v, P({ breite: 40, wechsel: 2.7 })).wechsel, null, "über dem Relief (0,6 + 2)");
  assert.equal(planen(v, P({ breite: 40, modus: "lithophan" })).wechsel, null);
  const p = P({ breite: 40, wechsel: 0.83 });
  assert.equal(wechselHinweis(planen(v, p), p), "Farbwechsel bei Z 0,83 mm – im Slicer setzen (dann Weiß)");
  const h = P({ breite: 40, reihenfolge: "hell-unten", basis: 0.6, relief: 0.8 });
  assert.equal(wechselHinweis(planen(v, h), h), "Farbwechsel bei Z 0,6 mm – im Slicer setzen (dann Schwarz)");
  assert.equal(wechselHinweis(planen(v, P({ breite: 40, wechsel: 2.7 })), P({})), null);
});

// 3MF lesen: Dateien, Punkte und Dreiecke
function dreiMfLesen(daten: Uint8Array) {
  const z = unzipSync(daten);
  const modell = strFromU8(z["3D/3dmodel.model"]);
  const punkte = [...modell.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const dreiecke = [...modell.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  return { dateien: Object.keys(z), gcode: Object.entries(z).some(([n, d]) => /custom_gcode/i.test(n) || /custom_gcode|M600|M117/.test(strFromU8(d))), punkte, dreiecke };
}

await test("3MF und STL (F13): kein Ereignis in der Datei (kein Prusa_Slicer_custom_gcode, kein M600), Drucklage mittig um den Ursprung, z ab 0; Hinweis nennt die Wechselhöhe", () => {
  const p = P({ breite: 40, pxProMm: 4 });
  const plan = planen(testbild("verlauf"), p);
  const d = reliefDateien(plan, p, "verlauf-relief");
  const m = dreiMfLesen(d.dreimf);
  assert.equal(m.gcode, false, m.dateien.join(", "));
  assert.equal(d.wechsel, "Farbwechsel bei Z 0,6 mm – im Slicer setzen (dann Weiß)");
  // Netz im 3MF: geschlossen, z ab 0, mittig um den Ursprung, gleiche Dreieckszahl
  const r = netzPruefen(m.punkte, m.dreiecke);
  geschlossen("3MF", r);
  assert.equal(r.dreiecke, plan.dreiecke);
  assert.ok(nahe(r.min[2], 0) && nahe((r.min[0] + r.max[0]) / 2, 0, 1e-6) && nahe((r.min[1] + r.max[1]) / 2, 0, 1e-6), `${r.min} … ${r.max}`);
  assert.ok(nahe(r.volumen, plan.volumen, 1e-5), `${r.volumen} ≠ ${plan.volumen}`); // z im 3MF auf 5 Stellen
  // STL: gleiche Dreiecke
  assert.equal(new DataView(d.stl.buffer, d.stl.byteOffset).getUint32(80, true), plan.dreiecke);
  assert.equal(d.stl.byteLength, 84 + 50 * plan.dreiecke);
});

await test("Lithophan: kein Wechsel, keine G-Code-Daten; hell unten: dunkel = dick, Hinweis „dann Schwarz“; große Breite ohne Bett-Warnung", () => {
  const p = P({ modus: "lithophan", breite: 30, pxProMm: 3, basis: 0.8, relief: 2.4 });
  const plan = planen(testbild("schachbrett"), p);
  const d = reliefDateien(plan, p, "s");
  assert.equal(d.wechsel, null);
  assert.equal(dreiMfLesen(d.dreimf).gcode, false);
  // dunkel = dick: schwarzes Feld oben links
  assert.ok(nahe(plan.hoehen[0], 3.2) && nahe(plan.hoehen[Math.round(plan.px * 0.2)], 0.8));
  const h = P({ reihenfolge: "hell-unten", basis: 0.6, relief: 0.8, breite: 51.2 });
  const ph = planen(testbild("verlauf"), h);
  assert.match(reliefDateien(ph, h, "h").wechsel ?? "", /dann Schwarz/);
  assert.ok(nahe(ph.hoehen[0], 1.4) && nahe(ph.hoehen[ph.px - 1], 0.6), "hell unten: dunkel = dick");
  const gross = P({ breite: 300, pxProMm: 1 });
  assert.equal(reliefDateien(planen(testbild("verlauf"), gross), gross, "g").wechsel, "Farbwechsel bei Z 0,6 mm – im Slicer setzen (dann Weiß)", "300 mm: keine Bettgrenze mehr");
});

await test("Simulation (stufenlos, F13): unter der Wechselhöhe dunkel, ab TD über ihr hell, Lithophan dunkler mit Dicke; Vorschau-Wände in Bändern", () => {
  const plan = planen(testbild("verlauf"), P({ breite: 30, pxProMm: 2 }));
  const sp = P({});
  const [d0] = aussehen(0.6, plan, sp), [d1] = aussehen(0.6 + 2, plan, sp), [dm] = aussehen(1.6, plan, sp);
  assert.ok(d0 < 0.02 && d1 > 0.8 && dm > d0 && dm < d1, `${d0} ${dm} ${d1}`);
  assert.equal(deckung(0.6, 0.6, sp), 0, "an der Wechselhöhe noch kein Weiß");
  assert.ok(nahe(deckung(0.69, 0.6, sp), 0.045, 1e-12), "stufenlos: 0,09 mm Weiß bei TD 2 (früher auf Schichten gerundet: 0)");
  assert.ok(nahe(deckung(1.6, 0.6, sp), 0.5, 1e-12), "1 mm Weiß bei TD 2 = halb");
  const lp = P({ modus: "lithophan" });
  const lplan = planen(testbild("verlauf"), { ...lp, breite: 30 });
  assert.ok(aussehen(1, lplan, lp)[0] > aussehen(3, lplan, lp)[0]);
  const g = vorschauGeometrie(plan, sp, { schattieren: true });
  assert.equal(g.positionen.length, g.farben.length);
  assert.ok(g.indizes.every((i) => i < g.positionen.length / 3));
  // Wandpunkte (nach Gitter und Zellmitten): unter der Wechselhöhe dunkel, darüber hell
  const erste = (plan.nx + 2) * (plan.ny + 2) + (plan.nx + 1) * (plan.ny + 1);
  let unten = 0, oben = 0;
  for (let i = erste; i < g.positionen.length / 3; i++) {
    const z = g.positionen[3 * i + 2];
    if (z < 0.6 - 1e-6) assert.ok(g.farben[3 * i] < 0.05, `Wand unter der Wechselhöhe hell (z ${z})`), unten++;
    if (z > 0.6 + 1e-6) assert.ok(g.farben[3 * i] > 0.5, `Wand über der Wechselhöhe dunkel (z ${z})`), oben++;
  }
  assert.ok(unten > 0 && oben > 0);
});

// ══ Befehl über den Rahmen (wie Louis) ═══════════════════════════════════════════════════════════════════════

const gespeichert: { vorschlag: string; pfad: string | null; daten: Uint8Array }[] = [];
let speichernAntwort: (v: string, p: string | null) => string | null = (v, p) => p ?? `/dialog/${v}`;
reliefHaken.speichern = async (vorschlag, daten, pfad) => {
  gespeichert.push({ vorschlag, pfad, daten });
  return speichernAntwort(vorschlag, pfad);
};
let gelesen: string[] = [];
reliefHaken.lesen = async (pfad) => {
  gelesen.push(pfad);
  if (pfad.includes("fehlt")) throw new Error("Error invoking remote method 'datei-lesen': FernFehler: Datei /bilder/fehlt.png existiert nicht");
  return { name: pfad.replace(/^.*\//, ""), pfad, daten: new Uint8Array([1, 2, 3]) };
};
reliefHaken.dekodieren = async (d) => ({ ...bildAus(128, 32, (i) => i / 127), name: d.name, ...(d.pfad && { pfad: d.pfad }) });
let dialogAntwort: { name: string; pfad: string; daten: Uint8Array } | null = null;
reliefHaken.waehlen = async () => dialogAntwort;

const frage = async (seit: Anforderung | null) => {
  const f = await naechsteAnforderung(seit, 5000);
  assert.ok(f, "Frage erwartet");
  return f;
};
const feld = (f: Anforderung, id: string) => f.felder.find((x) => (x.id ?? x.name) === id) as Feld;
const info = (f: Anforderung, name: string) => (Array.isArray(f.info) ? f.info.find((z) => z.name === name)?.wert : undefined) ?? "";

await test("Befehl (Nutzer): Dialog öffnet sofort, Regler, Wechselhöhe wie eingegeben, Enter schreibt 3MF + STL neben das Projekt", async () => {
  kernAnfragen = [];
  gespeichert.length = 0;
  projektPfad.value = "/projekte/kasten/kasten.3mf";
  dialogAntwort = { name: "foto.png", pfad: "/bilder/foto.png", daten: new Uint8Array([1]) };
  const lauf = starten(RELIEF_ID);
  let f = await frage(null);
  assert.equal(feld(f, "bild").text, "/bilder/foto.png");
  assert.ok(f.felder.every((x) => x.ort === "seite"), "alle Felder im Panel");
  assert.deepEqual([...anforderungsTasten(f).keys()].sort(), ["Umschalt+m", "b", "m"], "Tasten: B wählt das Bild, M schaltet den Modus");
  assert.equal(feld(f, "wechsel").wert, 0.6, "folgt der Basis 0,6 (ungerundet)");
  assert.ok(reliefVorschau.peek()?.bild.breite === 128, "Vorschau-Stand gesetzt");
  assert.equal(info(f, "Wechsel"), "Farbwechsel bei Z 0,6 mm – im Slicer setzen (dann Weiß)");
  // Regler wie die Oberfläche (antworten prüft min/max)
  assert.equal(antworten({ art: "feld", feld: "breite", wert: 2000 }), false, "über max abgewiesen");
  f = await frage(null);
  assert.ok(antworten({ art: "feld", feld: "breite", wert: 64 }));
  f = await frage(f);
  assert.equal(feld(f, "hoehe").wert, 16);
  assert.ok(antworten({ art: "feld", feld: "wechsel", wert: 0.83 }));
  f = await frage(f);
  assert.equal(feld(f, "wechsel").wert, 0.83, "wie eingegeben");
  assert.match(info(f, "Wechsel"), /^Farbwechsel bei Z 0,83 mm/);
  assert.ok(antworten({ art: "feld", feld: "kontrast", wert: 1.5 }));
  f = await frage(f);
  assert.equal(f.gruppen?.some((g) => g.id === "wechselart"), false, "M600/Pause-Wahl entfällt");
  assert.equal(info(f, "Preset"), "", "keine Preset-Zeile");
  assert.match(info(f, "Volumen"), /cm³$/);
  assert.ok(antworten({ art: "fertig" }));
  const r: LaufErgebnis = await lauf;
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.schritte, [], "noch kein Szene-Objekt");
  assert.deepEqual(gespeichert.map((x) => x.pfad), ["/projekte/kasten/foto-relief.3mf", "/projekte/kasten/foto-relief.stl"]);
  assert.equal(dreiMfLesen(gespeichert[0].daten).gcode, false, "kein Ereignis in der Datei");
  assert.match(meldung.peek()?.text ?? "", /^Relief gespeichert: \/projekte\/kasten\/foto-relief\.3mf \+ STL · Farbwechsel bei Z 0,83 mm – im Slicer setzen/);
  assert.equal(reliefVorschau.peek(), null, "Vorschau weg");
  assert.deepEqual(befehlsAnfragen(), [], "keine Kern-Anfrage");
  // gemerkt: der nächste Lauf startet mit Breite 64 und Kontrast 1,5
  dialogAntwort = null;
  const l2 = starten(RELIEF_ID);
  f = await frage(null);
  assert.equal(feld(f, "bild").text, "", "Dialog abgebrochen: noch kein Bild");
  assert.deepEqual([feld(f, "breite").wert, feld(f, "kontrast").wert], [64, 1.5]);
  assert.ok(antworten({ art: "fertig" }));
  f = await frage(f);
  assert.match(f.abgelehnt?.grund ?? "", /Erst ein Bild/);
  abbrechen();
  assert.equal((await l2).status, "abgebrochen");
});

await test("Befehl: Pfad im Feld, Lesefehler als Ablehnung, Testbild, Modus-Wechsel merkt Werte je Variante, Speichern abgebrochen", async () => {
  gespeichert.length = 0;
  gelesen = [];
  projektPfad.value = null;
  dialogAntwort = null;
  const lauf = starten(RELIEF_ID);
  let f = await frage(null);
  assert.ok(antworten({ art: "feld", feld: "bild", wert: "/bilder/fehlt.png" }));
  f = await frage(f);
  assert.equal(f.abgelehnt?.grund, "Datei /bilder/fehlt.png existiert nicht");
  assert.equal(antworten({ art: "feld", feld: "bild", wert: "/bilder/x.gif" }), false, "Endung vom Rahmen abgewiesen");
  assert.ok(antworten({ art: "feld", feld: "bild", wert: "/bilder/katze.jpg" }));
  f = await frage(f);
  assert.deepEqual(gelesen, ["/bilder/fehlt.png", "/bilder/katze.jpg"]);
  assert.equal(feld(f, "bild").text, "/bilder/katze.jpg");
  assert.ok(antworten({ art: "wahl", gruppe: "quelle", wert: "graukeil" }));
  f = await frage(f);
  assert.equal(info(f, "Bild").startsWith("Testbild Graukeil"), true);
  assert.ok(antworten({ art: "feld", feld: "basis", wert: 0.45 }));
  f = await frage(f);
  assert.ok(antworten({ art: "wahl", gruppe: "modus", wert: "lithophan" }));
  f = await frage(f);
  assert.deepEqual([feld(f, "basis").name, feld(f, "basis").wert, feld(f, "relief").wert, feld(f, "rahmen").an], ["Mindestdicke", 0.8, 2.4, true]);
  assert.equal(feld(f, "wechsel"), undefined, "Lithophan ohne Wechsel");
  assert.equal(f.gruppen?.some((g) => g.id === "reihenfolge"), false);
  assert.ok(antworten({ art: "wahl", gruppe: "modus", wert: "sw" }));
  f = await frage(f);
  assert.equal(feld(f, "basis").wert, 0.45, "Schwarz-Weiß-Werte zurück");
  // Speichern abgebrochen (Dialog, Projekt ungespeichert): der Befehl bleibt offen
  speichernAntwort = () => null;
  assert.ok(antworten({ art: "fertig" }));
  f = await frage(f);
  assert.match(f.abgelehnt?.grund ?? "", /Speichern abgebrochen/);
  assert.deepEqual(gespeichert.map((x) => [x.vorschlag, x.pfad]), [["Testbild Graukeil-relief.3mf", null]]);
  speichernAntwort = (v, p) => p ?? `/dialog/${v}`;
  assert.ok(antworten({ art: "fertig" }));
  assert.equal((await lauf).status, "fertig");
  assert.deepEqual(gespeichert.slice(1).map((x) => x.pfad), [null, "/dialog/Testbild Graukeil-relief.stl"], "STL neben das gewählte 3MF");
  assert.deepEqual(befehlsAnfragen(), []);
});

// ══ Fernsteuerung: Skript-Hilfe als Test, Pfad neben dem Bild, Dialog-Option abgewiesen ════════════════════════

const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "relief-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async (p: Record<string, unknown>) => (await ausfuehren("befehl.ausfuehren", p, kontext)) as BefehlErgebnis;

await test("Skript-Hilfe: ≥ 2 Beispiele laufen per befehl.ausfuehren (ohne Projekt: nur gerechnet), befehle.liste kennt sie", async () => {
  assert.ok(RELIEF_SKRIPT.beispiele.length >= 2);
  assert.equal(befehl(RELIEF_ID)?.skript, RELIEF_SKRIPT);
  projektPfad.value = null;
  for (const [nr, b] of RELIEF_SKRIPT.beispiele.entries()) {
    gespeichert.length = 0;
    const r = await rufen({ id: RELIEF_ID, antworten: b.antworten });
    assert.equal(r.status, "fertig", `#${nr + 1}`);
    assert.deepEqual(r.warnungen, [], `#${nr + 1}: ${r.warnungen.join("; ")}`);
    assert.equal(r.verbraucht, b.antworten.length);
    assert.equal(r.neu.length, b.erwartet?.neu ?? 0);
    assert.ok(r.meldung?.text.includes(b.erwartet!.meldung!), `#${nr + 1}: „${r.meldung?.text}“`);
    assert.match(r.meldung!.text, /nicht gespeichert – Projekt ungespeichert und kein Bildpfad/);
    assert.equal(gespeichert.length, 0, "Testbild ohne Projekt: nichts geschrieben");
  }
  assert.equal(anforderung.peek(), null);
});

await test("Fern: bild=Pfad ohne Projekt → neben das Bild; Option „Bild wählen“ → antwort_passt_nicht mit Hinweis", async () => {
  gespeichert.length = 0;
  const r = await rufen({ id: RELIEF_ID, antworten: ["bild=/bilder/urlaub/strand.webp", "modus=sw", "breite=50", "fertig"] });
  assert.equal(r.status, "fertig");
  assert.deepEqual(gespeichert.map((x) => x.pfad), ["/bilder/urlaub/strand-relief.3mf", "/bilder/urlaub/strand-relief.stl"]);
  assert.match(r.meldung?.text ?? "", /Relief gespeichert: \/bilder\/urlaub\/strand-relief\.3mf \+ STL · Farbwechsel bei Z 0,6 mm – im Slicer setzen/);
  try {
    await rufen({ id: RELIEF_ID, antworten: ["bild", "fertig"] });
    assert.fail("antwort_passt_nicht erwartet");
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, "antwort_passt_nicht", f.text);
    assert.match(f.text, /bild=/);
  }
  assert.deepEqual(befehlsAnfragen(), [], "auch per Fern keine Kern-Anfrage");
});

await test("Dateinamen: Basis ohne Endung, unbedenkliche Zeichen, Ordner mit Trenner", () => {
  assert.equal(dateiBasis("/x/Urlaub 2024.JPG", "sw"), "Urlaub 2024-relief");
  assert.equal(dateiBasis("a<b>:c.png", "lithophan"), "a_b__c-lithophan");
  assert.equal(ordnerVon("/a/b/c.3mf"), "/a/b/");
  assert.equal(ordnerVon("C:\\x\\y.3mf"), "C:\\x\\");
  assert.equal(ordnerVon("ohne"), "");
  assert.deepEqual(mitteVersatz({ aussenBreite: 50, aussenHoehe: 10 }), [-25, -5]);
});

console.log(`\nBild-Relief: ${n} Prüfungen grün (Kern: ${kernArt})`);
process.exit(0);
