// Referenzteil 20-pushpull-eben – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Oberseite um dz versetzt: Platte a × b × (c + dz) mit Durchgang d = 5,5 + 0,2 durch die ganze neue Höhe: V = abH − πr²H, A = 2(ab + bH + Ha) − 2πr² + 2πrH mit H …
$fn = 96;

difference() {
  cube([40, 30, 15]);
  translate([20, 15, -1]) cylinder(h = 17, r = 2.85);
}
