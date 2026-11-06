# Bei Formwerk mitmachen

> ### In English
> Thanks for your interest! Formwerk is a German-language project: the app, the code identifiers, comments and
> commit messages are German. You may write issues, PRs and reviews in English – we answer in either language.
> The short version:
> 1. Pick an issue (`good first issue`, `help wanted`) and comment `/claim`, or open a **draft PR** that names it
>    (`… (#12)` in the title). The lowest-numbered open PR for an issue wins; claims lapse after 72 h without a draft
>    PR or 14 days without a push.
> 2. Set up: Node ≥ 23.6 (26 recommended), `cd formwerk && npm ci && npm run dev`. The OpenCascade WASM kernel comes
>    from npm; the native kernel in `native/` is optional.
> 3. Before you push: `npm run typecheck` and `npm run test:ci`. CI also builds and runs the Electron E2E tests.
> 4. **Protected areas** – `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`,
>    `formwerk/src/kern2/protokoll.ts` – only after a maintainer agreed in the issue or in the discussions.
> 5. One topic per PR, a title that makes sense without context, real screenshots for anything visible.
> 6. Coding agents: read [AGENTS.md](AGENTS.md) first; the how-to guides are in [skills/](skills/).
>
> Contributions are licensed under MIT OR Apache-2.0, like the project.

Schön, dass du dabei bist! Formwerk ist ein CAD für den 3D-Druck und soll mit Menschen **und** ihren KI-Agenten
wachsen. Diese Seite ist für Menschen; Agenten lesen zuerst [AGENTS.md](AGENTS.md) und die Anleitungen in
[skills/](skills/). Fragen und Austausch: GitHub Discussions <https://github.com/LouisBunt/formwerk/discussions>.

## Was gerade gebraucht wird
- Issues mit `good first issue` (klein, gut beschrieben) und `help wanted`.
- Fehlerberichte mit Schritten zum Nachstellen – auch ohne Code ein großer Beitrag.
- Tests, die einen Fehler festnageln, bevor er behoben wird.
- Was Formwerk vorhat, steht in den offenen Issues und in den Discussions.

## Einrichten
```bash
git clone https://github.com/<du>/formwerk.git
cd formwerk/formwerk
npm ci            # Node ≥ 23.6 (empfohlen 26); TypeScript läuft direkt, ohne Übersetzen
npm run dev       # die App mit Hot Reload
```
- Ohne Weiteres rechnet Formwerk mit **OpenCascade als WASM** (aus npm). Der Skizzen-Löser liegt gebaut im Repo.
- Optional der **native Kern** (schneller, wie im ausgelieferten Paket): OpenCascade 7.9.3 aus dem System, CMake ≥ 3.20,
  C++17, dann `npm run build:kern`. Einzelheiten: [native/README.md](native/README.md).
- Bedienung der App: [formwerk/LIESMICH.md](formwerk/LIESMICH.md).

## Tests
```bash
npm run typecheck     # Typprüfung (src, scripts, e2e)
npm run test:ci       # alle Unit- und SSR-UI-Tests ohne nativen Kern; nennt am Ende alle roten Stufen
npm run test:alle     # alles mit beiden Kernen (braucht npm run build:kern)
npm run e2e           # Playwright gegen die echte Electron-App (ohne sichtbares Fenster)
node scripts/vase-test.ts                 # ein einzelner Test, WASM
node scripts/vase-test.ts --kern=nativ    # derselbe mit nativem Kern
```
Neue Tests kommen in die vorhandene Testdatei des Bereichs (`formwerk/scripts/<bereich>-test.ts`). Sollwerte werden
ausgerechnet, nicht aus dem Ergebnis abgeschrieben. Mehr in [skills/formwerk-tests](skills/formwerk-tests/SKILL.md).

Die **CI** (GitHub Actions) prüft jeden PR: Bot-Tests, Typprüfung und `test:ci`, Build (`vite build`, Fern-CLI) und
E2E unter `xvfb-run`. Den nativen Kern baut die CI nicht (`FORMWERK_OHNE_NATIV=1`); ihn prüft ein Maintainer vor dem
Release. Zeitgrenzen sind in der CI großzügiger (`FORMWERK_ZEITFAKTOR=3`), bekannte Wackler bekommen einen zweiten Versuch.

## Claim: wer arbeitet woran
- Kommentar **`/claim`** am Issue beansprucht es (Label `in Arbeit`), **`/unclaim`** gibt es frei.
- Ein Entwurfs-PR, der das Issue nennt – `… (#12)` im Titel oder `Behebt #12`/`Fixes #12` im Text –, beansprucht es auch.
  Gibt es schon einen offenen PR für dasselbe Issue, gewinnt die **niedrigere PR-Nummer**.
- Ein Anspruch verfällt nach **72 h** ohne Entwurfs-PR oder nach **14 Tagen** ohne Push; eine tägliche Runde gibt ihn
  dann frei. Maintainer-Ansprüche verfallen nie.
- Bitte erst offene PRs ansehen, bevor du anfängst.

