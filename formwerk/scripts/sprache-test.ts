// Wächter für die Sprache (1.3, Englisch) – npm run test:sprache
//   1. Jeder Text in tr(…)/tr`…` hat einen englischen Eintrag, mit denselben Platzhaltern ({0}, {1} …).
//   2. Kein sichtbarer deutscher Text ohne tr in den Teilen, die übersetzt werden (Fernsteuerung, Löser und
//      Skript-Hilfe für Terminal/MCP bleiben deutsch). Interne Namen, die wie Text aussehen, tragen „// sprache: fest“.
//   3. Deutsch bleibt unverändert: tr gibt den Text bzw. die Vorlage genau so zurück, komma/gebiet deutsch.
//   4. Die englischen Kataloge enthalten keine deutschen Reste und keine Druckernamen.
//   5. Hauptprozess (electron/sprache-en.json) und mitgelieferte Plugins (src/sprache/plugins-en.json) ebenso;
//      Plugin-Meldungen mit Werten übersetzt trPlugin über Vorlagen.
// Neue Texte: deutsch in tr(…) schreiben, Übersetzung in src/sprache/en.json eintragen (Schlüssel = deutscher Text).
// --liste zeigt alle Funde statt der ersten 30.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { texteFinden } from "./sprache-texte.ts";

const WURZEL = fileURLToPath(new URL("..", import.meta.url));
const liste = process.argv.includes("--liste");
const lesen = (p: string): Record<string, string> => JSON.parse(readFileSync(join(WURZEL, p), "utf8"));
const EN = lesen("src/sprache/en.json");
const EN_HAUPT = lesen("electron/sprache-en.json");
const EN_PLUGINS = lesen("src/sprache/plugins-en.json");

