// Skript-Hilfe für „druck.armierung“ – rein, ohne Oberfläche (skript.ts hängt sie an den Befehl). Jedes Beispiel
// läuft in scripts/fern-befehl-test.ts als Test; die Volumen sind analytisch aus den Startwerten gerechnet:
// liegend r = (8 + 0,1 + 0,4)/2 = 4,25 (Tropfen (3π/4 + 1)·r²), stehend r = (8 + 0,2 + 0,4)/2 = 4,3; Stab Ø8 × (L − 2·3).
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { ARMIERUNG_START } from "./armierung-plan.ts";
import { polyEcken, polyFlaeche } from "./werkzeugnetz.ts";
import { tr } from "../sprache/sprache.ts";

const quader = (ecke: string, masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen: true });
const ZWEI = [quader("@0,0,0", "100 40", "40"), quader("@100,0,0", "100 40", "40")]; // x 0 … 200, y/z 0 … 40
const K = ARMIERUNG_START.klebekammer;
const rL = (8 + ARMIERUNG_START.zugabeLiegend + 0.4) / 2; // 4,25
const rS = (8 + ARMIERUNG_START.zugabeStehend + 0.4) / 2; // 4,3
const stab = (L: number) => Math.PI * 16 * (L - 2 * K); // Platzhalter Ø8 × (L − 2k)
const tropfen = ((3 * Math.PI) / 4 + 1) * rL * rL;

export const ARMIERUNG_SKRIPT: SkriptHilfe = {
  vorher: tr("Teile auswählen: auswahl {objekte: [ids]} – Körper und Netzkörper gemischt; ein Punkt „@x,y,z|objekt“ nimmt im Befehl ein Teil hinzu oder heraus"),
  ablauf: [
    "Optionen in beliebiger Reihenfolge: stab=<id> (cfk-3/4/6/8/10, cfk-rohr-10x8/12x10, alu-8/10, alu-rohr-10x1/12x1, gfk-8, buche-6/8/10/12, m6/m8/m10, eigen) · lage=offen|liegend|stehend|szene · achse=auto|punkte · fase=an|aus · rinne=an|aus · kegel=auto|aus",
    tr("Zahlen „Ø Klebespalt Mindestwand Endwand“ in mm (z. B. „8 0.2 3 5“, „_“ = bleibt); der Stab setzt Ø und Klebespalt auf sein Nennmaß"),
    tr("achse=punkte: zwei Punkte „@x,y,z“ – der Kanal läuft genau von P1 bis P2 (ohne Endwand); achse=auto legt Hauptachse + Pole der Querschnitte"),
    tr("„fertig“: Kanal in alle Teile, Platzhalter-Stab „Stab … × L mm“ (Im Export: aus, Gruppe „Armierung n“) – EIN Schritt; die Meldung nennt Zuschnitt, Epoxid und Montagefolge"),
  ],
  hinweise: [
    tr("Fehler lehnen „fertig“ ab und stehen in der Info: Durchbruch (auch an der Tropfenspitze), „Kanal in Teil … geschlossen“ (Endwand 0 öffnet), „Achse verlässt das Material bei t = …“"),
    tr("Kanal-Ø = d + Zugabe der Lage (stehend/offen 0,2, liegend 0,1) + 2 × Klebespalt – Startwerte, nicht eingemessen"),
    tr("Drucklage: offen = Achteck (jede Lage), liegend = Tropfen (Spitze oben bzw. vom Schnitt weg), stehend = rund mit Kegel an Decken, szene = Szenen-Z ist oben"),
    tr("Netzkörper bekommen den Kanal über den Netz-Kern (Polyholes, nie kleiner als der Kanal-Ø)"),
  ],
  beispiele: [
    {
      aufbau: ZWEI,
      antworten: ["lage=liegend", "achse=punkte", "@10,20,20", "@190,20,20", "fertig"],
      ergebnis: tr("Tropfenkanal Ø8,5 von x 10 bis 190 durch zwei Quader, Stab CFK Ø8 × 174 mm"),
      erwartet: { geaendert: 2, neu: 1, volumen: 2 * (160000 - tropfen * 90) + stab(180), min: [0, 0, 0], max: [200, 40, 40] },
    },
    {
      aufbau: [quader("@0,0,0", "200 40", "40")],
      antworten: ["lage=stehend", "rinne=aus", "8 0.2 3 0", "fertig"],
      ergebnis: tr("Auto-Achse, Endwand 0: runder Kanal Ø8,6 ganz durch, Stab 194 mm"),
      erwartet: { geaendert: 1, neu: 1, volumen: 320000 - Math.PI * rS * rS * 200 + stab(200), min: [0, 0, 0], max: [200, 40, 40] },
    },
    {
      aufbau: [...ZWEI, { id: "netz.boolean", antworten: ["vereinen", "fertig"], auswahl: { objekte: ["Quader 1", "Quader 2"] }, auswaehlen: true }],
      antworten: ["lage=stehend", "rinne=aus", "8 0.2 3 0", "fertig"],
      ergebnis: tr("Dasselbe im Netzkörper: Polyhole-Kanal (Inkreis 4,3) ganz durch"),
      erwartet: { geaendert: 1, neu: 1, volumen: 320000 - polyFlaeche(rS, polyEcken(rS)) * 200 + stab(200), min: [0, 0, 0], max: [200, 40, 40] },
    },
  ],
};
