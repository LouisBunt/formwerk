// Referenzteil 14-fase-oben – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Vier Oberkanten s gefast (45°, Gehrung an den Ecken): unterer Quader a × b × (c − s) plus Kappe mit Querschnitt (a − 2s + 2t)(b − 2s + 2t) in der Tiefe t ≤ s –  …
$fn = 96;

hull() {
  cube([40, 30, 18]);
  translate([2, 2, 0]) cube([36, 26, 20]);
}
