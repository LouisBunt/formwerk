# fwkern – native Formwerk kernel

C++17 / OpenCascade **7.9.3**, N-API 8 with `node-addon-api` and `cmake-js`.
Implements [kernel protocol v2](../formwerk/src/kern2/protokoll.ts), including regions, modeling, tags,
meshing, and file exchange. `sichern` (save) is answered by the app's kernel host
([kernhost.mjs](../formwerk/electron/kernhost.mjs), with journal); `zaehler` (counter) exists only in the WASM kernel.

```sh
npm ci
npm run build
npm test
npm run test:asan
# Contract test against the app next to it (../formwerk, run npm ci there):
npm run test:vertrag
```

Requirements: Node with N-API 8 and worker threads, CMake ≥3.20, a C++17 compiler,
system OCCT 7.9.3 (including STEP/STL, headers under `/usr/include/opencascade`),
and `nlohmann_json` ≥3.2. The distribution configuration of OCCT also loads
CMake targets for Visualization and ApplicationFramework; fwkern uses no GUI.

```js
import { erzeugeNativKern } from './kern2/index.mjs';
const kern = await erzeugeNativKern();
const { koerper } = await kern.anfrage('primitiv', {
  def: { art: 'quader', ecke: [0, 0, 0], groesse: [10, 20, 30] }
});
console.log((await kern.anfrage('info', { handle: koerper })).volumen); // 6000
await kern.anfrage('aufraeumen', { lebend: [] });
```

`anfrage(art, daten, { signal?, onFortschritt? }?)` returns a promise. Each kernel instance owns its own
handle table on a dedicated Node worker; requests are processed there in
order of arrival. Errors reject with a German `message`/`text`
and the contractual `code`. TypedArrays are transferred
as specified in the contract; input buffers remain usable. An idle worker does not keep the
Node process open. Handles and tags are never reassigned within a session;
derived shapes inherit the identity of their sub-elements.
`einbacken` (bake) starts new lineages for all faces and edges and reports
the mapping of old to fresh tags in the history.

**Do not let several kernels compute at the same time in one process.** The instances share OpenCascade. When
two compute at the same time, the same fillet on the same body returned a result one time and
`geometrie_fehlgeschlagen` another time (measured with `formwerk/scripts/dauerlauf.ts`, which therefore has the native kernels compute
one after another). Computed one after another, several instances work reliably. The app is not affected: it starts a separate process for the kernel.

OCCT computes via N-API AsyncWorker outside the worker message thread.
`{id, abbrechen: true}` (cancel) therefore reaches running operations. A
`Message_ProgressIndicator` reads the atomic cancel flag in `UserBreak()`;
Build/Perform, meshing, and supported I/O calls receive ProgressRanges.
Progress is forwarded from the indicator. On cancellation, all
new handles of the request are discarded, including intermediate handles and already computed
results. Other pending requests keep their handles.

Layout:

- `src/fwkern/kernel.*`: C++ library, handles, tags, and histories.
- `src/fwkern/geometry.cpp`: primitives, curves, splitter regions, modeling.
- `src/fwkern/inspect.cpp`: metadata, measurements, meshing, and snap points.
- `src/fwkern/io.cpp`: BinBRep/TextBRep, STEP, and binary STL; STEP accesses are locked.
- `src/binding.cpp`, `kern2/`: N-API and asynchronous worker adapter.
- `tests/kernel.cpp`, `kern2/test.mjs`: CTest and Node contract tests.

Shapes are checked for valid OCCT topology when they are registered. Booleans use
`SetNonDestructive`, histories, and `SimplifyResult`. Meshing works on
geometry copies without existing triangulation; stored shapes remain
unchanged. Mesh quality uses `2^floor(log2(diagonal))` as the scale,
factors 0.002 / 0.0005 / 0.0002, limited to 1e-5…100 mm; angles 12° / 12° / 8°.
`einbacken` and export matrices support rigid transformations, mirroring,
and uniform scaling; shear and non-uniform scaling are rejected
with `ungueltige_eingabe` (a limit of `gp_Trsf`).

`freigeben {handles}` (release) deletes immediately and idempotently. `drehen` (revolve) revolves a
copy of the profile in its start position – otherwise `MakeRevol` attaches new PCurves to every shared
profile edge, and the profile would grow with each call. Beforehand it checks, like
the WASM adapter: axis intersection via the axis distance of each edge (line segments, circles,
and ellipses exactly; B-splines/Béziers via their poles and refined
sample points; up to 1e-7 = on the axis) and self-intersection of the profile (polylines directly,
otherwise `BRepCheck` of the profile face). The planar rings of a full revolution, for which
OCCT reports no origin, are assigned geometrically (plane + radial range).
Booleans compute with
`SetFuzzyValue(1e-5)`, the region splitter with 1e-6, like the WASM adapter.
Handles and tags from requests must be integers; 1.5 or 2³² + h are
`nicht_gefunden` (not found) instead of being truncated to h.

