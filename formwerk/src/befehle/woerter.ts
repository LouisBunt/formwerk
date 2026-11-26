// Fachwörter des Anfängerwegs (Richtung „Die Bedienung soll kinderleicht sein“): Wörter aus CAD, Geometrie und
// 3D-Programmen, die ein Mensch ohne CAD-Erfahrung nicht kennt – je mit dem Alltagswort, das stattdessen stehen soll, und
// einer kurzen Begründung. Die Liste ist der Maßstab für den Wächter scripts/alltagssprache-test.ts und für die
// Textarbeit; sie ersetzt nichts von selbst in der Oberfläche.
//
// Sie gilt für den Anfängerweg (Startfenster, Erststart, Einführung, Einsteiger-Hilfe) und die Anordnung „Geführt“. Die
// Werkstatt, die Befehlsnamen im Katalog, Suchbegriffe, Tastenkürzel und alles, was Terminal/MCP als Namen benutzt,
// behalten ihre Wörter – erfahrene Nutzer hängen daran. Wie ein Text, den beide zeigen, in zwei Fassungen steht, sagt
// befehle/fassung.ts.
//
// Muster: ganze Wörter mit ihren Beugungsformen; Groß- und Kleinschreibung zählt („Normale“ ist das Fachwort, „normale
// Höhe“ nicht; „boolean“ klein ist ein Wert im Code). Ein Wort gilt auch hinter einem Bindestrich („Auto-Boolean“,
// „Netz-Kern“) und mit Fugen-s vor einem Bindestrich („Extrusions-Richtung“), aber nicht als Teil eines längeren Worts
// („Kernloch“, „Netzformate“, „SolidCraft“). Zu den Formen gehören Plural und Dativ Plural („Szenenbäumen“), Genitiv
// auf -es („Kernes“), gebeugte Partizipien („vernetzter“) und verbreitete Schreibweisen („Tooltipp“, „push/pull“).

export interface Fachwort {
  wort: string; // Nennform – Schlüssel in Meldungen und in der BEKANNT-Liste des Wächters
  muster: RegExp; // trifft das Wort und seine Formen als ganzes Wort
  statt: string; // das Alltagswort bzw. die Umschreibung
  grund: string; // warum ein Anfänger das Wort nicht kennt
  beispiele: readonly string[]; // Sätze, in denen das Muster treffen muss (Selbstprobe des Wächters)
  ohne?: readonly string[]; // Sätze mit Nachbarwörtern, in denen es nicht treffen darf
}

export interface Fund {
  wort: string; // Fachwort.wort
  treffer: string; // die gefundene Form, wie sie im Text steht
  position: number; // Index im Text
  statt: string;
  grund: string;
}

// Ganzes Wort: davor und danach weder Buchstabe noch Ziffer (\b kennt keine Umlaute – „überbestimmt“ fiele durch)
const ZEICHEN = "[\\p{L}\\p{N}]";
const ganz = (...formen: string[]): RegExp => new RegExp(`(?<!${ZEICHEN})(?:${formen.join("|")})(?!${ZEICHEN})`, "u");

