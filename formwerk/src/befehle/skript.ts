// Skript-Hilfe je Befehl (docs/fernsteuerung.md#befehle-finden): Voraussetzung, Antwortfolge und Beispiele für
// Terminal und MCP (befehle.liste liefert sie mit). Jedes Beispiel ist zugleich ein Test (scripts/fern-befehl-test.ts):
// frische Szene, Aufbau, die Antworten, dann `erwartet` – stimmt eine Hilfe nicht mehr mit dem Befehl überein, fällt
// das dort auf und nicht erst bei einem LLM, das ihr folgt. Darum nennt jedes Beispiel, das etwas erzeugt oder
// ändert, seinen Hüllquader (min/max: Lage, Maße, Richtung – Anzahl und Volumen allein merken vertauschte Achsen
// nicht), jedes Kurven-Beispiel seine Regionen (geschlossen oder offen).
//
// Befehle mit Dateidialog oder reiner Oberflächen-Wirkung laufen nicht über befehl.ausfuehren (fern: false) –
// `stattdessen` nennt die Fern-Methode.
//
// Ohne Maus gibt es keine „Mausrichtung“: getippte Breite/Tiefe zeigen nach +X/+Y der Ebene, Längen der Polylinie
// nach +X. Wer etwas anderes will, gibt Punkte an – das steht in den Hinweisen der betroffenen Befehle.

import { lochMasse } from "../daten/normteile.ts";
import { startZugabe } from "../daten/startwerte.ts";
import { STEMPEL_SKRIPT } from "../stempel/skript.ts";
import type { SkriptBeispiel, SkriptHilfe } from "../fern/protokoll.ts";
import { AUSSCHNITT_SKRIPT, AUSSCHNITTE_ENTFERNEN_SKRIPT } from "../werkzeuge/ausschnitt-plan.ts";
import { ARMIERUNG_SKRIPT } from "../werkzeuge/armierung-skript.ts";
import { RELIEF_SKRIPT } from "../relief/skript.ts";
import { SKIZZEN_SKRIPTE, SKIZZENMASS_ABLAUF, SKIZZENMASS_BEISPIELE } from "../skizze/skript.ts";
import { angemeldetePlugins } from "../plugins/anmeldung.ts";
import { befehl, skriptSetzen } from "./register.ts";
import { ZERLEGER_SKRIPT } from "../zerleger/skript.ts";
import { KOLLISION_SKRIPT } from "../werkzeuge/kollision-skript.ts";
import { UMWANDELN_SKRIPT } from "../umwandeln/skript.ts";
import { DRUCKFERTIG_SKRIPT } from "../netz/druckfertig-skript.ts";
import { FREIFORM_SKRIPT } from "../fern/freiform-skript.ts";

// Wiederkehrende Zeilen
const ERSTER_PUNKT = "„@x,y,z“ auf der Konstruktionsebene (Boden, Z = 0) – auf einer ebenen Körperfläche „@x,y,z|objekt|tag“ (der Rest des Befehls liegt dann in dieser Fläche) – oder „X Y“ getippt";
// ein Startpunkt neben der Zeichenebene wird nicht mehr still projiziert
const NEBEN_DER_EBENE = "Liegt der erste Punkt neben der Zeichenebene, zeichnet Formwerk auf der ebenen Körperfläche durch ihn (± 0,001 mm) – sonst auf einer parallelen Ebene durch ihn und meldet das als Warnung („Zeichenebene auf Z = 4 angehoben“)";
const BEZUG = "Optional zuerst „bezug=mitte“: der erste Punkt ist dann die Mitte der Grundfläche, getippte Breite/Tiefe gelten zentriert (Standard „ecke“; per Fern nicht gemerkt)";
const OHNE_MAUS = "Getippte Maße zeigen ohne Maus nach +X/+Y der Ebene – für andere Richtungen die Gegenecke als Punkt angeben";
const HOEHE = "Höhe: Zahl (negativ = auf die andere Seite der Ebene) – oder ein Punkt, dessen Abstand entlang der Normale zählt";
const AUSWAHL_OBJEKTE = "Objekte auswählen: auswahl {objekte: [ids]} in befehl.ausfuehren (oder vorher auswahl.setzen)";
const ZWEI_KOERPER = "Mindestens zwei Körper auswählen: auswahl {objekte: [ziel, werkzeug …]} – der erste ist das Ziel, die übrigen werden verbraucht";
const KANTEN = "Kanten eines Körpers auswählen: auswahl {teile: [{objekt, art: \"kante\", filter: {…}}]} direkt im Befehl (oder {objekt, art, tags: [..]}) – teile.suchen zeigt vorher, was der Filter trifft";

// Bausteine für Beispiele: Aufbau-Schritte in Welt-mm. Quader 20 × 20 × 10 ab dem Ursprung (x, y ∈ [0, 20], z ∈ [0, 10]).
const quader = (ecke: string, masse: string, hoehe: string, auswaehlen = true) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen });
const WUERFEL = quader("@0,0,0", "10 10", "10"); // 1000 mm³
const PLATTE = quader("@0,0,0", "20 20", "10"); // 4000 mm³
const QUADER_40 = quader("@0,0,0", "40 20", "5"); // 4000 mm³ (Drehen/Skalieren)
const OBERE_VORDERKANTE = { art: "kante" as const, filter: { typ: "linie" as const, z: 10, extrem: "vorne" as const } }; // y = 0, z = 10, 20 lang
const OBERSEITE = { art: "flaeche" as const, filter: { extrem: "oben" as const } }; // z = 10

// Bohrungs-Beispiele: Platte 20 × 20 × 10, Loch senkrecht von oben in der Mitte. Erwartete Volumen analytisch aus
// Norm + Zugabe (Startwerte) – wie die Werkzeuge in bohrgeometrie.ts sie aufbauen
const ZUGABE = startZugabe(); // Startwerte (daten/startwerte.ts): Loch 0,2 · Senkung 0,25 · Einschmelz 0,1
const M3_DURCH = lochMasse("M3", "durchgang", { passung: "normal" }, ZUGABE);
const M5_DURCH = lochMasse("M5", "durchgang", { passung: "normal" }, ZUGABE); // 5,5 + 0,2 (Wand ziehen)
const M3_SENK = lochMasse("M3", "senkkopf", { passung: "normal" }, ZUGABE);
const M3_EINSATZ = lochMasse("M3", "einschmelz", { passung: "normal" }, ZUGABE);
const MM = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");
const kreis = (d: number) => (Math.PI * d * d) / 4;
const stumpf = (r1: number, r2: number, h: number) => (Math.PI * h * (r1 * r1 + r1 * r2 + r2 * r2)) / 3;
// Schaft über die ganze Wand, dazu der Kegel (rk an der Fläche → rs nach h = rk − rs) ohne den Schaft darin
function senkVolumen(m: typeof M3_SENK, wand: number): number {
  const [rs, rk] = [m.schaft.d / 2, m.kopf!.d / 2];
  const h = rk - rs;
  return Math.PI * rs * rs * wand + stumpf(rk, rs, h) - Math.PI * rs * rs * h;
}
// Einsatztasche bis zu ihrer Tiefe, 45°-Einführfase (re + f → re über f) ohne die Tasche darin, Schaft bis `ende`
function einsatzVolumen(m: typeof M3_EINSATZ, ende: number): number {
  const re = m.einsatz!.d / 2, te = m.einsatz!.tiefe, rs = m.schaft.d / 2, f = m.fase;
  return Math.PI * re * re * te + stumpf(re + f, re, f) - Math.PI * re * re * f + Math.PI * rs * rs * (ende - te);
}

const fern = (stattdessen: string | undefined, ablauf: string, hinweise?: string[]): SkriptHilfe => ({
  fern: false,
  ...(stattdessen && { stattdessen }),
  ablauf: [ablauf],
  ...(hinweise && { hinweise }),
  beispiele: [],
});

const tief = <T>(x: T): T => {
  if (x && typeof x === "object") {
    for (const v of Object.values(x)) tief(v);
    Object.freeze(x);
  }
  return x;
};

