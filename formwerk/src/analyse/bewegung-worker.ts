// Eigener Renderer-Worker: aufwendige Netzprüfung blockiert weder Esc noch die Oberfläche.
import { bewegungPruefen, type BewegungEingabe } from "./bewegung.ts";
self.onmessage = (event: MessageEvent<Omit<BewegungEingabe, "signal">>) => {
  try { self.postMessage({ ergebnis: bewegungPruefen(event.data) }); }
  catch (e) { self.postMessage({ fehler: e instanceof Error ? e.message : String(e) }); }
};
