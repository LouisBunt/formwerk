// Referenzteil 38-abziehen-teilt-koerper – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Zwei Quader 35 × 20 × 20 (x 0…35 und 45…80): V = 2abc, A = 2 · 2(ab + bc + ca), Schwerpunkt in der Mitte; zwei Körper mit je 6 Flächen
$fn = 96;

difference() {
  cube([80, 20, 20]);
  translate([35, -1, -1]) cube([10, 22, 22]);
}
