// Alltagsnamen der Werkzeuge (Anordnung „Geführt“): was man tun möchte, statt wie das Werkzeug heißt –
// „Kanten weicher machen“ für die Rundung. Die Namen stehen hier gesammelt und werden beim Anmelden an den Befehl
// gehängt (`Befehl.alltag`, register.ts); fehlt einer, gilt der Name des Werkzeugs. Die Suche liest sie als Suchbegriff.
// Pflicht für jedes Werkzeug mit `kontext` (befehle-test.ts). Ohne Fachwörter: befehle/woerter.ts ist der Maßstab,
// scripts/alltagssprache-test.ts prüft es („STL-Teil“ statt „Netz“).
export const ALLTAG: Readonly<Record<string, string>> = Object.freeze({
  "kurven.rechteck": "Rechteck zeichnen",
  "kurven.kreis": "Kreis zeichnen",
  "kurven.polylinie": "Linienzug zeichnen",
  "kurven.bogen": "Bogen zeichnen",
  "kurven.trimmen": "Linien bis zum Schnittpunkt kürzen",
  "ebene.versetzt": "Hilfsebene anlegen",
  "ebene.mittig": "Hilfsebene in die Mitte legen",
  "ebene.winkel": "Schräge Hilfsebene anlegen",
  "koerper.hochziehen": "Fläche hochziehen",
  "koerper.vereinen": "Teile verbinden",
  "koerper.abziehen": "Ein Teil vom anderen abziehen",
  "koerper.schneiden": "Nur den gemeinsamen Teil behalten",
  "koerper.boolean": "Teile verbinden oder abziehen",
  "koerper.bohrung": "Loch für eine Schraube",
  "koerper.loch": "Rundes Loch bohren",
  "transform.aufBett": "Flach auf den Boden legen",
  "transform.verschieben": "Teil verschieben",
  "transform.drehen": "Teil drehen",
  "transform.spiegeln": "Spiegelbild anlegen",
  "transform.muster": "Vervielfältigen",
  "transform.skalieren": "Größer oder kleiner machen",
  "bearbeiten.rundung": "Kanten weicher machen",
  "bearbeiten.fase": "Kanten anschrägen",
  "bearbeiten.versatz": "Wand verschieben",
  "bearbeiten.schale": "Aushöhlen",
  "bearbeiten.ausschnitt": "Stelle als eigenes Teil herauslösen",
  "bearbeiten.duplizieren": "Kopie anlegen",
  "bearbeiten.loeschen": "Teil löschen",
  "bearbeiten.mass": "Maße ändern",
  "messen.abstand": "Etwas nachmessen",
  "ansicht.huellkoerper": "Große Baugruppe vereinfacht zeigen",
  "messen.mass": "Maß ansehen und ändern",
  "messen.kollisionen": "Prüfen, ob Teile sich stoßen",
  "erzeuger.text": "Text aufbringen",
  "erzeuger.bearbeiten": "Einstellungen des Teils ändern",
  "netz.boolean": "STL-Teile verbinden oder abziehen",
  "netz.reparieren": "STL-Teil reparieren",
  "netz.schneiden": "Teil zerschneiden",
  "netz.umwandeln": "STL in einen echten Körper verwandeln", // 0.96
});

// Beschreibungen für „Geführt“, wo die des Katalogs ein Fachwort trägt: Werkstatt, Werkbank und Klassisch behalten den
// Wortlaut des Katalogs (befehle/fassung.ts), „Geführt“ zeigt im Tooltip, in der Hilfe und unter „Nächster Schritt“
// diesen Text (register.ts beschreibungIn). Beim Anmelden hängt er am Befehl (`Befehl.beschreibungAlltag`); der Wächter
// für die Alltagssprache liest ihn für jedes Werkzeug, das „Geführt“ anbietet.
export const ALLTAG_BESCHREIBUNG: Readonly<Record<string, string>> = Object.freeze({
  "ebene.versetzt": "Hilfsebene parallel zu einer ebenen Fläche, einer anderen Hilfsebene oder dem Boden – Abstand ziehen oder tippen; sie folgt ihrem Bezug",
  "ebene.winkel": "Hilfsebene durch eine gerade Kante, im Winkel zu ihrer ebenen Nachbarfläche",
  "koerper.hochziehen": "Gezeichnete Fläche oder Fläche eines Teils zu einem Körper hochziehen – berührt sie ein Teil, wird es verbunden oder abgezogen",
  "bearbeiten.versatz": "Flächen senkrecht zu sich verschieben (+ = Material dazu), auch Bohrungen und Bolzen – Nachbarflächen wachsen mit",
  "messen.mass": "Maß setzen und ändern – in einer Skizze: Linie, Punkte, Kreis/Bogen oder zwei Linien bemaßen; am Körper: Abstand zweier Flächen oder Ø einer Bohrung, der Körper folgt",
  "erzeuger.bearbeiten": "Breite, Tiefe, Höhe und weitere Einstellungen eines Teils ändern, das aus Maßen gebaut ist (Gehäuse, Drehknopf …)",
  "koerper.inlay": "Gezeichnete Fläche auf einer waagrechten Fläche eines Teils als Tasche mit farbigem Einleger anlegen oder ändern",
  "netz.boolean": "STL-Teile und Körper verbinden, abziehen oder nur den gemeinsamen Teil behalten – das Ergebnis ist ein STL-Teil (Art mit V/A/S)",
  "netz.reparieren": "STL-Teil dicht machen: verschweißen, Innenflächen und Entartetes entfernen, Löcher schließen, alle Flächen nach außen richten",
  "netz.schneiden": "STL-Teil an einer Ebene quer zu X, Y oder Z in zwei geschlossene Teile schneiden",
  "netz.umwandeln": "Geschlossenes STL-Teil in einen echten Körper umwandeln: Ebenen, Zylinder (Bohrungen, Bolzen, Rundungen) Kegel (Fasen, Senkungen) und Tori (Rundungen an runden Kanten) werden erkannt, der Rest bleibt facettiert – danach gehen Flächen ziehen und drücken, Fasen und Bohrungen",
});
