// Referenzteil 40-fase-bohrungskante – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Fase s am Lochrand: zusätzlich fehlt der Ring mit dem Dreieck (r, H − s), (r, H), (r + s, H) als Querschnitt – Pappus mit den genauen Dreiecksintegralen ∫ρ dA = …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([20, 15, -1]) cylinder(h = 12, r = 4);
  translate([20, 15, 9]) cylinder(h = 2, r1 = 4, r2 = 6);
}
