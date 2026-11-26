import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// Genau das Addon, das index.mjs geprüft hat (absoluter Pfad) – ein relativer FW_ADDON_PATH hieße hier etwas anderes
const addon = require(workerData?.addon ?? (process.env.FW_ADDON_PATH || '../build/Release/formwerk_native.node'));
const kernel = new addon.Kernel();
const queue = [], requests = new Map();
let running = false;
async function drain() {
  if (running) return;
  running = true;
  while (queue.length) {
    const msg = queue.shift();
    const { id } = msg;
    if (msg.verwerfen) {
      kernel.verwerfen(...msg.verwerfen);
      parentPort.postMessage({ id, verworfen: true });
      continue;
    }
    const start = performance.now();
    let timer, last = 0;
    if (msg.fortschritt) timer = setInterval(() => {
      const value = Atomics.load(msg.control, 1) / 1000000;
      if (value > last) {
        last = value;
        parentPort.postMessage({ id, fortschritt: value });
      }
    }, 10);
    try {
      // Execute off the message thread so Abbruch can interrupt OCCT UserBreak.
      const result = await kernel.anfrageAsync(msg.art, msg.daten, msg.control);
      parentPort.postMessage({ id, ok: true, ...result, ms: performance.now() - start });
    } catch (e) {
      parentPort.postMessage({ id, ok: false, fehler: { code: e.code || 'kern_abgestuerzt', text: e.message, ...(e.details && typeof e.details === 'object' && { details: e.details }) }, ms: performance.now() - start });
    } finally {
      clearInterval(timer);
      requests.delete(id);
    }
  }
  running = false;
}
parentPort.on('message', msg => {
  if (msg.abbrechen) {
    const request = requests.get(msg.id);
    if (request) Atomics.store(request.control, 0, 1);
    return;
  }
  if (!msg.verwerfen) {
    msg.control ||= new Int32Array(new SharedArrayBuffer(8));
    requests.set(msg.id, msg);
  }
  queue.push(msg);
  void drain();
});
parentPort.postMessage({ bereit: true });
