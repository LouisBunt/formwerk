# Voll-CAD: Parameter, Werkstoffe, Baugruppen, Normteile, Gelenke & 2D-PDF

## Projekt-Parameter (`formwerk_parameter`)
Globale Variablen (`fx`) steuern Skizzenmaße, Erzeuger und 3D-Maße atomar in 1 Schritt:
- Lesen: `formwerk_parameter {aktion: "lesen"}` (Ressource `formwerk://parameter`).
- Setzen: `formwerk_parameter {aktion: "setzen", name: "wand", ausdruck: "3"}` oder mehrere via `werte: {breite: 80, wand: "breite/20"}`.
- Entfernen: `formwerk_parameter {aktion: "entfernen", name: "wand"}` (löst Bindungen auf feste Zahlen; gesperrt bei Abhängigkeit).

## Werkstoffe & Masse (`formwerk_objekt`, `formwerk_objekt_info`)
- `formwerk_objekt {ids: ["Platte"], werkstoff: "alu"}` (Ids: `alu`, `stahl`, `edelstahl`, `messing`, `kupfer`, `pla`, `petg`, `abs`, `asa`, `tpu`, `holz`, `acryl`; `null` entfernt).
- `formwerk_objekt_info` liefert `werkstoff` und `masseG` (Gramm).

## Baugruppen, Normteile & Gelenke (`formwerk_baugruppe`)
- Übersicht & Stückliste: `formwerk_baugruppe {aktion: "lesen"}` (Ressource `formwerk://baugruppe`; `mitStueckliste: false`, `umfang: "sichtbar" | "auswahl" | "alle"`).
- Komponente & Instanzen:
  - `{aktion: "komponente", ids: ["Halter"], name: "Halter-Komp"}`
  - `{aktion: "instanz", komponente: "Halter-Komp", versatz: [60, 0, 0]}`
  - `{aktion: "aufloesen", ids: ["Halter-Komp (Instanz)"]}`
- DIN/ISO-Normteile: `{aktion: "normteil", art: "schraube_zylinder" | "schraube_senkkopf" | "mutter" | "scheibe" | "kugellager" | "aluprofil", groesse: "M4", laenge: 16, mitGewinde: false, position: [10, 10, 0], alsKomponente: true}`.
- Gelenke:
  - Anlegen: `{aktion: "gelenk", art: "dreh" | "schiebe" | "starr" | "zylindrisch", a: "Basis", b: "Arm", achseA: [0, 0, 1], wert: 0, min: -90, max: 90}`
  - Fahren: `{aktion: "bewegen", gelenk: "Gelenk 1", wert: 45}` (`hub` für `zylindrisch`)
  - Lösen: `{aktion: "gelenk_loeschen", gelenk: "Gelenk 1"}`
- Explosionsansicht (verlustfrei, mit 2D-Explosionslinien in Zeichnungen):
  - Explodieren: `{aktion: "explosion", explosionArt: "radial" | "stapel" | "x" | "y" | "z", faktor: 1}`
  - Zusammenbauen: `{aktion: "explosion", faktor: 0}` (oder `zuruecksetzen: true`)

## Weitere Voll-CAD-Befehle (`formwerk_befehl`)
`koerper.gewinde` (3D-Gewinde), `koerper.rippe`, `bearbeiten.rundung` (inkl. variabel `radius2`), `bearbeiten.fase` (inkl. asymmetrisch `breite2` oder Winkelfase `winkel` + `flaeche`), `bearbeiten.schraege` (Entformung), `skizze.muster`, `kurven.vieleck`, `messen.mass` (3D-Bemaßung), `messen.stueckliste`.

## 2D-Zeichnung & Stückliste (`formwerk_export`)
- Vektor-PDF (A4/A3, 4-Tafel, Norm-Maßstab, Rahmen, Schriftfeld, optional Schnitt A–A mit 45°-Schraffur):
  `formwerk_export {pfad: "/tmp/teil.pdf", zeichnung: {blatt: "a4", ansicht: "alle4", schnitt: "x", verdeckt: true, masse: true, titel: "Gehäuse"}}`
- `zeichnung` gilt ebenso für `.svg` und `.dxf`.
- Stückliste: `formwerk_export {pfad: "/tmp/bom.csv"}` oder `.md`.