const BESTAND: Record<string, SkriptHilfe> = {
  ...SKIZZEN_SKRIPTE, // Bogen, Trimmen, Bedingung, Ecke, Versatz, In Skizze übernehmen
  "druck.armierung": ARMIERUNG_SKRIPT,
  "erzeuger.stempel": STEMPEL_SKRIPT, // 0.95 Stempel-Maker
  // ── Kurven ────────────────────────────────────────────────────────────────────────────────────────────
  "kurven.rechteck": {
    ablauf: [BEZUG, `Erste Ecke (bzw. Mitte): ${ERSTER_PUNKT}`, "Gegenecke: „@x,y,z“ – oder „Breite Tiefe“ getippt (eine Zahl = Quadrat)"],
    hinweise: [OHNE_MAUS, NEBEN_DER_EBENE, "Geschlossene Kurven bilden Regionen (Ergebnis: regionen) – Hochziehen nimmt die gewählte Kurve oder Region"],
    beispiele: [
      { antworten: ["@0,0,0", "40 20"], ergebnis: "Rechteck 40 × 20 mm auf dem Boden, eine Region", erwartet: { neu: 1, regionen: 1, min: [0, 0, 0], max: [40, 20, 0] } },
      { antworten: ["@-10,-10", "@10,10,0"], ergebnis: "Quadrat 20 × 20 mm um den Ursprung, über zwei Punkte", erwartet: { neu: 1, regionen: 1, min: [-10, -10, 0], max: [10, 10, 0] } },
      { antworten: ["5 5", "10"], ergebnis: "Quadrat 10 × 10 mm ab (5, 5) – Ecke getippt, eine Zahl", erwartet: { neu: 1, regionen: 1, min: [5, 5, 0], max: [15, 15, 0] } },
      { antworten: ["bezug=mitte", "@10,10,0", "20 10"], ergebnis: "Rechteck 20 × 10 um die Mitte (10, 10)", erwartet: { neu: 1, regionen: 1, min: [0, 5, 0], max: [20, 15, 0] } },
    ],
  },
  "kurven.kreis": {
    ablauf: [`Mittelpunkt: ${ERSTER_PUNKT}`, "Radius: Zahl – oder ein Punkt auf dem Umfang"],
    beispiele: [
      { antworten: ["@0,0,0", "10"], ergebnis: "Kreis r = 10 mm um den Ursprung, eine Region", erwartet: { neu: 1, regionen: 1, min: [-10, -10, 0], max: [10, 10, 0] } },
      { antworten: ["@20,0,0", "@20,15,0"], ergebnis: "Kreis r = 15 mm, Radius über einen Punkt", erwartet: { neu: 1, regionen: 1, min: [5, -15, 0], max: [35, 15, 0] } },
    ],
  },
  "koerper.drehen": {
    vorher: "Eine geschlossene gezeichnete Fläche (Region) auswählen oder im Befehl anklicken",
    ablauf: [
      "Option achse=x|y|z (oder eine gerade Kante/Linie anklicken)",
      "Winkel in Grad als Zahl („360“ oder „180“) bzw. winkel=… (1 … 360)",
      "„fertig“ übernimmt den Drehkörper als neuen Körper",
    ],
    hinweise: ["Das Profil darf die Drehachse berühren (Vollkörper), aber nicht schneiden"],
    beispiele: [
      {
        aufbau: [{ id: "kurven.rechteck", antworten: ["@10,0,0", "10 15"], auswaehlen: true }],
        antworten: ["achse=y", "fertig"],
        ergebnis: "Hohlzylinder (Ring) um die Y-Achse: Außenradius 20, Innenradius 10, Höhe 15",
        erwartet: { neu: 1, min: [-20, 0, -20], max: [20, 15, 20], volumen: Math.PI * (20 * 20 - 10 * 10) * 15 },
      },
    ],
  },
  "koerper.loft": {
    vorher: "Mindestens zwei geschlossene gezeichnete Flächen auf verschiedenen Ebenen (ausgewählt oder im Befehl anklicken)",
    ablauf: [
      "Geschlossene Flächen nacheinander anklicken (falls nicht schon mindestens zwei gewählt sind)",
      "Option form=glatt|gerade (Standard glatt)",
      "„fertig“ formt den Übergang als neuen Körper",
    ],
    hinweise: ["Unterstützt geschlossene Flächen ohne Löcher (Kreise exakt als Ellipse, übrige als Rand-Spline)"],
    beispiele: [
      {
        aufbau: [
          { id: "kurven.kreis", antworten: ["@0,0,0", "20"] },
          { id: "ebene.versetzt", antworten: ["@0,0,0", "30"] },
          { id: "kurven.kreis", antworten: ["@0,0,30|Ebene 1", "10"] },
        ],
        antworten: ["@0,0,0", "@0,0,30", "form=gerade", "fertig"],
        ergebnis: "Kegelstumpf von R = 20 auf Z = 0 bis R = 10 auf Z = 30",
        erwartet: { neu: 1, min: [-20, -20, 0], max: [20, 20, 30], volumen: stumpf(20, 10, 30) },
      },
    ],
  },
  "koerper.sweep": {
    vorher: "Eine geschlossene gezeichnete Fläche (Profil) und eine Pfad-Kurve/Skizze (z. B. Polylinie oder Bogen)",
    ablauf: [
      "Falls nicht vorausgewählt: geschlossene Fläche (Profil) anklicken",
      "Pfad-Kurve, Skizzenzug oder Körperkante anklicken (z. B. „@x,y,z|Skizze 2“)",
      "Option ecken=eckig|rund (Standard eckig = Gehrung)",
      "„fertig“ übernimmt den ausgetragenen Körper",
    ],
    hinweise: ["Unterstützt auch Hohlprofile (Region mit Loch) und zusammenhängende Skizzenzüge aus Linien und Bögen"],
    beispiele: [
      {
        aufbau: [
          quader("@0,0,0", "20 20", "20", false),
          { id: "kurven.kreis", antworten: ["@20,10,10", "2"] },
          { id: "kurven.polylinie", antworten: ["@25,10,0", "@55,10,0", "fertig"] },
        ],
        antworten: ["@20,10,10", "@40,10,0", "fertig"],
        ergebnis: "Kreis r = 2 entlang 30 mm Strecke nach +X ausgetragen (Zylinder V = 120π)",
        erwartet: { neu: 1, min: [20, 8, 8], max: [50, 12, 12], volumen: Math.PI * 4 * 30 },
      },
    ],
  },
  "koerper.teilen": {
    vorher: "Einen oder mehrere Körper auswählen (optional mit Konstruktionsebene als Schnittebene)",
    ablauf: [
      "Option ebene=x|y|z (oder Konstruktionsebene bzw. ebene Fläche anklicken)",
      "Lage in mm als Zahl (bzw. lage=…; bei gewählter Ebene Versatz in mm)",
      "Option behalten=beide|unten|oben (Standard beide)",
      "„fertig“ teilt den Körper in einem Schritt",
    ],
    hinweise: ["Erhält Platzierung, Gruppenzugehörigkeit und Flächenfarben auf beiden Seiten"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 20", "20")],
        antworten: ["ebene=z", "8", "fertig"],
        ergebnis: "Würfel 20 mm an Z = 8 in zwei Körper (3 200 und 4 800 mm³) geteilt",
        erwartet: { neu: 2, entfernt: 1, min: [0, 0, 0], max: [20, 20, 20], volumen: 8000 },
      },
      {
        aufbau: [quader("@0,0,0", "20 20", "20")],
        antworten: ["ebene=z", "8", "behalten=unten", "fertig"],
        ergebnis: "Nur die untere Hälfte bis Z = 8 (3 200 mm³) behalten",
        erwartet: { neu: 1, entfernt: 1, min: [0, 0, 0], max: [20, 20, 8], volumen: 3200 },
      },
    ],
  },
  "bearbeiten.schraege": {
    vorher: "Flächen eines Körpers auswählen (oder per parameter {flaechen, winkel, richtung?, neutral?})",
    ablauf: ["Winkel in Grad tippen (−85…85°, z. B. „5“), optional „achse=z|x|y“ und „seite=oben|unten“, „fertig“"],
    hinweise: ["Neigt die gewählten Flächen relativ zur Neutralebene (Standard: Boden des Körpers)"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { flaechen: { objekt: "Quader 1", art: "flaeche", filter: { extrem: "rechts" } }, winkel: 5 },
        ergebnis: "Rechte Seitenwand eines Quaders 20 × 10 × 15 um 5° nach innen geneigt",
        erwartet: { geaendert: 1, min: [0, 0, 0], max: [20, 10, 15] },
      },
    ],
  },
  "koerper.gewinde": {
    ablauf: ["Parameter {art?: \"aussen\"|\"innen\", groesse?, durchmesser?, steigung?, laenge?, spiel?, links?, basis?, achse?, ziel?}"],
    beispiele: [
      {
        antworten: [],
        parameter: { art: "aussen", groesse: "M8", laenge: 10 },
        ergebnis: "Echtes 3D-Außengewinde M8×1,25 × 10 mm am Ursprung",
        erwartet: { neu: 1, min: [-4, -4, 0], max: [4, 4, 10] },
      },
    ],
  },
  "koerper.rippe": {
    ablauf: ["Parameter {start, ende, dicke?, hoehe?, richtung?, lage?: \"mittig\"|\"links\"|\"rechts\", ziel?}"],
    beispiele: [
      {
        antworten: [],
        parameter: { start: [0, 5, 0], ende: [20, 5, 0], dicke: 4, hoehe: 10 },
        ergebnis: "Rippe 20 × 4 × 10 mm mittig auf Y = 5",
        erwartet: { neu: 1, volumen: 800, min: [0, 3, 0], max: [20, 7, 10] },
      },
    ],
  },
  "bearbeiten.flaecheEntfernen": {
    vorher: "Körper mit Bohrung, Rundung oder Fase und markierter(n) Fläche(n)",
    ablauf: ["Parameter {ziel?, flaechen?: number[]}"],
    beispiele: [
      {
        aufbau: [
          quader("@0,0,0", "20 20", "10"),
          { id: "bearbeiten.rundung", auswahl: { teile: [{ objekt: "Quader 1", ...OBERE_VORDERKANTE }] }, antworten: ["2"] },
        ],
        teile: { art: "flaeche", filter: { typ: "zylinder" } },
        antworten: [],
        ergebnis: "Gerundete Kante wird direkt wieder zu einem 20×20×10-Quader geheilt",
        erwartet: { geaendert: 1, volumen: 4000, min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },
  "bearbeiten.rundungAendern": {
    vorher: "Körper mit markierter Rundungs- oder Fasenfläche",
    ablauf: ["Parameter {mass, art?: \"rundung\"|\"fase\", ziel?, flaechen?: number[]}"],
    beispiele: [
      {
        aufbau: [
          quader("@0,0,0", "20 20", "10"),
          { id: "bearbeiten.rundung", auswahl: { teile: [{ objekt: "Quader 1", ...OBERE_VORDERKANTE }] }, antworten: ["2"] },
        ],
        teile: { art: "flaeche", filter: { typ: "zylinder" } },
        antworten: [],
        parameter: { art: "fase", mass: 3 },
        ergebnis: "2-mm-Rundung wird direkt in eine 3-mm-Fase geändert (V = 4000 − 0,5·3·3·20 = 3910)",
        erwartet: { geaendert: 1, volumen: 3910, min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },
  "bearbeiten.flaecheTeilen": {
    vorher: "Körper oder Fläche(n) auswählen",
    ablauf: ["Parameter {punkt?, normale?, achse?: \"x\"|\"y\"|\"z\", position?, ziel?, flaechen?: number[]}"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "10")],
        teile: { art: "flaeche", filter: { extrem: "oben" } },
        antworten: [],
        parameter: { achse: "x", position: 8 },
        ergebnis: "Oberseite des Quaders bei X = 8 geteilt, Volumen unverändert",
        erwartet: { geaendert: 1, volumen: 2000, min: [0, 0, 0], max: [20, 10, 10] },
      },
    ],
  },
  "bearbeiten.verdicken": {
    vorher: "Eine oder mehrere Flächen eines Körpers auswählen",
    ablauf: ["Parameter {dicke, richtung?: \"aussen\"|\"innen\"|\"mitte\", ziel?, flaechen?: number[]}"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "10")],
        teile: { art: "flaeche", filter: { extrem: "oben" } },
        antworten: [],
        parameter: { dicke: 3, richtung: "aussen" },
        ergebnis: "Oberseite 20×10 um 3 mm nach außen zu eigenem Körper verdickt (V = 600)",
        erwartet: { neu: 1, volumen: 600, min: [0, 0, 10], max: [20, 10, 13] },
      },
    ],
  },
  "kurven.ellipse": {
    ablauf: ["Parameter {mitte?, a, b, winkel?, normale?, xAchse?}"],
    beispiele: [
      {
        antworten: [],
        parameter: { mitte: [0, 0, 0], a: 20, b: 10 },
        ergebnis: "Geschlossene Ellipse mit Halbachsen 20 × 10 mm und abgeleiteter Fläche",
        erwartet: { neu: 2, regionen: 1, min: [-20, -10, 0], max: [20, 10, 0] },
      },
    ],
  },
  "kurven.spline": {
    ablauf: ["Parameter {punkte: [x,y,z][], geschlossen?: boolean}"],
    beispiele: [
      {
        antworten: [],
        parameter: { punkte: [[0, 0, 0], [10, 5, 0], [20, 0, 0]], geschlossen: false },
        ergebnis: "Glatter offener Spline durch drei Punkte",
        erwartet: { neu: 1, regionen: 0, min: [0, 0, 0], max: [20, 5, 0] },
      },
    ],
  },
  "kurven.helix": {
    ablauf: ["Parameter {radius, steigung, windungen, basis?, achse?, links?}"],
    beispiele: [
      {
        antworten: [],
        parameter: { radius: 10, steigung: 5, windungen: 2 },
        ergebnis: "3D-Helix mit Radius 10 mm, Steigung 5 mm und 2 Windungen (Höhe 10 mm)",
        erwartet: { neu: 1, regionen: 0, min: [-10, -10, 0], max: [10, 10, 10] },
      },
    ],
  },
  "koerper.aufwickeln": {
    vorher: "Optional zylindrische Fläche eines Körpers markieren",
    ablauf: ["Parameter {zylinder?, konturen?, text?, schrift?, hoehe?, versatzU?, versatzV?, tiefe, modus?: \"neu\"|\"vereinen\"|\"abziehen\", ziel?, flaeche?}"],
    beispiele: [
      {
        antworten: [],
        parameter: {
          zylinder: { basis: [0, 0, 0], achse: [0, 0, 1], radius: 15 },
          konturen: [[[0, 4], [10, 4], [10, 10], [0, 10]]],
          tiefe: 2,
          modus: "neu",
        },
        ergebnis: "10 × 6 mm Rechteck um 2 mm erhaben auf Zylinder R = 15 gewickelt (V = 128)",
        erwartet: {
          neu: 1,
          volumen: 128,
          min: [15 * Math.cos(10 / 15), 0, 4],
          max: [17, 17 * Math.sin(10 / 15), 10],
        },
      },
    ],
  },
  "objekt.werkstoff": {
    vorher: "Einen oder mehrere Körper auswählen",
    ablauf: ["Werkstoff per parameter {werkstoff: \"alu\"|\"pla\"|\"stahl\"|...|null} zuweisen oder entfernen"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { werkstoff: "alu" },
        ergebnis: "Quader erhält Werkstoff Aluminium (2,7 g/cm³)",
        erwartet: { geaendert: 1, volumen: 3000, min: [0, 0, 0], max: [20, 10, 15] },
      },
    ],
  },
  "messen.stueckliste": {
    ablauf: ["Optional parameter {format: \"csv\"|\"markdown\"|\"json\", umfang: \"sichtbar\"|\"auswahl\"|\"alle\"}"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { format: "markdown" },
        ergebnis: "Stückliste mit 1 Position und 1 Teil berechnet",
        erwartet: { neu: 0, meldung: "Stückliste: 1 Positionen, 1 Teile" },
      },
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { format: "json", umfang: "sichtbar" },
        ergebnis: "Stückliste der sichtbaren Teile berechnet",
        erwartet: { neu: 0, meldung: "Stückliste: 1 Positionen, 1 Teile" },
      },
    ],
  },
  "baugruppe.komponente": {
    vorher: "Einen oder mehrere Körper auswählen",
    ablauf: ["Optional parameter {name}"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { name: "Halter" },
        ergebnis: "Komponente „Halter“ aus dem gewählten Quader angelegt",
        erwartet: { neu: 0, meldung: "Komponente „Halter“ angelegt" },
      },
    ],
  },
  "baugruppe.instanz": {
    vorher: "Mindestens eine Komponente muss im Projekt existieren",
    ablauf: ["Optional parameter {komponente?, versatz?: [x,y,z], name?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "20 10", "15"] },
          { id: "baugruppe.komponente", antworten: [], auswahl: { objekte: ["Quader 1"] } },
        ],
        antworten: [],
        parameter: { komponente: "Quader 1", versatz: [40, 0, 0] },
        ergebnis: "Verknüpfte Instanz von „Quader 1“ bei X +40 mm eingefügt",
        erwartet: { neu: 1, volumen: 3000, min: [40, 0, 0], max: [60, 10, 15] },
      },
    ],
  },
  "baugruppe.aufloesen": {
    vorher: "Mindestens eine Instanz auswählen",
    ablauf: ["Wandelt die gewählte Instanz in einen eigenständigen Körper um"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "20 10", "15"] },
          { id: "baugruppe.komponente", antworten: [], auswahl: { objekte: ["Quader 1"] } },
          { id: "baugruppe.instanz", antworten: [], auswaehlen: true },
        ],
        antworten: [],
        parameter: {},
        ergebnis: "Instanz bei X +40 mm in eigenständigen Körper umgewandelt",
        erwartet: { neu: 1, entfernt: 1, volumen: 3000, min: [40, 0, 0], max: [60, 10, 15] },
      },
    ],
  },
  "baugruppe.gelenk": {
    vorher: "Zwei Objekte in der Szene (Bezugsobjekt a und Kindobjekt b) oder zwei markierte Flächen",
    ablauf: ["Parameter {art: \"starr\"|\"dreh\"|\"schiebe\"|\"zylindrisch\", a?, b?, flaecheA?, flaecheB?, umdrehen?, ursprungA?, achseA?, ursprungB?, achseB?, wert?, min?, max?, kopplung?, name?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@30,0,0", "10 10", "10"] },
        ],
        antworten: [],
        parameter: { art: "dreh", a: "Quader 1", b: "Quader 2", ursprungA: [10, 0, 0], achseA: [0, 0, 1], ursprungB: [0, 0, 0], achseB: [0, 0, 1], wert: 90 },
        ergebnis: "Drehgelenk 90° richtet Quader 2 am Ursprung [10, 0, 0] von Quader 1 aus",
        erwartet: { geaendert: 1, volumen: 1000, min: [10, 0, 0], max: [20, 10, 10] },
      },
    ],
  },
  "baugruppe.bewegen": {
    vorher: "Mindestens ein Gelenk im Projekt",
    ablauf: ["Parameter {gelenk?, wert, versatz?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "baugruppe.gelenk", antworten: [], auswahl: { objekte: ["Quader 1", "Quader 2"] } },
        ],
        antworten: [],
        parameter: { wert: 90 },
        ergebnis: "Drehgelenk auf 90° gefahren",
        erwartet: { geaendert: 1, volumen: 1000, min: [0, 0, 0], max: [10, 10, 10] },
      },
    ],
  },
  "baugruppe.koppeln": {
    vorher: "Mindestens zwei Gelenke im Projekt",
    ablauf: ["Parameter {gelenk?, quelle: string|null, faktor?, versatz?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@20,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@40,0,0", "10 10", "10"] },
          { id: "baugruppe.gelenk", antworten: [], auswahl: { objekte: ["Quader 1", "Quader 2"] } },
          { id: "baugruppe.gelenk", antworten: [], auswahl: { objekte: ["Quader 1", "Quader 3"] } },
        ],
        antworten: [],
        parameter: { gelenk: "Drehgelenk Quader 1 – Quader 3", quelle: "Drehgelenk Quader 1 – Quader 2", faktor: -0.5 },
        ergebnis: "Zweites Drehgelenk gegenläufig 1:2 an das erste gekoppelt",
        erwartet: { neu: 0, meldung: "gekoppelt" },
      },
    ],
  },
  "baugruppe.gelenkLoeschen": {
    vorher: "Mindestens ein Gelenk im Projekt",
    ablauf: ["Parameter {gelenk?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "baugruppe.gelenk", antworten: [], auswahl: { objekte: ["Quader 1", "Quader 2"] }, auswaehlen: true },
        ],
        antworten: [],
        parameter: {},
        ergebnis: "Gelenk entfernt",
        erwartet: { neu: 0, meldung: "entfernt" },
      },
    ],
  },
  "baugruppe.explosion": {
    vorher: "Mindestens zwei sichtbare Teile in der Szene",
    ablauf: ["Parameter {art?: \"radial\"|\"x\"|\"y\"|\"z\"|\"stapel\", faktor?: 0..10, abstand?, zuruecksetzen?}"],
    beispiele: [
      {
        aufbau: [
          { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] },
          { id: "koerper.quader", antworten: ["@20,0,0", "10 10", "10"] },
        ],
        antworten: [],
        parameter: { art: "x", faktor: 1, abstand: 20 },
        ergebnis: "Zwei Quader entlang X je 10 mm auseinandergezogen",
        erwartet: { geaendert: 2, volumen: 2000, min: [-10, 0, 0], max: [40, 10, 10] },
      },
    ],
  },
  "normteil.einfuegen": {
    ablauf: ["Parameter {art: \"schraube_zylinder\"|\"schraube_senkkopf\"|\"mutter\"|\"scheibe\"|\"kugellager\"|\"aluprofil\"|\"einschmelzmutter\"|\"nema\"|\"linearfuehrung\"|\"gt2_riemenscheibe\"|\"hammermutter\", groesse?, laenge?, mitGewinde?, position?, alsKomponente?}"],
    beispiele: [
      {
        antworten: [],
        parameter: { art: "kugellager", groesse: "608" },
        ergebnis: "DIN 625 Kugellager 608 (Ø 8×22×7 mm) als Komponente eingefügt",
        erwartet: { neu: 1, min: [-11, -11, 0], max: [11, 11, 7] },
      },
    ],
  },
  "datei.zeichnung": {
    vorher: "Mindestens ein sichtbarer Körper in der Szene",
    ablauf: ["Optional parameter {format: \"pdf\"|\"svg\"|\"dxf\", blatt: \"a4\"|\"a3\", ansicht: \"alle4\"|\"vorne\"|\"oben\"|\"rechts\"|\"iso\", schnitt?: \"x\"|\"y\"|\"z\"|null, schnittPos?, verdeckt?, masse?, mittellinien?, bohrungen?, stueckliste?, ballons?, eigeneMasse?, detail?}"],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "20 10", "15")],
        antworten: [],
        parameter: { format: "pdf", blatt: "a4", ansicht: "alle4" },
        ergebnis: "Technische 2D-Zeichnung (A4, 4 Ansichten) als Vektor-PDF erzeugt",
        erwartet: { neu: 0, meldung: "2D-Zeichnung erstellt" },
      },
    ],
  },
  "kurven.polylinie": {
    ablauf: [
      `Startpunkt: ${ERSTER_PUNKT}`,
      "Weitere Punkte: „@x,y,z“ – oder eine Länge (Zahl). Ab drei Punkten schließt der Startpunkt den Linienzug",
      "„fertig“ beendet ihn offen (ab zwei Punkten)",
    ],
    hinweise: ["Getippte Längen laufen ohne Maus nach +X der Ebene – für alles andere Punkte angeben", "Nur geschlossene Linienzüge bilden Regionen"],
    beispiele: [
      { antworten: ["@0,0,0", "@40,0,0", "@40,20,0", "@0,0,0"], ergebnis: "Geschlossenes Dreieck, eine Region", erwartet: { neu: 1, regionen: 1, min: [0, 0, 0], max: [40, 20, 0] } },
      { antworten: ["@0,0,0", "@10,0,0", "@10,10,0", "fertig"], ergebnis: "Offener Linienzug aus zwei Strecken, keine Region", erwartet: { neu: 1, regionen: 0, min: [0, 0, 0], max: [10, 10, 0] } },
      { antworten: ["@0,0,0", "25", "fertig"], ergebnis: "Strecke 25 mm nach +X", erwartet: { neu: 1, regionen: 0, min: [0, 0, 0], max: [25, 0, 0] } },
    ],
  },

  // ── Körper ────────────────────────────────────────────────────────────────────────────────────────────
  "koerper.quader": {
    ablauf: [BEZUG, `Erste Ecke (bzw. Mitte) der Grundfläche: ${ERSTER_PUNKT}`, "Gegenecke: „@x,y,z“ – oder „Breite Tiefe“ (eine Zahl = Quadrat)", HOEHE],
    hinweise: [OHNE_MAUS, NEBEN_DER_EBENE, "Der Quader ist danach ein Erzeuger (Breite, Tiefe, Höhe): erzeuger.setzen {id, parameter: {breite: 60}} ändert ihn um die Mitte der Grundfläche"],
    beispiele: [
      { antworten: ["@0,0,0", "60 40", "5"], ergebnis: "Quader 60 × 40 × 5 mm", erwartet: { neu: 1, volumen: 12_000, min: [0, 0, 0], max: [60, 40, 5] } },
      { antworten: ["0 0", "@20,10,0", "@0,0,15"], ergebnis: "Quader 20 × 10 × 15 mm, Gegenecke und Höhe als Punkte", erwartet: { neu: 1, volumen: 3000, min: [0, 0, 0], max: [20, 10, 15] } },
      { antworten: ["bezug=mitte", "@0,0,0", "40 20", "10"], ergebnis: "Quader 40 × 20 × 10 um den Ursprung (Mitte der Grundfläche)", erwartet: { neu: 1, volumen: 8000, min: [-20, -10, 0], max: [20, 10, 10] } },
      { antworten: ["@0,0,4", "40 20", "10"], ergebnis: "Startpunkt bei Z = 4 in leerer Szene: die Zeichenebene geht mit (Warnung), Quader Z 4 … 14", erwartet: { neu: 1, volumen: 8000, min: [0, 0, 4], max: [40, 20, 14], meldung: "Zeichenebene auf Z = 4 angehoben" } },
      { antworten: ["@0,0,0", "40 20", "15"], ergebnis: "Quader 40 × 20 × 15 mm (die Maße der Anleitung in der Hilfe)", erwartet: { neu: 1, volumen: 12_000, min: [0, 0, 0], max: [40, 20, 15] } },
    ],
  },
  "koerper.zylinder": {
    ablauf: [`Mittelpunkt der Grundfläche: ${ERSTER_PUNKT}`, "Radius: Zahl – oder ein Punkt auf dem Umfang", HOEHE],
    beispiele: [
      { antworten: ["@0,0,0", "5", "20"], ergebnis: "Zylinder r = 5, h = 20 (≈ 1570,8 mm³)", erwartet: { neu: 1, volumen: Math.PI * 25 * 20, min: [-5, -5, 0], max: [5, 5, 20] } },
      { antworten: ["@30,0,0", "5", "-4"], ergebnis: "Zylinder r = 5 nach unten (Z −4 … 0)", erwartet: { neu: 1, volumen: Math.PI * 25 * 4, min: [25, -5, -4], max: [35, 5, 0] } },
    ],
  },
  "koerper.kugel": {
    // Der Radius-Punkt wird wie beim Kreis in die Ebene gelegt (grundwerkzeuge.ts, kugel) – „auf der Oberfläche“
    // stimmte nur für Punkte in der Ebene; darüber kam still ein zu kleiner Radius heraus
    ablauf: [`Mittelpunkt: ${ERSTER_PUNKT}`, "Radius: Zahl – oder ein Punkt in der Konstruktionsebene (es zählt sein Abstand zum Mittelpunkt in der Ebene, nicht im Raum)"],
    hinweise: ["Der Mittelpunkt liegt auf der Konstruktionsebene (auf dem Boden also Z = 0) – ein Mittelpunkt daneben hebt die Zeichenebene dorthin (Warnung); oder danach transform.aufBett", "Die Kugel ist danach ein Erzeuger (radius)"],
    beispiele: [
      { antworten: ["@0,0,0", "10"], ergebnis: "Kugel r = 10 (≈ 4188,8 mm³)", erwartet: { neu: 1, volumen: (4 / 3) * Math.PI * 1000, min: [-10, -10, -10], max: [10, 10, 10] } },
      {
        antworten: ["@0,0,0", "@3,4,12"],
        ergebnis: "Kugel r = 5 über einen Punkt: es zählt nur sein Abstand in der Ebene (3, 4) – Z = 12 fällt weg, im Raum wären es 13",
        erwartet: { neu: 1, volumen: (4 / 3) * Math.PI * 125, min: [-5, -5, -5], max: [5, 5, 5] },
      },
      { antworten: ["@0,0,10", "10"], ergebnis: "Kugel r = 10 mit Mittelpunkt Z = 10 – liegt auf dem Boden (Zeichenebene angehoben, Warnung)", erwartet: { neu: 1, volumen: (4 / 3) * Math.PI * 1000, min: [-10, -10, 0], max: [10, 10, 20], meldung: "Zeichenebene auf Z = 10 angehoben" } },
    ],
  },
  "koerper.hochziehen": {
    vorher: "Eine geschlossene Kurve oder ihre Region auswählen (auswahl {objekte: [kurve]}) – ohne Auswahl fragt der Befehl nach der Region",
    ablauf: ["Nur ohne passende Auswahl: Punkt in der Region „@x,y,z|region:…“ (Id aus szene.lesen) oder ein Punkt in ihrer Fläche „@x,y,z“ (eine Skizze mit Bohrung hat zwei Regionen – der Punkt wählt die richtige) – trifft er keine, kommt dieselbe Frage noch einmal", HOEHE],
    hinweise: ["Berührt die Region einen Körper (Rechteck auf seiner Fläche), wird nach außen vereint und hinein abgezogen – die Ergebnisse nennen ihn unter geaendert"],
    beispiele: [
      {
        aufbau: [{ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"], auswaehlen: true }],
        antworten: ["10"],
        ergebnis: "Rechteck 40 × 20 zu einem Körper mit 10 mm Höhe",
        erwartet: { neu: 1, volumen: 8000, min: [0, 0, 0], max: [40, 20, 10] },
      },
      {
        aufbau: [{ id: "kurven.kreis", antworten: ["@0,0,0", "5"], auswaehlen: true }],
        antworten: ["-3"],
        ergebnis: "Kreis r = 5 nach unten gezogen (Scheibe 3 mm unter dem Boden)",
        erwartet: { neu: 1, volumen: Math.PI * 25 * 3, min: [-5, -5, -3], max: [5, 5, 0] },
      },
    ],
  },
  "koerper.boolean": {
    vorher: ZWEI_KOERPER,
    ablauf: ["Art: „vereinen“ · „abziehen“ · „schneiden“ (Tasten v/a/s; Vorgabe vereinen) – umschalten so oft wie nötig", "„fertig“ übernimmt"],
    beispiele: [
      {
        aufbau: [PLATTE, { id: "koerper.zylinder", antworten: ["@10,10,0", "3", "12"], auswaehlen: true }],
        antworten: ["abziehen", "fertig"],
        ergebnis: "Platte 20 × 20 × 10 mit Loch Ø 6",
        erwartet: { geaendert: 1, entfernt: 1, volumen: 4000 - Math.PI * 9 * 10, min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE, { id: "koerper.zylinder", antworten: ["@10,10,0", "3", "12"], auswaehlen: true }],
        antworten: ["schneiden", "fertig"],
        ergebnis: "Schnittmenge: Stift Ø 6 × 10",
        erwartet: { geaendert: 1, entfernt: 1, volumen: Math.PI * 9 * 10, min: [7, 7, 0], max: [13, 13, 10] },
      },
    ],
  },
  "koerper.vereinen": {
    vorher: ZWEI_KOERPER,
    ablauf: ["Keine Fragen – vereint sofort"],
    beispiele: [
      {
        aufbau: [WUERFEL, quader("@5,0,0", "10 10", "10")],
        antworten: [],
        ergebnis: "Zwei überlappende Würfel (10 mm, um 5 versetzt) zu einem Körper",
        erwartet: { geaendert: 1, entfernt: 1, volumen: 1500, min: [0, 0, 0], max: [15, 10, 10] },
      },
    ],
  },
  "koerper.abziehen": {
    vorher: ZWEI_KOERPER,
    ablauf: ["Keine Fragen – zieht die übrigen sofort vom ersten ab"],
    beispiele: [
      {
        aufbau: [WUERFEL, quader("@5,0,0", "10 10", "10")],
        antworten: [],
        ergebnis: "Würfel minus den versetzten zweiten: 5 × 10 × 10 bleiben",
        erwartet: { geaendert: 1, entfernt: 1, volumen: 500, min: [0, 0, 0], max: [5, 10, 10] },
      },
    ],
  },
  "koerper.schneiden": {
    vorher: ZWEI_KOERPER,
    ablauf: ["Keine Fragen – behält sofort nur die Schnittmenge (überlappen die Körper nicht: Fehler, nichts geändert)"],
    beispiele: [
      {
        aufbau: [WUERFEL, quader("@5,0,0", "10 10", "10")],
        antworten: [],
        ergebnis: "Schnittmenge der um 5 versetzten Würfel: 5 × 10 × 10",
        erwartet: { geaendert: 1, entfernt: 1, volumen: 500, min: [5, 0, 0], max: [10, 10, 10] },
      },
      {
        aufbau: [PLATTE, { id: "koerper.zylinder", antworten: ["@10,10,0", "3", "12"], auswaehlen: true }],
        antworten: [],
        ergebnis: "Platte ∩ Stift: Stift Ø 6 × 10",
        erwartet: { geaendert: 1, entfernt: 1, volumen: Math.PI * 9 * 10, min: [7, 7, 0], max: [13, 13, 10] },
      },
    ],
  },

  "koerper.loch": {
    vorher: "Ein Körper mit ebener Fläche",
    ablauf: [
      "Ort: „@x,y,z“ auf einer ebenen Körperfläche oder „@x,y,z|objekt|tag“ – ein weiterer Ort ersetzt den ersten",
      "Durchmesser als Zahl (mm) oder „durchmesser=6“; mit Ort bohrt die Zahl sofort, „fertig“ bohrt mit dem angezeigten Durchmesser",
    ],
    hinweise: [
      "Immer durchgehend bis zur Gegenseite, Durchmesser 0,1 … 500 mm (Start 5 mm, nicht gemerkt); Tiefe, Normmaße und Senkungen hat koerper.bohrung",
      "Achse flacher als 45° (seitliche Fläche): Tropfenform mit Spitze nach Szenen-Z – mehr Volumen als ein Zylinder gleichen Durchmessers",
      "Rollen wie bei der Bohrung: bohrung-<n>.wand",
    ],
    beispiele: [
      {
        aufbau: [quader("@0,0,0", "40 20", "15")],
        antworten: ["@20,10,15", "6"],
        ergebnis: "Quader mit Loch Ø 6 durch",
        erwartet: { geaendert: 1, volumen: 40 * 20 * 15 - Math.PI * 9 * 15, min: [0, 0, 0], max: [40, 20, 15] },
      },
    ],
  },

  "koerper.bohrung": {
    vorher: "Ein Körper mit ebener Fläche – Kreis-Kurven auf ihr, vorher ausgewählt (auswahl {objekte: [kreis …]}), werden zu Lochorten (ihre Mittelpunkte)",
    ablauf: [
      "Eine Frage in Schleife, Antworten in beliebiger Reihenfolge – Optionen als „gruppe=wert“: groesse (M2 · M2.5 · M3 · M4 · M5 · M6 · M8), typ (durchgang · zylinderkopf · linsenkopf · senkkopf · mutter · einschmelz · gewinde), passung (eng · normal · lose) bzw. bei gewinde gewindeArt (schneiden · eindrehen), ende (wand · alles · tiefe), seite (hier · gegenueber), mutter (ohne · mit), mutterform (standard · flach), tropfen (auto · an · aus), opferschicht (auto · aus), kreise (entfernen · behalten); Zugaben als „feld=wert“ (mm): zugabeLoch, zugabeKopf (Senkung), zugabeKopfTiefe, zugabeSechskant, zugabeMutterTiefe, zugabeEinschmelz, zugabeKernloch, zugabeOpferschicht; zugabenAus=an|aus (Normmaß)",
      "Lochorte: „@x,y,z“ auf einer ebenen Körperfläche (Formwerk sucht die Fläche, ±0,001 mm) oder „@x,y,z|objekt|tag“ – beliebig viele, alle in denselben Körper; „zurueck“ nimmt den letzten weg",
      "„fertig“ bohrt alle Orte als EINEN Schritt – oder eine Zahl: Sacklochtiefe in mm (mit gesetzten Orten bohrt sie sofort, ohne setzt sie nur die Tiefe)",
    ],
    hinweise: [
      "Erst typ, dann die übrigen Gruppen: welche es gibt, hängt vom Typ ab (seite nur bei Kopf, Mutter, Einschmelz; mutter nur bei Kopftypen; passung nicht bei gewinde) – befehl.anforderung zeigt die Gruppen",
      "Formwerk merkt sich die letzte Wahl (auch die Wahl des Nutzers in der Oberfläche) – alles, was zählt, ausdrücklich setzen (die Beispiele setzen auch tropfen: „an“ machte senkrechte Löcher zu Tropfen)",
      "Maße = Norm + Zugabe (Startwerte Loch 0,2 · Senkung 0,25 · Einschmelz 0,1 · Kernloch 0, gemerkt mit der letzten Wahl); die Info der Anforderung nennt sie, z. B. „Ø3,6 (ISO 273 mittel 3,4 + 0,2)“. Die Volumen der Beispiele gelten für die Startwerte",
      "Ort daneben, nicht eben, anderer Körper, Loch passt nicht (Einsatz länger als die Wand …): antwort_passt_nicht mit Grund – mit offenLassen bleibt der Befehl offen und befehl.antworten geht weiter",
      "Einschmelzmuttern: ruthex Standard; Sacklochtiefe mindestens die Einsatzlänge (M3: 5,7 mm), Vorschlag mit „ende=tiefe“ ohne Zahl",
      "Druckrichtung = Szenen-Z: Tropfenform bei Achsen flacher als 45°, Opferschicht (0,2 mm) über Taschen, die zum Boden zeigen",
      "Netzkörper: Ort als „@x,y,z|<netz-id>“ auf einer ebenen Stelle des Netzes – z. B. Netz-Würfel 20 (x, y −10 … 10, z 0 … 20), „groesse=M3“, „typ=durchgang“, „@0,0,20|<id>“, „fertig“ → V = 8 000 − 64,8π ≈ 7 796,4 mm³; das Ergebnis bleibt ein Netzkörper; gekrümmt/kantig → „Fläche am Punkt nicht eben“",
    ],
    beispiele: [
      {
        aufbau: [PLATTE],
        antworten: ["groesse=M3", "typ=durchgang", "passung=normal", "tropfen=auto", "@10,10,10", "fertig"],
        ergebnis: `M3-Durchgangsloch (Ø${MM(M3_DURCH.schaft.d)}) senkrecht durch die Mitte der Platte`,
        erwartet: { geaendert: 1, volumen: 4000 - kreis(M3_DURCH.schaft.d) * 10, min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE],
        antworten: ["groesse=M3", "typ=senkkopf", "passung=normal", "seite=hier", "mutter=ohne", "tropfen=auto", "@10,10,10", "fertig"],
        ergebnis: `M3 Senkkopf von oben: Kegelsenkung Ø${MM(M3_SENK.kopf!.d)} × 90° (DIN 74) und Durchgang`,
        erwartet: { geaendert: 1, volumen: 4000 - senkVolumen(M3_SENK, 10), min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE],
        antworten: ["groesse=M3", "typ=einschmelz", "passung=normal", "seite=hier", "tropfen=auto", "@10,10,10", "fertig"],
        ergebnis: `Einschmelzmutter M3 (ruthex) von oben: Tasche Ø${MM(M3_EINSATZ.einsatz!.d)} × ${MM(M3_EINSATZ.einsatz!.tiefe)} mit Einführfase, darunter Durchgang`,
        erwartet: { geaendert: 1, volumen: 4000 - einsatzVolumen(M3_EINSATZ, 10), min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE],
        antworten: ["groesse=M3", "typ=einschmelz", "passung=normal", "seite=hier", "tropfen=auto", "@10,10,10", "8"],
        ergebnis: "Dieselbe Einschmelzmutter als Sackloch 8 mm – die Zahl bohrt sofort, die Unterseite bleibt zu",
        erwartet: { geaendert: 1, volumen: 4000 - einsatzVolumen(M3_EINSATZ, 8), min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },

  // ── Bearbeiten ────────────────────────────────────────────────────────────────────────────────────────
  // Wand ziehen (Push/Pull eben)
  "bearbeiten.versatz": {
    vorher: "Flächen wählen (eben oder rund): teile.suchen {objekt, art: \"flaeche\", filter, auswaehlen: true} oder auswahl {teile: [{objekt, art: \"flaeche\", tag}]} – mehrere auch über Körper hinweg. Ohne Auswahl fragt der Befehl nach Flächen („@x,y,z|objekt|tag“, dann „fertig“)",
    ablauf: [
      "Abstand in mm entlang der Außennormale: + = Material dazu, − = weg (jede Fläche um denselben Abstand) – „fertig“ ohne Zahl ändert nichts",
      "Runde Fläche (Bohrung, Bolzen): + macht eine Bohrung kleiner und einen Bolzen dicker; statt des Abstands geht „durchmesser=5“ (neuer Ø in mm)",
    ],
    hinweise: [
      "Die Nachbarflächen wachsen mit; Bohrungen in der Fläche wachsen mit. Tags der Flächen bleiben (Konstruktionsebenen und Flächenfarben folgen)",
      "Erzeuger (Quader, Gehäuse …) werden flach – parametrisch bleiben sie mit bearbeiten.mass bzw. erzeuger.setzen",
      "Volle Zylinder zwischen Planflächen ⟂ Achse gehen in beiden Kernen; schräge Nachbarflächen (Fase, Senkung), Kegel und Kugeln nur im Desktop-Kern; Netzkörper werden abgelehnt",
      "Verschwände eine Fläche: antwort_passt_nicht/Fehler „Die Fläche verschwindet – höchstens −10 mm“",
    ],
    beispiele: [
      {
        aufbau: [PLATTE],
        teile: OBERSEITE,
        antworten: ["5"],
        ergebnis: "Oberseite der Platte 5 mm höher: 20 × 20 × 15",
        erwartet: { geaendert: 1, volumen: 6000, min: [0, 0, 0], max: [20, 20, 15] },
      },
      {
        // Zugabe nicht setzen: die Bohrung merkt sich die letzte Wahl auch per Fern (sie gälte sonst in jedem späteren Beispiel)
        aufbau: [PLATTE, { id: "koerper.bohrung", antworten: ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "@10,10,10", "fertig"] }],
        teile: OBERSEITE,
        antworten: ["5"],
        ergebnis: `Platte mit M5-Durchgangsbohrung (Ø${MM(M5_DURCH.schaft.d)}): Oberseite +5 – die Bohrung wächst mit`,
        erwartet: { geaendert: 1, volumen: 6000 - kreis(M5_DURCH.schaft.d) * 15, min: [0, 0, 0], max: [20, 20, 15] },
      },
      {
        aufbau: [PLATTE],
        teile: OBERSEITE,
        antworten: ["-3"],
        ergebnis: "Oberseite 3 mm tiefer: 20 × 20 × 7",
        erwartet: { geaendert: 1, volumen: 2800, min: [0, 0, 0], max: [20, 20, 7] },
      },
      {
        aufbau: [PLATTE, { id: "koerper.bohrung", antworten: ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "@10,10,10", "fertig"] }],
        teile: { art: "flaeche", filter: { typ: "zylinder" } },
        antworten: ["durchmesser=4"],
        ergebnis: `Bohrung Ø${MM(M5_DURCH.schaft.d)} → Ø 4 (Wand der Bohrung versetzt)`,
        erwartet: { geaendert: 1, volumen: 4000 - kreis(4) * 10, min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },
  // Maße am Objekt
  "bearbeiten.mass": {
    vorher: AUSWAHL_OBJEKTE + " – genau ein Körper oder Netzkörper",
    ablauf: [
      "Optional zuerst „anker=mitte|min|max“, dann EIN Maß als „breite=60“, „tiefe=…“ oder „hoehe=…“ (neues Welt-Maß in mm) – das übernimmt sofort als EIN Schritt (die übrigen Felder bleiben); mehrere Maße zugleich: „60 _ 15“ (Breite ⇥ Tiefe ⇥ Höhe, „_“ = bleibt)",
    ],
    hinweise: [
      "Anker: Breite und Tiefe wachsen symmetrisch um die Mitte (mitte), „min“ lässt links bzw. vorn stehen, „max“ rechts bzw. hinten; die Höhe wächst nach oben (anker=max: nach unten)",
      "Regel 1 – Erzeuger mit Maß-Abbildung (Quader, Zylinder, Kugel, Gehäuse, Gridfinity, Drehknopf, Vase) bei achsparalleler Lage: Parameter ändern, parametrisch bleibt es (Gridfinity in ganzen 42-mm-Zellen)",
      "Regel 2 – ebene Wände an der Hüllseite: wie bearbeiten.versatz (der Körper wird flach); Regel 3 – sonst und bei Netzkörpern: gleichmäßig skalieren (Meldung „skaliert gleichmäßig ×1,25“)",
    ],
    beispiele: [
      { aufbau: [quader("@0,0,0", "40 20", "10")], antworten: ["breite=60"], ergebnis: "Quader 40 → 60 breit, symmetrisch um die Mitte (bleibt parametrisch)", erwartet: { geaendert: 1, volumen: 12000, min: [-10, 0, 0], max: [50, 20, 10] } },
      { aufbau: [quader("@0,0,0", "40 20", "10")], antworten: ["anker=min", "breite=60"], ergebnis: "Quader 40 → 60 breit, die linke Seite bleibt", erwartet: { geaendert: 1, volumen: 12000, min: [0, 0, 0], max: [60, 20, 10] } },
      { aufbau: [quader("@0,0,0", "40 20", "10")], antworten: ["hoehe=15"], ergebnis: "Quader 10 → 15 hoch, nach oben", erwartet: { geaendert: 1, volumen: 12000, min: [0, 0, 0], max: [40, 20, 15] } },
      {
        aufbau: [quader("@0,0,0", "40 20", "10"), { id: "koerper.bohrung", antworten: ["groesse=M3", "typ=durchgang", "passung=normal", "tropfen=auto", "@20,10,10", "fertig"] }],
        antworten: ["breite=50"],
        ergebnis: `Flache Platte mit M3-Loch (Ø${MM(M3_DURCH.schaft.d)}): Breite 50 über die Wände links/rechts je 5 – das Loch bleibt bei x = 20`,
        erwartet: { geaendert: 1, volumen: 10000 - kreis(M3_DURCH.schaft.d) * 10, min: [-5, 0, 0], max: [45, 20, 10] },
      },
    ],
  },
  // Spiegeln, Muster, Schale
  "transform.spiegeln": {
    vorher: AUSWAHL_OBJEKTE + " – Körper, Netzkörper, Kurven",
    ablauf: [
      "Schleife bis „fertig“: „ebene=x|y|z“ (senkrecht zur Achse durch die Hüllmitte der Auswahl) – oder ein Punkt auf einer ebenen Körperfläche „@x,y,z“ bzw. „@x,y,z|objekt|tag“ oder auf einer Konstruktionsebene „@x,y,z|ebene-id“ als Spiegelebene; „kopie=an|aus“; „fertig“ spiegelt – EIN Schritt",
    ],
    hinweise: [
      "Standard ist die gespiegelte Kopie (kopie=an, per Fern nicht gemerkt); kopie=aus spiegelt an Ort und Stelle",
      "Erzeuger-Teile sind danach gesperrt (gespiegelt) – „Spiegelung zurücksetzen“ in den Eigenschaften; Kurven werden eingebacken, Netzkörper bekommen die Matrix",
    ],
    beispiele: [
      { aufbau: [WUERFEL], antworten: ["@0,5,5", "fertig"], ergebnis: "Gespiegelte Kopie an der linken Fläche (x = 0): x −10 … 0", erwartet: { neu: 1, volumen: 1000, min: [-10, 0, 0], max: [0, 10, 10] } },
      { aufbau: [QUADER_40], antworten: ["ebene=y", "kopie=aus", "fertig"], ergebnis: "An Ort und Stelle an Y gespiegelt (durch die Mitte – die Hülle bleibt)", erwartet: { geaendert: 1, volumen: 4000, min: [0, 0, 0], max: [40, 20, 5] } },
    ],
  },
  "transform.muster": {
    vorher: AUSWAHL_OBJEKTE + " – Körper, Netzkörper, Kurven",
    ablauf: [
      "Schleife bis „fertig“: „art=linear|kreis“; linear „richtung=x|y|z“ (oder eine gerade Kante „@x,y,z|objekt|tag“), „anzahl=4“ (mit dem Original), „abstand=15“; Kreis „achse=z|x|y“ durch die Hüllmitte oder einen Punkt „@x,y,z“, „anzahl=6“, „winkel=360“ (360 = gleichmäßig 360/n, sonst Winkel/(n − 1)); „vereinen=an|aus“; „fertig“ legt das Muster an – EIN Schritt",
    ],
    hinweise: ["Vereinen aus: n − 1 Kopien in einer Gruppe „Muster n“ (Erzeuger bleiben je Kopie parametrisch); an: ein flacher Körper", "Anzahl höchstens 200; Netzkörper werden nicht vereint (Netz-Boolean)"],
    beispiele: [
      { aufbau: [WUERFEL], antworten: ["art=linear", "richtung=x", "anzahl=4", "abstand=15", "fertig"], ergebnis: "Würfel viermal in X, Abstand 15 – drei Kopien bei x = 15, 30, 45", erwartet: { neu: 3, volumen: 3000, min: [15, 0, 0], max: [55, 10, 10] } },
      {
        aufbau: [quader("@15,-5,0", "10 10", "10")],
        antworten: ["art=kreis", "achse=z", "@0,0,0", "anzahl=6", "winkel=360", "fertig"],
        ergebnis: "Würfel um (20, 0) sechsmal im Kreis um die Z-Achse durch den Ursprung – fünf Kopien alle 60°",
        erwartet: { neu: 5, volumen: 5000, min: [-25, -(20 * Math.sin(Math.PI / 3) + 5 * (0.5 + Math.sin(Math.PI / 3))), 0], max: [10 + 5 * (0.5 + Math.sin(Math.PI / 3)), 20 * Math.sin(Math.PI / 3) + 5 * (0.5 + Math.sin(Math.PI / 3)), 10] },
      },
      { aufbau: [WUERFEL], antworten: ["art=linear", "richtung=x", "anzahl=3", "abstand=10", "vereinen=an", "fertig"], ergebnis: "Drei Würfel lückenlos vereint: ein Körper 30 × 10 × 10", erwartet: { geaendert: 1, volumen: 3000, min: [0, 0, 0], max: [30, 10, 10] } },
    ],
  },
  "bearbeiten.schale": {
    vorher: "Einen Körper mit den Flächen wählen, die offen bleiben: teile.suchen {objekt, art: \"flaeche\", filter, auswaehlen: true} (oder auswahl {teile: [...]}) – ohne Flächen den Körper wählen und die Flächen als „@x,y,z|objekt|tag“ angeben",
    ablauf: ["Schleife bis „fertig“: Wandstärke als Zahl (Startwert 2), „richtung=innen|aussen“, weitere Flächen „@x,y,z|objekt|tag“ (noch einmal = wieder zu); „fertig“ höhlt aus – EIN Schritt"],
    hinweise: ["Mindestens eine Fläche muss offen sein; Wand zu dick (≥ halbe kleinste Dicke) wird abgelehnt", "Erzeuger werden flach; Netzkörper werden abgelehnt"],
    beispiele: [
      { aufbau: [quader("@0,0,0", "40 20", "10")], teile: OBERSEITE, antworten: ["2", "richtung=innen", "fertig"], ergebnis: "Quader 40 × 20 × 10 oben offen, Wand 2 innen", erwartet: { geaendert: 1, volumen: 8000 - 36 * 16 * 8, min: [0, 0, 0], max: [40, 20, 10] } },
      { aufbau: [quader("@0,0,0", "40 20", "10")], teile: OBERSEITE, antworten: ["2", "richtung=aussen", "fertig"], ergebnis: "Dasselbe außen: die Wand wächst nach außen und unten", erwartet: { geaendert: 1, volumen: 44 * 24 * 12 - 8000, min: [-2, -2, -2], max: [42, 22, 10] } },
    ],
  },
  "bearbeiten.rundung": {
    vorher: KANTEN,
    ablauf: ["Optional „radius2=<mm>“ für variable Rundung (Start- → Endradius), dann Radius als Zahl – „fertig“ nimmt 1 mm"],
    beispiele: [
      {
        aufbau: [PLATTE],
        teile: OBERE_VORDERKANTE,
        antworten: ["2"],
        ergebnis: "Obere Vorderkante der Platte mit r = 2 gerundet",
        erwartet: { geaendert: 1, volumen: 4000 - (1 - Math.PI / 4) * 4 * 20, min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE],
        teile: OBERE_VORDERKANTE,
        antworten: ["radius2=2", "1"],
        ergebnis: "Obere Vorderkante variabel von r = 1 mm bis r = 2 mm gerundet",
        erwartet: { geaendert: 1, volumen: 4000 - (1 - Math.PI / 4) * (20 / 3) * (1 + 2 + 4), min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },
  "bearbeiten.fase": {
    vorher: KANTEN,
    ablauf: ["Optional „breite2=<mm>“ (asymmetrisch) oder „winkel=<Grad>“ (Winkelfase; mit optional gewählter Bezugsfläche), dann Breite als Zahl – „fertig“ nimmt 1 mm"],
    beispiele: [
      {
        aufbau: [PLATTE],
        teile: OBERE_VORDERKANTE,
        antworten: ["1,5"],
        ergebnis: "Obere Vorderkante mit 1,5 mm gefast",
        erwartet: { geaendert: 1, volumen: 4000 - 0.5 * 1.5 * 1.5 * 20, min: [0, 0, 0], max: [20, 20, 10] },
      },
      {
        aufbau: [PLATTE],
        teile: OBERE_VORDERKANTE,
        antworten: ["breite2=3", "1,5"],
        ergebnis: "Obere Vorderkante asymmetrisch mit 1,5 × 3 mm gefast",
        erwartet: { geaendert: 1, volumen: 4000 - 0.5 * 1.5 * 3 * 20, min: [0, 0, 0], max: [20, 20, 10] },
      },
    ],
  },
  "bearbeiten.loeschen": {
    vorher: AUSWAHL_OBJEKTE,
    ablauf: ["Keine Fragen – löscht die Auswahl"],
    beispiele: [{ aufbau: [WUERFEL], antworten: [], ergebnis: "Würfel gelöscht", erwartet: { entfernt: 1 } }],
  },
  "bearbeiten.duplizieren": {
    vorher: AUSWAHL_OBJEKTE,
    ablauf: ["Keine Fragen – die Kopie liegt an derselben Stelle und ist danach ausgewählt"],
    hinweise: ["Gleich danach transform.verschieben – es nimmt die Kopie"],
    beispiele: [{ aufbau: [WUERFEL], antworten: [], ergebnis: "Kopie des Würfels", erwartet: { neu: 1, volumen: 1000, min: [0, 0, 0], max: [10, 10, 10] } }],
  },

  // ── Transformieren ────────────────────────────────────────────────────────────────────────────────────
  "transform.verschieben": {
    vorher: AUSWAHL_OBJEKTE,
    ablauf: [
      "Verschiebung „dx dy dz“ („_“ = 0, am Ende weglassen) – oder erst „x“/„y“/„z“ (Achse sperren), dann eine Zahl – oder Basispunkt „@x,y,z“",
      "Nur nach einem Basispunkt: Zielpunkt „@x,y,z“ – oder der Abstand als „dx dy dz“",
    ],
    beispiele: [
      { aufbau: [WUERFEL], antworten: ["10 _ 5"], ergebnis: "Würfel um 10 in X und 5 in Z verschoben", erwartet: { geaendert: 1, volumen: 1000, min: [10, 0, 5], max: [20, 10, 15] } },
      { aufbau: [WUERFEL], antworten: ["x", "15"], ergebnis: "Würfel 15 mm entlang X", erwartet: { geaendert: 1, min: [15, 0, 0], max: [25, 10, 10] } },
      { aufbau: [WUERFEL], antworten: ["@0,0,0", "@10,10,0"], ergebnis: "Würfel von Basis- zu Zielpunkt (10, 10, 0)", erwartet: { geaendert: 1, min: [10, 10, 0], max: [20, 20, 10] } },
    ],
  },
  "transform.aufBett": {
    vorher: "Körper auswählen: auswahl {objekte: [ids]}",
    ablauf: ["Keine Fragen – setzt den tiefsten Punkt jedes Körpers auf Z = 0"],
    beispiele: [
      {
        aufbau: [WUERFEL, { id: "transform.verschieben", antworten: ["_ _ 5"] }],
        antworten: [],
        ergebnis: "Angehobener Würfel liegt wieder auf dem Boden",
        erwartet: { geaendert: 1, volumen: 1000, min: [0, 0, 0], max: [10, 10, 10] },
      },
      { aufbau: [WUERFEL], antworten: [], ergebnis: "Liegt schon: nichts geändert, nur eine Meldung", erwartet: { geaendert: 0, meldung: "Liegt schon auf dem Boden" } },
    ],
  },
  // Quader 40 × 20 × 5 ab dem Ursprung (Hüllenmitte (20, 10, 2,5), Unterseitenmitte (20, 10, 0))
  "transform.drehen": {
    vorher: AUSWAHL_OBJEKTE,
    ablauf: [
      "Winkel in Grad (+ = rechte Hand um die Achse, Ausdrücke wie „90/4“) – vorher optional „x“/„y“/„z“ (Achse, Standard Z) und „b“ für einen anderen Drehpunkt",
      "Nur nach „b“: Drehpunkt „@x,y,z“, dann der Winkel",
    ],
    hinweise: [
      "Drehpunkt ist die Mitte der Hülle der Auswahl; Körper behalten Erzeuger und Merkmale (nur die Lage ändert sich), Kurven drehen samt Ebene",
      "Lag die Auswahl auf dem Boden (min z = 0 ± 0,05), bleibt sie bei X/Y dort – meldung „auf dem Boden gehalten“",
    ],
    beispiele: [
      { aufbau: [QUADER_40], antworten: ["90"], ergebnis: "Quader 90° um Z um seine Mitte", erwartet: { geaendert: 1, volumen: 4000, min: [10, -10, 0], max: [30, 30, 5] } },
      { aufbau: [QUADER_40], antworten: ["x", "90"], ergebnis: "Quader hochkant (90° um X), auf dem Boden gehalten", erwartet: { geaendert: 1, volumen: 4000, min: [0, 7.5, 0], max: [40, 12.5, 20], meldung: "auf dem Boden gehalten" } },
      { aufbau: [QUADER_40], antworten: ["b", "@0,0,0", "90"], ergebnis: "Quader 90° um Z um den Ursprung", erwartet: { geaendert: 1, min: [-20, 0, 0], max: [0, 40, 5] } },
      { aufbau: [QUADER_40], antworten: ["-45"], ergebnis: "Quader −45° um Z (Hülle 30·√2 im Quadrat)", erwartet: { geaendert: 1, min: [20 - 15 * Math.SQRT2, 10 - 15 * Math.SQRT2, 0], max: [20 + 15 * Math.SQRT2, 10 + 15 * Math.SQRT2, 5] } },
    ],
  },
  "transform.skalieren": {
    vorher: AUSWAHL_OBJEKTE,
    ablauf: ["Faktor („2“, „150%“) – oder ein Maß der Hülle als „breite=80“, „tiefe=…“, „hoehe=…“ (Faktor = neu/alt) – optional vorher „b“ und ein Bezugspunkt „@x,y,z“"],
    hinweise: [
      "Nur gleichmäßig; Bezug ist die Mitte der Unterseite (die Auswahl bleibt auf dem Boden). Faktor ≤ 0,001 wird abgelehnt",
      "Skalierte Teile mit Erzeuger sind danach gesperrt (Parameter nur lesbar)",
    ],
    beispiele: [
      { aufbau: [QUADER_40], antworten: ["2"], ergebnis: "Quader ×2 um die Unterseitenmitte", erwartet: { geaendert: 1, volumen: 32000, min: [-20, -10, 0], max: [60, 30, 10] } },
      { aufbau: [QUADER_40], antworten: ["150%"], ergebnis: "Quader ×1,5", erwartet: { geaendert: 1, volumen: 13500, min: [-10, -5, 0], max: [50, 25, 7.5] } },
      { aufbau: [QUADER_40], antworten: ["breite=80"], ergebnis: "Breite 40 → 80: ×2", erwartet: { geaendert: 1, volumen: 32000, min: [-20, -10, 0], max: [60, 30, 10] } },
    ],
  },

  // ── Konstruktionsebenen ──────────────────────────────────────────────────────────────────────
  "ebene.versetzt": {
    vorher: "Optional eine ebene Fläche (auswahl {teile: [{objekt, art: \"flaeche\", filter}]}) oder eine Ebene auswählen – dann entfällt die erste Antwort",
    ablauf: [
      "Bezug: „@x,y,z“ auf einer ebenen Körperfläche (Formwerk sucht die Fläche, ± 0,001 mm) bzw. „@x,y,z|objekt|tag“, „@x,y,z|ebene-id“ für eine Konstruktionsebene, sonst „@x,y,z“ = der Boden",
      "Versatz in mm entlang der Außennormale (negativ = auf die andere Seite) – oder ein Punkt „@x,y,z“ (der Versatz bis zu ihm) – oder „fertig“ für 10 mm",
    ],
    hinweise: ["Die Ebene folgt ihrem Bezug (Körper verschoben, gedreht, geändert); fällt die Fläche weg, verwaist sie und bleibt, wo sie war (objekt.info: bezug, verwaist)", "Auf einer Ebene zeichnen: der erste Punkt „@x,y,z|ebene-id“"],
    beispiele: [
      { aufbau: [PLATTE], antworten: ["@10,10,10", "5"], ergebnis: "Ebene 5 mm über der Oberseite der Platte (z = 15)", erwartet: { neu: 1, ebene: { ursprung: [10, 10, 15], normale: [0, 0, 1] } } }, // Ursprung = Lot von der Grundflächen-Mitte der Platte (Quader-Erzeuger)
      { aufbau: [PLATTE], teile: { art: "flaeche", filter: { extrem: "rechts" } }, antworten: ["-4"], ergebnis: "Ebene 4 mm innerhalb der rechten Seite (x = 16), Fläche vorher gewählt", erwartet: { neu: 1, ebene: { ursprung: [16, 10, 0], normale: [1, 0, 0] } } },
      { antworten: ["@30,30,0", "-3"], ergebnis: "Ebene 3 mm unter dem Boden", erwartet: { neu: 1, ebene: { ursprung: [0, 0, -3], normale: [0, 0, 1] } } },
    ],
  },
  "ebene.mittig": {
    vorher: "Optional zwei ebene Flächen auswählen (auswahl {teile: [{objekt, art: \"flaeche\", filter}]}) – dann entsteht die Ebene sofort",
    ablauf: ["Nur ohne Vorauswahl: erste ebene Fläche „@x,y,z“ (bzw. „@x,y,z|objekt|tag“)", "zweite ebene Fläche – die Ebene entsteht sofort"],
    hinweise: ["Parallele Gegenflächen ergeben die Mittelebene, schräge die innere Winkelhalbierende durch ihre Schnittgerade; die Normale zeigt von der zweiten zur ersten Fläche"],
    beispiele: [
      { aufbau: [PLATTE], antworten: ["@10,10,10", "@10,10,0"], ergebnis: "Mittelebene zwischen Ober- und Unterseite (z = 5)", erwartet: { neu: 1, ebene: { ursprung: [10, 10, 5], normale: [0, 0, 1] } } },
      { aufbau: [PLATTE], antworten: ["@10,10,10", "@20,10,5"], ergebnis: "Winkelhalbierende zwischen Oberseite und rechter Seite durch die Kante (20, y, 10)", erwartet: { neu: 1, ebene: { ursprung: [10, 10, 0], normale: [-Math.SQRT1_2, 0, Math.SQRT1_2] } } }, // z = x − 10, Ursprung = Lot von der Grundflächen-Mitte (10, 10, 0) – sie liegt schon in der Ebene
    ],
  },
  "ebene.winkel": {
    vorher: "Optional eine gerade Kante auswählen (auswahl {teile: [{objekt, art: \"kante\", filter}]})",
    ablauf: [
      "Nur ohne Vorauswahl: gerade Kante „@x,y,z|objekt|tag“ (Tag der Kante) – Bezug ist ihre größte ebene Nachbarfläche, „f“ wählt die andere",
      "Winkel in Grad (0° = in der Fläche, 90° = senkrecht dazu, + klappt vom Material weg) – oder „fertig“ für 90°",
    ],
    beispiele: [
      { aufbau: [PLATTE], teile: OBERE_VORDERKANTE, antworten: ["30"], ergebnis: "Ebene durch die obere Vorderkante, 30° aus der Oberseite gekippt", erwartet: { neu: 1, ebene: { ursprung: [10, 0, 10], normale: [0, -0.5, Math.sqrt(3) / 2] } } }, // Ursprung = Lot von (10, 10, 0) auf die Kante
      { aufbau: [PLATTE], teile: OBERE_VORDERKANTE, antworten: ["fertig"], ergebnis: "Ebene senkrecht zur Oberseite durch die Vorderkante (90°) – die Vorderseite", erwartet: { neu: 1, ebene: { ursprung: [10, 0, 10], normale: [0, -1, 0] } } },
    ],
  },

  // ── Messen ────────────────────────────────────────────────────────────────────────────────────────────
  "messen.abstand": {
    vorher: "Optional 1–2 Teile wählen (auswahl {teile}): Zylinderfläche/Kreiskante → Ø und Radius, gerade Kante → Länge, zwei ebene Flächen oder zwei Kanten → Abstand bzw. Winkel, Skizzenelemente wie ein Skizzenmaß – dann ohne Antworten",
    ablauf: ["Ohne Auswahl: Punkt A „@x,y,z“", "Punkt B „@x,y,z“ – das Ergebnis steht in meldung (nichts wird geändert; als Maß behalten: messen.mass)"],
    beispiele: [
      { antworten: ["@0,0,0", "@30,40,0"], ergebnis: "Abstand 50 mm mit Δx/Δy/Δz", erwartet: { neu: 0, meldung: "Abstand 50 mm" } },
      { aufbau: [PLATTE, { id: "koerper.bohrung", antworten: ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "@10,10,10", "fertig"] }], teile: { art: "flaeche", filter: { typ: "zylinder" } }, antworten: [], ergebnis: `Bohrung Ø${MM(M5_DURCH.schaft.d)} mit Radius`, erwartet: { neu: 0, meldung: `Durchmesser Ø ${MM(M5_DURCH.schaft.d)} mm · Radius` } },
    ],
  },
  // Körpermaß (Smart Dimension)
  "messen.mass": {
    vorher: "Ein oder zwei Teile EINES Körpers wählen: auswahl {teile: [{objekt, art: \"flaeche\"|\"kante\", filter|tag}]} – zwei parallele ebene Flächen (Abstand), eine Zylinderfläche bzw. Kreiskante (Ø), eine gerade Kante (Länge), zwei schräge Flächen (Winkel). Ohne Auswahl fragt der Befehl nach Klicks („@x,y,z|objekt|tag“, nach einem Teil „fertig“)",
    ablauf: [
      "Optional „bewegt=b|a|beide“ (Abstand: zweite, erste oder beide Flächen je Δ/2) bzw. „art=durchmesser|radius“, dann den neuen Wert in mm („15“) – ändert den Körper per Push/Pull und legt das Maß an, EIN Schritt „Maß 10 → 15 mm“",
      "„fertig“ ohne Zahl legt nur das Maß an (Anzeige, folgt dem Körper); Winkel, Kantenlänge und Kreiskanten ohne Zylinderfläche sind nur Anzeige",
      SKIZZENMASS_ABLAUF, // dieselbe Id bemaßt Skizzen
    ],
    hinweise: [
      "Körpermaße sind getriebene Direktmaße: die Zahl wird immer live gemessen; der Körper wird flach (Erzeuger: lieber erzeuger.setzen)",
      "Bohrungen: kleinerer Ø = Wand nach innen; schräge Nachbarn (Senkung, Fase) gehen nur im Desktop-Kern",
      "parameter {teile: Bezug | [Bezug, Bezug], wert?, bewegt?, art?: durchmesser|radius} – Skizze (art \"element\") oder Körper; ohne wert nur das Maß",
    ],
    beispiele: [
      {
        aufbau: [PLATTE],
        // Boden zuerst, Oberseite als zweite (sortiert nach z): die zweite wandert
        teile: { art: "flaeche", filter: { oder: [{ extrem: "unten" }, { extrem: "oben" }], sortieren: "z" } },
        antworten: ["15"],
        ergebnis: "Dicke der Platte 10 → 15: die Oberseite wandert nach oben",
        erwartet: { geaendert: 1, neu: 1, volumen: 6000, min: [0, 0, 0], max: [20, 20, 15] },
      },
      {
        aufbau: [PLATTE, { id: "koerper.bohrung", antworten: ["groesse=M5", "typ=durchgang", "passung=normal", "tropfen=auto", "@10,10,10", "fertig"] }],
        teile: { art: "flaeche", filter: { typ: "zylinder" } },
        antworten: ["5"],
        ergebnis: `Bohrung Ø${MM(M5_DURCH.schaft.d)} → Ø 5`,
        erwartet: { geaendert: 1, neu: 1, volumen: 4000 - kreis(5) * 10, min: [0, 0, 0], max: [20, 20, 10] },
      },
      ...SKIZZENMASS_BEISPIELE,
    ],
  },

  // ── Nicht über befehl.ausfuehren ──────────────────────────────────────────────────────────────────────
  "datei.neu": fern("projekt.neu", "projekt.neu {verwerfen?} – prüft Ungespeichertes"),
  "datei.oeffnen": fern("projekt.oeffnen", "projekt.oeffnen {pfad, verwerfen?} – öffnet ohne Dateidialog"),
  // Zwei Beispiele als Fern-Aufruf (fern:false hat keine befehl.ausfuehren-Beispiele); relativer Pfad, Stand und
  // Fehlerfälle prüft e2e/fern.spec.ts „datei.importieren: STEP per Pfad …“
  "datei.importieren": fern("datei.importieren", "datei.importieren {pfad, erwarteterStand?, einheit?, massstab?, achse?, aufsBett?, ablage?, teile?, ebene?, bildBreite?} – ohne Dateidialog: STEP/IGES/BREP → Körper, STL/OBJ/3MF/PLY/glTF/GLB/AMF/FBX → Netzkörper, SVG/DXF → Kurven, PNG/JPG/WebP → Referenzbild, SCAD über OpenSCAD", [
    "Beispiel: datei.importieren {pfad: \"~/teile/halter.step\"} → je Volumenkörper ein Körper „halter“ bzw. „halter 1 … n“, rechts der Szene auf dem Boden (bei leerer Szene mittig), ein Verlaufsschritt „Import halter.step“",
    "Beispiel: datei.importieren {pfad: \"~/Downloads/benchy.stl\", einheit: \"mm\", aufsBett: true} → ein Netzkörper „benchy“; einheit datei|mm|cm|m|zoll, achse y für Dateien mit Y oben, teile einzeln|zusammen",
    "Beispiel: datei.importieren {pfad: \"umriss.dxf\", ebene: \"xy\"} → Kurven als Gruppe auf dem Boden; Bilder: bildBreite in mm (0 = aus der DPI der Datei)",
    "Beispiel: datei.importieren {pfad: \"gehaeuse.stp\", erwarteterStand: 12} → relativ zum Arbeitsordner; hat sich die Szene seit Stand 12 geändert, kommt stand_veraltet und nichts wird eingefügt",
    "Terminal: formwerk-cli import <pfad> – Format aus Endung und Dateikopf; kaputte Datei → befehl_fehler, Szene unverändert",
  ]),
  "datei.imSlicer": fern("export.datei", "export.datei {pfad} schreibt die 3MF – den Slicer startet Formwerk nur für den Nutzer (Datei → Im Slicer öffnen)"),
  "objekt.sperren": fern("objekt.aendern", "objekt.aendern {ids, gesperrt: true} sperrt gegen Löschen und Bewegen – entsperren kann nur der Nutzer"),
  "datei.speichern": fern("projekt.speichern", "projekt.speichern {pfad?, ueberschreiben?} – ohne Dateidialog"),
  "datei.speichernUnter": fern("projekt.speichern", "projekt.speichern {pfad, ueberschreiben?} – ohne Dateidialog"),
  "datei.exportieren": fern("export.datei", "export.datei {pfad, ids?, format?, einheit?, flach?, feinheit?} – 3MF/STL/OBJ/PLY/AMF/GLB/glTF/STEP/IGES/BREP/SVG/DXF ohne Dateidialog; flach: true = jedes Teil flach gelegt (Vorgabe aus), feinheit normal/fein/sehr fein für die Netzformate; hinweise nennen Geometrie (z. B. Magnettaschen-Höhe) und offene Netze"),
  "bearbeiten.rueckgaengig": fern("verlauf.rueckgaengig", "verlauf.rueckgaengig {schritte?}"),
  "bearbeiten.wiederholen": fern("verlauf.wiederholen", "verlauf.wiederholen {schritte?}"),
  "bearbeiten.ausschnitt": AUSSCHNITT_SKRIPT,
  "bearbeiten.ausschnitteEntfernen": AUSSCHNITTE_ENTFERNEN_SKRIPT,
  "relief.bild": RELIEF_SKRIPT,
  "ansicht.alles": fern("ansicht.kamera", "ansicht.kamera {einpassen: true}"),
  "ansicht.leistungsHud": fern(undefined, "Nur eine Anzeige im Fenster des Nutzers – per Fern nicht nötig"),
  "ansicht.huellkoerper": {
    vorher: "Körper oder Netzkörper auswählen (auswahl.setzen; eine Gruppe über ihre Mitglieder)",
    ablauf: ["Zeigen als: „quader“ (Hüllquader), „konvex“ (grobe konvexe Hülle) oder „normal“ – „fertig“ nimmt die Vorgabe (sind schon alle Hüllkörper: normal, sonst quader)"],
    hinweise: ["Nur Anzeige: Export, Projekt-Netz, messen (Fern) und Kern rechnen mit der echten Form – ein Messen-Klick in der Ansicht trifft den Hüllkörper (freier Punkt, kein Maß)", "Ohne Befehl: objekt.aendern {ids, darstellung: \"quader\" | \"konvex\" | null}"],
    beispiele: [],
    ohneBeispiel: "ändert keine Geometrie (die Beispiel-Prüfung misst Hüllen neuer Körper) – geprüft in scripts/baugruppe-test.ts",
  },
  "ansicht.schnitt": fern(undefined, "Nur eine Ansicht im Fenster des Nutzers (Schnittregler) – Export und Projekt bleiben ganz, Bilder zeigen nie einen Schnitt"),
  "hilfe.zeigen": fern(undefined, "Nur ein Fenster in der Oberfläche des Nutzers – Agenten lesen stattdessen formwerk_hilfe {thema}"),
  "hilfe.einfuehrung": fern(undefined, "Nur eine Tour in der Oberfläche des Nutzers – per Fern nicht nötig"),
  "app.plugins": fern(undefined, "Plugins schaltet, installiert und entfernt nur der Nutzer selbst (Einstellungen → Plugins) – per Fern nicht"),
  "app.parameter": fern(undefined, "Parameter-Fenster öffnet der Nutzer selbst (Bearbeiten → Parameter …) – per Fern nicht"),
  "druck.zerleger": ZERLEGER_SKRIPT, // 0.95 STL-Zerleger
  "messen.kollisionen": KOLLISION_SKRIPT, // 1.1 Kollisionen prüfen
  "messen.eigenschaften": {
    vorher: "Optional Körper oder Instanzen wählen (sonst alle sichtbaren Teile)",
    ablauf: ["parameter: { umfang?: \"auswahl\" | \"sichtbar\" | \"alle\" } – berechnet Volumen, Oberfläche, Masse, 3D-Schwerpunkt und Massenträgheitsmomente (Ixx, Iyy, Izz) inkl. Satz von Steiner"],
    beispiele: [],
    ohneBeispiel: "ändert keine Geometrie – geprüft in scripts/vollcad-marathon-test.ts",
  },
  "blech.basis": {
    vorher: "Keine Auswahl nötig (oder eine geschlossene Kurve/Region wählen)",
    ablauf: ["parameter: { breite?, tiefe?, dicke?, werkstoff? } – legt ein neues Basisblech mit Metall-Werkstoff an (Standard 80 × 50 × 1,5 mm, Alu)"],
    beispiele: [
      { antworten: [], parameter: { breite: 60, tiefe: 40, dicke: 2, werkstoff: "alu" }, ergebnis: "Basisblech 60 × 40 × 2 mm aus Aluminium", erwartet: { neu: 1, volumen: 4800, min: [0, 0, 0], max: [60, 40, 2] } },
    ],
  },
  "blech.flansch": {
    vorher: "Eine oder mehrere gerade Kanten an einem Blechkörper wählen (oder koerper + kante/kanten als parameter)",
    ablauf: ["parameter: { koerper?, kante?, kanten?, laenge?, winkel?, radius?, position?, breite?, freistich? } – biegt einen Kanten-Flansch mit exaktem Biegeradius an"],
    beispiele: [],
    ohneBeispiel: "Kanten-Tag-Auswahl und analytisches Volumen geprüft in scripts/vertrag-test.ts und scripts/vollcad-marathon-test.ts",
  },
  "blech.abwickeln": {
    vorher: "Einen Blechkörper wählen (optional eine ebene Fläche als feste Referenzfläche)",
    ablauf: ["parameter: { koerper?, referenzFlaeche?, kFaktor?, alsKoerper?, format?: \"dxf\" | \"svg\" } – wickelt das Blech mit K-Faktor 1:1 ab"],
    beispiele: [],
    ohneBeispiel: "1:1-Abwicklung (gestreckte Länge, Löcher, Biegelinien, DXF/SVG) geprüft in scripts/vertrag-test.ts und scripts/vollcad-marathon-test.ts",
  },
  "netz.umwandeln": UMWANDELN_SKRIPT, // 0.96 STL → echter Körper
  "netz.druckfertig": DRUCKFERTIG_SKRIPT, // Rüstung druckfertig
} satisfies Record<string, SkriptHilfe>;

// ── Ergänzende Fern-Beispiele (die Befehle bleiben die Geometriequelle) ───────────────────────────────────────────
const PARAMETER_BEISPIELE: Record<string, SkriptBeispiel[]> = {
  "koerper.quader": [
    { antworten: [], parameter:{ecke:[0,0,0],groesse:[20,20,10]}, ergebnis:"Quader aus Weltparametern", erwartet:{neu:1,volumen:4000,min:[0,0,0],max:[20,20,10]} },
    { antworten: [], parameter:{mitte:[0,0,0],groesse:[20,20,10]}, ergebnis:"Quader um Grundflächenmitte", erwartet:{neu:1,volumen:4000,min:[-10,-10,0],max:[10,10,10]} },
  ],
  "transform.spiegeln": [
    { aufbau:[PLATTE], antworten:[], parameter:{ebene:"yz"}, ergebnis:"Gespiegelte Kopie an der Weltebene YZ", erwartet:{neu:1,volumen:4000,min:[-20,0,0],max:[0,20,10]} },
    { aufbau:[PLATTE], antworten:[], parameter:{ebene:"yz",kopie:false}, ergebnis:"Original gespiegelt", erwartet:{geaendert:1,volumen:4000,min:[-20,0,0],max:[0,20,10]} },
  ],
  "transform.muster": [
    { aufbau:[WUERFEL], antworten:[], parameter:{art:"linear",richtung:[1,0,0],anzahl:4,abstand:20}, ergebnis:"Drei Kopien mit 20 mm Abstand", erwartet:{neu:3,volumen:3000,min:[20,0,0],max:[70,10,10]} },
    { aufbau:[WUERFEL], antworten:[], parameter:{art:"linear",richtung:[0,1,0],anzahl:2,abstand:30}, ergebnis:"Eine Kopie nach +Y", erwartet:{neu:1,volumen:1000,min:[0,30,0],max:[10,40,10]} },
  ],
};
const NETZ_AUFBAU = [WUERFEL, quader("@5,0,0","10 10","10")];
BESTAND["netz.boolean"] = { vorher:ZWEI_KOERPER, ablauf:["Art vereinen/abziehen/schneiden, dann fertig; Ergebnis ist ein Netz"], beispiele:[
  {aufbau:NETZ_AUFBAU,antworten:["vereinen","fertig"],ergebnis:"Zwei Würfel als Netz vereint",erwartet:{geaendert:1,entfernt:1,volumen:1500,min:[0,0,0],max:[15,10,10]}},
  {aufbau:NETZ_AUFBAU,antworten:["schneiden","fertig"],ergebnis:"Netz-Schnittmenge",erwartet:{geaendert:1,entfernt:1,volumen:500,min:[5,0,0],max:[10,10,10]}},
] };
const NETZ_WUERFEL = [...NETZ_AUFBAU, {id:"netz.boolean",antworten:["vereinen","fertig"],auswahl:{objekte:["Quader 1","Quader 2"]},auswaehlen:true}];
BESTAND["netz.reparieren"] = { vorher:"Netzkörper auswählen", ablauf:["Keine Fragen; repariert sofort"], beispiele:[
 {aufbau:NETZ_WUERFEL,antworten:[],ergebnis:"Geschlossenes Netz bleibt gültig",erwartet:{geaendert:1,volumen:1500,min:[0,0,0],max:[15,10,10]}},
 {aufbau:NETZ_WUERFEL,antworten:[],ergebnis:"Reparatur ist wiederholbar",erwartet:{geaendert:1,volumen:1500,min:[0,0,0],max:[15,10,10]}},
] };
BESTAND["netz.schneiden"] = { vorher:"Ein Netzkörper auswählen", ablauf:["Achse x/y/z, dann Lage in mm; legt beide Hälften an"], beispiele:[
 {aufbau:NETZ_WUERFEL,antworten:["z",5],ergebnis:"Netz horizontal geteilt",erwartet:{neu:2,entfernt:1,volumen:1500,min:[0,0,0],max:[15,10,10]}},
 {aufbau:NETZ_WUERFEL,antworten:["x",7],ergebnis:"Netz senkrecht geteilt",erwartet:{neu:2,entfernt:1,volumen:1500,min:[0,0,0],max:[15,10,10]}},
] };
BESTAND["netz.anGliederpuppe"] = { vorher:"Ein Netzteil mit Skelett (FBX mit Knochen) und ein Teil der Cosplay-Gliederpuppe auswählen: auswahl {objekte: [netz, figurteil]}", ablauf:["Heldenhaftigkeit in % (0 = deine Maße, 100 = Spiel-Look, Standard 50), dann fertig – legt ein neues Netzteil an"], ohneBeispiel:"braucht ein importiertes Netz mit Skelett, das kein Befehl erzeugt – geprüft in scripts/skelett-test.ts", beispiele:[] };
for (const [id, beispiele] of Object.entries(PARAMETER_BEISPIELE)) BESTAND[id] = { ...BESTAND[id], beispiele:[...BESTAND[id].beispiele,...beispiele] };
Object.assign(BESTAND, FREIFORM_SKRIPT);
export const SKRIPTE: Readonly<Record<string,SkriptHilfe>> = tief(BESTAND);

// Alle Beispiele mit ihrem Befehl (für Tests und Dokumentation): die des Kerns und dahinter die der gerade
// angemeldeten Plugins – deren Hilfen stehen am Befehl, nicht in SKRIPTE
export function alleBeispiele(): { id: string; nr: number; beispiel: SkriptBeispiel }[] {
  const plugins = angemeldetePlugins().flatMap((p) => p.befehle).filter((id) => !(id in SKRIPTE));
  const hilfen: [string, SkriptHilfe | undefined][] = [...Object.entries(SKRIPTE), ...plugins.map((id): [string, SkriptHilfe | undefined] => [id, befehl(id)?.skript])];
  return hilfen.flatMap(([id, s]) => (s?.beispiele ?? []).map((beispiel, nr) => ({ id, nr, beispiel })));
}

// Hängt die Hilfen an die angemeldeten Befehle (nach katalogAnmelden). Mehrfach aufrufbar; Hilfen zu Befehlen,
// die dieser Katalog nicht kennt, bleiben liegen.
export function skriptAnmelden(): void {
  for (const [id, s] of Object.entries(SKRIPTE)) if (befehl(id)) skriptSetzen(id, s);
}
