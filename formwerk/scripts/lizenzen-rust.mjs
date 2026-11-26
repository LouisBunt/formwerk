#!/usr/bin/env node
// Lizenzen der Rust-Bausteine im Skizzen-Löser (drittanbieter/, gebaut zu src/loeser/wasm/skizzenloeser_bg.wasm) und der
// nativen Abhängigkeiten des Kerns (native/: node-addon-api, nlohmann_json) in EINE versionierte Datei:
// drittanbieter/DRITTANBIETER-RUST-NATIV.txt. Sie kommt per electron-builder (extraResources) nach resources/lizenzen/.
// Die npm-Bausteine sammelt scripts/lizenzen-sammeln.mjs beim Paketieren; diese Liste ist versioniert, weil das gebaute
// WASM versioniert ist – wer den Löser neu baut (npm run build:loeser) oder Cargo.lock ändert, erzeugt sie neu.
//
//   node scripts/lizenzen-rust.mjs             Datei neu erzeugen (braucht die Cargo-Registry: ~/.cargo/registry/src,
//                                              node-addon-api unter native/node_modules und nlohmann_json im System)
//   node scripts/lizenzen-rust.mjs --pruefen   ohne Registry: nennt die Datei genau die Bausteine aus Cargo.lock? (Test)
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = join(HIER, "..", "..");
const SPERRE = join(WURZEL, "drittanbieter", "Cargo.lock");
export const ZIEL = join(WURZEL, "drittanbieter", "DRITTANBIETER-RUST-NATIV.txt");
const LIZENZ_DATEI = /^(licen[cs]e|copying|notice|copyright|unlicense)([.-].*)?$/i;

/** Fremde Bausteine aus Cargo.lock: [{ name, version }] – ohne die eigenen (ohne `source`: Arbeitsbereich). */
export function bausteine(text = readFileSync(SPERRE, "utf8")) {
  const aus = [];
  for (const block of text.split(/\n(?=\[\[package\]\])/)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (name && version && /^source = "registry\+/m.test(block)) aus.push({ name, version });
  }
  return aus.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}
const kopfzeile = (b) => `${b.name} ${b.version}`;

/** Die Baustein-Zeilen, wie sie in der Datei stehen müssen („name version — Lizenz“ beginnt mit name und version). */
export function pruefen(datei = ZIEL, sperre = SPERRE) {
  if (!existsSync(datei)) return { ok: false, text: `${datei} fehlt – erzeugen: node scripts/lizenzen-rust.mjs` };
  const inhalt = readFileSync(datei, "utf8");
  const genannt = new Set([...inhalt.matchAll(/^• (\S+ \S+) — /gm)].map((m) => m[1]));
  const soll = bausteine(readFileSync(sperre, "utf8")).map(kopfzeile);
  const fehlt = soll.filter((x) => !genannt.has(x));
  const zuviel = [...genannt].filter((x) => !soll.includes(x) && !x.startsWith("node-addon-api ") && !x.startsWith("nlohmann_json "));
  if (fehlt.length || zuviel.length) return { ok: false, text: `Die Lizenzliste passt nicht zu drittanbieter/Cargo.lock (fehlt: ${fehlt.join(", ") || "–"}; überzählig: ${zuviel.join(", ") || "–"}) – neu erzeugen: node scripts/lizenzen-rust.mjs` };
  for (const pflicht of ["node-addon-api ", "nlohmann_json "]) if (![...genannt].some((x) => x.startsWith(pflicht))) return { ok: false, text: `In der Lizenzliste fehlt ${pflicht.trim()}.` };
  return { ok: true, bausteine: soll.length };
}

function registryOrdner(b) {
  const basis = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "registry", "src");
  if (!existsSync(basis)) return null;
  for (const index of readdirSync(basis)) {
    const p = join(basis, index, `${b.name}-${b.version}`);
    if (existsSync(p)) return p;
  }
  return null;
}
const feld = (toml, name) => new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, "m").exec(toml)?.[1] ?? null;
function lizenzDateien(ordner) {
  return readdirSync(ordner)
    .filter((n) => LIZENZ_DATEI.test(n) && statSync(join(ordner, n)).isFile())
    .sort()
    .map((n) => [n, readFileSync(join(ordner, n), "utf8").replace(/\r\n/g, "\n").trim()]);
}

