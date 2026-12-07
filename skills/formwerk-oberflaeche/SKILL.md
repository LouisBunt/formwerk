---
name: formwerk-oberflaeche
description: Work on the Formwerk UI – Preact components, panels and layouts, color schemes, style tokens instead of fixed colors and pixels, contrast, product text without printer names. Load for "UI", "panel", "bar" (Leiste), "color" (Farbe), "CSS", "design", "tooltip", "text in the app" (Text in der App).
---

# UI, panels, style

## Structure
- Preact + `@preact/signals`, components in `formwerk/src/app/ui/` (`App2.tsx`, `Band.tsx`, `ReglerPanel.tsx`,
  `Panels.tsx`, `Startfenster.tsx` …), state in `src/app/zustand.ts` and `src/zustand/`.
- Dockable panels and the four **layouts** (`werkstatt`, `klassisch`, `gefuehrt`, `werkbank`): `src/app/ui/panels.ts`
  (`PANELS`); the saved layout carries `LAYOUT_VERSION` from `src/app/ui/leisten.ts` – raise it on changes and keep
  reading the old layout (`panels-test`).
- Bars are generated from the command registry (`src/app/ui/leisten.ts`), not from lists of their own.
- 3D view (three.js) in `src/app/ansicht/`; its colors come from `--ansicht-*` tokens (`farben.ts`).

## Style rules
- **Tokens instead of values.** Foundation `src/stil/tokens.css` (design system "Midnight", change values only with
  good reason). Color schemes (lavendel = default, midnight, hell, …) in `src/stil/farbwelten.ts`.
  Spacing `--space-1…10`, radii `--r-N`/`--r-full`, type `--text-*`; colors only `var(--…)`, never `#hex`/`rgba(`.
- In `app2.css`, `anordnungen.css`, `live.css`, `update.css`, `farbwelten-test` checks (0 convertible px values,
  visible focus). `node scripts/stil-tokens.ts --pruefen` shows leftovers; **without** `--pruefen` it rewrites the files.
- Contrast at least **4.5 : 1** (WCAG AA) for labels, button text and chips in every color scheme, including your own.
- New color scheme: assign all tokens from `WELT_VARIABLEN`, 3D tokens included (`farbwelten-test`).

## Text
- German, short, informal "du" form; numbers with a decimal comma; technical terms as in the rest of the app
  (Hochziehen, Rundung, Fase, Schale).
- **Bilingual (1.3):** write every visible text in German inside `tr("…")` or `` tr`… ${x} …` ``
  (`src/sprache/sprache.ts`) and add the translation to `src/sprache/en.json` (key = German text, placeholders `{0}`,
  `{1}` …). Whole sentences as one template, no sentence fragments around a value. Ids, key names of the bindings,
  snap types and file-format lines stay German (line marked `// sprache: fest`); they are displayed through
  `tasteText()` or `fangName()`. Numbers through `gebiet()`/`komma()` instead of `"de-DE"`/`.replace(".", ",")`. Main
  process: `electron/sprache.cjs` + `electron/sprache-en.json`; texts of the bundled plugins:
  `src/sprache/plugins-en.json`. `npm run test:sprache` reports missing entries and texts without `tr`; E2E stays German
  (`e2e/sprache.spec.ts` checks English).
- **Printer-free:** no printer, slicer-profile or calibration vocabulary in the product (Formwerk knows no printer).
  `npm run test:druckerfrei` searches `src/`, `electron/`, `formwerk/LIESMICH.md`, `formwerk/MANUAL.md` and the README
  in the repo root; exceptions only in the `ERLAUBT` list in the test – do not simply extend it, change the word instead.
- Every tool in a bar needs a name and a short description (tooltip, `test:hilfe`).
- The unit (mm/inch) is display only: lengths in texts go through `massText()` from `src/zustand/einstellungen.ts`;
  computation is always in mm.

## Verifying
- `npm run test:oberflaeche2` (SSR: all layouts and states, locked controls under remote control, CSS blocks only with
  tokens), `npm run test:panels`, `npm run test:farbwelten`, `npm run test:hilfe`.
- Menu bar, start window, settings window: `npm run test:rahmen-ui` (`scripts/rahmen-ui-test.tsx`, SSR) and
  `e2e/rahmen.spec.ts` (which also covers the unit in the status bar). Do not confuse with `scripts/rahmen-test.ts` –
  that is the command frame. Test file not found? `grep -rl "<component or data-testid>" scripts e2e`.
- Check visible changes with the affected spec (`npm run e2e -- e2e/<x>.spec.ts`; the whole suite runs in CI) and put
  **real screenshots** in the PR. As an agent you take them in the spec with Playwright (worker instructions
  `skills/formwerk-mitmachen/WORKER.md`, step 5); `npm run dev` opens a window and keeps running – that is the way for
  humans.
- New `data-testid` for everything E2E is meant to touch.
