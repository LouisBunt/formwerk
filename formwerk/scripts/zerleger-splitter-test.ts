// Zerleger für offene Flächen: Splitter und ganze Teile (1.2, zerleger/schale.ts).
// Fund aus der Ende-zu-Ende-Probe 2: die Schultern des Spielmodells zerfielen in je 263 Stücke, davon 64 unter 50 mm
// und 26 Splitter – das Raster läuft über die Hülle samt Stacheln, und jedes Zusammenhangsteil in jeder Zelle wurde ein Stück.
// Sollwerte an einer synthetischen „Stachel-Schulter“ (Halbkugel-Schale Ø 560 mit dünnen Stacheln, Bett 220³):
//   - Stacheln, die frei stehen und ganz ins Bett passen, werden nicht geschnitten: je ein Stück.
//   - Spitzen angewachsener Stacheln, die knapp über eine Schnittebene ragen (Splitter), hängen am Nachbarstück derselben
//     Ebene; das Ergebnis passt noch ins Bett.
//   - Σ Fläche der Stücke (+ entfallene winzige Splitter) = Fläche des Eingangs (± 0,1 %), jedes Stück ≤ Bett − Zugabe,
//     jede Schnittkante kommt genau zweimal vor (je einmal von jeder Seite, deckungsgleich).
//   - Eine einzige Meldung zählt Stücke, angehängte und entfallene Splitter und kleine Stücke.
//   Gegenprobe im Test selbst: mit `splitterWeg: false` (altes Verhalten) sind dieselben Prüfungen rot.
//   node scripts/zerleger-splitter-test.ts
import assert from "node:assert/strict";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { passtGedreht } from "../src/zerleger/plan.ts";
import { SCHALE_START, schalePlanen, schaleVorbereiten, schaleZerlegen, schnittKanten, type SchaleErgebnis } from "../src/zerleger/schale.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  try {
    f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
function halbkugel(R: number, nu: number, nv: number): NetzDaten {
  const p: number[] = [0, 0, R];
  for (let j = 1; j <= nv; j++) {
    const th = ((Math.PI / 2) * j) / nv;
    for (let i = 0; i < nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      p.push(R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th));
    }
  }
  const ix: number[] = [];
  const ring = (j: number, i: number) => 1 + (j - 1) * nu + (i % nu);
  for (let i = 0; i < nu; i++) ix.push(0, ring(1, i), ring(1, i + 1));
  for (let j = 1; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      ix.push(a, d, c, a, c, b);
    }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}

// Dünner Stachel (offene Fläche aus sechs Dreiecken) von q aus längs der Achse a (+) um L, Ringradius r; q ist ein Punkt des Rings
function stachel(q: Vec3, a: number, L: number, r: number): { p: number[]; ix: number[] } {
  const b = (a + 1) % 3, c = (a + 2) % 3;
  const spitze: Vec3 = [q[0], q[1], q[2]];
  spitze[a] += L;
  const p: number[] = [...spitze, ...q];
  for (let k = 1; k < 6; k++) {
    const w = (2 * Math.PI * k) / 6;
    const x: Vec3 = [q[0], q[1], q[2]];
    x[b] += r * (Math.cos(w) - 1);
    x[c] += r * Math.sin(w);
    p.push(...x);
  }
  const ix: number[] = [];
  for (let k = 0; k < 6; k++) ix.push(0, 1 + k, 1 + ((k + 1) % 6));
  return { p, ix };
}

const R = 280, BETT: Vec3 = [220, 220, 220];
const schale = halbkugel(R, 48, 12);
const SP = schale.positionen;
const planS = schalePlanen(schaleVorbereiten(schale, "Schale"), { bett: BETT });
assert.ok(planS.ok, planS.fehler.join(" · "));

