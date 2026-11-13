// Referenzteil 10-bohrung-senkkopf-m4 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M4 Senkkopf: Schaft d = 4,5 + 0,2 = 4,7, Senkung D = 9,18 (DIN 74) + Startzugabe Kopf 0,25 = 9,43, Kegel 90° → Tiefe h = (D − d)/2; V = abc − πrs²(c − h) − Kege …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 2.35);
  translate([20, 15, 7.635]) cylinder(h = 3.365, r1 = 2.35, r2 = 5.715);
}
