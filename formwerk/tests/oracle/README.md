# Referenzteile-Prüfung (Oracle)

Jeder Ordner `nn-name/` ist ein Fall: ein Teil, in Formwerks eigenem Ablauf beschrieben, und was es messen muss.
`npm run test:oracle` (bzw. `node scripts/oracle.ts`) spielt jeden Fall headless in beiden Kernen ab (WASM und
fwkern, je Kern ein eigener Prozess) – über die echte Fern-Schicht, wie `formwerk_stapel` aus dem MCP – und schreibt
einen Bericht ([BERICHT.md](BERICHT.md) ist der Stand des letzten vollen Laufs). Vorbild ist die gleichnamige Prüfung in
SolidCraft (`tests/oracle`, MIT OR Apache-2.0, siehe `formwerk/NOTICE`).

Je Fall und Kern wird geprüft:

- **Messung gegen die Sollwerte:** Körperzahl, Volumen und Fläche (relativ, Standard ± 1e-6), Schwerpunkt und Hülle
  (absolut je Koordinate, Standard ± 0,01 mm), die Flächenzahl, wo die Geometrie sie festlegt, und dass jeder Körper
  gültig ist (BRepCheck). Der Kern rechnet Volumen und Fläche auf ≤ 1e-8 genau, den Schwerpunkt am feinen Netz auf
  ≤ 0,003 mm – 0,1 mm an einer Schlüsselweite oder eine fehlende Opferschicht fallen so auf.
- **Kerne untereinander:** WASM und fwkern müssen gleich rechnen (Kern-Vertrag) – über alle gemessenen Größen, auch
  wo der Fall keinen Sollwert hat: Körper- und Flächenzahl genau, Volumen und Fläche relativ ± 1e-6, Schwerpunkt
  ± `toleranz.abs`, Hülle ± 0,0001 mm.
- **Form gegen Formeln** (Fälle mit `form`): das Referenznetz aus manifold-3d muss das Sollvolumen bis auf seine
  Fehlerschranke treffen – je gekrümmtem Grundkörper größter Spalt zwischen Vieleck und Fläche × gekrümmte Fläche
  (Kopien einzeln, eine Hülle über ihre Fläche), nur Ebenen: genau. Sonst ist der Fall selbst falsch, nicht Formwerk.
- **Formabgleich** (Fälle mit `form`): Formwerks Export-Netz (STL, Feinheit „fein“) gegen das Referenznetz (Pfeilhöhe
  ≤ 0,002 mm) und, wenn OpenSCAD da ist, gegen dessen Netz – beidseitiger Oberflächenabstand (Hausdorff, abgetastet
  mit three-mesh-bvh). Toleranz: 2 × Sehnenfehler des Exports + Pfeilhöhe der Referenz + 0,001 mm.
- **Export-Roundtrip:** STEP, BREP, STL und 3MF-Projekt schreiben (wie `export.datei` bzw. `projekt.speichern`), in
  eine leere Szene laden (`datei.importieren` mit Lage aus der Datei bzw. `projekt.oeffnen`) und vergleichen:
  Körperzahl, Volumen, Hülle, Flächenzahl (B-Rep-Formate genau, STL mit Sehnen-Toleranz).
- **OpenSCAD** (2021.01, CGAL) als zweiter, unabhängiger Kern (Fälle mit `form`): `teil.scad` wird gerendert
  (Zwischenspeicher im Temp-Ordner) und sein Netz gegen die Sollwerte geprüft – Volumen mit derselben Fehlerschranke
  für `$fn = 96` plus 1e-5 (OpenSCAD schreibt sechs Stellen ins STL), Hülle mit der Pfeilhöhe. Ohne OpenSCAD (CI)
  wird das übersprungen.

Je Kern rechnet ein eigener Arbeiter-Prozess. Stürzt er ab, hängt er (Frist je Fall 3 min × `FORMWERK_ZEITFAKTOR`)
oder endet er mitten im Fall, ist genau dieser Fall rot und ein neuer Arbeiter macht mit dem Rest weiter.

## Dateien eines Falls

### rezept.json

