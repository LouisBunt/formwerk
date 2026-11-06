# Messen

`formwerk_messen {a, b?, art?}` rechnet an der echten Geometrie (Kern, exakt) – ohne Szenen-Schritt, Louis' Auswahl
bleibt. Ziele: `{objekt}` (ganzer Körper), `{punkt: [x,y,z]}`, `{objekt, punkt}` (ein Punkt auf dem Körper) oder genau
ein Teil wie in `auswahl.teile`: `{objekt, art, tag}`, `{objekt, art, filter, anzahl: 1}`, `{objekt, rolle}`.

- **a allein:** Fläche → Inhalt, Mitte, Normale bzw. Achse und **Ø**; Kante → Länge, Ø; Körper → Volumen, Fläche,
  Hülle, Schwerpunkt; `{objekt, punkt}` → die Fläche an diesem Punkt.
- **a + b:** `abstand {min, von, nach, delta}` (kürzester Abstand), `mitte` (Mitte–Mitte: Achse, Kreis- oder Kugelmitte
  zu Achse, Ebene, Punkt), `winkel` (Ebenen: Normalen 0–180°, Geraden/Achsen 0–90°) und `parallel`; zwei Körper:
  `kollision`.
- **art "wand":** Wandstärke von a nach innen – `{objekt, punkt}` auf der Oberfläche oder eine Fläche. An ebenen
  Gegenflächen exakt (`exakt: true`), `gegen` = Tag der Gegenfläche.
- **art "ueberlappung":** zwei Körper → gemeinsames Volumen und seine Hülle (0 = berühren sich nur).

Beispiele:
- Ø einer Bohrung: `{a: {objekt: "Halter", art: "flaeche", filter: {loch: true}, anzahl: 1}}`
- Abstand zweier Löcher (Achse–Achse): `{a: {objekt: "Platte", art: "flaeche", filter: {loch: true, naechsteZu: [-20, 0, 5]}}, b: {objekt: "Platte", art: "flaeche", filter: {loch: true, naechsteZu: [20, 0, 5]}}}` → `mitte.abstand`
- Wand am Rand: `{a: {objekt: "Platte", punkt: [10, 0, 5]}, art: "wand"}`
- Passt der Deckel? `{a: {objekt: "Boden"}, b: {objekt: "Deckel"}, art: "ueberlappung"}`

Im Stapel prüft `{pruefe: {messen: {…}, durchmesser | abstand | mitte | winkel | wand: Soll}}` – daneben → alles zurück
(`stapel_fehler` mit ist/soll). Netzkörper: Volumen, Hülle, Schwerpunkt und Wand; Abstände nur zwischen Körpern.

Als Befehl: `messen.abstand` mit vorgewählten Teilen misst Ø/Radius, Kantenlänge, Abstand und Winkel (Flächen oder
Kanten) und schreibt das Ergebnis in die Meldung; ein bleibendes Maß legt `messen.mass` an (`parameter {teile, wert?}`,
ohne wert nur die Anzeige).
