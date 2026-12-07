// „Rüstung druckfertig“ (Befehl „netz.druckfertig“, src/netz/druckfertig.ts + druckfertig-befehl.ts). Sollwerte analytisch:
//   offene Platte a × b, Wandstärke d (Radius r = d/2): V = 2r·ab + (π r²/2)·2(a+b) + 4/3·π r³ (Platte, Randwulst, Ecken)
//     30 × 30, d = 2 → 1 800 + 60π + 4π/3 = 1 992,7
//   Würfel 20, d = 2 nach innen: 20³ − 16³ = 3 904; nach außen: 6·20²·2 + 12·(π·2²/4)·20 + 8·(4/3·π·2³/8) = 5 587,5
//   Würfel 40 mit eingeschlossenem Würfel 10, d = 2 nach innen, Innenteile entfernen: 40³ − 36³ = 17 344
//   Mindestwand: Platte d = 2 → dünnste Wand ≈ 2 (±10 %), Mindestwand 3 → alle Stellen darunter, 1 → keine
//   Abnahme jedes Falls: wasserdicht (jede Kante zwei Dreiecke, gegensinnig), positives Volumen, ein Verlaufsschritt,
//   Rückgängig bringt das alte Netz zurück.
//   node scripts/netz-druckfertig-test.ts
import assert from "node:assert/strict";
import { kernSetzen, rueckgaengig, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung } from "../src/befehle/rahmen.ts";
import { suchen as befehleSuchen } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import { aufloesungWaehlen, druckfertigRechnen, groessteKante, vorlageMessen } from "../src/netz/druckfertig.ts";
import { mindestwand } from "../src/netz/verdicken.ts";
import { druckfertigText } from "../src/netz/druckfertig-befehl.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { aufbereiten, pruefen } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import { hautSetzen, hautVon } from "../src/netz/haut.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import type { SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden() {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
netzBefehleAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();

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
const nahe = (ist: number, soll: number, rel: number, was = "") => assert.ok(Math.abs(ist - soll) <= rel * Math.abs(soll), `${was}: ist ${ist}, soll ${soll} (± ${rel * 100} %)`);
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "netz-druckfertig-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as SzObjekt;
const netzVon = (id: string) => (objekt(id) as Extract<SzObjekt, { art: "netz" }>).netz;

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
// Würfel (Kante a, Ecke bei o), Windung nach außen
function wuerfel(a: number, o: [number, number, number] = [0, 0, 0]): number[] {
  const P = (x: number, y: number, z: number) => [o[0] + x * a, o[1] + y * a, o[2] + z * a];
  const q = (p: number[], r: number[], s: number[], t: number[]) => [...p, ...r, ...s, ...p, ...s, ...t];
  return [
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), // unten, Normale −Z
    ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)), // oben
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), // vorne −Y
    ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)), // hinten +Y
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), // links −X
    ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)), // rechts +X
  ];
}
const netz = (suppe: number[]): NetzDaten => aufbereiten(new Float32Array(suppe)).netz;
// Quadratische Platte a × a in z = 0, Normale +Z (offenes Netz)
const platte = (a: number) => netz([0, 0, 0, a, 0, 0, a, a, 0, 0, 0, 0, a, a, 0, 0, a, 0]);
function volumen(m: NetzDaten): number {
  const q = m.positionen, ix = m.indizes;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => [q[3 * ix[t + j]], q[3 * ix[t + j] + 1], q[3 * ix[t + j] + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
function dicht(m: NetzDaten) {
  const kanten = new Map<string, number>(), zahl = new Map<string, number>();
  for (let i = 0; i < m.indizes.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = m.indizes[i + j], b = m.indizes[i + (j + 1) % 3], s = `${Math.min(a, b)},${Math.max(a, b)}`;
      kanten.set(s, (kanten.get(s) ?? 0) + (a < b ? 1 : -1));
      zahl.set(s, (zahl.get(s) ?? 0) + 1);
    }
  assert.ok([...zahl.values()].every((x) => x === 2), "jede Kante gehört zu genau zwei Dreiecken");
  assert.ok([...kanten.values()].every((x) => x === 0), "gegensinnig durchlaufen");
  assert.ok(volumen(m) > 0, "Windung nach außen");
}
const huelle = (m: NetzDaten) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positionen.length; i += 3) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], m.positionen[i + a]); max[a] = Math.max(max[a], m.positionen[i + a]); }
  return { min, max };
};
const OPT = { innenEntfernen: false, dicke: 2, richtung: "innen" as const, aufloesung: 0, mindest: 0.9 };

// ── 1. Rechnung ──────────────────────────────────────────────────────────────────────────────────────────────
await test("1. Offene Platte 30 × 30, Wand 2 → wasserdicht, V = 1 992,7 (± 3 %), Bericht „offen“", () => {
  const r = druckfertigRechnen(platte(30), { ...OPT, aufloesung: 0.5 });
  dicht(r.netz);
  nahe(volumen(r.netz), 1800 + 60 * Math.PI + (4 * Math.PI) / 3, 0.03, "Volumen");
  assert.equal(r.bericht.geschlossen, false);
  assert.equal(r.bericht.offeneKanten, 4);
  assert.equal(r.bericht.teile, 1);
  assert.equal(r.bericht.aufloesung, 0.5);
  const h = huelle(r.netz);
  for (let a = 0; a < 3; a++) {
    nahe(h.max[a] - h.min[a], [32, 32, 2][a], 0.03, `Ausdehnung ${"XYZ"[a]}`);
  }
});

