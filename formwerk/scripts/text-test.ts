// Text zu Objekt (Plan „Ideen 1–10“ W3-3, §9 Frage 14): Schriften, Satz, Kontur, Erzeuger „text“, Text auf Fläche.
// Sollwerte analytisch aus der Testschrift (src/text/testschrift.ts: bekannte Umrisse, Vorschübe, Kerning) bzw.
// gegen eine zweite, unabhängige Schriftbibliothek (opentype.js) – nie aus dem Ergebnis selbst.
//   1. rein: Schriftordner, Kopf-Leser (TTF/TTC/WOFF/WOFF2), „I“/„H“/„O“/„D“ analytisch, Laufweite ± 0,01,
//      Kerning, Zeilen, Ausrichtung, Kursiv, fehlende Zeichen und Schriften → Meldung, Suche, Plan, Machbarkeit,
//      variable Schriften, Korpus aller installierten Schriften (Fehlerquote 0)
//   2. Kern: erhaben/Sockel/graviert/Fase analytisch, Text auf Fläche (Boolean, flach), G1-Ablauf, Skript-Beispiele
//   node scripts/text-test.ts               → rein + Kern (WASM)
//   node scripts/text-test.ts --kern=nativ  → rein + Kern (fwkern)
//   --ohne-korpus                           → ohne den Korpus der installierten Schriften
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { effect } from "@preact/signals";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { flaeche, grenzen, normalisieren, PRAEZISION, umfang, type Kontur2D } from "../src/geometrie/kontur2d.ts";
import { FESTE_GRENZEN } from "../src/geometrie/machbarkeit.ts";
import type { SchriftListe } from "../src/plattform.ts";
import { farbEbenen, schriftAufloesen, schriftAusDaten, SchriftFehler, schriftenEinlesen, schriftListe, schriftOeffnen, schriftQuelleSetzen, schriftSuchen, type SchriftEintrag } from "../src/text/schriften.ts";
import { ASCENDER, D_PUNKTE, DESCENDER, FLAECHE, testTtc, testTtf, testWoff, testWoff2, VERSAL, VORSCHUB } from "../src/text/testschrift.ts";
import { pfadRinge, textKontur, versalEinheiten, zeilenTeilen } from "../src/text/textkontur.ts";
import { alsZustand } from "../src/app/projekt.ts";
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, anforderung, type Antwort, antworten, type LaufErgebnis, meldung, starten } from "../src/befehle/rahmen.ts";
import { befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { antwortAuslegen } from "../src/fern/antwort.ts";
import type { Handle, KernV2, Matrix4 } from "../src/kern2/protokoll.ts";
import { handlesVon, leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden, einheit, punkt, richtungAnwenden } from "../src/werkzeuge/mathe.ts";
import { eigentumEinrichten, Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { einstellen } from "../src/zustand/einstellungen.ts";
import { achsenLesen, flaechenEbene, schriftFinden, standardSchrift, TEXT, TEXT_KATALOG, TEXT_SKRIPT, textAnmelden, textFragen, textGeometrie, textMachbarkeit, textPlan, type TextParameter, textVorgaben } from "../src/text/text.ts";

const require = createRequire(import.meta.url);
const sc = require("../electron/schriften.cjs") as {
  ENDUNGEN: string[];
  schriftOrdner(o?: { plattform?: string; umgebung?: Record<string, string | undefined>; heim?: string }): string[];
  schnitteLesen(daten: Uint8Array): Promise<{ format: string; schnitte: { index: number; familie: string; stil: string; name: string; postscript: string; umrisse: string | null; achsen: { tag: string; min: number; standard: number; max: number }[] }[] }>;
  schriftenEinlesen(o?: { ordner?: string[] }): Promise<SchriftListe & { dateien: number; doppelt: number }>;
};

const ohneKorpus = process.argv.includes("--ohne-korpus");
let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}
const nahe = (ist: number, soll: number, tol: number, was: string) => assert.ok(Math.abs(ist - soll) <= tol, `${was}: ist ${ist}, soll ${soll} (± ${tol})`);
const brotli = (b: Uint8Array) => new Uint8Array(brotliCompressSync(b));
const TS = { familie: "Formwerk Test", stil: "Regular" };
const TTF = testTtf(TS);
const par = (p: Partial<TextParameter> = {}): TextParameter => ({ ...textVorgaben(), schrift: "Formwerk Test Regular", ...p });

// Testquelle: Testschrift (TTF) + Sammlung (TTC) + WOFF + WOFF2 als „installierte“ Schriften in einem Ordner
const ordner = await mkdtemp(join(tmpdir(), "formwerk-text-"));
const DATEIEN: Record<string, Uint8Array> = {
  "FormwerkTest.ttf": TTF,
  "FormwerkSammlung.ttc": testTtc([{ familie: "Formwerk Sammlung", stil: "Schmal" }, { familie: "Formwerk Sammlung", stil: "Breit", stamm: 200, kern: 0 }]),
  "FormwerkWoff.woff": testWoff({ familie: "Formwerk Woff", stil: "Regular" }),
  "FormwerkWoff2.woff2": testWoff2({ familie: "Formwerk Woff2", stil: "Regular" }, brotli),
};
for (const [n, d] of Object.entries(DATEIEN)) await writeFile(join(ordner, n), d);
await writeFile(join(ordner, "kaputt.ttf"), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]));
const testQuelle = { liste: () => sc.schriftenEinlesen({ ordner: [ordner] }), lesen: async (p: string) => new Uint8Array(await readFile(p)) };
schriftQuelleSetzen(testQuelle);

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────