function erzeugen() {
  const texte = new Map(); // Prüfsumme → { nr, text }
  const merken = (text) => {
    const h = createHash("sha256").update(text).digest("hex");
    if (!texte.has(h)) texte.set(h, { nr: texte.size + 1, text });
    return texte.get(h).nr;
  };
  const zeilen = [];
  const eintrag = (b, lizenz, quelle, dateien, zusatz = "") => {
    if (!lizenz) throw new Error(`${kopfzeile(b)}: keine Lizenzangabe gefunden`);
    if (!dateien.length) throw new Error(`${kopfzeile(b)}: keine Lizenzdatei gefunden`);
    zeilen.push(`• ${kopfzeile(b)} — ${lizenz}${quelle ? ` — ${quelle}` : ""}${zusatz}`);
    zeilen.push(`    Lizenztexte: ${dateien.map(([n, t]) => `${n} → Text ${merken(t)}`).join(", ")}`);
  };
  zeilen.push("Rust-Bausteine des Skizzen-Lösers (drittanbieter/Cargo.lock)", "=".repeat(62), "");
  zeilen.push("Der Löser (src/loeser/wasm/skizzenloeser_bg.wasm) entsteht aus drittanbieter/skizzenloeser und den SolidCraft-Kisten");
  zeilen.push("geom und sketch (drittanbieter/solidcraft, MIT OR Apache-2.0, siehe dort) mit diesen Bausteinen aus crates.io. Ein Teil");
  zeilen.push("wird nur zum Bauen gebraucht (Makros: proc-macro2, quote, syn, serde_derive, thiserror-impl, wasm-bindgen-macro*,");
  zeilen.push("rustversion, unicode-ident) und steckt nicht im WASM; er steht der Vollständigkeit halber dabei.", "");
  for (const b of bausteine()) {
    const ordner = registryOrdner(b);
    if (!ordner) throw new Error(`${kopfzeile(b)}: nicht in der Cargo-Registry (~/.cargo/registry/src) – einmal „cargo fetch“ im Ordner drittanbieter/`);
    const toml = readFileSync(join(ordner, "Cargo.toml"), "utf8");
    eintrag(b, feld(toml, "license"), feld(toml, "repository"), lizenzDateien(ordner));
  }
  zeilen.push("", "Native Abhängigkeiten des Kerns (native/)", "=".repeat(41), "");
  zeilen.push("In das Addon formwerk_native.node eingebaut (nur Kopfdateien): node-addon-api und nlohmann_json. OpenCascade steht in");
  zeilen.push("drittanbieter/opencascade/NOTICE.", "");
  const napi = [join(WURZEL, "native", "node_modules", "node-addon-api"), process.env.FW_NAPI_ORDNER].filter(Boolean).find((p) => existsSync(join(p, "package.json")));
  if (!napi) throw new Error("node-addon-api nicht gefunden (native/node_modules – npm ci in native/, oder FW_NAPI_ORDNER setzen)");
  const napiPaket = JSON.parse(readFileSync(join(napi, "package.json"), "utf8"));
  eintrag({ name: "node-addon-api", version: napiPaket.version }, napiPaket.license, "https://github.com/nodejs/node-addon-api", lizenzDateien(napi));
  const json = "/usr/share/licenses/nlohmann-json";
  const kopf = "/usr/include/nlohmann/json.hpp";
  if (!existsSync(json) || !existsSync(kopf)) throw new Error("nlohmann_json nicht gefunden (Systempaket mit Lizenz unter /usr/share/licenses/nlohmann-json)");
  const h = readFileSync(kopf, "utf8");
  const v = ["MAJOR", "MINOR", "PATCH"].map((x) => new RegExp(`#define NLOHMANN_JSON_VERSION_${x} (\\d+)`).exec(h)?.[1] ?? "?").join(".");
  eintrag({ name: "nlohmann_json", version: v }, "MIT", "https://github.com/nlohmann/json", lizenzDateien(json), " (aus dem System, zur Bauzeit)");
  zeilen.push("", "Lizenztexte", "=".repeat(11));
  for (const { nr, text } of texte.values()) zeilen.push("", `──────── Text ${nr} ────────`, "", text);
  writeFileSync(ZIEL, `${zeilen.join("\n")}\n`);
  return { bausteine: bausteine().length, texte: texte.size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    if (process.argv.includes("--pruefen")) {
      const p = pruefen();
      if (!p.ok) throw new Error(p.text);
      console.log(`lizenzen-rust: ok – ${p.bausteine} Rust-Bausteine wie in Cargo.lock, dazu node-addon-api und nlohmann_json`);
    } else {
      const r = erzeugen();
      console.log(`${ZIEL}: ${r.bausteine} Rust-Bausteine, 2 native, ${r.texte} verschiedene Lizenztexte`);
    }
  } catch (e) {
    console.error(`lizenzen-rust: ${e.message}`);
    process.exit(1);
  }
}
