// Netz-Worker (G11a): manifold-3d und die Netz-Logik abseits der Oberfläche. Ein Absturz oder ein volles WASM
// trifft nur diesen Worker – dienst.ts startet dann einen frischen.

import wasmUrl from "manifold-3d/manifold.wasm?url";
import { ausfuehren, fortschrittDrossel, type NetzAnfragen, type NetzArt } from "./logik.ts";
import { manifoldLaden } from "./manifold.ts";
import { fehlerDaten } from "./typen.ts";

interface Nachricht {
  id: number;
  art: NetzArt;
  daten: NetzAnfragen[NetzArt];
}

const modul = () => manifoldLaden(wasmUrl);

// Fortschritt je Schritt höchstens alle 100 ms (ein neuer Schritt und das Ende sofort, logik.ts); Abbrechen beendet den
// ganzen Worker (dienst.ts)
const FORTSCHRITT_MS = 100;

self.onmessage = async (ev: MessageEvent<Nachricht>) => {
  const { id, art, daten } = ev.data;
  const fortschritt = fortschrittDrossel((anteil, text) => (self as unknown as Worker).postMessage({ id, fortschritt: anteil, text }), FORTSCHRITT_MS);
  try {
    const { ergebnis, transfer } = await ausfuehren(art, daten, modul, fortschritt);
    (self as unknown as Worker).postMessage({ id, ok: true, ergebnis }, transfer);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, ok: false, fehler: fehlerDaten(e) });
  }
};
