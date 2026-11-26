# Rezepte

Ein Rezept ist ein gespeicherter Stapel mit benannten Maßen. Der Nutzer (Umschalt+E, Rezept-Regal) oder du ändern danach
nur noch die Werte – Formwerk spielt die Schritte neu ab, Id, Name, Farbe und Lage des Teils bleiben.

```json
{"aktion": "anlegen", "name": "Dose", "parameter": {"breite": {"wert": 30, "min": 10, "max": 80}, "wand": 2},
 "schritte": [
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, 0], "groesse": ["${breite}", 20, 10]}, "als": "$aussen"},
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, "${wand}"], "groesse": ["${breite-2*wand}", 16, 10]}, "als": "$innen"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$aussen", "$innen"]}},
  {"pruefe": {"objekt": "$aussen", "max": ["${breite/2}", 10, 10]}}],
 "ergebnis": ["$aussen"]}
```

- **Namen:** Parameter heißen aus Buchstaben (a–z, A–Z), Ziffern, `_`, der erste ein Buchstabe (`innenbreite`, `lochD`); kein `-`,
  Leerzeichen, Umlaut. `anlegen` legt das Teil zugleich an.
- **Ausdrücke:** in Zahlen und Texten `${…}` mit `+ − * / ( )`, `min max abs round sqrt`, `pi` und den Parameternamen;
  Dezimalpunkt, Komma trennt Argumente (`max(1,5)` ist max(1; 5) – für 1,5 schreibe 1.5); `−`, `×`, `÷` gelten als `-`, `*`, `/`. `round(x, n)` mit ganzem n von −15 bis
  15, Beträge bis 1e15, `pi` ist kein Parametername. Kein Code. Unbekannter Name oder Division durch 0 → `params` mit
  dem Parameter.
- **Abgeschlossen:** Schritte nennen nur `$Aliase`, die das Rezept selbst vergibt (`als`) – keine Ids, Namen oder Tags
  fremder Objekte. Flächen über Rollen (`oben`, `hohlraum.links`) oder Abfragen (`filter`).
- **Ergebnis:** die Teile in `ergebnis` bekommen den Erzeuger „rezept“ (bearbeitbar, `formwerk_erzeuger` geht auch);
  Zwischenobjekte verschwinden. Ein Verlaufsschritt „Rezept ‚Dose‘“.
- **Ändern:** `{"aktion": "setzen", "id": "Dose", "parameter": {"breite": 50}}` – ein Schritt, Fehler setzen alles
  zurück (`stapel_fehler` mit Schritt und Grund). `aendern {id, schritte}` ersetzt die Schritte aller Teile; `aus: "Dose"`
  legt ein weiteres Teil an, `aus: "regal:<id>"` kopiert aus dem Rezept-Regal. `lesen` ohne id und `regal` listen kurz
  (Parameternamen, Zahl der Teile), weiter mit `ab`; `lesen {id}` zeigt ein Rezept ganz.
- **Aufnehmen:** `aufnehmen {name, parameter}` zeichnet danach deine Befehle auf (mit `${…}` in den Argumenten),
  `beenden {ergebnis}` spielt zur Probe ab und speichert. Tags werden zu Rollen oder Abfragen; ohne `auswahl` nimmt ein
  Schritt die Auswahl der eigenen Objekte mit. Beim Abspielen ist die Auswahl zu Beginn leer.
- **Direkt bearbeitet:** ändert `formwerk_befehl` ein Rezept-Teil, verlangt es `rezept: "uebernehmen"` (Schritt kommt
  ins Rezept) oder `"loesen"` (Teil wird flach) – sonst `verboten`. Mit `offenLassen` gilt das auch, wenn das Teil erst
  in `formwerk_befehl_antworten` dazukommt. An einem gedrehten Teil gehen nur lageunabhängige Bezüge (Rollen, angrenzend).
