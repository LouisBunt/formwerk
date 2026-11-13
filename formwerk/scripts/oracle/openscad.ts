// OpenSCAD als zweiter, unabhängiger Kern der Referenzteile-Prüfung: teil.scad eines Falls (aus seiner Form erzeugt)
// mit CGAL zu STL rendern – in einen Zwischenspeicher im Temp-Ordner (Schlüssel: SHA-256 von Version und Text), damit
// nur geänderte Fälle neu rechnen. Ohne openscad (CI) meldet verfuegbar() null und die Prüfung überspringt diesen Teil.
// OpenSCAD 2021.01 schreibt ASCII-STL; gelesen wird es mit src/import/stl.ts (netzmass.ts).

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface OpenScad {
  befehl: string;
  version: string;
}

/** openscad suchen (FORMWERK_OPENSCAD oder PATH) – null, wenn es fehlt oder nicht startet. */
export function openscadSuchen(): OpenScad | null {
  const befehl = process.env.FORMWERK_OPENSCAD || "openscad";
  try {
    const r = spawnSync(befehl, ["--version"], { encoding: "utf8", timeout: 20000 });
    if (r.error || r.status !== 0) return null;
    const version = `${r.stdout}${r.stderr}`.match(/OpenSCAD version (\S+)/)?.[1];
    return version ? { befehl, version } : null;
  } catch {
    return null;
  }
}

export const cacheOrdner = () => process.env.FORMWERK_ORACLE_CACHE || join(tmpdir(), "formwerk-oracle-openscad");

export interface ScadErgebnis {
  stl: string | null;
  ms: number;
  ausCache: boolean;
  fehler?: string;
}

/** teil.scad rendern (oder aus dem Zwischenspeicher holen). Wirft nie – Fehler stehen im Ergebnis. */
export async function scadRendern(os: OpenScad, scadDatei: string, zeitlimitMs = 300_000): Promise<ScadErgebnis> {
  const t0 = performance.now();
  const text = readFileSync(scadDatei, "utf8");
  const schluessel = createHash("sha256").update(`${os.version}\n${text}`).digest("hex").slice(0, 24);
  const ordner = cacheOrdner();
  mkdirSync(ordner, { recursive: true });
  const ziel = join(ordner, `${schluessel}.stl`);
  if (existsSync(ziel)) return { stl: ziel, ms: Math.round(performance.now() - t0), ausCache: true };
  const zwischen = join(ordner, `${schluessel}.${process.pid}.stl`);
  const fehler = await new Promise<string | null>((fertig) => {
    let err = "";
    const p = spawn(os.befehl, ["-o", zwischen, scadDatei], { stdio: ["ignore", "ignore", "pipe"] });
    const uhr = setTimeout(() => p.kill("SIGKILL"), zeitlimitMs);
    p.stderr.on("data", (d) => (err = (err + String(d)).slice(-4000)));
    p.on("error", (e) => (clearTimeout(uhr), fertig(e.message)));
    p.on("close", (code, signal) => {
      clearTimeout(uhr);
      if (code === 0 && existsSync(zwischen)) return fertig(null);
      fertig(signal ? `abgebrochen (${signal}, Zeitlimit ${zeitlimitMs / 1000} s)` : `Exit ${code}: ${err.trim().split("\n").slice(-3).join(" | ")}`);
    });
  });
  if (fehler) {
    rmSync(zwischen, { force: true });
    return { stl: null, ms: Math.round(performance.now() - t0), ausCache: false, fehler };
  }
  renameSync(zwischen, ziel);
  return { stl: ziel, ms: Math.round(performance.now() - t0), ausCache: false };
}
