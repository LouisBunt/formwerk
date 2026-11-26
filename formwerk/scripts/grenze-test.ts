// Wächter „Grenze“ (docs/plugins.md#was-im-kern-bleibt): Erzeuger, die als Plugin ausziehen, hängen am Kern nur noch
// über src/api/. Drei Regeln:
//   1. Eine Plugin-Datei importiert nur Dateien des eigenen Plugins, src/api/*.ts und die Pakete aus PAKETE.
//   2. Der Kern importiert keine Plugin-Datei – außer MITGELIEFERT (src/plugins/mitgeliefert.ts), der Liste der
//      mitgelieferten Plugins. Sie nennt jedes Plugin aus PLUGINS, und nur die Stellen in STARTER importieren sie:
//      alles andere im Kern erfährt von Plugins allein über die Anmeldung (src/plugins/anmeldung.ts).
//   3. src/api/*.ts enthält nur Kommentare und Re-Exporte aus dem Kern (nie aus einem Plugin); jeder öffentliche
//      Name kommt über alle Fassadendateien nur einmal vor, die Quelle exportiert ihn wirklich (Wert bzw. Typ),
//      und mindestens ein Plugin braucht ihn – sonst gehört er gestrichen (die Fläche soll schrumpfen).
//   4. Jeder Ordner unter src/erzeuger/ gehört zu genau einem Plugin oder steht in KERN_ORDNER; keine Datei
//      gehört zu zwei Plugins. Ein neuer Erzeuger zählt damit nicht still als Kern.
//   5. Zell-Plugins (plugins/<id>/): plugin.json nennt die Id des Ordners und api 1, plugin.js ist ein
//      eigenständiges Modul ohne import/require – es läuft im Worker der Zelle und kennt nur `fw` und den Kern.
//   6. Ein Umzug lässt keinen toten Kern-Code zurück (eine Prüfung fand werkzeuge/muster.ts nach dem Drehknopf ohne
//      Nutzer): jedes Modul unter src/ ist von einem Einstieg aus erreichbar – der Oberfläche (Skripte der HTML-Seiten),
//      dem Terminal-/MCP-Bündel (EINSTIEGE) – oder steht in NUR_TESTS (liegt in src/, gebraucht nur von Tests).
// Ein Kreis Plugin → Fassade → Kern → Plugin ist damit ausgeschlossen: keine Fassade führt zu MITGELIEFERT oder STARTER.
// PLUGINS nennt, welche Dateien zu welchem Plugin gehören (bis sie in eigene Ordner ausziehen).
//   node scripts/grenze-test.ts            · --liste: Fläche je Fassadendatei ausgeben
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = fileURLToPath(new URL("..", import.meta.url)); // formwerk/
const PLUGINS: Readonly<Record<string, readonly string[]>> = {
  gehaeuse: ["src/erzeuger/gehaeuse/", "src/daten/durchfuehrungen.ts", "src/daten/platinen.ts"],
  bajonett: ["src/erzeuger/bajonett/", "src/werkzeuge/bajonettgeometrie.ts"],
  magnet: ["src/erzeuger/magnet/", "src/werkzeuge/magnetplan.ts", "src/daten/magnete.ts"],
  scharnier: ["src/erzeuger/scharnier/", "src/werkzeuge/scharniergeometrie.ts"],
  inlay: ["src/erzeuger/inlay/", "src/werkzeuge/inlay-geometrie.ts", "src/werkzeuge/inlay-kontur.ts", "src/werkzeuge/inlay-plan.ts"],
};
const PAKETE: readonly string[] = ["zod"];
const KERN_ORDNER: readonly string[] = ["src/erzeuger/rezept/"]; // bleibt Kern: die Rezept-Auswertung gehört zum Kern
const MITGELIEFERT = "src/plugins/mitgeliefert.ts"; // die einzige Kern-Datei, die Plugins importiert
const STARTER: readonly string[] = ["src/app/start.tsx"]; // die einzigen Dateien in src/, die MITGELIEFERT importieren
// Regel 6: Einstiege außerhalb von src/ (ihre Importe nach src/ zählen) und Module, die nur Tests brauchen
const EINSTIEGE: readonly string[] = ["formwerk2.html", "scripts/formwerk-cli.ts"]; // Oberfläche; Terminal und MCP (vite.fern.config.ts)
const NUR_TESTS: readonly string[] = [
  "src/text/testschrift.ts", // Testschrift für text-, stempel-Test und E2E
  "src/befehle/woerter.ts", // Fachwörter des Anfängerwegs: Maßstab für alltagssprache-test und die Textarbeit, ersetzt nichts in der Oberfläche
];

