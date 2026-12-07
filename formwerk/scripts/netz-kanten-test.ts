// Kanten mit mehr als zwei Flächen („nicht mannigfaltig“): Auftrennen (reparatur.ts kantenAuftrennen), der Schritt in
// „Netz reparieren“ und das automatische Auftrennen in „Druckfertig“. Rein, ohne Kern.
// Sollwerte: Auftrennen verdoppelt nur Punkte – Volumen (vorzeichenbehaftet) und Hülle bleiben bitgleich, danach keine
// Kante mit mehr als zwei Dreiecken. Würfel 10 = 1 000 mm³.
//   node scripts/netz-kanten-test.ts
import assert from "node:assert/strict";
import { druckfertigRechnen } from "../src/netz/druckfertig.ts";
import { druckfertigText } from "../src/netz/druckfertig-befehl.ts";
import { aufbereiten, pruefen, teile } from "../src/netz/netz.ts";
import { reparaturText } from "../src/netz/objekte.ts";
import { kantenAuftrennen, reparieren, umlaufOrdnen, WINKEL_GLEICH } from "../src/netz/reparatur.ts";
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

// ── Netze von Hand (Dreieckssuppen, exakt verschweißt) ─────────────────────────────────────────────────────────
type V3 = [number, number, number];
const ECKEN = (a: V3, b: V3): V3[] => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
const QUADER = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const quader = (a: V3, b: V3): number[] => QUADER.flatMap((t) => t.flatMap((i) => ECKEN(a, b)[i]));
// Platte als Gitter n × m: Ecke o, Seiten u und v (Normale u × v)
function platte(o: V3, u: V3, v: V3, n = 1, m = 1): number[] {
  const P = (i: number, j: number) => [0, 1, 2].map((k) => o[k] + (u[k] * i) / n + (v[k] * j) / m);
  const aus: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) aus.push(...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1), ...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1));
  return aus;
}
const netz = (...suppen: number[][]): NetzDaten => aufbereiten(new Float32Array(suppen.flat())).netz;
const OPT = { innenEntfernen: false, dicke: 2, richtung: "innen" as const, aufloesung: 0, mindest: 0.5 };

// Auftrennen: Zähler vorher/nachher, Volumen und Hülle unverändert, keine Position verschoben (die ersten Punkte bleiben,
// neue sind Kopien vorhandener)
function auftrennen(m: NetzDaten) {
  const vorher = pruefen(m);
  const r = kantenAuftrennen(m);
  assert.ok(r, "es gibt etwas aufzutrennen");
  const nachher = pruefen(r.netz);
  assert.equal(nachher.mehrfachKanten, 0, "keine Kante mit mehr als zwei Dreiecken");
  assert.equal(r.uebrig, 0);
  assert.equal(r.kanten, vorher.mehrfachKanten);
  assert.equal(nachher.dreiecke, vorher.dreiecke, "kein Dreieck dazu oder weg");
  assert.equal(nachher.punkte, vorher.punkte + r.punkte);
  assert.deepEqual(Array.from(r.netz.positionen.subarray(0, m.positionen.length)), Array.from(m.positionen), "keine Position verschoben");
  const alt = new Set<string>();
  for (let i = 0; i < m.positionen.length; i += 3) alt.add(`${m.positionen[i]},${m.positionen[i + 1]},${m.positionen[i + 2]}`);
  for (let i = m.positionen.length; i < r.netz.positionen.length; i += 3) assert.ok(alt.has(`${r.netz.positionen[i]},${r.netz.positionen[i + 1]},${r.netz.positionen[i + 2]}`), "neue Punkte sind Kopien");
  assert.equal(nachher.volumen, vorher.volumen, "Volumen gleich");
  assert.deepEqual([nachher.min, nachher.max], [vorher.min, vorher.max], "Hülle gleich");
  return { vorher, nachher, r };
}
// Druckfertig läuft durch: Ergebnis dicht, Bericht nennt die aufgetrennten Kanten, Meldung auch
function druckfertig(m: NetzDaten, aufgetrennt: number, geschlossen: boolean) {
  const d = druckfertigRechnen(m, OPT);
  const p = pruefen(d.netz);
  assert.ok(p.geschlossen && p.volumen > 0, "Ergebnis dicht");
  assert.equal(d.bericht.aufgetrennt, aufgetrennt);
  assert.equal(d.bericht.geschlossen, geschlossen);
  assert.match(druckfertigText("Teil", d.bericht).text, new RegExp(`${aufgetrennt} Kanten? mit mehr als zwei Flächen vorher aufgetrennt`));
  return d;
}

