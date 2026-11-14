// Armierung F9 (entwurf/funktionen/F09-armierung-fuer-grossrequisiten-stabkanal.md §tests) – Halbzeug-Katalog,
// Kanalmaß, Fugen, Freiraum, Auto-Achse, Wand, Stab, Werkzeugnetze und die Kern-Fälle K1–K5. Sollwerte analytisch
// aus den Startwerten (Formwerk druckerfrei, F13): z stehend/offen 0,2 · liegend 0,1 · s 0,2 → Ø8: D 8,60 / 8,50.
// Die alten Profilwerte (Zaribo 8,65/8,50) nur als Plausibilität (|ΔD| ≤ 0,05).
//   node scripts/armierung-test.ts               → rein + Kern (WASM) + Netz (manifold)
//   node scripts/armierung-test.ts --kern=nativ  → Kern-Fälle mit fwkern
import assert from "node:assert/strict";
import type { NetzQuelle } from "../src/analyse/bvh.ts";
import { FUGEN_VORGABE } from "../src/analyse/fugen.ts";
import { HALBZEUG_IDS, HALBZEUGE, querschnitt, stabKennwerte } from "../src/daten/halbzeuge.ts";
import type { KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { pruefen as netzPruefen, volumen as netzVolumen } from "../src/netz/netz.ts";
import { kanalAbziehenKoerper, kanalAbziehenNetz } from "../src/werkzeuge/armierung-anwenden.ts";
import {
  achseVorschlagen, ARMIERUNG_START, type ArmEinstellungen, armierungPlanen, armierungVorbereiten, type ArmTeil, epoxidMenge, freiraumBei, hauptachse, kanalMass,
  laengsfasePunkte, profilFlaeche, profilPunkte, sperrzone, stabZuschnitt, vieleckFlaeche,
} from "../src/werkzeuge/armierung-plan.ts";
import { anwenden, drehung, matMal } from "../src/werkzeuge/mathe.ts";
import { werkzeugVolumen } from "../src/werkzeuge/werkzeugbau.ts";
import { polyEcken, polyFlaeche, werkzeugNetz } from "../src/werkzeuge/werkzeugnetz.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
const nurKern = kernArt === "nativ";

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
const relNahe = (ist: number, soll: number, rel: number, was = "") => assert.ok(Math.abs(ist - soll) <= rel * Math.abs(soll), `${was}: ist ${ist}, soll ${soll} (rel ${rel})`);

// ── Netze von Hand ─────────────────────────────────────────────────────────────────────────────────────────
// Sechsflächner aus 8 Ecken (Reihenfolge wie ein Quader: Bit 0 = x, Bit 1 = y, Bit 2 = z), Windung nach außen
const HEX = [[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]];
const hexNetz = (ecken: Vec3[]): NetzQuelle => ({ positionen: Float32Array.from(ecken.flat()), indizes: Uint32Array.from(HEX.flat()) });
const quaderEcken = (min: Vec3, max: Vec3): Vec3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((b) => [b & 1 ? max[0] : min[0], b & 2 ? max[1] : min[1], b & 4 ? max[2] : min[2]]);
const quader = (min: Vec3, max: Vec3): NetzQuelle => hexNetz(quaderEcken(min, max));
const teil = (name: string, netz: NetzQuelle, matrix?: Matrix4): ArmTeil => ({ id: name, name, netz, ...(matrix && { matrix }) });
// Kegelstumpf entlang +x: r0 bei x = 0, r1 bei x = L, m Segmente
function kegelstumpf(r0: number, r1: number, L: number, m = 64): NetzQuelle {
  const p: number[] = [], ix: number[] = [];
  for (const [x, r] of [[0, r0], [L, r1]]) for (let k = 0; k < m; k++) p.push(x, r * Math.cos((2 * Math.PI * k) / m), r * Math.sin((2 * Math.PI * k) / m));
  p.push(0, 0, 0, L, 0, 0);
  const c0 = 2 * m, c1 = 2 * m + 1;
  for (let k = 0; k < m; k++) {
    const a = k, b = (k + 1) % m;
    ix.push(c0, b, a, c1, m + a, m + b, a, b, m + b, a, m + b, m + a);
  }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
const winkelGrad = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b))) * 180) / Math.PI;
const abstandLinie = (p: Vec3, o: Vec3, a: Vec3) => {
  const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  const l = Math.hypot(...a), t = (d[0] * a[0] + d[1] * a[1] + d[2] * a[2]) / l;
  return Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - t * t));
};
const plan = (teile: ArmTeil[], e: ArmEinstellungen) => armierungPlanen(armierungVorbereiten(teile), e);
const fehlerText = (p: ReturnType<typeof plan>) => p.fehler.map((f) => f.text).join(" | ");
const warnText = (p: ReturnType<typeof plan>) => p.warnungen.map((f) => f.text).join(" | ");

// Startwerte: Kanal-Ø Ø8 + s 0,2
const D_STEHEND = 8 + ARMIERUNG_START.zugabeStehend + 0.4; // 8,60
const D_LIEGEND = 8 + ARMIERUNG_START.zugabeLiegend + 0.4; // 8,50

