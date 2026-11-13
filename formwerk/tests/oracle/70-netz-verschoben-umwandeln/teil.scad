// Referenzteil 70-netz-verschoben-umwandeln – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Wie Fall 32 (Platte a × b × c minus Zylinder r, nach dem Umwandeln echt), um (dx, 0, dz) verschoben: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc, Schwerpu …
$fn = 96;

translate([10, 0, 5]) difference() {
  cube([40, 30, 5]);
  translate([20, 15, -1]) cylinder(h = 7, r = 5);
}
