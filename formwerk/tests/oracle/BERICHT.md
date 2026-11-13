# Referenzteile-Prüfung (Oracle)

Erzeugt von `npm run test:oracle` (scripts/oracle.ts) am 09.11.26, 04:26 – Formwerk 1.0.0; Kerne: WASM (replicad-opencascadejs), nativ (7.9.3); OpenSCAD: 2021.01 (CGAL, $fn = 96).

Jeder Fall in [`tests/oracle/`](./) ist ein Teil in Formwerks eigenem Ablauf (`rezept.json`: Schritte wie `formwerk_stapel` bzw. ein Rezept für `rezept.anlegen`), headless über die echte Fern-Schicht abgespielt – in beiden Kernen. Verglichen werden Körperzahl, Volumen und Fläche (relativ, Standard 1e-6), Schwerpunkt und Hülle (absolut, Standard 0,01 mm) und die Flächenzahl, wo die Geometrie sie festlegt, mit den Sollwerten aus `erwartet.json` (Quelle „analytisch“: Formeln in „methode“, Zahlen als Formeln im Fall); „–“ heißt: ohne Sollwert, nicht verglichen. Die Kerne vergleichen sich untereinander über alle gemessenen Größen. Fälle mit Formbaum bekommen dazu den Formabgleich (beidseitiger Oberflächenabstand, abgetastet) zwischen Formwerks Export-Netz und einem Referenznetz aus dem Formbaum (manifold-3d) bzw. aus OpenSCAD und OpenSCAD selbst (CGAL, `teil.scad`) gegen die Sollwerte; alle Fälle mit Roundtrip den Export-Roundtrip STEP, BREP, STL und 3MF-Projekt (je Fall die genannten Formate).

**77 / 77 Fälle grün**. Laufzeit 37,8 s (WASM 11,2 s, nativ 10,2 s).

