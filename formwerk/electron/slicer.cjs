// „Im Slicer öffnen“ (1.0): Slicer finden und mit der 3MF starten. Gesucht wird in dieser Reihenfolge – erst der gewählte
// (src/daten/slicer.ts, Standard OrcaSlicer), dann die übrigen, zuletzt das Standardprogramm für .3mf:
//   PATH (which), Flatpak, dann lose AppImages nur aus ~/Applications, ~/.local/bin und ~/.local/opt (eine Ebene
//   tief; die neueste gewinnt) – nie aus ~/Downloads o. Ä., wo jedes Programm eine Datei ablegen kann.
//   „eigen“: ein Programm mit absolutem Pfad (ausführbare Datei), gewählt im nativen Dialog.
// Gestartet wird ohne Shell (spawn, detached), die Datei ist das einzige Argument. PATH wird ohne Kindprozess durchsucht,
// `flatpak info` läuft mit Zeitlimit, damit ein hängendes flatpak den Hauptprozess nicht blockiert.
"use strict";
const { tr } = require("./sprache.cjs");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

// wahl → [Name, Befehle im PATH, AppImage-Muster, Flatpak-Ids]
const SLICER = {
  orca: ["OrcaSlicer", ["orca-slicer", "OrcaSlicer", "orcaslicer"], /^orca[-_ ]?slicer.*\.appimage$/i, ["io.github.softfever.OrcaSlicer", "com.orcaslicer.OrcaSlicer"]],
  prusa: ["PrusaSlicer", ["prusa-slicer", "PrusaSlicer"], /^prusa[-_ ]?slicer.*\.appimage$/i, ["com.prusa3d.PrusaSlicer"]],
  bambu: [tr("Bambu Studio"), ["bambu-studio", "BambuStudio"], /^bambu[-_ ]?studio.*\.appimage$/i, ["com.bambulab.BambuStudio"]],
  cura: [tr("Cura"), ["cura", "UltiMaker-Cura"], /^ultimaker[-_ ]?cura.*\.appimage$/i, ["com.ultimaker.cura"]],
};
const REIHE = ["orca", "prusa", "bambu", "cura"];
const WAHL = new Set([...REIHE, "eigen", "system"]);
const ZEITLIMIT_MS = 3000; // flatpak info

// Wie `which`, aber ohne Kindprozess: die absoluten Ordner aus PATH der Reihe nach
function befehlDa(name, pfad = process.env.PATH ?? "") {
  for (const o of pfad.split(path.delimiter)) {
    if (!o || !path.isAbsolute(o)) continue;
    const p = path.join(o, name);
    if (ausfuehrbar(p)) return p;
  }
  return null;
}

function flatpakDa(id) {
  try {
    execFileSync("flatpak", ["info", id], { stdio: "ignore", timeout: ZEITLIMIT_MS, killSignal: "SIGKILL" });
    return true;
  } catch {
    return false;
  }
}

