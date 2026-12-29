# Formwerk

> [!IMPORTANT]
> **Vibe-coded.** Formwerk's code was written by AI agents (Claude Code, Codex and Gemini). I'm Louis, a musician, not a
> programmer: I bring the ideas, decide, test and print – I did not write the code and can't review it line by line.
> Hobby project, no warranty: use at your own risk and double-check important dimensions before printing. Logo and
> artwork are my own work.

**CAD for 3D printing** – direct modelling on real solids (B-rep, OpenCascade), sketches with constraints, parametric
templates such as enclosures, knobs or Gridfinity bins, and export for any slicer. Formwerk can also be remote-controlled
from the terminal and by AI agents over MCP.

**Languages:** the app speaks English and German – it follows your system language and can be switched in the settings.
Code identifiers are German. The handbooks are in English; the German originals are kept next to them
([Bedienung](formwerk/LIESMICH.md), [Fernsteuerung](docs/fernsteuerung.md), [Plugins](docs/plugins.md)).

**Project page & credits:** [louisbunt.github.io/formwerk](https://louisbunt.github.io/formwerk/) (live contributor leaderboard: [`#credits`](https://louisbunt.github.io/formwerk/#credits)).

![Formwerk 1.4.0 – Interactive CoreXY assembly and exploded view](docs/bilder/demo-corexy.gif)

## Screenshots

| CoreXY assembly (Workbench + Lavender theme) | Radial exploded view |
|---|---|
| ![CoreXY assembly in Formwerk Workbench layout with Lavender theme](docs/bilder/corexy-assembly.png) | ![CoreXY exploded view with floating Workbench UI](docs/bilder/corexy-exploded.png) |

| Parametric generators with live parameter editor | 2D engineering drawing (PDF / SVG / DXF) |
|---|---|
| ![Enclosure, Gridfinity bin, Eurorack panel and rotary knob with parameter editor](docs/bilder/generators-lavender.png) | ![Four-view A4 drawing with outer dimensions and section A-A](docs/bilder/technical-drawing.png) |

## What Formwerk can do

- **Direct modelling & sheet metal**: boxes, cylinders & co., extrude, revolve, loft, sweep, split body, push/pull,
  variable fillet, asymmetric/angle chamfer, draft angle, shell, ribs, modeled 3D ISO threads, direct face editing &
  healing (remove holes/fillets, edit fillet radius, split/thicken faces), ellipses, splines, 3D helix, cylindrical wrap,
  sheet metal flanges & K-factor 1:1 flat-pattern DXF/SVG unfold, booleans, arrange, mirror – every change is one undo
  step, and you type dimensions directly.
- **Freeform SubD & 3D sculpting**: Catmull-Clark quad cages with continuous edge crease sharpness, direct 3D handle
  dragging, elastic **3D FFD deformation lattices** (`2×2×2`–`5×5×5`) for any STL/mesh without losing fine details,
  60-FPS live BVH sculpting brushes (including **Bevel Edge** and **Freeze** mask), **Conform to Form** with live
  collision padding shield, watertight seam smoothing, isotropic remesh, QEM simplify, and CAD ↔ Freeform booleans.
- **Sketches & global parameters (`fx`)**: constraints and dimensions held together by a solver; arcs, slots, polygons,
  patterns, mirroring, construction lines, 3D edge projection, trim, corners, curve offset; project-wide variables and
  formulas that recalculate linked sketches, generators and 3D dimensions in one undo step.
- **Assemblies & kinematics**: linked components and instances, built-in DIN/ISO & mechanical standard parts (screws,
  nuts, washers, heat-set inserts, ball bearings, T-slot profiles & nuts, NEMA steppers, MGN rails, GT2 pulleys),
  rigid/revolute/slider/cylindrical joints with hole-to-hole alignment, live motion sliders, gear/leadscrew motion links,
  and non-destructive exploded views.
- **2D drawings, materials & mass properties**: technical A4/A3 drawings (4 views, section `A–A` with 45° hatching,
  `Detail Z`, DIN centerlines, BOM table & balloons, ISO fits/tolerances, angular/radius/diameter dimensions, title block)
  as vector PDF, SVG and DXF; material catalog with live mass, 3D center of gravity and moments of inertia; CSV and
  Markdown bill of materials.
- **Generators & plugins**: parametric templates (enclosures, Eurorack panels, knobs, Gridfinity, magnet/bayonet/hinge
  joints, vases, text, stamps, relief, stacking boxes, pegboard, decor, Cosplay mannequin & armor) running sandboxed as
  plugins with replayable recipes.
- **Mesh workshop**: check STL files, make open shells print-ready, split into parts with dowels, reinforcement channels,
  STL → real solid.
- **Import/export**: 3MF (also as the project format), STL, STEP, OBJ, DXF, SVG, PDF and more.
- **Remote control**: `formwerk-cli` and an MCP server (27 tools), so Claude Code, Codex, Gemini & co. can work visibly
  or headlessly in Formwerk.

Formwerk doesn't assume a particular printer: dimensions apply as entered, fits and allowances are fields with starting
values.

## Documentation

- **[Changelog](CHANGELOG.md)** and **[Roadmap](ROADMAP.md):** what's new in which version, what's coming and where
  help is wanted.
- **[Examples](beispiele/README.md):** five finished projects to try – box with hole, bracket, box as a recipe,
  enclosure, Gridfinity bin.
- **[User manual](formwerk/MANUAL.md):** tools, keys, installation and what each version brought.
- **[Remote control](docs/remote-control.md):** drive Formwerk from the terminal and from AI agents – `formwerk-cli`,
  the MCP server and the protocol for your own programs.
- **[Plugins](docs/plugin-guide.md):** write your own parametric templates, test them and share them as `.fwplugin`.
- **[Native kernel](native/README.md):** build the faster computation kernel from source.

## Installation (Linux)

Ready-made packages are on the **[Releases](https://github.com/LouisBunt/formwerk/releases/latest)** page. The file
names carry the version number, so there is no fixed "latest" link to a single file – open the release page and take:

- `Formwerk-Setup-<version>.run` – easiest: a self-extracting file (contains the AppImage and the pacman package),
- `Formwerk-<version>.AppImage` – runs without installation,
- `formwerk-<version>-x86_64.pacman` – pacman package for Arch and derivatives.

```bash
sh Formwerk-Setup-<version>.run          # with dialogs (KDE: kdialog, otherwise zenity or the terminal)
sh Formwerk-Setup-<version>.run --still  # no questions, just for you (--art system: pacman package to /opt)
formwerk-deinstallieren                  # remove it again
```

Every release also lists `SHA256SUMS`; check your download with `sha256sum -c SHA256SUMS --ignore-missing`.

Details: "Installation" in the [user manual](formwerk/MANUAL.md). Windows is prepared (`npm run paket:win`) but not
tested yet; there is no macOS version – see [ROADMAP.md](ROADMAP.md).

**Don't miss new versions:** on GitHub, choose **Watch → Custom → Releases** at the top right; you'll then get a
notification for every new release. What changes is in the [CHANGELOG](CHANGELOG.md).

## What you need

To build from source and for the UI tests you need **Node.js ≥ 23.6**, git and – for Electron – a few system
libraries. The packages from CI (Ubuntu 24.04), one line each:

```bash
# Ubuntu / Debian
sudo apt-get install -y git xvfb libnss3 libgbm1 libasound2t64 libgtk-3-0 fonts-dejavu-core
# Fedora
sudo dnf install -y git xorg-x11-server-Xvfb nss mesa-libgbm alsa-lib gtk3 dejavu-sans-fonts
# Arch / CachyOS / Manjaro
sudo pacman -S --needed git xorg-server-xvfb nss mesa alsa-lib gtk3 ttf-dejavu
```

Get Node.js ≥ 23.6 from [nodejs.org](https://nodejs.org) or through your version manager (nvm, fnm …). Only if you
build the optional native kernel do you also need CMake ≥ 3.20, a C++17 compiler and OpenCascade 7.9.3
([native/README.md](native/README.md)). The Fedora and Arch names follow the pattern of the Ubuntu packages; feedback
on differences is welcome as an issue.

## Building from source

Requirements: **Node.js ≥ 23.6** (26 recommended; TypeScript runs directly, without compiling) and git. Development
and testing happen on Linux.

```bash
git clone https://github.com/LouisBunt/formwerk.git
cd formwerk/formwerk
npm ci
npm run dev          # desktop window with hot reload
npm run test:ci      # all script tests; with a built native kernel also its runs
```

Out of the box Formwerk computes with **OpenCascade as WASM** (comes with npm). The faster **native kernel** (`native/`,
C++ against OpenCascade 7.9.3 from the system, CMake ≥ 3.20) is optional: `npm run build:kern`, details in
[native/README.md](native/README.md). `npm run paket` builds the packages (Linux: AppImage + pacman).

## Contributing

Formwerk is meant to grow with people **and** their AI agents. Here's how:

1. Find an issue (`good first issue`, `help wanted`) or open one, then claim it with the comment `/claim`. Discuss
   bigger things in the issue first.
2. Open a draft PR that names the issue (`… (#12)` in the title, `Fixes #12` in the description). One topic per PR.
3. Before the PR, run `npm run typecheck` and the full `npm run test:ci` once. Anything that is already red without
   your change, list separately in the PR. CI checks the same, plus build and E2E.

Everything else – rules, labels, protected areas – is in [CONTRIBUTING.md](CONTRIBUTING.md). Agents read
[AGENTS.md](AGENTS.md) and the guides in [skills/](skills/) first.

**Questions** go to [GitHub Discussions](https://github.com/LouisBunt/formwerk/discussions) (or the matching issue or
PR) · Please report security vulnerabilities privately: [SECURITY.md](SECURITY.md) · Code of conduct:
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Contributing with your AI agent

Do you code with an AI agent (Claude Code, Codex, Cursor …)? Then you don't need to know Formwerk. Copy this prompt,
fill in an issue number and give it to your agent:

```text
You are my worker for the open-source project Formwerk: https://github.com/LouisBunt/formwerk
If there is no clone yet, get one first (fork and clone, for example: gh repo fork LouisBunt/formwerk --clone).
Then read AGENTS.md and skills/formwerk-mitmachen/WORKER.md in full and follow them exactly.
Task (keep one line, delete the other):
  A) Work on issue #N.
  B) Round: look after my open pull requests first, then take at most one new, suitable issue.
Stop and ask me wherever WORKER.md says "Stop". Open pull requests as drafts only.
Finish with a short report: what you did, what was checked, what I have to do now.
```

The agent reads [AGENTS.md](AGENTS.md) and the [worker guide](skills/formwerk-mitmachen/WORKER.md), claims the issue,
first pins the bug down with a test, changes little, checks and opens a draft PR. It needs Linux (tests are not tried on
macOS and Windows), git, Node ≥ 23.6 and access to GitHub with your account (for example the GitHub CLI `gh`, signed in
with `gh auth login`). For UI tests a fresh Linux often lacks a few system packages; install them yourself when your
agent asks. Give it time: the full test run takes long. Line B is for continuous operation: as a recurring task, at most
hourly.

**Your part:** read the diff – on GitHub the "Files changed" tab of the PR – before the PR goes to review, and write in
the PR what you checked yourself. You stay responsible. Please no mass PRs: at most three open PRs per person. What
fork, branch, PR, CI and diff mean and what to look for when reading is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

<!-- CREDITS:START -->
Every contribution counts – see the live **[Project Page & Contributor Leaderboard](https://louisbunt.github.io/formwerk/#credits)** for full stats and currently active work.

**Creator & Maintainer:** [@LouisBunt](https://github.com/LouisBunt) — 28 commits · 4 merged PRs · 29 issues

### Community Contributors

| Contributor | Merged PRs | Commits | Issues | Highlights |
|---|---:|---:|---:|---|
| <img src="https://avatars.githubusercontent.com/u/227355373?v=4" width="24" height="24" alt="" /> [@rishabhdubey-jpg](https://github.com/rishabhdubey-jpg) | [1](https://github.com/LouisBunt/formwerk/pulls?q=is%3Apr+is%3Amerged+author%3Arishabhdubey-jpg) | [1](https://github.com/LouisBunt/formwerk/commits?author=rishabhdubey-jpg) | 0 | [#34](https://github.com/LouisBunt/formwerk/pull/34) Plugin: Add cable clip (kabelclip) as a new bundled cell plugin (#15) |

### In Progress (Open Community PRs)

- [@magixx259](https://github.com/magixx259): [#35](https://github.com/LouisBunt/formwerk/pull/35) BOM: Export bills of materials as JSON while keeping CSV as the default (#29) _(draft)_

_Updated automatically from GitHub history (2026-12-29) by `scripts/credits/credits.js`._
<!-- CREDITS:END -->

## License

Formwerk is licensed under **MIT OR Apache-2.0** – you may choose either ([LICENSE-MIT](LICENSE-MIT),
[LICENSE-APACHE](LICENSE-APACHE)). Unless stated otherwise, contributions are accepted under the same two licenses.
Bundled third-party libraries keep their own licenses, in particular OpenCascade (LGPL-2.1 with exception); see
[formwerk/NOTICE](formwerk/NOTICE) and `drittanbieter/`.
