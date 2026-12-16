// Kern-Protokoll v2 – der eingefrorene Vertrag zwischen Oberfläche und Rechenkern.
// Zwei Implementierungen müssen ihn identisch erfüllen: der WASM-Adapter (replicad/OpenCascade)
// und der native Kern fwkern (C++/N-API im utilityProcess). Geprüft durch scripts/vertrag-test.ts.
// Kürzel in Kommentaren, Namen und Tests: K0 = `freigeben`, K1 = `drehen`, K2 = Fuzzy-Angleich der Booleans,
// K6 = Speicher-Neustart des WASM-Workers mit Handle-Erhalt (kern2/client.ts).
//
// Grundsätze
// - Shapes leben nur im Kern. Die Oberfläche hält Handles (Zahlen) und gibt nicht mehr gebrauchte per
//   „aufraeumen“ frei (Markieren-und-Aufräumen je Epoche: alles, was nicht in `lebend` steht, darf weg).
// - Ein Shape ist nach seiner Erzeugung unveränderlich. Operationen liefern immer neue Handles.
// - Flächen und Kanten tragen dauerhafte Tags. Operationen reichen Tags weiter (Modified/Generated/IsDeleted)
//   und melden die Abbildung in `historie` – so überlebt eine Auswahl die Operation.
// - Ein Tag bezeichnet eine Abstammungslinie: dieselbe Fläche/Kante über Operationen hinweg (Eingabe und
//   Ergebnis dürfen ihn also beide tragen). Innerhalb eines Shapes ist jeder Tag eindeutig – Flächen und Kanten
//   teilen sich den Zahlenraum. Neue Linien bekommen sitzungsweit neue Zahlen. „einbacken“ beginnt neue Linien
//   (frische Tags, Abbildung in der Historie): sonst hätten Original und eingebackene Kopie nach einem Boolean
//   dieselben Tags. Dasselbe Handle darf mehrfach in der Szene stehen (Duplikat mit anderer Platzierung) –
//   die Szene adressiert darum immer (Objekt, Tag).
// - Platzierungen (Verschieben/Drehen) sind Sache der Szene (Matrix je Objekt), nicht des Kerns.
//   „einbacken“ macht eine Platzierung zu Geometrie, wenn eine Operation sie braucht.
// - Längen in mm, Winkel in Grad.

export const PROTOKOLL_VERSION = 2;

export type Handle = number; // > 0
export type Tag = number; // > 0, sitzungsweit eindeutig
export type Vec3 = [number, number, number];
// 16 Werte, spaltenweise wie three.js (Matrix4.elements). Erlaubt: starr, gespiegelt, gleichmäßig skaliert
// (letzte Zeile 0 0 0 1). Ungleichmäßige Skalierung/Scherung → ungueltige_eingabe (später ggf. gp_GTrsf).
export type Matrix4 = number[];
// Baum einer STEP-Baugruppe aus dem Kern (importieren mit struktur). koerper enthält dann jede Geometrie nur einmal
// (in der Lage ihres ersten Vorkommens), instanzen jedes Vorkommen in Dateireihenfolge. Namen roh aus der Datei.
// Jedes Teil ist einzeln geprüft: ein ungültiges fällt heraus (beschaedigt zählt seine Vorkommen), der Rest kommt.
export interface ImportStruktur {
  instanzen: {
    koerper: number; // Index in koerper
    name: string; // Produktname des Teils
    pfad: { name: string; instanz: string }[]; // Baugruppen darüber, oberste zuerst: Produkt- und Instanzname
    knoten: string[]; // je Ebene von pfad ein eindeutiger Schlüssel der Baugruppen-Instanz
    lage?: Matrix4; // zusätzliche Platzierung zum Handle (Wᵢ · W₀⁻¹); fehlt beim ersten Vorkommen
  }[];
  beschaedigt?: number;
}

export interface Ebene {
  ursprung: Vec3;
  normale: Vec3; // Einheitsvektor
  xRichtung: Vec3; // Einheitsvektor in der Ebene
}

