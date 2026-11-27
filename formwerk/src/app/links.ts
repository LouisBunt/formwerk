// Öffentliche Adressen des Projekts (Fenster „Über Formwerk“, Menü Hilfe).
// Weitere Wege zum Unterstützen (etwa Patreon) kommen einfach als Eintrag in UNTERSTUETZEN dazu.
export const QUELLCODE_URL = "https://github.com/LouisBunt/formwerk";
export const FEHLER_MELDEN_URL = "https://github.com/LouisBunt/formwerk/issues/new/choose";
export const UNTERSTUETZEN: readonly { name: string; url: string }[] = [{ name: "GitHub Sponsors", url: "https://github.com/sponsors/LouisBunt" }];

export interface ProjektLink {
  name: string;
  url: string;
}
// Die Zeile im Über-Fenster: Quellcode, Fehler melden, Unterstützen (bei mehreren Wegen je ein Link)
export function projektLinks(): ProjektLink[] {
  const unterstuetzen =
    UNTERSTUETZEN.length === 1 ? [{ name: "Unterstützen", url: UNTERSTUETZEN[0].url }] : UNTERSTUETZEN.map((u) => ({ name: `Unterstützen (${u.name})`, url: u.url }));
  return [{ name: "Quellcode", url: QUELLCODE_URL }, { name: "Fehler melden", url: FEHLER_MELDEN_URL }, ...unterstuetzen];
}
