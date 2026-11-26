// STL-Zerleger (0.95) – Raster, Schnittflächen, Dübel,
// Drucklage, Kanäle über den Armierungs-Planer und die Bilanz. Sollwerte analytisch (Startwerte, druckerfrei):
//   Loch stehend D = 8 + 0,2 + 2·0,2 = 8,60 (rund) · liegend D = 8 + 0,1 + 2·0,2 = 8,50 (Tropfen)
//   Tropfenfläche (3π/4 + 1)·r² · Einführfase ∫₀^f π((r+f−t)² − r²) dt · Kegelspitze π r³/3
// Abnahme: Σ V(Teile) + Σ V(Kanäle) = V(Original) ± 1e-3·V, jedes Teil passt ins Bettmaß, Teile in Drucklage.
//   node scripts/zerleger-test.ts
import assert from "node:assert/strict";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { netzDienst } from "../src/netz/dienst.ts";
import { manifoldLaden } from "../src/netz/manifold.ts";
import { volumen as netzVolumen } from "../src/netz/netz.ts";
import { NetzFehler, type NetzDaten } from "../src/netz/typen.ts";
import { auflageFlaechen, mittelebeneUnten, schalenHinweis, schalenVereinen, teileAblegen, zerlegenRechnen } from "../src/zerleger/ausfuehren.ts";
import { duebelPole, duebelSetzen, duebelStufen, duennsteAchse, hauptachse2, passtGedreht, rasterPlanen, streckenAbstand, versetzteLagen, ZERLEGER_START, type ZerlegerEinstellungen, ZerlegerFehler, zerlegerPlanen, zerlegerVorbereiten } from "../src/zerleger/plan.ts";
import { stabZaehler } from "../src/zerleger/stab.ts";
import { HALBZEUGE } from "../src/daten/halbzeuge.ts";
import { rechteck, teil } from "../src/geometrie/kontur2d.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { ARMIERUNG_START, armierungPlanen, armierungVorbereiten, armierungZaehler, freiraumBei, freiraumFeld, sperrzone } from "../src/werkzeuge/armierung-plan.ts";
import { ausManifold } from "../src/netz/manifold.ts";
import { STARTWERTE } from "../src/daten/startwerte.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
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
const nahe = (ist: number, soll: number, tol: number, was = "") => assert.ok(Math.abs(ist - soll) <= tol, `${was}: ist ${ist}, soll ${soll} ± ${tol}`);
const M = await manifoldLaden();
const schnell = process.argv.includes("--schnell"); // ohne den Leistungsfall (Entwicklung)

// ── Netze von Hand ─────────────────────────────────────────────────────────────────────────────────────────
// Stab aus `teile` gleich langen Abschnitten entlang X (Ringe aus 4 Punkten), Windung nach außen
function stab(min: Vec3, max: Vec3, teile = 1): NetzDaten {
  const p: number[] = [], ix: number[] = [];
  for (let s = 0; s <= teile; s++) {
    const x = min[0] + ((max[0] - min[0]) * s) / teile;
    p.push(x, min[1], min[2], x, max[1], min[2], x, max[1], max[2], x, min[1], max[2]);
  }
  for (let s = 0; s < teile; s++)
    for (let k = 0; k < 4; k++) {
      const a = 4 * s + k, b = 4 * s + ((k + 1) % 4), c = b + 4, d = a + 4;
      ix.push(a, b, c, a, c, d);
    }
  const e = 4 * teile;
  ix.push(0, 2, 1, 0, 3, 2, e, e + 1, e + 2, e, e + 2, e + 3);
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
const quader = (min: Vec3, max: Vec3) => stab(min, max, 1);
// UV-Kugel um m, Radius R
function kugel(m: Vec3, R: number, nu = 64, nv = 32): NetzDaten {
  const p: number[] = [m[0], m[1], m[2] - R];
  for (let j = 1; j < nv; j++) {
    const th = -Math.PI / 2 + (Math.PI * j) / nv;
    for (let i = 0; i < nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      p.push(m[0] + R * Math.cos(th) * Math.cos(ph), m[1] + R * Math.cos(th) * Math.sin(ph), m[2] + R * Math.sin(th));
    }
  }
  p.push(m[0], m[1], m[2] + R);
  const ix: number[] = [];
  const v = (j: number, i: number) => 1 + (j - 1) * nu + (i % nu);
  const top = 1 + (nv - 1) * nu;
  for (let i = 0; i < nu; i++) ix.push(0, v(1, i + 1), v(1, i));
  for (let j = 1; j < nv - 1; j++) for (let i = 0; i < nu; i++) ix.push(v(j, i), v(j, i + 1), v(j + 1, i + 1), v(j, i), v(j + 1, i + 1), v(j + 1, i));
  for (let i = 0; i < nu; i++) ix.push(top, v(nv - 1, i), v(nv - 1, i + 1));
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
// Vereinigung achsgleicher Quader (manifold) als Netz
function quaderUnion(boxen: [Vec3, Vec3][]): NetzDaten {
  const ms = boxen.map(([a, b]) => M.Manifold.cube([b[0] - a[0], b[1] - a[1], b[2] - a[2]]).translate(a));
  const u = M.Manifold.union(ms);
  try {
    return ausManifold(u);
  } finally {
    for (const m of ms) m.delete();
    u.delete();
  }
}
// Hohlkasten (Wand w) aus zwei Quadern, innerer gewendet
function hohlkasten(min: Vec3, max: Vec3, w: number): NetzDaten {
  const a = quader(min, max), b = quader([min[0] + w, min[1] + w, min[2] + w], [max[0] - w, max[1] - w, max[2] - w]);
  const off = a.positionen.length / 3;
  const ib = Array.from(b.indizes);
  const inv: number[] = [];
  for (let i = 0; i < ib.length; i += 3) inv.push(ib[i] + off, ib[i + 2] + off, ib[i + 1] + off);
  return { positionen: Float32Array.from([...a.positionen, ...b.positionen]), indizes: Uint32Array.from([...a.indizes, ...inv]) };
}

// Analytische Kanalmaße (Startwerte, Ø8, Klebespalt 0,2)
const R_STEHEND = (8 + STARTWERTE.zugabe.loch + 2 * 0.2) / 2; // 4,30
const R_LIEGEND = (8 + STARTWERTE.spiel.bohrungLiegend + 2 * 0.2) / 2; // 4,25
const TROPFEN = (r: number, T: number) => ((3 * Math.PI) / 4 + 1) * r * r * T;
const RUND = (r: number, T: number, f: number, kegel: boolean) => Math.PI * r * r * T + Math.PI * (((r + f) ** 3 - r ** 3) / 3 - r * r * f) + (kegel ? (Math.PI * r ** 3) / 3 : 0);
const NUTZ: Vec3 = [240, 200, 210]; // Rand 5 je Seite in X/Y
// Loch-Radien je Ø (Klebespalt 0,2 bei allen Stäben) und Achteck-Fläche (Apothem r) des Stabkanals
const rStehend = (d: number) => (d + STARTWERTE.zugabe.loch + 2 * 0.2) / 2;
const rLiegend = (d: number) => (d + STARTWERTE.spiel.bohrungLiegend + 2 * 0.2) / 2;
const ACHTECK = (r: number) => 8 * Math.tan(Math.PI / 8) * r * r;
// Rinne in einer Fugenebene (Prüffund): Achteck plus Längsfase f = min(0,8; (√2 − 1)·r) – je Fuge zwei
// Dreiecke f² über den Seitenflächen des Achtecks (Sechseck (0, ±(r+f)) … geschnitten mit dem Achteck)
const FASE_L = (r: number) => Math.min(ARMIERUNG_START.fase, (Math.SQRT2 - 1) * r);
const RINNE = (r: number, fugen = 1) => ACHTECK(r) + fugen * 2 * FASE_L(r) ** 2;

// Prisma mit Profil (y, z, gegen den Uhrzeigersinn von +X gesehen), Stationen [x, Maßstab] – Windung nach außen
function loft(profil: [number, number][], stationen: [number, number][]): NetzDaten {
  const n = profil.length, p: number[] = [], ix: number[] = [];
  for (const [x, s] of stationen) for (const [y, z] of profil) p.push(x, y * s, z * s);
  for (let r = 0; r + 1 < stationen.length; r++)
    for (let k = 0; k < n; k++) {
      const a = n * r + k, b = n * r + ((k + 1) % n), c = b + n, d = a + n;
      ix.push(a, b, c, a, c, d);
    }
  const e = n * (stationen.length - 1);
  for (let k = 1; k + 1 < n; k++) ix.push(0, k + 1, k, e, e + k, e + k + 1);
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
// Synthetischer Rautenstab 1400 × 60 × 12: Rauten-Querschnitt (Mitte 12 dick, Schneiden 2), ab x = 1250 zur Spitze
// auf 1/10 verjüngt. A = 60·2 + 2·(60·5/2) = 420 mm²; V = 420·1250 + 420·150·(1 + 0,1 + 0,01)/3
const RAUTE: [number, number][] = [[-30, -1], [0, -6], [30, -1], [30, 1], [0, 6], [-30, 1]];
const rautenstab = () => loft(RAUTE, [[0, 1], [1250, 1], [1400, 0.1]]);
const V_RAUTENSTAB = 420 * 1250 + (420 * 150 * (1 + 0.1 + 0.01)) / 3;
const RAUTE_INNEN = 180 / Math.sqrt(925); // Innenkreis der Raute: Abstand Mitte – Schrägkante (0, 6)–(30, 1) = 5,918

function zerlegen(netz: NetzDaten, e: ZerlegerEinstellungen) {
  const v = zerlegerVorbereiten(netz, "Probe");
  const plan = zerlegerPlanen(v, e);
  return { v, plan, erg: zerlegenRechnen(M, netz, plan) };
}
function pruefeAbnahme(r: ReturnType<typeof zerlegen>, vKanal: number, was: string) {
  const V = netzVolumen(r.v.netz);
  const vTeile = r.erg.teile.reduce((s, t) => s + t.volumen, 0);
  // Bilanz gegen die eigene Analytik (nicht gegen das Ergebnis des Planers)
  assert.ok(Math.abs(V - vTeile - vKanal) <= 1e-3 * V, `${was}: Bilanz ${V} − ${vTeile} − ${vKanal} = ${V - vTeile - vKanal}`);
  assert.ok(r.erg.bilanz.ok, `${was}: Bilanz des Zerlegers`);
  for (const t of r.erg.teile) {
    assert.ok(t.lage.passt, `${was}: Teil ${t.nr} passt`);
    assert.ok(passtGedreht(t.lage.groesse, NUTZ) && t.lage.groesse.every((x, a) => x <= NUTZ[a] + 1e-6), `${was}: Teil ${t.nr} ${t.lage.groesse} in Drucklage ≤ ${NUTZ}`);
    assert.ok(t.volumen > 0);
  }
  assert.deepEqual(r.erg.fehler, [], `${was}: ${r.erg.fehler.join(" | ")}`);
}

await test("Startwerte: Bett 250 × 210 × 210 (generisch 0,4), Rand 5, Dübel Buche Ø8, Tiefe 2·d + 1,5", () => {
  assert.deepEqual([...ZERLEGER_START.bett], [250, 210, 210]);
  assert.equal(ZERLEGER_START.rand, 5);
  const p = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [100, 100, 100])), {});
  nahe(p.mass.stehend.D, 8.6, 1e-12, "D stehend");
  nahe(p.mass.liegend.D, 8.5, 1e-12, "D liegend");
  nahe(p.mass.tiefe, 17.5, 1e-12, "Tiefe");
  assert.deepEqual(p.nutz, NUTZ);
  assert.deepEqual(p.raster, [1, 1, 1]);
});

await test("Raster: kleinste Teilzahl, gedreht; zu kleines Bett meldet statt zu hängen", () => {
  assert.deepEqual(rasterPlanen([400, 100, 100], NUTZ), [2, 1, 1]);
  assert.deepEqual(rasterPlanen([200, 100, 50], NUTZ), [1, 1, 1]);
  // 600 × 300 × 250: Zellen müssen sortiert ≤ 200/210/240 → (3,2,2) = 12 ist die einzige Lösung mit 12 (von Hand geprüft)
  assert.deepEqual(rasterPlanen([600, 300, 250], NUTZ), [3, 2, 2]);
  // 250 hoch passt liegend: Zelle 230 × 100 × 250 → sortiert 100/230/250 > 240 → zwei Teile
  assert.deepEqual(rasterPlanen([230, 100, 250], NUTZ), [1, 1, 2]);
  assert.equal(rasterPlanen([4000, 4000, 4000], [10, 10, 10]), null);
  // Gleichstand (2 Teile, gleiche Schnittfläche 180²): weniger waagrechte Schnitte → senkrecht, Y vor X (zuerst gefunden)
  assert.deepEqual(rasterPlanen([180, 180, 180], [240, 200, 120], 500, 1), [1, 2, 1]);
  const t0 = performance.now();
  assert.throws(() => zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { bett: [5, 5, 5], rand: 0 }), ZerlegerFehler);
  assert.ok(performance.now() - t0 < 2000);
  assert.throws(() => zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { bett: [8, 8, 100], rand: 5 }), /Rand/);
});