await test("2. Würfel 20: nach innen V = 3 904, nach außen V = 5 587,5 (± 3 %); Außenmaß bleibt 20 bzw. wächst auf 24 (Außenmaß −2 … 22)", () => {
  const w = netz(wuerfel(20));
  const innen = druckfertigRechnen(w, { ...OPT, richtung: "innen", aufloesung: 0.5 });
  dicht(innen.netz);
  nahe(volumen(innen.netz), 20 ** 3 - 16 ** 3, 0.03, "innen");
  assert.equal(innen.bericht.geschlossen, true);
  const hi = huelle(innen.netz);
  assert.ok(hi.min.every((v) => Math.abs(v) < 0.1) && hi.max.every((v) => Math.abs(v - 20) < 0.1), JSON.stringify(hi));
  const aussen = druckfertigRechnen(w, { ...OPT, richtung: "aussen", aufloesung: 0.5 });
  dicht(aussen.netz);
  nahe(volumen(aussen.netz), 6 * 400 * 2 + 12 * Math.PI * 20 + (4 / 3) * Math.PI * 8, 0.03, "außen");
  const ha = huelle(aussen.netz);
  assert.ok(ha.min.every((v) => Math.abs(v + 2) < 0.1) && ha.max.every((v) => Math.abs(v - 22) < 0.1), JSON.stringify(ha));
});

await test("3. Innengeometrie: eingeschlossener Würfel fliegt raus (V = 17 344), ohne den Schalter bleibt er und wird gezählt 0", () => {
  const suppe = netz([...wuerfel(40), ...wuerfel(10, [15, 15, 15])]);
  const mit = druckfertigRechnen(suppe, { ...OPT, innenEntfernen: true, aufloesung: 1 });
  dicht(mit.netz);
  nahe(volumen(mit.netz), 40 ** 3 - 36 ** 3, 0.03, "ohne Innenteil");
  assert.equal(mit.bericht.innenteile, 1);
  assert.equal(mit.bericht.teile, 2);
  const ohne = druckfertigRechnen(suppe, { ...OPT, innenEntfernen: false, aufloesung: 1 });
  assert.equal(ohne.bericht.innenteile, 0);
  assert.ok(volumen(ohne.netz) > volumen(mit.netz) + 100, "das Innenteil trägt Wand bei");
});

await test("4. Mindestwand: Platte d = 2 → dünnste Wand ≈ 2; Grenze 3 zählt Stellen, Grenze 1 keine", () => {
  const a = druckfertigRechnen(platte(30), { ...OPT, aufloesung: 0.5, mindest: 1 });
  nahe(a.bericht.duennste!, 2, 0.1, "dünnste Wand");
  assert.equal(a.bericht.stellenUnterMindest, 0);
  const b = druckfertigRechnen(platte(30), { ...OPT, aufloesung: 0.5, mindest: 3 });
  assert.ok(b.bericht.stellenUnterMindest > 0 && b.bericht.stellenUnterMindest <= b.bericht.gemessen);
});

await test("5. Auflösung automatisch: grob genug für die Zeit, zu große Teile werden verständlich abgelehnt", () => {
  const klein = aufloesungWaehlen([30, 30, 0], 2)!;
  nahe(klein, 2 / 3, 1e-9, "kleines Teil: Wand/3");
  const mittel = aufloesungWaehlen([200, 200, 100], 2)!;
  assert.ok(mittel > 2 / 3 && mittel <= 1, `mittel ${mittel}`);
  assert.equal(aufloesungWaehlen([800, 800, 800], 2), null);
  assert.throws(() => druckfertigRechnen(netz(wuerfel(800)), OPT), /zu groß|zerlegen/);
  assert.throws(() => druckfertigRechnen(platte(30), { ...OPT, dicke: 0.1 }), /Wandstärke/);
  assert.throws(() => druckfertigRechnen(platte(30), { ...OPT, aufloesung: 1.5 }), /halbe Wandstärke/);
  // Kanten mit drei Flächen: werden vorher aufgetrennt, das Teil läuft durch (mehr in netz-kanten-test.ts)
  const drei = netz([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0, 1]);
  assert.equal(druckfertigRechnen(drei, OPT).bericht.aufgetrennt, 1);
});

