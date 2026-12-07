// Aufgetrennte Kanten bleiben getrennt: „Netz reparieren“ trennt Kanten mit mehr als zwei Flächen auf, indem es
// Punkte verdoppelt (bitgleiche Kopien, netz/reparatur.ts kantenAuftrennen). Jede weitere Verarbeitung (Anlegen,
// Boolean, Netz-Schnitt, Zerleger) bereitet das Netz neu auf – das Schweißen dort darf die Kopien nicht wieder
// zusammenlegen, sonst kommt die Mehrfachkante zurück und die Rechnung lehnt ab. Eine normale Dreieckssuppe (STL)
// wird dagegen weiter verschweißt. Probe: zwei Würfel 100³, die sich nur entlang einer Kante berühren (2 000 000 mm³).
// Gegenprobe (aufbereiten ohne Getrennthalten): rot sind die Fälle, die das Netz neu aufbereiten und prüfen – Anlegen,
// Kopie/Laden eines Ergebnisses, Umwandeln. manifold-3d selbst (Boolean, Netz-Schnitt, Zerleger) lehnt eine
// verschweißte Mehrfachkante mit gleich vielen Dreiecken je Richtung nicht ab, es trennt sie selbst auf (eigener Fall
// unten); die Fälle dort sichern die Wege nur gegen Rückschritte (dicht, Volumen genau), eine Gegenprobe gibt es nicht.
//   node scripts/netz-getrennt-test.ts
import assert from "node:assert/strict";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { laden, zustand } from "../src/app/zustand.ts";
import { verschweissen } from "../src/analyse/netz.ts";
import { manifoldLaden, manifoldMasse, netzBoolean as mfBoolean, netzEbenenSchnitt } from "../src/netz/manifold.ts";
import { aufbereiten, pruefen, volumen } from "../src/netz/netz.ts";
import { netzAnlegen, netzBerichtVon, netzBoolean, netzReparieren, netzSchneiden, type NetzObjekt } from "../src/netz/objekte.ts";
import { reparieren } from "../src/netz/reparatur.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { LEERE_AUSWAHL, leereSzene } from "../src/szene/szene.ts";
import { netzImWeltmass } from "../src/umwandeln/ablauf.ts";
import { skalierung } from "../src/werkzeuge/mathe.ts";
import { zerlegenRechnen } from "../src/zerleger/ausfuehren.ts";
import { zerlegerPlanen, zerlegerVorbereiten } from "../src/zerleger/plan.ts";

// Jeder Fall läuft für sich weiter, damit die Gegenprobe jeden Weg einzeln rot zeigt
let n = 0, rot = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    rot++;
    console.log(`✗ ${name}\n  ${(e as Error).message.split("\n")[0]}`);
    return;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const relativ = (ist: number, soll: number) => Math.abs(ist - soll) / Math.abs(soll);

const ECKEN = (a: Vec3, b: Vec3) => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
const QUADER_DREIECKE = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
const quaderSuppe = (a: Vec3, b: Vec3) => QUADER_DREIECKE.flatMap((t) => t.flatMap((i) => ECKEN(a, b)[i]));
// Zwei Würfel 100³ mit gemeinsamer senkrechter Kante x = y = 100 – als Dreieckssuppe wie aus einer STL
const KANTENPAAR = () => new Float32Array([...quaderSuppe([0, 0, 0], [100, 100, 100]), ...quaderSuppe([100, 100, 0], [200, 200, 100])]);
const V_PAAR = 2 * 100 ** 3;

const dicht = (netz: NetzDaten, was: string) => {
  const p = pruefen(netz);
  assert.ok(p.geschlossen && p.mehrfachKanten === 0 && p.offeneKanten === 0, `${was}: ${JSON.stringify({ offen: p.offeneKanten, mehrfach: p.mehrfachKanten, falsch: p.falscheKanten })}`);
  return p;
};

const M = await manifoldLaden();

// ══ Rein ═════════════════════════════════════════════════════════════════════════════════════════════════

