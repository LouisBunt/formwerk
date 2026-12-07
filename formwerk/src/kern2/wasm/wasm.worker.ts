import { setOC } from "replicad";
import opencascade from "replicad-opencascadejs";
import wasmUrl from "replicad-opencascadejs/wasm?url";
import { istAbsturz, WasmKern } from "./wasmkern.ts";
import { selbsttest } from "./selbsttest.ts";
import { type Anfrage, type Abbruch, type Antwort, KernFehler } from "../protokoll.ts";
import { tr } from "../../sprache/sprache.ts";

const ctx = self as unknown as { postMessage(a: Antwort): void; onmessage: ((e: MessageEvent<Anfrage | Abbruch>) => void) | null };
// Bereit erst nach dem Selbsttest (selbsttest.ts) – auf einer eigenen Instanz, damit der Kern, der
// danach rechnet, bei Handle 1 und Tag 1 beginnt. Scheitert Laden oder Selbsttest, endet jede Anfrage mit diesem Fehler.
const bereit = (async () => {
  setOC(await opencascade({ locateFile: () => wasmUrl, print: () => {} }));
  await selbsttest(new WasmKern());
  return new WasmKern();
})();
// Speichergröße jeder Antwort beilegen (PortKern entscheidet damit über den Neustart, siehe protokoll.ts Antwort)
const heap = () => bereit.then((k) => k.heap(), () => undefined);
// Nach einem Absturz in OpenCascade (WASM-Trap, Stapelüberlauf) ist dessen Speicher unzuverlässig –
// dieser Worker rechnet nicht mehr. Jede weitere Anfrage, auch eine, die schon wartet, endet mit kern_abgestuerzt und
// details.beschaedigt; PortKern ersetzt den Worker (client.ts). Ebenso, wenn Laden oder Selbsttest scheiterten.
let beschaedigt: string | null = null;
const absturz = (e: unknown): KernFehler => {
  if (e instanceof KernFehler) return e;
  const text = istAbsturz(e) ? tr`Der Rechenkern ist abgestürzt (${e instanceof Error ? e.message : String(e)}) – sein Zustand ist nicht mehr verlässlich.` : String(e);
  return new KernFehler({ code: "kern_abgestuerzt", text, details: { beschaedigt: true } });
};
const laufend = new Map<number, AbortController>();
const fertig = new Map<number, [number, number]>();
// Die zwei Takte um OpenCascade braucht nur, wer Handles erzeugt (ein später Abbruch verwirft sie). schreiben und status
// erzeugen keine – eine späte Antwort auf eine abgebrochene Anfrage weist PortKern selbst ab. Ohne die zwei Timer-Runden
// kostet der Abzug des Vorrats (client.ts) je Handle Millisekunden weniger: Timer im Worker warten mindestens 1 ms, im
// Browser nach fünf geschachtelten Runden 4 ms (gemessen: 100 Körper +16,6 ms je Körper mit Takten, siehe wasm-ausfall-test).
const OHNE_TAKT: ReadonlySet<string> = new Set(["schreiben", "status"]);
let kette = Promise.resolve();
ctx.onmessage = ({ data: a }) => {
  if ("abbrechen" in a) {
    laufend.get(a.id)?.abort();
    const bereich = fertig.get(a.id);
    if (bereich) {
      fertig.delete(a.id);
      // Ein Trap beim Verwerfen darf die Kette nicht abreißen (sonst bekäme keine spätere Anfrage mehr eine Antwort)
      kette = kette.then(async () => { if (beschaedigt === null) (await bereit).verwerfenAb(...bereich); }).catch((e) => { beschaedigt ??= absturz(e).message; });
    }
    return;
  }
  const control = new AbortController();
  laufend.set(a.id, control);
  kette = kette.then(async () => {
    const beginn = performance.now();
    try {
      if (beschaedigt !== null) throw new KernFehler({ code: "kern_abgestuerzt", text: beschaedigt, details: { beschaedigt: true } });
      const kern = await bereit;
      // Ein Event-Loop-Takt vor und nach synchronem OCCT: Abbruch kann das Ergebnis verwerfen.
      const takt = !OHNE_TAKT.has(a.art);
      if (takt) await new Promise(r => setTimeout(r, 0));
      const anfang = kern.checkpoint();
      const ergebnis = await kern.anfrage(a.art, a.daten, { signal: control.signal });
      if (takt) await new Promise(r => setTimeout(r, 0));
      if (control.signal.aborted) {
        kern.verwerfenAb(anfang);
        throw new KernFehler({ code: "abgebrochen", text: tr("Die Anfrage wurde abgebrochen.") });
      }
      if (kern.checkpoint() > anfang) fertig.set(a.id, [anfang, kern.checkpoint()]);
      if (a.art === "aufraeumen") fertig.clear();
      ctx.postMessage({ id: a.id, fortschritt: 1 });
      ctx.postMessage({ id: a.id, ok: true, ergebnis, ms: performance.now() - beginn, heap: kern.heap() });
    } catch (e) {
      const f = absturz(e);
      if (f.code === "kern_abgestuerzt") beschaedigt ??= f.message;
      const details = f.code === "kern_abgestuerzt" ? { ...f.details, beschaedigt: true } : f.details;
      ctx.postMessage({ id: a.id, ok: false, fehler: { code: f.code, text: f.message, details }, ms: performance.now() - beginn, heap: await heap() });
    } finally { laufend.delete(a.id); }
  }).catch(() => { /* eine Antwort ließ sich nicht senden – die Kette läuft weiter */ });
};