await test("5b. Stücke mit Dreiecken ohne Fläche (wie aus dem Zerleger): werden verworfen, das Teil bleibt druckfertig (V = 3 904 ± 3 %), Meldung nennt die Zahl", () => {
  // Würfel 20 geschlossen, an einer Kante ein Punkt m (Mitte) mit zwei geteilten Dreiecken und einem Flächenlosen (b, m, a):
  // Index-weise ist das Netz dicht, aber das Verdicken lehnt Dreiecke ohne Fläche ab – ohne die Bereinigung kam „Dreieck ohne Fläche“.
  const w = netz(wuerfel(20));
  const p = Array.from(w.positionen), ix = Array.from(w.indizes);
  const [a, b, c] = ix.slice(0, 3);
  const m = p.length / 3;
  p.push(...[0, 1, 2].map((k) => (p[3 * a + k] + p[3 * b + k]) / 2));
  ix.splice(0, 3, a, m, c, m, b, c, b, m, a);
  const mitFlaechenlosem: NetzDaten = { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
  assert.equal(pruefen(mitFlaechenlosem).geschlossen, true, "Ausgangslage: index-weise dicht");
  const r = druckfertigRechnen(mitFlaechenlosem, { ...OPT, aufloesung: 0.5 });
  dicht(r.netz);
  nahe(volumen(r.netz), 20 ** 3 - 16 ** 3, 0.03, "Volumen");
  assert.equal(r.bericht.geschlossen, true);
  assert.equal(r.bericht.bereinigt, 2, "das Flächenlose und das Dreieck, das beim Zusammenziehen zwei gleiche Punkte bekommt");
  assert.equal(druckfertigRechnen(w, { ...OPT, aufloesung: 1 }).bericht.bereinigt, 0, "ein sauberes Teil meldet nichts");
  assert.match(druckfertigText("Probe", r.bericht).text, /2 Dreiecke beim Säubern entfallen \(doppelt oder ohne Fläche\)/);
});

await test("5b2. Kette von zwei Flächenlosen auf einer Kante (Schnittkante mit zwei Zwischenpunkten) werden zusammengezogen, das Teil bleibt dicht und druckfertig", () => {
  // Kante a–b der Würfelfläche trägt m1, m2 (a, m1, m2, b in einer Linie). Die eine Seite ist fein geteilt, die Gegenseite
  // bleibt ganz (b, a, q) – dazwischen schließen zwei Flächenlose (a, b, m2) und (a, m2, m1) die Lücke. Index-weise dicht.
  const w = netz(wuerfel(20));
  const p = Array.from(w.positionen), ix = Array.from(w.indizes);
  const [a, b, c] = ix.slice(0, 3);
  const m1 = p.length / 3, m2 = m1 + 1;
  for (const f of [0.25, 0.5]) p.push(...[0, 1, 2].map((k) => p[3 * a + k] + f * (p[3 * b + k] - p[3 * a + k])));
  ix.splice(0, 3, a, m1, c, m1, m2, c, m2, b, c, a, b, m2, a, m2, m1);
  // Gegenprobe der Bereinigung: ein dichtes Netz mit zwei Flächenlosen, wie es der Zerleger an Schnittkanten liefert
  const kette: NetzDaten = { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
  assert.equal(pruefen(kette).geschlossen, true, "Ausgangslage: index-weise dicht");
  const r = druckfertigRechnen(kette, { ...OPT, aufloesung: 0.5 });
  dicht(r.netz);
  nahe(volumen(r.netz), 20 ** 3 - 16 ** 3, 0.03, "Volumen");
  assert.ok(r.bericht.bereinigt >= 2);
});

await test("5b3. Flächenloses an einem echten Knick (Nachbarfläche kippte beim Ziehen um 20 mm): Form bleibt – offene Schale ohne Reparatur, gleiches Volumen wie ohne das Flächenlose", () => {
  // a — m — b auf einer Linie; am mittleren Punkt m hängt außer den Flächen entlang a–b eine Fläche in der Ebene x = 20
  const P = [0, 0, 0, 40, 0, 0, 20, 0, 0, 20, 20, 20, 20, -20, 0, 20, -20, 20]; // a b m q r s
  const ohne = [0, 2, 3, 2, 1, 3, 2, 4, 5]; // (m, r, s) hängt nur am Punkt m, liegt in x = 20
  const mit: NetzDaten = { positionen: Float32Array.from(P), indizes: Uint32Array.from([...ohne, 0, 1, 2]) };
  const roh = druckfertigRechnen({ positionen: Float32Array.from(P), indizes: Uint32Array.from(ohne) }, { ...OPT, aufloesung: 0.5 });
  const r = druckfertigRechnen(mit, { ...OPT, aufloesung: 0.5 });
  assert.equal(r.bericht.geschlossen, false, "offene Schale bleibt offen (nicht repariert)");
  assert.equal(r.bericht.bereinigt, 1, "nur das Flächenlose");
  nahe(volumen(r.netz), volumen(roh.netz), 0.01, "Volumen wie ohne das Flächenlose");
});

await test("5b4. Dichtes Teil mit nicht ziehbarem Flächenlosen UND Kante mit mehr als zwei Flächen: Reparatur trennt auf, die Kopien bleiben getrennt – läuft durch, Volumen wie ohne das Flächenlose", () => {
  // Würfel 20 (a = Ursprung, b = (20,0,0)); auf der Kante a–b sitzt m = (10,0,0). Der Boden ist um m herum verbogen
  // (g1 2 mm hoch, g2 2 mm tief) – m zu ziehen kippte die Fläche (m, g2, g1). Die Vorderseite läuft über a–b, das
  // Flächenlose (a, m, b) schließt die Lücke: index-weise dicht. Ein zweiter Würfel berührt den ersten an der Kante x = y = 20.
  // Früher: als „nicht dicht“ ohne Reparatur zur offenen Fläche verdickt bzw. – mit Reparatur – die aufgetrennten Kopien
  // wieder verschweißt und „nicht mannigfaltig“ abgelehnt.
  const [a, b, c, e, m, g1, g2] = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [10, 0, 0], [5, 10, 2], [15, 10, -2]];
  const [b1, a1] = [[20, 0, 20], [0, 0, 20]];
  // Boden von oben gegen den Uhrzeigersinn, dann gewendet (Normale −Z)
  const boden = [[a, m, g1], [m, g2, g1], [m, b, g2], [b, c, g2], [c, g1, g2], [c, e, g1], [e, a, g1]].flatMap(([x, y, z]) => [...x, ...z, ...y]);
  const w = wuerfel(20), rest = [...w.slice(18, 36), ...w.slice(54)]; // ohne Boden (1. Viereck) und Vorderseite (3. Viereck)
  const zweiter = wuerfel(20, [20, 20, 0]);
  const mit = netz([...boden, ...rest, ...[a, b, b1, a, b1, a1].flat(), ...a, ...m, ...b, ...zweiter]);
  const ohne = netz([...boden, ...rest, ...[a, m, a1, m, b, b1, m, b1, a1].flat(), ...zweiter]);
  const pm = pruefen(mit);
  assert.deepEqual([pm.offeneKanten, pm.falscheKanten, pm.mehrfachKanten, pm.flach], [0, 0, 1, 1], "Ausgangslage: dicht bis auf die Kante x = y = 20, ein Flächenloses");
  const r0 = druckfertigRechnen(ohne, { ...OPT, aufloesung: 0.5 });
  const r = druckfertigRechnen(mit, { ...OPT, aufloesung: 0.5 });
  dicht(r.netz);
  assert.equal(r.bericht.geschlossen, true, "als geschlossenes Teil nach innen verdickt");
  assert.equal(r.bericht.teile, 2);
  assert.ok((r.bericht.aufgetrennt ?? 0) >= 1, `aufgetrennt ${r.bericht.aufgetrennt}`);
  nahe(volumen(r.netz), volumen(r0.netz), 0.01, "Volumen wie ohne das Flächenlose");
});

await test("5c. „zu groß“ nennt die größte Würfelkante der Wand; sie passt zur automatischen Auflösung", () => {
  for (const d of [2, 2.4, 5]) {
    const e = groessteKante(d);
    assert.ok(aufloesungWaehlen([e, e, e], d) !== null && aufloesungWaehlen([e + 2, e + 2, e + 2], d) === null, `d = ${d}: Kante ${e}`);
  }
  assert.throws(() => druckfertigRechnen(netz(wuerfel(800)), { ...OPT, dicke: 2.4 }), new RegExp(`Würfel bis etwa ${groessteKante(2.4)} mm Kantenlänge`));
  // Kanten mit drei Flächen lehnt Druckfertig nicht mehr ab, sondern trennt sie vorher auf (netz-kanten-test.ts)
  const drei = druckfertigRechnen(netz([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0, 1]), OPT);
  assert.match(druckfertigText("Fächer", drei.bericht).text, /1 Kante mit mehr als zwei Flächen vorher aufgetrennt/);
});

await test("5d. Schale über einer Million Dreiecke bei gröbster Weite (Wand/2): Meldung rät zum Zerlegen statt „Auflösung vergrößern“", () => {
  // Würfel 200, Wand 2,4 → Weite 1,2 (die gröbste erlaubte), Schale ≈ 1,3 Mio. Dreiecke: nicht zu retten außer durch kleinere Stücke
  assert.throws(() => druckfertigRechnen(netz(wuerfel(200)), { ...OPT, dicke: 2.4 }), (e: Error) => /mehr als eine Million Dreiecke/.test(e.message) && /zerlegen/.test(e.message) && !/Auflösung vergrößern/.test(e.message));
});

await test("6. Abbruch: ein werfender Fortschritt beendet die Rechnung", () => {
  assert.throws(() => druckfertigRechnen(platte(30), { ...OPT, aufloesung: 0.5 }, (a) => { if (a > 0.3) throw new Error("abgebrochen"); }), /abgebrochen/);
});

// ── 7. Befehl ────────────────────────────────────────────────────────────────────────────────────────────────
await test("7. Befehl: Suche, offene Platte → ein Schritt, gleiche Id und Lage, Meldung in Alltagssprache, Rückgängig bringt die Fläche zurück", async () => {
  for (const q of ["druckfertig", "verdicken", "wandstärke", "thicken", "solidify"]) assert.equal(befehleSuchen(q)[0]?.id, "netz.druckfertig", q);
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30);
  const id = await netzAnlegen("Schulter", p.positionen, p.indizes);
  const vorher = zustand.peek().szene, netzVorher = netzVon(id), lage = (objekt(id) as Extract<SzObjekt, { art: "netz" }>).platzierung;
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["dicke=2", "aufloesung=0.5", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 500));
  assert.deepEqual(r.geaendert, [id]);
  assert.deepEqual(r.warnungen, []);
  const o = objekt(id) as Extract<SzObjekt, { art: "netz" }>;
  assert.equal(o.art, "netz");
  assert.equal(o.name, "Schulter");
  // Die Platte lag auf dem Bett (Z = 0) und wird nach beiden Seiten verdickt: sie bleibt auf dem Bett, nur um die halbe
  // Wand angehoben (druckfertig-befehl.ts aufsBettHalten) – sonst ragte sie unter das Bett
  assert.deepEqual([...o.platzierung.slice(0, 14), o.platzierung[15]], [...lage.slice(0, 14), lage[15]], "gleiche Lage bis auf die Höhe");
  nahe(o.platzierung[14] - lage[14], 1, 0.01, "um die halbe Wand (1 mm) angehoben");
  let unten = Infinity;
  for (let i = 2; i < o.netz.positionen.length; i += 3) unten = Math.min(unten, o.netz.positionen[i] + o.platzierung[14]);
  assert.ok(Math.abs(unten) < 1e-3, `Unterkante auf dem Bett: ${unten}`);
  dicht(o.netz);
  nahe(volumen(o.netz), 1800 + 60 * Math.PI + (4 * Math.PI) / 3, 0.03, "Volumen");
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /„Schulter“ ist jetzt 2 mm dick und druckfertig/);
  assert.match(text, /dünnste Wand (1,9\d?|2)( mm|,0\d? mm)/);
  assert.match(text, /Rückgängig/);
  assert.doesNotMatch(text, /Netzkörper|Manifold|mannigfaltig/i);
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "genau ein Schritt");
  assert.equal(netzVon(id), netzVorher, "altes Netz zurück");
});

