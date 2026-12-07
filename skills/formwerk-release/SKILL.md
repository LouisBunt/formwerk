---
name: formwerk-release
description: Build and ship a Formwerk version – version number, native kernel (fwkern, OCCT 7.9.3), vite build, remote CLI bundle, license collection, electron-builder (AppImage, pacman), setup .run, archive, updater with SHA256SUMS. Load for "release", "version", "package" (Paket), "installer", "setup", "AppImage", "updater", "build:kern".
---

# Release, installer, updater

A **maintainer** builds and publishes releases; contributions at most change the tooling for it. Changes to the
installer and updater are security-relevant (root rights via `pkexec`) – keep them small, with a test, and say so
explicitly in the PR.

## Version
Only `"version"` in `formwerk/package.json`. `src/version.ts` reads `__FORMWERK_VERSION__`, which `vite.config.ts`
substitutes ("dev" in Node tests). Describe new features in `formwerk/MANUAL.md` ("Neu in …", i.e. "New in …").

## Native kernel (fwkern, protected area)
- `npm run build:kern` = `npm --prefix ../native run build` = `cmake-js compile && node occt-buendeln.mjs`.
- Needs **OpenCascade 7.9.3 exactly** from the system (headers under `/usr/include/opencascade`), `nlohmann_json`,
  CMake ≥ 3.20, a C++17 compiler. OCCT is not in the repo; `occt-buendeln.mjs` copies the `libTK*` libraries to
  `native/build/Release/occt` (LGPL: included so it can be replaced, license in `drittanbieter/opencascade/`).
- Then `npm run test:alle` (both kernels). Details: `native/README.md`.

## WASM parts
- OCCT as WASM comes from npm (`replicad-opencascadejs`), nothing to build.
- The sketch solver is in `formwerk/src/loeser/wasm/` as a build (protected). Rebuild only after agreement:
  `npm run build:loeser` (Rust, `wasm32-unknown-unknown`, `wasm-bindgen`, source `drittanbieter/skizzenloeser/`).

## Procedure `npm run release -- --neu "…"` (`scripts/release.mjs`)
1. `build:kern` (skipped if `../native/build` is a symlink to a finished build), then the reference-part check
   (`scripts/oracle.ts`, both kernels): one red case aborts, report in `release/oracle-bericht.md`.
2. `vite build` → `dist/`; 3. `build:fern` → `dist-fern/formwerk-cli.mjs`; 4. `lizenzen` →
   `dist-lizenzen/DRITTANBIETER.txt` (`scripts/lizenzen-sammeln.mjs`).
5. `electron-builder --linux AppImage pacman` → `release/` (adds fwkern, OCCT, CLI and licenses as `extraResources`).
6. `scripts/setup-bauen.mjs` → `release/Formwerk-Setup-<v>.run` (header `scripts/setup/formwerk-setup.sh` + tar payload).
7. `scripts/archiv-paket.mjs` → archive folder with `.pacman`, `.AppImage`, `.run`, `installieren.sh`, `NEU.txt`,
   `SHA256SUMS` – only with `--archiv <folder>` or the environment variable `FORMWERK_ARCHIV` (no default; with neither,
   nothing is archived and the packages stay in `release/`). The updater (`electron/updater.cjs`) reads this folder when
   it is chosen as the update folder in the app: it **always** checks against `SHA256SUMS` and installs via
   `pkexec pacman -U` (system) or replaces the AppImage ("Für mich", i.e. "For me").
Switches: `--ersetzt`, `--archiv`, `--ordner`, `--ueberschreiben`, `--ohne-bau`, `--ohne-archiv`, `--ohne-oracle`.
Publishing on GitHub (releases with `.run`, `.AppImage`, `SHA256SUMS`) is done by the maintainer by hand.

## Rules
- **No** `depends: opencascade` in the pacman package (OCCT is bundled).
- Test runs never touch the real archive or real `pkexec`/`pacman`: `FORMWERK_TEST=1`, `FORMWERK_SETUP_TEST=1` and test
  hooks only in test builds; the release setup contains no test hooks (`installer-test` checks this).
- Tests: `npm run test:installer`, `test:updater`, `test:startdatei`, `test:hauptprozess`; before the release
  `npm run test:alle` and `npm run e2e` with the native kernel.