| Fall | Quelle | WASM | nativ | OpenSCAD | max. Abweichung V rel / A rel / Schwerpunkt mm | Δ Kerne V rel | Formabgleich mm (Form / OpenSCAD) | Roundtrip | Zeit s (WASM / nativ) |
|---|---|---|---|---|---|---|---|---|---|
| 01-quader | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 02-zylinder | analytisch | ✓ | ✓ | ✓ | 3e−12 / 8e−11 / 0,000 | 0 | 0,004 / 0,007 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 03-kugel | analytisch | ✓ | ✓ | ✓ | 5e−11 / 3e−10 / 0,000 | 0 | 0,012 / 0,012 | STEP BREP STL 3MF ✓ | 0,8 / 0,8 |
| 04-quader-durchgangsloch | analytisch | ✓ | ✓ | ✓ | 9e−12 / 2e−11 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,2 |
| 05-vereinen-quader-zylinder | analytisch | ✓ | ✓ | ✓ | 1e−11 / 3e−11 / 0,003 | 0 | 0,003 / 0,006 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 06-schneiden-wuerfel-kugel | analytisch | ✓ | ✓ | ✓ | 8e−9 / 6e−9 / 0,000 | 0 | 0,008 / 0,026 | STEP BREP STL 3MF ✓ | 0,7 / 0,7 |
| 07-abziehen-halbkugel | analytisch | ✓ | ✓ | ✓ | 1e−11 / 6e−12 / 0,001 | 0 | 0,009 / 0,015 | STEP BREP STL 3MF ✓ | 0,4 / 0,3 |
| 08-bohrung-durch-m5 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 1e−10 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 09-bohrung-sackloch-m4 | analytisch | ✓ | ✓ | ✓ | 4e−11 / 4e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 10-bohrung-senkkopf-m4 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 6e−11 / 0,000 | 0 | 0,003 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 11-bohrung-zylinderkopf-m4 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 3e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 12-rundung-alle-kanten | analytisch | ✓ | ✓ | ✓ | 2e−12 / 3e−11 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,5 / 0,4 |
| 13-rundung-eine-kante | analytisch | ✓ | ✓ | ✓ | 1e−11 / 4e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 14-fase-oben | analytisch | ✓ | ✓ | ✓ | 1e−11 / 9e−11 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 15-schale-oben-offen | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 16-schale-aussen | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 17-muster-linear | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 18-muster-kreis-flansch | analytisch | ✓ | ✓ | ✓ | 3e−12 / 2e−11 / 0,000 | 0 | 0,005 / 0,027 | STEP BREP STL 3MF ✓ | 0,5 / 0,4 |
| 19-spiegeln-vereinen | analytisch | ✓ | ✓ | ✓ | 6e−12 / 4e−11 / 0,001 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 20-pushpull-eben | analytisch | ✓ | ✓ | ✓ | 4e−12 / 5e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 21-pushpull-rund | analytisch | ✓ | ✓ | ✓ | 1e−11 / 2e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 22-skizze-rechteck-mit-kreis | analytisch | ✓ | ✓ | ✓ | 1e−11 / 7e−11 / 0,000 | 0 | 0,002 / 0,004 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 23-skizze-polylinie-l | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 24-skizze-ecken-gerundet | analytisch | ✓ | ✓ | ✓ | 5e−12 / 3e−11 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 25-skizze-bogen-halbkreis | analytisch | ✓ | ✓ | ✓ | 3e−11 / 7e−11 / 0,001 | 0 | 0,003 / 0,011 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 26-ebene-versetzt | analytisch | ✓ | ✓ | ✓ | 1e−12 / 7e−11 / 0,000 | 0 | 0,002 / 0,004 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 27-ebene-mittig-spiegeln | analytisch | ✓ | ✓ | ✓ | 4e−11 / 1e−10 / 0,001 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 28-drehen-um-z | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 29-skalieren | analytisch | ✓ | ✓ | ✓ | 2e−11 / 4e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 30-magnet-taschen | analytisch | ✓ | ✓ | ✓ | 3e−11 / 4e−12 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,2 / 0,2 |
| 31-vase-kegelstumpf | analytisch | ✓ | ✓ | ✓ | 6e−12 / 6e−11 / 0,001 | 0 | 0,009 / 0,010 | STEP BREP STL 3MF ✓ | 0,3 / 0,2 |
| 32-netz-umwandeln-platte | analytisch | ✓ | ✓ | ✓ | 9e−10 / 3e−10 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 33-stl-winkel-eben | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 34-stl-bolzen-zylinder | analytisch | ✓ | ✓ | ✓ | 1e−9 / 5e−10 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 35-netz-boolean | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STL 3MF ✓ | 0,0 / 0,0 |
| 36-rezept-platte-parametrisch | analytisch | ✓ | ✓ | ✓ | 5e−12 / 8e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 37-vereinen-deckungsgleiche-zylinder | analytisch | ✓ | ✓ | ✓ | 3e−12 / 8e−11 / 0,000 | 0 | 0,002 / 0,005 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 38-abziehen-teilt-koerper | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 39-rundung-kreiskante | analytisch | ✓ | ✓ | ✓ | 2e−11 / 9e−11 / 0,000 | 0 | 0,005 / 0,009 | STEP BREP STL 3MF ✓ | 0,7 / 0,6 |
| 40-fase-bohrungskante | analytisch | ✓ | ✓ | ✓ | 2e−11 / 7e−11 / 0,000 | 0 | 0,003 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 41-bohrung-gedrehter-koerper | analytisch | ✓ | ✓ | ✓ | 6e−11 / 6e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 42-pushpull-hochkant | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 43-zylinder-achse-x | analytisch | ✓ | ✓ | ✓ | 8e−11 / 2e−10 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 44-muster-kreis-vereint | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 45-koerpermass | analytisch | ✓ | ✓ | ✓ | 2e−11 / 3e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 46-netz-schneiden | analytisch | ✓ | ✓ | – | 0 / 0 / 0,000 | 0 | – / – | 3MF ✓ | 0,0 / 0,0 |
| 47-spiegeln-an-ort-bohrung | analytisch | ✓ | ✓ | ✓ | 3e−12 / 6e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 48-skalieren-dann-runden | analytisch | ✓ | ✓ | ✓ | 2e−11 / 6e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 49-spiegeln-pushpull | analytisch | ✓ | ✓ | ✓ | 2e−11 / 2e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 50-ebene-winkel-zylinder | analytisch | ✓ | ✓ | ✓ | 3e−11 / 1e−10 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 51-bohrung-mutterfalle-m3 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 3e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 52-bohrung-einschmelz-m3 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 1e−10 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 53-schale-dann-innen-runden | analytisch | ✓ | ✓ | ✓ | 1e−11 / 3e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 54-winkel-innen-aussen-rundung | analytisch | ✓ | ✓ | ✓ | 2e−11 / 8e−11 / 0,002 | 0 | 0,003 / 0,006 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 55-skizze-tasche-auf-flaeche | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 56-skizze-zapfen-auf-flaeche | analytisch | ✓ | ✓ | ✓ | 3e−12 / 5e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 57-bohrung-waagrecht-tropfen | analytisch | ✓ | ✓ | ✓ | 5e−12 / 9e−13 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 58-bohrung-von-unten-opferschicht | analytisch | ✓ | ✓ | ✓ | 2e−11 / 9e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 59-pushpull-kugel | analytisch | ✓ (Fehler erwartet) | ✓ | ✓ | 2e−11 / 3e−10 / 0,000 | – | 0,012 / 0,013 | STEP BREP STL 3MF ✓ | 0,0 / 1,1 |
| 60-inlay-erhaben | analytisch | ✓ | ✓ | – | 1e−16 / 0 / 0,000 | 0 | – / – | STEP BREP 3MF ✓ | 0,2 / 0,2 |
| 61-skizzenmass-hochziehen | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 62-erzeuger-setzen | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 63-skizze-versatz-rahmen | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 64-skizze-eckfasen | analytisch | ✓ | ✓ | ✓ | 0 / 4e−12 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 65-bohrung-gewinde-kernloch-m3 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 9e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 66-bohrung-kopf-und-mutter-m3 | analytisch | ✓ | ✓ | ✓ | 2e−11 / 1e−10 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 67-ausschnitt-probestueck | analytisch | ✓ | ✓ | – | 2e−11 / 1e−10 / – | 0 | – / – | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 68-pushpull-schraege-flaeche | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,0 / 0,0 |
| 69-rezept-neu-abspielen | analytisch | ✓ | ✓ | ✓ | 0 / 7e−11 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,2 / 0,2 |
| 70-netz-verschoben-umwandeln | analytisch | ✓ | ✓ | ✓ | 9e−10 / 3e−10 / 0,000 | 0 | 0,002 / 0,003 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 71-netz-boolean-gedreht | analytisch | ✓ | ✓ | ✓ | 4e−5 / 7e−6 / 0,001 | 0 | 0,002 / 0,002 | STL 3MF ✓ | 0,0 / 0,0 |
| 72-netz-bohrung | analytisch | ✓ | ✓ | ✓ | 8e−6 / 4e−6 / 0,000 | 0 | 0,002 / 0,001 | STL 3MF ✓ | 0,1 / 0,0 |
| 73-ebene-senkrecht-skizze | analytisch | ✓ | ✓ | ✓ | 6e−11 / 2e−10 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 74-spiegeln-an-ebene-unter-boden | analytisch | ✓ | ✓ | ✓ | 7e−11 / 1e−10 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,2 / 0,1 |
| 75-skalieren-auf-mass | analytisch | ✓ | ✓ | ✓ | 1e−11 / 4e−11 / 0,000 | 0 | 0,002 / 0,002 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |
| 76-drehen-kopie-um-punkt | analytisch | ✓ | ✓ | ✓ | 0 / 0 / 0,000 | 0 | 0,000 / 0,000 | STEP BREP STL 3MF ✓ | 0,1 / 0,0 |
| 77-boolean-schneiden-befehl | analytisch | ✓ | ✓ | ✓ | 6e−10 / 8e−11 / 0,000 | 0 | 0,002 / 0,001 | STEP BREP STL 3MF ✓ | 0,1 / 0,1 |

