# Bei Formwerk mitmachen

> ### In English
> Thanks for your interest! Formwerk is a German-language project: the app, the code identifiers, comments and
> commit messages are German. You may write issues, PRs and reviews in English – we answer in either language.
> The short version:
> 1. Pick an issue (`good first issue`, `help wanted`) and comment `/claim`, or open a **draft PR** that names it
>    (`… (#12)` in the title, `Fixes #12` in the description). The lowest-numbered open PR for an issue wins; claims
>    lapse after 72 h without a draft PR or 14 days without a push. Discuss larger ideas (a new bundled plugin, a new
>    command) in the issue first.
> 2. Set up: Node ≥ 23.6 (26 recommended), `cd formwerk && npm ci && npm run dev`. The OpenCascade WASM kernel comes
>    from npm; the native kernel in `native/` is optional. Development and tests run on Linux.
> 3. Before the PR: `npm run typecheck` and one full `npm run test:ci`. A stage that is already red without your change
>    is listed separately in the PR, with the check on `main`. CI also builds and runs the Electron E2E tests.
> 4. **Protected areas** – `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`,
>    `formwerk/src/kern2/protokoll.ts` – only after a maintainer agreed in the issue.
> 5. One topic per PR, a title that makes sense without context, real screenshots for anything visible.
> 6. Coding agents: read [AGENTS.md](AGENTS.md) first; the how-to guides are in [skills/](skills/).
> 7. Contributing through your AI agent (“vibe coding”) is welcome: give it the prompt from the
>    [README](README.md#mit-deinem-ki-agenten-mitmachen); it follows the worker guide
>    [skills/formwerk-mitmachen/WORKER.md](skills/formwerk-mitmachen/WORKER.md). You stay responsible: read the diff
>    (the PR's “Files changed” tab on GitHub) before the PR leaves draft and say in the PR what you checked yourself.
>    At most one claimed issue without a PR and three open PRs per person – no mass PRs.
>
> Contributions are licensed under MIT OR Apache-2.0, like the project.

Schön, dass du dabei bist! Formwerk ist ein CAD für den 3D-Druck und soll mit Menschen **und** ihren KI-Agenten
wachsen. Diese Seite ist für Menschen; Agenten lesen zuerst [AGENTS.md](AGENTS.md) und die Anleitungen in
[skills/](skills/). Fragen stellst du im passenden Issue oder im PR.

## Was gerade gebraucht wird
- Issues mit `good first issue` (klein, gut beschrieben) und `help wanted`.
- Fehlerberichte mit Schritten zum Nachstellen – auch ohne Code ein großer Beitrag.
- Tests, die einen Fehler festnageln, bevor er behoben wird.
- Was Formwerk noch lernen soll, steht in den offenen Issues mit dem Label `wunsch`.

## Einrichten
```bash
git clone https://github.com/<du>/formwerk.git
cd formwerk/formwerk
npm ci            # Node ≥ 23.6 (empfohlen 26); TypeScript läuft direkt, ohne Übersetzen
npm run dev       # die App mit Hot Reload
```
- Entwickelt und geprüft wird unter **Linux** (CI: Ubuntu 24.04). Auf macOS und Windows sind die Tests nicht erprobt.
- Ohne Weiteres rechnet Formwerk mit **OpenCascade als WASM** (aus npm). Der Skizzen-Löser liegt gebaut im Repo.
- Optional der **native Kern** (schneller, wie im ausgelieferten Paket): OpenCascade 7.9.3 aus dem System, CMake ≥ 3.20,
  C++17, dann `npm run build:kern`. Einzelheiten: [native/README.md](native/README.md).
- Bedienung der App: [formwerk/LIESMICH.md](formwerk/LIESMICH.md).

## Tests
```bash
npm run typecheck     # Typprüfung (src, scripts, e2e)
npm run test:ci       # alle Unit- und SSR-UI-Tests (nativ nur, wenn der Kern gebaut ist); nennt am Ende alle roten Stufen
npm run test:ci -- --nur=vase             # nur Stufen, deren Befehl das Wort enthält (Wort aus dem Dateinamen)
npm run test:alle     # alles mit beiden Kernen (braucht npm run build:kern)
npm run e2e -- e2e/vase.spec.ts           # Playwright gegen die echte Electron-App, ohne sichtbares Fenster: eine Spec
npm run e2e           # alle Specs – sehr lang, das macht die CI
node scripts/vase-test.ts                 # ein einzelner Test, WASM
node scripts/vase-test.ts --kern=nativ    # derselbe mit nativem Kern
```
`npm run test:ci` hat über 100 Stufen und dauert lange. Während der Arbeit reichen die Stufen deines Bereichs
(`--nur`); vor dem PR läuft er **einmal ganz**. Rot bleiben darf dann nur, was schon ohne deine Änderung rot ist: Das
zeigst du, indem du dieselbe Stufe auf `main` laufen lässt (Gegenprobe), und nennst es im PR getrennt – in der Zeile
„Schon ohne diese Änderung rot“.

Ohne nativen Kern setzt du für E2E `FORMWERK_OHNE_NATIV=1` davor: Dann überspringen sich die Tests, die ihn brauchen.
E2E braucht unter Linux außerdem die Systembibliotheken für Electron und eine Chromium-Sandbox, die starten darf.
Welche Pakete die CI unter Ubuntu 24.04 installiert und wie sie die Sandbox erlaubt, steht im Job „E2E“ von
[.github/workflows/ci.yml](.github/workflows/ci.yml). Solche Eingriffe ins System machst du selbst, nicht dein Agent.

Neue Tests kommen in die vorhandene Testdatei des Bereichs (`formwerk/scripts/<bereich>-test.ts`). Sollwerte werden
ausgerechnet, nicht aus dem Ergebnis abgeschrieben. Mehr in [skills/formwerk-tests](skills/formwerk-tests/SKILL.md).

Die **CI** (GitHub Actions) prüft jeden PR: Bot-Tests, Typprüfung und `test:ci`, Build (`vite build`, Fern-CLI) und
E2E unter `xvfb-run`. Den nativen Kern baut die CI nicht (`FORMWERK_OHNE_NATIV=1`); ihn prüft ein Maintainer vor dem
Release. Zeitgrenzen sind in der CI großzügiger (`FORMWERK_ZEITFAKTOR=3`), bekannte Wackler bekommen einen zweiten Versuch.

## Claim: wer arbeitet woran
- Kommentar **`/claim`** am Issue beansprucht es (Label `in Arbeit`), **`/unclaim`** gibt es frei.
- Ein Entwurfs-PR, der das Issue nennt – `… (#12)` im Titel oder `Fixes #12` im Text, auch nachträglich ergänzt –,
  beansprucht es auch. Gibt es schon einen offenen PR für dasselbe Issue, gewinnt die **niedrigere PR-Nummer**.
- Schreib `Fixes #12`: Nur mit den englischen Schlüsselwörtern (`Fixes`, `Closes`, `Resolves`) schließt GitHub das
  Issue beim Merge. Der Bot versteht zum Beanspruchen auch `Behebt #12`.
- Ein Anspruch verfällt nach **72 h** ohne Entwurfs-PR oder nach **14 Tagen** ohne Push; eine tägliche Runde gibt ihn
  dann frei. Maintainer-Ansprüche verfallen nie.
- Bitte erst offene PRs ansehen, bevor du anfängst.
- Größere Vorhaben (ein neues mitgeliefertes Plugin, ein neuer Befehl) besprichst du erst im Issue, bevor Code entsteht.

## Einen PR schicken
1. Branch je Thema, **ein Thema je PR**. Lieber zwei kleine als einen großen.
2. Deutsche Bezeichner, Texte, Kommentare und Commit-Nachrichten (Issues und PR-Texte dürfen englisch sein).
3. Bestehendes Verhalten – Standardwerte, Tasten, was ein Befehl normalerweise tut, was ein gespeichertes Projekt
   ergibt – nur ändern, wenn das Issue es will; sonst eine neue Option, deren Vorgabe das alte Verhalten behält.
4. Vorlage ausfüllen: worum es geht (verständlich ohne Vorwissen), wie geprüft (Soll/Ist bei Geometrie), was schon
   ohne deine Änderung rot war, **echte Screenshots** oder ein kurzes Video bei allem Sichtbaren.
5. CI grün, Hinweise von CodeRabbit (automatisches KI-Review, Deutsch) beantworten. Ein Maintainer entscheidet und merged.
6. Nach dem Review neue Commits statt Force-Push; Konflikte durch Hineinmergen von `main` lösen.

## Mit deinem KI-Agenten beitragen
KI-Agenten sind ausdrücklich willkommen – auch wenn du selbst kaum programmierst („Vibe-Coding“). Gib deinem Agenten
(Claude Code, Codex, Cursor, Copilot, Gemini …) den Auftrag aus der [README](README.md#mit-deinem-ki-agenten-mitmachen). Er arbeitet nach
[AGENTS.md](AGENTS.md) und der [Worker-Anweisung](skills/formwerk-mitmachen/WORKER.md): Er arbeitet ein Issue ab oder
pflegt im Rundgang deine offenen PRs.

**Was du als Mensch tust**
- **Den Diff lesen**, bevor der PR zur Durchsicht geht (wie, steht unten). Bis dahin bleibt er ein Entwurf.
- **Verantwortlich bleiben:** Der PR läuft über dein Konto. Du stehst für Inhalt, Lizenz und Ton ein.
- **Im PR sagen, was du selbst geprüft hast** (Zeile „Mit KI-Agent erstellt?“ in der Vorlage), zum Beispiel: App
  gestartet und ausprobiert. Bleib ehrlich – „nur den Diff gelesen“ ist auch eine Antwort.
- **Bilder hochladen:** Bei Sichtbarem legt dir dein Agent echte Bilder hin; du ziehst sie in den PR-Text. Kann er
  keine aufnehmen, machst du sie selbst (`npm run dev` startet die App).
- **Mitlesen**, was dein Agent in deinem Namen schreibt, und auf Rückfragen antworten.
- **Das System einrichten**, wenn dein Agent danach fragt: Pakete installieren oder eine Systemeinstellung ändern
  (etwa für E2E, siehe [Tests](#tests)). Das tut er nicht selbst.

**Den Diff lesen – so geht's**
Öffne den PR auf GitHub und dort den Reiter **Files changed**: Jede geänderte Datei steht da, entfernte Zeilen rot,
neue grün. Frag dich bei jeder Datei:
- Gehört sie zum Issue? Eine Datei, die nichts damit zu tun hat, ist ein Grund nachzufragen.
- Verstehst du grob, was sich ändert? Wenn nicht, lass es dir von deinem Agenten in einfachen Worten erklären.
- Steht etwas darin, das nicht öffentlich werden soll – Zugangsdaten, private Pfade oder Namen, Build-Ausgaben?
- Stimmt der PR-Text? Was unter „Geprüft“ steht, muss wirklich gelaufen sein.

**Kleines Wörterbuch**
- **Fork:** deine eigene Kopie des Repos auf GitHub. Dein Agent arbeitet darin; ins Original übernimmt nur ein
  Maintainer.
- **Branch:** ein eigener Arbeitsstrang im Repo – je Issue einer, damit Themen getrennt bleiben.
- **Commit:** ein gespeicherter Zwischenstand mit einer kurzen Nachricht.
- **Push:** deine Commits in deinen Fork auf GitHub hochladen.
- **PR** (Pull Request): die Bitte, einen Branch aus deinem Fork ins Original zu übernehmen. Ein **Entwurf** (Draft)
  ist noch nicht zur Durchsicht bereit; „bereit“ stellt ihn auf GitHub der Knopf „Ready for review“.
- **CI:** die automatischen Prüfungen, die GitHub bei jedem PR startet (Typprüfung, Tests, Build, E2E). Ihr Ergebnis
  steht unten im PR.
- **Diff:** alle Änderungen eines PRs, Zeile für Zeile – im PR der Reiter „Files changed“.
- **Merge:** das Übernehmen eines PRs ins Original. Das macht ein Maintainer.

**Grenzen**
- **Keine Massen-PRs.** Je Person höchstens **ein** beanspruchtes Issue ohne PR und höchstens **drei** offene PRs
  (Entwürfe zählen mit). Erst Offenes pflegen, dann Neues.
- Läuft dein Agent von selbst im Rundgang: höchstens stündlich, höchstens ein neues Issue je Lauf, sparsam mit
  CI-Läufen, kein Drängeln (keine Erinnerungs-Kommentare).
- Dein Agent legt Issues nur an, wenn du es willst, und stellt einen PR nur mit dir „bereit“.
- Geschützte Bereiche und geänderte Vorgaben nur nach Absprache – wie für alle.
- PRs ohne gelesenen Diff, mit erfundenen Prüfungen oder in Serie schließen wir freundlich, aber ohne lange Diskussion.

## Geschützte Bereiche
Diese Teile ändern wir nur nach Absprache mit einem Maintainer (im Issue), bevor Code entsteht:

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
- Jeder Befehl, der das Modell ändert, ist genau **ein** Rückgängig-Schritt und hat eine geprüfte Skript-Hilfe für Terminal und MCP.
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
