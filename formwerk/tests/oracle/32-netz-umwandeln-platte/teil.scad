// Referenzteil 32-netz-umwandeln-platte – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Nach dem Umwandeln ist die Bohrung ein echter Zylinder r (Achse und Radius per Ausgleich durch die Netzpunkte, die auf dem Kreis liegen): V = abc − πr²c, A = 2( …
$fn = 96;

difference() {
  cube([40, 30, 5]);
  translate([20, 15, -1]) cylinder(h = 7, r = 5);
}
