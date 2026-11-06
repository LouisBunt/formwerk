// Echter Node-Worker lädt bewegung-worker.ts. Nur die Browser-Worker-Transportoberfläche wird adaptiert.
import assert from "node:assert/strict";
import { Worker as ThreadWorker } from "node:worker_threads";
import { bewegungPruefen } from "../src/analyse/bewegung.ts";
import { bewegungPruefenAsync } from "../src/analyse/bewegung-start.ts";
import type { BewegungEingabe } from "../src/analyse/bewegung.ts";
import type { Vec3 } from "../src/kern2/protokoll.ts";

const bootstrap = `
const { parentPort, workerData } = require("node:worker_threads");
globalThis.self = { postMessage: daten => parentPort.postMessage(daten) };
(async () => {
  await import(workerData.einstieg);
  parentPort.on("message", daten => {
    parentPort.postMessage({ __start: true });
    self.onmessage({ data: daten });
  });
})().catch(fehler => { throw fehler; });
`;
class BrowserWorkerAdapter {
  static instanzen: BrowserWorkerAdapter[] = [];
  static beimStart: ((worker: BrowserWorkerAdapter) => void) | null = null;
  static naechsterEinstieg: URL | null = null;
  readonly thread: ThreadWorker;
  readonly beendet: Promise<number>;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  terminiert = false;
  terminierungen = 0;
  starts = 0;
  ergebnisse = 0;
  fehlerantworten = 0;
  constructor(einstieg: URL) {
    const pfad = BrowserWorkerAdapter.naechsterEinstieg ?? einstieg;
    BrowserWorkerAdapter.naechsterEinstieg = null;
    this.thread = new ThreadWorker(bootstrap, { eval: true, workerData: { einstieg: pfad.href } });
    this.beendet = new Promise(resolve => this.thread.once("exit", resolve));
    this.thread.on("message", (daten: { __start?: boolean; ergebnis?: unknown; fehler?: string }) => {
      if (this.terminiert) return; // Browser: terminierte Worker liefern keine weiteren Nachrichten.
      if (daten.__start) { this.starts++; BrowserWorkerAdapter.beimStart?.(this); return; }
      if (daten.ergebnis) this.ergebnisse++;
      if (daten.fehler) this.fehlerantworten++;
      this.onmessage?.({ data: daten });
    });
    this.thread.on("error", error => { if (!this.terminiert) this.onerror?.({ message: error.message }); });
    BrowserWorkerAdapter.instanzen.push(this);
  }
  postMessage(daten: unknown): void { this.thread.postMessage(daten); }
  terminate(): void { this.terminiert = true; this.terminierungen++; void this.thread.terminate(); }
}
const vorher = Object.getOwnPropertyDescriptor(globalThis, "Worker");
Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: BrowserWorkerAdapter });
function quader(min: Vec3, max: Vec3) {
  const positionen = new Float32Array(Array.from({ length: 8 }, (_, i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]).flat());
  const indizes = new Uint32Array([0,2,3,0,3,1, 4,5,7,4,7,6, 0,4,6,0,6,2, 1,3,7,1,7,5, 0,1,5,0,5,4, 2,6,7,2,7,3]);
  return { positionen, indizes, toleranz: 0 };
}
const eingabe: BewegungEingabe = { grund: quader([-2,-2,-2], [2,2,2]), klappe: quader([3,-1,-1], [4,1,1]), achse: [0,0,0], richtung: [1,0,0], spalt: .35, ziel: 30 };
const letzte = () => BrowserWorkerAdapter.instanzen.at(-1)!;
const nah = (a: number, b: number, t = 1e-8) => assert.ok(Math.abs(a-b) <= t, `${a} ≠ ${b}`);
async function geschlossen(w: BrowserWorkerAdapter) {
  await Promise.race([w.beendet, new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error("Worker beendet sich nicht")), 5000); timer.unref(); })]);
  assert.equal(w.terminierungen, 1);
}
let n = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) { await f(); console.log(`✓ ${++n} ${name}`); }
try {
  await test("Echte Worker-Antwort: Abstand1mm,30°frei, Analytik und synchroner Prüfer stimmen überein", async () => {
    const original = new Float32Array(eingabe.grund.positionen);
    const synchron = bewegungPruefen(eingabe), asynchron = await bewegungPruefenAsync(eingabe), w = letzte();
    nah(asynchron.kleinsterSpalt, 1); nah(asynchron.bis, 30); assert.equal(asynchron.frei, true);
    for (const k of ["kleinsterSpalt", "bis", "von", "schritt", "radiusMax", "pruefungen"] as const) nah(asynchron[k], synchron[k]);
    assert.equal(w.starts, 1); assert.equal(w.ergebnisse, 1); await geschlossen(w);
    // Keine Transferliste: Anzeige-/Cache-Puffer sind nach dem Aufruf weiterhin unverändert lesbar.
    assert.deepEqual(eingabe.grund.positionen, original); assert.ok(eingabe.grund.positionen.byteLength > 0);
  });
  await test("Vorab-Abbruch erzeugt keinen Worker", async () => {
    const c = new AbortController(), vorher = BrowserWorkerAdapter.instanzen.length;
    c.abort(new Error("vorab abgebrochen"));
    await assert.rejects(() => bewegungPruefenAsync({ ...eingabe, signal: c.signal }), /vorab abgebrochen/);
    assert.equal(BrowserWorkerAdapter.instanzen.length, vorher);
  });
  await test("Abbruch nach Arbeitsbeginn terminiert den echten Thread und liefert kein spätes Ergebnis", async () => {
    const c = new AbortController(), ausgaenge: string[] = [];
    BrowserWorkerAdapter.beimStart = () => c.abort(new Error("im Worker abgebrochen"));
    try {
      const lauf = bewegungPruefenAsync({ ...eingabe, spalt: .01, ziel: 360, signal: c.signal });
      void lauf.then(() => ausgaenge.push("ergebnis"), () => ausgaenge.push("abbruch"));
      await assert.rejects(() => lauf, /im Worker abgebrochen/);
      const w = letzte(); await geschlossen(w);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(w.starts, 1); assert.equal(w.ergebnisse, 0); assert.deepEqual(ausgaenge, ["abbruch"]);
    } finally { BrowserWorkerAdapter.beimStart = null; }
  });
  await test("Echte Fehlerantwort des Worker-Entrypoints weist zurück und räumt den Thread auf", async () => {
    await assert.rejects(() => bewegungPruefenAsync({ ...eingabe, spalt: 0 }), /positiver Spalt/);
    const w = letzte(); assert.equal(w.fehlerantworten, 1); assert.equal(w.ergebnisse, 0); await geschlossen(w);
  });
  await test("Echter Worker-Startfehler läuft über onerror und räumt ebenfalls auf", async () => {
    BrowserWorkerAdapter.naechsterEinstieg = new URL("./nicht-vorhandener-bewegungsworker.ts", import.meta.url);
    await assert.rejects(() => bewegungPruefenAsync(eingabe), /Cannot find module|nicht-vorhandener/);
    const w = letzte(); assert.equal(w.starts, 0); assert.equal(w.ergebnisse, 0); await geschlossen(w);
  });
  await test("Node ohne Browser-Worker nutzt denselben synchronen Prüfer", async () => {
    Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: undefined });
    const vorher = BrowserWorkerAdapter.instanzen.length, r = await bewegungPruefenAsync(eingabe);
    nah(r.kleinsterSpalt, 1); nah(r.bis, 30); assert.equal(BrowserWorkerAdapter.instanzen.length, vorher);
  });
  console.log(`${n}/${n} Bewegungsworker-Tests grün (echte worker_threads, echter TypeScript-Entrypoint)`);
} finally {
  BrowserWorkerAdapter.beimStart = null;
  for (const w of BrowserWorkerAdapter.instanzen) if (!w.terminiert) w.terminate();
  await Promise.all(BrowserWorkerAdapter.instanzen.map(w => w.beendet));
  if (vorher) Object.defineProperty(globalThis, "Worker", vorher); else Reflect.deleteProperty(globalThis, "Worker");
}
