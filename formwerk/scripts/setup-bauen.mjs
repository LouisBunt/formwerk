#!/usr/bin/env node
// Baut den Setup-Installer Formwerk-Setup-<version>.run (eine Datei, selbstentpackend) aus dem, was `npm run paket`
// in release/ ablegt:
//   Kopf  = scripts/setup/formwerk-setup.sh mit Version, Größe und SHA-256 der Nutzlast (und seiner eigenen Länge)
//   Nutzlast = tar (unkomprimiert – AppImage und pacman-Paket sind schon gepackt) mit nutzlast/:
//     Formwerk-<v>.AppImage, formwerk-<v>-x86_64.pacman, icons/<NxN>.png, formwerk.desktop,
//     formwerk-deinstallieren.desktop, formwerk-mime.xml (Dateityp .fwplugin), fern/formwerk-cli.mjs, lizenzen/
//     (HINWEISE.txt, NOTICE, SolidCraft, OpenCascade, DRITTANBIETER.txt aus npm run lizenzen, Electron, Chromium
//     gzip-gepackt), VERSION
// Das Setup prüft Größe und SHA-256 der Nutzlast, bevor es irgendetwas davon benutzt.
//
//   npm run setup [-- --version 0.96] [--release release] [--ausgabe release]
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");
export const KOPF_VORLAGE = join(HIER, "setup", "formwerk-setup.sh");
export const setupName = (v) => `Formwerk-Setup-${v}.run`;
const PLATZHALTER_KOPF = "@@KOPF_BYTES@@"; // 14 Zeichen – die Zahl wird rechts mit Leerzeichen aufgefüllt

async function sha256Datei(datei) {
  const h = createHash("sha256");
  for await (const stueck of createReadStream(datei)) h.update(stueck);
  return h.digest("hex");
}

// Plugin-Pakete (*.fwplugin, Zip): eigener Dateityp, damit ein Doppelklick im Dateimanager Formwerk startet – das
// installiert nach Rückfrage (electron/startdatei.cjs pluginsAusArgv). Unterart von application/zip: prüft ein
// Dateimanager zusätzlich den Inhalt (Zip-Kennung), passt der Typ trotzdem zur Endung. Das Setup legt die XML nach
// ~/.local/share/mime/packages/formwerk.xml; das pacman-Paket bekommt seine von electron-builder aus
// build.linux.fileAssociations in package.json (gleicher Typ, gleiche Endung – installer-test.ts prüft das).
export const PLUGIN_MIME = "application/x-formwerk-plugin";
export const PLUGIN_ENDUNG = "fwplugin";
export const MIME_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">',
  `  <mime-type type="${PLUGIN_MIME}">`,
  "    <comment>Formwerk-Plugin</comment>",
  '    <comment xml:lang="de">Formwerk-Plugin</comment>',
  '    <sub-class-of type="application/zip"/>',
  '    <generic-icon name="package-x-generic"/>',
  `    <glob pattern="*.${PLUGIN_ENDUNG}"/>`,
  "  </mime-type>",
  "</mime-info>",
  "",
].join("\n");

