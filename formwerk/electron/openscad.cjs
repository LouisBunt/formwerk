// OpenSCAD im Hauptprozess: eine .scad-Datei mit dem installierten OpenSCAD nach STL (binär) rendern – mit
// Zeitlimit, Fortschritt (Zeilen von stderr) und Abbruch. Erzeugt die Datei nur 2D-Geometrie, wird sie stattdessen als
// SVG gerendert (dann Kurven). Rein Node (child_process), damit scripts/import2-test.ts sie ohne Electron prüfen kann.
// Fehlt OpenSCAD: Fehler mit Code „openscad_fehlt“ und Installationshinweis.
"use strict";
const { tr } = require("./sprache.cjs");

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ZEITLIMIT_MS = 5 * 60_000;
const AUSGABE_MAX = 1024 * 1024 * 1024; // 1 GB STL ≈ 20 Mio. Dreiecke – mehr nimmt die Netz-API ohnehin nicht
const TEXT_MAX = 8 * 1024 * 1024;

const fehler = (text, code) => Object.assign(new Error(text), { code });

// Ausführbare Datei: FORMWERK_OPENSCAD, dann die üblichen Orte, dann PATH
// Nur absolute Orte (wie slicer.cjs): ein relativer PATH-Eintrag („.“, „bin“, leer) hinge vom Arbeitsordner ab – dort
// könnte eine fremde „openscad“ liegen. Gestartet wird immer der aufgelöste absolute Pfad.
function openscadFinden(umgebung = process.env) {
  const kandidaten = [umgebung.FORMWERK_OPENSCAD, "/usr/bin/openscad", "/usr/local/bin/openscad", "/usr/bin/openscad-nightly"];
  for (const ordner of (umgebung.PATH ?? "").split(path.delimiter)) if (ordner && path.isAbsolute(ordner)) kandidaten.push(path.join(ordner, "openscad"), path.join(ordner, "openscad-nightly"));
  if (process.platform === "win32") kandidaten.push("C:\\Program Files\\OpenSCAD\\openscad.exe", "C:\\Program Files\\OpenSCAD (Nightly)\\openscad.exe"); // sprache: fest
  for (const k of kandidaten) {
    if (!k || !path.isAbsolute(k)) continue;
    try {
      const echt = fs.realpathSync(k);
      const st = fs.statSync(echt);
      if (st.isFile()) {
        if (process.platform !== "win32") fs.accessSync(echt, fs.constants.X_OK);
        return echt;
      }
    } catch { /* nächster Kandidat */ }
  }
  return null;
}

const HINWEIS_FEHLT = process.platform === "win32"
  ? tr("OpenSCAD ist nicht installiert – von openscad.org installieren und Formwerk neu starten")
  : tr("OpenSCAD ist nicht installiert – z. B. „sudo pacman -S openscad“ (Arch und Ableger) bzw. „sudo apt install openscad“, dann erneut importieren");

/**
 * Rendert eine .scad-Datei. auftrag: { pfad?: absoluter Pfad (dann wirken use/include relativ dazu) | text?: Inhalt,
 * name?: Dateiname für Meldungen, zeitlimitMs?, signal?: AbortSignal, fortschritt?: (zeile) => void, programm? }.
 * Ergebnis { daten: Buffer, format: "stl" | "svg", meldungen: string[] } (meldungen: WARNING/ECHO aus OpenSCAD).
 */
