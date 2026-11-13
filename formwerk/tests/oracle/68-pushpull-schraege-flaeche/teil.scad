// Referenzteil 68-pushpull-schraege-flaeche – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Lokal ein Quader (a + d) × b × c ab dem Ursprung, um 30° um die alte Mitte (a/2, b/2) gedreht: V = (a + d)bc, A = 2((a + d)b + bc + c(a + d)); Schwerpunkt = alt …
$fn = 96;

translate([20, 10, 0]) rotate([0, 0, 30]) union() {
  translate([-20, -10, 0]) cube([45, 20, 10]);
}
