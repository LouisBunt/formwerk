// Referenzteil 44-muster-kreis-vereint – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Kreuz aus zwei Balken 2L × w, die sich im Quadrat w × w überlappen: Grundfläche 2 · 2Lw − w², Umfang 4w + 8(L − w/2); um t hoch: V = A₂t, A = 2A₂ + Umfang·t; sy …
$fn = 96;

for (i = [0 : 3]) rotate([0, 0, i * 360 / 4]) {
  translate([0, -3, 0]) cube([30, 6, 5]);
}
