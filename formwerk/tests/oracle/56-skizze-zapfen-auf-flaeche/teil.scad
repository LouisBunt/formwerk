// Referenzteil 56-skizze-zapfen-auf-flaeche – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Zapfen r × h auf der Oberseite (nach außen = vereinen): V = abc + πr²h, A = 2(ab + bc + ca) + 2πrh; Schwerpunkt z aus c/2 und c + h/2; Flächen 6 + Mantel + Deck …
$fn = 96;

union() {
  cube([40, 30, 10]);
  translate([20, 15, 10]) cylinder(h = 6, r = 5);
}