`npm run test:asan` builds the C++ suite separately with `-DFW_ASAN=ON` into
`build-asan/` and checks it, including LeakSanitizer. System OCCT is not
itself instrumented. The option also applies to the normal CMake build.
For an instrumented Node addon run, `libasan` must be preloaded before Node;
`FW_ADDON_PATH` can point to a separately built addon:

```sh
cmake --build build-asan --target formwerk_native -j2
node kern2/kennung.mjs --schreiben build-asan/Release/formwerk_native.node   # built by hand: add the fingerprint
ASAN_OPTIONS=detect_leaks=0 LD_PRELOAD="$(c++ -print-file-name=libasan.so)" \
  FW_ADDON_PATH="$PWD/build-asan/Release/formwerk_native.node" node kern2/test.mjs
```

The Node suite also passes under ASan. LeakSanitizer stays off there:
even an empty Node process reports 24 bytes from
`CRYPTO_malloc`. The standalone C++ suite runs with LeakSanitizer without findings.

`schreiben({handle, format?})` (write) supports `brep-bin` (previous default) and
`brep-text`, each without triangulation. The result contains `flaechenTags` and
`kantenTags` in the order of `TopExp::MapShapes`. `lesen` (read) optionally accepts these
arrays and sets the tag counter above the maximum read. Missing
arrays receive fresh tags; wrong counts or invalid tags are rejected before
handles are assigned. Tags are currently positive 32-bit values
(the maximum value is reserved as the counter limit). When the addon loads,
the printers of the OCCT DefaultMessenger are removed once, also for STEP statistics.

`npm run bench:vertrag` compares both KernV2 implementations with three
warm-up runs and 20 measurements each: a box with a fillet, 20 sequential cylinder subtractions,
tessellation of a filleted body (`anzeige`), and its STEP export.
Geometry construction before tessellation/export, validation, and cleanup are not measured;
each run uses fresh bodies. The native path includes the worker transport,
WASM runs on the main thread, as in the contract test. Node 26 and the neighboring
`../formwerk` are required. Output: medians as a table and raw measurements with
system data in [bench-vertrag.json](bench-vertrag.json).

The Boolean chain used to check each result three times with `BRepCheck_Analyzer`
(after Build, after SimplifyResult, on registration). Only the final check
remains necessary. The isolated comparison reduced the chain from 183.1 to
116.6 ms. With the complete cancel/progress adapter, the final
benchmark measures 119.6 ms native versus 126.7 ms WASM; all four scenarios are faster
natively. Histories and the final validity check remain active.

The original PoC remains available via `index.cjs` (`boxFillet`, `tessellate`,
`tessellateAsync`, `version`) and `npm run bench`. Existing
benchmark values: [bench-results.json](bench-results.json).

## Kernel fingerprint: only an addon that matches the sources

`npm run build` places the file `formwerk_native.node.kennung.json` next to the addon: the fingerprint of the sources
(SHA-256 over `src/**`, `tests/**`, and `CMakeLists.txt`), the checksum of the addon, and the bundled
OpenCascade libraries (`Release/occt`, names and sizes). Anything that loads or packages the addon compares everything with
the tree: `erzeugeNativKern()` (all script tests with `--kern=nativ`), `npm test` (before CTest), `npm run bench`,
`npm run test:ci`, `npm run e2e`, every Linux package (electron-builder hook), and `npm run release` abort with a
clear message if the addon is missing, carries no fingerprint, has been rebuilt since,
has other libraries next to it, or comes from other sources. Reason: if `build` points to the build of a different revision (for example via a
symlink), tests would otherwise run unnoticed against an old kernel.

```sh
node kern2/kennung.mjs                         # fingerprint of the sources and of the default addon
node kern2/kennung.mjs --pruefen [<addon>]     # does it match? (exit 1 with the reason)
node kern2/kennung.mjs --schreiben <addon>     # after a manual build (cmake --build …) from these sources
```

`--schreiben` requires two proofs and otherwise writes nothing: the addon's build folder was set up from exactly this
source folder (`CMakeCache.txt` – no foreign build, no addon copied in), and no source is newer
than the addon. For a build in a different folder: `FW_ADDON_PATH=/path/formwerk_native.node` – script tests, `test:ci`,
E2E, and the unpackaged app accept it. `FW_KERN_UNGEPRUEFT=1` (unchecked) turns the check off (deliberately
working with an old build, for example when narrowing down a bug); packaging and release do not allow this. The app shows the first
12 characters of the fingerprint under Help → About Formwerk ("Build …").
