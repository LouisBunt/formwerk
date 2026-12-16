# Formwerk: Instructions for GitHub Copilot

The binding guide for every AI agent is in [AGENTS.md](../AGENTS.md) – read it first and follow its hard rules. The
task-specific guides live in [skills/](../skills/); when working on an issue or patrol round, read
[skills/formwerk-mitmachen/WORKER.md](../skills/formwerk-mitmachen/WORKER.md) in full.

In short: German code identifiers, English commit messages and PRs (the app UI is bilingual, English/German); TypeScript is
*strip-only* (imports end in `.ts`, no `enum`); protected areas (`formwerk/src/loeser/`,
`drittanbieter/skizzenloeser/`, `native/`, `formwerk/src/kern2/protokoll.ts`) only after agreement with a maintainer;
run `npm run typecheck` and the area's tests before every commit.
