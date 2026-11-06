#!/usr/bin/env node
// Sammelt die Lizenztexte aller npm-Bausteine, die in Formwerk gebündelt sind, in EINE Datei
// dist-lizenzen/DRITTANBIETER.txt – sie kommt per electron-builder (extraResources → resources/lizenzen/) ins AppImage
// und ins pacman-Paket und mit in die Setup-Nutzlast. Wurzeln: die `dependencies` aus package.json (Oberfläche, Kern-
// Worker) und @modelcontextprotocol/sdk (steckt im CLI-Bündel dist-fern/formwerk-cli.mjs). Von dort alle
// (optional-)dependencies rekursiv, so aufgelöst wie Node (verschachtelte node_modules zuerst).
// Je Paket: Name, Version, Lizenz laut package.json und der volle Text aller LICENSE*/LICENCE*/COPYING*/NOTICE*-Dateien.
// Pakete ohne Lizenzdatei stehen gesondert am Ende (mit der erklärten Lizenz) – `--streng` bricht dann ab.
//
//   node scripts/lizenzen-sammeln.mjs [--ausgabe dist-lizenzen] [--streng]
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");
export const ZUSATZ_WURZELN = Object.freeze(["@modelcontextprotocol/sdk"]); // im CLI-Bündel
const LIZENZ_DATEI = /^(licen[cs]e|copying|notice|copyright)([.-].*)?$/i;

function paketOrdner(name, von, wurzel) {
  // wie Node: <von>/node_modules/<name>, dann jeweils eine Ebene höher bis zur Wurzel
  let d = von;
  for (;;) {
    const p = join(d, "node_modules", name);
    if (existsSync(join(p, "package.json"))) return p;
    if (resolve(d) === resolve(wurzel) || dirname(d) === d) return null;
    d = dirname(d);
    // aus …/node_modules/<pkg> bzw. …/node_modules/@scope/<pkg> heraus
    while (/[/\\]node_modules$/.test(d) || /[/\\]node_modules[/\\]@[^/\\]+$/.test(d)) d = dirname(d);
  }
}

const lizenzText = (l) => (typeof l === "string" ? l : l?.type ?? (Array.isArray(l) ? l.map((x) => x.type ?? x).join(" OR ") : null));

// Rückgabe: [{ name, version, lizenz, dateien: [[name, text]] , ordner }] sortiert nach Name
export function lizenzenSammeln(o = {}) {
  const wurzel = o.wurzel ?? FORMWERK;
  const pkg = JSON.parse(readFileSync(join(wurzel, "package.json"), "utf8"));
  const start = [...Object.keys(pkg.dependencies ?? {}), ...(o.zusatz ?? ZUSATZ_WURZELN)];
  const gesehen = new Map(); // echter Ordner → Eintrag
  const fehlend = new Set();
  const offen = start.map((name) => ({ name, von: wurzel, optional: false }));
  while (offen.length) {
    const { name, von, optional } = offen.shift();
    const ordner = paketOrdner(name, von, wurzel);
    if (!ordner) {
      if (!optional) fehlend.add(name); // optionale (andere Plattformen) fehlen zu Recht
      continue;
    }
    const echt = realpathSync(ordner);
    if (gesehen.has(echt)) continue;
    const p = JSON.parse(readFileSync(join(ordner, "package.json"), "utf8"));
    const dateien = readdirSync(ordner)
      .filter((n) => LIZENZ_DATEI.test(n) && statSync(join(ordner, n)).isFile())
      .sort()
      .map((n) => [n, readFileSync(join(ordner, n), "utf8")]);
    const autor = typeof p.author === "string" ? p.author : p.author?.name;
    const quelle = typeof p.repository === "string" ? p.repository : p.repository?.url;
    gesehen.set(echt, { name: p.name ?? name, version: p.version ?? "?", lizenz: lizenzText(p.license ?? p.licenses) ?? "nicht angegeben", dateien, ordner, autor, quelle });
    for (const d of Object.keys(p.dependencies ?? {})) offen.push({ name: d, von: ordner, optional: false });
    for (const d of Object.keys(p.optionalDependencies ?? {})) offen.push({ name: d, von: ordner, optional: true });
  }
  // gleiches Paket in gleicher Version an mehreren Stellen: einmal
  const einmal = new Map();
  for (const e of gesehen.values()) if (!einmal.has(`${e.name}@${e.version}`)) einmal.set(`${e.name}@${e.version}`, e);
  const pakete = [...einmal.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return { pakete, fehlend: [...fehlend].sort() };
}

export function lizenzenText({ pakete }, version) {
  const mit = pakete.filter((p) => p.dateien.length);
  const ohne = pakete.filter((p) => !p.dateien.length);
  const t = [
    `Formwerk ${version} – Lizenzen der gebündelten npm-Bausteine`,
    "=".repeat(60),
    "",
    `${pakete.length} Pakete (Oberfläche, Kern-Worker, CLI-Bündel). Erzeugt von scripts/lizenzen-sammeln.mjs.`,
    "OpenCascade, Electron/Chromium und SolidCraft stehen in eigenen Dateien daneben.",
    "",
    "Übersicht:",
    ...pakete.map((p) => `  ${p.name}@${p.version}  ${p.lizenz}${p.dateien.length ? "" : "  (kein Lizenztext im Paket)"}`),
    "",
  ];
  for (const p of mit) {
    t.push("", "-".repeat(100), `${p.name}@${p.version} – ${p.lizenz}`, "-".repeat(100));
    for (const [n, text] of p.dateien) t.push(`[${n}]`, text.replace(/\r\n/g, "\n").trimEnd(), "");
  }
  if (ohne.length) {
    t.push("", "-".repeat(100), "Pakete ohne eigene Lizenzdatei (Lizenz laut package.json):", "-".repeat(100));
    for (const p of ohne) t.push(`  ${p.name}@${p.version}  ${p.lizenz}${p.autor ? `  Copyright: ${p.autor}` : ""}${p.quelle ? `  Quelle: ${p.quelle}` : ""}`);
    t.push("", "  Der Lizenztext der genannten Lizenz (MIT, LGPL …) steht bei einem anderen Paket oben bzw. in opencascade/.");
  }
  return `${t.join("\n")}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--ausgabe");
  const ausgabe = resolve(i >= 0 ? args[i + 1] : join(FORMWERK, "dist-lizenzen"));
  const pkg = JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));
  const r = lizenzenSammeln();
  if (r.fehlend.length) {
    console.error(`lizenzen-sammeln: nicht gefunden (npm install?): ${r.fehlend.join(", ")}`);
    process.exit(1);
  }
  const ohne = r.pakete.filter((p) => !p.dateien.length);
  if (ohne.length && args.includes("--streng")) {
    console.error(`lizenzen-sammeln: ohne Lizenzdatei: ${ohne.map((p) => `${p.name}@${p.version}`).join(", ")}`);
    process.exit(1);
  }
  await mkdir(ausgabe, { recursive: true });
  await writeFile(join(ausgabe, "DRITTANBIETER.txt"), lizenzenText(r, pkg.version));
  console.log(`✓ ${join(ausgabe, "DRITTANBIETER.txt")}: ${r.pakete.length} Pakete${ohne.length ? `, ${ohne.length} ohne Lizenzdatei (${ohne.map((p) => p.name).join(", ")})` : ""}`);
}
