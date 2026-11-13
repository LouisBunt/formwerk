// Referenzteil 49-spiegeln-pushpull – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Spiegelung an x = 20 legt die Bohrung nach x = 30; Oberseite um 5 versetzt, die Bohrung wächst mit: V = abH − πr²H (H = 15), A = 2(ab + bH + Ha) − 2πr² + 2πrH;  …
$fn = 96;

difference() {
  cube([40, 20, 15]);
  translate([30, 10, -1]) cylinder(h = 17, r = 3);
}
