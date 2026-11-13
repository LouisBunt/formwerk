// Eigener Renderer-Worker der Kollisionsprüfung (1.1): die Schmalphase blockiert weder Esc noch die Oberfläche;
// Fortschritt geht als Nachricht zurück, abgebrochen wird durch Beenden des Workers (kollision-start.ts).
import { type KollisionsKoerper, type KollisionsOptionen, schmalphase } from "./kollision.ts";

interface Auftrag {
  koerper: KollisionsKoerper[];
  paare: [string, string][];
  optionen: KollisionsOptionen;
}
self.onmessage = (event: MessageEvent<Auftrag>) => {
  const { koerper, paare, optionen } = event.data;
  try {
    const ergebnis = schmalphase(koerper, paare, optionen, { fortschritt: (anteil, text) => self.postMessage({ fortschritt: { anteil, text } }) });
    self.postMessage({ ergebnis });
  } catch (e) {
    self.postMessage({ fehler: e instanceof Error ? e.message : String(e) });
  }
};
