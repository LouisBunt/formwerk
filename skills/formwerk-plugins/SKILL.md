---
name: formwerk-plugins
description: Write, change and contribute a cell plugin for Formwerk – a new parametric template (generator) as a folder under formwerk/plugins/ with plugin.json and plugin.js, or a change to a bundled plugin (Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand, Deko) – parameters, plan, build via the kernel API, tests in both kernels, registering as a bundled plugin, rules on provenance and printability. Load for "plugin", "cell plugin" (Zell-Plugin), "new template" (neue Vorlage), "new parameter" (neuer Parameter), "plugin.js", "fw.erzeuger", "formwerk.d.ts", "bundled" (mitgeliefert).
---

# Contributing a cell plugin

New templates (generators) come as a **cell plugin**: a folder `formwerk/plugins/<id>/` with `plugin.json` and
`plugin.js` – **one** ESM file without imports. It runs sandboxed in a cell (iframe + worker: no network, no files,
no DOM) and builds geometry only through the kernel API. **Read first:** `formwerk/plugins/formwerk.d.ts` – the types
are authoritative. The handbook for this is [`docs/plugin-guide.md`](../../docs/plugin-guide.md) (cell, lifecycle,
limits, distribution). Models: `plugins/stapelboxen/` (pattern for names and test: two kinds, `fragen`, stages, part
cache), `drehknopf/` (`normalisieren`, `auswahl`), `vase/` (smallest).
Vase, Gridfinity and Drehknopf used to be built in and keep the kind and command from back then (`ALT_ARTEN` in
`src/erzeuger/alt-arten.ts`, e.g. kind `vase`, command `erzeuger.vase`) – their names are no pattern for new ones.
Paths below are relative to `formwerk/`. To change an existing plugin: [see below](#changing-a-bundled-plugin).

## Plugin or command?
- **Plugin:** parameters produce new parts that stay editable (Shift+E). It needs nothing from the scene.
- **Command** (`formwerk-befehle`): works on the selection or existing objects, needs clicks on faces and edges, files,
  fonts or a panel of its own – none of that exists in a cell. Generators in `src/`: `formwerk-erzeuger`.
- If the kernel API lacks something (e.g. loft): an issue first – new kernel operations are a protected area.
- **Bundled or your own plugin?** A new plugin enters the repo only if a maintainer has agreed in the issue: it is then
  on everyone's shelf, and its names apply forever. Otherwise build it as your own plugin
  (Settings → Plugins → "Neues Plugin …" (New plugin …); "Teilen" (Share) yields a `.fwplugin`) and show it in the issue.

## From an empty folder to a plugin
0. **Draft first**, as a comment in the issue: id, kinds, parameters (key, start value, limits), parts with roles,
   print orientation, two sentences on the shape – these names apply forever after the merge. If the issue leaves only
   the shape open, you propose and build; if what a parameter means is missing, you ask (stop rule 3 of the worker
   instructions `skills/formwerk-mitmachen/WORKER.md`). Start small: one kind, few parameters; more kinds in PRs of their
   own.
1. **Id** = folder name = `id` in `plugin.json`: lowercase letters, digits, `-`; starts with a letter, no `-` at the
   end, no `--`, no `-` before a digit (also applies to every `art`). The kind names the part (like `stapelbox`,
   `haken`). The command is called `erzeuger.<id>.<art>` (up to 64 characters; `box-hoch` → `boxHoch`), in the project
   it is `<id>--<art>`. Taken: folders in `plugins/`, `EINGEBAUT` in `electron/plugin-regal.cjs`.
2. **`plugin.json`:** `id`, `name`, `version` (new: `"1.0.0"`), `api` (always `1`), `beschreibung`, optionally `autor`.
3. **`plugin.js`:** a comment at the top (what is produced, construction, sources of the dimensions), then the
   computation as pure functions with `export` (the test imports them; they do not know `fw` and report a refusal as
   `{ ok: false, fehler, feld }`), at the end the registration:
   ```js
   /** @param {import("../formwerk").Formwerk} fw */
   export default function (fw) {
     fw.erzeuger({
       art: "kiste", version: 1, name: "Kiste",
       parameter: { breite: fw.mm(80, { name: "Breite", min: 10, max: 500 }), wand: fw.mm(1.6, { min: 0.8, max: 10 }) },
       plan(p) { // rein, ohne Kern, nur Daten
         const r = kistePlanen(p); // { ok: true, plan, info } oder { ok: false, fehler, feld }
         if (!r.ok) throw fw.fehler(r.fehler, r.feld);
         return { plan: r.plan, info: r.info };
       },
       async bauen(plan, kern, o) { // nur kern.*; o.signal (Abbruch), o.stufe, o.fortschritt
         const koerper = await kern.quader({ ecke: plan.ecke, groesse: plan.groesse });
         return { teile: [{ rolle: "kiste", name: "Kiste", handle: koerper, druckOben: [0, 0, 1] }] };
       },
     });
   }
   ```
4. **Parameters:** `fw.mm`, `fw.grad`, `fw.anzahl` (integer), `fw.zahl` (unitless), `fw.schalter`, `fw.text`,
   `fw.wahl(start, werte)`. Numbers take `min`, `max`, `schritt`, `regler` and `auswahl` (fixed values as a choice next
   to the field), all take `name`, `abschnitt`, `versteckt`. The start value lies within `min`/`max`. Formwerk checks
   fixed limits; `plan` checks whatever depends on other values. Texts German, short, informal "du" form, numbers with a
   decimal comma.
5. **Required for a bundled plugin:** `katalog` (symbol, search terms, description up to 200 characters) and per kind
   `beispiele` – answers like `"breite=40"`, last `"fertig"` (done); with `ergebnis` and `erwartet` (`neu`, `volumen`,
   `min`, `max`, computed from the formula). Your test plays them back (Tests, point 3).
   **Optional:** `normalisieren(p)` adjusts values before every plan (a template sets its dimensions); applied twice it
   changes nothing more. `fragen(p)` adapts the dialog to the values: hide, limits, lock options – never new fields.
   With `stufen: true`, `bauen` builds only a fast hull when `o.stufe === "umriss"`, and `plan` reports
   `vorschau: "umriss"` when the body is too expensive for the preview. Also `hilfe` (procedure and hints for remote
   control), `masse` and `kopplung`.
6. **Result:** `teile`, each with its own `rolle` (stays the same across recomputations), `name`, `handle`, optionally
   `anordnung`, `druckOben`, `druckbar`; `info` (lines `{ name?, wert }` under the fields) and `hinweise` (short
   sentences for the message line). `kern.cache.teil(schluessel, bauen)` remembers bodies – the key names **all**
   dimensions. If `bauen` returns several parts (series, lids, tiles): `mehrteilVorschau: true`, otherwise the preview
   merges them with a boolean on every change.
   **Profile parts** (clip, hook, angle): extrude points as a closed polyline – `kern.kurve({ art:
   "polylinie", punkte, geschlossen: true })`, then `kern.hochziehen(kurve, breite, { richtung })` (`prismaBauen` in
   `plugins/drehknopf/`). With arcs: curves individually, then `kern.regionen(ebene, kurven)` – every closed area comes
   back individually (profile with a hole: ring and hole), so check the count (as in `plugins/vase/`). Always give
   `richtung`: without it the two kernels do not always choose the same one.
7. **Error with field:** wrong values → `throw fw.fehler("Text", "parameter")` – in `plan`, from the result of the pure
   function (example above). Just throw program errors; they appear with a line number under Settings → Plugins →
   Console.
8. **Looking at it** (a window, usually the human's job): `npm run dev` loads `plugins/` at start. Faster: Settings →
   Plugins → "Neues Plugin …" – in your own plugin folder, saving reloads immediately; afterwards put it in
   `plugins/<id>/` (for `version` the rule below applies, even where a comment in the template says "raise").

## Changing a bundled plugin
No new folder, no draft in the issue, no "registering". For a new parameter:
1. Add it in `parameter` and in the tables the plugin keeps itself (Vase: `VASE_VORGABEN`, `FELDER`). Its start value
   yields the previous shape (rule "Saved projects"); what depends on other values is rejected by `plan` with a field.
2. `plan` recomputes volume and bounding box in advance, `bauen` builds exactly that. `hilfe.ablauf` names the
   parameter, an entry in `beispiele` with `erwartet` shows it.
3. Tests: new cases in `scripts/<id>-test.ts` (pure, kernel build, command). Where a test counts or enumerates the
   fields (Vase: `scripts/vase-ui-test.tsx`, `e2e/vase.spec.ts`), you update it (worker instructions, step 3 point 4).
4. The `version` in `plugin.json` stays put: it appears verbatim in the tests and in saved objects. Whether it goes up
   is decided by the maintainer.
5. Verify: `npm run typecheck`, `npm run test:ci -- --nur=<id>,grenze,migration`, before the PR `npm run test:ci` (Vase,
   Gridfinity and Drehknopf also appear in other tests, e.g. `befehle-test`) and the plugin's spec:
   `npm run e2e -- e2e/<id>.spec.ts` (Deko, Lochwand, Stapelboxen: `e2e/plugins-mitgeliefert.spec.ts`).
6. `scripts/migration-test.ts` rebuilds Vase, Gridfinity and Drehknopf from old test projects and then compares their
   parameters key by key ("Parameter wie migriert", i.e. parameters as migrated). A new parameter belongs there with its
   start value in the expected values (worker instructions, step 3 point 4) – do not loosen the comparison. If you have
   not built the native kernel, say in the PR that you only tested with WASM.

## Rules
- **No imports:** no `import`, no `require`, exactly one `export default function (fw)` (`npm run test:grenze`).
- **Kernel only via the API:** `kern.*` from `formwerk.d.ts`. Handles (numbers of the bodies) are valid only in this one
  `bauen`; only data leaves the cell (no functions, classes, `Map`, `Date`).
- **Plan and build agree:** `plan` is pure (without the kernel) and computes in advance what is produced – dimensions,
  parts, info; `bauen` builds exactly that. What `beispiele[].erwartet` names (new objects, volume, bounding box) the
  build must hit.
- **Both kernels:** WASM and native kernel give the same result; every test also runs with `--kern=nativ`.
- **Saved projects:** objects are stored as `<id>--<art>` with their values in the project. **Never** rename or remove
  `id`, `art`, parameter keys and roles, do not narrow limits, do not delete choice values. A new parameter applies to
  old objects with its start value – which must yield the previous shape (e.g. option "off"). **Never** raise `version`
  in `fw.erzeuger` (the integer; new: 1): `migrieren` and `kurz` are in the types but do not run yet – old objects would
  then be read-only. `normalisieren` does not run on load: never reinterpret old values.
- **Cell limits** (`FRISTEN` in `src/plugins/leitung.ts`, `GRENZEN` in `vermittler.ts`, `BRUECKE_GRENZEN` in
  `bruecke.ts`): `plan` 5 s, `bauen` 60 s of its own compute time (kernel time does not count); per build 256 parts,
  4096 live bodies, 20,000 requests (64 at a time, 16 MB each); 100 parameters. Bundled plugins get more
  (`MITGELIEFERT_RAHMEN`).

## Provenance and legal
- **Design the geometry yourself.** Do not take over, copy or trace foreign models (STL, STEP, SCAD …).
- **Dimensions of other systems are facts** (grid, hole spacing, standard): allowed, with the source in the comment of
  `plugin.js` (standard, datasheet, own measurement). If a system's license forbids derived works, do not replicate it.
- **Trademarks only descriptively:** "fits …" in the description or hint, plus "no affiliation with …" (as in
  `plugins/lochwand/`). Never in the name of plugin, kind or command, no logo, no "official" or "original".
- **Code:** written yourself, or from a source with a free license (MIT, Apache-2.0, BSD) together with an entry in
  `formwerk/NOTICE`; nothing from GPL, LGPL or AGPL projects. Check what your AI agent delivers – you are the one
  submitting it.

## Printability
- **Printer-free:** no names of printers or slicer programs, no profiles or presets, no calibration terms in names,
  hints, info and description (pattern `VERBOTEN` in `scripts/druckerfrei-test.ts`). General words like "Slicer",
  "Stützen" (supports) or "Vasenmodus" (vase mode) are fine. `npm run test:druckerfrei` does not search `plugins/` – the
  rule applies anyway.
- **No build volume:** do not limit sizes because of a print bed; a tile parameter with a default splits large parts
  (`kachelBreite` in `plugins/lochwand/`). Clearance and fit are parameters with a start value.
- **The plan says what printing needs:** parts in print orientation on Z = 0, `druckOben` names the direction.
  Overhangs beyond 45° or walls that are too thin: adjust and say so in the hint, announce supports or reject with
  `fw.fehler` at the field.

## Tests (`scripts/<id>-test.ts`; model `stapelboxen-test.ts`, smaller `vase-test.ts` – there with the old names)
Without a switch the test computes with WASM, with `--kern=nativ` with the native kernel (needs `npm run build:kern`; CI
does not build it – if you have not built it, say so in the PR). At least:
1. **Pure:** import `plugin.js` and check the plan functions: expected values, limit values, every refusal with its
   field. The import needs the detour `(await import("../plugins/<id>/plugin.js" as string)) as { kistePlanen(p: unknown): … }` –
   the type check does not accept a `.js` file without types, so you write them out in the test.
   **Expected values independent of the plan** – formulas in the test only from the parameters, never copied from the
   plan or the result.
2. **Kernel build through the real cell:** `await zellenPluginLaden("<id>")` (`scripts/zellen-plugin.ts`; your own probe
   code: `zellenPluginAusCode`), then `erzeugerDef(zellenArt({ id: "<id>", mitgeliefert: true }, "<art>"))` – `erzeugerDef`
   from `src/erzeuger/registry.ts`, `zellenArt`, `zellenBefehlFuer` and `ZellPlan` from `src/plugins/bruecke.ts`.
   `def.plan(p)` returns `{ ok, plan }`: `plan` is the envelope `ZellPlan`, your plan is in `plan.roh`; the envelope goes
   to `def.bauen(kern, plan, { signal, cache, belegen })`. Per kind: valid, one body per part, volume and bounding box
   against the formula, roles, `druckOben`; refusals arrive with a field; aborting before the build claims nothing; with
   stages the outline; with part cache: other dimensions, other body; no underside beyond 45° except on the bed
   (`druckPruefen` in `stapelboxen-test.ts` is a local function: copy it, without the finger-hole exception).
3. **The real command:** play back every example from `beispiele` (number of objects, volume, bounding box), then change
   parameters (`erzeuger.bearbeiten`), save and load, undo – the scaffolding for this (`bedienen`, `warte`) is in
   `vase-test.ts`. Time limits only via `zeitGrenze(ms)` from `./zeitbudget.ts`, even where a model still compares
   fixed milliseconds (`formwerk-tests`).

`npm run typecheck` checks `src`, `scripts` and `e2e`, but not `plugins/*/plugin.js`: typos in `kern.*` calls are found
only by the test.

## Registering and submitting
- `package.json`: `"test:<id>": "node scripts/<id>-test.ts && node scripts/<id>-test.ts --kern=nativ"` and
  `npm run test:<id>` in the `test:alle` chain (with the other plugins) – `test:ci` reads them from there.
- E2E lists: `e2e/plugins-mitgeliefert.spec.ts` (`ERZEUGER`: one line per generator `{ plugin, suche, befehl, art, neu }`
  with command `erzeuger.<id>.<art>` and kind `<id>--<art>`), `e2e/plugin-regal.spec.ts` (`"mitgeliefert:<id>:an"` in the
  sorted list), `e2e/erstwahl.spec.ts` (list `gesehen`).
- `MANUAL.md` (the one in `formwerk/`): a sub-item under "Mitgeliefert" (Bundled) in the topmost "Neu in …" (New in …).
  `docs/plugin-guide.md` (repo root), section "Mitgelieferte Plugins" (Bundled plugins): one line in the table (id,
  content, kinds, commands). What stays open belongs in the issue. Package, shelf and first choice read the `plugins/`
  folder themselves.
- Along the way: `npm run test:ci -- --nur=<id>,grenze,plugin,regal,zelle,bruecke` (your test and the guards). Before
  the PR: `npm run typecheck`, `npm run test:ci` and
  `npm run e2e -- e2e/plugins-mitgeliefert.spec.ts e2e/plugin-regal.spec.ts e2e/erstwahl.spec.ts`.
- PR: one plugin per PR, `Ändert eine Vorgabe: nein` (purely additive). In the text: id, kinds, parameter keys and roles
  as a list (they apply forever after the merge), sources of the dimensions, what you checked yourself
  (`formwerk-mitmachen`) and a picture of the dialog and part – following step 5 of the worker instructions: temporarily
  two `screenshot` lines in `e2e/plugins-mitgeliefert.spec.ts`, with the dialog open and before `Control+z`.
