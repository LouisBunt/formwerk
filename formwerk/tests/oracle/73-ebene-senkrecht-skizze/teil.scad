// Referenzteil 73-ebene-senkrecht-skizze – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Block a × b × c und Zylinder r × h mit Achse +X ab x = a + d durch (·, b/2, c/2): V = abc + πr²h, A = 2(ab + bc + ca) + 2πr² + 2πrh; zwei Körper; Schwerpunkt x  …
$fn = 96;

union() {
  cube([40, 20, 10]);
  translate([45, 10, 5]) rotate([0, 90, 0]) cylinder(h = 4, r = 3);
}