// Stacheln: angewachsene (Spitze 2 mm hinter einer Schnittebene) und freie (100 mm, quer über die Ebene)
const pos: number[] = Array.from(SP), ix: number[] = Array.from(schale.indizes);
const anhaengen = (s: { p: number[]; ix: number[] }) => {
  const o = pos.length / 3;
  pos.push(...s.p);
  ix.push(...s.ix.map((i) => i + o));
};
let angewachsen = 0, frei = 0;
for (const a of [0, 1, 2]) {
  planS.schnitte[a].forEach((c, s) => {
    let gewaehlt = 0;
    for (let i = 0; i < SP.length / 3 && gewaehlt < 3; i += 7) {
      const q: Vec3 = [SP[3 * i], SP[3 * i + 1], SP[3 * i + 2]];
      if (q[a] < c - 60 || q[a] > c - 20) continue;
      anhaengen(stachel(q, a, c + 2 - q[a], 1.5)); // Spitze 2 mm hinter der Ebene
      angewachsen++;
      gewaehlt++;
    }
    for (let k = 0; k < 4; k++) {
      const q: Vec3 = [0, 0, 0];
      q[a] = c - 50;
      for (const d of [(a + 1) % 3, (a + 2) % 3]) q[d] = d === 2 ? 40 + 40 * k : -150 + 100 * k + 7 * s + (d === (a + 2) % 3 ? 15 : 0);
      anhaengen(stachel(q, a, 100, 3));
      frei++;
    }
  });
}
const alle: NetzDaten = { positionen: Float32Array.from(pos), indizes: Uint32Array.from(ix) };
const v = schaleVorbereiten(alle, "Stachel-Schulter");
const neu = schalePlanen(v, { bett: BETT });
const alt = schalePlanen(v, { bett: BETT, splitterWeg: false });
const zelleMax = neu.zelleMax;

const nachher = schaleZerlegen(v, neu);
const vorher = schaleZerlegen(v, alt);
const ausd = (t: { min: Vec3; max: Vec3 }) => Math.max(...t.max.map((x, a) => x - t.min[a]));

// Alle Anforderungen an ein Ergebnis; wirft, wenn eine nicht stimmt
function pruefe(e: SchaleErgebnis, mitSplitterRegeln: boolean) {
  assert.deepEqual(e.fehler, []);
  // Fläche: Σ Stücke + entfallene winzige Splitter = Eingang (± 0,1 %)
  const summe = e.teile.reduce((s, t) => s + t.flaeche, 0);
  assert.ok(Math.abs(summe + e.flaeche.weggelassen - v.flaeche) <= 1e-3 * v.flaeche, `Σ ${summe} + ${e.flaeche.weggelassen} statt ${v.flaeche}`);
  // alle Stücke ins Bett (mit Zugabe)
  for (const t of e.teile) {
    assert.ok(passtGedreht(t.max.map((x, a) => x - t.min[a]), zelleMax), `Stück ${t.nr} passt nicht`);
    assert.ok(t.lage.passt);
  }
  // Schnittkanten deckungsgleich: jede Kante in einer Schnittebene genau zweimal (je Seite einmal)
  const zaehler = new Map<string, number>();
  for (const k of schnittKanten(e.teile, neu.schnitte)) {
    const s = k.map((p) => p.join(",")).sort().join("|");
    zaehler.set(s, (zaehler.get(s) ?? 0) + 1);
  }
  assert.ok(zaehler.size > 100, `${zaehler.size} Schnittkanten`);
  for (const [s, c] of zaehler) assert.equal(c, 2, `Schnittkante ${s} kommt ${c}× vor`);
  if (!mitSplitterRegeln) return;
  // Splitter sind weg: kein Stück unter 100 mm² oder 10 mm
  for (const t of e.teile) assert.ok(t.flaeche >= SCHALE_START.splitterFlaeche && ausd(t) >= SCHALE_START.splitterAusdehnung, `Stück ${t.nr} ist ein Splitter (${t.flaeche.toFixed(1)} mm²)`);
}

test("1. Aufbau: Stachel-Schulter hat die Hülle der Schale (gleiches Raster), angewachsene und freie Stacheln", () => {
  assert.deepEqual(neu.raster, planS.raster);
  assert.ok(neu.raster.every((x) => x >= 2), neu.raster.join("×"));
  assert.ok(angewachsen >= 12 && frei === 20, `${angewachsen} angewachsen, ${frei} frei`);
  assert.equal(alt.splitterWeg, false);
  assert.equal(neu.splitterWeg, true);
});

