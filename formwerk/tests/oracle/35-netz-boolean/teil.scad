// Referenzteil 35-netz-boolean – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Vereinigung zweier Würfel k, um k/2 versetzt = Quader 1,5k × k × k (nur Ebenen, also exakt auch als Netz): V = 1,5k³, A = 2(1,5k² + k² + 1,5k²)
$fn = 96;

union() {
  cube([10, 10, 10]);
  translate([5, 0, 0]) cube([10, 10, 10]);
}
