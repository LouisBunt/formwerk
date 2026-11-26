// Normteile, Bohrgeometrie und Strahl (rein, ohne Kern): Tabellenwerte, Lochmaße mit Zugaben,
// Segmente einer Bohrung samt Druckhilfen, Transformation Welt ↔ Körper, Austritt per Strahl.
//   node scripts/normteile-test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  GEWINDE_ARTEN, GROESSEN, type Groesse, groesseAus, groesseText, KEINE_ZUGABE, LOCH_TYPEN, type LochTyp,
  lochMasse, type LochOptionenNorm, massInfo, massText, NORMTEILE, NormFehler, ohneZugaben, PASSUNGEN, verfuegbar, type Zugabe,
} from "../src/daten/normteile.ts";
import type { Matrix4, Netz, Vec3 } from "../src/kern2/protokoll.ts";
import {
  aehnlichkeit, BohrFehler, type LochOptionen, lochAufbau, lochPunkt, lochSegmente, lochSystem, type Segment, sechseckPunkte, segmentVolumen,
  spiegeln, starrInvers, systemAbbilden, tropfenPunkte, tropfenUmriss, UEBERSTAND, werkzeuge,
} from "../src/werkzeuge/bohrgeometrie.ts";
import { anwenden, EINS, laenge, matMal, minus } from "../src/werkzeuge/mathe.ts";
import { dreieckSchnitt, durchgangsTiefe, durchgangsTiefeRing, quaderAustritt, strahlTreffer } from "../src/werkzeuge/strahl.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const nahe = (a: number, b: number, tol = 1e-9, was = "") => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${was} ${a} ≠ ${b}`);
const naheV = (a: Vec3, b: Vec3, tol = 1e-9, was = "") => assert.ok(laenge(minus(a, b)) <= tol * Math.max(1, laenge(b)), `${was} [${a}] ≠ [${b}]`);
const wirft = <T extends Error>(f: () => unknown, art: new (...a: never[]) => T, text?: RegExp) =>
  assert.throws(f, (e: Error) => e instanceof art && (!text || text.test(e.message)) && (e as { code?: string }).code === "ungueltige_eingabe");

// Zwei Zugaben nur zum Rechnen (druckerfrei: Zugaben sind Parameter, kein Druckerprofil): Z nah an den
// 0,4er-Startwerten, GROSS deutlich größer
const Z: Zugabe = { loch: 0.2, kopf: 0.2, kopfTiefe: 0.2, sechskant: 0.25, mutterTiefe: 0.3, einschmelz: 0.1, kernloch: 0.1, opferschicht: 0.2 };
const GROSS: Zugabe = { loch: 0.35, kopf: 0.6, kopfTiefe: 0.5, sechskant: 0.4, mutterTiefe: 0.5, einschmelz: 0.2, kernloch: 0.2, opferschicht: 0.5 };

// ── Tabelle ────────────────────────────────────────────────────────────────
test("Tabelle vollständig, alle Werte positiv und endlich", () => {
  assert.deepEqual(Object.keys(NORMTEILE), [...GROESSEN]);
  for (const g of GROESSEN) {
    const z = NORMTEILE[g];
    for (const teil of ["durchgang", "kernloch", "eindrehen", "zylinderkopf", "senkkopf", "linsenkopf", "mutter", "mutterFlach", "scheibe", "einschmelz"] as const)
      assert.ok(z[teil] !== undefined, `${g}.${teil} fehlt`);
    const zahlen = (o: unknown): number[] => (typeof o === "number" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(zahlen) : []);
    for (const x of zahlen(z)) assert.ok(Number.isFinite(x) && x > 0, `${g}: ${x}`);
    assert.equal(z.d, Number(g.slice(1)));
  }
  assert.ok(Object.isFrozen(NORMTEILE.M3.durchgang), "Tabelle ist eingefroren");
});

test("Monotonie über die Größen", () => {
  const reihe = (f: (g: Groesse) => number, streng: boolean, was: string) => {
    for (let i = 1; i < GROESSEN.length; i++) {
      const [a, b] = [f(GROESSEN[i - 1]), f(GROESSEN[i])];
      assert.ok(streng ? b > a : b >= a, `${was}: ${GROESSEN[i - 1]} ${a} → ${GROESSEN[i]} ${b}`);
    }
  };
  const z = (g: Groesse) => NORMTEILE[g];
  for (const s of ["fein", "mittel", "grob"] as const) reihe((g) => z(g).durchgang![s], true, `ISO 273 ${s}`);
  reihe((g) => z(g).steigung, true, "Steigung");
  reihe((g) => z(g).kernloch!, true, "Kernloch");
  reihe((g) => z(g).eindrehen!.d, true, "Eindrehen");
  for (const k of ["dk", "k", "senkD", "senkT"] as const) reihe((g) => z(g).zylinderkopf![k], true, `ISO 4762 ${k}`);
  for (const k of ["dk", "k", "senkD"] as const) reihe((g) => z(g).senkkopf![k], true, `ISO 10642 ${k}`);
  for (const k of ["dk", "k"] as const) reihe((g) => z(g).linsenkopf![k], true, `ISO 7380 ${k}`);
  for (const k of ["sw", "e", "m"] as const) reihe((g) => z(g).mutter![k], true, `ISO 4032 ${k}`);
  reihe((g) => z(g).mutterFlach!.m, true, "ISO 4035 m");
  reihe((g) => z(g).scheibe!.d2, true, "ISO 7089 d2");
  reihe((g) => z(g).scheibe!.h, false, "ISO 7089 h"); // M2,5 = M3 = 0,5 · M6 = M8 = 1,6
  reihe((g) => z(g).einschmelz!.d, false, "Einsatz-Loch"); // M2,5 = M3 = 4,0 (gleicher Körper)
  reihe((g) => z(g).einschmelz!.l, false, "Einsatz-Länge");
  // auch die fertigen Maße mit Zugaben
  for (const t of LOCH_TYPEN) reihe((g) => lochMasse(g, t, {}, Z).schaft.d, true, `lochMasse ${t} Schaft`);
  for (const t of ["zylinderkopf", "linsenkopf", "senkkopf"] as const) reihe((g) => lochMasse(g, t, {}, Z).kopf!.d, true, `lochMasse ${t} Kopf`);
});

test("fein < mittel < grob – in der Tabelle und in lochMasse", () => {
  for (const g of GROESSEN) {
    const d = NORMTEILE[g].durchgang!;
    assert.ok(d.fein < d.mittel && d.mittel < d.grob, g);
    assert.ok(d.fein > NORMTEILE[g].d, `${g}: Durchgang größer als Nenn-Ø`);
    for (const t of ["durchgang", "zylinderkopf", "mutter", "einschmelz"] as const) {
      const [e, m, l] = PASSUNGEN.map((p) => lochMasse(g, t, { passung: p }, Z).schaft.d);
      assert.ok(e < m && m < l, `${g} ${t}: ${e} ${m} ${l}`);
    }
  }
});

test("Kopf > Schaft, Senkung > Kopf, Mutter > Schaft", () => {
  for (const g of GROESSEN) {
    const z = NORMTEILE[g];
    const grob = z.durchgang!.grob;
    assert.ok(z.zylinderkopf!.dk > grob && z.linsenkopf!.dk > grob && z.senkkopf!.dk > grob, `${g}: Kopf > Durchgang grob`);
    assert.ok(z.zylinderkopf!.senkD > z.zylinderkopf!.dk, `${g}: DIN 974-1 > ISO 4762`);
    assert.ok(z.zylinderkopf!.senkD > z.linsenkopf!.dk, `${g}: DIN 974-1 > ISO 7380`);
    assert.ok(z.zylinderkopf!.senkT > z.zylinderkopf!.k && z.zylinderkopf!.senkT - z.zylinderkopf!.k <= 0.6 + 1e-9, `${g}: Senktiefe = k + 0,4…0,6`);
    // DIN 74 über dk theor.; M2/M2,5 ohne DIN-74-Wert: Senkung = dk
    if (z.senkkopf!.din74) assert.ok(z.senkkopf!.senkD > z.senkkopf!.dk, `${g}: DIN 74 > ISO 10642`);
    else assert.equal(z.senkkopf!.senkD, z.senkkopf!.dk);
    assert.ok(z.mutter!.e > z.mutter!.sw && z.mutter!.e < (z.mutter!.sw * 2) / Math.sqrt(3) + 1e-9, `${g}: sw < e min ≤ e theor.`);
    assert.ok(z.mutterFlach!.m < z.mutter!.m && z.mutterFlach!.sw === z.mutter!.sw, `${g}: ISO 4035 flacher`);
    assert.ok(z.scheibe!.d2 > z.zylinderkopf!.dk - 1e-9, `${g}: Scheibe trägt den Kopf`);
    // M8: Einsatzloch 9,6 < Durchgang grob 10 – der Schaft dahinter beginnt deshalb im Taschengrund
    assert.ok(z.einschmelz!.d > z.durchgang!.mittel && z.einschmelz!.d1 > z.einschmelz!.d, `${g}: Einsatz > Schraube`);
    // M2 eindrehen = 2,1 > Nenn-Ø: gedruckt kommt das Loch kleiner heraus, die Schraube schneidet sich ein.
    // Grenze ist daher der Durchgang „fein“ – darin hielte die Schraube nicht mehr.
    assert.ok(z.kernloch! < z.d && z.eindrehen!.d >= z.kernloch! && z.eindrehen!.d < z.durchgang!.fein, `${g}: Kernloch ≤ eindrehen < Durchgang fein`);
    for (const t of ["zylinderkopf", "linsenkopf", "senkkopf"] as const)
      for (const zug of [KEINE_ZUGABE, Z, GROSS]) {
        const m = lochMasse(g, t, { mitMutter: true }, zug);
        assert.ok(m.kopf!.d > m.schaft.d && m.mutter!.sw > m.schaft.d && m.mutter!.e > m.mutter!.sw, `${g} ${t}`);
        if (zug.kopf > 0) assert.ok(m.kopf!.d > NORMTEILE[g][t]!.dk, `${g} ${t}: Senkung mit Zugabe > Kopf`);
      }
  }
});

