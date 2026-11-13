// Referenzteil 09-bohrung-sackloch-m4 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M4 Durchgang = ISO 273 mittel 4,5 + Zugabe 0,2 → d = 4,7, flacher Grund t = 6 unter der Oberseite: V = abc − πr²t; A = 2(ab + bc + ca) + 2πrt (Deckel verliert,  …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, 4]) cylinder(h = 7, r = 2.35);
}
