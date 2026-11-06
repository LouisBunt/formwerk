// Ablage und Anordnung (src/daten/ablage.ts, G8; F13 D4 ohne Druckbett): Ablage rechts der Szene, anordnen von
// Exporteinheiten in Reihen ≤ 300 mm um den Ursprung, Flachlage. Rein, ohne Kern:  node scripts/ablage-test.ts
// Sollwerte von Hand: F1 R8 (Ablage), F5 §8 Nr. 10 (Boden + Deckel nebeneinander), F13 D4 (Reihen ≤ 300, Abstand 10,
// mittig um den Ursprung). Jede Matrix wird an den Ecken nachgerechnet, nicht nur ihr Ergebnis.
import assert from "node:assert/strict";
import { ablageRechts, anordnen, type Box, type Einheit, flachMatrix, groesse, huelle, type Platz, REIHE_BREITE } from "../src/daten/ablage.ts";
import { NormFehler } from "../src/daten/normteile.ts";
import type { Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const nahe = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const naheV = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.length === b.length && a.every((x, i) => nahe(x, b[i], eps));

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => ({ min: [x0, y0, z0], max: [x1, y1, z1] });
const einheit = (id: string, b: Box): Einheit => ({ id, ...b });
// Hülle der 8 Ecken nach der Matrix – unabhängig von der Box, die anordnen selbst meldet
function abgebildet(m: Matrix4, b: Box): Box {
  const ecken: Vec3[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) ecken.push(anwenden(m, [x, y, z]));
  return huelle(ecken.map((p) => ({ min: p, max: p })));
}
const det3 = (m: Matrix4) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
// Starr (det +1, Spalten orthonormal), Ecken landen genau auf der gemeldeten Box, z-min 0
function pruefePlatz(p: Platz, e: Einheit) {
  assert.ok(nahe(det3(p.matrix), 1), `${p.id}: det ${det3(p.matrix)}`);
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    const s = p.matrix[a * 4] * p.matrix[b * 4] + p.matrix[a * 4 + 1] * p.matrix[b * 4 + 1] + p.matrix[a * 4 + 2] * p.matrix[b * 4 + 2];
    assert.ok(nahe(s, a === b ? 1 : 0), `${p.id}: Spalten ${a}/${b}`);
  }
  const h = abgebildet(p.matrix, e);
  assert.ok(naheV(h.min, p.min) && naheV(h.max, p.max), `${p.id}: ${JSON.stringify(h)} ≠ ${JSON.stringify([p.min, p.max])}`);
  assert.ok(nahe(p.min[2], 0), `${p.id}: z-min ${p.min[2]}`);
}
const ueberlappen = (a: Box, b: Box, abstand: number) => a.min[0] < b.max[0] + abstand - 1e-9 && b.min[0] < a.max[0] + abstand - 1e-9 && a.min[1] < b.max[1] + abstand - 1e-9 && b.min[1] < a.max[1] + abstand - 1e-9;

test("R8 ablageRechts: Reihe ab x_max + 15, vorn bündig, Abstände 6 bzw. 10, alle z-min 0", () => {
  const szene = box(-20, -10, 0, 50, 30, 40);
  const a = einheit("a", box(0, 0, -2, 20, 20, 8)), b = einheit("b", box(5, -5, 10, 15, 5, 30)), c = einheit("c", box(-3, -3, 0, 3, 3, 6));
  for (const abstand of [6, 10]) {
    const p = ablageRechts(szene, [a, b, c], { abstand });
    assert.deepEqual(p.map((x) => x.min), [[65, -10, 0], [85 + abstand, -10, 0], [95 + 2 * abstand, -10, 0]]);
    p.forEach((x, i) => pruefePlatz(x, [a, b, c][i]));
    for (let i = 1; i < p.length; i++) assert.ok(nahe(p[i].min[0] - p[i - 1].max[0], abstand), "Lücke = Abstand");
    assert.ok(p.every((x) => !x.gedreht));
  }
  assert.deepEqual(ablageRechts(szene, [a], { abstand: 6, luecke: 30 })[0].min, [80, -10, 0]);
  assert.deepEqual(ablageRechts(null, [a], { abstand: 6 })[0].min, [0, 0, 0], "leere Szene: ab dem Ursprung");
});

// F5 §8 Nr. 10: Gehäuse – Boden und Deckel mit gleichem Grundriss (Wand 2), Abstand 10 zwischen den Teilen
const gehaeuse = (innenB: number, innenT: number): Einheit[] => {
  const b = innenB + 4, t = innenT + 4;
  return [einheit("boden", box(-b / 2, -t / 2, 0, b / 2, t / 2, 42.2)), einheit("deckel", box(-b / 2, -t / 2, 40, b / 2, t / 2, 42.45))];
};
const mitteXY = (ps: readonly Platz[]) => {
  const h = huelle(ps);
  return [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2];
};