test("Schnappschuss M3 (3,4 / 5,5×3 / 6,5 / 5,5 SW / 4,0) und DIN-74-Senkungen", () => {
  const z = NORMTEILE.M3;
  assert.deepEqual(
    { ...z },
    {
      d: 3, steigung: 0.5, durchgang: { fein: 3.2, mittel: 3.4, grob: 3.6 }, kernloch: 2.5, eindrehen: { d: 2.9, belegt: true },
      zylinderkopf: { dk: 5.5, k: 3, senkD: 6.5, senkT: 3.4 }, senkkopf: { dk: 6.72, k: 1.86, senkD: 6.94, din74: true },
      linsenkopf: { dk: 5.7, k: 1.65, norm: true }, mutter: { sw: 5.5, e: 6.01, m: 2.4 }, mutterFlach: { sw: 5.5, m: 1.8 },
      scheibe: { d2: 7, h: 0.5 }, einschmelz: { d: 4, l: 5.7, d1: 4.6, wand: 1.6, quelle: "ruthex M3×5,7" },
    },
  );
  const m = (t: LochTyp) => lochMasse("M3", t, {}, KEINE_ZUGABE);
  assert.equal(m("durchgang").schaft.d, 3.4);
  assert.deepEqual([m("zylinderkopf").kopf!.d, m("zylinderkopf").kopf!.tiefe], [6.5, 3.4]);
  assert.deepEqual([m("mutter").mutter!.sw, m("mutter").mutter!.tiefe], [5.5, 2.4]);
  assert.equal(m("einschmelz").einsatz!.d, 4);
  assert.equal(m("gewinde").schaft.d, 2.5);
  assert.deepEqual(GROESSEN.map((g) => NORMTEILE[g].senkkopf!.senkD), [4.7, 5.88, 6.94, 9.18, 11.47, 13.71, 18.25]);
  assert.deepEqual(GROESSEN.map((g) => NORMTEILE[g].kernloch), [1.6, 2.05, 2.5, 3.3, 4.2, 5, 6.8]);
  assert.deepEqual(GROESSEN.map((g) => NORMTEILE[g].mutter!.m), [1.6, 2, 2.4, 3.2, 4.7, 5.2, 6.8]); // M6 nach ISO, nicht DIN 934
});

test("Einschmelzmutter M2,5 = 4,0 (nicht 3,6), wie M3", () => {
  assert.equal(NORMTEILE["M2.5"].einschmelz!.d, 4);
  assert.equal(lochMasse("M2.5", "einschmelz", {}, KEINE_ZUGABE).einsatz!.d, 4);
  assert.equal(lochMasse("M2.5", "einschmelz", {}, Z).einsatz!.d, 4.1);
  assert.match(NORMTEILE["M2.5"].einschmelz!.quelle, /ruthex/);
  assert.equal(NORMTEILE.M8.einschmelz!.d, 9.6); // ruthex, CNC Kitchen hätte 9,7
});

// Eindrehen M2/M2,5: die Recherche-JSON hat 2,0 und 2,45 (PETG HF bzw. keiner der Bambu-Werte), richtig ist
// wie bei M3/M4 PLA Basic: 2,10 / 2,50 (Herstellerwerte). Wird die JSON berichtigt, gilt wieder Gleichheit.
const EINDREHEN_KORREKTUR: Partial<Record<Groesse, { recherche: number; pla: number }>> = { M2: { recherche: 2, pla: 2.1 }, "M2.5": { recherche: 2.45, pla: 2.5 } };

test("Eindrehen M2–M4 einheitlich PLA (Bambu 2,10 / 2,50 / 2,90 / 3,75)", () => {
  assert.deepEqual((["M2", "M2.5", "M3", "M4"] as const).map((g) => NORMTEILE[g].eindrehen), [2.1, 2.5, 2.9, 3.75].map((d) => ({ d, belegt: true })));
  assert.equal(lochMasse("M2", "gewinde", { gewindeArt: "eindrehen" }, KEINE_ZUGABE).schaft.d, 2.1);
  assert.equal(lochMasse("M2.5", "gewinde", { gewindeArt: "eindrehen" }, Z).schaft.d, 2.6);
});

// Die Recherche-JSON liegt nicht im Repo: geprüft nur mit FORMWERK_NORMTEILE_RECHERCHE=<pfad>, sonst übersprungen
test("Abgleich mit der Recherche (FORMWERK_NORMTEILE_RECHERCHE, falls gesetzt)", () => {
  const datei = process.env.FORMWERK_NORMTEILE_RECHERCHE ?? "";
  if (!datei || !existsSync(datei)) return void console.log("  (Recherche-Datei nicht gesetzt – übersprungen)");
  type R = Record<string, Record<string, number>> & { name: string; nenn: number; steigung: number; kernloch: number; kunststoffSchraube: number };
  const r = JSON.parse(readFileSync(datei, "utf8")).groessen as R[];
  assert.deepEqual(r.map((x) => x.name), [...GROESSEN]);
  for (const x of r) {
    const z = NORMTEILE[x.name as Groesse];
    assert.deepEqual([z.d, z.steigung, z.kernloch], [x.nenn, x.steigung, x.kernloch], x.name);
    const k = EINDREHEN_KORREKTUR[x.name as Groesse];
    if (k) assert.ok(z.eindrehen!.d === k.pla && [k.recherche, k.pla].includes(x.kunststoffSchraube), `${x.name} eindrehen`);
    else assert.equal(z.eindrehen!.d, x.kunststoffSchraube, `${x.name} eindrehen`);
    assert.deepEqual(z.durchgang, x.durchgang);
    assert.deepEqual(z.zylinderkopf, { dk: x.zylinderkopf.kopfD, k: x.zylinderkopf.kopfH, senkD: x.zylinderkopf.senkD, senkT: x.zylinderkopf.senkT });
    assert.deepEqual([z.senkkopf!.dk, z.senkkopf!.k], [x.senkkopf.kopfD, x.senkkopf.kopfH]);
    assert.deepEqual([z.linsenkopf!.dk, z.linsenkopf!.k], [x.linsenkopf.kopfD, x.linsenkopf.kopfH]);
    assert.deepEqual(z.mutter, { sw: x.mutter.sw, e: x.mutter.e, m: x.mutter.m });
    assert.deepEqual(z.mutterFlach, { sw: x.mutterFlach.sw, m: x.mutterFlach.m });
    assert.deepEqual(z.scheibe, { d2: x.scheibe.aussenD, h: x.scheibe.h });
    assert.deepEqual([z.einschmelz!.d, z.einschmelz!.l, z.einschmelz!.d1], [x.einschmelz.lochD, x.einschmelz.laenge, x.einschmelz.aussenD]);
  }
});

// ── lochMasse ──────────────────────────────────────────────────────────────
test("Zugaben und Info-Zeile (Ø3,6 · Senkung Ø6,7×3,4)", () => {
  const ohneTiefe = { ...Z, kopfTiefe: 0 };
  assert.equal(massText(lochMasse("M3", "zylinderkopf", {}, ohneTiefe)), "Ø3,6 · Senkung Ø6,7×3,4");
  const m = lochMasse("M3", "zylinderkopf", {}, Z);
  assert.deepEqual([m.schaft.d, m.kopf!.d, m.kopf!.tiefe, m.kopf!.tiefeNorm], [3.6, 6.7, 3.6, 3.4]);
  assert.equal(massText(lochMasse("M3", "durchgang", { passung: "eng" }, Z)), "Ø3,4");
  assert.equal(massText(lochMasse("M3", "senkkopf", {}, Z)), "Ø3,6 · Kegelsenkung Ø7,14×90°");
  // druckerfrei: Tiefen wie gerechnet – Mutter 2,4 + 0,3, flach 1,8 + 0,3, Einsatz 5,7 + 0,8 (kein Aufrunden auf
  // Schichten)
  assert.equal(massText(lochMasse("M3", "mutter", {}, Z)), "Ø3,6 · Mutter SW5,75×2,7");
  assert.equal(massText(lochMasse("M3", "mutter", { mutterFlach: true }, Z)), "Ø3,6 · flache Mutter SW5,75×2,1");
  assert.equal(massText(lochMasse("M3", "einschmelz", {}, Z)), "Einsatz Ø4,1×6,5 · Ø3,6");
  assert.equal(massText(lochMasse("M3", "gewinde", {}, Z)), "Kernloch Ø2,6");
  assert.equal(massText(lochMasse("M3", "gewinde", { gewindeArt: "eindrehen" }, Z)), "Eindrehen Ø3");
  assert.equal(massText(lochMasse("M3", "senkkopf", { mitMutter: true }, Z)), "Ø3,6 · Kegelsenkung Ø7,14×90° · Mutter SW5,75×2,7");
  const info = massInfo(m);
  assert.deepEqual(info.slice(0, 2), [
    { name: "Bohrung", wert: "Ø3,6 (ISO 273 mittel 3,4 + 0,2)" },
    { name: "Senkung", wert: "Ø6,7 × 3,6 tief (ISO 4762, Senkung DIN 974-1 6,5 × 3,4 + 0,2)" },
  ]);
  assert.equal(massInfo(lochMasse("M3", "durchgang", {}, KEINE_ZUGABE))[0].wert, "Ø3,4 (ISO 273 mittel 3,4)");
  // Senkkopf: Kegeltiefe folgt aus den Durchmessern
  const s = lochMasse("M4", "senkkopf", {}, Z);
  nahe(s.kopf!.tiefe, (9.38 - 4.7) / 2);
  assert.equal(s.kopf!.winkel, 90);
});

