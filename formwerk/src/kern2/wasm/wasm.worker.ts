import { setOC } from "replicad";
import opencascade from "replicad-opencascadejs";
import wasmUrl from "replicad-opencascadejs/wasm?url";
import { WasmKern } from "./wasmkern.ts";
import { type Anfrage, type Abbruch, type Antwort, KernFehler } from "../protokoll.ts";

const ctx = self as unknown as { postMessage(a: Antwort): void; onmessage: ((e: MessageEvent<Anfrage | Abbruch>) => void) | null };
const bereit = (async () => {
  setOC(await opencascade({ locateFile: () => wasmUrl, print: () => {} }));
  return new WasmKern();
})();
// K6: Speichergröße jeder Antwort beilegen (PortKern entscheidet damit über den Neustart, siehe protokoll.ts Antwort)
const heap = () => bereit.then((k) => k.heap(), () => undefined);
const laufend = new Map<number, AbortController>();
const fertig = new Map<number, [number, number]>();
let kette = Promise.resolve();
ctx.onmessage = ({ data: a }) => {
  if ("abbrechen" in a) {
    laufend.get(a.id)?.abort();
    const bereich = fertig.get(a.id);
    if (bereich) {
      fertig.delete(a.id);
      kette = kette.then(async () => { (await bereit).verwerfenAb(...bereich); });
    }
    return;
  }
  const control = new AbortController();
  laufend.set(a.id, control);
  kette = kette.then(async () => {
    const beginn = performance.now();
    try {
      const kern = await bereit;
      // Ein Event-Loop-Takt vor und nach synchronem OCCT: Abbruch kann das Ergebnis verwerfen.
      await new Promise(r => setTimeout(r, 0));
      const anfang = kern.checkpoint();
      const ergebnis = await kern.anfrage(a.art, a.daten, { signal: control.signal });
      await new Promise(r => setTimeout(r, 0));
      if (control.signal.aborted) {
        kern.verwerfenAb(anfang);
        throw new KernFehler({ code: "abgebrochen", text: "Die Anfrage wurde abgebrochen." });
      }
      if (kern.checkpoint() > anfang) fertig.set(a.id, [anfang, kern.checkpoint()]);
      if (a.art === "aufraeumen") fertig.clear();
      ctx.postMessage({ id: a.id, fortschritt: 1 });
      ctx.postMessage({ id: a.id, ok: true, ergebnis, ms: performance.now() - beginn, heap: kern.heap() });
    } catch (e) {
      const f = e instanceof KernFehler ? e : new KernFehler({ code: "kern_abgestuerzt", text: String(e) });
      ctx.postMessage({ id: a.id, ok: false, fehler: { code: f.code, text: f.message, details: f.details }, ms: performance.now() - beginn, heap: await heap() });
    } finally { laufend.delete(a.id); }
  });
};
