#!/usr/bin/env node
// Release in einem Rutsch: bauen (AppImage + pacman), Setup-Installer (Formwerk-Setup-<v>.run), Archivordner mit
// SHA256SUMS + NEU.txt (scripts/archiv-paket.mjs) – so, wie der Auto-Updater ihn liest.
//
//   npm run release -- --neu "Was neu ist" [--ersetzt 0.96] [--archiv ~/Archiv/Software/Formwerk-Builds]
//                      [--ordner "Formwerk 1.0"] [--ueberschreiben] [--ohne-bau] [--ohne-archiv] [--ohne-oracle]
//
// Bauen: build:kern nur, wenn ../native/build ein echter Ordner ist (in Worktrees ist es ein Symlink auf den Bau des
// Haupt-Repos – dann gilt der), danach vite build, build:fern, lizenzen (DRITTANBIETER.txt), electron-builder.
// Vorher die Referenzteile-Prüfung (scripts/oracle.ts, beide Kerne, OpenSCAD wenn vorhanden): ein roter Fall bricht
// das Release ab, der Bericht liegt in release/oracle-bericht.md; --ohne-oracle lässt sie aus. Version aus package.json.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { archivAnlegen, STANDARD_ARCHIV } from "./archiv-paket.mjs";
import { setupBauen } from "./setup-bauen.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");

function argumente(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unbekanntes Argument: ${a}`);
    const k = a.slice(2);
    if (["ueberschreiben", "ohne-bau", "ohne-archiv", "ohne-oracle", "hilfe"].includes(k)) o[k] = true;
    else if (i + 1 < argv.length) o[k] = argv[++i];
    else throw new Error(`${a} braucht einen Wert`);
  }
  return o;
}

function schritt(titel, befehl, args, env = {}) {
  console.log(`\n▸ ${titel}`);
  const r = spawnSync(befehl, args, { cwd: FORMWERK, stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${titel} fehlgeschlagen (Code ${r.status ?? r.signal})`);
}

// Ist ../native/build ein Symlink (Worktree)? Dann kein build:kern
export const kernBauen = (nativeBuild = join(FORMWERK, "..", "native", "build")) => !(existsSync(nativeBuild) && lstatSync(nativeBuild).isSymbolicLink());

async function main() {
  const o = argumente(process.argv.slice(2));
  if (o.hilfe) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 11).map((z) => z.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }
  const pkg = JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));
  const version = pkg.version;
  const release = join(FORMWERK, "release");
  if (!o["ohne-bau"]) {
    if (kernBauen()) schritt("build:kern", "npm", ["run", "build:kern"]);
    else console.log("▸ build:kern übersprungen (../native/build ist ein Symlink)");
  }
  // Prüfschritt vor dem Bauen (nach build:kern, damit der native Kern der frische ist)
  if (o["ohne-oracle"]) console.log("\n▸ Referenzteile-Prüfung übersprungen (--ohne-oracle)");
  else schritt("Referenzteile-Prüfung (Oracle)", process.execPath, ["scripts/oracle.ts", `--bericht=${join(release, "oracle-bericht.md")}`]);
  if (!o["ohne-bau"]) {
    schritt("vite build", "npx", ["vite", "build"]);
    schritt("build:fern", "npm", ["run", "build:fern"]);
    schritt("Lizenzen sammeln", "npm", ["run", "lizenzen"]);
    schritt("electron-builder", "npx", ["electron-builder", "--linux", "AppImage", "pacman"], { XZ_DEFAULTS: "-T1" });
  }
  if (o["ohne-bau"] && !existsSync(join(FORMWERK, "dist-lizenzen", "DRITTANBIETER.txt"))) schritt("Lizenzen sammeln", "npm", ["run", "lizenzen"]);
  console.log("\n▸ Setup-Installer");
  const s = await setupBauen({ version, release });
  console.log(`  ${s.datei} (${(s.bytes / 1024 / 1024).toFixed(1)} MB)`);
  if (o["ohne-archiv"]) return;
  console.log("\n▸ Archivordner");
  const a = await archivAnlegen({ version, release, archiv: o.archiv ?? STANDARD_ARCHIV, ordner: o.ordner, neu: o.neu, ersetzt: o.ersetzt, ueberschreiben: !!o.ueberschreiben });
  for (const [n, hex] of a.dateien) console.log(`  ${hex.slice(0, 16)}…  ${n}`);
  console.log(`✓ ${a.ziel} (${a.dateien.length} Dateien, SHA256SUMS geprüft)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`release: ${e.message}`);
    process.exit(1);
  });
}
