// Referenzteil 62-erzeuger-setzen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Breite a → B um die Grundflächen-Mitte (a/2, b/2, 0), Höhe c → H nach oben: Quader B × b × H ab (a/2 − B/2, 0, 0): V = BbH, A = 2(Bb + bH + HB), Schwerpunkt (a/ …
$fn = 96;

translate([-10, 0, 0]) cube([60, 20, 15]);
