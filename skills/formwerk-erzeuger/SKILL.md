---
name: formwerk-erzeuger
description: Change a built-in Formwerk generator (Gehäuse, Scharnier, Bajonett, Magnettaschen, Inlay, Text, Stempel, Eurorack, Grundkörper) or work on the generator framework – ErzeugerDef, pure plan, build against the kernel, questions and slider panel, registration, migration, tests. New templates come as cell plugins – load formwerk-plugins for that. Load for "Erzeuger" (generator), "Generator", "parametric" (parametrisch), "Umschalt+E" (Shift+E), "ErzeugerDef", "erzeuger.setzen", "Gehäuse" (housing/enclosure).
---

# Generators (Erzeuger)

A generator builds one or more parts from parameters and stays editable (Shift+E, remote `erzeuger.setzen`).

## First: plugin or built-in?
- **New template = cell plugin.** Since 1.2, new generators are created as a folder `formwerk/plugins/<id>/`
  (`plugin.json` and `plugin.js` without imports, sandboxed in a cell). Guide: [`formwerk-plugins`](../formwerk-plugins/SKILL.md).
  It also applies to Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand and Deko – those are already cell plugins.
- **This guide** is for the generators that still live in `formwerk/src/` and for the framework behind them. A new
  built-in generator exists only after agreement in the issue – when the plugin interface cannot yet do something
  (lists, references to faces, selection, files, fonts).

## What is built in (paths relative to `formwerk/`)
- **Prepared as plugins**, will move into cells later: `src/erzeuger/gehaeuse/` (`parameter.ts`, `plan.ts`,
  `bauen.ts`, `befehl.ts`), `bajonett/`, `magnet/`, `scharnier/`, `inlay/`. Each registers with **one** call:
  `registriere({ id, name, erzeuger: [DEF], befehle: [{ katalog, ausfuehrung: erzeugerAusfuehrung(DEF), skript }] })`
  from `src/api/plugin.ts` (optionally with `taste`), listed in `MITGELIEFERT` (`src/plugins/mitgeliefert.ts`).
  Catalog, script help and key come from this registration, not from `katalog.ts`, `skript.ts` or `tasten.ts`. They
  import from the core only via `src/api/` (`npm run test:grenze`, table `PLUGINS` in `scripts/grenze-test.ts`).
- **Core:** Grundkörper (`src/erzeuger/grundkoerper.ts`), Rezept (`src/erzeuger/rezept/`), Text (`src/text/`), Stempel
  (`src/stempel/`), Eurorack (`src/werkzeuge/eurorack.ts`). They register with `erzeugerAnmelden` in their own
  registration function (called in `src/app/start.tsx`); their commands are ordinary commands (`formwerk-befehle`).
- **Framework** (`src/erzeuger/`): `typen.ts` (contract), `registry.ts` (registry; when an object is read-only),
  `ablauf.ts` (`erzeugerAusfuehrung`: preview, one history step, editing, "last"), `stufen.ts` (preview stages),
  `satz.ts` (set, pair, series), `param.ts` (list parameters), `alt-arten.ts` (kinds that have moved out into plugins).
- A new built-in generator (after agreement) follows `gehaeuse/` and needs entries in `MITGELIEFERT`, in `PLUGINS`
  (`scripts/grenze-test.ts`), in `EINGEBAUT` (`electron/plugin-regal.cjs`), in the list of templates in
  `scripts/befehle-test.ts` and, if its command is to run in recipes, in `REZEPT_BEFEHLE` (`src/rezepte/auswerten.ts`).

## Contract (`src/erzeuger/typen.ts`)
`ErzeugerDef<P, Plan>`: `art` (letters, digits, `-`; stored in the project), `version` (integer ≥ 1), `befehl`
(command id), `name`, `schema` (zod, the whole parameter set), `vorgaben()`, `plan(p)` – **pure, without the kernel**,
returns `{ ok: true, plan, info?, hinweise? }` or `{ ok: false, fehler, feld? }` –, `bauen(kern, plan, o)` →
`{ teile, info, hinweise }`. Every new kernel handle that does not come from `o.cache` goes through `o.belegen(h)`.
Optional: `fragen(p)` (fields and groups for the panel), `normalisieren`, `masse`, `kopplung`, `mehrteilVorschau`,
`rollen`, `migrieren`.

## Changing without breaking old projects
- Never rename `art`, command id, parameter keys and roles of the parts: projects, keys, recipes and scripts find them
  through these.
- If what parameters mean changes: raise `version` **and** supply `migrieren(alt, von)` – otherwise an object of the
  older version is read-only (`registry.ts`). If only a parameter is added, it gets a default in the schema
  (`.default(…)`) that yields the previous form.
- For generators that have moved out (Vase, Gridfinity, Drehknopf), the old migrations stay in the core:
  `ALT_MIGRATIONEN` in `src/daten/migration.ts`, their kinds in `ALT_ARTEN` (`src/erzeuger/alt-arten.ts`).
- Build only through kernel protocol v2 (`src/kern2/protokoll.ts`). New kernel operations only after agreement
  (protected area, both kernels).

## Panel
No component of your own is needed: fields from `fragen()` with `ort: "seite"` and `art: "regler"` are shown by the
general `src/app/ui/ReglerPanel.tsx`. Field ids become `data-testid="feld-<id>"`. Only style tokens
(`formwerk-oberflaeche`).

## Tests
- Per generator `scripts/<name>-test.ts` (`gehaeuse-test.ts`, `scharnier-test.ts` …): plan expected values
  **analytical**, build against the kernel (volume, bounding box, body count, valid), the script-help examples through
  the real command; where it exists, the second run with `--kern=nativ` (`formwerk-tests`). New cases go into the
  existing file.
- Panel: SSR test `scripts/<name>-ui-test.tsx` (`bajonett-ui-test.tsx`, `scharnier-ui-test.tsx`); flow through the UI:
  `e2e/<name>.spec.ts`.
- Framework: `npm run test:erzeuger` (`scripts/erzeuger-test.ts`, pilot `probequader`), `test:migration` (old projects),
  `test:befehle` (exact list of the templates in `scripts/befehle-test.ts`), `test:grenze`, `test:plugins`
  (registration; `EINGEBAUT` in `electron/plugin-regal.cjs` names exactly the built-in plugins).
