// Referenzteil 43-zylinder-achse-x – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Zylinder r × h mit Achse +X durch (0, 0, z0): V = πr²h, A = 2πr² + 2πrh, Schwerpunkt (h/2, 0, z0); Flächen 3
$fn = 96;

translate([0, 0, 10]) rotate([0, 90, 0]) cylinder(h = 30, r = 5);
