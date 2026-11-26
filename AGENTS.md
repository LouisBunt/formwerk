# Formwerk: Anleitung für Agenten

Formwerk ist ein CAD für den 3D-Druck (Electron 44, Preact/Signals, three.js, TypeScript ohne Übersetzen; Rechenkern
OpenCascade als WASM aus npm, optional nativ als fwkern in `native/`; Fernsteuerung über Unix-Socket und MCP). Diese
Datei ist ein Wegweiser: erst die harten Regeln, dann die Anleitung je Arbeitsart. Menschen: [CONTRIBUTING.md](CONTRIBUTING.md).
_English: the rules below are binding; skills are in German, identifiers stay German._

## Einstieg
App in `formwerk/` (Bedienung `formwerk/LIESMICH.md`), Handbücher in `docs/` (`plugins.md`, `fernsteuerung.md`).
Pfade ohne `formwerk/` davor (`src/…`, `electron/…`, `e2e/…`, `scripts/…-test.ts`) gelten ab `formwerk/`; unter
`scripts/` in der Repo-Wurzel liegen die Bots, keine Tests der App. Arbeit: Issues mit `good first issue` oder
`help wanted`, dazu Fehler (`fehler`) mit Schritten zum Nachstellen. Erst `/claim` oder Entwurfs-PR.
**Auftrag „Arbeite Issue #N ab“ oder „Rundgang“?** Dann lies nach dieser Datei `skills/formwerk-mitmachen/WORKER.md`
ganz: der Ablauf Schritt für Schritt mit Befehlen, Stopp-Regeln und Checkliste vor dem PR.

## Harte Regeln (und was sie prüft)
- **Geschützte Bereiche** nur nach Absprache mit einem Maintainer: `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`,
  `native/`, `formwerk/src/kern2/protokoll.ts` (Kern-Protokoll v2 ist eingefroren, wächst nur additiv): Bot `geschuetzt`.
- Beide Kerne rechnen gleich; neue Kern-Operationen brauchen WASM **und** nativ: `vertrag-test` (`--kern=nativ` lokal).
- **Deutsche Bezeichner, Texte, Kommentare und Commits**; Englisch nur in `suchbegriffe` und in Zitaten.
- TypeScript ist *strip-only*: Importe mit `.ts`, keine `enum`, keine Parameter-Properties, keine `namespace`: `npm run typecheck`.
- **Kein Druckername im Produkttext** (Formwerk ist druckerfrei): `npm run test:druckerfrei`, `oberflaeche2-test`.
- Farben, Abstände, Radien, Schriftgrößen nur über **Stil-Tokens** (`src/stil/tokens.css`, `farbwelten.ts`); Kontrast ≥ 4,5:1:
  `test:farbwelten`, `test:oberflaeche2`. `node scripts/stil-tokens.ts` ohne `--pruefen` **schreibt** CSS-Dateien um.
- Jeder Befehl steht im Register, hat Skript-Hilfe mit geprüften Beispielen und ist genau **ein** Rückgängig-Schritt:
  `test:befehle`, `test:fern-befehle`.
- Fern-Protokoll (Version 3) nur additiv: nie umbenennen, umnummerieren oder Pflichtfelder dazu; `FAEHIGKEITEN` in
  `src/fern/protokoll.ts` und `electron/fern/methoden.cjs` gleich: `test:fern-protokoll`, `test:fern-server`.
- Sollwerte in Tests analytisch, nie aus dem Ergebnis abgeschrieben; Regressionstest in die vorhandene Testdatei des Bereichs.
- Kein Code aus GPL/LGPL/AGPL-Quellen kopieren; Fremdes nur mit Eintrag in `formwerk/NOTICE`.
- Ein Thema je PR, Titel und erster Satz verständlich ohne Vorwissen; sichtbare Änderungen mit echtem Screenshot.
- Vor jedem Commit: `npm run typecheck` und die Tests des Bereichs (ohne nativen Kern mit
  `npm run test:ci -- --nur=<wort>`, Wort aus dem Dateinamen des Tests); vor dem PR einmal ganz `npm run test:ci`.
  Grün sein muss alles außer Stufen, die schon ohne die Änderung rot sind – nachgewiesen und im PR getrennt genannt
  (`WORKER.md`, Schritt 4). Nie committen: Build-Ausgaben (`dist*/`, `release/`, `.ui-test/`, `.e2e-ergebnisse/`),
  private Dateien, Zugangsdaten.

## Arbeit an X: erst die Anleitung lesen
| Arbeit an | Lesen |
|---|---|
| Ein Issue abarbeiten oder Rundgang (Worker): Ablauf, Stopp-Regeln, Checkliste | `skills/formwerk-mitmachen/WORKER.md` |
| PR, Claim, Review, CI, Labels | `skills/formwerk-mitmachen/SKILL.md` |
| Neuer Befehl, Taste, Kontextleiste, Skript-Hilfe | `skills/formwerk-befehle/SKILL.md` |
| Neue Vorlage (Zell-Plugin) oder Änderung an Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand, Deko (`formwerk/plugins/`) | `skills/formwerk-plugins/SKILL.md` |
| Eingebauter Erzeuger (Gehäuse, Scharnier, Bajonett, Magnet, Inlay, Text, Stempel, Eurorack) oder Erzeuger-Rahmen | `skills/formwerk-erzeuger/SKILL.md` |
| Oberfläche, Panels, Farben, Stil-Tokens, Texte | `skills/formwerk-oberflaeche/SKILL.md` |
| Tests schreiben oder laufen lassen (Unit, SSR-UI, E2E) | `skills/formwerk-tests/SKILL.md` |
| Fernsteuerung, CLI, MCP-Werkzeuge, Hilfe-Themen | `skills/formwerk-fern/SKILL.md` |
| Release, Installer, Updater, nativer Kern bauen | `skills/formwerk-release/SKILL.md` |
