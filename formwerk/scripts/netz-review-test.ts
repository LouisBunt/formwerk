// Funde aus dem Abschluss-Review zu Druckfertig, Reparieren und Zerleger (offene Fläche) – rein, ohne Kern.
// Je Fall ein kleines Netz von Hand, das den Fehler auslöste; Sollwerte im Fall.
//   node scripts/netz-review-test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { druckfertigRechnen } from "../src/netz/druckfertig.ts";
import { ausfuehren } from "../src/netz/logik.ts";
import { pruefen } from "../src/netz/netz.ts";
import { kantenAuftrennen, reparieren, windungAngleichen } from "../src/netz/reparatur.ts";
import type { NetzDaten } from "../src/netz/typen.ts";

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const OPT = { innenEntfernen: false, dicke: 1, richtung: "innen" as const, aufloesung: 0, mindest: 0.5 };

// Geschlossener Körper aus 8 Dreiecken: Grundfläche A B C, Seite A–B–E–D (nicht eben) über den Punkt M auf A–B,
// dazu das flächenlose Dreieck A M B (M genau auf der Strecke). M hat einen Fächer aus zwei Ebenen: Zusammenziehen
// würde eine Nachbarfläche kippen, das flächenlose Dreieck bleibt stehen. Ein Dreieck ist verdreht (gemischte Windung).
function gemischt(): NetzDaten {
  const P = [[0, 0, 0], [10, 0, 0], [5, 10, 0], [5, 0, 0], [2, 2, 8], [8, 1, 6]]; // A B C M D E
  const [A, B, C, M, D, E] = [0, 1, 2, 3, 4, 5];
  const D3 = [[A, C, B], [A, M, B], [A, M, D], [M, E, D], [M, B, E], [A, D, C], [D, E, C], [E, B, C]];
  const roh: NetzDaten = { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D3.flat()) };
  const ix = new Uint32Array(windungAngleichen(roh).netz.indizes); // erst einheitlich nach außen …
  [ix[3 * 6 + 1], ix[3 * 6 + 2]] = [ix[3 * 6 + 2], ix[3 * 6 + 1]]; // … dann D E C verdrehen
  return { positionen: roh.positionen, indizes: ix };
}

await test("1. Druckfertig: geschlossener Körper mit gemischter Windung und flächenlosem Dreieck bleibt geschlossen (nach innen, nicht als offene Fläche)", () => {
  const m = gemischt();
  const p = pruefen(m);
  assert.deepEqual([p.offeneKanten, p.mehrfachKanten, p.falscheKanten > 0], [0, 0, true], "Eingang: dicht, aber verdreht");
  const d = druckfertigRechnen(m, OPT);
  assert.equal(d.bericht.geschlossen, true, "als geschlossenes Teil gerechnet");
  assert.equal(d.bericht.offeneKanten, 0, "kein Loch gerissen");
  const q = pruefen(d.netz);
  assert.ok(q.geschlossen && q.volumen > 0, "Ergebnis dicht");
  // Nach innen: das Ergebnis liegt im Körper – Volumen höchstens das des Körpers (eine Schale um die Fläche wäre größer)
  const vorlage = Math.abs(pruefen(reparieren(m).netz).volumen);
  assert.ok(q.volumen < vorlage, `Wand nach innen: ${q.volumen.toFixed(1)} < ${vorlage.toFixed(1)}`);
});

// Würfel 10 mit eigenen Punkten, Windung nach außen; `anders`: jede Seite über die andere Diagonale geteilt
function wuerfel(anders: boolean, versatz = 0): { P: number[]; D: number[] } {
  const P = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]].map((e) => e.map((x) => x + versatz));
  const seiten = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]; // je Seite gegen den Uhrzeiger von außen
  const D = seiten.flatMap(([a, b, c, d]) => (anders ? [a, b, d, b, c, d] : [a, b, c, a, c, d]));
  return { P: P.flat(), D };
}
function zusammen(...k: { P: number[]; D: number[] }[]): NetzDaten {
  const P: number[] = [], D: number[] = [];
  for (const x of k) {
    const o = P.length / 3;
    P.push(...x.P);
    D.push(...x.D.map((i) => i + o));
  }
  return { positionen: Float32Array.from(P), indizes: Uint32Array.from(D) };
}

await test("2. Reparieren: zwei deckungsgleiche Würfel, verschieden trianguliert, werden nicht nach innen gewendet", () => {
  const m = zusammen(wuerfel(false), wuerfel(true));
  const w = windungAngleichen(m);
  assert.equal(w.teileGewendet, 0, "windungAngleichen wendet keinen");
  const r = reparieren(m);
  assert.ok(r.bericht.nachher.volumen > 0, `Volumen positiv: ${r.bericht.nachher.volumen}`);
  assert.equal(pruefen(r.netz).volumen > 0, true);
  // Gegenproben: echter Hohlraum (kleiner Würfel innen, nach außen gewunden) wird weiter gewendet; leicht versetzt bleibt beides
  const hohl = windungAngleichen(zusammen(wuerfel(false), { P: wuerfel(false, 0).P.map((x) => 3 + x * 0.4), D: wuerfel(false).D }));
  assert.equal(hohl.teileGewendet, 1, "Hohlraum innen wird gewendet");
  assert.equal(windungAngleichen(zusammen(wuerfel(false), wuerfel(true, 0.5))).teileGewendet, 0);
});