// druckerfrei: kein Schichtraster mehr – jede Tiefe ist Normmaß + Zugabe (Einsatz: Länge + 0,8), auch mit großer
// Opferschicht
test("Tiefen wie gerechnet: Normmaß + Zugabe, unabhängig von der Opferschicht", () => {
  for (const opferschicht of [0, 0.15, 0.2, 0.25, 0.5])
    for (const zug of [Z, GROSS])
      for (const g of GROESSEN)
        for (const t of LOCH_TYPEN) {
          let m;
          try {
            m = lochMasse(g, t, { mitMutter: true }, { ...zug, opferschicht });
          } catch (e) {
            if (e instanceof NormFehler) continue; // nicht in der Normtabelle
            throw e;
          }
          const tiefen: [number, number][] = [];
          if (m.kopf?.form === "zylinder") tiefen.push([m.kopf.tiefe, m.kopf.tiefeNorm + zug.kopfTiefe]);
          if (m.mutter) tiefen.push([m.mutter.tiefe, m.mutter.tiefeNorm + zug.mutterTiefe]);
          if (m.einsatz) tiefen.push([m.einsatz.tiefe, m.einsatz.laenge + 0.8]);
          for (const [tief, roh] of tiefen) nahe(tief, roh, 1e-9, `${g} ${t}`);
          assert.equal(m.opferschicht, opferschicht, `${g} ${t}: Opferschicht`);
        }
});

test("verfuegbar passt zu lochMasse (wirft genau bei „nicht verfügbar“)", () => {
  const optionen = [{}, { mitMutter: true }, { mutterFlach: true }, ...GEWINDE_ARTEN.map((gewindeArt) => ({ gewindeArt }))];
  for (const g of [...GROESSEN, "M7", "M10", "3"] as Groesse[])
    for (const t of [...LOCH_TYPEN, "kernloch", "senkung"] as LochTyp[])
      for (const o of optionen) {
        const v = verfuegbar(g, t, o);
        if (v) assert.doesNotThrow(() => lochMasse(g, t, o, Z), `${g} ${t}`);
        else wirft(() => lochMasse(g, t, o, Z), NormFehler);
      }
  // ungültige Optionen von außen (Fern/MCP, gespeicherte Einstellungen): false hier, NormFehler dort
  const ungueltig = [{ gewindeArt: "bohren" }, { passung: "mittel" }, { gewindeArt: "eindrehen", passung: 3 }] as unknown as LochOptionenNorm[];
  for (const g of GROESSEN)
    for (const t of LOCH_TYPEN)
      for (const o of ungueltig) {
        assert.equal(verfuegbar(g, t, o), false, `${g} ${t} ${JSON.stringify(o)}`);
        wirft(() => lochMasse(g, t, o, Z), NormFehler);
      }
  // fehlende Optionen = Standard (kein TypeError); null wie fehlend
  const leer = { gewindeArt: null, passung: null } as unknown as LochOptionenNorm;
  assert.equal(verfuegbar("M3", "gewinde", leer), true);
  assert.deepEqual([lochMasse("M3", "gewinde", leer, KEINE_ZUGABE).gewindeArt, lochMasse("M3", "durchgang", leer, KEINE_ZUGABE).passung], ["schneiden", "normal"]);
  assert.equal(verfuegbar("M3", "durchgang", undefined), true);
  assert.equal(lochMasse("M3", "durchgang", undefined as unknown as LochOptionenNorm, KEINE_ZUGABE).schaft.d, 3.4);
  assert.equal(verfuegbar("M3", "durchgang", null as unknown as LochOptionenNorm), true);
  assert.equal(lochMasse("M3", "durchgang", null as unknown as LochOptionenNorm, KEINE_ZUGABE).schaft.d, 3.4);
  for (const g of GROESSEN) for (const t of LOCH_TYPEN) assert.ok(verfuegbar(g, t), `${g} ${t} – alle Typen sind für M2…M8 belegt`);
  assert.equal(verfuegbar("M7" as Groesse, "durchgang"), false);
  assert.equal(verfuegbar("M3", "kernloch" as LochTyp), false); // alter Typname aus einer früheren Fassung der Bohrung
  assert.equal(verfuegbar("toString" as Groesse, "durchgang"), false); // kein Prototyp-Durchgriff
});

test("NormFehler bei ungültigen Eingaben", () => {
  wirft(() => lochMasse("M7" as Groesse, "durchgang", {}, Z), NormFehler, /Unbekannte Größe „M7“.*M2,5/);
  wirft(() => lochMasse("M3", "kernloch" as LochTyp, {}, Z), NormFehler, /Unbekannter Lochtyp/);
  wirft(() => lochMasse("M3", "durchgang", { passung: "mittel" as "normal" }, Z), NormFehler, /Passung/);
  wirft(() => lochMasse("M3", "gewinde", { gewindeArt: "bohren" as "schneiden" }, Z), NormFehler, /Gewindeart/);
  const { opferschicht: _weg, ...ohneSchicht } = Z;
  wirft(() => lochMasse("M3", "durchgang", {}, ohneSchicht as Zugabe), NormFehler, /opferschicht/);
  wirft(() => lochMasse("M3", "durchgang", {}, { ...Z, loch: Number.NaN }), NormFehler, /loch/);
  wirft(() => lochMasse("M3", "durchgang", {}, { ...Z, opferschicht: -0.2 }), NormFehler, /negativ/);
  wirft(() => lochMasse("M2", "durchgang", {}, { ...Z, loch: -3 }), NormFehler, /zu stark negativ/);
  wirft(() => lochMasse("M3", "zylinderkopf", {}, { ...Z, kopf: -3.5 }), NormFehler, /Senkung/);
  // negative Zugabe in Maßen ist erlaubt (gedruckte Löcher fallen zu groß aus)
  assert.equal(lochMasse("M3", "durchgang", {}, { ...Z, loch: -0.1 }).schaft.d, 3.3);
});

test("Gewinde, Mutter-Optionen, Passung nur am Schaft", () => {
  const s = lochMasse("M4", "gewinde", { passung: "lose" }, Z);
  assert.deepEqual([s.schaft.d, s.passung, s.gewindeArt, s.fase], [3.4, null, "schneiden", 0.3]);
  const e = lochMasse("M4", "gewinde", { gewindeArt: "eindrehen" }, Z);
  assert.equal(e.schaft.d, 3.85);
  assert.match(e.hinweise.join(), /Startwert aus Messungen .* Kernloch-Zugabe anpassen/);
  assert.match(lochMasse("M6", "gewinde", { gewindeArt: "eindrehen" }, Z).hinweise.join(), /hochgerechnet/);
  assert.equal(lochMasse("M3", "zylinderkopf", {}, Z).mutter, undefined);
  assert.equal(lochMasse("M3", "durchgang", { mitMutter: true }, Z).mutter, undefined, "mitMutter nur bei Kopftypen");
  const f = lochMasse("M5", "zylinderkopf", { mitMutter: true, mutterFlach: true }, KEINE_ZUGABE).mutter!;
  assert.deepEqual([f.sw, f.tiefe, f.flach, f.quelle], [8, 2.7, true, "ISO 4035"]);
  assert.equal(lochMasse("M3", "durchgang", {}, Z).passung, "normal");
  // Linsenkopf: Senkung wie Zylinderkopf, Tiefe k + 0,4
  const l = lochMasse("M3", "linsenkopf", {}, KEINE_ZUGABE).kopf!;
  assert.deepEqual([l.d, l.tiefe], [6.5, 2.05]);
});

test("Hinweise: Herstellerwerte und Wand am Einsatz – keine Drucker-Hinweise (druckerfrei)", () => {
  assert.match(lochMasse("M2", "linsenkopf", {}, Z).hinweise.join(), /Herstellerwert/);
  assert.equal(lochMasse("M3", "linsenkopf", {}, Z).hinweise.length, 0);
  assert.match(lochMasse("M2.5", "senkkopf", {}, Z).hinweise.join(), /DIN-74/);
  // Früher warnte das 0.8-Profil mit 1,0-Düse vor kleinen Löchern („kaum maßhaltig – mit der Lochlehre einmessen“).
  // Ohne Drucker gibt es diese Hinweise nicht mehr – auch nicht bei großen Zugaben
  for (const g of GROESSEN)
    for (const t of LOCH_TYPEN)
      for (const zug of [Z, GROSS])
        for (const o of [{}, { gewindeArt: "eindrehen" as const }]) {
          if (!verfuegbar(g, t, o)) continue;
          const h = lochMasse(g, t, o, zug).hinweise.join(" | ");
          assert.ok(!/maßhaltig|Lochlehre|einmess|Drucker/i.test(h), `${g} ${t}: ${h}`);
        }
  assert.equal(lochMasse("M2", "durchgang", {}, GROSS).hinweise.length, 0);
  assert.equal(lochMasse("M5", "durchgang", {}, GROSS).hinweise.length, 0);
  assert.match(lochMasse("M4", "einschmelz", {}, Z).hinweise.join(), /mindestens 2,1 mm/);
  // „Zugaben aus“: alle Zugaben 0, die Opferschicht bleibt (sie ist keine Maßzugabe)
  const aus = ohneZugaben(GROSS);
  assert.deepEqual([aus.loch, aus.kopf, aus.kopfTiefe, aus.sechskant, aus.mutterTiefe, aus.einschmelz, aus.kernloch, aus.opferschicht], [0, 0, 0, 0, 0, 0, 0, 0.5]);
  assert.equal(lochMasse("M3", "durchgang", {}, aus).schaft.d, 3.4);
});

