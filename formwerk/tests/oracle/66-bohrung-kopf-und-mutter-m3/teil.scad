// Referenzteil 66-bohrung-kopf-und-mutter-m3 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Oben Senkung DIN 974-1 rk = (6,5 + 0,25)/2 × tk = 3,4 + 0,2; unten Mutter ISO 4032 SW 5,5 + 0,25 × tm = 2,4 + 0,3 (Sechseck √3/2·SW², Seite SW/√3); dazwischen S …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, 6.4]) cylinder(h = 4.6, r = 3.375);
  translate([20, 15, 2.9]) cylinder(h = 4, r = 1.8);
  translate([20, 15, -1]) linear_extrude(height = 3.7) polygon([[3.31976404784, 0], [1.65988202392, 2.875], [-1.65988202392, 2.875], [-3.31976404784, 0], [-1.65988202392, -2.875], [1.65988202392, -2.875]]);
}
