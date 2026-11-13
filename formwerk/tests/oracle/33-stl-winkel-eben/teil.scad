// Referenzteil 33-stl-winkel-eben – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. L-Profil in XZ (0,0)–(50,0)–(50,10)–(20,10)–(20,25)–(0,25), 30 tief: Profilfläche 50 · 10 + 20 · 15, Umfang 150; V = A₂ · 30, A = 2A₂ + 150 · 30, Schwerpunkt au …
$fn = 96;

union() {
  cube([50, 30, 10]);
  cube([20, 30, 25]);
}