## Eingeschränkte Vergleiche je Kern

- **59-pushpull-kugel (WASM):** erwartet einen Fehler mit „Desktop-Kern“ – Kern-Vertrag flaechenVersetzen: Kugeln, Kegel und Tori versetzt nur fwkern über BRepOffset_MakeOffset, der WASM-Adapter meldet nicht_unterstuetzt (kein eigener OCCT-WASM-Bau, F11 offene Frage 1)

## Methoden

| Fall | Volumen mm³ | Methode |
|---|---|---|
| 01-quader | 24000 | Quader a × b × c ab dem Ursprung: V = abc, A = 2(ab + bc + ca), Schwerpunkt in der Mitte |
| 02-zylinder | 35342,9 | Zylinder r, h: V = πr²h, A = 2πr² + 2πrh, Schwerpunkt auf der Achse in halber Höhe; Flächen: Mantel, Boden, Deckel |
| 03-kugel | 4188,79 | Kugel r: V = 4/3 πr³, A = 4πr², Schwerpunkt in der Mitte, eine Fläche |
| 04-quader-durchgangsloch | 45738,1 | Quader a × b × c minus mittiger Durchgang r: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc; mittig, also Schwerpunkt in der Quadermitte; Flächen 6 + Bohrungsmantel |
| 05-vereinen-quader-zylinder | 45571,7 | Quader [0,a]²×[0,c] ∪ Zylinder r an (a, a/2), z 0…H: V = a²c + halber Zylinder außen (x > a, z < c; Schwerpunkt x = a + 4r/3π) + voller Zylinder z c…H; A = Boden (a² + πr²/2) + Quaderdeckel (a² − πr²/2) + Zylinderdeckel πr² + drei Seiten 3ac + Seite x = a ohne die Sehne 2r × c + Mantel (πrH außen + πr(H − c) innen oben) |
| 06-schneiden-wuerfel-kugel | 54454,3 | Würfel [−s, s]³ ∩ Kugel R (s < R < s√2): Kugel minus 6 Kappen der Höhe h = R − s (sie überlappen nicht, weil 2s² > R²): V = 4/3 πR³ − 6 · πh²(3R − h)/3, A = 4πR² − 6 · 2πRh + 6 · π(R² − s²); Flächen 6 Kreisscheiben + Kugelrest |
| 07-abziehen-halbkugel | 42931,4 | Quader a × a × c (z −c…0) minus Halbkugel r: V = a²c − 2/3 πr³ (Schwerpunkt der Halbkugel z = −3r/8), A = 2(a² + 2ac) − πr² + 2πr²; Flächen 6 + Kugel |
| 08-bohrung-durch-m5 | 11744,8 | M5 Durchgang = ISO 273 mittel 5,5 + Startzugabe Loch 0,2 → d = 5,7; Platte a × b × c minus Zylinder r = d/2 durch: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc, mittig |
| 09-bohrung-sackloch-m4 | 11895,9 | M4 Durchgang = ISO 273 mittel 4,5 + Zugabe 0,2 → d = 4,7, flacher Grund t = 6 unter der Oberseite: V = abc − πr²t; A = 2(ab + bc + ca) + 2πrt (Deckel verliert, Grund gewinnt πr²); Schwerpunkt z aus Platte (c/2) minus Loch (c − t/2); Flächen 6 + Mantel + Grund |
| 10-bohrung-senkkopf-m4 | 11771,4 | M4 Senkkopf: Schaft d = 4,5 + 0,2 = 4,7, Senkung D = 9,18 (DIN 74) + Startzugabe Kopf 0,25 = 9,43, Kegel 90° → Tiefe h = (D − d)/2; V = abc − πrs²(c − h) − Kegelstumpf πh(rk² + rk·rs + rs²)/3 (Schwerpunkt h(rs² + 2rs·rk + 3rk²)/(4(rs² + rs·rk + rk²)) über seiner kleinen Seite); A = 2(ab + bc + ca) − πrk² − πrs² + 2πrs(c − h) + π(rk + rs)·h√2; Flächen 6 + Schaft + Kegel |
| 11-bohrung-zylinderkopf-m4 | 11660,4 | M4 Zylinderkopf (ISO 4762): Schaft d = 4,5 + 0,2 = 4,7; Senkung DIN 974-1 D = 8 + Kopfzugabe 0,25 = 8,25, Tiefe t = 4,4 + Kopftiefe-Zugabe 0,2 = 4,6; V = abc − πrs²(c − t) − πrk²t; A = 2(ab + bc + ca) − 2πrs² + 2πrk·t + 2πrs(c − t) (Deckel −πrk², Boden −πrs², Absatz +π(rk² − rs²)); Flächen 6 + Schaft + Senkungsmantel + Absatz |
| 12-rundung-alle-kanten | 23340,8 | Alle Kanten r gerundet = innerer Quader (a − 2r)(b − 2r)(c − 2r) um eine Kugel r gewachsen (Steiner): V = a'b'c' + 2r(a'b' + b'c' + c'a') + πr²(a' + b' + c') + 4/3 πr³, A = 2(a'b' + b'c' + c'a') + 2πr(a' + b' + c') + 4πr²; Flächen 6 Ebenen + 12 Viertelzylinder + 8 Kugelachtel |
| 13-rundung-eine-kante | 11922,7 | Eine Kante der Länge a mit r gerundet: es fehlt der Zwickel (Quadrat r² minus Viertelkreis, Fläche (1 − π/4)r²) längs a; V = abc − (1 − π/4)r²a; A = 2(ab + bc + ca) − 2ra + πra/2 − 2(1 − π/4)r²; Schwerpunkt des Zwickels aus Quadrat (r/2) minus Viertelkreis (Mitte r von der Ecke, 4r/3π zur Ecke hin); Flächen 6 + Rundung |
| 14-fase-oben | 23730,7 | Vier Oberkanten s gefast (45°, Gehrung an den Ecken): unterer Quader a × b × (c − s) plus Kappe mit Querschnitt (a − 2s + 2t)(b − 2s + 2t) in der Tiefe t ≤ s – V und Moment durch genaue Polynom-Integration; A = Boden ab + Seiten 2(a + b)(c − s) + Deckel (a − 2s)(b − 2s) + vier Trapeze mit Schräge s√2; Flächen 10 |
| 15-schale-oben-offen | 13632 | Quader a × b × c minus Innenraum (a − 2w)(b − 2w)(c − w) ab z = w (scharfe Innenecken); A = Boden + Außenseiten + Rand + Innenboden + Innenwände = 2ab + 2(a + b)c + 2(a + b − 4w)(c − w); Flächen 5 außen + Rand + 5 innen |
| 16-schale-aussen | 4672 | Außen-Schale w (scharfe Ecken): Quader (a + 2w)(b + 2w)(c + w) ab (−w, −w, −w) minus der alte Quader a × b × c als Innenraum; A = Boden + Außenseiten + Rand ((a + 2w)(b + 2w) − ab) + Innenboden ab + Innenwände 2(a + b)c; Flächen 11 |
| 17-muster-linear | 4000 | n Würfel der Kante k im Abstand d längs X: V = nk³, A = 6nk², Schwerpunkt x = (n − 1)d/2 + k/2, Hülle x 0 … (n − 1)d + k; n Körper mit je 6 Flächen |
| 18-muster-kreis-flansch | 66758,8 | Ring R/r × h minus 6 Durchgänge rh auf dem Radius t: V = π(R² − r²)h − 6πrh²h, A = 2π(R² − r²) + 2π(R + r)h + 6(2πrh·h − 2πrh²); sechszählig, also Schwerpunkt auf der Achse; Flächen Deckel, Boden, Außen- und Innenmantel, 6 Lochmäntel |
| 19-spiegeln-vereinen | 21392,9 | Block [−a, a] × [0, a] × [0, c] (Original + Spiegelbild an x = 0) plus zwei Zapfen r × h bei (±a/2, a/2) auf dem Deckel: V = 2a²c + 2πr²h, A = 2(2a·a + a·c + 2a·c) + 2 · 2πrh (der Deckel verliert und der Zapfen gewinnt je πr²); Schwerpunkt z aus Block (c/2) und Zapfen (c + h/2) |
| 20-pushpull-eben | 17617,2 | Oberseite um dz versetzt: Platte a × b × (c + dz) mit Durchgang d = 5,5 + 0,2 durch die ganze neue Höhe: V = abH − πr²H, A = 2(ab + bH + Ha) − 2πr² + 2πrH mit H = c + dz; Flächen 7 |
| 21-pushpull-rund | 11874,3 | Bohrung auf den neuen Durchmesser d = 4 versetzt: V = abc − π(d/2)²c, A = 2(ab + bc + ca) − 2π(d/2)² + πdc; mittig; Flächen 7 |
| 22-skizze-rechteck-mit-kreis | 10994,7 | Region Rechteck a × b ohne Kreis r, um h hochgezogen: V = (ab − πr²)h, A = 2(ab − πr²) + 2(a + b)h + 2πrh; Flächen 7 |
| 23-skizze-polylinie-l | 14720 | L aus den Rechtecken 60 × 8 und 8 × 32 (Schwerpunkt aus beiden), h hoch: V = A₂h, A = 2A₂ + Umfang·h; Flächen 2 + 6 Seiten |
| 24-skizze-ecken-gerundet | 7071,24 | Rechteck a × b mit vier Eckrundungen R: Fläche ab − (4 − π)R², Umfang 2(a + b) − 8R + 2πR; um h hochgezogen: V = A₂h, A = 2A₂ + Umfang·h; symmetrisch; Flächen 2 + 4 Ebenen + 4 Viertelzylinder |
| 25-skizze-bogen-halbkreis | 6283,19 | Halbkreis r (y ≥ 0) um h hochgezogen: V = πr²h/2, A = πr² + 2rh + πrh, Schwerpunkt y = 4r/3π (Halbkreisfläche), z = h/2; Flächen Deckel, Boden, Ebene y = 0, Halbzylinder |
| 26-ebene-versetzt | 17206,4 | Block a × a × c und Zylinder r × h auf der Ebene z = c + d (versetzt um d): V = a²c + πr²h, A = 2(a² + 2ac) + 2πr² + 2πrh; zwei Körper, Schwerpunkt z aus c/2 und c + d + h/2 |
| 27-ebene-mittig-spiegeln | 8804,25 | Mittelebene x = a/2 zwischen den Seiten; Zapfen bei x = 8 gespiegelt nach x = a − 8: V = abc + 2πr²h, A = 2(ab + bc + ca) + 2 · 2πrh; Schwerpunkt z aus c/2 und c + h/2; Flächen 6 + 2 Mäntel + 2 Deckel |
| 28-drehen-um-z | 4000 | Drehung um die Mitte (a/2, b/2): Volumen, Fläche und Schwerpunkt bleiben; Hülle ± (a cos 45° + b sin 45°)/2 um die Mitte |
| 29-skalieren | 26045,7 | Gleichmäßig ×k um die Mitte der Unterseite (a/2, b/2, 0): V = k³(abc − πr²c), A = k²(2(ab + bc + ca) − 2πr² + 2πrc); Hülle um die Mitte gestreckt, z ab 0 |
| 30-magnet-taschen | 15712,5 | Magnet 6 × 2, Art kleben (Startwerte): Tasche Ø 6 + Spiel 0,45 = 6,45, Tiefe 2 + Luft 0,2 = 2,2, offen von oben; V = a²c − 4πr²t, A = 2(a² + 2ac) + 4 · 2πrt (je Tasche Deckel −πr², Grund +πr²); symmetrisch, Schwerpunkt z aus c/2 und c − t/2; Flächen 6 + 4 × (Mantel, Grund) |
| 31-vase-kegelstumpf | 43982,3 | Drehkörper eines geraden Profils = Kegelstumpf r1 → r2 über H: V = πH(r1² + r1r2 + r2²)/3, A = πr1² + πr2² + π(r1 + r2)√(H² + (r2 − r1)²), Schwerpunkt z = H(r1² + 2r1r2 + 3r2²)/(4(r1² + r1r2 + r2²)) |
| 32-netz-umwandeln-platte | 5607,3 | Nach dem Umwandeln ist die Bohrung ein echter Zylinder r (Achse und Radius per Ausgleich durch die Netzpunkte, die auf dem Kreis liegen): V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc; Flächen 6 Ebenen + Zylinder |
| 33-stl-winkel-eben | 24000 | L-Profil in XZ (0,0)–(50,0)–(50,10)–(20,10)–(20,25)–(0,25), 30 tief: Profilfläche 50 · 10 + 20 · 15, Umfang 150; V = A₂ · 30, A = 2A₂ + 150 · 30, Schwerpunkt aus den Rechtecken; die Ebenen sind exakt, also auch das Volumen; Flächen 8 |
| 34-stl-bolzen-zylinder | 6301,59 | Die Netzpunkte des 64-Ecks liegen auf dem Kreis r, der Ausgleich findet den echten Zylinder: V = abc + πr²h, A = 2(ab + bc + ca) + 2πrh (Deckel −πr², Bolzendeckel +πr²); Schwerpunkt aus Platte und Bolzen; Flächen 6 + Mantel + Deckel |
| 35-netz-boolean | 1500 | Vereinigung zweier Würfel k, um k/2 versetzt = Quader 1,5k × k × k (nur Ebenen, also exakt auch als Netz): V = 1,5k³, A = 2(1,5k² + k² + 1,5k²) |
| 36-rezept-platte-parametrisch | 11261,8 | Grundriss a × b mit vier Eckrundungen R minus Kreis r = loch/2: Fläche A₂ = ab − (4 − π)R² − πr², Außenumfang 2(a + b) − 8R + 2πR; V = A₂h, A = 2A₂ + (Außenumfang + 2πr)h; Flächen 2 + 4 Ebenen + 4 Rundungen + Bohrung |
| 37-vereinen-deckungsgleiche-zylinder | 15708 | Vereinigung koaxialer Zylinder gleichen Radius = ein Zylinder r × H (H = 50): V = πr²H, A = 2πr² + 2πrH; eine Mantelfläche (die beiden Mäntel liegen auf derselben Fläche), also 3 Flächen |
| 38-abziehen-teilt-koerper | 28000 | Zwei Quader 35 × 20 × 20 (x 0…35 und 45…80): V = 2abc, A = 2 · 2(ab + bc + ca), Schwerpunkt in der Mitte; zwei Körper mit je 6 Flächen |
| 39-rundung-kreiskante | 13963,3 | Drehkörper (Pappus): es fehlt der Zwickel (1 − π/4)r² an der Ecke (R, h), sein Schwerpunkt aus Quadrat minus Viertelkreis (Mitte (R − r, h − r), 4r/3π zur Ecke); V = πR²h − 2πρ·A_z; z-Moment des gedrehten Zwickels genau 2π∫∫ρz dA (Quadrat ∫ρ dρ·∫z dz minus Viertelkreis c_ρc_z·πr²/4 + (c_ρ + c_z)r³/3 + r⁴/8), nicht V_z · z̄ der ebenen Fläche; A = πR² + π(R − r)² + 2πR(h − r) + Viertelbogen πr/2 um ρ_b = R − r + 2r/π (Pappus); Flächen Boden, Deckel, Mantel, Rundung |
| 40-fase-bohrungskante | 11483,7 | Fase s am Lochrand: zusätzlich fehlt der Ring mit dem Dreieck (r, H − s), (r, H), (r + s, H) als Querschnitt – Pappus mit den genauen Dreiecksintegralen ∫ρ dA = A(Σρ)/3 und ∫ρz dA = A/12 · ((Σρ)(Σz) + Σρz); A = Deckel ab − π(r + s)² + Boden ab − πr² + Seiten 2(a + b)H + Lochmantel 2πr(H − s) + Kegel π(2r + s)s√2; Flächen 6 + Loch + Kegel |
| 41-bohrung-gedrehter-koerper | 7489,65 | Gedreht um die Mitte (20, 10): Quader x 10…30, y −10…30; zwei Durchgänge d = 5,5 + 0,2 bei (20, 10) und (20, 25): V = abc − 2πr²c, A = 2(ab + bc + ca) − 4πr² + 4πrc, Schwerpunkt y aus Quader (10) und Löchern (10, 25); Flächen 6 + 2 |
| 42-pushpull-hochkant | 9000 | 90° um Y um die Mitte (20, 10, 5): x 15…25, z −15…25, auf den Boden gehalten z 0…40; die Oberseite (früher x = 0) um dz = 5 versetzt: Quader c × b × (a + dz) ab (15, 0, 0): V = cb(a + dz), A = 2(cb + b(a + dz) + (a + dz)c) |
| 43-zylinder-achse-x | 2356,19 | Zylinder r × h mit Achse +X durch (0, 0, z0): V = πr²h, A = 2πr² + 2πrh, Schwerpunkt (h/2, 0, z0); Flächen 3 |
| 44-muster-kreis-vereint | 3420 | Kreuz aus zwei Balken 2L × w, die sich im Quadrat w × w überlappen: Grundfläche 2 · 2Lw − w², Umfang 4w + 8(L − w/2); um t hoch: V = A₂t, A = 2A₂ + Umfang·t; symmetrisch; Flächen Deckel, Boden, 12 Seiten |
| 45-koerpermass | 17705,5 | Getriebene Körpermaße per Push/Pull: Dicke H = 15, Bohrung d = 5: V = abH − π(d/2)²H, A = 2(ab + bH + Ha) − 2π(d/2)² + πdH; Flächen 7 (die Maße selbst sind keine Körper) |
| 46-netz-schneiden | 1500 | Quader 15 × 10 × 10 an z = 5 geteilt: zwei Hälften 15 × 10 × 5; V bleibt 1500, A = 800 + 2 · 15 · 10 (zwei Schnittflächen); Roundtrip nur als 3MF-Projekt – im STL berühren sich die Hälften an z = 5 und verschweißen beim Einlesen zu einem Netz |
| 47-spiegeln-an-ort-bohrung | 14516,4 | L (Rechtecke 60 × 8 und 8 × 32) an x = 30 gespiegelt: x → 60 − x; M3-Durchgang d = 3,4 + 0,2 bei (56, 30) durch h: V = A₂h − πr²h, A = 2A₂ + Uh − 2πr² + 2πrh; Schwerpunkt aus dem gespiegelten L und dem Loch; Flächen 8 + Loch |
| 48-skalieren-dann-runden | 7922,74 | ×2 um die Unterseitenmitte (10, 5, 0): Quader 40 × 20 × 10 ab (−10, −5, 0); Kante r = 3 (Welt) gerundet wie Fall 13: V = abc − (1 − π/4)r²a, A = 2(ab + bc + ca) − 2ra + πra/2 − 2(1 − π/4)r², Zwickel-Schwerpunkt aus Quadrat minus Viertelkreis |
| 49-spiegeln-pushpull | 11575,9 | Spiegelung an x = 20 legt die Bohrung nach x = 30; Oberseite um 5 versetzt, die Bohrung wächst mit: V = abH − πr²H (H = 15), A = 2(ab + bH + Ha) − 2πr² + 2πrH; Schwerpunkt x aus Platte (20) und Loch (30); Flächen 7 |
| 50-ebene-winkel-zylinder | 12150,8 | Ebene durch (x, 0, 10) mit Normale n = (0, −sin 30°, cos 30°); Kreismitte P = (20, 10 cos 30°, 10 + 10 sin 30°) in ihr, Zylinder r × h längs n: V = abc + πr²h, A = 2(ab + bc + ca) + 2πr² + 2πrh, Zylinder-Schwerpunkt P + h/2·n; Hülle des Zylinders je Achse: Kreis ± r·√(1 − nᵢ²), Deckel um h·nᵢ versetzt; zwei Körper |
| 51-bohrung-mutterfalle-m3 | 11848,4 | M3: Durchgang d = 3,4 + 0,2; Mutter ISO 4032 SW 5,5 + Zugabe Sechskant 0,25 = 5,75, Tiefe m 2,4 + Mutterzugabe 0,3 = 2,7; Sechseck-Fläche √3/2 · SW², Seitenlänge SW/√3: V = abc − √3/2·SW²·t − πrs²(c − t); A = 2(ab + bc + ca) − 2πrs² + 6(SW/√3)t + 2πrs(c − t); Schwerpunkt z aus Platte, Tasche (c − t/2) und Schaft; Flächen 6 + 6 Taschenwände + Taschengrund + Schaft; Form: das Werkzeug legt die erste Sechseck-Ecke in die x-Richtung der Fläche (bohrgeometrie drehung 0; Deckfläche des Quaders: Welt-X), Umkreis R6 = SW/√3 |
| 52-bohrung-einschmelz-m3 | 11877,9 | M3 ruthex: Tasche Ø 4 + Zugabe 0,1 = 4,1, Tiefe Länge 5,7 + Zuschlag 0,8 = 6,5, Einführfase f = 0,3 (45°), Schaft d = 3,4 + 0,2 bis unten; V = abc − πre²te − Fasenring (Pappus mit den Dreiecksintegralen wie Fall 40) − πrs²(c − te); A = Deckel ab − π(re + f)² + Boden ab − πrs² + Seiten 2(a + b)c + Taschenwand 2πre(te − f) + Taschengrund π(re² − rs²) + Schaft 2πrs(c − te) + Kegel π(2re + f)f√2; Flächen 6 + 4 |
| 53-schale-dann-innen-runden | 14016,6 | Schale wie Fall 15 (V₀, A₀); jede der vier Innenecken bekommt den Zwickel (1 − π/4)r² über die Innenhöhe c − w dazu: V = V₀ + 4(1 − π/4)r²(c − w); Fläche: je Ecke fallen 2r(c − w) Wand weg und πr(c − w)/2 Rundung kommt dazu, Innenboden verliert und Rand gewinnt je (1 − π/4)r²: A = A₀ + 4(π/2 − 2)r(c − w); Schwerpunkt z aus Schale und Zwickeln (Mitte der Innenhöhe); Flächen 11 + 4 |
| 54-winkel-innen-aussen-rundung | 14170,6 | L aus 60 × 8 und 8 × 32 (Fläche 736, Umfang 200), h = 20; Innenecke (8, 8) mit r gerundet: + Zwickel (1 − π/4)r², Außenecke (0, 0) mit R = r + 8 (gleiche Mitte (12, 12)): − Zwickel (1 − π/4)R²; Zwickel-Schwerpunkte aus Quadrat minus Viertelkreis (4ρ/3π von der Mitte); Umfang: je Ecke 2ρ weg, πρ/2 dazu; V = A₂h, A = 2A₂ + Uh; Flächen 8 + 2 Rundungen |
| 55-skizze-tasche-auf-flaeche | 11200 | Tasche u × v × t in der Oberseite (Region berührt den Körper, nach innen = abziehen): V = abc − uvt, A = 2(ab + bc + ca) + 2(u + v)t (Deckel verliert, Taschengrund gewinnt uv); Schwerpunkt aus Platte und Tasche (Mitte (20, 15, c − t/2)); Flächen 6 + 5 |
| 56-skizze-zapfen-auf-flaeche | 12471,2 | Zapfen r × h auf der Oberseite (nach außen = vereinen): V = abc + πr²h, A = 2(ab + bc + ca) + 2πrh; Schwerpunkt z aus c/2 und c + h/2; Flächen 6 + Mantel + Deckel |
| 57-bohrung-waagrecht-tropfen | 7782,52 | Tropfen = Kreis r ∪ Drachen aus der Mitte, den Tangentenpunkten unter ±45° und der Spitze r√2 darüber: Fläche r²(3π/4 + 1), Umfang (3π/2 + 2)r; Schwerpunkt des Zusatzes (Drachen r² bei r/√2 minus 90°-Sektor bei 4√2r/3π) → Tropfen-Schwerpunkt r(1/√2 − √2/3)/(3π/4 + 1) über der Achse; d = 3,4 + 0,2; V = abc − A_t·b, A = 2(ab + bc + ca) − 2A_t + U_t·b; Flächen 6 + Bogen + 2 Flanken |
| 58-bohrung-von-unten-opferschicht | 11663,9 | Senkung DIN 974-1 rk = (8 + 0,25)/2, Tiefe t = 4,4 + 0,2 von unten; Opferschicht s = 0,2 (Startwert) bleibt; Schaft rs = (4,5 + 0,2)/2 von t + s bis oben: V = abc − πrk²t − πrs²(c − t − s); A = 2(ab + bc + ca) + 2πrk·t + 2πrs(c − t − s) (Boden −πrk², Senkungsdecke +πrk², Deckel −πrs², Schaftgrund auf der Schicht +πrs²); Flächen 6 + 4 |
| 59-pushpull-kugel | 7238,23 | Kugelfläche um d entlang der Außennormale versetzt = Kugel r + d um dieselbe Mitte: V = 4/3 π(r + d)³, A = 4π(r + d)²; eine Fläche |
| 60-inlay-erhaben | 4000 | Tasche u × v × t (t = 1) in der Oberseite c = 9,95, Einleger u × v × (t + ü) mit ü = 0,25 in der Tasche, Spalt 0: V = a²c − uvt + uv(t + ü); A = Platte mit Tasche 2a² + 4ac + 2(u + v)t plus Einleger 2uv + 2(u + v)(t + ü); Schwerpunkt aus Platte, Tasche (Mitte (9, 9, c − t/2)) und Einleger (Mitte (9, 9, c − t + (t + ü)/2)); Flächen 11 + 6 |
| 61-skizzenmass-hochziehen | 9600 | Untere Linie a → L symmetrisch um ihre Mitte (x = a/2): Rechteck x a/2 − L/2 … a/2 + L/2, y 0 … b; hochgezogen h: V = Lbh, A = 2(Lb + bh + hL), Schwerpunkt (a/2, b/2, h/2); Flächen 6 |
| 62-erzeuger-setzen | 18000 | Breite a → B um die Grundflächen-Mitte (a/2, b/2, 0), Höhe c → H nach oben: Quader B × b × H ab (a/2 − B/2, 0, 0): V = BbH, A = 2(Bb + bH + HB), Schwerpunkt (a/2, b/2, H/2) |
| 63-skizze-versatz-rahmen | 1280 | Versatz w nach außen mit geteilten (spitzen) Ecken: Außenrechteck (a + 2w)(b + 2w); Rahmen-Region = Außen − Innen, um h hoch: V = ((a + 2w)(b + 2w) − ab)h, A = 2 · Region + (Außenumfang + Innenumfang)h; Flächen 2 + 4 + 4 |
| 64-skizze-eckfasen | 7008 | Rechteck a × b mit vier gleichschenkligen Eckfasen s: Fläche ab − 4 · s²/2, Umfang 2(a + b) − 8s + 4s√2; um h hoch: V = A₂h, A = 2A₂ + Umfang·h; Flächen 2 + 8 |
| 65-bohrung-gewinde-kernloch-m3 | 11950,5 | M3 Kernloch d = 2,5 (ISO 2306) + Zugabe Kernloch 0, Einführfase f = 0,3 (45°) am Eintritt: V = abc − πr²c − Fasenring (Dreieck (r, c − f), (r, c), (r + f, c), Pappus mit den Dreiecksintegralen); A = Deckel ab − π(r + f)² + Boden ab − πr² + Seiten 2(a + b)c + Lochmantel 2πr(c − f) + Kegel π(2r + f)f√2; Flächen 6 + Mantel + Kegel |
| 66-bohrung-kopf-und-mutter-m3 | 11758,2 | Oben Senkung DIN 974-1 rk = (6,5 + 0,25)/2 × tk = 3,4 + 0,2; unten Mutter ISO 4032 SW 5,5 + 0,25 × tm = 2,4 + 0,3 (Sechseck √3/2·SW², Seite SW/√3); dazwischen Schaft rs = (3,4 + 0,2)/2 von der Senkung bis zur Opferschicht s = 0,2 über der Mutter-Tasche: V = abc − πrk²tk − √3/2·SW²·tm − πrs²(c − tk − tm − s); A = 2(ab + bc + ca) + 2πrk·tk + 6(SW/√3)tm + 2πrs(c − tk − tm − s) (Deckel −πrk², Absatz +π(rk² − rs²), Schaftgrund +πrs², Boden −Sechseck, Taschendecke +Sechseck); Flächen 6 + 2 + 2 + 7; Form: erste Sechseck-Ecke in der x-Richtung der Fläche (bohrgeometrie drehung 0, Deckfläche: Welt-X; die Gegenseite ist längs der Achse gespiegelt, das Sechseck bleibt), Umkreis R6 = SW/√3 |
| 67-ausschnitt-probestueck | 17394,5 | Platte a × a × c minus Loch r bleibt; dazu das Stück Box u × u (höher als die Platte) ∩ Platte = u × u × c minus dasselbe Loch: V = (a² − πr²)c + (u² − πr²)c, A = [2(a² − πr²) + 4ac + 2πrc] + [2(u² − πr²) + 4uc + 2πrc]; das Stück liegt rechts neben der Szene – Lage, Schwerpunkt und Hülle hängen davon ab, darum gibt es für sie keinen Sollwert (die Kerne vergleichen sie untereinander); Flächen 7 + 7 (verglichen: koerper, volumen, flaeche, flaechen) |
| 68-pushpull-schraege-flaeche | 9000 | Lokal ein Quader (a + d) × b × c ab dem Ursprung, um 30° um die alte Mitte (a/2, b/2) gedreht: V = (a + d)bc, A = 2((a + d)b + bc + c(a + d)); Schwerpunkt = alte Mitte + d/2 · (cos 30°, sin 30°); Hülle aus den gedrehten Ecken |
| 69-rezept-neu-abspielen | 21248 | Wie Fall 36 mit den neuen Werten a = 70, b = 40, R = 6, r = 6, h = 8: A₂ = ab − (4 − π)R² − πr², V = A₂h, A = 2A₂ + (2(a + b) − 8R + 2πR + 2πr)h; mit R = r ist (4 − π)R² + πr² = 4R² – also A₂ = ab − 4R² glatt; Flächen 11 |
| 70-netz-verschoben-umwandeln | 5607,3 | Wie Fall 32 (Platte a × b × c minus Zylinder r, nach dem Umwandeln echt), um (dx, 0, dz) verschoben: V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc, Schwerpunkt und Hülle verschoben; Flächen 7 |
| 71-netz-boolean-gedreht | 7497,35 | Gedreht: Quader x 10…30, y −10…30, z 0…10; minus Zylinder r × c bei (20, 25): V = abc − πr²c, A = 2(ab + bc + ca) − 2πr² + 2πrc, Schwerpunkt y aus Quader (10) und Loch (25); der Zylinder ist im Netz ein eingeschriebenes Vieleck (Export-Feinheit des Netz-Booleans: Sehne s = 0,0002 × 16 = 0,0032 mm bei 16,5 mm Diagonale): das Loch ist um höchstens s × Mantel 2πrc kleiner – Toleranz rel 2 × s · 2πrc / V, Oberfläche 0,025 mm |
| 72-netz-bohrung | 7796,42 | Würfel k = 20 minus M3-Durchgang d = 3,4 + 0,2 durch die ganze Höhe (der innere Würfel verschwindet im Vereinen): V = k³ − πr²k, A = 6k² − 2πr² + 2πrk; das Loch ist im Netz ein eingeschriebenes Vieleck (Werkzeug „fein“ tesselliert: Sehne s = 0,0002 × 16 = 0,0032 mm): um höchstens s × Mantel 2πrk kleiner – Toleranz rel 2 × s · 2πrk / V, Oberfläche 0,02 mm |
| 73-ebene-senkrecht-skizze | 8113,1 | Block a × b × c und Zylinder r × h mit Achse +X ab x = a + d durch (·, b/2, c/2): V = abc + πr²h, A = 2(ab + bc + ca) + 2πr² + 2πrh; zwei Körper; Schwerpunkt x aus a/2 und a + d + h/2 |
| 74-spiegeln-an-ebene-unter-boden | 2125,66 | Ebene z = −d (Bodenfläche, Normale −Z, um d nach außen versetzt); Teil = Würfel k³ + Zapfen r × h auf dem Deckel, gespiegelt an z = −d: z → −2d − z, Kopie z −2d − (k + h) … −2d; zwei Körper, V = 2(k³ + πr²h), A = 2(6k² + 2πrh), Schwerpunkt in z = −d; Flächen je 6 + Mantel + Deckel |
| 75-skalieren-auf-mass | 31497,3 | Faktor k = 80/40 = 2 um (a/2, b/2, 0): V = k³(abc − πr²c), A = k²(2(ab + bc + ca) − 2πr² + 2πrc); das Loch wandert nach (a/2 + k(10 − a/2), b/2) = (0, 10), Radius kr; Schwerpunkt x aus Platte (20) und Loch (0) |
| 76-drehen-kopie-um-punkt | 2000 | Drehung um 180° um (px, py): x → 2px − x, y → 2py − y; Kopie x 30…50, y 0…10; zwei Körper: V = 2abc, A = 2 · 2(ab + bc + ca), Schwerpunkt (px, py, c/2) |
| 77-boolean-schneiden-befehl | 282,743 | Schnittmenge Platte ∩ Zylinder r × 12 = Zylinder r × c (c = 10): V = πr²c, A = 2πr² + 2πrc, Schwerpunkt (10, 10, c/2); Flächen 3 |

Kein Sollwert stammt aus einem Ergebnis von Formwerk oder einem kommerziellen CAD.