export type Primitiv =
  | { art: "quader"; ecke: Vec3; groesse: Vec3 } // ecke = minimale Ecke
  | { art: "zylinder"; basis: Vec3; achse: Vec3; radius: number; hoehe: number }
  | { art: "kugel"; mitte: Vec3; radius: number }
  // Kegel bzw. Kegelstumpf (additiv, für Senkungen und Bohrspitzen): radius1 liegt in `basis`, radius2 in
  // basis + achse·hoehe (die Achse wird normiert). Ein Radius 0 ergibt eine Spitze. Gültig sind nur:
  // - Radien ≥ 0; Radien unter KEGEL_NULL zählen als 0 (Rundungsrauschen soll keine Mikrofläche erzeugen)
  // - nicht beide Radien 0, Achse endlich und nicht 0
  // - hoehe ≥ KEGEL_MIN_STEIGUNG · max(|radius1 − radius2|, 1) – sonst ist es eine Scheibe
  // - |radius1 − radius2| ≥ KEGEL_MIN_STEIGUNG · max(hoehe, 1) – sonst ist es ein Zylinder
  //   (Halbwinkel also zwischen ~0,06° und ~89,94°: außerhalb baut der WASM-Kern den Mantel als Zylinder bzw.
  //   allgemeine Drehfläche, der native als Kegel – die Grenzen halten beide Kerne gleich)
  // Alles andere → ungueltige_eingabe. Die Spitze ist eine entartete Kante („sonstige“, Länge 0, kein Kreis);
  // Kanten- und Tag-Anzahl gehören nicht zum Vertrag (Naht und Spitze baut jeder Kern auf seinem Weg).
  | { art: "kegel"; basis: Vec3; achse: Vec3; radius1: number; radius2: number; hoehe: number };

// Grenzen für „kegel“ in mm – beide Kerne prüfen identisch (fwkern: native/src/fwkern/geometry.cpp)
export const KEGEL_NULL = 1e-4;
export const KEGEL_MIN_STEIGUNG = 1e-3;

export type KurvenDef =
  | { art: "linie"; a: Vec3; b: Vec3 }
  | { art: "polylinie"; punkte: Vec3[]; geschlossen: boolean }
  | { art: "kreis"; mitte: Vec3; normale: Vec3; radius: number }
  | { art: "bogen3"; a: Vec3; m: Vec3; b: Vec3 } // Bogen durch drei Punkte
  | { art: "spline"; punkte: Vec3[]; geschlossen?: boolean } // interpolierend (optional geschlossen)
  | { art: "ellipse"; mitte: Vec3; normale: Vec3; xAchse: Vec3; a: number; b: number } // geschlossene Ellipse (Halbachsen a, b)
  | { art: "helix"; basis: Vec3; achse: Vec3; radius: number; steigung: number; windungen: number; links?: boolean }; // 3D-Helix-Pfad

export type BooleanArt = "vereinen" | "abziehen" | "schneiden";

export type MessZiel = { handle: Handle; tag?: Tag } | { punkt: Vec3 };

// Was eine Operation aus den Tags ihrer Eingaben gemacht hat
export interface TagHistorie {
  // alter Tag → neue Tags (unverändert/geändert: meist [derselbe Tag]; geteilt: mehrere; gelöscht: [])
  abbildung: [Tag, Tag[]][];
  // neu entstandener Tag → Tags, aus denen er erzeugt wurde (z. B. Rundungsfläche ← Kante)
  erzeugtAus: [Tag, Tag[]][];
}

// Querschnitt für „loft“: Ellipse (Halbachse a entlang xAchse, b senkrecht dazu in der Ebene mit der Normalen) oder ein
// geschlossener Spline durch die Punkte (Startpunkt nicht am Ende wiederholen, mindestens drei).
export type LoftQuerschnitt =
  | { art: "ellipse"; mitte: Vec3; normale: Vec3; xAchse: Vec3; a: number; b: number }
  | { art: "spline"; punkte: Vec3[] };

export interface KoerperErgebnis {
  koerper: Handle;
  historie: TagHistorie;
}

export type FlaechenTyp = "eben" | "zylinder" | "kegel" | "kugel" | "torus" | "bspline" | "sonstige";
export type KantenTyp = "linie" | "kreis" | "ellipse" | "bspline" | "sonstige";

export interface FlaechenInfo {
  tag: Tag;
  typ: FlaechenTyp;
  flaeche: number; // mm²
  mitte: Vec3; // Schwerpunkt
  ebene?: Ebene; // garantiert bei typ „eben“ (Normale zeigt nach außen)
  // garantiert bei „zylinder“ (radius), „kegel“ (radius = Radius in `punkt`, halbwinkel in Grad), „torus“
  // (radius = großer Radius, kleinerRadius); Grundlage für Radius-Maße und Smart Dimensions.
  // Beim Kegel wächst der Radius längs `richtung` um tan(halbwinkel) je mm; welcher Punkt der Achse `punkt` ist
  // (und damit das Vorzeichen des Halbwinkels), darf je Kern verschieden sein – beschrieben ist derselbe Kegel.
  // Ausnahme WASM-Adapter: Torus fehlt (gp_Torus ist im WASM-Build nicht gebunden); den Kegel rechnet er aus
  // Flächenpunkten nach, darf ihn aber wie früher auslassen.
  // Additiv: bohrung – nur Zylinder (beide Kerne): true, wenn die Fläche Luft umschließt (Bohrung, Außennormale
  // zeigt zur Achse), false bei Bolzen und Mänteln; Push/Pull + macht eine Bohrung kleiner, einen Bolzen dicker.
  achse?: { punkt: Vec3; richtung: Vec3; radius: number; halbwinkel?: number; kleinerRadius?: number; bohrung?: boolean };
  kugel?: { mitte: Vec3; radius: number }; // garantiert bei „kugel“
}