await test("1. Zwei Würfel mit gemeinsamer Kante: 1 → 0 Mehrfachkanten, zwei dichte Teile, V = 2 000, Druckfertig läuft", () => {
  const m = netz(quader([0, 0, 0], [10, 10, 10]), quader([10, 10, 0], [20, 20, 10]));
  const { vorher, nachher, r } = auftrennen(m);
  assert.deepEqual([vorher.mehrfachKanten, vorher.geschlossen, vorher.teile], [1, false, 1]);
  assert.deepEqual([nachher.offeneKanten, nachher.falscheKanten, nachher.geschlossen, nachher.teile, r.punkte], [0, 0, true, 2, 2]);
  assert.equal(nachher.volumen, 2000);
  const rep = reparieren(m);
  assert.deepEqual([rep.bericht.schritte.aufgetrennt, rep.bericht.nachher.mehrfachKanten, rep.bericht.nachher.geschlossen, rep.bericht.nachher.volumen], [1, 0, true, 2000]);
  assert.match(reparaturText("Würfel", rep.bericht), /1 Kante mit mehr als zwei Flächen aufgetrennt.* – dicht$/);
  const d = druckfertig(m, 1, true);
  assert.equal(d.bericht.teile, 2);
});

await test("2. Fächer: drei Platten an einer Kante → offen, aber jede Kante höchstens zwei Dreiecke; Druckfertig läuft", () => {
  const m = netz(platte([0, 0, 0], [10, 0, 0], [0, 10, 0]), platte([0, 0, 0], [10, 0, 0], [0, -7, 7]), platte([0, 0, 0], [10, 0, 0], [0, -7, -7]));
  const { vorher, nachher } = auftrennen(m);
  assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten], [1, 9]);
  assert.deepEqual([nachher.offeneKanten, nachher.geschlossen], [12, false]);
  druckfertig(m, 1, false);
  // Reparieren füllt die aufgetrennten Platten nicht zu Blechen ohne Volumen: sie bleiben offen und werden genannt
  const rep = reparieren(m);
  assert.deepEqual([rep.bericht.nachher.mehrfachKanten, rep.bericht.nachher.offeneKanten, rep.bericht.nachher.volumen, rep.bericht.nachher.geschlossen], [0, 12, 0, false]);
  assert.deepEqual([rep.bericht.schritte.flaechenOhneDicke, rep.bericht.schritte.loecher], [3, 0]);
  assert.match(reparaturText("Fächer", rep.bericht), /3 Flächen ohne Dicke offen gelassen \(Druckfertig verdickt sie\)/);
});

await test("3. Doppelfläche: zwei Würfel teilen eine Seite (gleich geteilt, gegensinnig) → zwei dichte Würfel, V = 2 000", () => {
  // a) die gemeinsame Seite verschieden geteilt; b) gleich geteilt: Würfel 2 ist Würfel 1 gespiegelt an x = 10 (Windung
  //    gedreht) – die Seite liegt dann als gegensinniges Paar doppelt
  const sp = quader([0, 0, 0], [10, 10, 10]);
  const zwei: number[] = [];
  for (let i = 0; i < sp.length; i += 9) zwei.push(20 - sp[i], sp[i + 1], sp[i + 2], 20 - sp[i + 6], sp[i + 7], sp[i + 8], 20 - sp[i + 3], sp[i + 4], sp[i + 5]);
  const doppel = netz(quader([0, 0, 0], [10, 10, 10]), zwei);
  assert.ok(aufbereiten(doppel.positionen, doppel.indizes).aufbereitung.gegensinnig > 0, "die gemeinsame Seite liegt doppelt, gegensinnig");
  const m = netz(quader([0, 0, 0], [10, 10, 10]), quader([10, 0, 0], [20, 10, 10]));
  for (const x of [m, doppel]) {
    const { vorher, nachher } = auftrennen(x);
    assert.ok(vorher.mehrfachKanten >= 4);
    assert.deepEqual([nachher.offeneKanten, nachher.geschlossen, nachher.teile, nachher.volumen], [0, true, 2, 2000]);
    druckfertig(x, vorher.mehrfachKanten, true);
  }
  // Reparieren entfernt die Doppelseite (Innenflächen) – ein dichter Quader 20 × 10 × 10
  const rep = reparieren(doppel);
  assert.deepEqual([rep.bericht.nachher.mehrfachKanten, rep.bericht.nachher.geschlossen, rep.bericht.nachher.volumen], [0, true, 2000]);
});

