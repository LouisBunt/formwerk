// Referenzteil 76-drehen-kopie-um-punkt – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Drehung um 180° um (px, py): x → 2px − x, y → 2py − y; Kopie x 30…50, y 0…10; zwei Körper: V = 2abc, A = 2 · 2(ab + bc + ca), Schwerpunkt (px, py, c/2)
$fn = 96;

union() {
  cube([20, 10, 5]);
  translate([30, 0, 0]) cube([20, 10, 5]);
}
