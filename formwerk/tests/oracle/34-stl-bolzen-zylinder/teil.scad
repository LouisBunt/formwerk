// Referenzteil 34-stl-bolzen-zylinder – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Die Netzpunkte des 64-Ecks liegen auf dem Kreis r, der Ausgleich findet den echten Zylinder: V = abc + πr²h, A = 2(ab + bc + ca) + 2πrh (Deckel −πr², Bolzendeck …
$fn = 96;

union() {
  cube([40, 30, 5]);
  translate([10, 10, 5]) cylinder(h = 6, r = 4);
}