Die Schritte wie in `formwerk_stapel` / `stapel.ausfuehren` – Befehle mit `parameter` (Weltparameter) oder
`antworten` (Skript-Hilfe der Befehle: `formwerk_befehle {ids}`), `auswahl`, `als` für Aliase, dazu `pruefe`:

```json
{
  "notiz": "Quader 60 × 40 × 20 minus Zylinder r = 6 mittig durch",
  "schritte": [
    { "befehl": "koerper.quader", "parameter": { "ecke": [0, 0, 0], "groesse": [60, 40, 20] }, "als": "$q" },
    { "befehl": "koerper.zylinder", "parameter": { "mitte": [30, 20, -1], "radius": 6, "hoehe": 22 }, "als": "$z" },
    { "befehl": "koerper.abziehen", "auswahl": { "objekte": ["$q", "$z"] } }
  ]
}
```

Gemessen werden danach alle Körper und Netzkörper der Szene (Kurven, Ebenen und Maße nicht). Mit `name`,
`parameter` und `ergebnis` ist es ein **Rezept** und läuft über `rezept.anlegen` (Ausdrücke `${…}`, siehe Fall 36);
`danach` sind Stapel-Schritte hinterher, etwa `{"setzen": {"id": "<Rezeptname>", "parameter": {…}}}` – das Rezept
spielt mit den neuen Werten neu ab, gemessen wird erst danach (Fall 69).
`eingabe: {form, segmente?, werte?}` erzeugt vorher ein STL aus einem Formbaum (unten) und importiert es (Lage aus der
Datei) – der Netzkörper heißt in den Schritten `$eingabe` (Fälle 33, 34).

### erwartet.json

| Feld | Bedeutung |
|---|---|
| `quelle` | `"analytisch"` – Sollwerte von Hand aus geschlossenen Formeln |
| `methode` | Die Formeln in Worten (Pflicht; landet im Bericht) |
| `werte` | Benannte Zahlen oder Formeln, der Reihe nach ausgerechnet (`"V1": "a*b*c"`) |
| `koerper` | Anzahl Volumenkörper (Solids; ein Netzkörper zählt seine geschlossenen Schalen) |
| `volumen`, `flaeche` | mm³ und mm², Summe über alle Körper |
| `schwerpunkt` | Volumen-Schwerpunkt aller Körper `[x, y, z]` – Pflicht, wenn verglichen; sonst weglassen (ein Sollwert ohne Vergleich wird abgelehnt, kein Platzhalter) |
| `huelle` | `{min, max}` – achsparallele Hülle aller Körper; Pflicht wie `schwerpunkt` |
| `flaechen` | Optional: B-Rep-Flächen, nur wo die Geometrie sie festlegt |
| `vergleich` | Optional: nur diese Größen mit Sollwert vergleichen (`koerper`, `volumen`, `flaeche`, `schwerpunkt`, `huelle`, `flaechen`); die Kerne vergleichen sich trotzdem über alle |
| `toleranz` | Optional: `rel` (Volumen, Fläche; Standard 1e-6), `abs` (mm, Schwerpunkt und Hülle; Standard 0,01), `oberflaeche` (mm, Formabgleich), `kerne` (WASM gegen nativ, Volumen und Fläche relativ; Standard 1e-6 wie im Kern-Vertrag). Eine eigene Toleranz begründet die Methode, am besten als Formel (Netzkörper mit Vieleck-Loch: 2 × Sehne × Mantel / V, Fälle 71, 72) |
| `kerne` | Optional, für legitime Kernunterschiede: `{"wasm": {"vergleich": [...], "notiz": "Begründung"}}` (nur Größen aus `vergleich`) – oder der Kern kann es nach Vertrag nicht: `{"wasm": {"fehler": "Desktop-Kern", "notiz": "…"}}` erwartet einen Fehler mit diesem Teiltext (gelingt es, ist der Fall rot; Fall 59) |
| `bekannt` | Optional: ein echter Formwerk-Fehler, der hier nicht behoben werden kann – `{"befund": "… mit Plan", "betrifft": ["volumen", "form"]}` für beide Kerne oder `{"nativ": {"befund", "betrifft"}}`. Nur was `betrifft` nennt (Größen, `gueltig`, `form`, `roundtrip`, `fehler`), zählt getrennt und bricht nicht ab; jede andere Abweichung und jeder Absturz bleibt rot |
| `roundtrip` | Optional: welche Formate (`step`, `brep`, `stl`, `3mf`; Standard alle, `[]` keiner) |
| `form` | Optional: derselbe Teil als Formbaum – Referenznetz und `teil.scad` |
| `notiz` | Optional |

