// Alltagsnamen der Werkzeuge (Anordnung „Geführt“): was man tun möchte, statt wie das Werkzeug heißt –
// „Kanten weicher machen“ für die Rundung. Die Namen stehen hier gesammelt und werden beim Anmelden an den Befehl
// gehängt (`Befehl.alltag`, register.ts); fehlt einer, gilt der Name des Werkzeugs. Die Suche liest sie als Suchbegriff.
// Pflicht für jedes Werkzeug mit `kontext` (befehle-test.ts). Ohne Fachwörter: befehle/woerter.ts ist der Maßstab,
// scripts/alltagssprache-test.ts prüft es („STL-Teil“ statt „Netz“).

import { tr } from "../sprache/sprache.ts";
export const ALLTAG: Readonly<Record<string, string>> = Object.freeze({
  "kurven.rechteck": tr("Rechteck zeichnen"),
  "kurven.kreis": tr("Kreis zeichnen"),
  "kurven.polylinie": tr("Linienzug zeichnen"),
  "kurven.bogen": tr("Bogen zeichnen"),
  "kurven.trimmen": tr("Linien bis zum Schnittpunkt kürzen"),
  "ebene.versetzt": tr("Hilfsebene anlegen"),
  "ebene.mittig": tr("Hilfsebene in die Mitte legen"),
  "ebene.winkel": tr("Schräge Hilfsebene anlegen"),
  "koerper.hochziehen": tr("Fläche hochziehen"),
  "koerper.vereinen": tr("Teile verbinden"),
  "koerper.abziehen": tr("Ein Teil vom anderen abziehen"),
  "koerper.schneiden": tr("Nur den gemeinsamen Teil behalten"),
  "koerper.boolean": tr("Teile verbinden oder abziehen"),
  "koerper.bohrung": tr("Loch für eine Schraube"),
  "koerper.loch": tr("Rundes Loch bohren"),
  "transform.aufBett": tr("Flach auf den Boden legen"),
  "transform.verschieben": tr("Teil verschieben"),
  "transform.drehen": tr("Teil drehen"),
  "transform.spiegeln": tr("Spiegelbild anlegen"),
  "transform.muster": tr("Vervielfältigen"),
  "transform.skalieren": tr("Größer oder kleiner machen"),
  "bearbeiten.rundung": tr("Kanten weicher machen"),
  "bearbeiten.fase": tr("Kanten anschrägen"),
  "bearbeiten.versatz": tr("Wand verschieben"),
  "bearbeiten.schale": tr("Aushöhlen"),
  "bearbeiten.ausschnitt": tr("Stelle als eigenes Teil herauslösen"),
  "bearbeiten.duplizieren": tr("Kopie anlegen"),
  "bearbeiten.loeschen": tr("Teil löschen"),
  "bearbeiten.mass": tr("Maße ändern"),
  "messen.abstand": tr("Etwas nachmessen"),
  "ansicht.huellkoerper": tr("Große Baugruppe vereinfacht zeigen"),
  "messen.mass": tr("Maß ansehen und ändern"),
  "messen.kollisionen": tr("Prüfen, ob Teile sich stoßen"),
  "erzeuger.text": tr("Text aufbringen"),
  "erzeuger.bearbeiten": tr("Einstellungen des Teils ändern"),
  "netz.boolean": tr("STL-Teile verbinden oder abziehen"),
  "netz.reparieren": tr("STL-Teil reparieren"),
  "netz.schneiden": tr("Teil zerschneiden"),
  "netz.umwandeln": tr("STL in einen echten Körper verwandeln"), // 0.96
  "netz.druckfertig": tr("STL-Teil druckfertig machen (Wand verdicken)"),
});

// Beschreibungen für „Geführt“, wo die des Katalogs ein Fachwort trägt: Werkstatt, Werkbank und Klassisch behalten den
// Wortlaut des Katalogs (befehle/fassung.ts), „Geführt“ zeigt im Tooltip, in der Hilfe und unter „Nächster Schritt“
// diesen Text (register.ts beschreibungIn). Beim Anmelden hängt er am Befehl (`Befehl.beschreibungAlltag`); der Wächter
// für die Alltagssprache liest ihn für jedes Werkzeug, das „Geführt“ anbietet.
export const ALLTAG_BESCHREIBUNG: Readonly<Record<string, string>> = Object.freeze({
  "ebene.versetzt": tr("Hilfsebene parallel zu einer ebenen Fläche, einer anderen Hilfsebene oder dem Boden – Abstand ziehen oder tippen; sie folgt ihrem Bezug"),
  "ebene.winkel": tr("Hilfsebene durch eine gerade Kante, im Winkel zu ihrer ebenen Nachbarfläche"),
  "koerper.hochziehen": tr("Gezeichnete Fläche oder Fläche eines Teils zu einem Körper hochziehen – berührt sie ein Teil, wird es verbunden oder abgezogen"),
  "bearbeiten.versatz": tr("Flächen senkrecht zu sich verschieben (+ = Material dazu), auch Bohrungen und Bolzen – Nachbarflächen wachsen mit"),
  "messen.mass": tr("Maß setzen und ändern – in einer Skizze: Linie, Punkte, Kreis/Bogen oder zwei Linien bemaßen; am Körper: Abstand zweier Flächen oder Ø einer Bohrung, der Körper folgt"),
  "erzeuger.bearbeiten": tr("Breite, Tiefe, Höhe und weitere Einstellungen eines Teils ändern, das aus Maßen gebaut ist (Gehäuse, Drehknopf …)"),
  "koerper.inlay": tr("Gezeichnete Fläche auf einer waagrechten Fläche eines Teils als Tasche mit farbigem Einleger anlegen oder ändern"),
  "netz.boolean": tr("STL-Teile und Körper verbinden, abziehen oder nur den gemeinsamen Teil behalten – das Ergebnis ist ein STL-Teil (Art mit V/A/S)"),
  "netz.reparieren": tr("STL-Teil dicht machen: verschweißen, Innenflächen und Entartetes entfernen, Löcher schließen, alle Flächen nach außen richten"),
  "netz.schneiden": tr("STL-Teil an einer Ebene quer zu X, Y oder Z in zwei geschlossene Teile schneiden"),
  "netz.umwandeln": tr("Geschlossenes STL-Teil in einen echten Körper umwandeln: Ebenen, Zylinder (Bohrungen, Bolzen, Rundungen) Kegel (Fasen, Senkungen) und Tori (Rundungen an runden Kanten) werden erkannt, der Rest bleibt facettiert – danach gehen Flächen ziehen und drücken, Fasen und Bohrungen"),
});
