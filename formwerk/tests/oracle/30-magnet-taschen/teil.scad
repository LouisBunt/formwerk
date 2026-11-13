// Referenzteil 30-magnet-taschen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Magnet 6 × 2, Art kleben (Startwerte): Tasche Ø 6 + Spiel 0,45 = 6,45, Tiefe 2 + Luft 0,2 = 2,2, offen von oben; V = a²c − 4πr²t, A = 2(a² + 2ac) + 4 · 2πrt (je …
$fn = 96;

difference() {
  cube([40, 40, 10]);
  translate([8, 8, 7.8]) cylinder(h = 3.2, r = 3.225);
  translate([32, 8, 7.8]) cylinder(h = 3.2, r = 3.225);
  translate([8, 32, 7.8]) cylinder(h = 3.2, r = 3.225);
  translate([32, 32, 7.8]) cylinder(h = 3.2, r = 3.225);
}
