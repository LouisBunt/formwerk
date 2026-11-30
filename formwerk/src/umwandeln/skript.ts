// Skript-Hilfe für „netz.umwandeln“ (STL → echter Körper, 0.96) – rein, ohne Oberfläche (befehle/skript.ts hängt sie
// an den Befehl). Jedes Beispiel läuft in scripts/fern-befehl-test.ts als Test. Sollwerte analytisch: das Netz kommt
// aus einem Körper-Boolean (Netz-Boolean tesselliert); nach dem Umwandeln sind Bohrung und Bolzen wieder echte
// Zylinder, das Volumen also das des Körpers – nicht das des Netzes mit Vieleck-Loch.
//   Platte 40 × 30 × 5 − Bohrung Ø10 durch: 6000 − 125π = 5607,30
//   Platte 40 × 30 × 5 + Bolzen Ø8 × 6 oben: 6000 + 96π = 6301,59
//   zwei Würfel 10³ um 5 versetzt vereint: Quader 15 × 10 × 10 = 1500 (6 ebene Flächen)
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

const quader = (ecke: string, masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen: true });
const zylinder = (mitte: string, r: string, h: string) => ({ id: "koerper.zylinder", antworten: [mitte, r, h], auswaehlen: true });
const netz = (art: string, a: string, b: string) => ({ id: "netz.boolean", antworten: [art, "fertig"], auswahl: { objekte: [a, b] }, auswaehlen: true });
const BOHRUNG = [quader("@0,0,0", "40 30", "5"), zylinder("@20,15,-1", "5", "7"), netz("abziehen", "Quader 1", "Zylinder 1")];
const BOLZEN = [quader("@0,0,0", "40 30", "5"), zylinder("@10,10,5", "4", "6"), netz("vereinen", "Quader 1", "Zylinder 1")];
const LANG = [quader("@0,0,0", "10 10", "10"), quader("@5,0,0", "10 10", "10"), netz("vereinen", "Quader 1", "Quader 2")];

export const UMWANDELN_SKRIPT: SkriptHilfe = {
  vorher: tr("Einen Netzkörper auswählen: auswahl {objekte: [id]}; ein Punkt „@x,y,z|objekt“ im Befehl wählt einen anderen"),
  ablauf: [
    tr("Optional Toleranz in mm als Zahl („0.02“) oder toleranz=… (Startwert 0,01, 0,0001 … 0,5): höchster Abstand der Netzpunkte von einer erkannten Ebene, einem Zylinder oder Kegel"),
    tr("Optionen: erkennen=zylinder (Ebenen, Zylinder und Kegel, Vorgabe) | erkennen=eben (nur Ebenen) · maxDreiecke=… (Startwert 50 000, bis 200 000)"),
    tr("„fertig“: der Netzkörper wird ein Körper – gleiche Id, Name und Lage, EIN Schritt; die Meldung nennt den erkannten Anteil"),
  ],
  hinweise: [
    tr("Das Netz muss geschlossen sein (jede Kante genau zwei Dreiecke, gleichsinnig) – sonst lehnt „fertig“ mit Hinweis auf netz.reparieren ab; über maxDreiecke ebenso"),
    tr("Ebene Bereiche werden ebene Flächen, Bohrungen/Bolzen/Rundungen echte Zylinder (Achse und Radius per Ausgleich), Fasen an runden Kanten, Senkungen und Kegelstümpfe echte Kegel (Achse, Öffnungswinkel, Spitze), Rundungen an runden Kanten (Bolzenkopf, Lochrand, Hohlkehle) echte Tori; der Rest bleibt facettiert (je Dreieck bzw. ebenes Facettenstück eine Fläche)"),
    tr("Zylinder, Kegel und Tori bleiben nur, wenn sie Mantellinien oder Kreise quer zur Achse beranden (Tori nur als voller Ring) – an Ebenen quer zur Achse oder an einer runden Nachbarfläche mit derselben Achse (Bohrung mit Senkung); schräg angeschnitten, mit Querbohrung oder mit Spitze bleiben sie facettiert (Hinweis in der Info)"),
    tr("Lange Rechnungen zeigen den Fortschritt in der Meldung (über Fern als $/fortschritt); Esc bricht jederzeit sofort ab – eine laufende Prüfung im Kern rechnet noch zu Ende, ihr Ergebnis wird verworfen"),
    tr("Geprüft wird mit BRepCheck (gültig, geschlossen) und gegen das Netzvolumen; scheitert der Aufbau mit Rundungen, folgt ein Rückfall (Warnung, siehe unten). Danach gehen koerper.pushpull, Fasen, Rundungen und Bohrungen; Rückgängig bringt das Netz zurück"),
    tr("Scheitert der Aufbau, wird zuerst ohne die ungenauen Rundungen gerechnet (Abweichung über ¼ der Toleranz), erst dann nur mit Ebenen"),
  ],
  beispiele: [
    {
      aufbau: BOHRUNG,
      antworten: ["fertig"],
      ergebnis: tr("Netz-Platte 40 × 30 × 5 mit Bohrung Ø10 → Körper aus 6 Ebenen und einem echten Zylinder r = 5"),
      erwartet: { geaendert: 1, volumen: 6000 - 125 * Math.PI, min: [0, 0, 0], max: [40, 30, 5] },
    },
    {
      aufbau: BOLZEN,
      antworten: ["toleranz=0.02", "erkennen=zylinder", "fertig"],
      ergebnis: tr("Netz-Platte mit Bolzen Ø8 × 6 → Körper, Bolzen als Zylinder (Toleranz 0,02)"),
      erwartet: { geaendert: 1, volumen: 6000 + 96 * Math.PI, min: [0, 0, 0], max: [40, 30, 11] },
    },
    {
      aufbau: LANG,
      antworten: ["erkennen=eben", "fertig"],
      ergebnis: tr("Zwei vereinte Würfel als Netz → Quader 15 × 10 × 10 aus 6 ebenen Flächen"),
      erwartet: { geaendert: 1, volumen: 1500, min: [0, 0, 0], max: [15, 10, 10] },
    },
  ],
};