if (!nurKern) {
  await test("Halbzeug-Katalog: Regeln, Querschnitt, Masse und EI analytisch", () => {
    assert.ok(HALBZEUG_IDS.length >= 16);
    for (const id of HALBZEUG_IDS) {
      const h = HALBZEUGE[id];
      assert.equal(h.id, id);
      assert.ok(Object.isFrozen(h) && Object.isFrozen(h.handelslaengen), `${id} eingefroren`);
      assert.equal(h.eingemessen, false);
      assert.ok(h.quelle.length > 5, `${id}: Quelle`);
      assert.ok(h.d > h.di && h.handelslaengen.length > 0);
      assert.ok([...h.handelslaengen].every((x, i, a) => i === 0 || x > a[i - 1]), `${id}: Längen aufsteigend`);
    }
    for (const id of ["cfk-6", "cfk-8", "cfk-10", "cfk-rohr-10x8", "cfk-rohr-12x10", "alu-8", "alu-10", "alu-rohr-10x1", "alu-rohr-12x1", "gfk-8", "buche-8", "buche-10", "buche-12", "m6", "m8", "m10"]) assert.ok(HALBZEUGE[id], id);
    // CFK Ø8, 1 m: A = 16π = 50,265 mm², m = A·L·ρ = 77,91 g; EI = 140 GPa · π·8⁴/64 = 28,149 N·m²
    const k = stabKennwerte(HALBZEUGE["cfk-8"], 1000);
    nahe(k.masse, 16 * Math.PI * 1.55, 1e-9, "Masse CFK 8");
    nahe(k.EI, (140 * Math.PI * 4096) / 64 / 1000, 1e-9, "EI CFK 8");
    // Rohr 12×10: A = π/4·(144 − 100) = 11π; M8: As 36,6 mm² → 0,287 kg/m
    nahe(querschnitt(HALBZEUGE["alu-rohr-12x1"]).A, 11 * Math.PI, 1e-9, "Rohr");
    nahe(stabKennwerte(HALBZEUGE.m8, 1000).masse, 36.6 * 7.85, 1e-6, "M8 kg/m");
    assert.equal(HALBZEUGE.m8.klebespalt, 0.3);
    assert.equal(HALBZEUGE["cfk-8"].klebespalt, 0.2);
  });

  await test("Kanalmaß aus den Startwerten (Ø8 stehend/offen 8,60, liegend 8,50; Profil-Plausibilität)", () => {
    nahe(kanalMass(8, 0.2, "stehend").D, 8.6, 1e-12, "stehend");
    nahe(kanalMass(8, 0.2, "offen").D, 8.6, 1e-12, "offen = stehend");
    nahe(kanalMass(8, 0.2, "liegend").D, 8.5, 1e-12, "liegend");
    assert.equal(kanalMass(8, 0.2, "offen").profil, "achteck");
    assert.equal(kanalMass(8, 0.2, "liegend").profil, "tropfen");
    assert.equal(kanalMass(8, 0.2, "stehend").profil, "rund");
    // wie Szene: Tropfen bei |a·Z| < 0,707
    assert.equal(kanalMass(8, 0.2, "szene", { achse: [1, 0, 0] }).profil, "tropfen");
    nahe(kanalMass(8, 0.2, "szene", { achse: [1, 0, 0] }).D, 8.5, 1e-12, "Szene waagrecht");
    assert.equal(kanalMass(8, 0.2, "szene", { achse: [0, 0.5, 1] }).profil, "rund");
    // M8 mit s 0,3: 8 + 0,2 + 0,6
    nahe(kanalMass(8, HALBZEUGE.m8.klebespalt, "stehend").D, 8.8, 1e-12, "M8");
    // Plausibilität gegen die alten Zaribo-Profilwerte 8,65 / 8,50
    assert.ok(Math.abs(kanalMass(8, 0.2, "stehend").D - 8.65) <= 0.05 + 1e-12);
    assert.ok(Math.abs(kanalMass(8, 0.2, "liegend").D - 8.5) <= 0.05 + 1e-12);
    assert.equal(kanalMass(8, 0.2, "stehend").herleitung, "8 + 0,2 + 2·0,2 = 8,6");
    // Wand: Vorgabe max(3; 2·2·0,45) = 3, harte Grenze 0,9
    assert.equal(ARMIERUNG_START.wand, 3);
    assert.equal(ARMIERUNG_START.wandMin, 0.9);
    assert.throws(() => kanalMass(0, 0.2, "offen"));
  });

  await test("Profile: Flächen analytisch, Längsfase 4,15 / 0,90", () => {
    const r = 4.25;
    relNahe(vieleckFlaeche(profilPunkte("tropfen", r)), profilFlaeche("tropfen", r), 2e-3, "Tropfen");
    relNahe(vieleckFlaeche(profilPunkte("achteck", r)), 8 * Math.tan(Math.PI / 8) * r * r, 1e-9, "Achteck");
    relNahe(vieleckFlaeche(profilPunkte("rund", r)), Math.PI * r * r, 3e-3, "rund (48-Eck)");
    // Review Fund 10: kleiner Stab – die Fase wird auf (√2 − 1)·r begrenzt, die Ecke bleibt auf dem Kreis
    const klein = laengsfasePunkte(1.75, 0.8);
    nahe(Math.hypot(klein[1][0], klein[1][1]), 1.75, 1e-9, "kleiner Stab: auf dem Kreis");
    nahe(klein[0][1], 1.75 * Math.SQRT2, 1e-9, "kleiner Stab: c = r√2");
    const lf = laengsfasePunkte(4.25, 0.8);
    nahe(lf[1][1], 4.15, 0.01, "x_c");
    nahe(lf[1][0], 0.9, 0.01, "y_c");
    // (x_c, y_c) liegt auf dem Kreis r
    nahe(Math.hypot(lf[1][0], lf[1][1]), 4.25, 1e-9, "auf dem Kreis");
  });

  await test("Stab: 1250 → 1244 mm, 2-m-Stange; Buche → Muffe; Epoxid", () => {
    const z = stabZuschnitt(1250, HALBZEUGE["cfk-8"], 3);
    assert.equal(z.laenge, 1244);
    assert.equal(z.handelslaenge, 2000);
    assert.match(z.hinweis, /1244 mm → 2-m-Stange/);
    const b = stabZuschnitt(1250, HALBZEUGE["buche-8"], 3);
    assert.equal(b.handelslaenge, null);
    assert.match(b.hinweis, /länger als 1000 mm – Muffe später/);
    // (A·L − πd²/4·L_stab)·1,3: Tropfen r 4,25, L 1250, d 8, L_stab 1244
    const A = ((3 * Math.PI) / 4 + 1) * 4.25 ** 2;
    nahe(epoxidMenge(A, 1250, 8, 1244), ((A * 1250 - 16 * Math.PI * 1244) * 1.3) / 1000, 1e-9, "Epoxid");
  });

  await test("Werkzeugnetze: Polyhole-Volumen analytisch, geschlossen, nach außen", () => {
    const r = 4.3;
    const nE = polyEcken(r);
    assert.equal(nE % 4, 0);
    assert.ok(r * (1 / Math.cos(Math.PI / nE) - 1) <= 0.01);
    const z = werkzeugNetz({ art: "zylinder", basis: [1, 2, 3], achse: [0, 1, 0], radius: r, hoehe: 50, rolle: "schaft" });
    relNahe(netzVolumen(z), polyFlaeche(r, nE) * 50, 1e-5, "Zylinder");
    assert.ok(netzPruefen(z).geschlossen);
    const k = werkzeugNetz({ art: "kegel", basis: [0, 0, 0], achse: [0, 0, 1], radius1: r, radius2: 0, hoehe: r, rolle: "schaft" });
    relNahe(netzVolumen(k), (polyFlaeche(r, nE) * r) / 3, 1e-5, "Kegel");
    assert.ok(netzPruefen(k).geschlossen);
    const kf = werkzeugNetz({ art: "kegel", basis: [0, 0, 0], achse: [1, 0, 0], radius1: 5, radius2: 4, hoehe: 1, rolle: "fase" });
    const n5 = polyEcken(5);
    relNahe(netzVolumen(kf), (polyFlaeche(5, n5) / 3) * (1 + 0.8 + 0.64), 1e-5, "Kegelstumpf");
    const a = werkzeugNetz({ art: "achteck", basis: [0, 0, 0], achse: [1, 0, 0], u: [0, 0, 1], r, hoehe: 20 });
    relNahe(netzVolumen(a), 8 * Math.tan(Math.PI / 8) * r * r * 20, 1e-5, "Achteck");
    assert.ok(netzPruefen(a).geschlossen);
    // Tropfen: Fläche zwischen exaktem Tropfen und +Sehne; nie kleiner
    const t = werkzeugNetz({ art: "tropfen", ebene: { ursprung: [0, 0, 0], normale: [1, 0, 0], xRichtung: [0, 0, 1] }, bogen: { a: [0, -4.25 * Math.SQRT1_2, 4.25 * Math.SQRT1_2], m: [0, 0, -4.25], b: [0, 4.25 * Math.SQRT1_2, 4.25 * Math.SQRT1_2] }, spitze: [0, 0, 4.25 * Math.SQRT2], punkte: [], richtung: [1, 0, 0], hoehe: 10, rolle: "schaft" });
    const vt = netzVolumen(t), soll = ((3 * Math.PI) / 4 + 1) * 4.25 ** 2 * 10;
    assert.ok(vt >= soll * (1 - 1e-6) && vt <= soll * 1.005, `Tropfen ${vt} ≈ ${soll}`);
    assert.ok(netzPruefen(t).geschlossen);
  });

  await test("Freiraum (Fund 6): Hälften 200×40×20 → 20 in der Mitte; T-Fall (y 2, z 19) → 1,0", () => {
    const v = armierungVorbereiten([teil("A", quader([0, 0, 0], [200, 40, 20])), teil("B", quader([0, 0, 20], [200, 40, 40]))]);
    nahe(freiraumBei(v, [100, 20, 20], [1, 0, 0]), 20, 1e-6, "Mitte");
    nahe(freiraumBei(v, [100, 20, 10], [1, 0, 0]), 10, 1e-6, "untere Hälfte");
    const t = armierungVorbereiten([teil("A", quader([0, 0, 0], [200, 40, 20])), teil("B", quader([0, 5, 20], [200, 35, 40]))]);
    nahe(freiraumBei(t, [100, 2, 19], [1, 0, 0]), 1.0, 0.02, "T-Fall");
    // außerhalb: negativ
    assert.ok(freiraumBei(t, [100, 2, 21], [1, 0, 0]) < 0);
  });

  await test("Fugen: Spalt 0,5 ist Fuge, Spalt 1,5 → „Achse verlässt das Material bei t = 100–101,5“", () => {
    const e: ArmEinstellungen = { endwand: 0 };
    const p05 = plan([teil("A", quader([0, 0, 0], [100, 40, 40])), teil("B", quader([100.5, 0, 0], [200.5, 40, 40]))], e);
    assert.ok(p05.ok, fehlerText(p05));
    assert.equal(p05.querfugen.length, 1);
    nahe(p05.querfugen[0].t, 100, 0.01, "Fuge auf der Fläche von Teil A (x = 100)");
    const p15 = plan([teil("A", quader([0, 0, 0], [100, 40, 40])), teil("B", quader([101.5, 0, 0], [201.5, 40, 40]))], e);
    assert.ok(!p15.ok);
    assert.match(fehlerText(p15), /Achse verlässt das Material bei t = 100–101,5 mm/);
  });

  await test("Auto-Achse: Quader 200×40×40 (30° um Z, 20° um Y) – Richtung < 0,1°, Mittellinie < 0,05", () => {
    const M = matMal(drehung([0, 1, 0], 20), drehung([0, 0, 1], 30));
    const v = armierungVorbereiten([teil("Q", quader([-100, -20, -20], [100, 20, 20]), M)]);
    const a = achseVorschlagen(v);
    const soll = anwenden(M, [1, 0, 0]);
    assert.ok(winkelGrad(a.richtung, soll) < 0.1, `Winkel ${winkelGrad(a.richtung, soll)}°`);
    assert.ok(abstandLinie(a.punkt, [0, 0, 0], soll) < 0.05, `Abstand ${abstandLinie(a.punkt, [0, 0, 0], soll)}`);
    // Hauptachse allein (Flächen-PCA) ist hier schon fast exakt (Float32-Netz)
    assert.ok(winkelGrad(hauptachse(v.bvhs).richtung, soll) < 1e-3, `PCA ${winkelGrad(hauptachse(v.bvhs).richtung, soll)}°`);
  });

  await test("Auto-Achse: Kegelstumpf r 20 → 10 ergibt die Kegelachse", () => {
    const v = armierungVorbereiten([teil("K", kegelstumpf(20, 10, 200))]);
    const a = achseVorschlagen(v);
    assert.ok(winkelGrad(a.richtung, [1, 0, 0]) < 0.5, `Winkel ${winkelGrad(a.richtung, [1, 0, 0])}°`);
    assert.ok(abstandLinie(a.punkt, [0, 0, 0], [1, 0, 0]) < 0.1, `Abstand ${abstandLinie(a.punkt, [0, 0, 0], [1, 0, 0])}`);
  });

  await test("Auto-Achse: Längshälften – Achse in der Fugenebene (< 0,01), Längsfuge über die ganze Länge", () => {
    const v = armierungVorbereiten([teil("A", quader([0, 0, 0], [200, 40, 20])), teil("B", quader([0, 0, 20], [200, 40, 40]))]);
    const a = achseVorschlagen(v);
    assert.ok(a.fuge !== null, "Längsfuge erkannt");
    nahe(a.punkt[2], 20, 0.01, "z der Achse");
    assert.ok(Math.abs(a.richtung[2]) < 1e-6, "Richtung in der Ebene");
    const p = armierungPlanen(v, { lage: "liegend", endwand: 0 });
    assert.ok(p.ok, fehlerText(p));
    assert.equal(p.laengsfugen.length, 1);
    nahe(p.laengsfugen[0].t1 - p.laengsfugen[0].t0, 200, 0.01, "Länge der Längsfuge");
    assert.equal(p.querfugen.length, 0);
    // je Hälfte zeigt die Tropfenspitze vom Schnitt weg ins Teil
    const ta = p.teile.find((t) => t.id === "A")!, tb = p.teile.find((t) => t.id === "B")!;
    nahe(ta.u[2], -1, 1e-9, "A oben = −Z");
    nahe(tb.u[2], 1, 1e-9, "B oben = +Z");
    assert.ok(p.montage.some((z) => /Hälften A/.test(z)));
  });

  await test("Fugenarten: drei Quader à 100 → Querfugen bei 100/200; schräge Fuge 30° ohne Fase", () => {
    const p = plan([teil("1", quader([0, 0, 0], [100, 40, 40])), teil("2", quader([100, 0, 0], [200, 40, 40])), teil("3", quader([200, 0, 0], [300, 40, 40]))], { endwand: 5 });
    assert.ok(p.ok, fehlerText(p));
    assert.deepEqual(p.querfugen.map((q) => Math.round(q.t * 100) / 100), [100, 200]);
    for (const q of p.querfugen) assert.ok(!q.schraeg);
    // Mittelteil: zwei Querfugen-Fasen; Endteile je eine
    const fasen = (id: string) => p.teile.find((t) => t.id === id)!.stuecke.filter((s) => s.form === "kegel" && s.rolle === "fase").length;
    assert.deepEqual([fasen("1"), fasen("2"), fasen("3")], [1, 2, 1]);
    // schräg: Trennebene x = 100 + (z − 20)·tan 30° (|n·a| = cos 30° = 0,87)
    const tan = Math.tan(Math.PI / 6);
    const ecken = quaderEcken([0, 0, 0], [200, 40, 40]);
    const links = ecken.map((q): Vec3 => (q[0] > 100 ? [100 + (q[2] - 20) * tan, q[1], q[2]] : q));
    const rechts = ecken.map((q): Vec3 => (q[0] < 100 ? [100 + (q[2] - 20) * tan, q[1], q[2]] : q));
    const s = plan([teil("L", hexNetz(links)), teil("R", hexNetz(rechts))], { endwand: 5 });
    assert.ok(s.ok, fehlerText(s));
    assert.equal(s.querfugen.length, 1);
    assert.ok(s.querfugen[0].schraeg);
    nahe(s.querfugen[0].t, 100, 0.01, "schräge Fuge auf der Achse");
    assert.ok(s.teile.every((t) => !t.stuecke.some((x) => x.form === "kegel" && x.rolle === "fase")));
    assert.ok(s.hinweise.some((h) => /keine Fase an der schrägen Fuge/.test(h)), s.hinweise.join(" | "));
  });

  await test("Maw-Muster: A-Fugen 400/800, B-Fugen 465/865 → 4 Querfugen; B1 nur Fase bei 465", () => {
    const A = [[0, 400], [400, 800], [800, 1200]], B = [[0, 465], [465, 865], [865, 1200]];
    const teile = [
      ...A.map(([x0, x1], i) => teil(`A${i + 1}`, quader([x0, 0, 20], [x1, 40, 40]))),
      ...B.map(([x0, x1], i) => teil(`B${i + 1}`, quader([x0, 0, 0], [x1, 40, 20]))),
    ];
    const p = plan(teile, { lage: "offen", endwand: 5 });
    assert.ok(p.ok, fehlerText(p));
    assert.deepEqual(p.querfugen.map((q) => Math.round(q.t)), [400, 465, 800, 865]);
    const b1 = p.teile.find((t) => t.id === "B1")!;
    const fasen = b1.stuecke.filter((s) => s.form === "kegel" && s.rolle === "fase");
    assert.equal(fasen.length, 1);
    nahe((fasen[0].von + fasen[0].bis) / 2, 465 - 0.15, 0.5, "Fase an 465");
    assert.ok(p.laengsfugen.length >= 1, "Längsfugen");
  });

  await test("Wand rund (Fund 7): Quader 200×11×11 stehend – Wand 1,2 mit Warnung, größter Stab 4,4", () => {
    const p = plan([teil("Q", quader([0, -5.5, -5.5], [200, 5.5, 5.5]))], { lage: "stehend", endwand: 0, rinne: false });
    assert.ok(p.ok, fehlerText(p));
    nahe(p.mass.D, D_STEHEND, 1e-12, "D");
    nahe(p.wand.min, 5.5 - D_STEHEND / 2, 0.02, "Wand");
    assert.match(warnText(p), /Wand 1,2 mm unter 3 mm/);
    assert.ok(p.roteRinge.length > 0);
    // größter Stab: 2·(5,5 − 3) − 0,2 − 0,4 = 4,4
    nahe(p.groessterStab.d, 2 * (5.5 - 3) - 0.2 - 0.4, 0.02, "größter Stab");
    // mit Luftrinne (Tiefe 1,0) bleiben 0,2 mm – unter der Grenze 0,9: Fehler
    const pr = plan([teil("Q", quader([0, -5.5, -5.5], [200, 5.5, 5.5]))], { lage: "stehend", endwand: 0 });
    assert.match(fehlerText(pr), /Wand 0,2 mm unter der Grenze 0,9 mm/);
    // Review Fund 5: der größte Stab rechnet die Rinne (feste Tiefe 1) mit: r + 1 ≤ 2,5 → D 3 → d = 3 − 0,2 − 0,4
    nahe(pr.groessterStab.d, 2 * (5.5 - 3 - 1) - 0.2 - 0.4, 0.02, "größter Stab mit Rinne");
  });

  await test("Wand Tropfen (Fund 7): derselbe Quader liegend – Durchbruch an der Tropfenspitze, größter Stab 3,04", () => {
    const p = plan([teil("Q", quader([0, -5.5, -5.5], [200, 5.5, 5.5]))], { lage: "liegend", endwand: 0 });
    nahe(p.mass.D, D_LIEGEND, 1e-12, "D");
    assert.ok(!p.ok);
    assert.match(fehlerText(p), /Durchbruch an der Tropfenspitze/);
    // r√2 ≤ 5,5 − 3 → D = 2·2,5/√2; d = D − 0,1 − 0,4
    nahe(p.groessterStab.d, (2 * 2.5) / Math.SQRT2 - 0.1 - 0.4, 0.02, "größter Stab liegend");
  });

  await test("Geschlossen (Fund 11): ein Quader, Endwand 5 → Fehler; Endwand 0 → offen", () => {
    const q = [teil("Q", quader([0, 0, 0], [200, 40, 40]))];
    const p5 = plan(q, { endwand: 5 });
    assert.match(fehlerText(p5), /Kanal in Teil „Q“ geschlossen/);
    const p0 = plan(q, { endwand: 0 });
    assert.ok(p0.ok, fehlerText(p0));
    nahe(p0.kanal[0], -0.5, 1e-9, "tritt vorn aus");
    nahe(p0.kanal[1], 200.5, 1e-6, "tritt hinten aus");
  });

  await test("Endteil: Spitzenteil mit 22 mm Stab bei e_min 24 → Warnung mit genau diesen Zahlen", () => {
    const p = plan([teil("Haupt", quader([0, 0, 0], [200, 40, 40])), teil("Spitze", quader([200, 0, 0], [230, 40, 40]))], { endwand: 5, kegelende: false });
    assert.ok(p.ok, fehlerText(p));
    // Kanal 5 … 225, Stab 8 … 222 → 22 mm im Spitzenteil
    nahe(p.kanal[0], 5, 1e-6, "Kanalanfang");
    nahe(p.kanal[1], 225, 1e-6, "Kanalende");
    assert.match(warnText(p), /Stab im Endteil „Spitze“ nur 22 mm \(e_min 24 mm\)/);
    assert.equal(p.stab.laenge, 214);
  });

  await test("Längentabelle am Kegelstumpf fällt monoton mit dem Ø; Sperrzone um den Kanal", () => {
    const p = plan([teil("K", kegelstumpf(12, 5, 300))], { endwand: 0, lage: "stehend", rinne: false });
    assert.ok(p.ok, fehlerText(p));
    const t = [...p.laengenTabelle].sort((a, b) => a.D - b.D);
    for (let i = 1; i < t.length; i++) assert.ok(t[i].laenge <= t[i - 1].laenge + 1e-9, `${t[i].name} ${t[i].laenge} > ${t[i - 1].name} ${t[i - 1].laenge}`);
    assert.ok(t[0].laenge > t[t.length - 1].laenge, "fällt wirklich");
    const z = sperrzone(p);
    assert.equal(z.length, 1);
    nahe(z[0].radius, D_STEHEND / 2 + 0.8 + 0.5 + 3, 1e-9, "Radius r + Fase + Überstand + w");
  });

  await test("Review: Wand nur im Kanal (2 Punkte), schräge Fuge 60°, Kegel am Rand, Rinnenseite, offenes Netz, Sperrzone", () => {
    // Fund 1: dünnes Endstück (Wand 0,7) hinter P2 stört einen Kanal von 0 bis 200 nicht
    const d = plan([teil("A", quader([0, 0, 0], [250, 40, 40])), teil("B", quader([250, 15, 15], [400, 25, 25]))], { lage: "stehend", rinne: false, achse: { von: [0, 20, 20], bis: [200, 20, 20] } });
    assert.ok(d.ok, fehlerText(d));
    nahe(d.wand.min, 20 - D_STEHEND / 2, 0.02, "Wand im Kanal");
    assert.ok(d.wand.t! <= 200, "Ort im Kanal");
    // Fund 2: Fuge unter 60° zur Achse (|n·a| = 0,5) ist eine schräge Querfuge, kein „geschlossen“
    const tan = Math.tan(Math.PI / 3), ecken = quaderEcken([0, 0, 0], [200, 40, 40]);
    const links = ecken.map((q): Vec3 => (q[0] > 100 ? [100 + (q[2] - 20) * tan, q[1], q[2]] : q));
    const rechts = ecken.map((q): Vec3 => (q[0] < 100 ? [100 + (q[2] - 20) * tan, q[1], q[2]] : q));
    const s60 = plan([teil("L", hexNetz(links)), teil("R", hexNetz(rechts))], { endwand: 5 });
    assert.ok(s60.ok, fehlerText(s60));
    assert.equal(s60.querfugen.length, 1);
    assert.ok(s60.querfugen[0].schraeg);
    nahe(s60.querfugen[0].t, 100, 0.01, "60°-Fuge auf der Achse");
    // Fund 3: P1/P2 2 mm im Material – der Kegel (Höhe R) stieße durch die Stirn: kein Kegel, Hinweis
    const k3 = plan([teil("1", quader([0, 0, 0], [100, 40, 40])), teil("2", quader([100, 0, 0], [200, 40, 40]))], { lage: "offen", achse: { von: [2, 20, 20], bis: [198, 20, 20] } });
    assert.ok(k3.ok, fehlerText(k3));
    assert.ok(k3.teile.every((t) => !t.stuecke.some((x) => x.form === "kegel" && x.rolle === "kegelende")));
    assert.ok(k3.hinweise.some((h) => /Kein Kegelende an P1/.test(h)) && k3.hinweise.some((h) => /Kein Kegelende an P2/.test(h)));
    // Fund 4: Rinne zur Seite mit dem meisten Platz (+Y: 30 mm, ±Z: 20 mm) – auch im Werkzeug (Welt)
    const rn = plan([teil("Q", quader([0, -10, -20], [200, 30, 20]))], { lage: "stehend", endwand: 0, achse: { von: [0, 0, 0], bis: [200, 0, 0] } });
    assert.ok(rn.ok, fehlerText(rn));
    const w = rn.teile[0].werkzeuge.find((x) => x.art === "prisma");
    assert.ok(w && w.art === "prisma");
    const m = w.punkte.reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4, a[2] + q[2] / 4], [0, 0, 0]);
    nahe(m[1], D_STEHEND / 2 + 0.45, 1e-6, "Rinnenmitte bei +Y (r − 0,1 … r + 1)");
    nahe(m[2], 0, 1e-6, "Rinne nicht bei ±Z");
    // Fund 6: offenes Netz (Deckel fehlt) → Warnung mit Teilnamen
    const offen = { positionen: quader([0, 0, 0], [200, 40, 40]).positionen, indizes: Uint32Array.from(HEX.slice(0, 11).flat()) };
    const po = plan([teil("Offen", offen)], { endwand: 0 });
    assert.match(warnText(po), /Netz von „Offen“ ist nicht geschlossen \(3 offene Kanten\)/);
    // Fund 8: Sperrzone deckt Fase (r + 0,8 + 0,5) und Rinne (r + 1) ab
    nahe(sperrzone(d)[0].radius, D_STEHEND / 2 + 0.8 + 0.5 + 3, 1e-9, "Sperrzone");
  });

  // Nachlese 1.1.1: Die Längsfase (Sechseck am Rinnenmund) reicht in der Fugenebene bis r + f – die Wand zählte nur
  // das Profil. Hälften 200 × 17 × 20, Achse in der Fuge z = 20 mittig (y = 8,5), CFK Ø10 offen: Achteck r 5,3 lässt
  // 8,5 − 5,3 = 3,2 mm, die Fasenspitzen bei y = 8,5 ± 6,1 nur 2,4 mm (< Mindestwand 3, vorher ohne Warnung).
  await test("Längsfase zählt zur Wand: Hälften 200×17×20, CFK Ø10 in der Fuge – Wand 2,4 statt 3,2, Warnung, größter Stab 8,8", () => {
    const haelften = () => [teil("A", quader([0, 0, 0], [200, 17, 20])), teil("B", quader([0, 0, 20], [200, 17, 40]))];
    const ach = { von: [0, 8.5, 20] as Vec3, bis: [200, 8.5, 20] as Vec3 };
    const r = kanalMass(10, 0.2, "offen").r, f = ARMIERUNG_START.fase;
    nahe(r, 5.3, 1e-12, "r");
    const p = plan(haelften(), { halbzeug: "cfk-10", lage: "offen", rinne: false, achse: ach });
    assert.ok(p.ok, fehlerText(p));
    assert.equal(p.laengsfugen.length, 1);
    assert.ok(p.teile.every((t) => t.stuecke.some((s) => s.form === "laengsfase")), "Längsfase in beiden Hälften");
    nahe(p.wand.min, 8.5 - r - f, 0.02, "Wand an der Fasenspitze");
    assert.match(warnText(p), /Wand 2,4 mm unter 3 mm/);
    assert.ok(p.roteRinge.length > 0);
    // größter Stab: r + f ≤ 8,5 − 3 → r = 4,7 → d = 9,4 − 0,2 − 0,4 = 8,8 (ohne die Fase wären es 10,4)
    nahe(p.groessterStab.d, 2 * (8.5 - 3 - f) - 0.2 - 0.4, 0.02, "größter Stab mit Längsfase");
    // die Spitze liegt wirklich dort: Freiraum 2,4 mm an (100; 8,5 + 6,1; 20), und die Längsfase reicht bis dahin
    nahe(freiraumBei(armierungVorbereiten(haelften()), [100, 8.5 + r + f, 20], [1, 0, 0]), 8.5 - r - f, 1e-6, "Freiraum an der Spitze");
    nahe(Math.max(...laengsfasePunkte(r, f).map((q) => q[1])), r + f, 1e-12, "Spitze des Sechsecks");
    // ohne Fase wird keine Längsfase abgezogen – dann zählt nur das Achteck
    const ohne = plan(haelften(), { halbzeug: "cfk-10", lage: "offen", rinne: false, fase: false, achse: ach });
    nahe(ohne.wand.min, 8.5 - r, 0.02, "Wand ohne Längsfase");
    assert.doesNotMatch(warnText(ohne), /Wand .* unter 3 mm/);
    // liegend (Tropfen r 5,25): Spitze vom Schnitt weg ins Teil, die Fasenspitzen seitlich bei 8,5 ± 6,05
    const l = plan(haelften(), { halbzeug: "cfk-10", lage: "liegend", achse: ach });
    nahe(l.wand.min, 8.5 - kanalMass(10, 0.2, "liegend").r - f, 0.02, "Wand liegend");
    // CFK Ø8 (r 4,3): 8,5 − 5,1 = 3,4 – reicht, keine Warnung; Auto-Achse nimmt dieselbe Gerade
    const klein = plan(haelften(), { halbzeug: "cfk-8", lage: "offen", rinne: false, endwand: 0 });
    assert.ok(klein.ok, fehlerText(klein));
    nahe(klein.wand.min, 8.5 - 4.3 - f, 0.02, "Wand CFK Ø8");
    assert.doesNotMatch(warnText(klein), /Wand .* unter 3 mm/);
    // Zusatzpunkte (STL-Zerleger: Rinne im ungeteilten Netz): zählen wie Profilpunkte zu Wand und größtem Stab
    const ganz = [teil("Q", quader([0, 0, 0], [200, 17, 40]))];
    const z0 = plan(ganz, { halbzeug: "cfk-10", lage: "offen", rinne: false, fase: false, kegelende: false, achse: { von: [10, 8.5, 20], bis: [190, 8.5, 20] } });
    nahe(z0.wand.min, 8.5 - r, 0.02, "ungeteilt ohne Zusatzpunkte");
    const z1 = plan(ganz, { halbzeug: "cfk-10", lage: "offen", rinne: false, fase: false, kegelende: false, achse: { von: [10, 8.5, 20], bis: [190, 8.5, 20] }, zusatzPunkte: (x) => [[0, x + 0.8, 0], [0, -x - 0.8, 0]] });
    nahe(z1.wand.min, 8.5 - r - 0.8, 0.02, "ungeteilt mit Zusatzpunkten");
    assert.ok(z1.stationen.every((s) => Math.abs(s.rMax - (8.5 - 3 - 0.8)) < 0.01), "rMax mit Zusatzpunkten");
  });

  await test("Leistung: 14 Teile, 1400 mm – Plan in vertretbarer Zeit", () => {
    const teile = Array.from({ length: 14 }, (_, i) => teil(`T${i + 1}`, quader([i * 100, 0, 0], [(i + 1) * 100, 40, 30])));
    const t0 = performance.now();
    const p = plan(teile, { lage: "liegend", endwand: 5 });
    const ms = performance.now() - t0;
    assert.ok(p.ok, fehlerText(p));
    assert.equal(p.querfugen.length, 13);
    console.log(`   14 Teile: ${ms.toFixed(0)} ms, Kanal ${p.kanal.map((x) => x.toFixed(1)).join("–")}, Stab ${p.stab.laenge.toFixed(0)} mm, Epoxid ${p.epoxidMl.toFixed(1)} ml`);
    assert.ok(ms < 20000);
  });
}

