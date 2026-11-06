# Bezüge: Objekte, Flächen, Kanten

**Objekte** nennt man über ihre Id (`o1k2…`) oder ihren **eindeutigen Namen** (`"Quader 1"`, so heißt der erste
Quader einer Szene). Mehrdeutig → `mehrdeutig` mit
Kandidaten, dann die Id. Regionen (geschlossene Kurvenbereiche zum Hochziehen)
heißen `region:<Ebene>:<Nr>` und stehen in `formwerk_szene`.

**Flächen und Kanten** (`TeilBezug`) auf drei Arten:
- ein Tag: `{"objekt": "Quader 1", "art": "kante", "tag": 7}`
- mehrere Tags: `{"objekt": "Quader 1", "art": "kante", "tags": [7, 9, 12]}`
- eine **Abfrage**: `{"objekt": "Quader 1", "art": "kante", "filter": {"z": 10}, "anzahl": 4}` – ohne `objekt` über alle
  sichtbaren Körper; `anzahl` prüft die Trefferzahl (sonst Fehler, nichts geändert).

Tags gelten nur bis zur nächsten Änderung des Objekts – für Folgeschritte eine Abfrage nehmen.

Filter (alles zugleich, Welt-mm/Grad): `typ` (eben, zylinder, kegel, kugel … bzw. linie, kreis …), `normale`
(ebene Flächen), `richtung` (gerade Kanten), `z` (Zahl oder `[von, bis]`), `in` (`{min, max}`), `radius`,
`extrem` (`oben`, `unten`, `vorne`, `hinten`, `links`, `rechts` – nur die äußersten), `toleranz`, `winkelToleranz`.
Dazu nach Form und Lage:
- `kante`: `konvex` (Außenkante, Knick > +10°), `konkav` (Innenecke), `glatt`
- `angrenzend`: Kanten an einer Fläche bzw. Flächen an einer Kante (oder neben einer Fläche) – ein Teilbezug oder
  `{rolle}`, z. B. `{"angrenzend": {"objekt": "Box", "art": "flaeche", "filter": {"extrem": "oben"}}}`
- `loch`: Bohrungen (konkave Zylinder/Kegel) und ihre Kreiskanten; `achse`: Zylinder/Kreise mit dieser Achse
- `laenge` (Kanten), `flaeche` (mm²): Zahl oder `[von, bis]`; `rolle`: Flächen einer Rolle (Erzeuger-Bezugsflächen
  wie `deckel-aussen` – `formwerk_objekt_info` nennt sie); als Teil direkt: `{"objekt": "Gehäuse", "rolle": "deckel-aussen"}`
- `naechsteZu: [x,y,z]`: genau das eine Teil am Punkt (≤ 1 mm daneben)
- `nicht: {…}`, `oder: [{…}, …]`, `sortieren`: `z`, `flaeche`, `laenge`, `abstand`

Außenkanten fasen, Kreise ausgenommen: `{"kante": "konvex", "nicht": {"typ": "kreis"}}`.

Benutzen:
- direkt im Befehl (empfohlen, ein Aufruf):
  `{"id": "bearbeiten.fase", "auswahl": {"teile": [{"objekt": "Quader 1", "art": "kante", "filter": {"typ": "linie", "z": 10}, "anzahl": 4}]}, "antworten": ["1"]}`
- vorher ansehen: `formwerk_teile_suchen {objekt: "Quader 1", art: "kante", filter: {z: 10}}` liefert die Treffer und
  `teile` – fertig zum Einsetzen in `auswahl.teile`.
- als Auswahl: `formwerk_auswahl {teile: [...]}` (eigener Schritt).

Skizzen (0.9): Punkte, Linien, Kreise, Bögen, Bedingungen und Maße haben Nummern (`objekt_info` der Skizze). Teil
`{"objekt": "Skizze 1", "art": "element", "tag": 5}` (auch `tags`, `filter` mit `typ` linie/kreis/bogen/punkt);
Klick `@x,y,z|Skizze 1|5` oder `@mitte|Skizze 1|5`. Bedingung löschen: `bearbeiten.loeschen` mit ihrer Nummer.
Bedingungen/Maße: `filter: {typ: "bedingung"|"mass", regel?}` (Treffer mit `art`, `refs`, `wert`, `vorschlag`); `parameter`:
`messen.mass {teile, wert?}`, `skizze.getrieben {mass}`.
