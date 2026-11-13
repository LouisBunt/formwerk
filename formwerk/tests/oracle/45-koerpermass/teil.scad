// Referenzteil 45-koerpermass – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Getriebene Körpermaße per Push/Pull: Dicke H = 15, Bohrung d = 5: V = abH − π(d/2)²H, A = 2(ab + bH + Ha) − 2π(d/2)² + πdH; Flächen 7 (die Maße selbst sind kein …
$fn = 96;

difference() {
  cube([40, 30, 15]);
  translate([20, 15, -1]) cylinder(h = 17, r = 2.5);
}