await test("Dübel auf der Fläche: Streifen quer zur Hauptachse, Pole analytisch; zu schmal → keiner", () => {
  const k = teil(rechteck(0, 0, 100, 50));
  assert.deepEqual(hauptachse2(k).map((x) => Math.round(x * 1e9) / 1e9), [1, 0]);
  const r = duebelSetzen(k, 2, 9);
  assert.equal(r.punkte.length, 2);
  nahe(r.punkte[0][0], 25, 0.02, "u1");
  nahe(r.punkte[1][0], 75, 0.02, "u2");
  for (const q of r.punkte) nahe(q[1], 25, 0.02, "v");
  // 30 × 15: Innenkreis 7,5 < 9 → kein Dübel; 40 × 20 mit 2 Dübeln: Halbe 20 × 20 → 10 ≥ 9
  assert.equal(duebelSetzen(teil(rechteck(0, 0, 30, 15)), 2, 9).punkte.length, 0);
  assert.equal(duebelSetzen(teil(rechteck(0, 0, 40, 20)), 2, 9).punkte.length, 2);
  // 30 × 20: zwei gehen nicht (Halbe 15 × 20 → 7,5), einer schon (10)
  assert.equal(duebelSetzen(teil(rechteck(0, 0, 30, 20)), 2, 9).punkte.length, 1);
});

await test("Quader 400 × 100 × 100 ohne Kanäle: 2 Teile, Σ V = V exakt, Schnittflächen deckungsgleich, liegt auf der großen Seite", () => {
  const r = zerlegen(quader([0, 0, 0], [400, 100, 100]), { kanaele: "keine" });
  assert.deepEqual(r.plan.schnitte, [[200], [], []]);
  assert.equal(r.erg.teile.length, 2);
  pruefeAbnahme(r, 0, "ohne Kanäle");
  nahe(r.erg.teile.reduce((s, t) => s + t.volumen, 0), 4e6, 1e-9 * 4e6, "Σ V");
  const [a, b] = r.erg.teile;
  nahe(a.volumen, 2e6, 1e-6 * 2e6, "Teil 1");
  // Schnittflächen: +X von Teil 1 und −X von Teil 2, je 100 × 100
  const fa = auflageFlaechen(a.netz), fb = auflageFlaechen(b.netz);
  nahe(fa[5], 1e4, 1e-6, "Schnitt Teil 1");
  nahe(fb[4], 1e4, 1e-6, "Schnitt Teil 2");
  // Drucklage: Auflage 200 × 100 = 20 000 > Schnitt 10 000, Gleichstand −Z/+Z/±Y → −Z (ungedreht), Höhe 100
  for (const t of r.erg.teile) {
    assert.deepEqual(t.lage.unten, [0, 0, -1]);
    assert.deepEqual(t.lage.groesse, [200, 100, 100]);
  }
});

await test("Quader 400 × 100 × 100 mit Dübeln (Tiefe 20): 2 Dübel, liegend als Tropfen, Bilanz 4·(3π/4+1)·4,25²·20", () => {
  const r = zerlegen(quader([0, 0, 0], [400, 100, 100]), { tiefe: 20 });
  assert.equal(r.plan.duebel.length, 2);
  const pos = r.plan.duebel.map((d) => d.punkt).sort((p, q) => p[1] - q[1]);
  // Fläche 100 × 100 (y, z): Hauptachse fast rund → u = y, Streifen y 0–50 / 50–100 → Pole (25, 50) und (75, 50)
  for (const [p, y] of [[pos[0], 25], [pos[1], 75]] as const) {
    nahe(p[0], 200, 1e-9, "x");
    nahe(p[1], y, 0.02, "y");
    nahe(p[2], 50, 0.02, "z");
  }
  for (const d of r.plan.duebel) {
    assert.deepEqual(d.tiefe, [20, 20]);
    nahe(d.stift, 40 - 2 * 1.5, 1e-12, "Stift");
  }
  const soll = 4 * TROPFEN(R_LIEGEND, 20);
  nahe(soll, 4849.7, 0.1, "Sollwert von Hand");
  pruefeAbnahme(r, soll, "Dübel");
  for (const t of r.erg.teile) {
    assert.equal(t.loecher.length, 2);
    for (const l of t.loecher) {
      assert.equal(l.profil, "tropfen");
      nahe(l.D, 8.5, 1e-12, "D liegend");
    }
    // Polyholes sind höchstens um die Sehne größer: gemessen ≥ analytisch, ≤ +1 %
    assert.ok(t.kanalGemessen >= t.kanalAnalytisch * 0.999 && t.kanalGemessen <= t.kanalAnalytisch * 1.01, `${t.kanalGemessen} / ${t.kanalAnalytisch}`);
  }
});

await test("Kugel R 150: 8 Teile, Schnittfläche nach unten, stehende Löcher mit Fase (und Kegelspitze nach oben), liegende als Tropfen", () => {
  const netz = kugel([0, 0, 150], 150);
  const r = zerlegen(netz, {});
  assert.deepEqual(r.plan.raster, [2, 2, 2]);
  assert.equal(r.erg.teile.length, 8);
  // 3 Ebenen × 4 Viertelscheiben × 2 Dübel, alle 17,5 tief (Kugel tief genug)
  assert.equal(r.plan.duebel.length, 24);
  for (const d of r.plan.duebel) assert.deepEqual(d.tiefe, [17.5, 17.5]);
  // Jedes Achtel hat drei (fast) gleich große ebene Schnittflächen und sonst keine Auflage: es liegt auf einer davon
  let soll = 0;
  for (const t of r.erg.teile) {
    assert.ok(t.lage.flaeche > 0.2 * Math.PI * 150 * 150, `Teil ${t.nr} liegt auf einer Schnittfläche (${t.lage.flaeche})`);
    for (const l of t.loecher) {
      const d = r.plan.duebel[l.duebel - 1];
      const aussen = l.seite === 0 ? 1 : -1; // Flächennormale der Schnittfläche entlang der Dübelachse (Seite 0: +)
      const steht = d.achse === t.lage.unten.findIndex((x) => x !== 0);
      const nachOben = steht && aussen === t.lage.unten[d.achse]; // Fläche liegt auf dem Bett → Loch zeigt nach oben
      assert.equal(l.profil, steht ? "rund" : "tropfen");
      soll += steht ? RUND(R_STEHEND, 17.5, ZERLEGER_START.fase, nachOben) : TROPFEN(R_LIEGEND, 17.5);
    }
  }
  assert.equal(r.erg.teile.reduce((s, t) => s + t.loecher.length, 0), 48);
  pruefeAbnahme(r, soll, "Kugel");
});

await test("Teile in Drucklage abgelegt: z-min 0, Maße wie die Drucklage, um die Mitte des Originals", () => {
  const r = zerlegen(quader([0, 0, 0], [400, 100, 100]), { kanaele: "keine" });
  const m = teileAblegen(r.erg.teile, "drucklage", [200, 50, 0]);
  let min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  r.erg.teile.forEach((t, i) => {
    const P = t.netz.positionen;
    const lmin: Vec3 = [Infinity, Infinity, Infinity], lmax: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < P.length; k += 3) {
      const q = anwenden(m[i], [P[k], P[k + 1], P[k + 2]]);
      for (let a = 0; a < 3; a++) (lmin[a] = Math.min(lmin[a], q[a])), (lmax[a] = Math.max(lmax[a], q[a]));
    }
    nahe(lmin[2], 0, 1e-9, "z-min");
    for (let a = 0; a < 3; a++) nahe(lmax[a] - lmin[a], t.lage.groesse[a], 1e-6, "Maß");
    min = min.map((x, a) => Math.min(x, lmin[a])) as Vec3;
    max = max.map((x, a) => Math.max(x, lmax[a])) as Vec3;
  });
  // Reihe ≤ 300: 200 + 6 + 200 > 300 → zwei Reihen à 100 tief, Abstand 6 → Hülle 200 × 206, Mitte (200, 50)
  nahe(max[0] - min[0], 200, 1e-9, "Breite");
  nahe(max[1] - min[1], 206, 1e-9, "Tiefe");
  nahe((min[0] + max[0]) / 2, 200, 1e-9, "Mitte x");
  nahe((min[1] + max[1]) / 2, 50, 1e-9, "Mitte y");
  assert.deepEqual(teileAblegen(r.erg.teile, "zusammen", [0, 0, 0])[0], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
});

await test("Schnitte von Hand: zu große Zelle ist ein Fehler; Ebene mit Netzpunkten rückt um 0,05 mm", () => {
  const v = zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100]));
  const p = zerlegerPlanen(v, { schnittart: "hand", schnitte: [[150], [], []], kanaele: "keine" });
  assert.equal(p.ok, false);
  assert.match(p.fehler[0], /Zelle 2 \(250 × 100 × 100 mm\)/);
  const q = zerlegerPlanen(v, { schnittart: "hand", schnitte: [[-5, 180, 220, 900], [], []], kanaele: "keine" });
  assert.deepEqual(q.schnitte[0], [180, 220]);
  assert.ok(q.ok && q.hinweise.some((h) => /außerhalb/.test(h)));
  // Stab mit Ring bei x = 200: der Auto-Schnitt rückt auf 200,05 (Hinweis), Bilanz bleibt exakt
  const r = zerlegen(stab([0, 0, 0], [400, 100, 100], 2), { kanaele: "keine" });
  nahe(r.plan.schnitte[0][0], 200.05, 1e-9, "verschoben");
  assert.ok(r.plan.hinweise.some((h) => /verschoben/.test(h)));
  pruefeAbnahme(r, 0, "verschoben");
});

// Entscheidung zur Alltagssprache: Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“
await test("Meldungen der Planung: leeres, nicht geschlossenes Netz und Schnitt außerhalb – die Werkstatt sagt „Netz“ wie bisher, „Geführt“ „STL-Teil“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const leer: NetzDaten = { positionen: new Float32Array(0), indizes: new Uint32Array(0) };
  const q = quader([0, 0, 0], [100, 100, 100]);
  const innen = { positionen: q.positionen, indizes: new Uint32Array(q.indizes) };
  for (let t = 0; t < innen.indizes.length; t += 3) [innen.indizes[t + 1], innen.indizes[t + 2]] = [innen.indizes[t + 2], innen.indizes[t + 1]];
  const text = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      assert.ok(e instanceof ZerlegerFehler, String(e));
      return e.message;
    }
    return assert.fail("hätte werfen müssen");
  };
  const ausserhalb = (schnitte: number[]) => zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { schnittart: "hand", schnitte: [schnitte, [], []], kanaele: "keine" }).hinweise.filter((h) => /außerhalb/.test(h));
  try {
    anordnungSetzen("werkstatt");
    assert.equal(text(() => zerlegerVorbereiten(leer)), "Das Netz ist leer");
    assert.equal(text(() => zerlegerVorbereiten(innen, "Probe")), "„Probe“ hat kein positives Volumen – erst „Netz reparieren“");
    assert.equal(text(() => zerlegerVorbereiten(innen)), "„Netz“ hat kein positives Volumen – erst „Netz reparieren“", "Name ohne Angabe");
    assert.deepEqual(ausserhalb([-5, 180, 220, 900]), ["2 Schnitte quer zu X liegen außerhalb des Netzes (0 … 400) und entfallen"]);
    assert.deepEqual(ausserhalb([-5, 180]), ["1 Schnitt quer zu X liegt außerhalb des Netzes (0 … 400) und entfällt"]);
    anordnungSetzen("gefuehrt");
    assert.equal(text(() => zerlegerVorbereiten(leer)), "Das STL-Teil ist leer");
    assert.equal(text(() => zerlegerVorbereiten(innen, "Probe")), "„Probe“ hat kein positives Volumen – erst das STL-Teil reparieren");
    assert.equal(text(() => zerlegerVorbereiten(innen)), "„STL-Teil“ hat kein positives Volumen – erst das STL-Teil reparieren", "Name ohne Angabe");
    assert.deepEqual(ausserhalb([-5, 180, 220, 900]), ["2 Schnitte quer zu X liegen außerhalb des STL-Teils (0 … 400) und entfallen"]);
    assert.deepEqual(ausserhalb([-5, 180]), ["1 Schnitt quer zu X liegt außerhalb des STL-Teils (0 … 400) und entfällt"]);
  } finally {
    anordnungSetzen("werkstatt");
  }
});

await test("Sperrzone (Stabkanal der Armierung) hält Dübel fern; dünne Wand → Warnung statt Dübel", () => {
  const v = zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100]));
  const zone = { von: [0, 50, 50] as Vec3, bis: [400, 50, 50] as Vec3, radius: 30 };
  const p = zerlegerPlanen(v, { sperrzonen: [zone] });
  assert.ok(p.duebel.length > 0);
  for (const d of p.duebel) assert.ok(streckenAbstand(d.punkt, zone.von, zone.bis) - zone.radius >= p.mass.rAussen - 1e-6, `Dübel ${d.nr} in der Sperrzone`);
  const h = zerlegerPlanen(zerlegerVorbereiten(hohlkasten([0, 0, 0], [400, 100, 100], 3)), {});
  assert.equal(h.duebel.length, 0);
  assert.ok(h.warnungen.some((w) => /zu schmal für einen Dübel/.test(w)), h.warnungen.join(" | "));
  // Ohne Dübel zerlegt: der Hohlkasten zerfällt in 2 Teile mit je einem Körper, Bilanz exakt
  const r = zerlegen(hohlkasten([0, 0, 0], [400, 100, 100], 3), {});
  assert.equal(r.erg.teile.length, 2);
  pruefeAbnahme(r, 0, "Hohlkasten");
});

