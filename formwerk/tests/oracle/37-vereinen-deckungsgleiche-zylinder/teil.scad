// Referenzteil 37-vereinen-deckungsgleiche-zylinder – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Vereinigung koaxialer Zylinder gleichen Radius = ein Zylinder r × H (H = 50): V = πr²H, A = 2πr² + 2πrH; eine Mantelfläche (die beiden Mäntel liegen auf derselb …
$fn = 96;

cylinder(h = 50, r = 10);
