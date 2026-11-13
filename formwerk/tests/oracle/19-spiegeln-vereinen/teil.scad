// Referenzteil 19-spiegeln-vereinen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Block [−a, a] × [0, a] × [0, c] (Original + Spiegelbild an x = 0) plus zwei Zapfen r × h bei (±a/2, a/2) auf dem Deckel: V = 2a²c + 2πr²h, A = 2(2a·a + a·c + 2a …
$fn = 96;

union() {
  translate([-30, 0, 0]) cube([60, 30, 10]);
  translate([15, 15, 10]) cylinder(h = 15, r = 6);
  translate([-15, 15, 10]) cylinder(h = 15, r = 6);
}
