# Formwerk

CAD für den 3D-Druck: Direktmodellieren mit freien Bausteinen – Electron + Preact + three.js, als
Rechenkern OpenCascade (nativ als fwkern, sonst WASM). Formwerk kennt keinen Drucker: Maße gelten wie
eingegeben, Passungen und Zugaben sind Felder mit Startwerten, und das Teil geht als 3MF, STL & Co. an den Slicer.
Weitere Handbücher: [Plugins](../docs/plugins.md) und [Fernsteuerung: Terminal und MCP](../docs/fernsteuerung.md).

## Bedienung

| Taste | Wirkung |
|---|---|
| Leertaste · Strg+K | Befehlssuche (deutsch/englisch: „hochziehen“, „fillet“, „countersink“ …); in „Geführt“ nur Strg+K und das Suchfeld oben |
| F1 · „?“ im Kopf | Hilfe – bei laufendem Werkzeug (oder über einem Werkzeug-Knopf) gleich dessen Eintrag (siehe „Neu in 1.0 – Hilfe“) |
| 1 / 2 / 3 / 4 | Auswahl: Körper / Fläche / Kante / Kurve |
| E · B · C · G | Hochziehen · Rundung · Fase · Verschieben (dann x/y/z sperrt die Achse) |
| M · Umschalt+M | Messen · Maß am Körper anklicken und ändern |
| R · S | Drehen · Skalieren (Wert tippen, x/y/z Achse, b Drehpunkt – siehe „Neu in 0.8.5“) |
| L | Bohrung (Schrauben, Muttern, Einschmelzmuttern – siehe unten) |
| P · D · F | Ausschnitt · Auswahl auf den Boden legen · Ansicht auf die Auswahl (siehe „Neu in 0.8.6“) |
| H · Alt+H · Strg+5 | Auswahl ausblenden · alles einblenden · Ortho/Perspektive (seit 0.8.6) |
| O · M (im Quader/Rechteck) | Wand ziehen · über die Mitte aufziehen (seit 0.8.6) |
| K · ⇧G · T · J | Drehknopf · Gridfinity-Behälter · Text · Scharnier (siehe „Neu in 0.8.0“) |
| ⇧E | Erzeuger bearbeiten (Gehäuse, Eurorack, Gridfinity, Drehknopf, Text, Magnet, Bajonett, Scharnier, Vase, Stempel …) |
| Strg+I · Strg+E | Importieren · Exportieren (alle Formate, siehe „Neu in 0.6.0“) |
| Strg+N · Strg+O · Strg+S | Startfenster (Neu) · Öffnen · Speichern |
| Strg+, | Einstellungen |
| Zahl tippen | geht in das Feld des laufenden Befehls; Tab = nächstes Feld, Enter = OK, Esc = Abbrechen |
| Strg+Z / Strg+Y | Rückgängig / Wiederholen |
| Maus | mittlere Taste dreht, ⇧+Mitte schiebt, Rad zoomt zum Cursor, links wählt (⇧ dazu, Strg weg, Rechteck) |
| Gizmo am gewählten Körper | Pfeil (X rot, Y grün, Z blau) oder Ebenen-Quadrat ziehen = verschieben; ⇧ = fein (0,1 mm), Strg = ohne Raster. **Zahl tippen beim Ziehen = exakter Abstand** („12,5“), Enter oder Loslassen übernimmt, ⌫ korrigiert, Esc bricht ab; bei Ebenen erste Zahl = erste Achse, Tab = zweite, x/y/z sperrt auf eine Achse. Ein Zug = ein Rückgängig-Schritt. Drehring = drehen, Würfel = skalieren (Klick ohne Zug: Wert tippen) |
| Strg beim Zeigen/Ziehen | Fang aus (Ecke, Mitte, Schnitt, Kante, Hilfslinie …) – siehe „Neu in 0.8.5“ |
| A · X (Skizze) | Bogen (a schaltet 3-Punkt / Mittelpunkt / tangential) · Trimmen (Schere, nur im Skizzenmodus) – siehe „Neu in 0.9 (Teil 1)“ |
| Umschalt+M · B/C/O (Skizze) | Maß – in einer Skizze das Skizzenmaß, sonst das Körpermaß · im Skizzenmodus: Ecke runden / fasen, Kurvenversatz – siehe „Neu in 0.9 (Teil 2)“ |

### Neu in 1.7 – Skulptierungs- & Freiverformungs-Werkstatt

- **60-FPS Live-Verformung & neue Rüstungs-Pinsel:** Pinselstriche verformen das 3D-Netz direkt live während des Ziehens (inkl. **Ziehen** und **Schlangenhaken** frei über die Silhouette hinaus ins Leere). Neu dazu: **Kanten-Schliff** (`kante`, scharfe Rüstungsgrate mit flachen Flanken; mit `Strg` V-Fugen) und **Schützen** (`maskieren`, friert fertige Details ein) sowie Radius-Anpassung per `Alt + Mausrad` und `[` / `]`.
- **Gummi-Gitter (3D-Verformungsgitter, `freiform.gitter`):** Umhüllt beliebige hochdetaillierte Netze (STL/OBJ/FBX/CAD) mit einem elastischen `2×2×2` bis `5×5×5` Kontrollgitter – ganze Teile weiten, verjüngen, einziehen oder frei ziehen, während feine Runen und Kanten 100 % scharf bleiben. Direktes 3D-Greifen, Ziehen und Rechteck-Wählen für Gummi-Gitter und Kontrollkäfig.
- **Formkern, Körper-Schutzschild & „An Form anschmiegen“ (`freiform.anschmiegen`):** Hält Teile beim Verformen live auf einstellbarem **Polster-Abstand** (z. B. `4 mm`) von der Gliederpuppe oder einem Formkern frei und passt Rüstungsschalen per 1-Klick-Anschmiegen elastisch an die Körperform an – Wandstärke und äußeres Relief bleiben erhalten.
- **Saubere Nähte & 1-Klick-Einstieg:** Lokale Boolesch-Nahtglättung (`nahtGlaettenMm` / Knopf **Nähte glätten**) beseitigt Splitterdreiecke an Schnittnähten wasserdicht. Doppelklick auf jedes STL-/Freiform-Teil startet direkt das Modellieren; für CAD-Körper reicht ein Klick auf **Frei verformen**.

### Neu in 1.6 – Freiform & organisches 3D-Modellieren

- **Käfig formen (SubD):** Reine Quad-Grundformen (`freiform.grundform`: Quad-Kugel, Quader, Zylinder, Torus, Rüstungs-Schale, Schädel-Rohling) mit exakter Catmull-Clark-Glättung (Stufe 0–4) und stufenloser **Kantenschärfe (0–100 %)** (`freiform.schaerfe`) für weiche Übergänge und scharfe Grate. Enthält Herausziehen (`freiform.extrudieren`), Innenrand (`freiform.innenversatz`), Schleifenschnitt (`freiform.schleife`), Kante abschrägen (`freiform.fase`), Brücke/Durchbruch (`freiform.bruecke`), Weichen Zug sowie Biegen, Verjüngen und Verdrehen (`freiform.verformen`).
- **Pinsel (3D-Sculpting) & Neuvernetzen:** Sechs BVH-beschleunigte Modellierpinsel (`freiform.pinsel`: Ziehen, Schlangenhaken, Auftragen, Falte, Abflachen, Aufblasen) plus Glätten (`Umschalt`, Umkehren per `Strg`), Live-X/Y/Z-Symmetrie, 3D-Pinselring, speicherschonende Delta-Rückgängig-Schritte, wasserdichtes isotropes **Neu vernetzen** (`freiform.neuVernetzen`) und formtreues **QEM-Vereinfachen** (`freiform.vereinfachen`).
- **Brücke zu CAD & Fernsteuerung:** Bestehende CAD-Körper direkt in bearbeitbare Freiform-Netze umwandeln (`freiform.ausKoerper`), Schalen verdicken (`freiform.verdicken`) und wasserdichte Boolesche Operationen (`freiform.boolesch`: Vereinen, Abziehen, Schnitt inkl. Spielraum-Freischnitt `spielraumMm`) zwischen Freiform und CAD ausführen. Alle 17 `freiform.*`-Befehle sind über `befehl.ausfuehren`, `stapel.ausfuehren` und das MCP-Hilfethema `freiform` skriptbar.
- **Mitgeliefertes Plugin:** **Kabelclip** (`kabelclip`, `erzeuger.kabelclip.kabelclip`) – offener Einrast-Kabelclip zum Kleben oder Schrauben, liegend auf Z = 0 ohne Überhänge.

### Neu in 1.5 – Voll-CAD-Abschluss: Blech, Direktbearbeitung, Freiform, Werkstatt-Zeichnungen & Kinematik

- **Blech-Werkzeuge (Sheet Metal):** **Basisblech** (`blech.basis`) mit Metall-Werkstoff, **Kanten-Flansch**
  (`blech.flansch`) mit exaktem Biegeradius, Winkel (`−180°…+180°`), Position (`biegungAussen`/`innen`/`aussen`),
  Teilbreite und Freistich sowie analytische **1:1-Abwicklung** (`blech.abwickeln`) mit K-Faktor als 3D-Flachkörper
  und maßhaltiges Multi-Layer-DXF (`AUSSENKONTUR`, `INNENKONTUR` mit `CIRCLE`, `BIEGELINIE_OBEN`/`UNTEN`) & Millimeter-SVG –
  inklusive Übernahme von Bohrungen auf abgekanteten Schenkeln.
- **Direktbearbeitung & Flächen-Profi:** Bohrungen, Taschen, Rundungen und Fasen direkt entfernen und heilen
  (`bearbeiten.flaecheEntfernen`), bestehende Rundungen/Fasen direkt ändern (`bearbeiten.rundungAendern`), Flächen
  entlang einer Ebene teilen (`bearbeiten.flaecheTeilen`) und Flächen oder offene Schalen verdicken (`bearbeiten.verdicken`).
- **Freiform-Kurven & Zylinder-Gravur:** Exakte 2D-**Ellipse** (`kurven.ellipse`), offene und geschlossene **Splines**
  (`kurven.spline`), **3D-Helix** (`kurven.helix`) als Sweep-Pfad sowie **Auf Zylinder wickeln** (`koerper.aufwickeln`)
  zum Prägen und Gravieren von Texten und 2D-Konturen (inkl. Innenlöchern) auf Zylinderflächen.
- **Baugruppen-Profi & Normteile 2.0:** Loch-auf-Loch- und Flächenausrichtung direkt in `baugruppe.gelenk`, zyklussichere
  **Bewegungskopplung** (`baugruppe.koppeln`) für Zahnrad- und Spindel-Übersetzungen sowie 5 neue Maschinenbau-Normteile
  in `normteil.einfuegen` (Einschmelzmuttern M2–M6, Schrittmotoren NEMA14/17/23, Linearführungen MGN9H–15H,
  GT2-Riemenscheiben 16T–60T und T-Nut-Hammermuttern 2020–4040).
- **2D-Zeichnungen v4 & Masseneigenschaften:** Automatische DIN-ISO-128-Mittellinien, gruppierte Bohrungs-Ø,
  Detail-Ausschnitt `Detail Z`, DIN-Stücklisten-Tabelle + Positions-Ballons, benutzerdefinierte Abstands-, Winkel- und
  Radien-/Ø-Maße mit ISO-Passungen/Toleranzen (z. B. `H7`, `±0,1`) sowie Allgemeintoleranz und Oberflächengüte im
  Schriftfeld (SVG, DXF & Vektor-PDF). **Masseneigenschaften** (`messen.eigenschaften`) berechnet Volumen, Oberfläche,
  Masse, 3D-Schwerpunkt und Massenträgheitsmomente (`Ixx`, `Iyy`, `Izz`) inklusive Satz von Steiner über ganze Baugruppen.
- **Voll-CAD in der Oberfläche:** Alle neuen Werkzeuge stehen in `Werkstatt`, `Werkbank` und `Klassisch` direkt in den
  Reiter-Abschnitten (`Blech`, `Direktbearbeitung`, `Baugruppe`, `Normteile`, `Messen`); die Einsteiger-Anordnung
  `Geführt` bleibt unverändert schlank.

### Neu in 1.4 – Voll-CAD, Baugruppen und Cosplay

- **Neue 3D-Werkzeuge:** **Drehkörper** (`koerper.drehen`), **Übergang/Loft** (`koerper.loft`), **Austragen/Sweep**
  (`koerper.sweep`), **Körper teilen** (`koerper.teilen`), **Entformungsschräge** (`bearbeiten.schraege`), echte
  **3D-ISO-Gewinde** (`koerper.gewinde`, M3–M30 außen/innen mit Druckspiel und Linksgewinde) sowie **Rippe/Steg**
  (`koerper.rippe`, auch als schräge 45°-Stützrippe). **Rundung** (`bearbeiten.rundung`) beherrscht jetzt variable
  Radien (`Endradius`), **Fase** (`bearbeiten.fase`) asymmetrische 2-Abstands- und Winkelfasen (`2. Breite` / `Winkel`).
- **Skizzierer-Ausbau:** Langloch (`kurven.langloch`), Vieleck (`kurven.vieleck`), lineare und kreisförmige
  Skizzenmuster (`skizze.muster`), Skizze spiegeln (`skizze.spiegeln`), gestrichelte Hilfslinien (`skizze.konstruktion`)
  und 3D-Kanten in die aktive Skizze projizieren (`skizze.projizieren`).
- **Globale Parameter (`fx`):** Bearbeiten → „Parameter …“ öffnet das Parameter-Fenster für projektweite Variablen und
  Formeln (mit Einheiten und Dezimalkomma). Gebundene Erzeuger, Skizzenmaße und 3D-Körpermaße rechnen bei jeder Änderung
  in genau einem Rückgängig-Schritt nach.
- **Baugruppen, Normteile, Gelenke & Explosionsansicht:**
  - **Komponenten & Instanzen:** Teile als wiederverwendbare Komponente anlegen (`baugruppe.komponente`) und verknüpfte
    Instanzen setzen (`baugruppe.instanz`) – mit geteilten GPU-Puffern, Fangpunkten und kompakter 3MF-Instanziierung;
    jederzeit mit „Eigenständig machen“ (`baugruppe.aufloesen`) lösbar.
  - **DIN/ISO-Normteile:** Bearbeiten → „Normteil einfügen …“ (`normteil.einfuegen`) fügt maßhaltige ISO-4762/10642-Schrauben,
    ISO-4032-Muttern, ISO-7089-Scheiben, DIN-625-Kugellager und 2020–4040-Nutprofile direkt als Komponente ein.
  - **Gelenke & Explosionsansicht:** Teile mit starren, Dreh-, Schiebe- oder Zylindergelenken verbinden
    (`baugruppe.gelenk`) und in der rechten Spalte live bewegen; Baugruppen über Bearbeiten → „Explosionsansicht …“
    (`baugruppe.explosion` – Radial, Stapel Z, X/Y/Z) verlustfrei auseinanderziehen und wieder zusammenbauen.
- **Technische 2D-Zeichnungen, Werkstoffe & Stückliste:** Datei → „2D-Zeichnung“ (`datei.zeichnung`) erzeugt A4-/A3-Blätter
  mit 4 Ansichten, optionaler Schnittansicht `A–A` (45°-Schraffur), verdeckten Kanten, gestrichelten Explosionslinien,
  Außenmaßen und Schriftfeld als Vektor-**PDF**, **SVG** oder **DXF**. Werkstoffe in der Eigenschaften-Spalte zeigen
  Masse und 3D-Schwerpunkt live an; **Stückliste** (`messen.stueckliste`) exportiert CSV und Markdown.
- **Cosplay & Druckfertig für Netze:** mitgeliefertes Cosplay-Plugin (Gliederpuppe und Rüstungsschalen aus
  Körpermaßen inkl. FBX-Skelett-Import) sowie druckfertiges Verdicken offener Schalen und gegensinniger Doppelflächen.
- **Fernsteuerung & MCP:** 27 MCP-Werkzeuge (neu: `formwerk_parameter`, `formwerk_baugruppe`, Hilfe-Thema `vollcad`,
  direkter 2D-PDF- und Stücklisten-Export).

### Neu in 1.3 – Englisch und Transparenz

- **Englisch:** die ganze Oberfläche gibt es auf Englisch und Deutsch. Formwerk startet in der Systemsprache; unter
  Einstellungen → „Sprache“ lässt sie sich umstellen, die Änderung gilt nach einem Neustart von Formwerk. Hilfe,
  Rundgang, Übung, Befehlsnamen und Fragen, Parameter der Erzeuger und Plugins sowie Meldungen sind übersetzt; die
  Syntax der Fernsteuerung (`formwerk-cli`, MCP) bleibt deutsch, damit Skripte und Agenten weiter funktionieren.
- **Handbücher auf Englisch:** [MANUAL.md](MANUAL.md), [docs/remote-control.md](../docs/remote-control.md) und
  [docs/plugin-guide.md](../docs/plugin-guide.md); die deutschen Fassungen bleiben daneben.
- **Vibe-coded, offen gesagt:** Die README sagt jetzt vorne, dass den Code von Formwerk KI-Agenten geschrieben haben.
- **Plugins ohne Sandbox des Betriebssystems:** Läuft Formwerk ohne die Sandbox des Systems (das AppImage auf Systemen
  ohne Nutzer-Namensräume, etwa Ubuntu 24.04), sagt der Plugin-Dialog das deutlich, und ein selbst geholtes Plugin
  braucht beim Installieren eine zweite Bestätigung („Trotzdem installieren“). Mitgelieferte Plugins laufen wie bisher.
- **Sichereres Speichern und OpenSCAD:** „Neu speichern“ prüft Zielpfade wie „Speichern“; OpenSCAD startet nur noch
  über einen absoluten Pfad. Electron 44.11.6.
- **Entfernt:** die Spendenlinks im Hilfe-Menü und im Über-Fenster.

### Neu in 1.2 – Plugins

- **Plugins:** Erzeuger kommen als Plugins. Unter Einstellungen → Plugins stehen die mitgelieferten und die eigenen
  (Ordner `~/Formwerk/Plugins`, Pakete `.fwplugin`): an- und ausschalten, installieren, entfernen, „Neues Plugin“,
  „Kopie zum Ändern“, „Teilen“. Speichern der `plugin.js` lädt den Code im laufenden Programm neu; Fehler stehen in der
  Konsole des Plugins. Beim ersten Start sind alle mitgelieferten an; bringt ein Update neue, wählst du, welche an sind.
  Jedes Plugin läuft abgeschottet in einer eigenen Zelle (kein Netz, keine Dateien).
- **Mitgeliefert:** Vase, Gridfinity und Drehknopf (wie bisher, jetzt als Plugins – alte Projekte rechnen unverändert),
  dazu neu:
  - **Cosplay:** Gliederpuppe nach deinen Körpermaßen mit verstellbarer Haltung und einzeln ausblendbaren
    Körperabschnitten; Rüstungsschalen mit Hautabstand, Wand und verbindbaren Druckstücken.
  - **Deko:** Schneeflocke, Stern, Christbaumschmuck mit Kappe (Vasenmodus), Lampenschirm und Windlicht mit Waben-,
    Rauten-, Schlitz- oder Voronoi-Durchbrüchen, Übertopf mit Untersetzer – alles ohne Stützen druckbar.
  - **Stapelboxen:** Stapelbox und Regalkiste (Stapelrand, Auflage- oder Schiebedeckel, Grifflöcher, Sichtöffnung,
    Etikettfeld, Fächer; frei oder im Gridfinity-Innenraster) und der Fach-Teiler (Innenmaß eines Fachs → gleiche Boxen).
  - **Lochwand:** Platten im Schlitzraster (passt zu IKEA SKÅDIS, keine Verbindung zu IKEA), als 38-mm-Vierkant- oder
    1-Zoll-Lochwand und als Französische Leiste; Haken, Becher und Ablagen mit passender Aufnahme oder flacher Rückwand.
- **Für Plugin-Autoren:** Typen in `plugins/formwerk.d.ts` – neu `normalisieren(p)` (Werte angleichen, z. B. Vorlagen)
  und Zahlen mit `auswahl` (feste Werte als Wahl). Neue Parameter dürfen dazukommen: gespeicherte Teile bekommen den
  Startwert.

### Neu in 1.2 – Robust gegen Abstürze und Datenverlust

- **Speichern übersteht Absturz und Stromausfall:** Projekte, Autosave und Sicherungen werden erst vollständig auf die
  Platte geschrieben und dann in einem Zug ausgetauscht – eine halb geschriebene Datei gibt es nicht mehr. Schlägt eine
  Sicherungskopie fehl, steht das sichtbar da. Eine wartende Wiederherstellung überschreibt der Autosave nicht.
