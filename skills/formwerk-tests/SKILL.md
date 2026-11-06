---
name: formwerk-tests
description: Tests für Formwerk schreiben und laufen lassen – Unit-Tests in scripts/*-test.ts gegen WASM und nativen Kern, SSR-UI-Tests, Playwright-E2E gegen die echte Electron-App, Zeitbudgets und Wackler, test:ci und CI. Laden bei „Test“, „test:alle“, „test:ci“, „E2E“, „Playwright“, „CI rot“, „flaky“, „--kern=nativ“.
---

# Tests

## Arten
| Art | Wo | Aufruf |
|---|---|---|
| Unit (Node, TypeScript direkt) | `formwerk/scripts/<bereich>-test.ts` | `node scripts/x-test.ts` bzw. `npm run test:x` |
| SSR-UI (Preact → HTML) | `scripts/x-ui-test.tsx` | `vite build --ssr … && node .ui-test/x/…` (Skript `test:x-ui`) |
| E2E (Playwright + Electron) | `formwerk/e2e/*.spec.ts` | `npm run e2e` (baut vorher), einzeln `npx playwright test -c e2e/playwright.config.ts e2e/x.spec.ts` |
| Bots | `scripts/{claim,triage,geschuetzt}/*.test.js` (Repo-Wurzel) | `node --test scripts/claim/*.test.js …` |

## Unit-Tests
- Kein Framework: jede Datei hat ihr eigenes `test(name, fn)` (oft `await test(…)`), `node:assert/strict`, am Ende eine
  Zählung. Neue Fälle in die **vorhandene** Datei des Bereichs, keine Datei pro Fehler.
- **Sollwerte analytisch** (Formel im Test), nie aus dem Ergebnis abgeschrieben. Geometrie: gültig, Körperzahl, Volumen,
  Hülle (`min`/`max`) mit Toleranz.
- Kern wählen: ohne Argument WASM (`replicad` + `replicad-opencascadejs`), `--kern=nativ` lädt `native/kern2/index.mjs`
  (Addon `native/build/Release/formwerk_native.node` oder `FW_ADDON_PATH`). Muster in `package.json`:
  `node scripts/x-test.ts && node scripts/x-test.ts --kern=nativ`. Manche Tests starten ihren nativen Lauf selbst und
  überspringen ihn ohne Addon oder bei `FORMWERK_OHNE_NATIV=1`.
- TypeScript: Importe mit `.ts`, keine Syntax, die Node nicht wegstreichen kann (`enum`, Parameter-Properties).
  `npm run typecheck` prüft `src`, `scripts` und `e2e`.

## Zeit und Wackler
- Leistungsziele über `scripts/zeitbudget.ts`: `zeitBudget(name, ms, f)` misst p95 nach Aufwärmen, wiederholt bei
  Last, überspringt bei Load > 15. Feste Grenzen in Tests mit `zeitGrenze(ms)` schreiben.
- `FORMWERK_ZEITFAKTOR=3` (CI) vervielfacht alle Budgets. Bekannte Wackler auf geteilten Runnern: gehaeuse „F5 Test 20“,
  drehknopf „T4“, greifen „Gr4“ (Warte-Fristen), dazu skizze/loeser-Budgets – `test:ci` gibt ihnen einen zweiten
  Versuch, Playwright in der CI `retries: 1`. Neue Zeittests nie mit festen Millisekunden ohne `zeitGrenze`.

## test:alle, test:ci und die CI
- `npm run test:alle`: alles, **beide** Kerne (braucht `npm run build:kern`, siehe `formwerk-release`). Bricht beim
  ersten Fehler ab.
- `npm run test:ci`: dieselbe Kette ohne `--kern=nativ`-Stufen (automatisch, wenn kein Addon da ist), läuft weiter
  und nennt am Ende alle roten Stufen. Optionen: `-- --nur=gehaeuse,vase`, `-- --sofort`, `-- --liste`. Neue
  `test:x`-Skripte nur in `test:alle` einhängen – `test:ci` liest sie von dort.
- CI (`.github/workflows/ci.yml`): Bot-Tests; `npm run typecheck` + `test:ci`; `npm run build` + `build:fern`; E2E unter
  `xvfb-run` mit `FORMWERK_OHNE_NATIV=1`. Specs, die den nativen Kern brauchen, beginnen mit
  `test.skip(process.env.FORMWERK_OHNE_NATIV === "1", …)`.

## E2E
- `e2e/app.ts` `appStarten()` startet Electron mit `FORMWERK_TEST=1`, eigenem Nutzerordner, Software-WebGL
  (swiftshader) und `--ozone-platform=headless` (sichtbar: `FORMWERK_E2E_SICHTBAR=1`). Helfer `fw(seite, f)` greift auf
  `window.__fw` zu.
- Bedienen wie ein Mensch (Tasten, `getByTestId`), prüfen über `window.__fw` (Szene, Volumen). `workers: 1`.
- Fehlerbilder und Traces landen in `formwerk/.e2e-ergebnisse/` (nie committen).
- Im Testmodus nie echte Systemdinge anfassen: kein Archiv, kein echtes `pkexec`/`pacman` (`FORMWERK_TEST`,
  `FORMWERK_SETUP_TEST` und Attrappen in `installer-test`/`updater-test`).
