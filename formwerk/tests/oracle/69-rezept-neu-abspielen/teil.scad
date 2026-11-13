// Referenzteil 69-rezept-neu-abspielen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Wie Fall 36 mit den neuen Werten a = 70, b = 40, R = 6, r = 6, h = 8: A₂ = ab − (4 − π)R² − πr², V = A₂h, A = 2A₂ + (2(a + b) − 8R + 2πR + 2πr)h; mit R = r ist  …
$fn = 96;

difference() {
  hull() {
    translate([6, 6, 0]) cylinder(h = 8, r = 6);
    translate([6, 34, 0]) cylinder(h = 8, r = 6);
    translate([64, 6, 0]) cylinder(h = 8, r = 6);
    translate([64, 34, 0]) cylinder(h = 8, r = 6);
  }
  translate([35, 20, -1]) cylinder(h = 10, r = 6);
}