// ── Kern-Fälle K1–K5 und Netz ─────────────────────────────────────────────────────────────────────────────────
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const kern = await kernLaden();
const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// B-Rep-Quader → Teil für den Planer (Export-Netz) und Ziel für den Anwender
async function kernQuader(name: string, min: Vec3, max: Vec3) {
  const h = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: min, groesse: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] } })).koerper;
  const netz = await kern.anfrage("tessellieren", { handle: h, qualitaet: "export" });
  return { handle: h, name, platzierung: EINS, teil: teil(name, netz) };
}
type KQ = Awaited<ReturnType<typeof kernQuader>>;
async function kanaele(qs: KQ[], e: ArmEinstellungen) {
  const p = plan(qs.map((q) => q.teil), e);
  assert.ok(p.ok, fehlerText(p));
  const dV: Record<string, number> = {};
  for (const t of p.teile) {
    const q = qs.find((x) => x.name === t.id)!;
    dV[t.id] = (await kanalAbziehenKoerper(kern, q, p, t)).dV;
  }
  return { p, dV };
}

await test(`K1 (${kernArt}): Tropfen liegend, zwei Quader 100×40×40 – ΔV = (3π/4 + 1)·r²·90 je Teil`, async () => {
  const qs = [await kernQuader("1", [0, 0, 0], [100, 40, 40]), await kernQuader("2", [100, 0, 0], [200, 40, 40])];
  const { p, dV } = await kanaele(qs, { lage: "liegend", achse: { von: [10, 20, 20], bis: [190, 20, 20] } });
  const r = D_LIEGEND / 2; // 4,25
  for (const id of ["1", "2"]) relNahe(dV[id], ((3 * Math.PI) / 4 + 1) * r * r * 90, 1e-3, `Teil ${id}`); // 5455,9
  for (const t of p.teile) nahe(t.u[2], 1, 1e-9, `Tropfenspitze nach oben (${t.id})`);
  assert.ok(p.teile.every((t) => !t.stuecke.some((s) => s.form === "kegel")), "keine Fase, kein Kegel");
});

