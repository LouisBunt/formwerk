# Freiform & Organisches Modellieren (v1.7)

Mit `freiform.*` formst du über `formwerk_befehl` und `formwerk_stapel` Rüstungen, Helme, Schädel, Hörner und importierte STLs – 100 % wasserdicht (0 offene Kanten), 1 Undo-Schritt je Befehl.

## 1. SubD-Kontrollkäfig & scharfe Grate
- `freiform.grundform`: Quad-Käfige (`quadkugel`, `quader`, `zylinder`, `torus`, `schale`, `schaedel`), `subdStufe: 0..4`, `symmetrieX: true`.
- `freiform.auswahl`, `freiform.extrudieren`, `freiform.innenversatz`, `freiform.schleife`, `freiform.fase`, `freiform.bruecke`, `freiform.schaerfe` (`0..1`), `freiform.verformen` (`weicherZug`, `biegen`, `verjuengen`, `verdrehen`).

## 2. Gummi-Gitter (3D-FFD) & Anschmiegen
- `freiform.gitter`: elastisches 3D-Verformungsgitter (`aktion`: `anlegen`/`ziehen`/`backen`/`zuruecksetzen`, `aufloesung: [3,3,3]`, `filter`: `+z`/`-z`/`mitteZ`/…, `versatz`, `skalierung`, `symmetrieX`). Verformt ganze STLs ohne Detailverlust.
- `freiform.anschmiegen`: passt Schalen mit Polster-Abstand (`abstandMm: 4`, `modus`: `schale`/`schutz`/`oberflaeche`, `hindernisse`) an Formkern oder Gliederpuppe an – Wandstärke & Relief bleiben erhalten!

## 3. Sculpting-Pinsel, Nahtglättung & CAD-Brücke
- `freiform.unterteilen` (`stufe: 0..4`, `backen: true`) bäckt den SubD-Käfig ein.
- `freiform.pinsel`: `ziehen`, `haken`, `auftragen`, `falte`, `abflachen`, `kante` (geschmiedete Grate/V-Fugen), `aufblasen`, `glaetten`, `maskieren` – optional mit `hindernisse` + `schutzAbstandMm`.
- `freiform.neuVernetzen` (`zielKantenLaengeMm` oder `nurNaehte: true`), `freiform.vereinfachen`, `freiform.ausKoerper`, `freiform.verdicken` (`wandMm`).
- `freiform.boolesch` (`art`: `vereinen`/`abziehen`/`schnitt`, `werkzeuge`, `spielraumMm`, `nahtGlaettenMm`: bereinigt Schnittnähte lokal).

## Kurzrezept (`formwerk_stapel`)
```json
{"schritte":[
  {"befehl":"freiform.grundform","als":"$h","parameter":{"art":"schaedel","subdStufe":2,"symmetrieX":true}},
  {"befehl":"freiform.gitter","parameter":{"ziel":"$h","aktion":"anlegen","aufloesung":[3,3,3]}},
  {"befehl":"freiform.gitter","parameter":{"ziel":"$h","aktion":"ziehen","filter":"+z","skalierung":[1.15,1.05,1],"symmetrieX":true}},
  {"befehl":"freiform.gitter","parameter":{"ziel":"$h","aktion":"backen"}},
  {"befehl":"freiform.pinsel","parameter":{"ziel":"$h","pinsel":"kante","radius":18,"staerke":0.8,"symmetrieX":true,"bahn":[[0,-55,15],[0,-40,50]]}}
]}
```
