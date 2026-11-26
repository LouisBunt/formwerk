import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { cpus, platform, arch } from 'node:os';
import initOC from 'replicad-opencascadejs';
import { setOC, makeBox, makeCylinder, deserializeShape, measureVolume } from 'replicad';

import { pruefen, STANDARD_ADDON } from './kern2/kennung.mjs';

const require = createRequire(import.meta.url);
// index.cjs lädt immer build/Release – nur messen, wenn dieser Bau zu den Quellen passt
{
  const passt = pruefen(STANDARD_ADDON);
  if (!passt.ok) throw new Error(passt.text);
}
const native = require('./index.cjs');
const oc = await initOC();
setOC(oc);
const options = { tolerance: 0.01, angularTolerance: 0.2 };
const rounds = 20;
const warmups = 3;

// Both implementations fillet first, then subtract an overlong cylinder.
const box = makeBox([-40, -30, 0], [40, 30, 30]);
const rounded = box.fillet(6);
const cylinder = makeCylinder(12, 32, [0, 0, -1]);
const shape = rounded.cut(cylinder);
const brep = shape.serialize(); // Serialize before any mesh can be cached.
const nativeBrep = native.boxFillet(80, 60, 30, 6, 24);

function signedVolume({ vertices: v, triangles: t }) {
  let volume = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    volume += (v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1])
      + v[a + 1] * (v[b + 2] * v[c] - v[b] * v[c + 2])
      + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c])) / 6;
  }
  return volume;
}

function validateMesh(mesh, nativeArrays = true) {
  const { vertices: v, normals: n, triangles: t, faceGroups: groups } = mesh;
  if (nativeArrays) {
    assert(v instanceof Float32Array);
    assert(n instanceof Float32Array);
    assert(t instanceof Uint32Array);
    assert(groups instanceof Int32Array);
  }
  assert(v.length > 0 && v.length % 3 === 0);
  assert.equal(n.length, v.length);
  assert(t.length > 0 && t.length % 3 === 0);
  for (let i = 0; i < v.length; i += 3) {
    assert(Number.isFinite(v[i]) && Number.isFinite(v[i + 1]) && Number.isFinite(v[i + 2]));
    assert(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-4);
  }
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map(index => {
      assert(index < v.length / 3);
      return index * 3;
    });
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const vx = v[c] - v[a], vy = v[c + 1] - v[a + 1], vz = v[c + 2] - v[a + 2];
    const cross = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    if (Math.hypot(...cross) > 1e-10) {
      const dot = cross.reduce((sum, x, axis) => sum + x * (n[a + axis] + n[b + axis] + n[c + axis]), 0);
      assert(dot > 0, `Normal/winding mismatch at triangle ${i / 3}`);
    }
  }
  if (nativeArrays) {
    let cursor = 0;
    assert.equal(groups.length % 3, 0);
    for (let i = 0; i < groups.length; i += 3) {
      assert.equal(groups[i], cursor);
      assert(groups[i + 1] > 0 && groups[i + 1] % 3 === 0);
      assert.equal(groups[i + 2], i / 3);
      cursor += groups[i + 1];
    }
    assert.equal(cursor, t.length);
  }
  const volume = signedVolume(mesh);
  assert(volume > 0 && volume <= 80 * 60 * 30 + 0.01, `Implausible signed volume: ${volume}`);
  return volume;
}

// 20 fresh meshes in each implementation, interleaved to reduce order effects.
// Native includes BREP parsing + TypedArray copies. WASM cleaning is outside the timer.
const methods = [
  { name: 'Nativ synchron (frisch)', run: () => native.tessellate(brep, options.tolerance, options.angularTolerance) },
  { name: 'Nativ async (frisch)', run: () => native.tessellateAsync(brep, options.tolerance, options.angularTolerance) },
  { name: 'WASM shape.mesh (frisch)', prepare: () => oc.BRepTools.Clean(shape.wrapped, false), run: () => shape.mesh(options) },
];
for (const method of methods) method.times = [];
for (let i = -warmups; i < rounds; ++i) {
  for (const method of methods) {
    method.prepare?.();
    const start = performance.now();
    const value = method.run();
    method.mesh = value instanceof Promise ? await value : value;
    const elapsed = performance.now() - start;
    if (i >= 0) method.times.push(elapsed);
  }
}

// Also measure the requested repeated shape.mesh calls without explicit cleaning.
const cached = { name: 'WASM shape.mesh (wiederholt)', times: [] };
for (let i = -warmups; i < rounds; ++i) {
  const start = performance.now();
  cached.mesh = shape.mesh(options);
  const elapsed = performance.now() - start;
  if (i >= 0) cached.times.push(elapsed);
}
methods.push(cached);

