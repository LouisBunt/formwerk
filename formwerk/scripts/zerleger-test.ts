// STL-Zerleger (0.95, Recherche 2026-11-03 (c5)) – Raster, Schnittflächen, Dübel,
// Drucklage, Kanäle über den Armierungs-Planer und die Bilanz. Sollwerte analytisch (Startwerte, F13 druckerfrei):
//   Loch stehend D = 8 + 0,2 + 2·0,2 = 8,60 (rund) · liegend D = 8 + 0,1 + 2·0,2 = 8,50 (Tropfen)
//   Tropfenfläche (3π/4 + 1)·r² · Einführfase ∫₀^f π((r+f−t)² − r²) dt · Kegelspitze π r³/3
// Abnahme: Σ V(Teile) + Σ V(Kanäle) = V(Original) ± 1e-3·V, jedes Teil passt ins Bettmaß, Teile in Drucklage.
//   node scripts/zerleger-test.ts
import assert from "node:assert/strict";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { manifoldLaden } from "../src/netz/manifold.ts";
import { volumen as netzVolumen } from "../src/netz/netz.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { auflageFlaechen, teileAblegen, zerlegenRechnen } from "../src/zerleger/ausfuehren.ts";
import { duebelSetzen, hauptachse2, passtGedreht, rasterPlanen, streckenAbstand, ZERLEGER_START, type ZerlegerEinstellungen, ZerlegerFehler, zerlegerPlanen, zerlegerVorbereiten } from "../src/zerleger/plan.ts";
import { rechteck, teil } from "../src/geometrie/kontur2d.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { armierungPlanen, armierungVorbereiten, freiraumBei, freiraumFeld, sperrzone } from "../src/werkzeuge/armierung-plan.ts";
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
  const b = zerlegerPlanen(zerlegerVorbereiten(quader([0, 0, 0], [400, 100, 100])), { schnittart: "hand", schnitte: [[10, 200, 390], [], []] });
  assert.ok(b.warnungen.filter((w) => /entfällt/.test(w)).length >= 4, b.warnungen.join(" | "));
  assert.equal(b.duebel.filter((d) => d.lage === 200).length, 2);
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
  // Zone (Armierung Review-Fund 8): max(Achteck-Umkreis 4,3/cos 22,5° = 4,65; Rinne 4,3 + 1; Fase 4,3 + 0,8 + Überstand 0,5) + w 3 = 8,6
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

await test("Eingeschlossener Hohlraum neben der Schnittebene bleibt erhalten (Review P1): Σ V = V − 10³ exakt", () => {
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

await test("Schnitte von Hand dicht beieinander (Review P3): zusammengefasst, Verschieben behält die Reihenfolge", () => {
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
  const { weltNetz, lagenLesen, sperrzonenAusSzene, DUEBEL_IDS } = await import("../src/zerleger/befehl.ts");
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
  assert.ok(DUEBEL_IDS.includes("buche-8") && !DUEBEL_IDS.includes("m8") && !DUEBEL_IDS.includes("cfk-rohr-10x8"));
  // Platzhalter-Stab „armierungsstab“ (F9): Ø8, D 8,6, w 3, von x = 10 über 380 mm → Zone 10 − 8,6 … 390 + 8,6, R 4,3·√2 + 3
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
