// Referenzteil 74-spiegeln-an-ebene-unter-boden – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Ebene z = −d (Bodenfläche, Normale −Z, um d nach außen versetzt); Teil = Würfel k³ + Zapfen r × h auf dem Deckel, gespiegelt an z = −d: z → −2d − z, Kopie z −2d …
$fn = 96;

union() {
  cube([10, 10, 10]);
  translate([5, 5, 10]) cylinder(h = 5, r = 2);
  translate([0, 0, -14]) cube([10, 10, 10]);
  translate([5, 5, -19]) cylinder(h = 5, r = 2);
}
