// Referenzteil 54-winkel-innen-aussen-rundung – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. L aus 60 × 8 und 8 × 32 (Fläche 736, Umfang 200), h = 20; Innenecke (8, 8) mit r gerundet: + Zwickel (1 − π/4)r², Außenecke (0, 0) mit R = r + 8 (gleiche Mitte  …
$fn = 96;

difference() {
  union() {
    linear_extrude(height = 20) polygon([[0, 0], [60, 0], [60, 8], [8, 8], [8, 40], [0, 40]]);
    difference() {
      translate([8, 8, 0]) cube([4, 4, 20]);
      translate([12, 12, -1]) cylinder(h = 22, r = 4);
    }
  }
  difference() {
    translate([-1, -1, -1]) cube([13, 13, 22]);
    translate([12, 12, -2]) cylinder(h = 24, r = 12);
  }
}
