// Dateien des Bild-Reliefs (v1): 3MF und STL in Drucklage – flach, Unterseite auf z = 0, mittig um den Ursprung.
// Seit 0.8.6 ohne Druckereignis in der Datei: die Wechselhöhe steht als Hinweis da („Farbwechsel bei Z 0,6 mm –
// im Slicer setzen“). Rein, ohne Kern.

import { dreiMf, stlBinaer } from "../daten/dreimf.ts";
import { hoehenfeldNetz, type ReliefNetz } from "./netz.ts";
import { type ReliefPlan, wechselHinweis } from "./plan.ts";
import type { ReliefParameter } from "./stand.ts";
import { tr } from "../sprache/sprache.ts";

export interface ReliefDateien {
  dreimf: Uint8Array;
  stl: Uint8Array;
  netz: ReliefNetz; // mittig um den Ursprung, z ab 0
  wechsel: string | null; // „Farbwechsel bei Z … – im Slicer setzen“; null = Lithophan oder kein Wechsel nötig
}

// Verschiebung (x/y) mittig um den Ursprung, das Netz beginnt bei (0, 0)
export const mitteVersatz = (plan: Pick<ReliefPlan, "aussenBreite" | "aussenHoehe">): [number, number] => [-plan.aussenBreite / 2, -plan.aussenHoehe / 2];

export function reliefDateien(plan: ReliefPlan, p: ReliefParameter, name: string): ReliefDateien {
  const netz = hoehenfeldNetz(plan.hoehen, plan.nx, plan.ny, plan.pX, plan.pY, mitteVersatz(plan));
  const teil = { name, positionen: netz.positionen, indizes: netz.indizes };
  return {
    dreimf: dreiMf([teil]),
    stl: stlBinaer([teil], tr`Formwerk Relief ${name}`.slice(0, 80)),
    netz,
    wechsel: p.modus === "sw" ? wechselHinweis(plan, p) : null,
  };
}

// ── Dateinamen ─────────────────────────────────────────────────────────────────────────────────────────────

// „Urlaub 2024.jpg“ → „Urlaub 2024-relief“ (Lithophan: „-lithophan“); nur unbedenkliche Zeichen
export function dateiBasis(bildName: string, modus: ReliefParameter["modus"]): string {
  const ohne = bildName.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "").trim() || "bild";
  const sauber = ohne.replace(/[^\wäöüÄÖÜß .-]/g, "_").replace(/^[.\s]+/, "").slice(0, 120) || "bild";
  return `${sauber}-${modus === "lithophan" ? "lithophan" : "relief"}`;
}

// Ordner eines Pfads samt Trenner („/a/b/c.3mf“ → „/a/b/“, Windows „C:\x\y.3mf“ → „C:\x\“); ohne Ordner: ""
export const ordnerVon = (pfad: string): string => pfad.slice(0, Math.max(pfad.lastIndexOf("/"), pfad.lastIndexOf("\\")) + 1);
