// Referenzteil 07-abziehen-halbkugel – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Quader a × a × c (z −c…0) minus Halbkugel r: V = a²c − 2/3 πr³ (Schwerpunkt der Halbkugel z = −3r/8), A = 2(a² + 2ac) − πr² + 2πr²; Flächen 6 + Kugel
$fn = 96;

difference() {
  translate([-25, -25, -20]) cube([50, 50, 20]);
  sphere(r = 15);
}
