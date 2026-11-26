# Arbeitsweise

1. **Planen in Zahlen.** Maße, Lage und Reihenfolge vorher festlegen (mm, Grad; Z oben, Grundebene Z = 0, Ursprung in
   der Mitte, vorne = −Y). Es gibt keine Druckergrenzen.
2. **Bauen.** `formwerk_befehl` mit Kurzschrift-Antworten, z. B. Quader 60 × 40 × 5:
   `{"id": "koerper.quader", "antworten": ["@0,0,0", "60 40", "5"]}`. Jeder Aufruf ist ein Schritt im Verlauf des Nutzers.
   Mehrere Schritte samt Prüfungen in einem Aufruf: `formwerk_stapel` (Thema `stapel`) – ein Verlaufsschritt, bei
   Fehlern alles zurück.
3. **Prüfen.** Jedes Ergebnis nennt Hülle (`min`/`max`) und Volumen der neuen und geänderten Objekte – gegen die
   eigenen Zahlen vergleichen. Für Details `formwerk_objekt_info`, für die Form `formwerk_bild` (Ortho, `raster`).
4. **Korrigieren.** `formwerk_verlauf {aktion: "rueckgaengig"}` nimmt den letzten Schritt zurück; Name, Farbe, Gruppe
   und Lage ändert `formwerk_objekt`.
5. **Abgeben.** `formwerk_export` (STL, 3MF, STEP …), `formwerk_projekt {aktion: "speichern", pfad}`.

Befehle finden: `formwerk_befehle {suche: "fillet"}` (englisch geht), dann `formwerk_befehle {ids: ["bearbeiten.rundung"],
detail: "hilfe"}` für Ablauf und Beispiel. Ohne `suche` kommen nur die Ids je Gruppe. Nimmt ein Befehl ein `parameter`-Objekt,
nennt `detail: "felder"` die Felder kurz (Typ, Pflicht/Vorgabe, Grenzen); bei Erzeugern `formwerk_erzeuger {aktion: "schema"}`.

Flächen und Kanten wählt man im Befehl selbst: `auswahl {teile: [{objekt: "Quader 1", art: "kante", filter: {z: 10}}]}`
(siehe Thema `bezuege`). Objekte nennt man über Id oder eindeutigen Namen.

Der Nutzer hat Vorrang: `belegt` heißt warten (`formwerk_warten {bis: "frei"}`), `abgebrochen (nutzer)` heißt nachfragen.
Was er inzwischen getan hat, zeigt `formwerk_szene {seit: <stand>}`. `verwerfen`, `ueberschreiben`,
`laufendenAbbrechen` nur auf seinen ausdrücklichen Wunsch.

Felder, die die Werkzeugliste nur nennt: `formwerk_objekt_info` liefert `flaechen`/`kanten` seitenweise mit Nachbarn,
Knick und Loch, `ids` für mehrere Objekte; `formwerk_erzeuger setzen` lässt Lage und Satz-Partner stehen;
`formwerk_meldungen filter` = `fehler`, `fern` oder `kern`; `formwerk_export flach` legt jede Datei auf z = 0
nebeneinander, `jeObjekt` schreibt je Teil eine Datei.
