import { K6_ZUWACHS, PortKern } from "./client.ts";
import { KernFehler } from "./protokoll.ts";

let start: Promise<PortKern> | undefined;

/** Desktop: isolierter fwkern-Host. Web: derselbe Client vor einem WASM-Worker. */
export function kernStarten(): Promise<PortKern> {
  return start ??= starten().catch(e => { start = undefined; throw e; });
}

async function starten(): Promise<PortKern> {
  let kern: PortKern;
  if (window.formwerk && !window.formwerkOhneNativ) {
    kern = await new Promise<PortKern>((resolve, reject) => {
      let client: PortKern | undefined;
      const timer = setTimeout(() => {
        window.removeEventListener("message", empfangen);
        reject(new KernFehler({ code: "kern_abgestuerzt", text: "Der native Kern startet nicht. WASM-Rückfall: wasmKernStarten()." }));
      }, 8000);
      const empfangen = (e: MessageEvent) => {
        if (e.source !== window || e.origin !== window.location.origin) return;
        if (e.data?.formwerkKern === "abgestuerzt") { client?.ausgefallen(); return; }
        if (e.data?.formwerkKern !== "port" || !e.ports[0]) return;
        clearTimeout(timer);
        if (client) client.verbinden(e.ports[0], true);
        else { client = new PortKern(e.ports[0]); resolve(client); }
      };
      window.addEventListener("message", empfangen);
      window.postMessage({ formwerkKern: "verbinden" }, window.location.origin);
    });
  } else kern = await wasmKernStarten();
  if (window.formwerkTest && window.__fw) window.__fw.kern = kern;
  return kern;
}

/** Bewusster Rückfall, z. B. wenn das native Addon auf einem Rechner nicht geladen werden kann. */
export async function wasmKernStarten(): Promise<PortKern> {
  // K6 (Plan §2.3): wächst der WASM-Heap über die Schwelle, ersetzt PortKern den Worker zwischen zwei Befehlen durch
  // einen frischen – mit denselben Handle-Nummern (Windows, Lite und der Web-Weg haben nur diesen Kern). Seit W2b-2
  // schon ab K6_ZUWACHS über dem Heap nach Start/Neustart (praktisch: nach jedem Wachstumssprung), nicht erst ab 1 GiB.
  const worker = () => new Worker(new URL("./wasm/wasm.worker.ts", import.meta.url), { type: "module" });
  const kern = new PortKern(worker(), { neustart: { erzeugen: worker, zuwachs: K6_ZUWACHS } });
  try { await kern.anfrage("status", {}); }
  catch (e) { kern.ausgefallen(); throw e; }
  if (window.formwerkTest && window.__fw) window.__fw.kern = kern;
  return kern;
}
