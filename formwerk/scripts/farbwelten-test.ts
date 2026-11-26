// Farbwelten: Lavendel = die 35 Variablen aus dem Design, jede Welt löst alle 3D-Tokens auf, eigener Akzent
// leitet die Knopf-Tokens ab, Thema v1 → v2. Liegt die Design-Datei vor, wird Lavendel zusätzlich gegen sie geprüft.
//   node scripts/farbwelten-test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ALT_FARBWELTEN, type EigeneWelt, FARBWELTEN, themaAufloesen, themaFachLesen, themaLesen, einstellungenLesen } from "../src/daten/schema.ts";
import { AA, eigeneFarbwelt, FARBWELT, FARBWELT_LISTE, farbweltVariablen, knopfTokens, kontrast, mischen, LAVENDEL_DESIGN, schriftVariablen, SPEED_LINES, weltVon, WELT_VARIABLEN } from "../src/stil/farbwelten.ts";
import { type AnsichtFarben, farbenAusCss, FARB_TOKENS, STANDARD_FARBEN } from "../src/app/ansicht/farben.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

const TOKENS_CSS = readFileSync(new URL("../src/stil/tokens.css", import.meta.url), "utf8");
// Wie der Browser: tokens.css am :root, darüber die Variablen der Welt; var(--x) wird aufgelöst
function stilVon(v: Record<string, string>) {
  const basis: Record<string, string> = {};
  for (const m of TOKENS_CSS.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) basis[m[1]] = m[2].replace(/\/\*.*?\*\//g, "").trim();
  const alle = { ...basis, ...v };
  const lesen = (name: string, tiefe = 0): string => {
    const w = alle[name];
    if (w === undefined || tiefe > 8) return "";
    const r = /^var\((--[a-z0-9-]+)\)$/.exec(w);
    return r ? lesen(r[1], tiefe + 1) : w;
  };
  return { getPropertyValue: (name: string) => lesen(name) };
}
const farben = (id: (typeof FARBWELTEN)[number], t: { akzent?: string; hintergrund?: string } = {}): AnsichtFarben =>
  farbenAusCss(stilVon(farbweltVariablen({ farbwelt: id, ...(t.akzent && { akzent: t.akzent }), ...(t.hintergrund && { farben: { hintergrund: t.hintergrund } }), speedLines: true })));

test("Lavendel: 35 Variablen wörtlich aus dem Design, dazu die abgeleiteten", () => {
  assert.equal(Object.keys(LAVENDEL_DESIGN).length, 35);
  const t = FARBWELT.lavendel.tokens;
  for (const [k, v] of Object.entries(LAVENDEL_DESIGN)) if (k !== "--dim" && k !== "--danger") assert.equal(t[k], v, k);
  assert.equal(t["--dim"], "#858585", "Lesbarkeit über dem ursprünglichen Design");
  assert.equal(t["--danger"], "#f53b3b", "1.0 Kontrast: Fehlertext lesbar (Design #f20000)");
  assert.equal(t["--border-focus"], "#4a4a4a");
  assert.equal(t["--knopf-primaer-grund"], "#d7d7ff");
  assert.equal(FARBWELT.lavendel.hintergruende[0], "#000000");
  assert.deepEqual(FARBWELT.lavendel.hintergruende, ["#000000", "#1a1a1a", "#2e2e2e", "#14123f"]);
  assert.equal(FARBWELT.midnight.name, "Violett");
  assert.deepEqual(FARBWELT.midnight.tokens, { "--dim": "#858585", "--knopf-primaer-grund": "#994de1" }, "Midnight: lesbares --dim und Knopf über tokens.css");
});

// Die Design-Datei (HTML-Export des Entwurfs) liegt nicht im Repo; mit FORMWERK_DESIGN_DATEI=<pfad> wird verglichen.
test("Lavendel gegen die Design-Datei (wenn angegeben): style der Section mit passendem data-screen-label", () => {
  const pfad = process.env.FORMWERK_DESIGN_DATEI;
  if (!pfad || !existsSync(pfad)) return console.log("  (FORMWERK_DESIGN_DATEI nicht gesetzt – übersprungen)");
  const html = readFileSync(pfad, "utf8");
  const m = /<section data-screen-label="Runde 2" style="([^"]*)"/.exec(html);
  assert.ok(m, "Section gefunden");
  const var2 = Object.fromEntries([...m[1].matchAll(/(--[a-z0-9-]+):([^;]+);/g)].map((x) => [x[1], x[2].trim()]));
  assert.deepEqual(var2, { ...LAVENDEL_DESIGN }, "Design-Variablen = LAVENDEL_DESIGN");
});

