---
name: formwerk-oberflaeche
description: An der Formwerk-Oberfläche arbeiten – Preact-Komponenten, Panels und Anordnungen, Farbwelten, Stil-Tokens statt fester Farben und Pixel, Kontrast, Produkttext ohne Druckernamen. Laden bei „UI“, „Panel“, „Leiste“, „Farbe“, „CSS“, „Design“, „Tooltip“, „Text in der App“.
---

# Oberfläche, Panels, Stil

## Aufbau
- Preact + `@preact/signals`, Komponenten in `formwerk/src/app/ui/` (`App2.tsx`, `Band.tsx`, `ReglerPanel.tsx`,
  `Panels.tsx`, `Startfenster.tsx` …), Zustand in `src/app/zustand.ts` und `src/zustand/`.
- Andockbare Panels und die vier **Anordnungen** (werkstatt, klassisch, gefuehrt, werkbank): `src/app/ui/panels.ts`
  (`PANELS`); das gespeicherte Layout trägt `LAYOUT_VERSION` aus `src/app/ui/leisten.ts` – bei Änderungen erhöhen und
  das alte Layout weiter lesen (`panels-test`).
- Leisten entstehen aus dem Befehlsregister (`src/app/ui/leisten.ts`), nicht aus eigenen Listen.
- 3D-Ansicht (three.js) in `src/app/ansicht/`; ihre Farben kommen aus `--ansicht-*`-Tokens (`farben.ts`).

## Stil-Regeln
- **Tokens statt Werte.** Grundlage `src/stil/tokens.css` (Design-System „Midnight“, Werte
  nur mit gutem Grund ändern). Farbwelten (lavendel = Standard, midnight, hell, …) in `src/stil/farbwelten.ts`.
  Abstände `--space-1…10`, Radien `--r-N`/`--r-full`, Schrift `--text-*`; Farben nur `var(--…)`, nie `#hex`/`rgba(`.
- In `app2.css`, `anordnungen.css`, `live.css`, `update.css` prüft das `farbwelten-test` (0 umwandelbare px-Werte,
  sichtbarer Fokus). `node scripts/stil-tokens.ts --pruefen` zeigt Reste; **ohne** `--pruefen` schreibt es die Dateien um.
- Kontrast mindestens **4,5 : 1** (WCAG AA) für Beschriftungen, Knopftext und Chips in jeder Farbwelt, auch eigenen.
- Neue Farbwelt: alle Tokens aus `WELT_VARIABLEN` belegen, 3D-Tokens eingeschlossen (`farbwelten-test`).

## Text
- Deutsch, kurz, du-Form; Zahlen mit Dezimalkomma; Fachwörter wie im Rest der App (Hochziehen, Rundung, Fase, Schale).
- **Druckerfrei:** kein Drucker-, Slicer-Profil- oder Kalibrier-Vokabular im Produkt (Formwerk kennt keinen Drucker).
  `npm run test:druckerfrei` durchsucht `src/`, `electron/`, `formwerk/LIESMICH.md` und die README der Repo-Wurzel;
  Ausnahmen nur in der Liste `ERLAUBT` im Test – nicht einfach erweitern, sondern Wort ändern.
- Jedes Werkzeug in einer Leiste braucht Name und Kurzbeschreibung (Tooltip, `test:hilfe`).
- Die Einheit (mm/Zoll) ist nur Anzeige: Längen in Texten über `massText()` aus `src/zustand/einstellungen.ts`;
  gerechnet wird immer in mm.

## Prüfen
- `npm run test:oberflaeche2` (SSR: alle Anordnungen und Zustände, gesperrte Bedienelemente bei Fernsteuerung,
  CSS-Blöcke nur mit Tokens), `npm run test:panels`, `npm run test:farbwelten`, `npm run test:hilfe`.
- Menüleiste, Startfenster, Einstellungsfenster: `npm run test:rahmen-ui` (`scripts/rahmen-ui-test.tsx`, SSR) und
  `e2e/rahmen.spec.ts` (dort auch die Einheit in der Statusleiste). Nicht verwechseln mit `scripts/rahmen-test.ts` –
  das ist der Befehlsrahmen. Testdatei nicht gefunden? `grep -rl "<Komponente oder data-testid>" scripts e2e`.
- Sichtbares mit der betroffenen Spec prüfen (`npm run e2e -- e2e/<x>.spec.ts`; die ganze Reihe läuft in der CI) und
  **echte Screenshots** in den PR legen. Als Agent nimmst du sie in der Spec mit Playwright auf (Worker-Anweisung
  `skills/formwerk-mitmachen/WORKER.md`, Schritt 5); `npm run dev` öffnet ein Fenster und läuft weiter – das ist der
  Weg für Menschen.
- Neue `data-testid` für alles, was E2E anfassen soll.
