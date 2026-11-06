# Kurzschrift der Antworten

Ein Befehl stellt Fragen; `antworten` beantwortet sie der Reihe nach, je Frage eine.

| Antwort | Bedeutung |
|---|---|
| `"@x,y,z"` | Punkt in Welt-mm, Dezimalpunkt (`"@10,5.5,0"`) |
| `"@x,y,z\|objekt\|tag"` | Punkt auf einer Körperfläche; `objekt` = Id oder eindeutiger Name |
| `"40 20"` | Zahlen für die Felder der Befehlsleiste (auch `"2,5"`, `"40/2"`, `"1cm"`) |
| `"_"` | Feld leer lassen (`"_ _ 9.95"` setzt nur das dritte Feld) |
| `"x"`, `"y"`, `"z"` | Achse sperren |
| `"gruppe=wert"` oder Optionsname | Option wählen, z. B. `"typ=senkkopf"`, `"abziehen"` |
| `"feld=wert"` | ein einzelnes Feld, z. B. `"hoehe=12"`, `"kursiv=an"`, `'text="Hallo"'` |
| `"\"Hallo\""` | Text fürs Textfeld der Leiste |
| `"fertig"` | Enter – schließt ab, auch ohne Änderung |

JSON geht ebenso: `{"punkt": [x, y, z]}`, `{"werte": [40, 20]}`, `{"wahl": "M3", "gruppe": "groesse"}`,
`{"feld": "hoehe", "wert": 12}`, `{"text": "Hallo"}`, `{"fertig": true}`, `{"achse": "z"}`.

Fehlt eine Antwort oder passt eine nicht, bricht der Befehl ab und **nichts** ändert sich; der Fehler nennt die offene
Frage und eine passende Antwort. Mit `offenLassen: true` bleibt er stattdessen offen: weiter mit
`formwerk_befehl_antworten {antworten: [...]}`, lesen ohne Antworten, beenden mit `{abbrechen: true}`.

Beispiele:
- Zylinder r 5, Höhe 12 bei (10, 10): `{"id": "koerper.zylinder", "antworten": ["@10,10,0", "5", "12"]}`
- M3-Loch senkrecht in „Quader 1“ (20 × 20 × 10 ab dem Ursprung, Oberseite z = 10):
  `{"id": "koerper.bohrung", "antworten": ["groesse=M3", "typ=durchgang", "passung=normal", "@10,10,10", "fertig"]}`
- Verschieben der Auswahl um z = 5: `{"id": "transform.verschieben", "auswahl": {"objekte": ["Quader 1"]}, "antworten": ["_ _ 5"]}`
