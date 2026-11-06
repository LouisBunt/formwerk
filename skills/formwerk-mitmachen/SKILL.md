---
name: formwerk-mitmachen
description: Ein Issue für Formwerk finden und beanspruchen, einen Fork einrichten, einen PR öffnen und durch Review und CI bringen. Laden bei „PR“, „claim“, „Issue“, „Review“, „CI rot“, „Labels“, „/triage“ oder wenn jemand zum ersten Mal beitragen will.
---

# Mitmachen: vom Issue zum gemergten PR

## 1. Arbeit wählen und beanspruchen
- Erst offene PRs und Issues ansehen – niemand soll doppelt arbeiten. Gute Einstiege: `good first issue`, `help wanted`.
- Beanspruchen: Kommentar `/claim` am Issue (Bot `scripts/claim/claim.js`, Label `in Arbeit`). Freigeben: `/unclaim`.
- Ein **Entwurfs-PR**, der das Issue nennt (`… (#12)` im Titel oder `Behebt #12`/`Fixes #12` im Text), beansprucht es
  ebenfalls. Gibt es schon einen offenen PR dazu, gewinnt die **niedrigere PR-Nummer**.
- Ansprüche verfallen: 72 h ohne Entwurfs-PR, 14 Tage ohne Push. Ansprüche von Maintainern verfallen nie.
- Bereiche `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`, `formwerk/src/kern2/protokoll.ts` sind
  **geschützt**: vorher im Issue fragen. Der Bot `geschuetzt` markiert solche PRs.

## 2. Einrichten
```bash
git clone https://github.com/<du>/formwerk.git && cd formwerk/formwerk
npm ci                   # Node ≥ 23.6, empfohlen 26
npm run dev              # App mit Hot Reload; ohne native/ rechnet sie mit WASM
```
Branch je Thema (`git switch -c skizze-fase-bogen`). Nie auf `main` arbeiten.

## 3. Ändern
- Erst die passende Anleitung lesen (Tabelle in `AGENTS.md`).
- Ein Thema je PR. Unabhängiges parallel, Abhängiges nacheinander.
- Deutsche Bezeichner, Texte, Kommentare und Commit-Nachrichten. Commit-Titel: was sich für Nutzer ändert.
- Bestehendes Verhalten (Standardwerte, Tasten, wie ein Befehl normal läuft, was ein gespeichertes Projekt ergibt) nur
  ändern, wenn das Issue es verlangt – sonst neue Option mit dem alten Verhalten als Vorgabe.

## 4. Prüfen (vor jedem Commit bzw. PR)
```bash
npm run typecheck                    # immer
node scripts/<bereich>-test.ts       # die Tests deines Bereichs (siehe formwerk-tests)
npm run test:ci                      # vor dem PR: alles ohne nativen Kern, nennt am Ende alle roten Stufen
npm run e2e                          # wenn Oberfläche oder Abläufe sich ändern (braucht einen Build)
```
Hast du den nativen Kern gebaut (`npm run build:kern`), läuft `npm run test:alle` beide Kerne.

## 5. PR
- Vorlage `.github/pull_request_template.md` ausfüllen: was und für wen, wie geprüft (mit Soll- und Istwerten bei
  Geometrie), Screenshot oder kurzes Video bei allem Sichtbaren – selbst aufgenommen, im PR-Text, nicht als Datei im Diff.
- Titel und erster Satz müssen ohne Chat-Verlauf verständlich sein.
- CI muss grün sein: Jobs „Bot-Tests“, „Typprüfung und Unit-Tests (WASM)“, „Build (vite)“, „E2E“.
  Rot in E2E? Das Artefakt `e2e-ergebnisse` enthält Playwright-Traces (`npx playwright show-trace …`).
- CodeRabbit kommentiert jeden PR automatisch (Deutsch). Hinweise beantworten oder umsetzen; Maintainer entscheiden.
- Nach Review: neue Commits, kein Force-Push; bei Konflikten `main` hineinmergen.

## Labels
`bereich:*` (kern, skizze, werkzeuge, erzeuger, netz, datei, fern, ui, paket, tests, infra) setzt der Triage-Bot nach
Pfaden bzw. Titelwörtern; `fehler`, `wunsch`; `prio:P0`–`P3`; `ungesichtet` bis zur Priorität; `braucht-info` wartet
auf den Meldenden (14 Tage); `in Arbeit` (Claim); `geschuetzt`. Maintainer: `/triage bereich:kern P1 fehler -wunsch`.