await test("7b. Befehl: Teil mit Skelett (geskinnte FBX) → Meldung sagt, dass Skelett und Gewichte wegfallen; Rückgängig bringt sie zurück", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30);
  const id = await netzAnlegen("Brust", p.positionen, p.indizes);
  const n = netzVon(id), punkte = n.positionen.length / 3;
  hautSetzen(n, { knochen: [{ name: "Brust", eltern: -1, bindung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }], indizes: new Uint16Array(4 * punkte), gewichte: new Float32Array(4 * punkte).map((_, i) => (i % 4 === 0 ? 1 : 0)) });
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["dicke=2", "aufloesung=0.5", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 500));
  assert.equal(hautVon(netzVon(id)), null, "Ergebnis ohne Haut");
  assert.match(meldung.peek()?.text ?? "", /Skelett und Hautgewichte sind weg.*An Gliederpuppe anpassen/);
  rueckgaengig();
  assert.ok(hautVon(netzVon(id)), "Rückgängig: Haut wieder da");
});

await test("8. Befehl: Würfel mit Innenteil, Innenteile entfernen an → Meldung nennt sie, Mindestwand-Stellen als Warnung", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = netz([...wuerfel(40), ...wuerfel(10, [15, 15, 15])]);
  const id = await netzAnlegen("Brust", w.positionen, w.indizes);
  const vorher = zustand.peek().szene;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["dicke=2", "aufloesung=1", "innen=an", "mindest=3", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 500));
  const o = objekt(id) as Extract<SzObjekt, { art: "netz" }>;
  dicht(o.netz);
  nahe(volumen(o.netz), 40 ** 3 - 36 ** 3, 0.03, "ohne Innenteil");
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /1 Innenteil entfernt/);
  assert.match(text, /Stellen? unter der Mindestwand von 3 mm/);
  assert.equal(meldung.peek()?.art, "warnung");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
});

