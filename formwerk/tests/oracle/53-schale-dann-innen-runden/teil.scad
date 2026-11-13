// Referenzteil 53-schale-dann-innen-runden – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Schale wie Fall 15 (V₀, A₀); jede der vier Innenecken bekommt den Zwickel (1 − π/4)r² über die Innenhöhe c − w dazu: V = V₀ + 4(1 − π/4)r²(c − w); Fläche: je Ec …
$fn = 96;

difference() {
  cube([50, 40, 30]);
  hull() {
    translate([6, 6, 2]) cylinder(h = 30, r = 4);
    translate([6, 34, 2]) cylinder(h = 30, r = 4);
    translate([44, 6, 2]) cylinder(h = 30, r = 4);
    translate([44, 34, 2]) cylinder(h = 30, r = 4);
  }
}