await test("Suppe wird weiter verschweißt: Kantenpaar als STL → 14 Punkte, eine Mehrfachkante (nicht still getrennt)", () => {
  const r = aufbereiten(KANTENPAAR());
  assert.equal(r.netz.positionen.length / 3, 14); // 2 × 8 Ecken, 2 davon gemeinsam
  assert.equal(pruefen(r.netz).mehrfachKanten, 1);
  // Würfel mit je Fläche eigenen Punkten (indiziert, wie eine Körper-Tessellierung): verschweißt zu 8 Punkten
  const s = new Float32Array(quaderSuppe([0, 0, 0], [10, 10, 10]));
  const ix = new Uint32Array(s.length / 3).map((_, i) => i);
  const w = aufbereiten(s, ix);
  assert.equal(w.netz.positionen.length / 3, 8);
  dicht(w.netz, "Würfel indiziert");
});

// Indizierter Quader mit eigenen Punkten (wie ein schon aufbereitetes Netz); gedreht = Windung umgekehrt
const quaderIndiziert = (a: Vec3, b: Vec3, versatz: number, gedreht = false) => ({
  p: ECKEN(a, b).flat(),
  ix: QUADER_DREIECKE.flatMap((t) => (gedreht ? [t[0], t[2], t[1]] : t).map((i) => i + versatz)),
});
const verbinden = (...q: { p: number[]; ix: number[] }[]) => ({ p: new Float32Array(q.flatMap((x) => x.p)), ix: new Uint32Array(q.flatMap((x) => x.ix)) });

await test("Doppelte Schale (eigene Indizes) plus Würfel an einer Kante: Duplikat fällt weg, keine halb getrennten Mehrfachkanten", () => {
  // A und A' gleich, C berührt sie an der Kante x = y = 100. Volles Schweißen legt A' auf A (12 doppelte Dreiecke) und
  // lässt die eine echte Mehrfachkante zu C; getrennt gehalten wird nur C – nie die doppelte Schale halb
  const { p, ix } = verbinden(quaderIndiziert([0, 0, 0], [100, 100, 100], 0), quaderIndiziert([0, 0, 0], [100, 100, 100], 8), quaderIndiziert([100, 100, 0], [200, 200, 100], 16));
  const r = aufbereiten(p, ix);
  const k = pruefen(r.netz);
  assert.equal(r.aufbereitung.doppelt, 12, "A' fällt als Duplikat weg");
  assert.deepEqual([k.mehrfachKanten, k.offeneKanten, k.punkte, k.dreiecke], [0, 0, 16, 24]);
  assert.ok(relativ(k.volumen, V_PAAR) < 1e-9);
});

await test("Gegensinnig doppelter Würfel (zwei Schalen, Volumen 0) wird verschweißt wie bisher, nicht als dicht gemeldet", () => {
  const { p, ix } = verbinden(quaderIndiziert([0, 0, 0], [100, 100, 100], 0), quaderIndiziert([0, 0, 0], [100, 100, 100], 8, true));
  const r = aufbereiten(p, ix);
  const k = pruefen(r.netz);
  assert.deepEqual([r.aufbereitung.gegensinnig, k.punkte], [12, 8]);
  assert.ok(!k.geschlossen && k.mehrfachKanten > 0, JSON.stringify(k));
});

await test("manifold-3d nimmt auch die verschweißte Mehrfachkante an und trennt sie selbst (darum dort keine Ablehnung)", () => {
  const welded = aufbereiten(KANTENPAAR()).netz;
  assert.equal(pruefen(welded).mehrfachKanten, 1);
  const e = mfBoolean(M, "vereinen", [{ netz: welded }, { netz: aufbereiten(new Float32Array(quaderSuppe([20, 20, 20], [60, 60, 120]))).netz }]);
  const k = pruefen(e);
  assert.deepEqual([k.mehrfachKanten, k.offeneKanten], [0, 0]);
});

const repariert = (() => {
  const r = reparieren(aufbereiten(KANTENPAAR()).netz);
  assert.ok(r.bericht.schritte.aufgetrennt >= 1, "Reparatur trennt die Kante auf");
  return r.netz;
})();

