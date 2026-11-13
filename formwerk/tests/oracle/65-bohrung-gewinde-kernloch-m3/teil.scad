// Referenzteil 65-bohrung-gewinde-kernloch-m3 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M3 Kernloch d = 2,5 (ISO 2306) + Zugabe Kernloch 0, Einführfase f = 0,3 (45°) am Eintritt: V = abc − πr²c − Fasenring (Dreieck (r, c − f), (r, c), (r + f, c), P …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 1.25);
  translate([20, 15, 9.7]) cylinder(h = 1.3, r1 = 1.25, r2 = 2.55);
}