await test(`K2 (${kernArt}): rund stehend wie Szene, Quader 40×40×100 übereinander – Fase und Kegelende`, async () => {
  const qs = [await kernQuader("u", [0, 0, 0], [40, 40, 100]), await kernQuader("o", [0, 0, 100], [40, 40, 200])];
  const r = D_STEHEND / 2, f = ARMIERUNG_START.fase;
  const fase = Math.PI * f * (r * f + (f * f) / 3); // Kegelstumpf(r+f, r, f) − πr²f
  const kegel = (Math.PI * r ** 3) / 3;
  const { dV } = await kanaele(qs, { lage: "szene", rinne: false, achse: { von: [20, 20, 10], bis: [20, 20, 190] } });
  relNahe(dV.u, Math.PI * r * r * 90 + fase, 1e-3, "unten"); // ohne Kegel: das untere Ende ist Boden
  relNahe(dV.o, Math.PI * r * r * 90 + fase + kegel, 1e-3, "oben");
  const st = await kanaele([await kernQuader("u", [0, 0, 0], [40, 40, 100]), await kernQuader("o", [0, 0, 100], [40, 40, 200])], { lage: "stehend", rinne: false, achse: { von: [20, 20, 10], bis: [20, 20, 190] } });
  relNahe(st.dV.u, Math.PI * r * r * 90 + fase + kegel, 1e-3, "stehend unten (steht auf der Fuge)");
  relNahe(st.dV.o, Math.PI * r * r * 90 + fase + kegel, 1e-3, "stehend oben");
});

