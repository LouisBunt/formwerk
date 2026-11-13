// Referenzteil 64-skizze-eckfasen – erzeugt aus erwartet.json („form“) von scripts/oracle.ts --scad-schreiben; nicht von Hand ändern.
// Formwerk-Lage: Z oben, mm. Rechteck a × b mit vier gleichschenkligen Eckfasen s: Fläche ab − 4 · s²/2, Umfang 2(a + b) − 8s + 4s√2; um h hoch: V = A₂h, A = 2A₂ + Umfang·h; Flächen 2 + 8
$fn = 96;

linear_extrude(height = 6) polygon([[4, 0], [36, 0], [40, 4], [40, 26], [36, 30], [4, 30], [0, 26], [0, 4]]);
