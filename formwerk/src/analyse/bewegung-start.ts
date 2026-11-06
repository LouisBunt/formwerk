import { bewegungPruefen, type BewegungEingabe, type BewegungErgebnis } from "./bewegung.ts";

/** Browser: isolierter Worker, bei Esc sofort terminierbar. Node-Tests nutzen denselben reinen Prüfer. */
export async function bewegungPruefenAsync(e: BewegungEingabe): Promise<BewegungErgebnis> {
  e.signal?.throwIfAborted();
  if (typeof Worker === "undefined") return bewegungPruefen(e);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./bewegung-worker.ts", import.meta.url), { type: "module" });
    const ende = () => { worker.terminate(); e.signal?.removeEventListener("abort", abbruch); };
    const abbruch = () => { ende(); reject(e.signal?.reason ?? new Error("Bewegungsprüfung abgebrochen")); };
    worker.onmessage = (event: MessageEvent<{ ergebnis?: BewegungErgebnis; fehler?: string }>) => { ende(); if (event.data.ergebnis) resolve(event.data.ergebnis); else reject(new Error(event.data.fehler ?? "Bewegungsprüfung fehlgeschlagen")); };
    worker.onerror = error => { ende(); reject(new Error(error.message || "Bewegungsworker fehlgeschlagen")); };
    e.signal?.addEventListener("abort", abbruch, { once: true });
    const { signal: _signal, ...daten } = e;
    // Keine Transferliste: Anzeige-Netze liegen auch im Cache und müssen dort lesbar bleiben.
    worker.postMessage(daten);
    if (e.signal?.aborted) abbruch();
  });
}