test("2. Vorher/nachher: weniger Stücke, keine Splitter mehr, Zählung stimmt", () => {
  const kleinV = vorher.teile.filter((t) => ausd(t) < SCHALE_START.kleinStueck).length;
  const splitV = vorher.teile.filter((t) => t.flaeche < SCHALE_START.splitterFlaeche || ausd(t) < SCHALE_START.splitterAusdehnung).length;
  console.log(`  vorher: ${vorher.teile.length} Stücke, davon ${kleinV} unter 50 mm, ${splitV} Splitter, ${vorher.warnungen.length} Warnungen`);
  console.log(`  nachher: ${nachher.teile.length} Stücke, ${nachher.zaehlung.klein} unter 50 mm, angehängt ${nachher.zaehlung.angehaengt}, weggelassen ${nachher.zaehlung.weggelassen}, ${nachher.warnungen.length} Meldung`);
  assert.ok(splitV >= angewachsen, `vorher ${splitV} Splitter`);
  assert.ok(nachher.teile.length < vorher.teile.length, "weniger Stücke");
  assert.ok(vorher.teile.length - nachher.teile.length >= angewachsen + frei, "mindestens je Splitter und je freiem Stachel eins weniger");
  assert.ok(nachher.zaehlung.angehaengt >= angewachsen, `${nachher.zaehlung.angehaengt} angehängt`);
  assert.equal(nachher.zaehlung.weggelassen, 0);
  assert.equal(nachher.zaehlung.stuecke, nachher.teile.length);
  assert.ok(nachher.zaehlung.klein < kleinV);
});

test("3. Freie Stacheln bleiben ganz (je ein Stück, nicht geschnitten)", () => {
  const ganz = nachher.teile.filter((t) => t.flaeche < 2000 && Math.abs(ausd(t) - 100) < 1e-3);
  assert.equal(ganz.length, frei, `${ganz.length} ganze freie Stacheln`);
  // vorher wurden sie an den Ebenen zerteilt: kein Stück mit voller Länge 100 mm
  assert.equal(vorher.teile.filter((t) => Math.abs(ausd(t) - 100) < 1e-3).length, 0);
});

test("4. Fläche gleich (± 0,1 %), alle Stücke ins Bett mit Zugabe, Schnittkanten deckungsgleich, keine Splitter", () => {
  pruefe(nachher, true);
  assert.ok(nachher.flaeche.ok);
  console.log(`  Σ Fläche ${nachher.flaeche.teile.toFixed(1)} mm² gegen ${v.flaeche.toFixed(1)} (Abweichung ${nachher.flaeche.abweichung.toExponential(2)})`);
});

test("5. Gegenprobe: das alte Verhalten (splitterWeg: false) fällt durch dieselben Splitter-Prüfungen", () => {
  pruefe(vorher, false); // Fläche, Bett und Kanten stimmen auch dort
  assert.throws(() => pruefe(vorher, true), /ist ein Splitter/);
});

test("6. Meldung: eine einzige Zeile in Alltagssprache mit den Zahlen", () => {
  assert.equal(nachher.warnungen.length, 1, nachher.warnungen.join(" · "));
  const m = nachher.warnungen[0];
  assert.match(m, new RegExp(`^${nachher.teile.length} Stücke`));
  assert.match(m, new RegExp(`${nachher.zaehlung.angehaengt} Splitter an Nachbarstücke angehängt`));
  // keine Einzelmeldung je Splitter
  assert.ok(!nachher.warnungen.some((w) => /^Stück \d+ ist ein Splitter/.test(w)));
});