await test("9. Befehl: Richtung außen per Wahl, ungültige Werte und falsche Objekte werden abgelehnt ohne Schritt", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = netz(wuerfel(20));
  const id = await netzAnlegen("Kasten", w.positionen, w.indizes);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["richtung=aussen", "dicke=2", "aufloesung=0.5", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  nahe(volumen(netzVon(id)), 6 * 400 * 2 + 12 * Math.PI * 20 + (4 / 3) * Math.PI * 8, 0.03, "außen");
  rueckgaengig();
  const s0 = zustand.peek().szene;
  const schlecht = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["dicke=2", "aufloesung=3", "fertig"] }).catch((x: Error) => ({ status: "fehler", fehler: x.message }) as never);
  assert.notEqual((schlecht as BefehlErgebnis).status, "fertig");
  assert.equal(zustand.peek().szene, s0, "nichts geändert");
  const ohne = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [] }, antworten: ["fertig"] }).catch((x: Error) => ({ status: "fehler", fehler: x.message }) as never);
  assert.notEqual((ohne as BefehlErgebnis).status, "fertig");
  assert.equal(zustand.peek().szene, s0);
});

// ── 10. Mindestwand im Bericht: Perzentil, Flächenanteil, Lage, Vorlage ───────────────────────────────────────
// Offene V-Fläche aus zwei fein geteilten Schenkeln 30 × 30 mit Öffnungswinkel w (Grad) an der Kante x = 0
function knickFlaeche(w: number, n = 6): NetzDaten {
  const s: number[] = [], L = 30, u = [Math.cos((w * Math.PI) / 180), Math.sin((w * Math.PI) / 180)];
  const P = (x: number, y: number) => [u[0] * x, y, u[1] * x];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const [x0, x1, y0, y1] = [(L * i) / n, (L * (i + 1)) / n, (L * j) / n, (L * (j + 1)) / n];
    s.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
    s.push(...P(x0, y0), ...P(x0, y1), ...P(x1, y1), ...P(x0, y0), ...P(x1, y1), ...P(x1, y0));
  }
  return netz(s);
}

await test("10. Knick 30°/60°/90° als offene Fläche, Wand 2: dünnste ≈ 2 (± 10 %), 1-%-Perzentil ≈ 2, nichts unter 1,2 – kein Messfehler am Knick", () => {
  for (const w of [30, 60, 90]) {
    const r = druckfertigRechnen(knickFlaeche(w), { ...OPT, mindest: 1.2 });
    dicht(r.netz);
    const b = r.bericht;
    nahe(b.duennste!, 2, 0.1, `Knick ${w}° dünnste`);
    nahe(b.wandPerzentil1!, 2, 0.1, `Knick ${w}° Perzentil`);
    assert.equal(b.anteilUnterMindest, 0, `Knick ${w}°`);
    assert.equal(b.stellenUnterMindest, 0, `Knick ${w}°`);
    assert.equal(b.ungueltigeStellen, 0, `Knick ${w}°`);
    assert.equal(b.vorlageUnterMindest, null, "offene Fläche: keine Vorlagenwand");
    assert.ok(b.duennsteStelle && b.duennsteStelle.every(Number.isFinite));
  }
});

