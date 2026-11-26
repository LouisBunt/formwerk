# Formwerk

**CAD für den 3D-Druck** – Direktmodellieren mit echten Körpern (B-Rep, OpenCascade), Skizzen mit Bedingungen,
parametrische Vorlagen wie Gehäuse, Drehknöpfe oder Gridfinity-Behälter, und Export für jeden Slicer.
Formwerk lässt sich außerdem vom Terminal und von KI-Agenten über MCP fernsteuern.

> ### In English
> Formwerk is a free desktop CAD app for 3D printing: direct modelling on real solids (OpenCascade B-rep), sketches
> with constraints, parametric templates (enclosures, knobs, Gridfinity bins …) and export to any slicer. It is
> remote-controllable from the terminal and by AI agents over MCP. The project, its UI and its code identifiers are
> **German**; issues and pull requests in English are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) (it has an
> English section on top); the handbooks for remote control and plugins are in [docs/](docs/) (German). If you work
> with a coding agent, hand it the prompt under
> [Mit deinem KI-Agenten mitmachen](#mit-deinem-ki-agenten-mitmachen) (English version included); it will read
> [AGENTS.md](AGENTS.md) and the worker guide on its own. Licence: MIT OR Apache-2.0.

## Was Formwerk kann

- **Direktmodellieren**: Quader, Zylinder & Co., Hochziehen, Push/Pull, Rundung, Fase, Schale, Bohrungen mit
  Normteilen (Schrauben, Muttern, Einschmelzmuttern), Booleans, Anordnen, Spiegeln – jede Änderung ist ein
  Rückgängig-Schritt, Maße tippt man direkt ein.
- **Skizzen** mit Bedingungen und Maßen, ein Löser hält sie zusammen; Bögen, Trimmen, Ecken, Kurvenversatz.
- **Erzeuger** (parametrische Vorlagen): Gehäuse, Eurorack-Platten, Drehknöpfe, Gridfinity, Magnet- und
  Bajonett-Verbindungen, Scharniere, Vasen, Text, Stempel, Relief – mit Rezepten, die sich per Panel neu abspielen.
- **Plugins**: Vorlagen wie Stapelboxen, Lochwand oder Deko laufen abgeschottet als Plugins; eigene schreibst du in
  JavaScript und gibst sie als Datei weiter.
- **Netz-Werkstatt**: STL prüfen, in Teile zerlegen, Armierungskanäle, STL → echter Körper.
- **Import/Export**: 3MF (auch als Projektformat), STL, STEP, OBJ, DXF, SVG u. a.
- **Fernsteuerung**: `formwerk-cli` und ein MCP-Server, damit Claude Code, Codex & Co. sichtbar in Formwerk arbeiten.

Formwerk kennt keinen bestimmten Drucker: Maße gelten wie eingegeben, Passungen und Zugaben sind Felder mit Startwerten.

## Unterlagen

- **[Bedienung](formwerk/LIESMICH.md):** Werkzeuge, Tasten, Installieren und was jede Version neu bringt.
- **[Fernsteuerung](docs/fernsteuerung.md):** Formwerk vom Terminal und von KI-Agenten aus bedienen – `formwerk-cli`,
  MCP-Server und das Protokoll für eigene Programme.
- **[Plugins](docs/plugins.md):** eigene parametrische Vorlagen schreiben, testen und als `.fwplugin` weitergeben.
- **[Nativer Kern](native/README.md):** den schnelleren Rechenkern aus dem Quellcode bauen.

## Installation (Linux)

Fertige Pakete gibt es unter **Releases**: am einfachsten die eine Datei `Formwerk-Setup-<version>.run`
(selbstentpackend, mit AppImage und pacman-Paket):

```bash
sh Formwerk-Setup-<version>.run          # mit Dialogen (KDE: kdialog, sonst zenity oder Terminal)
sh Formwerk-Setup-<version>.run --still  # ohne Fragen, nur für dich (--art system: pacman-Paket nach /opt)
formwerk-deinstallieren                  # wieder entfernen
```

Alternativ läuft `Formwerk-<version>.AppImage` ohne Installation. Einzelheiten: „Installieren“ in
[formwerk/LIESMICH.md](formwerk/LIESMICH.md#installieren). Windows ist vorbereitet (`npm run paket:win`), aber noch nicht
erprobt.

## Aus dem Quellcode bauen

Voraussetzungen: **Node.js ≥ 23.6** (empfohlen 26; TypeScript läuft direkt, ohne Übersetzen) und git. Entwickelt und
geprüft wird unter Linux.

```bash
git clone https://github.com/LouisBunt/formwerk.git
cd formwerk/formwerk
npm ci
npm run dev          # Desktop-Fenster mit Hot Reload
npm run test:ci      # alle Skript-Tests; mit gebautem nativen Kern auch dessen Durchläufe
```

Ohne weiteres rechnet Formwerk mit **OpenCascade als WASM** (kommt mit npm). Der schnellere **native Kern** (`native/`,
C++ gegen OpenCascade 7.9.3 aus dem System, CMake ≥ 3.20) ist optional: `npm run build:kern`, Einzelheiten in
[native/README.md](native/README.md). Pakete baut `npm run paket` (Linux: AppImage + pacman).

## Mitmachen

Formwerk soll mit Menschen **und** ihren KI-Agenten wachsen. So geht's:

1. Ein Issue suchen (`good first issue`, `help wanted`) oder eines anlegen, dann mit dem Kommentar `/claim` beanspruchen.
   Größeres besprichst du erst im Issue.
2. Einen Entwurfs-PR öffnen, der das Issue nennt (`… (#12)` im Titel, `Fixes #12` im Text). Ein Thema je PR.
3. Vor dem PR `npm run typecheck` und einmal ganz `npm run test:ci`. Was schon ohne deine Änderung rot ist, nennst du
   im PR getrennt. Die CI prüft dasselbe, dazu Build und E2E.

Alles Weitere – Regeln, Labels, geschützte Bereiche – steht in [CONTRIBUTING.md](CONTRIBUTING.md). Agenten lesen
zuerst [AGENTS.md](AGENTS.md) und die Anleitungen in [skills/](skills/).

**Fragen** stellst du im passenden Issue oder im PR · Sicherheitslücken bitte privat melden:
[SECURITY.md](SECURITY.md) · Verhaltensregeln: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Mit deinem KI-Agenten mitmachen

Du programmierst mit einem KI-Agenten (Claude Code, Codex, Cursor …)? Dann musst du Formwerk nicht kennen. Kopiere
diesen Auftrag, setze die Nummer eines Issues ein und gib ihn deinem Agenten:

```text
Du bist mein Worker für das Open-Source-Projekt Formwerk: https://github.com/LouisBunt/formwerk
Fehlt der Klon, hol ihn zuerst (Fork und Klon, zum Beispiel: gh repo fork LouisBunt/formwerk --clone).
Lies dann AGENTS.md und skills/formwerk-mitmachen/WORKER.md ganz und halte dich genau daran.
Auftrag (eine Zeile behalten, die andere löschen):
  A) Arbeite Issue #N ab.
  B) Rundgang: erst meine offenen PRs pflegen, dann höchstens ein neues, passendes Issue.
Halte an und frag mich, wo WORKER.md „Stopp“ sagt. PRs öffnest du nur als Entwurf.
Am Ende ein kurzer Bericht: was du getan hast, was geprüft ist, was ich jetzt tun muss.
```

Der Agent liest [AGENTS.md](AGENTS.md) und die [Worker-Anweisung](skills/formwerk-mitmachen/WORKER.md), beansprucht das
Issue, hält den Fehler erst mit einem Test fest, ändert wenig, prüft und öffnet einen Entwurfs-PR. Er braucht Linux
(auf macOS und Windows sind die Tests nicht erprobt), git, Node ≥ 23.6 und Zugriff auf GitHub mit deinem Konto (zum
Beispiel die GitHub-CLI `gh`, angemeldet mit `gh auth login`). Für Tests der Oberfläche fehlen auf einem frischen
Linux oft ein paar Systempakete; die installierst du selbst, wenn dein Agent danach fragt. Gib ihm Zeit: Der ganze
Testlauf dauert lange. Zeile B ist für den Dauerbetrieb: als wiederkehrende Aufgabe, höchstens stündlich.

**Dein Teil:** Lies den Diff – auf GitHub im PR der Reiter „Files changed“ –, bevor der PR zur Durchsicht geht, und
schreib im PR, was du selbst geprüft hast. Du bleibst verantwortlich. Bitte keine Massen-PRs: höchstens drei offene PRs
je Person. Was Fork, Branch, PR, CI und Diff heißen und worauf du beim Lesen achtest, steht in
[CONTRIBUTING.md](CONTRIBUTING.md#mit-deinem-ki-agenten-beitragen).

_English version of the prompt:_

```text
You are my worker for the open-source project Formwerk: https://github.com/LouisBunt/formwerk
If there is no clone yet, get one first (fork and clone, for example: gh repo fork LouisBunt/formwerk --clone).
Then read AGENTS.md and skills/formwerk-mitmachen/WORKER.md in full (both are in German) and follow them exactly.
Task (keep one line, delete the other):
  A) Work on issue #N.
  B) Round (“Rundgang”): look after my open pull requests first, then take at most one new, suitable issue.
Stop and ask me wherever WORKER.md says “Stopp”. Open pull requests as drafts only.
Finish with a short report: what you did, what was checked, what I have to do now.
```

## Lizenz

Formwerk steht unter **MIT OR Apache-2.0** – du darfst dir eine der beiden aussuchen ([LICENSE-MIT](LICENSE-MIT),
[LICENSE-APACHE](LICENSE-APACHE)). Beiträge werden, sofern nicht anders gesagt, unter denselben beiden Lizenzen
angenommen. Mitgelieferte Bibliotheken Dritter behalten ihre eigenen Lizenzen, insbesondere OpenCascade
(LGPL-2.1 mit Ausnahme); siehe [formwerk/NOTICE](formwerk/NOTICE) und `drittanbieter/`.
