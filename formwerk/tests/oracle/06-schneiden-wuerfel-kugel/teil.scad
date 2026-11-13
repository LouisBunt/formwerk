// Referenzteil 06-schneiden-wuerfel-kugel – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Würfel [−s, s]³ ∩ Kugel R (s < R < s√2): Kugel minus 6 Kappen der Höhe h = R − s (sie überlappen nicht, weil 2s² > R²): V = 4/3 πR³ − 6 · πh²(3R − h)/3, A = 4πR …
$fn = 96;

intersection() {
  translate([-20, -20, -20]) cube([40, 40, 40]);
  sphere(r = 25);
}