## Einen PR schicken
1. Branch je Thema, **ein Thema je PR**. Lieber zwei kleine als einen großen.
2. Deutsche Bezeichner, Texte, Kommentare und Commit-Nachrichten (Issues und PR-Texte dürfen englisch sein).
3. Bestehendes Verhalten – Standardwerte, Tasten, was ein Befehl normalerweise tut, was ein gespeichertes Projekt
   ergibt – nur ändern, wenn das Issue es will; sonst eine neue Option, deren Vorgabe das alte Verhalten behält.
4. Vorlage ausfüllen: worum es geht (verständlich ohne Vorwissen), wie geprüft (Soll/Ist bei Geometrie),
   **echte Screenshots** oder ein kurzes Video bei allem Sichtbaren.
5. CI grün, Hinweise von CodeRabbit (automatisches KI-Review, Deutsch) beantworten. Ein Maintainer entscheidet und merged.
6. Nach dem Review neue Commits statt Force-Push; Konflikte durch Hineinmergen von `main` lösen.

KI-Agenten sind ausdrücklich willkommen. Du bleibst verantwortlich für das, was dein Agent einreicht: Lies den Diff,
lass die Tests laufen, und schreibe im PR, was du selbst geprüft hast.

## Geschützte Bereiche
Diese Teile ändern wir nur nach Absprache mit einem Maintainer (im Issue oder in den Discussions), bevor Code entsteht:

| Pfad | Warum |
|---|---|
| `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/` | Skizzen-Löser (Rust → WASM, gebaut im Repo); Änderungen brauchen Rust-Build und viele Folgetests |
| `native/` | nativer Kern fwkern (C++/OpenCascade); muss genau wie der WASM-Kern rechnen, Builds prüft der Maintainer |
| `formwerk/src/kern2/protokoll.ts` | Kern-Protokoll v2, eingefroren; wächst nur additiv und nur mit beiden Kernen |

PRs, die dort etwas ändern, bekommen automatisch das Label `geschuetzt` und einen Hinweis.
Ebenfalls mit Vorsicht: das Fern-Protokoll (`formwerk/src/fern/protokoll.ts`, `formwerk/electron/fern/methoden.cjs` –
nur additiv) sowie Installer und Updater (laufen mit Root-Rechten).

## Feste Regeln
- **Druckerfrei:** Formwerk nennt im Produkt keine Drucker, Slicer-Profile oder Kalibrier-Begriffe
  (`npm run test:druckerfrei`).
- **Stil-Tokens** statt fester Farben und Pixel; Kontrast mindestens 4,5 : 1 (`test:farbwelten`, `test:oberflaeche2`).
- Jeder Befehl ist genau **ein** Rückgängig-Schritt und hat eine geprüfte Skript-Hilfe für Terminal und MCP.
- TypeScript *strip-only*: Importe mit `.ts`, kein `enum`, keine Parameter-Properties, kein `namespace`.
- Kein Code aus GPL/LGPL/AGPL-Projekten übernehmen. Übernommenes unter freien Lizenzen bekommt einen Eintrag in
  [formwerk/NOTICE](formwerk/NOTICE).

## Labels und Sichtung
Der Triage-Bot setzt Labels nach festen Regeln und nimmt nie eine Korrektur von Hand zurück:

| Label | Bedeutung |
|---|---|
| `bereich:kern`, `skizze`, `werkzeuge`, `erzeuger`, `netz`, `datei`, `fern`, `ui`, `paket`, `tests`, `infra` | betroffener Teil (PRs nach Pfaden, Issues nach Titelwörtern) |
| `fehler`, `wunsch` | Art (aus den Formularen) |
| `prio:P0` … `prio:P3` | Priorität; Abstürze bekommen `prio:P1` |
| `ungesichtet` | noch keine Priorität; verschwindet, sobald eine gesetzt ist |
| `braucht-info` | kurzer Fehlerbericht ohne Schritte; nach 14 Tagen ohne Antwort geschlossen (jederzeit wieder zu öffnen) |
| `in Arbeit` | beansprucht (`/claim`) |
| `geschuetzt` | PR ändert einen geschützten Bereich |
| `good first issue`, `help wanted` | gute Einstiege, Hilfe erwünscht |

Maintainer sortieren mit einem Kommentar wie `/triage bereich:kern P1 fehler -wunsch` (`P1` = `prio:P1`, `-` entfernt).

## Fehler melden
Das Formular „Fehler melden“ fragt nach Schritten, Version und Bildern. Am meisten hilft ein kleines Projekt (`.3mf`)
oder eine Befehlsfolge, die den Fehler zeigt. Sicherheitslücken bitte **nicht** öffentlich, sondern wie in
[SECURITY.md](SECURITY.md) beschrieben.

## Lizenz deiner Beiträge
Formwerk steht unter **MIT OR Apache-2.0**. Mit einem PR stimmst du zu, dass dein Beitrag unter denselben beiden
Lizenzen steht (wie Abschnitt 5 der Apache-Lizenz es vorsieht). Bitte nur einreichen, was du einreichen darfst.

Wir halten uns an den [Verhaltenskodex](CODE_OF_CONDUCT.md).