// Desktop-Einträge (Exec setzt das Setup beim Installieren ein: @EXEC@ = Starter in ~/.local/bin). Projekte sind
// 3MF-Dateien (model/3mf, Typ aus shared-mime-info), Plugin-Pakete .fwplugin (PLUGIN_MIME, MIME_XML) – %F gibt dem
// Starter lokale Pfade (electron/startdatei.cjs)
export function desktopText(pkg) {
  const e = pkg.build?.linux?.desktop?.entry ?? {};
  const wm = String(pkg.desktopName ?? "formwerk.desktop").replace(/\.desktop$/, "");
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${pkg.productName ?? "Formwerk"}`,
    `GenericName=${e.GenericName ?? "3D-CAD"}`,
    `Comment=${e.Comment ?? "CAD für den 3D-Druck"}`,
    "Exec=@EXEC@ %F",
    "Icon=formwerk",
    "Terminal=false",
    "Categories=Graphics;3DGraphics;Engineering;",
    `Keywords=${e.Keywords ?? "CAD;3D;"}`,
    `MimeType=model/3mf;${PLUGIN_MIME};`,
    // KDE: niedriger als die übliche 1 – ein Slicer bleibt Standard für .3mf, Formwerk steht unter „Öffnen mit“. Für
    // .fwplugin ist Formwerk ohnehin das einzige direkt zugeordnete Programm (Zip-Programme nur über die Oberart)
    "InitialPreference=0",
    `StartupWMClass=${wm}`,
    "StartupNotify=true",
    "",
  ].join("\n");
}
export const DEINSTALLIEREN_DESKTOP = [
  "[Desktop Entry]",
  "Type=Application",
  "Name=Formwerk deinstallieren",
  "Comment=Entfernt Formwerk (Installation „Für mich“) – Einstellungen und Projekte bleiben",
  "Exec=@EXEC@",
  "Icon=formwerk",
  "Terminal=false",
  "Categories=System;",
  "",
].join("\n");
export function hinweiseText(version, dateien) {
  return `Formwerk ${version} – Lizenzhinweise
${"=".repeat(28 + version.length)}

Formwerk ist ein CAD für den 3D-Druck. Dieses Setup installiert das Programm unverändert so, wie es gebaut
wurde; es gibt keine Nutzungsbedingungen zu bestätigen – hier steht nur, was Dritter darin steckt und unter welcher
Lizenz.

Enthalten (Volltexte nach der Installation in ~/.local/opt/Formwerk/lizenzen/):
  • Electron (MIT) und Chromium (BSD-3-Clause und weitere) – LICENSE.electron.txt,
    LICENSES.chromium.html.gz (gepackt; lesen mit „zcat … | less“ oder entpacken und im Browser öffnen)
  • OpenCascade Technology 7.9 (LGPL-2.1 mit OCCT-Ausnahme 1.0, https://dev.opencascade.org) – als eigene,
    austauschbare Bibliotheken (libTK*); Lizenztexte und Quelle in opencascade/
  • SolidCraft 0.23.1 (MIT OR Apache-2.0) – Skizzenlöser unverändert, dazu Ideen und kleine Teile;
    siehe NOTICE und solidcraft/
  • npm-Bausteine wie three.js, three-mesh-bvh, replicad, replicad-opencascadejs (LGPL-2.1), manifold-3d,
    clipper2-ts, Preact, zod, Schriften (OFL-1.1) – alle mit Lizenztext in DRITTANBIETER.txt
  • Rust-Bausteine des Skizzenlösers (serde, wasm-bindgen, ttf-parser u. a.) und die nativen Abhängigkeiten des
    Kerns (node-addon-api, nlohmann_json) – mit Lizenztext in DRITTANBIETER-RUST-NATIV.txt

Was ins Programm übernommen wurde, steht einzeln in NOTICE.

Dateien:
${dateien.map((d) => `  ${d}`).join("\n")}
`;
}

// Kopf mit allen Werten; KOPF_BYTES ist seine eigene Länge in Bytes (Platzhalter fester Breite)
// Testhaken-Block (# >>> TESTHAKEN … # <<< TESTHAKEN) bleibt nur mit testhaken: true (Tests) – das Release-Setup hat ihn nicht
export function testhakenEntfernen(vorlage) {
  const a = vorlage.indexOf("\n# >>> TESTHAKEN");
  const e = vorlage.indexOf("\n# <<< TESTHAKEN");
  if (a < 0 || e < a) throw new Error("Setup-Vorlage: Testhaken-Markierungen fehlen");
  return vorlage.slice(0, a + 1) + vorlage.slice(vorlage.indexOf("\n", e + 1) + 1);
}
export function kopfBauen(vorlage, { version, sha256, bytes, paketSha256 = "0".repeat(64), testhaken = false }) {
  if (!testhaken) vorlage = testhakenEntfernen(vorlage);
  for (const p of ["@@VERSION@@", "@@NUTZLAST_SHA256@@", "@@NUTZLAST_BYTES@@", "@@PAKET_SHA256@@", PLATZHALTER_KOPF])
    if (vorlage.split(p).length !== 2) throw new Error(`Setup-Vorlage: ${p} muss genau einmal vorkommen`);
  if (!/^[0-9a-f]{64}$/.test(paketSha256)) throw new Error("Paket-Prüfsumme ungültig");
  let kopf = vorlage.replace("@@VERSION@@", version).replace("@@NUTZLAST_SHA256@@", sha256).replace("@@NUTZLAST_BYTES@@", String(bytes)).replace("@@PAKET_SHA256@@", paketSha256);
  if (!kopf.endsWith("\n")) kopf += "\n";
  const laenge = Buffer.byteLength(kopf);
  const zahl = String(laenge);
  if (zahl.length > PLATZHALTER_KOPF.length) throw new Error("Setup-Kopf zu lang");
  kopf = kopf.replace(PLATZHALTER_KOPF, zahl.padEnd(PLATZHALTER_KOPF.length, " "));
  if (Buffer.byteLength(kopf) !== laenge) throw new Error("Setup-Kopf: Länge hat sich verschoben");
  return kopf;
}

// o: { version, release, ausgabe?, appimage?, paket?, fern?, icons?, lizenzen?: [[ziel, quelle, "gzip"?]], pkg?, arbeit?,
//      testhaken? (nur Tests: FORMWERK_SETUP_*-Haken im Kopf lassen) }
// Rückgabe: { datei, bytes, sha256 (der .run-Datei), nutzlast: { bytes, sha256 } }
export async function setupBauen(o) {
  const version = o.version;
  if (!/^\d+(\.\d+){0,3}$/.test(version ?? "")) throw new Error(`Ungültige Version: ${version}`);
  const release = resolve(o.release);
  const pkg = o.pkg ?? JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));
  const appimage = o.appimage ?? join(release, `Formwerk-${version}.AppImage`);
  const paket = o.paket ?? join(release, `formwerk-${version}-x86_64.pacman`);
  const fern = o.fern ?? join(FORMWERK, "dist-fern", "formwerk-cli.mjs");
  const icons = o.icons ?? join(FORMWERK, "build", "icons");
  for (const [was, p] of [["AppImage", appimage], ["pacman-Paket", paket], ["CLI-Bündel (npm run build:fern)", fern], ["Icons", icons]])
    if (!existsSync(p)) throw new Error(`${was} fehlt: ${p} – erst npm run paket`);
  const unpacked = join(release, "linux-unpacked");
  const lizenzen = o.lizenzen ?? [
    ["NOTICE", join(FORMWERK, "NOTICE")],
    ["solidcraft/LICENSE-MIT", join(FORMWERK, "..", "drittanbieter", "solidcraft", "LICENSE-MIT")],
    ["solidcraft/LICENSE-APACHE", join(FORMWERK, "..", "drittanbieter", "solidcraft", "LICENSE-APACHE")],
    ["solidcraft/NOTICE", join(FORMWERK, "..", "drittanbieter", "solidcraft", "NOTICE")],
    ["opencascade/LICENSE_LGPL_21.txt", join(FORMWERK, "..", "drittanbieter", "opencascade", "LICENSE_LGPL_21.txt")],
    ["opencascade/OCCT_LGPL_EXCEPTION.txt", join(FORMWERK, "..", "drittanbieter", "opencascade", "OCCT_LGPL_EXCEPTION.txt")],
    ["opencascade/NOTICE", join(FORMWERK, "..", "drittanbieter", "opencascade", "NOTICE")],
    ["DRITTANBIETER.txt", join(FORMWERK, "dist-lizenzen", "DRITTANBIETER.txt")],
    ["DRITTANBIETER-RUST-NATIV.txt", join(FORMWERK, "..", "drittanbieter", "DRITTANBIETER-RUST-NATIV.txt")],
    ["LICENSE.electron.txt", join(unpacked, "LICENSE.electron.txt")],
    // 20 MB HTML, gzip-gepackt rund ein Zehntel
    ["LICENSES.chromium.html.gz", join(unpacked, "LICENSES.chromium.html"), "gzip"],
  ];
  for (const [n, p] of lizenzen) if (!existsSync(p)) throw new Error(`Lizenzdatei ${n} fehlt: ${p}${n === "DRITTANBIETER.txt" ? " – erst npm run lizenzen" : ""}`);
  const ausgabe = resolve(o.ausgabe ?? release);
  await mkdir(ausgabe, { recursive: true });

  const arbeit = await mkdtemp(join(o.arbeit ?? tmpdir(), "formwerk-setup-bau-"));
  try {
    const nl = join(arbeit, "nutzlast");
    await mkdir(join(nl, "icons"), { recursive: true });
    await mkdir(join(nl, "fern"));
    await mkdir(join(nl, "lizenzen", "solidcraft"), { recursive: true });
    // Große Dateien nur verlinken – tar -h liest durch
    await symlink(resolve(appimage), join(nl, `Formwerk-${version}.AppImage`));
    await symlink(resolve(paket), join(nl, `formwerk-${version}-x86_64.pacman`));
    await copyFile(fern, join(nl, "fern", "formwerk-cli.mjs"));
    const pngs = readdirSync(icons).filter((n) => /^\d+x\d+\.png$/.test(n));
    if (!pngs.length) throw new Error(`Keine Icons <N>x<N>.png in ${icons}`);
    for (const n of pngs) await copyFile(join(icons, n), join(nl, "icons", n));
    for (const [n, p, art] of lizenzen) {
      await mkdir(dirname(join(nl, "lizenzen", n)), { recursive: true });
      if (art === "gzip") await writeFile(join(nl, "lizenzen", n), gzipSync(readFileSync(p), { level: 9 }));
      else await copyFile(p, join(nl, "lizenzen", n));
    }
    await writeFile(join(nl, "lizenzen", "HINWEISE.txt"), hinweiseText(version, ["HINWEISE.txt", ...lizenzen.map(([n]) => n)]));
    await writeFile(join(nl, "formwerk.desktop"), desktopText(pkg));
    await writeFile(join(nl, "formwerk-deinstallieren.desktop"), DEINSTALLIEREN_DESKTOP);
    await writeFile(join(nl, "formwerk-mime.xml"), MIME_XML);
    await writeFile(join(nl, "VERSION"), `${version}\n`);

    const tar = join(arbeit, "nutzlast.tar");
    execFileSync("tar", ["-c", "-h", "--hard-dereference", "-f", tar, "--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--format=gnu", "-C", arbeit, "nutzlast"], { stdio: ["ignore", "ignore", "pipe"] });
    const nBytes = (await stat(tar)).size;
    const nSha = await sha256Datei(tar);
    const kopf = kopfBauen(readFileSync(o.vorlage ?? KOPF_VORLAGE, "utf8"), { version, sha256: nSha, bytes: nBytes, paketSha256: await sha256Datei(paket), testhaken: !!o.testhaken });

    const datei = join(ausgabe, setupName(version));
    const teil = `${datei}.teil`;
    const aus = createWriteStream(teil, { mode: 0o755 });
    aus.write(kopf);
    await pipeline(createReadStream(tar), aus);
    await chmod(teil, 0o755);
    await rename(teil, datei);
    return { datei, bytes: (await stat(datei)).size, sha256: await sha256Datei(datei), nutzlast: { bytes: nBytes, sha256: nSha }, kopfBytes: Buffer.byteLength(kopf) };
  } finally {
    await rm(arbeit, { recursive: true, force: true });
  }
}

function argumente(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--") || i + 1 >= argv.length) throw new Error(`Argument: ${a}`);
    o[a.slice(2)] = argv[++i];
  }
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = argumente(process.argv.slice(2));
    const pkg = JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));
    const r = await setupBauen({ version: o.version ?? pkg.version, release: o.release ?? join(FORMWERK, "release"), ausgabe: o.ausgabe });
    console.log(`✓ ${r.datei} (${(r.bytes / 1024 / 1024).toFixed(1)} MB, Nutzlast ${r.nutzlast.sha256.slice(0, 16)}…)`);
  } catch (e) {
    console.error(`setup-bauen: ${e.message}`);
    process.exit(1);
  }
}
