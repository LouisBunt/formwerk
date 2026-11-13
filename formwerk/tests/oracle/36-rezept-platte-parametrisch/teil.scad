// Referenzteil 36-rezept-platte-parametrisch – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Grundriss a × b mit vier Eckrundungen R minus Kreis r = loch/2: Fläche A₂ = ab − (4 − π)R² − πr², Außenumfang 2(a + b) − 8R + 2πR; V = A₂h, A = 2A₂ + (Außenumfa …
$fn = 96;

difference() {
  hull() {
    translate([4, 4, 0]) cylinder(h = 8, r = 4);
    translate([4, 26, 0]) cylinder(h = 8, r = 4);
    translate([46, 4, 0]) cylinder(h = 8, r = 4);
    translate([46, 26, 0]) cylinder(h = 8, r = 4);
  }
  translate([25, 15, -1]) cylinder(h = 10, r = 5);
}
