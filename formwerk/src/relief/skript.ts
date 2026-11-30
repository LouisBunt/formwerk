// Skript-Hilfe für „relief.bild“ (Terminal/MCP, befehle.liste): Antwortfolge, Hinweise und Beispiele. Die Beispiele
// laufen ohne Bilddatei (eingebaute Testbilder) und ohne gespeichertes Projekt – sie rechnen, schreiben aber nichts
// (scripts/relief-test.ts führt sie wie scripts/fern-befehl-test.ts aus).

import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

export const RELIEF_SKRIPT: SkriptHilfe = {
  ablauf: [
    tr("Bild: bild=\"/pfad/foto.jpg\" (PNG, JPG, WebP; absolut oder ~/…) – oder ein Testbild: quelle=graukeil | verlauf | schachbrett"),
    tr("Nach Bedarf je Antwort ein Feld oder eine Gruppe: \"breite=100\", \"basis=0,6\", \"relief=2\", \"wechsel=0,7\", \"kontrast=1,2\", \"gamma=1\", \"helligkeit=0\", \"invertieren=an\", \"glaetten=0,2\", \"pxProMm=5\", \"budget=1000000\", \"rahmen=an\", \"rahmenBreite=3\" · \"modus=sw\" | \"modus=lithophan\" · \"reihenfolge=dunkel-unten\" | \"reihenfolge=hell-unten\""),
    "„fertig“ rechnet das Netz und schreibt <bild>-relief.3mf und <bild>-relief.stl neben das Projekt – ungespeichert neben das Bild; Testbild ohne gespeichertes Projekt: nur rechnen",
  ],
  hinweise: [
    tr("Schwarz-Weiß (Standard): dunkles Filament unten bis zur Wechselhöhe, darüber hell – der Grauton entsteht über die Dicke des hellen Filaments (HueForge-Prinzip)"),
    tr("wechsel gilt wie eingegeben; wechsel=0 folgt wieder der Basis"),
    tr("Den Farbwechsel setzt der Nutzer im Slicer auf die erste Schicht über der Wechselhöhe – die Meldung nennt „Farbwechsel bei Z … – im Slicer setzen“"),
    tr("Noch kein Szene-Objekt: das Relief landet nur in den Dateien (die Meldung nennt Pfade, Wechselhöhe, Volumen)"),
  ],
  beispiele: [
    {
      antworten: ["quelle=graukeil", "modus=sw", "reihenfolge=dunkel-unten", "breite=80", "basis=0,6", "relief=2", "wechsel=0", "rahmen=aus", "fertig"],
      ergebnis: tr("Graukeil 80 × 16 mm als Schwarz-Weiß-Relief mit einem Farbwechsel bei Z 0,6 (nur gerechnet)"),
      erwartet: { neu: 0, geaendert: 0, entfernt: 0, meldung: tr("Farbwechsel bei Z 0,6 mm – im Slicer setzen") },
    },
    {
      antworten: ["quelle=schachbrett", "modus=lithophan", "breite=50", "basis=0,8", "relief=2,4", "rahmen=an", "fertig"],
      ergebnis: tr("Schachbrett 50 × 50 mm als Lithophan mit Rahmen, ohne Wechsel (nur gerechnet)"),
      erwartet: { neu: 0, geaendert: 0, entfernt: 0, meldung: tr("Lithophan") },
    },
  ],
};