await test(`K3 (${kernArt}): Achteck offen – ΔV = 8·tan(π/8)·r²·90 + πR³/3 je Teil`, async () => {
  const qs = [await kernQuader("1", [0, 0, 0], [100, 40, 40]), await kernQuader("2", [100, 0, 0], [200, 40, 40])];
  const { dV } = await kanaele(qs, { lage: "offen", fase: false, rinne: false, achse: { von: [10, 20, 20], bis: [190, 20, 20] } });
  const r = D_STEHEND / 2, R = r / Math.cos(Math.PI / 8);
  for (const id of ["1", "2"]) relNahe(dV[id], 8 * Math.tan(Math.PI / 8) * r * r * 90 + (Math.PI * R ** 3) / 3, 1e-3, `Teil ${id}`);
});

await test(`K4 (${kernArt}): Längshälften 200×40×20 – liegend (π/4 + 1)·r²·180, wie Szene unten (π/2)·r²·180`, async () => {
  const neu = async () => [await kernQuader("A", [0, 0, 0], [200, 40, 20]), await kernQuader("B", [0, 0, 20], [200, 40, 40])];
  const r = D_LIEGEND / 2;
  const ach = { von: [10, 20, 20] as Vec3, bis: [190, 20, 20] as Vec3 };
  const l = await kanaele(await neu(), { lage: "liegend", fase: false, achse: ach });
  for (const id of ["A", "B"]) relNahe(l.dV[id], (Math.PI / 4 + 1) * r * r * 180, 1e-3, `liegend ${id}`); // 5804,8
  const s = await kanaele(await neu(), { lage: "szene", fase: false, achse: ach });
  relNahe(s.dV.A, (Math.PI / 2) * r * r * 180, 1e-3, "Szene unten"); // 5107,1
  relNahe(s.dV.B, (Math.PI / 4 + 1) * r * r * 180, 1e-3, "Szene oben");
  // mit Längsfase: ΔV = Fläche (Tropfen ∪ Sechseck auf der eigenen Seite) · 180 – Sechseckteil außerhalb des Tropfens
  const lf = await kanaele(await neu(), { lage: "liegend", fase: true, achse: ach });
  for (const id of ["A", "B"]) assert.ok(lf.dV[id] > l.dV[id] && lf.dV[id] < l.dV[id] + vieleckFlaeche(laengsfasePunkte(r, ARMIERUNG_START.fase)) * 180 / 2, `Längsfase ${id}: ${lf.dV[id]}`);
});