await test("10b. Offene Schale (Würfel 20 ohne Deckel) und geschlossene Würfelschale nach innen: Wand ≈ 2, Vorlage ohne dünne Stellen", () => {
  const offen = netz(wuerfel(20).filter((_, i) => i < 18 || i >= 36)); // ohne die Deckfläche (zweites Viereck)
  const a = druckfertigRechnen(offen, { ...OPT, mindest: 1.2 });
  dicht(a.netz);
  assert.equal(a.bericht.geschlossen, false);
  nahe(a.bericht.duennste!, 2, 0.1, "offene Schale dünnste");
  nahe(a.bericht.wandPerzentil1!, 2, 0.1, "offene Schale Perzentil");
  assert.equal(a.bericht.anteilUnterMindest, 0);
  const b = druckfertigRechnen(netz(wuerfel(20)), { ...OPT, aufloesung: 0.5, mindest: 1.2 });
  nahe(b.bericht.duennste!, 2, 0.05, "Würfelschale dünnste");
  nahe(b.bericht.wandPerzentil1!, 2, 0.05, "Würfelschale Perzentil");
  assert.equal(b.bericht.anteilUnterMindest, 0);
  assert.equal(b.bericht.vorlageUnterMindest, 0, "Vorlage: massiver Würfel");
  assert.ok(b.bericht.duennsteStelle!.every((v) => v >= -0.1 && v <= 20.1), JSON.stringify(b.bericht.duennsteStelle));
});

await test("10c. Vorlage mit echter Platte 0,5 mm (geschlossen, nach innen): bleibt dünn und wird gefunden – Lage in der Platte, Vorlagenanteil nennt die Ursache", () => {
  // Würfel 10 und daneben eine Platte 10 × 10 × 0,5 (x 15 … 25, z 3 … 3,5). Nach innen verdicken höhlt nur aus: die Platte bleibt 0,5.
  const platte05 = wuerfel(1).map((v, i) => [15 + 10 * v, 10 * v, 3 + 0.5 * v][i % 3]);
  const r = druckfertigRechnen(netz([...wuerfel(10), ...platte05]), { ...OPT, aufloesung: 0.25, mindest: 1.2 });
  dicht(r.netz);
  const b = r.bericht;
  // Weite 0,25: an den Plattenrändern rundet das Gitter (gemessen 0,41), auf der Fläche 0,5
  assert.ok(b.duennste! > 0.35 && b.duennste! <= 0.5, `dünnste ${b.duennste}`);
  nahe(b.wandPerzentil1!, 0.5, 0.01, "Perzentil");
  // die Platte trägt 200 von 600 + 216 (Würfelschale außen, innen 6 groß) + 200 + 20 mm² der Oberfläche = 0,193;
  // das Gitter rundet die Plattenränder (gemessen 0,207)
  assert.ok(b.anteilUnterMindest > 0.19 && b.anteilUnterMindest < 0.22, `Anteil ${b.anteilUnterMindest}`);
  nahe(b.vorlageUnterMindest!, 200 / 820, 1e-9, "Vorlage: genau die beiden großen Plattenflächen");
  const p = b.duennsteStelle!;
  assert.ok(p[0] >= 15 && p[0] <= 25 && p[1] >= 0 && p[1] <= 10 && p[2] >= 3 && p[2] <= 3.5, `Lage ${p}`);
  assert.deepEqual([b.ungueltigeStellen, b.verdeckteDuennste, b.verdeckteUnterMindest], [0, null, 0], "nichts durchdringt sich");
});

