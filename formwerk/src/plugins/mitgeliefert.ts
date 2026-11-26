// Die mitgelieferten Plugins – die einzige Stelle im Kern, die Plugin-Code importiert (scripts/grenze-test.ts).
// Jedes meldet sich mit einem Aufruf an (plugins/anmeldung.ts). Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand und
// Deko sind Zell-Plugins (plugins/<id>, geladen über das Regal, plugins/regal.ts) und teilen sich einen Zellen-Prozess
// (plugins/wirt.ts zellenHost); die übrigen sind noch eingebaut.

import { bajonettAnmelden } from "../erzeuger/bajonett/befehl.ts";
import { gehaeuseAnmelden } from "../erzeuger/gehaeuse/befehl.ts";
import { inlayAnmelden } from "../erzeuger/inlay/befehl.ts";
import { magnetAnmelden } from "../erzeuger/magnet/befehl.ts";
import { scharnierAnmelden } from "../erzeuger/scharnier/befehl.ts";
import type { Abmelden } from "./anmeldung.ts";

// Die Reihenfolge bestimmt die der Befehle in Suche, Band und Leisten
const MITGELIEFERT: readonly (() => Abmelden)[] = [inlayAnmelden, magnetAnmelden, scharnierAnmelden, bajonettAnmelden, gehaeuseAnmelden];

// Nach den Anmeldungen des Kerns (app/start.tsx): Kern zuerst, Plugins danach. Mehrfach aufrufbar; das Ergebnis
// meldet alle wieder ab. Scheitert eines, ist danach keines angemeldet.
export function mitgelieferteAnmelden(): Abmelden {
  const ab: Abmelden[] = [];
  const alleAb = () => {
    for (const f of ab.splice(0).reverse()) f();
  };
  try {
    for (const anmelden of MITGELIEFERT) ab.push(anmelden());
  } catch (e) {
    alleAb();
    throw e;
  }
  return alleAb;
}