function dateien(ordner: string): string[] {
  const aus: string[] = [];
  for (const n of readdirSync(ordner)) {
    const p = join(ordner, n);
    if (statSync(p).isDirectory()) aus.push(...dateien(p));
    else if (/\.tsx?$/.test(n)) aus.push(relative(WURZEL, p));
  }
  return aus.sort();
}
const trifft = (teil: string, datei: string): boolean => (teil.endsWith("/") ? datei.startsWith(teil) : datei === teil);
function pluginsVon(datei: string): string[] {
  return Object.entries(PLUGINS).filter(([, teile]) => teile.some((t) => trifft(t, datei))).map(([name]) => name);
}
const pluginVon = (datei: string): string | null => pluginsVon(datei)[0] ?? null;
// Kommentare raus, dann jede Import-Angabe: `from "…"`, `import "…"`, `import("…")`, `require("…")` und
// `new URL("…", import.meta.url)` (Worker und Dateien neben dem Modul); auch in Backticks, ohne `?worker`-Anhang
// Kommentare: Blöcke, ganze Zeilen und der Rest einer Zeile ab „//“ – außer das „//“ steht in einem Text ("https://…"
// bleibt). Je Zeile verfolgt: offenes Anführungszeichen (", ' oder `) und Rückstrich. Ohne den Zeilenrest galt
// `x = 0; // from "./verwaist.ts"` als Import, und Regel 6 hielt das verwaiste Modul für erreicht.
function zeileOhneKommentar(zeile: string): string {
  let offen: string | null = null;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i]!;
    if (offen) {
      if (c === "\\") i++;
      else if (c === offen) offen = null;
    } else if (c === '"' || c === "'" || c === "`") offen = c;
    else if (c === "/" && zeile[i + 1] === "/") return zeile.slice(0, i);
  }
  return zeile;
}
function ohneKommentare(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .split("\n")
    .map(zeileOhneKommentar)
    .join("\n");
}
function angaben(text: string): string[] {
  const aus: string[] = [];
  const muster = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+|\bnew\s+URL\s*\(\s*)(["'`])([^"'`]+)\1/gm;
  for (const m of ohneKommentare(text).matchAll(muster)) aus.push(m[2]!.replace(/[?#].*$/, ""));
  return aus;
}
// Selbstprobe: ein Verweis in einem Kommentar ist kein Import; Texte mit „//“ und Importe davor bleiben
assert.deepEqual(
  angaben(['const x = 0; // from "./verwaist.ts"', 'const u = "https://a//b"; const m = await import("./echt.ts"); // siehe import("./nur-text.ts")', "/* from './block.ts' */ import './seite.ts';", "  // import './zeile.ts'", 'const w = new URL("./werker.ts?worker", import.meta.url); // "it\'s"', `const s = "'"; // from "./apostroph.ts"`, `const t = 'a\\'b'; import("./nach-text.ts"); // from './hinten.ts'`].join("\n")),
  ["./echt.ts", "./seite.ts", "./werker.ts", "./nach-text.ts"],
);
const ziel = (von: string, angabe: string): string => normalize(join(dirname(von), angabe));

const alle = dateien(join(WURZEL, "src"));
const text = new Map(alle.map((d) => [d, readFileSync(join(WURZEL, d), "utf8")]));
const fehler: string[] = [];

// Jeder Eintrag in PLUGINS und KERN_ORDNER trifft mindestens eine Datei (Tippfehler und Umzüge fallen auf)
for (const [name, teile] of [...Object.entries(PLUGINS), ["KERN_ORDNER", KERN_ORDNER] as const]) {
  for (const t of teile) {
    if (!alle.some((d) => trifft(t, d))) fehler.push(`${name === "KERN_ORDNER" ? name : `PLUGINS.${name}`}: „${t}“ trifft keine Datei`);
  }
}

// Regel 4
for (const d of alle) {
  const p = pluginsVon(d);
  if (p.length > 1) fehler.push(`${d}: gehört zu mehreren Plugins (${p.join(", ")})`);
  const ordner = /^(src\/erzeuger\/[^/]+\/)/.exec(d)?.[1];
  if (ordner && p.length === 0 && !KERN_ORDNER.includes(ordner)) fehler.push(`${d}: der Ordner ${ordner} steht weder in PLUGINS noch in KERN_ORDNER`);
}

// Regel 1 – nebenbei: welche Fassaden-Namen die Plugins wirklich brauchen („Datei#Name“, „Datei#*“ bei import *)
const benutzt = new Set<string>();
function namenMerken(von: string, t: string): void {
  for (const m of ohneKommentare(t).matchAll(/\bimport\s+(?:type\s+)?(\{[^}]*\}|\*\s*as\s+\w+)\s*from\s*(["'])([^"']+)\2/g)) {
    const z = ziel(von, m[3]!);
    if (!z.startsWith("src/api/")) continue;
    if (m[1]!.startsWith("*")) { benutzt.add(`${z}#*`); continue; }
    for (const e of m[1]!.slice(1, -1).split(",")) {
      const name = e.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!;
      if (name) benutzt.add(`${z}#${name}`);
    }
  }
}
let pluginDateien = 0;
for (const d of alle) {
  const eigen = pluginVon(d);
  if (!eigen) continue;
  pluginDateien++;
  namenMerken(d, text.get(d)!);
  for (const a of angaben(text.get(d)!)) {
    if (!a.startsWith(".")) {
      if (!PAKETE.includes(a)) fehler.push(`${d}: Paket „${a}“ ist für Plugins nicht freigegeben`);
      continue;
    }
    const z = ziel(d, a);
    if (pluginVon(z) === eigen) continue;
    if (/^src\/api\/[^/]+\.ts$/.test(z)) {
      if (!text.has(z)) fehler.push(`${d}: „${a}“ gibt es nicht`);
      continue;
    }
    const fremd = pluginVon(z);
    fehler.push(`${d}: importiert ${fremd ? `das Plugin „${fremd}“` : "den Kern"} direkt (${z}) – nur src/api/ ist erlaubt`);
  }
}

// Regel 2
if (!text.has(MITGELIEFERT)) fehler.push(`${MITGELIEFERT} fehlt`);
const mitgeliefert = new Set<string>();
const starter = new Set<string>();
for (const d of alle) {
  for (const a of angaben(text.get(d)!)) {
    if (!a.startsWith(".")) continue;
    const z = ziel(d, a);
    if (z === MITGELIEFERT) {
      starter.add(d);
      if (!STARTER.includes(d)) fehler.push(`${d}: importiert ${MITGELIEFERT} – das dürfen nur ${STARTER.join(", ")}`);
    }
    const p = pluginVon(z);
    if (!p || pluginVon(d) || d.startsWith("src/api/")) continue; // Plugin-Dateien: Regel 1, Fassaden: Regel 3
    if (d === MITGELIEFERT) mitgeliefert.add(p);
    else fehler.push(`${d}: der Kern importiert das Plugin „${p}“ (${a}) – nur ${MITGELIEFERT} darf das`);
  }
}
for (const p of Object.keys(PLUGINS)) if (!mitgeliefert.has(p)) fehler.push(`${MITGELIEFERT}: das Plugin „${p}“ fehlt`);
for (const d of STARTER) if (!starter.has(d)) fehler.push(`STARTER: ${d} importiert ${MITGELIEFERT} nicht mehr – Zeile streichen`);

// Regel 3
// Was die Quelle unter diesem Namen exportiert: Wert (auch Klasse/Enum), reiner Typ oder nichts
function exportArt(quelle: string, name: string): "wert" | "typ" | null {
  const t = ohneKommentare(text.get(quelle)!);
  if (new RegExp(`^export (?:declare )?(?:async )?(?:function\\*?|const|let|var|class|enum) ${name}\\b`, "m").test(t)) return "wert";
  if (new RegExp(`^export (?:declare )?(?:type|interface) ${name}\\b`, "m").test(t)) return "typ";
  for (const m of t.matchAll(/^export (type )?\{([^}]*)\}/gm)) {
    for (const e of m[2]!.split(",")) {
      const roh = e.trim();
      const aussen = roh.replace(/^type\s+/, "").split(/\s+as\s+/).at(-1);
      if (aussen === name) return m[1] || roh.startsWith("type ") ? "typ" : "wert";
    }
  }
  return null;
}
const REEXPORT = /^export (type )?\{ ([^}]+) \} from "(\.\.\/[^"]+)";$/;
const flaeche = new Map<string, { werte: number; typen: number }>();
const vergeben = new Map<string, string>(); // öffentlicher Name → Fassadendatei: eindeutig über die ganze Fläche
for (const d of alle.filter((x) => x.startsWith("src/api/"))) {
  const zahl = { werte: 0, typen: 0 };
  for (const [i, zeile] of text.get(d)!.split("\n").entries()) {
    if (zeile === "" || zeile.startsWith("//")) continue;
    const m = REEXPORT.exec(zeile);
    if (!m) { fehler.push(`${d}:${i + 1}: nur Re-Exporte erlaubt – „${zeile.slice(0, 60)}“`); continue; }
    const z = ziel(d, m[3]!);
    const quelleDa = text.has(z) && z.endsWith(".ts");
    if (!quelleDa) fehler.push(`${d}:${i + 1}: Quelle ${z} gibt es nicht (nur .ts unter src/)`);
    else if (pluginVon(z)) fehler.push(`${d}:${i + 1}: Re-Export aus dem Plugin „${pluginVon(z)}“`);
    else if (z.startsWith("src/api/")) fehler.push(`${d}:${i + 1}: Fassade exportiert aus einer Fassade`);
    for (const eintrag of m[2]!.split(", ")) {
      const n = /^\w+( as (\w+))?$/.exec(eintrag);
      if (!n) { fehler.push(`${d}:${i + 1}: „${eintrag}“ ist kein Name`); continue; }
      const name = n[2] ?? eintrag; // „X as Y“ veröffentlicht Y
      if (vergeben.has(name)) fehler.push(`${d}:${i + 1}: „${name}“ doppelt (schon in ${vergeben.get(name)})`);
      vergeben.set(name, d);
      if (quelleDa) {
        const innen = eintrag.split(" as ")[0]!;
        const art = exportArt(z, innen);
        if (!art) fehler.push(`${d}:${i + 1}: ${z} exportiert „${innen}“ nicht`);
        else if (!m[1] && art === "typ") fehler.push(`${d}:${i + 1}: „${innen}“ ist ein reiner Typ – gehört in „export type“`);
      }
      if (!benutzt.has(`${d}#${name}`) && !benutzt.has(`${d}#*`)) fehler.push(`${d}:${i + 1}: „${name}“ braucht kein Plugin – streichen`);
      if (m[1]) zahl.typen++; else zahl.werte++;
    }
  }
  flaeche.set(d, zahl);
}
assert.ok(flaeche.size > 0, "src/api/ ist leer");

// ── 5. Zell-Plugins ──
const ZELLEN = join(WURZEL, "plugins");
const zellenPlugins = readdirSync(ZELLEN).filter((n) => statSync(join(ZELLEN, n)).isDirectory()).sort();
for (const id of zellenPlugins) {
  const ort = `plugins/${id}`;
  let m: { id?: unknown; name?: unknown; api?: unknown } = {};
  try {
    m = JSON.parse(readFileSync(join(ZELLEN, id, "plugin.json"), "utf8"));
  } catch (e) {
    fehler.push(`${ort}/plugin.json: fehlt oder ist kein JSON (${e instanceof Error ? e.message.slice(0, 80) : e})`);
  }
  if (m.id !== id) fehler.push(`${ort}/plugin.json: id „${String(m.id)}“ passt nicht zum Ordner`);
  if (typeof m.name !== "string" || !m.name) fehler.push(`${ort}/plugin.json: name fehlt`);
  if (m.api !== 1) fehler.push(`${ort}/plugin.json: api muss 1 sein`);
  let code = "";
  try {
    code = readFileSync(join(ZELLEN, id, "plugin.js"), "utf8");
  } catch {
    fehler.push(`${ort}/plugin.js fehlt`);
  }
  for (const a of angaben(code)) fehler.push(`${ort}/plugin.js: importiert „${a}“ – ein Zell-Plugin ist ein eigenständiges Modul`);
  if (code && !/^export default function\b/m.test(ohneKommentare(code))) fehler.push(`${ort}/plugin.js: „export default function (fw)“ fehlt`);
}
assert.ok(zellenPlugins.length > 0, "plugins/ enthält kein Zell-Plugin");
assert.ok(pluginDateien > 0, "keine Plugin-Datei gefunden");

// ── 6. Kein toter Kern-Code: Erreichbarkeit über die Importe ab den Einstiegen ──
const modulVon = (z: string): string | null => [z, `${z}.ts`, `${z}.tsx`].find((x) => text.has(x)) ?? null;
const erreicht = new Set<string>();
const offen: string[] = [];
const erreichen = (d: string | null) => {
  if (d && !erreicht.has(d)) (erreicht.add(d), offen.push(d));
};
for (const e of EINSTIEGE) {
  let quelle = "";
  try {
    quelle = readFileSync(join(WURZEL, e), "utf8");
  } catch {
    fehler.push(`EINSTIEGE: ${e} gibt es nicht`);
    continue;
  }
  const vorher = erreicht.size;
  // HTML-Seite: <script … src="/src/…">; Skript: seine Importe nach src/
  if (e.endsWith(".html")) for (const m of quelle.matchAll(/<script\b[^>]*\bsrc\s*=\s*"\/?([^"]+)"/g)) erreichen(modulVon(normalize(m[1]!)));
  else for (const a of angaben(quelle)) if (a.startsWith(".")) erreichen(modulVon(ziel(e, a)));
  if (erreicht.size === vorher) fehler.push(`EINSTIEGE: ${e} erreicht kein Modul unter src/`);
}
for (const d of NUR_TESTS) {
  if (!text.has(d)) fehler.push(`NUR_TESTS: „${d}“ gibt es nicht`);
  erreichen(text.has(d) ? d : null);
}
while (offen.length) {
  const d = offen.pop()!;
  for (const a of angaben(text.get(d)!)) if (a.startsWith(".")) erreichen(modulVon(ziel(d, a)));
}
for (const d of alle) {
  if (!d.endsWith(".d.ts") && !erreicht.has(d)) fehler.push(`${d}: kein Einstieg erreicht das Modul (Oberfläche, Terminal/MCP) – toter Kern-Code: streichen oder in NUR_TESTS begründen`);
}

if (process.argv.includes("--liste")) {
  for (const [d, z] of flaeche) console.log(`${d}: ${z.werte} Werte, ${z.typen} Typen`);
}
assert.deepEqual(fehler, [], `Grenze verletzt:\n  ${fehler.join("\n  ")}`);
const summe = [...flaeche.values()].reduce((s, z) => s + z.werte + z.typen, 0);
console.log(`grenze-test: ok – ${pluginDateien} Plugin-Dateien, ${flaeche.size} Fassadendateien mit ${summe} Namen, ${mitgeliefert.size} mitgelieferte Plugins, ${zellenPlugins.length} Zell-Plugin(s), ${erreicht.size} Kern-Module erreichbar`);
