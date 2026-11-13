// Referenzteil 17-muster-linear – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. n Würfel der Kante k im Abstand d längs X: V = nk³, A = 6nk², Schwerpunkt x = (n − 1)d/2 + k/2, Hülle x 0 … (n − 1)d + k; n Körper mit je 6 Flächen
$fn = 96;

for (i = [0 : 3]) translate(i * [15, 0, 0]) {
  cube([10, 10, 10]);
}
