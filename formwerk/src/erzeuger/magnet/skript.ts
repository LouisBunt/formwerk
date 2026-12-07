import type { SkriptHilfe } from "../../api/erzeuger.ts";
import { tr } from "../../api/sprache.ts";
const PLATTE = { id: "koerper.quader", antworten: ["@0,0,0", "40 40", "10"] };
export const MAGNET_SKRIPT: SkriptHilfe = {
  ablauf: [tr("Orte auf waagrechter ebener Körperfläche klicken; a=ecken setzt vier Orte; zurueck entfernt letzten Ort. g=6x2|8x3|10x3|10x3-n42|eigen; t=eingeschlossen|kleben|pressen; sockel=aus|auto; u=keins|magnet"), tr("Bei u=magnet: Gegenfläche anklicken (Spalt ≤ 5 mm, parallel ±2°), dann fertig. Ohne Gegenstück übernimmt fertig direkt.")],
  hinweise: [tr("Seitenfelder (mm): spiel/luft für Seite A, spielB/luftB für B (die Art setzt sie auf ihren Startwert: pressen 0,2/0,1 · kleben 0,45/0,2 · eingeschlossen 0,3/0,3), decke (über eingeschlossenen Taschen, 0,4), wand (Mindestwand, 0,9), eigener Ø/Höhe."), tr("Die Beispiele gelten für die Startwerte, ohne Auswahl."), tr("Ein Schritt; Parameter ändern rechnet die Taschen aus der erhaltenen Bestandsgeometrie neu. Frühere Erzeugerparameter werden aufgelöst."), tr("Eingeschlossen: Pause bei Z = Oberkante Tasche im Slicer setzen (die Info nennt Z), Magnete dann einkleben.")],
  beispiele: [
    // eingeschlossen: Ø 8 + 0,3 = 8,3, Tiefe 3 + 0,1 + 0,3 = 3,4, Decke 0,4 → Oberkante Tasche Z 9,6
    { aufbau: [PLATTE], antworten: ["a=ecken", "g=8x3", "t=eingeschlossen", "@20,20,10", "fertig"], ergebnis: tr("Vier eingeschlossene 8×3-Taschen in Platte 40×40×10, Ø 8,3 × 3,4; Pause bei Z 9,6"), erwartet: { neu: 0, geaendert: 1, volumen: 16000 - 4 * Math.PI * 4.15 ** 2 * 3.4, min: [0, 0, 0], max: [40, 40, 10] } },
    // kleben: Ø 6 + 0,45 = 6,45, Tiefe 2 + 0,2 = 2,2 → Boden Z 7,8
    { aufbau: [PLATTE], antworten: ["a=ecken", "g=6x2", "t=kleben", "@20,20,10", "fertig"], ergebnis: tr("Vier offene 6×2-Klebetaschen, Ø 6,45, Boden Z 7,8 (Tiefe 2,2); keine Pause"), erwartet: { neu: 0, geaendert: 1, volumen: 16000 - 4 * Math.PI * 3.225 ** 2 * 2.2, min: [0, 0, 0], max: [40, 40, 10] } },
  ],
};
