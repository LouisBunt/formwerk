// Referenzteil 77-boolean-schneiden-befehl – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Schnittmenge Platte ∩ Zylinder r × 12 = Zylinder r × c (c = 10): V = πr²c, A = 2πr² + 2πrc, Schwerpunkt (10, 10, c/2); Flächen 3
$fn = 96;

translate([10, 10, 0]) cylinder(h = 10, r = 3);
