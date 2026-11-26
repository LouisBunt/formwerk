# Bilder

`formwerk_bild` macht ein Prüfbild, ohne Kamera oder Auswahl des Nutzers zu ändern.

- `ansicht`: `iso`, `vorne`, `hinten`, `links`, `rechts`, `oben`, `unten`, `aktuell` (Standard) oder `raster`
  (iso, vorne, oben, rechts) – oder `kacheln`: 1–4 Ansichten `{ansicht | kamera: {position, ziel}, schnitt?, gelenk?}`.
- `projektion`: Standard **ortho**, eingepasst auf die Hülle (bei `aktuell` perspektive). Das Ergebnis nennt je Kachel
  `mmProPixel` – Längen im Bild sind damit messbar.
- Größe: 640 × 480 (≈ 400 Bild-Token), raster/kacheln 1024 × 768; `breite`/`hoehe` bis 2048.
- Eingrenzen: `nur` (isolieren), `ausblenden`, `durchsichtig`, `einpassen` (true oder Ids).
- `hervorheben`: Teile oder Objekte in Violett (`[{objekt, art, filter}]`, `[{objekt}]`) – die Auswahl bleibt;
  die Auswahl des Nutzers zeigt `auswahlZeigen: true`.
- `schnitt`: `{achse: "z", wert: 5}` (behalten unter bzw. `behalten: "ueber"`) oder `{ebene}` – Schnittflächen gefüllt.
- Einzeichnen: `masse` (Hüllmaße je Objekt), `beschriftung` (Namen); nur ortho: `lineal` (cm), `gitter` (1 cm).
- `gelenk: {satz, winkel}` dreht die Klappe eines Scharniers nur fürs Bild (positiv öffnet).

Bilder kosten – lieber die Zahlen prüfen (Hülle, Volumen, formwerk_messen) und ein Bild nur, wenn die Form unklar ist,
z. B. einmal `raster` am Ende. Als Datei: `formwerk_export {pfad: "….png", bild: {ansicht: "iso"}}`.

`formwerk_ansicht` ändert dagegen, was der Nutzer sieht (Kamera, Ortho, Raster, eine kurze Hervorhebung); nur auf seinen
Wunsch.
