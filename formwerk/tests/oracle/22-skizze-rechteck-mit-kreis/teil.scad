// Referenzteil 22-skizze-rechteck-mit-kreis – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Region Rechteck a × b ohne Kreis r, um h hochgezogen: V = (ab − πr²)h, A = 2(ab − πr²) + 2(a + b)h + 2πrh; Flächen 7
$fn = 96;

difference() {
  cube([60, 40, 5]);
  translate([30, 20, -1]) cylinder(h = 7, r = 8);
}
