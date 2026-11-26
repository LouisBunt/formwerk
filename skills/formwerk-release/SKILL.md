---
name: formwerk-release
description: Eine Formwerk-Version bauen und ausliefern – Versionsnummer, nativer Kern (fwkern, OCCT 7.9.3), vite-Build, Fern-CLI-Bündel, Lizenzsammlung, electron-builder (AppImage, pacman), Setup-.run, Archiv, Updater mit SHA256SUMS. Laden bei „Release“, „Version“, „Paket“, „Installer“, „Setup“, „AppImage“, „Updater“, „build:kern“.
---

# Release, Installer, Updater

Releases baut und veröffentlicht ein **Maintainer**; Beiträge ändern höchstens die Werkzeuge dafür. Änderungen an
Installer und Updater sind sicherheitsrelevant (Root-Rechte über `pkexec`) – klein halten, mit Test, und im PR
ausdrücklich sagen.

## Version
Nur `"version"` in `formwerk/package.json`. `src/version.ts` liest `__FORMWERK_VERSION__`, das `vite.config.ts`
einsetzt (in Node-Tests „dev“). Neuerungen in `formwerk/LIESMICH.md` („Neu in …“) beschreiben.

## Nativer Kern (fwkern, geschützter Bereich)
- `npm run build:kern` = `npm --prefix ../native run build` = `cmake-js compile && node occt-buendeln.mjs`.
- Braucht **OpenCascade 7.9.3 genau** aus dem System (Header unter `/usr/include/opencascade`), `nlohmann_json`,
  CMake ≥ 3.20, C++17-Compiler. OCCT ist nicht im Repo; `occt-buendeln.mjs` kopiert die `libTK*`-Bibliotheken nach
  `native/build/Release/occt` (LGPL: austauschbar beigelegt, Lizenz in `drittanbieter/opencascade/`).
- Danach `npm run test:alle` (beide Kerne). Einzelheiten: `native/README.md`.

## WASM-Teile
- OCCT als WASM kommt aus npm (`replicad-opencascadejs`), nichts zu bauen.
- Der Skizzen-Löser liegt gebaut in `formwerk/src/loeser/wasm/` (geschützt). Neu bauen nur nach Absprache:
  `npm run build:loeser` (Rust, `wasm32-unknown-unknown`, `wasm-bindgen`, Quelle `drittanbieter/skizzenloeser/`).

## Ablauf `npm run release -- --neu "…"` (`scripts/release.mjs`)
1. `build:kern` (übersprungen, wenn `../native/build` ein Symlink auf einen fertigen Bau ist), danach die
   Referenzteile-Prüfung (`scripts/oracle.ts`, beide Kerne): ein roter Fall bricht ab, Bericht in
   `release/oracle-bericht.md`.
2. `vite build` → `dist/`; 3. `build:fern` → `dist-fern/formwerk-cli.mjs`; 4. `lizenzen` →
   `dist-lizenzen/DRITTANBIETER.txt` (`scripts/lizenzen-sammeln.mjs`).
5. `electron-builder --linux AppImage pacman` → `release/` (legt fwkern, OCCT, CLI und Lizenzen als `extraResources` bei).
6. `scripts/setup-bauen.mjs` → `release/Formwerk-Setup-<v>.run` (Kopf `scripts/setup/formwerk-setup.sh` + tar-Nutzlast).
7. `scripts/archiv-paket.mjs` → Archivordner mit `.pacman`, `.AppImage`, `.run`, `installieren.sh`, `NEU.txt`,
   `SHA256SUMS` – nur mit `--archiv <ordner>` oder der Umgebungsvariable `FORMWERK_ARCHIV` (keine Vorgabe; ohne beides
   wird nicht archiviert, die Pakete bleiben in `release/`). Diesen Ordner liest der Updater (`electron/updater.cjs`),
   wenn er in der App als Update-Ordner gewählt ist: er prüft **immer** gegen `SHA256SUMS` und installiert per
   `pkexec pacman -U` (System) oder ersetzt das AppImage („Für mich“).
Schalter: `--ersetzt`, `--archiv`, `--ordner`, `--ueberschreiben`, `--ohne-bau`, `--ohne-archiv`, `--ohne-oracle`.
Veröffentlichen auf GitHub (Releases mit `.run`, `.AppImage`, `SHA256SUMS`) macht der Maintainer von Hand.

## Regeln
- Im pacman-Paket **kein** `depends: opencascade` (OCCT liegt bei).
- Testläufe fassen nie das echte Archiv oder echtes `pkexec`/`pacman` an: `FORMWERK_TEST=1`, `FORMWERK_SETUP_TEST=1`
  und Testhaken nur in Test-Builds; das Release-Setup enthält keine Testhaken (`installer-test` prüft das).
- Tests: `npm run test:installer`, `test:updater`, `test:startdatei`, `test:hauptprozess`; vor dem Release
  `npm run test:alle` und `npm run e2e` mit nativem Kern.