await test("4. Klinge ohne Dicke an einem Würfel (außen an einer Kante) → Würfel dicht, Klinge offen; Reparieren lässt die Klinge offen (Fläche ohne Dicke)", () => {
  const m = netz(quader([0, 0, 0], [10, 10, 10]), platte([10, 10, 0], [0, 0, 10], [5, 5, 0]));
  const { vorher, nachher, r } = auftrennen(m);
  assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten], [1, 3]);
  assert.deepEqual([nachher.offeneKanten, nachher.teile, r.punkte], [4, 2, 2]);
  druckfertig(m, 1, false);
  // Früher schloss die Lochfüllung die Klinge zu einem doppelseitigen Blech (Volumen 0) und meldete „dicht“
  const rep = reparieren(m);
  assert.deepEqual([rep.bericht.nachher.mehrfachKanten, rep.bericht.nachher.offeneKanten, rep.bericht.nachher.geschlossen, rep.bericht.nachher.teile], [0, 4, false, 2]);
  assert.deepEqual([rep.bericht.schritte.flaechenOhneDicke, rep.bericht.schritte.loecher], [1, 0]);
  assert.equal(rep.bericht.nachher.volumen, 1000, "nur der Würfel, die Klinge trägt nichts bei");
  assert.match(reparaturText("Würfel", rep.bericht), /bleibt: 4 offene Kanten/);
});

// Druckfertig: der Würfel war geschlossen – er bleibt es (Wand nach innen), statt dass die gelöste Wand das ganze Teil
// zur offenen Fläche macht (Abschluss-Review); die Reparatur nimmt die Wand ohne Dicke heraus
await test("5. Wand ohne Dicke im Würfel (Diagonale): die Außenhaut bleibt dicht, die Wand löst sich; Druckfertig rechnet den Würfel geschlossen", () => {
  const m = netz(quader([0, 0, 0], [10, 10, 10]), platte([0, 0, 0], [10, 10, 0], [0, 0, 10]));
  const { vorher, nachher } = auftrennen(m);
  assert.equal(vorher.mehrfachKanten, 4);
  assert.deepEqual([nachher.offeneKanten, nachher.teile], [4, 2]);
  const d = druckfertig(m, 4, true);
  assert.ok(d.bericht.volumen < 1000, `Wand nach innen: ${d.bericht.volumen}`);
});