await test("Kurze Zelle begrenzt die Lochtiefe; zu flach → Dübel entfällt", () => {
  // 245 lang > 240 → 2 Teile à 122,5; die Tiefe 17,5 bleibt (Grenze (122,5 − 3) − 4,3 ≫ 17,5)
  const a = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [245, 100, 100])), {});
  for (const d of a.duebel) assert.deepEqual(d.tiefe, [17.5, 17.5]);
  // Schnitte von Hand bei 10 und 390: Randstücke 10 lang → Grenze 10 − 3 − Kegel 4,3 < 9,5 → Dübel entfallen
  // (ohne Ø-Stufen – mit ihnen weicht die Fläche auf einen kleineren Ø aus, siehe unten)
  const b = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { schnittart: "hand", schnitte: [[10, 200, 390], [], []], stufen: false });
  assert.ok(b.warnungen.filter((w) => /entfällt/.test(w)).length >= 4, b.warnungen.join(" | "));
  assert.equal(b.duebel.filter((d) => d.lage === 200).length, 2);
  // Mit Ø-Stufen (Vorgabe): Buche Ø6 (Loch 6,6 > 5 → Kegel 3,3) hat 10 − 3 − 3,3 = 3,7 < 6 + 1,5; CFK Ø4 (Loch 4,6 endet
  // flach) hat 10 − 3 = 7 ≥ 4 + 1,5 → je Randfläche 2 × Ø4, ins Randstück 7 tief, ins Mittelstück 2·4 + 1,5 = 9,5
  const c = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { schnittart: "hand", schnitte: [[10, 200, 390], [], []] });
  assert.deepEqual(c.stufen.map((m) => m.halbzeug.id), ["buche-8", "buche-6", "cfk-4", "cfk-3"]);
  for (const lage of [10, 390]) {
    const am = c.duebel.filter((d) => d.lage === lage);
    assert.equal(am.length, 2, `Fläche bei ${lage}`);
    for (const d of am) {
      assert.equal(c.stufen[d.stufe].halbzeug.id, "cfk-4");
      assert.equal(d.d, 4);
      // die Freiraum-Stationen enden auf der Stirnfläche (Halbieren bis 0,02 mm, wie bei der Stufe)
      nahe(d.tiefe[lage === 10 ? 0 : 1], 7, 0.03, "ins Randstück");
      assert.ok(d.tiefe[lage === 10 ? 0 : 1] <= 7 + 1e-9);
      nahe(d.tiefe[lage === 10 ? 1 : 0], 9.5, 1e-9, "ins Mittelstück");
    }
  }
  assert.equal(c.duebel.filter((d) => d.lage === 200 && d.d === 8).length, 2);
  assert.equal(c.hinweise.filter((h) => /bekam CFK-Stab Ø4 statt Buche Ø8 – Loch zu flach/.test(h)).length, 2, c.hinweise.join(" | "));
  assert.ok(c.hinweise.some((h) => /^6 Dübel – 2 × Buche Ø8: 2 × 32 mm – Loch Ø 8,6 stehend \/ 8,5 liegend .* · 4 × CFK-Stab Ø4: 4 × 13,5 mm – Loch Ø 4,6 stehend \/ 4,5 liegend/.test(h)), c.hinweise.join(" | "));
});

await test("Würfel 180, Schnitt von Hand bei z = 90: stehende Löcher, unten ohne / oben mit Kegelspitze", () => {
  const r = zerlegen(quader([0, 0, 0], [180, 180, 180]), { schnittart: "hand", schnitte: [[], [], [90]] });
  assert.equal(r.erg.teile.length, 2);
  // Fläche 180 × 180 (x, y): rund → Streifen in x 0–90 / 90–180 → Pole (45, 90) und (135, 90)
  const pos = r.plan.duebel.map((d) => d.punkt).sort((p, q) => p[0] - q[0]);
  assert.equal(pos.length, 2);
  for (const [p, x] of [[pos[0], 45], [pos[1], 135]] as const) {
    nahe(p[0], x, 0.02, "x");
    nahe(p[1], 90, 0.02, "y");
    nahe(p[2], 90, 1e-9, "z");
  }
  // Auflage −Z = +Z = 32 400 > Seiten 16 200 → beide ungedreht auf −Z: unten Loch von oben (kein Kegel), oben Loch vom Bett
  for (const t of r.erg.teile) {
    assert.deepEqual(t.lage.unten, [0, 0, -1]);
    for (const l of t.loecher) {
      assert.equal(l.profil, "rund");
      nahe(l.D, 8.6, 1e-12, "D stehend");
    }
  }
  const f = ZERLEGER_START.fase;
  const soll = 2 * RUND(R_STEHEND, 17.5, f, false) + 2 * RUND(R_STEHEND, 17.5, f, true);
  nahe(soll, 4 * (Math.PI * 4.3 ** 2 * 17.5 + Math.PI * (5.1 ** 3 / 3 - 4.3 ** 3 / 3 - 4.3 ** 2 * 0.8)) + 2 * (Math.PI * 4.3 ** 3) / 3, 1e-9, "Sollwert ausgeschrieben");
  pruefeAbnahme(r, soll, "Würfel");
});

await test("U-Profil: oberhalb des Schnitts zwei Schenkel in einer Zelle → zwei Teile, je 2 Dübel (liegend als Tropfen)", () => {
  // Boden 200 × 100 × 50, Schenkel 40 breit bis z = 300; Schnitt von Hand bei z = 150
  const netz = quaderUnion([[[0, 0, 0], [200, 100, 50]], [[0, 0, 50], [40, 100, 300]], [[160, 0, 50], [200, 100, 300]]]);
  nahe(netzVolumen(netz), 200 * 100 * 50 + 2 * 40 * 100 * 250, 1e-3, "V(U)");
  const r = zerlegen(netz, { schnittart: "hand", schnitte: [[], [], [150]] });
  assert.equal(r.erg.teile.length, 3);
  const oben = r.erg.teile.filter((t) => t.zelle === 1);
  assert.equal(oben.length, 2);
  const fl = r.plan.flaechen[0];
  assert.equal(fl.inseln, 2);
  nahe(fl.flaeche, 2 * 40 * 100, 1e-6, "Schnittfläche");
  // Schenkel 40 × 100: Hauptachse y → Streifen y 0–50 / 50–100, Pole (20 | 180, 25 | 75)
  assert.equal(r.plan.duebel.length, 4);
  for (const d of r.plan.duebel) {
    assert.ok([20, 180].some((x) => Math.abs(d.punkt[0] - x) < 0.02) && [25, 75].some((y) => Math.abs(d.punkt[1] - y) < 0.02), String(d.punkt));
    assert.deepEqual(d.tiefe, [17.5, 17.5]);
  }
  // Schenkel 40 × 100 × 150 liegen auf der 100 × 150-Seite (Loch waagrecht → Tropfen); der U-Rest steht auf dem Boden
  for (const t of oben) {
    assert.equal(Math.abs(t.lage.unten[0]), 1);
    assert.equal(t.loecher.length, 2);
    for (const l of t.loecher) assert.equal(l.profil, "tropfen");
  }
  const unten = r.erg.teile.find((t) => t.zelle === 0)!;
  assert.deepEqual(unten.lage.unten, [0, 0, -1]);
  assert.equal(unten.loecher.length, 4);
  const soll = 4 * RUND(R_STEHEND, 17.5, ZERLEGER_START.fase, false) + 4 * TROPFEN(R_LIEGEND, 17.5);
  pruefeAbnahme(r, soll, "U-Profil");
});

await test("Stufe 20 mm hinter dem Schnitt begrenzt die Lochtiefe: 20 − w − Kegel = 12,7", () => {
  // x 0–220 voll 100 × 100, dahinter nur z 0–40; Schnitt bei 200, Dübel auf z = 50 laufen nach 20 mm ins Leere
  const netz = quaderUnion([[[0, 0, 0], [220, 100, 100]], [[220, 0, 0], [400, 100, 40]]]);
  const r = zerlegen(netz, {});
  assert.deepEqual(r.plan.schnitte, [[200], [], []]);
  assert.equal(r.plan.duebel.length, 2);
  const soll = 20 - ZERLEGER_START.wand - R_STEHEND; // Ende samt (schlimmster) Kegelspitze w vor der Stufe
  for (const d of r.plan.duebel) {
    nahe(d.tiefe[0], 17.5, 1e-12, "links");
    nahe(d.tiefe[1], soll, 0.03, "rechts");
    assert.ok(d.tiefe[1] <= soll + 1e-9);
  }
  // beide Teile stehen auf −Z, Löcher waagrecht → Tropfen
  const T = r.plan.duebel[0].tiefe[1];
  pruefeAbnahme(r, 2 * TROPFEN(R_LIEGEND, 17.5) + 2 * TROPFEN(R_LIEGEND, T), "Stufe");
  // Ohne die Stufe (voller Quader) bleibt es bei 17,5
  for (const d of zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), {}).duebel) assert.deepEqual(d.tiefe, [17.5, 17.5]);
});

await test("Sperrzone aus armierungPlanen (Stabkanal CFK Ø8 längs): Dübel weichen aus, Abstand ≥ Zone + R", () => {
  const netz = quader([0, 0, 0], [400, 40, 40]);
  const arm = armierungPlanen(armierungVorbereiten([{ id: "a", name: "Stab", netz }]), {});
  const zonen = sperrzone(arm);
  assert.equal(zonen.length, 1);
  const z = zonen[0];
  // Achse längs X durch die Mitte (y = z = 20)
  for (const p of [z.von, z.bis]) {
    nahe(p[1], 20, 0.05, "y");
    nahe(p[2], 20, 0.05, "z");
  }
  assert.ok(z.radius > arm.mass.r + arm.w - 1e-9);
  const v = zerlegerVorbereiten(netz);
  // Zone (Armierung): max(Achteck-Umkreis 4,3/cos 22,5° = 4,65; Rinne 4,3 + 1;
  // Fase 4,3 + 0,8 + Überstand 0,5) + w 3 = 8,6
  nahe(z.radius, Math.max(4.3 / Math.cos(Math.PI / 8), 4.3 + 1, 4.3 + 0.8 + 0.5) + 3, 1e-9, "Zonenradius");
  const ohne = zerlegerPlanen(v, {});
  // Streifen 20 × 40 (y): Pole (10 | 30, 20) – Abstand 10 zur Achse < 8,6 + 6,01 → mit Zone in die Ecken (z ≠ 20)
  assert.deepEqual(ohne.duebel.map((d) => d.punkt.map((x) => Math.round(x * 100) / 100)), [[200, 10, 20], [200, 30, 20]]);
  const mit = zerlegerPlanen(v, { sperrzonen: zonen });
  assert.equal(mit.duebel.length, 2);
  for (const d of mit.duebel) assert.ok(Math.abs(d.punkt[2] - 20) > 5, String(d.punkt));
  for (const d of mit.duebel) assert.ok(streckenAbstand(d.punkt, z.von, z.bis) >= z.radius + mit.mass.rAussen - 0.02, `Dübel ${d.nr} zu nah am Stabkanal`);
  // Zerlegen mit Zone: Bilanz hält
  const r = { v, plan: mit, erg: zerlegenRechnen(M, netz, mit) };
  pruefeAbnahme(r, mit.duebel.length * 2 * TROPFEN(R_LIEGEND, 17.5), "Sperrzone");
});

await test("Armierungs-Planer: freiraumFeld (ein Schnitt je Ebene) = freiraumBei je Punkt", () => {
  const v = zerlegerVorbereiten(kugel([0, 0, 150], 150, 48, 24));
  const f = freiraumFeld(v.vorb, [10, 0, 0], [1, 0, 0]);
  for (const q of [[10, 0, 150], [10, 40, 120], [10, -90, 60], [10, 200, 150]] as Vec3[]) nahe(f(q), freiraumBei(v.vorb, q, [1, 0, 0]), 1e-9, `Punkt ${q}`);
  nahe(f([10, 0, 150]), 150 * Math.cos(Math.asin(10 / 150)), 1, "Mitte ≈ Kreisradius im Schnitt");
});

await test("Bestimmt: gleiche Eingabe → gleicher Plan und gleiche Teile", () => {
  const netz = kugel([0, 0, 150], 150, 32, 16);
  const a = zerlegen(netz, {}), b = zerlegen(netz, {});
  assert.equal(JSON.stringify(a.plan.duebel), JSON.stringify(b.plan.duebel));
  assert.deepEqual(a.erg.teile.map((t) => t.volumen), b.erg.teile.map((t) => t.volumen));
});

await test("Netz-Kern-Anfrage „zerlegen“ (Worker-Logik, hier direkt): gleiche Teile wie die Rechnung", async () => {
  const { netzDienst } = await import("../src/netz/dienst.ts");
  const netz = quader([0, 0, 0], [400, 100, 100]);
  const plan = zerlegerPlanen(zerlegerVorbereiten(netz), { tiefe: 20 });
  const r = await netzDienst().anfrage("zerlegen", { netz, plan });
  assert.equal(r.teile.length, 2);
  assert.ok(r.bilanz.ok);
  nahe(r.bilanz.original - r.bilanz.teile, 4 * TROPFEN(R_LIEGEND, 20), 0.01 * 4 * TROPFEN(R_LIEGEND, 20), "Kanäle");
  const ab = new AbortController();
  ab.abort();
  await assert.rejects(netzDienst().anfrage("zerlegen", { netz, plan }, { signal: ab.signal }), /Abgebrochen/);
});

