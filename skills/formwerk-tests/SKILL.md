---
name: formwerk-tests
description: Tests für Formwerk schreiben und laufen lassen – Unit-Tests in scripts/*-test.ts gegen WASM und nativen Kern, SSR-UI-Tests, Playwright-E2E gegen die echte Electron-App, Zeitbudgets und Wackler, test:ci und CI. Laden bei „Test“, „test:alle“, „test:ci“, „E2E“, „Playwright“, „CI rot“, „flaky“, „--kern=nativ“.
---

# Tests

## Arten
| Art | Wo | Aufruf |
|---|---|---|
| Unit (Node, TypeScript direkt) | `formwerk/scripts/<bereich>-test.ts` | `node scripts/x-test.ts` bzw. `npm run test:x` |
| SSR-UI (Preact → HTML) | `scripts/x-ui-test.tsx`, dazu `hilfe-test.tsx` und `oberflaeche2-test.tsx` | `npm run test:x-ui` (`test:hilfe`, `test:oberflaeche2`) = `vite build --ssr … && node .ui-test/x/…`; nicht mit `node` direkt |
| E2E (Playwright + Electron) | `formwerk/e2e/*.spec.ts` | einzeln `npm run e2e -- e2e/x.spec.ts` (baut vorher); ohne Pfad alle Specs, sehr lang. `npx playwright test -c e2e/playwright.config.ts e2e/x.spec.ts` baut **nicht** und prüft das vorhandene `dist/` |
| Bots | `scripts/{claim,triage,geschuetzt}/*.test.js` (Repo-Wurzel) | `node --test scripts/claim/*.test.js …` |

Pfade ohne `formwerk/` davor gelten ab `formwerk/`; dort laufen auch alle `npm`- und `node`-Befehle.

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

## Referenzteile-Prüfung (Oracle)
- `formwerk/tests/oracle/<nn-name>/`: `rezept.json` (Schritte wie `formwerk_stapel`) und `erwartet.json` (Quelle
  „analytisch“, `methode`, Zahlen als Formeln über `werte`, optional `form` als CSG-Baum). `npm run test:oracle` spielt
  alle Fälle in beiden Kernen, prüft Maße (Standard ± 1e-6 bzw. ± 0,01 mm), die Kerne untereinander, Formabgleich,
  OpenSCAD (falls installiert) und den Export-Roundtrip. Eine eigene Toleranz nur mit Begründung in der Methode
  (Netzkörper mit Vieleck: aus der Sehne, Fälle 71, 72).
- Neuer Fall: Schritte erst per Stapel ausprobieren, Sollwerte aus der Geometrie herleiten, dann
  `node scripts/oracle.ts --scad-schreiben --nur=nn && node scripts/oracle.ts --nur=nn`. Format und Felder:
  `formwerk/tests/oracle/README.md`. Echter Fehler → nicht aufweichen, `bekannt` mit `befund` (Fehler und Weg zur
  Behebung) und `betrifft` eintragen – nur die Größen, die der Fehler verschiebt; alles andere und jeder Absturz
  bleibt rot.

## Zeit und Wackler
- Leistungsziele über `scripts/zeitbudget.ts`: `zeitBudget(name, ms, f)` misst p95 nach Aufwärmen, wiederholt bei
  Last, überspringt bei Load > 15. Feste Grenzen in Tests mit `zeitGrenze(ms)` schreiben.
- Feste Grenzen für einzelne Bauzeiten (etwa in `gehaeuse-test.ts` und `drehknopf-test.ts`) messen seit 1.1 die
  **wirksame Dauer** `min(Wand, Rechenzeit)` (`uhrStarten`, `wirksam`, `dauerGrenze`): Rechenzeit = CPU-Zeit aller
  Threads außer den V8-Helfern (Linux `/proc/self/task`), unter Last wächst sie kaum – darum ist ihr Lastfaktor bei
  ×1,5 gedeckelt (`RECHEN_LAST_MAX`; eine echte Verlangsamung fällt auch bei Load 20–30 auf). Warte-Fristen (etwa in
  `greifen-test.ts`) zählen mit `warteFrist` nur eigene Wartezeit. Beides prüft `npm run test:zeitbudget`.
- Hängt eine Wartezeit an der **Zahl der Kernanfragen** (Vorschau beim Ziehen: je Wert eine Rechnung und ein Netz), zählt
  der Test die Anfragen statt Millisekunden – das gilt bei jeder Last. Muster: `scripts/vorschau-budget-test.ts` (Kern mit
  Zähler, Befehle über den Rahmen, Bindung mit Ansicht-Attrappe); zum Nachmessen mit Zeiten auf dem Weg der App
  (PortKern, Kern-Host bzw. Worker): `node scripts/sonden/wartezeit.ts [--kern=nativ] [--ablauf=wandviel,boolean]
  [--laeufe=3]` – Abläufe stehen im Kopf der Datei; mit `--laeufe` kommen Median und Spanne je Schritt, beim Ziehen
  auch der Verzug vom neuen Wert bis zur gezeigten Vorschau. Zeiten nur vergleichen, wenn beide Stände direkt
  nacheinander gemessen sind.
- `FORMWERK_ZEITFAKTOR=3` (CI) vervielfacht alle Budgets und Grenzen aus `zeitbudget.ts` – feste Millisekunden in einem
  Test erreicht es nicht. `test:ci` gibt gehaeuse, drehknopf, greifen, skizze und loeser weiter einen zweiten Versuch,
  Playwright in der CI `retries: 1`. Neue Zeittests nie mit festen Millisekunden ohne `zeitGrenze` bzw. `dauerGrenze`,
  auch wenn ein älterer Test es noch so macht.

## test:alle, test:ci und die CI
- `npm run test:alle`: alles, **beide** Kerne (braucht `npm run build:kern`, siehe `formwerk-release`). Bricht beim
  ersten Fehler ab.
- `npm run test:ci`: dieselbe Kette ohne `--kern=nativ`-Stufen (automatisch, wenn kein Addon da ist), läuft weiter
  und nennt am Ende alle roten Stufen. Optionen: `-- --nur=gehaeuse,vase`, `-- --sofort`, `-- --liste`. `--nur` sucht
  im Befehl der Stufe, also im Dateinamen (`vase` trifft `vase-test.ts` und `vase-ui-test.tsx`), nicht im Namen des
  npm-Skripts; ohne Treffer bricht es mit „trifft keine Stufe“ ab (Exit 1). Der ganze Lauf hat über 100 Stufen und
  dauert lange: im Hintergrund starten, Ausgabe in eine Datei. Neue `test:x`-Skripte nur in `test:alle` einhängen –
  `test:ci` liest sie von dort.
- Lokal prüft `text-test` zusätzlich jede installierte Schrift (Korpus), in der CI nicht: `test:ci` hängt dort
  `--ohne-korpus` an (gesetzte Umgebungsvariable `CI`).
- CI (`.github/workflows/ci.yml`): Bot-Tests; `npm run typecheck` + `test:ci`; `npm run build` + `build:fern`; E2E unter
  `xvfb-run` mit `FORMWERK_OHNE_NATIV=1`. Specs, die den nativen Kern brauchen, beginnen mit
  `test.skip(process.env.FORMWERK_OHNE_NATIV === "1", …)`.

## E2E
- `e2e/app.ts` `appStarten()` startet Electron mit `FORMWERK_TEST=1`, eigenem Nutzerordner, Software-WebGL
  (swiftshader) und `--ozone-platform=headless` (sichtbar: `FORMWERK_E2E_SICHTBAR=1`). Helfer `fw(seite, f)` greift auf
  `window.__fw` zu.
- Geprüft wird immer der Bau in `dist/`, nie der Dev-Server. Ohne nativen Kern `FORMWERK_OHNE_NATIV=1` davorsetzen
  (die CI tut es): Nur dann überspringen sich die Tests, die ihn brauchen.
- Unter Linux braucht E2E die Systembibliotheken für Electron (Paketliste im Job „E2E“ von `.github/workflows/ci.yml`,
  Startfehler in `skills/formwerk-mitmachen/WORKER.md`, Schritt 4). Playwright startet Electron unter Linux selbst mit
  `--no-sandbox` (ohne `chromiumSandbox`) – Hilfe → Über zeigt dann „Sandbox aus“, `e2e/rahmen.spec.ts` prüft das.
  Pakete und Systemeinstellungen richtet dein Mensch ein; in Code und Tests schaltest du die Sandbox nie selbst ab.
- Bedienen wie ein Mensch (Tasten, `getByTestId`), prüfen über `window.__fw` (Szene, Volumen). `workers: 1`.
- Fehlerbilder und Traces landen in `formwerk/.e2e-ergebnisse/` (nie committen).
- Im Testmodus nie echte Systemdinge anfassen: kein Archiv, kein echtes `pkexec`/`pacman` (`FORMWERK_TEST`,
  `FORMWERK_SETUP_TEST` und Attrappen in `installer-test`/`updater-test`).
