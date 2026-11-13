// Referenzteil 04-quader-durchgangsloch – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Quader a × b × c minus mittiger Durchgang r: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc; mittig, also Schwerpunkt in der Quadermitte; Flächen 6 + Bohrung …
$fn = 96;

difference() {
  cube([60, 40, 20]);
  translate([30, 20, -1]) cylinder(h = 22, r = 6);
}
