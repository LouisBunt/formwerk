// Referenzteil 18-muster-kreis-flansch – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Ring R/r × h minus 6 Durchgänge rh auf dem Radius t: V = π(R² − r²)h − 6πrh²h, A = 2π(R² − r²) + 2π(R + r)h + 6(2πrh·h − 2πrh²); sechszählig, also Schwerpunkt a …
$fn = 96;

difference() {
  cylinder(h = 10, r = 50);
  translate([0, 0, -1]) cylinder(h = 12, r = 15);
  for (i = [0 : 5]) rotate([0, 0, i * 360 / 6]) {
    translate([40, 0, -1]) cylinder(h = 12, r = 5);
  }
}