test("anordnen F5: 100 × 60 nebeneinander (104 + 10 + 104 = 218 ≤ 300), mittig um den Ursprung, z-min 0", () => {
  const e = gehaeuse(100, 60);
  const a = anordnen(e, { abstand: 10 });
  assert.equal(REIHE_BREITE, 300);
  assert.equal(a.reihen, 1);
  assert.deepEqual(a.plaetze.map((p) => [p.min[0], p.max[0], p.min[1], p.max[1]]), [[-109, -5, -32, 32], [5, 109, -32, 32]]);
  a.plaetze.forEach((p, i) => pruefePlatz(p, e[i]));
  assert.ok(a.plaetze.every((p) => !p.gedreht));
});

test("anordnen: Reihen ≤ 300 (200 + 10 + 90 = 300 passt genau), dann dahinter; Belegung mittig um den Ursprung", () => {
  const e = [einheit("a", box(0, 0, 0, 200, 50, 10)), einheit("b", box(5, 5, 2, 95, 45, 7)), einheit("c", box(0, 0, 0, 10, 10, 3)), einheit("d", box(-20, 0, 0, 130, 30, 3))];
  const a = anordnen(e, { abstand: 10 });
  assert.equal(a.reihen, 2);
  // vor dem Zentrieren: a 0…200, b 210…300 (Reihe 1, Tiefe 50); c 0…10, d 20…170 bei y 60 (Reihe 2) → Hülle 300 × 90
  assert.deepEqual(a.plaetze.map((p) => [p.min[0], p.min[1]]), [[-150, -45], [60, -45], [-150, 15], [-130, 15]]);
  a.plaetze.forEach((p, i) => pruefePlatz(p, e[i]));
  assert.ok(naheV(mitteXY(a.plaetze), [0, 0]));
  // schmalere Reihe: breite 250 → b passt nicht mehr neben a
  const s = anordnen(e, { abstand: 10, breite: 250 });
  assert.equal(s.reihen, 3);
  assert.ok(nahe(s.plaetze[1].min[0] - s.plaetze[0].min[0], 0) && nahe(s.plaetze[1].min[1] - s.plaetze[0].max[1], 10), "b in Reihe 2, 10 mm hinter a");
});

test("anordnen: zu breite Einheit (400 × 20) bekommt ihre eigene Reihe; mit drehen liegt sie 90° gedreht", () => {
  const e = [einheit("klein", box(0, 0, 0, 30, 30, 5)), einheit("lang", box(0, 0, 0, 400, 20, 5)), einheit("rest", box(0, 0, 0, 30, 30, 5))];
  const a = anordnen(e, { abstand: 10 });
  assert.equal(a.reihen, 3);
  assert.ok(a.plaetze.every((p) => !p.gedreht));
  assert.ok(nahe(a.plaetze[1].max[0] - a.plaetze[1].min[0], 400));
  a.plaetze.forEach((p, i) => pruefePlatz(p, e[i]));
  const d = anordnen(e, { abstand: 10, drehen: true });
  assert.deepEqual(d.plaetze.map((p) => p.gedreht), [false, true, false]);
  assert.equal(d.reihen, 1); // 30 + 10 + 20 + 10 + 30 = 100
  d.plaetze.forEach((p, i) => pruefePlatz(p, e[i]));
  assert.ok(nahe(d.plaetze[1].max[1] - d.plaetze[1].min[1], 400));
});

test("anordnen: viele Einheiten (Abstand 10) – nichts überlappt, jede Reihe ≤ 300, mittig; z-min exakt 0; Grenzfälle", () => {
  const e: Einheit[] = [];
  for (let i = 0; i < 24; i++) e.push(einheit(`p${i}`, box(i, -i, 2 * i, i + 20 + (i % 4) * 29, -i + 15 + (i % 3) * 21, 2 * i + 5 + i)));
  const a = anordnen(e, { abstand: 10 });
  a.plaetze.forEach((p) => pruefePlatz(p, e.find((x) => x.id === p.id)!));
  for (let i = 0; i < a.plaetze.length; i++) for (let j = i + 1; j < a.plaetze.length; j++) assert.ok(!ueberlappen(a.plaetze[i], a.plaetze[j], 10), `${a.plaetze[i].id}/${a.plaetze[j].id}`);
  const zeilen = new Map<number, Platz[]>();
  for (const p of a.plaetze) zeilen.set(p.min[1], [...(zeilen.get(p.min[1]) ?? []), p]);
  assert.equal(zeilen.size, a.reihen);
  for (const r of zeilen.values()) assert.ok(Math.max(...r.map((p) => p.max[0])) - Math.min(...r.map((p) => p.min[0])) <= 300 + 1e-9);
  assert.ok(naheV(mitteXY(a.plaetze), [0, 0]));
  // „Krummer“ Kernwert: z-min landet EXAKT auf 0 (Matrix nicht geglättet), auch gedreht und zentriert
  const krumm = -2.0000000001234567;
  const k = [einheit("k", box(0.1, 0.2, krumm, 330.3, 120.7, 7.3)), einheit("l", box(0, 0, krumm, 124, 104, 1))];
  for (const p of anordnen(k, { abstand: 10, drehen: true }).plaetze) assert.equal(anwenden(p.matrix, k.find((x) => x.id === p.id)!.min)[2], 0, `${p.id}: z-min exakt 0`);
  assert.equal(anwenden(ablageRechts(null, k, { abstand: 6 })[0].matrix, k[0].min)[2], 0);
  assert.deepEqual(anordnen([], { abstand: 6 }), { plaetze: [], reihen: 0 });
  assert.throws(() => anordnen(k, { abstand: -1 }), NormFehler);
  assert.throws(() => anordnen(k, { abstand: 1, breite: 0 }), NormFehler);
});

