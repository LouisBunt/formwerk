// Referenzteil 28-drehen-um-z – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Drehung um die Mitte (a/2, b/2): Volumen, Fläche und Schwerpunkt bleiben; Hülle ± (a cos 45° + b sin 45°)/2 um die Mitte
$fn = 96;

translate([20, 10, 0]) rotate([0, 0, -45]) union() {
  translate([-20, -10, 0]) cube([40, 20, 5]);
}