await test("Repariertes Netz neu aufbereitet: Kopien bleiben getrennt, dicht, Volumen 2 000 000", () => {
  dicht(repariert, "nach der Reparatur");
  const a = aufbereiten(repariert.positionen, repariert.indizes);
  dicht(a.netz, "neu aufbereitet");
  assert.equal(a.netz.positionen.length, repariert.positionen.length);
  assert.ok(relativ(volumen(a.netz), V_PAAR) < 1e-9);
  assert.ok(relativ(manifoldMasse(M, a.netz).volumen, V_PAAR) < 1e-9);
});

await test("Boolean (manifold-3d) mit dem reparierten Netz: vereinen und abziehen mit einem dritten Würfel, auch über die Kante", () => {
  // C1 trifft nur Würfel A, C2 sitzt mitten auf der gemeinsamen Kante (je 50·50·60 in A und in B)
  const c1 = aufbereiten(new Float32Array(quaderSuppe([20, 20, 20], [60, 60, 120]))).netz;
  const c2 = aufbereiten(new Float32Array(quaderSuppe([50, 50, 20], [150, 150, 80]))).netz;
  const faelle: [string, NetzDaten, "vereinen" | "abziehen", number][] = [
    ["C1 ∪", c1, "vereinen", V_PAAR + 40 * 40 * 20],
    ["C1 −", c1, "abziehen", V_PAAR - 40 * 40 * 80],
    ["C2 ∪", c2, "vereinen", V_PAAR + 100 * 100 * 60 - 2 * 50 * 50 * 60],
    ["C2 −", c2, "abziehen", V_PAAR - 2 * 50 * 50 * 60],
  ];
  for (const [was, c, art, soll] of faelle) {
    const e = mfBoolean(M, art, [{ netz: repariert }, { netz: c }]);
    const p = dicht(aufbereiten(e.positionen, e.indizes).netz, was);
    assert.ok(relativ(p.volumen, soll) < 1e-6, `${was}: ${p.volumen} gegen ${soll}`);
  }
});

await test("Netz-Schnitt (manifold-3d) am reparierten Netz: z = 30 → 600 000 + 1 400 000, beide dicht", () => {
  const s = netzEbenenSchnitt(M, aufbereiten(repariert.positionen, repariert.indizes).netz, { normale: [0, 0, 1], abstand: 30 });
  const o = dicht(aufbereiten(s.oben!.positionen, s.oben!.indizes).netz, "oben");
  const u = dicht(aufbereiten(s.unten!.positionen, s.unten!.indizes).netz, "unten");
  assert.ok(relativ(o.volumen, 0.7 * V_PAAR) < 1e-6 && relativ(u.volumen, 0.3 * V_PAAR) < 1e-6, `${o.volumen} / ${u.volumen}`);
});

await test("Zerleger am reparierten Netz: Schnitt von Hand bei x = 50, ohne Kanäle → 3 dichte Teile 500 000 / 500 000 / 1 000 000", () => {
  const v = zerlegerVorbereiten(repariert, "Kantenpaar");
  const plan = zerlegerPlanen(v, { schnittart: "hand", schnitte: [[50], [], []], kanaele: "keine" });
  const erg = zerlegenRechnen(M, repariert, plan);
  assert.deepEqual(erg.fehler, []);
  // Würfel A zerfällt in zwei Hälften, Würfel B (hängt nur an der Kante) ist ein eigenes Teil
  const vol = erg.teile.map((t) => dicht(aufbereiten(t.netz.positionen, t.netz.indizes).netz, `Teil ${t.nr}`).volumen).sort((a, b) => a - b);
  assert.equal(vol.length, 3, `${vol.length} Teile`);
  [500_000, 500_000, 1_000_000].forEach((soll, i) => assert.ok(relativ(vol[i], soll) < 1e-6, `Teil ${i + 1}: ${vol[i]} gegen ${soll}`));
  assert.ok(relativ(vol[0] + vol[1] + vol[2], V_PAAR) < 1e-6);
});

await test("Umwandeln im Weltmaß (skaliert × 2, neu aufbereitet): repariertes Netz bleibt dicht, Volumen × 8", () => {
  const w = netzImWeltmass({ name: "Kantenpaar", netz: repariert, platzierung: skalierung(2) });
  assert.ok(typeof w !== "string", String(w));
  assert.equal(w.massstab, 2);
  assert.ok(relativ(dicht(w.netz, "Weltmaß").volumen, 8 * V_PAAR) < 1e-9);
});

