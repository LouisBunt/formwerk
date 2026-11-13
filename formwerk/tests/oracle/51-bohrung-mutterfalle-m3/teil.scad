// Referenzteil 51-bohrung-mutterfalle-m3 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M3: Durchgang d = 3,4 + 0,2; Mutter ISO 4032 SW 5,5 + Zugabe Sechskant 0,25 = 5,75, Tiefe m 2,4 + Mutterzugabe 0,3 = 2,7; Sechseck-Fläche √3/2 · SW², Seitenläng …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, 7.3]) linear_extrude(height = 3.7) polygon([[3.31976404784, 0], [1.65988202392, 2.875], [-1.65988202392, 2.875], [-3.31976404784, 0], [-1.65988202392, -2.875], [1.65988202392, -2.875]]);
  translate([20, 15, -1]) cylinder(h = 8.8, r = 1.8);
}