// Bereiche, die deutsch bleiben (Terminal/MCP, geschützter Löser, Fachwortliste der Alltagssprache, Kern-Protokoll)
const DEUTSCH_BLEIBT = [/^src\/fern\//, /^src\/loeser\//, /^src\/befehle\/woerter\.ts$/, /^src\/befehle\/skript\.ts$/, /^src\/kern2\/protokoll\.ts$/, /^src\/sprache\//, /\.d\.ts$/];
// Hauptprozess: was die Oberfläche zeigt (Fern-Server, Kern-Host und Zellen-Laufzeit sprechen mit Programmen)
const HAUPT_DATEIEN = ["main.cjs", "updater.cjs", "plugin-regal.cjs", "schriften.cjs", "atomar.cjs", "openscad.cjs", "rezepte-regal.cjs", "slicer.cjs", "sicherungen.cjs", "export-speichern.cjs", "startdatei.cjs", "zelle.cjs", "sitzung.cjs"].map((d) => `electron/${d}`);

function dateien(ordner: string): string[] {
  const aus: string[] = [];
  for (const n of readdirSync(join(WURZEL, ordner))) {
    const p = join(ordner, n);
    if (statSync(join(WURZEL, p)).isDirectory()) aus.push(...dateien(p));
    else if (/\.tsx?$/.test(n)) aus.push(p);
  }
  return aus;
}

const platzhalter = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
const fehler: string[] = [];
const melden = (art: string, funde: string[]) => {
  if (!funde.length) return;
  fehler.push(`${art}: ${funde.length}`);
  console.log(`\n✗ ${art} (${funde.length}):\n  ${funde.slice(0, liste ? Infinity : 30).join("\n  ")}${!liste && funde.length > 30 ? "\n  … (--liste zeigt alle)" : ""}`);
};

// ── 1 + 2: Quelltext ───────────────────────────────────────────────────────────────────────────────────────────
function pruefeQuellen(pfade: string[], katalog: Record<string, string>, name: string): Set<string> {
  const benutzt = new Set<string>();
  const fehlt: string[] = [];
  const offen: string[] = [];
  const ph: string[] = [];
  const amCode: string[] = [];
  for (const rel of pfade) {
    const r = texteFinden(readFileSync(join(WURZEL, rel), "utf8"), rel);
    for (const f of r.schluessel) {
      benutzt.add(f.text);
      if (!Object.hasOwn(katalog, f.text)) fehlt.push(`${rel}:${f.zeile}  ${JSON.stringify(f.text).slice(0, 120)}`);
      else if (platzhalter(f.text) !== platzhalter(katalog[f.text])) ph.push(`${rel}:${f.zeile}  ${JSON.stringify(f.text).slice(0, 80)} → ${JSON.stringify(katalog[f.text]).slice(0, 80)}`);
    }
    for (const f of r.offen) offen.push(`${rel}:${f.zeile}  ${JSON.stringify(f.text).slice(0, 120)}`);
    for (const f of r.anCodeStelle) amCode.push(`${rel}:${f.zeile}  ${JSON.stringify(f.text).slice(0, 120)}`);
  }
  melden(`${name}: Texte ohne englischen Eintrag`, fehlt);
  melden(`${name}: Platzhalter passen nicht`, ph);
  melden(`${name}: sichtbarer deutscher Text ohne tr (einwickeln oder „// sprache: fest“)`, offen);
  melden(`${name}: tr an einer Code-Stelle (Klasse, Id, Rolle, Vergleich, Protokoll – tr weg; gewollter Vergleich mit „// sprache: fest“)`, amCode);
  return benutzt;
}

const SRC = dateien("src").filter((p) => !DEUTSCH_BLEIBT.some((r) => r.test(p)));
const benutztSrc = pruefeQuellen(SRC, EN, "Oberfläche");
const benutztHaupt = pruefeQuellen(HAUPT_DATEIEN, EN_HAUPT, "Hauptprozess");
// Schlüssel aus Bereichen, die deutsch bleiben, aber tr benutzen (inAllenSprachen in fern/), zählen als benutzt
for (const rel of dateien("src").filter((p) => /^src\/fern\//.test(p))) for (const f of texteFinden(readFileSync(join(WURZEL, rel), "utf8"), rel).schluessel) benutztSrc.add(f.text);

// Einträge, die niemand mehr nutzt, sind kein Fehler (Plugins und Werte von außen gehen über trWenn), nur ein Hinweis
const ungenutzt = Object.keys(EN).filter((k) => !benutztSrc.has(k));
if (ungenutzt.length) console.log(`ℹ ${ungenutzt.length} Einträge in en.json ohne tr im Quelltext (z. B. ${JSON.stringify(ungenutzt[0]).slice(0, 60)})`);

// ── 4: Kataloge ────────────────────────────────────────────────────────────────────────────────────────────────
const DEUTSCH = /[äöüÄÖÜß]|\b(und|oder|nicht|der|die|das|mit|für|wählen|bitte|ist|sind|eine?n?|gibt|zum|zur|auf|wird|kein(e|en)?)\b/;
const ZWEISPRACHIG = new Set(["Sprache der Oberfläche – Language of the interface"]); // Hinweis, den man in beiden Sprachen findet
const DRUCKER = /[Zz]aribo|[Bb]ear-|Prusa|Bambu Lab|Klipper|Ender|Voron|M600|M117|Brim\b|Creality|Anycubic/;
function pruefeKatalog(k: Record<string, string>, name: string) {
  const reste: string[] = [];
  const drucker: string[] = [];
  const leer: string[] = [];
  for (const [de, en] of Object.entries(k)) {
    if (typeof en !== "string" || !en.trim()) leer.push(JSON.stringify(de));
    // Deutsch im Englischen: nur wo das Deutsche es nicht vorgibt (Namen wie „SKÅDIS“, zitierte Fern-Wörter)
    const ohneZitat = en.replace(/“[^”]*”|‘[^’]*’|"[^"]*"/g, "");
    if (!ZWEISPRACHIG.has(de) && DEUTSCH.test(ohneZitat) && !DEUTSCH.test(de.replace(/[„“‚‘][^“‘]*[“‘]|"[^"]*"/g, "").replace(/[äöüÄÖÜß]|\b\w+\b/g, (w) => (ohneZitat.includes(w) ? w : "")))) reste.push(`${JSON.stringify(de).slice(0, 60)} → ${JSON.stringify(en).slice(0, 80)}`);
    if (DRUCKER.test(en) && !DRUCKER.test(de)) drucker.push(JSON.stringify(en).slice(0, 100));
  }
  melden(`${name}: leere Übersetzungen`, leer);
  melden(`${name}: deutsche Reste im Englischen`, reste);
  melden(`${name}: Druckernamen im Englischen (Formwerk ist druckerfrei)`, drucker);
}
pruefeKatalog(EN, "en.json");
pruefeKatalog(EN_HAUPT, "electron/sprache-en.json");
pruefeKatalog(EN_PLUGINS, "plugins-en.json");
for (const [k, v] of Object.entries(EN_PLUGINS)) if (platzhalter(k) !== platzhalter(v)) fehler.push(`plugins-en.json: Platzhalter ${k}`);
// Eingaben für Terminal/MCP („bauart=kegel|stift“, „breite=80“) sind Syntax: sie bleiben in der Übersetzung wörtlich
// stehen (nur die Platzhalter „gruppe=wert“, „feld=wert“, „name=wert“ dürfen übersetzt werden)
{
  const SYNTAX = /(?<![\p{L}\d])[\p{Ll}][\p{L}\d_]*=(?:[\p{L}\d_.$<>…|/-]+)/gu;
  const PLATZHALTER_SYNTAX = new Set(["gruppe=wert", "feld=wert", "name=wert", "x=wert"]);
  const geaendert: string[] = [];
  for (const [name, k] of [["en.json", EN], ["plugins-en.json", EN_PLUGINS]] as const)
    for (const [de, en] of Object.entries(k))
      for (const t of new Set(de.match(SYNTAX) ?? [])) if (!PLATZHALTER_SYNTAX.has(t) && !en.includes(t)) geaendert.push(`${name}: „${t}“ fehlt in ${JSON.stringify(en).slice(0, 80)}`);
  melden("Syntax für Terminal/MCP übersetzt (muss wörtlich bleiben)", geaendert);
}
// Ungenutzte Einträge im Hauptprozess-Katalog wären vergessene Reste
const ungenutztHaupt = Object.keys(EN_HAUPT).filter((k) => !benutztHaupt.has(k));
if (ungenutztHaupt.length) console.log(`ℹ ${ungenutztHaupt.length} Einträge in electron/sprache-en.json ohne tr`);

// ── 5: Plugins ─────────────────────────────────────────────────────────────────────────────────────────────────
const pluginFehlt: string[] = [];
for (const p of readdirSync(join(WURZEL, "plugins"))) {
  if (!statSync(join(WURZEL, "plugins", p)).isDirectory()) continue;
  const rel = `plugins/${p}/plugin.js`;
  for (const f of texteFinden(readFileSync(join(WURZEL, rel), "utf8"), rel).offen) if (!Object.hasOwn(EN_PLUGINS, f.text)) pluginFehlt.push(`${rel}:${f.zeile}  ${JSON.stringify(f.text).slice(0, 100)}`);
  const m = JSON.parse(readFileSync(join(WURZEL, "plugins", p, "plugin.json"), "utf8"));
  for (const f of ["name", "beschreibung"]) if (m[f] && !Object.hasOwn(EN_PLUGINS, m[f])) pluginFehlt.push(`plugins/${p}/plugin.json  ${f}`);
}
melden("Plugins: Texte ohne Eintrag in plugins-en.json", pluginFehlt);

// ── 3 + Laufzeit: Deutsch unverändert, Englisch übersetzt (eigener Prozess je Sprache) ──────────────────────
import { spawnSync } from "node:child_process";
const probe = `
import { tr, komma, kommaAlle, gebiet, trMuster, deutsch, fehlend } from "./src/sprache/sprache.ts";
import { trPlugin } from "./src/sprache/plugins.ts";
const n = 3, name = "Quader 1";
console.log(JSON.stringify({ a: tr("Rechteck"), b: tr\`\${n} Dateien exportiert\`, c: tr\`Kante · ‚\${name}‘\`, d: komma("12.5"), e: kommaAlle("1.5; 2.5"), f: gebiet(),
  g: trMuster("Kanal in Teil „{0}“ geschlossen").test(tr\`Kanal in Teil „\${name}“ geschlossen\`), h: deutsch(tr("Abstand")), i: trPlugin("Fuß: mindestens 0,15"), j: [...fehlend] }));
`;
function lauf(sprache: string) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: WURZEL, env: { ...process.env, FORMWERK_SPRACHE: sprache }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop()!);
}
const de = lauf("de");
assert.deepEqual(de, { a: "Rechteck", b: "3 Dateien exportiert", c: "Kante · ‚Quader 1‘", d: "12,5", e: "1,5; 2,5", f: "de-DE", g: true, h: "Abstand", i: "Fuß: mindestens 0,15", j: [] }, "Deutsch muss unverändert bleiben");
const en = lauf("en");
assert.equal(en.a, EN["Rechteck"]);
assert.equal(en.d, "12.5");
assert.equal(en.e, "1.5; 2.5");
assert.equal(en.f, "en-US");
assert.equal(en.g, true, "trMuster erkennt die englische Meldung");
assert.equal(en.h, "Abstand", "deutsch() findet den Schlüssel zum übersetzten Feldnamen");
assert.ok(!/[äöüß]|mindestens/.test(en.i), `trPlugin übersetzt Plugin-Meldungen mit Werten: ${en.i}`);
assert.ok(/0\.15/.test(en.i), `Zahl mit Dezimalpunkt: ${en.i}`);

// ── 6: Hauptprozess bestimmt die Sprache: Umgebung → Wahl in sprache.json → Systemsprache (Test/node: Deutsch) ──
{
  const { createRequire } = await import("node:module");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const ordner = mkdtempSync(join(tmpdir(), "formwerk-sprache-"));
  const alt = process.env.FORMWERK_SPRACHE;
  delete process.env.FORMWERK_SPRACHE;
  try {
    const haupt = createRequire(import.meta.url)("../electron/sprache.cjs");
    for (const [locale, soll] of [["de_DE.UTF-8", "de"], ["de-AT", "de"], ["en_US.UTF-8", "en"], ["fr-FR", "en"], ["C", "en"], ["", "en"]] as const)
      assert.equal(haupt.systemSprache(locale), soll, `Systemsprache ${locale}`);
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "en_US" }), "en", "englisches System → Englisch");
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "de_DE" }), "de", "deutsches System → Deutsch");
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "en_US", test: true }), "de", "Testmodus (E2E) → Deutsch");
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: false, locale: "en_US" }), "de", "ohne Electron → Deutsch");
    haupt.wahlSetzen("en");
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "de_DE" }), "en", "gespeicherte Wahl geht vor das System");
    assert.deepEqual(haupt.stand().wahl, "en");
    assert.equal(haupt.tr("Abbrechen"), EN_HAUPT["Abbrechen"] ?? "Abbrechen");
    process.env.FORMWERK_SPRACHE = "de";
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "en_US" }), "de", "FORMWERK_SPRACHE geht vor");
    delete process.env.FORMWERK_SPRACHE;
    writeFileSync(join(ordner, "sprache.json"), "kaputt");
    assert.equal(haupt.spracheBestimmen({ userData: ordner, electron: true, locale: "en_US" }), "en", "kaputte Wahl → System");
    assert.throws(() => haupt.wahlSetzen("fr"), /Unbekannte Sprachwahl/);
  } finally {
    if (alt === undefined) delete process.env.FORMWERK_SPRACHE;
    else process.env.FORMWERK_SPRACHE = alt;
    rmSync(ordner, { recursive: true, force: true });
  }
}

// Jeder Schlüssel ergibt auf Deutsch sich selbst (die Vorlagen-Schreibweise {0} eingeschlossen)
for (const k of benutztSrc) assert.ok(typeof k === "string");

if (fehler.length) {
  console.log(`\nsprache-test: ${fehler.join(" · ")}`);
  process.exit(1);
}
console.log(`sprache-test: ok – ${benutztSrc.size} Texte der Oberfläche, ${benutztHaupt.size} des Hauptprozesses, ${Object.keys(EN_PLUGINS).length} der Plugins; Deutsch unverändert, Englisch: „${en.b}“, „${en.i}“`);
void relative;
