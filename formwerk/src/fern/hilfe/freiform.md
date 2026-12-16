# Freiform & Organisches Modellieren (v1.6)

Mit `freiform.*` baust du über `formwerk_befehl` und `formwerk_stapel` organische Rüstungen, Helme, Schädel, Hörner und Runenklingen – deterministisch, 100 % wasserdicht (0 offene Kanten), 1 Undo-Schritt je Befehl.

## 1. SubD-Kontrollkäfig & scharfe Grate
- `freiform.grundform`: reine Quad-Käfige (`art`: `quadkugel`, `quader`, `zylinder`, `torus`, `schale`, `schaedel`), `subdStufe: 0..4`, `symmetrieX: true`.
- `freiform.auswahl`: wählt `punkt`/`kante`/`flaeche` per `richtung` (`+z`, `-y`, …), `bereich` (`{ min, max }`), `treffer` (`[x,y,z]`), `schleife` (`"loop"`/`"ring"`) oder `indizes`.
- `freiform.extrudieren` (`abstand`, `skalierung`, `vektor`, `einzeln`), `freiform.innenversatz` (`faktor`/`abstand`, `tiefe`), `freiform.schleife` (`anzahl`, `verschiebung: -1..+1`), `freiform.fase` (`breite`).
- `freiform.bruecke` (`vonTreffer`, `nachTreffer`, `segmente`): wasserdichte Augenhöhlen & Visierschlitze.
- `freiform.schaerfe` (`wert: 0..1`): `0` weich organisch, `0.5` definierte Rüstungskante, `1.0` messerscharfer Grat.
- `freiform.verformen`: `weicherZug` (`anker`, `versatz`, `radius`, `kurve`) sowie Deformer `biegen`, `verjuengen` (Hörner/Dornen), `verdrehen`.

## 2. Sculpting-Pinsel & Remeshing
- `freiform.unterteilen` (`stufe: 0..4`, `backen: true`) bäckt den SubD-Käfig als dichtes Sculpt-Netz ein.
- `freiform.pinsel`: Pinselbahn `bahn: [[x,y,z], ...]` (`spline: true`, `radius`, `staerke: -1..+1`, `symmetrieX: true`) mit `pinsel`: `ziehen`, `haken`, `auftragen`, `falte` (Runen/Grate), `abflachen` (Metall-Facetten!), `aufblasen`, `glaetten`. Im Live-Modus (`formwerk_live`) fährt der Zeiger die Bahn ab.
- `freiform.neuVernetzen` (`zielKantenLaengeMm`), `freiform.vereinfachen` (`faktor`/`zielDreiecke`).

## 3. CAD-Brücke & Gliederpuppen-Freischnitt
- `freiform.ausKoerper`: CAD-Körper (z. B. `cosplay--schale`) → gleichmäßiges Sculpt-Netz.
- `freiform.boolesch` (`art`: `vereinen`/`abziehen`/`schnitt`, `werkzeuge`, `spielraumMm`): absturzfrei über `manifold-3d`; mit `spielraumMm: 4` wird die Gliederpuppe sauber freigeschnitten. Danach mit `formwerk_kollisionen` und `formwerk_bild` prüfen!
- `freiform.verdicken` (`wandMm`): verdickt Schalen wasserdicht.

## Kurzrezept (`formwerk_stapel`)
```json
{"schritte":[
  {"befehl":"freiform.grundform","als":"$h","parameter":{"art":"schaedel","subdStufe":2,"symmetrieX":true}},
  {"befehl":"freiform.extrudieren","parameter":{"ziel":"$h","richtung":"+z","abstand":45,"skalierung":0.45}},
  {"befehl":"freiform.schaerfe","parameter":{"ziel":"$h","richtung":"+z","wert":0.9}},
  {"befehl":"freiform.unterteilen","parameter":{"ziel":"$h","stufe":3,"backen":true}},
  {"befehl":"freiform.pinsel","parameter":{"ziel":"$h","pinsel":"abflachen","radius":24,"staerke":0.85,"symmetrieX":true,"bahn":[[42,-55,-20],[52,-40,-55]]}}
]}
```
