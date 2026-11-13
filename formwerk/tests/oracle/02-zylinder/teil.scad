// Referenzteil 02-zylinder – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Zylinder r, h: V = πr²h, A = 2πr² + 2πrh, Schwerpunkt auf der Achse in halber Höhe; Flächen: Mantel, Boden, Deckel
$fn = 96;

cylinder(h = 50, r = 15);
