# Kosten

Richtwerte je Antwort (Text; Bilder getrennt). Darüber teilt Formwerk in Seiten (`max`, `ab` → `weiter`), über 24 KB
kürzt der MCP Listen.

| Werkzeug | Standard | Obergrenze |
|---|---|---|
| formwerk_status · formwerk_hilfe (Übersicht) | ≤ 600 Zeichen | 1 KB |
| formwerk_szene | ≤ 2 KB (~14 Objekte), dann Seiten | 8 KB |
| formwerk_objekt_info | ≤ 1 KB je Objekt; Flächen/Kanten 50 je Seite | 8 KB |
| formwerk_teile_suchen | ≤ 1,5 KB (50 Treffer; `detail: "tags"` ≤ 300 Zeichen) | 8 KB |
| formwerk_messen | ≤ 800 Zeichen | 2 KB |
| formwerk_befehl · formwerk_stapel · formwerk_objekt · formwerk_erzeuger · formwerk_import | ≤ 2 KB | 6 KB |
| formwerk_befehle | Liste ≤ 1,5 KB (ohne Suche nur Ids je Gruppe); Hilfe ≤ 1,5 KB je Befehl | 8 KB |
| formwerk_bild | 640 × 480 (≈ 400 Bild-Token) + ≤ 400 Zeichen; Raster 1024 × 768 | 2048² |
| formwerk_meldungen · formwerk_warten | ≤ 2 KB (20 neueste) | 8 KB |
| formwerk_verlauf | ≤ 1 KB (Liste: 20 neueste) | 4 KB |
| formwerk_hilfe je Thema | ≤ 3 KB | 4 KB |

Sparsam arbeiten: mehrere Schritte planen, dann als ein `formwerk_stapel` bauen (ein Aufruf statt vieler) mit
`pruefe`-Schritten; Hülle und Volumen im Ergebnis prüfen statt Bilder; Flächen per Abfrage im Befehl wählen statt
Kanten einzeln zu lesen; auf den Nutzer warten statt pollen (`formwerk_warten`).

Praxistest (scripts/praxis-test.ts, je Auftrag gemessen):

<!-- praxis -->
| Nr. | Auftrag | gemessen | Budget |
|---|---|---|---|
| 1 | Handyhalter innen 78, 2× Senkkopf M4, Außenkanten 1 mm gefast, STL | 4 Aufrufe, 1,5 KB | 4 · 8 KB |
| 2 | Gehäuse innen 80×50×30, Schraubdeckel, USB-C links, „FORMWERK“ 0,6 tief auf dem Deckel, speichern | 3 Aufrufe, 2,7 KB | 3 · 6 KB |
| 3 | STL mit Y oben importieren, Außenmaße, Loch Ø 5 senkrecht mittig, 3MF | 3 Aufrufe, 1,4 KB | 3 · 5 KB |
| 4 | Halter aus Nr. 1 auf Innenbreite 85 | 2 Aufrufe, 1 KB | 2 · 2 KB |
| 4b | Innenbreite 85 an einem flachen Halter | ausstehend (Maß am Objekt ändern (Körpermaß-Befehl), Rollen links/rechts) | 2 · 2 KB |
| 5 | Zwei Platten 40×40×4 (10 mm auseinander) mit Scharnier (3 Knöchel), Bilder aus drei Ansichten und geöffnet | 2 Aufrufe, 1,2 KB | 2 · 4 KB |
| 6 | Halterplatte 60×40 als Skizze: Ecken R5, Bohrung Ø 6,4 konzentrisch zum Eckbogen, voll bestimmt, 5 hoch; dann Bohrung Ø 6,6 und Dicke 6 am Körper | 1 Aufruf, 0,9 KB | 1 · 3 KB |
<!-- /praxis -->