await test("Eingeschlossener Hohlraum neben der Schnittebene bleibt erhalten: Σ V = V − 10³ exakt", () => {
  // Quader 400 × 100 × 100 mit Hohlraum 10³ bei x 50–60 (nur in Teil 1); die Hohlraumhülle zerfällt beim decompose
  const a = M.Manifold.cube([400, 100, 100]), b = M.Manifold.cube([10, 10, 10]).translate([50, 45, 45]), d = M.Manifold.difference([a, b]);
  const netz = ausManifold(d);
  for (const m of [a, b, d]) m.delete();
  nahe(netzVolumen(netz), 4e6 - 1000, 1e-6, "V(Original)");
  const r = zerlegen(netz, { kanaele: "keine" });
  assert.equal(r.erg.teile.length, 2);
  const [t1, t2] = [...r.erg.teile].sort((x, y) => x.min[0] - y.min[0]);
  nahe(t1.volumen, 2e6 - 1000, 1e-6, "Teil mit Hohlraum");
  nahe(t2.volumen, 2e6, 1e-6, "Teil ohne");
  nahe(r.erg.bilanz.abweichung, 0, 1e-6, "Bilanz exakt");
  pruefeAbnahme(r, 0, "Hohlraum");
  // Mit Dübeln: der Hohlraum bleibt, das Teil gilt als ein Körper (Hohlraumhülle zählt nicht als Stück)
  const k = zerlegen(netz, { tiefe: 20 });
  assert.deepEqual(k.erg.fehler, []);
  pruefeAbnahme(k, 4 * TROPFEN(R_LIEGEND, 20), "Hohlraum mit Dübeln");
});

await test("Schnitte von Hand dicht beieinander: zusammengefasst, Verschieben behält die Reihenfolge", () => {
  // Stab mit Ring bei x = 200: [200, 200,02] → 200,02 entfällt (näher als 1 mm), 200 rückt auf 200,05
  const v = zerlegerVorbereiten(stab([0, 0, 0], [400, 100, 100], 2));
  const p = zerlegerPlanen(v, { schnittart: "hand", schnitte: [[200, 200.02], [], []], kanaele: "keine" });
  assert.deepEqual(p.schnitte[0], [200.05]);
  assert.ok(p.hinweise.some((h) => /entfällt/.test(h)) && p.hinweise.some((h) => /verschoben/.test(h)), p.hinweise.join(" | "));
  // [199,97, 200]: zusammengefasst auf 199,97 (dort keine Netzpunkte) – keine negative Zelle
  const q = zerlegerPlanen(v, { schnittart: "hand", schnitte: [[199.97, 200], [], []], kanaele: "keine" });
  assert.deepEqual(q.schnitte[0], [199.97]);
  // [200, 201]: 200 rückt nur nach oben bis vor 201 → 200,05; Zellen aufsteigend, 3 Teile
  const r = zerlegen(stab([0, 0, 0], [400, 100, 100], 2), { schnittart: "hand", schnitte: [[100, 200, 201], [], []], kanaele: "keine" });
  assert.deepEqual(r.plan.schnitte[0], [100, 200.05, 201]);
  for (const z of r.plan.zellen) assert.ok(z.max[0] > z.min[0]);
  assert.equal(r.erg.teile.length, 4);
  pruefeAbnahme(r, 0, "dicht");
});

await test("Befehl-Helfer: Weltnetz (Platzierung, Spiegelung wendet), Schnittlagen lesen, Sperrzonen aus Armierungs-Platzhaltern", async () => {
  const { weltNetz, lagenLesen, sperrzonenAusSzene, DUEBEL_IDS, mittelebeneAus } = await import("../src/zerleger/befehl.ts");
  assert.deepEqual((["aus", "auto", "x", "y", "z"] as const).map(mittelebeneAus), ["aus", "auto", 0, 1, 2]);
  const { leereSzene, mitObjekt } = await import("../src/szene/szene.ts");
  const q = quader([0, 0, 0], [10, 20, 30]);
  // verschoben um (100, 0, 5): Volumen gleich, Hülle verschoben
  const w = weltNetz(q, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 5, 1]);
  nahe(netzVolumen(w), 6000, 1e-6, "verschoben");
  assert.equal(w.positionen[0], 100);
  // gespiegelt an X: Windung gewendet → Volumen bleibt positiv
  const s = weltNetz(q, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  nahe(netzVolumen(s), 6000, 1e-6, "gespiegelt");
  assert.deepEqual(lagenLesen("150; 300"), [150, 300]);
  assert.deepEqual(lagenLesen(" 150,5  200 "), [150.5, 200]);
  assert.deepEqual(lagenLesen(""), []);
  assert.equal(lagenLesen("150; x"), null);
  assert.ok(DUEBEL_IDS.includes("buche-8") && DUEBEL_IDS.includes("cfk-4") && !DUEBEL_IDS.includes("m8") && !DUEBEL_IDS.includes("cfk-rohr-10x8"));
  // Platzhalter-Stab „armierungsstab“: Ø8, D 8,6, w 3, von x = 10 über 380 mm → Zone 10 − 8,6 … 390 + 8,6, R 4,3·√2 + 3
  const stab = {
    id: "s1", name: "Stab", art: "koerper", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: false, flaechenFarben: [],
    erzeuger: { art: "armierungsstab", version: 1, parameter: { start: [10, 50, 50], richtung: [1, 0, 0], laenge: 380, D: 8.6, w: 3 } },
  };
  const z = sperrzonenAusSzene(mitObjekt(leereSzene(), stab as never));
  assert.equal(z.length, 1);
  nahe(z[0].von[0], 10 - 8.6, 1e-9, "von");
  nahe(z[0].bis[0], 390 + 8.6, 1e-9, "bis");
  nahe(z[0].radius, 4.3 * Math.SQRT2 + 3, 1e-9, "Radius");
  // Dübel auf der Fläche 100 × 100 weichen der Zone aus
  const p = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { sperrzonen: z });
  for (const d of p.duebel) assert.ok(streckenAbstand(d.punkt, z[0].von, z[0].bis) >= z[0].radius + p.mass.rAussen - 0.02);
});

// Kanalvolumen aller Löcher analytisch aus Ø-Stufe, Tiefe und Drucklage (wie im Kugel-Test): stehend rund mit Fase
// (Kegelspitze nur nach oben und bei Loch-Ø > 5), liegend Tropfen
function sollKanaele(r: ReturnType<typeof zerlegen>): number {
  let soll = 0;
  for (const t of r.erg.teile)
    for (const l of t.loecher) {
      const d = r.plan.duebel[l.duebel - 1];
      const aussen = l.seite === 0 ? 1 : -1;
      const steht = d.achse === t.lage.unten.findIndex((x) => x !== 0);
      const nachOben = steht && aussen === t.lage.unten[d.achse];
      const T = d.tiefe[l.seite];
      soll += steht ? RUND(rStehend(d.d), T, ZERLEGER_START.fase, nachOben && 2 * rStehend(d.d) > ZERLEGER_START.kegelAb) : TROPFEN(rLiegend(d.d), T);
    }
  return soll;
}
// Kein Dübel in einer zu schmalen Fläche: jeder liegt mindestens R + w seiner Stufe vom Rand
function keinerZuSchmal(r: ReturnType<typeof zerlegen>) {
  for (const d of r.plan.duebel) {
    const m = r.plan.stufen[d.stufe];
    assert.ok(d.frei >= m.rAussen + m.w - 0.02, `Dübel ${d.nr} Ø${d.d}: frei ${d.frei} < ${m.rAussen + m.w}`);
  }
}

await test("Ø-Stufen (1.1): kleinere Stäbe aus dem Katalog, gleicher Werkstoff zuerst; kleine Löcher enden flach", () => {
  for (const id of ["cfk-3", "cfk-4", "buche-6"]) assert.equal(HALBZEUGE[id].art, "stab", id);
  assert.deepEqual(duebelStufen({}).map((m) => m.halbzeug.id), ["buche-8", "buche-6", "cfk-4", "cfk-3"]);
  assert.deepEqual(duebelStufen({ halbzeug: "cfk-10" }).map((m) => m.halbzeug.id), ["cfk-10", "cfk-8", "cfk-6", "cfk-4", "cfk-3"]);
  // Alu Ø6 gibt es nicht → der erste Ø6 im Katalog (CFK)
  assert.deepEqual(duebelStufen({ halbzeug: "alu-10" }).map((m) => m.halbzeug.id), ["alu-10", "alu-8", "cfk-6", "cfk-4", "cfk-3"]);
  assert.deepEqual(duebelStufen({ stufen: false }).map((m) => m.halbzeug.id), ["buche-8"]);
  // Gemessener Ø gilt nur für die erste Stufe, die kleineren rechnen mit Nennmaß und Auto-Tiefe 2·d + 1,5
  const s = duebelStufen({ d: 7.8, tiefe: 30 });
  assert.equal(s[0].d, 7.8);
  assert.equal(s[0].tiefe, 30);
  assert.deepEqual(s.slice(1).map((m) => [m.d, m.tiefe]), [[6, 13.5], [4, 9.5], [3, 7.5]]);
  // Kegelspitze nur bei Loch-Ø > 5: Ø4 → 4,6 flach, Ø6 → 6,6 mit Spitze
  assert.deepEqual(s.map((m) => m.kegelende), [true, true, false, false]);
  nahe(s[2].stehend.D, 4.6, 1e-12, "Ø4 stehend");
  assert.equal(duennsteAchse([1400, 60, 12]), 2);
  assert.equal(duennsteAchse([10, 60, 12]), 0);
  assert.equal(duennsteAchse([100, 100, 100]), 2);
  assert.deepEqual(versetzteLagen(0, [100, 200], 300), [50, 150, 250]);
  assert.deepEqual(versetzteLagen(0, [], 300), []);
  assert.throws(() => zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [10, 10, 10])), { mittelebene: "quer" as never }), ZerlegerFehler);
  assert.throws(() => zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [10, 10, 10])), { stab: "m8" }), ZerlegerFehler);
});

await test("Rautenstab 1400 × 60 × 12, Bett 250 × 210 – vorher (1.0) 6 Teile hochkant ohne Dübel, jetzt Ø3 in jeder Querfuge", () => {
  const netz = rautenstab();
  nahe(netzVolumen(netz), V_RAUTENSTAB, 1e-3, "V(Rautenstab)");
  // Stand 1.0 (ohne Stufen): 1400/239 → 6 Zellen à 233,3; Querfläche Raute: Innenkreis 5,92 < R + w = 9,01 → kein Dübel
  const vorher = zerlegen(netz, { stufen: false });
  assert.deepEqual(vorher.plan.raster, [6, 1, 1]);
  assert.equal(vorher.erg.teile.length, 6);
  assert.equal(vorher.plan.duebel.length, 0);
  assert.equal(vorher.plan.warnungen.filter((w) => /zu schmal für einen Dübel/.test(w)).length, 5);
  // keine ebene Auflage außer der 2 mm breiten Schneide: die Teile stehen 60 hoch auf der Kante
  for (const t of vorher.erg.teile) nahe(t.lage.groesse[2], 60, 1e-6, "hochkant");
  pruefeAbnahme(vorher, 0, "Rautenstab 1.0");
  // Mit Stufen: Ø8 (9,01), Buche Ø6 (7,60) und Ø4 (6,18) brauchen mehr als 5,92 – Ø3: max(1,8 + 0,8; 1,75·√2) + 3 = 5,6
  const a = zerlegen(netz, {});
  assert.equal(a.erg.teile.length, 6);
  nahe(RAUTE_INNEN, 5.918, 1e-3, "Innenkreis");
  assert.ok(rStehend(3) + ZERLEGER_START.fase + 3 <= RAUTE_INNEN && Math.max(rStehend(4) + 0.8, rLiegend(4) * Math.SQRT2) + 3 > RAUTE_INNEN);
  assert.equal(a.plan.duebel.length, 5); // je Querfuge einer: zwei Streifen à 30 wären zu schmal
  for (const d of a.plan.duebel) {
    assert.equal(d.d, 3);
    assert.equal(a.plan.stufen[d.stufe].halbzeug.id, "cfk-3");
    assert.deepEqual(d.tiefe, [7.5, 7.5]); // 2·3 + 1,5, die Teile sind lang genug
    nahe(d.punkt[1], 0, 0.05, "y Mitte");
    nahe(d.punkt[2], 0, 0.05, "z Mitte");
  }
  assert.deepEqual(a.plan.flaechen.map((f) => f.stufen), [[3], [3], [3], [3], [3]]);
  assert.ok(a.plan.hinweise.some((h) => /^5 Flächen quer zu X bekamen CFK-Stab Ø3 statt Buche Ø8 – zu schmal für Ø8/.test(h)), a.plan.hinweise.join(" | "));
  keinerZuSchmal(a);
  pruefeAbnahme(a, sollKanaele(a), "Rautenstab Stufen");
});