// Probe 2 (Spielkörper): „Netz reparieren“ trennt die Mehrfachkanten auf, kann aber nicht jedes Loch schließen. Liegen
// Kopien neben einem Restloch (Fächer offen), legte aufbereiten() sie wieder zusammen – 26 Mehrfachkanten kamen zurück.
// Nachbau des reparierten Zustands: zwei Würfel mit eigenen Punkten (= die Kopien an der gemeinsamen Kante x = y = 100),
// je Würfel ein fehlendes Dreieck an der unteren und an der oberen Ecke der Kante (Restlöcher, Kante selbst unberührt).
const RESTLOCH = (() => {
  const a = quaderIndiziert([0, 0, 0], [100, 100, 100], 0), b = quaderIndiziert([100, 100, 0], [200, 200, 100], 8);
  const ohne = (q: { p: number[]; ix: number[] }, weg: number[][], versatz: number) => ({
    p: q.p,
    ix: QUADER_DREIECKE.filter((t) => !weg.some((w) => w.join() === t.join())).flatMap((t) => t.map((i) => i + versatz)),
  });
  // A: Ecke 2 = (100,100,0), Ecke 6 = (100,100,100); B: Ecke 0 = (100,100,0), Ecke 4 = (100,100,100)
  return verbinden(ohne(a, [[0, 3, 2], [4, 6, 7]], 0), ohne(b, [[0, 2, 1], [4, 5, 6]], 8));
})();

await test("Kopien neben Restlöchern: aufbereiten legt keine Mehrfachkante an (je Paar entschieden), Löcher bleiben offen", () => {
  const vorher = pruefen({ positionen: RESTLOCH.p, indizes: RESTLOCH.ix });
  assert.deepEqual([vorher.mehrfachKanten, vorher.offeneKanten], [0, 12]);
  const r = aufbereiten(RESTLOCH.p, RESTLOCH.ix);
  const k = pruefen(r.netz);
  assert.equal(k.mehrfachKanten, 0, `Mehrfachkanten nach aufbereiten: ${k.mehrfachKanten}`);
  assert.equal(k.offeneKanten, 12);
  // Eine Ecke der Kante darf zusammenfallen (dort entsteht keine Kante mit drei Dreiecken), die zweite nicht
  assert.equal(k.punkte, 15);
  // Derselbe Weg mit eigenem Schweißen (Export, Geschlossenheit: analyse/netz.ts über schweissSperre)
  const v = verschweissen(RESTLOCH.p, RESTLOCH.ix);
  assert.equal(pruefen({ positionen: new Float32Array(v.punkte), indizes: new Uint32Array(v.dreiecke) }).mehrfachKanten, 0);
  // Ohne Restlöcher bleibt alles wie bisher: die Kopien bleiben getrennt, das Netz dicht
  const ganz = verbinden(quaderIndiziert([0, 0, 0], [100, 100, 100], 0), quaderIndiziert([100, 100, 0], [200, 200, 100], 8));
  const g = aufbereiten(ganz.p, ganz.ix);
  assert.equal(dicht(g.netz, "ohne Löcher").punkte, 16);
});

