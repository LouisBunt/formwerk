// Öffentliche Adressen des Projekts (Fenster „Über Formwerk“, Menü Hilfe). Spendenlinks gibt es vorerst keine (1.3).

import { tr } from "../sprache/sprache.ts";
export const QUELLCODE_URL = "https://github.com/LouisBunt/formwerk";
export const FEHLER_MELDEN_URL = "https://github.com/LouisBunt/formwerk/issues/new/choose";

export interface ProjektLink {
  name: string;
  url: string;
}
// Die Zeile im Über-Fenster: Quellcode, Fehler melden
export function projektLinks(): ProjektLink[] {
  return [{ name: tr("Quellcode"), url: QUELLCODE_URL }, { name: tr("Fehler melden"), url: FEHLER_MELDEN_URL }];
}
