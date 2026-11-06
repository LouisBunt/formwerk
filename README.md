# Formwerk

**CAD für den 3D-Druck** – Direktmodellieren mit echten Körpern (B-Rep, OpenCascade), Skizzen mit Bedingungen,
parametrische Vorlagen wie Gehäuse, Drehknöpfe oder Gridfinity-Behälter, und Export für jeden Slicer.
Formwerk lässt sich außerdem vom Terminal und von KI-Agenten über MCP fernsteuern.

> ### In English
> Formwerk is a free desktop CAD app for 3D printing: direct modelling on real solids (OpenCascade B-rep), sketches
> with constraints, parametric templates (enclosures, knobs, Gridfinity bins …) and export to any slicer. It is
> remote-controllable from the terminal and by AI agents over MCP. The project, its UI and its code identifiers are
> **German**; issues and pull requests in English are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) (it has an
> English section on top) and, if you work with a coding agent, [AGENTS.md](AGENTS.md). Licence: MIT OR Apache-2.0.

<!-- Screenshot-Platzhalter: ein Bild der App (z. B. docs/bilder/formwerk.png) hier einbinden, sobald es eines gibt. -->
_Screenshot folgt._

## Was Formwerk kann

- **Direktmodellieren**: Quader, Zylinder & Co., Hochziehen, Push/Pull, Rundung, Fase, Schale, Bohrungen mit
  Normteilen (Schrauben, Muttern, Einschmelzmuttern), Booleans, Anordnen, Spiegeln – jeder Befehl ist ein
  Rückgängig-Schritt, Maße tippt man direkt ein.
- **Skizzen** mit Bedingungen und Maßen, ein Löser hält sie zusammen; Bögen, Trimmen, Ecken, Kurvenversatz.
- **Erzeuger** (parametrische Vorlagen): Gehäuse, Eurorack-Platten, Drehknöpfe, Gridfinity, Magnet- und
  Bajonett-Verbindungen, Scharniere, Vasen, Text, Stempel, Relief – mit Rezepten, die sich per Panel neu abspielen.
- **Netz-Werkstatt**: STL prüfen, in Teile zerlegen, Armierungskanäle, STL → echter Körper.
- **Import/Export**: 3MF (auch als Projektformat), STL, STEP, OBJ, DXF, SVG u. a.
- **Fernsteuerung**: `formwerk-cli` und ein MCP-Server, damit Claude Code, Codex & Co. sichtbar in Formwerk arbeiten.

Formwerk kennt keinen bestimmten Drucker: Maße gelten wie eingegeben, Passungen und Zugaben sind Felder mit Startwerten.
Die ausführliche Bedienung steht in [formwerk/LIESMICH.md](formwerk/LIESMICH.md).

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

Voraussetzungen: **Node.js ≥ 23.6** (empfohlen 26; TypeScript läuft direkt, ohne Übersetzen) und git.

```bash
git clone https://github.com/LouisBunt/formwerk.git
cd formwerk/formwerk
npm ci
npm run dev          # Desktop-Fenster mit Hot Reload
npm run test:ci      # alle Tests, die ohne nativen Kern laufen
```

Ohne weiteres rechnet Formwerk mit **OpenCascade als WASM** (kommt mit npm). Der schnellere **native Kern** (`native/`,
C++ gegen OpenCascade 7.9.3 aus dem System, CMake ≥ 3.20) ist optional: `npm run build:kern`, Einzelheiten in
[native/README.md](native/README.md). Pakete baut `npm run paket` (Linux: AppImage + pacman).

## Mitmachen

Formwerk soll mit Menschen **und** ihren KI-Agenten wachsen. So geht's:

1. Ein Issue suchen (`good first issue`, `help wanted`) oder eines anlegen, dann mit dem Kommentar `/claim` beanspruchen.
2. Einen Entwurfs-PR öffnen, der das Issue nennt (`… (#12)` im Titel). Ein Thema je PR.
3. `npm run typecheck` und `npm run test:ci` laufen lassen; die CI prüft dasselbe, dazu Build und E2E.

Alles Weitere – Regeln, Labels, geschützte Bereiche – steht in [CONTRIBUTING.md](CONTRIBUTING.md). Agenten lesen
zuerst [AGENTS.md](AGENTS.md) und die Anleitungen in [skills/](skills/).

**Austausch:** [GitHub Discussions](https://github.com/LouisBunt/formwerk/discussions) · Sicherheitslücken bitte privat
melden: [SECURITY.md](SECURITY.md) · Verhaltensregeln: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Lizenz

Formwerk steht unter **MIT OR Apache-2.0** – du darfst dir eine der beiden aussuchen ([LICENSE-MIT](LICENSE-MIT),
[LICENSE-APACHE](LICENSE-APACHE)). Beiträge werden, sofern nicht anders gesagt, unter denselben beiden Lizenzen
angenommen. Mitgelieferte Bibliotheken Dritter behalten ihre eigenen Lizenzen, insbesondere OpenCascade
(LGPL-2.1 mit Ausnahme); siehe [formwerk/NOTICE](formwerk/NOTICE) und `drittanbieter/`.