await test("6. Vermehren beim Reparieren (Schulterteil 9 → 107): ohne Auftrennen belegt, mit behoben – Volumen gleich", () => {
  // a) Nah verschweißen: zwei Platten liegen 1e-5 mm neben dem Rand einer dritten – das Schweißen setzt alle drei Ränder
  //    auf eine Kante. Ohne Auftrennen: 0 → 4 Kanten mit drei Dreiecken; mit: 0 → 0
  const y = netz(platte([0, 0, 0], [10, 0, 0], [0, 10, 0], 4, 4), platte([0, 1e-5, 0], [10, 0, 0], [0, -7, 7], 4, 4), platte([0, 0, 1e-5], [10, 0, 0], [0, -7, -7], 4, 4));
  const a0 = reparieren(y, { auftrennen: false }), a = reparieren(y);
  assert.deepEqual([a0.bericht.vorher.mehrfachKanten, a0.bericht.schritte.nahGeschweisst > 0, a0.bericht.schritte.aufgetrennt, a0.bericht.nachher.mehrfachKanten], [0, true, 0, 4], "ohne Auftrennen: vermehrt");
  assert.deepEqual([a.bericht.vorher.mehrfachKanten, a.bericht.schritte.nahGeschweisst > 0, a.bericht.schritte.aufgetrennt, a.bericht.nachher.mehrfachKanten], [0, true, 4, 0], "mit Auftrennen: behoben");
  assert.equal(a.bericht.nachher.volumen, a0.bericht.nachher.volumen, "Auftrennen verdoppelt nur Punkte");
  assert.equal(a.bericht.schritte.flaechenOhneDicke, 3, "die drei Platten bleiben offen");
  // b) Löcher: zwei Würfel an einer Kante mit einer Klinge daran – die Randschleife lief über die Mehrfachkante, die
  //    Füllung legte Dreiecke auf eine vorhandene Kante. Ohne Auftrennen: 1 → 2 (Klinge als Blech zugefüllt); mit: 1 → 0
  const m = netz(quader([0, 0, 0], [10, 10, 10]), quader([10, 10, 0], [20, 20, 10]), platte([10, 10, 0], [0, 0, 10], [5, -5, 0], 2, 2));
  const b0 = reparieren(m, { auftrennen: false }), b = reparieren(m);
  assert.deepEqual([b0.bericht.vorher.mehrfachKanten, b0.bericht.nachher.mehrfachKanten, b0.bericht.schritte.loecher], [1, 2, 1], "ohne Auftrennen: vermehrt");
  assert.equal(b0.bericht.nachher.volumen, 2000);
  assert.deepEqual([b.bericht.vorher.mehrfachKanten, b.bericht.nachher.mehrfachKanten, b.bericht.nachher.offeneKanten, b.bericht.schritte.loecher, b.bericht.schritte.flaechenOhneDicke], [1, 0, 8, 0, 1], "mit: behoben, Klinge offen");
  // Mit Auftrennen ändert Reparieren hier nichts außer den Punkten: Volumen exakt das der Würfel. Die Klinge liegt nicht
  // auf einer Ebene durch den Ursprung – ihr Signiervolumen (≠ 0, siehe bloßes Auftrennen) zählt nicht mit
  const { nachher } = auftrennen(m);
  assert.notEqual(nachher.volumen, 2000, "die offene Klinge hätte ein Signiervolumen");
  assert.equal(b.bericht.nachher.volumen, 2000);
  const wuerfel = reparieren(netz(quader([0, 0, 0], [10, 10, 10]), quader([10, 10, 0], [20, 20, 10])));
  assert.equal(wuerfel.bericht.nachher.volumen, 2000);
});

await test("6c. Offene Fläche ohne Dicke: Reparieren wendet sie nicht nach ihrer Lage zum Ursprung und zählt kein Volumen", () => {
  // Dasselbe offene Quadrat 10 × 10 (Normale +Z) bei z = 5 und bei z = −5: Windung bleibt, Volumen 0
  for (const z of [5, -5]) {
    const q = netz(platte([0, 0, z], [10, 0, 0], [0, 10, 0]));
    const rep = reparieren(q);
    assert.deepEqual(Array.from(rep.netz.indizes), Array.from(q.indizes), `z = ${z}: Windung unverändert`);
    assert.deepEqual([rep.bericht.schritte.teileGewendet, rep.bericht.schritte.flaechenOhneDicke, rep.bericht.nachher.volumen], [0, 1, 0], `z = ${z}`);
  }
  // Klinge an einem Würfel weit weg vom Ursprung (x ≥ 30): das Volumen ist das des Würfels
  const m = netz(quader([30, 0, 0], [40, 10, 10]), platte([40, 10, 0], [0, 0, 10], [5, 5, 0]));
  const rep = reparieren(m);
  assert.deepEqual([rep.bericht.nachher.volumen, rep.bericht.schritte.flaechenOhneDicke, rep.bericht.nachher.offeneKanten], [1000, 1, 4]);
});

await test("7. Ohne Mehrfachkanten: nichts aufzutrennen, Reparieren meldet nichts dazu", () => {
  const m = netz(quader([0, 0, 0], [10, 10, 10]));
  assert.equal(kantenAuftrennen(m), null);
  const rep = reparieren(m);
  assert.equal(rep.bericht.schritte.aufgetrennt, 0);
  assert.doesNotMatch(reparaturText("Würfel", rep.bericht), /aufgetrennt/);
  assert.equal(druckfertigRechnen(m, OPT).bericht.aufgetrennt, undefined);
});

