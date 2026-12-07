// Skript-Hilfe für „druck.zerleger“ (STL-Zerleger, 0.95) – rein, ohne Oberfläche (skript.ts hängt sie an den Befehl).
// Jedes Beispiel läuft in scripts/fern-befehl-test.ts als Test; Sollwerte analytisch aus den Startwerten:
// Bett 250 × 210 × 210, Rand 5 → nutzbar 240 × 200 × 210; Buche Ø8, Lochtiefe 2·8 + 1,5 = 17,5; liegendes Loch
// r = (8 + 0,1 + 2·0,2)/2 = 4,25 als Tropfen (3π/4 + 1)·r².
// 1.1 Platte 600 × 100 × 20 mit Mittelebene: Hälften 10 dick, Raster 3 (A: x 200; 400 · B versetzt: 100; 300; 500) →
// 3 + 4 Teile, 6 Überlappungen 100 × 100 mit je 2 Passstiften. Ø8: 10 − 3 − 4,3 < 9,5; Buche Ø6: 10 − 3 − 3,3 < 7,5;
// CFK Ø4 (Loch 4,6, endet flach): 10 − 3 = 7 ≥ 5,5 → 24 runde Löcher r 2,3 × 7 mit Fase 0,8.
// Stab: Quader 1000 × 40 × 40 → 5 Teile, CFK Ø10 (Kanal 10,6 achteckig, Apothem 5,3) von x = 5 bis 995.
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { HALBZEUG_IDS, HALBZEUGE } from "../daten/halbzeuge.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { tr } from "../sprache/sprache.ts";

// Stäbe aus dem Katalog kurz: „cfk-3/4/6/8/10, alu-8/10, …“ (Dübel und Stab wählen dieselben)
const stabListe = (() => {
  const je = new Map<string, string[]>();
  for (const id of HALBZEUG_IDS.filter((x) => HALBZEUGE[x].art === "stab")) {
    const [w, d] = [id.slice(0, id.lastIndexOf("-")), id.slice(id.lastIndexOf("-") + 1)];
    je.set(w, [...(je.get(w) ?? []), d]);
  }
  return [...je].map(([w, d]) => `${w}-${d.join("/")}`).join(", ");
})();
const quader = (ecke: string, masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen: true });
const LANG = [quader("@0,0,0", "400 100", "100")]; // 400 × 100 × 100 → Auto-Raster 2 × 1 × 1, Schnitt bei x = 200
const NETZ = [quader("@0,0,0", "150 100", "60"), quader("@150,0,0", "150 100", "60"), { id: "netz.boolean", antworten: ["vereinen", "fertig"], auswahl: { objekte: ["Quader 1", "Quader 2"] }, auswaehlen: true }];
const rL = (8 + STARTWERTE.spiel.bohrungLiegend + 2 * 0.2) / 2; // 4,25
const tropfen = ((3 * Math.PI) / 4 + 1) * rL * rL;
const PLATTE = [quader("@0,0,0", "600 100", "20")];
const r4 = (4 + STARTWERTE.zugabe.loch + 2 * 0.2) / 2, f = 0.8; // 2,3
const stift4 = Math.PI * r4 * r4 * 7 + Math.PI * (((r4 + f) ** 3 - r4 ** 3) / 3 - r4 * r4 * f);
const STANGE = [quader("@0,0,0", "1000 40", "40")];
const r10 = (10 + STARTWERTE.zugabe.loch + 2 * 0.2) / 2; // 5,3
const achteck = 8 * Math.tan(Math.PI / 8) * r10 * r10;

