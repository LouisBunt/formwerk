# Example projects

Six small, printable Formwerk projects to try out. Each one is a `.3mf` file in the Formwerk project format (it
contains the models and the history, so everything parametric as well) with an image next to it.

## Opening

In Formwerk: File → Open and choose the `.3mf`, or drag the file into the window. From the command line:
`formwerk-cli oeffnen beispiele/01-box-mit-loch.3mf`. For the slicer, export from Formwerk as usual as 3MF or STL.

All dimensions are in millimeters, Z points up. The volumes below were measured with the remote command line
(`formwerk-cli szene`).

## The examples

| Project | Shows | Dimensions (bounding box) | Volume |
|---|---|---|---|
| `01-box-mit-loch` | Primitive and boolean operation: box with a Ø 6 through hole, vertical and centered | 40 × 20 × 15 | 11,575.9 mm³ |
| `02-winkel` | L profile from two legs: lying leg 50 long × 4 thick, standing leg 30 high × 4 thick, width 20, inner radius 3, two holes Ø 4.5 at 15 and 45 mm from the outside of the standing leg | 50 × 20 × 30 | 5,991.4 mm³ |
| `03-box-rezept` | Recipe (generator) with editable values: `laenge` (length) 40, `breite` (width) 20, `hoehe` (height) 15, `loch` (hole) 6. Change a value and the part follows – for example, `laenge` 60 gives 17,575.9 mm³ | 40 × 20 × 15 | 11,575.9 mm³ |
| `04-gehaeuse-mit-deckel` | Enclosure generator: base with four screw bosses and a lid, inner size 60 × 40 × 25, M3 screws with heat-set inserts | Enclosure 64 × 44 × 27, lid 64 × 44 × 6.4 | 21,987 mm³ and 7,346 mm³ |
| `05-gridfinity-behaelter` | Gridfinity bin from the bundled plugin: 2 × 1 cells, 3 u high, two compartments, stacking rim, print-friendly walls | 83.5 × 41.5 × 24.95 | 28,626.9 mm³ |
| `06-schatten-plattenruestung` | Cosplay shadow plate armor (175 cm body measurements): crown helm, runic breastplate and backplate from the bundled Cosplay plugin; switch `Armor section` to `komplett` for all 14 pieces or `Layout` to `druckbett` for Z = 0 print placement (the full 46-object suit with mannequin is also attached to the release) | Helm 196 × 257 × 236, cuirass 374 × 382 × 459 | 2,191.8 cm³ (full 14-piece suit: 6,892.7 cm³) |

### Making changes
- **03**: for recipes, see Help, topic "Recipes". On the command line: `formwerk-cli rezept setzen <part> laenge=60`.
- **04, 05 and 06**: the parts remain generators. Dimensions, screws, compartments, body measurements, spike height and rune engraving can be changed in the part's properties.