await test("Rautenstab mit Mittelebene, versetzten Fugen und Stab: 13 flache Teile (6 + 7), Fugen um eine halbe Zelle versetzt, CFK Ø4 in der Mittelebene", () => {
  const netz = rautenstab();
  const r = zerlegen(netz, { mittelebene: "auto", stab: "auto" });
  assert.deepEqual(r.plan.mittelebene, { achse: 2, lage: 0, auto: true, dicke: 12 });
  const L = 1400 / 6;
  assert.deepEqual(r.plan.schnitte[2], [0]);
  r.plan.schnitte[0].forEach((c, i) => nahe(c, (i + 1) * L, 1e-9, "A-Schnitt"));
  assert.equal(r.plan.versetzt![0].length, 6);
  r.plan.versetzt![0].forEach((c, i) => nahe(c, (i + 0.5) * L, 1e-9, "B-Schnitt"));
  // keine Fuge geht durch: jede Fuge der einen Hälfte liegt eine halbe Zelle von jeder der anderen
  for (const c of r.plan.schnitte[0]) for (const b of r.plan.versetzt![0]) assert.ok(Math.abs(c - b) >= L / 2 - 1e-9);
  assert.equal(r.plan.zellen.length, 13);
  assert.equal(r.erg.teile.length, 13);
  const unten = r.erg.teile.filter((t) => t.max[2] <= 1e-6), oben = r.erg.teile.filter((t) => t.min[2] >= -1e-6);
  assert.equal(unten.length, 6);
  assert.equal(oben.length, 7);
  // Jede Hälfte liegt mit der Mittelebene auf dem Bett, höchstens 6 hoch (vorher 60 hochkant)
  for (const t of unten) assert.deepEqual(t.lage.unten, [0, 0, 1]);
  for (const t of oben) assert.deepEqual(t.lage.unten, [0, 0, -1]);
  for (const t of r.erg.teile) assert.ok(t.lage.groesse[2] <= 6 + 1e-6 && t.lage.passt, `Teil ${t.nr} flach`);
  // Dünn: Halbe Raute 6 hoch (Querflächen Innenkreis < 3), Mittelebene 6 mm je Hälfte – nirgends ein Dübel
  assert.equal(r.plan.duebel.length, 0);
  assert.ok(r.plan.warnungen.some((w) => /^11 Flächen quer zu X ohne Dübel – zu schmal für einen Dübel/.test(w)), r.plan.warnungen.join(" | "));
  assert.ok(r.plan.warnungen.some((w) => /^12 Flächen auf der Mittelebene ohne Dübel: kein Ø von Buche Ø8 bis CFK-Stab Ø3 passt/.test(w)), r.plan.warnungen.join(" | "));
  keinerZuSchmal(r);
  // Stab: CFK Ø6 hätte über der Achse nur 6 − 3,3 = 2,7 < 3 Wand, Ø4 (Kanal 4,6, Apothem 2,3) passt
  const st = r.plan.stab!;
  assert.equal(st.halbzeug.id, "cfk-4");
  assert.ok(6 - rStehend(6) < 3 && st.wand >= 3 - 1e-6, String(st.wand));
  assert.ok(st.mittelebene);
  for (const p of [st.kanalVon, st.kanalBis]) {
    nahe(p[2], 0, 1e-6, "Kanal in der Mittelebene");
    nahe(p[1], 0, 0.1, "Kanal in der Mitte");
  }
  nahe(st.kanalVon[0], 5, 0.5, "Endwand 5 am dicken Ende (x = 0)");
  assert.ok(st.kanalBis[0] > 1250 && st.kanalBis[0] < 1395, String(st.kanalBis[0]));
  const lKanal = st.kanalBis[0] - st.kanalVon[0];
  // Rinne mit Längsfase (Prüffund: die Hälften liegen auf der Mittelebene – Elefantenfuß am
  // Rinnenmund): f = min(0,8; 0,414 · 2,3 = 0,95) = 0,8 → je mm 2 · 0,8² = 1,28 mm² mehr als das Achteck
  assert.deepEqual(st.fugen, [{ achse: 2, lage: 0, mittelebene: true }]);
  nahe(st.laengsfase, 0.8, 1e-12, "Längsfase");
  assert.equal(st.werkzeuge.filter((w) => w.art === "prisma" && w.rolle === "fase").length, 1);
  nahe(st.volumen, RINNE(rStehend(4)) * lKanal, 1e-6 * st.volumen, "Kanal analytisch");
  nahe(st.laenge, lKanal - 2 * 3, 1e-6, "Stab = Kanal − 2 Klebekammern");
  // jedes Teil, durch das der Kanal läuft, bekommt seine halbe Rinne (Achteck und Längsfase symmetrisch zur Mittelebene)
  for (const t of r.erg.teile) {
    const lauf = Math.max(0, Math.min(t.max[0], st.kanalBis[0]) - Math.max(t.min[0], st.kanalVon[0]));
    nahe(t.stab, (RINNE(rStehend(4)) * lauf) / 2, 1e-3 * RINNE(rStehend(4)) * 1400 + 1e-6, `Rinne Teil ${t.nr}`);
  }
  nahe(r.erg.bilanz.stabGemessen, st.volumen, 1e-3 * st.volumen, "Σ Rinnen");
  pruefeAbnahme(r, RINNE(rStehend(4)) * lKanal, "Rautenstab Mittelebene");
  // Ohne versetzte Fugen: 12 Teile, beide Hälften an denselben Stellen geschnitten, kein Stab
  const g = zerlegen(netz, { mittelebene: "auto", versetzt: false });
  assert.equal(g.plan.versetzt, null);
  assert.equal(g.erg.teile.length, 12);
  assert.equal(g.plan.stab, null);
  pruefeAbnahme(g, 0, "Rautenstab Mittelebene gerade");
});

await test("Platte 1400 × 60 × 30 mit Mittelebene: Passstifte Buche Ø6 auf jeder Überlappung, Querfugen CFK Ø4, mit Stab weichen die Stifte aus", () => {
  const netz = quader([0, -30, -15], [1400, 30, 15]);
  const r = zerlegen(netz, { mittelebene: "auto" });
  assert.equal(r.erg.teile.length, 13);
  const mitte = r.plan.duebel.filter((d) => d.mittelebene), quer = r.plan.duebel.filter((d) => !d.mittelebene);
  // 12 Überlappungen à 116,7 × 60 → je 2 Stifte; Ø8: 15 − 3 − 4,3 = 7,7 < 9,5; Buche Ø6: 15 − 3 − 3,3 = 8,7 ≥ 7,5
  assert.equal(r.plan.flaechen.filter((f) => f.mittelebene).length, 12);
  assert.equal(mitte.length, 24);
  for (const d of mitte) {
    assert.equal(r.plan.stufen[d.stufe].halbzeug.id, "buche-6");
    assert.equal(d.achse, 2);
    for (const t of d.tiefe) {
      nahe(t, 15 - 3 - rStehend(6), 0.03, "Stifttiefe");
      assert.ok(t <= 15 - 3 - rStehend(6) + 1e-9);
    }
  }
  // Querflächen 60 × 15: Buche Ø6 braucht Innenkreis 7,6 > 7,5, CFK Ø4 6,18 → je 2 (Streifen 30 × 15), 9,5 tief
  assert.equal(quer.length, 22);
  for (const d of quer) {
    assert.equal(d.d, 4);
    assert.deepEqual(d.tiefe, [9.5, 9.5]);
  }
  keinerZuSchmal(r);
  pruefeAbnahme(r, sollKanaele(r), "Platte");
  // Drucklage (Prüffund): Außenseite und Mittelebene sind gleich groß (116,7 × 60) – beide Hälften liegen auf
  // der Mittelebene, die untere also gewendet (unten +Z), die obere auf −Z
  for (const t of r.erg.teile) assert.deepEqual(t.lage.unten, t.max[2] <= 1e-6 ? [0, 0, 1] : [0, 0, -1], `Teil ${t.nr} liegt auf der Mittelebene`);
  // Mit Stab: CFK Ø10 (größter CFK, Wand 15 − 5,74 ≫ 3) in der Mittelebene; die Stifte halten Zone + R Abstand
  const s = zerlegen(netz, { mittelebene: "auto", stab: "auto" });
  const st = s.plan.stab!;
  assert.equal(st.halbzeug.id, "cfk-10");
  for (const d of s.plan.duebel) assert.ok(streckenAbstand(d.punkt, st.sperrzone.von, st.sperrzone.bis) >= st.sperrzone.radius + s.plan.stufen[d.stufe].rAussen - 0.02, `Dübel ${d.nr} im Stabkanal`);
  assert.ok(s.plan.duebel.filter((d) => d.mittelebene).length >= 12);
  pruefeAbnahme(s, sollKanaele(s) + RINNE(rStehend(10)) * (st.kanalBis[0] - st.kanalVon[0]), "Platte mit Stab");
});

await test("Stab ohne Mittelebene: geschlossen durch die Querfugen; liegt er ganz in einem Teil, ist das ein Fehler", () => {
  const r = zerlegen(quader([0, 0, 0], [1000, 40, 40]), { stab: "auto" });
  assert.deepEqual(r.plan.raster, [5, 1, 1]);
  const st = r.plan.stab!;
  assert.equal(st.halbzeug.id, "cfk-10");
  assert.equal(st.mittelebene, false);
  assert.deepEqual(st.fugen, []);
  assert.equal(st.laengsfase, 0);
  assert.ok(r.plan.hinweise.some((h) => /längs durch die Fugen – beim Zusammenstecken einfädeln/.test(h)), r.plan.hinweise.join(" | "));
  for (const p of [st.kanalVon, st.kanalBis]) (nahe(p[1], 20, 0.1, "y"), nahe(p[2], 20, 0.1, "z"));
  for (const t of r.erg.teile) assert.ok(t.stab > 0, `Teil ${t.nr} ohne Kanal`);
  for (const d of r.plan.duebel) assert.ok(streckenAbstand(d.punkt, st.sperrzone.von, st.sperrzone.bis) >= st.sperrzone.radius + r.plan.stufen[d.stufe].rAussen - 0.02);
  pruefeAbnahme(r, sollKanaele(r) + ACHTECK(rStehend(10)) * (st.kanalBis[0] - st.kanalVon[0]), "Stab geschlossen");
  const kurz = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [200, 40, 40])), { stab: "auto" });
  assert.equal(kurz.ok, false);
  assert.ok(kurz.fehler.some((f) => /liegt ganz in Zelle 1 und wäre geschlossen/.test(f)), kurz.fehler.join(" | "));
  // Zu dünn für jeden CFK-Stab: Warnung, kein Stab, kein Fehler
  const duenn = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [600, 40, 8])), { stab: "auto", kanaele: "keine" });
  assert.equal(duenn.stab, null);
  assert.ok(duenn.ok && duenn.warnungen.some((w) => /^Kein Stab: /.test(w)), duenn.warnungen.join(" | "));
});

await test("Mittelebene von Hand (quer zu Y) mit Schnitten von Hand: einsortiert, dicht daneben entfällt, Zellen kacheln die Hülle", () => {
  const v = zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100]));
  const p = zerlegerPlanen(v, { mittelebene: 1, schnittart: "hand", schnitte: [[200], [50.5, 80], []], kanaele: "keine" });
  assert.deepEqual(p.mittelebene, { achse: 1, lage: 50, auto: false, dicke: 100 });
  assert.deepEqual(p.schnitte, [[200], [50, 80], []]);
  assert.ok(p.hinweise.some((h) => /50,5 liegt näher als 1 mm an der Mittelebene/.test(h)), p.hinweise.join(" | "));
  // Schichten y 0–50 (A: X 200), 50–80 (B: X 100; 300), 80–100 (A) → 2 + 3 + 2 Zellen
  assert.deepEqual(p.versetzt, [[100, 300], [], []]);
  assert.equal(p.zellen.length, 7);
  nahe(p.zellen.reduce((s, z) => s + (z.max[0] - z.min[0]) * (z.max[1] - z.min[1]) * (z.max[2] - z.min[2]), 0), 400 * 100 * 100, 1e-6, "Kachelung");
  const r = { v, plan: p, erg: zerlegenRechnen(M, v.netz, p) };
  assert.equal(r.erg.teile.length, 7);
  pruefeAbnahme(r, 0, "Mittelebene von Hand");
});

// ── Prüffunde ───────────────────────────────────────────────────────────────────────────────────────────────
await test("Prüffund Ø-Stufen: Löcher, die schon die Zelle zu flach macht, entfallen ohne Freiraum-Stationen; Pole je Fläche einmal", () => {
  // Rautenstab mit Mittelebene, Hälften 6 dick: Ø8/Ø6: 6 − 3 − Kegel 4,3/3,3 < 0; CFK Ø4/Ø3 (enden flach): 6 − 3 = 3 <
  // 4 + 1,5 bzw. 3 + 1,5 – kein Dübel passt, mit oder ohne Stufen. Also auch kein Querschnitt quer zu einem Loch (vorher
  // schnitt jede Stufe ihre Stationen neu durch das ganze Netz: 6- bis 17-mal so lange Planzeit)
  const v = zerlegerVorbereiten(rautenstab(), "Rautenstab");
  const zaehlen = (e: ZerlegerEinstellungen) => {
    const s0 = armierungZaehler.stationen;
    const p = zerlegerPlanen(v, e);
    return { p, stationen: armierungZaehler.stationen - s0 };
  };
  const fest = zaehlen({ mittelebene: "auto", stufen: false }), stufen = zaehlen({ mittelebene: "auto" });
  assert.equal(fest.stationen, 0);
  assert.equal(stufen.stationen, 0);
  assert.equal(stufen.p.duebel.length, 0);
  assert.ok(stufen.p.warnungen.some((w) => /^12 Flächen auf der Mittelebene ohne Dübel: kein Ø von Buche Ø8 bis CFK-Stab Ø3 passt \(z\. B\. CFK-Stab Ø3: Loch nur 3 mm tief \(mindestens 4,5\)\)/.test(w)), stufen.p.warnungen.join(" | "));
  // Pole hängen nicht vom Abstand ab: duebelPole(rq) = duebelSetzen je rq (100 × 50: Streifen 50 × 50 → Pol 25)
  const k = teil(rechteck(0, 0, 100, 50)), pole = duebelPole(k, 2);
  for (const rq of [9, 20, 24.9, 26, 30]) assert.deepEqual(pole(rq), duebelSetzen(k, 2, rq), `rq ${rq}`);
  assert.equal(pole(24.9).punkte.length, 2);
  assert.equal(pole(26).punkte.length, 0);
});

