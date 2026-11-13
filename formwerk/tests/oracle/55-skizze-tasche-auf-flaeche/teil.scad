// Referenzteil 55-skizze-tasche-auf-flaeche – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Tasche u × v × t in der Oberseite (Region berührt den Körper, nach innen = abziehen): V = abc − uvt, A = 2(ab + bc + ca) + 2(u + v)t (Deckel verliert, Taschengr …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  translate([10, 10, 6]) cube([20, 10, 5]);
}
