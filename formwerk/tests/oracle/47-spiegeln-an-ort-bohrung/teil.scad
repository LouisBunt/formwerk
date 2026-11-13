// Referenzteil 47-spiegeln-an-ort-bohrung – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. L (Rechtecke 60 × 8 und 8 × 32) an x = 30 gespiegelt: x → 60 − x; M3-Durchgang d = 3,4 + 0,2 bei (56, 30) durch h: V = A₂h − πr²h, A = 2A₂ + Uh − 2πr² + 2πrh; S …
$fn = 96;

difference() {
  linear_extrude(height = 20) polygon([[0, 0], [60, 0], [60, 40], [52, 40], [52, 8], [0, 8]]);
  translate([56, 30, -1]) cylinder(h = 22, r = 1.8);
}