async function openscadRendern(auftrag) {
  const programm = auftrag.programm ?? openscadFinden();
  if (!programm) throw fehler(HINWEIS_FEHLT, "openscad_fehlt");
  const ordner = await fsp.mkdtemp(path.join(os.tmpdir(), "formwerk-scad-"));
  try {
    let eingabe = auftrag.pfad;
    if (eingabe) {
      if (!path.isAbsolute(eingabe) || path.extname(eingabe).toLowerCase() !== ".scad") throw fehler(tr("OpenSCAD: Pfad muss absolut sein und auf .scad enden"), "ungueltige_eingabe");
      const st = await fsp.stat(eingabe).catch(() => null);
      if (!st?.isFile()) throw fehler(tr`OpenSCAD: ${eingabe} gibt es nicht`, "nicht_gefunden");
    } else {
      const text = typeof auftrag.text === "string" ? auftrag.text : "";
      if (!text.trim()) throw fehler(tr("OpenSCAD: leere Datei"), "ungueltige_eingabe");
      if (Buffer.byteLength(text) > TEXT_MAX) throw fehler(tr("OpenSCAD: Datei größer als 8 MB"), "ungueltige_eingabe");
      eingabe = path.join(ordner, "eingabe.scad");
      await fsp.writeFile(eingabe, text);
    }
    const meldungen = [];
    const lauf = async (ziel, format) => {
      const r = await ausfuehren(programm, ["-o", ziel, ...(format === "stl" ? ["--export-format", "binstl"] : []), eingabe], auftrag, meldungen);
      return r;
    };
    const stl = path.join(ordner, "ausgabe.stl");
    const r = await lauf(stl, "stl");
    if (r.code !== 0 || !fs.existsSync(stl)) {
      const text = r.fehlertext;
      if (/not a 3D object|Current top level object is not a 3D/i.test(text)) {
        const svg = path.join(ordner, "ausgabe.svg");
        const r2 = await lauf(svg, "svg");
        if (r2.code === 0 && fs.existsSync(svg)) return { daten: await lesen(svg), format: "svg", meldungen };
      }
      if (/top level object is empty|Current top level object is empty/i.test(text)) throw fehler(tr("OpenSCAD: die Datei erzeugt keine Geometrie"), "ungueltige_eingabe");
      const zeile = text.split("\n").map((z) => z.trim()).filter((z) => /ERROR|error/i.test(z)).slice(0, 3).join(" · ");
      throw fehler(tr`OpenSCAD meldet einen Fehler${zeile ? `: ${zeile}` : tr` (Exit ${r.code})`}`, "geometrie_fehlgeschlagen");
    }
    return { daten: await lesen(stl), format: "stl", meldungen };
  } finally {
    fsp.rm(ordner, { recursive: true, force: true }).catch(() => {});
  }
}

async function lesen(datei) {
  const st = await fsp.stat(datei);
  if (st.size > AUSGABE_MAX) throw fehler(tr("OpenSCAD: Ergebnis größer als 1 GB"), "zu_gross");
  if (st.size === 0) throw fehler(tr("OpenSCAD: die Datei erzeugt keine Geometrie"), "ungueltige_eingabe");
  return fsp.readFile(datei);
}

function ausfuehren(programm, args, auftrag, meldungen) {
  return new Promise((erfuellen, ablehnen) => {
    if (auftrag.signal?.aborted) return ablehnen(fehler(tr("OpenSCAD abgebrochen"), "abgebrochen"));
    const p = spawn(programm, args, { stdio: ["ignore", "pipe", "pipe"], cwd: auftrag.pfad ? path.dirname(auftrag.pfad) : undefined });
    let fehlertext = "";
    let rest = "";
    let ende = false;
    const zeile = (z) => {
      const t = z.trim();
      if (!t) return;
      if (/^(WARNING|ECHO|DEPRECATED)/.test(t) && meldungen.length < 50) meldungen.push(t.slice(0, 300));
      try { auftrag.fortschritt?.(t.slice(0, 300)); } catch { /* Fortschritt darf nicht stören */ }
    };
    const daten = (b) => {
      const s = b.toString("utf8");
      if (fehlertext.length < 64 * 1024) fehlertext += s;
      rest += s;
      const teile = rest.split(/\r?\n/);
      rest = teile.pop() ?? "";
      for (const z of teile) zeile(z);
    };
    p.stdout.on("data", daten);
    p.stderr.on("data", daten);
    const beenden = (grund) => {
      if (ende) return;
      try { p.kill("SIGTERM"); } catch { /* schon weg */ }
      setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* schon weg */ } }, 2000).unref?.();
      ende = true;
      ablehnen(grund);
    };
    const uhr = setTimeout(() => beenden(fehler(tr`OpenSCAD brauchte länger als ${Math.round((auftrag.zeitlimitMs ?? ZEITLIMIT_MS) / 1000)} s – abgebrochen`, "zeitlimit")), auftrag.zeitlimitMs ?? ZEITLIMIT_MS);
    const ab = () => beenden(fehler(tr("OpenSCAD abgebrochen"), "abgebrochen"));
    auftrag.signal?.addEventListener("abort", ab, { once: true });
    p.once("error", (e) => {
      clearTimeout(uhr);
      auftrag.signal?.removeEventListener("abort", ab);
      if (ende) return;
      ende = true;
      ablehnen(e.code === "ENOENT" ? fehler(HINWEIS_FEHLT, "openscad_fehlt") : e);
    });
    p.once("close", (code) => {
      clearTimeout(uhr);
      auftrag.signal?.removeEventListener("abort", ab);
      if (rest) zeile(rest);
      if (ende) return;
      ende = true;
      erfuellen({ code, fehlertext });
    });
  });
}

module.exports = { openscadFinden, openscadRendern, HINWEIS_FEHLT, ZEITLIMIT_MS };