export interface KantenInfo {
  tag: Tag;
  typ: KantenTyp;
  laenge: number;
  a: Vec3;
  b: Vec3;
  mitte: Vec3;
  kreis?: { mitte: Vec3; normale: Vec3; radius: number };
}

export interface Info {
  art: "koerper" | "flaeche" | "kurve" | "sonstige";
  volumen: number;
  flaeche: number;
  min: Vec3;
  max: Vec3;
  gueltig: boolean; // BRepCheck_Analyzer
  koerper: number; // Anzahl Volumenkörper
  flaechen: FlaechenInfo[];
  kanten: KantenInfo[];
}

// Netzqualität: Sehnenfehler relativ zur Hüllquader-Diagonale (auf eine Zweierpotenz gerundet) – vorschau 2e-3,
// anzeige 5e-4, export 2e-4 (Winkel 12° bzw. 8°); für den Export additiv: fein = min(export; 0,01 mm) mit 5°,
// sehrFein = min(export; 0,002 mm) mit 3°
export type Qualitaet = "vorschau" | "anzeige" | "export" | "fein" | "sehrFein";

export interface Netz {
  positionen: Float32Array; // xyz je Eckpunkt
  normalen: Float32Array;
  indizes: Uint32Array;
  flaechen: { tag: Tag; start: number; anzahl: number }[]; // Bereiche in `indizes`
  kanten: { tag: Tag; punkte: Float32Array }[]; // Polylinie je Kante (xyz…)
  fangpunkte: { art: "ecke" | "kantenmitte" | "zentrum"; p: Vec3; tag: Tag }[];
  toleranz: number; // verwendete Sehnentoleranz in mm
}

export type FehlerCode =
  | "ungueltige_eingabe"
  | "nicht_gefunden" // Handle oder Tag unbekannt
  | "geometrie_fehlgeschlagen" // OpenCascade hat kein (gültiges) Ergebnis geliefert
  | "abgebrochen"
  | "nicht_unterstuetzt" // dieser Kern kann das (noch) nicht
  // Der Kern ist abgestürzt. Aus dem WASM-Worker zusätzlich details.beschaedigt: true (ein Trap oder Stapelüberlauf in
  // OpenCascade – dieser Worker rechnet nicht mehr, PortKern ersetzt ihn), bei gescheitertem
  // Selbsttest auch details.selbsttest: true
  | "kern_abgestuerzt";

export interface Fehler {
  code: FehlerCode;
  text: string; // für Menschen, deutsch
  details?: Record<string, unknown>;
}