- **Die Berechnung fällt aus – du arbeitest weiter:** Stürzt die Berechnung ab oder hängt sie, sagt ein Band, was los
  ist, und bietet je nach Lage Auswege an: „Neu starten“, „Letzte Sicherung öffnen“ oder „Mit eingebautem Rechner
  weiterarbeiten“ (rechnet sie nur lange, gibt es „Neu starten“). Nach einem Neustart sind deine Teile wieder da.
  Formwerk beendet dabei nie etwas von selbst. In der Befehlssuche: „Berechnung neu starten“. Startet die Berechnung
  dreimal in Folge nicht, startet Formwerk sie nicht mehr von selbst; „Neu starten“ versucht es wieder.
- **Beschädigte Sitzungsdaten:** Ein kaputter Eintrag kommt beiseite, der Rest wird wiederhergestellt.
- **Absturz der Oberfläche:** Die Oberfläche lädt neu und nennt den Grund. Stürzt sie innerhalb einer Minute mehr als
  dreimal ab, lädt Formwerk nicht noch einmal, sondern zeigt eine Fehlerseite mit Auswegen. Scheitert das Zeichnen,
  erscheint eine Ersatzansicht mit „Notsicherung speichern“.
- **Eingebaute Berechnung:** öffnet auch Projekte, die mit der schnellen Berechnung gespeichert wurden, und erholt sich
  selbst von einem Ausfall.
- **Verbinden, Abziehen, Schneiden – geprüftes Ergebnis:** Formwerk prüft jedes Ergebnis gegen die Ausgangskörper.
  Hat ein Werkzeug nichts bewirkt, obwohl es den Körper schneidet, ging ein Körper verloren oder fehlt ein Stück, kommt
  eine Fehlermeldung mit dem betroffenen Werkzeug statt eines falschen Teils. Die Prüfung findet nicht jeden denkbaren
  Fehler: ein verlorener Teilschnitt eines sonst wirksamen Werkzeugs bleibt außerhalb der bekannten Gefahrenlagen
  unbemerkt. Werkzeuge, die Formwerk selbst baut (Bohrungen, Taschen, Muster), bekommen fast achsparallele Richtungen
  vorher angeglichen – dort lag die häufigste Ursache.
- **Rundung und Fase lassen den Körper heil:** Passte eine Rundung oder Fase nicht, konnte der Ausgangskörper bisher
  unbemerkt Schaden nehmen (falsches Volumen, eine verdrehte Fläche). Beide rechnen jetzt auf einer Kopie – wird die
  Rundung abgelehnt, bleibt der Körper, wie er war.
- **Abgeschotteter Rechenkern (Linux):** Der Kern, der fremde STEP-, BREP- und IGES-Dateien liest, startet keine
  Programme, erreicht weder Netz noch andere Dienste, schreibt nur in seine eigenen Ordner und liest sonst nur System-
  und Programmdateien. Eine präparierte Datei, die ihn zum Absturz bringt, kommt so nicht an deine Dokumente und nicht
  an den Rest des Rechners.
- **Beschädigte Projektdatei:** Lässt sich ein Körper nicht lesen, nennt die Meldung ihn („Shape … lässt sich nicht
  lesen“), und die vorherige Szene bleibt stehen.
- **Plugins brauchen weniger Speicher:** Die mitgelieferten Plugins teilen sich einen Prozess (rund 140 MB statt rund
  600 MB). Eigene Plugins bleiben jedes für sich abgeschottet.
- **Updates:** Formwerk sucht nur in einem Ordner, den du selbst gewählt hast (Einstellungen → Allgemein → Updates). Eine
  Vorgabe gibt es nicht mehr.

### Neu in 1.2 – Leichter anfangen

- **Werkstatt bleibt, wie sie war:** Die Alltagssprache gilt nur auf dem Anfängerweg und in „Geführt“; Werkstatt,
  Werkbank und Klassisch behalten ihre Fachwörter (etwa „Netzkörper“, „Kern startet …“).
- **Hochziehen nur, wenn es geht:** In allen Anordnungen bietet Formwerk „Hochziehen“ erst an, wenn eine geschlossene
  Zeichnung da ist – vorher führte der Befehl in eine Sackgasse.
- **Erster Start:** Beim ersten Start fragt Formwerk „Ich bin neu“ oder „Ich kenne CAD“: neu = Anordnung Geführt, Maus
  Einfach und die Übung „Dein erstes Teil“; CAD = Werkstatt wie gewohnt. Die mitgelieferten Plugins sind in beiden
  Fällen an. Die Frage ersetzt dort die Einführung (weiter über Hilfe → Einführung); wer Formwerk schon benutzt, sieht
  sie nicht.
- **Übung „Dein erstes Teil“:** zeigt Schritt für Schritt Quader, Loch und Speichern für den Slicer und wartet auf
  deine Klicks; startbar nach „Ich bin neu“ und in der Hilfe. Ein Klick, bevor die Berechnung bereit ist, geht nicht
  verloren: Formwerk zeigt, dass es wartet, und startet den Befehl dann von selbst.
- **Hilfe mit Schritten:** Bei 16 Werkzeugen zeigt die Hilfe Schritt für Schritt, wie es in „Geführt“ geht, mit einem
  geprüften Beispiel.
- **Loch:** Fläche anklicken, Durchmesser tippen, „Loch bohren“ – es geht durch bis zur Gegenseite. In „Geführt“ steht
  es unter „Was möchtest du tun?“, in den anderen Anordnungen findet es die Suche. Seitliche Löcher
  bekommen oben eine Spitze, damit sie ohne Stütze drucken. Für Schrauben mit Norm und Zugabe bleibt die Bohrung (L).
  Ein Loch, das größer ist als das Teil, lehnt Formwerk schon beim Tippen des Durchmessers ab und nennt den Grund.
- **Für den Slicer speichern:** In der Anordnung „Geführt“ legt der große Knopf eine 3MF-Datei mit allem Sichtbaren an;
  die übrigen Einstellungen stehen unter „Mehr“. Werkstatt und Strg+E exportieren wie bisher.
- **Nächster Schritt:** „Geführt“ schlägt vor, was als Nächstes sinnvoll ist – erstes Teil, Teil anklicken, Loch,
  Speichern –, mit „Nicht jetzt“ zum Wegklicken.
- **Maus „Einfach“:** Ziehen im Leeren dreht die Ansicht, die mittlere Taste schiebt; ein Auswahl-Rechteck gibt es mit
  Umschalt oder Strg. Auf dem Touchpad drehen zwei Finger, die Zange zoomt. In „Geführt“ ersetzt ein Würfel mit
  beschrifteten Seiten die Achsen-Kugeln. Die übrigen Maus-Presets bleiben, wie sie sind.
- **Alltagssprache:** Auf dem Anfängerweg – Startfenster, Einführung, Übung, Hilfe für Einsteiger, Anordnung
  „Geführt“ – steht in den Texten kein CAD-Fachwort mehr; einzige Ausnahme ist der Leitsatz unter der Wortmarke im
  Startfenster. Die Namen der Werkzeuge, die klein unter dem Alltagsnamen stehen (etwa „Rundung“), bleiben.
  Importierte Netze heißen in „Geführt“ „STL-Teil“ (auch in den Werkzeugen und Knöpfen dafür). Ein Teil, das seine Maße
  kennt, heißt in der Teileliste von „Geführt“ nicht mehr „Erzeuger“, sondern zeigt „Maße“; die Hilfe erklärt, wie man
  sie ändert und wozu die Buchstaben neben den Einstellungen in den Karten dienen. Hinweise auf die Befehlssuche nennen
  die Taste, die in der Anordnung gilt: in „Geführt“ Strg+K, sonst Leertaste und Strg+K. Der Wächter `node
  scripts/alltagssprache-test.ts` liest alle Texte dieses Wegs gegen die Wortliste `src/befehle/woerter.ts`.
- **Start aus dem Quellbaum:** Passt der native Kern nicht zu den Quellen, zeigt Formwerk das als Meldung und unter
  Hilfe → Über Formwerk an (im gepackten Programm gibt es das nicht).
