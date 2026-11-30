// Sprachwahl in den Einstellungen (1.3): „Wie das System“, Deutsch oder English. Die Wahl gilt ab dem nächsten Start –
// die Oberfläche übersetzt beim Laden (sprache.ts). In der Desktop-App merkt sie sich der Hauptprozess
// (electron/sprache.cjs, userData/sprache.json), im reinen Browser der localStorage; „Neu starten“ startet die App neu
// (Desktop: über das übliche Schließen mit Nachfrage bei Ungespeichertem) bzw. lädt die Seite neu.

import { type Sprache, SPRACH_SCHLUESSEL, sprache, spracheAus, systemSprache } from "./sprache.ts";

export type SprachWahl = "system" | Sprache;
export interface SprachStand {
  wahl: SprachWahl; // gespeichert, gilt ab dem nächsten Start
  aktiv: Sprache; // gilt in dieser Sitzung
  system: Sprache; // was „Wie das System“ ergäbe
  geaendert?: boolean; // gespeicherte Wahl weicht von der beim Start ab (Desktop)
}
export const SPRACH_WAHLEN: readonly SprachWahl[] = ["system", "de", "en"];

interface SpracheBruecke {
  spracheStand?(): Promise<SprachStand>;
  spracheWaehlen?(wahl: SprachWahl): Promise<SprachStand>;
  neuStarten?(): Promise<{ ok: boolean }>;
}
const bruecke = (): SpracheBruecke | undefined => (typeof window === "undefined" ? undefined : (window.formwerk as SpracheBruecke | undefined));

function browserWahl(): SprachWahl {
  try {
    return spracheAus(localStorage.getItem(SPRACH_SCHLUESSEL)) ?? "system";
  } catch {
    return "system"; // kein Speicher
  }
}
const browserStart = typeof window === "undefined" ? "system" : browserWahl();
function browserStand(): SprachStand {
  const wahl = browserWahl();
  return { wahl, aktiv: sprache(), system: systemSprache(typeof navigator === "undefined" ? "" : navigator.language), geaendert: wahl !== browserStart };
}

export async function spracheStand(): Promise<SprachStand> {
  const b = bruecke();
  return b?.spracheStand ? b.spracheStand() : browserStand();
}

export async function spracheWaehlen(wahl: SprachWahl): Promise<SprachStand> {
  const b = bruecke();
  if (b?.spracheWaehlen) return b.spracheWaehlen(wahl);
  try {
    if (wahl === "system") localStorage.removeItem(SPRACH_SCHLUESSEL);
    else localStorage.setItem(SPRACH_SCHLUESSEL, wahl);
  } catch { /* kein Speicher: gilt nur bis zum Neuladen nicht */ }
  return browserStand();
}

// Gilt die gespeicherte Wahl erst nach einem Neustart?
// Ohne Angabe des Hauptprozesses: wenn die Wahl eine andere Sprache ergibt als die laufende
export const neustartNoetig = (s: SprachStand): boolean => s.geaendert ?? (s.wahl === "system" ? s.system : s.wahl) !== s.aktiv;

export async function neuStarten(): Promise<void> {
  const b = bruecke();
  if (b?.neuStarten) {
    await b.neuStarten();
    return;
  }
  if (typeof location !== "undefined") location.reload();
}
