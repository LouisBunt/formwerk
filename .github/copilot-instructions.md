# Formwerk – Hinweise für GitHub Copilot

Die verbindliche Anleitung für alle KI-Agenten steht in [AGENTS.md](../AGENTS.md) – lies sie zuerst und halte dich an
ihre harten Regeln. Die Anleitungen je Arbeitsart liegen in [skills/](../skills/); wer ein Issue abarbeitet, liest
[skills/formwerk-mitmachen/WORKER.md](../skills/formwerk-mitmachen/WORKER.md) ganz.

Das Wichtigste in Kürze: deutsche Bezeichner, Texte und Commits; TypeScript nur *strip-only* (Importe mit `.ts`, kein
`enum`); geschützte Bereiche (`formwerk/src/loeser/`, `drittanbieter/skizzenloeser/`, `native/`,
`formwerk/src/kern2/protokoll.ts`) nur nach Absprache; vor jedem Commit `npm run typecheck` und die Tests des Bereichs.

_English: AGENTS.md is binding for every AI agent. Read it first; identifiers, UI texts and commit messages stay German._
