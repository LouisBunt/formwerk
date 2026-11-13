// Referenzteil 42-pushpull-hochkant – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. 90° um Y um die Mitte (20, 10, 5): x 15…25, z −15…25, auf den Boden gehalten z 0…40; die Oberseite (früher x = 0) um dz = 5 versetzt: Quader c × b × (a + dz) ab …
$fn = 96;

translate([15, 0, 0]) cube([10, 20, 45]);