const exactVolume = measureVolume(shape);
// Analytic volume: inner box + face/edge/corner rounding, minus the bore.
const analyticVolume = 68 * 48 * 18 + 12 * (68 * 48 + 68 * 18 + 48 * 18)
  + Math.PI * 6 ** 2 * (68 + 48 + 18) + 4 / 3 * Math.PI * 6 ** 3 - Math.PI * 12 ** 2 * 30;
assert(Math.abs(exactVolume / analyticVolume - 1) < 1e-9);
const rows = methods.map((method, i) => {
  const volume = validateMesh(method.mesh, i < 2);
  assert(Math.abs(volume / exactVolume - 1) < 0.005, 'Mesh differs from exact solid volume by >= 0.5%');
  const sorted = method.times.toSorted((a, b) => a - b);
  return { method: method.name, medianMs: (sorted[9] + sorted[10]) / 2,
    triangles: method.mesh.triangles.length / 3, volumeMm3: volume };
});
const volumeDifference = Math.abs(rows[0].volumeMm3 / rows[2].volumeMm3 - 1);
assert(volumeDifference < 0.005, 'Native/WASM volume mismatch >= 0.5%');
assert.deepEqual(methods[0].mesh, methods[1].mesh, 'Sync/async mismatch');

// Also exercise native modeling, unrounded boxes, errors, concurrent workers,
// and a rotated/translated BREP (TopLoc_Location must affect positions/normals).
const ownMesh = native.tessellate(nativeBrep, 0.01, 0.2);
const ownVolume = validateMesh(ownMesh);
assert(Math.abs(ownVolume / rows[0].volumeMm3 - 1) < 0.005);
const plainMesh = native.tessellate(native.boxFillet(80, 60, 30, 0, 0), 0.01, 0.2);
assert(Math.abs(validateMesh(plainMesh) - 144000) < 0.01);
assert.throws(() => native.tessellate('invalid BREP', 0.01, 0.2));
await assert.rejects(native.tessellateAsync('invalid BREP', 0.01, 0.2));
assert.throws(() => native.boxFillet(0, 60, 30, 6, 24));
assert.throws(() => native.boxFillet(80, 60, 30, NaN, 24));
assert.throws(() => native.boxFillet(80, 60, 30, 100, 24));
assert.throws(() => native.tessellate(brep, -0.01, 0.2));
assert.throws(() => native.tessellate(brep, 0.01, Infinity));
const parallel = await Promise.all(Array.from({ length: 4 }, () => native.tessellateAsync(brep, 0.01, 0.2)));
for (const mesh of parallel) assert.deepEqual(mesh, methods[0].mesh);
const moved = deserializeShape(brep).rotate(37, [0, 0, 0], [1, 1, 0]).translate(123, -47, 19);
const movedMesh = native.tessellate(moved.serialize(), 0.01, 0.2);
assert(Math.abs(validateMesh(movedMesh) / rows[0].volumeMm3 - 1) < 0.005);
const nativeInWasm = deserializeShape(nativeBrep);
assert(Math.abs(measureVolume(nativeInWasm) / exactVolume - 1) < 1e-6);

const report = {
  timestamp: new Date().toISOString(), node: process.version, occt: native.version(),
  replicad: '1.1.0', replicadOpencascadejs: '1.1.0',
  platform: `${platform()} ${arch()}`, cpu: cpus()[0]?.model,
  rounds, warmups, options, exactVolumeMm3: exactVolume,
  analyticVolumeMm3: analyticVolume,
  nativeModeledMeshVolumeMm3: ownVolume, relativeNativeWasmVolumeDifference: volumeDifference,
  rows,
};
console.log(`Node ${report.node}; OCCT ${report.occt}; ${rounds} Messungen, ${warmups} Warmups; 0.01 mm / 0.2 rad`);
console.table(rows.map(row => ({ Methode: row.method, 'Median [ms]': row.medianMs.toFixed(3),
  Dreiecke: row.triangles, 'Volumen [mm³]': row.volumeMm3.toFixed(3) })));
console.log(`Orientierung positiv; native/WASM Volumenabweichung ${(volumeDifference * 100).toFixed(6)}%; exaktes Volumen ${exactVolume.toFixed(3)} mm³.`);
console.log('Prüfungen bestanden: Normalen/Winding, faceGroups, Sync/Async, 4 parallele Worker, native Modellierung, BREP-Roundtrip, Transformation, Fehlerfälle.');
writeFileSync(new URL('./bench-results.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');

nativeInWasm.delete();
moved.delete();
shape.delete();
rounded.delete();
box.delete();
cylinder.delete();
