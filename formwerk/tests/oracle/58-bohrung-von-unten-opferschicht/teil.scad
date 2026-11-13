// Referenzteil 58-bohrung-von-unten-opferschicht – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Senkung DIN 974-1 rk = (8 + 0,25)/2, Tiefe t = 4,4 + 0,2 von unten; Opferschicht s = 0,2 (Startwert) bleibt; Schaft rs = (4,5 + 0,2)/2 von t + s bis oben: V = a …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 5.6, r = 4.125);
  translate([20, 15, 4.8]) cylinder(h = 6.2, r = 2.35);
}
