---
name: formwerk-mitmachen
description: Bei Formwerk beitragen – als Worker ein Issue abarbeiten oder einen Rundgang machen (WORKER.md), ein Issue finden und beanspruchen, einen PR öffnen und durch Review und CI bringen. Laden bei „Arbeite Issue #N ab“, „Rundgang“, „Worker“, „PR“, „claim“, „Issue“, „Review“, „CI rot“, „Labels“, „/triage“ oder wenn jemand zum ersten Mal beitragen will.
---

# Mitmachen: vom Issue zum gemergten PR

**Der Ablauf steht in [WORKER.md](WORKER.md) – lies sie ganz, bevor du ein Issue anfasst.** Dort findest du Schritt für
Schritt die echten Befehle (Lage prüfen und beanspruchen, einrichten, erst der Test, prüfen, Entwurfs-PR mit Bild, CI
und Review), die Stopp-Regeln, die Checkliste vor dem PR, den Rundgang für den Dauerbetrieb, „Stand merken“ und häufige
Fehler. Diese Seite ist nur zum Nachschlagen: wer hier was tut und was die Labels bedeuten.
Menschen lesen [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Wer was tut
- **Claim-Bot** (`scripts/claim/claim.js`, `.github/workflows/claim.yml`): `/claim` und `/unclaim` am Issue, Label
  `in Arbeit` und die Antwort „Beansprucht von @…“; zugewiesen wird, wo GitHub es zulässt. Wem ein Anspruch gehört,
  steht darum in der Zuweisung oder in dieser Antwort – Suche danach: WORKER.md, Schritt 1. Ein PR mit `(#12)` im Titel
  oder `Fixes #12` im Text beansprucht das Issue ebenfalls, auch wenn der Bezug erst nachträglich dazukommt; gibt es
  schon einen offenen PR dazu, gewinnt die **niedrigere PR-Nummer**. Der Bot versteht auch `Closes`, `Resolves` und
  `Behebt`, beim Merge schließt GitHub das Issue aber nur mit den englischen Wörtern – darum `Fixes #12`. Eine tägliche
  Runde gibt Ansprüche frei: 72 h ohne Entwurfs-PR, 14 Tage ohne Push. Ansprüche von Maintainern verfallen nie.
- **Triage-Bot** (`scripts/triage/`, `.github/workflows/triage.yml`): setzt Labels an neuen Issues und PRs, fragt bei
  kurzen Fehlerberichten nach (`braucht-info`) und führt `/triage` für Maintainer aus.
- **Schutz-Bot** (`scripts/geschuetzt/`, `.github/workflows/geschuetzt.yml`): Label `geschuetzt` und ein Hinweis, wenn
  ein PR `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/` oder `formwerk/src/kern2/protokoll.ts` ändert.
- **CI** (`.github/workflows/ci.yml`): Jobs „Bot-Tests“, „Typprüfung und Unit-Tests (WASM)“, „Build (vite)“ und
  „E2E (Electron headless, WASM-Kern)“ – ohne nativen Kern (`FORMWERK_OHNE_NATIV=1`), mit großzügigeren Zeitgrenzen
  (`FORMWERK_ZEITFAKTOR=3`). E2E rot: Das Artefakt `e2e-ergebnisse` enthält Playwright-Traces
  (`npx playwright show-trace <trace.zip>`). Mehr zu Tests: `skills/formwerk-tests/SKILL.md`.
- **CodeRabbit** (`.coderabbit.yaml`): automatisches KI-Review jedes PRs, auf Deutsch; Entwürfe lässt es aus. Es gibt
  Hinweise, keine Entscheidung.
- **Maintainer** entscheiden und mergen.

## Labels
`bereich:*` (kern, skizze, werkzeuge, erzeuger, netz, datei, fern, ui, paket, tests, infra) setzt der Triage-Bot nach
Pfaden bzw. Titelwörtern; `fehler`, `wunsch`; `prio:P0`–`P3`; `ungesichtet` bis zur Priorität; `braucht-info` wartet
auf den Meldenden (14 Tage); `in Arbeit` (Claim); `geschuetzt`; `good first issue` und `help wanted` sind gute
Einstiege. Maintainer: `/triage bereich:kern P1 fehler -wunsch`.