test("flachMatrix: n → +Z bzw. −Z mit kleinstem Winkel, starr; entgegengesetzt = 180° um X", () => {
  assert.deepEqual(flachMatrix([0, 0, 1]), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(flachMatrix([0, 0, -1]), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
  assert.deepEqual(flachMatrix([0, 0, 1], -1), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
  // +Y nach oben: 90° um +X (y → z, z → −y)
  assert.deepEqual(flachMatrix([0, 1, 0]), [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(anwenden(flachMatrix([1, 0, 0]), [1, 0, 0]), [0, 0, 1]);
  assert.deepEqual(anwenden(flachMatrix([0, 1, 0], -1), [0, 1, 0]), [0, 0, -1]);
  // Zufallsrichtungen (fester Startwert): R·n̂ = Ziel, RᵀR = I, det +1, Drehwinkel = ∠(n, Ziel), Achse ⟂ beiden
  let saat = 12345;
  const zufall = () => ((saat = (saat * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < 200; i++) {
    const v: Vec3 = [zufall(), zufall(), zufall()];
    const l = Math.hypot(...v);
    if (l < 0.1) continue;
    for (const ziel of [1, -1] as const) {
      const m = flachMatrix(v, ziel);
      const bild = anwenden(m, [v[0] / l, v[1] / l, v[2] / l]);
      assert.ok(naheV(bild, [0, 0, ziel], 1e-12), JSON.stringify(bild));
      assert.ok(nahe(det3(m), 1, 1e-12));
      const winkel = Math.acos(Math.max(-1, Math.min(1, (m[0] + m[5] + m[10] - 1) / 2)));
      assert.ok(nahe(winkel, Math.acos((v[2] / l) * ziel), 1e-9), `Winkel ${winkel}`);
      // Achse k = n × Ziel bleibt fest
      const k: Vec3 = [v[1] * ziel, -v[0] * ziel, 0];
      if (Math.hypot(k[0], k[1]) > 1e-6) assert.ok(naheV(anwenden(m, k), k, 1e-12));
      assert.deepEqual(m.slice(12), [0, 0, 0, 1], "ohne Verschiebung");
    }
  }
  // Nahe an den Polen kein Schrägstand: (1e-6, 0, ±1) liegt danach exakt auf der Achse (Fund GPT-Review)
  for (const ziel of [1, -1] as const)
    for (const v of [[1e-6, 0, 1], [1e-6, 0, -1], [0, -3e-9, 1], [2e-12, 1e-12, -1]] as Vec3[]) {
      const m = flachMatrix(v, ziel);
      const l = Math.hypot(...v);
      const bild = anwenden(m, [v[0] / l, v[1] / l, v[2] / l]);
      assert.ok(Math.abs(bild[0]) < 1e-15 && Math.abs(bild[1]) < 1e-15 && nahe(bild[2], ziel, 1e-15), `${v} → ${bild}`);
      assert.ok(nahe(det3(m), 1, 1e-12));
    }
  // (1, 1, 1): 54,7356°
  const m = flachMatrix([1, 1, 1]);
  assert.ok(nahe(Math.acos((m[0] + m[5] + m[10] - 1) / 2), Math.acos(1 / Math.sqrt(3)), 1e-12));
  assert.throws(() => flachMatrix([0, 0, 0]), NormFehler);
  // Quader 30 × 10 × 20, die Fläche mit Normale +Y soll nach unten (−Z): danach 30 × 20 × 10
  const q = box(0, 0, 0, 30, 10, 20);
  const r = flachMatrix([0, 1, 0], -1);
  const gedreht = abgebildet(r, q);
  assert.ok(naheV(groesse(gedreht), [30, 20, 10]));
});

console.log(`\nAlle ${n} Ablage-Tests bestanden.`);
