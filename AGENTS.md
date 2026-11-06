# Formwerk: Anleitung für Agenten

Formwerk ist ein CAD für den 3D-Druck (Electron 44, Preact/Signals, three.js, TypeScript ohne Übersetzen; Rechenkern
OpenCascade als WASM aus npm, optional nativ als fwkern in `native/`; Fernsteuerung über Unix-Socket und MCP). Diese
Datei ist ein Wegweiser: erst die harten Regeln, dann die Anleitung je Arbeitsart. Menschen: [CONTRIBUTING.md](CONTRIBUTING.md).
_English: the rules below are binding; skills are in German, identifiers stay German._

## Einstieg
App in `formwerk/` (Bedienung `formwerk/LIESMICH.md`), Plan und Stand in `fahrplan.md`, Funktionsbeschreibungen in
`entwurf/funktionen/`. Arbeit: Issues mit `good first issue`, `help wanted`, `ungesichtet`. Erst `/claim` oder Entwurfs-PR.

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
- Fern-Protokoll v2 nur additiv: nie umbenennen, umnummerieren oder Pflichtfelder dazu; `FAEHIGKEITEN` in
  `src/fern/protokoll.ts` und `electron/fern/methoden.cjs` gleich: `test:fern-protokoll`, `test:fern-server`.
- Sollwerte in Tests analytisch, nie aus dem Ergebnis abgeschrieben; Regressionstest in die vorhandene Testdatei des Bereichs.
- Kein Code aus GPL/LGPL/AGPL-Quellen kopieren (`referenzen/` nur lesen); Fremdes nur mit Eintrag in `formwerk/NOTICE`.
- Ein Thema je PR, Titel und erster Satz verständlich ohne Vorwissen; sichtbare Änderungen mit echtem Screenshot.
- Vor jedem Commit: `npm run typecheck` und die Tests des Bereichs; vor dem PR `npm run test:ci`. Nie committen:
  Build-Ausgaben (`dist*/`, `release/`, `.ui-test/`, `.e2e-ergebnisse/`), private Dateien, Zugangsdaten.

## Arbeit an X: erst die Anleitung lesen
| Arbeit an | Lesen |
|---|---|
| PR, Claim, Review, CI, Labels | `skills/formwerk-mitmachen/SKILL.md` |
| Neuer Befehl, Taste, Kontextleiste, Skript-Hilfe | `skills/formwerk-befehle/SKILL.md` |
| Neuer Erzeuger (parametrische Vorlage) | `skills/formwerk-erzeuger/SKILL.md` |
| Oberfläche, Panels, Farben, Stil-Tokens, Texte | `skills/formwerk-oberflaeche/SKILL.md` |
| Tests schreiben oder laufen lassen (Unit, SSR-UI, E2E) | `skills/formwerk-tests/SKILL.md` |
| Fernsteuerung, CLI, MCP-Werkzeuge, Hilfe-Themen | `skills/formwerk-fern/SKILL.md` |
| Release, Installer, Updater, nativer Kern bauen | `skills/formwerk-release/SKILL.md` |
