// Referenzteil 26-ebene-versetzt – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Block a × a × c und Zylinder r × h auf der Ebene z = c + d (versetzt um d): V = a²c + πr²h, A = 2(a² + 2ac) + 2πr² + 2πrh; zwei Körper, Schwerpunkt z aus c/2 un …
$fn = 96;

union() {
  cube([40, 40, 10]);
  translate([20, 20, 15]) cylinder(h = 6, r = 8);
}
