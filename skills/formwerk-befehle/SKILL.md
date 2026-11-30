---
name: formwerk-befehle
description: Create or change a Formwerk command – registry and catalog, execution in the command frame, key, context bar, tabs, script help for terminal/MCP and the tests for it. Load for "new command" (neuer Befehl), "tool" (Werkzeug), "assign a key" (Taste belegen), "context bar" (Kontextleiste), "befehle.liste", "script help" (Skript-Hilfe).
---

# New command

Every action in Formwerk is a **command** with an id (`bereich.name`, German, e.g. `koerper.hochziehen`). Mouse click,
key, command search, `formwerk-cli` and MCP all go through the same command – never build a second execution path.

## 1. Describe (registry and catalog)
- Type `Befehl` in `formwerk/src/befehle/register.ts`. Required: `id`, `name`, `suchbegriffe` (German **and** English,
  as in other CAD programs), `gruppe` (`Gruppe`), `typ` (`"baustein"` creates something new, `"werkzeug"` works on the
  selection), `kategorie` (must match the `typ`, see `KATEGORIEN`), `symbol`, `beschreibung`.
  Optional: `kontext` (`{ rang, wenn: KontextLage[] }` → context bar, at most `KONTEXT_MAX` = 9), `alltag`
  (everyday name; otherwise taken from `ALLTAG` in `alltag.ts`), `braucht`, `skript`, `parameterSchema` (zod), `intern`.
- Entry in `katalogAnmelden()` in `src/befehle/katalog.ts`: `B({ id: …, typ: …, kategorie: …, … })` or an imported
  `X_KATALOG`. `befehlAnmelden` throws on a duplicate id and on a wrong `typ`/`kategorie`.

## 2. Execute (command frame)
- `type Ausfuehrung = (k: Kontext) => Promise<void>` from `src/befehle/rahmen.ts`. `k.frage(anforderung)` asks for
  points, numbers, choices (fields `Feld` with `art` zahl/text/schalter/regler/datei); `k.uebernehmen(name, neu)` writes
  **exactly one** undo step; `k.ablehnen(grund)` aborts with a message; `k.kern` computes (kernel protocol v2).
- Module in `src/werkzeuge/` with a registration function, e.g.:
  ```ts
  let angemeldet = false;
  export function fuellenAnmelden() { if (angemeldet) return; angemeldet = true; ausfuehrungSetzen("koerper.fuellen", fuellen); }
  ```
  Called in `src/app/start.tsx` **after** `katalogAnmelden()`. Without an execution the search shows "kommt bald"
  (coming soon) and remote control reports `nicht_gebaut`.
- Decimal comma: read numbers through `zahlLesen` from `rahmen.ts`. Texts in German, address the user informally (du).

## 3. Key, bars, help
- Key: `b("taste", "id", ebene)` in `STANDARD` in `src/befehle/tasten.ts` (`"global" | "ansicht" | "befehl"`); no
  conflicts (`tasten-test`).
- Tabs at the top/left: every tool ends up in exactly one section of `REITER` in `src/app/ui/leisten.ts`
  (via `kategorie` or `ids`).
- Script help: entry `"id": SkriptHilfe` in `BESTAND` in `src/befehle/skript.ts` – `ablauf` (the questions in order),
  `beispiele` with `erwartet` (`min`/`max` of the bounding box; curves: `regionen`), or `fern: false` with
  `stattdessen`. The examples really run against the WASM kernel in the test.

## 4. Remote control
Nothing extra: `befehle.liste` (`src/fern/methoden-szene.ts`) reads the registry; `formwerk_befehle`/`formwerk_befehl`
(MCP) and `formwerk-cli befehl <id>` see the command immediately. `intern: true` hides it.

## 5. Tests
- `npm run test:befehle` (tasten, vorschau, befehle, rahmen): `befehle-test` keeps **exact lists** – building blocks
  ("exactly Grundkörper and Vorlagen") and context tools per `KontextLage`; enter the new command there. At the end,
  real commands run up to the first question – register a new module there too ("Neue Werkzeug-Module hier mit
  anmelden", i.e. register new tool modules here).
- `npm run test:fern-befehle`: every built command has script help, the examples produce the expected bounding box.
- `npm run test:hilfe`: name and short description for the tooltip. A separate unit test for the geometry in
  `scripts/<bereich>-test.ts` (see `formwerk-tests`), E2E only for the flow through the UI.
