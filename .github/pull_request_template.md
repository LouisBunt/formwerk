<!-- Title: which part of Formwerk changes and what users can now see or do – understandable without the chat, the issue or the code. -->

## Change

What is it about, in simple words: what it does and for whom. Then the problem and the new behavior.
Issue: Fixes #

<!-- Keep "Fixes" (or "Closes"/"Resolves"): only these keywords make GitHub close the issue on merge. -->

Changes a default: no

<!-- Required line. Replace "no" if something changes that users get without doing anything themselves (default value,
key, setting, what a command normally does, what a saved project produces):
Changes a default: yes – <what>, the old behavior stays available via <setting> -->

## Checked

What did you run, and with what result? For geometry, expected and actual values (volume, bounding box).

- [ ] `npm run typecheck`
- [ ] `npm run test:ci`, the full run – last line: …
- [ ] the affected E2E spec (`npm run e2e -- e2e/<x>.spec.ts`) if the UI or workflows change – the whole suite runs in CI
- [ ] with the native kernel (`npm run test:alle`) – if built

Already red without this change: none

<!-- Required line. Everything must be green except stages that are also red without this change. Then replace "none",
for each stage with its name and the cross-check on main (command, result), for example:
Already red without this change: installer-test – equally red on main with `npm run test:ci -- --nur=installer` -->

## Screenshots or video (for anything visible)

Image or short video here in the PR description, recorded yourself on a small example, ideally before/after.
A file in the diff doesn't count. No visible change: leave this out.

## Notes

- Protected areas (`formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`, `formwerk/src/kern2/protokoll.ts`): agreed in …
- Made with an AI agent? What did you check yourself?