export interface Anfragen {
  status: Record<string, never>;
  primitiv: { def: Primitiv };
  kurve: { def: KurvenDef };
  // Geschlossene Bereiche aus allen Kurven auf einer Ebene (Plasticity-Prinzip) – abgeleitet, nicht gespeichert
  regionen: { ebene: Ebene; kurven: Handle[] };
  hochziehen: { profil: Handle; hoehe: number; richtung?: Vec3; boolean?: { art: BooleanArt; ziel: Handle } };
  boolean: { art: BooleanArt; ziel: Handle; werkzeuge: Handle[] };
  rundung: { koerper: Handle; kanten: Tag[]; radius: number; radius2?: number };
  fase: { koerper: Handle; kanten: Tag[]; breite: number; breite2?: number; winkel?: number; flaeche?: Tag };
  einbacken: { handle: Handle; matrix: Matrix4 };
  tessellieren: { handle: Handle; qualitaet: Qualitaet };
  // frisch (additiv): rechnet neu, auch wenn der Kern das Ergebnis für dieses Shape schon kennt. Ohne frisch darf ein
  // Kern ein gemerktes Ergebnis liefern (Shapes sind unveränderlich) – es ist dasselbe. Für Prüfungen, die genau das
  // belegen sollen: dass eine Anfrage ihre Eingabe nicht verändert hat.
  info: { handle: Handle; frisch?: boolean };
  // Exakte Hülle eines Handles – mit matrix die Hülle der so bewegten Form (Welthülle eines gedrehten Teils), ohne
  // dass ein Handle entsteht. Billig gegenüber info (keine Flächen-/Kantenlisten, kein Volumen). Leere Form: 0/0.
  huelle: { handle: Handle; matrix?: Matrix4 };
  messen: { a: MessZiel; b: MessZiel };
  // ohne Angabe: Standard des Kerns (nativ brep-bin, WASM brep-text); brep-bin schreiben beide ohne Dreiecksnetz
  schreiben: { handle: Handle; format?: "brep-text" | "brep-bin" };
  // Tags in der Reihenfolge von TopExp_Explorer (eindeutige Teilformen, wie TopTools_IndexedMapOfShape).
  // Fehlen sie, gibt es frische Tags; passt die Anzahl nicht → ungueltige_eingabe.
  // Der Kern setzt danach seinen Tag-Zähler über das Maximum, damit neue Tags nie kollidieren.
  // K6, additiv: `handle` legt das Shape unter genau dieser Nummer ab (Wiederherstellung nach einem Worker-Neustart).
  // Erlaubt sind nur Nummern ab dem Handle-Zähler – eine Nummer darunter war in dieser Sitzung schon
  // vergeben, und Handle-Nummern kommen nie zweimal vor (Netz- und Info-Caches der Oberfläche hängen daran) –, sonst
  // ungueltige_eingabe. Danach steht der Zähler auf handle + 1. fwkern ignoriert das Feld (K6 ist nur für WASM; der
  // native Host hat sein Journal) – PortKern erkennt das an der Antwort und schreibt dann selbst um.
  lesen: { daten: Uint8Array; format: string; flaechenTags?: Tag[]; kantenTags?: Tag[]; handle?: Handle };
  // Additiv: IGES und BREP. Je Solid ein Handle (frische Tags); ohne Solid das Ganze als ein Handle. IGES nur aus
  // Flächen (Typ 144) wird vernäht, geschlossene Schalen werden Solids. BREP liest Text (BRepTools) und binär (BinTools,
  // erkannt am Dateikopf). Kaputte/abgeschnittene IGES- und BREP-Dateien → ungueltige_eingabe. IGES kann nur fwkern
  // (der WASM-Build hat keinen IGES-Übersetzer) – WASM antwortet nicht_unterstuetzt.
  // 1.2, additiv: struktur = true (nur STEP, nur fwkern – XCAF; der WASM-Kern übergeht das Feld) liefert zu einer
  // Baugruppe den Baum mit, siehe ImportStruktur. Dateien ohne Baugruppe antworten wie ohne das Feld.
  importieren: { format: "step" | "iges" | "brep"; daten: Uint8Array; struktur?: boolean };
  // brep = Textformat (BRepTools) eines Compounds aus allen Handles; iges = Volumenkörper als MSBO (Typ 186), Einheit mm
  exportieren: { format: "step" | "stl" | "iges" | "brep"; handles: Handle[]; matrizen?: Matrix4[] };
  aufraeumen: { lebend: Handle[] };
  // Absturz-Journal des nativen Hosts, additiv: bestätigte Handles für die
  // Wiederherstellung sichern. WASM hält sie nur im Speicher. (Hieß früher „K2“ – K2 ist jetzt der Fuzzy-Angleich.)
  sichern: { handles: Handle[] };
  // K0, additiv: Handles sofort freigeben, idempotent – unbekannte oder schon freigegebene zählen nicht als Fehler,
  // danach liefert jede Anfrage darauf „nicht_gefunden“. Nur für belegte, nie übernommene Handles oder Cache-Einträge
  // mit Zähler 0 (Handle-Eigentum). Befehle rufen das nie direkt, sondern über sicherFreigeben;
  // alles, was Szene oder Verlauf übernommen haben, räumt nur `aufraeumen` ab.
  freigeben: { handles: Handle[] };
  // K1, additiv: ein ebenes Profil um eine Achse drehen (Drehknopf, Bajonett, Vase). Profil = Fläche, Region oder
  // geschlossene ebene Kurve (Polylinie, Kreis …); die Achse muss in der Profilebene liegen (DREHEN_TOLERANZ).
  // Der Körper überstreicht [start, start + winkel] in Grad um +richtung (Rechte-Hand-Regel), gemessen von der Lage
  // des Profils; winkel aus [DREHEN_MIN_WINKEL, 360], Standard 360 (voller Umlauf), start beliebig, Standard 0.
  // Das Profil darf die Achse berühren (Vollkörper), aber nicht schneiden → ungueltige_eingabe; ebenso ein Profil,
  // das sich selbst überschneidet (Schleife). Berühren heißt: höchstens DREHEN_ACHSE von der Achse entfernt.
  // Historie wie hochziehen: jede Fläche, die eine Profilkante überstreicht, steht in erzeugtAus mit dieser Kante
  // (auch die ebenen Ringe eines vollen Umlaufs, für die OpenCascade selbst nichts meldet); bei winkel < 360 trägt
  // die Startfläche den Tag der Profilfläche, die Endfläche bekommt einen neuen Tag ohne Herkunft.
  // WASM = nativ (Volumen rel. 1e-6) gilt für Profile aus Strecken, Kreisen, Bögen und Ellipsen. Spline-Profile
  // weichen ab, weil schon kurve „spline“ verschieden gebaut wird (WASM approximiert mit 1e-4, fwkern interpoliert;
  // gemessen rel. 1,35e-3) – erst nach einem Angleich der Spline-Kurven gilt die Gleichheit auch dort.
  drehen: { profil: Handle; achse: { punkt: Vec3; richtung: Vec3 }; winkel?: number; start?: number };
  // Loft, additiv: ein Körper durch mindestens zwei geschlossene Querschnitte (Ellipsen oder geschlossene Splines durch
  // Punkte), in Reihenfolge (BRepOffsetAPI_ThruSections). solid (Standard true) schließt die Enden, ruled (Standard
  // false) verbindet gerade statt glatt. Die Naht jedes Querschnitts wird an den Vorgänger angeglichen und die
  // Windung kettenweise ausgerichtet, damit der Körper sich nicht verdrillt. Kein Eingabe-Handle, keine Historie.
  // Ein Ergebnis, das ungültig oder unplausibel ist (Volumen außerhalb 0,5…2 × Σ Δh·(A1+A2)/2), → geometrie_fehlgeschlagen.
  // WASM = nativ (Volumen rel. 1e-6) ohne Glättung; mit glaetten weichen die Kerne ab, weil die B-Spline-Näherung von
  // der OpenCascade-Fassung abhängt (gemessen 7,3e-5).
  // glaetten (Standard false): OpenCascades Glättung (SetSmoothing, Näherung statt Interpolation) – bei vielen
  // Spline-Querschnitten instabil (WASM: Speicherfehler, fwkern: Absturz), darum nur auf ausdrücklichen Wunsch.
  loft: { querschnitte: LoftQuerschnitt[]; solid?: boolean; ruled?: boolean; glaetten?: boolean };
  // K6, additiv (nur WASM): ein neuer Worker setzt die Nummern des alten fort. Hebt den Handle- bzw. Tag-Zähler
  // mindestens auf den angegebenen Wert (= nächste freie Nummer), senkt nie – sonst kämen Handle-Nummern oder Tags
  // zweimal vor. Ohne Felder nur lesen. Ergebnis: die Zähler danach. fwkern: nicht_unterstuetzt (der native Host
  // setzt seine Nummern aus dem Journal fort). PortKern ruft das im Neustart selbst; Befehle nie.
  zaehler: { handle?: Handle; tag?: Tag };
  // Additiv (in 0.8.6 nur ebene Flächen): jede Fläche wandert um `abstand` (mm) entlang
  // ihrer Außennormalen – + = Material dazu –, die Nachbarflächen werden verlängert oder gekürzt. Mehrere Flächen
  // nacheinander, jede um denselben Abstand. Historie: versetzte und angepasste Flächen behalten ihre Tags (t → [t]),
  // die Kanten der versetzten Fläche ebenso; neu entstehende Flächen stehen in erzeugtAus.
  // Weg in beiden Kernen, solange alle Nachbarflächen senkrecht stehen (eben mit |n·n'| ≤ VERSATZ_SENKRECHT, Zylinder
  // mit Achse ∥ n): Prisma der Fläche, vereinen (+) bzw. abziehen (−), koplanare Flächen vereint. Schräge Nachbarn:
  // fwkern über BRepOffset_MakeOffset, WASM nicht_unterstuetzt „schräge Nachbarflächen gehen nur im Desktop-Kern“.
  // Rund (seit 0.9): ein voller Zylinder (Bohrung, Bolzen) zwischen Planflächen ⟂ Achse an seinen beiden Enden
  // bekommt in beiden Kernen den Radius r ∓ abstand (Bohrung + = kleiner, Bolzen + = dicker), über ein Rohr zwischen
  // altem und neuem Radius; Fläche und Kreiskanten behalten ihre Tags. Alles andere Runde (Kegel, Kugel, Torus,
  // Teilzylinder, Zylinder mit schrägen oder runden Nachbarn): fwkern über BRepOffset_MakeOffset, WASM
  // nicht_unterstuetzt „… geht nur im Desktop-Kern“ (F11 offene Frage 1: kein eigener OCCT-WASM-Bau).
  // Fehler: ungueltige_eingabe bei Abstand 0, keiner Fläche, unbekanntem Tag einer Kante und wenn eine Fläche
  // verschwände („Die Fläche verschwindet – höchstens −4 mm“, details.grenze; bei Zylindern Radius ≤ 0).
  flaechenVersetzen: { koerper: Handle; flaechen: Tag[]; abstand: number };
  // Additiv: Schale mit Wandstärke `dicke` (mm). Die Flächen `offen` werden entfernt (mindestens eine), die
  // Wand wächst nach innen oder außen (BRepOffsetAPI_MakeThickSolid, Join = Intersection: scharfe Ecken). Außenflächen
  // behalten ihre Tags, die Innenflächen stehen in erzeugtAus mit ihrer Außenfläche. Fehler: ungueltige_eingabe ohne
  // offene Fläche („mindestens eine Fläche öffnen“), bei dicke ≤ 0 und „Wand zu dick“ (innen: dicke ≥ halbe kleinste
  // Hüllmaß-Dicke, oder das Ergebnis ist kein gültiger Körper), geometrie_fehlgeschlagen wenn OpenCascade scheitert
  // (z. B. Innenrundungen kleiner als die Wand).
  schale: { koerper: Handle; offen: Tag[]; dicke: number; richtung: "innen" | "aussen" };
  // Additiv (Etappe 1b Voll-CAD): Körper an einer unendlichen Ebene (punkt, normale) in getrennte Volumenkörper teilen
  // (BRepAlgoAPI_Splitter). „unten“ = Halbraum gegen normale ((X − punkt)·n ≤ 0), „oben“ = Halbraum in +normale.
  // Mindestens ein Volumenkörper muss auf jeder Seite liegen (sonst ungueltige_eingabe). Deterministische Sortierung:
  // „unten“ vor „oben“, bei Gleichstand nach Schwerpunkt (X, Y, Z). Tags über alle Ergebnis-Handles sind disjunkt;
  // ungeteilte Flächen/Kanten behalten beim ersten Vorkommen ihren Original-Tag, geteilte und Schnittflächen bekommen
  // frische Tags mit Abbildung in historien[i].
  teilen: { koerper: Handle; ebene: { punkt: Vec3; normale: Vec3 } };
  // Additiv (Etappe 1b Voll-CAD): geschlossenes ebenes Profil (Fläche/Region – auch mit Innenlöchern – oder geschlossene
  // ebene Kurve) entlang eines zusammenhängenden Pfads (pfad + optionale weitere verbundene Kurven pfadKurven) austragen
  // (BRepOffsetAPI_MakePipeShell, CorrectedFrenet). ecken: „eckig“ (Standard, Gehrung/RightCorner) oder „rund“
  // (RoundCorner). Lehnt koplanare 0-Volumen-Sweeps und zu eng gekrümmte Pfade (Krümmungsfaltung κ·ΔP ≥ 1) ab.
  sweep: { profil: Handle; pfad: Handle; pfadKurven?: Handle[]; ecken?: "eckig" | "rund" };
  // Additiv (Etappe 1d Voll-CAD): Entformungsschräge / Flächen um `winkel` Grad (±0,001…85°) relativ zur Zugrichtung
  // `richtung` und Neutralebene `ebene` neigen (BRepOffsetAPI_DraftAngle).
  entformen: { koerper: Handle; flaechen: Tag[]; richtung: Vec3; ebene: { punkt: Vec3; normale: Vec3 }; winkel: number };
  // Additiv (Etappe 4a Voll-CAD): technische 2D-Ansicht (HLRBRep_Algo) mit sichtbaren und optional verdeckten Kanten.
  // `richtung` zeigt vom Modell zum Betrachter; `oben` legt +Y auf dem Blatt fest (rechts = hoch × N).
  projektion2d: { handles: Handle[]; matrizen?: Matrix4[]; richtung: Vec3; oben: Vec3; verdeckt?: boolean };
  // Additiv (Etappe 1e Voll-CAD): echtes helikales 3D-ISO-60°-Gewinde (außen oder innen), optional direkt mit
  // einem Zielkörper vereint (außen) bzw. abgezogen (innen).
  gewinde: {
    art: "aussen" | "innen";
    basis: Vec3;
    achse: Vec3;
    durchmesser: number;
    steigung: number;
    laenge: number;
    spiel?: number;
    links?: boolean;
    koerper?: Handle;
  };
  // Additiv (Etappe 6a Voll-CAD): Direkt-Heilen / Flächen entfernen (Bohrungen, Taschen, Kanten-Rundungen & -Fasen)
  flaecheEntfernen: { koerper: Handle; flaechen: Tag[] };
  // Additiv (Etappe 6b Voll-CAD): Gewählte Flächen (oder alle geschnittenen Flächen) an einer Ebene teilen,
  // ohne den Volumenkörper in zwei Körper zu zerschneiden.
  flaecheTeilen: { koerper: Handle; flaechen?: Tag[]; ebene: { punkt: Vec3; normale: Vec3 } };
  // Additiv (Etappe 6b Voll-CAD): Extrahierte Körperflächen oder offene Schalen zu einem Volumenkörper verdicken.
  verdicken: { koerper: Handle; flaechen?: Tag[]; dicke: number; richtung?: "aussen" | "innen" | "mitte" };
  // Additiv (Etappe 7b Voll-CAD): 2D-Konturen (u = Bogenlänge in mm, v = Höhe in mm) auf einen Zylinder wickeln
  // und radial um `tiefe` prägen (+) oder gravieren (−); optional direkt mit `koerper` vereinen oder abziehen.
  aufwickeln: {
    koerper?: Handle;
    zylinder: { basis: Vec3; achse: Vec3; xRichtung?: Vec3; radius: number };
    konturen: [number, number][][];
    tiefe: number;
    modus?: "neu" | "vereinen" | "abziehen";
  };
  // Additiv (Etappe 10 Voll-CAD): Blech-Kantenflansch an einer geraden Kante anbiegen (exakter Biegeradius + Schenkel)
  blechFlansch: {
    koerper: Handle;
    kante: Tag;
    laenge: number;
    winkel?: number;
    radius?: number;
    position?: "biegungAussen" | "innen" | "aussen";
    breite?: number;
    freistich?: number;
  };
  // Additiv (Etappe 10 Voll-CAD): Blechkörper analytisch mit K-Faktor in 1:1-Abwicklung (Konturen, Löcher, Biegelinien, optional 3D-Körper) abwickeln
  blechAbwickeln: {
    koerper: Handle;
    referenzFlaeche?: Tag;
    kFaktor?: number;
    alsKoerper?: boolean;
  };
}

