// Referenzteil 39-rundung-kreiskante – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Drehkörper (Pappus): es fehlt der Zwickel (1 − π/4)r² an der Ecke (R, h), sein Schwerpunkt aus Quadrat minus Viertelkreis (Mitte (R − r, h − r), 4r/3π zur Ecke) …
$fn = 96;

union() {
  cylinder(h = 20, r = 12);
  cylinder(h = 17, r = 15);
  translate([0, 0, 17]) rotate_extrude() translate([12, 0]) circle(r = 3);
}
