// Referenzteil 48-skalieren-dann-runden – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. ×2 um die Unterseitenmitte (10, 5, 0): Quader 40 × 20 × 10 ab (−10, −5, 0); Kante r = 3 (Welt) gerundet wie Fall 13: V = abc − (1 − π/4)r²a, A = 2(ab + bc + ca) …
$fn = 96;

translate([-10, -5, 0]) difference() {
  cube([40, 20, 10]);
  difference() {
    translate([-1, -1, 7]) cube([42, 4, 4]);
    translate([-1, 3, 7]) rotate([0, 90, 0]) cylinder(h = 42, r = 3);
  }
}
