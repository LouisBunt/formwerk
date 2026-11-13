// Referenzteil 27-ebene-mittig-spiegeln – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Mittelebene x = a/2 zwischen den Seiten; Zapfen bei x = 8 gespiegelt nach x = a − 8: V = abc + 2πr²h, A = 2(ab + bc + ca) + 2 · 2πrh; Schwerpunkt z aus c/2 und  …
$fn = 96;

union() {
  cube([40, 20, 10]);
  translate([8, 10, 10]) cylinder(h = 8, r = 4);
  translate([32, 10, 10]) cylinder(h = 8, r = 4);
}
