# Contributing to Formwerk

Great to have you here! Formwerk is a CAD app for 3D printing and is meant to grow with people **and** their AI
agents. This page is for humans; agents first read [AGENTS.md](AGENTS.md) and the guides in [skills/](skills/). Ask
your questions in the matching issue or in the PR.

## The short version
1. Pick an issue (`good first issue`, `help wanted`) and comment `/claim`, or open a **draft PR** that names it
   (`… (#12)` in the title, `Fixes #12` in the description). The lowest-numbered open PR for an issue wins; claims
   lapse after 72 h without a draft PR or 14 days without a push. Discuss larger ideas (a new bundled plugin, a new
   command) in the issue first.
2. Set up: Node ≥ 23.6 (26 recommended), `cd formwerk && npm ci && npm run dev`. The OpenCascade WASM kernel comes
   from npm; the native kernel in `native/` is optional. Development and tests run on Linux.
3. Before the PR: `npm run typecheck` and one full `npm run test:ci`. A stage that is already red without your change
   is listed separately in the PR, with the check on `main`. CI also builds and runs the Electron E2E tests.
4. **Protected areas** – `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`,
   `formwerk/src/kern2/protokoll.ts` – only after a maintainer agreed in the issue.
5. One topic per PR, a title that makes sense without context, real screenshots for anything visible.
6. Coding agents: read [AGENTS.md](AGENTS.md) first; the how-to guides are in [skills/](skills/).
7. Contributing through your AI agent ("vibe coding") is welcome: give it the prompt from the
   [README](README.md#contributing-with-your-ai-agent); it follows the worker guide
   [skills/formwerk-mitmachen/WORKER.md](skills/formwerk-mitmachen/WORKER.md). You stay responsible: read the diff
   (the PR's "Files changed" tab on GitHub) before the PR leaves draft and say in the PR what you checked yourself.
   At most one claimed issue without a PR and three open PRs per person – no mass PRs.

Code identifiers stay German; commit messages, PRs, issues and reviews are written in English (German in issues or
discussions is also understood). Contributions are licensed under MIT OR Apache-2.0, like the project.

## What's needed right now
- Issues labeled `good first issue` (small, well described) and `help wanted`.
- Bug reports with steps to reproduce – a big contribution, even without code.
- Tests that pin down a bug before it gets fixed.
- What Formwerk should learn next is collected in the open issues labeled `wunsch` (feature request).

## Setting up
```bash
git clone https://github.com/<you>/formwerk.git
cd formwerk/formwerk
npm ci            # Node ≥ 23.6 (26 recommended); TypeScript runs directly, without compiling
npm run dev       # the app with hot reload
```
- Development and testing happen on **Linux** (CI: Ubuntu 24.04). The tests have not been tried on macOS and Windows.
- Out of the box, Formwerk computes with **OpenCascade as WASM** (from npm). The sketch solver is already built in the
  repo.
- Optionally the **native kernel** (faster, as in the shipped package): OpenCascade 7.9.3 from the system,
  CMake ≥ 3.20, C++17, then `npm run build:kern`. Details: [native/README.md](native/README.md).
- Using the app: [formwerk/MANUAL.md](formwerk/MANUAL.md).

## Tests
```bash
npm run typecheck     # type check (src, scripts, e2e)
npm run test:ci       # all unit and SSR UI tests (native only if the kernel is built); lists all red stages at the end
npm run test:ci -- --nur=vase             # only stages whose command contains the word (word from the file name)
npm run test:alle     # everything with both kernels (needs npm run build:kern)
npm run e2e -- e2e/vase.spec.ts           # Playwright against the real Electron app, without a visible window: one spec
npm run e2e           # all specs – very long, CI does that
node scripts/vase-test.ts                 # a single test, WASM
node scripts/vase-test.ts --kern=nativ    # the same with the native kernel
```
`npm run test:ci` has more than 100 stages and takes a long time. While you work, the stages of your area are enough
(`--nur`); before the PR it runs **once in full**. After that, only what is already red without your change may stay
red: you show this by running the same stage on `main` (cross-check) and list it separately in the PR – in the line
"Already red without this change".

Without the native kernel, put `FORMWERK_OHNE_NATIV=1` in front of E2E: the tests that need it then skip themselves.
On Linux, E2E also needs the system libraries for Electron and a Chromium sandbox that is allowed to start. Which
packages CI installs on Ubuntu 24.04 and how it allows the sandbox is in the "E2E" job of
[.github/workflows/ci.yml](.github/workflows/ci.yml). You make such changes to the system yourself, not your agent.

New tests go into the area's existing test file (`formwerk/scripts/<area>-test.ts`). Expected values are calculated,
not copied from the result. More in [skills/formwerk-tests](skills/formwerk-tests/SKILL.md).

**CI** (GitHub Actions) checks every PR: bot tests, type check and `test:ci`, build (`vite build`, remote-control CLI)
and E2E under `xvfb-run`. CI does not build the native kernel (`FORMWERK_OHNE_NATIV=1`); a maintainer checks it before
the release. Time limits are more generous in CI (`FORMWERK_ZEITFAKTOR=3`), and known flaky tests get a second attempt.

## Claims: who is working on what
- The comment **`/claim`** on an issue claims it (label `in Arbeit`, "in progress"), **`/unclaim`** releases it.
- A draft PR that names the issue – `… (#12)` in the title or `Fixes #12` in the description, even if added later –
  claims it too. If there is already an open PR for the same issue, the **lower PR number** wins.
- Write `Fixes #12`: GitHub only closes the issue on merge with the English keywords (`Fixes`, `Closes`, `Resolves`).
  For claiming, the bot also understands the German `Behebt #12`.
- A claim lapses after **72 h** without a draft PR or after **14 days** without a push; a daily round then releases
  it. Maintainer claims never lapse.
- Please look at the open PRs before you start.
- Discuss larger plans (a new bundled plugin, a new command) in the issue first, before any code is written.

## Sending a PR
1. One branch per topic, **one topic per PR**. Two small ones are better than one big one.
2. German code identifiers (the app UI is bilingual, English/German); commit messages, PR titles and PR descriptions in
   English.
3. Change existing behavior – defaults, keys, what a command normally does, what a saved project produces – only if
   the issue asks for it; otherwise add a new option whose default keeps the old behavior.
4. Fill in the template: what it is about (understandable without prior knowledge), how it was checked
   (expected/actual values for geometry), what was already red without your change, **real screenshots** or a short
   video for anything visible.
5. CI green, reply to the comments from CodeRabbit (automatic AI review, in English). A maintainer decides and merges.
6. After the review, push new commits instead of force-pushing; resolve conflicts by merging `main` into your branch.

**Automatic PR helpers & credits:**
- **PR checks** ([`.github/workflows/pr-checks.yml`](.github/workflows/pr-checks.yml)): checks for duplicate open PRs on the same issue, the `Changes a default:` line, a screenshot/video for visible UI/plugin changes, and the `Already red without this change:` line. For drafts, missing screenshots or already-red lines only show a notice.
- **Auto-sync** ([`.github/workflows/pr-sync.yml`](.github/workflows/pr-sync.yml)): whenever `main` advances, ready-for-review PRs are updated automatically if branch edits are allowed (add `kein-autosync` to opt out). If merge conflicts appear, the bot adds the `konflikt` label and posts one comment with the exact merge steps.
- **Credits & leaderboard:** merged PRs, commits (including cherry-picked commits), and issues appear automatically on the [Project Page & Contributor Leaderboard](https://louisbunt.github.io/formwerk/#credits) and in the `README.md` Credits section.

## Contributing with your AI agent
AI agents are explicitly welcome – even if you hardly program yourself ("vibe coding"). Give your agent (Claude Code,
Codex, Cursor, Copilot, Gemini …) the prompt from the [README](README.md#contributing-with-your-ai-agent). It works according to
[AGENTS.md](AGENTS.md) and the [worker guide](skills/formwerk-mitmachen/WORKER.md): it works off an issue, or it looks
after your open PRs on a patrol round.

**What you do as a human**
- **Read the diff** before the PR goes to review (how is described below). Until then it stays a draft.
- **Stay responsible:** the PR runs under your account. You vouch for its content, license and tone.
- **Say in the PR what you checked yourself** (line "Made with an AI agent?" in the template), for example: started
  the app and tried it out. Be honest – "only read the diff" is an answer too.
- **Upload images:** for anything visible, your agent puts real images in place for you; you drag them into the PR
  description. If it can't capture any, take them yourself (`npm run dev` starts the app).
- **Follow along** with what your agent writes in your name, and answer questions.
- **Set up the system** when your agent asks for it: install packages or change a system setting (for E2E, for
  example, see [Tests](#tests)). It doesn't do that itself.

**Reading the diff – here's how**
Open the PR on GitHub and go to the **Files changed** tab: every changed file is listed there, removed lines in red,
new ones in green. For each file, ask yourself:
- Does it belong to the issue? A file that has nothing to do with it is a reason to ask.
- Do you roughly understand what changes? If not, have your agent explain it to you in simple words.
- Is there anything in it that shouldn't become public – credentials, private paths or names, build output?
- Is the PR description correct? Whatever is listed under "Checked" must really have run.

**A small glossary**
- **Fork:** your own copy of the repo on GitHub. Your agent works in it; only a maintainer takes changes into the
  original.
- **Branch:** a separate line of work in the repo – one per issue, so that topics stay apart.
- **Commit:** a saved snapshot with a short message.
- **Push:** uploading your commits to your fork on GitHub.
- **PR** (pull request): the request to take a branch from your fork into the original. A **draft** is not ready for
  review yet; the "Ready for review" button on GitHub marks it as ready.
- **CI:** the automatic checks GitHub starts for every PR (type check, tests, build, E2E). Their result is shown at the
  bottom of the PR.
- **Diff:** all changes of a PR, line by line – in the PR, the "Files changed" tab.
- **Merge:** taking a PR into the original. A maintainer does that.

**Limits**
- **No mass PRs.** Per person, at most **one** claimed issue without a PR and at most **three** open PRs (drafts
  count). Look after what is open first, then start something new.
- If your agent runs on its own on a patrol round: at most hourly, at most one new issue per run, sparing with CI runs,
  no nagging (no reminder comments).
- Your agent only opens issues if you want it to, and only marks a PR as ready together with you.
- Protected areas and changed defaults only after agreement – same as for everyone.
- PRs without a read diff, with made-up checks or sent in series are closed – kindly, but without a long discussion.

## Protected areas
We only change these parts after agreeing with a maintainer (in the issue), before any code is written:

| Path | Why |
|---|---|
| `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/` | sketch solver (Rust → WASM, built in the repo); changes need a Rust build and many follow-up tests |
| `native/` | native kernel fwkern (C++/OpenCascade); must compute exactly like the WASM kernel, the maintainer checks the builds |
| `formwerk/src/kern2/protokoll.ts` | kernel protocol v2, frozen; grows only additively and only with both kernels |

PRs that change something there automatically get the label `geschuetzt` ("protected") and a notice.
Handle with care as well: the remote-control protocol (`formwerk/src/fern/protokoll.ts`,
`formwerk/electron/fern/methoden.cjs` – additive only) as well as the installer and updater (they run with root
privileges).

## Fixed rules
- **Printer-free:** inside the product, Formwerk names no printers, slicer profiles or calibration terms
  (`npm run test:druckerfrei`).
- **Style tokens** instead of fixed colors and pixels; contrast at least 4.5:1 (`test:farbwelten`, `test:oberflaeche2`).
- Every command that changes the model is exactly **one** undo step and has checked script help for the terminal and
  MCP.
- TypeScript *strip-only*: imports with `.ts`, no `enum`, no parameter properties, no `namespace`.
- Don't take code from GPL/LGPL/AGPL projects. Anything taken over under free licenses gets an entry in
  [formwerk/NOTICE](formwerk/NOTICE).

## Labels and triage
The triage bot sets labels by fixed rules and never undoes a correction made by hand. The label names are German:

| Label | Meaning |
|---|---|
| `bereich:kern`, `skizze`, `werkzeuge`, `erzeuger`, `netz`, `datei`, `fern`, `ui`, `paket`, `tests`, `infra` | affected area – kernel, sketch, tools, generators, mesh, files, remote control, UI, packaging, tests, infrastructure (PRs by paths, issues by words in the title) |
| `fehler`, `wunsch` | type: bug, feature request (from the forms) |
| `prio:P0` … `prio:P3` | priority; crashes get `prio:P1` |
| `ungesichtet` | untriaged: no priority yet; disappears as soon as one is set |
| `braucht-info` | needs info: short bug report without steps; closed after 14 days without a reply (can be reopened at any time) |
| `in Arbeit` | in progress: claimed (`/claim`) |
| `geschuetzt` | protected: the PR changes a protected area |
| `good first issue`, `help wanted` | good starting points, help wanted |

Maintainers sort with a comment like `/triage bereich:kern P1 fehler -wunsch` (`P1` = `prio:P1`, `-` removes a label).

## Reporting bugs
The "Bug report" form asks for steps, version and images. What helps most is a small project (`.3mf`) or a command
sequence that shows the bug. Please do **not** report security vulnerabilities publicly; follow
[SECURITY.md](SECURITY.md) instead.

## License of your contributions
Formwerk is licensed under **MIT OR Apache-2.0**. By opening a PR you agree that your contribution is licensed under
the same two licenses (as section 5 of the Apache License provides). Please only submit what you are allowed to submit.

We follow the [Code of Conduct](CODE_OF_CONDUCT.md).
