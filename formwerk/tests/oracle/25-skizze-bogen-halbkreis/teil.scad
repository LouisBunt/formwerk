// Referenzteil 25-skizze-bogen-halbkreis – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Halbkreis r (y ≥ 0) um h hochgezogen: V = πr²h/2, A = πr² + 2rh + πrh, Schwerpunkt y = 4r/3π (Halbkreisfläche), z = h/2; Flächen Deckel, Boden, Ebene y = 0, Hal …
$fn = 96;

intersection() {
  cylinder(h = 10, r = 20);
  translate([-21, 0, -1]) cube([42, 21, 12]);
}