test("groesseAus / groesseText", () => {
  assert.equal(groesseAus("m2,5"), "M2.5");
  assert.equal(groesseAus(" M3 "), "M3");
  assert.equal(groesseAus(2.5), "M2.5");
  assert.equal(groesseAus("8"), "M8");
  assert.equal(groesseAus("M7"), null);
  assert.equal(groesseAus(undefined), null);
  assert.equal(groesseText("M2.5"), "M2,5");
});

// ── Bohrgeometrie ──────────────────────────────────────────────────────────
const flaeche2 = (p: [number, number][]) => p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) / 2;

test("Segmentvolumen analytisch (gegen Vieleck und Simpson)", () => {
  nahe(segmentVolumen({ form: "zylinder", r: 1.8, von: -0.5, bis: 10.5, rolle: "schaft" }), Math.PI * 1.8 ** 2 * 11, 1e-12);
  // Kegelstumpf gegen Simpson über π r(t)² (quadratisch → exakt)
  const k: Segment = { form: "kegel", r1: 3.97, r2: 1.8, von: -0.5, bis: 2.17, rolle: "kopf" };
  const r = (t: number) => k.r1 + ((k.r2 - k.r1) * (t - k.von)) / (k.bis - k.von);
  const h = k.bis - k.von;
  const simpson = (h / 6) * Math.PI * (r(k.von) ** 2 + 4 * r((k.von + k.bis) / 2) ** 2 + r(k.bis) ** 2);
  nahe(segmentVolumen(k), simpson, 1e-12);
  nahe(segmentVolumen({ ...k, r2: 0 }), (Math.PI * 3.97 ** 2 * h) / 3, 1e-12); // Spitze
  // Sechskant gegen Schnürsenkelformel der Eckpunkte
  for (const drehung of [0, 0.3, Math.PI / 6]) {
    const p = sechseckPunkte(5.75, drehung);
    nahe(segmentVolumen({ form: "sechskant", sw: 5.75, von: 0, bis: 2.8, drehung, rolle: "mutter" }), flaeche2(p) * 2.8, 1e-12);
  }
  // Tropfen gegen feines Vieleck (Sehnenfehler ~ 1/n²) und die Formel ¾πr² + r²
  const t: Segment = { form: "tropfen", r: 1.8, von: 0, bis: 10, rolle: "schaft" };
  nahe(segmentVolumen(t), (0.75 * Math.PI + 1) * 1.8 ** 2 * 10, 1e-12);
  nahe(segmentVolumen(t), flaeche2(tropfenPunkte(1.8, 4000)) * 10, 1e-6);
});

test("Sechseck und Tropfen: Lage und 45°-Flanken", () => {
  const p = sechseckPunkte(5.5);
  nahe(p[0][0], 5.5 / Math.sqrt(3)); // Ecke in +u (oben)
  nahe(p[0][1], 0);
  nahe(Math.abs(p[1][1]), 5.5 / 2); // Flachseiten parallel zu u im Abstand sw/2
  nahe(p[1][1], p[2][1]);
  const r = 2;
  const u = tropfenUmriss(r);
  nahe(u.spitze[0], r * Math.SQRT2);
  for (const tp of [u.anfang, u.ende]) {
    nahe(Math.hypot(...tp), r);
    const flanke = [u.spitze[0] - tp[0], u.spitze[1] - tp[1]];
    nahe(tp[0] * flanke[0] + tp[1] * flanke[1], 0, 1e-12, "Tangente"); // Flanke tangential
    nahe(Math.abs(flanke[0]), Math.abs(flanke[1]), 1e-12, "45°");
  }
  nahe(u.mitte[0], -r); // Bogenmitte unten
  const poly = tropfenPunkte(r, 12);
  assert.deepEqual(poly[0], u.spitze);
  for (const q of poly.slice(1)) nahe(Math.hypot(...q), r);
  assert.ok(flaeche2(poly) > 0, "gegen den Uhrzeigersinn");
});

test("spiegeln ∘ spiegeln = Identität, Kegelradien getauscht", () => {
  const T = 7.3;
  const segmente: Segment[] = [
    { form: "zylinder", r: 1.8, von: -0.5, bis: 7.5, rolle: "schaft" },
    { form: "kegel", r1: 4, r2: 1.8, von: -0.2, bis: 2.2, rolle: "kopf" },
    { form: "sechskant", sw: 5.75, von: -0.5, bis: 2.8, drehung: 0.4, rolle: "mutter" },
    { form: "tropfen", r: 2.05, von: 0.3, bis: 6.6, rolle: "einsatz" },
  ];
  for (const s of segmente) {
    const einmal = spiegeln(s, T);
    nahe(einmal.von, T - s.bis);
    nahe(einmal.bis, T - s.von);
    nahe(segmentVolumen(einmal), segmentVolumen(s), 1e-12);
    const zweimal = spiegeln(einmal, T);
    const zurueck = zweimal as unknown as Record<string, unknown>;
    for (const [k, w] of Object.entries(s)) typeof w === "number" ? nahe(zurueck[k] as number, w, 1e-12, k) : assert.equal(zurueck[k], w);
  }
  const k = spiegeln(segmente[1], T) as Extract<Segment, { form: "kegel" }>;
  assert.deepEqual([k.r1, k.r2], [1.8, 4]);
});

// Lochvolumen im Material [0, T]: koaxiale Werkzeuge sind ineinander geschachtelt (Tasche ⊇ Schaft),
// also zählt je Tiefe der größte Querschnitt. Stückweise Simpson – Kegel sind quadratisch, also exakt.
function lochVolumen(seg: Segment[], T: number) {
  const querschnitt = (s: Segment, t: number) =>
    s.form === "zylinder" ? Math.PI * s.r ** 2
    : s.form === "kegel" ? Math.PI * (s.r1 + ((s.r2 - s.r1) * (t - s.von)) / (s.bis - s.von)) ** 2
    : segmentVolumen({ ...s, von: 0, bis: 1 });
  const a = (t: number) => Math.max(0, ...seg.filter((s) => s.von <= t && t <= s.bis).map((s) => querschnitt(s, t)));
  const knoten = [...new Set([0, T, ...seg.flatMap((s) => [s.von, s.bis])])].filter((t) => t >= 0 && t <= T).sort((x, y) => x - y);
  let v = 0;
  for (let i = 1; i < knoten.length; i++) {
    const [x0, x1] = [knoten[i - 1], knoten[i]];
    const e = 1e-12 * (x1 - x0); // innen auswerten, Sprünge an den Knoten zählen nicht
    v += ((x1 - x0) / 6) * (a(x0 + e) + 4 * a((x0 + x1) / 2) + a(x1 - e));
  }
  return v;
}
const PLATTE = 10;
const oben: Pick<LochOptionen, "aZ"> = { aZ: -1 }; // von oben in eine liegende Platte

test("Durchgang und Sackloch: Segmente und Volumen", () => {
  const d = lochMasse("M3", "durchgang", {}, Z);
  const rs = d.schaft.d / 2;
  assert.deepEqual(lochSegmente(d, { T: PLATTE, durch: true, ...oben, ueberstandAustritt: 0.15 }), [
    { form: "zylinder", r: rs, von: -UEBERSTAND, bis: PLATTE + 0.15, rolle: "schaft" },
  ]);
  assert.deepEqual(lochSegmente(d, { T: 6, durch: false, ...oben }), [{ form: "zylinder", r: rs, von: -UEBERSTAND, bis: 6, rolle: "schaft" }]);
  nahe(lochVolumen(lochSegmente(d, { T: PLATTE, durch: true, ...oben }), PLATTE), Math.PI * rs ** 2 * PLATTE, 1e-12);
  // Senkkopf: Kegelstumpf r_k → r_s über h = r_k − r_s
  const s = lochMasse("M3", "senkkopf", {}, Z);
  const rk = s.kopf!.d / 2;
  const h = rk - rs;
  const stumpf = ((Math.PI * h) / 3) * (rk ** 2 + rk * rs + rs ** 2);
  nahe(lochVolumen(lochSegmente(s, { T: PLATTE, durch: true, ...oben }), PLATTE), Math.PI * rs ** 2 * PLATTE + stumpf - Math.PI * rs ** 2 * h, 1e-10);
  // Mutterfalle hier: Prisma √3/2·sw² über die (aufgerundete) Muttertiefe
  const mu = lochMasse("M3", "mutter", {}, Z);
  const { sw, tiefe: tm } = mu.mutter!;
  const seg = lochSegmente(mu, { T: PLATTE, durch: true, ...oben });
  assert.deepEqual(seg[0], { form: "sechskant", sw, von: -UEBERSTAND, bis: tm, drehung: 0, rolle: "mutter" });
  nahe(lochVolumen(seg, PLATTE), Math.PI * rs ** 2 * PLATTE + ((Math.sqrt(3) / 2) * sw ** 2 - Math.PI * rs ** 2) * tm, 1e-10);
  // Gewinde: Einführfase vorn, nie Tropfen
  const g = lochSegmente(lochMasse("M3", "gewinde", {}, Z), { T: PLATTE, durch: false, aZ: 0 });
  assert.deepEqual(g.map((x) => [x.form, x.rolle]), [["kegel", "fase"], ["zylinder", "schaft"]]);
});

