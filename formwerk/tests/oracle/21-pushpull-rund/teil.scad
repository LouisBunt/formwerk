// Referenzteil 21-pushpull-rund – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Bohrung auf den neuen Durchmesser d = 4 versetzt: V = abc − π(d/2)²c, A = 2(ab + bc + ca) − 2π(d/2)² + πdc; mittig; Flächen 7
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 2);
}
