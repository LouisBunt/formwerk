// Skript-Hilfe des Stempel-Makers (befehle.liste, MCP). Die Beispiele nutzen das eingebaute Schachbrett – Schriften und
// Dateien sind je Rechner verschieden. Sollwerte analytisch (stempel.ts Kopf): 32 Felder à (32² − ½) px² bei 0,25 mm/px,
// Platte 70 × 70 (Bild 64 + 2 × Rand 3) mit Eckradius 2, Dicke 3, Relief 2; Knauf Ø20 × 30: Kragen 15 hoch bis R 25.
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

const RELIEF = 32 * (32 * 32 - 0.5) * 0.25 ** 2 * 2;
const PLATTE = (70 * 70 - (4 - Math.PI) * 4) * 3;
const KNAUF = Math.PI * 100 * 15 + (Math.PI * 15 * (100 + 250 + 625)) / 3;

export const STEMPEL_SKRIPT: SkriptHilfe = {
  ablauf: [
    tr("quelle=text|bild|kontur wählt das Motiv; danach Zahlen „Größe Relief“ (Text: Schrifthöhe, sonst Breite in mm) und „fertig“"),
    "Text: text=…, Schrift mit suche=… (Trefferliste) und schrift=<voller Name>; Bild: bild=/pfad/bild.png (PNG, JPG, WebP) oder bild=testbild:schachbrett, schwelle=0.5, invertieren=an; Kontur: kontur=/pfad/logo.svg",
    tr("Bild- und SVG-Dateien liest der Stempel per Fern (und in Rezepten) nur, wenn der Nutzer sie einmal selbst im Stempel gewählt hat – Formwerk merkt sie sich auf seinem Rechner; sonst scheitert „fertig“ mit „… nicht gelesen“ und dem Weg zur Freigabe; testbild:… geht immer"),
  ],
  hinweise: [
    tr("Das Relief steht gespiegelt auf der Platte (Spiegel genau einmal) – der Abdruck liest sich richtig. Ergebnis in Drucklage: Griff unten auf Z = 0, Stempelfläche oben, mittig um den Ursprung"),
    tr("Felder: platte, rand, ecke (mm), form=rechteck|rund, griff=knauf|ohne, griffDurchmesser, griffHoehe; Bild: glaetten (mm), aufloesung (Pixel je mm)"),
    tr("Prüfung: minSteg und minSpalt (Startwert 0,9 = 2 × Linie 0,45). Feinere Striche meldet der Befehl als „zu fein“, unter 1,2 mm als zart, engere Spalte als Warnung – gebaut wird trotzdem"),
    tr("Später ändern: erzeuger.setzen {id, parameter} oder Umschalt+E. Fehlt die Schrift, scheitert „fertig“ mit „Schrift … ist hier nicht installiert“"),
  ],
  beispiele: [
    {
      antworten: ["quelle=bild", "bild=testbild:schachbrett", "griff=ohne", "64 2", "fertig"],
      ergebnis: tr("Schachbrett-Stempel 64 mm breit ohne Griff: Platte 70 × 70 × 3, 32 Felder 2 mm erhaben"),
      erwartet: { neu: 1, volumen: PLATTE + RELIEF, min: [-35, -35, 0], max: [35, 35, 5] },
    },
    {
      antworten: ["quelle=bild", "bild=testbild:schachbrett", "griff=knauf", "64 2", "fertig"],
      ergebnis: tr("Derselbe Stempel mit Knauf Ø20 × 30 mm unten (45°-Kragen), Gesamthöhe 35 mm"),
      erwartet: { neu: 1, volumen: PLATTE + RELIEF + KNAUF, min: [-35, -35, 0], max: [35, 35, 35] },
    },
    {
      antworten: ["quelle=bild", "bild=testbild:schachbrett", "invertieren=an", "griff=ohne", "64 2", "fertig"],
      ergebnis: tr("Invertiert: die 32 hellen Felder werden Relief – gleiche Fläche, gleiche Platte"),
      erwartet: { neu: 1, volumen: PLATTE + RELIEF, min: [-35, -35, 0], max: [35, 35, 5] },
    },
  ],
};