await test("3. Druckfertig skaliert im Worker: Anfrage mit massstab 2 rechnet wie das vorher skalierte Netz; der Befehl verschweißt kein Weltmaß-Netz mehr im Hauptthread", async () => {
  const klein = zusammen(wuerfel(false)), gross = zusammen({ P: wuerfel(false).P.map((x) => 2 * x), D: wuerfel(false).D });
  const opt = { ...OPT, dicke: 2 };
  const modul = () => Promise.reject(new Error("kein Kern nötig"));
  const a = (await ausfuehren("druckfertig", { netz: klein, optionen: opt, massstab: 2 }, modul)).ergebnis;
  const b = druckfertigRechnen(gross, opt);
  assert.equal(a.bericht.volumen, b.bericht.volumen, "gleiches Ergebnis wie vorher skaliert");
  assert.ok(Math.abs(a.bericht.volumen - (20 ** 3 - 16 ** 3)) < 0.03 * (20 ** 3 - 16 ** 3), `Würfel 20, Wand 2 nach innen: ${a.bericht.volumen}`);
  await assert.rejects(ausfuehren("druckfertig", { netz: klein, optionen: opt, massstab: -1 }, modul), /Maßstab/);
  // Im Befehl wird netzImWeltmass nur noch am Stellvertreter-Dreieck gerufen (weltProbe), nie mit dem ganzen Netz
  const quelle = readFileSync(new URL("../src/netz/druckfertig-befehl.ts", import.meta.url), "utf8");
  assert.deepEqual(quelle.match(/netzImWeltmass\(/g)?.length, 1, "nur weltProbe ruft netzImWeltmass");
});

await test("4. Druckfertig: geschlossene Summe gleich orientierter Tetraeder bleibt nach dem Auftrennen geschlossen (nach innen statt als Fläche)", () => {
  // Generator wie netz-kanten-test Fall 14 (seed 11); früher öffnete das Auftrennen hier Kanten (Lauf 160: 12 offene)
  let seed = 11;
  const zufall = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let faelle = 0, druck = 0;
  for (let lauf = 0; lauf < 4000; lauf++) {
    const np = 5 + Math.floor(zufall() * 3);
    const P = Array.from({ length: np }, () => [zufall() * 10, zufall() * 10, zufall() * 10]);
    const D: number[] = [];
    for (let j = 2 + Math.floor(zufall() * 4); j > 0; j--) {
      const s = new Set<number>();
      while (s.size < 4) s.add(Math.floor(zufall() * np));
      let [a, b, c, d] = [...s];
      const u = [0, 1, 2].map((k) => P[b][k] - P[a][k]), v = [0, 1, 2].map((k) => P[c][k] - P[a][k]), w = [0, 1, 2].map((k) => P[d][k] - P[a][k]);
      if (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]) > 0) [b, c] = [c, b];
      for (const tr of [[a, c, b], [a, b, d], [b, c, d], [c, a, d]]) D.push(...tr);
    }
    const m: NetzDaten = { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D) };
    const vorher = pruefen(m);
    if (!vorher.mehrfachKanten) continue;
    faelle++;
    const r = kantenAuftrennen(m)!;
    const nachher = pruefen(r.netz);
    assert.equal(nachher.offeneKanten, vorher.offeneKanten, `Lauf ${lauf}: nichts geöffnet`);
    assert.equal(nachher.mehrfachKanten, 0, `Lauf ${lauf}`);
    assert.equal(nachher.volumen, vorher.volumen, `Lauf ${lauf}: Volumen gleich`);
    if (lauf === 160 || lauf === 233) {
      druck++;
      const d = druckfertigRechnen(m, OPT);
      assert.deepEqual([d.bericht.geschlossen, d.bericht.offeneKanten], [true, 0], `Lauf ${lauf}: geschlossen gerechnet`);
      assert.ok(pruefen(d.netz).geschlossen, `Lauf ${lauf}: Ergebnis dicht`);
    }
  }
  assert.ok(faelle > 3500 && druck === 2, `${faelle} Fälle`);
});

await test("5. Druckfertig: dieselben Summen nach dem Verwerfen gleichsinniger Duplikate – jeder dichte Eingang der ersten 300 Läufe bleibt geschlossen (vorher 10 offen, z. B. Lauf 2 mit 3 offenen Kanten)", () => {
  // Druckfertig verwirft doppelte Dreiecke; danach öffnete das Auftrennen einzelne Summen, und scheiterte auch die
  // Reparatur, wurde das ganze Teil als offene Fläche verdickt. Rechenweite fest 0,5 mm (schneller, gleiche Entscheidung)
  let seed = 11;
  const zufall = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const offen: number[] = [];
  let gerechnet = 0;
  for (let lauf = 0; lauf < 300; lauf++) {
    const np = 5 + Math.floor(zufall() * 3);
    const P = Array.from({ length: np }, () => [zufall() * 10, zufall() * 10, zufall() * 10]);
    const D: number[] = [];
    for (let j = 2 + Math.floor(zufall() * 4); j > 0; j--) {
      const s = new Set<number>();
      while (s.size < 4) s.add(Math.floor(zufall() * np));
      let [a, b, c, d] = [...s];
      const u = [0, 1, 2].map((k) => P[b][k] - P[a][k]), v = [0, 1, 2].map((k) => P[c][k] - P[a][k]), w = [0, 1, 2].map((k) => P[d][k] - P[a][k]);
      if (u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]) > 0) [b, c] = [c, b];
      for (const tr of [[a, c, b], [a, b, d], [b, c, d], [c, a, d]]) D.push(...tr);
    }
    const m: NetzDaten = { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D) };
    if (pruefen(m).offeneKanten) continue;
    gerechnet++;
    const r = druckfertigRechnen(m, { ...OPT, aufloesung: 0.5 });
    if (!r.bericht.geschlossen || r.bericht.offeneKanten) offen.push(lauf);
  }
  assert.ok(gerechnet > 250, `${gerechnet} dichte Eingänge`);
  assert.deepEqual(offen, [], "kein dichter Eingang als offene Fläche gerechnet");
});

console.log(`\n${n} Tests grün`);
