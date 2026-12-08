# Beispielprojekte

Sechs kleine, druckbare Formwerk-Projekte zum Ausprobieren. Jedes ist eine `.3mf`-Datei im Formwerk-Projektformat
(sie enthält die Modelle und den Verlauf, also auch alles Parametrische) mit einem Bild daneben.

## Öffnen

In Formwerk: Datei → Öffnen und die `.3mf` wählen, oder die Datei ins Fenster ziehen. Über die Kommandozeile:
`formwerk-cli oeffnen beispiele/01-box-mit-loch.3mf`. Für den Slicer exportierst du aus Formwerk wie gewohnt
als 3MF oder STL.

Alle Maße in Millimetern, Z zeigt nach oben. Die Volumina unten sind mit der Fern-Kommandozeile nachgemessen
(`formwerk-cli szene`).

## Die Beispiele

| Projekt | Zeigt | Maße (Hülle) | Volumen |
|---|---|---|---|
| `01-box-mit-loch` | Grundkörper und Boolesche Operation: Quader mit Durchgangsloch Ø 6, senkrecht und mittig | 40 × 20 × 15 | 11 575,9 mm³ |
| `02-winkel` | L-Profil aus zwei Schenkeln: 50 lang × 4 dick liegend, 30 hoch × 4 dick stehend, Breite 20, Innenradius 3, zwei Bohrungen Ø 4,5 bei 15 und 45 mm von der Außenseite des stehenden Schenkels | 50 × 20 × 30 | 5 991,4 mm³ |
| `03-box-rezept` | Rezept (Erzeuger) mit änderbaren Werten: `laenge` 40, `breite` 20, `hoehe` 15, `loch` 6. Wert ändern und das Teil folgt – etwa `laenge` 60 ergibt 17 575,9 mm³ | 40 × 20 × 15 | 11 575,9 mm³ |
| `04-gehaeuse-mit-deckel` | Gehäuse-Erzeuger: Boden mit vier Schraubdomen und Deckel, Innenmaß 60 × 40 × 25, M3-Schrauben mit Einschmelzmuttern | Gehäuse 64 × 44 × 27, Deckel 64 × 44 × 6,4 | 21 987 mm³ und 7 346 mm³ |
| `05-gridfinity-behaelter` | Gridfinity-Behälter aus dem mitgelieferten Plugin: 2 × 1 Zellen, 3 u hoch, zwei Fächer, Stapelrand, druckfreundliche Wände | 83,5 × 41,5 × 24,95 | 28 626,9 mm³ |
| `06-schatten-plattenruestung` | Cosplay-Schattenrüstung (175 cm Körpermaße): Kronenhelm, Runen-Brustharnisch und Rückenpanzer aus dem mitgelieferten Cosplay-Plugin; über `Rüstungsbereich` auf `komplett` (alle 14 Teile) oder über `Auslage` auf `druckbett` (Z = 0) umschaltbar (die komplette 46-Objekte-Szene mit Gliederpuppe liegt zusätzlich im Release) | Helm 196 × 257 × 236, Brust/Rücken 374 × 382 × 459 | 2 191,8 cm³ (komplette 14-Teile-Rüstung: 6 892,7 cm³) |

### Zum Ändern
- **03**: Rezepte siehe Hilfe, Thema „Rezepte“. In der Kommandozeile: `formwerk-cli rezept setzen <teil> laenge=60`.
- **04, 05 und 06**: Die Teile bleiben Erzeuger. Maße, Schrauben, Fächer, Körpermaße, Stachelhöhe und Runengravur lassen sich in den Eigenschaften des Teils ändern.

## English (short)

Six printable Formwerk projects (`.3mf`, Formwerk project format) with a preview PNG each: a 40 × 20 × 15 mm
box with a Ø 6 through hole (11,575.9 mm³), an L bracket (50 × 30, 4 thick, 20 wide, two Ø 4.5 holes, inner radius 3,
5,991.4 mm³), the box as a recipe with editable values (length, width, height, hole diameter), a small enclosure with
lid (60 × 40 × 25 inside), a Gridfinity bin (2 × 1 cells, 3 u) and a parametric Cosplay shadow plate armor template
(crown helm, runic breastplate & backplate, expandable to all 14 pieces). Open them via File → Open in Formwerk or with
`formwerk-cli oeffnen <file>`. All dimensions in millimetres; volumes were checked with the remote command line.
