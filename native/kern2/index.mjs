import { Worker } from 'node:worker_threads';
import { pruefen } from './kennung.mjs';
// Endet der Prozess, während Anfragen rechnen, wartet Node im Aufräumen des Workers auf sie. Das 'exit'-Ereignis
// kommt vorher und synchron: dort alle laufenden Anfragen über ihr Steuerwort abbrechen (OCCT UserBreak), damit das
// Beenden nicht auf eine lange Boolesche Operation wartet. Den Abschluss im Aufräumen fängt binding.cpp ab.
const laufend = new Set();
process.once('exit', () => { for (const control of laufend) Atomics.store(control, 0, 1); });
export async function erzeugeNativKern() {
  // Nur ein Addon, das aus den Quellen dieses Baums gebaut ist (kennung.mjs) – sonst prüft ein Test alte Kern-Semantik
  const passt = pruefen();
  if (!passt.ok) throw Object.assign(new Error(passt.text), { code: 'kern_passt_nicht', text: passt.text });
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { addon: passt.addon }, execArgv: process.execArgv.filter(x => !x.startsWith('--input-type') && x !== '--expose-gc') });
  const pending = new Map();
  let next = 1, failed;
  const error = (code, text, details) => Object.assign(new Error(text), { code, text }, details && typeof details === 'object' ? { details } : {});
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  function fail(e) { failed = e; readyReject(e); for (const p of pending.values()) { p.cleanup(); p.reject(e); } pending.clear(); worker.unref(); }
  worker.on('error', e => fail(error('kern_abgestuerzt', `Der native Kern ist abgestürzt: ${e.message}`)));
  worker.on('exit', code => fail(error('kern_abgestuerzt', `Der native Kern wurde beendet (${code}).`)));
  worker.on('message', msg => {
    if (msg.bereit) { readyResolve(); worker.unref(); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    if ('fortschritt' in msg) { p.progress(msg.fortschritt); return; }
    // A result may already be computed when the signal fires. Discard exactly
    // this request's allocations and wait for cleanup before rejecting.
    if (!msg.verworfen && !msg.fehler) {
      if (!p.signal?.aborted) p.progress(1);
      if (p.signal?.aborted) {
        worker.postMessage({ id: msg.id, verwerfen: msg.neu });
        return;
      }
    }
    pending.delete(msg.id);
    p.cleanup();
    if (!pending.size) worker.unref();
    if (p.signal?.aborted || msg.verworfen) p.reject(error('abgebrochen', 'Die Anfrage wurde abgebrochen.'));
    else if (msg.fehler) p.reject(error(msg.fehler.code, msg.fehler.text, msg.fehler.details));
    else p.resolve(msg.ergebnis);
  });
  await ready;
  return {
    anfrage(art, daten, optionen = {}) {
      const { signal, onFortschritt } = optionen;
      if (signal?.aborted) return Promise.reject(error('abgebrochen', 'Die Anfrage wurde abgebrochen.'));
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        const id = next++;
        const control = new Int32Array(new SharedArrayBuffer(8));
        const abort = () => {
          Atomics.store(control, 0, 1);
          worker.postMessage({ id, abbrechen: true });
        };
        const cleanup = () => { laufend.delete(control); signal?.removeEventListener('abort', abort); };
        let last = -1;
        const progress = value => {
          if (signal?.aborted || value <= last) return;
          last = value;
          // Consumer exceptions must not strand handles or pending requests.
          try { onFortschritt?.(value); } catch { /* observer only */ }
        };
        pending.set(id, { resolve, reject, cleanup, signal, progress }); worker.ref(); laufend.add(control);
        signal?.addEventListener('abort', abort, { once: true });
        try { worker.postMessage({ id, art, daten, control, fortschritt: !!onFortschritt }); }
        catch (e) { cleanup(); pending.delete(id); if (!pending.size) worker.unref(); reject(error('ungueltige_eingabe', `Anfragedaten können nicht übertragen werden: ${e.message}`)); }
      });
    }
  };
}
