// Referenzteil 31-vase-kegelstumpf – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Drehkörper eines geraden Profils = Kegelstumpf r1 → r2 über H: V = πH(r1² + r1r2 + r2²)/3, A = πr1² + πr2² + π(r1 + r2)√(H² + (r2 − r1)²), Schwerpunkt z = H(r1² …
$fn = 96;

cylinder(h = 60, r1 = 10, r2 = 20);
