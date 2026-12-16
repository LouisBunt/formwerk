---
name: formwerk-mitmachen
description: Contribute to Formwerk – as a worker, work off an issue or do a patrol round (WORKER.md), find and claim an issue, open a PR and get it through review and CI. Load for "Arbeite Issue #N ab" ("work off issue #N"), "Rundgang" (patrol round), "worker", "PR", "claim", "issue", "review", "CI red", "labels", "/triage", or when someone wants to contribute for the first time.
---

# Contributing: from issue to merged PR

**The procedure is in [WORKER.md](WORKER.md) – read it in full before you touch an issue.** There you find, step by
step, the real commands (check the situation and claim, set up, test first, verify, draft PR with a picture, CI and
review), the stop rules, the checklist before the PR, the patrol round for continuous operation, "remembering state" and
common mistakes. This page is only for looking things up: who does what and what the labels mean.
Humans read [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Who does what
- **Claim bot** (`scripts/claim/claim.js`, `.github/workflows/claim.yml`): `/claim` and `/unclaim` on the issue, label
  `in Arbeit` and the reply "Claimed by @…" (older claims read "Beansprucht von @…"); the issue is assigned
  where GitHub allows it. So who owns a claim shows in the assignment or in this reply – search for it: WORKER.md,
  step 1. A PR with `(#12)` in the title or `Fixes #12` in the text also claims the issue, even if the reference is
  only added later; if an open PR for it already exists, the **lower PR number** wins. The bot also understands
  `Closes`, `Resolves` and `Behebt`, but on merge GitHub closes the issue only with the English words – so use
  `Fixes #12`. A daily round releases claims: 72 h without a draft PR, 14 days without a push. Claims by maintainers
  never expire.
- **Triage bot** (`scripts/triage/`, `.github/workflows/triage.yml`): sets labels on new issues and PRs, asks for more
  details on short bug reports (`braucht-info`) and runs `/triage` for maintainers.
- **Protection bot** (`scripts/geschuetzt/`, `.github/workflows/geschuetzt.yml`): label `geschuetzt` and a notice when
  a PR changes `formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/` or `formwerk/src/kern2/protokoll.ts`.
- **CI** (`.github/workflows/ci.yml`): jobs "Bot tests", "Typecheck and unit tests (WASM)", "Build (vite)" and
  "E2E (Electron headless, WASM kernel)" – without the native kernel (`FORMWERK_OHNE_NATIV=1`), with more generous time
  limits (`FORMWERK_ZEITFAKTOR=3`). E2E red: the artifact `e2e-ergebnisse` contains Playwright traces
  (`npx playwright show-trace <trace.zip>`). More on tests: `skills/formwerk-tests/SKILL.md`.
- **CodeRabbit** (`.coderabbit.yaml`): automatic AI review of every PR, in English; it skips drafts. It gives hints, not
  a decision.
- **Maintainers** decide and merge.

## Labels
`bereich:*` (kern, skizze, werkzeuge, erzeuger, netz, datei, fern, ui, paket, tests, infra) is set by the triage bot
by paths or title words; `fehler` (bug), `wunsch` (feature request); `prio:P0`–`P3`; `ungesichtet` (untriaged) until
a priority is set; `braucht-info` waits for the reporter (14 days); `in Arbeit` (claim); `geschuetzt`;
`good first issue` and `help wanted` are good entry points. Maintainers: `/triage bereich:kern P1 fehler -wunsch`.