test("Jede Welt löst alle 3D-Tokens auf; Lavendel färbt Körper und Kante lavendel", () => {
  for (const id of FARBWELTEN) {
    const f = farben(id);
    for (const k of Object.keys(FARB_TOKENS) as (keyof AnsichtFarben)[]) assert.ok(Number.isFinite(f[k]), `${id}.${k}`);
  }
  const r2 = farben("lavendel");
  assert.equal(r2.koerper, 0xd7d7ff);
  assert.equal(r2.kante, 0x353564);
  assert.equal(r2.auswahl, 0x8f84ff);
  assert.equal(r2.rasterFein, 0x4a4a4a);
  assert.equal(r2.licht, 0x5a4cff);
  assert.equal(r2.lichtStaerke, 0.9);
  assert.equal(r2.schnitt, 0x5a4cff);
  assert.equal(r2.region, 0x5a4cff, "Region folgt --accent");
  const r1 = farben("midnight");
  void r1;
  assert.deepEqual(r1, { ...STANDARD_FARBEN, auswahl: 0xa855f7, hover: 0xc084fc, fang: 0xc084fc }, "Midnight = die bisherigen Farben");
  assert.equal(r1.koerper, 0xb8bfcc);
});

test("Eigener Akzent: Akzent-Tokens und Knopf abgeleitet, 3D-Auswahl folgt ihm; Midnight behält den flachen Knopf", () => {
  const v = farbweltVariablen({ farbwelt: "lavendel", akzent: "#ff0000", speedLines: true });
  assert.equal(v["--accent"], "#ff0000");
  assert.equal(v["--knopf-primaer-grund"], mischen("#ff0000", "#ffffff", 0.8));
  assert.equal(v["--knopf-primaer-rand"], mischen("#ff0000", "#ffffff", 0.9));
  assert.equal(v["--knopf-primaer-text"], mischen("#ff0000", "#000000", 0.85));
  assert.equal(v["--knopf-primaer-schatten"], knopfTokens("#ff0000")["--knopf-primaer-schatten"]);
  assert.ok(!("--ansicht-auswahl" in v) && !("--ansicht-hover" in v), "Rückfall auf --accent");
  assert.equal(v["--ansicht-licht"], "#ff0000");
  const f = farben("lavendel", { akzent: "#ff0000" });
  assert.equal(f.auswahl, 0xff0000);
  assert.equal(f.koerper, 0xd7d7ff, "Körper bleibt");
  const m = farbweltVariablen({ farbwelt: "midnight", akzent: "#ff0000", speedLines: false });
  assert.ok(!("--knopf-primaer-grund" in m), "Midnight: Knopf folgt über var(--accent)");
  assert.equal(farbweltVariablen({ farbwelt: "hell", speedLines: true })["color-scheme"], "light");
});