await test("Prüffund Ø-Stufen-Grund: scheitert der gewählte Ø an Nachbarlöchern, sagt der Hinweis das (nicht „Loch zu flach“)", () => {
  // Quader 180 × 150 × 260, Bett 100³ ohne Rand, Mittelebene auto (quer zu Y bei 75): Zellen 75 dick – Ø8 hätte die
  // 17,5 Tiefe, stößt aber an die Löcher der Querfugen derselben Zelle; die kleineren Ø passen daneben
  const v = zerlegerVorbereiten(quader([0, 0, 0], [180, 150, 260]));
  const e: ZerlegerEinstellungen = { bett: [100, 100, 100], rand: 0, mittelebene: "auto" };
  // Ohne Stufen (1.1, Stabilitäts-Durchgang): scheitert der Pol an Nachbarlöchern, wird er einmal neben ihnen neu
  // gesucht – jede der 24 Überlappungen (2 × 2 × 3 Zellen je Hälfte, versetzt) bekommt ihren Ø8 (vorher blieben 8 ohne)
  const fest = zerlegerPlanen(v, { ...e, stufen: false });
  const festMitte = fest.flaechen.filter((f) => f.mittelebene);
  assert.equal(festMitte.length, 24);
  assert.ok(festMitte.every((f) => f.duebel >= 1), fest.warnungen.join(" | "));
  assert.ok(fest.duebel.every((d) => d.d === 8));
  assert.ok(!fest.warnungen.some((w) => /ohne Dübel/.test(w)), fest.warnungen.join(" | "));
  const p = zerlegerPlanen(v, e);
  const wechsel = p.hinweise.filter((h) => /bekam(en)? CFK-Stab Ø[34] statt Buche Ø8/.test(h));
  assert.ok(wechsel.length >= 1, p.hinweise.join(" | "));
  for (const h of wechsel) assert.match(h, /– zu nah an (anderen Dübeln|Dübel [\d, ]+) für Ø8/);
  assert.ok(!p.hinweise.some((h) => /Loch zu flach/.test(h)), p.hinweise.join(" | "));
});

await test("Prüffund Stab ohne Mittelebene: kommt eine Längsfuge dem Kanal zu nah, liegt der Stab in ihr (Rinne, Längsfase), sonst Fehler", () => {
  const netz = quader([0, 0, 0], [1000, 40, 40]);
  const v = zerlegerVorbereiten(netz);
  const hand = (y: number[]): ZerlegerEinstellungen => ({ schnittart: "hand", schnitte: [[200, 400, 600, 800], y, []], stab: "auto", kanaele: "keine" });
  // y = 25,5: der Kanal (CFK Ø10, Achteck Apothem 5,3 um y = 20) hätte 25,5 − 25,3 = 0,2 mm Wand zur Fuge → er liegt in
  // ihr: Rinne in den Teilen beiderseits, zur Haut 40 − 25,5 − 5,3 = 9,2 mm
  const a = zerlegerPlanen(v, hand([25.5]));
  assert.ok(a.ok, a.fehler.join(" | "));
  const st = a.stab!;
  assert.equal(st.halbzeug.id, "cfk-10");
  assert.deepEqual(st.fugen, [{ achse: 1, lage: 25.5, mittelebene: false }]);
  assert.equal(st.mittelebene, false);
  for (const p of [st.kanalVon, st.kanalBis]) (nahe(p[1], 25.5, 1e-9, "y in der Fuge"), nahe(p[2], 20, 0.1, "z"));
  nahe(st.wand, 40 - 25.5 - rStehend(10), 0.05, "Wand zur Haut");
  assert.ok(a.hinweise.includes("Stab in die Fuge quer zu Y bei 25,5 gelegt – sonst nur 0,2 mm Wand zu ihr (mindestens 3)"), a.hinweise.join(" | "));
  assert.ok(a.hinweise.some((h) => /in der Fuge quer zu Y bei 25,5 – Rinne in den Teilen beiderseits, beim Kleben einlegen; Kanal Ø 10,6 achteckig, Längsfase 0,8/.test(h)), a.hinweise.join(" | "));
  const lKanal = st.kanalBis[0] - st.kanalVon[0];
  nahe(lKanal, 1000 - 2 * 5, 0.5, "Kanal mit Endwand 5");
  nahe(st.volumen, RINNE(rStehend(10)) * lKanal, 1e-6 * st.volumen, "Rinne analytisch");
  const r = { v, plan: a, erg: zerlegenRechnen(M, netz, a) };
  assert.equal(r.erg.teile.length, 10);
  // jedes Teil bekommt die halbe Rinne über seine Länge (Achteck und Längsfase symmetrisch zur Fuge)
  for (const t of r.erg.teile) {
    const lauf = Math.max(0, Math.min(t.max[0], st.kanalBis[0]) - Math.max(t.min[0], st.kanalVon[0]));
    nahe(t.stab, (RINNE(rStehend(10)) * lauf) / 2, 1e-3 * RINNE(rStehend(10)) * lauf + 1e-6, `Rinne Teil ${t.nr}`);
  }
  pruefeAbnahme(r, RINNE(rStehend(10)) * lKanal, "Stab in der Längsfuge");
  // y = 30: 30 − 25,3 = 4,7 mm ≥ 3 – der Kanal bleibt geschlossen, die Wand zur Fuge zählt mit
  const b = zerlegerPlanen(v, hand([30]));
  assert.ok(b.ok && b.stab && !b.stab.fugen.length, b.fehler.join(" | "));
  nahe(b.stab!.wand, 30 - 20 - rStehend(10), 0.05, "Wand zur Fuge");
  assert.ok(b.hinweise.some((h) => /längs durch die Fugen – beim Zusammenstecken einfädeln/.test(h)), b.hinweise.join(" | "));
  // y = 25,5 und 33: in der ersten Fuge bleiben 33 − 25,5 − 5,3 = 2,2 mm zur zweiten – in eine zweite Fuge derselben
  // Achse kann der Stab nicht: Fehler, „fertig“ geht nicht
  const c = zerlegerPlanen(v, hand([25.5, 33]));
  assert.equal(c.ok, false);
  assert.ok(c.fehler.some((f) => /^Stab: nur 2,2 mm Wand zur Fuge quer zu Y bei 33 \(Zellen [\d, ]+\) – mindestens 3 mm/.test(f)), c.fehler.join(" | "));
});

await test("Prüffund Stab: Auto-Raster mit gerader Zellenzahl schneidet durch die Stabachse – Rinne in dieser Fuge, Dübelmeldung nennt den Stabkanal", () => {
  // Platte 400 × 400 × 30: Raster 2 × 2 × 1, Schnitte x = y = 200; die Stabachse (Mitte, z = 15) liegt in einer Mittelfuge
  const netz = quader([0, 0, 0], [400, 400, 30]);
  const v = zerlegerVorbereiten(netz, "Platte");
  const plan = zerlegerPlanen(v, { stab: "auto", kanaele: "keine" });
  const r = { v, plan, erg: zerlegenRechnen(M, netz, plan) };
  assert.deepEqual(r.plan.raster, [2, 2, 1]);
  const st = r.plan.stab!;
  assert.equal(st.fugen.length, 1);
  const f = st.fugen[0];
  assert.ok((f.achse === 0 || f.achse === 1) && !f.mittelebene, JSON.stringify(f));
  nahe(f.lage, 200, 1e-9, "Fuge");
  for (const p of [st.kanalVon, st.kanalBis]) (nahe(p[f.achse], 200, 1e-9, "in der Fuge"), nahe(p[2], 15, 0.1, "z Mitte"));
  assert.ok(r.plan.hinweise.some((h) => h.includes(`in der Fuge quer zu ${"XYZ"[f.achse]} bei 200 – Rinne in den Teilen beiderseits`)), r.plan.hinweise.join(" | "));
  // Kanal 400 − 2 · 5 lang; je Teil ein Viertel: halbe Länge (er kreuzt die andere Mittelfuge), halber Querschnitt
  nahe(st.volumen, RINNE(rStehend(10)) * (400 - 2 * 5), 1e-3 * st.volumen, "Rinne analytisch");
  for (const t of r.erg.teile) nahe(t.stab, st.volumen / 4, 1e-3 * st.volumen, `Teil ${t.nr}`);
  pruefeAbnahme(r, st.volumen, "Platte mit Stab in der Fuge");
  // Mit Dübeln: die beiden Flächen der Stabfuge (200 × 30) haben neben dem Kanal keinen Platz – kein „zu schmal“
  const d = zerlegerPlanen(v, { stab: "auto" });
  const an = d.warnungen.filter((w) => w.startsWith(`Fläche quer zu ${"XYZ"[f.achse]} bei 200 `) && w.includes("hat neben dem Stabkanal (Sperrzone) keinen Platz für einen Dübel"));
  assert.equal(an.length, 2, d.warnungen.join(" | "));
  assert.ok(!d.warnungen.some((w) => /zu schmal für einen Dübel/.test(w)), d.warnungen.join(" | "));
  // Balken 1000 × 240 × 240: Raster 5 × 2 × 2 schneidet zweimal durch die Achse (y = z = 120) – der Stab liegt in beiden
  // Fugen, jedes der 20 Teile bekommt ein Viertel: Achteck und zwei Längsfasen (je 2·f²) über seine Länge
  const balken = quader([0, 0, 0], [1000, 240, 240]);
  const bv = zerlegerVorbereiten(balken, "Balken");
  const bp = zerlegerPlanen(bv, { stab: "auto", kanaele: "keine" });
  assert.deepEqual(bp.raster, [5, 2, 2]);
  const bs = bp.stab!;
  assert.deepEqual([...bs.fugen].sort((x, y) => x.achse - y.achse), [{ achse: 1, lage: 120, mittelebene: false }, { achse: 2, lage: 120, mittelebene: false }]);
  assert.ok(bp.ok, bp.fehler.join(" | "));
  const lB = bs.kanalBis[0] - bs.kanalVon[0];
  nahe(bs.volumen, RINNE(rStehend(10), 2) * lB, 1e-6 * bs.volumen, "Rinne in zwei Fugen");
  const be = zerlegenRechnen(M, balken, bp);
  assert.equal(be.teile.length, 20);
  for (const t of be.teile) {
    const lauf = Math.max(0, Math.min(t.max[0], bs.kanalBis[0]) - Math.max(t.min[0], bs.kanalVon[0]));
    nahe(t.stab, (RINNE(rStehend(10), 2) * lauf) / 4, 1e-3 * RINNE(rStehend(10), 2) * lauf + 1e-6, `Viertel Teil ${t.nr}`);
  }
  pruefeAbnahme({ v: bv, plan: bp, erg: be }, RINNE(rStehend(10), 2) * lB, "Balken mit Stab in zwei Fugen");
});

await test("Prüffund Stab-Probe: Achsvorschlag einmal je Netz, der Kanal schneidet keinen Querschnitt neu", () => {
  const v = zerlegerVorbereiten(rautenstab(), "Rautenstab");
  const a0 = stabZaehler.achsen, s0 = armierungZaehler.stationen;
  const erste = zerlegerPlanen(v, { stab: "auto", mittelebene: "auto", kanaele: "keine" });
  assert.equal(erste.stab!.halbzeug.id, "cfk-4");
  const s1 = armierungZaehler.stationen;
  // Achsvorschlag 3 Runden × 60 Stationen, Probe Δ = 2 mm über 1400 mm (+ Teilmitte) – der Kanal auf derselben Geraden
  // nimmt ihre Querschnitte (vorher noch einmal 700)
  assert.ok(s1 - s0 <= 3 * 60 + 700 + 2, `${s1 - s0} Querschnitte`);
  // ein anderer Stab auf derselben Achse: kein neuer Querschnitt
  const zweite = zerlegerPlanen(v, { stab: "cfk-3", mittelebene: "auto", kanaele: "keine" });
  assert.equal(zweite.stab!.halbzeug.id, "cfk-3");
  assert.equal(armierungZaehler.stationen, s1);
  // jede Mittelebene: der Achsvorschlag bleibt (er hängt nur vom Netz ab)
  for (const m of ["aus", "auto", 0, 1, 2] as const) zerlegerPlanen(v, { stab: "auto", mittelebene: m, kanaele: "keine" });
  assert.equal(stabZaehler.achsen - a0, 1);
});

await test("Prüffund Texte: Lochtiefe wie gebohrt, Flächen statt Inseln gezählt, Skript-Beispiel und Dübel-Ids", async () => {
  // Platte 600 × 100 × 20 mit Mittelebene (Skript-Beispiel 4): 12 Passstifte CFK Ø4 in 24 Löchern, je 10 − 3 = 7 tief
  const p = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [600, 100, 20])), { mittelebene: "auto" });
  assert.equal(p.duebel.length, 12);
  assert.ok(p.duebel.every((d) => d.mittelebene && d.tiefe.every((t) => Math.abs(t - 7) < 0.03)));
  assert.ok(p.hinweise.includes("12 Dübel CFK-Stab Ø4: 12 × 11 mm – Loch Ø 4,6 stehend / 4,5 liegend (Startwerte), je 7 mm tief"), p.hinweise.join(" | "));
  // Hälften in Drucklage auf der Mittelebene (die untere gewendet)
  for (const z of p.zellen) assert.deepEqual(mittelebeneUnten(p, z.index), z.max[2] <= 10 ? [0, 0, 1] : [0, 0, -1]);
  const { ZERLEGER_SKRIPT } = await import("../src/zerleger/skript.ts");
  assert.match(ZERLEGER_SKRIPT.beispiele[3].ergebnis, /12 Passstifte CFK Ø4 in 24 Löchern je 7 tief/);
  // die Dübel-Ids der Skript-Hilfe kommen aus dem Katalog, auch die kleinen Stufen
  const ablauf = ZERLEGER_SKRIPT.ablauf.join(" ");
  assert.match(ablauf, /cfk-3\/4\/6\/8\/10/);
  assert.match(ablauf, /buche-6\/8\/10\/12/);
  // Hohlkasten 600 × 60 × 20, Wand 3, Mittelebene durch den Hohlraum: 6 Überlappungen, die vier mittleren aus zwei
  // Inseln (die Seitenwände) – gezählt werden Flächen, die Teile je einmal
  const h = zerlegerPlanen(zerlegerVorbereiten(hohlkasten([0, 0, 0], [600, 60, 20], 3)), { mittelebene: "auto" });
  assert.ok(h.warnungen.some((w) => /^6 Flächen \(10 Inseln\) auf der Mittelebene ohne Dübel – zu schmal für einen Dübel: .* \(Zellen 1\/4, 1\/5, 2\/5, 2\/6, 3\/6, 3\/7\)$/.test(w)), h.warnungen.join(" | "));
});

