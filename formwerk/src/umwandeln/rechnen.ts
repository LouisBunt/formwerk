// STL → echter Körper (0.96): Analyse + BREP-Text in einem Zug – läuft im Netz-Worker (netz/logik.ts „umwandeln“)
// und in Node. Den Körper baut danach der Kern aus dem Text (ablauf.ts). Scheitert der Aufbau mit Zylindern (Kanten
// passen nicht zusammen), folgt sofort der Rückfall „nur eben“ – mit Grund im Bericht.

import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import { netzAnalysieren, type RegionArt, type UmwandelnOptionen } from "./analyse.ts";
import { brepBauen } from "./brep.ts";

export interface UmwandelnBericht {
  toleranz: number;
  nurEben: boolean; // so gerechnet (true auch nach Rückfall)
  rueckfall?: string; // Grund, wenn Zylinder verworfen wurden, um einen gültigen Körper zu bekommen
  dreiecke: number;
  anteile: Record<RegionArt, number>; // Flächenanteile 0…1
  zahlen: { eben: number; zylinder: number; bohrungen: number; facettiert: number; dreiecke: number };
  meldungen: string[];
  koerper: number; // Solids
  flaechen: number;
  kanten: number;
  volumenNetz: number;
  volumenToleranz: number;
  toleranzMax: number;
  zylinder: { radius: number; achse: [number, number, number]; punkt: [number, number, number]; bohrung: boolean }[];
}

export interface UmwandelnErgebnis {
  brep: string;
  vorschau: Partial<Record<RegionArt, string>>;
  bericht: UmwandelnBericht;
}

// `bauen`: nur für Tests austauschbar (erzwungener Rückfall)
export function umwandelnRechnen(netz: NetzDaten, o: UmwandelnOptionen & { vorschau?: boolean } = {}, bauen: typeof brepBauen = brepBauen): UmwandelnErgebnis {
  const versuch = (nurEben: boolean) => {
    const an = netzAnalysieren(netz, { ...o, nurEben });
    const b = bauen(an, { vorschau: o.vorschau });
    const bericht: UmwandelnBericht = {
      toleranz: an.toleranz, nurEben, dreiecke: an.zahlen.dreiecke, anteile: an.anteile, zahlen: an.zahlen, meldungen: an.meldungen,
      koerper: b.koerper, flaechen: b.flaechen, kanten: b.kanten, volumenNetz: b.volumenNetz, volumenToleranz: b.volumenToleranz, toleranzMax: b.toleranzMax,
      zylinder: an.regionen.filter((r) => r.zylinder).map((r) => ({ radius: r.zylinder!.radius, achse: r.zylinder!.achse, punkt: r.zylinder!.punkt, bohrung: r.zylinder!.bohrung })),
    };
    return { brep: b.text, vorschau: b.vorschau, bericht };
  };
  try {
    return versuch(!!o.nurEben);
  } catch (e) {
    // Aufbaufehler (Kanten, Naht, Toleranz) und unerwartete Ausnahmen (Programmfehler im Zylinder-Aufbau) fallen
    // zurück; offene/zu große/ungültige Netze (NetzFehler anderer Art) melden sich direkt – „nur eben“ hülfe dort nicht
    if (o.nurEben || (e instanceof NetzFehler && e.art !== "unbekannt")) throw e;
    const r = versuch(true);
    r.bericht.rueckfall = e instanceof NetzFehler ? e.message.replace(/^Umwandlung: /, "") : `unerwarteter Fehler beim Aufbau (${e instanceof Error ? e.message : String(e)})`;
    return r;
  }
}
