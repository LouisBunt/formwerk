---
name: formwerk-fern
description: Extend Formwerk's remote control – JSON-RPC over a Unix socket (remote protocol 3), methods in the renderer and main process, FAEHIGKEITEN sync between protokoll.ts and methoden.cjs, formwerk-cli, MCP tools and help topics. Load for "Fern" (remote), "MCP", "formwerk-cli", "new method" (neue Methode), "new MCP tool" (neues MCP-Werkzeug), "help topic" (Hilfe-Thema).
---

# Remote control and MCP

Flow: MCP tool (`src/fern/mcp.ts`) or `formwerk-cli` (`scripts/formwerk-cli.ts`, `src/fern/client.ts`) →
JSON-RPC over `$XDG_RUNTIME_DIR/formwerk/fern.sock` (`electron/fern/server.cjs`, mode 0600 only, no network) →
method in the main process (`mainMethoden` in `electron/fernsteuerung.cjs`) or in the renderer (`methodeAnmelden` in
`src/fern/verteiler.ts`, implemented in `src/fern/methoden-*.ts`, registered in `src/app/fernsteuerung.ts`).
How remote control behaves from the outside (setup, shorthand, live mode, protocol, error codes) is described in the
handbook [`docs/remote-control.md`](../../docs/remote-control.md); this page says how to extend the code.

## Protocol rules (remote protocol v3, `FERN_PROTOKOLL = 3`)
- **Only additive:** new methods and error codes yes; **never** rename or renumber methods, error numbers (`FEHLER`)
  and required fields, or add required ones.
- A new **optional** parameter on an existing method needs an entry `"methode.param"` in `FAEHIGKEITEN` – in
  `src/fern/protokoll.ts` **and** `electron/fern/methoden.cjs`, same order – plus `FAEHIGKEIT_PARAMS` in
  `src/fern/abgleich.ts`. This is how clients learn via `hallo` what the app can do.
- Whoever changes a value or field name on the wire (even just renames it) raises `FERN_PROTOKOLL` in both files; the
  server rejects clients with a different number on `hallo` with `version`.
- The tables in both files are mirrors (`METHODEN`, `FEHLER`, time limits, `schlange` = `aendert`, `datei`).

## New method
1. `METHODEN` entry in `src/fern/protokoll.ts` (`ziel`, `aendert`, `zeitlimitMs`, `maxZeitlimitMs`, `wirkung`) and in
   `electron/fern/methoden.cjs` (`eintrag(…)`).
2. `PARAMS[m]` as `z.strictObject` and `FernErgebnisse[m]` (otherwise `npm run typecheck` fails).
3. Implement with `methodeAnmelden` (renderer) or in `mainMethoden` (main process). Methods that change things go
   through commands and write a history step; the human's input at the window takes precedence (busy → wait, never
   force).
4. Extend the fixed method list in `scripts/fern-server-test.mjs`.
5. Optionally a CLI subcommand in `scripts/formwerk-cli.ts` and short output in `src/fern/ausgabe.ts`.

## New MCP tool
- `WerkzeugDef` in `werkzeugeBauen()` (`src/fern/mcp.ts`): `name: "formwerk_x"`, `titel`, `klasse`
  (`lesen | ansicht | auswahl | aendern | datei | einstellung`), `text`, `eingabe` (zod), `ausgabe` (schema from
  `src/fern/ergebnisse.ts`), `grenze` (bytes), `fuehren(args, a)` → `a.rufen(methode, params)`.
- Enter it in `WERKZEUG_METHODEN` (`src/fern/abgleich.ts`); `fern-ausgabe-test` counts the tools and keeps a fixed
  `KLASSE` table – adjust both.
- Keep tools few and coarse: prefer a field on an existing tool over a new one.

## Help topics
`THEMEN` and `THEMA_ZWECK` in `src/fern/hilfe-themen.ts`, text in `src/fern/hilfe/<thema>.md` (loaded via
`src/fern/hilfe.ts`, delivered via `formwerk_hilfe`). Topics may only name existing tools (test).

## Tests
`npm run test:fern-protokoll` (mirror of both tables, FAEHIGKEITEN, PARAMS), `test:fern-server` (socket, permissions,
method list), `test:fern-befehle`, `test:fern-client` (CLI and stdio MCP), `test:fern-ausgabe` (tools, schemas against
real results), `test:fern-stapel`, `test:fern-messen`, `test:live`. To try it out: `npm run fern -- status`.