// Stabilitäts-Durchgang 1.1: die Querfugen werden vor der Mittelebene belegt, und beim regelmäßigen Raster fallen die
// Pole der Überlappungen genau auf die Achsen der Querdübel – alle Ø-Stufen teilen den Pol, also blieb die halbe
// Mittelebene ohne Passstift („zu nah an Dübel n“), obwohl daneben Platz war. Jetzt wird der Pol einmal neben den
// schon gesetzten Löchern neu gesucht. Platte 480 × 200 × 40, Bett 130³: 4 × 2 Zellen je Hälfte, versetzt → 32
// Überlappungen (vorher 16 ohne Stift); Platte 500 × 420 × 40 mit dem Vorgabe-Bett: 24 (vorher 8 ohne).
await test("Passstifte weichen schon gesetzten Löchern aus: jede Überlappung der Mittelebene bekommt einen Stift, die Rechnung bleibt fehlerfrei", () => {
  for (const [g, e, soll] of [[[480, 200, 40], { bett: [130, 130, 130], mittelebene: "auto" }, 32], [[500, 420, 40], { mittelebene: "auto" }, 24]] as [Vec3, ZerlegerEinstellungen, number][]) {
    const r = zerlegen(quader([0, 0, 0], g), e);
    const mitte = r.plan.flaechen.filter((f) => f.mittelebene);
    assert.equal(mitte.length, soll, `${g}: Überlappungen`);
    assert.deepEqual(mitte.filter((f) => !f.duebel).map((f) => f.zellen), [], `${g}: ${r.plan.warnungen.join(" | ")}`);
    assert.ok(!r.plan.warnungen.some((w) => /ohne Dübel/.test(w)), r.plan.warnungen.join(" | "));
    // kein Loch kommt einem anderen derselben Zelle näher als die Wand (unabhängig nachgerechnet: Achsstrecken)
    const strecke = (d: (typeof r.plan.duebel)[number], s: 0 | 1): [Vec3, Vec3] => {
      const e2: Vec3 = [...d.punkt];
      e2[d.achse] += (s === 0 ? -1 : 1) * (d.tiefe[s] + d.kegel);
      return [d.punkt, e2];
    };
    for (const x of r.plan.duebel.filter((d) => d.mittelebene))
      for (const y of r.plan.duebel)
        for (const sx of [0, 1] as const)
          for (const sy of [0, 1] as const) {
            if (x === y || x.zellen[sx] !== y.zellen[sy]) continue;
            const [a0, a1] = strecke(x, sx), [b0, b1] = strecke(y, sy);
            // Abstand der Lochachsen über dichte Stützpunkte auf der einen Strecke
            let m = Infinity;
            for (let t = 0; t <= 1; t += 0.05) m = Math.min(m, streckenAbstand([a0[0] + t * (a1[0] - a0[0]), a0[1] + t * (a1[1] - a0[1]), a0[2] + t * (a1[2] - a0[2])], b0, b1));
            assert.ok(m >= x.rLoch + y.rLoch + r.plan.stufen[x.stufe].w - 1e-6, `Dübel ${x.nr}/${y.nr}: ${m}`);
          }
    assert.deepEqual(r.erg.fehler, [], `${g}`);
    assert.ok(r.erg.bilanz.ok);
  }
});

// Stabilitäts-Durchgang 1.1: der Lauf endete eine halbe Station hinter dem letzten geprüften Querschnitt – an einem
// Absatz (Block 40 × 40, daran eine 5 mm dicke Klinge bzw. ein Zapfen 6 × 6) brach der Kanal still durch die Haut oder
// zerteilte das Teil. Jetzt endet er mit Endwand vor dem Absatz; die Rechnung prüft jedes Stab-Werkzeug im Material.
await test("Stabkanal am Absatz: endet mit 5 mm Endwand vor dem Absatz (auch Auto und Mittelebene), ganz im Material; ein Werkzeug außerhalb ist ein Fehler", () => {
  const xs = 301, E = ARMIERUNG_START.endwand;
  const klinge = quaderUnion([[[0, -20, -20], [xs, 20, 20]], [[xs, -30, -2.5], [600, 30, 2.5]]]);
  for (const [e, id] of [[{ stab: "cfk-8", kanaele: "keine" }, "cfk-8"], [{ stab: "cfk-8", kanaele: "keine", mittelebene: 2 }, "cfk-8"], [{ stab: "auto", kanaele: "keine", mittelebene: "auto" }, "cfk-10"]] as [ZerlegerEinstellungen, string][]) {
    const r = zerlegen(klinge, e);
    const st = r.plan.stab!, was = JSON.stringify(e);
    assert.equal(st.halbzeug.id, id, was);
    assert.ok(r.plan.ok, `${was}: ${r.plan.fehler.join(" | ")}`);
    nahe(st.kanalVon[0], E, 1e-6, `${was}: Kanalanfang = Endwand ab dem Material`);
    // höchstens eine Station (≤ 2 mm) weniger als möglich
    assert.ok(st.kanalBis[0] <= xs - E + 1e-6 && st.kanalBis[0] >= xs - E - 2, `${was}: Kanalende ${st.kanalBis[0]} – Soll ${xs - E - 2} … ${xs - E}`);
    assert.ok(st.wand >= 3 - 1e-9, `${was}: Wand ${st.wand}`);
    assert.deepEqual(r.erg.fehler, [], was);
    // ganz im Material: abgezogen wird genau das analytische Volumen (Achteck, in Fugen plus Längsfase)
    const L = st.kanalBis[0] - st.kanalVon[0], r8 = rStehend(HALBZEUGE[id].d);
    nahe(st.volumen, (st.fugen.length ? RINNE(r8, st.fugen.length) : ACHTECK(r8)) * L, 1e-6 * st.volumen, `${was}: Volumen analytisch`);
    nahe(r.erg.bilanz.stabGemessen, st.volumen, 1e-5 * st.volumen, `${was}: Stab gemessen`);
  }
  // Zapfen 6 × 6 dünner als der Kanal: vorher „der Stabkanal zerteilt das Teil“ bei plan.ok
  const zapfen = zerlegen(quaderUnion([[[0, -20, -20], [xs, 20, 20]], [[xs, -3, -3], [600, 3, 3]]]), { stab: "cfk-8", kanaele: "keine" });
  assert.ok(zapfen.plan.ok && zapfen.plan.stab!.kanalBis[0] <= xs - E + 1e-6, `${zapfen.plan.stab!.kanalBis[0]}`);
  assert.deepEqual(zapfen.erg.fehler, []);
  // Netz der Rechnung: ein Stab-Werkzeug, das aus dem Material ragt (Plan von Hand 10 mm verlängert), ist ein Fehler –
  // 10 mm Achteck minus die 5 mm dicke Klinge sind nur 0,2 % des Kanals, die 3-%-Summe merkte das nicht
  const gut = zerlegen(klinge, { stab: "cfk-8", kanaele: "keine" });
  const st = gut.plan.stab!;
  assert.deepEqual(st.werkzeuge.map((w) => w.art), ["achteck"]);
  const laenger = {
    ...gut.plan,
    stab: {
      ...st,
      werkzeuge: st.werkzeuge.map((w) => {
        if (w.art !== "achteck") return w;
        // am Ende bei kanalBis verlängern (das Werkzeug läuft längs +X oder −X)
        return w.achse[0] > 0 ? { ...w, hoehe: w.hoehe + 10 } : { ...w, basis: [w.basis[0] + 10, w.basis[1], w.basis[2]] as Vec3, hoehe: w.hoehe + 10 };
      }),
    },
  } as typeof gut.plan;
  const erg = zerlegenRechnen(M, klinge, laenger);
  assert.ok(erg.fehler.some((f) => /^Stabkanal ragt aus dem Material/.test(f)), erg.fehler.join(" | "));
});

// Ein Netz aus Schalen, die sich durchdringen (Kitbash-STL): jede Schale wurde ein eigenes Teil, die Teile überlappten,
// die Bilanz zählte auf beiden Seiten doppelt und blieb „ok“. 1.1 meldete das als Fehler; seit 1.2 vereint der Zerleger
// die Schalen selbst – der Befehl vor dem Planen (`schalenVereinen`), die Rechnung als Netz darunter. Getrennte,
// sich berührende Schalen und Hohlräume bleiben, wie sie sind.
await test("Schalen, die sich durchdringen, werden vereint (Hinweis statt Fehler); berührende/getrennte Schalen und Hohlraum unverändert", async () => {
  const zusammen = (...netze: NetzDaten[]): NetzDaten => {
    const p: number[] = [], ix: number[] = [];
    for (const x of netze) {
      const off = p.length / 3;
      p.push(...x.positionen);
      for (const i of x.indizes) ix.push(i + off);
    }
    return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
  };
  const summe = (r: ReturnType<typeof zerlegen>) => r.erg.teile.reduce((s, t) => s + t.volumen, 0);
  const roh = zusammen(quader([0, 0, 0], [300, 50, 50]), quader([250, 0, 10], [550, 50, 60])); // 50 · 50 · 40 = 100 000 doppelt
  const V = 2 * 300 * 50 * 50 - 100_000;

  // Weg des Befehls: erst vereinen, dann planen und rechnen – Plan und Rechnung sehen denselben Körper
  const vereint = schalenVereinen(M, roh);
  assert.ok(vereint.netz, "vereintes Netz");
  assert.ok(Math.abs(vereint.doppelt - 100_000) < 1, `doppelt ${vereint.doppelt}`);
  assert.ok(Math.abs(netzVolumen(vereint.netz) - V) < 1, `V ${netzVolumen(vereint.netz)}`);
  assert.match(schalenHinweis("Probe", vereint.doppelt), /^„Probe“: Schalen, die sich durchdringen \(100[.,]?000 mm³ doppelt\), wurden vor dem Zerlegen vereint$/);
  const sauber = zerlegen(vereint.netz, {});
  assert.deepEqual(sauber.erg.fehler, []);
  assert.ok(sauber.erg.bilanz.ok);
  assert.ok(Math.abs(sauber.plan.volumen - V) < 1, `Planvolumen ${sauber.plan.volumen}`);
  assert.ok(!sauber.erg.warnungen.some((w) => /Schalen/.test(w)), sauber.erg.warnungen.join(" | "));
  assert.equal(schalenVereinen(M, vereint.netz).netz, null, "zweites Vereinen: nichts mehr zu tun");
  // derselbe Weg über den Netz-Dienst (Anfrage „schalen“)
  const dienst = await netzDienst().anfrage("schalen", { netz: roh });
  assert.ok(dienst.netz && Math.abs(netzVolumen(dienst.netz) - V) < 1 && Math.abs(dienst.doppelt - 100_000) < 1);
  // … ohne Treffer kommt null zurück (kein Puffer zu übertragen), auch als tessellierter Körper
  assert.deepEqual(await netzDienst().anfrage("schalen", { netz: quader([0, 0, 0], [150, 50, 50]), koerper: true }), { netz: null, doppelt: 0 });
  // drei Schalen in einer Kette: zwei Überlappungen von je 100 000 mm³
  const drei = schalenVereinen(M, zusammen(roh, quader([500, 0, 20], [800, 50, 70])));
  assert.ok(drei.netz && Math.abs(drei.doppelt - 200_000) < 1 && Math.abs(netzVolumen(drei.netz) - (3 * 750_000 - 200_000)) < 1, `doppelt ${drei.doppelt}`);
  // Ein offenes Netz meldet der Dienst als reparierbaren NetzFehler – nur darauf fällt der Befehl auf den alten Weg
  // zurück (Plan am rohen Netz, genaue Meldung beim Übernehmen); Absturz und Speichermangel sind nicht reparierbar
  const offen = { positionen: roh.positionen, indizes: roh.indizes.slice(0, -6) };
  await assert.rejects(netzDienst().anfrage("schalen", { netz: offen }), (e) => e instanceof NetzFehler && e.reparierbar && e.art === "nicht-manifold");

  // Netz darunter: die Rechnung allein (Plan noch am rohen Netz) vereint ebenfalls, mit Warnung statt Fehler
  const durch = zerlegen(roh, { kanaele: "keine" });
  assert.deepEqual(durch.erg.fehler, []);
  assert.ok(durch.erg.warnungen.some((w) => /^„Probe“: Schalen, die sich durchdringen \(100[.,]?000 mm³ doppelt\), wurden vor dem Zerlegen vereint$/.test(w)), durch.erg.warnungen.join(" | "));
  assert.ok(durch.erg.bilanz.ok);
  assert.ok(Math.abs(summe(durch) - V) <= 1e-3 * V, `Σ Teile ${summe(durch)} statt ${V}`);

  for (const [was, netz] of [
    ["Fläche an Fläche", zusammen(quader([0, 0, 0], [150, 50, 50]), quader([150, 0, 0], [300, 50, 50]))],
    ["getrennt", zusammen(quader([0, 0, 0], [140, 50, 50]), quader([160, 0, 0], [300, 50, 50]))],
    ["Hohlraum", hohlkasten([0, 0, 0], [300, 60, 60], 5)],
    // ein loses Teil im geschlossenen Hohlraum durchdringt nichts (die Außenhülle allein wäre massiv)
    ["loses Teil im Hohlraum", zusammen(hohlkasten([0, 0, 0], [300, 60, 60], 5), quader([100, 20, 20], [120, 40, 40]))],
  ] as [string, NetzDaten][]) {
    assert.deepEqual(schalenVereinen(M, netz), { netz: null, doppelt: 0 }, was);
    const r = zerlegen(netz, { kanaele: "keine" });
    assert.deepEqual(r.erg.fehler, [], was);
    assert.ok(!r.erg.warnungen.some((w) => /Schalen/.test(w)), was);
    assert.ok(r.erg.bilanz.ok, was);
  }
  // … ragt das Teil aber aus dem Hohlraum (z 5…55) in die Wand, sind es 20 · 20 · 3 = 1200 mm³ doppelt
  const wandNetz = zusammen(hohlkasten([0, 0, 0], [300, 60, 60], 5), quader([100, 20, 20], [120, 40, 58]));
  const vWand = 300 * 60 * 60 - 290 * 50 * 50 + 20 * 20 * 38 - 1200;
  const wand = schalenVereinen(M, wandNetz);
  assert.ok(wand.netz && Math.abs(wand.doppelt - 1200) < 0.5 && Math.abs(netzVolumen(wand.netz) - vWand) < 1, `doppelt ${wand.doppelt}`);
  const inWand = zerlegen(wandNetz, { kanaele: "keine" });
  assert.deepEqual(inWand.erg.fehler, []);
  assert.ok(inWand.erg.warnungen.some((w) => /Schalen, die sich durchdringen \(1[.,]?200 mm³ doppelt\)/.test(w)), inWand.erg.warnungen.join(" | "));
  assert.ok(inWand.erg.bilanz.ok && Math.abs(summe(inWand) - vWand) <= 1e-3 * vWand, `Σ Teile ${summe(inWand)} statt ${vWand}`);
});

