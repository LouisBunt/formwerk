// Projekt aus der Befehlszeile öffnen (1.0; dazu .fwplugin-Pakete, docs/plugins.md#installieren): `formwerk teil.3mf`, Doppelklick im Dateimanager (Desktop-Eintrag
// Exec=… %F) und – läuft Formwerk schon – der zweite Start (second-instance mit argv und Arbeitsordner).
// Der Hauptprozess sucht in argv den Projektpfad und prüft ihn (existiert, normale Datei, Endung .3mf, kein Symlink,
// nicht in gesperrten Orten – pfadPruefen wie die Fernsteuerung). Die Oberfläche öffnet ihn dann über den Weg von
// „Zuletzt geöffnet“ (Nachfrage bei Ungespeichertem) und liest die Datei noch einmal über projekt-lesen-pfad.
"use strict";

const path = require("node:path");
const { fileURLToPath } = require("node:url");

// Formwerk-Projekte sind 3MF-Dateien mit Formwerk-Teilen („Formwerk-Projekt (3MF)“)
const PROJEKT_ENDUNGEN = Object.freeze([".3mf"]);
// Plugin-Pakete (electron/plugin-regal.cjs): Doppelklick installiert nach Rückfrage
const PLUGIN_ENDUNGEN = Object.freeze([".fwplugin"]);

// Alle Pfade mit einer der Endungen aus argv (roh, noch ungeprüft), in ihrer Reihenfolge. argv[0] ist das Programm; im
// Entwicklungsstart (`electron . …`) ist das erste Argument ohne „-“ der App-Ordner. Schalter (-x, --x, --x=y) zählen
// nie; file://-URIs (manche Dateimanager) werden zu Pfaden.
function alleAusArgv(argv, endungen, o = {}) {
  if (!Array.isArray(argv)) return [];
  const rest = argv.slice(1).filter((a) => typeof a === "string");
  let appOrdnerUebersprungen = !!o.gepackt;
  const gefunden = [];
  for (const a of rest) {
    if (a === "" || a.startsWith("-")) continue;
    if (!appOrdnerUebersprungen) {
      appOrdnerUebersprungen = true;
      continue;
    }
    let p = a;
    if (/^file:\/\//i.test(p)) {
      try {
        p = fileURLToPath(p);
      } catch {
        continue;
      }
    }
    if (endungen.includes(path.extname(p).toLowerCase())) gefunden.push(p);
  }
  return gefunden;
}
// Projekt: eins (mehrere – das letzte gilt). Plugin-Pakete: alle, doppelte einmal (mehrere im Dateimanager markiert)
const projektAusArgv = (argv, o) => alleAusArgv(argv, PROJEKT_ENDUNGEN, o).at(-1) ?? null;
const pluginsAusArgv = (argv, o) => [...new Set(alleAusArgv(argv, PLUGIN_ENDUNGEN, o))];

// Prüft den Pfad wie projekt-lesen-pfad: { ok: true, pfad, name } bzw. { ok: false, roh, text }
function projektPruefen(roh, o = {}) {
  const { pfadPruefen } = require("./fern/pfade.cjs");
  try {
    const g = pfadPruefen(roh, { endungen: [...PROJEKT_ENDUNGEN], art: "lesen", maxBytes: 1024 * 1024 * 1024, cwd: o.cwd, gesperrt: o.gesperrt ?? [] });
    return { ok: true, pfad: g.pfad, name: path.basename(g.pfad) };
  } catch (e) {
    return { ok: false, roh: String(roh).slice(0, 300), text: String(e?.message ?? e).slice(0, 300) };
  }
}

module.exports = { PROJEKT_ENDUNGEN, PLUGIN_ENDUNGEN, projektAusArgv, pluginsAusArgv, projektPruefen };