await test("10d. Ursache der Probe: schräge Vorlagenplatte 0,3 mm, Wand 2,4 nach innen → zerfällt im Gitter zu Krümeln mit Wänden um 0,001 mm; Vorlagenanteil ≈ 100 % zeigt, dass es an der Vorlage liegt. Gegenprobe: nach außen bzw. Platte dicker als das Gitter – keine Krümel", () => {
  // Platte 40 × 40 × d, um X 20° und um Y 11,5° gekippt (liegt schräg im Rechengitter wie die Platten der Brustplatte)
  const kippen = (s: number[]) => s.map((_, i) => {
    const j = i - (i % 3), [x, y0, z0] = [s[j], s[j + 1], s[j + 2]], a = 0.35, b = 0.2;
    const y = y0 * Math.cos(a) - z0 * Math.sin(a), z1 = y0 * Math.sin(a) + z0 * Math.cos(a);
    return [x * Math.cos(b) - z1 * Math.sin(b), y, x * Math.sin(b) + z1 * Math.cos(b)][i % 3];
  });
  const schraeg = (d: number) => netz(kippen(wuerfel(1).map((v, i) => [40 * v, 40 * v, d * v][i % 3])));
  const r = druckfertigRechnen(schraeg(0.3), { ...OPT, dicke: 2.4, mindest: 1.2 });
  const b = r.bericht;
  assert.ok(b.duennste! < 0.002, `dünnste ${b.duennste}`);
  assert.ok(b.wandPerzentil1! < 0.05, `Perzentil ${b.wandPerzentil1}`);
  assert.ok(b.anteilUnterMindest > 0.99, `Anteil ${b.anteilUnterMindest}`);
  assert.ok(pruefen(r.netz).teile > 10, `Krümel: ${pruefen(r.netz).teile} Teile`);
  // Vorlage: alles außer den vier Stirnseiten (4 · 40 · 0,3 = 48 von 3 248 mm²) ist dünner als 1,2
  nahe(b.vorlageUnterMindest!, 3200 / 3248, 1e-6, "Vorlage");
  // Gegenprobe a) dieselbe Platte nach außen: die Schale ist überall 2,4 – keine dünne Stelle (die 0,3 mm im Innern sind
  // Hohlraum und zerfallen im Gitter zu Bläschen, die keine dünne Wand bilden)
  const aussen = druckfertigRechnen(schraeg(0.3), { ...OPT, dicke: 2.4, mindest: 1.2, richtung: "aussen" }).bericht;
  nahe(aussen.duennste!, 2.4, 0.02, "nach außen dünnste");
  nahe(aussen.wandPerzentil1!, 2.4, 0.01, "nach außen Perzentil");
  assert.deepEqual([aussen.anteilUnterMindest, aussen.stellenUnterMindest, aussen.vorlageUnterMindest], [0, 0, null]);
  // b) Platte 3 mm (dicker als die Wand 2,4 und als das Gitter 0,8) nach innen: bleibt ein Stück, massiv 3 mm; das
  //    Minimum sitzt an den vom Gitter gerundeten Plattenkanten, liegt aber über der Mindestwand
  const dick = druckfertigRechnen(schraeg(3), { ...OPT, dicke: 2.4, mindest: 1.2 });
  assert.equal(pruefen(dick.netz).teile, 1, "keine Krümel");
  nahe(dick.bericht.wandPerzentil1!, 3, 0.03, "3 mm Perzentil");
  assert.ok(dick.bericht.duennste! > 1.2, `3 mm dünnste ${dick.bericht.duennste}`);
  assert.deepEqual([dick.bericht.anteilUnterMindest, dick.bericht.vorlageUnterMindest], [0, 0]);
});

await test("10e. Vorlagenmessung: Stichprobe höchstens 50 000 Dreiecke, ein Fehler ergibt null statt eines Abbruchs", () => {
  // Fehler: ein leeres Netz lehnt die Messung ab – vorlageMessen gibt null zurück, statt zu werfen
  assert.equal(vorlageMessen({ positions: new Float32Array(0), indices: new Uint32Array(0) }, 1.2), null);
  // Stichprobe: Quader 10 × 10 × 5 mit fein geteilten Seiten (6 · 2 · 100² = 120 000 Dreiecke) → jedes dritte Dreieck.
  // Unter 6 mm liegt nur die Wand zwischen Ober- und Unterseite (5); weil je Seite 20 000 Dreiecke nicht durch 3 teilbar
  // sind, trifft die Stichprobe die Seiten verschieden oft – der Anteil verrät, welche Stichprobe gemessen hat.
  const g = 100, s: number[] = [];
  const w = wuerfel(10).map((v, i) => (i % 3 === 2 ? v / 2 : v));
  for (let f = 0; f < 6; f++) {
    const [A, B, , , , D] = [0, 1, 2, 3, 4, 5].map((k) => w.slice(18 * f + 3 * k, 18 * f + 3 * k + 3));
    const P = (i: number, j: number) => [0, 1, 2].map((k) => A[k] + ((B[k] - A[k]) * i) / g + ((D[k] - A[k]) * j) / g);
    for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) s.push(...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1), ...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1));
  }
  const fein = { positions: new Float32Array(s), indices: Uint32Array.from({ length: s.length / 3 }, (_, i) => i) };
  assert.equal(fein.indices.length / 3, 120_000);
  const anteil = vorlageMessen(fein, 6)!;
  assert.equal(anteil, mindestwand(fein, 6, 3).anteilUnter, "jedes dritte Dreieck");
  assert.notEqual(anteil, mindestwand(fein, 6, 1).anteilUnter, "nicht alle");
  nahe(anteil, 200 / 400, 1e-3, "Ober- und Unterseite: 200 von 400 mm²");
});

// Schulterstück aus Probe 2 (Stück 130) im Kleinen: zwei Flächen kreuzen sich an der Kante a = (0,0,0) → b = (0,0,10)
// wie ein X (Fläche 0 in y = 0, Fläche 1 in x = 0), je ein Dreieck vorwärts und eins rückwärts, um a und b geschlossen.
// Im Umlauf „vor, vor, zurück, zurück“ – die Paarung nach Winkel hing in beiden Richtungen (netz-kanten-test.ts, Fall 11).
// Mit dicht = true schließt jede Fläche ihren Rand mit einem Kegel zu einem Körper.
function kreuz(dicht: boolean): NetzDaten {
  const P: number[][] = [[0, 0, 0], [0, 0, 10]], D: number[][] = [];
  const neu = (x: number[]) => P.push(x) - 1;
  for (const [u, q] of [[[1, 0, 0], [0, -3, 5]], [[0, 1, 0], [3, 0, 5]]]) {
    const plus = neu([10 * u[0], 10 * u[1], 5]), minus = neu([-10 * u[0], -10 * u[1], 5]);
    const unten = neu([u[0], u[1], -5]), oben = neu([u[0], u[1], 15]);
    D.push([plus, 0, 1], [minus, 1, 0], [0, plus, unten], [0, unten, minus], [plus, 1, oben], [oben, 1, minus]);
    if (dicht) {
      const k = neu(q);
      for (const [x, y] of [[plus, unten], [unten, minus], [minus, oben], [oben, plus]]) D.push([y, x, k]);
    }
  }
  return { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D.flat()) };
}

