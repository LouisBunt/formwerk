// Referenzteil 57-bohrung-waagrecht-tropfen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Tropfen = Kreis r ∪ Drachen aus der Mitte, den Tangentenpunkten unter ±45° und der Spitze r√2 darüber: Fläche r²(3π/4 + 1), Umfang (3π/2 + 2)r; Schwerpunkt des  …
$fn = 96;

difference() {
  cube([40, 20, 10]);
  translate([20, 21, 5]) rotate([90, 0, 0]) union() {
    cylinder(h = 22, r = 1.8);
    rotate([0, 0, 45]) cube([1.8, 1.8, 22]);
  }
}