await test("8. Doppelfläche, anders trianguliert und um eine Float-Stufe verrauscht (± 1e-6 mm): Winkel gelten bis 1e-6 rad als gleich → zwei dichte Würfel", () => {
  // Würfel 2 bekommt seine linke Seite (x = 10) als Fächer um m = (10 ± ε, 5, 5); Würfel 1 teilt seine rechte Seite über
  // die Diagonale. An den vier Rändern der gemeinsamen Seite liegen die beiden Seitenflächen bis auf ≈ 2e-7 rad gleich.
  const zwei = quader([10, 0, 0], [20, 10, 10]);
  const e = ECKEN([10, 0, 0], [20, 10, 10]);
  const ohneLinks = zwei.slice(0, 9 * 10); // QUADER: Dreiecke 10 und 11 sind die Seite x = 10
  for (const eps of [1e-6, -1e-6]) {
    const m: V3 = [10 + eps, 5, 5];
    assert.notEqual(Math.fround(m[0]), 10, "das Rauschen übersteht Float32");
    const faecher = [[m, e[3], e[0]], [m, e[0], e[4]], [m, e[4], e[7]], [m, e[7], e[3]]].flat(2);
    const x = netz(quader([0, 0, 0], [10, 10, 10]), ohneLinks, faecher);
    const { vorher, nachher, r } = auftrennen(x);
    assert.equal(vorher.mehrfachKanten, 4, `ε = ${eps}`);
    assert.deepEqual([nachher.offeneKanten, nachher.falscheKanten, nachher.geschlossen, nachher.teile, r.gedreht], [0, 0, true, 2, 0], `ε = ${eps}`);
    // Richtig gepaart heißt: jeder Würfel ist ein Teil für sich. Bei ε < 0 liegt der Fächer um 2e-7 rad hinter der
    // Seite von Würfel 1; ohne Toleranz käme er im Umlauf zuerst, die Paare kreuzten sich, und die rechte Seite von
    // Würfel 1 hinge an Würfel 2 (auch dann zwei dichte Teile – deshalb wird die Zugehörigkeit geprüft).
    const tl = teile(r.netz);
    const eins = new Set(Array.from(tl.teil.subarray(0, 12))), zweiT = new Set(Array.from(tl.teil.subarray(12)));
    assert.deepEqual([eins.size, zweiT.size, eins.has([...zweiT][0])], [1, 1, false], `ε = ${eps}: jeder Würfel ein Teil`);
  }
  // Die Ordnung selbst: Gleichstand bis WINKEL_GLEICH (auch über ±π hinweg) → vorwärts zuerst; darüber zählt der Winkel
  const d = 2e-7, ordne = (l: [number, boolean][]) => umlaufOrdnen(l.map(([w, vor], i) => ({ i, w, vor }))).map((x) => x.i);
  assert.ok(d < WINKEL_GLEICH);
  assert.deepEqual(ordne([[-1, true], [0, false], [d, true], [1, false]]), [0, 2, 1, 3], "rückwärts knapp vor vorwärts: gleich, vorwärts zuerst");
  assert.deepEqual(ordne([[-1, true], [0, false], [10 * WINKEL_GLEICH, true], [1, false]]), [0, 1, 2, 3], "über der Toleranz: nach Winkel");
  assert.deepEqual(ordne([[-Math.PI + d, true], [-1, false], [1, true], [Math.PI, false]]), [0, 3, 1, 2], "über ±π gleich: vorwärts (−π + d) vor rückwärts (π), dann weiter im Kreis");
});

