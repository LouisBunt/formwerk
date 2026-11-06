import type { SkriptHilfe } from "../../fern/protokoll.ts";

export const VASE_SKRIPT: SkriptHilfe = {
  ablauf: ["hoehe und durchmesser in mm; fuss, bauch, hals, lippe als Ø-Anteile 0.15…1 ändern; fertig übernimmt"],
  hinweise: ["Fuß/Bauch/Hals/Lippe liegen bei 0/42/82/100 % der Höhe. Alle vier = 1 ergeben den Zylinder.", "Es entsteht ein Vollkörper mit ebenem Boden auf Z=0: Spiralvase, Boden und offene Oberseite im Slicer einstellen.", "Parameter ändern (Umschalt+E) baut dieselbe Vase neu; Esc verwirft die Vorschau."],
  beispiele: [
    { antworten: ["hoehe=60", "durchmesser=40", "fuss=1", "bauch=1", "hals=1", "lippe=1", "fertig"], ergebnis: "Zylinder Ø40 × 60 mm als Vollkörper", erwartet: { neu: 1, volumen: Math.PI * 20 ** 2 * 60, min: [-20, -20, 0], max: [20, 20, 60] } },
    { antworten: ["hoehe=60", "durchmesser=40", "fuss=0.5", "bauch=0.71", "hals=0.91", "lippe=1", "fertig"], ergebnis: "Kegelstumpf Ø20 unten, Ø40 oben, Höhe 60 mm", erwartet: { neu: 1, volumen: Math.PI * 60 * (10 ** 2 + 10 * 20 + 20 ** 2) / 3, min: [-20, -20, 0], max: [20, 20, 60] } },
  ],
};
