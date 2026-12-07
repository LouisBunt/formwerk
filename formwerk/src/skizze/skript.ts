// Skript-Hilfen der Skizzenbefehle (Fern/MCP) – jedes Beispiel ist zugleich ein Test (fern-befehl-test,
// fern-ausgabe-test). Skizzen und ihre Elemente: Ein neues Rechteck auf dem Boden ist „Skizze 1“ mit den Punkten 1–4
// ((0,0) (40,0) (40,20) (0,20) für 40 × 20 ab dem Ursprung) und den Linien 5 (unten), 6 (rechts), 7 (oben), 8 (links);
// eine Polylinie zählt ebenso Punkte, dann Linien. Die Nummern zeigt objekt.info der Skizze (skizze.elemente) bzw.
// teile.suchen {art: "element"}. Ein Element trifft man per Klick „@x,y,z|Skizze 1|5“ (Punkt auf dem Element) bzw.
// „@mitte|Skizze 1|5“, als Teil mit {objekt: "Skizze 1", art: "element", tag: 5 | tags | filter}.
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

const SKIZZE = tr("Die Skizze kommt aus der Auswahl: auswahl {objekte: [skizze]} oder ihre Elemente {teile: [{objekt, art: \"element\", tag|filter}]} – im Skizzenmodus im Fenster des Nutzers die offene");
const KLICK = tr("Ein Element anklicken: „@x,y,z|Skizze 1|n“ (ein Punkt auf Element n) oder „@mitte|Skizze 1|n“ – die Nummern nennt objekt.info der Skizze");
const RECHTECK = { id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"], auswaehlen: true }; // Skizze 1: Punkte 1–4, Linien 5–8
const LINIE = (von: string, nach: string, auswaehlen = true) => ({ id: "kurven.polylinie", antworten: [von, nach, "fertig"], auswaehlen });
const UNTEN = { art: "element" as const, filter: { typ: "linie" as const, extrem: "vorne" as const } }; // Linie 5 (y = 0)

export const SKIZZEN_SKRIPTE: Record<string, SkriptHilfe> = {
  "kurven.bogen": {
    ablauf: [
      tr("Optional zuerst „art=dreipunkt|mitte|tangential“ (Standard 3-Punkt)"),
      tr("3-Punkt: Start „@x,y,z“, Ende „@x,y,z“, dann ein Punkt auf dem Bogen (oder den Radius tippen, dann den Punkt für die Seite)"),
      tr("Mitte: Mitte, Start (legt den Radius fest), dann Ende als Punkt oder Winkel in Grad (negativ = im Uhrzeigersinn)"),
      tr("Tangential: Start an einem Linien- oder Bogenende der Skizze, dann das Ende – der Bogen setzt die Richtung fort"),
    ],
    hinweise: [tr("Der Bogen landet in der Skizze seiner Ebene (gleiche Ebene → dieselbe Skizze, „geaendert“)"), tr("Bögen laufen gegen den Uhrzeigersinn um die Ebenennormale")],
    beispiele: [
      { antworten: ["@0,0,0", "@20,0,0", "@10,10,0"], ergebnis: tr("Halbkreisbogen r = 10 über (0,0)–(20,0) durch (10,10), offen"), erwartet: { neu: 1, regionen: 0, min: [0, 0, 0], max: [20, 10, 0] } },
      { aufbau: [LINIE("@0,0,0", "@20,0,0")], antworten: ["art=tangential", "@20,0,0", "@20,20,0"], ergebnis: tr("Tangentialer Halbkreis r = 10 an das Linienende (20,0) bis (20,20) – dieselbe Skizze"), erwartet: { geaendert: 1, regionen: 0, min: [0, 0, 0], max: [30, 20, 0] } },
    ],
  },
  "kurven.trimmen": {
    vorher: SKIZZE,
    ablauf: [tr`Je Klick ein Stück wegschneiden (bis zum nächsten Schnitt bzw. Ende): ${KLICK}`, tr("„fertig“ beendet – jeder Klick ist ein eigener Verlaufsschritt")],
    hinweise: [tr("Ein Stück ohne Schnitt löscht das ganze Element; mit dem letzten Element verschwindet die Skizze")],
    beispiele: [
      {
        aufbau: [LINIE("@0,0,0", "@20,0,0"), LINIE("@10,-5,0", "@10,5,0", false)],
        antworten: ["@15,0,0|Skizze 1|3", "fertig"],
        ergebnis: tr("Kreuz aus zwei Linien: das rechte Stück der waagrechten Linie (x 10…20) weggeschnitten"),
        erwartet: { geaendert: 1, regionen: 0, min: [0, -5, 0], max: [10, 5, 0] },
      },
    ],
  },
  "skizze.bedingung": {
    vorher: SKIZZE,
    ablauf: [
      tr("Art „art=waagrecht|senkrecht|parallel|rechtwinklig|tangential|gleich|konzentrisch|mittelpunkt|symmetrisch|fest|deckungsgleich|kollinear“"),
      tr`Dann die Teile der Reihe nach: ${KLICK} – Punkt-Slots nehmen einen Punkt (Nummer des Punkts), Kreis/Bogen-Slots einen Kreis oder Bogen`,
      tr("„fertig“ beendet (mehrere Bedingungen derselben Art in einem Lauf möglich)"),
    ],
    hinweise: [
      tr("parameter {art, elemente: {objekt, art: \"element\", tag|tags|filter}} legt genau eine Bedingung an die gewählten Teile an"),
      tr("Widerspricht sie (überbestimmt), lehnt der Befehl ab und nennt die beteiligte Bedingung – das Modell bleibt"),
      tr("objekt.info der Skizze zeigt danach Freiheitsgrade und Konflikte"),
    ],
    beispiele: [
      { aufbau: [LINIE("@0,0,0", "@20,5,0")], antworten: ["art=waagrecht", "@10,2.5,0|Skizze 1|3", "fertig"], ergebnis: tr("Schräge Linie wird waagrecht (beide Enden auf y = 2,5)"), erwartet: { geaendert: 1, regionen: 0, min: [0, 2.5, 0], max: [20, 2.5, 0] } },
      { aufbau: [LINIE("@0,0,0", "@5,20,0")], antworten: [], parameter: { art: "senkrecht", elemente: { objekt: "Skizze 1", art: "element", filter: { typ: "linie" } } }, ergebnis: tr("Steile Linie per parameter senkrecht (beide Enden auf x = 2,5)"), erwartet: { geaendert: 1, regionen: 0, min: [2.5, 0, 0], max: [2.5, 20, 0] } },
    ],
  },
  "kurven.ecke": {
    vorher: SKIZZE,
    ablauf: [
      tr("Optional „art=rundung|fase“ (Standard Rundung) und den Wert in mm („5“, Standard 5)"),
      tr`Dann je Ecke ein Klick auf den Eckpunkt zweier Linien: „@x,y,z|Skizze 1|n“ (n = Punktnummer) – „fertig“ beendet`,
    ],
    hinweise: [
      tr("parameter {punkte: {objekt, art: \"element\", tag|tags|filter: {typ: \"punkt\"}}, radius | fase | fase: [s1, s2]} rundet bzw. fast alle diese Ecken in einem Lauf (s1 am ersten Element des Punkts)"),
      tr("Die erste Rundung trägt das Radius-Maß, weitere sind „gleich“; der alte Eckpunkt bleibt als Hilfspunkt (Maße bleiben gültig)"),
      tr("Zwischen Linien und Bögen (Linie × Bogen, Bogen × Bogen); „passt nicht (max …)“, wenn die Schenkel zu kurz sind; ein Versatz durch die Ecke folgt"),
    ],
    beispiele: [
      { aufbau: [RECHTECK], antworten: ["5", "@0,0,0|Skizze 1|1", "fertig"], ergebnis: tr("Rechteck 40 × 20: Ecke unten links R 5"), erwartet: { geaendert: 1, regionen: 1, min: [0, 0, 0], max: [40, 20, 0] } },
      { aufbau: [RECHTECK], antworten: [], parameter: { punkte: { objekt: "Skizze 1", art: "element", filter: { typ: "punkt" } }, radius: 5 }, ergebnis: tr("Rechteck 40 × 20: alle vier Ecken R 5 in einem Lauf"), erwartet: { geaendert: 1, regionen: 1, min: [0, 0, 0], max: [40, 20, 0] } },
    ],
  },
  "kurven.versatz": {
    vorher: tr`${SKIZZE} – ein Element der Kette (die ganze zusammenhängende Kette wird versetzt)`,
    ablauf: [tr("Optional „seite=aussen|innen“ (Standard außen)"), tr("Abstand in mm („2“) – ein Schritt „Versatz 2 mm“; der Versatz bleibt parametrisch (Maß „versatz“)")],
    hinweise: [tr("parameter {element: {objekt, art: \"element\", tag}, abstand, seite?}")],
    beispiele: [
      { aufbau: [RECHTECK], teile: UNTEN, antworten: ["2"], ergebnis: tr("Rechteck 40 × 20 um 2 mm nach außen versetzt"), erwartet: { geaendert: 1, regionen: 2, min: [-2, -2, 0], max: [42, 22, 0] } },
      { aufbau: [RECHTECK], antworten: [], parameter: { element: { objekt: "Skizze 1", art: "element", tag: 5 }, abstand: 2, seite: "innen" }, ergebnis: tr("Rechteck 40 × 20 um 2 mm nach innen versetzt"), erwartet: { geaendert: 1, regionen: 2, min: [0, 0, 0], max: [40, 20, 0] } },
    ],
  },
  "kurven.langloch": {
    ablauf: [
      tr("Erster Mittelpunkt „@x,y,z“"),
      tr("Zweiter Mittelpunkt „@x,y,z“ oder Länge in mm tippen (waagrecht)"),
      tr("Breite in mm tippen oder Punkt für die halbe Breite setzen – ergibt direkt eine geschlossene Fläche"),
    ],
    hinweise: [tr("Legt 2 parallele Linien und 2 tangentiale Halbkreisbögen mit automatischen Bedingungen an")],
    beispiele: [
      { antworten: ["@0,0,0", "@20,0,0", "10"], ergebnis: tr("Langloch 20 mm Mittenabstand, 10 mm breit (r = 5)"), erwartet: { neu: 1, regionen: 1, min: [-5, -5, 0], max: [25, 5, 0] } },
    ],
  },
  "kurven.vieleck": {
    ablauf: [
      tr("Optional „mass=innen|aussen“ (Taste u, Standard Schlüsselweite/Innenkreis)"),
      tr("Mittelpunkt „@x,y,z“"),
      tr("Schlüsselweite (bzw. Umkreis-Ø) und Eckenzahl tippen, z. B. „10 6“ für Sechskant SW 10"),
    ],
    hinweise: [tr("Legt N Linien auf einem gestrichelten Hilfskreis samt automatischen Gleichheits-Bedingungen an")],
    beispiele: [
      { antworten: ["@0,0,0", "10 6"], ergebnis: tr("Sechskant mit Schlüsselweite 10 mm um den Ursprung"), erwartet: { neu: 1, regionen: 1, min: [-5.774, -5, 0], max: [5.774, 5, 0] } },
    ],
  },
  "skizze.muster": {
    vorher: SKIZZE,
    ablauf: [tr("Elemente wählen, dann „art=linear|kreis“ (Taste a) sowie Anzahl und Abstand bzw. Winkel")],
    hinweise: [tr("parameter {art: \"linear\", elemente, anzahl, abstandX, abstandY?} oder {art: \"kreis\", elemente, anzahl, mitte?, winkel?}")],
    beispiele: [
      {
        aufbau: [{ id: "kurven.kreis", antworten: ["@0,0,0", "2"], auswaehlen: true }],
        antworten: [],
        parameter: { art: "linear", elemente: { objekt: "Skizze 1", art: "element", filter: { typ: "kreis" } }, anzahl: 3, abstandX: 10 },
        ergebnis: tr("Kreis r = 2 dreimal im Abstand 10 mm entlang X vervielfältigt"),
        erwartet: { geaendert: 1, regionen: 3, min: [-2, -2, 0], max: [22, 2, 0] },
      },
    ],
  },
  "skizze.konstruktion": {
    vorher: SKIZZE,
    ablauf: [tr("Gewählte Elemente der Skizze zwischen Profil und gestrichelter Hilfslinie umschalten")],
    hinweise: [
      tr("parameter {elemente: {objekt, art: \"element\", tag|tags|filter}, an?: boolean}"),
      tr("Hilfslinien bilden keine geschlossene Fläche, wirken aber weiter bei Bedingungen und Maßen"),
    ],
    beispiele: [
      { aufbau: [RECHTECK], antworten: [], parameter: { elemente: { objekt: "Skizze 1", art: "element", tag: 5 }, an: true }, ergebnis: tr("Untere Linie des Rechtecks wird Hilfslinie – die Kontur ist offen"), erwartet: { geaendert: 1, regionen: 0, min: [0, 0, 0], max: [40, 20, 0] } },
    ],
  },
  "skizze.spiegeln": {
    vorher: SKIZZE,
    ablauf: [tr("Elemente der Skizze wählen, dann eine Linie derselben Skizze als Spiegelachse wählen")],
    hinweise: [
      tr("parameter {elemente: {objekt, art: \"element\", tag|tags|filter}, achse: {objekt, art: \"element\", tag}}"),
      tr("Spiegelt Linien, Kreise und Bögen samt automatischen Symmetrie-Bedingungen; Punkte auf der Achse werden geteilt"),
    ],
    beispiele: [
      {
        aufbau: [LINIE("@0,0,0", "@0,20,0"), LINIE("@5,2,0", "@15,10,0", false)],
        antworten: [],
        parameter: {
          elemente: { objekt: "Skizze 1", art: "element", filter: { typ: "linie", extrem: "rechts" } },
          achse: { objekt: "Skizze 1", art: "element", filter: { typ: "linie", extrem: "links" } },
        },
        ergebnis: tr("Schräge Linie rechts wird an der senkrechten Achse auf die linke Seite gespiegelt"),
        erwartet: { geaendert: 1, regionen: 0, min: [-15, 0, 0], max: [15, 20, 0] },
      },
    ],
  },
  "skizze.projizieren": {
    vorher: SKIZZE,
    ablauf: [
      tr("Optional „art=profil|konstruktion“ (Taste k, Standard Profil)"),
      tr("Kanten oder ebene/zylindrische Flächen eines Körpers auf die Skizze projizieren"),
    ],
    hinweise: [
      tr("parameter {teile: {objekt, art: \"kante\"|\"flaeche\", tag|tags|filter}, konstruktion?: boolean}"),
      tr("Bereits vorhandene deckungsgleiche Elemente werden übersprungen; projizierte Punkte sind fest verankert"),
    ],
    beispiele: [
      {
        aufbau: [{ id: "koerper.quader", antworten: ["@0,0,0", "20 10", "10"] }, LINIE("@30,0,0", "@40,0,0")],
        antworten: [],
        parameter: { teile: { objekt: "Quader 1", art: "flaeche", filter: { extrem: "oben" } } },
        ergebnis: tr("Deckfläche des Quaders (20 × 10) auf die Bodenskizze projiziert – ergibt eine geschlossene Fläche"),
        erwartet: { geaendert: 1, regionen: 1, min: [0, 0, 0], max: [40, 10, 0] },
      },
    ],
  },
  // Maß getrieben/treibend – fernfähig über ein gewähltes Maß bzw. parameter {mass}
  "skizze.getrieben": {
    vorher: tr("Ein Maß einer Skizze wählen: auswahl {teile: [{objekt: \"Skizze 1\", art: \"element\", tag: n}]} – die Nummer nennt objekt.info (detail voll) bzw. teile.suchen {art: \"element\", filter: {typ: \"mass\"}}"),
    ablauf: [tr("Keine Fragen – ein treibendes Maß wird getrieben (nur Anzeige, in Klammern), ein getriebenes treibend, wenn das widerspruchsfrei geht")],
    hinweise: [tr("parameter {mass: {objekt, art: \"element\", tag | filter: {typ: \"mass\", regel?}}}"), tr("Die Geometrie bleibt; ein getriebenes Maß gibt seinen Freiheitsgrad wieder frei")],
    beispiele: [
      {
        aufbau: [RECHTECK, { id: "messen.mass", antworten: ["60"], auswahl: { teile: [{ objekt: "Skizze 1", art: "element", tag: 5 }] } }],
        antworten: [],
        parameter: { mass: { objekt: "Skizze 1", art: "element", filter: { typ: "mass", regel: "laenge" } } },
        ergebnis: tr("Längenmaß 60 der unteren Linie wird getrieben – das Rechteck bleibt (x −10…50)"),
        erwartet: { geaendert: 1, min: [-10, 0, 0], max: [50, 20, 0] },
      },
    ],
  },
  "skizze.uebernehmen": {
    vorher: tr("Freie Kurven einer Ebene auswählen (alte Projekte, SVG/DXF-Import): auswahl {objekte: [ids]}"),
    ablauf: [tr("Keine Fragen – Linien, Kreise und Kreisbögen werden Elemente einer Skizze (der vorhandenen der Ebene oder einer neuen), Splines bleiben frei")],
    beispiele: [],
    ohneBeispiel: tr("Freie Kurven entstehen per Fern nur über datei.importieren (SVG/DXF) – fern-befehl-test prüft den Befehl mit einer gesetzten Kurve"),
  },
  "skizze.oeffnen": {
    fern: false,
    ablauf: [tr("Skizzenmodus ist eine Ansicht im Fenster des Nutzers – per Fern nehmen die Skizzenbefehle die Skizze aus der Auswahl (objekte oder Elemente)")],
    beispiele: [],
  },
  "skizze.fertig": {
    fern: false,
    ablauf: [tr("Verlässt den Skizzenmodus im Fenster des Nutzers – per Fern nicht nötig")],
    beispiele: [],
  },
};

// Skizzenmaß (messen.mass in einer Skizze) – Beispiele hängt skript.ts an die Hilfe des Körpermaßes
export const SKIZZENMASS_ABLAUF = tr("In einer Skizze (Skizze bzw. ihre Elemente gewählt): ein Teil (Linie → Länge, Kreis → Ø, Bogen → R) oder zwei (Punkte → Abstand, Punkt + Linie, parallele Linien → Abstand, zwei Linien → Winkel) wählen, dann der Wert – EIN Schritt „Maß 60 mm“; ein gewähltes Maß (seine Nummer) bekommt nur den neuen Wert. Ohne Auswahl: Klicks „@x,y,z|Skizze 1|n“, dann die Lage als Punkt, dann der Wert, „fertig“");
export const SKIZZENMASS_BEISPIELE: SkriptHilfe["beispiele"] = [
  { aufbau: [RECHTECK], antworten: [], parameter: { teile: { objekt: "Skizze 1", art: "element", tag: 6 }, wert: 30 }, ergebnis: tr("Skizze per parameter: rechte Linie (6) auf 30 mm – sie wächst nach beiden Seiten (y −5…25)"), erwartet: { geaendert: 1, min: [0, -5, 0], max: [40, 25, 0] } },
  { aufbau: [RECHTECK], teile: UNTEN, antworten: ["60"], ergebnis: tr("Skizze: Rechteck 40 × 20 – untere Linie auf 60 mm bemaßt; ohne festen Punkt wächst sie gleichmäßig nach beiden Seiten (x −10…50), das Rechteck folgt"), erwartet: { geaendert: 1, min: [-10, 0, 0], max: [50, 20, 0] } },
];
