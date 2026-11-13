// Referenzteil 29-skalieren – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Gleichmäßig ×k um die Mitte der Unterseite (a/2, b/2, 0): V = k³(abc − πr²c), A = k²(2(ab + bc + ca) − 2πr² + 2πrc); Hülle um die Mitte gestreckt, z ab 0
$fn = 96;

difference() {
  translate([-10, -5, 0]) cube([60, 30, 15]);
  translate([20, 10, -1]) cylinder(h = 17, r = 4.5);
}
