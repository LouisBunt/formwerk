# Stapel, Verlauf und Warten

`formwerk_stapel` macht aus vielen Schritten **einen** Verlaufsschritt – der Nutzer nimmt ihn mit einem Strg+Z zurück, die
Teilschritte bleiben im Verlauf lesbar. Ein Halter in einem Aufruf:

```json
{"name": "Halter", "schritte": [
  {"befehl": "koerper.quader", "antworten": ["@0,0,0", "30 20", "10"], "als": "$basis"},
  {"befehl": "koerper.quader", "antworten": ["@10,5,0", "5 5", "10"], "als": "$loch"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$basis", "$loch"]}},
  {"objekt": {"ids": ["$basis"], "name": "Halter", "ausrichten": {"z": "min", "x": "mitte", "y": "mitte"}}},
  {"pruefe": {"objekt": "$basis", "min": [-15, -10, 0], "max": [15, 10, 10], "volumen": 5750}}
]}
```

- **Schritte:** `{befehl, antworten, auswahl?, als?}` wie `formwerk_befehl` · `{objekt: {…}}` wie `formwerk_objekt` ·
  `{erzeuger: {art, parameter, als?}}` legt ein Erzeuger-Teil an · `{setzen: {id, parameter}}` ändert es ·
  `{pruefe: {objekt?, min?, max?, volumen?, gueltig?}}` vergleicht (Hülle ± 0,01 mm, Volumen relativ ± 1e-4).
- **Aliase:** `als: "$x"` ist das erste neue Objekt des Schritts (ohne neues das geänderte), weitere heißen `$x.2` …,
  Teile eines Satzes `$x.deckel`. Sie gelten in den späteren Schritten und danach in allen Aufrufen der Sitzung.
- **Fehler:** Scheitert ein Schritt oder eine Prüfung, geht alles genau zurück (`stapel_fehler` mit `index`, `ist`,
  `soll`); der Fehler nennt die passende Antwort. Nie über den Nutzer hinweg: hat er dazwischen gearbeitet, bleibt es stehen
  (`zurueckgesetzt: false`, `grund`) – dann nachfragen. `beiFehler: "stoppen"` behält das Angewendete.
- **Probelauf:** `pruefen: true` rechnet, berichtet Hülle und Volumen und setzt zurück – kein Verlaufsschritt. Geht auch
  an `formwerk_befehl` und `formwerk_erzeuger`.

**Verlauf:** `formwerk_verlauf {aktion: "liste"}` zeigt die Schritte (neueste zuerst) mit Quelle (`nutzer` = der Nutzer) und
Stand. `marke` hält eine Stelle fest (10 min), `zuruecksetzen {marke}` geht genau dorthin – nie über seine Schritte
(`auchNutzer` nur auf seinen Wunsch). `rueckgaengig {bis: <stand>}` geht bis zu einem Stand der Liste.

**Warten statt pollen:** `formwerk_warten {bis: "frei"}` wartet, bis der Befehl des Nutzers zu Ende ist; `{bis: "aenderung"}`
bis zum nächsten Schritt. Danach zeigt `formwerk_szene {seit: <stand>}`, was sich geändert hat und wer es war.