await test("11. Zwei Flächen kreuzen sich an einer Kante (Schulterstück 130): früher „… lassen sich nicht sauber auftrennen“, jetzt offen und dicht druckfertig", () => {
  // Offen (Schalenstück): eine dichte Schale um beide Flächen, nichts geöffnet (8 Randkanten wie vorher)
  const offen = druckfertigRechnen(kreuz(false), OPT);
  dicht(offen.netz);
  assert.deepEqual([offen.bericht.aufgetrennt, offen.bericht.geschlossen, offen.bericht.offeneKanten, offen.bericht.teile], [1, false, 8, 2]);
  assert.match(druckfertigText("Stück", offen.bericht).text, /1 Kante mit mehr als zwei Flächen vorher aufgetrennt/);
  // Hülle der Flächen (−10 … 10, −10 … 10, −5 … 15) plus die halbe Wand rundum
  const h = huelle(offen.netz);
  for (let k = 0; k < 3; k++) nahe(h.max[k] - h.min[k], 22, 0.05, `Ausdehnung ${"xyz"[k]}`);
  // Dicht: bleibt geschlossen (beide Körper je für sich) und wächst nach innen
  const zu = druckfertigRechnen(kreuz(true), OPT);
  dicht(zu.netz);
  assert.deepEqual([zu.bericht.aufgetrennt, zu.bericht.geschlossen, zu.bericht.offeneKanten, zu.bericht.teile], [1, true, 0, 2]);
});

// Der zweite Fall aus netz-kanten-test.ts (Fall 12): vier Dreiecke an der Kante a = (0,0,0) → b = (0,0,10), im Umlauf
// abwechselnd vorwärts/rückwärts; an beiden Endpunkten hängen die gleich laufenden über die übrige Fläche zusammen (dort
// springt die Windung). Mit dicht = true schließen vier Deckel die beiden Ränder.
function vierAnDerKante(dicht: boolean): NetzDaten {
  const P = [[0, 0, 0], [0, 0, 10], [10, 0, 5], [0, 10, 5], [-10, 0, 5], [0, -10, 5], [0, 5, -5], [5, 0, -5], [0, 5, 15], [5, 0, 15]];
  const [a, b, c0, c1, c2, c3, d, e, f, g] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const D = [
    [c0, a, b], [c1, b, a], [c2, a, b], [c3, b, a], // an der Kante: vorwärts, rückwärts, vorwärts, rückwärts
    [c0, a, d], [d, a, c2], [a, c1, e], [a, e, c3], // um a
    [b, c0, f], [b, f, c2], [c1, b, g], [g, b, c3], // um b
    ...(dicht ? [[c0, d, c2], [c0, c2, f], [c1, e, c3], [c1, c3, g]] : []),
  ];
  return { positionen: Float32Array.from(P.flat()), indizes: Uint32Array.from(D.flat()) };
}

await test("12. Vier Dreiecke an einer Kante, abwechselnd vorwärts/rückwärts: früher „… lassen sich nicht sauber auftrennen“, jetzt offen und dicht druckfertig", () => {
  // Offen: eine dichte Schale um beide Flächen, nichts geöffnet (8 Randkanten wie vorher)
  const offen = druckfertigRechnen(vierAnDerKante(false), OPT);
  dicht(offen.netz);
  assert.deepEqual([offen.bericht.aufgetrennt, offen.bericht.geschlossen, offen.bericht.offeneKanten, offen.bericht.teile], [1, false, 8, 2]);
  assert.match(druckfertigText("Stück", offen.bericht).text, /1 Kante mit mehr als zwei Flächen vorher aufgetrennt/);
  const h = huelle(offen.netz);
  for (let k = 0; k < 2; k++) nahe(h.max[k] - h.min[k], 22, 0.05, `Ausdehnung ${"xy"[k]}: Flächen 20 plus die halbe Wand rundum`);
  // Dicht: bleibt geschlossen, zwei Teile
  const zu = druckfertigRechnen(vierAnDerKante(true), OPT);
  dicht(zu.netz);
  assert.deepEqual([zu.bericht.aufgetrennt, zu.bericht.geschlossen, zu.bericht.offeneKanten, zu.bericht.teile], [1, true, 0, 2]);
});

await test("13. Wand dünner stellen nach gesetzter Rechenweite: die Rechenweite geht auf automatisch, mit Hinweis in Alltagssprache; Enter rechnet", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30);
  const id = await netzAnlegen("Platte", p.positionen, p.indizes);
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [id] }, antworten: ["dicke=2", "aufloesung=1", "dicke=1", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /Rechenweite 1 mm steht jetzt auf automatisch – sie darf höchstens die halbe Wandstärke sein \(0,5 mm\)/);
  assert.match(text, /„Platte“ ist jetzt 1 mm dick/);
  assert.doesNotMatch(text, /Auflösung/);
  dicht(netzVon(id));
  // Der Rechenkern selbst nennt das Feld so wie die Oberfläche
  assert.throws(() => druckfertigRechnen(p, { ...OPT, dicke: 1, aufloesung: 1 }), /Rechenweite darf höchstens die halbe Wandstärke sein/);
});

console.log(`${n} Prüfungen „druckfertig“ bestanden.`);
process.exit(0);
