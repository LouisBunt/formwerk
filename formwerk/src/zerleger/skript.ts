// Skript-Hilfe für „druck.zerleger“ (STL-Zerleger, 0.95) – rein, ohne Oberfläche (skript.ts hängt sie an den Befehl).
// Jedes Beispiel läuft in scripts/fern-befehl-test.ts als Test; Sollwerte analytisch aus den Startwerten:
// Bett 250 × 210 × 210, Rand 5 → nutzbar 240 × 200 × 210; Buche Ø8, Lochtiefe 2·8 + 1,5 = 17,5; liegendes Loch
// r = (8 + 0,1 + 2·0,2)/2 = 4,25 als Tropfen (3π/4 + 1)·r².
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { STARTWERTE } from "../daten/startwerte.ts";

const quader = (ecke: string, masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen: true });
const LANG = [quader("@0,0,0", "400 100", "100")]; // 400 × 100 × 100 → Auto-Raster 2 × 1 × 1, Schnitt bei x = 200
const NETZ = [quader("@0,0,0", "150 100", "60"), quader("@150,0,0", "150 100", "60"), { id: "netz.boolean", antworten: ["vereinen", "fertig"], auswahl: { objekte: ["Quader 1", "Quader 2"] }, auswaehlen: true }];
const rL = (8 + STARTWERTE.spiel.bohrungLiegend + 2 * 0.2) / 2; // 4,25
const tropfen = ((3 * Math.PI) / 4 + 1) * rL * rL;

export const ZERLEGER_SKRIPT: SkriptHilfe = {
  vorher: "Einen Netzkörper (oder Körper – wird tesselliert) auswählen: auswahl {objekte: [id]}; ein Punkt „@x,y,z|objekt“ im Befehl wählt ein anderes",
  ablauf: [
    "Zahlen „Bett X Y Z“ in mm (z. B. „250 210 210“, „_“ = bleibt) oder bettX=… – Startwerte 250 × 210 × 210, Rand je Seite rand=5",
    "Optionen in beliebiger Reihenfolge: schnitt=auto|hand · kanaele=duebel|keine · duebel=<id> (buche-8/10/12, cfk-6/8/10, alu-8/10, gfk-8) · ablage=drucklage|zusammen",
    "Felder: schnitteX=\"150; 300\" (auch schnitteY/schnitteZ, Weltlagen in mm, setzt schnitt=hand) · d=<Ø gemessen> · anzahl=1…4 (Dübel je Fläche) · tiefe=<mm je Seite, 0 = auto 2·d + 1,5>",
    "„fertig“: das Original weicht n Netzkörpern „<Name> 1 … n“ in der Gruppe „<Name> zerlegt“ – EIN Schritt; die Meldung nennt Teile, Dübel und Stiftlängen",
  ],
  hinweise: [
    "Auto-Raster: wenigste gleich große Zellen, die gedreht ins nutzbare Bett passen (1 mm Spielraum); Netzpunkte in einer Schnittebene → Ebene rückt um 0,05 mm (Hinweis)",
    "Fehler lehnen „fertig“ ab: Zelle größer als das Bett (Schnitte von Hand), Dübelloch bricht durch, Bilanz Σ Teile + Σ Kanäle ≠ Original",
    "Dübel: je Fläche bis zu `anzahl` an den Polen (Abstand Rand ≥ R + Mindestwand 3), Lochtiefe begrenzt durch Zelle und Freiraum (Stufen) – sonst entfällt er mit Warnung",
    "Loch-Ø = d + Zugabe der Lage + 2 × Klebespalt (Buche: 8,6 stehend rund / 8,5 liegend Tropfen) – Startwerte, nicht eingemessen; Platzhalter-Stäbe einer Armierung sind Sperrzonen",
  ],
  beispiele: [
    {
      aufbau: LANG,
      antworten: ["kanaele=keine", "ablage=drucklage", "fertig"],
      ergebnis: "Quader 400 lang → 2 Teile 200 × 100 × 100, flach in Drucklage in zwei Reihen um die alte Mitte",
      erwartet: { neu: 2, entfernt: 1, volumen: 4_000_000, min: [100, -53, 0], max: [300, 153, 100] },
    },
    {
      aufbau: LANG,
      antworten: ["kanaele=duebel", "duebel=buche-8", "anzahl=2", "tiefe=0", "ablage=zusammen", "fertig"],
      ergebnis: "Dasselbe mit 2 Dübeln Buche Ø8: je Teil 2 liegende Tropfenlöcher 17,5 tief, Stifte 32 mm, wie geschnitten",
      erwartet: { neu: 2, entfernt: 1, volumen: 4_000_000 - 4 * tropfen * 17.5, min: [0, 0, 0], max: [400, 100, 100] },
    },
    {
      aufbau: NETZ,
      antworten: ["schnitt=hand", 'schnitteX="100; 200"', "kanaele=keine", "ablage=zusammen", "fertig"],
      ergebnis: "Netzkörper 300 × 100 × 60 von Hand bei x = 100 und 200 in 3 Teile",
      erwartet: { neu: 3, entfernt: 1, volumen: 1_800_000, min: [0, 0, 0], max: [300, 100, 60] },
    },
  ],
};
