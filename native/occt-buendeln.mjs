// Legt die OpenCascade-Bibliotheken (libTK*), die das Addon braucht, neben das Addon nach <Release>/occt/ – so laufen
// AppImage und pacman-Paket auch ohne System-OpenCascade (sonst fiele Formwerk still auf den langsameren WASM-Kern).
// Das Addon sucht sie dort über DT_RPATH $ORIGIN/occt (CMakeLists.txt). Aufruf: node occt-buendeln.mjs [pfad/zum/addon.node]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const addon = resolve(process.argv[2] ?? join(import.meta.dirname, "build", "Release", "formwerk_native.node"));
const ziel = join(dirname(addon), "occt");
const ldd = () => execFileSync("ldd", [addon], { encoding: "utf8" });

// Erst aus dem System auflösen lassen: ohne den alten Ordner, sonst zeigte ldd auf die eigenen Kopien
rmSync(ziel, { recursive: true, force: true });
const libs = [...ldd().matchAll(/^\s*(libTK\S+)\s+=>\s+(\S+)/gm)].map(([, name, pfad]) => ({ name, pfad }));
if (!libs.length) throw new Error(`${addon}: keine libTK-Abhängigkeiten gefunden – OpenCascade installiert?`);
const fehlt = libs.filter((l) => l.pfad === "not");
if (fehlt.length) throw new Error(`Nicht gefunden: ${fehlt.map((l) => l.name).join(", ")}`);
mkdirSync(ziel, { recursive: true });
for (const l of libs) copyFileSync(realpathSync(l.pfad), join(ziel, l.name)); // unter dem SONAME, ohne Symlinks

// Gegenprobe: jetzt muss jede libTK aus dem eigenen Ordner kommen
const falsch = [...ldd().matchAll(/^\s*(libTK\S+)\s+=>\s+(\S+)/gm)].filter(([, , p]) => !p.startsWith(ziel));
if (falsch.length) throw new Error(`Nicht aus ${ziel} geladen: ${falsch.map(([, n, p]) => `${n} → ${p}`).join(", ")} (RPATH fehlt?)`);
console.log(`${libs.length} OpenCascade-Bibliotheken nach ${ziel} (${readdirSync(ziel).length} Dateien)`);
