import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire, findPackageJSON } from 'node:module';
import { cpus, arch, platform } from 'node:os';
import { pathToFileURL } from 'node:url';
import { erzeugeNativKern } from './kern2/index.mjs';

// Resolve replicad from the WASM adapter's project so setOC uses its instance.
const wasmUrl = new URL('../formwerk/src/kern2/wasm/wasmkern.ts', import.meta.url);
const requireWasm = createRequire(wasmUrl);
const replicadPackageUrl = pathToFileURL(findPackageJSON('replicad', wasmUrl));
const replicadPackage = JSON.parse(await readFile(replicadPackageUrl, 'utf8'));
const { setOC } = await import(new URL(replicadPackage.exports['.'].import, replicadPackageUrl));
const { default: initOC } = await import(pathToFileURL(requireWasm.resolve('replicad-opencascadejs')));
setOC(await initOC({ print: () => {}, printErr: () => {} }));
const { WasmKern } = await import(wasmUrl);
const kernels = { nativ: await erzeugeNativKern(), wasm: new WasmKern() };
const rounds = 20;
const warmups = 3;
const box = async k => (await k.anfrage('primitiv', {
  def: { art: 'quader', ecke: [0, 0, 0], groesse: [80, 60, 30] }
})).koerper;
async function rounded(k) {
  const h = await box(k);
  const info = await k.anfrage('info', { handle: h });
  const edges = info.kanten.filter(e => Math.abs(e.mitte[2] - 30) < 1e-6).map(e => e.tag);
  assert.equal(edges.length, 4);
  return (await k.anfrage('rundung', { koerper: h, kanten: edges, radius: 4 })).koerper;
}
const scenarios = [
  {
    name: 'Quader + Rundung',
    setup: async () => null,
    run: rounded,
    check: async (k, h) => {
      const i = await k.anfrage('info', { handle: h });
      assert.ok(i.gueltig && i.volumen > 0 && i.volumen < 144000);
    }
  },
  {
    name: 'Boolean-Kette: 20 Zylinder abziehen',
    setup: async () => null,
    run: async k => {
      let h = await box(k);
      for (let i = 0; i < 20; ++i) {
        const tool = (await k.anfrage('primitiv', { def: {
          art: 'zylinder', basis: [8 + (i % 5) * 16, 7.5 + Math.floor(i / 5) * 15, -1],
          achse: [0, 0, 1], radius: 3, hoehe: 32
        } })).koerper;
        h = (await k.anfrage('boolean', { art: 'abziehen', ziel: h, werkzeuge: [tool] })).koerper;
      }
      return h;
    },
    check: async (k, h) => {
      const i = await k.anfrage('info', { handle: h });
      assert.ok(i.gueltig);
      assert.ok(Math.abs(i.volumen - (144000 - 20 * Math.PI * 9 * 30)) < 0.01);
    }
  },
  {
    name: 'Tessellieren anzeige (gerundet)',
    setup: rounded,
    run: (k, handle) => k.anfrage('tessellieren', { handle, qualitaet: 'anzeige' }),
    check: async (_k, mesh) => {
      assert.ok(mesh.positionen.length > 0 && mesh.indizes.length > 0);
      assert.equal(mesh.flaechen.reduce((s, f) => s + f.anzahl, 0), mesh.indizes.length);
    }
  },
  {
    name: 'STEP-Export (gerundet)',
    setup: rounded,
    run: (k, h) => k.anfrage('exportieren', { format: 'step', handles: [h] }),
    check: async (_k, result) => assert.ok(new TextDecoder().decode(result.daten).startsWith('ISO-10303-21'))
  }
];
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[9] + sorted[10]) / 2;
};
const results = [];
for (const scenario of scenarios) {
  const samples = { nativ: [], wasm: [] };
  // Alternate order to reduce systematic bias; setup/validation/cleanup are untimed.
  for (let i = -warmups; i < rounds; ++i) {
    for (const name of i % 2 === 0 ? ['nativ', 'wasm'] : ['wasm', 'nativ']) {
      const k = kernels[name];
      try {
        const input = await scenario.setup(k); // fresh, never-meshed body each round
        const start = performance.now();
        const result = await scenario.run(k, input);
        const ms = performance.now() - start;
        await scenario.check(k, result);
        if (i >= 0) samples[name].push(ms);
      } finally {
        await k.anfrage('aufraeumen', { lebend: [] });
      }
    }
  }
  results.push({ szenario: scenario.name,
    nativ_ms: median(samples.nativ), wasm_ms: median(samples.wasm), samples_ms: samples });
  console.error(`Fertig: ${scenario.name}`);
}
console.table(results.map(r => ({ Szenario: r.szenario,
  'Nativ Median ms': +r.nativ_ms.toFixed(3), 'WASM Median ms': +r.wasm_ms.toFixed(3),
  'WASM / Nativ': +(r.wasm_ms / r.nativ_ms).toFixed(2) })));
await writeFile(new URL('./bench-vertrag.json', import.meta.url), JSON.stringify({
  datum: new Date().toISOString(), node: process.version, cpu: cpus()[0]?.model,
  platform: platform(), arch: arch(), rounds, warmups,
  kerne: Object.fromEntries(await Promise.all(Object.entries(kernels).map(async ([name, k]) =>
    [name, await k.anfrage('status', {})]))),
  methode: 'KernV2 anfrage; nativ inkl. Worker-Transport, WASM im Hauptthread. 3 Warmups, 20 Messungen; alternierende Reihenfolge. Setup, Prüfung und Aufräumen außerhalb der Messung. Frische Körper pro Lauf, kein Mesh-Cache.',
  results
}, null, 2) + '\n');