test("Tropfen-Schwelle: |a·Z| < 0,707, nie bei Gewinde", () => {
  const d = lochMasse("M5", "durchgang", {}, Z);
  const form = (o: Partial<LochOptionen>) => lochAufbau(d, { T: PLATTE, durch: true, aZ: 0, ...o }).segmente.map((s) => s.form).join();
  assert.equal(form({ aZ: 0 }), "tropfen");
  assert.equal(form({ aZ: 0.7 }), "tropfen");
  assert.equal(form({ aZ: -0.707 }), "tropfen");
  assert.equal(form({ aZ: 0.708 }), "zylinder");
  assert.equal(form({ aZ: -1 }), "zylinder");
  assert.equal(form({ aZ: 0, tropfen: "aus" }), "zylinder");
  assert.equal(form({ aZ: -1, tropfen: "an" }), "tropfen");
  const g = lochAufbau(lochMasse("M5", "gewinde", {}, Z), { T: PLATTE, durch: true, aZ: 0, tropfen: "an" });
  assert.ok(!g.tropfen && g.segmente.every((s) => s.form !== "tropfen"));
  // Kopf- und Einsatztaschen werden mit zum Tropfen, Kegel und Sechskant bleiben
  const k = lochAufbau(lochMasse("M5", "zylinderkopf", { mitMutter: true }, Z), { T: 14, durch: true, aZ: 0 }); // 5,6 + 5,0 tief
  assert.deepEqual(k.segmente.map((s) => `${s.rolle}:${s.form}`), ["kopf:tropfen", "mutter:sechskant", "schaft:tropfen"]);
  assert.match(k.hinweise.join(), /Tropfenform/);
});

test("Opferschicht: Kopf oder Mutter zum Bett (Normale·Z < −0,7)", () => {
  const k = lochMasse("M3", "zylinderkopf", {}, Z);
  const tk = k.kopf!.tiefe;
  const schaft = (a: ReturnType<typeof lochAufbau>) => a.segmente.find((s) => s.rolle === "schaft")!;
  const unten = lochAufbau(k, { T: PLATTE, durch: true, aZ: 1 }); // Unterseite angeklickt: Senkung zeigt zum Bett
  assert.ok(unten.opferschicht);
  nahe(schaft(unten).von, tk + Z.opferschicht);
  assert.match(unten.hinweise.join(), /Opferschicht 0,2 mm/);
  // kein Durchgang durch die Schicht: Volumen = Senkung + Schaft unter der Schicht
  const rs = k.schaft.d / 2;
  const rk = k.kopf!.d / 2;
  nahe(lochVolumen(unten.segmente, PLATTE), Math.PI * rk ** 2 * tk + Math.PI * rs ** 2 * (PLATTE - tk - Z.opferschicht), 1e-10);
  nahe(schaft(lochAufbau(k, { T: PLATTE, durch: true, aZ: 0.69 })).von, -UEBERSTAND, 0, "schräg genug");
  nahe(schaft(lochAufbau(k, { T: PLATTE, durch: true, aZ: -1 })).von, -UEBERSTAND, 0, "Senkung oben");
  nahe(schaft(lochAufbau(k, { T: PLATTE, durch: true, aZ: 1, opferschicht: false })).von, -UEBERSTAND, 0, "abgeschaltet");
  // große Zugaben: Opferschicht 0,5
  const b = lochMasse("M3", "zylinderkopf", {}, GROSS);
  nahe(schaft(lochAufbau(b, { T: PLATTE, durch: true, aZ: 1 })).von, b.kopf!.tiefe + 0.5);
  // Senkkopf: 45° druckt ohne Trick, keine Opferschicht
  assert.equal(lochAufbau(lochMasse("M3", "senkkopf", {}, Z), { T: PLATTE, durch: true, aZ: 1 }).opferschicht, false);
  // Mutter auf der Gegenseite, von oben gebohrt: die Falle unten zeigt zum Bett → Schaft endet eine Schicht davor
  const mu = lochMasse("M3", "mutter", {}, Z);
  const g = lochAufbau(mu, { T: PLATTE, durch: true, aZ: -1, seite: "gegenueber" });
  nahe(schaft(g).bis, PLATTE - mu.mutter!.tiefe - Z.opferschicht);
  nahe(schaft(g).von, -UEBERSTAND);
  // Wand unter der Senkung dünner als eine Schicht: Opferschicht entfällt mit Hinweis
  const duenn = lochAufbau(k, { T: tk + 0.1, durch: true, aZ: 1 });
  assert.equal(duenn.opferschicht, false);
  assert.match(duenn.hinweise.join(), /weggelassen/);
  // ebenso, wenn zwischen Kopf- und Muttertasche weniger als eine Schicht bleibt (3,4 + 0,1 + 2,4)
  const km = lochAufbau(lochMasse("M3", "zylinderkopf", { mitMutter: true }, { ...KEINE_ZUGABE, opferschicht: 0.2 }), { T: 5.9, durch: true, aZ: 1 });
  assert.equal(km.opferschicht, false);
  nahe(schaft(km).von, -UEBERSTAND);
  assert.equal(lochAufbau(lochMasse("M3", "zylinderkopf", { mitMutter: true }, { ...KEINE_ZUGABE, opferschicht: 0.2 }), { T: 6.2, durch: true, aZ: 1 }).opferschicht, true);
});

test("Gegenseite, Kopf mit Mutter, Einschmelzmutter", () => {
  const ueA = 0.15;
  const mu = lochMasse("M4", "mutter", {}, Z);
  const g = lochSegmente(mu, { T: PLATTE, durch: true, aZ: -1, seite: "gegenueber", ueberstandAustritt: ueA });
  assert.equal(g[0].form, "sechskant");
  nahe(g[0].von, PLATTE - mu.mutter!.tiefe);
  nahe(g[0].bis, PLATTE + ueA);
  // Gegenseite: gleiches Volumen wie hier
  const hier = lochSegmente(mu, { T: PLATTE, durch: true, aZ: 0.5, tropfen: "aus" });
  nahe(lochVolumen(lochSegmente(mu, { T: PLATTE, durch: true, aZ: 0.5, tropfen: "aus", seite: "gegenueber" }), PLATTE), lochVolumen(hier, PLATTE), 1e-10);
  wirft(() => lochAufbau(mu, { T: PLATTE, durch: false, aZ: -1, seite: "gegenueber" }), BohrFehler, /durchgehend/);
  // Kopf hier + Mutter gegenüber; mit seite „gegenueber“ tauschen beide
  const km = lochMasse("M4", "senkkopf", { mitMutter: true }, Z);
  const a = lochSegmente(km, { T: PLATTE, durch: true, aZ: -1 });
  assert.deepEqual(a.map((s) => s.rolle), ["kopf", "mutter", "schaft"]);
  assert.ok(a[0].von < 0 && a[1].bis > PLATTE);
  const b = lochSegmente(km, { T: PLATTE, durch: true, aZ: -1, seite: "gegenueber" });
  assert.ok(b[0].bis > PLATTE && b[1].von < 0);
  wirft(() => lochAufbau(km, { T: PLATTE, durch: false, aZ: -1 }), BohrFehler, /durchgehend/);
  wirft(() => lochAufbau(km, { T: 5.5, durch: true, aZ: -1 }), BohrFehler, /zusammen/); // 2,34 + 3,5 (3,2 + 0,3)
  // Einschmelz M3 (Tasche 5,7 + 0,8 = 6,5): Sackloch genau so tief = nur Fase + Einsatz; tiefer = mit Schaft
  const e = lochMasse("M3", "einschmelz", {}, Z);
  const te = e.einsatz!.tiefe;
  assert.equal(te, 6.5);
  assert.deepEqual(lochSegmente(e, { T: te, durch: false, aZ: -1 }).map((s) => `${s.rolle}:${s.form}`), ["fase:kegel", "einsatz:zylinder"]);
  const tief = lochSegmente(e, { T: PLATTE, durch: false, aZ: -1 });
  assert.deepEqual(tief.map((s) => s.rolle), ["fase", "einsatz", "schaft"]);
  nahe(tief[1].bis, te);
  nahe(tief[2].bis, PLATTE);
  // Wand zwischen Einsatzlänge und Taschentiefe: Einsatzloch geht durch, kein Schaft
  const dünn = lochSegmente(e, { T: 6, durch: true, aZ: -1, ueberstandAustritt: ueA });
  assert.deepEqual(dünn.map((s) => s.rolle), ["fase", "einsatz"]);
  nahe(dünn[1].bis, 6 + ueA);
  const dünnGegen = lochSegmente(e, { T: 6, durch: true, aZ: -1, seite: "gegenueber", ueberstandAustritt: ueA });
  nahe(dünnGegen[1].von, -UEBERSTAND);
  nahe(dünnGegen[1].bis, 6 + ueA);
  wirft(() => lochAufbau(e, { T: 5, durch: true, aZ: -1 }), BohrFehler, /kürzer als der Einsatz/);
  // Einsatz von unten mit Schaft dahinter: Opferschicht über der Tasche
  nahe(lochSegmente(e, { T: PLATTE, durch: true, aZ: 1 }).find((s) => s.rolle === "schaft")!.von, te + Z.opferschicht);
});