// Restlöcher an beliebiger Stelle (Prüfer-Fund): Fällt ein offener Rand auf eine in der Eingabe vollständige Kante,
// entstand beim Schweißen eine Kante mit drei Dreiecken (43 von 1 200 Läufen). Und der Export-Weg (analyse/netz.ts
// verschweissen, 0/1 je Punkt) schweißte an solchen Lagen eine andere Gruppe als aufbereiten() (24 von 1 200 Läufen
// mit anderen Kantenzahlen). Reparierte Netze, 1–5 zufällige Dreiecke entfernt, fester Startwert.
const ZUFALLSLOECHER = (basis: Float32Array, laeufe: number, f: (p: Float32Array, ix: Uint32Array) => void) => {
  const r = reparieren(aufbereiten(basis).netz).netz, t = r.indizes.length / 3;
  let saat = 1;
  const zufall = () => (saat = (saat * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let l = 0; l < laeufe; l++) {
    const weg = new Set<number>(), k = 1 + Math.floor(zufall() * 5);
    for (let i = 0; i < k; i++) weg.add(Math.floor(zufall() * t));
    const ix: number[] = [];
    for (let d = 0; d < t; d++) if (!weg.has(d)) ix.push(r.indizes[3 * d], r.indizes[3 * d + 1], r.indizes[3 * d + 2]);
    f(r.positionen, Uint32Array.from(ix));
  }
};
const DREI_WUERFEL = () => new Float32Array([...quaderSuppe([0, 0, 0], [100, 100, 100]), ...quaderSuppe([100, 100, 0], [200, 200, 100]), ...quaderSuppe([100, 0, 0], [200, 100, 100])]);
const UEBEREINANDER = () => new Float32Array([...quaderSuppe([0, 0, 0], [100, 100, 100]), ...quaderSuppe([100, 100, 100], [200, 200, 200]), ...quaderSuppe([100, 100, 0], [200, 200, 100])]);

await test("Restlöcher an zufälliger Stelle: aufbereiten legt keine Kante mit drei Dreiecken an (offener Rand auf vollständige Kante)", () => {
  const schlecht: string[] = [];
  for (const [name, basis] of [["Kantenpaar", KANTENPAAR], ["übereinander", UEBEREINANDER]] as const)
    ZUFALLSLOECHER(basis(), 400, (p, ix) => {
      const k = pruefen(aufbereiten(p, ix).netz).mehrfachKanten;
      if (k > pruefen({ positionen: p, indizes: ix }).mehrfachKanten) schlecht.push(name);
    });
  assert.equal(schlecht.length, 0, `Läufe mit neuer Mehrfachkante: ${schlecht.length}`);
});

await test("Restlöcher an zufälliger Stelle: Export-Schweißen (verschweissen) und aufbereiten ergeben dieselben Kanten", () => {
  let anders = 0;
  for (const basis of [KANTENPAAR, DREI_WUERFEL, UEBEREINANDER])
    ZUFALLSLOECHER(basis(), 400, (p, ix) => {
      const a = pruefen(aufbereiten(p, ix).netz);
      const v = verschweissen(p, ix);
      const b = pruefen({ positionen: new Float32Array(v.punkte), indizes: new Uint32Array(v.dreiecke) });
      if (a.offeneKanten !== b.offeneKanten || a.mehrfachKanten !== b.mehrfachKanten) anders++;
    });
  assert.equal(anders, 0, `Läufe mit anderen Kantenzahlen: ${anders}`);
});

await test("Zwei Würfel flächig aneinander, entlang der Doppelwand getrennt: aufbereiten legt die gegensinnige Wand (und einen Lappen) nicht wieder zusammen", () => {
  // Wie am Spielkörper aus Probe 2 (34 gegensinnige Dreiecke, 26 Mehrfachkanten nach aufbereiten): B ist A, an x = 100
  // gespiegelt – die Wand x = 100 liegt gegensinnig doppelt (gleiche Diagonale), jeder Würfel hat eigene Punkte. Nur ein
  // Stück jedes Würfels liegt auf dem anderen, also kein doppelter Körper: die Kopien bleiben getrennt.
  const a = quaderIndiziert([0, 0, 0], [100, 100, 100], 0);
  const b = { p: a.p.map((x, i) => (i % 3 === 0 ? 200 - x : x)), ix: QUADER_DREIECKE.flatMap((t) => [t[0], t[2], t[1]].map((i) => i + 8)) };
  const { p, ix } = verbinden(a, b);
  const vorher = dicht({ positionen: p, indizes: ix }, "getrennt");
  assert.ok(relativ(vorher.volumen, V_PAAR) < 1e-9);
  const r = aufbereiten(p, ix);
  const k = dicht(r.netz, "neu aufbereitet");
  assert.equal(k.punkte, 16);
  assert.ok(relativ(k.volumen, V_PAAR) < 1e-9);
  // Lappen ohne Dicke (ein Dreieck in beiden Windungen, eigene Punkte) an einer Würfelkante: liegt nur auf sich selbst,
  // keine doppelte Schale – bleibt getrennt, statt an der Kante eine Mehrfachkante anzulegen
  const lappen = { p: [0, 0, 0, 100, 0, 0, 50, -50, 0], ix: [0, 1, 2, 0, 2, 1].map((i) => i + 8) };
  const l = verbinden(a, lappen);
  const rl = aufbereiten(l.p, l.ix);
  assert.equal(pruefen(rl.netz).mehrfachKanten, 0, "Lappen an der Kante");
  assert.equal(rl.netz.positionen.length / 3, 11);
});

// ══ Szene: reparieren → anlegen, schneiden, Boolean ════════════════════════════════════════════════════════

const leer = () => laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });
const netzVon = (id: string) => (zustand.peek().szene.objekte.get(id) as NetzObjekt).netz;
// Ein Ergebnis wie beim Kopieren oder Projektladen neu anlegen: Bericht ohne Mehrfachkante, Netz dicht
const nachLaden = async (id: string, was: string) => {
  const n = netzVon(id);
  const k = await netzAnlegen(`${was} (neu)`, new Float32Array(n.positionen), new Uint32Array(n.indizes));
  assert.equal(netzBerichtVon(k)!.mehrfachKanten, 0, `${was} neu angelegt`);
  dicht(netzVon(k), `${was} neu angelegt`);
};