// Gegenprüfung 1.1: Die Auto-Achse ließ den Kanal eine halbe Station hinter der letzten guten Station enden, die
// Kegelspitze noch dahinter – an einem Absatz (Welle Ø 40, ab x = 301 ein Zapfen Ø 5) brach er still durch die Haut
// (Kanalende 301,5). Jetzt zählen Endwand 5 und Kegel ab der letzten Station vor dem Absatz; eine allmähliche
// Verjüngung (Ø 40 → Ø 6 über 450 mm) endet wie vorher bei 459.
function drehteil(profil: [number, number][], m = 64): NetzQuelle {
  const p: number[] = [], ix: number[] = [];
  for (const [x, r] of profil) for (let k = 0; k < m; k++) p.push(x, r * Math.cos((2 * Math.PI * k) / m), r * Math.sin((2 * Math.PI * k) / m));
  const n = profil.length, c0 = n * m, c1 = n * m + 1;
  p.push(profil[0][0], 0, 0, profil[n - 1][0], 0, 0);
  for (let k = 0; k < m; k++) {
    const a = k, b = (k + 1) % m;
    ix.push(c0, b, a, c1, (n - 1) * m + a, (n - 1) * m + b);
    for (let j = 0; j + 1 < n; j++) ix.push(j * m + a, j * m + b, (j + 1) * m + b, j * m + a, (j + 1) * m + b, (j + 1) * m + a);
  }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
await test("Auto-Achse am Absatz: Kanal endet mit Endwand (und Kegel) vor dem Absatz; allmähliche Verjüngung unverändert", () => {
  const A = teil("A", drehteil([[0, 20], [150, 20]]));
  const absatz = teil("B", drehteil([[150, 20], [301, 20], [301, 2.5], [600, 2.5]]));
  const mit = plan([A, absatz], { halbzeug: "cfk-8" });
  assert.ok(mit.ok, fehlerText(mit));
  const kegelH = 4.3 / Math.cos(Math.PI / 8); // Achteck r 4,3: Kegelhöhe = Eckradius
  assert.ok(mit.kanal[1] <= 301 - 5 - kegelH + 1e-6 && mit.kanal[1] > 301 - 5 - kegelH - 2, `mit Kegel: Kanalende ${mit.kanal[1]}`);
  const ohne = plan([A, absatz], { halbzeug: "cfk-8", kegelende: false });
  assert.ok(ohne.ok, fehlerText(ohne));
  assert.ok(ohne.kanal[1] <= 296 + 1e-6 && ohne.kanal[1] > 294, `ohne Kegel: Kanalende ${ohne.kanal[1]}`);
  const sanft = plan([A, teil("B", drehteil([[150, 20], [600, 3]]))], { halbzeug: "cfk-8" });
  assert.ok(sanft.ok, fehlerText(sanft));
  nahe(sanft.kanal[1], 459, 1e-6, "Verjüngung: Kanalende wie vor der Regel");
});

await test(`K5 (${kernArt}): Quader 200×6×40 – der Kanal zerteilt das Teil → Fehler`, async () => {
  const q = await kernQuader("dünn", [0, 0, 0], [200, 6, 40]);
  const v = armierungVorbereiten([q.teil]);
  const p = armierungPlanen(v, { lage: "stehend", rinne: false, achse: { von: [-1, 3, 20], bis: [201, 3, 20] } });
  // Der Plan meldet den Durchbruch; der Anwender prüft trotzdem selbst (Körperzahl)
  assert.match(fehlerText(p), /Durchbruch/);
  // Review Fund 7: ohne Teil-Cache gibt der Anwender Werkzeuge und das verworfene Ergebnis selbst frei
  const handles = async () => (await kern.anfrage("status", {})).handles;
  const vor = await handles();
  await assert.rejects(kanalAbziehenKoerper(kern, q, p, p.teile[0]), /bricht durch/);
  assert.equal(await handles(), vor, "kein Handle bleibt liegen");
});

if (!nurKern)
  await test("Netz (manifold): K1 als Netzkörper – ΔV mit Polyholes, geschlossen", async () => {
    const A = quader([0, 0, 0], [100, 40, 40]), B = quader([100, 0, 0], [200, 40, 40]);
    const p = plan([teil("1", A), teil("2", B)], { lage: "stehend", rinne: false, fase: false, kegelende: false, achse: { von: [10, 20, 20], bis: [190, 20, 20] } });
    assert.ok(p.ok, fehlerText(p));
    const r = D_STEHEND / 2, nE = polyEcken(r);
    for (const [id, q] of [["1", A], ["2", B]] as const) {
      const t = p.teile.find((x) => x.id === id)!;
      const ws = t.werkzeuge;
      assert.equal(ws.length, 1);
      relNahe(werkzeugVolumen(ws[0]), Math.PI * r * r * 91, 1e-9, "Werkzeug bis 1 mm hinter die Fuge");
      const e = await kanalAbziehenNetz({ netz: { positionen: q.positionen as Float32Array, indizes: q.indizes as Uint32Array }, platzierung: EINS, name: id }, p, t);
      relNahe(e.dV, polyFlaeche(r, nE) * 90, 1e-4, `ΔV ${id}`);
      assert.ok(netzPruefen(e.netz).geschlossen);
    }
  });

// ── Befehl „druck.armierung“ über Fern (ein Schritt, Rückgängig/Wiederholen, Platzhalter, Netz, Fehler) ──────────────
const { kernSetzen, rueckgaengig, wiederholen, zustand, uebernehmen: zustandUebernehmen } = await import("../src/app/zustand.ts");
const { mitObjekt } = await import("../src/szene/szene.ts");
type SzObjekt = import("../src/szene/szene.ts").SzObjekt;
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { meldung, belegteHandles } = await import("../src/befehle/rahmen.ts");
const { hilfslinien, hilfslinienFarbig, vorschauListe } = await import("../src/app/hilfen.ts");
const { methodenBefehlAnmelden } = await import("../src/fern/methoden-befehl.ts");
const { methodenSzeneAnmelden } = await import("../src/fern/methoden-szene.ts");
const { ausfuehren } = await import("../src/fern/verteiler.ts");
const { netzAnlegen } = await import("../src/netz/objekte.ts");
const { grundwerkzeugeAnmelden } = await import("../src/werkzeuge/grundwerkzeuge.ts");
const { armierungAnmelden, STAB_ERZEUGER } = await import("../src/werkzeuge/armierung.ts");
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
armierungAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
const fk = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "armierung-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async (m: string, p: Record<string, unknown>) => (await ausfuehren(m as never, p, fk)) as Record<string, any>;
const befehl = async (id: string, antworten: (string | number)[], objekte?: string[]) => {
  meldung.value = null;
  try {
    return await rufen("befehl.ausfuehren", { id, antworten, ...(objekte && { auswahl: { objekte } }) });
  } catch (e) {
    return { status: "fehler", fehler: (e as Error).message };
  }
};
const objVol = async (id: string): Promise<number> => {
  const o = zustand.peek().szene.objekte.get(id)!;
  if (o.art === "netz") return netzVolumen(o.netz);
  if (o.art !== "koerper") throw new Error("kein Körper");
  return (await kern.anfrage("info", { handle: o.handle })).volumen;
};
const aufgeraeumt = () => {
  assert.deepEqual(belegteHandles(), [], "Vorschau-Handles frei");
  assert.deepEqual(hilfslinien.peek(), [], "Hilfslinien weg");
  assert.deepEqual(hilfslinienFarbig.peek(), [], "farbige Hilfslinien weg");
  assert.deepEqual(vorschauListe.peek(), [], "Vorschau-Liste leer");
};

await test(`Befehl (${kernArt}): zwei Quader, liegend, 2 Punkte – ein Schritt, Platzhalter, Rückgängig/Wiederholen`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const q1 = (await befehl("koerper.quader", ["@0,0,0", "100 40", "40"])).neu[0], q2 = (await befehl("koerper.quader", ["@100,0,0", "100 40", "40"])).neu[0];
  const vorher = zustand.peek();
  const r = await befehl("druck.armierung", ["lage=liegend", "achse=punkte", "@10,20,20", "@190,20,20", "fertig"], [q1, q2]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  assert.deepEqual([...r.geaendert].sort(), [q1, q2].sort());
  assert.equal(r.neu.length, 1);
  aufgeraeumt();
  const rL = D_LIEGEND / 2;
  for (const id of [q1, q2]) relNahe(160000 - (await objVol(id)), ((3 * Math.PI) / 4 + 1) * rL * rL * 90, 1e-3, `ΔV ${id}`);
  const s = zustand.peek().szene;
  const stab = s.objekte.get(r.neu[0])!;
  assert.equal(stab.art, "koerper");
  if (stab.art !== "koerper") return;
  assert.equal(stab.druckbar, false, "Platzhalter nicht im Export");
  assert.equal(stab.erzeuger?.art, STAB_ERZEUGER);
  assert.equal(stab.erzeuger?.parameter.laenge, 174);
  assert.equal(stab.erzeuger?.parameter.lage, "liegend");
  assert.equal(s.gruppen.find((g) => g.id === stab.gruppe)?.name, "Armierung 1");
  assert.match(stab.name, /Stab CFK Ø8 × 174 mm/);
  relNahe(await objVol(stab.id), 16 * Math.PI * 174, 1e-6, "Stab");
  for (const id of [q1, q2]) assert.equal((s.objekte.get(id) as { erzeuger?: unknown }).erzeuger, undefined, "Teil flach");
  assert.match(meldung.peek()?.text ?? "", /Zuschnitt: CFK-Stab Ø8 × 174 mm/);
  // GPT-Review P1: gewählt sind danach nur die Teile – Strg+E exportiert den Platzhalter nicht mit
  assert.deepEqual([...zustand.peek().auswahl.objekte].sort(), [q1, q2].sort());
  const nach = zustand.peek();
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher.szene, "ein Schritt zurück = vorher");
  wiederholen();
  assert.equal(zustand.peek().szene, nach.szene, "wiederholen");
});

