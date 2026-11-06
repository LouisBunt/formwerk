// Rein; unabhängige analytische Orakel aus F03 / Gesamtplan §4.4 W3-6. Seit F13 (druckerfrei) mit den Startwerten:
// Lochzugabe 0,2, Rillentiefe 0,5, Zeigerbreite 0,9, Kerbe 0,8, Linie 0,45 (Wand 0,9); Höhen ohne Schichtraster.
import assert from "node:assert/strict";
import { KNOPF_VORLAGEN, WELLEN, type WellenId } from "../src/daten/wellen.ts";
import { knopfPlan, lageMatrix, LINIE, MIN_WAND, PASSUNG_STUFE, rillenMasse, rzWand, SERIE_BREITE, streckenAbstand, ueberstand, type KnopfParameter } from "../src/werkzeuge/knopfplan.ts";
import { pappusVolumen } from "../src/werkzeuge/drehprofil.ts";
let tests = 0;
const test = (name: string, f: () => void) => { f(); tests++; console.log(`✓ ${name}`); };
const nah = (ist: number, soll: number, tol = 1e-8) => assert.ok(Math.abs(ist - soll) <= tol, `${ist} ≠ ${soll}`);
const plan = (a: Partial<KnopfParameter> = {}) => knopfPlan(a);
test("Katalog: Herkunft je Zeile, ohne „eingemessen“ (F13)", () => {
  assert.deepEqual(Object.keys(WELLEN), ["d6", "t18", "t24", "gemessen"]);
  for (const w of [...Object.values(WELLEN), ...Object.values(KNOPF_VORLAGEN)]) { assert.ok(!("eingemessen" in w)); assert.ok(w.quelle.length > 10); }
  nah(WELLEN.t24.durchmesser, 25.4 / 4);
  assert.equal(LINIE, .45); assert.equal(MIN_WAND, .9); assert.equal(PASSUNG_STUFE, .1); assert.equal(SERIE_BREITE, 1.2);
});
// Loch 6 + 0,2 = 6,2 (r 3,1); Ansatz T − (r − r_e) = 9 − (3,1 − 2,5) = 8,4; Spitze 8,4 + 3,1 = 11,5; Höhe 16 wie eingegeben
// → Deckel 4,5. Rundung 1: die Naht bei 15 läge 0,2 neben der Kerbe (16 − 0,8 = 15,2) → 15,2 − 0,3 = 14,9 → Rundung 1,1
test("Startwerte M D6: T 9, Ansatz 8,4, Spitze 11,5, Deckel 4,5, Höhe 16 ohne Raster", () => {
  const q = plan(); assert.ok(q.gueltig, JSON.stringify(q.fehler));
  nah(q.hoehe, 16); nah(q.bohrtiefe, 9); nah(q.dachansatz, 8.4); nah(q.spitze, 11.5); nah(q.deckel, 4.5); nah(q.abstand, 1);
  nah(q.dachansatz + (q.lochDurchmesser / 2 - (6 / 2 - 0.5)), q.bohrtiefe);
  nah(q.parameter.obenMass, 1.1); nah(q.kerbenTiefe, 0.8); nah(q.dMin, 2 * (3.1 + .9 + .3));
});
test("Taschenwand M7 ganz = 1/√2 → Fehler; Rogan = 2,25/√2 → gültig", () => {
  const m7 = plan({ tasche: "m7" }), rogan = plan({ tasche: "rogan" });
  nah(m7.taschenwand, 1 / Math.sqrt(2), 0.00011); assert.equal(m7.gueltig, false); assert.ok(m7.fehler.some((f) => f.feld === "tasche"));
  nah(rogan.taschenwand, 2.25 / Math.sqrt(2), 0.00011); assert.ok(rogan.gueltig, JSON.stringify(rogan.fehler));
});
test("Lochmaße D6/T18/T24 = Nenn + Zugabe 0,2 + Sitz; Zugabe 0 = Normmaß", () => {
  nah(plan().lochDurchmesser, 6.2); nah(plan().lochFlaeche, 4.7);
  nah(plan({ welle: "t18" }).lochDurchmesser, 5.9); nah(plan({ welle: "t24" }).lochDurchmesser, 6.25); // Sitz −0,3
  nah(plan({ zugabe: 0 }).lochDurchmesser, 6); nah(plan({ zugabe: 0 }).lochFlaeche, 4.5);
  nah(plan({ welle: "t18", zugabe: 0 }).lochDurchmesser, 5.7);
  assert.match(plan().basisQuelle, /^Zugabe 0,2 \+ Sitz 0$/);
});
test("Zugabe und Passungsstufe sind Parameter: 0,45 → Loch 6,45, Ansatz 8,275; ±0,1 je Stufe", () => {
  const q = plan({ zugabe: .45 }); nah(q.lochDurchmesser, 6.45); nah(q.lochFlaeche, 4.95); nah(q.dachansatz, 8.275);
  nah(plan({ passung: PASSUNG_STUFE }).lochDurchmesser, 6.3); nah(plan({ passung: -PASSUNG_STUFE }).lochFlaeche, 4.6);
  assert.ok(plan({ zugabe: 1.5 }).fehler.some((f) => f.feld === "zugabe"));
  nah(plan({ rillenTiefe: .675 }).parameter.rillenTiefe, .675);
  nah(plan({ kerbenTiefe: 1.2 }).kerbenTiefe, 1.2);
});
test("Rippen: n_max-Tabelle, unabhängige Kreisschnittrechnung", () => {
  for (const [d, n] of [[12, 18], [15, 23], [20, 31], [22, 34], [25, 39]]) {
    const q = plan({ durchmesser: d, schuerze: "keine", rippen: 100 }); assert.equal(q.nMax, n); assert.equal(q.parameter.rippen, n);
    const R = d / 2, rr = Math.PI * d / (4 * n), c = R + rr - 0.5;
    const x = (R * R + c * c - rr * rr) / (2 * c), y = Math.sqrt(R * R - x * x);
    // Linie 0,45: Nut ≥ 1,5 · 0,45 = 0,675, Steg ≥ 2 · 0,45 = 0,9
    nah(q.rillen!.nut, 2 * R * Math.atan2(y, x)); assert.ok(q.rillen!.nut >= 0.675); assert.ok(q.rillen!.steg >= 0.9);
    // n + 1 verletzt eine Regel: Rillenradius π·d/(4n) < Tiefe 0,5, Steg oder Nut zu schmal
    assert.ok(rr >= 0.5 - 1e-9); const m = rillenMasse(d, 0.5, n + 1); assert.ok(m.radius < 0.5 || m.steg < 0.9 || m.nut < 0.675);
  }
});
test("Höhen wie eingegeben (kein Schichtraster), flach → Kopf unten, Abstand = Vorgabe", () => {
  for (const h of [16, 16.1, 15.95, 17.37]) nah(plan({ hoehe: h }).hoehe, h);
  const q = plan({ oben: "flach" }); assert.equal(q.lage, "kopf"); nah(q.kerbenTiefe, 0.8);
  nah(q.abstand, 1); nah(q.deckel, 16 - 9);
});
test("Drucklage det +1, kein Spiegeln; manuell rund am Boden warnt", () => {
  const q = plan({ oben: "flach", zeigerwinkel: 90 }), m = q.M_lage;
  nah(m[0] * m[5] * m[10], 1); nah(m[14], q.hoehe);
  // Normale bei −90° zweimal drehen = ursprüngliche Normale.
  const normal = [Math.cos(-Math.PI / 2), Math.sin(-Math.PI / 2)];
  const druck = [m[0] * normal[0], m[5] * normal[1]];
  nah(Math.atan2(m[5] * druck[1], druck[0]) * 180 / Math.PI, -90);
  assert.deepEqual(lageMatrix("fuss", 16), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.equal(plan({ lage: "kopf" }).warnungen.filter((w) => /Rundung am Boden/.test(w.text)).length, 1);
  const rippen = plan().werkzeuge.filter((w) => w.art === "rille"); nah(rippen[0].winkel, 10); nah(rippen.at(-1)!.winkel, 350);
});
test("Analytisches Drehkörpervolumen (Hülle ausdrücklich ohne Abzüge)", () => {
  const q = plan({ durchmesser: 15, hoehe: 16, schuerze: "keine", oben: "flach", griff: "glatt", zeiger: "keiner" });
  nah(pappusVolumen(q.kontur), Math.PI * 7.5 ** 2 * 16); assert.ok(q.info.some((i) => /ohne Abzüge/.test(i.text)));
});
test("Überstand radial/axial, exakte Passradien", () => {
  assert.equal(ueberstand(0.3, [{ z: 1, radius: [4, 7] }], [[6, 1.3]]).length, 0);
  assert.equal(ueberstand(0.29, [], []).length, 1);
  assert.equal(ueberstand(0.5, [{ z: 1, radius: [4, 7] }], [[6, 1.29]]).length, 1);
  assert.equal(ueberstand(0.5, [{ z: 1, radius: [4, 5] }], [[6, 1]]).length, 0);
  const q = plan({ tasche: "rogan" }); assert.deepEqual(q.bohrprofil.segmente[1].nach, [5.2, 2.3]); nah(q.bohrprofil.start[1], -0.5);
});
test("Schnittabstand: Kreuzung, parallele Diagonalen, Bogen konservativ", () => {
  nah(streckenAbstand([0, 0], [1, 1], [0, 1], [1, 0]), 0); nah(streckenAbstand([0, 0], [1, 1], [0, 1], [1, 2]), 1 / Math.sqrt(2));
  const wand = rzWand({ start: [2, 0], segmente: [{ art: "bogen", ueber: [Math.SQRT2, Math.SQRT2], nach: [0, 2] }] }, [{ start: [0, 0], segmente: [{ art: "linie", nach: [0, 0] }] }]);
  assert.ok(wand <= 2 && wand > 1.9997);
});
test("Fehler mit Feldbezug, auch NaN und Bruchzahlen", () => {
  for (const [a, feld] of [
    [{ schuerzeDurchmesser: 12 }, "schuerzeDurchmesser"], [{ hoehe: 6 }, "hoehe"], [{ durchmesser: 7 }, "durchmesser"],
    [{ welle: "gemessen", dFlaeche: 7 }, "dFlaeche"], [{ tasche: "frei", taschenDurchmesser: 6.4, taschenTiefe: 2 }, "tasche"],
    [{ zeiger: "schuerze", schuerze: "keine" }, "zeiger"], [{ durchmesser: NaN }, "durchmesser"], [{ anzahl: 1.5 }, "anzahl"],
  ] as [Partial<KnopfParameter>, string][]) {
    const q = plan(a); assert.equal(q.gueltig, false); assert.ok(q.fehler.some((f) => f.feld === feld), JSON.stringify(q.fehler));
  }
});
test("Serie acht Stück: ⌈√(8 · 1,2)⌉ = 4 Spalten × 2 Reihen, Raster 14,5 + 5; Eingabe unverändert", () => {
  const a = Object.freeze({ anzahl: 8 }); const q = plan(a); assert.equal(q.serienOrte.length, 8);
  const p = 14.5 + 5;
  assert.deepEqual(q.serienOrte.map(([x, y]) => [Math.round(x * 1e9) / 1e9, Math.round(y * 1e9) / 1e9]), [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [7.25 + (i % 4) * p, 7.25 + Math.floor(i / 4) * p]));
  assert.deepEqual(a, { anzahl: 8 });
});
test("D-Schlüssel: 45°-Anlauf ab 2,2; lange D-Fläche reicht durch die ganze Bohrung", () => {
  const bohrung = plan().werkzeuge[0]; assert.equal(bohrung.art, "bohrung");
  if (bohrung.art !== "bohrung") return;
  nah(bohrung.schluessel!.profil.start[1], 2.2 + 1.5);
  const lang = plan({ welle: "gemessen", dLaenge: 12 }).werkzeuge[0];
  assert.equal(lang.art, "bohrung");
  if (lang.art === "bohrung") nah(lang.schluessel!.profil.start[1], -0.5);
});
test("Wand genau am Grenzwert bleibt gültig, Rundung verfälscht gerade Strecken nicht", () => {
  // 6,2 + 2×(0,5 Einführfase + 0,9 Wand) = 9,0.
  const q = plan({ griff: "glatt", durchmesser: 9, zeiger: "keiner", schuerze: "keine" });
  assert.ok(q.gueltig, JSON.stringify(q.fehler)); nah(q.wand, .9);
});
test("Vorlagen analytisch: S mit rundem Dach zu niedrig, flach druckbar; übrige gültig", () => {
  // Widerspruch in F03: S H=11, aber T=9 + Wellenendradius=2,5 + Deckel=1,5 > H.
  // Kein stilles Ändern der Vorlage oder der geforderten freien Wellenlänge.
  assert.ok(plan({ vorlage: "s" }).fehler.some((f) => f.feld === "hoehe"));
  assert.ok(plan({ vorlage: "s", oben: "flach" }).gueltig);
  for (const vorlage of ["m", "l", "pedal"] as const) { const q = plan({ vorlage }); assert.ok(q.gueltig, `${vorlage}: ${JSON.stringify(q.fehler)}`); }
});
test("Alle Vorlagen × Wellen × Passungsstufen × Zugaben endlich", () => {
  for (const vorlage of ["s", "m", "l", "pedal"] as const) for (const welle of Object.keys(WELLEN) as WellenId[]) for (const passung of [-.2, -.1, 0, .1, .2]) for (const zugabe of [0, .2, .45]) {
    const q = knopfPlan({ vorlage, welle, passung, zugabe }); assert.ok(Number.isFinite(q.huellvolumen)); assert.ok(Number.isFinite(q.wand)); assert.equal(q.gueltig, q.fehler.length === 0);
  }
});
test("Schlüssel: nie auf Fase/Taschendecke (≥ 0,3), sonst ganz D; Kerbe endet 0,3 vor den Rillen", () => {
  const ganz = knopfPlan({ welle: "gemessen", dLaenge: 8.5 }).werkzeuge[0]; // z_k = 0,7 < 0,8 → ganz D
  assert.ok(ganz.art === "bohrung" && ganz.schluessel); if (ganz.art === "bohrung") nah(ganz.schluessel!.profil.start[1], -0.5);
  const t = knopfPlan({ tasche: "rogan" }), w = t.werkzeuge[0]; // z_k 4,5 < Decke 2,3 + 5,2 − 3,1 = 4,4 + 0,3
  assert.ok(t.warnungen.some((x) => x.feld === "dLaenge"));
  if (w.art === "bohrung") { const [x0, z0] = w.schluessel!.profil.start; nah(z0 - (t.lochDurchmesser / 2 - x0), 4.7, 1e-9); }
  const k = knopfPlan({}).werkzeuge.find((x) => x.art === "zeiger")!; // R − t − 0,3 = 6 − 0,5 − 0,3
  if (k.art === "zeiger") nah(k.max[0], 5.2, 1e-9);
});
console.log(`${tests} Tests bestanden`);