// Grenzen für „drehen“ – beide Kerne prüfen identisch (fwkern: native/src/fwkern/geometry.cpp).
// DREHEN_TOLERANZ in mm: höchster Abstand der Achse zur Profilebene. Die Achsrichtung darf um höchstens 1e-7
// (Kosinus) aus der Ebene kippen.
export const DREHEN_MIN_WINKEL = 1e-3; // Grad
export const DREHEN_TOLERANZ = 1e-6;
// DREHEN_ACHSE in mm (= Precision::Confusion, ab da sieht MakeRevol einen Punkt als „auf der Achse“): Profilpunkte
// bis zu diesem Abstand liegen auf der Achse; ragt das Profil weiter über die Achse, ist das ein Achsschnitt. Ein
// Abstand darüber ist echt: eine Profilkante 5e-7 neben der Achse ergibt eine Haarbohrung mit diesem Radius statt
// eines Vollkörpers. Erzeuger setzen Radien nahe 0 darum selbst auf genau 0.
export const DREHEN_ACHSE = 1e-7;
// flaechenVersetzen: eine Nachbarfläche gilt als senkrecht, wenn |n·n'| höchstens so groß ist (beide Kerne)
export const VERSATZ_SENKRECHT = 1e-9;

// Abschottung des nativen Kern-Hosts (nur über den Host, nur Linux): was beim Start gesetzt wurde und was die Probe sah
export interface Abschottung {
  aus?: true;
  noNewPrivs?: boolean;
  seccomp?: boolean;
  landlock?: number;
  lesen?: boolean;
  fehler?: string[];
  ioUring?: number;
  probe?: Partial<Record<"prozess" | "netz" | "verbinden" | "datagramm" | "signal" | "prozessinfo" | "rechte" | "schreiben" | "lesen", "gesperrt" | "offen">>;
}

