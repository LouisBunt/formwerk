// „Im Slicer öffnen“ (1.0): welcher Slicer die 3MF bekommt. Standard ist OrcaSlicer; findet der
// Hauptprozess ihn nicht (PATH, Flatpak, AppImage – electron/slicer.cjs), probiert er die übrigen und zuletzt das
// Standardprogramm für .3mf. „eigen“ startet ein Programm mit Pfad. Formwerk bleibt druckerfrei: nur die Datei geht hin.
// Rein, ohne DOM – Einstellungen.tsx und das Schema lesen dieselbe Tabelle.

import { tr } from "../sprache/sprache.ts";

export const SLICER_WAHL = ["orca", "prusa", "bambu", "cura", "eigen", "system"] as const;
export type SlicerWahl = (typeof SLICER_WAHL)[number];
export const SLICER_STANDARD: SlicerWahl = "orca";

export const SLICER_NAME: Readonly<Record<SlicerWahl, string>> = Object.freeze({
  orca: "OrcaSlicer",
  prusa: "PrusaSlicer",
  bambu: tr("Bambu Studio"),
  cura: tr("UltiMaker Cura"),
  eigen: tr("Eigenes Programm"),
  system: tr("Standardprogramm für .3mf"),
});
