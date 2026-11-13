// Referenzteil 50-ebene-winkel-zylinder – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Ebene durch (x, 0, 10) mit Normale n = (0, −sin 30°, cos 30°); Kreismitte P = (20, 10 cos 30°, 10 + 10 sin 30°) in ihr, Zylinder r × h längs n: V = abc + πr²h,  …
$fn = 96;

union() {
  cube([40, 30, 10]);
  translate([20, 8.66025403784, 15]) rotate([30, 0, 0]) cylinder(h = 3, r = 4);
}
