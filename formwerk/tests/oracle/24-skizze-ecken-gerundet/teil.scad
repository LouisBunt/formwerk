// Referenzteil 24-skizze-ecken-gerundet – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Rechteck a × b mit vier Eckrundungen R: Fläche ab − (4 − π)R², Umfang 2(a + b) − 8R + 2πR; um h hochgezogen: V = A₂h, A = 2A₂ + Umfang·h; symmetrisch; Flächen 2 …
$fn = 96;

hull() {
  translate([5, 5, 0]) cylinder(h = 6, r = 5);
  translate([5, 25, 0]) cylinder(h = 6, r = 5);
  translate([35, 5, 0]) cylinder(h = 6, r = 5);
  translate([35, 25, 0]) cylinder(h = 6, r = 5);
}