- **Abnahme als Test:** `e2e/anfaenger.spec.ts` geht vom frischen Start („Ich bin neu“) bis zur gespeicherten Box mit
  Loch in zehn Klicks und prüft das Ergebnis dreifach: Körper in der Szene, geschriebene 3MF-Datei und die Texte auf
  dem Bildschirm nach jedem Klick; `e2e/anleitungen.spec.ts` spielt alle 16 Anleitungen („So geht's in Geführt“) in der
  Oberfläche Schritt für Schritt nach. Aufruf siehe „Starten“.
- **Abziehen fragt:** Fehlt ein Teil, fragt Formwerk danach; bliebe nichts übrig, bietet es „Tauschen“ an (Taste T).
  Das Kontextmenü zeigt die passenden Werkzeuge – in „Geführt“ oben, in den anderen Anordnungen unter den gewohnten
  Einträgen –, bei zwei Teilen beide Richtungen des Abziehens.
- **Befehle in Schritten:** Ein Befehl kann „Schritt 1 von 2“ anzeigen und seinem OK-Knopf einen eigenen Namen geben;
  selten gebrauchte Einstellungen stehen in „Geführt“ hinter „Mehr“.

### Neu in 1.2 – Nachlese

- **Maße in einem Zug:** Mehrere Maße in einem Feld füllen dieses und die folgenden – „40 20“ oder „40x20“ und Enter
  ergibt Breite 40 und Tiefe 20, wie im Terminal. Was für sich eine Rechnung ist („40 + 20“, „40×20“ = 800), bleibt eine.
- **Gelochte Mäntel:** Ein Zylinder mit sehr vielen Löchern (etwa ein Windlicht mit 300 Durchbrüchen) erscheint rund
  zehnmal schneller – in 2 bis 3 Sekunden statt in 20 bis 30.
- **Kern-Bau:** Hilfe → Über Formwerk nennt den Bau des nativen Kerns („Bau …“) – hilfreich für Fehlerberichte.
- **STL-Zerleger:** ein Netz aus Schalen, die sich durchdringen (zusammengesteckte STL-Modelle), wird vor dem Planen
  selbst zu einem Körper vereint – statt des Fehlers „erst vereinen“ aus 1.1. Die Info-Zeile und die Schlussmeldung
  nennen es als Hinweis mit dem doppelt gezählten Volumen; Dübel und Stab gehen danach auch durch die frühere
  Überlappung. Schalen, die sich nur berühren oder getrennt liegen, und Hohlräume bleiben unverändert.
- **STL → Körper:** große ebene Flächen weit vom Ursprung (Platte 400 × 300 bei 100 m) zerfallen nicht mehr in
  mehrere Ebenen.
- **Farbwelten:** die dunklen Welten mit orangem bzw. rotem Akzent heißen jetzt „Schwarz & Orange“ und „Schwarz & Rot“;
  eine schon gewählte Welt bleibt gewählt.

### Neu in 1.1 – Große Baugruppen
- **STEP-Baugruppen mit Struktur:** Formwerk liest Produkte, Baugruppen-Verweise samt Lage und die Einheit selbst aus dem
  STEP-Klartext (`src/import/step-struktur.ts`) und ordnet die Körper des Kerns zu (`src/import/baugruppe.ts`, geprüft an
  den Ecken jedes Teils). Körper heißen wie ihr Produkt („R0805 3“), jede Unterbaugruppe wird eine zugeklappte Gruppe,
  und **gleiche Teile teilen ihre Geometrie** (ein Kern-Shape je Definition, je Instanz nur die Platzierung) – weniger
  Speicher, kleinere Projekte, Kern-Info nur je Definition. Flache Dateien und Einzelteile heißen wie bisher nach der Datei.
  Ecken dürfen so weit neben den Kanten des Kerns liegen, wie die Datei unsicher ist (mindestens 0,01 mm, höchstens
  0,05 mm – Fusion-Exporte liegen bis 0,01 mm daneben); liefert der Kern eine andere Reihenfolge, bekommt jede Instanz
  das passendste Teil (am wenigsten Ecken zu viel – ein Würfel bündig in seiner Tasche ist nicht die Platte).
- **Baugruppen als Bezug:** importierte Körper tragen ihre Herkunft (Datei, Baugruppen-Pfad). Teile einer STEP-Baugruppe
  kommen **ohne „Im Export“**: nicht im Slicer-Netz der Projektdatei (große Baugruppen sprengten dabei den Speicher) und
  ohne Auswahl nicht im Export – was gedruckt werden soll, in den Eigenschaften einschalten (Fern: `objekt.aendern
  {imExport: true}`). Einzelteile und flache Mehrkörper-Dateien kommen wie in 1.0 mit „Im Export“.
- **Flüssige Ansicht:** Körper mit demselben Netz teilen die Puffer der Grafik (freigegeben mit dem letzten Körper –
  Rückgängig/Wiederholen lässt nichts liegen); unbearbeitete Importe werden gröber vernetzt, bearbeitete (Boolean,
  Inlay-Tasche …) wieder fein; Körper unter 10 px zeichnen eine grobe Stufe, unter 6 px ohne Kanten, unter einem Pixel
  gar nicht (überfahrene und bis zu 100 gewählte bleiben ganz). E2E mit 300 Kugeln (fein 3 Mio. Dreiecke): eingepasst
  0,2 Mio.
- **Hüllkörper zeigen** (Ansicht-Menü, Suche „Hüllkörper“): die Auswahl als Hüllquader (Enter) oder grobe konvexe Hülle,
  „normal“ zurück; ein Schritt, im Projekt gespeichert, nur Anzeige – auch gleich nach einem großen Import, während die
  Netze noch rechnen. Fern: `objekt.aendern {ids, darstellung: "quader" | "konvex" | null}` (Fähigkeit
  `objekt.aendern.darstellung`). Eine Gruppe im Szenenbaum wählen wählt ihre Teile.
- **Viele Körper, wenig Kern-Fragen:** die Ortssuche von „@x,y,z“ (Zeichnen, Bohrung, Ebenen, Scharnier) fragt nur noch
  Körper, deren gemerkte Hülle den Punkt enthält; der Info-Speicher ist nach Größe begrenzt statt auf 256 Einträge.
- **Fremde STEP-Dateien:** die Struktur liest Formwerk mit festen Grenzen (Entitätsnummern, Verweise, Klammertiefe,
  480 MB, Zyklen in der Baugruppe). Wird eine überschritten oder steht eine Instanz als Transformation statt als Lage
  in der Datei (gespiegelt, skaliert), gibt es keine Struktur und der Import läuft flach wie in 1.0 – nie ein Hänger.
- Tests: `npm run test:baugruppe` (WASM und nativ, Testbaugruppen aus `scripts/step-baugruppe.ts`), `e2e/baugruppe.spec.ts`.

### Neu in 1.1 – Kollisionen prüfen
- **Befehl „Kollisionen prüfen“** (Suche „kollision“, Reiter Messen, Kontextleiste bei mehreren Körpern): findet
  Durchdringungen und Stellen unter einem **Mindestabstand** in der ganzen Szene – alles gegen alles, die Auswahl
  untereinander oder die Auswahl gegen den Rest (u). **Toleranz** = so weit dürfen sich Teile berühren bzw. überlappen
  (Anlagen, Passungen; Standard 0,01 mm). Liegt der Mindestabstand darüber (Spielprüfung, z. B. Print-in-Place), ist
  auch eine Berührung **zu nah** (Abstand 0) – das Urteil wird nie „besser“, je näher die Teile kommen. Rechts: exakt
  im Kern bestätigen (Standard an), Teile einer Gruppe untereinander auslassen, zwei Gesperrte auslassen (Standard
  an), Ausgeblendete mitprüfen. Werte werden gemerkt.
- **Ergebnis:** Liste rechts, schwerste zuerst (Kollision mit Volumen und Tiefe, „zu nah“ mit Abstand); das gewählte
  Paar wirkt gewählt, die Kamera fährt hin; in der Ansicht Kollisionen rot (Bereich als Kasten, tiefste Stelle),
  „zu nah“ blau (Punktpaar). n / Umschalt+N blättern, Klick auf ein Teil oder in die Liste springt hin, a zeigt alle,
  t speichert den Bericht als Text, k kopiert ihn, p prüft neu. Nichts ändert sich, kein Verlaufsschritt.
- **Wie es rechnet:** Breitphase Sweep-and-Prune über die Hüllen der Teile im Umfang (ohne Netz; eigener Speicher je
  Teil, in der App aus dem Anzeige-Netz – ein zweiter Lauf fragt den Kern nicht mehr), feine Netze nur für nahe Paare,
  Schmalphase mit three-mesh-bvh in einem eigenen Worker (Esc bricht sofort ab, Fortschritt in der Meldung):
  Dreiecksschnitt bzw. Enthaltensein, Überlappungsvolumen und -tiefe aus einem Strahlenraster – an den Schnittkurven
  verfeinert und die tiefste Stelle nachgeschärft, so treffen auch schräg gekreuzte Teile –, sonst der kürzeste
  Abstand mit Punktpaar. Exakt: Abstand (`messen`) sowie Volumen, Dicke (2·Volumen/Oberfläche) und Bereich des
  Kern-Schnitts (`boolean schneiden`) für höchstens 200 Paare – zuerst die, deren Urteil kippen kann; Flächenkontakte
  ohne Befund kosten nichts. 350 Körper alles gegen alles (Testszene, 1,4 Mio. Dreiecke, ≈ 1000 nahe Paare) in rund 2 s.
- **Fern:** `kollisionen.pruefen` · MCP `formwerk_kollisionen {a?, b?, mindestabstand?, toleranz?}` · CLI
  `formwerk-cli kollisionen [a…] [--gegen b,c|--gegen-rest] [--abstand 0,2] [--text]` – ein einzelnes a prüft wie die
  Oberfläche gegen den Rest, der Text-Bericht folgt `max`, sein Kopf zählt nur, was geprüft wurde.
- **Nachgebessert:** Blättern mit `ab` (Liste und Text zeigen dieselben Befunde, MCP nennt `weiter.ab`); ein Netz aus
  mehreren getrennten Stücken, von denen eines ganz im anderen Körper steckt, ist eine Kollision; weit vom Ursprung
  entscheidet bei dünnen Überlappungen der Kern statt des Float32-Netzes; bleiben knappe Paare ohne Kern-Bestätigung
  (über 200, Kernfehler), sagt das die Zusammenfassung („n knappe Paare ohne Kern-Bestätigung“, Fern `unsicher`).
- Code `src/analyse/kollision.ts` (rein), `src/werkzeuge/kollision-szene.ts`, `src/werkzeuge/kollision.ts`; Tests
  `npm run test:kollision` (WASM und nativ), `e2e/kollision.spec.ts`.

### Neu in 1.1 – STL-Zerleger: Ø-Stufen, Mittelebene, versetzte Fugen, Stab
Für lange, flache Teile (Klinge, Leiste, Platte) – jetzt im Zerleger (Leertaste „zerleger“):
- **Ø-Stufen** (rechts unter Dübel, Vorgabe auto): ist eine Schnittfläche zu schmal für den gewählten Dübel (oder jedes
  Loch zu flach), nimmt sie den nächstkleineren Stab aus dem Halbzeug-Katalog – Buche Ø8 → Buche Ø6 → CFK Ø4 → CFK Ø3,
  gleicher Werkstoff zuerst. Passt auch der kleinste nicht, bleibt sie ohne Dübel (Warnung). Die Info zählt „Ø je
  Fläche“, Hinweise nennen, welche Fläche welchen Ø bekam und woran der gewählte scheiterte (zu schmal, neben dem
  Stabkanal, Loch zu flach, zu nah an einem anderen Dübel; viele gleiche als eine Sammelzeile, gezählt nach Flächen).
  Neu im Katalog: CFK Ø3/Ø4, Buche Ø6. Stehende Löcher bis Ø 5 enden flach (die kleine Decke überbrückt der Drucker).
  Die Info nennt die wirklichen Lochtiefen („je 7 mm tief“), nicht die Vorgabe.
- **Mittelebene** `m` (aus · auto · quer zu X/Y/Z): zusätzlich in der Mitte teilen – auto quer zur dünnsten
  Ausdehnung. Jede Hälfte liegt mit der ebenen Schnittfläche auf dem Bett – auch bei Platten, deren Außenseite gleich
  groß ist (nur eine größere ebene Außenseite geht vor); Passstifte (mit Ø-Stufen) auf jeder Überlappung der Hälften.
  Das Raster rechnet mit der halben Dicke.
- **Fugen** `v` (versetzt · durchgehend, nur mit Mittelebene): versetzt = Mauerwerksverband, die Hälfte über der
  Mittelebene wird an den Zellmitten der unteren geschnitten (Endstücke halb so lang) – keine Fuge geht durch.
- **Stab** `a` (kein · auto · Katalog): ein Armierungsstab längs durch alle Fugen, geplant mit dem Armierungs-Planer.
  Auto = größter CFK-Stab mit 3 mm Wand über mindestens die halbe Länge; Kanal achteckig, 5 mm Endwand. Mit Mittelebene
  liegt er in ihr (Rinne in beiden Hälften, beim Kleben einlegen), sonst geschlossen durch die Querfugen. Kommt ihm ein
  Schnitt parallel zur Achse näher als 3 mm Wand (z. B. das Auto-Raster mit gerader Zellenzahl quer zum Stab), liegt
  er als Rinne in dieser Längsfuge; geht das nicht, ist es ein Fehler. Rinnen bekommen am Mund die Längsfase 0,8 gegen
  den Elefantenfuß. Dübel halten Abstand – reicht der Platz neben dem Kanal nicht, sagt die Warnung das; die
  Bilanz rechnet den Kanal mit. Die Stab-Probe rechnet je Netz die Achse einmal und schneidet jede Gerade nur einmal
  (vorher etwa doppelt so lange), Eingaben ohne Wirkung auf den Plan (Ablage `l`) planen nicht neu.
- Beispiel Klinge 1400 × 60 × 12 (Rauten-Querschnitt), Bett 250 × 210: vorher 6 Teile hochkant (60 hoch) ohne Dübel; jetzt
  ohne Mittelebene 6 Teile mit je einem CFK Ø3 in der Querfuge, mit Mittelebene + versetzt + Stab 13 flache Teile (6 hoch)
  und ein CFK-Stab Ø4 × 1253 mm in der Mittelebene. Per Fern: `"mittelebene=auto"`, `"fugen=versetzt"`, `"stab=auto"`,
  `"stufen=fest"` – in beliebiger Reihenfolge (Fugen, Dübel und Ø-Stufen stehen immer in der Leiste, grau, solange sie
  nicht wirken); bloße Werte wie `"auto"` sind seit 1.1 mehrdeutig, also immer `gruppe=wert`. Code
  `src/zerleger/plan.ts`, `src/zerleger/stab.ts`; Tests `npm run test:zerleger`, `e2e/zerleger.spec.ts`.

### Neu in 1.1 – STL → Körper: Kegel, Tori, Fortschritt und Abbruch
**In Körper umwandeln** erkennt jetzt auch **Kegel** und **Tori** und lässt sich jederzeit abbrechen:
- **Kegel:** Fasen an runden Kanten, Senkungen und Kegelstümpfe werden echte Kegelflächen (Achse aus dem Kleinkreis der
  Normalen, Öffnungswinkel und Spitze per Ausgleich; 0,5° … 85° halber Öffnungswinkel, Spitze außerhalb der Fläche).
  Zylinder und Kegel mit derselben Achse grenzen über einen Kreis aneinander (Bohrung → Senkung, Bolzen → Fase) und
  bleiben beide; sie bekommen eine gemeinsame Achse. Spitzkegel bleiben facettiert.
- **Tori:** Rundungen an runden Kanten (Bolzenkopf, Lochrand, Hohlkehle am Bolzenfuß) werden echte Tori, wenn sie als
  voller Ring zwischen zwei Kreisen liegen. Kugeln bleiben facettiert (der Pol bräuchte entartete Kanten). Grenze: die
  Rundung braucht etwa 8 Facettenreihen je Viertelkreis (so vernetzt Formwerk selbst); gröbere Rundungen bleiben
  facettiert, samt Bolzen oder Bohrung daneben – der Hinweis nennt dann „Rundung daneben nicht erkannt“.
- **Skalierte Netze:** gerechnet wird im Weltmaß. Ein mit „Skalieren“ vergrößertes Netz (dort ändert sich nur die
  Platzierung) wird mit der Toleranz in mm der Welt umgewandelt, Ø und Volumen der Info sind Weltmaße; der Körper trägt
  den Maßstab danach in seiner Geometrie (Platzierung ohne Maßstab). Ungleichmäßig skalierte Netze werden abgelehnt.
- **Achse senkrecht auf die Kappe:** grenzt eine Bohrung an eine Ebene, die höchstens 1° schief steht, bekommt sie deren
  Normale als Achse – kurze Bohrungen in STL-Netzen stehen dann exakt senkrecht, ihre Kreisränder liegen in der Ebene.
- **Info:** Anteil „… % kegelig · … % gerundet“, Flächen „1 Kegel (1 Senkung), 1 Torus“, unter „Rund“ z. B.
  „Senkung 90° Ø6–12“ oder „Rundung R1 (Torus Ø6)“; Vorschau der Kegel und Tori im Ziel-Ton wie die Zylinder.
- **Fortschritt und Esc:** Die Meldungszeile zeigt den Schritt („Zylinder suchen … 40 % – Esc bricht ab“, dann „Kern liest
  und prüft …“), per Fern kommt er als `$/fortschritt`; jeder neue Schritt erscheint sofort, derselbe höchstens alle 100 ms
  (Worker) bzw. 250 ms (Meldung). **Esc** beendet die Analyse sofort (der Netz-Worker wird beendet) und wartet auch beim
  Prüfen und Messen nicht auf den Kern – dessen laufende Rechnung wird verworfen, die Handles gibt er danach frei.
- **Rückfall in Stufen:** lehnt der Kern den Körper ab, wird zuerst ohne die ungenauen Rundungen gerechnet (Abweichung über
  ¼ der Toleranz), erst dann „nur Ebenen“ – genaue Bohrungen bleiben so auch bei großer Toleranz erhalten.
- **Robuster:** schmale Fasen werden auch bei Toleranz 0,02 … 0,1 Kegel (passt ein Kegel viel genauer, ist das
  Band kein schräger Zylinder); zwei koaxiale Kegel mit flachem Knick (Kegelstumpf mit Fase, zweistufige Verjüngung)
  bleiben beide (gesammelt wird erst rundum, dann über den Knick); gefaste Rundecken behalten Teilkegel und Eck-Zylinder;
  lange Bohrungen mit kleiner Fase und Senkungen in dicken Platten bekommen ihre gemeinsame Achse auch dann, wenn der
  Achspunkt jenseits der Kegelspitze liegt.
- **Schneller:** Ausgleich mit analytischer Ableitung, WASM-Kern prüft den Körper einmal statt dreimal, `info` rechnet Fläche
  und Schwerpunkt wie fwkern aus einem Integral, die Info des neuen Körpers wird nicht noch einmal geholt. Kugel mit
  49 612 Dreiecken (ohne Oberfläche, gleiche Last): WASM 22 s → 14 s, nativ 21 s → 19 s. Die Kegelsuche zählt eine
  gescheiterte Menge ganz als versucht: Analyse auf glatten Freiformen mit ~50 000 Dreiecken (Last ~2,5) Kugel
  4 s, Ellipsoid 15 s (vorher 49 s, 1.0: 38 s; davon Kegelsuche 0,7 s statt 33 s), Vase 12 s, Donut 5 s, Höhenfeld 3 s.
- Logik: `src/umwandeln/kegel.ts`, `torus.ts`, `geometrie.ts` (Drehflächen, Ausgleich); Tests `npm run test:netzkoerper`
  (Abschnitte 9g, 10–13), `e2e/netzkoerper.spec.ts` (Senkbohrung, Esc an der 50 000-Dreiecke-Kugel in Analyse und Kern).

### Neu in 1.1 – Reste: Messen, Panel „Messen“, Kleinkram
- **Punkt + Fläche messen:** Messen (`M`), erst einen Punkt (Ecke, Zentrum …), dann eine Fläche anklicken – oder
  umgekehrt: Abstand lotrecht zur ebenen Fläche, zur Zylinderwand, zu einer geraden Kante bzw. zur Mitte einer
  Kreiskante („Abstand 40 mm · Punkt–Fläche“). `a` behält ihn als Maß.
- **Punktmaße folgen der Form:** Ein Maß an Ecken, Zentren oder Kantenmitten merkt sich die Kanten dort und wandert bei
  Push/Pull, Boolean usw. mit – auch an der Naht eines Zylinders und an Spitzen mit vielen Kanten (Kegel oder Pyramide
  aus STEP/Netz). Gibt es die Ecke nicht mehr (z. B. gerundet, auch nur an zwei ihrer Kanten), bleibt das Maß an der
  letzten Stelle, die Meldung sagt es und das Etikett zeigt „⚠“ mit gestricheltem Rand – es springt nie still woandershin.
- **Panel „Messen“** (Werkstatt, Klassisch, Geführt; Standard rechts unter den Eigenschaften, frei anordnbar über
  Ansicht → Panels): der zuletzt gemessene Wert (auch Messungen per Fern, mit dem Namen des Clients: „· Claude“,
  „· Codex“, „· Terminal“) und alle Maße mit ihrem Wert jetzt; Klick
  wählt, „Ändern“ öffnet ein änderbares Maß. Ohne Messwert und ohne Maß belegt es keinen Platz.
- **Ecke an einem Versatz:** Rundest du (`B` im Skizzenmodus) eine Ecke direkt am Versatz, rundet Formwerk die Quelle
  so, dass der Versatz genau deinen Radius bekommt (außen R − Abstand, innen R + Abstand) – der Versatz bleibt; weitere
  Ecken im selben Lauf bekommen deinen Radius. Geht das nicht (außen R kleiner als der Abstand, oder ein zweiter Versatz
  derselben Quelle könnte nicht folgen) oder bei Fasen, wird nur der Versatz dieser Kette gelöst; die Meldung sagt es.
- **Klassisch bei kleinen Fenstern:** Die Leiste „Passt zur Auswahl“ bleibt eine Zeile; was nicht passt, steht hinter
  „+N ▾“. Die 3D-Fläche springt beim Befehlsstart nicht mehr.
- **Esc schließt die Hilfe** auch, wenn der Fokus woanders ist – solange kein Werkzeug läuft (sonst bricht Esc zuerst
  das Werkzeug ab).
- **Innen = 0:** Ein Punkt, eine Fläche, eine Kante oder ein Körper innerhalb eines Körpers misst Abstand 0 – auch nach
  Push/Pull, Boolean, Rundung oder Fase (der Kern meldete dort den Abstand zum Rand; in 1.1 in TS umgangen, seit 1.2
  rechnet es der Kern selbst – `messen` antwortet mit `innen: true`). Betrifft `formwerk_messen` (Kollision, Überlappung) und
  das Hochziehen aus einer Ebene mitten im Körper.
- **Messen in der Skizze:** erst eine Körperecke, dann ein Skizzenpunkt misst wieder Punkt–Punkt.
- **MCP:** Die Werkzeugliste (tools/list) ist kürzer (Texte gekürzt, Einzelheiten in `formwerk_hilfe`): die 25 Werkzeuge
  von 1.0 unter 22 KB, mit dem neuen `formwerk_kollisionen` 22,9 KB (Testgrenze vorläufig 23 KB).
  `app.beenden` hält Stopp und Pause der Live-Leiste ein (seit 0.9.1, geprüft in `npm run test:fern-server`).
- Tests: Bauzeit-Grenzen (Gehäuse, Drehknopf) messen die Rechenzeit statt der Wandzeit (Lastzuschlag
  höchstens ×1,5, damit eine echte Verlangsamung auffällt), die Warte-Fristen in `greifen` zählen nur eigene Wartezeit –
  sie wackeln unter Last nicht mehr (`npm run test:zeitbudget`). Neu: `e2e/reste.spec.ts`.
- WASM-Kern: Rundung und Fase lassen den Tag jeder nicht berührten Kante und Fläche stehen (wie der Desktop-Kern) –
  vorher galten danach alle Punktmaße und Kanten-Bezüge des Körpers als verloren.

### Neu in 1.1 – Stabilitäts-Durchgang vor dem Release
Was sich sichtbar geändert hat (Fehlerbehebungen, je mit Regressionstest):
- **Speichern bleibt möglich:** ein Netz-Boolean mit einem Körper als Ziel entfernt die Maße an diesem Körper (mit
  Hinweis – das Ergebnis ist ein Netz, Maße auf seinen Flächen ließen das Projekt nicht mehr speichern); „Netz
  schneiden“ behält die Gruppe eines Netzes, das allein in ihr liegt. Scheitert die **automatische Sicherung**, steht
  das als Warnung in der Meldungszeile. Magnettaschen lassen sich auch nach Öffnen + Rückgängig noch ändern.
- **STL-Zerleger:** der Stabkanal endet mit 5 mm Endwand vor einem Absatz (statt eine halbe Station dahinter durch die
  Haut zu brechen); ein Netz aus Schalen, die sich durchdringen, ist ein Fehler („erst vereinen“) statt überlappender
  Teile; Passstifte weichen schon gesetzten Dübellöchern aus (jede Überlappung der Hälften bekommt ihren Stift);
  Plan-Meldungen nennen „Zellen a/b“ – die Teile heißen nach ihrer laufenden Nummer.
- **Baugruppen:** schräg liegende Mehrfachteile (Räder, Schrauben) haben beim Import ihre genaue Hülle – die Baugruppe
  liegt wirklich auf Z = 0, der Dialog schreibt bei solchen Teilen „ergibt höchstens …“. Ab 401 verschiedenen Teilen
  teilen gleiche Teile weiter ihre Netze, Verschieben vernetzt nichts neu.
- **Fern/MCP:** `formwerk_szene` bleibt bei großen Baugruppen lesbar (Auswahl: die ersten 20 Ids + `anzahl`; ab 17
  Gruppen nur die der gezeigten Objekte samt `eltern` + `gruppenAnzahl`); Objekte zeigen `imExport: false` und
  `darstellung`, `formwerk_objekt_info` die `herkunft`; `formwerk_objekt {gruppe: Name}` meldet gleichnamige Gruppen
  als mehrdeutig; `formwerk_kollisionen` mit einem genannten ausgeblendeten Teil ist ein Fehler mit Hinweis auf
  `ausgeblendete: true` statt „Keine Kollision“; Fortschrittszeilen stehen nicht mehr im Meldungs-Log.
- **Ebenfalls behoben:** auch die **Armierung** (Auto-Achse) endet mit Endwand und Kegel vor einem Absatz; ein
  loses Teil in einem geschlossenen Hohlraum gilt im Zerleger nicht mehr als „Schalen durchdringen sich“; gleich
  gedrehte Mehrfachteile teilen beim Import eine Hüllen-Rechnung (60 liegende Räder: eine statt 60); nennt ein
  Fern-Aufruf einen Gruppennamen, wo Objekte gemeint sind, sagt der Fehler „ist eine Gruppe“.
- **Bekannt, offen:** Rundungen (Torus) in grob vernetzten STL-Dateien werden beim Umwandeln nicht erkannt; die
  gemeldete Stab-Wand rechnet ohne die Längsfase (bis 0,8 mm zu groß); Netze weit vom Datei-Ursprung (ab etwa 30 m)
  lassen sich nicht umwandeln – die Meldung nennt den Grund.

### Neu in 1.1 – Referenzteile-Prüfung (Oracle)
- **`npm run test:oracle`** spielt die Referenzteile in `tests/oracle/` (77 Fälle: Grundkörper, Booleans, Bohrungen mit
  Senkung, Mutterfalle, Einschmelzmutter, Tropfenform und Opferschicht, Rundung, Fase, Schale, Muster, Spiegeln,
  Push/Pull eben, rund und schräg, Skizzen mit Bogen, Eckrundung, Eckfase, Versatz und Skizzenmaß, Skizze auf einer
  Körperfläche, Konstruktionsebenen, Drehen und Skalieren, Erzeuger-Parameter, Magnettaschen, Inlay, Ausschnitt, Vase,
  STL → Körper, Netzkörper mit Platzierung und Bohrung, Rezept samt Neu-Abspielen)
  headless in **beiden Kernen** über die Fern-Schicht ab und vergleicht Körperzahl, Volumen und Fläche (± 1e-6),
  Schwerpunkt und Hülle (± 0,01 mm) und die Flächenzahl mit analytischen Sollwerten – die Formeln stehen in
  `erwartet.json`, nichts ist abgeschrieben. So fallen schon 0,1 mm an einer Schlüsselweite oder eine fehlende
  Opferschicht auf. Die Kerne müssen untereinander gleich rechnen, über alle gemessenen Größen; kann einer etwas nach
  Vertrag nicht, erwartet der Fall dort den Fehler und misst nichts (Fall 59: Kugelfläche versetzen nur in fwkern).
- **Formabgleich und OpenSCAD** für die 74 Fälle mit Formbaum: Formwerks Export-Netz gegen ein Referenznetz
  (manifold-3d) bzw. gegen OpenSCAD 2021.01 (`teil.scad`, aus der Form erzeugt: `node scripts/oracle.ts
  --scad-schreiben`) – beidseitiger Oberflächenabstand, Toleranz aus dem Sehnenfehler; Volumen der Referenznetze gegen
  die Formeln mit der Fehlerschranke der Vielecke (Spalt × gekrümmte Fläche). Ohne Form, also nur mit der Messung:
  46 und 60 (sich berührende Teile) und 67 (die Lage des Ausschnitts gibt das Werkzeug vor). Ohne OpenSCAD übersprungen.
- **Export-Roundtrip:** STEP, BREP, STL und 3MF-Projekt speichern und wieder laden – Körperzahl, Volumen, Hülle und
  Flächen bleiben (STL mit Sehnen-Toleranz); die Netzfälle 35, 71 und 72 nur STL und 3MF, 46 nur 3MF, 60 ohne STL.
- **Bericht** `tests/oracle/BERICHT.md` (letzter voller Lauf, `npm run oracle:bericht`), sonst im Temp-Ordner je
  Arbeitskopie. Optionen `--nur=04,quader`, `--kern=wasm|nativ`, `--ohne-openscad`, `--ohne-roundtrip`, `--json=…`. Läuft
  in `test:alle`, in `test:ci` ohne OpenSCAD (mit `FORMWERK_OHNE_NATIV=1` nur WASM) und vor dem Bauen in
  `npm run release` (`--ohne-oracle` lässt es aus). Ein Absturz oder Hänger (Frist je Fall) macht genau diesen Fall
  rot, der Rest läuft weiter. Neuer Fall: `tests/oracle/README.md`.

### Neu in 1.0 – Hilfe, Tooltips, Einführung
- **Tooltips:** eine Blase für alle Knöpfe statt der Browser-`title`-Blasen – nach 400 ms Ruhe, unter dem Knopf (am Rand
  darüber), nie aus dem Fenster. Werkzeuge zeigen Name · Taste (wirksame Belegung) · Kurzbeschreibung aus dem
  Befehlskatalog (`data-befehl`), dazu ggf. den Sperrgrund. `title` bleibt im DOM und wandert nur beim Überfahren nach
  `data-tip-titel`. Code `src/app/hilfe/tipp.ts` (Inhalt, Lage) und `src/app/ui/Tooltip.tsx`.
- **Hilfe-Fenster** (F1, „?“ im Kopf aller vier Anordnungen, Menü Hilfe, Suche „Hilfe“): rechts am Rand, nicht modal,
  durchsuchbar über alle Abschnitte – Erste Schritte, Werkzeuge (aus dem Katalog), Tastenkürzel (aus der wirksamen
  Belegung), Drucken, Fernsteuerung/MCP. Tasten in Texten stehen als `{befehl.id}` und zeigen immer die gebundene Taste.
  F1 bei laufendem Werkzeug springt auf dessen Eintrag. Inhalt `src/app/hilfe/inhalt.ts`, Fenster `src/app/ui/Hilfe.tsx`.
- **Einführung:** sechs Schritte beim ersten Start (Suche, Zeichnen, Push/Pull, Szenenbaum, Export, Hilfe), jeder hebt
  das echte Element der gewählten Anordnung hervor; Enter/→ weiter, ← zurück, Esc überspringt. Fertig oder Überspringen
  speichert „nicht mehr zeigen“ (Einstellungen → Allgemein → Einführung, dort auch „Jetzt starten“); jederzeit über
  Hilfe, Menü oder Suche „Einführung“. Im E2E-Testmodus aus – nur mit `localStorage["formwerk.test.einfuehrung"] = "an"`.
- **Leere Szene:** nennt die gebundenen Tasten („Leertaste / Strg+K Befehl suchen … · F1 Hilfe“). Neu belegt: Strg+K sucht.
- Tests: `npm run test:hilfe` (Tooltip-Abdeckung aller Knöpfe in den vier Anordnungen, Kürzel-Tabelle aus den Bindungen,
  Suche, F1-Kontext, Tour-Ziele), `e2e/hilfe.spec.ts`.

### Neu in 1.0 – Feinschliff, Themen, Kleinkram
- **Rechtsklick** auf ein Objekt (Szenenbaum, Ansicht) oder ein Rezept öffnet ein Kontextmenü: Parameter ändern, **Ins Regal
  legen** (Rezept-Teile), Sperren/Entsperren, Ein-/Ausblenden, Duplizieren, Löschen. Esc schließt, ↑/↓ und Enter bedienen es.
- **Objekt-Sperre:** Schloss im Szenenbaum, Kontextmenü oder Befehl „Sperren/Entsperren“. Gesperrtes lässt sich weder löschen
  noch verschieben, drehen oder skalieren – auch nicht per Fern/MCP (Fehler `verboten`). Fern darf sperren, entsperren nur du.
- **Aufnahme beenden:** solange Claude ein Rezept aufnimmt, steht „Aufnahme beenden“ in der Statusleiste und im Regal – „Als
  Rezept speichern“ (das zuletzt angelegte Objekt) oder „Verwerfen“.
- **Rezept-Teil löschen** sagt, was verloren geht (die Werte), dass das Rezept bleibt und Strg+Z es zurückholt.
- **live.freigeben fragt:** nach einem Stopp erscheint in der Leiste „Claude möchte weitermachen – erlauben?“; Nein oder keine
  Antwort (2 min) lässt Claude gestoppt.
- **Im Slicer öffnen** (Datei-Menü, Suche): die Auswahl bzw. alles mit „Im Export“ als 3MF – Standard OrcaSlicer (PATH, Flatpak,
  AppImage nur aus ~/Applications, ~/.local/bin, ~/.local/opt – nie aus ~/Downloads), änderbar unter Einstellungen → Allgemein → Slicer (andere Slicer, eigenes Programm, Standardprogramm).
- **Zahlenfelder rechnen mit `min max abs round sqrt pi`:** Komma trennt in Funktionen die Argumente (wie in Rezepten), mit `;`
  ist es Dezimalkomma; sieht es mehrdeutig aus, sagt das Feld „max(1,5) = max(1; 5) – für 1,5 schreibe 1.5“.
- **Themen:** eigene Farbwelten (Grundton + Akzent, live, löschbar; Schrift wird auf ≥ 4,5:1 gehalten), „Hell/Dunkel folgt
  dem System“ mit je einer Welt, UI-Skalierung 90–150 %, Schriftgröße. Alle fünf Farbwelten bestehen die Kontrastprüfung
  (WCAG AA, `test:farbwelten`); angepasst: Lavendel-Fehlerrot, Hell (gedämpfte Schrift, Fehlerrot), Violett-Knopf, Knopfschrift auf Orange.
- **Konsistenz:** Abstände, Radien und Schriftgrößen der Stylesheets aus Tokens (`node scripts/stil-tokens.ts`), Fokus-Ring an
  jeder bedienbaren Stelle, Esc in den Rückfragen (Regal „Ersetzen?“, Aufnahme, Leiste).

### Neu in 0.96 – STL → echter Körper
**In Körper umwandeln** (Leertaste „STL zu Körper“, „in Körper umwandeln“, „mesh to solid“; Kategorie Netz, auch in der
Kontextleiste eines gewählten Netzes): ein geschlossener Netzkörper (STL, 3MF …) wird ein echter B-Rep-Körper – danach
gehen Push/Pull, Fasen, Rundungen, Bohrungen und Körpermaße wie an jedem Körper (Idee nach
SolidCraft, siehe `NOTICE`).
- **Erkennung:** ebene Bereiche → **ebene Flächen** (Normalen ≤ 1°, alle Punkte höchstens die Toleranz von der Ebene);
  Bohrungen, Bolzen, Rundungen, Langloch-Enden → **echte Zylinder** (Achse und Radius per Ausgleich, mindestens ein
  Achtelkreis, Facetten-Knick ≤ 30° = ab 12 Facetten je Umlauf); der Rest bleibt **facettiert** (je Dreieck bzw. exakt
  ebenem Facettenstück eine Fläche). Ein Zylinder bleibt nur, wenn ihn Mantellinien oder Kreise auf Ebenen quer zur Achse
  beranden – an **Fasen, Senkungen (Kegel), schrägen Anschnitten und Querbohrungen** bleibt er facettiert (Hinweis in der Info).
- **Leiste:** Toleranz (Startwert 0,01 mm, 0,0001 … 0,5), Erkennen `e` (**Ebenen + Zylinder** · **nur Ebenen**). Rechts:
  Grenze Dreiecke (Startwert 50 000, bis 200 000 – darüber lehnt der Befehl mit dieser Zahl ab; vorher vereinfachen oder
  zerlegen). Die Info nennt den erkannten Anteil (nach Fläche), Flächen, Bohrungs-/Zylinder-Ø, Hinweise und die Volumen-Schranke.
- **Vorschau:** die erkannten Flächen statt des Netzes – eben im Akzent, zylindrisch im Ziel-Ton (blau), facettiert im
  Berührungs-Ton (orange).
- **Enter:** EIN Schritt „<Name> in Körper umwandeln“; der Körper behält Id, Name, Lage, Gruppe und Farbe, Rückgängig bringt
  das Netz zurück. Mehrere Teile im Netz werden mehrere Körper („<Name> 2 …“), Hohlräume bleiben Hohlräume.
- **Prüfung:** Beide Kerne lesen den Körper als BREP und prüfen ihn mit BRepCheck (gültig, geschlossen); das Volumen muss
  innerhalb der Schranke Σ Fläche × größte Abweichung (Punkte, Sehnenfehler der Facetten, Einrast-Weg) beim Netzvolumen
  liegen. Bohrungen werden dabei wieder rund – der Körper ist um das Vieleck-Zuviel leichter als das Netz. Scheitert der
  Aufbau mit Zylindern, folgt einmal **„nur Ebenen“** als Rückfall (Warnung mit Grund).
- **Grenzen:** offenes oder nicht-manifoldes Netz → „nicht geschlossen … erst „Netz reparieren““; nach innen gewendet →
  ebenso; zu viele Dreiecke → Grenze mit Startwert. Kegel, Kugeln, Tori und Freiformen werden (noch) nicht erkannt
  (Kegel und Tori seit 1.1, siehe oben).
- **Per Fern/MCP:** `befehl.ausfuehren {id: "netz.umwandeln", auswahl: {objekte: [id]}, antworten: ["toleranz=0.02",
  "erkennen=zylinder", "fertig"]}` – drei Beispiele in der Skript-Hilfe. Logik ohne Oberfläche: `src/umwandeln/analyse.ts`
  (Regionen), `brep.ts` (Einrasten, Kanten, BREP-Text), `ablauf.ts` (Kern, Prüfung); Test `npm run test:netzkoerper`
  (mit `FORMWERK_NETZKOERPER_STL=<pfad>` auch an echten STL), `e2e/netzkoerper.spec.ts`.

### Druckfertig machen (STL-Teil zur Schale mit fester Wand)
Befehl `netz.druckfertig` (Suche „druckfertig“, „verdicken“): prüft ein STL-Teil, entfernt auf Wunsch eingeschlossene
Innenteile, verdickt es zur dichten Schale (offene Flächen zu beiden Seiten, geschlossene Teile nach innen oder außen)
und misst die Wand gegen eine Mindestwand. Leiste: Wandstärke (Startwert 2 mm), Richtung `r`; rechts: Rechenweite
(0 = automatisch, höchstens die halbe Wand), Mindestwand (Startwert 0,9 mm), Schalter „Innenteile entfernen“. Die
Rechnung läuft im Netz-Worker (Fortschritt in der Meldungszeile, Esc bricht ab). Enter: EIN Schritt „<Name> druckfertig
machen“, das Teil behält Id, Namen und Lage; die Meldung nennt entfernte Innenteile, dünnste Wand und Stellen unter der
Mindestwand. Zu große Teile (mehr als ~6 Mio. Gitterpunkte, 256 je Achse) lehnt er ab – dickere Wand oder vorher zerlegen.
Per Fern: `befehl.ausfuehren {id: "netz.druckfertig", antworten: ["dicke=2", "innen=an", "fertig"]}`. Logik:
`src/netz/druckfertig.ts` (auf `verdicken.ts`), Test `npm run test:netz-druckfertig`.

### Neu in 0.95 – Netz-Werkstatt
Drei Werkzeuge für große Requisiten, Netze und Stempel:
**Armierung** (Stabkanal durch mehrere Teile, Leertaste „armierung“), **Stempel-Maker** (Leertaste „Stempel“) und
**STL-Zerleger** (Leertaste „zerleger“). Der Zerleger plant seine Dübel über den Planer der Armierung und hält Abstand
zu deren Stabkanälen; seine Vorschau zeigt Schnittkonturen grün wie die Fugen der Armierung. Platzhalter-Stäbe der
Armierung gehen **nie** in den Export – auch nicht ausdrücklich gewählt; der Export meldet dann „n Platzhalter nicht
exportiert“. Einzelheiten in den drei Abschnitten:

#### 0.95 – Armierung (Stabkanal)
Ein gemeinsamer Kanal für CFK-Stab, Alu-Rohr, Buchenstab oder Gewindestange durch mehrere Teile eines großen Requisits –
Körper und Netzkörper (STL) gemischt.
- **Aufruf:** Teile wählen (z. B. Strg+A), Leertaste „armierung“ (auch „stabkanal“, „cfk“, „rod“). Kein eigener Kurzbefehl.
  Ein Klick auf ein Teil nimmt es im Befehl hinzu oder heraus.
- **Auto-Achse:** Formwerk legt sofort eine Achse (Hauptachse + Mitte der Querschnitte, zwei Runden; liegen zwei Hälften
  längs aneinander, kommt die Achse genau in ihre Fuge). `a` schaltet auf **2 Punkte** (Kanal genau von P1 bis P2).
- **Leiste:** Stab `d` (CFK Ø6/8/10, CFK-Rohr 10×8/12×10, Alu Ø8/10, Alu-Rohr 10×1/12×1, GFK Ø8, Buche Ø8/10/12,
  M6/M8/M10, Eigener), Drucklage `p` (**offen** = Achteck, in jeder Lage druckbar · **liegend** = Tropfen, Spitze oben bzw.
  vom Schnitt weg · **stehend** = rund mit Kegel an Decken · **wie Szene**), Felder Ø (gemessen), Klebespalt, Mindestwand,
  Endwand. Rechts: Fase `f`, Luftrinne `l`, Kegelende `k` und die Info (Kanal-Ø mit Herleitung, Kanal- und Stablänge mit
  Handelslänge, Fugen, Mindestwand mit Ort, größter Stab, wie weit welcher Katalogstab reicht, Masse/EI, Epoxid in ml).
- **Kanal-Ø = d + Zugabe + 2 × Klebespalt** – Startwerte: stehend/offen 0,2, liegend 0,1, Klebespalt 0,2 (Gewinde 0,3):
  Ø8 → 8,6 bzw. 8,5. Nicht eingemessen – bei Zweifel erst ein kurzes Stück drucken (Ausschnitt `P`).
- **Vorschau:** Kanalrohr halbtransparent, Achse, Querfugen grün, Längsfugen blau, rote Ringe wo die Wand unter der
  Mindestwand liegt, je Teil ein grauer „oben“-Pfeil (so herum drucken).
- **Enter:** Fehler blockieren mit Ort (Durchbruch – auch an der Tropfenspitze –, „Kanal in Teil … geschlossen“, „Achse
  verlässt das Material bei t = …“); Warnungen nicht. Ein Schritt „Armierung (n Teile)“: Teile mit Kanal, ein
  Platzhalter „Stab CFK Ø8 × 1244 mm“ (nie im Export – auch gewählt nicht, der Export meldet „n Platzhalter nicht exportiert“; Gruppe „Armierung n“), Meldung mit Zuschnitt, Epoxid und
  Montagefolge. Ändern: Strg+Z und neu aufrufen – der Befehl startet mit den zuletzt benutzten Werten, ist der
  Platzhalter gewählt, mit dessen Werten.
- **Per Fern/MCP:** `befehl.ausfuehren {id: "druck.armierung", auswahl: {objekte}, antworten: ["lage=liegend",
  "8 0.2 3 5", "fertig"]}` – Beispiele in der Skript-Hilfe. Planer als Bibliothek (STL-Zerleger):
  `src/werkzeuge/armierung-plan.ts` (`armierungVorbereiten`, `achseVorschlagen`, `armierungPlanen`, `sperrzone`),
  Werkzeuge als Netz in `src/werkzeuge/werkzeugnetz.ts`, Halbzeuge in `src/daten/halbzeuge.ts`.

#### 0.95 – Stempel-Maker
**Stempel** (Leertaste → „Stempel“, Gruppe Erzeuger; ändern mit **⇧E**): Text, Bild oder SVG-Kontur wird ein gespiegeltes
Relief auf einer Grundplatte mit Griff – ein Körper in Drucklage (Griff unten auf dem Bett, Stempelfläche oben). Die
Oberseite steht spiegelverkehrt, darum liest sich der **Abdruck** richtig (gespiegelt wird genau einmal).
- **Motiv** (`q` schaltet): **Text** mit jeder installierten Schrift (Schrifthöhe = Versalhöhe); **Bild** (PNG, JPG, WebP –
  Pfad oder „Wählen …“; dunkle Flächen werden Relief, Schwelle, Invertieren, Glätten, Auflösung; `testbild:schachbrett`
  zum Ausprobieren); **Kontur** aus einer SVG-Datei (geschlossene Formen, even-odd: Löcher bleiben Löcher).
- **Maße:** Relief (Startwert 2 mm – Tinte 1,5–2, Wachs/Seife 2–3), Plattendicke 3, Rand 3 ums Motiv, Platte rechteckig
  mit Eckradius oder rund. **Griff:** Knauf (Ø 20 × 30 mit 45°-Kragen; auf kleinen Platten automatisch schmaler) oder ohne
  (flache Platte, z. B. auf einen Holzklotz kleben). Beim Knauf brauchen die Plattenecken Stützen.
- **Prüfung:** Striche unter **0,9 mm** (2 × Linienbreite 0,45 der Startwerte) sind „zu fein“ und fallen im Druck weg,
  unter 1,2 mm gelten sie als zart; Spalte unter 0,9 mm (auch zum Plattenrand) laufen vermutlich zu. Beide Grenzen sind
  Felder („Feinster Strich“, „Engster Spalt“). Die Info nennt Maße, Höhe und Befunde; gebaut wird trotzdem.
- **Per Fern/MCP:** `befehl.ausfuehren {id: "erzeuger.stempel", antworten: ["quelle=bild", "bild=testbild:schachbrett", "griff=ohne", "50 2", "fertig"]}`,
  Text mit `text=…` und `schrift=…`; später `erzeuger.setzen`. Eigene Bilder und SVG-Dateien liest der Stempel per
  Fern und in Rezepten nur, wenn du sie einmal selbst im Stempel gewählt hast (getippt oder „Wählen …“) – Formwerk
  merkt sie sich auf diesem Rechner, nie im Projekt; sonst nennt die Ablehnung den vollen Pfad und den Weg dorthin. Das
  Bild-Relief liest per Fern jedes Bild, darf aber in kein Rezept; den Stempel dürfen Rezepte enthalten, auch solche
  aus fremden Dateien – darum der Unterschied. Beispiele in der Skript-Hilfe (`befehle.liste`).
- Einzelheiten: `src/stempel/stempel.ts` (Logik, Sollwerte), Tests `npm run test:stempel`, `e2e/stempel.spec.ts`.

#### 0.95 – STL-Zerleger
Ein großes Netz (STL, 3MF … oder ein Körper) in Teile schneiden, die ins Bett passen – mit Dübellöchern an den
Schnittflächen, die Teile gleich in Drucklage.
- **Aufruf:** Netzkörper wählen, Leertaste „zerleger“ (auch „zerlegen“, „split“, „zu groß“). Kein eigener Kurzbefehl;
  ein Klick auf ein anderes Netz nimmt dieses.
- **Bettmaß** in der Leiste (Bett X/Y/Z, Startwert 250 × 210 × 210 – Formwerk ist druckerfrei, also ein sichtbarer
  Parameter), rechts der **Rand** je Seite in X/Y (5 mm für Skirt/Reinigungslinie). Nutzbar: 240 × 200 × 210.
- **Schnitte** `s`: **Auto-Raster** = wenigste gleich große Zellen, die (auch gedreht) ins nutzbare Bett passen, 1 mm
  Spielraum; **von Hand** = Lagen je Achse rechts eintragen („150; 300“, Weltkoordinaten), startet mit dem Auto-Raster.
  Liegen Netzpunkte genau in einer Schnittebene, rückt sie um 0,05 mm (Hinweis in der Info).
- **Kanäle** `k`: **Dübel** (Vorgabe Buche Ø8, `d` wählt den Stab) oder keine. Rechts Dübel-Ø (gemessen), Dübel je Fläche
  (1–4, Vorgabe 2: mehr wären überbestimmt) und Lochtiefe je Seite (0 = auto 2·d + 1,5 mm Klebekammer). Die Dübel sitzen
  an den Polen der Schnittfläche (Abstand zum Rand ≥ Lochradius + 3 mm Wand); die Lochtiefe kürzt die Zelle und der
  Freiraum dahinter (Stufen, dünne Stellen) – zu flach oder zu schmal → der Dübel entfällt mit Warnung in der Info.
  Loch-Ø = d + Zugabe + 2 × Klebespalt: **8,6 stehend (rund, Einführfase, Kegelspitze nach oben)** / **8,5 liegend
  (Tropfen, Spitze nach oben)** – entschieden erst in der Drucklage des Teils. Startwerte, nicht eingemessen.
  Stabkanäle einer Armierung (Platzhalter-Stab in der Szene) sind Sperrzonen: dort kommen keine Dübel hin.
- **Ablage** `l`: **Drucklage** (jedes Teil auf seiner größten ebenen Auflage – meist der Schnittfläche –, flach
  nebeneinander um die alte Mitte) oder **zusammen** (wie geschnitten).
- **Vorschau:** Schnittebenen und Dübelkreise als Hilfslinien, Schnittkonturen grün (wie die Fugen der Armierung); die Info nennt Netzmaß, Schnitte,
  Loch-Ø, Dübel mit Stiftlängen, Warnungen.
- **Enter:** Fehler blockieren (Zelle größer als das Bett, Dübelloch bricht durch, Bilanz Σ Teile + Σ Kanäle ≠
  Original ± 0,1 %); ein Schritt „<Name> zerlegen (n Teile)“ – das Original weicht n Netzkörpern „<Name> 1 … n“ in der
  Gruppe „<Name> zerlegt“; die Meldung nennt die Stifte (z. B. „4 × 32 mm“ = 2 × 17,5 − 2 × 1,5 Kammer). Strg+Z
  holt das Original zurück.
- **Per Fern/MCP:** `befehl.ausfuehren {id: "druck.zerleger", auswahl: {objekte: [id]}, antworten: ["250 210 210",
  "schnitt=hand", "schnitteX=\"150; 300\"", "kanaele=duebel", "ablage=drucklage", "fertig"]}` – drei Beispiele in der
  Skript-Hilfe. Logik ohne Oberfläche: `src/zerleger/plan.ts` (Raster, Dübel, Tiefen über den Armierungs-Planer) und
  `src/zerleger/ausfuehren.ts` (manifold im Netz-Worker), Test `npm run test:zerleger`.

### Neu in 0.9.2 – Skizzen-Rest
**Skizze-Bedienung:**
- **Trimmen per Ziehen:** Im Trimmen (`X`) mit gedrückter Maus über mehrere Linien streichen – alle überstrichenen
  Stücke leuchten rot und fallen beim Loslassen in **einem** Schritt weg. Ein Klick löscht weiter ein Stück, **Esc**
  während des Ziehens verwirft nur den Strich.
- **Strg+Z im Trimmen** nimmt nur das eigene Trimmen zurück. Hat dazwischen jemand anderes (MCP) etwas getan, gilt das
  normale Rückgängig, und eine Meldung sagt es.
- **Gesperrte Skizze:** Ist eine Skizze gesperrt, ändert sich nichts an ihr – auch nicht im Skizzenmodus. Formwerk sagt
  „„Skizze 1“ ist gesperrt …“; Ansehen, Messen (`m`, Abstand) und Auswählen gehen weiter („als Maß behalten“ nicht).
- **Bedingungen zeigen, wen sie meinen:** Maus auf ein Bedingungssymbol (oder eine Maßzahl) – die beteiligten Linien
  leuchten, der Tooltip nennt die Art.
- **Maße mit Pfeilen:** Skizzenmaße haben jetzt Maßlinie, Hilfslinien und Pfeile (Länge, Abstand, Radius, Ø, Winkel als
  Bogen), in der Maßfarbe jeder Farbwelt.
- **Hilfslinien-Schnitt:** Setzt du einen Punkt genau auf den Schnitt zweier Hilfslinien, entstehen beide Bedingungen
  (z. B. „senkrecht“ und „waagrecht zu Punkt 3“), nicht nur eine.
- **Klicks beim Zeichnen** gehen durch Symbole und Maßzahlen hindurch in die Ansicht. **Abziehen aus einer Ebene mitten
  im Körper** (Ebene mittig, dann Hochziehen) zieht jetzt auch nach Push/Pull ab, statt einen zweiten Körper anzulegen.
- Schritt 3 der Abnahme 0.9.0 (zweite Skizze auf der Mittelebene, tangentialer Bogen, Trimmen, abziehen) läuft als E2E-Test
  in `e2e/abnahme-090.spec.ts` mit.

**Ecken an Bögen, Vorschläge, Schutz:**
- **Ecken an Bögen:** `B`/`C` runden bzw. fasen jetzt auch zwischen Linie und Bogen oder zwei Bögen – wie bisher mit
  Bedingungen (tangential, Radius-Maß), also parametrisch.
- **Fase mit zwei Schenkeln:** Im Fasen-Befehl gibt es „Schenkel“ und „Schenkel 2“ (leer = gleich lang). Der Schenkel,
  den du anklickst, bekommt den ersten Wert.
- **Versatz und Ecken zusammen:** Rundest oder fast du eine Ecke an der Original-Kontur, bleibt der Versatz erhalten
  und bekommt die passende Ecke mit (auch ein Versatz vom Versatz). Ecken direkt am Versatz gehen noch nicht.
- **Vorschläge beim Übernehmen alter Kurven:** „In Skizze übernehmen“ schlägt fast waagrechte/senkrechte Linien, fast
  gleiche Punkte usw. als blasse Symbole vor. Sie wirken erst, wenn du sie bestätigst: Symbol anklicken → ✓ (oder in
  den Eigenschaften „alle übernehmen“); × verwirft. Bei sehr großen Übernahmen (über 1 000 Punkte) gibt es keine
  Vorschläge, damit das Fenster nicht hängt.
- **Schutz:** Kaputte oder präparierte Projektdateien mit unsinnigen Skizzen-Bedingungen lädt Formwerk nicht mehr. Eine
  riesige Skizze bekommt die Meldung „Skizze zu groß für den Löser …“, statt dass das Fenster hängt.
- **Skalieren:** Eine freie Skizze bleibt beim Skalieren exakt; ungleichmäßig (nur per Fern) geht ohne Kreise/Bögen, sonst
  kommt eine klare Ablehnung.

**Messen und Maße:**
- **Messen (M) kann mehr:** Bohrung oder Bolzen anklicken → Ø und Radius; eine Kante → ihre Länge; zwei Flächen →
  Abstand oder Winkel; zwei Kanten → Winkel (oder Abstand, wenn parallel). Wie bisher: zwei Punkte (Ecke, Mitte …) →
  Abstand mit Δx/Δy/Δz. In einer offenen Skizze misst M Linien, Kreise und Winkel. **A = „als Maß behalten“**: aus
  der Messung wird ein bleibendes Maß (am Körper oder in der Skizze).
- **Maß zwischen zwei Punkten:** Umschalt+M, zwei Ecken (oder Mittelpunkte) anklicken, Enter – das Maß zeigt den
  Abstand und wandert mit dem Teil mit (nur Anzeige, ändern geht über Flächen; ändert sich die Form des Teils, bleibt
  es an den alten Punkten).
- **Vorschau beim Körpermaß:** Beim Tippen des neuen Werts siehst du den Körper schon so, wie er wird; Esc verwirft,
  Enter übernimmt.
- **Maße im Szenenbaum** haben eigene Zeichen: ⌀ Durchmesser, R Radius, ↔ Abstand, ⟷ Länge, ∠ Winkel, ⤢ zwei Punkte.
- **Per Fern/MCP:** `messen.mass` nimmt `parameter {teile, wert}` (Skizze oder Körper), `skizze.getrieben {mass}` schaltet
  ein Skizzenmaß getrieben/treibend, `teile.suchen` findet mit `typ: "bedingung"` bzw. `"mass"` auch Bedingungen und
  Maße einer Skizze.
- Der Zeittest „Vorschau ≤ 150 ms nativ“ läuft jetzt mit (Median, bei hoher Last übersprungen).

### Neu in 0.9.1 – Nacharbeit Live-Modus und Rezepte
- **Stopp heißt Stopp:** Ein Stopp mitten in einem Stapel oder Rezept setzt zurück (nichts halb übernommen) und meldet
  `gestoppt`; `app.beenden` hält einen Stopp ein, eine Pause lässt es warten. Esc bleibt „du übernimmst“.
- **Leiste:** Pause und Stopp sind auch zwischen zwei Aufrufen da; Rezepte stehen als ein Stapel mit „Schritt i/n“; zurückgesetzte
  Schritte sind als solche markiert; das Vorspiel zeigt nie auf graue Knöpfe, ein Klick von dir friert den Zeiger ein.
- **Übergabe im Chat:** Deine Wahl im Chat führt die App aus wie aus der Leiste (`live.uebergabe {wahl}`); eine zweite Übergabe
  beendet die erste sauber.
- **Rezepte:** offene Aufnahme lässt sich nach einem Stopp verwerfen; Esc beim Abspielen, Regal-Ids, Listen, Verlauf und
  Abbilden von Auswahl/Maßen nachgebessert; die Probe in `rezept.beenden` vereint sich nicht mehr mit den eigenen Ergebnissen.
- **Ausdrücke:** Fuzz-Prüfung (Unicode-Minus, Tiefe, lange Eingaben, reservierte Namen) – Fehler sind klare Meldungen statt „intern“.
Offen geblieben, in 1.0 umgesetzt: Rückfrage der App bei `live.freigeben`; Komma in Funktionen (`max(1,5)`); Rechtsklick
„Ins Regal legen“; Knopf zum Beenden einer Aufnahme; Hinweis beim Löschen eines Rezept-Teils.

### Neu in 0.9.0 – Skizzen
Zeichnen heißt jetzt **Skizzieren**: Eine Skizze ist ein Bündel aus Elementen, Bedingungen und Maßen, und ein Löser
(SolidCraft, siehe „Drittanbieter“) hält sie zusammen. Was du damit tun kannst:
- **Skizze anlegen:** Rechteck, Kreis, Polylinie oder Bogen auf dem Boden, einer Körperfläche oder einer Konstruktionsebene
  zeichnen – die Skizze öffnet sich automatisch (Chip oben mit Freiheitsgraden, **Esc** = fertig). Hochziehen verbraucht sie nicht.
- **Bedingungen und Maße:** Beim Zeichnen entstehen waagrecht, senkrecht, deckungsgleich, tangential usw. von selbst;
  von Hand mit „Bedingung“ (Tasten h v p r t …). **Umschalt+M** setzt Maße (Länge, Abstand, Ø, Winkel); Doppelklick auf die
  Zahl ändert sie, die Skizze rechnet neu. „Voll bestimmt · 0 Freiheitsgrade“ heißt: nichts mehr frei beweglich.
- **Bögen, Trimmen, Ecken, Versatz:** `A` Bogen (3-Punkt, Mittelpunkt, tangential), `X` Trimmen, `B`/`C` Ecken runden/fasen,
  `O` Kurvenversatz – alles mit Bedingungen, also parametrisch.
- **Push/Pull rund:** Bohrungen und Bolzen mit `O` aufweiten oder verkleinern („Ø neu“).
- **Körpermaße:** `Umschalt+M` außerhalb einer Skizze misst Abstand zweier Flächen oder Ø einer Bohrung; neuen Wert tippen,
  der Körper folgt.
- **Per Fern/MCP** sind Skizzenelemente, Bedingungen und Maße ansprechbar; die Abnahme (`e2e/abnahme-090.spec.ts`) spielt
  die Halterplatte komplett durch.
Offen in 0.9.0: Ecken an Bögen, Körpermaß „zwei Punkte“, Maß für Radius/Länge/Winkel an Körperflächen
und -kanten (`messen.abstand`); Einzelheiten unten.

### Neu in 0.9 (Teil 1) – Skizzen
Zeichnungen sind jetzt **Skizzen**: Rechteck, Kreis,
Polylinie und Bogen schreiben in die Skizze ihrer Ebene – auf dem Boden, auf einer Körperfläche oder einer
Konstruktionsebene. Skizzen und freie Kurven derselben Ebene bilden die Regionen gemeinsam; Hochziehen verbraucht die
Skizze nicht.
- **Skizzenmodus:** Nach dem Zeichnen ist die Skizze offen (Chip oben „Skizze 1 · 4 Freiheitsgrade · Fertig (Esc)“,
  dieselbe Zeile in der Statusleiste). Elemente stehen vorn, unterbestimmte hellblau, voll bestimmte hell; ein Klick
  wählt ein Element, **Entf** löscht es samt seinen Bedingungen, **Ziehen** bewegt Punkte oder Elemente mit dem Löser
  (das Rechteck bleibt rechtwinklig). **Esc**, „Fertig“ oder ein Befehl außerhalb von Skizzen schließt; Doppelklick
  auf ein Element oder die Zeile im Szenenbaum öffnet wieder.
- **Rechteck** = 4 Linien mit geteilten Ecken, automatisch waagrecht/senkrecht. **Polylinie:** `a` schaltet das nächste
  Segment auf einen tangentialen Bogen und zurück.
- **Bogen (A):** 3-Punkt (Start, Ende, Punkt auf dem Bogen; Radius tippen, ⇧ = großer Bogen), Mittelpunkt (Mitte,
  Start, Ende; Winkel tippen, auch über 180°), tangential (an einem Linien- oder Bogenende der Skizze).
- **Trimmen (X):** Der Zeiger zeigt rot, was bis zu den nächsten Schnittpunkten wegfällt; ein Klick schneidet (ein
  Schritt je Klick, Strg+Z im Befehl nimmt den letzten zurück). Ein Kreis mit zwei Schnitten wird zum Bogen.
- **Folgen:** Eine Skizze auf einer Fläche oder Ebene folgt ihr (Elemente bleiben in Ebenenkoordinaten), eine freie
  Skizze auf dem Boden verschiebt und dreht man wie ein Teil. „In Skizze übernehmen“ (Suche) wandelt freie Kurven um
  (Linien, Kreise, Bögen; Splines bleiben frei). Bohrung nimmt auch Skizzenkreise als Orte.

### Neu in 0.9 (Teil 3) – Skizzen per Fern, ein Maß-Befehl, Abnahme
- **Ein Befehl „Maß“ (Umschalt+M) für beides:** In einer offenen Skizze bemaßt er die Skizze, sonst den Körper (Abstand
  zweier Flächen, Ø einer Bohrung).
- **Skizzen über Fern/MCP:** Punkte, Elemente, Bedingungen und Maße einer Skizze haben Nummern. Als Teil:
  `{objekt: "Skizze 1", art: "element", tag: 5}` (auch `tags` oder `filter` mit `typ` linie/kreis/bogen/punkt,
  `extrem`, `naechsteZu` …); als Klick `@x,y,z|Skizze 1|5` oder `@mitte|Skizze 1|5`. `formwerk_objekt_info` einer
  Skizze nennt Status („voll bestimmt · 0 Freiheitsgrade“), Elemente in Weltkoordinaten und Konflikte;
  `formwerk_teile_suchen {art: "element"}` findet Elemente. Bedingung, Ecke und Versatz nehmen `parameter`
  (`{art, elemente}`, `{punkte, radius|fase}`, `{element, abstand, seite}`); ein Maß nimmt gewählte Teile und dann den
  Wert, ein gewähltes Maß bekommt einen neuen Wert; `bearbeiten.loeschen` löscht eine Bedingung über ihre Nummer.
  Hochziehen per Fern nimmt auch einen Punkt in der Fläche als Region.
- **Abnahme 0.9 als Test:** `e2e/abnahme-090.spec.ts` spielt die Abnahme in der App gegen den
  Desktop-Kern durch (Halterplatte, Hochziehen, Ø 6,4 → 6,6, Dicke 5 → 6, zweite Skizze auf der Mittelebene seit 0.9.2,
  Bedingung löschen); `scripts/daten/praxis/6.json` die
  Halterplatte über den MCP in einem Stapel.

### Neu in 0.9 (Teil 2) – Bedingungen, Maße, Ecken, Versatz
Der Löser (SolidCraft, siehe „Drittanbieter“) treibt jetzt die Skizze:
- **Automatische Bedingungen** beim Zeichnen: auf einen Skizzenpunkt → deckungsgleich, auf die Mitte einer Linie →
  Mittelpunkt, auf eine Skizzenlinie/-kurve → Punkt auf Kurve, ins Zentrum eines Kreises/Bogens → deckungsgleich (ein
  neuer Kreis → konzentrisch), waagrechte/senkrechte Linien → waagrecht/senkrecht, an der Hilfslinie eines anderen
  Skizzenpunkts → waagrecht/senkrecht zu ihm, 90° ± 2° zur Nachbarlinie → rechtwinklig, glatt an einen Bogen →
  tangential. Überzähliges legt Formwerk gar nicht erst an; automatische Bedingungen sind blasser.
- **Bedingung von Hand** (Suche „bedingung“): Art per Taste (h waagrecht, v senkrecht, p parallel, r rechtwinklig,
  t tangential, g gleich, o konzentrisch, m Mittelpunkt, s symmetrisch, f fest, k deckungsgleich, l kollinear), dann
  die Teile anklicken. Widerspricht sie („widerspricht ‚waagrecht‘ an Linie 5“) oder bestimmt sie nichts mehr
  („schon bestimmt“), entsteht sie nicht; die Beteiligten leuchten kurz rot.
- **Symbole** stehen neben den Elementen; ein Klick wählt die Bedingung, **Entf** oder das × löscht sie, die
  Freiheitsgrade steigen. Die Eigenschaften der Skizze listen alle Bedingungen (Filter „nur automatische“) und Maße.
- **Maß (Umschalt+M):** Linie → Länge, zwei Punkte → Abstand (die Mausseite beim Platzieren wählt waagrecht,
  senkrecht oder schräg), Punkt + Linie oder zwei parallele Linien → Abstand, Kreis → Durchmesser / Bogen → Radius
  (Tab wechselt), zwei Linien → Winkel (Quadrant nach Mauslage). Das Feld zeigt den Istwert, Enter legt das Maß an
  und löst neu. Würde es überbestimmen, wird es **getrieben** (in Klammern, nur Anzeige; umschaltbar in den
  Eigenschaften). **Doppelklick auf die Zahl** ändert sie („Maß 40 → 50 mm“). Statusleiste: „3 Freiheitsgrade“ bzw.
  „voll bestimmt · 0 Freiheitsgrade“; unterbestimmte Elemente hellblau, voll bestimmte hell, Konflikte rot.
- **Ecken (B, C im Skizzenmodus):** Radius bzw. Schenkel tippen, Ecken zwischen zwei Linien anklicken. Die erste
  Rundung bekommt ein Radius-Maß, die weiteren „gleich“; die Ecke bleibt als Hilfspunkt, Längenmaße gelten weiter
  zwischen den (gedachten) Ecken – ein 60×40-Rechteck bleibt nach den Rundungen voll bestimmt.
- **Kurvenversatz (O im Skizzenmodus):** Element einer Kette anklicken, Abstand tippen (Tab: außen/innen) oder die Seite
  mit der Maus zeigen. Der Versatz ist ein Maß und folgt der Kette.
- Noch nicht drin: Ecken an Bögen (wartet auf den Löser). Körpermaße, Push/Pull rund und Skizzen per Fern siehe
  die beiden Abschnitte darunter bzw. darüber.

### Neu auf dem Weg zu 0.9 – Push/Pull rund und Körpermaße
- **Wand ziehen auch rund (O):** Bohrungen und Bolzen anklicken, Abstand oder **„Ø neu“** tippen; + = Material dazu, eine
  Bohrung wird also kleiner („Bohrung Ø 6 → 5“). Der Wandpfeil steht an runden Flächen radial an der Zeigerstelle; ein
  Punktfang setzt den Radius bis zu ihm. Volle Zylinder gehen in beiden Kernen, Senkungen/Fasen als Nachbarn, Kegel und
  Kugeln nur im Desktop-Kern (der WASM-Kern sagt „geht nur im Desktop-Kern“ – kein eigener OCCT-WASM-Bau).
- **Maß am Körper (Umschalt+M, Suche „Maß“):** zwei parallele Flächen (Abstand), eine Bohrung/einen Bolzen oder eine
  Kreiskante (Ø, **W** = Radius) anklicken, neuen Wert tippen – der Körper folgt per Push/Pull, ein Schritt
  „Maß 10 → 15 mm“. **W** wählt beim Abstand, welche Fläche wandert (zweite/erste/beide). Enter ohne Änderung legt das
  Maß nur an. Maße stehen als Maßlinie mit Zahl am Körper (live gemessen, Ansicht → Maße blendet sie aus); Zahl
  anklicken = ändern. Winkel und Kantenlängen sind nur Anzeige. Der Körper wird dabei flach (Erzeuger: lieber ⇧E).

### Neu in 0.8.9 – Live-Modus und Rezepte
Claude arbeitet jetzt sichtbar in deinem Fenster, und Teile lassen sich als Rezept mit benannten Maßen ändern.
**Live-Modus:** Du siehst einen violetten Zeiger „Claude“, der zum Werkzeug (oder zur Suche) fährt und die Zahlen in die Felder tippt.
Eine Leiste „Claude arbeitet: …“ zeigt die Schritte. Dort hältst du Claude an (Pause/Weiter), stoppst ihn, stellst das Tempo ein
und gehst mit ↶ „bis hier zurück“. Ein Klick oder eine Taste von dir pausiert automatisch; Esc bricht ab.
**Rezepte:** Ein Teil kennt seine Schritte und Maße. Du änderst einen Wert im Panel (Umschalt+E), Formwerk spielt neu ab.
Das Rezept-Regal in der rechten Spalte hebt Vorlagen auf.

- **Live-Modus (Details):** Arbeitet Claude in deinem Fenster, fährt ein violetter Zeiger „Claude“ zum Werkzeug (oder zur Suche),
  zeigt die Teile und tippt die Zahlen in die Felder; unten/oben in der Ansicht steht die Leiste „Claude arbeitet: …“ mit
  Pause/Weiter, Stopp, Tempo (Lernen · Normal · Schnell · Sofort), Zeiger an/aus und der Liste der Schritte (↶ „bis hier zurück“ als
  neuer Verlaufsschritt, „Alles zurück“ am Ende). Ein Klick oder eine Taste von dir hält Claude an („Pausiert – du bist dran“), bis du „Weiter“
  drückst; Esc bricht ab. Aus der unsichtbaren Instanz übergibt Claude ein Teil: Die Leiste fragt „In meine Szene einfügen · Als eigenes
  Projekt öffnen · Später“. Einstellungen `live`, CLI `formwerk-cli live`, MCP `formwerk_live`; Tests `npm run test:live`, `e2e/live.spec.ts`.
- **Rezepte (Details):** ein Teil als gespeicherter Stapel mit benannten Maßen (`formwerk_rezept`, `formwerk-cli rezept`). Claude legt
  es an oder nimmt es auf; du änderst die Werte im Panel (Umschalt+E) oder per MCP, Formwerk spielt die Schritte neu ab (Id,
  Name, Farbe, Lage bleiben; Fehler setzen alles zurück). Das **Rezept-Regal** (rechte Spalte bzw. Karte, in allen Anordnungen) zeigt
  die Rezepte des Projekts und die Vorlagen im Nutzerordner (`<userData>/rezepte/`). Bearbeitet man ein Rezept-Teil direkt, fragt die
  Leiste, ob der Schritt ins Rezept gehört. Ausdrücke in Zahlen: `${breite+2*wand}`. Hilfe: `formwerk_hilfe {thema: "rezepte"}`.

### Neu in 0.8.8 – Fern-Protokoll 2
Die Fernsteuerung (MCP für Claude/Codex) kann jetzt Geometrie ohne Klicks.
- **Neue Fern-Werkzeuge:** Befehle mit `parameter` in Welt-mm (Quader, Zylinder, Kugel, Kurven, Bohrung, Rundung/Fase,
  Verschieben/Drehen/Skalieren/Spiegeln mit Kopie, Muster, Schale, Ausschnitt), Erzeuger anlegen/lesen/setzen mit Schema,
  Topologie-Abfragen, Messen und Prüfbilder (Ortho, Kacheln, Schnitt).
- **Verlauf fern:** Schrittfolge lesen und zu einem Schritt springen (mit Stand-Prüfung; deine Eingaben haben Vorrang).
- **Rollen/Parameter:** stabile Flächennamen (z. B. `deckel-aussen`, `bohrung-1.wand`) überstehen Fase, Push/Pull,
  Boolean und Speichern; Fern-Läufe starten bei festen Standardwerten statt bei „zuletzt benutzt“.
- **Lineal/Speed-Lines:** das Randlineal prüft die Mindestabstände auch in Perspektive und blendet sich bei zu enger
  Teilung aus; die Speed-Lines beginnen neben dem Linealrand.
- **Kontrast:** gedämpfte Beschriftung ≥ 4,5:1 in allen Farbwelten. **Wortmarke** als Vektorbild (keine Schriftdatei).

### Neu in 0.8.7 – Design „Formwerk Richtungen“
Testversion: die Oberfläche nach dem Design „Formwerk Richtungen“. **Einstellungen → Aussehen & Bedienung** wählt
Anordnung und Farbwelt getrennt, ohne Neustart. Standard: **Werkstatt** in **Schwarz & Lavendel**.
- **Anordnungen:** *Werkstatt* (Menüband mit Reitern, Szenenbaum links, Eigenschaften rechts, Verlauf unten) · *Werkbank*
  (Modell randlos, alles schwebt als Inseln, Werkzeugleiste mit ausklappbarer Gruppe) · *Geführt* (Werkzeuge in
  Alltagssprache, große Suche „Was möchtest du machen?“, Fertige Teile, Hinweise am Modell) · *Klassisch* (wie 0.8).
- **Farbwelten:** Schwarz & Lavendel (neu, mit Speed-Lines und Graffiti-Logo), Violett, Hell, Schwarz & Orange, Schwarz & Rot; 3D-Fläche
  und Akzent wählbar.
- **Verlauf:** Marker ziehen oder Schritt anklicken = zurückspulen (wie Strg+Z bis dorthin); weiterarbeiten verwirft
  die späteren Schritte. Marker mit ←/→/Pos1/Ende.
- **Schnitt:** Regler rechts (oder Suche „Schnitt“): das Modell wird bei Höhe Z in mm aufgeschnitten, Innenansicht mit
  Schnittfläche; Export und Projekt bleiben ganz.
- **Hinweise** nur aus echten Prüfungen (verwaiste Merkmale, offenes Netz, ungültiger Körper); keine Druckerwörter.
- Der Schriftzug ist ein Vektorbild aus einer frei lizenzierten Schrift (`scripts/wortmarke-svg.py`); die Schriftdatei
  wird nicht mitgeliefert.

### Neu in 0.8.6 – Druckerfrei + Direktes Anfassen
Testversion auf dem Weg zu 0.9: Formwerk kennt keinen Drucker mehr – Maße gelten wie eingegeben, das Teil geht als
3MF/STL an den Slicer. Dafür fasst man Körper direkt an.

| Taste / Griff | Wirkung |
|---|---|
| **M** (im Quader/Rechteck) | über die Mitte aufziehen statt von der Ecke (wird gemerkt) |
| **Pfeil** über einer Fläche · **O** | Wand ziehen: Nachbarflächen und Bohrungen wachsen mit; ⇧ 0,1 mm, Strg frei, Klick = Wert tippen |
| **Maß-Etikett** anklicken | Breite/Tiefe/Höhe tippen (auch „40+5“); wächst um die Mitte, **Alt+Enter** = links/vorn bleibt, Höhe nach oben |
| **3**, Raute ziehen | Kante runden (Raster 0,5); **C** = Fase, **B** = wieder Rundung |
| Spiegeln · Muster · Schale | über die Leiste/Suche: Spiegeln macht eine **Kopie** (**K** = an Ort und Stelle, x/y/z oder Fläche); Muster linear/Kreis; Schale: offene Fläche anklicken, Wand tippen |
| **P** | Ausschnitt: Stelle anklicken, Enter – Stück 15 mm rechts daneben, in Einbaulage |
| **L** auf Netzkörper | Bohrung in eine importierte STL |
| **H** · **Alt+H** · **Strg+5** | Auswahl ausblenden · alles einblenden · Ortho/Perspektive |
| **Strg+E** | Export: **l** = Flach legen (Vorgabe aus), **n** = Feinheit (normal/fein/sehr fein) |

- **Ansicht ohne Druckbett:** unendliches Raster (1 Kästchen = 1 cm, weiter draußen 10 cm bzw. 1 m), Lineal oben und
  links in cm, Statusleiste „Raster 1 cm · Fang an · Strg = aus“.
- **Werkzeuge zur Auswahl:** Ohne laufenden Befehl zeigt die Befehlsleiste, was zur Auswahl passt, dazu „⌕ Suche“;
  links stehen nur die Bausteine. Einstellungen → Aussehen → Anordnung: „Getrennt“ (Standard) oder „Klassisch“ – die
  Grundlage für die Varianten aus „Formwerk Richtungen“.
- **Grundkörper parametrisch:** Quader, Zylinder und Kugel ändert ⇧E bzw. das Maß-Etikett.
- **Startwerte statt Profil:** Passungen und Zugaben sind normale Felder unter „Passung“/„Zugaben“ mit den Werten der
  0,4-mm-Düse (Loch +0,2, Spiel 0,2, Scharnier 0,3 …); „◇ Startwert“ setzt zurück. Gleicht der Slicer etwas schon aus
  (z. B. Lochkompensation), das Feld auf 0 stellen.
- **Alte Projekte (0.8):** Erzeuger übernehmen die Werte von damals (die Geometrie bleibt; Formmaße eines anderen
  Profils, etwa für eine 1,0-mm-Düse, stehen unter „aus 0.8 übernommen“), Haftohren werden gelöscht, Probestücke zu normalen
  Körpern. Die Meldung zählt das. Gespeichert wird im Projektformat 3 – 0.8 öffnet es nicht mehr.
- **Export:** Netzkörper gehen ohne Auswahl mit, offene Netze meldet er; Pausen und Farbwechsel stehen nur noch als
  Hinweis („Pause bei Z 7,6 mm“) in der Meldung. „Im Export“ in den Eigenschaften schaltet ein Teil aus.
- **Aus den Restpunkten 0.8:** Das Scharnier zeigt einen Anschlag als Punkt und warnt; eine verwaiste Inlay-Tasche
  lässt sich in den Eigenschaften neu platzieren; Meldungen gehen beim nächsten Befehl bzw. mit Esc weg.
- **Entfallen:** Druckerwahl, Schicht-Profile, das Eintragen gemessener Druckwerte samt Lochplatte, Probestücke
  (Gehäuse-Probe, Wellenprobe, Scharnier-Spielprobe, Inlay-Spielreihe, Bajonett-Probering), Haftohren, Druckprüfung
  samt Markierung, Schichtraster, Pausen und Slicer-Daten im 3MF, die alte Oberfläche 0.1 (`FORMWERK_UI=1`).
- Bekannt: Schräge Nachbarn beim Wand ziehen (z. B. eine Fase) gehen nur im Desktop-Kern; Schale „geschlossen“ und
  Muster „vereinen“ mit Netzkörpern gibt es noch nicht.

### Neu in 0.8.5 – Präzision Teil 1
Testversion auf dem Weg zu 0.9: genau fangen, auf Hilfsebenen zeichnen, exakt drehen und skalieren. **Strg** schaltet den
Fang ab (auch beim Ziehen), **⇧** ist fein.
- **Fangen:** Ecke □, Kantenmitte △, Kreis-/Lochmitte ○, Schnitt zweier Kanten oder Kurven × (exakt aus dem Kern; „≈“ =
  Näherung), auf der Kante ◇, auf der Fläche ▱, dazu das Raster in der Zeichenebene (ab ihrem Ursprung). Verdeckte Punkte
  fangen nicht. Am Zeiger stehen Symbol und Name, z. B. „Mitte · Kante von ‚Platte‘“.
- **Ausrichtungslinien:** Verweilt der Zeiger ¼ s auf einem Fangpunkt, merkt Formwerk ihn sich (kleines Kreuz, höchstens
  vier). Gestrichelte Linien in Achsfarbe führen von ihm und vom letzten Punkt weg („X von Ecke“), ihr Schnitt fängt auch.
- **Ziehen und G mit Fang:** Ein Körper wird an seiner Ecke gegriffen und landet genau auf der Zielecke, auch in der Höhe.
- **Konstruktionsebenen** (Leertaste → „ebene“): **Ebene versetzt** (Fläche, Ebene oder Bett anklicken, Versatz ziehen
  oder tippen), **Ebene mittig** (zwei Flächen) und **Ebene im Winkel** (gerade Kante anklicken, Winkel im 15°-Raster
  ziehen oder tippen, **F** = die andere Fläche). Ein Klick auf eine Ebene zeichnet auf ihr. Ebenen folgen ihrem Körper,
  fällt die Fläche weg, bleiben sie gestrichelt stehen („verwaist“). Doppelklick ändert, in den Eigenschaften gibt es
  „Neu anhängen“ und „Fixieren“ (danach bewegt das Gizmo sie). Ansicht → Ebenen blendet alle aus.
- **Drehen (R, Drehring) und Skalieren (S, Würfel):** Ziehen dreht im 15°-Raster, ⇧ fein in 1°-Schritten, Strg frei.
  Klick auf Ring oder Würfel öffnet das Feld („45⏎“, „90/4⏎“). x/y/z wechselt die Achse, **b** wählt den Drehpunkt per
  Fang. Ein Teil auf dem Bett bleibt beim Drehen um X/Y auf dem Bett, schon in der Vorschau. Skalieren geht nur
  gleichmäßig um die Mitte der Unterseite: Faktor („2“, „150%“) oder ein Maß („Breite 80“). Erzeuger sind danach gesperrt.
- **Einstellungen › Aussehen & Bedienung › Fang:** jede Art einzeln, Radius 6–30 px, Raster. Die Statusleiste zeigt
  „Fang: an · Strg = aus“.
- Noch nicht drin (0.9.0): Skizzen mit Bedingungen, Maße, Bögen, Trimmen, Push/Pull. H/Alt+H (Ausblenden) folgt.

### Neu in 0.8.0 – Werkzeugkasten
Neue Tasten: **K** Drehknopf · **⇧G** Gridfinity-Behälter · **T** Text · **J** Scharnier. Magnettaschen,
Bajonett und Vase kommen über die Leertaste. Alle Erzeuger lassen sich mit **⇧E** nachträglich ändern, Paare gemeinsam
(auch direkt nach dem Erzeugen, solange das ganze Paar gewählt ist). Ein Rückgängig nimmt jeweils den ganzen Schritt
zurück, Esc lässt nichts zurück.
- **Gridfinity (⇧G):** Behälter im 42-mm-Raster: Breite × Tiefe × Höhe (in u oder mm), Fächer per Regler, Stapelrand,
  Etikett-Leiste, Griffmulde und Magnete, normgenau und gleich in Drucklage. Die **Grundplatte** kommt über die Suche,
  aus Zellen oder aus dem Schubladenmaß, und lässt sich in Kacheln teilen (je Kachel ein Teil). Die
  Vorschau baut nativ bis 12 Zellen und 24 Fächer sofort. Darüber (und im WASM-Kern) zeigt sie nur den Umriss; **V**
  rechnet den Körper, Enter baut immer.
- **Drehknopf (K):** Knöpfe für Potis und Encoder (Welle D 6, Rändel 18 Z, Rändel 24 Z ¼ Zoll oder gemessen) mit Rippen,
  Zeiger und Mutter-Tasche, in Drucklage und auch als Serie; die Bohrungs-Zugabe ist ein Feld (Startwert 0,2).
- **Text (T):** Text als Körper in jeder installierten Schrift (TTF, OTF, TTC, WOFF/WOFF2, auch variable Schriften),
  erhaben oder graviert, frei mit Sockel oder auf einer gewählten ebenen Fläche. Mit Kerning, mehreren Zeilen,
  Ausrichtung und Kursiv.
- **Magnettaschen (Suche „Magnet“):** Taschen in einen vorhandenen Körper setzen, per Klick oder als vier Ecken. Größen
  6×2, 8×3, 10×3 (N52 oder N42) oder eigene. Arten: **eingeschlossen** (Druckpause, Magnet einlegen, weiter drucken), zum
  **Kleben** oder zum **Einpressen**, auf Wunsch mit Gegenstück am zweiten Körper (Spalt ≤ 5 mm). Info und
  Export-Meldung nennen die Pausenhöhe („Pause bei Z … mm“), die Pause setzt man im Slicer.
- **Bajonett (Suche „Bajonett“):** Hals und Deckel als Paar mit 2–4 Nasen. Einstellbar sind Ø, Höhe, Drehwinkel,
  Passung eng/normal/lose, Rast aus/sanft/fest, Drehrichtung, Flanke 45° oder flach, Rohr- oder Vollhals. Der Deckel liegt
  umgedreht daneben.
- **Scharnier (J):** zwei Körper über ein Kantenpaar verbinden, als Print-in-Place- oder Stiftscharnier. Zwei Kanten
  ergeben ein aufgeklapptes, eine deckungsgleiche Kante ein geschlossenes Scharnier. Mit **B** wird die Bewegung im
  Hintergrund geprüft (Winkelbereich und Mindestspalt, rund eine halbe Sekunde). Der Spalt ist ein Feld (Startwert 0,3).
- **Vase (Suche „Vase“):** Drehkörper aus Fuß, Bauch, Hals und Lippe (je ein Regler) plus Höhe und Ø, als Vollkörper für
  den Spiralvasenmodus im Slicer. Alle Regler auf 1 ergeben einen Zylinder.
- **Korrekturen:** Strg+S merkt sich den Stand vor dem Schreiben (ein Rückgängig während des Speicherns bleibt als
  ungespeichert sichtbar). Speichern per CLI/MCP legt jetzt auch die eingestellten Sicherungskopien an. Eine Inlay-Tasche
  im Gehäuse folgt dem Gehäuse, wenn sich dessen Maße ändern; findet sie keinen Halt mehr, meldet Formwerk sie als
  verwaist, statt sie still zu verlieren.
- **OpenCascade im Paket:** Das Linux-Paket bringt die OpenCascade-Bibliotheken (libTK*) selbst mit. Der native Kern läuft
  damit auch ohne installiertes OpenCascade.
- Alle Passmaße sind Startwerte – am besten mit einem Probedruck prüfen und bei Bedarf anpassen.

### Neu in 0.7.0
- **Steck-Inlays (I):** Region auf einer waagerechten Fläche → Tasche als Merkmal + passender Einleger in eigener Farbe,
  Fuge aus dem Spiel (Feld), Restboden geprüft; Einleger exportiert man wie jedes Teil (ausgewählt).
- **Alles zeigen** nimmt den Boden mit ins Bild, sobald etwas darauf liegt (Rand 1,4); **F** rahmt die Auswahl enger.
- **Netzkörper im Eigenschaften-Panel:** Maße, Dreiecke, Volumen, dicht/offen mit Zählern, Knöpfe Reparieren/Schneiden.
- **SVG/DXF-Export mit echten Bögen** (DXF ARC/CIRCLE/Bulge, SVG-Bögen); „je Objekt“ überschreibt nichts mehr still.
- **Import per MCP/CLI:** Werkzeug `formwerk_import`, `formwerk-cli import <pfad> [--einheit …]`.
- Intern (noch ohne Befehl): Gridfinity-Geometrie, Drehknopf-Planer; Gehäuse-Test braucht < 1 GB.

### Neu in 0.6.0 – das Fundament

Formwerk fühlt sich jetzt wie fertige Software an: Menüleiste, Startfenster, Einstellungen und Import/Export aller
gängigen Formate.

- **Menüleiste** oben: **Datei** (Neu, Öffnen, Zuletzt geöffnet, Speichern, Speichern unter, Importieren, Exportieren,
  Einstellungen, Beenden) · **Bearbeiten** (Rückgängig/Wiederholen mit Schrittnamen, Duplizieren, Löschen, Auswahl,
  Befehlssuche) · **Ansicht** (Standardansichten, Orthografisch, Alles/Auswahl zeigen, Raster, Leistungs-HUD,
  Vollbild) · **Hilfe** (Tastenkürzel, Protokoll öffnen, Über Formwerk).
- **Startfenster** beim Start und über Datei → Neu (Strg+N): links **Neu** (leere Szene, Vorlagen Gehäuse,
  Eurorack-Panel, Bild-Relief) und **Öffnen/Importieren**, rechts **Zuletzt geöffnet** mit Vorschaubild. Nach einem
  Absturz bietet es die Autosave-Sicherung an. Abschaltbar in den Einstellungen.
- **Einstellungen** als eigenes Fenster (Datei → Einstellungen, Strg+,): **Allgemein** (Einheit der Anzeige,
  Fang- und Winkelschritt, Autosave und Intervall, Sicherungskopien beim Speichern, Länge der Zuletzt-Liste,
  Startfenster) · **Aussehen & Bedienung** (Farbthema Midnight/Hell/Orange/Rot, Akzentfarbe, 3D-Hintergrund,
  Maus-Navigation) · **Tastenkürzel** (frei belegen mit Konfliktprüfung). Alles wirkt sofort.
- **Netzkörper**: STL, OBJ, 3MF & Co. kommen als eigene Objektart „Netz“ in die Szene (Gizmo und Ziehen,
  Boolesche Verknüpfung, Reparieren, Schneiden, Export). Beim Import werden Punkte verschweißt und kaputte Stellen gemeldet
  (entartete Dreiecke, innere Doppelflächen, nicht dicht).
- **Importieren** – per Ziehen aufs Fenster (auch mehrere Dateien), Datei → Importieren oder Strg+I. Je Datei ein
  kurzer Dialog wie in Blender (Einheit, Maßstab, Achse oben, auf den Boden, Ablage, Teile einzeln/zusammen; zeigt die
  entstehende Größe, z. B. „Ergibt 10 × 10 × 10 mm“), Enter übernimmt, die Wahl merkt sich Formwerk je Format.
  Je Datei **ein** Rückgängig-Schritt; kaputte Dateien bekommen eine Meldung, der Rest wird trotzdem eingefügt.

  | Art | Formate | wird zu |
  |---|---|---|
  | CAD | STEP/STP, IGES/IGS (nur Desktop), BREP | Körper (je Solid einer, voll bearbeitbar) |
  | Netze | STL (binär/ASCII), OBJ, 3MF (auch Bambu/Prusa), PLY, glTF/GLB, AMF, FBX | Netzkörper |
  | 2D | SVG (mm-genau nach CSS 96 dpi), DXF (Linien, Bögen, Polylinien mit Bulge, Splines, Blöcke, Einheit) | Kurven auf XY/XZ/YZ |
  | Bilder | PNG, JPG, WebP | Referenzbild (halbtransparent, maßstäblich) oder Bild-Relief |
  | OpenSCAD | .scad | wird mit OpenSCAD gerendert (3D → Netzkörper, 2D → Kurven) |

  Das Format erkennt Formwerk an Endung **und** Dateikopf (eine STL mit falscher Endung geht trotzdem, mit Hinweis).
  **OpenSCAD** muss installiert sein (`sudo pacman -S openscad`); fehlt es, sagt Formwerk das beim Import. Rendern
  dauert höchstens 5 Minuten und lässt sich mit Esc abbrechen.
- **Exportieren** (Datei → Exportieren, Strg+E): ein Dialog mit Format, Was (Auswahl/sichtbar/alle), Einheit,
  Flach legen, Feinheit und „je Objekt eine Datei“ (seit 0.8.6); die Wahl merkt sich Formwerk je Format.

  | Art | Formate |
  |---|---|
  | Netze für den Slicer | 3MF, STL, OBJ, PLY, AMF, GLB/glTF |
  | CAD | STEP, IGES (nur Desktop), BREP |
  | 2D | SVG, DXF (gewählte Kurven, ebene Fläche oder Schnitt mit einer gewählten Ebene) |
- **Terminal & MCP**: `datei.importieren` und `export.datei` können alle obigen Formate
  (`formwerk-cli import ~/Downloads/teil.stl`, `formwerk-cli export teil.obj`); Import-Optionen wie im Dialog
  (`einheit`, `massstab`, `achse`, `aufsBett`, `ablage`, `teile`, `ebene`, `bildBreite`), Export mit `einheit`.

### Neu in 0.5.1

- **Nachjustieren gleich nach dem Erzeugen**: Umschalt+E direkt nach einem Generator ersetzt dessen Schritt (ein
  Undo statt zwei, wie das „Letzte Operation“-Feld in Blender). Jeder andere Schritt dazwischen beendet das.
- Ruhige Befehlsleiste beim Ziehen, Zahlenfelder markieren beim Anklicken ihren Inhalt, Outliner-Klick auf die schon
  gewählte Zeile legt keinen leeren Rückgängig-Schritt mehr an. Der Kern räumt seinen Speicher früher auf.

### Neu in 0.5.0

- **Gehäuse** (`Gehäuse` in der Suche, Erzeuger-Art „gehaeuse“): Boden und Schraubdeckel aus Innenmaßen, 4 Dome mit
  Einschmelzmutter oder zum Eindrehen, Öffnungen, Lüftung und Platinen-Säulen. Die Teile stehen in Drucklage, der Deckel
  umgedreht daneben. **Umschalt+E** (oder „Parameter ändern“) ändert die Maße später in einem Schritt; ein Undo stellt
  beide Teile wieder her. Das Spiel Deckel ↔ Boden ist ein Feld (Startwert 0,2 je Seite).
- **Eurorack-Panel** (`Eurorack-Panel`): 3U-Frontplatte (Eurorack), Breite in TE, Klinken, Potis, LEDs und Schalter per
  Klick, Rippen, gleich in Drucklage.
- **Bild-Relief** (`relief.bild`): Foto oder Testbild als Schwarz-Weiß- oder Lithophan-Relief, Export als 3MF und STL in
  Drucklage. Für zwei Farben nennt die Meldung die Wechselhöhe; Vorschau unten links in der Ansicht.
- **Ziehen mit Vorschau**: Körper oder Gizmo-Griff ziehen zeigt eine Vorschau; Zahl tippen, **G** folgt der Maus,
  **Umschalt+D** dupliziert während des Ziehens, **c** macht eine Kopie.
- **Alles** (Pos1, erstes Teil, nach dem Laden) behält die Blickrichtung statt auf 90° einzurasten.
- **Bearbeiten:** Erzeuger-Teile zeigen Name und Kurzfassung; verwaiste Merkmale lassen sich löschen.

### Neu in 0.4.1

- **Hervorhebung und Umriss:** Hover und Auswahl tönen den ganzen Körper – im Flächen-/Kanten-Modus das Teil, das ein
  Klick wählen würde –, dazu ein Umriss (rot unter der Maus, grün gewählt), der auch hinter anderen Körpern zu sehen
  ist. Die Farben kommen aus dem Thema. `F` zeigt die Auswahl, `1` macht aus einer Flächen-/Kantenwahl die Wahl ihrer
  Körper, `D` legt die Auswahl auf den Boden. Die Größe in den
  Eigenschaften gilt in Weltlage (auch bei gedrehten Körpern exakt).
- **Regler-Panel** (rechte Spalte, Reiter „Befehl“): Nebensachen eines Befehls stehen dort in Abschnitten als Regler,
  Schalter, Text- und Dateifelder und wirken ohne Enter. Tippen in Textfeldern löst keine Tasten aus; Esc verwirft
  zuerst das Getippte, das zweite Esc bricht ab. Während „rechnet …“ bleiben Felder und Optionen stehen – ein Klick
  wartet auf die nächste Frage statt verloren zu gehen.
- **Speicher-Neustart des WASM-Kerns** (Windows bzw. WASM-Rückfall): Wird sein Speicher knapp (ab 1 GiB), startet
  Formwerk ihn zwischen zwei Befehlen frisch und nimmt alle Körper mit – die Szene bleibt, wie sie ist. Klappt das
  nicht, erscheint „Speicher knapp – speichern und neu starten“.
- **Erzeuger bearbeiten** (`⇧E`): Grundlage für die Generatoren ab 0.5 (Gehäuse, Drehknopf …) – ändert die Parameter
  eines erzeugten Teils in einem Schritt. In 0.4.1 gibt es noch keine Generatoren; bei normalen Körpern meldet der
  Befehl nur, dass sie nicht erzeugt sind.

### Neu in 0.4.0

- **STEP-Import** (`Strg+I` oder Leertaste → „import“/„step“): je Volumenkörper (Solid) der Datei ein Körper,
  benannt nach der Datei („halter“ bzw. „halter 1 … n“). Der Import liegt als Gruppe auf dem Boden – bei leerer
  Szene mittig, sonst 15 mm rechts neben dem Vorhandenen –, ist ausgewählt und ist **ein** Rückgängig-Schritt.
  Große Baugruppen zeigen den Fortschritt; Esc bricht ab. Kaputte Dateien oder STEPs nur aus Flächen werden mit
  Meldung abgelehnt, ohne dass sich etwas ändert. Per Fern: `datei.importieren {pfad}` bzw. `formwerk-cli import
  <pfad.step>`. Grenzen: Produktnamen aus dem STEP kommen noch nicht mit; Flächen, die der Kern nicht vernetzen
  kann, fehlen in der Ansicht (Körper bleibt sichtbar).

### Bohrung (L)

Normgerechte Löcher, deren Maße beim Druck passen sollen: Maß = Norm + Zugabe (Feld, Startwert +0,2 auf den Ø).

- **Bedienung** (alles in der Befehlsleiste): `L`, ebene Fläche anklicken – beliebig viele Stellen,
  alle im selben Körper; Klick auf ein gesetztes Loch oder `⌫` nimmt es weg. Zahl tippen = Sacklochtiefe. `Enter`
  bohrt alle Löcher als **einen** Rückgängig-Schritt („Bohrung 4× M3 Senkkopf“). Vorher ausgewählte Kreise werden
  zu Lochorten und verschwinden mit (Option „Kreise behalten“). Fang „Zentrum“ auf ein vorhandenes Loch setzt dort
  an – so lässt sich eine Senkung nachträglich bohren.
- **Optionen** (Taste = nächste Option, ⇧+Taste = vorige): `G` Größe M2 … M8 · `T` Typ · `P` Passung Fein/Mittel/Grob
  (ISO 273) bzw. `A` Gewinde schneiden/eindrehen · `D` Ende: durch die Wand / durch alles / Tiefe · rechte Spalte:
  `U` Seite (Kopf, Mutter bzw. Einsatz hier oder gegenüber) · `N` Mutterfalle zum Kopf · `M` Mutterform · `O` Tropfen
  · `S` Opferschicht · `K` Kreise. Die letzte Wahl bleibt gemerkt, die Tiefe nicht (jeder Start bohrt durch).
- **Typen:**

| Typ | Norm (Maße in der Info rechts) |
|---|---|
| Durchgang | ISO 273 fein/mittel/grob |
| Zylinderkopf · Linsenkopf | ISO 4762 · ISO 7380-1 (M2/M2,5 Herstellerwert), Senkung DIN 974-1 |
| Senkkopf | ISO 10642, 90°-Kegelsenkung nach DIN 74 |
| Mutterfalle | Sechskant für ISO 4032 bzw. flach ISO 4035, hier oder gegenüber |
| Einschmelzmutter | ruthex Standard (M3: Loch 4,0, Tasche Länge + 0,8 mm), 45°-Einführfase |
| Gewinde | Kernloch ISO 2306 zum Schneiden oder Eindrehloch für Schrauben direkt ins Plastik |

- **Druckhilfen:** Tropfenform bei Achsen flacher als 45° (Spitze nach oben), Opferschicht über Taschen, die zum
  Boden zeigen (nach dem Druck durchstechen). Druckrichtung ist in v1 die Szenen-Z – wird das Teil später gedreht,
  stimmen Tropfen und Opferschicht nicht mehr.
- **Zugaben = Startwerte** der 0,4-mm-Düse (`src/daten/startwerte.ts`), im Regler-Panel unter „Zugaben“ änderbar;
  „◇ Startwert“ setzt zurück. Gleicht der Slicer Löcher selbst aus, die Zugabe auf 0 stellen.
- **Grenzen v1:** nur ebene Flächen, ein Körper je Durchgang, keine ungleichmäßig skalierten Körper, nicht
  nachträglich bearbeitbar (Rückgängig und neu bohren).

Aufbau 2.0: `src/kern2/` (Protokoll v2, Client, WASM-Adapter), `../native` (fwkern), `electron/kernprozess.cjs`
(Kern im utilityProcess), `src/befehle/` (Rahmen, Register, Tasten), `src/werkzeuge/`, `src/szene/` (Szene-DB,
Snapshot-Undo), `src/app/` (Zustand, Regionen, Ansicht 2.0, Oberfläche), `src/daten/` (Startwerte, Migration alter
Projekte, Ablage, Exporteinheiten, Normteile, Einbauteile), `src/export/` (Formate, Hinweise), `src/geometrie/`
(Kontur2D: Umrisse vereinen/versetzen → hochziehen).
Tests: `npm run test:alle` (enthält `typecheck`, den Kern-Vertrag direkt und über den Worker auf WASM und fwkern),
`npm run vertrag:nativ`, `npm run e2e`.

## Terminal & MCP (Fernsteuerung)

Das ausführliche Handbuch dazu ist [Fernsteuerung: Terminal und MCP](../docs/fernsteuerung.md); hier der Überblick.

Formwerk lässt sich vom Terminal und von KI-Agenten (Claude Code, Codex) steuern – wie Blender per MCP, aber
ohne Code-Ausführen: Jeder Befehl der Befehlssuche läuft über dieselben Fragen wie mit Maus und Tastatur, dazu
Szene lesen, Flächen/Kanten finden, Rückgängig, Speichern, Export und Bilder der Ansicht. Die App öffnet dafür
einen Unix-Socket nur für dein Konto (`$XDG_RUNTIME_DIR/formwerk/fern.sock`, Rechte 0600, kein Netzwerk-Port);
`FORMWERK_FERN=0` schaltet das ab.

**Wo läuft es?** Standard ist **andocken**: Claude arbeitet in deinem offenen Fenster, du siehst live zu, Esc bricht
ab, und deine Eingaben haben Vorrang. Läuft keins, startet Formwerk sichtbar und bleibt danach offen. Auf Wunsch
**unsichtbar**: eine eigene Instanz ohne Fenster (eigener Nutzerordner, eigener Socket), die mit dem Aufrufer endet.
Ungespeichertes geht dabei verloren; nur der MCP-Server sichert es beim Ende seiner Sitzung unter
`~/.local/state/formwerk/unsichtbar-sicherung/` (die letzten zehn). Sie beendet sich auch selbst, 10 s nachdem ihr letzter Client gegangen ist.

```bash
# Repo (Node ≥ 23.6 führt TypeScript direkt aus)
npm run fern -- status                      # = node scripts/formwerk-cli.ts status
npm run build:fern                          # Bündel dist-fern/formwerk-cli.mjs (ohne node_modules lauffähig)
# Paket (pacman): läuft mit dem Node im Formwerk-Programm, ohne System-Node
/opt/Formwerk/resources/fern/formwerk-cli status
ln -s /opt/Formwerk/resources/fern/formwerk-cli ~/.local/bin/formwerk-cli   # einmalig, dann nur noch „formwerk-cli“
```

```bash
formwerk-cli befehle quader                          # Befehle mit Antwortfolge und Beispielen
formwerk-cli befehl koerper.quader @0,0,0 "60 40" 5  # Quader 60 × 40 × 5 mm auf dem Boden
formwerk-cli befehl koerper.quader --offen           # offen lassen, Antworten Zeile für Zeile (leer/Strg-D = Abbruch)
formwerk-cli teile o1 kante --z 5                    # obere Kanten finden (wählt nicht aus; nennt Tags und fertige Bezüge)
formwerk-cli befehl bearbeiten.rundung 2 --teil o1:kante:7,9   # … und mit 2 mm runden
formwerk-cli bild pruefen.png --ansicht raster       # iso/vorne/oben/rechts in einem Bild
formwerk-cli export stl teil.stl                     # für den Slicer
formwerk-cli import ~/teile/halter.step              # STEP einlesen: je Solid ein Körper rechts der Szene
formwerk-cli undo                                    # Rückgängig
formwerk-cli stapel halter.json                      # viele Schritte als EIN Verlaufsschritt (Fehler → alles zurück)
formwerk-cli objekt Platte --ausrichten z=min,x=mitte,y=mitte   # auf die Grundebene, mittig
formwerk-cli verlauf liste                           # Verlauf mit Quelle (du oder Fern) und Stand
formwerk-cli szene --seit 1830                       # was sich seit Stand 1830 geändert hat – und wer
formwerk-cli warten --arten stand --max 30           # bis du etwas änderst (statt pollen)
formwerk-cli --json szene | jq '.objekte[].name'     # rohes Ergebnis
formwerk-cli starten --unsichtbar                    # eigene Instanz bis Strg-C (Socket wird angezeigt)
formwerk-cli liste                                   # laufende Instanzen (sichtbar/unsichtbar) mit Socket
formwerk-cli einrichten                              # MCP-Eintrag für Claude Code/Codex anzeigen (ändert nichts)
formwerk-cli hilfe                                   # alle Unterbefehle
```

**Befehle per Fern** (`befehl.*`): `befehl.ausfuehren {id, antworten, auswahl?}` spielt die Antworten der Reihe nach
in denselben Befehl, den du mit Maus und Tastatur bedienst – alles oder nichts: passt eine Antwort nicht oder lehnt
der Befehl sie ab (Lochort neben dem Körper), wird abgebrochen und nichts geändert. Mit `offenLassen` bleibt der
Befehl an der offenen Frage stehen; `befehl.anforderung` liest sie (Felder, Gruppen mit Optionen, Info mit den
fertigen Maßen), `befehl.antworten` geht weiter, `befehl.abbrechen` beendet ihn; nach der Frist (300 s) oder wenn die
Verbindung geht, bricht er von selbst ab. Du siehst in der Befehlsleiste „⌁ ferngesteuert von claude-code“,
kannst die Ansicht weiter drehen und brichst mit Esc ab; Tippen und Klicks beantworten den Fernbefehl nicht, und
läuft schon ein Befehl von dir, kommt `belegt`. Jeder Befehl bringt in `befehle.liste` seine Skript-Hilfe mit
(Ablauf, Hinweise, Beispiele) – jedes Beispiel läuft als Test (`npm run test:fern-befehle`).

```bash
# Bohrung per CLI: Platte 20 × 20 × 10, dann ein M3-Senkkopf mitten in die Oberseite – „@x,y,z“ ohne Objekt:
# Formwerk sucht die ebene Körperfläche unter dem Punkt (oder genau: „@10,10,10|<objekt>|<tag>“ aus teile.suchen)
formwerk-cli befehl koerper.quader @0,0,0 "20 20" 10
formwerk-cli befehl koerper.bohrung groesse=M3 typ=senkkopf @10,10,10 fertig
formwerk-cli befehl koerper.bohrung groesse=M3 typ=einschmelz @5,5,10 8   # Einschmelzmutter, Sackloch 8 mm
formwerk-cli befehle bohrung                                               # Ablauf, Gruppen, getestete Beispiele
formwerk-cli befehl koerper.bohrung --offen      # Zeile für Zeile; jede Antwort zeigt die Frage samt Maßen
```

Die Bohrung merkt sich die letzte Wahl (auch deine Klicks) – darum Größe und Typ (und was sonst zählt) immer
ausdrücklich setzen. Ein Ort daneben endet mit `antwort_passt_nicht` und dem Grund („Daneben – …“), nie mit einem
still fehlenden Loch.

**Stapel, Objekt, Verlauf, Ereignisse:** `stapel.ausfuehren {schritte}` führt Befehle, Objekt-Änderungen,
Erzeuger (anlegen/setzen) und Prüfungen (`pruefe {objekt, min, max, volumen}`) als **einen** Verlaufsschritt aus;
`als: "$x"` vergibt Aliase für spätere Schritte (im MCP für die ganze Sitzung). Scheitert ein Schritt oder eine
Prüfung, geht alles genau zurück (`stapel_fehler` mit Index, Ist und Soll) – nie über deine eigenen Schritte hinweg.
`pruefen: true` ist ein Probelauf (auch an `befehl.ausfuehren` und `erzeuger.setzen`). `objekt.aendern` setzt Name,
Sichtbarkeit, Sperre, Farbe, Gruppe, Platzierung, richtet aus und versetzt oder entfernt Merkmale. Der Verlauf kennt
je Schritt Quelle (du oder Client), Zeit und Stand (`verlauf.liste`), Marken (`verlauf.marke`/`zuruecksetzen`)
und `rueckgaengig {bis}`; die letzten 30 Schritte (≤ 64 MB) wandern beim Speichern mit ins Projekt
(`Formwerk/verlauf.json`, Einstellung `verlaufImProjekt`). `ereignisse.warten` hält einen Aufruf, bis etwas geschieht
(`szene.lesen {seit}` zeigt dann die Änderungen); lange Aufrufe melden Fortschritt (`$/fortschritt`, im MCP
`notifications/progress`). Dazu `projekt.einfuegen`, `projekt.zuletzt`, `projekt.wiederherstellen` und beim Export
`umfang`, `jeObjekt` (je Teil eine Datei neben dem Pfad).

Antworten in Kurzschrift: `@x,y,z` Punkt (mm) · `"40 20"` Zahlen für die Felder · `_` Feld leer · `x|y|z` Achse ·
`gruppe=wert` oder Optionsname · `fertig`. Fehlt eine Antwort, wird abgebrochen (nichts geändert), und die Meldung
nennt die offene Frage samt passender Kurzschrift. Ein offener Befehl gehört der Verbindung, die ihn gestartet hat,
und endet mit ihr – darum gibt es in der CLI kein eigenes „antworten“, sondern `befehl … --offen`, das die Verbindung
hält und weitere Antworten von stdin liest (auch per Pipe). Exit-Codes: 0 ok · 1 Fehler der App · 2 Aufruf falsch ·
3 keine App · 4 Zeitlimit · 130 mit Strg-C bzw. offen abgebrochen.

**MCP einrichten** (`formwerk-cli mcp` ist der MCP-Server über stdio; Fern-Protokoll 3, druckerfrei; alle Werkzeuge in
[MCP-Werkzeuge](../docs/fernsteuerung.md#mcp-werkzeuge)). Werkzeuge: `formwerk_app` (verbinden/starten,
beenden, Fenster), `_status`, `_hilfe`, `_befehle`, `_szene`, `_objekt_info`, `_teile_suchen`, `_bild`,
`_meldungen`, `_warten`, `_befehl`, `_befehl_antworten`, `_stapel`, `_objekt`, `_auswahl`, `_erzeuger`, `_verlauf`,
`_projekt`, `_import`, `_export`, `_ansicht`, `_messen`, `_kollisionen`, `_rezept`, `_live` (zusammen 25) – dazu Ressourcen (`formwerk://anleitung`, `…/hilfe/{thema}`, `…/befehle`, `…/befehl/{id}`, `…/szene`,
`…/objekt/{id}`) und Prompts (`bauen`, `aendern`, `vorfuehren`, `pruefen`). Antworten sind kurz (Zeile 1 für
Menschen, dann JSON und structuredContent; Objekte mit Hülle und Volumen, Seiten statt langer Listen), Fehler kommen
in drei Teilen mit genau einem nächsten Schritt. Lesende Werkzeuge verbinden nur, starten nie; die Werkzeugliste
folgt den Methoden der laufenden App (Sidecar, `tools/list_changed`). `FORMWERK_MCP_PROTOKOLL=<datei>` schreibt je
Aufruf eine Messzeile (JSONL).
Nicht automatisch eingetragen – einmal von Hand; `formwerk-cli einrichten [--unsichtbar] [--entwicklung]
[--erlauben]` zeigt die passenden Befehle für genau die Installation, aus der es aufgerufen wird (mit
`--entwicklung` einen zweiten Eintrag `formwerk-dev` aus dem Repo, mit `--erlauben` Allow-Regeln für die lesenden
Werkzeuge):

```bash
# Claude Code (für alle Projekte); lange Befehle: MCP_TOOL_TIMEOUT=960000 in der Umgebung von Claude Code
claude mcp add formwerk --scope user -- /opt/Formwerk/resources/fern/formwerk-cli mcp
# … oder aus dem Repo:
claude mcp add formwerk --scope user -- node <repo>/formwerk/scripts/formwerk-cli.ts mcp
# unsichtbar statt andocken: zusätzlich  -e FORMWERK_START=unsichtbar
```

```toml
# Codex: ~/.codex/config.toml
[mcp_servers.formwerk]
command = "/opt/Formwerk/resources/fern/formwerk-cli"   # oder "node" mit args = [".../formwerk/scripts/formwerk-cli.ts", "mcp"]
args = ["mcp"]
# Codex gibt MCP-Servern nur HOME, PATH, USER, LANG … mit – ohne diese fände er dein Fenster nicht
# (Socket unter $XDG_RUNTIME_DIR) und könnte Formwerk nicht sichtbar starten:
env_vars = ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_STATE_HOME", "DBUS_SESSION_BUS_ADDRESS"]
startup_timeout_sec = 60     # erster Start inkl. Geometriekern
tool_timeout_sec = 960       # Befehle und Stapel dürfen bis 900 s laufen

[mcp_servers.formwerk.env]
FORMWERK_START = "andocken"  # oder "unsichtbar" bzw. "nie" (nur verbinden)
```

| Umgebung | Wirkung |
|---|---|
| `FORMWERK_START` | `andocken` (Standard) · `unsichtbar` · `nie` – wie CLI `--start`. Mit `nie` startet der MCP-Server gar nichts, auch nicht auf Wunsch des Modells (`formwerk_app` verbindet dann nur) |
| `FORMWERK_APP` | Programm zum Starten: Pfad, AppImage, Repo-Ordner `formwerk/` oder `entwicklung` (sonst: Repo, Paket neben dem Bündel, `formwerk` im PATH) |
| `FORMWERK_FERN_SOCKET` | genau diesen Socket nutzen (CLI `--socket`); die App bindet dort, wenn sie so gestartet wird. Für `unsichtbar` muss er frei sein und darf nicht der Standard-Socket sein |
| `FORMWERK_DIST` | anderer Build-Ordner beim Start aus dem Repo |

Der MCP-Server trennt sich nach 60 s ohne Aufruf von deinem Fenster (die App erlaubt 8 Verbindungen und zeigt
sonst dauerhaft „ferngesteuert“) und verbindet beim nächsten Aufruf neu; eine eigene unsichtbare Instanz bleibt
verbunden. Deren Nutzerordner (`~/.local/state/formwerk/unsichtbar/`) räumt jeder unsichtbare Start auf, wenn der
startende Client hart beendet wurde.

AppImage: Das Bündel steckt in `resources/fern/`. Mit System-Node: `./Formwerk-*.AppImage --appimage-extract
'resources/fern/*'`, den Ordner `squashfs-root/resources/fern` z. B. nach `~/.local/share/formwerk/fern` legen
und `FORMWERK_APP=<Pfad zum AppImage> node ~/.local/share/formwerk/fern/formwerk-cli.mjs …` aufrufen.
Aufbau: `src/fern/protokoll.ts` (Vertrag), `electron/fern/` (Socket im Hauptprozess), `src/fern/client.ts`,
`starten.ts`, `mcp.ts`, `scripts/formwerk-cli.ts`, die Fern-Befehle in `src/fern/methoden-befehl.ts` mit den
Skript-Hilfen in `src/befehle/skript.ts`; Tests `npm run test:fern-server`, `test:fern-client`, `test:fern-befehle`
(WASM, `:nativ` mit fwkern) und `e2e/fern.spec.ts`.

## Starten

```bash
npm run dev        # Desktop-Fenster mit Hot Reload
npm run web        # nur im Browser (http://localhost:5173), Dateien per Download, ohne Zell-Plugins (alle mitgelieferten)
npm run start      # Build + Electron wie ausgeliefert
npm run paket      # Linux: AppImage + pacman-Paket nach release/
npm run paket:win  # Windows-Installer (NSIS, über Wine) nach release/
npm run pakete     # alles auf einmal
npm run test:alle  # Typprüfung + alle Node-Tests (Vertrag, Worker, Befehle, Werkzeuge, Erzeuger, Import, Export, Migration, Fern …)
npm run e2e        # Build + Playwright gegen die echte Electron-App
```

Einzelne Abnahmen laufen über Playwright, nach einer Änderung an `src/` vorher mit `node node_modules/vite/bin/vite.js build`:
`node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.ts e2e/anfaenger.spec.ts` (frischer Start bis zur
gespeicherten Box mit Loch) und `… e2e/anleitungen.spec.ts` (alle 16 Anleitungen). Für den nativen Kern liegt der Pfad
des Addons in `FW_ADDON_PATH`.

## Installieren

Einfachster Weg (Arch Linux und Ableger, KDE oder GNOME): **`Formwerk-Setup-<version>.run`** – eine Datei, selbstentpackend.

```bash
sh Formwerk-Setup-<version>.run          # Dialoge (kdialog unter KDE, sonst zenity, ohne Bildschirm im Terminal)
sh Formwerk-Setup-<version>.run --still  # unbeaufsichtigt „Für mich“ (--art system für pacman, --starten)
formwerk-deinstallieren                  # bzw. Startmenü „Formwerk deinstallieren“ oder Setup --deinstallieren
```

- Ablauf: Willkommen (nennt eine schon installierte Version) → Lizenzhinweise → Installationsart → Fertig mit
  „Formwerk jetzt starten“. Vor allem anderen kopiert das Setup seine Nutzlast in eine private Datei, prüft dort Größe
  und SHA-256 und die Liste (nur normale Dateien und Ordner unter `nutzlast/`, keine absoluten Pfade, kein `..`, keine
  Links/Geräte) und entpackt erst dann, ohne Besitzer und Rechte aus dem Archiv – eine beschädigte oder abgeschnittene
  Datei wird abgelehnt (Rückgabe 3), es wird nichts installiert. `--pruefen` prüft nur. Grenze: die Prüfsumme steht im
  selben Kopf, sie erkennt Beschädigung, keine absichtliche Änderung (dafür bräuchte es eine Signatur). Platzbedarf im
  Temp-Ordner kurz etwa doppelte Nutzlast (~620 MB).
- `installation.txt` wird während der Installation fortlaufend geschrieben (jede Datei, bevor sie entsteht): bricht
  das Setup mittendrin ab (Platz, Strg+C), entfernt `formwerk-deinstallieren` trotzdem alles Abgelegte.
- **Für mich** (Vorgabe, ohne Passwort): AppImage nach `~/.local/opt/Formwerk/`, Starter `~/.local/bin/formwerk`,
  `formwerk-cli` (läuft mit dem Node im AppImage) und `formwerk-deinstallieren`, Startmenü-Eintrag, Icons (hicolor),
  „Öffnen mit Formwerk“ für Projekte (`.3mf`, `model/3mf`). `installation.txt` im Programmordner listet jede Datei;
  Deinstallieren entfernt genau diese und leere Ordner, die das Setup angelegt hat. **Einstellungen**
  (`~/.config/Formwerk`) und Projekte bleiben immer. Ohne FUSE (libfuse2) startet der Starter das AppImage entpackt.
- **Systemweit:** das mitgelieferte pacman-Paket nach `/opt/Formwerk` – erst nach ausdrücklicher Bestätigung ruft
  das Setup `pkexec pacman -U --noconfirm …` auf, das Passwort fragt Polkit. Eine Installation „Für mich“ wird danach
  entfernt (sie würde den systemweiten Startmenü-Eintrag verdecken). Still nur mit `--art system`. Gegen Tausch
  während der Passwortabfrage: pkexec startet ein festes Skript (`/bin/sh -c …`, Paketpfad und Soll-Prüfsumme als
  Argumente), das als root das Paket in einen frischen root-eigenen Ordner kopiert, dort SHA-256 prüft und genau diese
  Kopie mit `pacman -U` installiert (gleiches Skript im Updater). Das Release-Setup enthält keine Testhaken
  (`FORMWERK_SETUP_*` nur in Test-Builds).
- **Upgrade:** einfach das neue Setup starten – es erkennt die alte Version (aus `installation.txt` bzw. der
  pacman-Datenbank), ersetzt die Dateien, entfernt Weggefallenes. Eine ältere Version über eine neuere nur nach
  Rückfrage bzw. mit `--erzwingen`.
- **Updates in der App** (Hilfe → Nach Updates suchen): bei „Für mich“ ersetzt Formwerk das AppImage selbst, ohne
  Passwort (siehe unten); bei pacman wie bisher über Polkit.
- Bauen: **`npm run release -- --neu "…" [--ersetzt 0.96]`** (`scripts/release.mjs`) baut AppImage + pacman (ohne
  `build:kern`, wenn `../native/build` ein Symlink ist), dann **`npm run setup`**
  (`scripts/setup-bauen.mjs`, Kopf `scripts/setup/formwerk-setup.sh` + tar-Nutzlast) und legt alles mit
  `SHA256SUMS` + `NEU.txt` im Archivordner ab (`--archiv <ordner>`, `--ohne-bau`, `--ohne-archiv`). Tests:
  `npm run test:installer` (temporäres HOME, Dialog- und pkexec-Attrappen; `-- --echt` zusätzlich mit dem gebauten
  AppImage).

**Projekt öffnen per Befehlszeile oder Doppelklick:** `formwerk teil.3mf` öffnet das Projekt beim Start; läuft
Formwerk schon, holt ein zweiter Start (`formwerk andere.3mf`, Doppelklick im Dateimanager) das Fenster nach vorn und
öffnet die Datei dort – mit der gewohnten Nachfrage bei Ungespeichertem. Der Hauptprozess prüft den Pfad (existiert,
normale Datei, Endung `.3mf`, kein Symlink; relativ zum Arbeitsordner des Aufrufs), Ungültiges gibt eine Meldung
(`electron/startdatei.cjs`, `src/app/startprojekt.ts`; Tests `npm run test:startdatei`, `e2e/startprojekt.spec.ts`).
Ist die Datei kein Formwerk-Projekt (eine 3MF aus dem Slicer, ohne `Metadata/formwerk.json`), holt Formwerk sie wie
**Datei → Importieren** in ein neues Projekt (ebenfalls mit Nachfrage bei Ungespeichertem).

**Standardprogramm für .3mf:** Der Desktop-Eintrag des Setups bietet Formwerk für `model/3mf` an (`Exec=… %F`), setzt
aber keinen Standard und ändert keine `mimeapps.list`. Mit `InitialPreference=0` steht Formwerk unter KDE hinter den
Slicern (die haben 1) – Doppelklick öffnet weiter den Slicer, Formwerk steht unter „Öffnen mit“. Grenze: GTK/GLib-
Programme (GNOME, `gio open`) kennen `InitialPreference` nicht und nehmen ohne festgelegten Standard den Eintrag aus
`~/.local/share/applications` zuerst – dort kann Formwerk vorn landen; dann einmal den Slicer festlegen
(`xdg-mime default <slicer>.desktop model/3mf`). Formwerk als Standard setzen: KDE **Systemeinstellungen →
Anwendungen → Dateizuordnungen → model → 3mf**, Formwerk nach oben schieben; oder im Dateimanager Rechtsklick → Öffnen
mit → Formwerk → „Immer“; oder `xdg-mime default formwerk.desktop model/3mf`.

Ohne Setup, direkt mit pacman:

```bash
sudo pacman -U release/formwerk-<version>-x86_64.pacman   # → /opt/Formwerk, Startmenü, Befehl „formwerk“
sudo pacman -R formwerk
```

Windows: `release/Formwerk-Setup-<version>.exe` (Installer mit Ordnerwahl, Desktop- und Startmenü-Verknüpfung).
Er ist nicht signiert – Windows SmartScreen warnt, „Weitere Informationen → Trotzdem ausführen“. Auf Windows ungetestet.

Fehler der Oberfläche landen in `~/.config/Formwerk/formwerk.log` (Hilfe → Protokoll öffnen).

## Updates und Projektformat (0.96)

**Auto-Updater** (`electron/updater.cjs`, Oberfläche `src/app/update.ts`, `src/app/ui/UpdateHinweis.tsx`):
- **Quelle** ist ein Ordner mit je einem Unterordner pro Version, etwa `Formwerk 0.96/` mit
  `formwerk-0.96-x86_64.pacman`, `Formwerk-0.96.AppImage`, `installieren.sh`, **`SHA256SUMS`** und optional `NEU.txt`
  (so legt ihn `npm run archiv` an, siehe unten). Eine Vorgabe gibt es nicht: unter **Einstellungen → Allgemein →
  Updates** steht zunächst „Kein Ordner gewählt“ mit **Ändern …** (nativer Ordner-Dialog); ist einer gewählt, führt
  **Zurücksetzen** wieder auf „kein Ordner“. Dazu „Beim Start suchen“ (an/aus) und „Jetzt suchen“. Den Ordner hält nur
  der Hauptprozess (`~/.config/Formwerk/updater.json`) – die Oberfläche kann ihm keinen Pfad unterschieben.
- **Suchen** nur mit gewähltem Ordner: ohne sucht Formwerk nicht, auch nicht beim Start, und **Nach Updates suchen**
  meldet „Kein Update-Ordner gewählt“. Beim Start still (nach ein paar Sekunden; nichts Neues oder ein Fehler zeigt
  nichts, Fehler landen im Protokoll), sonst über **Hilfe → Nach Updates suchen …** bzw. die Befehlssuche („update“).
  Verglichen wird wie 0.9.2 < 0.95 < 0.95.1 < 0.96 < 1.0 (fehlende Stellen zählen als 0); die Version kommt aus dem
  Paketnamen, Ordner wie „Formwerk 0.8.6 Raster-Fix“ zählen mit, Symlinks und Ordner ohne Paket nicht. Ist die laufende
  Version nicht vergleichbar (Suffix wie „0.96.0-beta“), bietet Formwerk nichts an.
- **Hinweis** unten rechts: „Formwerk X verfügbar – Neu: …“ (Text aus `NEU.txt`, sonst ab „Neu:“ aus dem Kopf von
  `installieren.sh`) mit **Installieren …**, **Überspringen** (beim Start kein Hinweis mehr für genau diese Version,
  zurücknehmbar in den Einstellungen) und **×** (später).
- **Installieren nur auf Klick** und nach dem Bestätigungsdialog. Dann: Ungespeichertes klären (Speichern / Nicht
  speichern / Abbrechen), das Paket in einen frischen Ordner unter `~/.config/Formwerk/update/` kopieren und **beim
  Kopieren SHA-256 bilden** – fehlt `SHA256SUMS`, fehlt der Eintrag oder weicht die Summe ab: Abbruch mit Meldung, nichts
  wird installiert. Dann liest `pacman -Qip` (ohne root) das Paket selbst: Name `formwerk`, Version wie erwartet und
  neuer als die laufende (kein Downgrade), sonst Abbruch. Danach fragt ein **nativer Dialog des Hauptprozesses** (Version,
  Ordner, SHA-256; Vorgabe „Abbrechen“) – ein Klick in der Oberfläche allein reicht nicht. Erst dann
  `/usr/bin/pkexec /bin/sh -c <festes Skript> formwerk-update <kopie> <sha256> /usr/bin/pacman` als Argumentliste: als
  root wird die Kopie in einen frischen root-eigenen Ordner kopiert, dort gegen die Prüfsumme geprüft und genau diese
  Datei mit `pacman -U --noconfirm` installiert – getauscht während der Passwortabfrage: Abbruch, nichts installiert. Das
  Passwort fragt **Polkit** selbst ab, Formwerk sieht es nie. Kein Zeitlimit (ein Abbruch träfe nur pkexec, nicht pacman); 126
  (Passwortabfrage abgebrochen) und 127 (kein Polkit-Agent) werden getrennt gemeldet. Danach „Formwerk neu starten“
  (über das normale Schließen). Die Oberfläche nennt dem Hauptprozess nur Version und Ordnernamen; er sucht selbst noch
  einmal. Liegengebliebene Kopien (`update/paket-*`) räumt der nächste Start weg, außer pacman läuft gerade.
- **Grenzen (bewusst):** `SHA256SUMS` liegt neben dem Paket und sichert Unversehrtheit, nicht Herkunft – eine Signatur
  (etwa GPG) prüft Formwerk nicht. Die Quelle ist ein Ordner, den der Nutzer selbst wählt, kein Server: wer dort
  schreiben kann, kann auch `SHA256SUMS` neu schreiben. Ein Ordner, in den nur das eigene Konto schreibt, hat also
  dasselbe Vertrauen wie dieses Konto; einer, in den auch andere schreiben dürfen, taugt nicht als Quelle. Bei „Für
  mich“ wird die AppImage-Kopie nach dem Dialog und direkt vor dem Einsetzen noch einmal gehasht; dazwischen bleibt ein
  Fenster von Millisekunden, in dem ein Programm des Nutzers die Datei im eigenen Ordner tauschen könnte – es könnte
  ebenso direkt `Formwerk.AppImage` ersetzen, also kein Rechtegewinn.
- Automatisch installiert wird die gepackte App unter `/opt/Formwerk` (pacman) und die **Installation „Für mich“**
  aus dem Setup (`~/.local/opt/Formwerk/Formwerk.AppImage` mit `installation.txt` daneben): dort ohne pkexec –
  `Formwerk-<v>.AppImage` aus dem Versionsordner neben das laufende kopieren und dabei gegen `SHA256SUMS` hashen
  (Version aus dem Dateinamen muss neuer sein), nativer Bestätigungsdialog, dann aus der geprüften Kopie
  `formwerk.desktop` (`X-AppImage-Version` muss stimmen) und das CLI-Bündel lesen (`--appimage-extract`, ohne FUSE),
  AppImage per `rename` ersetzen (davor erneut gehasht), erst danach das CLI-Bündel, `installation.txt` nachziehen;
  Neustart über die AppImage-Datei – nur mit Schaltern, ohne ein Projekt aus der Befehlszeile.
  Halbe Kopien (`.Formwerk.AppImage.neu-*`) räumt der nächste Start weg. Anderes AppImage oder Entwicklungsstart:
  der Hinweis zeigt stattdessen **Ordner zeigen**.
- Paketieren mit Prüfsummen: nach `npm run paket` legt **`npm run archiv -- --archiv <ordner> --neu "…" --ersetzt 0.95`**
  (`scripts/archiv-paket.mjs`) den Versionsordner im Archivordner an – Paket, AppImage, `installieren.sh` (gewohntes
  Muster, prüft selbst `sha256sum -c`), `NEU.txt`, `SHA256SUMS` – und prüft alles gegen. Den Archivordner gibt es nur
  ausdrücklich: `--archiv <ordner>` oder die Umgebungsvariable `FORMWERK_ARCHIV` (der Schalter gewinnt). Ohne beides
  legt das Skript nichts an, und `npm run release` lässt das Archivieren mit einer Meldung aus (wie `--ohne-archiv`).
  Weitere Optionen: `--ordner "Formwerk 0.96"`, `--installieren eigenes.sh`, `--ueberschreiben`, `--hilfe`.
- Tests: `npm run test:updater` (Versionen, Ordnerscan, SHA256SUMS, Abbrüche, Ausführer ohne Shell, IPC ohne Vorgabe
  und mit Zurücksetzen, Archiv-Skript samt `--archiv`/`FORMWERK_ARCHIV`; nie echtes pkexec) und `e2e/updater.spec.ts`
  (Temp-Quellordner und eigener Nutzerordner, ohne gewählten Ordner sucht also auch der Start nichts; im Testmodus
  ersetzt ein Test-Haken pkexec, Ordner-Dialog und Bestätigung sind dort Haken in `app.formwerkUpdate`). Umgebung nur
  für Tests: `FORMWERK_TEST_UPDATE_CODE` (Rückgabe des Test-Hakens), `FORMWERK_TEST_VERSION` (laufende Version
  vortäuschen).

**Projektformat** (`src/daten/projektformat.ts`): Formwerk schreibt Format 3 und liest 2 und 3 (2 wird beim Öffnen
umgestellt). Eine Datei mit **höherer Formatnummer** wird nicht als „beschädigt“, sondern klar abgelehnt: „Dieses
Projekt ist zu neu: Projektformat 4 aus Formwerk 1.2, Formwerk 0.96 liest Projekte bis Format 3. Bitte Formwerk
aktualisieren …“ – die Datei bleibt unverändert. Scheitert eine Datei im gleichen Format an der Prüfung und stammt sie
aus einer neueren Formwerk-Version (`manifest.app`), nennt die Meldung das als wahrscheinlichen Grund. Felder neuerer
Versionen im gleichen Format bleiben wie bisher erhalten (offene Schemas).

## Drittanbieter und Lizenzen

- **Im Paket:** `resources/lizenzen/` (AppImage, pacman unter `/opt/Formwerk/resources/lizenzen/`, Setup unter
  `~/.local/opt/Formwerk/lizenzen/`) enthält `NOTICE`, `solidcraft/`, `opencascade/` (LGPL-2.1, OCCT-Ausnahme 1.0,
  Herkunft – Texte in `../drittanbieter/opencascade/`) und `DRITTANBIETER.txt` mit dem vollen Lizenztext jedes
  gebündelten npm-Bausteins (`npm run lizenzen`, `scripts/lizenzen-sammeln.mjs`; läuft in `paket`/`release` mit).
  Electron/Chromium: `LICENSE.electron.txt`, `LICENSES.chromium.html` neben dem Programm (im Setup gzip-gepackt).

- **Skizzenlöser (seit 0.9):** `solidcraft-sketch` und `solidcraft-geom` aus SolidCraft 0.23.1
  (github.com/tangency-labs/solidcraft), lizenziert unter **MIT oder Apache-2.0**, unverändert übernommen.
  Quellcode, Namensnennung und Lizenztexte liegen in `../drittanbieter/solidcraft/` (`NOTICE`, `LICENSE-MIT`,
  `LICENSE-APACHE`), der JSON-Adapter in `../drittanbieter/skizzenloeser/`. Die WASM-Bindung liegt in
  `src/loeser/wasm/`; neu bauen mit `npm run build:loeser` (Rust-Ziel `wasm32-unknown-unknown` und
  `wasm-bindgen-cli` 0.2.105). App und Tests verwenden die eingecheckte Bindung ohne Rust.
