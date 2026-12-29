// sprache: fest
// Skripthilfe & deterministische Beispiele mit analytischen Hüllquadern für alle 17 freiform.*-Befehle.
// Eingebunden in BESTAND in src/befehle/skript.ts (geprüft durch test:fern-befehle).

import type { SkriptHilfe } from "./protokoll.ts";

const FF_QUADER = [{ id: "freiform.grundform", antworten: ["quader", "radius=20", "segmente=2", "subdStufe=0", "schaerfe=1", "fertig"], auswaehlen: true }];
const BOX_MIN: [number, number, number] = [-20, -20, -20];
const BOX_MAX: [number, number, number] = [20, 20, 20];

export const FREIFORM_SKRIPT: Record<string, SkriptHilfe> = {
  "freiform.grundform": {
    ablauf: ["Formart (quadkugel, quader, zylinder, torus, schale, schaedel), Maße, Glättungsstufe 0..4 und Symmetrie festlegen."],
    beispiele: [
      { antworten: ["quader", "radius=20", "segmente=2", "subdStufe=0", "fertig"], ergebnis: "Freiform-Quader 40 × 40 × 40 mm mit Kontrollkäfig", erwartet: { neu: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
    hinweise: ["Besser als UV-Kugeln: Quad-Kugeln haben keine Pol-Artefakte und unterteilen sauber mit Catmull-Clark."],
  },
  "freiform.ausKoerper": {
    vorher: "CAD-Körper wählen",
    ablauf: ["Ziel-Kantenlänge in mm angeben (0 = automatisch) und als gleichmäßiges Freiform-Modell übernehmen."],
    beispiele: [
      {
        aufbau: [{ id: "koerper.quader", antworten: ["@0,0,0", "30 30", "20"], auswaehlen: true }],
        antworten: ["zielKantenLaengeMm=10", "fertig"],
        ergebnis: "Körper wird gleichmäßig vernetztes Freiform-Modell",
        erwartet: { geaendert: 1, min: [0, 0, 0], max: [30, 30, 20] },
      },
    ],
  },
  "freiform.auswahl": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Elementart (punkt, kante, flaeche) und Filter (richtung, bereich, schleife, treffer, indizes) wählen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["flaeche", "+z", "fertig"], ergebnis: "Obere Käfigflächen gewählt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.extrudieren": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Gewählte Käfigflächen um abstand mm herausziehen (optional skalierung, vektor, einzeln)."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["abstand=15", "skalierung=0.7", "fertig"], ergebnis: "Obere Flächen 15 mm verjüngt herausgezogen", erwartet: { geaendert: 1, min: BOX_MIN, max: [20, 20, 35] } },
    ],
  },
  "freiform.innenversatz": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Auf gewählten Käfigflächen einen konzentrischen Innenrahmen (faktor oder abstand, optional tiefe) erzeugen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["faktor=0.3", "tiefe=4", "fertig"], ergebnis: "Innenrahmen mit 4 mm Tiefe angelegt", erwartet: { geaendert: 1, min: BOX_MIN, max: [20, 20, 24] } },
    ],
  },
  "freiform.schleife": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Anzahl der Schnitte (1..16) und Verschiebefaktor (-1..+1) festlegen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["anzahl=2", "verschiebung=0", "fertig"], ergebnis: "Zwei neue Kantenschleifen im Kontrollkäfig", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.fase": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Gewählte Käfigkanten um breite mm abschrägen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["breite=3", "fertig"], ergebnis: "Käfigkanten 3 mm gefast", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.bruecke": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Zwei gegenüberliegende Flächen mit segmente Mantel-Quad-Ringen verbinden (Durchbruch oder Brücke)."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["segmente=2", "fertig"], ergebnis: "Wasserdichter Durchbruch zwischen Ober- und Unterseite", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.loeschen": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Aktion wählen (lochSchliessen, flaecheUndFuellen, punkteVerschmelzen, flaeche)."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["lochSchliessen", "fertig"], ergebnis: "Käfig bereinigt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.schaerfe": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Schärfewert 0..1 auf gewählte Kanten oder Punkte setzen (0 = weich, 1 = messerscharfer Grat)."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["wert=1", "fertig"], ergebnis: "Messerscharfe Kanten-Schärfe gesetzt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.unterteilen": {
    vorher: "Freiform-Objekt mit Kontrollkäfig wählen",
    ablauf: ["Glättungsstufe 0..4 einstellen oder mit backen: true fest als Sculpt-Netz einbacken."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["stufe=2", "fertig"], ergebnis: "Glättungsstufe 2 aktiv (scharfe Außenkanten erhalten 40 × 40 × 40 mm)", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.verformen": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Weicher Zug (weicherZug) oder Deformer (biegen, verjuengen, verdrehen) entlang einer Achse anwenden."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["verjuengen", "z", "faktorEnde=0.3", "fertig"], ergebnis: "Quader nach oben auf 30 % verjüngt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.pinsel": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Pinselart (ziehen, haken, auftragen, falte, abflachen, aufblasen, glaetten), Radius, Stärke und Bahn ausführen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["abflachen", "radius=14", "staerke=0.6", "fertig"], ergebnis: "Oberseite mit Abflachen-Pinsel bearbeitet", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.neuVernetzen": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Ziel-Kantenlänge in mm und Durchläufe angeben, um eine gleichmäßige wasserdichte Oberfläche zu erhalten."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["zielKantenLaengeMm=10", "iterationen=1", "fertig"], ergebnis: "Gleichmäßig neu vernetzte, wasserdichte Oberfläche", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.vereinfachen": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Anteil (0.05..0.95) oder zielDreiecke angeben, um die Dreieckszahl formtreu zu senken."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["faktor=0.5", "fertig"], ergebnis: "Dreieckszahl formtreu halbiert", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.boolesch": {
    vorher: "Ziel und mindestens ein Werkzeug wählen (Freiform oder CAD-Körper)",
    ablauf: ["Art (vereinen, abziehen, schnitt) und optional spielraumMm (Cosplay-Freischnitt) setzen."],
    beispiele: [
      {
        aufbau: [
          ...FF_QUADER,
          { id: "koerper.quader", antworten: ["@0,0,0", "30 30", "30"], auswaehlen: true },
        ],
        antworten: ["abziehen", "fertig"],
        ergebnis: "Körper absturzfrei vom Freiform-Modell abgezogen",
        erwartet: { geaendert: 1, entfernt: 1, min: BOX_MIN, max: BOX_MAX },
      },
    ],
  },
  "freiform.verdicken": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Wandstärke in mm wählen, um eine Schale wasserdicht zu verdicken."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["wandMm=3", "innen", "fertig"], ergebnis: "Freiform-Modell wasserdicht um 3 mm nach innen verdickt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.gitter": {
    vorher: "Freiform-Objekt wählen",
    ablauf: ["Aktion (anlegen, ziehen, backen, zuruecksetzen), Auflösung [nx, ny, nz] sowie Filter/Punkte und Versatz oder Skalierung setzen."],
    beispiele: [
      { aufbau: FF_QUADER, antworten: ["anlegen", "fertig"], ergebnis: "Elastisches 3×3×3-Verformungsgitter um das Objekt angelegt", erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX } },
    ],
  },
  "freiform.anschmiegen": {
    vorher: "Freiform-Objekt und mindestens ein Formkern-Objekt wählen (oder Gliederpuppe in der Szene)",
    ablauf: ["Polster-Abstand in mm und Modus (schale, schutz, oberflaeche) wählen, um das Teil kollisionsfrei an den Formkern anzupassen."],
    beispiele: [
      {
        aufbau: [
          ...FF_QUADER,
          { id: "koerper.kugel", antworten: ["@0,0,-45", "15"], auswaehlen: true },
        ],
        antworten: ["abstandMm=4", "schutz", "fertig"],
        ergebnis: "Freiform-Modell mit 4 mm Polsterabstand um den Formkern freigehalten",
        erwartet: { geaendert: 1, min: BOX_MIN, max: BOX_MAX },
      },
    ],
  },
};