// Seit dem Abschluss-Review: ein winziges LOSES Teil des Eingangs ist kein Schnittrest – es bleibt als eigenes Stück
// (Fall 9 prüft, dass echte Schnittreste weiter entfallen)
test("7. Winzige lose Teile des Eingangs bleiben (kein Splitter weggelassen), die Bilanz geht auf; ein loses, nicht winziges kleines Stück bleibt auch", () => {
  const winzig = stachel([0, 0, 50], 0, 4, 1); // ~ 10 mm², 4 mm lang: winzig
  const duenn = stachel([20, 0, 50], 0, 60, 1.4); // dünn, aber 60 mm lang: bleibt
  const pp = [...pos], ii = [...ix];
  for (const s of [winzig, duenn]) {
    const o = pp.length / 3;
    pp.push(...s.p);
    ii.push(...s.ix.map((i) => i + o));
  }
  const v2 = schaleVorbereiten({ positionen: Float32Array.from(pp), indizes: Uint32Array.from(ii) }, "mit winzig");
  const e = schaleZerlegen(v2, schalePlanen(v2, { bett: BETT }));
  assert.equal(e.zaehlung.weggelassen, 0);
  assert.equal(e.flaeche.weggelassen, 0);
  assert.ok(e.flaeche.ok, JSON.stringify(e.flaeche));
  assert.ok(Math.abs(e.flaeche.teile - v2.flaeche) <= 1e-3 * v2.flaeche);
  assert.doesNotMatch(e.warnungen.join(" "), /weggelassen/);
  assert.equal(e.teile.length, nachher.teile.length + 2, "der winzige und der 60-mm-Stachel bleiben als Stücke");
});

test("8. Viele Splitter (Stachelmodell): Anhängen wächst nicht quadratisch, Bilanz bleibt, Abbruch greift mittendrin", () => {
  // Rund 1500 angewachsene Stacheln, deren Spitzen knapp hinter einer Schnittebene enden → je ein Splitter
  const dicht = halbkugel(R, 240, 80); // gleiche Hülle, viele Punkte → viele Ansatzstellen
  const DP = dicht.positionen;
  const pp = Array.from(DP), ii = Array.from(dicht.indizes);
  let viele = 0;
  for (const a of [0, 1, 2])
    planS.schnitte[a].forEach((c) => {
      for (let i = 0; i < DP.length / 3 && viele < 6000; i += 1) {
        const q: Vec3 = [DP[3 * i], DP[3 * i + 1], DP[3 * i + 2]];
        if (q[a] < c - 40 || q[a] > c - 15) continue;
        const s = stachel(q, a, c + 1.5 - q[a], 1.2);
        const o = pp.length / 3;
        pp.push(...s.p);
        ii.push(...s.ix.map((j) => j + o));
        viele++;
      }
    });
  assert.ok(viele >= 1000, `${viele} Stacheln`);
  const v3 = schaleVorbereiten({ positionen: Float32Array.from(pp), indizes: Uint32Array.from(ii) }, "Stachelmodell");
  const plan3 = schalePlanen(v3, { bett: BETT });
  let aufrufe = 0;
  const t0 = performance.now();
  const e = schaleZerlegen(v3, plan3, { signal: { throwIfAborted: () => void aufrufe++ } as unknown as AbortSignal });
  const ms = performance.now() - t0;
  console.log(`  ${viele} Stacheln, ${e.zaehlung.angehaengt} Splitter angehängt, ${e.teile.length} Stücke, ${ms.toFixed(0)} ms`);
  assert.ok(e.zaehlung.angehaengt >= 500, `${e.zaehlung.angehaengt} angehängt`);
  assert.deepEqual(e.fehler, []);
  assert.ok(e.flaeche.ok, JSON.stringify(e.flaeche));
  for (const t of e.teile) assert.ok(t.lage.passt);
  assert.ok(ms < 3000, `Anhängen dauert ${ms.toFixed(0)} ms`); // quadratisch: vorher ein Vielfaches
  // Abbruch: das Anhängen prüft das Signal zwischendurch (nicht nur vor dem Zuschnitt)
  const nachZuschnitt = Math.ceil(v3.netz.indizes.length / 3 / SCHALE_START.stueck) + 1;
  assert.ok(aufrufe > nachZuschnitt + 3, `${aufrufe} Prüfungen`);
  let k = 0;
  assert.throws(() => schaleZerlegen(v3, plan3, { signal: { throwIfAborted: () => { if (++k > nachZuschnitt + 2) throw new Error("abgebrochen"); } } as unknown as AbortSignal }), /abgebrochen/);
});

