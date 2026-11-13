// Referenzteil 15-schale-oben-offen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Quader a × b × c minus Innenraum (a − 2w)(b − 2w)(c − w) ab z = w (scharfe Innenecken); A = Boden + Außenseiten + Rand + Innenboden + Innenwände = 2ab + 2(a + b …
$fn = 96;

difference() {
  cube([50, 40, 30]);
  translate([2, 2, 2]) cube([46, 36, 30]);
}