// Große Fächer: Paarsuche und Trennung je Punkt laufen linear (vorher quadratisch: 60 000 Dreiecke an einer Kante
// ≈ 3,3 s, jetzt ≈ 0,14 s). Schranke 1,5 s – gut zehnmal Luft, die alte Fassung lag deutlich darüber.
const SCHRANKE_MS = 1500;
await test("9. Großer Fächer: 60 000 einzelne Dreiecke an einer Kante (erst alle vorwärts, dann alle rückwärts – verschachtelt) unter 1,5 s, alle gepaart", () => {
  const N = 60_000, pos: number[] = [0, 0, 0, 0, 0, 10], ix: number[] = [];
  for (let i = 0; i < N; i++) {
    const w = (2 * Math.PI * (i + 0.5)) / N, c = pos.length / 3;
    pos.push(5 * Math.cos(w), 5 * Math.sin(w), 5);
    ix.push(...(i < N / 2 ? [0, 1, c] : [1, 0, c]));
  }
  const m: NetzDaten = { positionen: Float32Array.from(pos), indizes: Uint32Array.from(ix) };
  const t0 = performance.now();
  const r = kantenAuftrennen(m)!;
  const ms = performance.now() - t0;
  assert.ok(ms < SCHRANKE_MS, `${ms.toFixed(0)} ms (Schranke ${SCHRANKE_MS})`);
  const p = pruefen(r.netz);
  assert.deepEqual([r.kanten, r.uebrig, p.mehrfachKanten, p.teile, p.offeneKanten], [1, 0, 0, N / 2, 2 * N]);
});

await test("10. Großer Fächer um Kante und Punkt: 10 000 Keile (Tetraeder) an einer Kante – 20 000 Dreiecke an der Kante, 40 000 an jedem Endpunkt – unter 1,5 s, 10 000 dichte Teile, Volumen gleich", () => {
  const N = 10_000, pos: number[] = [0, 0, 0, 0, 0, 10], ix: number[] = [];
  for (let i = 0; i < N; i++) {
    const w0 = (2 * Math.PI * i) / N, w1 = w0 + Math.PI / N, c = pos.length / 3;
    pos.push(5 * Math.cos(w0), 5 * Math.sin(w0), 3, 5 * Math.cos(w1), 5 * Math.sin(w1), 7);
    ix.push(0, c + 1, c, 1, c, c + 1, 0, c, 1, 0, 1, c + 1);
  }
  const m: NetzDaten = { positionen: Float32Array.from(pos), indizes: Uint32Array.from(ix) };
  const vorher = pruefen(m);
  const t0 = performance.now();
  const r = kantenAuftrennen(m)!;
  const ms = performance.now() - t0;
  assert.ok(ms < SCHRANKE_MS, `${ms.toFixed(0)} ms (Schranke ${SCHRANKE_MS})`);
  const p = pruefen(r.netz);
  assert.ok(vorher.volumen > 0);
  assert.deepEqual([p.mehrfachKanten, p.geschlossen, p.teile, p.volumen], [0, true, N, vorher.volumen]);
});

// Zwei Flächen kreuzen sich an der Kante a = (0,0,0) → b = (0,0,10) wie ein X (Schulterstück 130 aus Probe 2): Fläche 0
// in der Ebene y = 0, Fläche 1 in x = 0, je ein Dreieck vorwärts (Seite +u) und eins rückwärts (−u), um a und b herum
// geschlossen (über unten/oben). Im Umlauf: vorwärts 0°, vorwärts 90°, rückwärts 180°, rückwärts 270° – die Paarung
// nach Winkel verbindet je ein Dreieck beider Flächen, andersherum dieselben Paare. Mit dicht = true schließt jede Fläche
// ihren Rand mit einem Kegel zu einem Körper.
function kreuz(dicht: boolean): NetzDaten {
  const P: V3[] = [[0, 0, 0], [0, 0, 10]], D: number[][] = [];
  const neu = (x: V3) => P.push(x) - 1;
  for (const [u, q] of [[[1, 0, 0], [0, -3, 5]], [[0, 1, 0], [3, 0, 5]]] as [V3, V3][]) {
    const plus = neu([10 * u[0], 10 * u[1], 5]), minus = neu([-10 * u[0], -10 * u[1], 5]);
    const unten = neu([u[0], u[1], -5]), oben = neu([u[0], u[1], 15]);
    D.push([plus, 0, 1], [minus, 1, 0], [0, plus, unten], [0, unten, minus], [plus, 1, oben], [oben, 1, minus]);
    if (dicht) {
      const k = neu(q); // Rand plus → unten → minus → oben → plus, Kegel nach k
      for (const [x, y] of [[plus, unten], [unten, minus], [minus, oben], [oben, plus]]) D.push([y, x, k]);
    }
  }
  return { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D.flat()) };
}