// Liegt p im Netz? Strahl in schiefer Richtung, Parität der Treffer (unabhängig von Planer und Rechnung)
function imNetz(n: NetzDaten, p: Vec3): boolean {
  const d: Vec3 = [0.5773502691896258, 0.5773502691896257, 0.5773502691896259 + 1e-7];
  const P = n.positionen, I = n.indizes;
  let innen = false;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-14) continue;
    const q = [p[0] - P[a], p[1] - P[a + 1], p[2] - P[a + 2]];
    const u = (q[0] * h[0] + q[1] * h[1] + q[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const k = [q[1] * e1[2] - q[2] * e1[1], q[2] * e1[0] - q[0] * e1[2], q[0] * e1[1] - q[1] * e1[0]];
    const w = (d[0] * k[0] + d[1] * k[1] + d[2] * k[2]) / det;
    if (w < 0 || u + w > 1) continue;
    if ((e2[0] * k[0] + e2[1] * k[1] + e2[2] * k[2]) / det > 0) innen = !innen;
  }
  return innen;
}

// Nachlese 1.1.1: Die gemeldete Stab-Wand zählte nur das Achteck, wie der Planer es am ungeteilten Netz ausrichtet. Die
// Rinne bekommt aber die Längsfase (Spitzen bei r + f in der Fugenebene) und das Achteck richtet sich nach der Fuge –
// die wirkliche Wand war bis 0,8 mm kleiner, ohne Warnung unter der Mindestwand. Und die Fase einer Längsfuge kerbte
// bei versetzten Fugen auch die Schicht, die diese Fuge nicht hat.
await test("Stab-Wand mit Längsfase: zu großer Stab fällt weg (Auto: der nächstkleinere), gemeldete Wand = Wand im Teil; Fase nur in der Schicht mit der Fuge", () => {
  const f = ARMIERUNG_START.fase, r8 = rStehend(8), r4 = rStehend(4);
  const kanalBei = (r: ReturnType<typeof zerlegen>, p: Vec3) => !r.erg.teile.some((t) => imNetz(t.netz, p));
  // (a) Leiste 600 × 17 × 40, Mittelebene quer zu Z: CFK Ø10 (r 5,3) ließe am Rinnenmund 8,5 − 5,3 − 0,8 = 2,4 mm
  const leiste = quader([0, -8.5, -20], [600, 8.5, 20]);
  const zuGross = zerlegerPlanen(zerlegerVorbereiten(leiste), { mittelebene: 2, stab: "cfk-10", kanaele: "keine" });
  assert.equal(zuGross.stab, null);
  assert.ok(zuGross.ok && zuGross.warnungen.includes("Kein Stab: CFK-Stab Ø10 passt nirgends mit 3 mm Wand – kleineren Stab wählen"), zuGross.warnungen.join(" | "));
  const a = zerlegen(leiste, { mittelebene: 2, stab: "auto", kanaele: "keine" });
  const sa = a.plan.stab!;
  assert.equal(sa.halbzeug.id, "cfk-8");
  nahe(sa.wand, 8.5 - r8 - f, 0.01, "Wand an der Fasenspitze"); // 3,4
  assert.ok(a.plan.hinweise.some((h) => /Längsfase 0,8, Wand ≥ 3,4 mm/.test(h)), a.plan.hinweise.join(" | "));
  // im Teil nachgemessen: knapp über der Mittelebene ist bis zur Fasenspitze Kanal, dahinter Material
  assert.ok(kanalBei(a, [300, 8.5 - sa.wand - 0.1, 0.03]) && !kanalBei(a, [300, 8.5 - sa.wand + 0.1, 0.03]), "Fasenspitze der Leiste");
  pruefeAbnahme(a, RINNE(r8) * (sa.kanalBis[0] - sa.kanalVon[0]), "Leiste");
  // (b) Platte 500 × 420 × 17, Mittelebene z = 8,5, versetzte Fugen: der Stab kommt zusätzlich in die Fuge y = 210 –
  // die hat nur die untere Schicht (oben 105/315). Ihre Fase zeigt nach ±Z: unten 8,5 − 5,3 − 0,8 = 2,4 mm bei CFK Ø10
  const platte = quader([0, 0, 0], [500, 420, 17]);
  const pGross = zerlegerPlanen(zerlegerVorbereiten(platte), { mittelebene: "auto", stab: "cfk-10", kanaele: "keine" });
  assert.equal(pGross.stab, null);
  assert.ok(pGross.warnungen.some((w) => /^Kein Stab: CFK-Stab Ø10 passt nirgends mit 3 mm Wand – kleineren Stab wählen \(in die Fuge quer zu Y bei 210 gelegt/.test(w)), pGross.warnungen.join(" | "));
  const b = zerlegen(platte, { mittelebene: "auto", stab: "auto", kanaele: "keine" });
  const sb = b.plan.stab!;
  assert.equal(sb.halbzeug.id, "cfk-8");
  assert.deepEqual(b.plan.versetzt![1], [105, 315]);
  assert.deepEqual(sb.fugen, [{ achse: 2, lage: 8.5, mittelebene: true }, { achse: 1, lage: 210, mittelebene: false }]);
  nahe(sb.wand, 8.5 - r8 - f, 0.01, "Wand unter der Fasenspitze"); // 3,4 zur Unterseite; oben 8,5 − 4,3 = 4,2
  // Werkzeuge: Sechseck in der Mittelebene, in der Fuge y = 210 nur die untere Spitze (Fünfeck) – Volumen 3·f² je mm
  const fasen = sb.werkzeuge.filter((w) => w.art === "prisma" && w.rolle === "fase");
  assert.deepEqual(fasen.map((w) => (w.art === "prisma" ? w.punkte.length : 0)), [6, 5]);
  const lb = sb.kanalBis[0] - sb.kanalVon[0];
  nahe(sb.volumen, (ACHTECK(r8) + 3 * f * f) * lb, 1e-6 * sb.volumen, "Volumen mit einseitiger Fase");
  nahe(b.erg.bilanz.stabGemessen, sb.volumen, 1e-4 * sb.volumen, "Σ Rinnen der Platte");
  pruefeAbnahme(b, (ACHTECK(r8) + 3 * f * f) * lb, "Platte mit einseitiger Fase");
  // obere Schicht: Decke der Rinne bei M + 4,3 ohne Kerbe; untere: Fasenspitze bei M − 5,1
  assert.ok(kanalBei(b, [250, 210.03, 8.5 + r8 - 0.1]) && !kanalBei(b, [250, 210.03, 8.5 + r8 + 0.1]), "Decke ohne Kerbe");
  assert.ok(kanalBei(b, [250, 210.03, 8.5 - r8 - f + 0.1]) && !kanalBei(b, [250, 210.03, 8.5 - r8 - f - 0.1]), "Fasenspitze unten");
  // (c) dieselbe Platte mit zwei Querleisten oben (Hülle bis z = 23, Mittelebene 11,5): über der Achse nur 5,5 mm.
  // CFK Ø4 (r 2,3) lässt 3,2 mm – die Fase der Fuge y = 210 kerbte vorher auch die Decke (bis M + 3,1: 2,4 mm)
  const leisten = quaderUnion([[[0, 0, 0], [500, 420, 17]], [[0, 0, 17], [6, 420, 23]], [[494, 0, 17], [500, 420, 23]]]);
  const c = zerlegen(leisten, { mittelebene: "auto", stab: "auto", kanaele: "keine" });
  const sc = c.plan.stab!;
  assert.equal(sc.halbzeug.id, "cfk-4");
  assert.deepEqual(sc.fugen, [{ achse: 2, lage: 11.5, mittelebene: true }, { achse: 1, lage: 210, mittelebene: false }]);
  nahe(sc.wand, 17 - 11.5 - r4, 0.01, "Wand zur Oberseite"); // 3,2
  assert.ok(kanalBei(c, [250, 210.03, 11.5 + r4 - 0.1]) && !kanalBei(c, [250, 210.03, 11.5 + r4 + 0.2]), "Decke ohne Kerbe (Wand wie gemeldet)");
  assert.ok(kanalBei(c, [250, 210.03, 11.5 - r4 - f + 0.1]), "Fasenspitze unten");
  nahe(sc.volumen, (ACHTECK(r4) + 3 * f * f) * (sc.kanalBis[0] - sc.kanalVon[0]), 1e-6 * sc.volumen, "Volumen");
  nahe(c.erg.bilanz.stabGemessen, sc.volumen, 1e-4 * sc.volumen, "Σ Rinnen mit Querleisten");
  assert.deepEqual(c.erg.fehler, []);
  // (d) Linse 60 × 17 (Ellipse), 22,5° um X gedreht, Mittelebene quer zu Z: der Planer richtet sein Achteck nach dem
  // Querschnitt aus (Wand 3,17), die Rinne steht aber nach der Mittelebene – eine Ecke zeigt zur Haut: 8,5 − 5,3/cos 22,5°
  // = 2,76 mm bei CFK Ø10
  const phi = Math.PI / 8;
  const ellipse: [number, number][] = Array.from({ length: 96 }, (_, k) => {
    const t = (2 * Math.PI * k) / 96, l = 30 * Math.cos(t), m = 8.5 * Math.sin(t);
    return [l * Math.cos(phi) - m * Math.sin(phi), l * Math.sin(phi) + m * Math.cos(phi)];
  });
  const linse = loft(ellipse, [[0, 1], [600, 1]]);
  const lGross = zerlegerPlanen(zerlegerVorbereiten(linse), { mittelebene: 2, stab: "cfk-10", kanaele: "keine" });
  assert.equal(lGross.stab, null);
  assert.ok(lGross.warnungen.some((w) => /^Kein Stab: CFK-Stab Ø10 passt nirgends mit 3 mm Wand/.test(w)), lGross.warnungen.join(" | "));
  const d = zerlegerPlanen(zerlegerVorbereiten(linse), { mittelebene: 2, stab: "auto", kanaele: "keine" });
  assert.equal(d.stab!.halbzeug.id, "cfk-8");
  nahe(d.stab!.wand, 8.5 - r8 / Math.cos(phi), 0.02, "Wand an der Ecke des ausgerichteten Achtecks"); // 3,85
});

if (!schnell) await test("Leistung: Kugel mit ≈ 200 000 Dreiecken in vertretbarer Zeit", () => {
  const netz = kugel([0, 0, 200], 200, 448, 224);
  const dreiecke = netz.indizes.length / 3;
  assert.ok(dreiecke > 190_000, String(dreiecke));
  const t0 = performance.now();
  const v = zerlegerVorbereiten(netz);
  const plan = zerlegerPlanen(v, {});
  const t1 = performance.now();
  const erg = zerlegenRechnen(M, netz, plan);
  const t2 = performance.now();
  console.log(`  ${dreiecke} Dreiecke, ${erg.teile.length} Teile, ${plan.duebel.length} Dübel: Plan ${(t1 - t0).toFixed(0)} ms, Rechnung ${(t2 - t1).toFixed(0)} ms`);
  assert.ok(erg.bilanz.ok, String(erg.bilanz.abweichung));
  assert.deepEqual(erg.fehler, []);
  assert.ok(t2 - t0 < 120_000);
});

console.log(`\n${n} Tests grün`);
