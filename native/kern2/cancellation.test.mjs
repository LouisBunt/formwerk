import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { erzeugeNativKern } from './index.mjs';

const def = { art: 'quader', ecke: [0, 0, 0], groesse: [10, 10, 10] };
const k = await erzeugeNativKern();
const ask = (art, daten = {}, options) => k.anfrage(art, daten, options);
const pre = new AbortController();
pre.abort();
await assert.rejects(ask('primitiv', { def }, { signal: pre.signal }), { code: 'abgebrochen' });
assert.equal((await ask('status')).handles, 0);

// Abort in the completion observer: native computation has already allocated
// its result. Another queued request must survive the deferred rollback.
const late = new AbortController();
const values = [];
const cancelled = assert.rejects(ask('primitiv', { def }, {
  signal: late.signal,
  onFortschritt: value => { values.push(value); if (value === 1) late.abort(); }
}), { code: 'abgebrochen' });
const retained = ask('primitiv', { def });
await cancelled;
const { koerper } = await retained;
assert.equal((await ask('status')).handles, 1);
assert.ok(Math.abs((await ask('info', { handle: koerper })).volumen - 1000) < 1e-6);
assert.equal(values.at(-1), 1);
assert.ok(values.every((v, i) => v >= 0 && v <= 1 && (!i || v > values[i - 1])));
await ask('aufraeumen', { lebend: [] });

// Compound region creation allocates a splitter result plus derived regions.
const { kurve } = await ask('kurve', { def: { art: 'polylinie', geschlossen: true,
  punkte: [[0,0,0], [10,0,0], [10,10,0], [0,10,0]] } });
const regionAbort = new AbortController();
await assert.rejects(ask('regionen', { kurven: [kurve],
  ebene: { ursprung: [0,0,0], normale: [0,0,1], xRichtung: [1,0,0] }
}, { signal: regionAbort.signal, onFortschritt: value => {
  if (value === 1) regionAbort.abort();
} }), { code: 'abgebrochen' });
assert.equal((await ask('status')).handles, 1);
await ask('aufraeumen', { lebend: [] });

// Exercise Abbruch itself without the adapter's shared abort flag. OCCT runs
// asynchronously, so this worker can receive the message during Build().
const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
  execArgv: process.execArgv.filter(x => !x.startsWith('--input-type') && x !== '--expose-gc')
});
try {
  await once(worker, 'message');
  let next = 1;
  const raw = (art, daten, onProgress) => new Promise((resolve, reject) => {
    const id = next++;
    const listen = msg => {
      if (msg.id !== id) return;
      if ('fortschritt' in msg) { onProgress?.(msg.fortschritt, id); return; }
      worker.off('message', listen);
      if (msg.fehler) reject(Object.assign(new Error(msg.fehler.text), msg.fehler));
      else resolve(msg.ergebnis);
    };
    worker.on('message', listen);
    worker.postMessage({ id, art, daten, fortschritt: !!onProgress });
  });
  const target = (await raw('primitiv', { def: { ...def, groesse: [100,100,10] } })).koerper;
  const tools = [];
  for (let i = 0; i < 100; i++) tools.push((await raw('primitiv', { def: {
    art: 'zylinder', basis: [5 + (i % 10) * 9, 5 + Math.floor(i / 10) * 9, -1],
    achse: [0,0,1], radius: 1, hoehe: 12
  } })).koerper);
  let interrupted = false;
  await assert.rejects(raw('boolean', { art: 'abziehen', ziel: target, werkzeuge: tools }, (value, id) => {
    if (!interrupted && value > 0 && value < 1) {
      interrupted = true;
      worker.postMessage({ id, abbrechen: true });
    }
  }), { code: 'abgebrochen' });
  assert.ok(interrupted, 'Kein Fortschritt während der laufenden Boolean-Operation');
  assert.equal((await raw('status', {})).handles, 101);
  assert.ok(Math.abs((await raw('info', { handle: target })).volumen - 100000) < 1e-6);
} finally {
  await worker.terminate();
}
console.log('Abbruch: vorab, nach Berechnung, Zwischenhandles, parallele Anfragen und Worker-UserBreak geprüft.');