await test("11. Zwei Flächen kreuzen sich an einer Kante (vor, vor, zurück, zurück – Schulterstück 130): Paarung nach Winkel hängt in beiden Richtungen, Paare über die Fläche trennen ohne Öffnen – offen und dicht", () => {
  for (const dicht of [false, true]) {
    const m = kreuz(dicht);
    const { vorher, nachher, r } = auftrennen(m);
    assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten, vorher.falscheKanten], [1, dicht ? 0 : 8, 0], `dicht = ${dicht}`);
    assert.deepEqual([r.kanten, r.uebrig, r.gedreht, r.flaeche, r.punkte], [1, 0, 1, 1, 2], `dicht = ${dicht}: über die Fläche, je eine Kopie von a und b`);
    assert.deepEqual([nachher.offeneKanten, nachher.falscheKanten, nachher.teile, nachher.geschlossen], [vorher.offeneKanten, 0, 2, dicht], `dicht = ${dicht}: nichts geöffnet, zwei Flächen`);
    // Jede Fläche bleibt ein Teil für sich: Dreiecke 0–5 (bzw. 0–9) Fläche 0, der Rest Fläche 1
    const tl = teile(r.netz), je = dicht ? 10 : 6;
    assert.deepEqual([new Set(tl.teil.subarray(0, je)).size, new Set(tl.teil.subarray(je)).size, tl.teil[0] !== tl.teil[je]], [1, 1, true]);
  }
});

// Vier Dreiecke an der Kante a = (0,0,0) → b = (0,0,10), im Umlauf abwechselnd vorwärts/rückwärts. An beiden Endpunkten
// hängen die gleich laufenden schon über die übrige Fläche zusammen (dort springt die Windung): vorwärts 0 und 2 über
// d bzw. f, rückwärts 1 und 3 über e bzw. g. Jede Paarung vorwärts + rückwärts schließt den Fächer um a und um b zum
// Ring. Mit dicht = true schließen vier Deckel die beiden Ränder c0 d c2 f und c1 e c3 g.
function vierAnDerKante(dicht: boolean): NetzDaten {
  const P: V3[] = [[0, 0, 0], [0, 0, 10], [10, 0, 5], [0, 10, 5], [-10, 0, 5], [0, -10, 5], [0, 5, -5], [5, 0, -5], [0, 5, 15], [5, 0, 15]];
  const [a, b, c0, c1, c2, c3, d, e, f, g] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const D = [
    [c0, a, b], [c1, b, a], [c2, a, b], [c3, b, a], // an der Kante: vorwärts, rückwärts, vorwärts, rückwärts
    [c0, a, d], [d, a, c2], [a, c1, e], [a, e, c3], // um a
    [b, c0, f], [b, f, c2], [c1, b, g], [g, b, c3], // um b
    ...(dicht ? [[c0, d, c2], [c0, c2, f], [c1, e, c3], [c1, c3, g]] : []),
  ];
  return { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D.flat()) };
}

await test("12. Windung springt an der Kante (gleich laufende hängen an beiden Enden über die Fläche zusammen): nach Winkel hängt es, über die Fläche bleiben je zwei gleich laufende zusammen – nichts geöffnet, offen und dicht", () => {
  for (const dicht of [false, true]) {
    const m = vierAnDerKante(dicht);
    const { vorher, nachher, r } = auftrennen(m);
    assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten === 0, vorher.falscheKanten > 0], [1, dicht, true], `dicht = ${dicht}`);
    // Partner gleicher Windung gibt es nicht: alle vier bleiben ohne Paar; die Fächer um a und b trennen je die beiden
    // gleich laufenden von den anderen (je eine Kopie von a und b)
    assert.deepEqual([r.kanten, r.uebrig, r.gedreht, r.flaeche, r.punkte], [1, 0, 1, 1, 2], `dicht = ${dicht}`);
    assert.equal(nachher.offeneKanten, vorher.offeneKanten, `dicht = ${dicht}: nichts geöffnet`);
    assert.equal(nachher.falscheKanten, vorher.falscheKanten + 2, `dicht = ${dicht}: die Kante bleibt zweimal verdreht wie die Fläche um sie`);
  }
});