export interface Ergebnisse {
  // K6, additiv (nur WASM): heap = Größe des WASM-Speichers in Bytes (wächst nur, ein neuer Worker beginnt klein);
  // zaehler = die nächsten freien Nummern. Ein neuer Worker übernimmt sie (Anfrage `zaehler`), damit keine Nummer
  // zweimal vorkommt.
  status: { kern: "wasm" | "nativ"; version: string; protokoll: number; handles: number; heap?: number; zaehler?: { handle: Handle; tag: Tag }; abschottung?: Abschottung };
  primitiv: { koerper: Handle };
  kurve: { kurve: Handle };
  regionen: { regionen: Handle[] };
  hochziehen: KoerperErgebnis;
  boolean: KoerperErgebnis;
  rundung: KoerperErgebnis;
  fase: KoerperErgebnis;
  einbacken: { handle: Handle; historie: TagHistorie };
  tessellieren: Netz;
  info: Info;
  huelle: { min: Vec3; max: Vec3 };
  // innen: Ein Ziel liegt im Inneren eines Volumenkörpers des anderen (ganzes Handle) – Abstand 0, pa = pb = ein
  // Eckpunkt des inneren Ziels. Ein Teil im Hohlraum eines Körpers liegt außen.
  messen: { abstand: number; pa: Vec3; pb: Vec3; innen?: true };
  // format z. B. "brep-text" oder "brep-bin"; die Tags gehören ins Projekt, damit sie das Laden überleben
  schreiben: { daten: Uint8Array; format: string; flaechenTags: Tag[]; kantenTags: Tag[] };
  lesen: { handle: Handle };
  importieren: { koerper: Handle[]; struktur?: ImportStruktur };
  exportieren: { daten: Uint8Array };
  aufraeumen: { freigegeben: number; verbleibend: number };
  sichern: { gesichert: number };
  freigeben: { freigegeben: number; verbleibend: number }; // freigegeben = tatsächlich gelöschte Handles
  drehen: KoerperErgebnis;
  loft: { koerper: Handle; volumen: number | null; hinweise: string[] };
  zaehler: { handle: Handle; tag: Tag };
  flaechenVersetzen: KoerperErgebnis;
  schale: KoerperErgebnis;
  teilen: { koerper: Handle[]; seiten: ("unten" | "oben")[]; historien: TagHistorie[] };
  sweep: KoerperErgebnis;
  entformen: KoerperErgebnis;
  projektion2d: { sichtbar: [number, number][][]; verdeckt: [number, number][][] };
  gewinde: KoerperErgebnis;
  flaecheEntfernen: KoerperErgebnis;
  flaecheTeilen: KoerperErgebnis;
  verdicken: KoerperErgebnis;
  aufwickeln: KoerperErgebnis;
  blechFlansch: KoerperErgebnis;
  blechAbwickeln: {
    dicke: number;
    kFaktor: number;
    flaechenAnzahl: number;
    breite: number;
    hoehe: number;
    aussen: [number, number][][];
    loecher: [number, number][][];
    biegelinien: {
      a: [number, number];
      b: [number, number];
      winkel: number;
      radius: number;
      gestreckteLaenge: number;
    }[];
    koerper?: Handle;
  };
}

