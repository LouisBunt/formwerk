// Referenzteil 12-rundung-alle-kanten – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Alle Kanten r gerundet = innerer Quader (a − 2r)(b − 2r)(c − 2r) um eine Kugel r gewachsen (Steiner): V = a'b'c' + 2r(a'b' + b'c' + c'a') + πr²(a' + b' + c') +  …
$fn = 96;

hull() {
  translate([3, 3, 3]) sphere(r = 3);
  translate([3, 3, 17]) sphere(r = 3);
  translate([3, 27, 3]) sphere(r = 3);
  translate([3, 27, 17]) sphere(r = 3);
  translate([37, 3, 3]) sphere(r = 3);
  translate([37, 3, 17]) sphere(r = 3);
  translate([37, 27, 3]) sphere(r = 3);
  translate([37, 27, 17]) sphere(r = 3);
}