function ausfuehrbar(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Lose AppImages nur in festen Programmordnern (nicht rekursiv; ~/.local/opt eine Ebene tief) – die zuletzt geänderte
// gewinnt. Bewusst nicht ~/Downloads, ~/bin, /tmp: dort landen Dateien, ohne dass der Nutzer sie „installiert“ hat.
const APPIMAGE_ORDNER = (heim) => [[path.join(heim, "Applications"), 0], [path.join(heim, ".local", "bin"), 0], [path.join(heim, ".local", "opt"), 1]];
function appImageSuchen(muster, heim = os.homedir()) {
  const funde = [];
  const ansehen = (o, tiefe) => {
    let namen;
    try {
      namen = fs.readdirSync(o, { withFileTypes: true });
    } catch {
      return;
    }
    for (const n of namen) {
      const p = path.join(o, n.name);
      if (n.isFile() && muster.test(n.name) && ausfuehrbar(p)) {
        try {
          funde.push({ p, zeit: fs.statSync(p).mtimeMs });
        } catch {
          /* inzwischen weg */
        }
      } else if (n.isDirectory() && tiefe > 0) ansehen(p, tiefe - 1);
    }
  };
  for (const [o, tiefe] of APPIMAGE_ORDNER(heim)) ansehen(o, tiefe);
  funde.sort((a, b) => b.zeit - a.zeit);
  return funde[0]?.p ?? null;
}

// Wie ein Slicer startet: { name, befehl, args, wo } oder null
function finden(wahl, o = {}) {
  const s = SLICER[wahl];
  if (!s) return null;
  const [name, befehle, muster, flatpaks] = s;
  for (const b of befehle) {
    const p = (o.befehlDa ?? befehlDa)(b);
    if (p) return { name, befehl: p, args: [], wo: p };
  }
  // Flatpak vor losen AppImages: installiert und von flatpak verwaltet
  for (const id of flatpaks) if ((o.flatpakDa ?? flatpakDa)(id)) return { name, befehl: "flatpak", args: ["run", id], wo: tr`Flatpak ${id}` };
  const bild = (o.appImageSuchen ?? appImageSuchen)(muster);
  if (bild) return { name, befehl: bild, args: [], wo: bild };
  return null;
}

// Für die Einstellungen: was „Im Slicer öffnen“ mit dieser Wahl starten würde
function slicerFinden(wahl, pfad) {
  if (!WAHL.has(wahl)) wahl = "orca";
  if (wahl === "system") return { name: tr("Standardprogramm"), wo: tr("Standardprogramm für .3mf") };
  if (wahl === "eigen") return pfadGueltig(pfad) ? { name: path.basename(pfad), wo: pfad } : null;
  return finden(wahl);
}

const pfadGueltig = (pfad) => typeof pfad === "string" && pfad.length > 1 && pfad.length < 4096 && path.isAbsolute(pfad) && ausfuehrbar(pfad);

// Erst nach dem „spawn“-Ereignis Erfolg melden – ein „error“ (z. B. fehlender Interpreter) ginge sonst
// unbehandelt durch und könnte den Hauptprozess beenden
function starten(befehl, args) {
  return new Promise((erfuellen, ablehnen) => {
    const p = spawn(befehl, args, { detached: true, stdio: "ignore" });
    p.once("error", ablehnen);
    p.once("spawn", () => {
      p.unref();
      erfuellen();
    });
  });
}

// Startet den Slicer mit der Datei; Rückgabe: Name des gestarteten Programms („OrcaSlicer“, „Standardprogramm“)
async function slicerStarten(datei, einstellung, { protokoll = () => {}, oeffnen } = {}) {
  const wahl = WAHL.has(einstellung?.wahl) ? einstellung.wahl : "orca";
  const versuche = [];
  if (wahl === "eigen") {
    if (pfadGueltig(einstellung?.pfad)) versuche.push({ name: path.basename(einstellung.pfad), befehl: einstellung.pfad, args: [] });
    else protokoll("[slicer] eigenes Programm fehlt oder ist nicht ausführbar:", String(einstellung?.pfad ?? ""));
  }
  if (wahl !== "system") for (const w of [wahl, ...REIHE.filter((x) => x !== wahl)]) {
    const f = finden(w);
    if (f) versuche.push(f);
  }
  for (const v of versuche) {
    try {
      await starten(v.befehl, [...v.args, datei]);
      return v.name;
    } catch (e) {
      protokoll("[slicer]", v.name, "ließ sich nicht starten:", e.message);
    }
  }
  const fehler = oeffnen ? await oeffnen(datei) : tr("kein Standardprogramm");
  if (fehler) throw new Error(tr`Kein Slicer gefunden (${fehler}). Die Datei liegt unter ${datei}`);
  return tr("Standardprogramm");
}

module.exports = { REIHE, SLICER, ZEITLIMIT_MS, APPIMAGE_ORDNER, appImageSuchen, befehlDa, flatpakDa, finden, pfadGueltig, slicerFinden, slicerStarten };