await test("Szene: Kantenpaar anlegen (1 Mehrfachkante) → reparieren → dicht; neu angelegt bleibt es dicht", async () => {
  leer();
  const id = await netzAnlegen("Kantenpaar", KANTENPAAR());
  assert.equal(netzBerichtVon(id)!.mehrfachKanten, 1);
  const b = await netzReparieren([id]);
  assert.ok(b.get(id)!.nachher.geschlossen);
  dicht(netzVon(id), "repariert");
  // „anlegen“ (Dienst) mit dem reparierten Netz, z. B. Kopie oder Einfügen
  const n = netzVon(id);
  const kopie = await netzAnlegen("Kopie", new Float32Array(n.positionen), new Uint32Array(n.indizes));
  assert.equal(netzBerichtVon(kopie)!.mehrfachKanten, 0);
  dicht(netzVon(kopie), "Kopie");
});

await test("Szene: repariertes Kantenpaar schneiden und mit einem dritten Netz vereinen/abziehen – dicht, Volumen genau, neu angelegt weiter dicht", async () => {
  leer();
  const id = await netzAnlegen("Kantenpaar", KANTENPAAR());
  await netzReparieren([id]);
  const [o, u] = await netzSchneiden(id, { punkt: [0, 0, 30], normale: [0, 0, 1] });
  const vo = dicht(netzVon(o), "oben").volumen, vu = dicht(netzVon(u), "unten").volumen;
  assert.ok(relativ(vo + vu, V_PAAR) < 1e-6, `${vo} + ${vu}`);
  assert.ok(relativ(vo, 0.7 * V_PAAR) < 1e-6 && relativ(vu, 0.3 * V_PAAR) < 1e-6, `${vo} / ${vu}`);
  // Ergebnis weiterverwenden wie Kopie oder Laden: die Hälften berühren sich weiter an der Kante – neu angelegt bleiben sie
  // dicht (das ist der Teil dieses Wegs, den die Gegenprobe rot zeigt)
  await nachLaden(o, "obere Hälfte");

  leer();
  const a = await netzAnlegen("Kantenpaar", KANTENPAAR());
  await netzReparieren([a]);
  const c = await netzAnlegen("Quader", new Float32Array(quaderSuppe([50, 50, 20], [150, 150, 80])));
  await netzBoolean("abziehen", [a, c]);
  assert.ok(relativ(dicht(netzVon(a), "abgezogen").volumen, V_PAAR - 2 * 50 * 50 * 60) < 1e-6);
  const d = await netzAnlegen("Quader 2", new Float32Array(quaderSuppe([10, 10, 20], [40, 40, 120])));
  await netzBoolean("vereinen", [a, d]);
  assert.ok(relativ(dicht(netzVon(a), "vereint").volumen, V_PAAR - 2 * 50 * 50 * 60 + 30 * 30 * 20) < 1e-6);
  await nachLaden(a, "Boolean-Ergebnis");
});

if (rot) {
  console.log(`\n${rot} Tests rot, ${n} grün`);
  process.exit(1);
}
console.log(`\n${n} Tests grün`);
