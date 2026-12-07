import { type AusfallOptionen, K6_ZUWACHS, type KernEndpunkt, PortKern } from "./client.ts";
import { KernFehler } from "./protokoll.ts";
import { tr, workerName } from "../sprache/sprache.ts";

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
        reject(new KernFehler({ code: "kern_abgestuerzt", text: tr("Der native Kern startet nicht. WASM-Rückfall: wasmKernStarten().") }));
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

/** Bewusster Rückfall, z. B. wenn das native Addon auf einem Rechner nicht geladen werden kann. `test`: nur für Tests –
 *  Worker aus Node statt aus dem Renderer, kürzere Fristen (scripts/wasm-ausfall-test.ts). */
export async function wasmKernStarten(test: { erzeugen?: () => KernEndpunkt; ausfall?: AusfallOptionen } = {}): Promise<PortKern> {
  // Wächst der WASM-Heap über die Schwelle, ersetzt PortKern den Worker zwischen zwei Befehlen durch einen frischen –
  // mit denselben Handle-Nummern (Windows, Lite und der Web-Weg haben nur diesen Kern). Der Speicher-Neustart
  // (K6, kern2/client.ts) kommt schon ab K6_ZUWACHS über dem Heap nach Start/Neustart (praktisch: nach jedem
  // Wachstumssprung), nicht erst ab 1 GiB.
  // Stirbt der Worker (Trap in OpenCascade, Speicher voll), liest ein frischer die lebenden Shapes aus dem Vorrat im
  // UI-Faden (client.ts, `ausfall`); die Oberfläche hört auf onZustand, onAusfall, onWiederhergestellt.
  // Der erste Worker besteht seinen Selbsttest, bevor er die Startprobe von PortKern beantwortet – sonst scheitert der
  // Start mit klarem Fehler. Antwortet er gar nicht binnen der Startfrist (K6_START_MS), ist das ein Fehlstart wie ein Tod
  // beim Laden (client.ts). Gewartet wird nur auf diese überwachte Probe samt Ersatz bis zur Startgrenze (startbereit),
  // nie auf eine eigene Anfrage: die hätte keine Frist – stürbe der Worker still nach der Probe, hinge der Start, und die
  // Oberfläche bekäme den Kern samt seinem Ausweg (Neustart von Hand) nie.
  const worker = test.erzeugen ?? (() => new Worker(new URL("./wasm/wasm.worker.ts", import.meta.url), { type: "module", name: workerName("kern") }));
  const kern = new PortKern(worker(), { neustart: { erzeugen: worker, zuwachs: K6_ZUWACHS }, ausfall: test.ausfall ?? {} });
  try { await kern.startbereit(); }
  catch (e) {
    kern.ausgefallen(); // Startgrenze erreicht – der Fehler nennt den Grund des letzten Versuchs
    throw e;
  }
  if (typeof window !== "undefined" && window.formwerkTest && window.__fw) window.__fw.kern = kern; // Tests in Node: kein window
  return kern;
}
