// Skript-Hilfe für „netz.druckfertig“ (Rüstung druckfertig, Etappe 5) – rein, ohne Oberfläche (befehle/skript.ts hängt sie
// an den Befehl). Jedes Beispiel läuft in scripts/fern-befehl-test.ts als Test. Sollwerte analytisch: ein Quader 15 × 10 × 10
// (zwei vereinte Würfel als Netz) wird nach innen 2 mm dick – die Außenmaße bleiben, die Höhle ist 11 × 6 × 6 (Volumen
// 1 500 − 396 = 1 104, bei Rechenweite 0,5 mit leicht gerundeten Innenkanten; das Beispiel prüft darum die Hülle, das
// Volumen prüft scripts/netz-druckfertig-test.ts mit ± 3 %).
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

const quader = (ecke: string, masse: string, hoehe: string) => ({ id: "koerper.quader", antworten: [ecke, masse, hoehe], auswaehlen: true });
const netz = (art: string, a: string, b: string) => ({ id: "netz.boolean", antworten: [art, "fertig"], auswahl: { objekte: [a, b] }, auswaehlen: true });
const LANG = [quader("@0,0,0", "10 10", "10"), quader("@5,0,0", "10 10", "10"), netz("vereinen", "Quader 1", "Quader 2")];

export const DRUCKFERTIG_SKRIPT: SkriptHilfe = {
  vorher: tr("Einen Netzkörper (STL-Teil, z. B. ein importiertes Rüstungsteil) auswählen: auswahl {objekte: [id]}; ein Punkt „@x,y,z|objekt“ im Befehl wählt ein anderes"),
  ablauf: [
    tr("Wandstärke in mm als Zahl („2“) oder dicke=… (Startwert 2, 0,2 … 50)"),
    tr("Optionen: richtung=innen|aussen (nur bei geschlossenen Teilen: die Wand wächst nach innen, das Außenmaß bleibt – oder nach außen) · innen=an|aus (eingeschlossene Innenteile vorher entfernen, Vorgabe aus)"),
    tr("Felder: aufloesung=<Rechenweite in mm> (0 = automatisch, höchstens die halbe Wandstärke) · mindest=<Mindestwand in mm> (Startwert 0,9: dünnere Messstellen werden gezählt)"),
    tr("„fertig“: das Teil behält Id, Namen und Lage, nur sein Netz wird die dichte Schale – EIN Schritt; die Meldung nennt entfernte Innenteile, dünnste Wand und Stellen unter der Mindestwand"),
  ],
  hinweise: [
    tr("Ablauf: Zustand prüfen → Innenteile entfernen (wenn an) → verdicken → Wand messen. Offene Flächen werden beidseitig dick (Gesamtdicke = Wandstärke, die Richtung wirkt nicht), geschlossene Teile nach innen oder außen"),
    tr("Mehr als zwei Flächen an einer Kante (Netz nicht mannigfaltig) lehnt „fertig“ ab – erst netz.reparieren. Sich durchdringende Flächen im Original werden gezählt und von der Wand überdeckt"),
    tr("Innenteile: nur vollständig eingeschlossene, geschlossene Teile fallen weg; berührende oder schneidende bleiben"),
    tr("Die Rechnung läuft im Netz-Worker (Fortschritt in der Meldungszeile, Abbruch beendet ihn). Rechenweite automatisch: Wand/3, bei großen Teilen bis Wand/2 gröber; passt das Teil auch dann nicht in rund 6 Millionen Gitterpunkte (höchstens 256 je Achse), lehnt „fertig“ ab – dickere Wand wählen oder das Teil vorher zerlegen"),
    tr("Die Wandmessung ist eine Stichprobe (Strahl entlang −Normale von jedem Dreieck, bei sehr großen Ergebnissen jedes n-te): sie belegt keine Mindestdicke zwischen den Messstellen. Details und Wände unter zwei Rechenweiten können verschwinden"),
  ],
  beispiele: [
    {
      aufbau: LANG,
      antworten: ["dicke=2", "aufloesung=0.5", "fertig"],
      ergebnis: tr("Netz-Quader 15 × 10 × 10 wird nach innen 2 mm dick: Außenmaße bleiben, innen eine Höhle 11 × 6 × 6"),
      erwartet: { geaendert: 1, min: [0, 0, 0], max: [15, 10, 10], meldung: tr("ist jetzt 2 mm dick und druckfertig") },
    },
  ],
};