await test("Schriftordner: Linux (fontconfig-Ordner + XDG) und Windows (System + Benutzer)", () => {
  const l = sc.schriftOrdner({ plattform: "linux", umgebung: { XDG_DATA_DIRS: "/usr/local/share:/usr/share", XDG_DATA_HOME: "/h/daten" }, heim: "/h" });
  for (const o of ["/usr/share/fonts", "/usr/local/share/fonts", "/h/.local/share/fonts", "/h/.fonts", "/h/daten/fonts"]) assert.ok(l.includes(o), `${o} fehlt in ${l.join(", ")}`);
  assert.equal(new Set(l).size, l.length, "keine doppelten Ordner");
  const w = sc.schriftOrdner({ plattform: "win32", umgebung: { WINDIR: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\nutzer\\AppData\\Local" }, heim: "C:\\Users\\nutzer" });
  assert.deepEqual(w, ["C:\\Windows\\Fonts", "C:\\Users\\nutzer\\AppData\\Local\\Microsoft\\Windows\\Fonts"]);
  assert.deepEqual(sc.ENDUNGEN, [".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"]);
});

await test("Kopf-Leser (Hauptprozess): Namen und Umrisse aus TTF, TTC (2 Schnitte), WOFF und WOFF2; Liste mit Fehlern", async () => {
  const t = await sc.schnitteLesen(TTF);
  assert.equal(t.format, "ttf");
  assert.deepEqual(t.schnitte.map((s) => [s.name, s.familie, s.stil, s.postscript, s.umrisse]), [["Formwerk Test Regular", "Formwerk Test", "Regular", "FormwerkTest-Regular", "glyf"]]);
  const c = await sc.schnitteLesen(DATEIEN["FormwerkSammlung.ttc"]);
  assert.equal(c.format, "ttc");
  assert.deepEqual(c.schnitte.map((s) => [s.index, s.name]), [[0, "Formwerk Sammlung Schmal"], [1, "Formwerk Sammlung Breit"]]);
  assert.equal((await sc.schnitteLesen(DATEIEN["FormwerkWoff.woff"])).schnitte[0].name, "Formwerk Woff Regular");
  assert.equal((await sc.schnitteLesen(DATEIEN["FormwerkWoff2.woff2"])).schnitte[0].name, "Formwerk Woff2 Regular");
  await assert.rejects(sc.schnitteLesen(new Uint8Array(20)), /keine OpenType/);
  const l = await sc.schriftenEinlesen({ ordner: [ordner] });
  assert.deepEqual(l.schriften.map((s) => s.name), ["Formwerk Sammlung Breit", "Formwerk Sammlung Schmal", "Formwerk Test Regular", "Formwerk Woff Regular", "Formwerk Woff2 Regular"]);
  assert.equal(l.fehler.length, 1, "kaputt.ttf");
  assert.match(l.fehler[0].pfad, /kaputt\.ttf$/);
});

const ts = await schriftAusDaten(TTF);
const s7 = 7 / VERSAL; // Versalhöhe 7 mm → 0,01 mm je Einheit

await test("„I“ und „H“ analytisch: Versalhöhe = Höhe, Fläche, Breite, Lage", () => {
  assert.equal(versalEinheiten(ts), VERSAL);
  const i = textKontur(ts, "I", { hoehe: 7 });
  nahe(flaeche(i.kontur), FLAECHE.I() * s7 * s7, 1e-9, "Fläche I");
  assert.deepEqual(i.grenzen, { min: [1, 0], max: [2, 7] });
  const h = textKontur(ts, "H", { hoehe: 7 });
  nahe(flaeche(h.kontur), FLAECHE.H * s7 * s7, 1e-9, "Fläche H");
  assert.deepEqual(h.grenzen, { min: [0.5, 0], max: [5.5, 7] });
  assert.equal(h.kontur.length, 1);
  assert.equal(h.kontur[0].loecher.length, 0);
  // Höhe 25 mm: alles skaliert mit 25/700
  const g = textKontur(ts, "H", { hoehe: 25 });
  nahe(g.grenzen!.max[1], 25, 1e-4, "H hoch");
  nahe(flaeche(g.kontur), FLAECHE.H * (25 / VERSAL) ** 2, 1e-3, "H 25");
});

await test("„O“ mit Loch: ein Teil, ein Loch, Fläche außen − innen", () => {
  const o = textKontur(ts, "O", { hoehe: 7 });
  assert.equal(o.kontur.length, 1);
  assert.equal(o.kontur[0].loecher.length, 1);
  nahe(flaeche(o.kontur), FLAECHE.O * s7 * s7, 1e-9, "Fläche O");
});

await test("„D“ quadratische Bögen: Fläche gegen die Sehnenschranke und exakt (Parabelsegmente)", () => {
  const d = textKontur(ts, "D", { hoehe: 7 });
  // Bogenlänge ≤ Kontrollpolygon; Sehnenfehler ≤ 0,01 mm → Flächenfehler ≤ Länge · 0,01
  const L = (Math.hypot(250, 0) + Math.hypot(0, 350)) * 2 * s7;
  assert.ok(flaeche(d.kontur) <= FLAECHE.D * s7 * s7 + 1e-9 && FLAECHE.D * s7 * s7 - flaeche(d.kontur) <= L * 0.01, "innerhalb der Sehnenschranke");
  // Exakt: n gleiche Teile eines Parabelbogens lassen T·(2/3)/n² des Segments weg; n aus der Schranke √(|P0−2P1+P2|/(4·tol))
  const tol = 0.01 / s7;
  const n = Math.ceil(Math.sqrt(Math.hypot(300 - 1100 + 550, 700 - 1400 + 350) / 4 / tol));
  const T = 0.5 * 250 * 350;
  // ± Rasterrundung der Kontur (je Punkt ≤ PRAEZISION/√2 → Fläche ≤ Umfang · PRAEZISION)
  nahe(flaeche(d.kontur), (FLAECHE.D - 2 * ((2 / 3) * T) / (n * n)) * s7 * s7, umfang(d.kontur) * PRAEZISION, "D exakt");
  void D_PUNKTE;
});

await test("Laufweite und Kerning: Glyph-Ursprünge = Σ (Vorschub + Kerning) · skala + k · Laufweite (± 0,01)", () => {
  for (const lw of [0, 0.37, -0.2, 2]) {
    const r = textKontur(ts, "IHIO", { hoehe: 7, laufweite: lw });
    const soll = [0, (VORSCHUB.I - 50) * s7 + lw, (VORSCHUB.I - 50 + VORSCHUB.H) * s7 + 2 * lw, (VORSCHUB.I - 50 + VORSCHUB.H + VORSCHUB.I) * s7 + 3 * lw];
    r.glyphen.forEach((g, i) => nahe(g.x, soll[i], 0.01, `Laufweite ${lw}, Zeichen ${i}`));
    nahe(r.zeilen[0].breite, (VORSCHUB.I - 50 + VORSCHUB.H + VORSCHUB.I + VORSCHUB.O) * s7 + 3 * lw, 1e-9, "Zeilenbreite");
  }
});

await test("Zeilen (\\n und Umbruch), Zeilenabstand, Ausrichtung links/mitte/rechts", () => {
  assert.deepEqual(zeilenTeilen("A\\nB\nC\r\nD"), ["A", "B", "C", "D"]);
  const zh = (ASCENDER - DESCENDER) * s7;
  for (const [ausrichtung, x0] of [["links", 0], ["mitte", -(VORSCHUB.I * s7) / 2], ["rechts", -VORSCHUB.I * s7]] as const) {
    const r = textKontur(ts, "I\\nIH", { hoehe: 7, zeilenabstand: 1.5, ausrichtung });
    assert.equal(r.zeilen.length, 2);
    nahe(r.zeilen[1].grundlinie, -1.5 * zh, 1e-9, "Grundlinie 2");
    nahe(r.zeilen[0].x0, x0, 1e-9, `${ausrichtung} Zeile 1`);
    const b2 = (VORSCHUB.I - 50 + VORSCHUB.H) * s7;
    nahe(r.zeilen[1].x0, ausrichtung === "links" ? 0 : ausrichtung === "mitte" ? -b2 / 2 : -b2, 1e-9, `${ausrichtung} Zeile 2`);
    nahe(flaeche(r.kontur), (2 * FLAECHE.I() + FLAECHE.H) * s7 * s7, 1e-6, "Fläche zweizeilig");
  }
  // Leerzeichen: Vorschub ohne Umriss
  const l = textKontur(ts, "I I", { hoehe: 7 });
  nahe(l.glyphen[2].x, (VORSCHUB.I + VORSCHUB[" "]) * s7, 1e-9, "Leerzeichen");
  assert.ok(l.glyphen[1].leer);
});

await test("Kursiv-Neigung: Scherung um die Grundlinie (Fläche bleibt, Breite + h · tan)", () => {
  const r = textKontur(ts, "I", { hoehe: 7, kursiv: 12 });
  nahe(flaeche(r.kontur), FLAECHE.I() * s7 * s7, 1e-6, "Fläche bleibt");
  nahe(r.grenzen!.max[0] - r.grenzen!.min[0], 1 + 7 * Math.tan((12 * Math.PI) / 180), 1e-4, "Breite");
  nahe(r.grenzen!.min[0], 1, 1e-4, "Fuß bleibt");
});

await test("Fehlende Zeichen: ausgelassen mit Vorschub der .notdef, genannt", () => {
  const r = textKontur(ts, "I€I", { hoehe: 7 });
  assert.deepEqual(r.fehlend, ["€"]);
  assert.ok(r.glyphen[1].fehlt);
  nahe(flaeche(r.kontur), 2 * FLAECHE.I() * s7 * s7, 1e-9, "nur zwei I");
  nahe(r.glyphen[2].x, (VORSCHUB.I + 500) * s7, 1e-9, ".notdef-Vorschub 500");
});

await test("Pfad-Ringe: kubische Bézier innerhalb der Sehnenschranke (Viertelkreis-Näherung)", () => {
  const k = 0.5522847498 * 100;
  const ringe = pfadRinge([
    { command: "moveTo", args: [0, 0] }, { command: "lineTo", args: [100, 0] },
    { command: "bezierCurveTo", args: [100, k, k, 100, 0, 100] }, { command: "closePath", args: [] },
  ], (x, y) => [x, y], 0.01);
  assert.equal(ringe.length, 1);
  // Jeder Punkt liegt auf dem Viertelkreis (Bézier-Abweichung vom Kreis ≤ 0,027 %) und die Fläche nahe π r²/4
  const kontur: Kontur2D = normalisieren([{ aussen: ringe[0], loecher: [] }]);
  nahe(flaeche(kontur), (Math.PI * 100 * 100) / 4, 100 * 100 * 3e-4 + (Math.PI / 2) * 100 * 0.01, "Viertelkreis");
});

await test("TTC (Index 1), WOFF und WOFF2 laden: gleiche Umrisse wie die TTF", async () => {
  const c1 = await schriftAusDaten(DATEIEN["FormwerkSammlung.ttc"], 1);
  assert.equal(c1.fullName, "Formwerk Sammlung Breit");
  nahe(flaeche(textKontur(c1, "I", { hoehe: 7 }).kontur), FLAECHE.I(200) * s7 * s7, 1e-9, "TTC Index 1: Stamm 200");
  nahe(textKontur(c1, "IH", { hoehe: 7 }).glyphen[1].x, VORSCHUB.I * s7, 1e-9, "TTC Index 1 ohne Kerning");
  const c0 = await schriftAusDaten(DATEIEN["FormwerkSammlung.ttc"], 0);
  nahe(flaeche(textKontur(c0, "I", { hoehe: 7 }).kontur), FLAECHE.I() * s7 * s7, 1e-9, "TTC Index 0");
  await assert.rejects(schriftAusDaten(DATEIEN["FormwerkSammlung.ttc"], 2), /2 Schnitte – Index 2/);
  const soll = textKontur(ts, "IHO D", { hoehe: 7 });
  for (const n of ["FormwerkWoff.woff", "FormwerkWoff2.woff2"]) {
    const f = await schriftAusDaten(DATEIEN[n]);
    assert.deepEqual(textKontur(f, "IHO D", { hoehe: 7 }).kontur, soll.kontur, n);
  }
});

const fontsource = join(import.meta.dirname, "../node_modules/@fontsource/ibm-plex-sans/files");
await test("WOFF2 einer echten Schrift (IBM Plex Sans, @fontsource): gleiche Umrisse wie dieselbe Schrift als WOFF", async () => {
  if (!existsSync(fontsource)) return console.log("  (übersprungen: @fontsource fehlt)");
  const name = "ibm-plex-sans-latin-600-normal";
  const w2 = await schriftAusDaten(new Uint8Array(await readFile(join(fontsource, `${name}.woff2`))));
  const w1 = await schriftAusDaten(new Uint8Array(await readFile(join(fontsource, `${name}.woff`))));
  // (nicht „ä“: das hat @fontsource in WOFF und WOFF2 verschieden gebaut – Überlappung aufgelöst bzw. nicht)
  const a = textKontur(w2, "FORMWERK Öl 0,5", { hoehe: 10 }), b = textKontur(w1, "FORMWERK Öl 0,5", { hoehe: 10 });
  assert.equal(a.fehlend.length, 0);
  assert.ok(flaeche(a.kontur) > 50);
  assert.deepEqual(a.kontur, b.kontur);
  // Kopf-Leser des Hauptprozesses liest dieselbe Datei
  const k = await sc.schnitteLesen(new Uint8Array(await readFile(join(fontsource, `${name}.woff2`))));
  assert.equal(k.format, "woff2");
  assert.match(k.schnitte[0].familie, /IBM Plex Sans/);
});

await test("Laufweite gegen eine zweite Bibliothek (opentype.js): Vorschübe ± 0,01 mm; Kerning unterschneidet AV und To", async () => {
  const kandidaten = ["/usr/share/fonts/TTF/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/liberation/LiberationSans-Regular.ttf", "C:\\Windows\\Fonts\\arial.ttf"];
  const pfad = kandidaten.find((p) => existsSync(p));
  type OpenType = { parse(b: ArrayBuffer): { charToGlyph(c: string): { advanceWidth: number } } };
  let ot: OpenType | null = null;
  try {
    ot = (await import("opentype.js")).default as unknown as OpenType;
  } catch {
    ot = null;
  }
  if (!pfad || !ot) return console.log("  (übersprungen: keine DejaVu/Liberation/Arial oder opentype.js fehlt)");
  const daten = new Uint8Array(await readFile(pfad));
  const f = await schriftAusDaten(daten);
  const o = ot.parse(daten.buffer.slice(daten.byteOffset, daten.byteOffset + daten.byteLength) as ArrayBuffer);
  const text = "Hamburg Wolke AV To";
  for (const lw of [0, 0.3, -0.15]) {
    // ohne Kerning: Ursprung = Σ (hmtx-Vorschub laut opentype.js · skala + Laufweite)
    const r = textKontur(f, text, { hoehe: 10, laufweite: lw, kerning: false });
    let x = 0;
    [...text].forEach((c, i) => {
      nahe(r.glyphen[i].x, x, 0.01, `${pfad} Laufweite ${lw}, Zeichen ${i} „${c}“`);
      x += o.charToGlyph(c).advanceWidth * r.skala + lw;
    });
    // mit Kerning (Standard): A→V und T→o deutlich unterschnitten
    const k = textKontur(f, text, { hoehe: 10, laufweite: lw });
    const d = k.glyphen.map((g, i) => g.x - r.glyphen[i].x);
    const av = text.indexOf("AV") + 1, to = text.indexOf("To") + 1;
    assert.ok(d[av] - d[av - 1] < -0.1 && d[to] - d[to - 1] < -0.1, `AV/To unterschnitten: ${d[av] - d[av - 1]}, ${d[to] - d[to - 1]}`);
  }
});

await test("Katalog: Liste aus der Quelle, Suche (alle Wörter, beste zuerst), Auflösen (Name, PostScript), Standardschrift", async () => {
  const b = await schriftenEinlesen();
  assert.equal(b.anzahl, 5);
  assert.equal(b.fehler, 1);
  assert.deepEqual(schriftSuchen("sammlung").map((e) => e.name), ["Formwerk Sammlung Breit", "Formwerk Sammlung Schmal"]);
  assert.deepEqual(schriftSuchen("formwerk breit").map((e) => e.name), ["Formwerk Sammlung Breit"]);
  assert.equal(schriftSuchen("woff")[0].name, "Formwerk Woff Regular");
  assert.deepEqual(schriftSuchen("gibt es nicht"), []);
  assert.equal(schriftAufloesen("formwerk test regular")?.name, "Formwerk Test Regular");
  assert.equal(schriftAufloesen("FormwerkTest-Regular")?.name, "Formwerk Test Regular");
  assert.equal(schriftAufloesen("Formwerk Sammlung Breit")?.index, 1);
  assert.equal(schriftAufloesen("Arial Bold"), null);
  assert.equal(standardSchrift(), "Formwerk Sammlung Breit", "ohne bevorzugte: die erste");
  const liste: SchriftEintrag[] = [{ ...schriftListe()[0], name: "Liberation Sans Bold" }, { ...schriftListe()[0], name: "DejaVu Sans Bold" }];
  assert.equal(standardSchrift(liste), "DejaVu Sans Bold");
});

await test("Fehlende Schrift → Meldung statt Fehler: Name, Datei, Index; Plan nennt das Feld", async () => {
  await assert.rejects(schriftFinden(par({ schrift: "Gibt Es Nicht Bold" })), (e: unknown) => e instanceof SchriftFehler && /„Gibt Es Nicht Bold“ ist hier nicht installiert/.test(e.message));
  await assert.rejects(schriftFinden(par({ datei: join(ordner, "fehlt.ttf") })), /ENOENT|fehlt\.ttf/);
  await assert.rejects(schriftFinden(par({ datei: join(ordner, "kaputt.ttf") })), (e: unknown) => e instanceof SchriftFehler && /kaputt\.ttf ist keine lesbare Schrift/.test(e.message));
  await assert.rejects(schriftFinden(par({ datei: join(ordner, "FormwerkTest.ttf"), index: 1 })), /1 Schnitt – Index 1 gibt es nicht/);
  assert.equal((await schriftFinden(par({ datei: join(ordner, "FormwerkSammlung.ttc"), index: 1 }))).name, "Formwerk Sammlung Breit");
  const r = textPlan(par({ schrift: "" }));
  assert.ok(!r.ok && r.feld === "schrift");
  const t = textPlan(par({ text: " \\n " }));
  assert.ok(!t.ok && t.feld === "text");
  // Liste eingelesen: der Plan meldet die unbekannte Schrift gleich mit Feld; der Bau (z. B. Liste noch leer) ebenso
  const plan = textPlan(par({ schrift: "Gibt Es Nicht Bold" }));
  assert.ok(!plan.ok && plan.feld === "schrift" && /„Gibt Es Nicht Bold“ ist hier nicht installiert/.test(plan.fehler));
  const gut = textPlan(par({ text: "I" }));
  assert.ok(gut.ok);
  await assert.rejects(textGeometrie({ ...gut.plan, p: { ...gut.plan.p, schrift: "Gibt Es Nicht Bold" } }), /nicht installiert/);
  // Nur fehlende Zeichen → Meldung mit den Zeichen: im Bau, und sobald die Schrift offen ist schon im Plan (Feld text)
  await assert.rejects(textGeometrie({ ...gut.plan, p: { ...gut.plan.p, text: "€€" } }), /hat keines dieser Zeichen: €/);
  await textGeometrie(gut.plan);
  const nur = textPlan(par({ text: "€€" }));
  assert.ok(!nur.ok && nur.feld === "text" && /hat keines dieser Zeichen: €/.test(nur.fehler));
  const vorab = textPlan(par({ text: "IH" }));
  assert.ok(vorab.ok && vorab.plan.vorab && vorab.info!.some((z) => z.name === "Schrift" && /Formwerk Test Regular/.test(z.wert)), "Satz-Info schon im Plan");
});

await test("Einlesen: gleichzeitige Aufrufe teilen einen Lauf; eine Quelle, die sofort wirft, blockiert spätere Läufe nicht", async () => {
  let n = 0;
  schriftQuelleSetzen({
    liste: () => {
      n++;
      throw new Error("kaputt");
    },
    lesen: testQuelle.lesen,
  });
  const a = await schriftenEinlesen();
  assert.match(a.meldung ?? "", /kaputt/);
  await schriftenEinlesen();
  assert.equal(n, 2, "zweiter Aufruf liest neu");
  let m = 0;
  schriftQuelleSetzen({ liste: () => (m++, testQuelle.liste()), lesen: testQuelle.lesen });
  await Promise.all([schriftenEinlesen(), schriftenEinlesen(), schriftenEinlesen()]);
  assert.equal(m, 1, "ein Lauf für drei gleichzeitige Aufrufe");
  assert.equal(schriftListe().length, 5);
});

await test("Neu installierte und geänderte Schriften: neu einlesen ohne Neustart, geänderte Datei wird neu geöffnet", async () => {
  const pfad = join(ordner, "Neu.ttf");
  await writeFile(pfad, testTtf({ familie: "Formwerk Neu", stil: "Regular" }));
  assert.equal(schriftAufloesen("Formwerk Neu Regular"), null, "vor dem Einlesen unbekannt");
  await schriftenEinlesen();
  const e = schriftAufloesen("Formwerk Neu Regular")!;
  nahe(flaeche(textKontur(await schriftOeffnen(e), "I", { hoehe: 7 }).kontur), 7, 1e-9, "Stamm 100");
  await writeFile(pfad, testTtf({ familie: "Formwerk Neu", stil: "Regular", stamm: 200 }));
  const { utimes } = await import("node:fs/promises");
  await utimes(pfad, new Date(), new Date(Date.now() + 5000)); // gleiche Größe, neue Zeit
  await schriftenEinlesen();
  nahe(flaeche(textKontur(await schriftOeffnen(schriftAufloesen("Formwerk Neu Regular")!), "I", { hoehe: 7 }).kontur), 14, 1e-9, "Stamm 200 nach Änderung");
  await rm(pfad);
  await schriftenEinlesen();
  assert.equal(schriftAufloesen("Formwerk Neu Regular"), null, "entfernt");
});

await test("Plan: graviert mit automatischem Sockel, zu dünner Sockel, Fase-Grenze, Achsen", () => {
  const g = textPlan(par({ art: "graviert", tiefe: 1.2 }));
  assert.ok(g.ok);
  assert.equal(g.plan.sockel, 3.2);
  const d = textPlan(par({ art: "graviert", tiefe: 2, sockel: 2 }));
  assert.ok(!d.ok && d.feld === "sockel");
  assert.ok(textPlan(par({ art: "graviert", tiefe: 2, sockel: 0 }), { flaeche: true }).ok, "auf Fläche ohne Sockel");
  const f = textPlan(par({ tiefe: 1, fase: 0.6 }));
  assert.ok(!f.ok && f.feld === "fase");
  assert.ok(textPlan(par({ tiefe: 1, fase: 0.5 })).ok);
  assert.deepEqual(achsenLesen("GRAD=50, XTRA=400,5"), { GRAD: 50, XTRA: 400.5 });
  const a = textPlan(par({ achsen: "GRAD 50" }));
  assert.ok(!a.ok && a.feld === "achsen");
  const w = textPlan(par({ wght: 700, achsen: "GRAD=10" }));
  assert.ok(w.ok);
  assert.deepEqual(w.plan.achsen, { GRAD: 10, wght: 700 });
  assert.equal(TEXT.schema.safeParse(textVorgaben()).success, true);
});

await test("Fragen: Text in der Leiste (erstes Textfeld), Höhe/Tiefe als Zahlen, Trefferliste, Achsenregler, Fläche", async () => {
  const f = textFragen(par({ suche: "sammlung" }));
  const leiste = f.felder.filter((x) => (x.ort ?? "leiste") === "leiste");
  assert.deepEqual(leiste.map((x) => [x.id, x.art ?? "zahl"]), [["text", "text"], ["hoehe", "zahl"], ["tiefe", "zahl"]]);
  const g = f.gruppen!.find((x) => x.id === "schrift")!;
  assert.deepEqual(g.optionen.map((o) => o.wert), ["Formwerk Test Regular", "Formwerk Sammlung Breit", "Formwerk Sammlung Schmal"]);
  assert.ok(g.kompakt);
  assert.ok(!f.felder.some((x) => x.id === "wght"), "keine Achsen ohne variable Schrift");
  const fl = textFragen(par(), { flaeche: true });
  assert.ok(fl.felder.some((x) => x.id === "drehung") && !fl.felder.some((x) => x.id === "sockel"));
  const d = textFragen(par({ datei: join(ordner, "FormwerkSammlung.ttc") }));
  assert.ok(d.felder.some((x) => x.id === "index") && !d.gruppen!.some((x) => x.id === "schrift"));
  // Tasten der Gruppen kollidieren nicht mit Achsen-Tasten des Befehls (x/y/z)
  for (const x of f.gruppen!) assert.ok(!["x", "y", "z"].includes(x.taste ?? ""), x.id);
});

// F13: feste Grenzen statt Druckerprofil – Steg 0,4 · Spalt 0,4 · Wand 0,9 (daten/startwerte.ts, grenze)
await test("Machbarkeit mit festen Grenzen: dünner Steg nicht machbar (mit Mindesthöhe), dünne Gravur → Spalt-Warnung", async () => {
  // Stamm 30 Einheiten bei 7 mm = 0,3 mm < stegMin 0,4 bzw. < spaltMin 0,4
  const duenn = await schriftAusDaten(testTtf({ ...TS, stamm: 30 }));
  const k = textKontur(duenn, "I", { hoehe: 7 }).kontur;
  const e = textMachbarkeit(k, "erhaben", FESTE_GRENZEN, { hoehe: 7 });
  assert.equal(e.machbar, false);
  assert.ok(e.info.some((z) => /ab etwa .* mm Höhe druckbar/.test(z.wert)), JSON.stringify(e.info));
  // Mindesthöhe analytisch: Stamm 0,3 · f ≥ 0,4 → f = 4/3 → 9,33 mm → 9,4 (auf 0,1 aufgerundet; Bisektion
  // ± 0,02 im Faktor = ± 0,14 mm → höchstens 9,5)
  const m = /ab etwa ([\d,]+) mm/.exec(e.info.map((z) => z.wert).join(" "))!;
  const h = Number(m[1].replace(",", "."));
  assert.ok(h >= 9.4 - 1e-9 && h <= 9.5 + 1e-9, `Mindesthöhe ${h}`);
  assert.ok(e.hinweise.some((x) => /Stege unter 0,4 mm/.test(x)));
  const g = textMachbarkeit(k, "graviert", FESTE_GRENZEN);
  assert.equal(g.machbar, true);
  assert.ok(g.hinweise.some((x) => /Gravur stellenweise schmaler als 0,4 mm/.test(x)), JSON.stringify(g));
  const ok = textMachbarkeit(textKontur(ts, "IHO", { hoehe: 7 }).kontur, "erhaben");
  assert.equal(ok.machbar, true);
  assert.match(ok.info[0].wert, /Stege ≥ 0,4 mm – druckbar/);
});

await test("Text auf Fläche: Lesrichtung x = oben × Normale, Drehung, Platzierung", () => {
  const e = (n: [number, number, number], m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], d = 0) => flaechenEbene({ mitte: [0, 0, 0], ebene: { ursprung: [0, 0, 0], normale: n, xRichtung: [1, 0, 0] } }, m as never, d).xRichtung.map((v) => Math.round(v * 1e9) / 1e9 + 0);
  assert.deepEqual(e([0, -1, 0]), [1, 0, 0], "vorne: liest sich von vorn");
  assert.deepEqual(e([0, 1, 0]), [-1, 0, 0], "hinten");
  assert.deepEqual(e([1, 0, 0]), [0, 1, 0], "rechts");
  assert.deepEqual(e([0, 0, 1]), [1, 0, 0], "oben");
  assert.deepEqual(e([0, 0, 1], undefined, 90), [0, 1, 0], "oben, 90° gedreht");
  // Körper um 90° um Z gedreht: lokale Fläche −X zeigt in der Welt nach −Y (vorne) → Welt-x = +X = lokal −Y
  assert.deepEqual(e([-1, 0, 0], [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), [0, -1, 0]);
});

await test("Variable Schrift (System, falls vorhanden): wght 900 fetter als 100, Achsen aus der Liste, CFF2", async () => {
  const sys = await sc.schriftenEinlesen();
  const v = sys.schriften.filter((s) => s.achsen.some((a) => a.tag === "wght"));
  if (!v.length) return console.log("  (übersprungen: keine variable Schrift installiert)");
  for (const s of [v.find((x) => x.umrisse === "CFF2"), v.find((x) => x.umrisse === "glyf")]) {
    if (!s) continue;
    const e = { ...s, achsen: s.achsen, quelle: "system" as const };
    const flaechen = [];
    for (const w of [100, 900]) {
      const g = await schriftOeffnen({ ...e, pfad: s.pfad }, { wght: w });
      flaechen.push(flaeche(textKontur(g, "Hamburg", { hoehe: 10 }).kontur));
    }
    assert.ok(flaechen[1] > 1.5 * flaechen[0], `${s.name} (${s.umrisse}): wght 900 ${flaechen[1]} vs 100 ${flaechen[0]}`);
  }
});

await test("Korpus: alle installierten Schriften setzen (Fehlerquote 0, Ausreißer begründet)", async () => {
  if (ohneKorpus) return console.log("  (übersprungen: --ohne-korpus)");
  const l = await sc.schriftenEinlesen();
  if (!l.schriften.length) return console.log("  (übersprungen: keine Systemschriften)");
  const fehler: string[] = [];
  const PROBE = "Formwerk 0123 ÄÖÜ";
  const dateien = new Map<string, Uint8Array>();
  const einfach: string[] = [];
  let n = 0, glyphen = 0;
  const t0 = performance.now();
  for (const s of l.schriften) {
    try {
      if (!dateien.has(s.pfad)) {
        dateien.clear(); // nur die aktuelle Datei im Speicher (sortiert nach Name: Sammlungen meist beisammen)
        dateien.set(s.pfad, new Uint8Array(await readFile(s.pfad)));
      }
      const f = await schriftAusDaten(dateien.get(s.pfad)!, s.index);
      // Probetext: was die Schrift davon hat, sonst die ersten Zeichen mit Umriss (Symbolschriften)
      let text = [...PROBE].filter((c) => c === " " || f.hasGlyphForCodePoint(c.codePointAt(0)!)).join("");
      if (!text.trim()) text = f.characterSet.filter((c) => c > 32 && f.glyphForCodePoint(c).path.commands.length > 0).slice(0, 8).map((c) => String.fromCodePoint(c)).join("");
      if (!text.trim()) throw new Error("kein Zeichen mit Umriss");
      const r = textKontur(f, text, { hoehe: 10, ebenen: farbEbenen(f) });
      if (!(r.kontur.length > 0 && flaeche(r.kontur) > 0)) throw new Error(`leere Kontur für „${text}“`);
      const g = grenzen(r.kontur)!;
      if (![...g.min, ...g.max].every(Number.isFinite)) throw new Error("Grenzen nicht endlich");
      glyphen += r.glyphen.length;
      if (r.ohneSatz) einfach.push(`${s.name}: ${r.ohneSatz}`);
      n++;
    } catch (e) {
      fehler.push(`${s.name} (${s.pfad}#${s.index}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`  ${n} Schnitte aus ${l.dateien} Dateien gesetzt (${glyphen} Glyphen, ${((performance.now() - t0) / 1000).toFixed(1)} s); ${l.doppelt} doppelte Namen zusammengefasst`);
  for (const o of l.ohneUmrisse) console.log(`  Ausreißer (nicht in der Liste): ${o.name} – ${o.grund}`);
  for (const f of l.fehler) console.log(`  Ausreißer (nicht lesbar): ${f.pfad} – ${f.grund}`);
  for (const e of einfach) console.log(`  Ausreißer (Satz ohne OpenType-Features, fontkit scheitert an GSUB/GPOS): ${e}`);
  assert.deepEqual(fehler, [], `Fehlerquote ${fehler.length}/${l.schriften.length}`);
});

console.log(`\n${anzahl} reine Text-Tests bestanden.`);

// ── 2. Kern ─────────────────────────────────────────────────────────────────────────────────────────────

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`\nKern: ${kernArt}`);
kernSetzen(kern);
const gesehen = new Set<Handle>();
effect(() => {
  for (const h of handlesVon(zustand.value.szene)) gesehen.add(h);
});
eigentumEinrichten(() => gesehen);
einstellen("befehlsVorgaben", {});
katalogAnmelden();
grundwerkzeugeAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
if (!befehl(TEXT_KATALOG.id)) befehlAnmelden(TEXT_KATALOG); // bis der Integrator den Katalog-Eintrag einträgt
textAnmelden();
textAnmelden(); // zweimal: nichts doppelt

const info = (h: Handle) => kern.anfrage("info", { handle: h });
const wb = new Werkzeugbau(kern, { lebend: () => gesehen });
async function bau(p: Partial<TextParameter>) {
  const r = textPlan(par(p));
  assert.ok(r.ok, r.ok ? "" : r.fehler);
  const sitzung = wb.sitzung();
  try {
    const b = await TEXT.bauen(kern, r.plan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} });
    assert.equal(b.teile.length, 1);
    const t = b.teile[0];
    assert.deepEqual([t.anordnung, t.druckOben, t.druckbar], [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [0, 0, 1], true]);
    return { ...b, info: [...(r.info ?? []), ...b.info], i: await info(t.handle) }; // Satz-Info aus Plan (vorab) oder Bau
  } finally {
    sitzung.abgeben();
  }
}
const istVolumen = (ist: number, soll: number, was: string) => nahe(ist, soll, 1e-6 * soll + 1e-6, was);
const huelle = (i: { min: number[]; max: number[] }, min: number[], max: number[], was: string) => {
  min.forEach((v, k) => nahe(i.min[k], v, 1e-3, `${was} min[${k}]`));
  max.forEach((v, k) => nahe(i.max[k], v, 1e-3, `${was} max[${k}]`));
};
const rr = (b: number, t: number, r: number) => b * t - (4 - Math.PI) * r * r; // Rundrechteck-Fläche
const mm3 = (x: number) => x.toFixed(2);

try {
  await test(`[${kernArt}] „I“ erhaben 2 mm: V = 1 × 7 × 2, ein gültiger Körper, mittig auf dem Boden`, async () => {
    const { i, info: zeilen } = await bau({ text: "I", hoehe: 7, tiefe: 2 });
    assert.ok(i.gueltig);
    assert.equal(i.koerper, 1);
    istVolumen(i.volumen, 14, "V(I)");
    huelle(i, [-0.5, -3.5, 0], [0.5, 3.5, 2], "I");
    assert.ok(zeilen.some((z) => z.name === "Schrift" && /Formwerk Test Regular · TTF/.test(z.wert)));
    assert.ok(zeilen.some((z) => z.name === "Größe" && /Versalhöhe 7 mm/.test(z.wert)));
  });
  await test(`[${kernArt}] „O“ mit Loch: V = 20 × 2, 10 Flächen; „IHI“: drei Körper in einem Handle`, async () => {
    const o = (await bau({ text: "O", hoehe: 7, tiefe: 2 })).i;
    istVolumen(o.volumen, 40, "V(O)");
    assert.equal(o.flaechen.length, 10);
    const ihi = (await bau({ text: "IHI", hoehe: 7, tiefe: 2 })).i;
    istVolumen(ihi.volumen, (7 + 17 + 7) * 2, "V(IHI)");
    assert.equal(ihi.koerper, 3);
  });
  await test(`[${kernArt}] Sockel: V = Rundrechteck · Sockel + Buchstaben · Tiefe (0,01 versenkt zählt nicht)`, async () => {
    const { i } = await bau({ text: "I", hoehe: 7, tiefe: 2, sockel: 3, rand: 4 });
    istVolumen(i.volumen, rr(9, 15, 2) * 3 + 14, "V Sockel");
    assert.equal(i.koerper, 1);
    huelle(i, [-4.5, -7.5, 0], [4.5, 7.5, 5], "Sockel");
  });
  await test(`[${kernArt}] graviert (Sockel automatisch = Tiefe + 2): V = Platte − Buchstaben · Tiefe`, async () => {
    const { i } = await bau({ text: "O", hoehe: 7, tiefe: 1, art: "graviert", rand: 3 });
    istVolumen(i.volumen, rr(11, 13, 2) * 3 - 20, "V graviert");
    huelle(i, [-5.5, -6.5, 0], [5.5, 6.5, 3], "Platte");
  });
  await test(`[${kernArt}] Fase 0,3: erhaben = Prismatoid, graviert = Senkung nur am Rand der Gravur (nicht an der Platte)`, async () => {
    const w = 1, h = 7, t = 2, f = 0.3;
    const e = (await bau({ text: "I", hoehe: 7, tiefe: t, fase: f })).i;
    istVolumen(e.volumen, w * h * (t - f) + (f / 6) * (w * h + (w - 2 * f) * (h - 2 * f) + 4 * (w - f) * (h - f)), "V Fase erhaben");
    const g = (await bau({ text: "I", hoehe: 7, tiefe: 1, art: "graviert", rand: 3, fase: f })).i;
    const senkung = (f / 6) * ((w + 2 * f) * (h + 2 * f) + w * h + 4 * (w + f) * (h + f)) - w * h * f;
    istVolumen(g.volumen, rr(7, 13, 2) * 3 - w * h * 1 - senkung, "V Fase graviert");
    await assert.rejects(bau({ text: "I", hoehe: 7, tiefe: 2, fase: 0.6 }), /Fase 0,6 mm passt nicht/);
  });
  await test(`[${kernArt}] fehlende Schrift: der Bau meldet sie mit Namen; Kursiv/Laufweite ändern das Volumen nicht`, async () => {
    await assert.rejects(bau({ text: "I", schrift: "Gibt Es Nicht" }), /Schrift „Gibt Es Nicht“ ist hier nicht installiert/);
    const k = (await bau({ text: "IH", hoehe: 7, tiefe: 2, kursiv: 15, laufweite: 1 })).i;
    istVolumen(k.volumen, (7 + 17) * 2, "Scherung und Laufweite flächentreu");
  });

  await test(`[${kernArt}] Louis' Schild: „FORMWERK“ 2 mm erhaben in einer echten Schrift – V = Konturfläche · 2, mit Fase und als Gravur`, async () => {
    const sys = await sc.schriftenEinlesen();
    const echt = ["DejaVu Sans Bold", "Liberation Sans Bold", "Noto Sans Bold", "Arial Bold"].map((n) => sys.schriften.find((x) => x.name === n)).find(Boolean);
    if (!echt) return console.log("  (übersprungen: keine der Standardschriften installiert)");
    const p = { text: "FORMWERK", datei: echt.pfad, index: echt.index, hoehe: 10, tiefe: 2 };
    const t0 = performance.now();
    const r = await bau(p);
    const ms = performance.now() - t0;
    const plan = textPlan(par(p));
    assert.ok(plan.ok);
    const a = flaeche((await textGeometrie(plan.plan)).kontur);
    assert.ok(r.i.gueltig);
    assert.equal(r.i.koerper, 8, "acht Buchstaben, keiner berührt den nächsten");
    istVolumen(r.i.volumen, a * 2, "V = A · 2");
    nahe(r.i.max[2], 2, 1e-6, "2 mm hoch");
    const hy = r.i.max[1] - r.i.min[1];
    assert.ok(hy >= 10 - 1e-6 && hy <= 10.5, `Versalhöhe 10 mm, „O“ mit Überhang oben und unten: ${hy}`);
    console.log(`  ${echt.name}: ${mm3(a)} mm² · 2 mm in ${ms.toFixed(0)} ms`);
    const f = await bau({ ...p, fase: 0.4 });
    assert.ok(f.i.gueltig && f.i.volumen < r.i.volumen && f.i.volumen > r.i.volumen - a * 0.4, "Fase nimmt weniger als die Fasenhöhe · Fläche");
    const g = await bau({ ...p, art: "graviert", tiefe: 1, sockel: 3, rand: 4 });
    assert.ok(g.i.gueltig);
    assert.equal(g.i.koerper, 1);
    const pl = textPlan(par({ ...p, art: "graviert", tiefe: 1, sockel: 3, rand: 4 }));
    assert.ok(pl.ok);
    const k = (await textGeometrie(pl.plan)).kontur, gr = grenzen(k)!;
    istVolumen(g.i.volumen, rr(gr.max[0] - gr.min[0] + 8, gr.max[1] - gr.min[1] + 8, 2) * 3 - a * 1, "V Gravur");
  });

  // ── Rahmen: Text auf Fläche, G1-Ablauf, Skript-Beispiele ──
  type K = Extract<SzObjekt, { art: "koerper" }>;
  const SCHRIFT_TS = "schrift=Formwerk Test Regular"; // Standard wäre die erste der Liste (Sammlung Breit, Stamm 200)
  const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 30000): Promise<T> {
    const ende = Date.now() + ms;
    for (;;) {
      const v = f();
      if (v) return v;
      if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
      await schlaf(2);
    }
  }
  async function bedienen(id: string, antwortenListe: (Antwort | string)[], quelle: "nutzer" | "fern" = "nutzer") {
    meldung.value = null;
    const lauf = starten(id, { quelle });
    const ende: { r: LaufErgebnis | null } = { r: null };
    void lauf.then((x) => (ende.r = x));
    for (const a of antwortenListe) {
      await warteAuf(() => anforderung.value || ende.r, `Anforderung in ${id}`);
      if (ende.r) assert.fail(`${id} endete vor „${String(a)}“: ${JSON.stringify(ende.r)} – ${meldung.peek()?.text ?? ""}`);
      const f = anforderung.value!;
      if (typeof a === "string") {
        const x = antwortAuslegen(a, f);
        assert.ok(x.ok, `${a}: ${!x.ok && x.grund}`);
        // Fern beantwortet direkt (ohne Gleichheitsregel – Skripte sagen „fertig“ ausdrücklich), die Oberfläche über antworten()
        if (quelle === "fern") f.beantworten(x.antwort);
        else antworten(x.antwort);
      } else antworten(a);
      await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
    }
    const r = await lauf;
    assert.equal(aktiv.value, null, `${id} läuft noch`);
    return r;
  }
  const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === "koerper");
  const neueSzene = async () => {
    einstellen("befehlsVorgaben", {}); // „zuletzt benutzt“ weg: sonst wäre „text=IHO“ unverändert = Enter (Gleichheitsregel)
    laden(alsZustand(leereSzene()));
    await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
    gesehen.clear();
    await kern.anfrage("aufraeumen", { lebend: [] });
  };
  async function quader(): Promise<K> {
    const r = await bedienen("koerper.quader", ["@0,0,0", "60 30", "6"], "fern");
    assert.equal(r.status, "fertig");
    const q = koerperListe().at(-1)!;
    istVolumen((await info(q.handle)).volumen, 10800, "Quader");
    return q;
  }
  // Fläche mit dieser Welt-Normale wählen (wie teile.suchen … auswaehlen)
  async function flaecheWaehlen(o: K, n: [number, number, number]) {
    const i = await info(o.handle);
    const f = i.flaechen.find((x) => x.ebene && punkt(einheit(richtungAnwenden(o.platzierung, x.ebene.normale)), n) > 0.999)!;
    uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [], teile: [{ objekt: o.id, art: "flaeche", tag: f.tag }] } }, true);
    return f;
  }
  const welt = async (o: K) => {
    const i = await info(o.handle);
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => anwenden(o.platzierung, [b & 1 ? i.max[0] : i.min[0], b & 2 ? i.max[1] : i.min[1], b & 4 ? i.max[2] : i.min[2]]));
    return { min: [0, 1, 2].map((k) => Math.min(...ecken.map((e) => e[k]))), max: [0, 1, 2].map((k) => Math.max(...ecken.map((e) => e[k]))), v: i.volumen };
  };

  await test(`[${kernArt}] Text auf Fläche: „IHO“ 1 mm in die Oberseite graviert (V = 10800 − 44), ein Schritt, flach, Undo`, async () => {
    await neueSzene();
    const q = await quader();
    await flaecheWaehlen(q, [0, 0, 1]);
    const vorher = zustand.value;
    const r = await bedienen(TEXT_KATALOG.id, ["text=IHO", SCHRIFT_TS, "art=graviert", "7 1", "fertig"]);
    assert.deepEqual(r.schritte, ["Text graviert"]);
    const o = zustand.value.szene.objekte.get(q.id) as K;
    assert.equal(koerperListe().length, 1, "kein neues Objekt");
    const w = await welt(o);
    istVolumen(w.v, 10800 - 44, "V graviert");
    huelle(w, [0, 0, 0], [60, 30, 6], "Quader bleibt");
    assert.equal(o.erzeuger, undefined, "flach");
    rueckgaengig();
    assert.equal(zustand.value.szene, vorher.szene);
  });
  await test(`[${kernArt}] Text auf Fläche: erhaben 2 mm auf die Vorderseite (V = 10800 + 2 · 44 · (5/7)², ragt 2 mm nach −Y), skaliert platziert`, async () => {
    await neueSzene();
    const q = await quader();
    await flaecheWaehlen(q, [0, -1, 0]);
    await bedienen(TEXT_KATALOG.id, ["text=IHO", SCHRIFT_TS, "5 2", "fertig"]); // 5 mm: passt auf die 6 mm hohe Fläche
    const w = await welt(zustand.value.szene.objekte.get(q.id) as K);
    istVolumen(w.v, 10800 + 2 * 44 * (5 / 7) ** 2, "V erhaben");
    nahe(w.min[1], -2, 1e-3, "2 mm vor der Vorderseite");
    // Lesrichtung: „I“ links (kleines x), „O“ rechts – der Schwerpunkt der Schrift liegt mittig, die Fläche I < O
    // Skaliert (Faktor 2) platzierter Körper: Text bleibt 7 mm hoch und 1 mm tief in Weltmaß
    await neueSzene();
    const q2 = await quader();
    const m = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] as Matrix4;
    uebernehmen("Skalieren", { szene: mitObjekt(zustand.value.szene, { ...q2, platzierung: m }), auswahl: { objekte: [], teile: [] } });
    const q3 = zustand.value.szene.objekte.get(q2.id) as K;
    await flaecheWaehlen(q3, [0, 0, 1]);
    await bedienen(TEXT_KATALOG.id, ["text=IHO", SCHRIFT_TS, "art=graviert", "7 1", "fertig"]);
    const w3 = await welt(zustand.value.szene.objekte.get(q2.id) as K);
    istVolumen(w3.v, 10800 - 44 / 8, "lokales Volumen (Welt: × 8)");
  });
  await test(`[${kernArt}] Text auf Fläche: zu großer Text → Hinweis „ragt über den Körper hinaus“ genau einmal (auch beim zweiten Mal)`, async () => {
    for (let i = 0; i < 2; i++) {
      await neueSzene();
      const q = await quader();
      await flaecheWaehlen(q, [0, -1, 0]); // Vorderseite ist nur 6 mm hoch, der Text 7 mm
      await bedienen(TEXT_KATALOG.id, ["text=IHO", SCHRIFT_TS, "7 1", "fertig"]);
      const m = meldung.peek()?.text ?? "";
      assert.equal(m.split("ragt über den Körper hinaus").length - 1, 1, `Lauf ${i + 1}: ${m}`);
    }
  });
  await test(`[${kernArt}] G1: Text anlegen, Parameter ändern (ein Schritt, Id bleibt), Esc ohne Reste`, async () => {
    await neueSzene();
    const r = await bedienen(TEXT_KATALOG.id, ["text=IH", SCHRIFT_TS, "7 2", "fertig"]);
    assert.equal(r.status, "fertig");
    const [t] = koerperListe();
    assert.equal(t.erzeuger?.art, "text");
    assert.match(t.name, /^Text „IH“/);
    istVolumen((await welt(t)).v, 48, "V(IH)");
    // Bearbeiten (Einstieg a: Text gewählt) – Tiefe 3
    uebernehmen("Auswahl", { szene: zustand.value.szene, auswahl: { objekte: [t.id], teile: [] } }, true);
    await bedienen(TEXT_KATALOG.id, ["7 3", "fertig"]);
    const t2 = zustand.value.szene.objekte.get(t.id) as K;
    assert.equal(koerperListe().length, 1);
    istVolumen((await welt(t2)).v, 72, "V(IH) Tiefe 3");
    // Esc mitten im Lauf: Szene bleibt, keine Handles bleiben zurück
    const z = zustand.value.szene;
    uebernehmen("Auswahl", { szene: z, auswahl: { objekte: [], teile: [] } }, true);
    await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
    await kern.anfrage("aufraeumen", { lebend: [...gesehen] });
    const handles = (await kern.anfrage("status", {})).handles;
    const lauf = starten(TEXT_KATALOG.id);
    const f = await warteAuf(() => anforderung.value, "Frage");
    antworten({ art: "feld", feld: "text", wert: "HOH" });
    await warteAuf(() => anforderung.value !== f && anforderung.value, "nächste Frage");
    await schlaf(200);
    abbrechen();
    assert.equal((await lauf).status, "abgebrochen");
    assert.equal(zustand.value.szene, z);
    await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
    await schlaf(50);
    await kern.anfrage("aufraeumen", { lebend: [...gesehen] });
    assert.equal((await kern.anfrage("status", {})).handles, handles, "nach Esc wie vorher");
  });
  await test(`[${kernArt}] Skript-Beispiele als Test (Antworten wie per Fern ausgelegt)`, async () => {
    assert.ok(TEXT_SKRIPT.beispiele.length >= 2);
    for (const b of TEXT_SKRIPT.beispiele) {
      await neueSzene();
      einstellen("befehlsVorgaben", {});
      let ziel: K | null = null;
      for (const a of b.aufbau ?? []) {
        const r = await bedienen(a.id, a.antworten.map(String), "fern");
        assert.equal(r.status, "fertig");
        ziel = koerperListe().at(-1)!;
      }
      if (b.teile && ziel) await flaecheWaehlen(ziel, [0, 0, 1]);
      const vorher = koerperListe().length;
      const r = await bedienen(TEXT_KATALOG.id, b.antworten.map(String), "fern");
      assert.equal(r.status, "fertig", `${b.ergebnis}: ${meldung.value?.text ?? ""}`);
      if (b.erwartet?.neu !== undefined) assert.equal(koerperListe().length - vorher, b.erwartet.neu, b.ergebnis);
      if (b.erwartet?.geaendert !== undefined) assert.ok(ziel && zustand.value.szene.objekte.get(ziel.id) !== ziel, b.ergebnis);
    }
  });
} finally {
  await wb.leeren();
  await kern.anfrage("aufraeumen", { lebend: [] });
  await rm(ordner, { recursive: true, force: true });
}
console.log(`\n${anzahl} Text-Tests bestanden (${kernArt}).`);