export const FACHWOERTER: readonly Fachwort[] = Object.freeze([
  {
    wort: "Extrusion",
    muster: ganz("Extrusion(?:en|s)?", "[Ee]xtrudier\\p{L}*", "[Ee]xtrude[ds]?"),
    statt: "hochziehen",
    grund: "Fertigungswort aus dem CAD – im Alltag zieht man eine Fläche hoch",
    beispiele: ["Die Extrusion der Fläche", "Fläche extrudieren", "um 10 mm extrudiert", "auch englisch wie „extrude“", "Extrusions-Richtung umkehren"],
  },
  {
    wort: "Boolean",
    muster: ganz("Auto-Boolean", "Booleans?", "[Bb]oolesch\\p{L}*"),
    statt: "verbinden oder abziehen",
    grund: "Wort aus der Mengenlehre – gemeint ist: Teile zu einem verbinden oder eines vom anderen abziehen",
    beispiele: ["Fläche zu einem Körper ziehen, mit Auto-Boolean", "Boolean der gewählten Körper", "Die boolesche Operation ist fehlgeschlagen", "Netz-Boolean"],
    ohne: ["Feld erwartet boolean"],
  },
  {
    wort: "Region",
    muster: ganz("Region(?:en|s)?"),
    statt: "Fläche (die gezeichnete Fläche zum Hochziehen)",
    grund: "CAD-Wort für die Fläche, die geschlossene Linien umschließen – im Alltag ist das einfach die gezeichnete Fläche",
    beispiele: ["Region zum Hochziehen anklicken", "2 Regionen", "Objekt- oder Regions-Id"],
    ohne: ["Regional verschieden"],
  },
  {
    wort: "B-Rep",
    muster: ganz("B-Reps?", "BRep\\p{L}*", "Breps?"),
    statt: "exakter Körper",
    grund: "Abkürzung aus dem Rechenkern (Boundary Representation) – sagt nur CAD-Leuten etwas",
    beispiele: ["Exakte Geometrie (B-Rep) für andere CAD-Programme", "kann nur B-Rep-Körper", "ungültig laut BRepCheck", "zwei B-Reps vereinen", "als Breps speichern"],
    ohne: ["Format BREP, verlustfrei"],
  },
  {
    wort: "Volumenkörper",
    muster: ganz("Volumenkörper[sn]?", "Solids?"),
    statt: "Körper",
    grund: "CAD unterscheidet Flächen- und Volumenkörper – ein Anfänger hat einfach Körper",
    beispiele: ["Kante eines Volumenkörpers wählen", "importiert werden nur geschlossene Solids"],
    ohne: ["Skizzenlöser aus SolidCraft"],
  },
  {
    wort: "Tessellierung",
    muster: ganz("Tessell(?:ierung|ation)(?:en|s)?", "[Tt]essellier\\p{L}*", "Triangul(?:ierung|ation)(?:en|s)?", "[Tt]rianguli\\p{L}*", "Vernetzung(?:en|s)?", "[Vv]ernetz(?:e|en|end|t|te|tem|ten|ter|tes)"),
    statt: "in Dreiecke zerlegen (für STL und 3MF)",
    grund: "Rechenschritt, den niemand selbst auslöst – wenn er eine Rolle spielt, sagen, was mit der Datei passiert",
    beispiele: ["feiner tessellieren", "Die Tessellierung dauert", "Vernetzung offen – Feinheit ändern", "mit „normal“ vernetzt", "wird trianguliert", "ein vernetzter Körper", "ein vernetztes Teil", "aus vernetztem Zustand", "Vernetzungs-Feinheit", "Tessellierungs-Fehler", "Triangulations-Fehler"],
  },
  {
    wort: "Netz",
    muster: ganz("Netz(?:es|en|e)?", "Netzkörper[sn]?", "Dreiecksnetz(?:es|en|e)?", "Mesh(?:es)?"),
    statt: "STL-Teil",
    grund: "„Netz“ heißt im CAD die Dreiecks-Oberfläche einer STL-Datei – ein Anfänger kennt die Datei, nicht das Wort. Wo die Formate daneben stehen („Netzformate (3MF, STL …)“), erklärt sich das Wort selbst",
    beispiele: ["Netz nicht dicht – 3 offene Kanten", "Netze verbinden oder abziehen", "„Figur“ ist ein Netzkörper", "Netz-Boolean", "als Mesh speichern"],
    ohne: ["Netzformate (3MF, STL, OBJ …) gehen hinaus", "ohne Netzwerk-Port"],
  },
  {
    wort: "Topologie",
    muster: ganz("Topologien?", "[Tt]opologisch\\p{L}*"),
    statt: "Aufbau aus Flächen und Kanten",
    grund: "Mathe-Wort dafür, wie Flächen und Kanten zusammenhängen",
    beispiele: ["Topologie: 6 Flächen · 12 Kanten", "topologisch gleich"],
  },
  {
    wort: "Handle",
    muster: ganz("Handles?"),
    statt: "nichts – eine interne Nummer gehört nicht in den Text",
    grund: "Programmierwort für die Nummer, unter der der Rechenkern einen Körper führt",
    beispiele: ["Handle 12 ist unbekannt", "42 Handles"],
  },
  {
    wort: "Kern",
    muster: ganz("Kern(?:es|en|e|s)?", "Rechenkern(?:es|en|e|s)?", "Kernels?"),
    statt: "Formwerk (etwa „Formwerk startet …“)",
    grund: "Der Programmteil, der die Geometrie rechnet – für einen Anfänger ist das einfach Formwerk",
    beispiele: ["Kern startet …", "Kern-Zeiten einblenden", "nur mit dem nativen Kern (Desktop)", "Der Rechenkern lehnt den Körper ab", "Netz-Kern abgestürzt", "in beiden Rechenkernen", "Zustand des Rechenkernes", "Zustand des Kernes"],
    ohne: ["Kernloch nach ISO 2306", "Kernloch-Zugabe anpassen"],
  },
  {
    wort: "Manifold",
    muster: ganz("nicht-manifold", "[Mm]anifold(?:e[mnrs]?|s)?", "[Mm]annigfaltig\\p{L}*"),
    statt: "dicht (rundum geschlossen)",
    grund: "Mathe-Wort für eine Oberfläche ohne Löcher und Mehrfachkanten",
    beispiele: ["Das Teil ist nicht-manifold", "kein Manifold", "Netz nicht mannigfaltig", "nicht manifolde Kanten", "zwei Manifolds"],
  },
  {
    wort: "Normale",
    muster: ganz("Flächennormalen?", "Normalen?(?! \\p{Lu})"),
    statt: "senkrecht zur Fläche",
    grund: "Geometrie-Wort für die Richtung, die senkrecht auf einer Fläche steht",
    beispiele: ["Flächen entlang ihrer Normale versetzen", "Die Flächennormale ist 0", "Normalen ausrichten"],
    ohne: ["Sechskantmutter, normale Höhe", "Normale Höhe", "ISO 273 normal"],
  },
  {
    wort: "parametrisch",
    muster: ganz("[Pp]arametrisch\\p{L}*", "Parametrik"),
    statt: "über Maße änderbar",
    grund: "CAD-Wort dafür, dass ein Teil seine Maße kennt und sich darüber ändern lässt",
    beispiele: ["Lampenschirme – parametrisch und ohne Stützen druckbar", "„Platte“ ist nicht parametrisch", "ein parametrisches Teil"],
  },
  {
    wort: "Constraint",
    muster: ganz("Constraints?", "Zwangsbedingung(?:en|s)?"),
    statt: "Bedingung (etwa „bleibt waagrecht“)",
    grund: "CAD-Wort für eine Regel, die eine Skizze einhält",
    beispiele: ["Constraint löschen", "3 Zwangsbedingungen", "Zwangsbedingungs-Liste"],
  },
  {
    wort: "Zeichenebene",
    muster: ganz("Zeichenebenen?", "Skizzenebenen?", "Arbeitsebenen?"),
    statt: "Zeichenfläche",
    grund: "„Ebene“ ist Geometrie-Deutsch – gezeichnet wird auf einer Fläche: dem Boden oder der Seite eines Teils",
    beispiele: ["Zeichenebene um 5 mm versetzt", "senkrecht auf die Skizzenebene projiziert", "neue Arbeitsebene"],
  },
  {
    wort: "Konstruktionsebene",
    muster: ganz("Konstruktionsebenen?"),
    statt: "Hilfsebene (so heißt sie in „Geführt“)",
    grund: "CAD-Wort für eine gedachte Fläche, auf der man zeichnet oder an der man spiegelt",
    beispiele: ["Konstruktionsebene parallel zu einer ebenen Fläche", "Eine ebene Fläche oder Konstruktionsebene anklicken"],
  },
  {
    wort: "Freiheitsgrad",
    muster: ganz("Freiheitsgrad(?:es|en|e|s)?", "[Üü]berbestimmt\\p{L}*", "[Uu]nterbestimmt\\p{L}*", "[Vv]oll ?bestimmt\\p{L}*"),
    statt: "noch beweglich · alles festgelegt · Maße widersprechen sich",
    grund: "Wörter aus der Mechanik für den Zustand einer Skizze",
    beispiele: ["Skizze 1 · 4 Freiheitsgrade", "1 Freiheitsgrad", "überbestimmt", "voll bestimmt · 0 Freiheitsgrade", "eine voll bestimmte Skizze", "vollbestimmt"],
    ohne: ["schon bestimmt"],
  },
  {
    wort: "Löser",
    muster: ganz("Löser[sn]?", "Skizzenlöser[sn]?", "Solvers?"),
    statt: "nichts – sagen, was nicht geht (etwa „Die Skizze lässt sich gerade nicht berechnen“)",
    grund: "Der Programmteil, der Skizzen berechnet",
    beispiele: ["Löser fehlt", "Skizze zu groß für den Löser"],
    ohne: ["Auslöser drücken"],
  },
  {
    wort: "Push/Pull",
    muster: ganz("[Pp]ush ?[-/]? ?[Pp]ull"),
    statt: "Fläche ziehen oder drücken",
    grund: "Name aus anderen 3D-Programmen – kennt nur, wer von dort kommt",
    beispiele: ["Push/Pull: Hochziehen", "der Körper folgt (Push/Pull)", "Push Pull an der Fläche", "per push/pull", "PushPull rund"],
  },
  {
    wort: "Fillet",
    muster: ganz("[Ff]illets?", "[Cc]hamfers?"),
    statt: "das deutsche Wort (Rundung, Fase) – als Beispiel für die englische Suche ein Wort, das jeder kennt („box“)",
    grund: "Englische CAD-Wörter kennt nur, wer schon ein anderes CAD bedient hat",
    beispiele: ["auch englisch wie „fillet“", "z. B. hochziehen, fillet, rechteck", "Chamfer an der Kante"],
  },
  {
    wort: "Szenenbaum",
    muster: ganz("Szenenbaum(?:es|e|s)?", "Szenenbäumen?", "Outliners?"),
    statt: "Teileliste (in „Geführt“ heißt sie „Deine Teile“)",
    grund: "Wort aus 3D-Programmen – auf dem Bildschirm steht es nirgends, dort heißt die Liste „Szene“ oder „Deine Teile“",
    beispiele: ["Im Szenenbaum steht alles, was du baust", "Doppelklick im Outliner", "beide Szenenbäume", "in den Szenenbäumen"],
  },
  {
    wort: "Direktmodellieren",
    muster: ganz("[Dd]irektmodellier\\p{L}*"),
    statt: "Teile bauen",
    grund: "CAD-Fachwort (das Gegenstück zu „parametrisch“) – sagt einem Anfänger nichts über das Programm",
    beispiele: ["Direktmodellieren für den 3D-Druck", "CAD mit Direktmodellierung", "Teile direktmodellieren"],
  },
  {
    wort: "Sehnenfehler",
    muster: ganz("Sehnenfehler[sn]?", "Sehnenabweichung(?:en)?"),
    statt: "Abweichung von der runden Form",
    grund: "Vermessungswort für den Abstand zwischen einer Rundung und den geraden Stücken, die sie nachbilden",
    beispiele: ["Sehnenfehler 0,02 % der Größe, 8° – kleine Dateien"],
  },
  {
    wort: "Tooltip",
    muster: ganz("Tooltipp?s?"),
    statt: "kleiner Hinweis am Knopf",
    grund: "Software-Wort für den Text, der erscheint, wenn die Maus auf einem Knopf ruht",
    beispiele: ["Über jedem Knopf sagt ein Tooltip, was er tut", "Über jedem Knopf steht ein Tooltipp", "alle Tooltipps"],
  },
  {
    wort: "Erzeuger",
    muster: ganz("Erzeuger(?:s|n)?"),
    statt: "Maße (etwa „Maße des Teils ändern“) oder, wenn die Art gemeint ist, der Name des Teils (Gehäuse, Drehknopf …)",
    grund: "Name des Programmteils, der ein Teil aus Maßen aufbaut – ein Anfänger sieht ein Teil mit Maßen, keinen Erzeuger",
    beispiele: ["Erzeuger bearbeiten", "Parameter eines Erzeugers ändern", "verteilt nach der Erzeuger-Art", "alle Erzeuger"],
    ohne: ["Der Strom wird erzeugt", "erzeuger.text"],
  },
  {
    wort: "Gizmo",
    muster: ganz("Gizmos?"),
    statt: "Griff (die Pfeile und Ringe am Teil)",
    grund: "Wort aus 3D-Programmen für die Griffe zum Verschieben und Drehen",
    beispiele: ["fixiert – das Gizmo bewegt sie", "Körper oder Gizmo-Griff"],
  },
]);