test("BohrFehler: Tasche zu tief, Tiefe ungültig", () => {
  const z = lochMasse("M3", "zylinderkopf", {}, Z);
  wirft(() => lochAufbau(z, { T: z.kopf!.tiefe, durch: false, aZ: -1 }), BohrFehler, /Kopfsenkung/);
  wirft(() => lochAufbau(lochMasse("M8", "senkkopf", {}, Z), { T: 4, durch: true, aZ: -1 }), BohrFehler, /Kegelsenkung/);
  wirft(() => lochAufbau(z, { T: 0, durch: true, aZ: -1 }), BohrFehler, /größer als 0/);
  wirft(() => lochAufbau(z, { T: PLATTE, durch: true, aZ: Number.NaN }), BohrFehler);
  wirft(() => lochAufbau(z, { T: PLATTE, durch: true, aZ: -1, ueberstand: 0 }), BohrFehler, /Überstand/);
  // Einführfase reicht höchstens bis zur halben Tiefe eines flachen Sacklochs
  const [fase] = lochSegmente(lochMasse("M3", "gewinde", {}, Z), { T: 0.1, durch: false, aZ: -1 });
  assert.equal(fase.rolle, "fase");
  nahe(fase.bis, 0.05);
});

// ── Lochsystem und Transformation ─────────────────────────────────────────
test("Lochsystem: Achse −Normale, u = oben, Tropfenspitze nach Szenen-Z", () => {
  const s = lochSystem([20, 20, 10], [0, 0, 1]);
  assert.deepEqual([s.achse, s.u, s.aZ], [[-0, -0, -1], [1, 0, 0], -1]);
  naheV(s.v, [0, -1, 0]);
  const [zyl] = werkzeuge([{ form: "zylinder", r: 1.8, von: -0.5, bis: 10.15, rolle: "schaft" }], s);
  assert.equal(zyl.art, "zylinder");
  if (zyl.art !== "zylinder") return;
  naheV(zyl.basis, [20, 20, 10.5]);
  nahe(zyl.hoehe, 10.65);
  // waagrecht in eine Seitenfläche (Normale −X): u = +Z
  const w = lochSystem([0, 20, 5], [-1, 0, 0]);
  naheV(w.u, [0, 0, 1]);
  nahe(w.aZ, 0);
  const [tr] = werkzeuge([{ form: "tropfen", r: 2, von: -0.5, bis: 40, rolle: "schaft" }], w);
  if (tr.art !== "tropfen") throw new Error("Tropfen erwartet");
  naheV(tr.spitze, [-0.5, 20, 5 + 2 * Math.SQRT2]);
  naheV(tr.bogen.m, [-0.5, 20, 3]);
  naheV(tr.richtung, [1, 0, 0]);
  nahe(tr.bogen.a[2], tr.bogen.b[2]); // Tangentenpunkte auf gleicher Höhe
  // Sechskant: Ecke oben
  const [pr] = werkzeuge([{ form: "sechskant", sw: 5.5, von: 0, bis: 3, drehung: 0, rolle: "mutter" }], w);
  if (pr.art !== "prisma") throw new Error("Prisma erwartet");
  nahe(Math.max(...pr.punkte.map((p) => p[2])), 5 + 5.5 / Math.sqrt(3));
  assert.equal(pr.punkte.length, 6);
  // schräg (30° gegen die Waagrechte nach unten gebohrt): u steht senkrecht auf der Achse und zeigt nach oben
  const sch = lochSystem([0, 0, 0], [0, -Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
  nahe(sch.aZ, -0.5);
  nahe(sch.u[2] > 0 ? 1 : 0, 1);
  nahe(Math.abs(sch.u[0] * sch.achse[0] + sch.u[1] * sch.achse[1] + sch.u[2] * sch.achse[2]), 0);
  // senkrechte Achse mit Vorgabe x
  naheV(lochSystem([0, 0, 0], [0, 0, -1], { x: [0, 1, 0] }).u, [0, 1, 0]);
  wirft(() => lochSystem([0, 0, 0], [0, 0, 0]), BohrFehler, /Flächennormale/); // Werkstatt-Wort („Geführt“: „keine Richtung“)
});

const dreheX90: Matrix4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]; // y → z, z → −y
const skal = (s: number): Matrix4 => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
const spiegelX: Matrix4 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const schieb = (d: Vec3): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];

