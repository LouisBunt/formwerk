// Referenzteil 13-rundung-eine-kante – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Eine Kante der Länge a mit r gerundet: es fehlt der Zwickel (Quadrat r² minus Viertelkreis, Fläche (1 − π/4)r²) längs a; V = abc − (1 − π/4)r²a; A = 2(ab + bc + …
$fn = 96;

difference() {
  cube([40, 30, 10]);
  difference() {
    translate([-1, -1, 7]) cube([42, 4, 4]);
    translate([-1, 3, 7]) rotate([0, 90, 0]) cylinder(h = 42, r = 3);
  }
}