Jede Zahl darf eine Formel sein: `+ − * / ^ ( )`, `pi`, `e`, die `werte` und `sqrt cbrt abs min max sin cos tan asin
acos atan atan2 rad` (Winkel in Grad). Sollwerte kommen **nie** aus einem Ergebnis von Formwerk.

### Formbaum (`form`) und teil.scad

CSG aus Grundkörpern, unabhängig von Formwerks Befehlen beschrieben (Zahlen dürfen Formeln sein):
`{"quader": [x, y, z]}` (ab dem Ursprung), `{"zylinder": {"r", "h", "r2"?}}` (längs +Z, `r2` oben),
`{"kugel": r}`, `{"torus": {"R", "r"}}`, `{"prisma": {"punkte": [[x, y], …], "h"}}` (gegen den Uhrzeigersinn),
`{"drehteil": {"punkte": [[r, z], …], "winkel"?}}`, `{"vereinen": […]}`, `{"abziehen": [a, b, …]}`,
`{"schneiden": […]}`, `{"huelle": […]}`, `{"reihe": {"n", "schritt", "teil"}}`, `{"kreismuster": {"n", "teil"}}` –
an jedem Knoten optional `spiegeln`, `drehen` (Grad, wie OpenSCAD `rotate`) und `um` (verschieben), in dieser
Reihenfolge. Der Läufer prüft, dass das Referenznetz das Sollvolumen trifft (Form und Formeln müssen zusammenpassen).
`teil.scad` wird daraus erzeugt und eingecheckt: `node scripts/oracle.ts --scad-schreiben` (passt es nicht mehr zur
Form, ist der Fall rot).

## Einen Fall anlegen

1. Ordner `tests/oracle/nn-name/` (nächste freie Nummer, Kleinbuchstaben und Bindestriche).
2. `rezept.json`: die Schritte erst per `formwerk_stapel` ausprobieren (headless oder `formwerk-cli`), dann hier ablegen.
3. `erwartet.json`: Sollwerte als Formeln aus der Geometrie herleiten, `methode` erklärt sie; wo es geht `form` dazu.
4. `node scripts/oracle.ts --scad-schreiben --nur=nn` und `node scripts/oracle.ts --nur=nn` – beide Kerne grün.
5. Findet der Fall einen echten Fehler: Sollwerte **nicht** aufweichen. Kleines selbst beheben (mit Regressionstest),
   sonst `bekannt` mit Befund, Plan und `betrifft` (nur die Größen, die der Fehler wirklich verschiebt) eintragen.

## Aufruf

```
node scripts/oracle.ts [--nur=04,quader] [--kern=wasm|nativ] [--ohne-openscad] [--ohne-roundtrip]
                       [--bericht[=pfad]] [--json=pfad] [--scad-schreiben]
npm run test:oracle      # Selbsttest der Bausteine (scripts/oracle-test.ts) und alle Fälle
npm run oracle:bericht   # alle Fälle, Bericht nach tests/oracle/BERICHT.md
```

Ohne `--bericht` landet der Bericht im Temp-Ordner, je Worktree ein eigener Ordner
(`formwerk-oracle/<Worktree>-<Kurzschlüssel>/BERICHT.md`). `test:ci` ruft die Prüfung mit
`--ohne-openscad` (mit `FORMWERK_OHNE_NATIV=1` nur WASM), `npm run release` als Prüfschritt vor dem Bauen
(Bericht in `release/oracle-bericht.md`; `--ohne-oracle` lässt ihn aus). OpenSCAD sucht der Läufer als
`openscad` im PATH oder unter `FORMWERK_OPENSCAD`; der Zwischenspeicher liegt unter `FORMWERK_ORACLE_CACHE` bzw.
`<tmp>/formwerk-oracle-openscad`.