test("starrInvers: starr, gespiegelt, gleichmäßig skaliert – sonst null", () => {
  const faelle: [string, Matrix4][] = [
    ["starr", matMal(schieb([15, -3, 7]), dreheX90)],
    ["skaliert", matMal(schieb([1, 2, 3]), matMal(dreheX90, skal(2)))],
    ["gespiegelt", matMal(schieb([5, 0, 0]), matMal(spiegelX, matMal(dreheX90, skal(0.5))))],
  ];
  for (const [name, m] of faelle) {
    const inv = starrInvers(m)!;
    assert.ok(inv, name);
    matMal(inv, m).forEach((x, i) => nahe(x, EINS[i], 1e-12, `${name}[${i}]`));
  }
  assert.equal(aehnlichkeit(faelle[2][1])!.gespiegelt, true);
  nahe(aehnlichkeit(faelle[1][1])!.s, 2);
  assert.equal(starrInvers([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), null, "ungleichmäßig");
  assert.equal(starrInvers([1, 0, 0, 0, 0.3, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), null, "geschert");
  assert.equal(starrInvers([1, 0, 0, 0.1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), null, "projektiv");
  assert.equal(starrInvers([1, 0, 0]), null);
});

test("Welt → Körper-lokal: Werkzeuge decken sich nach Rücktransformation", () => {
  const m = lochMasse("M4", "senkkopf", { mitMutter: true }, Z);
  const seg = [...lochSegmente(m, { T: 12, durch: true, aZ: 0.3, tropfen: "an" })];
  const welt = lochSystem([3, 4, 5], [0.6, -0.8, 0.0]);
  for (const M of [matMal(schieb([10, 0, 5]), dreheX90), matMal(schieb([1, -2, 3]), matMal(dreheX90, skal(2))), matMal(schieb([5, 1, 0]), matMal(spiegelX, skal(0.5)))]) {
    const lokal = systemAbbilden(welt, starrInvers(M)!);
    nahe(lokal.aZ, welt.aZ);
    nahe(lokal.massstab, 1 / aehnlichkeit(M)!.s, 1e-12);
    const wW = werkzeuge(seg, welt);
    const wL = werkzeuge(seg, lokal);
    const s = aehnlichkeit(M)!.s;
    wW.forEach((a, i) => {
      const b = wL[i];
      assert.equal(a.art, b.art);
      if ("basis" in a && "basis" in b) {
        naheV(anwenden(M, b.basis), a.basis, 1e-12);
        nahe(b.hoehe * s, a.hoehe, 1e-12);
      }
      if (a.art === "kegel" && b.art === "kegel") nahe(b.radius1 * s, a.radius1, 1e-12);
      if (a.art === "prisma" && b.art === "prisma") a.punkte.forEach((p, j) => naheV(anwenden(M, b.punkte[j]), p, 1e-12));
      if (a.art === "tropfen" && b.art === "tropfen") {
        naheV(anwenden(M, b.spitze), a.spitze, 1e-12);
        naheV(anwenden(M, b.bogen.m), a.bogen.m, 1e-12);
      }
    });
    // ein beliebiger Lochpunkt landet am selben Ort
    naheV(anwenden(M, lochPunkt(lokal, 1.2, -0.7, 3.3)), lochPunkt(welt, 1.2, -0.7, 3.3), 1e-12);
  }
  wirft(() => systemAbbilden(welt, skal(1).map((x, i) => (i === 0 ? 2 : x))), BohrFehler, /ungleichmäßig/);
});

// ── Strahl ─────────────────────────────────────────────────────────────────
// Quader als Netz wie aus dem Kern: je Fläche 4 eigene Ecken mit Normalen, 2 Dreiecke über die Diagonale
// Ecke 0–2. innen = Hohlraum (Normalen zeigen aus dem Material in den Hohlraum).
function quaderNetz(min: Vec3, max: Vec3, innen = false, tag0 = 1): Netz {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const flaechen: Netz["flaechen"] = [];
  for (let i = 0; i < 3; i++)
    for (const seite of [0, 1]) {
      const [j, k] = [(i + 1) % 3, (i + 2) % 3];
      const n: Vec3 = [0, 0, 0];
      n[i] = (seite ? 1 : -1) * (innen ? -1 : 1);
      const ecke = (a: number, b: number): Vec3 => {
        const p: Vec3 = [0, 0, 0];
        p[i] = seite ? max[i] : min[i];
        p[j] = a ? max[j] : min[j];
        p[k] = b ? max[k] : min[k];
        return p;
      };
      let q = [ecke(0, 0), ecke(1, 0), ecke(1, 1), ecke(0, 1)];
      const e1 = minus(q[1], q[0]), e2 = minus(q[2], q[0]);
      const kr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (kr[0] * n[0] + kr[1] * n[1] + kr[2] * n[2] < 0) q = [q[0], q[3], q[2], q[1]]; // Umlauf umdrehen, Diagonale 0–2 bleibt
      const b = pos.length / 3;
      for (const p of q) pos.push(...p), nor.push(...n);
      flaechen.push({ tag: tag0 + flaechen.length, start: idx.length, anzahl: 6 });
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  return { positionen: new Float32Array(pos), normalen: new Float32Array(nor), indizes: new Uint32Array(idx), flaechen, kanten: [], fangpunkte: [], toleranz: 0.02 };
}
function vereinen(a: Netz, b: Netz): Netz {
  const versatz = a.positionen.length / 3;
  return {
    ...a,
    positionen: new Float32Array([...a.positionen, ...b.positionen]),
    normalen: new Float32Array([...a.normalen, ...b.normalen]),
    indizes: new Uint32Array([...a.indizes, ...[...b.indizes].map((i) => i + versatz)]),
    flaechen: [...a.flaechen, ...b.flaechen.map((f) => ({ ...f, start: f.start + a.indizes.length }))],
  };
}

test("Möller–Trumbore: Treffer, Verfehlen, parallel, Kante", () => {
  const a: Vec3 = [0, 0, 0], b: Vec3 = [1, 0, 0], c: Vec3 = [0, 1, 0];
  const t = dreieckSchnitt([0.2, 0.2, 5], [0, 0, -1], a, b, c)!;
  nahe(t.t, 5);
  nahe(t.u, 0.2);
  nahe(t.v, 0.2);
  assert.equal(dreieckSchnitt([0.8, 0.8, 5], [0, 0, -1], a, b, c), null, "außerhalb");
  assert.equal(dreieckSchnitt([0.2, 0.2, 0], [1, 0, 0], a, b, c), null, "in der Ebene");
  assert.ok(dreieckSchnitt([0.5, 0.5, 1], [0, 0, -1], a, b, c), "auf der Hypotenuse zählt");
  nahe(dreieckSchnitt([0.2, 0.2, -5], [0, 0, -1], a, b, c)!.t, -5); // hinter dem Ursprung: t < 0
});

test("Strahl durch Platte: Austritt, Tag, Kanten-Treffer nur einmal", () => {
  const netz = quaderNetz([0, 0, 0], [40, 40, 10]);
  const unten = netz.flaechen[4].tag; // i = 2 (z), seite 0
  const h = strahlTreffer(netz, [20, 20, 10], [0, 0, -1]);
  assert.equal(h.length, 1, "Startfläche wird übersprungen");
  assert.deepEqual([h[0].t, h[0].austritt, h[0].tag], [10, true, unten]);
  naheV(h[0].normale, [0, 0, -1]);
  // auf der Dreiecksdiagonale (x = y): zwei Dreiecke, ein Treffer
  const k = strahlTreffer(netz, [10, 10, 10], [0, 0, -2]);
  assert.equal(k.length, 1);
  nahe(k[0].t, 10);
  // Ecke des Quaders vom Inneren her: drei Flächen treffen sich, alle Austritte am selben t → einer
  const e = strahlTreffer(netz, [20, 20, 5], [20, 20, 5]);
  assert.equal(e.length, 1);
  // ohne Normalen: Umlaufsinn reicht
  const ohne = strahlTreffer({ positionen: netz.positionen, indizes: netz.indizes }, [20, 20, 10], [0, 0, -1]);
  assert.deepEqual([ohne.length, ohne[0].austritt, ohne[0].tag], [1, true, undefined]);
  // von außen: Eintritt, dann Austritt; daneben: nichts
  assert.deepEqual(strahlTreffer(netz, [20, 20, 30], [0, 0, -1]).map((x) => [x.t, x.austritt]), [[20, false], [30, true]]);
  assert.deepEqual(strahlTreffer(netz, [50, 20, 30], [0, 0, -1]), []);
  assert.deepEqual(strahlTreffer(netz, [20, 20, 10], [0, 0, 0]), []);
  const d = durchgangsTiefe(h, "wand", netz.toleranz)!;
  assert.deepEqual([d.tiefe, d.tag], [10, unten]);
  nahe(d.ueberstand, 0.1); // 3 × 0,02 → auf 0,1 angehoben
  nahe(durchgangsTiefe(h, "wand", 0.05)!.ueberstand, 0.15);
  nahe(durchgangsTiefe(h, "wand", 1)!.ueberstand, 0.2);
});

test("Hohlkörper: wand = 2, alles = 20", () => {
  const netz = vereinen(quaderNetz([0, 0, 0], [40, 40, 20]), quaderNetz([2, 2, 2], [38, 38, 18], true, 7));
  const h = strahlTreffer(netz, [20, 20, 20], [0, 0, -1]);
  assert.deepEqual(h.map((x) => [x.t, x.austritt]), [[2, true], [18, false], [20, true]]);
  const wand = durchgangsTiefe(h, "wand", 0.02)!;
  assert.deepEqual([wand.tiefe, wand.ueberstand], [2, 0.1]);
  assert.equal(durchgangsTiefe(h, "alles", 0.02)!.tiefe, 20);
  // Lücke kleiner als der Überstand: höchstens die halbe Lücke
  const eng = vereinen(quaderNetz([0, 0, 0], [40, 40, 20]), quaderNetz([2, 2, 17.85], [38, 38, 18], true, 7));
  const he = strahlTreffer(eng, [20, 20, 20], [0, 0, -1]);
  nahe(durchgangsTiefe(he, "wand", 0.05)!.ueberstand, 0.075, 1e-5);
  assert.equal(durchgangsTiefe([], "alles"), null);
  assert.equal(durchgangsTiefe(strahlTreffer(netz, [20, 20, 30], [0, 0, -1]).filter((x) => !x.austritt), "wand"), null);
});

// Vielflach mit ebenen Flächen (Eckindizes je Fläche); Normalen nach außen bzw. bei innen in den Hohlraum
function polyederNetz(ecken: Vec3[], flaechenIdx: number[][], innen = false, tag0 = 1): Netz {
  const mitte = ecken.reduce((a, p) => [a[0] + p[0] / ecken.length, a[1] + p[1] / ecken.length, a[2] + p[2] / ecken.length] as Vec3, [0, 0, 0] as Vec3);
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const flaechen: Netz["flaechen"] = [];
  for (const f of flaechenIdx) {
    const q = f.map((i) => ecken[i]);
    const e1 = minus(q[1], q[0]), e2 = minus(q[2], q[0]);
    let n: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const aussen = n[0] * (q[0][0] - mitte[0]) + n[1] * (q[0][1] - mitte[1]) + n[2] * (q[0][2] - mitte[2]) > 0;
    if (aussen === innen) q.reverse(), (n = [-n[0], -n[1], -n[2]]);
    const l = laenge(n);
    const b = pos.length / 3;
    flaechen.push({ tag: tag0 + flaechen.length, start: idx.length, anzahl: 3 * (q.length - 2) });
    for (const p of q) pos.push(...p), nor.push(n[0] / l, n[1] / l, n[2] / l);
    for (let i = 1; i + 1 < q.length; i++) idx.push(b, b + i, b + i + 1);
  }
  return { positionen: new Float32Array(pos), normalen: new Float32Array(nor), indizes: new Uint32Array(idx), flaechen, kanten: [], fangpunkte: [], toleranz: 0.02 };
}

test("Strahl streift nur eine Hohlraum-Ecke: kein Austritt", () => {
  // Tetraeder-Hohlraum, dessen Spitze genau auf der Lochachse liegt
  const tetra = polyederNetz([[20, 20, 5], [22, 19, 4], [22, 21, 4], [22, 20, 6]], [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]], true, 7);
  const netz = vereinen(quaderNetz([0, 0, 0], [40, 40, 10]), tetra);
  const h = strahlTreffer(netz, [20, 20, 10], [0, 0, -1]);
  assert.deepEqual(h.map((x) => [x.t, x.austritt]), [[10, true]]);
  assert.equal(durchgangsTiefe(h, "wand")!.tiefe, 10);
  // mittig durch den Hohlraum: Austritt, Eintritt, Austritt
  assert.deepEqual(strahlTreffer(netz, [21.5, 20, 10], [0, 0, -1]).map((x) => x.austritt), [true, false, true]);
});

test("Schräge Austrittsfläche: Randstrahlen vergrößern den Überstand", () => {
  // Klotz 40×40, oben z = 20, unten schräg z = x/4 (an der Achse x = 20: z = 5)
  const ecken: Vec3[] = [[0, 0, 0], [40, 0, 10], [40, 40, 10], [0, 40, 0], [0, 0, 20], [40, 0, 20], [40, 40, 20], [0, 40, 20]];
  const netz = polyederNetz(ecken, [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
  const loch = lochSystem([20, 20, 20], [0, 0, 1]);
  const achse = durchgangsTiefe(strahlTreffer(netz, loch.ursprung, loch.achse), "wand", 0.02)!;
  nahe(achse.tiefe, 15, 1e-6);
  nahe(achse.ueberstand, 0.1);
  const r = 1.7; // M3 Ø3,4: am Rand bei x = 18,3 liegt die Unterseite 0,425 tiefer
  const ring = durchgangsTiefeRing(netz, loch, r, "wand", { toleranz: 0.02, n: 16 })!;
  nahe(ring.tiefe, 15, 1e-6);
  nahe(ring.ueberstand, r / 4 + 0.1, 1e-5);
  // ebene Austrittsfläche: kein Zuschlag; Loch nahe der Kante: Randstrahlen ins Leere zählen nicht
  const platte = quaderNetz([0, 0, 0], [40, 40, 10]);
  nahe(durchgangsTiefeRing(platte, lochSystem([20, 20, 10], [0, 0, 1]), 1.7, "wand")!.ueberstand, 0.1);
  nahe(durchgangsTiefeRing(platte, lochSystem([0.5, 20, 10], [0, 0, 1]), 1.7, "wand")!.ueberstand, 0.1);
  // Hohlkörper: der Zuschlag endet an der halben Lücke vor der nächsten Wand
  const hohl = vereinen(quaderNetz([0, 0, 0], [40, 40, 20]), quaderNetz([2, 2, 2], [38, 38, 18], true, 7));
  const w = durchgangsTiefeRing(hohl, lochSystem([20, 20, 20], [0, 0, 1]), 1.7, "wand", { toleranz: 0.02 })!;
  assert.equal(w.tiefe, 2);
  nahe(w.ueberstand, 0.1);
  assert.equal(durchgangsTiefeRing(hohl, lochSystem([20, 20, 20], [0, 0, 1]), 1.7, "alles")!.tiefe, 20);
});

// Mantel eines Zylinders um die y-Achse (y 0…40), Ecken bei phase + k·360°/n, Winkel von −z aus gemessen;
// glatte radiale Eckpunkt-Normalen wie aus dem Kern. innen = Bohrungswand (Normale zur Achse hin).
// Deckel fehlen – die Strahlen hier laufen quer zur y-Achse und träfen sie nie.
function mantelNetz(R: number, n: number, phase = 0, innen = false): Netz {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const ecke = (k: number) => {
    const p = ((phase + (360 * k) / n) * Math.PI) / 180;
    return { x: R * Math.sin(p), z: -R * Math.cos(p), nx: (innen ? -1 : 1) * Math.sin(p), nz: (innen ? 1 : -1) * Math.cos(p) };
  };
  for (let k = 0; k < n; k++) {
    const a = ecke(k), c = ecke(k + 1);
    const b = pos.length / 3;
    pos.push(a.x, 0, a.z, c.x, 0, c.z, c.x, 40, c.z, a.x, 40, a.z);
    nor.push(a.nx, 0, a.nz, c.nx, 0, c.nz, c.nx, 0, c.nz, a.nx, 0, a.nz);
    // Umlauf passend zur Normale in der Mitte des Vierecks
    const kr = [40 * (c.z - a.z), 0, -40 * (c.x - a.x)];
    const aussen = kr[0] * (a.nx + c.nx) + kr[2] * (a.nz + c.nz) > 0;
    idx.push(...(aussen ? [b, b + 2, b + 1, b, b + 3, b + 2] : [b, b + 1, b + 2, b, b + 2, b + 3]));
  }
  return { positionen: new Float32Array(pos), normalen: new Float32Array(nor), indizes: new Uint32Array(idx), flaechen: [{ tag: 1, start: 0, anzahl: idx.length }], kanten: [], fangpunkte: [], toleranz: 0.02 };
}

// Prisma aus einem Profil in der x-z-Ebene, längs y (0…40); nur Seitenflächen (Deckel wie oben unnötig)
function prismaNetz(profil: [number, number][]): Netz {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const flaechen: Netz["flaechen"] = [];
  const A = profil.reduce((s, [x, z], i) => s + x * profil[(i + 1) % profil.length][1] - profil[(i + 1) % profil.length][0] * z, 0);
  profil.forEach(([x0, z0], i) => {
    const [x1, z1] = profil[(i + 1) % profil.length];
    const l = Math.hypot(x1 - x0, z1 - z0);
    const n: Vec3 = A > 0 ? [(z1 - z0) / l, 0, -(x1 - x0) / l] : [-(z1 - z0) / l, 0, (x1 - x0) / l];
    let q: Vec3[] = [[x0, 0, z0], [x1, 0, z1], [x1, 40, z1], [x0, 40, z0]];
    const e1 = minus(q[1], q[0]), e2 = minus(q[2], q[0]);
    if ((e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2] < 0) q = [q[0], q[3], q[2], q[1]];
    const b = pos.length / 3;
    for (const p of q) pos.push(...p), nor.push(...n);
    flaechen.push({ tag: 1 + i, start: idx.length, anzahl: 6 });
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { positionen: new Float32Array(pos), normalen: new Float32Array(nor), indizes: new Uint32Array(idx), flaechen, kanten: [], fangpunkte: [], toleranz: 0.02 };
}

test("Streifender Austritt an gekrümmter Fläche: der Umlaufsinn entscheidet, nicht die glatte Normale", () => {
  // Stab R = 5, Ecken bei 2° + k·10°: bei x = 4,99 schneidet der Strahl nach −z das Dreieck 82°…92°, dessen
  // interpolierte Normale dort schon leicht nach oben kippt (n·d < 0), obwohl er das Material verlässt
  const stab = mantelNetz(5, 36, 2);
  const h = strahlTreffer(stab, [4.99, 20, 0.15], [0, 0, -1]);
  assert.equal(h.length, 1);
  assert.ok(h[0].normale[2] > 0, "glatte Normale kippt (Voraussetzung des Tests)");
  assert.equal(h[0].austritt, true);
  nahe(durchgangsTiefe(h, "wand")!.tiefe, h[0].t);
  // dasselbe ohne Normalen und mit feiner Teilung: gleiches Urteil
  assert.equal(strahlTreffer({ positionen: stab.positionen, indizes: stab.indizes }, [4.99, 20, 0.15], [0, 0, -1])[0].austritt, true);
  // Bohrungswand (innen): Eintritt bleibt Eintritt
  const bohrung = vereinen(quaderNetz([-10, 0, -10], [10, 40, 10]), mantelNetz(5, 36, 2, true));
  assert.deepEqual(strahlTreffer(bohrung, [4.99, 20, 10], [0, 0, -1]).map((x) => x.austritt), [true, false, true]);
});

test("Randstrahlen über fremdem Material: kein Überstand bis in den Fuß (Lasche über Fuß, L-Stoß)", () => {
  const mutter = lochMasse("M3", "mutter", {}, Z);
  const R = mutter.mutter!.sw / Math.sqrt(3); // Umkreis des Sechskants = größter Werkzeugradius am Austritt
  const werkzeugEnde = (netz: Netz, p: Vec3) => {
    const loch = lochSystem(p, [0, 0, 1]);
    const ring = durchgangsTiefeRing(netz, loch, R, "wand", { toleranz: 0.02 })!;
    const a = lochAufbau(mutter, { T: ring.tiefe, durch: true, aZ: -1, seite: "gegenueber", ueberstandAustritt: ring.ueberstand });
    return { ring, bis: Math.max(...a.segmente.map((s) => s.bis)) };
  };
  // Lasche z 4…10 bei x 0…20, getrennter Fuß z 0…2 erst ab x 20,5: Randstrahlen bei x > 20,5 starten in der
  // Luft und durchqueren nur den Fuß – vorher wuchs der Überstand auf 4,1 und der Sechskant fräste den Fuß an
  const fuss = vereinen(quaderNetz([0, 0, 4], [20, 40, 10]), quaderNetz([20.5, 0, 0], [40, 40, 2], false, 7));
  const f = werkzeugEnde(fuss, [17.5, 20, 10]);
  assert.equal(f.ring.tiefe, 6);
  nahe(f.ring.ueberstand, 0.1);
  nahe(f.bis, 6.1, 1e-9, "Werkzeug endet 0,1 unter der Lasche");
  // Fuß knapp unter der Laschen-Unterkante: der Eintritt am Rand begrenzt auf die halbe Lücke
  const knapp = vereinen(quaderNetz([0, 0, 4], [20, 40, 10]), quaderNetz([20.5, 0, 0], [40, 40, 3.95], false, 7));
  nahe(werkzeugEnde(knapp, [17.5, 20, 10]).ring.ueberstand, 0.025, 1e-6);
  // L-Stoß ohne Fläche dazwischen: Lasche z 4…10, darunter ab x 15 Material bis z 0 (Steg und Fuß in einem
  // Netz). Der Randstrahl bei x 16,8 startet im Material und tritt erst bei z 0 aus – nicht die Wand.
  const l = prismaNetz([[0, 4], [15, 4], [15, 0], [40, 0], [40, 2], [20, 2], [20, 10], [0, 10]]);
  const s = werkzeugEnde(l, [13.5, 20, 10]);
  assert.equal(s.ring.tiefe, 6);
  nahe(s.ring.ueberstand, 0.1);
  nahe(s.bis, 6.1);
  // „alles“ geht an der Achse durch bis z = 4; auch dort verlängert der Steg nicht
  nahe(durchgangsTiefeRing(l, lochSystem([13.5, 20, 10], [0, 0, 1]), R, "alles", { toleranz: 0.02 })!.ueberstand, 0.1);
});

test("Gewölbte Eintrittsfläche (Rohr): Randstrahlen starten in der Luft und verlängern trotzdem", () => {
  // Radial von oben durch eine Rohrwand: Am Rand liegt der Eintritt tiefer (Pfeilhöhe) und der Austritt in die
  // Bohrung ebenfalls – der Überstand muss bis dorthin wachsen, sonst bleibt eine Restschicht im Loch
  const rohr = (Ra: number, Ri: number) => vereinen(mantelNetz(Ra, 720, 0.25), mantelNetz(Ri, 720, 0.25, true));
  const loch = lochSystem([0, 20, 10], [0, 0, 1]);
  const dick = durchgangsTiefeRing(rohr(10, 8), loch, 3, "wand", { toleranz: 0.02 })!;
  nahe(dick.tiefe, 2, 1e-4);
  nahe(dick.ueberstand, 10 - Math.sqrt(64 - 9) - 2 + 0.1, 1e-3);
  // dünne Wand 1 mm, r = 4,5: der Rand trifft das Material erst bei 1,07 – hinter dem Achsaustritt –, und es
  // ist trotzdem dieselbe Wand (Pfeilhöhe ≤ r·Neigung der Eintrittsfläche)
  const duenn = durchgangsTiefeRing(rohr(10, 9), loch, 4.5, "wand", { toleranz: 0.02 })!;
  nahe(duenn.tiefe, 1, 1e-4);
  nahe(duenn.ueberstand, 10 - Math.sqrt(81 - 4.5 * 4.5) - 1 + 0.1, 1e-3);
  // nicht weiter als die halbe Lücke bis zur gegenüberliegenden Wand
  assert.ok(dick.ueberstand < (16 - 2) / 2);
});

test("quaderAustritt als Rückfall", () => {
  nahe(quaderAustritt([0, 0, 0], [40, 40, 10], [20, 20, 10], [0, 0, -1])!, 10);
  nahe(quaderAustritt([0, 0, 0], [40, 40, 10], [20, 20, 5], [1, 1, 0])!, 20 * Math.SQRT2);
  assert.equal(quaderAustritt([0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [0, 0, 0]), null);
});

console.log(`\nAlle ${n} Normteile-Tests bestanden.`);