export const ZERLEGER_SKRIPT: SkriptHilfe = {
  vorher: tr("Einen Netzkörper (oder Körper – wird tesselliert) auswählen: auswahl {objekte: [id]}; ein Punkt „@x,y,z|objekt“ im Befehl wählt ein anderes"),
  ablauf: [
    tr("Zahlen „Bett X Y Z“ in mm (z. B. „250 210 210“, „_“ = bleibt) oder bettX=… – Startwerte 250 × 210 × 210, Rand je Seite rand=5"),
    `Optionen als gruppe=wert in beliebiger Reihenfolge: schnitt=auto|hand · kanaele=duebel|keine · duebel=<id> (${stabListe}) · ablage=drucklage|zusammen`,
    "1.1: mittelebene=aus|auto|x|y|z (zusätzlich in der Mitte teilen, auto = dünnste Ausdehnung) · fugen=versetzt|durchgehend (wirkt mit Mittelebene) · stab=aus|auto|<id> (Armierungsstab längs durch die Fugen) · stufen=auto|fest (kleinerer Ø bei schmalen Flächen, wirkt mit Dübeln)",
    tr("Gruppen, die gerade nicht wirken (fugen ohne Mittelebene, duebel/stufen bei kanaele=keine), nehmen den Wert trotzdem – er gilt, sobald sie wirken. Bloße Werte ohne Gruppe („auto“, „aus“, eine Stab-Id) sind seit 1.1 mehrdeutig"),
    "Felder: schnitteX=\"150; 300\" (auch schnitteY/schnitteZ, Weltlagen in mm, setzt schnitt=hand) · nur mit kanaele=duebel: d=<Ø gemessen> · anzahl=1…4 (Dübel je Fläche) · tiefe=<mm je Seite, 0 = auto 2·d + 1,5>",
    "„fertig“: das Original weicht n Netzkörpern „<Name> 1 … n“ in der Gruppe „<Name> zerlegt“ – EIN Schritt; die Meldung nennt Teile, Dübel und Stiftlängen",
  ],
  hinweise: [
    tr("Auto-Raster: wenigste gleich große Zellen, die gedreht ins nutzbare Bett passen (1 mm Spielraum); Netzpunkte in einer Schnittebene → Ebene rückt um 0,05 mm (Hinweis)"),
    tr("Fehler lehnen „fertig“ ab: Zelle größer als das Bett (Schnitte von Hand), Dübelloch bricht durch, Bilanz Σ Teile + Σ Kanäle ≠ Original"),
    tr("Dübel: je Fläche bis zu `anzahl` an den Polen (Abstand Rand ≥ R + Mindestwand 3), Lochtiefe begrenzt durch Zelle und Freiraum (Stufen) – sonst entfällt er mit Warnung"),
    tr("Loch-Ø = d + Zugabe der Lage + 2 × Klebespalt (Buche: 8,6 stehend rund / 8,5 liegend Tropfen) – Startwerte, nicht eingemessen; Platzhalter-Stäbe einer Armierung sind Sperrzonen"),
    tr("Ø-Stufen: passt der gewählte Dübel nicht (Fläche zu schmal, Loch zu flach), nimmt die Fläche den nächstkleineren Stab aus dem Katalog (Buche Ø8 → Buche Ø6 → CFK Ø4 → CFK Ø3); passt keiner, bleibt sie ohne Dübel (Warnung). Löcher bis Ø 5 enden flach"),
    tr("Mittelebene: jede Hälfte liegt in Drucklage mit der Schnittfläche auf dem Bett (ist eine ebene Außenseite größer, auf ihr), Passstifte auf den Überlappungen; versetzt = Schicht darüber an den Zellmitten geschnitten (Mauerwerksverband, Endstücke halb so lang)"),
    tr("Stab auto: größter CFK-Stab mit Wand ≥ 3 über mindestens die halbe Länge, Kanal achteckig mit 5 mm Endwand; mit Mittelebene als Rinne in ihr (Längsfase am Rinnenmund, sie zählt zur Wand), sonst geschlossen durch die Querfugen – kommt ihm ein Schnitt parallel zur Achse näher als 3 mm Wand, liegt er als Rinne in dieser Fuge; der Kanal ist Sperrzone für die Dübel"),
    tr("Ø-Stufen-Hinweis nennt, woran der gewählte Ø scheiterte: zu schmal (auch neben dem Stabkanal), Loch zu flach, zu nah an einem anderen Dübel derselben Zelle"),
    tr("1.2 Offene Flächen (Rand ohne Gegenstück, z. B. Rüstungsteile aus Spielmodellen) erkennt der Befehl selbst: die Dreiecke werden an den Ebenen zugeschnitten (keine Deckel), die Zellen um 2 × Wand + 1 mm kleiner geplant (Feld wand=…, Startwert 2,4), damit die Stücke nach „netz.druckfertig“ mit umfang=gruppe und derselben Wand noch ins Bett passen. Nur schnitt und ablage wirken (Drucklage: größte Ausdehnung flach); keine Dübel, Mittelebene oder Stab"),
  ],
  beispiele: [
    {
      aufbau: LANG,
      antworten: ["kanaele=keine", "ablage=drucklage", "fertig"],
      ergebnis: tr("Quader 400 lang → 2 Teile 200 × 100 × 100, flach in Drucklage in zwei Reihen um die alte Mitte"),
      erwartet: { neu: 2, entfernt: 1, volumen: 4_000_000, min: [100, -53, 0], max: [300, 153, 100] },
    },
    {
      aufbau: LANG,
      antworten: ["kanaele=duebel", "duebel=buche-8", "anzahl=2", "tiefe=0", "ablage=zusammen", "fertig"],
      ergebnis: tr("Dasselbe mit 2 Dübeln Buche Ø8: je Teil 2 liegende Tropfenlöcher 17,5 tief, Stifte 32 mm, wie geschnitten"),
      erwartet: { neu: 2, entfernt: 1, volumen: 4_000_000 - 4 * tropfen * 17.5, min: [0, 0, 0], max: [400, 100, 100] },
    },
    {
      aufbau: NETZ,
      antworten: ["schnitt=hand", 'schnitteX="100; 200"', "kanaele=keine", "ablage=zusammen", "fertig"],
      ergebnis: tr("Netzkörper 300 × 100 × 60 von Hand bei x = 100 und 200 in 3 Teile"),
      erwartet: { neu: 3, entfernt: 1, volumen: 1_800_000, min: [0, 0, 0], max: [300, 100, 60] },
    },
    {
      aufbau: PLATTE,
      antworten: ["fugen=versetzt", "mittelebene=auto", "kanaele=duebel", "duebel=buche-8", "anzahl=2", "tiefe=0", "ablage=zusammen", "fertig"],
      ergebnis: tr("Platte 600 × 100 × 20 in der Mittelebene geteilt, Fugen versetzt: 3 + 4 Teile, 12 Passstifte CFK Ø4 in 24 Löchern je 7 tief (Ø-Stufe, die Hälften sind nur 10 dick)"),
      erwartet: { neu: 7, entfernt: 1, volumen: 1_200_000 - 24 * stift4, min: [0, 0, 0], max: [600, 100, 20] },
    },
    {
      aufbau: STANGE,
      antworten: ["stab=auto", "kanaele=keine", "ablage=zusammen", "fertig"],
      ergebnis: tr("Stange 1000 × 40 × 40 in 5 Teile mit Stabkanal CFK Ø10 längs durch alle Fugen (Stab 984 mm)"),
      erwartet: { neu: 5, entfernt: 1, volumen: 1_600_000 - achteck * 990, min: [0, 0, 0], max: [1000, 40, 40] },
    },
  ],
};