await test(`Befehl (${kernArt}): Netzkörper, Auto-Achse, stehend, Endwand 0 – Polyhole durch beide`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const box = (x0: number) => new Float32Array(HEX.flatMap((t) => t.flatMap((i) => quaderEcken([x0, 0, 0], [x0 + 100, 40, 40])[i])));
  const a = await netzAnlegen("Netz A", box(0)), b = await netzAnlegen("Netz B", box(100));
  const r = await befehl("druck.armierung", ["lage=stehend", "rinne=aus", "fase=aus", "8 0.2 3 0", "fertig"], [a, b]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  aufgeraeumt();
  const rS = D_STEHEND / 2;
  for (const id of [a, b]) {
    assert.equal(zustand.peek().szene.objekte.get(id)!.art, "netz", "bleibt Netz");
    relNahe(160000 - (await objVol(id)), polyFlaeche(rS, polyEcken(rS)) * 100, 1e-4, `ΔV ${id}`);
  }
  // Fase an der Querfuge (stehend): sie gehört zu beiden Teilen – mit Fase mehr Volumen weg
  rueckgaengig();
  const m = await befehl("druck.armierung", ["lage=stehend", "rinne=aus", "fase=an", "8 0.2 3 0", "fertig"], [a, b]);
  assert.equal(m.status, "fertig");
  const f = ARMIERUNG_START.fase;
  // Fase-Anteil im Teil: Kegelstumpf(r → r + f über f) − Zylinder = π·f·(r·f + f²/3) (Polyholes: ±1 %)
  for (const id of [a, b]) relNahe(160000 - (await objVol(id)) - polyFlaeche(rS, polyEcken(rS)) * 100, Math.PI * f * (rS * f + (f * f) / 3), 0.05, `Fase in ${id}`);
});