await test("13. Zufall: 3 000 Summen aus 2–5 Tetraedern auf 5–7 Punkten (sich durchdringend, teils verdreht) – keine Kante bleibt hängen, nur Punkte verdoppelt (Dreiecke, Positionen, Volumen, Hülle gleich); nach Winkel allein hingen viele", () => {
  let seed = 7;
  const zufall = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let mitMehr = 0, ueberFlaeche = 0;
  for (let lauf = 0; lauf < 3000; lauf++) {
    const np = 5 + Math.floor(zufall() * 3);
    const P = Array.from({ length: np }, () => [zufall() * 10, zufall() * 10, zufall() * 10]);
    const D: number[] = [];
    for (let j = 2 + Math.floor(zufall() * 4); j > 0; j--) {
      const s = new Set<number>();
      while (s.size < 4) s.add(Math.floor(zufall() * np));
      const [a, b, c, d] = [...s];
      for (const t of [[a, c, b], [a, b, d], [b, c, d], [c, a, d]]) D.push(...(zufall() < 0.8 ? t : [t[0], t[2], t[1]]));
    }
    const m: NetzDaten = { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D) };
    const vorher = pruefen(m);
    if (!vorher.mehrfachKanten) continue;
    mitMehr++;
    try {
      const { r } = auftrennen(m); // dieselben Prüfungen wie in den Fällen oben
      if (r.flaeche) ueberFlaeche++;
    } catch (e) {
      throw new Error(`Lauf ${lauf}: ${(e as Error).message}`);
    }
  }
  assert.ok(mitMehr > 2500, `${mitMehr} Fälle mit Mehrfachkanten`);
  assert.ok(ueberFlaeche > 1000, `${ueberFlaeche} Fälle brauchten Paare über die Fläche`);
});

// Summen geschlossener, gleich orientierter Körper lassen sich immer ohne Öffnen trennen (je Körper ein Paar an jeder
// Kante). Die Paare über die Fläche ließen aber Dreiecke allein, wenn der Weg um einen Endpunkt an einer anderen
// Mehrfachkante endet – kleinstes Beispiel: zwei gleiche Tetraeder übereinander, jede Kante hat vier Dreiecke, alle 24
// Kanten wurden geöffnet. Das Nachziehen (erst dieselbe Gruppe, dann nach Winkel, mit Rücknahme bei Hängen) schließt das.
await test("14. Gleich orientierte geschlossene Körper: zwei gleiche Tetraeder übereinander bleiben zwei dichte Teile; bei 4 000 Zufallssummen wird nur selten eine Kante geöffnet", () => {
  const doppelt: NetzDaten = { positionen: Float32Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10, 3, 3, -5]), indizes: Uint32Array.from([3, 0, 1, 3, 1, 4, 1, 0, 4, 0, 3, 4, 4, 1, 0, 4, 0, 3, 0, 1, 3, 1, 4, 3]) };
  const { vorher, nachher, r } = auftrennen(doppelt);
  assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten], [6, 0]);
  assert.deepEqual([r.flaeche, nachher.offeneKanten, nachher.falscheKanten, nachher.geschlossen, nachher.teile], [6, 0, 0, true, 2], "nichts geöffnet, zwei Tetraeder");

  let seed = 11;
  const zufall = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let mitMehr = 0, ueberFlaeche = 0, geoeffnet = 0;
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
      for (const tr of [[a, c, b], [a, b, d], [b, c, d], [c, a, d]]) D.push(...tr); // jeder Tetraeder nach außen
    }
    const m: NetzDaten = { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D) };
    if (!pruefen(m).mehrfachKanten) continue;
    mitMehr++;
    const { vorher, nachher, r } = auftrennen(m);
    if (r.flaeche) ueberFlaeche++;
    if (nachher.offeneKanten > vorher.offeneKanten) geoeffnet++;
  }
  // Ohne Nachziehen: 1 144 von 3 899 geöffnet; mit: 40; seit dem Wiederschließen allein gebliebener Gegenstücke: keiner
  assert.ok(mitMehr > 3500 && ueberFlaeche > 2500, `${mitMehr} mit Mehrfachkanten, ${ueberFlaeche} über die Fläche`);
  assert.equal(geoeffnet, 0, `${geoeffnet} von ${mitMehr} geöffnet`);
});

console.log(`\n${n} Tests grün`);
