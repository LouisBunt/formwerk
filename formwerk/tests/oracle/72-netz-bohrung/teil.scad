// Referenzteil 72-netz-bohrung – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Würfel k = 20 minus M3-Durchgang d = 3,4 + 0,2 durch die ganze Höhe (der innere Würfel verschwindet im Vereinen): V = k³ − πr²k, A = 6k² − 2πr² + 2πrk; das Loch …
$fn = 96;

difference() {
  translate([-10, -10, 0]) cube([20, 20, 20]);
  translate([0, 0, -1]) cylinder(h = 22, r = 1.8);
}
