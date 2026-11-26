#!/usr/bin/env node
// Legt nach `npm run paket` den Versionsordner im Archiv an – so, wie ihn der Auto-Updater (electron/updater.cjs) liest:
//   <archiv>/Formwerk <version>/  formwerk-<version>-x86_64.pacman  Formwerk-<version>.AppImage  installieren.sh
//                                 Formwerk-Setup-<version>.run (wenn gebaut, npm run setup)
//                                 NEU.txt (mit --neu)  SHA256SUMS (immer, über alle Dateien, Format von sha256sum)
// Danach liest es jede Datei noch einmal und prüft sie gegen SHA256SUMS (sha256sum -c geht genauso).
//
//   npm run archiv -- --archiv <ordner> --neu "Auto-Updater, Projektformat-Prüfung" [--ersetzt 0.95]
//                     [--ordner "Formwerk 0.96"] [--installieren eigenes.sh] [--release release] [--version 0.96]
//                     [--ueberschreiben]
// Den Archivordner gibt es nur ausdrücklich: --archiv <ordner> oder die Umgebungsvariable FORMWERK_ARCHIV (der
// Schalter gewinnt, ~/ wird aufgelöst). Eine Vorgabe gibt es nicht – ohne beides legt das Skript nichts an (Rückgabe 1).
// Ohne --installieren entsteht ein installieren.sh nach dem gewohnten Muster (Kopf mit „Neu: …“, prüft SHA256SUMS,
// beendet Formwerk, sudo pacman -U). Ein vorhandener Ordner wird nur mit --ueberschreiben ergänzt/ersetzt.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));

// Archivordner: --archiv <ordner>, sonst FORMWERK_ARCHIV aus der Umgebung; leer oder ohne beides → null (nicht archivieren)
export function archivZiel(o = {}, umgebung = process.env) {
  for (const roh of [o.archiv, umgebung.FORMWERK_ARCHIV]) if (typeof roh === "string" && roh.trim()) return roh;
  return null;
}
// Kopfkommentar eines Skripts (alle //-Zeilen nach der #!-Zeile) als Text für --hilfe
export function kopfText(datei) {
  const zeilen = readFileSync(datei, "utf8").split("\n").slice(1);
  const ende = zeilen.findIndex((z) => !z.startsWith("//"));
  return zeilen.slice(0, ende < 0 ? zeilen.length : ende).map((z) => z.replace(/^\/\/ ?/, "")).join("\n");
}

export const paketName = (v) => `formwerk-${v}-x86_64.pacman`;
export const appImageName = (v) => `Formwerk-${v}.AppImage`;
export const setupDateiName = (v) => `Formwerk-Setup-${v}.run`;
// 0.95.0 → „0.95“ nur auf Wunsch (--ordner); Vorgabe wie bisher „Formwerk <package.json-Version>“
export const ordnerName = (v) => `Formwerk ${v}`;

export const summenZeilen = (eintraege) => eintraege.map(([name, hex]) => `${hex}  ${name}\n`).join("");

export function installierenText({ version, ersetzt, neu, setup = false }) {
  const einzeilig = (t) => String(t).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const zeilen = ["#!/bin/sh", `# Installiert Formwerk ${version}${ersetzt ? ` (ersetzt ${einzeilig(ersetzt)})` : ""}. Ungespeichertes in Formwerk vorher sichern!`];
  if (neu) {
    // Kommentarzeilen um 110 Zeichen umbrechen
    let zeile = "# Neu:";
    for (const wort of einzeilig(neu).split(" ")) {
      if (zeile.length + wort.length + 1 > 110) (zeilen.push(zeile), (zeile = "#"));
      zeile += ` ${wort}`;
    }
    zeilen.push(zeile);
  }
  zeilen.push(
    "# OpenCascade (libTK*) liegt im Paket selbst. Formwerk 0.96+ kann dieses Paket auch selbst installieren (Hilfe → Nach Updates suchen).",
    ...(setup ? [`# Ohne Passwort nur für den eigenen Nutzer (~/.local): ${setupDateiName(version)} starten statt dieses Skripts.`] : []),
    'cd "$(dirname "$0")" || exit 1',
    'sha256sum -c --quiet SHA256SUMS || { echo "Prüfsumme stimmt nicht – Abbruch."; exit 1; }',
    "pkill -f /opt/Formwerk/formwerk 2>/dev/null",
    `sudo pacman -U --noconfirm ${paketName(version)} && echo "Fertig – Formwerk starten, oben in der Mitte steht „${version}“."`,
    "",
  );
  return zeilen.join("\n");
}

export async function sha256Datei(datei) {
  const h = createHash("sha256");
  for await (const stueck of createReadStream(datei)) h.update(stueck);
  return h.digest("hex");
}

