// Referenzteil 23-skizze-polylinie-l – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. L aus den Rechtecken 60 × 8 und 8 × 32 (Schwerpunkt aus beiden), h hoch: V = A₂h, A = 2A₂ + Umfang·h; Flächen 2 + 6 Seiten
$fn = 96;

linear_extrude(height = 20) polygon([[0, 0], [60, 0], [60, 8], [8, 8], [8, 40], [0, 40]]);
