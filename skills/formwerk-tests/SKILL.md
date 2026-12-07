---
name: formwerk-tests
description: Write and run tests for Formwerk – unit tests in scripts/*-test.ts against WASM and the native kernel, SSR UI tests, Playwright E2E against the real Electron app, time budgets and flaky tests, test:ci and CI. Load for "test", "test:alle", "test:ci", "E2E", "Playwright", "CI red" (CI rot), "flaky", "--kern=nativ".
---

# Tests

## Kinds
| Kind | Where | How to run |
|---|---|---|
| Unit (Node, TypeScript directly) | `formwerk/scripts/<bereich>-test.ts` | `node scripts/x-test.ts` or `npm run test:x` |
| SSR UI (Preact → HTML) | `scripts/x-ui-test.tsx`, plus `hilfe-test.tsx` and `oberflaeche2-test.tsx` | `npm run test:x-ui` (`test:hilfe`, `test:oberflaeche2`) = `vite build --ssr … && node .ui-test/x/…`; not with `node` directly |
| E2E (Playwright + Electron) | `formwerk/e2e/*.spec.ts` | single: `npm run e2e -- e2e/x.spec.ts` (builds first); without a path all specs, very long. `npx playwright test -c e2e/playwright.config.ts e2e/x.spec.ts` does **not** build and tests the existing `dist/` |
| Bots | `scripts/{claim,triage,geschuetzt}/*.test.js` (repo root) | `node --test scripts/claim/*.test.js …` |

Paths without a leading `formwerk/` are relative to `formwerk/`; all `npm` and `node` commands also run there.

## Unit tests
- No framework: every file has its own `test(name, fn)` (often `await test(…)`), `node:assert/strict`, a tally at the
  end. New cases go into the area's **existing** file, not one file per bug.
- **Expected values analytical** (formula in the test), never copied from the result. Geometry: valid, body count,
  volume, bounding box (`min`/`max`) with tolerance.
- Choose the kernel: without an argument WASM (`replicad` + `replicad-opencascadejs`), `--kern=nativ` loads
  `native/kern2/index.mjs` (addon `native/build/Release/formwerk_native.node` or `FW_ADDON_PATH`). Pattern in
  `package.json`: `node scripts/x-test.ts && node scripts/x-test.ts --kern=nativ`. Some tests start their own native run
  and skip it without the addon or with `FORMWERK_OHNE_NATIV=1`.
- TypeScript: imports with `.ts`, no syntax that Node cannot strip (`enum`, parameter properties).
  `npm run typecheck` checks `src`, `scripts` and `e2e`.

## Reference-part check (oracle)
- `formwerk/tests/oracle/<nn-name>/`: `rezept.json` (steps like `formwerk_stapel`) and `erwartet.json` (source
  "analytisch", `methode`, numbers as formulas over `werte`, optionally `form` as a CSG tree). `npm run test:oracle`
  plays all cases in both kernels, checks dimensions (default ± 1e-6 or ± 0.01 mm), the kernels against each other,
  shape comparison, OpenSCAD (if installed) and the export round trip. A tolerance of its own only with justification in
  the method (mesh body with polygon: from the chord, cases 71, 72).
- New case: first try the steps via the batch, derive expected values from the geometry, then
  `node scripts/oracle.ts --scad-schreiben --nur=nn && node scripts/oracle.ts --nur=nn`. Format and fields:
  `formwerk/tests/oracle/README.md`. A real bug → do not soften, enter `bekannt` with `befund` (the bug and the way to
  fix it) and `betrifft` – only the quantities the bug shifts; everything else and every crash stays red.

## Time and flaky tests
- Performance targets via `scripts/zeitbudget.ts`: `zeitBudget(name, ms, f)` measures p95 after warm-up, repeats under
  load, skips at load > 15. Write fixed limits in tests with `zeitGrenze(ms)`.
- Fixed limits for individual build times (e.g. in `gehaeuse-test.ts` and `drehknopf-test.ts`) have measured the
  **effective duration** `min(wall, compute time)` since 1.1 (`uhrStarten`, `wirksam`, `dauerGrenze`): compute time =
  CPU time of all threads except the V8 helpers (Linux `/proc/self/task`); under load it grows hardly at all – so its
  load factor is capped at ×1.5 (`RECHEN_LAST_MAX`; a real slowdown is noticed even at load 20–30). Wait deadlines
  (e.g. in `greifen-test.ts`) count only their own waiting time with `warteFrist`. `npm run test:zeitbudget` checks both.
- If a wait depends on the **number of kernel requests** (preview while dragging: one computation and one mesh per
  value), the test counts requests instead of milliseconds – this holds under any load. Pattern:
  `scripts/vorschau-budget-test.ts` (kernel with counter, commands via the frame, binding with a view dummy); to
  re-measure with times on the app's path (PortKern, kernel host or worker):
  `node scripts/sonden/wartezeit.ts [--kern=nativ] [--ablauf=wandviel,boolean] [--laeufe=3]` – sequences are at the top
  of the file; with `--laeufe` you get median and range per step, and when dragging also the delay from the new value to
  the shown preview. Compare times only if both states were measured directly one after the other.
- `FORMWERK_ZEITFAKTOR=3` (CI) multiplies all budgets and limits from `zeitbudget.ts` – fixed milliseconds in a test
  are not reached by it. `test:ci` still gives gehaeuse, drehknopf, greifen, skizze and loeser a second attempt,
  Playwright in CI `retries: 1`. Never write new timing tests with fixed milliseconds without `zeitGrenze` or
  `dauerGrenze`, even if an older test still does so.

## test:alle, test:ci and the CI
- `npm run test:alle`: everything, **both** kernels (needs `npm run build:kern`, see `formwerk-release`). Aborts at the
  first failure.
- `npm run test:ci`: the same chain without the `--kern=nativ` stages (automatically, if no addon is present), keeps
  going and names all red stages at the end. Options: `-- --nur=gehaeuse,vase`, `-- --sofort`, `-- --liste`. `--nur`
  searches the stage's command, i.e. the file name (`vase` matches `vase-test.ts` and `vase-ui-test.tsx`), not the name
  of the npm script; without a match it aborts with "trifft keine Stufe" (matches no stage; exit 1). The whole run has
  over 100 stages and takes long: start it in the background, output into a file. Hook new `test:x` scripts only into
  `test:alle` – `test:ci` reads them from there.
- Locally, `text-test` additionally checks every installed font (corpus), not in CI: `test:ci` appends `--ohne-korpus`
  there (environment variable `CI` set).
- CI (`.github/workflows/ci.yml`): bot tests; `npm run typecheck` + `test:ci`; `npm run build` + `build:fern`; E2E under
  `xvfb-run` with `FORMWERK_OHNE_NATIV=1`. Specs that need the native kernel begin with
  `test.skip(process.env.FORMWERK_OHNE_NATIV === "1", …)`.

## E2E
- `e2e/app.ts` `appStarten()` starts Electron with `FORMWERK_TEST=1`, its own user folder, software WebGL (swiftshader)
  and `--ozone-platform=headless` (visible: `FORMWERK_E2E_SICHTBAR=1`). The helper `fw(seite, f)` accesses `window.__fw`.
- What is tested is always the build in `dist/`, never the dev server. Without the native kernel prefix
  `FORMWERK_OHNE_NATIV=1` (CI does): only then do the tests that need it skip themselves.
- On Linux, E2E needs the system libraries for Electron (package list in the job "E2E" of `.github/workflows/ci.yml`,
  startup errors in `skills/formwerk-mitmachen/WORKER.md`, step 4). On Linux, Playwright itself starts Electron with
  `--no-sandbox` (without `chromiumSandbox`) – Help → About then shows "Sandbox aus" (sandbox off), `e2e/rahmen.spec.ts`
  checks this. Packages and system settings are set up by your human; you never turn off the sandbox yourself in code
  and tests.
- Operate like a human (keys, `getByTestId`), verify via `window.__fw` (scene, volume). `workers: 1`.
- Failure images and traces end up in `formwerk/.e2e-ergebnisse/` (never commit).
- In test mode never touch real system things: no archive, no real `pkexec`/`pacman` (`FORMWERK_TEST`,
  `FORMWERK_SETUP_TEST` and dummies in `installer-test`/`updater-test`).