await test(`Befehl (${kernArt}): gesperrtes Teil in der Startauswahl bleibt unberührt (GPT-Review P2)`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const q1 = (await befehl("koerper.quader", ["@0,0,0", "200 40", "40"])).neu[0], q2 = (await befehl("koerper.quader", ["@0,50,0", "200 40", "40"])).neu[0];
  const z = zustand.peek();
  zustandUebernehmen("sperren", { ...z, szene: mitObjekt(z.szene, { ...z.szene.objekte.get(q2)!, gesperrt: true } as SzObjekt) });
  const r = await befehl("druck.armierung", ["lage=stehend", "rinne=aus", "8 0.2 3 0", "fertig"], [q1, q2]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  assert.deepEqual(r.geaendert, [q1]);
  relNahe(await objVol(q2), 320000, 1e-9, "gesperrtes Teil unverändert");
});

await test(`Befehl (${kernArt}): Netzkörper mit Platzierung ×100 (lokal 2 × 0,4 × 0,4) – Toleranz in Welt-mm (GPT-Review P2)`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const e = quaderEcken([0, -0.2, -0.2], [2, 0.2, 0.2]);
  const id = await netzAnlegen("Klein", new Float32Array(HEX.flatMap((t) => t.flatMap((i) => e[i]))));
  const z = zustand.peek();
  const M: Matrix4 = [100, 0, 0, 0, 0, 100, 0, 0, 0, 0, 100, 0, 0, 0, 0, 1];
  zustandUebernehmen("skalieren", { ...z, szene: mitObjekt(z.szene, { ...z.szene.objekte.get(id)!, platzierung: M } as SzObjekt) });
  const r = await befehl("druck.armierung", ["lage=stehend", "rinne=aus", "8 0.2 3 0", "fertig"], [id]);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  const rS = D_STEHEND / 2;
  relNahe((320000 / 1e6 - (await objVol(id))) * 1e6, polyFlaeche(rS, polyEcken(rS)) * 200, 1e-3, "ΔV in Welt-mm³");
});

await test(`Befehl (${kernArt}): Fehler blockiert – ein Quader mit Endwand 5 ist geschlossen, kein Schritt`, async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const q = (await befehl("koerper.quader", ["@0,0,0", "200 40", "40"])).neu[0];
  const vorher = zustand.peek().szene;
  const r = await befehl("druck.armierung", ["fertig"], [q]);
  assert.notEqual(r.status, "fertig");
  assert.match(JSON.stringify(r), /geschlossen/);
  await rufen("befehl.abbrechen", {}).catch(() => {});
  assert.equal(zustand.peek().szene, vorher, "nichts übernommen");
});

if (kernArt === "nativ") await (kern as unknown as { beenden?: () => Promise<void> }).beenden?.();
console.log(`\n${n} Tests grün (${kernArt}) · g_max ${FUGEN_VORGABE.gMax}`);
process.exit(0);
