# Voll-CAD: Parameter, Werkstoffe, Baugruppen, Blech & 2D-PDF

## Projekt-Parameter (`formwerk_parameter`)
Globale Variablen (`fx`) steuern Skizzenmaße, Erzeuger und 3D-Maße in 1 Schritt:
- `formwerk_parameter {aktion: "lesen"}` (`formwerk://parameter`), `{aktion: "setzen", name, ausdruck}` oder `werte: {...}`, `{aktion: "entfernen", name}`.

## Werkstoffe & Masse (`formwerk_objekt`, `formwerk_objekt_info`)
- `formwerk_objekt {ids: ["Platte"], werkstoff: "alu"}` (`alu`, `stahl`, `edelstahl`, `messing`, `kupfer`, `pla`, `petg`, `abs`, `asa`, `tpu`, `holz`, `acryl`; `null` entfernt).
- `messen.eigenschaften`: Volumen, Oberfläche, Masse, 3D-Schwerpunkt & Trägheitsmomente (`Ixx/Iyy/Izz`).

## Baugruppen, Normteile & Gelenke (`formwerk_baugruppe`)
- Übersicht/BOM: `{aktion: "lesen"}` (`formwerk://baugruppe`, `mitStueckliste`, `umfang`).
- Komponenten: `{aktion: "komponente", ids, name}`, `{aktion: "instanz", komponente, versatz}`, `{aktion: "aufloesen", ids}`.
- Normteile (`normteil.einfuegen`): `schraube_zylinder`, `schraube_senkkopf`, `mutter`, `scheibe`, `kugellager`, `aluprofil`, `einschmelzmutter`, `nema`, `linearfuehrung`, `gt2_riemenscheibe`, `hammermutter`.
- Gelenke: `{aktion: "gelenk", art: "dreh"|"schiebe"|"starr"|"zylindrisch", a, b, ...}` (auch Loch-auf-Loch via `flaecheA`/`flaecheB`), `{aktion: "bewegen", gelenk, wert}`, `baugruppe.koppeln {gelenk, quelle, faktor, versatz?}`, `{aktion: "gelenk_loeschen", gelenk}`.
- Explosion: `{aktion: "explosion", explosionArt: "radial"|"stapel"|"x"|"y"|"z", faktor}` (`faktor: 0` baut zusammen).

## Blech, Direktbearbeitung & Freiform (`formwerk_befehl`)
- Blech: `blech.basis`, `blech.flansch` (`laenge`, `winkel`, `radius`, `position`, `breite`, `freistich`), `blech.abwickeln` (`kFaktor`, `alsKoerper`, 1:1-DXF/SVG).
- Direkt & Freiform: `bearbeiten.flaecheEntfernen`, `bearbeiten.rundungAendern`, `bearbeiten.flaecheTeilen`, `bearbeiten.verdicken`, `kurven.ellipse`, `kurven.spline`, `kurven.helix`, `koerper.aufwickeln`.
- Weitere: `koerper.gewinde`, `koerper.rippe`, `bearbeiten.rundung` (`radius2`), `bearbeiten.fase` (`breite2`/`winkel`), `bearbeiten.schraege`, `skizze.muster`, `kurven.vieleck`, `messen.mass`, `messen.stueckliste`.

## 2D-Zeichnung & Stückliste (`formwerk_export`)
- Vektor-PDF/SVG/DXF (A4/A3, 4 Ansichten, Schnitt A–A, Detail Z, Mittellinien, Bohrungs-Ø, Winkel-/Radienmaße + ISO-Passungen, Allgemeintoleranz & Oberfläche, Stückliste & Ballons):
  `formwerk_export {pfad: "/tmp/teil.pdf", zeichnung: {blatt: "a4", ansicht: "alle4", schnitt: "x", allgemeintoleranz: "ISO 2768-mK", oberflaeche: "Ra 3,2"}}`
- Stückliste: `formwerk_export {pfad: "/tmp/bom.csv"}` oder `.md`.