test("3D-Fläche: Standard je Welt, eigene Farbe gewinnt; WELT_VARIABLEN deckt alles ab", () => {
  assert.equal(farbweltVariablen({ farbwelt: "lavendel", speedLines: true })["--ansicht-hintergrund"], "#000000");
  assert.equal(farbweltVariablen({ farbwelt: "midnight", speedLines: true })["--ansicht-hintergrund"], "#080a0d");
  assert.equal(farbweltVariablen({ farbwelt: "lavendel", farben: { hintergrund: "#14123f" }, speedLines: true })["--ansicht-hintergrund"], "#14123f");
  for (const w of FARBWELT_LISTE) for (const k of Object.keys(farbweltVariablen({ farbwelt: w.id, akzent: "#123456", speedLines: true }))) assert.ok(WELT_VARIABLEN.includes(k), `${w.id}: ${k}`);
  assert.ok(FARBWELT_LISTE.every((w) => w.hintergruende.length >= 3 && w.hintergruende.every((h) => /^#[0-9a-f]{6}$/.test(h))));
});

test("Speed-Lines: nur Lavendel, sieben Striche wie im Design", () => {
  assert.deepEqual(FARBWELT_LISTE.filter((w) => w.speedLines).map((w) => w.id), ["lavendel"]);
  assert.equal(SPEED_LINES.length, 7);
  assert.deepEqual(SPEED_LINES[0], { seite: "links", von: "oben", prozent: 13, laenge: 130, dicke: 3, farbe: "#ffffff", deckkraft: 0.85 });
  assert.equal(SPEED_LINES.filter((s) => s.dicke === 3).length, 4);
});

test("Thema v1 → v2: midnight → Lavendel, übrige bleiben, Kaputtes/Fremdes → Standard, Midnight-Werte bleiben erhalten", () => {
  const e = (thema: unknown) => einstellungenLesen({ oberflaeche: { thema } });
  assert.deepEqual(themaLesen(e(undefined)), { farbwelt: "lavendel", speedLines: true }, "ohne Fach");
  assert.deepEqual(themaLesen(e({ v: 1, daten: { vorlage: "midnight" } })), { farbwelt: "lavendel", speedLines: true }, "v1 midnight war nur der Standard");
  assert.deepEqual(themaLesen(e({ v: 1, daten: { vorlage: "hell", akzent: "#112233", farben: { hintergrund: "#445566" } } })), { farbwelt: "hell", akzent: "#112233", farben: { hintergrund: "#445566" }, speedLines: true });
  const fach = themaFachLesen(e({ v: 1, daten: { vorlage: "midnight", akzent: "#112233" } }));
  assert.equal(fach.farbwelt, "lavendel");
  assert.deepEqual(fach.je, { midnight: { akzent: "#112233" } }, "Akzent/Fläche nach je.midnight");
  assert.deepEqual(themaLesen(e({ v: 7, daten: { farbwelt: "hell" } })), { farbwelt: "lavendel", speedLines: true }, "fremde Version");
  assert.deepEqual(themaLesen(e({ v: 2, daten: { farbwelt: "lila", je: 5, speedLines: "x" } })), { farbwelt: "lavendel", speedLines: true }, "kaputtes v2");
  assert.deepEqual(themaLesen(e({ v: 2, daten: { farbwelt: "rot", je: { rot: { akzent: "rot", hintergrund: "#010203" } }, speedLines: false } })), { farbwelt: "rot", farben: { hintergrund: "#010203" }, speedLines: false });
});

test("Lesbarkeit: Beschriftungen ≥ 4,5:1 auf Panel in jeder Welt; gedämpfte Werkzeuge dämpfen nur das Symbol", () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const kontrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const w of FARBWELT_LISTE) {
    const v = stilVon(farbweltVariablen({ farbwelt: w.id, speedLines: true })).getPropertyValue;
    for (const k of ["--text-soft", "--text-quiet", "--dim"]) assert.ok(kontrast(v(k), v("--panel")) >= 4.5, `${w.id} ${k} ${kontrast(v(k), v("--panel")).toFixed(2)}`);
  }
  const css = readFileSync(new URL("../src/stil/anordnungen.css", import.meta.url), "utf8");
  assert.ok(!/\.(w-bk|wz-zeile)\.gedaempft\s*\{\s*opacity/.test(css), "gedämpft: kein opacity am ganzen Knopf");
  assert.ok(/\.w-bk\.gedaempft \.w-bk-symbol\s*\{\s*opacity/.test(css) && /\.wz-zeile\.gedaempft \.wz-symbol\s*\{\s*opacity/.test(css));
});

// ── 1.0: Kontrast-Prüfung (WCAG AA) über alle Welten, eigene Welten, System-Folge, Schriftgröße ─────────────────
// Beschriftungen auf den Flächen, auf denen sie stehen; Knopfschrift auf Knopfgrund; Chips (an) – je ≥ 4,5:1
const TEXT = ["--text", "--text-soft", "--text-quiet", "--muted", "--dim", "--meta", "--tool-label", "--menu-label", "--accent-hi", "--danger"];
const FLAECHEN = ["--panel", "--app", "--bar", "--card", "--card-alt"];
const PAARE: [string, string][] = [["--text", "--raised"], ["--text-soft", "--raised"], ["--text", "--raised-2"], ["--knopf-primaer-text", "--knopf-primaer-grund"], ["--text", "--accent-bg"], ["--text", "--accent-sel"], ["--accent-hi", "--accent-bg"]];
function schwache(v: Record<string, string>): string[] {
  const s = stilVon(v).getPropertyValue;
  const aus: string[] = [];
  for (const t of TEXT) for (const f of FLAECHEN) if (kontrast(s(t), s(f)) < AA) aus.push(`${t} auf ${f}: ${kontrast(s(t), s(f)).toFixed(2)}`);
  for (const [t, f] of PAARE) if (kontrast(s(t), s(f)) < AA) aus.push(`${t} auf ${f}: ${kontrast(s(t), s(f)).toFixed(2)}`);
  return aus;
}
test("Kontrast WCAG AA: jede der fünf Welten – Beschriftungen, Knopfschrift und Chips ≥ 4,5:1 auf ihren Flächen", () => {
  for (const w of FARBWELT_LISTE) assert.deepEqual(schwache(farbweltVariablen({ farbwelt: w.id, speedLines: true })), [], w.id);
});
test("Kontrast mit eigener Akzentfarbe: der flache Knopf wählt weiße oder dunkle Schrift, die erhabenen leiten ab", () => {
  for (const w of FARBWELT_LISTE)
    for (const a of ["#ffff00", "#00ffff", "#1e3a8a", "#ff00ff", "#808080"]) {
      const s = stilVon(farbweltVariablen({ farbwelt: w.id, akzent: a, speedLines: true })).getPropertyValue;
      assert.ok(kontrast(s("--knopf-primaer-text"), s("--knopf-primaer-grund")) >= AA, `${w.id} ${a}: Knopf ${kontrast(s("--knopf-primaer-text"), s("--knopf-primaer-grund")).toFixed(2)}`);
    }
});
const EIGENE: EigeneWelt[] = [
  { id: "w1", name: "Nacht", grundton: "#101418", akzent: "#3b82f6" },
  { id: "w2", name: "Papier", grundton: "#f4f1ea", akzent: "#b45309" },
  { id: "w3", name: "Wald", grundton: "#0f2a1d", akzent: "#22c55e" },
  { id: "w4", name: "Grau", grundton: "#6b7280", akzent: "#facc15" },
  { id: "w5", name: "Weiß", grundton: "#ffffff", akzent: "#ffff00" },
  { id: "w6", name: "Schwarz", grundton: "#000000", akzent: "#0000ff" },
  { id: "w7", name: "Mitte", grundton: "#7f7f7f", akzent: "#7f7f7f" },
];
test("Eigene Farbwelt: aus Grundton + Akzent alle Tokens (auch 3D), hell/dunkel nach dem Grundton, Kontrast AA auch bei schwierigen Farben", () => {
  for (const e of EIGENE) {
    const w = eigeneFarbwelt(e);
    const v = farbweltVariablen({ farbwelt: "lavendel", eigen: e, speedLines: true });
    assert.deepEqual(schwache(v), [], `${e.name} ${e.grundton}/${e.akzent}`);
    if (!["w4", "w7"].includes(e.id)) assert.equal(v["--app"], e.grundton, "klarer Grundton bleibt wie gewählt");
    assert.equal(v["--accent"], e.akzent);
    assert.equal(v["--ansicht-hintergrund"], w.hintergruende[0]);
    const f = farbenAusCss(stilVon(v));
    for (const k of Object.keys(FARB_TOKENS) as (keyof AnsichtFarben)[]) assert.ok(Number.isFinite(f[k]), `${e.name}.${k}`);
    for (const k of Object.keys(v)) assert.ok(WELT_VARIABLEN.includes(k), `${e.name}: ${k} fehlt in WELT_VARIABLEN`);
    assert.equal(w.speedLines, false);
    assert.equal(w.wortmarke, "raute");
  }
  assert.equal(eigeneFarbwelt(EIGENE[1]!).hell, true);
  assert.equal(farbweltVariablen({ farbwelt: "lavendel", eigen: EIGENE[1]!, speedLines: true })["color-scheme"], "light");
  assert.equal(eigeneFarbwelt(EIGENE[0]!).hell, false);
  assert.equal(farbweltVariablen({ farbwelt: "lavendel", eigen: { ...EIGENE[0]!, hintergrund: "#123456" }, speedLines: true })["--ansicht-hintergrund"], "#123456");
  assert.equal(weltVon({ farbwelt: "rot" }).id, "rot");
  assert.equal(weltVon({ farbwelt: "rot", eigen: EIGENE[2]! }).name, "Wald");
});
test("Thema 1.0 (additiv in v2): eigene Welten, gewählte eigene, System-Folge – Kaputtes fällt weg, ältere Felder bleiben", () => {
  const e = (daten: unknown) => einstellungenLesen({ oberflaeche: { thema: { v: 2, daten } } });
  const f = themaFachLesen(e({ farbwelt: "rot", je: {}, speedLines: true, eigen: "w1", eigene: [EIGENE[0], { id: "W!", grundton: "#000000", akzent: "#ffffff" }, { id: "w9", grundton: "rot", akzent: "#ffffff" }, { ...EIGENE[0], name: "doppelt" }, { id: "w3", grundton: "#0f2a1d", akzent: "#22c55e", name: "" }] }));
  assert.deepEqual(f.eigene, [EIGENE[0], { id: "w3", name: "Eigene Welt", grundton: "#0f2a1d", akzent: "#22c55e" }]);
  assert.equal(f.eigen, "w1");
  assert.deepEqual(themaAufloesen(f), { farbwelt: "rot", speedLines: true, eigen: EIGENE[0] });
  assert.equal(themaFachLesen(e({ farbwelt: "rot", eigen: "weg", eigene: [] })).eigen, undefined, "unbekannte eigene → die Farbwelt");
  const sys = themaFachLesen(e({ farbwelt: "orange", eigene: [EIGENE[1]], system: { hell: "eigen:w2", dunkel: "midnight" } }));
  assert.deepEqual(sys.system, { hell: "eigen:w2", dunkel: "midnight" });
  assert.equal(themaAufloesen(sys, false).eigen?.name, "Papier", "System hell → eigene helle Welt");
  assert.equal(themaAufloesen(sys, true).farbwelt, "midnight", "System dunkel");
  assert.deepEqual(themaFachLesen(e({ farbwelt: "orange", system: { hell: "eigen:gibtsnicht", dunkel: 7 } })).system, { hell: "hell", dunkel: "orange" }, "kaputte Wahl → Hell bzw. die Farbwelt");
  assert.deepEqual(themaLesen(e({ farbwelt: "hell" })), { farbwelt: "hell", speedLines: true }, "ohne die neuen Felder wie bisher");
});
test("Frühere Farbwelt-Ids (bis 1.2): zaribo → orange, voron → rot – Wahl, je-Werte, System-Folge und Thema v1", () => {
  const e = (thema: unknown) => einstellungenLesen({ oberflaeche: { thema } });
  assert.deepEqual(ALT_FARBWELTEN, { zaribo: "orange", voron: "rot" });
  assert.ok(Object.keys(ALT_FARBWELTEN).every((alt) => !(FARBWELTEN as readonly string[]).includes(alt)), "alte Ids sind keine Farbwelten mehr");
  assert.deepEqual(themaLesen(e({ v: 2, daten: { farbwelt: "voron", je: { voron: { akzent: "#e3262f", hintergrund: "#010203" } }, speedLines: false } })), { farbwelt: "rot", akzent: "#e3262f", farben: { hintergrund: "#010203" }, speedLines: false });
  const f = themaFachLesen(e({ v: 2, daten: { farbwelt: "zaribo", je: { zaribo: { akzent: "#ff7a00" }, orange: { hintergrund: "#111111" } }, speedLines: true, system: { hell: "hell", dunkel: "voron" } } }));
  assert.equal(f.farbwelt, "orange");
  assert.deepEqual(f.je, { orange: { hintergrund: "#111111" } }, "sind beide gespeichert, gilt die neue Id");
  assert.deepEqual(f.system, { hell: "hell", dunkel: "rot" });
  assert.deepEqual(themaLesen(e({ v: 1, daten: { vorlage: "zaribo", akzent: "#ff7a00" } })), { farbwelt: "orange", akzent: "#ff7a00", speedLines: true }, "Thema v1");
});
test("UI-Skalierung und Schriftgröße: Standard 100 %, Grenzen 90–150 % bzw. 85–130 %, Schrift-Tokens × Faktor", () => {
  assert.equal(einstellungenLesen({}).uiSkalierung, 1);
  assert.equal(einstellungenLesen({}).schriftGroesse, 1);
  assert.equal(einstellungenLesen({ uiSkalierung: 1.25, schriftGroesse: 1.15 }).uiSkalierung, 1.25);
  assert.equal(einstellungenLesen({ uiSkalierung: 3 }).uiSkalierung, 1, "zu groß → Standard");
  assert.equal(einstellungenLesen({ schriftGroesse: 0.5 }).schriftGroesse, 1);
  assert.deepEqual(Object.values(schriftVariablen(1)), [null, null, null, null, null, null]);
  assert.equal(schriftVariablen(1.15)["--text-8"], "12.27px");
  const css = readFileSync(new URL("../src/stil/tokens.css", import.meta.url), "utf8");
  assert.match(css, /--text-8:10\.67px/, "SCHRIFT_TOKENS = tokens.css");
});

test("Stil (1.0 Feinschliff): Abstände, Radien und Schriftgrößen aus Tokens (scripts/stil-tokens.ts), Fokus-Ring für jede bedienbare Stelle", async () => {
  const { DATEIEN, umwandeln, wertUmwandeln } = await import("./stil-tokens.ts");
  for (const d of DATEIEN) assert.equal(umwandeln(readFileSync(d, "utf8")).n, 0, `${d.pathname.split("/").pop()}: noch Zahlen mit Token – node scripts/stil-tokens.ts`);
  assert.equal(wertUmwandeln("padding", "6px 8px"), "var(--space-3) var(--space-4)");
  assert.equal(wertUmwandeln("padding", "5px 8px"), null, "5 px hat keinen Token: bleibt");
  assert.equal(wertUmwandeln("border-radius", "999px"), "var(--r-full)");
  assert.equal(wertUmwandeln("margin", "-20px 0 0 -7px"), null);
  const css = readFileSync(new URL("../src/stil/app2.css", import.meta.url), "utf8");
  assert.match(css, /^:where\(button, a\[href\], select, .*\):focus-visible \{ outline: 2px solid var\(--accent-hi\); outline-offset: 1px; \}$/m);
});

console.log(`\n${n} Tests grün`);
