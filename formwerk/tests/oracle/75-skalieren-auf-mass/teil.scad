// Referenzteil 75-skalieren-auf-mass – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Faktor k = 80/40 = 2 um (a/2, b/2, 0): V = k³(abc − πr²c), A = k²(2(ab + bc + ca) − 2πr² + 2πrc); das Loch wandert nach (a/2 + k(10 − a/2), b/2) = (0, 10), Radi …
$fn = 96;

difference() {
  translate([-20, -10, 0]) cube([80, 40, 10]);
  translate([0, 10, -1]) cylinder(h = 12, r = 4);
}