test("9. Lose Niete an einer offenen Platte bleibt (auto und von Hand); ein echter Schnittrest, der nirgends mehr passt, entfällt", () => {
  // Platte 400 × 100 in z = 0 (Normale +Z) und eine lose, offene Pyramide 8 × 8 × 3 mm (≈ 80 mm²) daneben, Bett 220³
  const pp: number[] = [], ii: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    const o = pp.length / 3;
    pp.push(...a, ...b, ...c, ...d);
    ii.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  quad([0, 0, 0], [400, 0, 0], [400, 100, 0], [0, 100, 0]);
  const o = pp.length / 3, m = [100, 140, 3];
  pp.push(96, 136, 0, 104, 136, 0, 104, 144, 0, 96, 144, 0, ...m);
  ii.push(o, o + 1, o + 4, o + 1, o + 2, o + 4, o + 2, o + 3, o + 4, o + 3, o, o + 4);
  const v = schaleVorbereiten({ positionen: Float32Array.from(pp), indizes: Uint32Array.from(ii) }, "Platte mit Niete");
  for (const e of [schaleZerlegen(v, schalePlanen(v, { bett: BETT })), schaleZerlegen(v, schalePlanen(v, { bett: BETT, schnittart: "hand", schnitte: [[200], [], []] }))]) {
    assert.equal(e.zaehlung.weggelassen, 0, e.warnungen.join(" · "));
    assert.equal(e.flaeche.weggelassen, 0);
    assert.ok(e.flaeche.ok, JSON.stringify(e.flaeche));
    assert.equal(e.teile.length, 3, "zwei Plattenstücke und die Niete");
    assert.ok(e.teile.some((t) => t.max[2] === 3 && t.flaeche < SCHALE_START.splitterFlaeche), "die Niete ist ein eigenes Stück");
  }
  // Gegenprobe Schnittrest: ein langer, dünner Stachel steht auf der Platte (gemeinsamer Punkt) und ragt 0,5 mm über den
  // Schnitt z = h. Das untere Stück füllt das Bett in der Höhe genau (h = Zelle), angehängt passte es nicht mehr: Der
  // Rest hat eine Schnittkante, hängt an keinem anderen Splitter – er entfällt, gezählt.
  const zm = schalePlanen(v, { bett: BETT }).zelleMax, a = Math.min(zm[0], zm[1]), b = Math.max(zm[0], zm[1], zm[2]);
  const h = a - 0.25;
  const p2: number[] = [], i2: number[] = [];
  const quad2 = (q: number[][]) => {
    const o2 = p2.length / 3;
    for (const x of q) p2.push(...x);
    i2.push(o2, o2 + 1, o2 + 2, o2, o2 + 2, o2 + 3);
  };
  quad2([[0, 0, 0], [50, 0, 0], [50, 100, 0], [0, 100, 0]]);
  quad2([[50, 0, 0], [b, 0, 0], [b, 100, 0], [50, 100, 0]]);
  const s = stachel([50, 100, 0], 2, h + 0.5, 1); // Ring um (50, 100) – teilt den Punkt (50, 100, 0) mit der Platte
  const o2 = p2.length / 3;
  p2.push(...s.p);
  i2.push(...s.ix.map((j) => j + o2));
  const v2 = schaleVorbereiten({ positionen: Float32Array.from(p2), indizes: Uint32Array.from(i2) }, "Platte mit Stachel");
  const e2 = schaleZerlegen(v2, schalePlanen(v2, { bett: BETT, schnittart: "hand", schnitte: [[], [], [h]] }));
  assert.equal(e2.zaehlung.weggelassen, 1, e2.warnungen.join(" · "));
  assert.ok(e2.flaeche.weggelassen > 0 && e2.flaeche.weggelassen < 1, JSON.stringify(e2.flaeche));
  assert.ok(e2.flaeche.ok, JSON.stringify(e2.flaeche));
  assert.match(e2.warnungen.join(" "), /1 winziger Splitter weggelassen/);
});

console.log(`${n} Tests grün`);
