// Referenzteil 63-skizze-versatz-rahmen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Versatz w nach außen mit geteilten (spitzen) Ecken: Außenrechteck (a + 2w)(b + 2w); Rahmen-Region = Außen − Innen, um h hoch: V = ((a + 2w)(b + 2w) − ab)h, A =  …
$fn = 96;

difference() {
  translate([-2, -2, 0]) cube([44, 24, 5]);
  translate([0, 0, -1]) cube([40, 20, 7]);
}
