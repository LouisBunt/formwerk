// Schmalphase der Kollisionsprüfung im Worker (Browser) bzw. direkt (Node-Tests, ohne Worker): gleiche reine Rechnung
// (kollision.ts). Esc/Abbruch beendet den Worker sofort; Fortschritt kommt höchstens alle 100 ms.
import { KollisionAbgebrochen, type KollisionsKoerper, type KollisionsOptionen, schmalphase, type SchmalErgebnis } from "./kollision.ts";
import { tr, workerName } from "../sprache/sprache.ts";

export interface SchmalAuftrag {
  koerper: KollisionsKoerper[];
  paare: [string, string][];
  optionen: KollisionsOptionen;
  signal?: AbortSignal;
  fortschritt?: (anteil: number, text: string) => void;
}

export async function schmalphaseAsync(e: SchmalAuftrag): Promise<SchmalErgebnis> {
  if (e.signal?.aborted) throw new KollisionAbgebrochen();
  if (typeof Worker === "undefined") return schmalphase(e.koerper, e.paare, e.optionen, { fortschritt: e.fortschritt, abgebrochen: () => e.signal?.aborted === true });
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./kollision-worker.ts", import.meta.url), { type: "module", name: workerName("kollision") });
    const ende = () => {
      worker.terminate();
      e.signal?.removeEventListener("abort", abbruch);
    };
    const abbruch = () => {
      ende();
      reject(new KollisionAbgebrochen());
    };
    worker.onmessage = (m: MessageEvent<{ fortschritt?: { anteil: number; text: string }; ergebnis?: SchmalErgebnis; fehler?: string }>) => {
      if (m.data.fortschritt) return e.fortschritt?.(m.data.fortschritt.anteil, m.data.fortschritt.text);
      ende();
      if (m.data.ergebnis) resolve(m.data.ergebnis);
      else reject(new Error(m.data.fehler ?? tr("Kollisionsprüfung fehlgeschlagen")));
    };
    worker.onerror = (f) => {
      ende();
      reject(new Error(f.message || tr("Kollisions-Worker fehlgeschlagen")));
    };
    e.signal?.addEventListener("abort", abbruch, { once: true });
    // Keine Transferliste: die Netze liegen auch im Zwischenspeicher und müssen dort lesbar bleiben
    worker.postMessage({ koerper: e.koerper, paare: e.paare, optionen: e.optionen });
  });
}
