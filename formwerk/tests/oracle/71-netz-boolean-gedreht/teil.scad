// Referenzteil 71-netz-boolean-gedreht – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Gedreht: Quader x 10…30, y −10…30, z 0…10; minus Zylinder r × c bei (20, 25): V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc, Schwerpunkt y aus Quader (10) u …
$fn = 96;

difference() {
  translate([10, -10, 0]) cube([20, 40, 10]);
  translate([20, 25, -1]) cylinder(h = 12, r = 4);
}