// Werkstattwörter, die bleiben: echte Wörter aus der Werkstatt, die ein Bastler ohnehin lernt und beim Drucken, im Slicer
// und in Foren wieder trifft. Sie sind Befehlsnamen und stehen in „Geführt“ nie allein – die Zeile zeigt den Alltagsnamen
// groß und den Namen klein darunter („Kanten weicher machen · Rundung“), das ist die Erklärung beim ersten Auftreten.
// Der Wächter prüft, dass es diesen Alltagsnamen gibt (befehle/alltag.ts); fehlt er, gehört das Wort in die Liste oben.
export interface Werkstattwort {
  wort: string; // Name des Befehls im Katalog
  befehl: string; // Id des Befehls, dessen Alltagsname das Wort erklärt
  grund: string;
}
export const WERKSTATTWOERTER: readonly Werkstattwort[] = Object.freeze([
  { wort: "Rundung", befehl: "bearbeiten.rundung", grund: "Wort aus Schreinerei und Metallbau; der Slicer und jede Anleitung benutzen es" },
  { wort: "Fase", befehl: "bearbeiten.fase", grund: "Werkstattwort für die abgeschrägte Kante – kurz, und ohne Ersatz im Alltag" },
  { wort: "Bohrung", befehl: "koerper.bohrung", grund: "Jeder kennt „bohren“; „Loch für eine Schraube“ steht daneben" },
  { wort: "Schale", befehl: "bearbeiten.schale", grund: "Bild aus dem Alltag (Eierschale); „Aushöhlen“ steht daneben" },
  { wort: "Polylinie", befehl: "kurven.polylinie", grund: "Befehlsname aus dem Zeichnen; „Linienzug zeichnen“ steht daneben" },
]);

// Global-Fassungen der Muster für die Suche über einen ganzen Text (die Muster selbst bleiben ohne „g“ – so ist
// `muster.test(text)` für jeden frei von Zustand)
const GLOBAL: ReadonlyMap<Fachwort, RegExp> = new Map(FACHWOERTER.map((f) => [f, new RegExp(f.muster.source, "gu")]));

// Alle Fachwörter eines Texts, in der Reihenfolge ihres Auftretens. Rein: gleicher Text, gleiche Funde.
export function fachwoerterIn(text: string): Fund[] {
  const funde: Fund[] = [];
  for (const f of FACHWOERTER) for (const m of text.matchAll(GLOBAL.get(f)!)) funde.push({ wort: f.wort, treffer: m[0], position: m.index, statt: f.statt, grund: f.grund });
  return funde.sort((a, b) => a.position - b.position || a.wort.localeCompare(b.wort, "de"));
}
