// Referenzteil 11-bohrung-zylinderkopf-m4 – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. M4 Zylinderkopf (ISO 4762): Schaft d = 4,5 + 0,2 = 4,7; Senkung DIN 974-1 D = 8 + Kopfzugabe 0,25 = 8,25, Tiefe t = 4,4 + Kopftiefe-Zugabe 0,2 = 4,6; V = abc −  …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 2.35);
  translate([20, 15, 5.4]) cylinder(h = 5.6, r = 4.125);
}
