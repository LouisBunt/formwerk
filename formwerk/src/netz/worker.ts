// Netz-Worker (G11a): manifold-3d und die Netz-Logik abseits der Oberfläche. Ein Absturz oder ein volles WASM
// trifft nur diesen Worker – dienst.ts startet dann einen frischen.

import wasmUrl from "manifold-3d/manifold.wasm?url";
import { ausfuehren, type NetzAnfragen, type NetzArt } from "./logik.ts";
import { manifoldLaden } from "./manifold.ts";
import { fehlerDaten } from "./typen.ts";

interface Nachricht {
  id: number;
  art: NetzArt;
  daten: NetzAnfragen[NetzArt];
}

const modul = () => manifoldLaden(wasmUrl);

self.onmessage = async (ev: MessageEvent<Nachricht>) => {
  const { id, art, daten } = ev.data;
  try {
    const { ergebnis, transfer } = await ausfuehren(art, daten, modul);
    (self as unknown as Worker).postMessage({ id, ok: true, ergebnis }, transfer);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, ok: false, fehler: fehlerDaten(e) });
  }
};