function argumente(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`Unbekanntes Argument: ${a}`);
    const k = a.slice(2);
    if (k === "ueberschreiben" || k === "hilfe") o[k] = true;
    else if (i + 1 < argv.length) o[k] = argv[++i];
    else throw new Error(`${a} braucht einen Wert`);
  }
  return o;
}
const heim = (p) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

// Legt den Versionsordner an; Rückgabe: { ziel, dateien: [[name, hex]] }. Nur schreibend im Zielordner.
export async function archivAnlegen(o) {
  const version = o.version;
  if (typeof o.archiv !== "string" || !o.archiv.trim()) throw new Error("Kein Archivordner angegeben (--archiv <ordner> oder FORMWERK_ARCHIV)");
  if (!/^\d+(\.\d+){0,3}$/.test(version ?? "")) throw new Error(`Ungültige Version: ${version}`);
  const release = resolve(o.release);
  const ordner = o.ordner ?? ordnerName(version);
  if (!/^Formwerk \S+( .{1,80})?$/.test(ordner) || ordner.includes("/")) throw new Error(`Ordnername „${ordner}“: erwartet „Formwerk <Version>[ Zusatz]“`);
  const ziel = join(resolve(heim(o.archiv)), ordner);
  const paket = join(release, paketName(version));
  if (!existsSync(paket)) throw new Error(`${paket} fehlt – erst npm run paket`);
  const appimage = join(release, appImageName(version));
  if (existsSync(ziel) && !o.ueberschreiben) throw new Error(`${ziel} gibt es schon – mit --ueberschreiben ersetzen`);
  await mkdir(ziel, { recursive: true });

  const kopieren = async (von, name) => {
    const tmp = join(ziel, `.${name}.teil`);
    await copyFile(von, tmp);
    await rename(tmp, join(ziel, name));
  };
  await kopieren(paket, paketName(version));
  if (existsSync(appimage)) {
    await kopieren(appimage, appImageName(version));
    await chmod(join(ziel, appImageName(version)), 0o755);
  }
  const setup = join(release, setupDateiName(version));
  if (existsSync(setup)) {
    await kopieren(setup, setupDateiName(version));
    await chmod(join(ziel, setupDateiName(version)), 0o755);
  }
  const skript = join(ziel, "installieren.sh");
  if (o.installieren) await writeFile(skript, await readFile(resolve(o.installieren)));
  else await writeFile(skript, installierenText({ version, ersetzt: o.ersetzt, neu: o.neu, setup: existsSync(setup) }));
  await chmod(skript, 0o755);
  if (o.neu) await writeFile(join(ziel, "NEU.txt"), `${String(o.neu).trim()}\n`);

  // SHA256SUMS über alle Dateien des Ordners (ohne sich selbst), sortiert
  const namen = (await readdir(ziel, { withFileTypes: true })).filter((d) => d.isFile() && d.name !== "SHA256SUMS" && !d.name.startsWith(".")).map((d) => d.name).sort();
  const dateien = [];
  for (const n of namen) dateien.push([n, await sha256Datei(join(ziel, n))]);
  await writeFile(join(ziel, "SHA256SUMS"), summenZeilen(dateien));
  // Gegenprobe: alles noch einmal lesen
  for (const [n, hex] of dateien) if ((await sha256Datei(join(ziel, n))) !== hex) throw new Error(`Gegenprobe: ${n} weicht ab`);
  return { ziel, dateien };
}

async function main() {
  const o = argumente(process.argv.slice(2));
  if (o.hilfe) {
    console.log(kopfText(fileURLToPath(import.meta.url)));
    return;
  }
  const archiv = archivZiel(o);
  if (!archiv) throw new Error("kein Archivordner – --archiv <ordner> angeben oder FORMWERK_ARCHIV setzen. Nichts angelegt.");
  const pkg = JSON.parse(readFileSync(join(HIER, "..", "package.json"), "utf8"));
  const r = await archivAnlegen({ version: o.version ?? pkg.version, release: o.release ?? join(HIER, "..", "release"), archiv, ordner: o.ordner, neu: o.neu, ersetzt: o.ersetzt, installieren: o.installieren, ueberschreiben: !!o.ueberschreiben });
  for (const [n, hex] of r.dateien) console.log(`${hex.slice(0, 16)}…  ${n}${/\.(pacman|AppImage|run)$/.test(n) ? ` (${((await stat(join(r.ziel, n))).size / 1024 / 1024).toFixed(1)} MB)` : ""}`);
  console.log(`✓ ${r.ziel} mit SHA256SUMS (${r.dateien.length} Dateien)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`archiv-paket: ${e.message}`);
    process.exit(1);
  });
}
