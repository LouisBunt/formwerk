// Referenzteil 16-schale-aussen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Außen-Schale w (scharfe Ecken): Quader (a + 2w)(b + 2w)(c + w) ab (−w, −w, −w) minus der alte Quader a × b × c als Innenraum; A = Boden + Außenseiten + Rand ((a …
$fn = 96;

difference() {
  translate([-2, -2, -2]) cube([44, 24, 12]);
  cube([40, 20, 11]);
}
