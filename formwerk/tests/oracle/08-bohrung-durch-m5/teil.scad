// Referenzteil 08-bohrung-durch-m5 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M5 Durchgang = ISO 273 mittel 5,5 + Startzugabe Loch 0,2 → d = 5,7; Platte a × b × c minus Zylinder r = d/2 durch: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² +  …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 2.85);
}
