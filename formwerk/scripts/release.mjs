#!/usr/bin/env node
// Release in einem Rutsch: bauen (AppImage + pacman), Setup-Installer (Formwerk-Setup-<v>.run), Archivordner mit
// SHA256SUMS + NEU.txt (scripts/archiv-paket.mjs) – so, wie der Auto-Updater ihn liest.
//
//   npm run release -- --neu "Was neu ist" [--ersetzt 0.96] [--archiv <ordner>] [--ordner "Formwerk 1.0"]
//                      [--ueberschreiben] [--ohne-bau] [--ohne-archiv] [--ohne-oracle]
//
// Archivordner: --archiv <ordner> oder die Umgebungsvariable FORMWERK_ARCHIV. Eine Vorgabe gibt es nicht – ohne beides
// wird nicht archiviert (wie --ohne-archiv, mit Meldung), die Pakete bleiben in release/.
// Bauen: build:kern nur, wenn ../native/build ein echter Ordner ist (in Worktrees ist es ein Symlink auf den Bau des
// Haupt-Repos – dann gilt der, wenn seine Kennung zu den Quellen dieses Baums passt; sonst bricht das Release ab:
// native/kern2/kennung.mjs), danach vite build, build:fern, lizenzen (DRITTANBIETER.txt), electron-builder.
// Vorher die Referenzteile-Prüfung (scripts/oracle.ts, beide Kerne, OpenSCAD wenn vorhanden): ein roter Fall bricht
// das Release ab, der Bericht liegt in release/oracle-bericht.md; --ohne-oracle lässt sie aus. Version aus package.json.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pruefen as kernPruefen } from "../../native/kern2/kennung.mjs";
import { appImageName, archivAnlegen, archivZiel, kopfText, paketName } from "./archiv-paket.mjs";
import { setupBauen } from "./setup-bauen.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");
const OHNE_ARCHIV = "weder --archiv <ordner> noch FORMWERK_ARCHIV gesetzt";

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

// Das Addon, das electron-builder einpackt (package.json build.linux.extraResources), muss aus den Quellen dieses Baums
// gebaut sein – sonst käme ein alter Kern ins Paket (der Symlink eines Worktrees zeigte auf den Bau von 0.9). Dieselbe
// Prüfung läuft als electron-builder-Haken bei jedem Paket (scripts/paket-vorher.cjs); hier früh, vor Oracle und Bau.
export const PAKET_ADDON = join(FORMWERK, "..", "native", "build", "Release", "formwerk_native.node");
export function kernFuersPaket(addon = PAKET_ADDON, pruefe = kernPruefen) {
  const p = pruefe(addon);
  if (!p.ok) throw new Error(`Kein Release mit diesem Kern: ${p.text}`);
  if (p.ungeprueft) throw new Error("Kein Release mit FW_KERN_UNGEPRUEFT=1: der Kern muss zu den Quellen passen.");
  return p;
}

// --ohne-bau nimmt die fertigen Pakete aus release/: sie müssen laut Nachweis (release/kern-kennung.json, geschrieben
// beim Paketieren von scripts/paket-nachher.cjs) diese Version sein, den heutigen Kern enthalten und unverändert sein
export function paketeAusDiesemKern({ release, version, kennung, namen }) {
  const datei = join(release, "kern-kennung.json");
  let n;
  try {
    n = JSON.parse(readFileSync(datei, "utf8"));
  } catch {
    throw new Error(`--ohne-bau: ${datei} fehlt oder ist unlesbar – die Pakete in release/ sind ohne Nachweis, aus welchem Kern sie stammen. Ohne --ohne-bau neu bauen.`);
  }
  if (n.version !== version) throw new Error(`--ohne-bau: die Pakete in release/ sind Version ${n.version}, nicht ${version}. Ohne --ohne-bau neu bauen.`);
  if (n.kennung !== kennung) throw new Error(`--ohne-bau: die Pakete in release/ enthalten einen anderen Kern (${String(n.kennung).slice(0, 12)}) als die Quellen (${kennung.slice(0, 12)}). Ohne --ohne-bau neu bauen.`);
  for (const name of namen) {
    const soll = n.artefakte?.[name];
    let ist = null;
    try {
      ist = createHash("sha256").update(readFileSync(join(release, name))).digest("hex");
    } catch {}
    if (!soll || ist !== soll) throw new Error(`--ohne-bau: ${name} in release/ ${ist ? "ist nicht das Paket aus dem Nachweis" : "fehlt"}. Ohne --ohne-bau neu bauen.`);
  }
}

async function main() {
  const o = argumente(process.argv.slice(2));
  if (o.hilfe) {
    console.log(kopfText(fileURLToPath(import.meta.url)));
    return;
  }
  const pkg = JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));
  const version = pkg.version;
  const release = join(FORMWERK, "release");
  // Fehlt der Archivordner, schon vor dem Bauen Bescheid sagen (archiviert wird erst am Ende)
  const archiv = archivZiel(o);
  if (!archiv && !o["ohne-archiv"]) console.log(`▸ Ohne Archivordner (${OHNE_ARCHIV}) – am Ende wird nicht archiviert`);
  if (!o["ohne-bau"]) {
    if (kernBauen()) schritt("build:kern", "npm", ["run", "build:kern"]);
    else console.log("▸ build:kern übersprungen (../native/build ist ein Symlink)");
  }
  // Der Kern fürs Paket passt zu den Quellen – auch mit --ohne-bau (ein fertiger Bau wird sonst ungeprüft verpackt)
  const kern = kernFuersPaket();
  console.log(`▸ nativer Kern ${kern.kennung.slice(0, 12)} passt zu den Quellen`);
  if (o["ohne-bau"]) {
    paketeAusDiesemKern({ release, version, kennung: kern.kennung, namen: [appImageName(version), paketName(version)] });
    console.log("▸ die Pakete in release/ stammen aus diesem Kern (kern-kennung.json)");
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
  if (!archiv) {
    console.log(`\n▸ Archivordner übersprungen: ${OHNE_ARCHIV} – die Pakete bleiben in release/`);
    return;
  }
  console.log("\n▸ Archivordner");
  const a = await archivAnlegen({ version, release, archiv, ordner: o.ordner, neu: o.neu, ersetzt: o.ersetzt, ueberschreiben: !!o.ueberschreiben });
  for (const [n, hex] of a.dateien) console.log(`  ${hex.slice(0, 16)}…  ${n}`);
  console.log(`✓ ${a.ziel} (${a.dateien.length} Dateien, SHA256SUMS geprüft)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`release: ${e.message}`);
    process.exit(1);
  });
}
