// STL → echter Körper (0.96, Kegel 1.1): Analyse + BREP-Text in einem Zug – läuft im Netz-Worker (netz/logik.ts „umwandeln“)
// und in Node. Den Körper baut danach der Kern aus dem Text (ablauf.ts). Scheitert der Aufbau mit Zylindern (Kanten
// passen nicht zusammen), folgt sofort der Rückfall „nur eben“ – mit Grund im Bericht.

import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import { type Fortschritt, netzAnalysieren, type RegionArt, type UmwandelnOptionen } from "./analyse.ts";
import { brepBauen } from "./brep.ts";
import { tr, trMuster } from "../sprache/sprache.ts";

export interface UmwandelnBericht {
  toleranz: number;
  nurEben: boolean; // so gerechnet (true auch nach Rückfall)
  streng?: boolean; // 1.1: ohne ungenaue Rundungen gerechnet (erster Rückfall, siehe UmwandelnOptionen.streng)
  rueckfall?: string; // Grund, wenn Rundungen verworfen wurden, um einen gültigen Körper zu bekommen
  dreiecke: number;
  anteile: Record<RegionArt, number>; // Flächenanteile 0…1
  zahlen: { eben: number; zylinder: number; bohrungen: number; kegel: number; senkungen: number; torus: number; facettiert: number; dreiecke: number };
  meldungen: string[];
  koerper: number; // Solids
  flaechen: number;
  kanten: number;
  volumenNetz: number;
  volumenToleranz: number;
  toleranzMax: number;
  zylinder: { radius: number; achse: [number, number, number]; punkt: [number, number, number]; bohrung: boolean }[];
  // 1.1: Kegel (Fase, Senkung, Kegelstumpf) – Spitze, Achse von der Spitze weg, halber Öffnungswinkel in Grad
  kegel: { spitze: [number, number, number]; achse: [number, number, number]; winkel: number; rMin: number; rMax: number; bohrung: boolean }[];
  // 1.1: Tori (Rundungen an runden Kanten) – Mitte, Achse, großer Radius, Rundungsradius; bohrung = Hohlkehle
  torus: { mitte: [number, number, number]; achse: [number, number, number]; radius: number; rohr: number; bohrung: boolean }[];
}

export interface UmwandelnErgebnis {
  brep: string;
  vorschau: Partial<Record<RegionArt, string>>;
  bericht: UmwandelnBericht;
}

// `bauen`: nur für Tests austauschbar (erzwungener Rückfall). `fortschritt`: Anteil 0…1 und Schritt (Analyse bis 0,8,
// BREP-Text bis 1; ein Rückfall beginnt wieder bei 0)
export function umwandelnRechnen(netz: NetzDaten, o: UmwandelnOptionen & { vorschau?: boolean; fortschritt?: Fortschritt } = {}, bauen: typeof brepBauen = brepBauen): UmwandelnErgebnis {
  // Wirft der Beobachter (Abbruch), endet alles sofort – ohne Rückfall
  let abbruch: { e: unknown } | null = null;
  const melden = (a: number, t: string) => {
    try {
      o.fortschritt?.(a, t);
    } catch (e) {
      abbruch = { e };
      throw e;
    }
  };
  const versuch = (nurEben: boolean, streng = !!o.streng) => {
    const vor = nurEben && !o.nurEben ? tr("nur Ebenen: ") : streng && !o.streng ? tr("ohne ungenaue Rundungen: ") : "";
    const an = netzAnalysieren(netz, { toleranz: o.toleranz, maxDreiecke: o.maxDreiecke, nurEben, streng, fortschritt: (x, t) => melden(0.8 * x, vor + t) });
    melden(0.8, tr`${vor}Körper aufbauen`);
    const b = bauen(an, { vorschau: o.vorschau });
    melden(1, tr`${vor}Körper aufgebaut`);
    const bericht: UmwandelnBericht = {
      toleranz: an.toleranz, nurEben, ...(streng && !nurEben && { streng: true }), dreiecke: an.zahlen.dreiecke, anteile: an.anteile, zahlen: an.zahlen, meldungen: an.meldungen,
      koerper: b.koerper, flaechen: b.flaechen, kanten: b.kanten, volumenNetz: b.volumenNetz, volumenToleranz: b.volumenToleranz, toleranzMax: b.toleranzMax,
      zylinder: an.regionen.filter((r) => r.zylinder).map((r) => ({ radius: r.zylinder!.radius, achse: r.zylinder!.achse, punkt: r.zylinder!.punkt, bohrung: r.zylinder!.bohrung })),
      torus: an.regionen.filter((r) => r.torus).map(({ torus: t }) => ({ mitte: t!.mitte, achse: t!.achse, radius: t!.radius, rohr: t!.rohr, bohrung: t!.bohrung })),
      kegel: an.regionen.filter((r) => r.kegel).map(({ kegel: k }) => ({ spitze: k!.spitze, achse: k!.achse, winkel: (k!.winkel * 180) / Math.PI, rMin: k!.rMin, rMax: k!.rMax, bohrung: k!.bohrung })),
    };
    return { brep: b.text, vorschau: b.vorschau, bericht };
  };
  try {
    return versuch(!!o.nurEben);
  } catch (e) {
    if (abbruch) throw (abbruch as { e: unknown }).e;
    // Aufbaufehler (Kanten, Naht, Toleranz) und unerwartete Ausnahmen (Programmfehler im Zylinder-Aufbau) fallen
    // zurück; offene/zu große/ungültige Netze (NetzFehler anderer Art) melden sich direkt – „nur eben“ hülfe dort nicht
    if (o.nurEben || (e instanceof NetzFehler && e.art !== "unbekannt")) throw e;
    const grund = e instanceof NetzFehler ? e.message.replace(trMuster("Umwandlung: ", { anfang: true }), "").replace(/^Umwandlung: /, "") : tr`unerwarteter Fehler beim Aufbau (${e instanceof Error ? e.message : String(e)})`;
    // erst ohne die ungenauen Rundungen (die genauen bleiben), dann nur Ebenen
    let r: UmwandelnErgebnis | null = null;
    if (!o.streng)
      try {
        r = versuch(false, true);
      } catch (e2) {
        if (abbruch) throw (abbruch as { e: unknown }).e;
        r = null;
      }
    r ??= versuch(true);
    r.bericht.rueckfall = grund;
    return r;
  }
}