export type Art = keyof Anfragen;

// Abbruch und Fortschritt (z. B. eine Griff-Vorschau, die von einer neueren überholt wird):
// Wird `signal` ausgelöst, endet die Anfrage mit Fehlercode „abgebrochen“ – auch wenn der Kern die Rechnung
// nicht mehr stoppen konnte (das Ergebnis wird dann verworfen und nie ein Handle dafür gemeldet).
export interface AnfrageOptionen {
  signal?: AbortSignal;
  onFortschritt?: (anteil: number) => void; // 0…1
}

// Jeder Kern (WASM, nativ, Test-Attrappe) erfüllt diese Schnittstelle
export interface KernV2 {
  anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen?: AnfrageOptionen): Promise<Ergebnisse[A]>;
}

// Nachrichten über Worker/MessagePort. Abbrechen ist eine eigene Nachricht mit der Id der Anfrage.
export type Anfrage = { [A in Art]: { id: number; art: A; daten: Anfragen[A] } }[Art];
export type Abbruch = { id: number; abbrechen: true };
// heap (additiv, nur der WASM-Worker): Speichergröße nach dieser Anfrage in Bytes – PortKern entscheidet damit über
// den K6-Neustart ohne eigene Status-Anfrage, also ohne Lücke, in der schon die nächste Anfrage unterwegs wäre.
export type Antwort =
  | { id: number; ok: true; ergebnis: Ergebnisse[Art]; ms: number; heap?: number }
  | { id: number; ok: false; fehler: Fehler; ms: number; heap?: number }
  | { id: number; fortschritt: number }; // 0…1, optional

export class KernFehler extends Error {
  readonly code: FehlerCode;
  readonly details?: Record<string, unknown>;
  constructor(f: Fehler) {
    super(f.text);
    this.code = f.code;
    this.details = f.details;
  }
}
