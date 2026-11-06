// Zustand von Hilfe-Fenster, Tooltip-Kontext und Einführung (1.0, Hilfe-Strang) – ohne Oberfläche, damit Tastatur, Menü,
// Suche und Test dieselben Wege nehmen.
//   F1 (befehle/tasten.ts „hilfe.zeigen“, Ebene global): öffnet die Hilfe. Läuft ein Werkzeug, springt sie auf dessen
//   Eintrag; sonst auf das Werkzeug unter dem Mauszeiger (Tooltip sichtbar); sonst „Erste Schritte“.
//   Einführung: beim ersten Start (Einstellung `einfuehrung`), jederzeit über Hilfe/Menü/Suche. Fertig oder Überspringen
//   speichert „nicht mehr zeigen“. Im E2E-Testmodus nur, wenn der Test sie einschaltet (localStorage, EINFUEHRUNG_TEST).

import { signal } from "@preact/signals";
import { aktiv } from "../../befehle/rahmen.ts";
import { befehl, direktSetzen } from "../../befehle/register.ts";
import { einstellen, einstellungen } from "../../zustand/einstellungen.ts";
import type { AbschnittId } from "./inhalt.ts";

export interface HilfeZiel {
  abschnitt: AbschnittId;
  eintrag: string | null; // Id des Eintrags, auf den das Fenster springt (befehl:<id> …)
  mal: number; // zählt hoch: dasselbe Ziel noch einmal springt erneut hin
}
export const hilfeOffen = signal<HilfeZiel | null>(null);
let mal = 0;

// Werkzeug, dessen Tooltip gerade steht (Tooltip.tsx) – für F1 über einem Knopf
export const tippBefehl = signal<string | null>(null);

// Fokus vor dem Öffnen: Schließen gibt ihn dorthin zurück (sonst landet er auf <body>). Ohne echtes DOM (SSR-Tests) nichts.
let fokusVorher: HTMLElement | null = null;
const fokussierbar = (x: unknown): x is HTMLElement => !!x && typeof (x as HTMLElement).focus === "function" && typeof (x as HTMLElement).closest === "function";

export function hilfeZeigen(ziel: { befehl?: string | null; abschnitt?: AbschnittId } = {}) {
  if (!hilfeOffen.peek() && typeof document !== "undefined") fokusVorher = fokussierbar(document.activeElement) ? document.activeElement : null;
  const id = ziel.befehl && befehl(ziel.befehl) && !befehl(ziel.befehl)!.intern ? ziel.befehl : null;
  hilfeOffen.value = { abschnitt: id ? "werkzeuge" : (ziel.abschnitt ?? hilfeOffen.peek()?.abschnitt ?? "erste-schritte"), eintrag: id ? `befehl:${id}` : null, mal: ++mal };
}
// F1: Kontext aus dem laufenden Werkzeug, sonst aus dem Tooltip
export function hilfeKontext() {
  const laufend = aktiv.peek()?.id ?? null;
  hilfeZeigen({ befehl: laufend ?? tippBefehl.peek() });
}
export function hilfeSchliessen() {
  if (!hilfeOffen.peek()) return;
  hilfeOffen.value = null;
  const f = fokusVorher;
  fokusVorher = null;
  if (f?.isConnected && !f.closest(".hilfe-fenster")) f.focus({ preventScroll: true });
}

// ── Einführung ──────────────────────────────────────────────────────────────────────────────────────────────────
export const tourSchritt = signal<number | null>(null);
let danach: (() => void) | null = null;
export const EINFUEHRUNG_TEST = "formwerk.test.einfuehrung"; // localStorage: „an“ schaltet die Tour im Testmodus ein

export function tourStarten(opts: { danach?: () => void } = {}) {
  hilfeOffen.value = null;
  danach = opts.danach ?? (tourSchritt.peek() !== null ? danach : null); // läuft sie schon (Erststart), bleibt dessen Rückruf
  tourSchritt.value = 0;
}
// Fertig oder übersprungen: nicht mehr beim Start zeigen (Einstellungen → Allgemein schaltet sie wieder ein)
export function tourBeenden() {
  if (tourSchritt.peek() === null) return;
  tourSchritt.value = null;
  if (einstellungen.peek().einfuehrung) einstellen("einfuehrung", false);
  const f = danach;
  danach = null;
  f?.();
}

// Beim Start zeigen? Normal: Einstellung. Testmodus: nur, wenn der Test sie eingeschaltet hat – sonst stünde die Tour
// in jedem anderen E2E-Test im Weg (wie das Startfenster).
export function einfuehrungBeimStart(test: boolean): boolean {
  if (!einstellungen.peek().einfuehrung) return false;
  if (!test) return true;
  try {
    return localStorage.getItem(EINFUEHRUNG_TEST) === "an";
  } catch {
    return false;
  }
}

// Ausführungen für die Befehlssuche („Hilfe“, „Einführung“) – Taste und Menü gehen über tastatur.ts AKTIONEN
export function hilfeAnmelden() {
  if (befehl("hilfe.zeigen")) direktSetzen("hilfe.zeigen", hilfeKontext);
  if (befehl("hilfe.einfuehrung")) direktSetzen("hilfe.einfuehrung", () => tourStarten());
}
