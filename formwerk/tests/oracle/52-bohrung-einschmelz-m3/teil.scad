// Referenzteil 52-bohrung-einschmelz-m3 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M3 ruthex: Tasche Ø 4 + Zugabe 0,1 = 4,1, Tiefe Länge 5,7 + Zuschlag 0,8 = 6,5, Einführfase f = 0,3 (45°), Schaft d = 3,4 + 0,2 bis unten; V = abc − πre²te − Fa …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 1.8);
  translate([20, 15, 3.5]) cylinder(h = 7.5, r = 2.05);
  translate([20, 15, 9.7]) cylinder(h = 1.3, r1 = 2.05, r2 = 3.35);
}
