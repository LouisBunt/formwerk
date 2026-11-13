// Referenzteil 41-bohrung-gedrehter-koerper – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Gedreht um die Mitte (20, 10): Quader x 10…30, y −10…30; zwei Durchgänge d = 5,5 + 0,2 bei (20, 10) und (20, 25): V = abc − 2πr²c, A = 2(ab + bc + ca) − 4πr² +  …
$fn = 96;

difference() {
  translate([10, -10, 0]) cube([20, 40, 10]);
  translate([20, 10, -1]) cylinder(h = 12, r = 2.85);
  translate([20, 25, -1]) cylinder(h = 12, r = 2.85);
}
