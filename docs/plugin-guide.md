<!-- The headings of this guide are anchors: comments in the code refer to docs/plugin-guide.md#…
     If you rename a heading, update those references too (git grep -n "docs/plugin-guide.md"). -->

# Plugins

In Formwerk, parametric templates come as plugins, and anyone can write their own. This guide explains what a plugin
is, how Formwerk isolates it, how it is structured and how it runs, which limits apply, and how to test, distribute,
and contribute one.

The code is authoritative. The types in [`formwerk/plugins/formwerk.d.ts`](../formwerk/plugins/formwerk.d.ts) describe
the `api: 1` interface field by field; the steps for working on a bundled plugin are in
[`skills/formwerk-plugins/SKILL.md`](../skills/formwerk-plugins/SKILL.md). Paths are relative to the repo root.

**Contents:**
[What a plugin is](#what-a-plugin-is) ·
[Getting started](#getting-started) ·
[Structure of a plugin](#structure-of-a-plugin) ·
[The cell](#the-cell) ·
[Lifecycle](#lifecycle) ·
[Namespace](#namespace) ·
[Limits](#limits) ·
[Tests](#tests) ·
[Distribution](#distribution) ·
[Bundled plugins](#bundled-plugins) ·
[Old projects and missing plugins](#old-projects-and-missing-plugins) ·
[What stays in the core](#what-stays-in-the-core) ·
[Provenance and legal](#provenance-and-legal) ·
[Printability](#printability) ·
[Contributing a plugin](#contributing-a-plugin)

## What a plugin is

A plugin is a folder with two files:

- `plugin.json` – the profile: id, name, version, interface, description.
- `plugin.js` – a single ES module file without `import` and `require`. Its default export registers one or more
  **generators** at startup.

A generator is a parametric template: from the values in the dialog it builds parts that stay editable. It appears in
search and the ribbon, shows a preview after every input, Enter commits the parts as a single undo step, and Shift+E
reopens it later with the object's values. Remote control (terminal and MCP, see
[remote-control.md](remote-control.md)) knows a plugin's generators just like built-in ones.

For sharing, the same folder as a zip is a **package** with the extension `.fwplugin`. There is no store and no account:
a package comes from somewhere, is dragged into the window or double-clicked, and is installed after a confirmation
prompt. Formwerk never downloads a plugin by itself.

Every plugin – including every bundled one – runs in its own isolated **cell**. From Formwerk it sees only the `fw`
object and, while it is building, the core. It cannot reach the network, files, or programs on the computer.

### Plugin or command

- **Plugin:** New parts that stay editable are created from parameters. It needs nothing from the scene.
- **Command:** It works on the selection or on existing objects, needs clicks on faces and edges, files, fonts, or a
  panel of its own. A cell has none of that; such tools are built as a command in the program
  ([`skills/formwerk-befehle`](../skills/formwerk-befehle/SKILL.md)).
- If the core lacks an operation your plugin needs, open an issue first. New core operations are a protected area
  ([CONTRIBUTING.md](../CONTRIBUTING.md#protected-areas)).

## Getting started

1. **Settings → Plugins → “New plugin …”**, type a name, “Create”.
2. Formwerk derives the id from the name (“Meine Kiste” → `meine-kiste`), creates `~/Formwerk/Plugins/<id>/` with
   `plugin.json` and `plugin.js` from the template ([`formwerk/electron/vorlage/plugin.js`](../formwerk/electron/vorlage/plugin.js):
   a box with three dimensions), and places `formwerk.d.ts` next to the plugin folders. The plugin is loaded at once
   and appears in the catalog; the file manager shows `plugin.js`.
3. Open `plugin.js` in your own editor. The template begins with `// @ts-check` and pulls in the types via JSDoc: an
   editor with TypeScript support shows typos as you write.
4. **Saving reloads.** If only what the functions compute changes, Formwerk swaps the code in the running cell: an open
   dialog stays open and rebuilds its preview with the new code. If a generator's description changes (types,
   parameters, texts, examples) or the name or version in `plugin.json` changes, Formwerk reloads the plugin
   completely – if a command is running, only after it ends.
5. Errors appear with a line number under Settings → Plugins → **Console** ([Errors and console](#errors-and-console)).
6. **“Share …”** saves the plugin as `.fwplugin` ([Packages](#packages)).

A bundled plugin in the repo is the same code in a different place. `npm run dev` loads `formwerk/plugins/` at startup
but does not watch the folder. Development is quicker in your own plugin folder; afterward the plugin moves to
`formwerk/plugins/<id>/`.

## Structure of a plugin

### plugin.json

```json
{
  "id": "kiste",
  "name": "Kiste",
  "version": "1.0.0",
  "api": 1,
  "beschreibung": "Offene Kisten mit Wand und Boden",
  "autor": "Beispiel"
}
```

| Field | Required | Rule |
|---|---|---|
| `id` | yes | equal to the folder name; lowercase letters, digits, and `-`; starts with a letter; at most 57 characters; no `-` at the end, no `--`, no digit directly after `-`; no device name such as `nul` or `con` |
| `name` | yes | at most 80 characters |
| `version` | – | version number such as `1.2.0`, at most 40 characters; if missing, `0.0.0` applies |
| `api` | yes | always `1` |
| `beschreibung` | – | at most 300 characters |
| `autor` | – | at most 80 characters |

- Name, description, and author appear in the install dialog. For that reason Formwerk rejects line breaks, control,
  format, and direction characters in them, as well as unusual or doubled spaces, invisibly drawn characters, and
  stacks of more than two combining characters. Unknown fields are dropped.
- The ids of the bundled plugins and of the still built-in ones (`bajonett`, `gehaeuse`, `inlay`, `magnet`,
  `scharnier`) are taken.
- The version is recorded on every object built. A new bundled plugin starts at `1.0.0` (Gridfinity is at `2.0.0`),
  “New plugin” at `0.1.0`.

### plugin.js

- **One file without imports:** no `import`, no `require`. For `formwerk/plugins/` the guard `npm run test:grenze`
  checks this.
- **Exactly one default export** `export default function (fw) { … }`. Formwerk calls it once when the cell starts;
  `fw.erzeuger` accepts registrations only during that call.
- **Types via JSDoc:** `/** @param {import("../formwerk").Formwerk} fw */` – the path points to `formwerk.d.ts` next
  to the plugin folders.
- **Pure computation as separate, exported functions.** They do not know `fw`, and the test imports them directly.
- **Only plain data leaves the cell** – description, plan, result, and core requests: numbers, strings, booleans,
  `null`, lists, and plain objects. No functions, classes, symbols, `Map`, or `Date`.
- **A comment at the top:** what is created, how it is built, and where the dimensions come from
  ([Provenance and legal](#provenance-and-legal)).
- **Units:** lengths in mm, angles in degrees, Z points up, the ground plane is Z = 0 (`fw.bett`).

Models under `formwerk/plugins/`: `vase` is the smallest, `stapelboxen` is the pattern for names and tests (two types,
dialog by values, preview levels, part cache), and `drehknopf` shows `normalisieren` and numbers with `auswahl`. Vase,
Gridfinity, and Drehknopf carry names from the time when they were built in ([Legacy types](#legacy-types)) – they are
not a pattern for new work.

### Example: Kiste

```js
// @ts-check
// Box – open, with wall and floor, centered on the origin at Z = 0. All dimensions chosen freely.
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {{ breite: number, tiefe: number, hoehe: number, wand: number }} KisteWerte */
/** @typedef {{ ok: true, plan: KisteWerte, innen: number[] } | { ok: false, fehler: string, feld: string }} KisteRechnung */

const zahl = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 2 });

/**
 * Pure, without kernel and without fw (the test imports it): check the values and work out in advance what will be built.
 * @param {KisteWerte} p
 * @returns {KisteRechnung}
 */
export function kistePlanen(p) {
  if (2 * p.wand >= Math.min(p.breite, p.tiefe)) return { ok: false, fehler: "Die Wand ist zu dick für Breite und Tiefe", feld: "wand" };
  if (p.wand >= p.hoehe) return { ok: false, fehler: "Der Boden ist so dick wie die Kiste hoch", feld: "wand" };
  return { ok: true, plan: { ...p }, innen: [p.breite - 2 * p.wand, p.tiefe - 2 * p.wand, p.hoehe - p.wand] };
}

/** @param {Formwerk} fw */
export default function (fw) {
  fw.erzeuger({
    art: "kiste", // never rename – saved projects find their objects by this type
    version: 1, // bleibt 1 (siehe „Gespeicherte Werte“)
    name: "Kiste",
    parameter: {
      breite: fw.mm(80, { name: "Breite", min: 10, max: 500 }),
      tiefe: fw.mm(60, { name: "Tiefe", min: 10, max: 500 }),
      hoehe: fw.mm(40, { name: "Höhe", min: 5, max: 500 }),
      wand: fw.mm(1.6, { name: "Wand", min: 0.8, max: 10, schritt: 0.2 }),
    },
    katalog: { symbol: "▭", suchbegriffe: ["kiste", "box"], beschreibung: "Offene Kiste mit Wand und Boden" },
    masse: { x: { param: "breite" }, y: { param: "tiefe" }, z: { param: "hoehe" } },
    beispiele: [
      {
        antworten: ["breite=40", "tiefe=30", "hoehe=20", "wand=2", "fertig"],
        ergebnis: "Kiste 40 × 30 × 20 mm mit 2 mm Wand",
        erwartet: { neu: 1, volumen: 40 * 30 * 20 - 36 * 26 * 18, min: [-20, -15, 0], max: [20, 15, 20] },
      },
    ],
    plan(p) {
      const r = kistePlanen(/** @type {KisteWerte} */ (p));
      if (!r.ok) throw fw.fehler(r.fehler, r.feld);
      return { plan: r.plan, info: [{ name: "Innen", wert: `${zahl(r.innen[0])} × ${zahl(r.innen[1])} × ${zahl(r.innen[2])} mm` }] };
    },
    async bauen(plan, kern) {
      const { breite: b, tiefe: t, hoehe: h, wand: w } = /** @type {KisteWerte} */ (plan);
      const aussen = await kern.quader({ ecke: [-b / 2, -t / 2, 0], groesse: [b, t, h] });
      const innen = await kern.quader({ ecke: [w - b / 2, w - t / 2, w], groesse: [b - 2 * w, t - 2 * w, h] });
      const kiste = await kern.abziehen(aussen, innen);
      return { teile: [{ rolle: "kiste", name: "Kiste", handle: kiste, druckOben: [0, 0, 1] }] };
    },
  });
}
```

- `kistePlanen` is pure and exported; the test checks it without the core, using expected values from its own formulas.
- `plan` rejects wrong values with `fw.fehler(text, feld)` and computes ahead what `bauen` builds.
- `bauen` works only through `kern`. The part lies in print orientation on Z = 0, `druckOben` names the direction.
- `beispiele` are answer sequences as in remote control, with check values that the plugin's test plays back.

## The cell

### Isolation

A cell is an invisible `iframe` with `sandbox="allow-scripts"`, containing a worker in which the plugin runs
(`formwerk/electron/zelle.cjs`, `formwerk/electron/zelle/`).

- **A separate host for each custom plugin:** `app://zelle-<id>/`. This gives the cell its own renderer process and,
  through the sandbox, an opaque origin – without browser storage and without a preload script.
- **One shared host for the bundled plugins:** `app://zelle--mitgeliefert/`. They therefore share one process (which
  saves memory); each one still runs in its own `iframe` with its own worker and opaque origin. A custom plugin never
  enters this process – a plugin id never begins with “-”.
- **Security policy as an HTTP header** that a plugin cannot shake off (unlike a `<meta>` tag):

  ```text
  sandbox allow-scripts; default-src 'none'; script-src app://zelle-<id> blob:; worker-src blob:;
  frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors app://bundle
  ```

  For the bundled plugins, the shared host follows `script-src`.

- **Plugin code never lives on a cell host.** The cell page loads only its two fixed scripts and never evaluates plugin
  code. Formwerk passes the code as text into the worker, which loads it via `import()` from a `blob:` address.
- **Guards in the main process,** for every window and every frame:
  - content is loaded only from `app:`, `blob:`, and `data:` (in the development start, also from the development
    server) – no network;
  - permissions exist only for the app's main frame (writing to the clipboard, fullscreen), never for a cell, and no
    devices;
  - no downloads, no new windows, no `<webview>`;
  - a frame loads a cell page exactly once – if it reloads or navigates away, the cell is dead, not escaped;
  - WebRTC only through a proxy, so that nothing bypasses the network filter.
- **The app cannot be framed:** its pages (`app://bundle`) send `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- **No path to the main process:** the main process answers IPC requests only from the main frame of the app page.

### Components

| Component | File | Job |
|---|---|---|
| Cell page | `formwerk/electron/zelle/zelle.js` | starts the worker, ends it on instruction, and answers heartbeats |
| Runtime | `formwerk/electron/zelle/laufzeit.js` | runs in the worker, loads the plugin, hands it `fw` and, for each build, the core; it belongs to the plugin – trust only begins on the other side of the port |
| Host (Wirt) | `formwerk/src/plugins/wirt.ts` | keeps one cell alive per plugin, restarts it after failures, and replaces a dead page with a fresh frame |
| Line (Leitung) | `formwerk/src/plugins/leitung.ts` | the end of the port on Formwerk's side: checks every message, calls `plan`, `fragen`, `normalisieren`, and `bauen` with a time limit, and checks the results |
| Broker (Vermittler) | `formwerk/src/plugins/vermittler.ts` | one per build: lets through only permitted core requests that use its own handles and plain data, and releases everything at the end that is not in the result |
| Bridge (Brücke) | `formwerk/src/plugins/bruecke.ts` | turns the description into an ordinary generator: schema, fields, dialog, catalog entry, script help |
| Shelf (Regal) | `formwerk/electron/plugin-regal.cjs`, `formwerk/src/plugins/regal.ts` | reads, checks, installs, and switches plugins and starts the session's cells |

The port to the core never leaves the host. A plugin reaches the core only through the broker of the running build, and
the generator frame (`formwerk/src/erzeuger/ablauf.ts`) sees no difference from a built-in generator.

### What a plugin cannot do

- reach the network, files, programs, devices, and windows;
- use the DOM, browser storage (localStorage, IndexedDB …), `eval`, `new Function`, or WebAssembly;
- see the scene: it knows only the values of its parameters and, while it builds, its own bodies;
- show a user interface of its own: the fields are created from `parameter`, and Formwerk shows a plugin's texts only
  as text;
- request further permissions: `plugin.json` has no field for that.

## Lifecycle

1. **Loading.** At startup, Formwerk reads the enabled plugins and starts them one after another in the background,
   each in its own cell. A plugin that does not start is listed with the reason in the console and does not hold up the
   others; for a hanging one, startup waits at most 15 s.
2. **Registering.** The default export calls `fw.erzeuger({…})` once per generator. The runtime sends the descriptions
   as data; the bridge checks every value and builds the schema, fields, catalog entry, and script help from them.
3. **Dialog.** After every answer, Formwerk calls `normalisieren(p)`, then `plan(p)` and, in the same call,
   `fragen(p)`, then `bauen(plan, kern, o)` for the preview.
4. **Committing.** Enter commits the parts to the scene as one undo step; Esc discards the preview. Every object
   carries the generator's type, version, and values and the entry `plugin { id, name, version }`.
5. **Editing.** Shift+E (“Edit generator”, “Change parameters” in the properties) opens the dialog with the object's
   values; “Maße am Objekt” changes the parameters via `masse`.

### Loading and registering

- `fw.erzeuger(d)` accepts registrations only while the default export is running – each type once per plugin.
- Formwerk waits at most 10 s for the registration. If it fails – wrong description, duplicate type, a command that is
  too long –, nothing of the plugin is registered afterward, and its cell is terminated.
- Every generator becomes a command `erzeuger.<pluginId>.<art>` ([Namespace](#namespace)) with an entry in search and
  the ribbon. The plugins' commands come after those of the core.
- For plugins that are not bundled, the plugin name is a search term. If a generator has the same name as an already
  registered command, the plugin name follows it (“Vase · Vase (Kopie)”).
- A generator gets a default key (`taste`) only if it is free; otherwise it stays reachable through search and the
  ribbon. Custom keys from the settings always take precedence.

### Describing a generator

| Field | Required | Purpose |
|---|---|---|
| `art` | yes | name of the type: begins with a lowercase letter, then lowercase letters, digits, and `-` (not at the end, not doubled, no digit directly after `-`), at most 48 characters – [Namespace](#namespace) |
| `version` | yes | integer from 1 – stays 1 ([Stored values](#stored-values)) |
| `name` | yes | name in the catalog and dialog, at most 60 characters |
| `parameter` | yes | the fields ([Parameters](#parameters)) |
| `bauen(plan, kern, o)` | yes | builds the parts ([Building](#building)) |
| `plan(p)` | – | checks the values and computes ahead, without the core; if missing, `bauen` receives the values |
| `fragen(p)` | – | adapts the dialog to the values ([Adapting the dialog to the values](#adapting-the-dialog-to-the-values)) |
| `normalisieren(p)` | – | aligns values before Formwerk plans ([Normalizing](#normalizing)) |
| `hinweis` | – | fixed text above the fields, at most 200 characters |
| `info` | – | fixed lines `{ name?, wert }` below the fields; what `plan` computes is added |
| `katalog` | – | entry in search and the ribbon: `symbol` (up to 2 characters), `kategorie` (`"vorlagen"` or `"grundkoerper"`), `suchbegriffe`, `beschreibung` (up to 200 characters) |
| `taste` | – | desired keyboard shortcut such as `"k"` or `"Umschalt+g"` |
| `masse` | – | “Maße am Objekt”: per axis of the local hull `{ param, faktor?, schritt? }` – the parameter changes by Δ · faktor |
| `kopplung` | – | a choice sets other parameters: `{ wahl: { wert: { parameter: wert } } }` |
| `mehrteilVorschau` | – | preview as a list of individual parts instead of one body ([Preview and levels](#preview-and-levels)) |
| `stufen` | – | preview levels ([Preview and levels](#preview-and-levels)) |
| `hilfe` | – | `{ ablauf?, hinweise? }` for remote control; without `ablauf`, Formwerk writes it from the parameters |
| `beispiele` | – | answer sequences `{ antworten, ergebnis, erwartet? }` – answers like `"breite=40"`, ending with `"fertig"`; `erwartet` names new objects (`neu`), `volumen` in mm³, and the hull (`min`, `max`) |
| `kurz(p)`, `migrieren(alt, von)` | – | appear in the types, but Formwerk does not call them yet |

### Parameters

| Function | Value | Field |
|---|---|---|
| `fw.mm(start, o)` | length | number field with “mm” |
| `fw.grad(start, o)` | angle | number field with “°” |
| `fw.anzahl(start, o)` | integer | number field with “×”, step 1 |
| `fw.zahl(start, o)` | number without unit | number field |
| `fw.schalter(start, o)` | on or off | switch; with `taste` a choice on/off in the bar |
| `fw.text(start, o)` | text | text field, `max` at most 1000 characters |
| `fw.wahl(start, werte, o)` | one of the values | choice group; `werte` are strings or `{ wert, name?, hinweis? }` |

- **For all:** `name` (display name, up to 60 characters), `abschnitt` (heading in the right column), `ort`
  (`"leiste"` = command bar, `"seite"` = right column), `versteckt` (never in the dialog; the value comes through
  remote control or from `normalisieren` – for example a marker of which template applied last).
- **For numbers:** `min`, `max`, `schritt`, `regler` (slider instead of a field, needs `min` and `max`), `platzhalter`,
  `einheit: false`, `startwert` (shows “◇ Initial value” to reset) and `auswahl`: 1 to 20 fixed values as a choice of
  the same name next to the field, e.g. a fit “tighter”, “snug”, “looser”.
- **Shortcut keys:** `taste` is a lowercase letter and switches a choice, a switch, or a number with `auswahl` to the next
  value. Formwerk rejects duplicate keys, and keys it needs during a command, at registration.
- **Defaults for `ort`:** numbers go in the bar; sliders, texts, choices, and switches go on the right; switches with a
  key go in the bar.
- **Parameter keys** begin with a letter and consist of letters, digits, and `_`, at most 64 characters.
- The initial value lies between `min` and `max`. Formwerk checks fixed limits; `plan` checks whatever depends on other
  values.
- Lists as parameters do not exist for plugins yet.
- Texts are German, short, and in the informal “du” form, with numbers using a decimal comma.

### Normalizing

`normalisieren(p)` aligns values before Formwerk plans: a template sets its dimensions when switched, one dimension
follows another. It receives all values – those of the object including the new input – and returns the changed ones,
all or nothing; Formwerk checks the result against the parameters and rejects keys that are not parameters.

- It runs in the dialog, through remote control, and for “Maße am Objekt”, **not** when loading stored objects.
- It must be idempotent: aligned values, aligned again, no longer change.
- For templates, a hidden parameter that names the most recently applied template works well: typed values then stay
  until a different template is chosen.
- `fw.fehler(text, feld)` rejects the input as in `plan`.
- If the plugin reloads while a dialog is open, Formwerk aligns the values with the new code once more and plans again;
  Enter commits only what was shown after that.

### Plan

`plan(p)` checks the values and computes ahead everything that works without the core. It is pure: no core, no side
effects, only data in and out.

```js
plan(p) {
  if (2 * p.wand >= p.breite) throw fw.fehler("Die Wand ist zu dick", "wand");
  const faecher = Math.min(p.faecher, 12);
  return {
    plan: { ...p, faecher },                                   // was bauen bekommt
    info: [{ name: "Innen", wert: "76,8 × 56,8 mm" }],         // Zeilen unter den Feldern
    hinweise: faecher < p.faecher ? ["Fächer auf 12 begrenzt"] : [],
  };
}
```

- `plan` is what `bauen` receives – data only.
- `info` are lines below the fields (computed dimensions …); `hinweise` are short sentences that appear in the message
  line after committing.
- `vorschau: "umriss"` reports that the full body is too expensive for an automatic preview (only with `stufen`).
- Plan and build agree: what `plan` states about dimensions, parts, and volume, and what `beispiele[].erwartet` says, is
  what `bauen` really builds.
- What follows from other values, `plan` may adjust and mention in the note; what cannot work is rejected.

### Adapting the dialog to the values

`fragen(p)` adapts the dialog to exactly these values. It never returns new fields, only changes to the described ones:

```js
fragen(p) {
  return {
    hinweis: "Schiebedeckel ab 2 mm Wand",                     // statt des festen hinweis
    verstecken: p.magnete === "aus" ? ["magnetTiefe"] : [],    // parameters that don't apply right now
    felder: { faecher: { max: 12, platzhalter: "max 12" } },   // nur Zahlen: name, einheit, min, max, schritt, platzhalter
    optionen: { deckel: { schiebe: { gesperrt: p.wand < 2, hinweis: "braucht 2 mm Wand" } } }, // name, hinweis, gesperrt, versteckt
    info: [{ name: "Fächer", wert: "3 × 2" }],
  };
}
```

- `optionen` applies to choices, to switches with a key (values `"true"` and `"false"`), and to numbers with `auswahl`.
  The selected option always stays visible.
- The schema and fixed limits do not change; `plan` still checks whatever depends on the values.
- `fragen` runs after `plan` in the same call. For objects in the scene (properties, value chips), Formwerk also calls
  it on its own.
- It is pure and fast and returns only plain data: at most 32 levels deep and at most 65,536 characters as JSON.
  Formwerk rejects unknown keys, parameters, or values and writes the reason to the console.

### Building

`bauen(plan, kern, o)` builds the parts – only through `kern`. Every method is an asynchronous request to Formwerk;
handles (numbers of bodies, curves, and regions) are valid only during this one call.

| Method | Purpose |
|---|---|
| `quader`, `zylinder`, `kugel`, `kegel` | primitives |
| `kurve(def)` | line, polyline, circle, arc through three points, spline |
| `regionen(ebene, kurven)` | closed regions from curves in a plane – each comes back individually |
| `hochziehen(profil, hoehe, { richtung })`, `drehen(profil, achse, { winkel, start })` | body from a region |
| `vereinen`, `abziehen`, `schneiden` | Boolean operation with one or more tools |
| `einbacken(handle, matrix)` | new shape with the placement baked in (copies, rotations) |
| `fase`, `rundung` | edges as tags or `{ ebene, hoehe }`: all edges that lie entirely in this plane |
| `schale(koerper, offen, dicke, richtung)` | shell inward (default) or outward |
| `info(handle)` | volume, area, hull, validity, faces and edges |
| `messen(a, b)`, `netz(handle, qualitaet)` | measure distance, triangle mesh |
| `freigeben(handles)` | release intermediate bodies early |
| `werkzeug(w)` | tool as data: `quader`, `zylinder`, `kegel`, `prisma`, `rundquader`, `achteck` |
| `cache.teil`, `cache.werkzeug` | [Part cache](#part-cache) |
| `anfrage(art, daten)` | raw request following the core protocol, if something is missing above |

- **Raw requests** exist only for `primitiv`, `kurve`, `regionen`, `hochziehen`, `boolean`, `rundung`, `fase`,
  `einbacken`, `info`, `huelle`, `messen`, `tessellieren`, `drehen`, `flaechenVersetzen`, `schale`, `freigeben`, and
  `status`. Everything else – reading and writing, import and export, cleanup, backup – the broker rejects with
  `nicht_unterstuetzt`.
- **Only your own bodies:** a request may name only handles that were created in this build or come from the part
  cache.
- **Always give `richtung`** when you extrude: without it, the two cores do not always choose the same one.
- **`regionen` returns each closed region individually** (a profile with a hole: ring and hole). Check the count.
- **Both cores:** the WASM core and the native core must produce the same result.

`o` brings three things:

- `o.signal` – if the user cancels or Formwerk rebuilds, it is triggered; after that, every core request fails with
  `abgebrochen`.
- `o.stufe` – `"voll"` or, only with `stufen`, `"umriss"`.
- `o.fortschritt(anteil, text?)` – progress from 0 to 1, at most one message per 100 ms; from 0.4 s of build time it
  appears briefly in the message line.

The result is `{ teile, info?, hinweise? }` with at least one part:

| Field of a part | Meaning |
|---|---|
| `rolle` | stays the same across recalculations, unique within the result (e.g. `"deckel"`) |
| `name` | name of the object |
| `handle` | the body; several parts may name the same one (identical tiles), including one from the part cache |
| `anordnung` | placement in the scene as a 4×4 matrix, column-major, 16 numbers (default: identity matrix); `fw.verschiebung([x, y, z])` helps |
| `druckOben` | which direction is up when printing |
| `druckbar` | default `true` |

Bodies that do not appear in the result are released by Formwerk after the call – even if the plugin crashes, hangs, or
is canceled.

### Preview and levels

- Without further specification, the preview shows the full body. If `bauen` returns several parts (series, lid, tiles),
  `mehrteilVorschau: true` belongs with it; the preview then shows the parts individually.
- With `stufen: true`, `bauen` can quickly deliver a hull when `o.stufe === "umriss"`, such as a box. If `plan` also
  reports `vorschau: "umriss"`, the preview shows only the outline until the user presses V (“Calculate bodies”). In the
  WASM core, it shows the outline first even without this report.
- Enter and remote control always build in full; an outline never enters the scene.
- Levels need at least one parameter. The parameter name `vorschau` and the V key are then taken.

### Part cache

`kern.cache.teil(schluessel, bauen)` remembers bodies for the duration of a command: same key, same body – even across
many previews and without a new core call. If the entry is missing, the cache calls `bauen()` and adopts the body.
`kern.cache.werkzeug(w)` does the same for a tool.

- **The key names every dimension** that determines the body. If one is missing, the next preview fetches an old body,
  and Enter would commit wrong geometry.
- Bodies from the cache belong to the cache: as input and as part of the result, yes; releasing, no. Such a body cannot
  be filed under a second key; a copy via `einbacken` works.
- A key is a string of 1 to 4096 characters. Formwerk prefixes plugin, code revision, and type: plugins and types never
  get in each other's way, and after a reload the new code rebuilds its parts.
- `cache.werkzeug` builds large tools (long point lists) without a cache; they then belong to the build.

### Errors and console

| What | How | Where it appears |
|---|---|---|
| Wrong values | `throw fw.fehler(text, feld)` | as a rejection in the dialog, with `feld` at the parameter; without a location in `plugin.js`, not in the console |
| Program errors | simply throw | in the info line and remote control with the location (“… (plugin.js:42)”), in the console with up to 10 locations (“plugin.js:42:7 in bauen”) |
| Core rejection | arrives as an `Error` with `code`: `ungueltige_eingabe`, `nicht_gefunden`, `geometrie_fehlgeschlagen`, `nicht_unterstuetzt`, `kern_abgestuerzt` | like a program error, with the location that made the request; for bundled plugins in the message without a location, in the console with one |
| Cancellation | after `o.signal`, every core request fails with `abgebrochen` | nowhere – a cancellation is not an error |
| Syntax errors | – | in the console, usually without a line number – `// @ts-check` and the editor find them sooner |

The **console** is under Settings → Plugins in the plugin's row (“Console (n)”): for each plugin the last 50 entries –
start, failure, plan, build, worker –, newest first, with “Clear”. Cancellations, rejections at a field, and
`fw.fehler` do not count.

### Time limits and restart

- **Compute time per call:** `plan`, `fragen`, and `normalisieren` 5 s each, `bauen` 60 s. The time the core computes
  for the plugin does not count. No call lasts longer than 15 min in total (bundled: 60 min).
- **Cancellation:** after `o.signal`, the cell must end the call within 3 s – with a result or an error.
- **Failure:** if a plugin misses a time limit, does not acknowledge a cancellation, or floods the port
  ([Limits](#limits)), Formwerk terminates the worker and names the reason in the console. The next call restarts it –
  at most six starts per minute, the first one included; after that the plugin counts as failed.
- **Dead cell:** before a restart, the host checks whether the cell page answers a heartbeat within 1.5 s; otherwise it
  replaces it with a fresh frame.

## Namespace

A plugin names its types briefly; Formwerk keeps them in the plugin's namespace:

| | Form | Example (`kisten-bau` + `box-hoch`) |
|---|---|---|
| Type in the project | `<plugin-id>--<art>` | `kisten-bau--box-hoch` |
| Command | `erzeuger.<pluginId>.<art>`, hyphens become capital letters | `erzeuger.kistenBau.boxHoch` |

- `--` never occurs in ids and types, and neither does a digit directly after `-` (otherwise “kiste-2” and “kiste2”
  would collapse into one in the command). The mapping is therefore unambiguous: two plugins never get in each other's
  way, and no type of a plugin hits a built-in one – a type `kugel` in a plugin is not the primitive `kugel`.
- The command identifier has at most 64 characters; id and type must fit into it together. “New plugin” therefore
  derives ids of at most 32 characters.
- A “Copy to edit” has its own id and thus its own types: it runs alongside the original, whose objects stay with the
  original.
- Only the types of formerly built-in generators keep their old name without a namespace in their bundled plugin
  ([Legacy types](#legacy-types)).
- Never rename the id, types, parameter keys, and roles: saved projects find their objects through them.

## Limits

Formwerk checks every message from the cell as if it came from a stranger. Bundled plugins ship with Formwerk and get
larger quantities and a longer cap; the time limits for compute time apply equally to all.

**Files and packages**

| What | Limit |
|---|---|
| `plugin.json` | 64 KiB |
| `plugin.js` | 8 MiB |
| Enclosure (license, readme) | 256 KiB per file |
| `.fwplugin` | 16 MiB, at most 64 entries |
| Plugins in the plugin folder | 200 |

**Registration**

| What | Limit |
|---|---|
| Generators per plugin | 64; the whole registration at most 262,144 characters as JSON |
| Type · command identifier · name | 48 · 64 · 60 characters |
| Parameters per generator | 100, key up to 64 characters |
| Choice | 1 to 50 values, each up to 64 characters |
| Selection of a number | 1 to 20 values |
| Text parameter | 1000 characters |
| `hinweis` · fixed `info` | 200 characters · 20 lines |
| `hilfe.ablauf`, `hilfe.hinweise` | 10 texts each, up to 1000 characters |
| `beispiele` | 10, each up to 50 answers |
| `katalog` | symbol 2 characters, 20 search terms, description 200 characters |

**Answers from the cell**

| What | Limit |
|---|---|
| `info` from plan and build | 64 lines, value up to 500 characters |
| `hinweise` | 32, each up to 500 characters |
| `fragen(p)` | 65,536 characters as JSON, 32 levels |
| `normalisieren(p)` | 524,288 characters as JSON |
| Parts of a build | 256 (bundled 4096); role up to 80, name up to 200 characters |

**Per build**

| What | Limit |
|---|---|
| handles held at the same time, including from the part cache | 4096 (bundled 65,536) |
| Core requests | 20,000 (bundled 400,000) |
| open requests at the same time | 64 |
| one request | 16 MiB (estimated), 200,000 values, 32 levels |
| Cache keys | 4096 characters; all keys of a build together 8,388,608 characters |
| Points of a prism | 3 to 10,000 |

**Time**

| What | Limit |
|---|---|
| `plan`, `fragen`, `normalisieren` | 5 s own compute time |
| `bauen` | 60 s own compute time, core time does not count |
| one call in total | 15 min (bundled 60 min) |
| Acknowledge cancellation | 3 s |
| Start of a cell | load page 10 s, page response 5 s, worker 3 s, registration 10 s |
| Heartbeat | 1.5 s |
| Starts | 6 per minute |

**Flood**

| What | Limit |
|---|---|
| invalid messages | 1000 in a row |
| Messages per call | 100,000 |
| Progress messages per call | 5000 |

Formwerk sets no limit of its own on a cell's memory. Every custom plugin runs in its own process, and the bundled ones
together in one; what the cells use is measured by `formwerk/e2e/messung-plugins.spec.ts` (only with
`FORMWERK_MESSUNG=1`). A disabled plugin does not start a cell.

## Tests

Every bundled plugin has a test `formwerk/scripts/<id>-test.ts`; the npm commands run in the `formwerk/` folder.
Without a switch, the test computes with the WASM core, with `--kern=nativ` with the native core (needs
`npm run build:kern`; CI does not build it). The model is `formwerk/scripts/stapelboxen-test.ts`, the smaller one
`vase-test.ts`. A test checks at least:

1. **Pure:** import `plugin.js` and check the plan functions – expected values, limit values, every rejection with a
   field. The expected values come from formulas in the test, never copied from the plan or the result. The type check
   does not accept a `.js` file without types, hence the detour (`mein-plugin` stands for your plugin's id):

   ```ts
   const K = (await import("../plugins/mein-plugin/plugin.js" as string)) as { kistePlanen(p: unknown): { ok: boolean } };
   ```

2. **Build through the real cell:** `zellenPluginLaden("<id>")` from `formwerk/scripts/zellen-plugin.ts` loads the
   plugin the same way as the app – runtime, line, broker, and bridge – only without `iframe` and worker. For your own
   trial code there is `zellenPluginAusCode({ id, name, code })`.

   ```ts
   const entladen = await zellenPluginLaden("mein-plugin");
   const def = erzeugerDef(zellenArt({ id: "mein-plugin", mitgeliefert: true }, "kiste"))!; // „mein-plugin--kiste“
   const r = await def.plan({ breite: 40, tiefe: 30, hoehe: 20, wand: 2 });
   if (!r.ok) throw new Error(r.fehler);                                          // Absage: { ok: false, fehler, feld? }
   const roh = (r.plan as ZellPlan).roh;                                           // was plan(p) des Plugins lieferte
   const cache = new Werkzeugbau(kern, { lebend: () => [] }).sitzung();           // Teil-Cache des Laufs
   const bau = await def.bauen(kern, r.plan, { signal: new AbortController().signal, cache, belegen: () => {} });
   entladen();                                                                     // abmelden, Zelle beenden
   ```

   `erzeugerDef` comes from `formwerk/src/erzeuger/registry.ts`, `zellenArt` and `ZellPlan` from
   `formwerk/src/plugins/bruecke.ts`, `Werkzeugbau` from `formwerk/src/werkzeuge/werkzeugbau.ts`. `def.plan` returns the
   plan in the envelope `ZellPlan`; the plugin's plan is in `roh`, and the whole envelope goes to `def.bauen`.

   For each type: valid body for each part, volume and hull against the formula, roles, `druckOben`, no underside
   beyond 45° except on the bed; rejections arrive with a field; a cancellation before the build claims nothing; with
   levels, the outline; with part cache: different dimensions, different body.
3. **The real command:** play back every example from `beispiele` (number of objects, volume, hull), then change
   parameters, save and load, undo. The scaffolding for this is in `vase-test.ts`.

- Time limits only via `zeitGrenze(ms)` from `formwerk/scripts/zeitbudget.ts`.
- `npm run typecheck` checks `formwerk/src`, `formwerk/scripts`, and `formwerk/e2e`, but not
  `formwerk/plugins/*/plugin.js`: typos in `kern.*` calls are found only by the test.
- `package.json` contains `"test:<id>": "node scripts/<id>-test.ts && node scripts/<id>-test.ts --kern=nativ"`, and
  `npm run test:<id>` hooks into `test:alle`; `npm run test:ci` reads the chain from there.
- In between: `npm run test:ci -- --nur=<id>,grenze,plugin,regal,zelle,bruecke` – your test and the guards.
- The components themselves are tested by `npm run test:zelle`, `test:bruecke`, `test:plugins`, and `test:grenze`; the
  cell in the real window is tested by the E2E specs `zelle`, `bruecke`, `plugin-regal`, `autoren`, and `erstwahl`.
- E2E runs get their own plugin folder via `FORMWERK_PLUGINS`; the variable applies only in test mode and in the
  invisible instance of remote control.

## Distribution

### Plugin folder

- **Custom plugins** live in `~/Formwerk/Plugins/<id>/`. Formwerk creates the folder at startup; putting a plugin in it
  is enough. Formwerk watches it: a newly added folder loads immediately, a saved `plugin.js` or `plugin.json` reloads.
  If the system does not allow watching, a change takes effect only at the next start.
- **Bundled** ones live in the package under `<resources>/plugins/<id>/`, in the development start under
  `formwerk/plugins/<id>/`. If a custom plugin has the same id, the bundled one wins; the other is listed as invalid on
  the shelf.
- The folder name is the id. Hidden folders, links, and renamed old versions (`<id>.alt-…`) do not count; a folder whose
  name fails only the rules for ids is listed on the shelf as broken, with the reason.
- Formwerk reads only regular files, never through a link.
- Formwerk places `formwerk.d.ts` next to the plugin folders when creating and copying, always in the state of this
  version.
- An [invisible instance](remote-control.md#invisible-instance) of remote control uses the same plugin folder and the
  same on/off states, but watches nothing and shows no first-run selection.

### Packages

A `.fwplugin` is the plugin folder as a zip – the files in the root or in exactly one folder above it.

- Read are `plugin.json` and `plugin.js` (both required) and, as enclosures, `LIESMICH.md`, `README.md`, `LICENSE`,
  `LICENSE.md`, `LICENSE.txt`, `LIZENZ.md`, or `LIZENZ.txt`. Everything else stays in the package. Including a license
  file is worthwhile: it travels along.
- Only stored or deflate-compressed, no Zip64, no encryption. Size and CRC of every entry are checked, extraction is
  capped; names with `..`, `\`, a leading `/`, or a null character are rejected by Formwerk.
- Only these fixed file names are written, never a path from the zip.
- **“Share …”** (Settings → Plugins, for custom plugins) packs `plugin.json`, `plugin.js`, and existing enclosures under
  `<id>/`, with deflate, UTF-8 names, and a fixed time: identical files yield the same package. Before saving, Formwerk
  reads the package back once.

### Installing

- **Ways:** drag a package into the window; double-click it in the file manager (the setup and the system package
  register the file type `application/x-formwerk-plugin`); call `formwerk paket.fwplugin`, even while the app is
  running; or Settings → Plugins → “Install …”.
- **Confirmation:** a dialog names the name, version, author, description, target folder, and the beginning of the
  SHA-256 checksum, and says that the plugin runs isolated. If the package replaces an installed plugin, Formwerk asks
  separately and names custom files in the old folder.
- **Nothing is lost:** the new version is created in a hidden intermediate folder and then renamed. The previous folder
  goes to the trash as `<id>.alt-<time>` – if that is not possible, it stays renamed next to the plugins. Leftovers of
  an aborted installation are cleaned up at the next start.
- **Immediately there:** a new plugin is on and loads without a restart. If it replaces a loaded plugin while a command
  is running, it loads only afterward; during a command, Formwerk does not accept dropped files.
- The ids of bundled and still built-in plugins are reserved: a copy needs its own id.
- Installing and switching run one after another, never two at once. Through remote control, plugins can be neither
  installed nor switched nor removed.

### Shelf

Settings → Plugins (also File → Plugins … and the command search “Plugins”) shows the plugin folder with “Show” and
“Install …”, below it one row per plugin with version, author, origin, the number of its objects in the scene, and its
state: on, off, broken, or does not start, each with the reason.

| Button | For | Effect |
|---|---|---|
| Switch on/off | all valid ones | takes effect immediately; switching off never happens under a running command; off means: missing from search and the ribbon, its objects stay but are read-only |
| “Console (n)” | plugins with entries | [Errors and console](#errors-and-console) |
| “Copy to edit” | all valid ones, including bundled | own copy with id `<id>-kopie` and name “… (Kopie)” in the plugin folder, code unchanged |
| “Code” | custom | highlights `plugin.js` in the file manager – Formwerk never opens or runs the file |
| “Folder” | custom | shows the plugin's folder |
| “Share …” | custom | saves a `.fwplugin` ([Packages](#packages)) |
| “Remove …” | custom | after confirmation the folder goes to the trash renamed (if that is not possible, it stays renamed in the plugin folder); custom keys of its commands lapse; objects stay, read-only |
| “New plugin …” | – | [Getting started](#getting-started) |

Bundled plugins can only be switched off. The still built-in generators are listed grayed out below; they are always
on. Formwerk remembers whether a plugin is on in `plugins.json` in the app's user folder (`aus` and `gesehen`); if the
file is missing or broken, all are on.

### First-run selection

If an update brings a new bundled plugin, Formwerk shows, after the introduction and before the start window, a
checklist of the bundled plugins that have not yet been up for choice. On the very first start there is no list: the
welcome step switches all bundled plugins on. The default is what is on; Enter and Esc accept it. What is off is
missing from search and the ribbon; parts it has already built stay but are read-only. This can be changed at any time
on the shelf. In test mode the list appears only with `FORMWERK_ERSTWAHL=1`.

## Bundled plugins

Bundled means: the plugin lives in the repo under `formwerk/plugins/<id>/` and ships in the package (only
`plugin.json` and `plugin.js`, plus `formwerk.d.ts`). It runs like any other in a cell of its own (own `iframe` and
worker), only the process is shared with the other bundled ones ([Isolation](#isolation)), with larger quantities and a
longer cap ([Limits](#limits)); core rejections appear for it without a location in `plugin.js`, as with a built-in
command. If the folder is missing from the package or unreadable, Formwerk takes the bundled plugins from its own
bundle. In the plain browser (`npm run web`) there are no cells and thus no cell plugins.

| Id | Contents | Types in the project | Commands |
|---|---|---|---|
| `vase` | vase as a smooth turned profile, a solid body for vase mode | `vase` | `erzeuger.vase` |
| `gridfinity` | containers and baseplates on the 42 mm grid | `gridfinity-behaelter`, `gridfinity-grundplatte` | `gridfinity.behaelter` (Shift+G), `gridfinity.grundplatte` |
| `drehknopf` | knobs for potentiometers and rotary encoders, also as a series | `drehknopf` | `bauteile.drehknopf` (K) |
| `stapelboxen` | stackable box and shelf bin; compartment dividers from a compartment's inner dimensions | `stapelboxen--stapelbox`, `stapelboxen--einsatz` | `erzeuger.stapelboxen.stapelbox`, `erzeuger.stapelboxen.einsatz` |
| `lochwand` | pegboard panels (slot grid, 38 mm square, 1-inch round, French cleat) and holders | `lochwand--platte`, `lochwand--haken`, `lochwand--becher`, `lochwand--ablage` | `erzeuger.lochwand.platte`, `.haken`, `.becher`, `.ablage` |
| `deko` | snowflake, star, Christmas ornament, lampshade, hurricane lantern, planter | `deko--schneeflocke`, `deko--stern`, `deko--christbaumschmuck`, `deko--lampenschirm`, `deko--windlicht`, `deko--uebertopf` | `erzeuger.deko.<art>` |
| `kabelclip` | open cable clip for adhesive or screw mounting | `kabelclip--kabelclip` | `erzeuger.kabelclip.kabelclip` |

A new bundled plugin gets a row here. Package, shelf, and first-run selection read the folder `formwerk/plugins/`
themselves; what else has to be entered (test chain, E2E lists) is in the [skill](../skills/formwerk-plugins/SKILL.md).

## Old projects and missing plugins

### Missing plugins

If a plugin is off, removed, or never installed, its objects stay in the project:

- The body stays visible, measurable, and exportable; only editing through the generator is locked: “Plugin ‘Vase’ is
  missing – read-only”. When saving, the generator's data stays unchanged.
- The properties offer the matching way out: “… enable” (the plugin is only off), “… install …” (it is not there), or
  “Open plugins” (it is there but does not start – the reason is on the shelf). There is no automatic download.
- An object with a plugin entry is recalculated only by exactly that plugin – not by any other and not by a built-in
  generator under the same type.
- A type without a plugin entry that this Formwerk version does not know counts as “created with a newer Formwerk
  version” and is likewise read-only.
- Custom keys for commands of a missing plugin block nothing.

### Stored values

An object stores type, version, and the values of its parameters. It follows that:

- Never rename or remove `id`, `art`, parameter keys, and roles; do not narrow limits, do not strike values of a choice,
  do not reinterpret existing values.
- A new parameter needs an initial value that yields the previous shape (such as a new option “off”). If a stored
  object lacks the key, it gets this initial value.
- A generator's `version` stays put, so for new generators 1. An object with a higher version than the generator is
  read-only, and one with a lower version would need `migrieren` – Formwerk does not call that for plugins yet.
- `normalisieren` does not run on loading: old values come back as they were stored.
- New code does not recalculate existing objects by itself. That happens only when someone edits an object and changes
  a value in doing so.

### Legacy types

Vase, Gridfinity, and Drehknopf used to be built in. Projects from that time carry their types without a plugin entry.
The table `ALT_ARTEN` (`formwerk/src/erzeuger/alt-arten.ts`) assigns them to their plugin anyway:

- The types `vase`, `gridfinity-behaelter`, `gridfinity-grundplatte`, and `drehknopf` stay without a namespace and are
  reserved – no other plugin gets them.
- The old command identifiers stay (`gridfinity.behaelter`, `gridfinity.grundplatte`, `bauteile.drehknopf`), so that keys,
  “last used”, recipes, and scripts keep finding them.
- If the plugin is missing, the table says which one is missing and what the generator is called.
- Gridfinity and Drehknopf have version 2. Their conversion from version 1 lives in the core (`ALT_MIGRATIONEN` in
  `formwerk/src/daten/migration.ts`) and runs when a project is opened – even without the plugin.

For new plugins this table is no route: their types always live in the [Namespace](#namespace).

## What stays in the core

- **Modeling and checking:** primitives, hole, cutout, sketch, transforming, measuring, collisions, import and export,
  the STL splitter.
- **The generator frame:** dialog, preview, preview levels, committing, undo, editing, and “Maße am Objekt”
  (`formwerk/src/erzeuger/`) – the same for built-in generators and plugins.
- **Remote control and recipes:** terminal, MCP, and the evaluation of recipes.
- **Old conversions** of earlier generator versions ([Legacy types](#legacy-types)).
- **Plugin management:** cell, host, line, broker, bridge, and shelf ([Components](#components)).
- **Still built-in generators:** Bajonett, Gehäuse, Inlay, Magnet, and Scharnier live as TypeScript in
  `formwerk/src/erzeuger/`, register through `formwerk/src/plugins/mitgeliefert.ts`, and are always on. New generators
  are created as a cell plugin, not there.

The still built-in generators get from the core only what the facade `formwerk/src/api/` offers – pure re-exports. The
guard `formwerk/scripts/grenze-test.ts` (`npm run test:grenze`) holds the boundary (paths relative to `formwerk/`):

1. A file of a built-in generator imports only files of the same generator, `src/api/`, and `zod`.
2. The core imports no file of a generator. The only exception is the list `src/plugins/mitgeliefert.ts`, and only
   `src/app/start.tsx` imports this list.
3. `src/api/` contains only re-exports; every name appears once, and at least one generator needs it.
4. Every folder under `src/erzeuger/` belongs to exactly one generator or to the core (`rezept`).
5. Every cell plugin under `plugins/` has a `plugin.json` with the folder's id, a name, and `api: 1`, and a `plugin.js`
   without imports with `export default function`.
6. Every module under `src/` is reachable from an entry point – no dead code.

## Provenance and legal

These rules apply to every bundled plugin; for custom ones they are a good guideline.

- **Design the geometry yourself.** Do not take over, rebuild, or trace other people's models (STL, STEP, SCAD …).
- **Dimensions of other systems are facts** – grid, hole spacing, standard. They are allowed, with the source in the
  comment of `plugin.js`: standard, datasheet, or your own measurement. If a system's license forbids derivative works,
  it is not rebuilt.
- **Trademarks only descriptively:** a manufacturer's trademarks and product names appear as “fits …” in the description
  or note, together with “no affiliation with …” – never in the name of a plugin, type, or command, no logo, no
  “official” or “original”. The name of an open system or format (Gridfinity, Eurorack) may appear in the name.
- **Code:** written yourself or from a source with a free license (MIT, Apache-2.0, BSD) together with an entry in
  [`formwerk/NOTICE`](../formwerk/NOTICE); nothing from GPL, LGPL, or AGPL projects. Whoever submits stands behind the
  code, however it came about.

## Printability

- **Printer-neutral:** no names of printers or slicer programs, no profiles or presets, and no calibration terms in
  names, notes, info, and description. General words such as “slicer”, “supports”, or “vase mode” are fine.
  `npm run test:druckerfrei` does not search `formwerk/plugins/` – the rule applies anyway.
- **No build volume:** do not limit sizes because of a print bed. Large parts are split by a tile parameter with a
  default (like `kachelBreite` in `lochwand`). Clearance and fit are parameters with an initial value.
- **The plan says what the print needs:** parts lie in print orientation on Z = 0, `druckOben` names the direction. The
  plan adjusts overhangs beyond 45° or walls that are too thin and says so in the note; it announces supports or
  rejects at the field with `fw.fehler`.

## Contributing a plugin

- **First as a custom plugin:** build it in your plugin folder, share it as `.fwplugin`, and show it in an issue.
- **A plugin is bundled only if a maintainer has agreed in the issue.** It then sits on everyone's shelf, and its names
  hold forever.
- **Draft first,** as a comment in the issue: id, types, parameters (key, initial value, limits), parts with roles,
  print orientation, and two sentences on the shape. Start small – one type, few parameters; further types in separate
  PRs.
- **One plugin per PR.** In the text: id, types, parameter keys, and roles as a list, the sources of the dimensions, what
  you checked yourself, and a picture of the dialog and the part.
- **Changing a bundled plugin:** new parameters with an initial value that yields the previous shape
  ([Stored values](#stored-values)); the `version` in `plugin.json` stays put – whether it goes up is decided by a
  maintainer.

The individual steps are in [`skills/formwerk-plugins/SKILL.md`](../skills/formwerk-plugins/SKILL.md), the general rules
for contributions in [CONTRIBUTING.md](../CONTRIBUTING.md).
