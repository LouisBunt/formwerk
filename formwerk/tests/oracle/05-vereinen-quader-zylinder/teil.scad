// Referenzteil 05-vereinen-quader-zylinder – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Quader [0,a]²×[0,c] ∪ Zylinder r an (a, a/2), z 0…H: V = a²c + halber Zylinder außen (x > a, z < c; Schwerpunkt x = a + 4r/3π) + voller Zylinder z c…H; A = Bode …
$fn = 96;

union() {
  cube([40, 40, 20]);
  translate([40, 20, 0]) cylinder(h = 40, r = 12);
}
