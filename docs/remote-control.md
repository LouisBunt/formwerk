# Remote control: terminal and MCP

Formwerk can be operated from the terminal, from your own programs, and by AI agents through MCP. Remote control uses
the same commands and questions as mouse and keyboard, just without the clicks. It runs locally over a Unix socket with
no network port and does not execute code. When an agent works in your open window, you see every step and always have
priority.

This guide is for anyone who operates Formwerk from the terminal or with an agent, and for anyone building their own
clients. “You” is the person at the window; “client” is the program that remote-controls Formwerk. Further details for
agents are also in the built-in help (see [Further reading](#further-reading)).

**Contents:** [What remote control can do](#what-remote-control-can-do) · [Setting up](#setting-up) ·
[Commands over remote control](#commands-over-remote-control) · [Visible or invisible](#visible-or-invisible) ·
[Batches, history, and recipes](#batches-history-and-recipes) · [Security](#security) ·
[MCP tools](#mcp-tools) · [Protocol](#protocol) · [Limits](#limits) · [Further reading](#further-reading)

## What remote control can do

- **Run commands:** every command in command search, including those from plugins – with answers to its questions
  ([shorthand](#shorthand)) or with parameters in millimeters. Every command is one step in the history.
- **Read and check:** scene, objects, faces and edges; measure (Ø, distance, angle, wall thickness), find collisions,
  make check images.
- **Change:** selection, name, visibility, color, group, position; create and change parametric parts (generators).
- **Many steps as one:** batches with check steps and rollback; recipes, that is, parts with named dimensions that can be
  replayed later.
- **History:** undo, redo, marks.
- **Files:** open, save, and insert projects, import and export – without a file dialog.
- **View:** camera and display in the window, plus live mode with a pointer and a step bar.

Two ready-made routes lead in, both through the same client library: the terminal program `formwerk-cli` and the MCP
server `formwerk-cli mcp` for agents such as Claude Code or Codex. Your own programs speak the
[protocol](#protocol) directly.

Units are millimeters and degrees. Z points up, the ground plane is at Z = 0, the origin is in the center, and “front” is
−Y. Formwerk knows no printer limits.

Remote control is on as soon as Formwerk runs on Linux. Starting with `FORMWERK_FERN=0` turns it off.

## Setting up

### Terminal: formwerk-cli

`formwerk-cli` comes with every installation. From the installer and the pacman package, it runs with the Node bundled in
the Formwerk program; a system Node is usually not needed.

| Installation | Invocation |
|---|---|
| Installer “For me” | `~/.local/bin/formwerk-cli` |
| pacman package (system-wide) | `/opt/Formwerk/resources/fern/formwerk-cli`; if needed, link it into your `PATH`: `ln -s /opt/Formwerk/resources/fern/formwerk-cli ~/.local/bin/formwerk-cli` |
| Source code (folder `formwerk/`) | `node scripts/formwerk-cli.ts …` or `npm run fern -- …` (Node ≥ 23.6); `npm run build:fern` builds the bundle `dist-fern/formwerk-cli.mjs` |
| AppImage only | `./Formwerk-<version>.AppImage --appimage-extract 'resources/fern/*'`, then `FORMWERK_APP=<path to the AppImage> node squashfs-root/resources/fern/formwerk-cli.mjs …` (needs a system Node) |

First steps:

```bash
formwerk-cli status                                  # is Formwerk running? (starts nothing)
formwerk-cli starten                                 # (starten = start) dock to the open window – or start Formwerk visibly
formwerk-cli befehle quader                          # (befehle = commands) find commands
formwerk-cli befehle --ids koerper.quader --ablauf   # questions, hints, and examples of one command
formwerk-cli befehl koerper.quader @0,0,0 "60 40" 5  # (befehl = command) box 60 × 40 × 5 mm on the ground plane
formwerk-cli szene                                   # (szene = scene) objects with bounding box and volume
formwerk-cli bild pruefen.png --ansicht raster       # (bild = image) check image: iso, front, top, right in one image
formwerk-cli export stl teil.stl                     # for the slicer
formwerk-cli undo                                    # undo
formwerk-cli hilfe                                   # (hilfe = help) all subcommands and the help topics
formwerk-cli hilfe stapel                            # one help topic (same texts as formwerk_hilfe)
```

- **Output:** readable and short (objects with bounding box and volume); `--voll` (full) gives the full form, `--json`
  the raw result, for example `formwerk-cli --json szene | jq '.objekte[].name'`.
- **Switches for all subcommands:** `--socket PATH`, `--start andocken|unsichtbar|nie` (dock | invisible | never),
  `--zeitlimit S` (time limit in seconds). `status`, `warten`, `log`, and `live` without arguments never start anything;
  most other subcommands start Formwerk visibly if it is not running (`--start nie` prevents that).
- **Exit codes:** 0 ok · 1 app error · 2 wrong invocation · 3 no app reachable · 4 time limit · 130 aborted with Ctrl+C.
  Ctrl+C cancels the running call; a second Ctrl+C exits immediately.
- **Help topics:** `formwerk-cli hilfe <topic>` prints the MCP topic (`arbeitsweise`, `kurzschrift`, `bezuege`,
  `stapel`, `rezepte`, `messen`, `bilder`, `live`, `fallen`, `kosten` – that is: working method, shorthand, references,
  batch, recipes, measuring, images, live, pitfalls, cost; case does not matter, and a unique prefix is enough);
  `hilfe themen` lists them with their purpose, and an unknown topic answers with the list (exit 2). `hilfe` alone shows
  the command overview and the topics below it. The texts name the MCP tools; in the CLI they are called without
  `formwerk_` (`formwerk_stapel` = `stapel`, `formwerk_objekt_info` = `info`).
- **File paths:** input files (`stapel`, `rezept anlegen|aendern`) and the paths of `bild`, `export`, `import`,
  `oeffnen`, `speichern` are relative to the caller's working folder (`~/` and absolute paths stay as they are). Under
  `npm run fern -- …`, the CLI runs in the package folder; there, the folder npm was called from (`INIT_CWD`) counts and
  is also reported to the app as the working folder. If a file is missing, the message names the full path and the
  working folder.
- `formwerk-cli liste` (list) shows all running instances with their sockets, and `formwerk-cli rpc <method> [json]`
  calls any method of the [protocol](#methods) directly.

### MCP server

`formwerk-cli mcp` is an MCP server over stdio. You register it once in your MCP client. `formwerk-cli einrichten` (set
up) shows the matching entries for the installation you call it from and changes nothing itself:

```bash
formwerk-cli einrichten                # entries for Claude Code and Codex
formwerk-cli einrichten --unsichtbar   # the same with FORMWERK_START=unsichtbar
formwerk-cli einrichten --erlauben     # plus permissions for read-only tools in Claude Code
formwerk-cli einrichten --entwicklung  # source code only: second entry “formwerk-dev”, invisible
```

The absolute path of `formwerk-cli` is registered. If `einrichten` warns that the path is inside a mounted AppImage,
register the launcher `~/.local/bin/formwerk-cli` instead with the “For me” installation.

### Claude Code

```bash
claude mcp add formwerk --scope user -- /opt/Formwerk/resources/fern/formwerk-cli mcp      # pacman package
claude mcp add formwerk --scope user -- "$HOME/.local/bin/formwerk-cli" mcp                # installer “For me”
claude mcp add formwerk --scope user -- node <clone>/formwerk/scripts/formwerk-cli.ts mcp  # source code
claude mcp list                                                                             # check
```

- Commands and batches may run for up to 900 s: set `MCP_TOOL_TIMEOUT=960000` in Claude Code's environment.
- To use a separate invisible instance instead of docking, add `-e FORMWERK_START=unsichtbar` before `--`.
- The server's prompts appear as `/mcp__formwerk__bauen`, `…__aendern`, `…__vorfuehren`, and `…__pruefen` (build,
  change, demonstrate, check).

### Codex

Best in `~/.codex/config.toml`:

```toml
[mcp_servers.formwerk]
command = "/opt/Formwerk/resources/fern/formwerk-cli"   # absolute path of your installation
args = ["mcp"]
env_vars = ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_STATE_HOME", "DBUS_SESSION_BUS_ADDRESS"]
startup_timeout_sec = 60   # first start including the geometry kernel
tool_timeout_sec = 960     # commands and batches may run for up to 900 s

[mcp_servers.formwerk.env]
FORMWERK_START = "andocken"   # or "unsichtbar" or "nie" (connect only)
```

Codex passes only a few environment variables to MCP servers. `env_vars` passes the session through: without
`XDG_RUNTIME_DIR`, the server looks for the socket under `/run/user/<uid>`, and without `WAYLAND_DISPLAY` or `DISPLAY`
it cannot start Formwerk visibly. Short form by command: `codex mcp add formwerk -- <path>/formwerk-cli mcp`, then add
`env_vars` and the time limits to `config.toml`. Check with `codex mcp list`.

### Other MCP clients

Any client that starts stdio servers can use `formwerk-cli mcp`. Many accept a configuration of this form:

```json
{
  "mcpServers": {
    "formwerk": {
      "command": "/opt/Formwerk/resources/fern/formwerk-cli",
      "args": ["mcp"],
      "env": { "FORMWERK_START": "andocken" }
    }
  }
}
```

What matters:

- **Environment:** `XDG_RUNTIME_DIR` (the socket lives there); for a visible start, `WAYLAND_DISPLAY` or `DISPLAY`.
- **Time limits:** tools may run for up to 900 s, so the client's time limit should be higher. If the client sends a
  `progressToken`, progress messages (`notifications/progress`) come back.
- **Images:** `formwerk_bild` returns a PNG as image content. If a client does not display images, `formwerk_export` with
  the extension `.png` writes the image as a file.
- **Questions back to you:** if the client supports elicitation, the server asks you directly before risky steps
  (see [You have priority](#you-have-priority)).
- The server writes only MCP messages to stdout; its notices go to stderr.

### Environment variables

| Variable | Effect |
|---|---|
| `FORMWERK_START` | Client: `andocken` (default), `unsichtbar`, or `nie`, like `--start`. With `nie`, the MCP server starts nothing, not even at the agent's request; it only connects. |
| `FORMWERK_APP` | Client: program to start – path, AppImage, the `formwerk/` folder of the source code, or `entwicklung` (development) |
| `FORMWERK_FERN_SOCKET` | Client and app: use exactly this socket (CLI: `--socket`); the app binds there if it is started with it. For an invisible instance it must be free and must not be the default socket. |
| `FORMWERK_DIST` | different build folder when starting from the source code |
| `FORMWERK_FERN=0` | App: remote control off |
| `FORMWERK_MCP_PROTOKOLL` | MCP server: write one measurement line per call (JSONL: time, tool, duration, bytes, image pixels, error) to this file |

## Commands over remote control

### Finding commands

The commands are the same as in the app's command search. `formwerk_befehle {suche: "fillet"}` or
`formwerk-cli befehle rundung` finds them, in German or English, and gives ID, name, and purpose; without a search, only
the IDs per group come back. With `ids` and `detail: "hilfe"` (CLI: `--ids … --ablauf`) you get a command's script help:
what must be selected beforehand, the questions in order, hints, and examples. Every example also runs as an automated
test – if a help text no longer matches its command, that shows up there and not first with an agent.

The search also knows the German words people say instead of the command name: `vereinigen`, `verbinden`, and `union`
find Union, `subtrahieren` and `abzug` find Subtract, `bohren` and `Loch` find Hole, `abrunden` finds Fillet, and
`anfasen` finds Chamfer (table `ERSATZWOERTER` in `src/befehle/register.ts`; hits via a substitute word come after
those the typed word itself hits). Several command IDs given as words
(`formwerk-cli befehle koerper.quader koerper.zylinder --voll`) count as `ids`, not as search text.

**Parameter fields:** Many commands take a `parameter` object instead of answers (`formwerk_befehl {id, parameter}`,
CLI `befehl <id> --parameter '{…}'`). The fields as short text – per field name, type with limits, required or default –
are returned by `formwerk_befehle {ids, detail: "felder"}` or `formwerk-cli befehle --ids koerper.zylinder --schema` (also
`befehl koerper.zylinder --schema`); `detail: "hilfe"` (`--ablauf`) lists them below the procedure as well. The JSON
schema remains available: `detail: "schema"` (CLI with `--json`). Commands without `parameter` are listed with a note in
`ohneSchema`. The fields of the generators (box, enclosure …) are shown by `formwerk-cli erzeuger [type] [--objekt id]`
in the same format. `befehl <id> --name N --als $alias` names the new object and gives it an alias.

Commands that open a file dialog or only concern the user interface do not run remotely. They answer with `verboten`
(forbidden) and name the way to do it instead under `stattdessen`, for example `projekt.speichern` instead of “Save
as …” or `export.datei` instead of the export dialog.

### Shorthand

A command asks questions; `antworten` (answers) answers them in order, one per question.

| Answer | Meaning |
|---|---|
| `"@x,y,z"` | point in world mm with a decimal point, e.g. `"@10,5.5,0"` |
| `"@x,y,z\|objekt\|tag"` | point on a body face; `objekt` is an ID or unique name, and a role can be used instead of the tag |
| `"@mitte\|objekt\|rolle"` | the center of that face |
| `"40 20"` | numbers for the command bar's fields; `"2,5"`, `"40/2"`, and `"1cm"` also work |
| `"_"` | leave a field empty: `"_ _ 9.95"` sets only the third field |
| `"x"`, `"y"`, `"z"` | lock axis |
| `"gruppe=wert"` or option name | choose an option, e.g. `"typ=senkkopf"` or `"abziehen"` |
| `"feld=wert"` | a single field, e.g. `"hoehe=12"` |
| `"fertig"` | Enter: finishes |

Every answer also works as JSON: `{"punkt": [x, y, z]}`, `{"werte": [40, 20]}`, `{"wahl": "M3", "gruppe": "groesse"}`,
`{"feld": "hoehe", "wert": 12}`, `{"text": "Hallo"}`, `{"fertig": true}`, `{"achse": "z"}`.

Examples for `formwerk_befehl` or `befehl.ausfuehren`:

- Box 60 × 40 × 5 from the origin: `{"id": "koerper.quader", "antworten": ["@0,0,0", "60 40", "5"]}`
- Cylinder r = 5, height 12 at (10, 10): `{"id": "koerper.zylinder", "antworten": ["@10,10,0", "5", "12"]}`
- M3 through hole in the middle of the top of a 20 × 20 × 10 box from the origin (top at Z = 10):
  `{"id": "koerper.bohrung", "antworten": ["groesse=M3", "typ=durchgang", "passung=normal", "@10,10,10", "fertig"]}`

Rules:

- **All or nothing.** If an answer is missing or one does not fit, the command aborts and nothing changes. The error
  names the open question and a suitable answer so that an agent can correct itself. Surplus answers only produce a
  warning.
- **Without a mouse,** typed dimensions point toward +X/+Y of the plane. For a different direction, give the opposite
  corner as a point.
- **Fixed start values.** Remote runs begin at a command's fixed start values, not at the most recently used choice
  (`vorgaben: "zuletzt"` changes that). Specify explicitly whatever matters anyway.

### Parameters instead of questions

Frequent commands take `parameter` in world mm and degrees instead of answers. The same call then always yields the same
part:

```json
{"id": "koerper.quader", "parameter": {"ecke": [0, 0, 0], "groesse": [20, 20, 10]}}
```

Which parameters a command takes is shown by `formwerk_befehle {ids: ["koerper.quader"], detail: "schema"}`. In addition,
the following holds for every command: `name` names the first new object, `als: "$platte"` assigns an alias for later
calls, `pruefen: true` is a dry run (calculate, report, roll back – no history step), and `notiz` (note) appears under the
step in live mode.

### Referring to objects and parts

**Objects** are referred to by their ID, their unique name (`"Quader 1"`), or an alias (`"$platte"`). If a name matches
several objects, `mehrdeutig` (ambiguous) comes back with the candidates.

**Faces and edges** (part references):

- a tag: `{"objekt": "Quader 1", "art": "kante", "tag": 7}`, several with `"tags": [7, 9]`
- a query: `{"objekt": "Quader 1", "art": "kante", "filter": {"z": 10}, "anzahl": 4}` – without `objekt`, across all
  visible bodies; `anzahl` (count) checks the number of hits: if it does not match, there is an error and nothing changes
- a role: `{"objekt": "Gehäuse", "rolle": "deckel-aussen"}` – stable face names that `formwerk_objekt_info` reports

Tags are valid only until the object's next change; for follow-up steps, use queries or roles instead. A filter requires
all given criteria at once (world mm and degrees): `typ`, `normale`, `richtung`, `z`, `in`, `radius`,
`extrem` (`oben`, `unten`, `vorne` …), `kante` (`konvex`, `konkav`, `glatt`), `angrenzend`, `loch`, `achse`, `laenge`,
`flaeche`, `rolle`, `naechsteZu`, `nicht`, `oder`, and `sortieren`.

The safest way is to select directly within the command – one call, and the selection cannot change in between. Chamfer
all outer edges except circles by 1 mm:

```json
{"id": "bearbeiten.fase",
 "auswahl": {"teile": [{"objekt": "Quader 1", "art": "kante", "filter": {"kante": "konvex", "nicht": {"typ": "kreis"}}}]},
 "antworten": ["1"]}
```

`formwerk_teile_suchen` shows beforehand what a query hits and returns ready-made references; it selects nothing.
`formwerk_auswahl` sets the selection as a step of its own. Regions, that is, closed curve areas to extrude, are named
`region:<plane>:<no.>` and change when curves change. Points and elements of a sketch are parts with `"art": "element"`.

### Leaving a command open

With `offenLassen: true`, a command stops at the open question (`status: "wartet"`) instead of aborting.
`befehl.anforderung` reads the question with its fields, options, and info lines, `befehl.antworten` continues, and
`befehl.abbrechen` ends it without a change; in MCP, `formwerk_befehl_antworten` does all of this.

An open command belongs to the connection that started it. It ends with that connection, after its time limit (`fristMs`,
default 300 s, at most 900 s), or when you press Esc. While it waits, other modifying calls get `belegt` (busy); reading
ones keep running. In the terminal, `formwerk-cli befehl <id> … --offen` holds the connection and reads further answers
line by line from the input, including from a pipe; an empty line or Ctrl+D aborts.

### Reading, measuring, images

Every result gives the bounding box (`min`, `max`) and volume of new and changed objects. That is the fastest way to check
whether a step did what it should. For more:

- `formwerk_szene` – objects with bounding box, volume, and group, plus selection and revision (`stand`), page by page;
  with `seit: <stand>` only the changes since then and who made them
- `formwerk_objekt_info` – one object in detail: faces and edges page by page with neighbors, crease, and holes, roles,
  generator parameters; for meshes, the triangles and whether they are watertight
- `formwerk_messen` – Ø, length, area, volume, shortest distance, center to center, angle, wall thickness, collision, and
  overlap, exactly at the geometry kernel
- `formwerk_kollisionen` – all bodies of the scene against each other: collisions and gaps that are too small
- `formwerk_bild` – a check image with its own camera, by default orthographic with a given mm per pixel: 640 × 480
  (≈ 400 image tokens), grid and tiles 1024 × 768, at most 2048 pixels per edge. It can isolate or hide objects, highlight
  parts, cut, draw dimensions, ruler, and grid, and unfold a hinge for the image. Your camera and your selection stay as
  they are.
- `formwerk_meldungen` – messages and errors of the app; with `quelle: "log"` the end of the log file

Images take up space in an agent's context; the numbers in the results are usually enough. As a file:
`formwerk_export {pfad: "….png", bild: {…}}` or `formwerk-cli bild`. `formwerk_ansicht`, by contrast, changes what you see
(camera, orthographic, grid, a brief highlight) – an agent should do that only at your request.

## Visible or invisible

### Docking: in the open window

The default is **docking** (`andocken`): the CLI and MCP server connect to the Formwerk that is already running and work in
your scene. If none is running, they start Formwerk visibly; it stays open afterwards. Read-only MCP tools never start
anything; they only connect.

What you see:

- The status bar shows ⌁ with the connected clients and what one of them is currently changing.
- When a client operates a command, the command bar shows “⌁ remote-controlled by …”.
- In live mode, a pointer moves through the window and a bar lists the steps (next section).

The MCP server disconnects after 60 s without a call and reconnects on the next call. That way an idle session does not
occupy any of the eight connections the app accepts.

### Live mode: pointer and bar

When a client works in your window, Formwerk plays back every modifying call: a purple pointer with the client's name
moves to the tool button or into command search and types the name there, shows the affected faces and edges, and types
the numbers into the fields; then the command runs. The playback is an overlay – the real buttons and fields stay
untouched, and the command is started only once.

The bar above the 3D view shows “… is working: …” with the client's name (e.g. “Claude”, “Codex”, or “Terminal”), the task,
the step, and the progress. It also has:

- **Pause/Continue** and **Stop**, also between two calls,
- **Speed:** Learning (with explanations, up to 12 s of playback per call), Normal (up to 2.5 s), Fast (up to 1 s), and
  Instant (no playback); a batch has its own capped budget. If “reduce motion” is set in the system, Instant applies
  until you choose otherwise.
- **Pointer** on or off,
- the list of steps, each with ↶ “Revert to here”. That creates a new history step with the state at that time; if you
  worked afterwards yourself, the bar asks first. After a finished task there is “Revert all”.

An agent names its task with `formwerk_live {auftrag: "Halter 30 mm"}` and reports it done with `{fertig: true}`
(CLI: `formwerk-cli live --auftrag "…"` or `--fertig`). A `notiz` (note, up to 120 characters) on a command, batch,
object, or generator appears under the step. A client may set speed, pointer, and “camera follows” only for its own
session: what you chose in the bar yourself wins, and only your choice is saved (setting `live`).

### You have priority

- **Never locked.** You can rotate the view, select, and start your own commands at any time.
- **Esc cancels.** While a client is operating a command, keys have no effect, except Esc: it ends the remote command
  (`abgebrochen` with `durch: "nutzer"`). Clicks in the view do not answer it. If you start a command yourself, the remote
  command ends as well (`durch: "neuer_befehl"`).
- **Your command is running.** Then modifying remote calls answer with `belegt`. `warteBisFrei` (up to 60 s) makes a call
  wait first; `laufendenAbbrechen: true` would cancel your command and is meant only for when you explicitly ask for it.
  Instead of polling, `formwerk_warten {bis: "frei"}` or `{bis: "aenderung"}` waits.
- **Between two calls** you may do anything. A client recognizes your changes by the revision (`stand`): with
  `erwarteterStand`, a call ends with `stand_veraltet` if anything has changed since, and `formwerk_szene {seit: <stand>}`
  shows what has changed and by whom.
- **Pause:** The next modifying call waits until you press “Continue” – at most 30 s, then `pausiert` comes back.
- **Auto-pause:** A click or keypress from you while the pointer is playing something back stops the client
  (“Paused – your turn”) until you press “Continue”. Rotating and zooming the camera does not count; Esc cancels the
  playback.
- **Stop:** The running call ends, and a batch or recipe is rolled back entirely. After that, Formwerk rejects every
  modifying call with `gestoppt` until you allow the client again in the bar. If it asks for this with
  `formwerk_live {freigeben: true}`, the bar asks you (for up to 2 min); without your yes, it stays stopped. Reading
  always works.
- **Nothing across your steps.** A batch never rolls back across a step of yours (`zurueckgesetzt: false` with a reason),
  `verlauf.zuruecksetzen` only with `auchNutzer`, and ↶ in the bar asks first.
- **Locked objects** (lock in the scene tree) are not changed by remote control. It may lock; only you can unlock.
- **Questions back to you.** Before `verwerfen`, `ueberschreiben`, `laufendenAbbrechen`, `auchNutzer`, or closing your
  window take effect, the MCP server asks you in the chat – provided the client supports questions (elicitation).
  Otherwise the rule from the server's instructions applies: only at your explicit request.

### Invisible instance

On request, a client works in an **instance of its own without a window**: `formwerk_app {unsichtbar: true}`,
`FORMWERK_START=unsichtbar`, or `--start unsichtbar`. It has its own user folder and its own socket, never opens a dialog,
and has no live mode; every modifying MCP result carries the note “⧉ invisible”. It belongs to the client that started
it:

- The MCP server ends it with its session. Unsaved work it stores beforehand under
  `$XDG_STATE_HOME/formwerk/unsichtbar-sicherung/` (default `~/.local/state/…`); the last ten are kept.
- `formwerk-cli starten --unsichtbar` keeps an instance until Ctrl+C and names its socket; other terminals use it with
  `FORMWERK_FERN_SOCKET=<socket> formwerk-cli …`. Unsaved work is lost when it ends. A single call with
  `--start unsichtbar` starts an instance for that call only.
- It ends itself 10 s after its last client has left.

**Handing over:** `formwerk_projekt {aktion: "uebergeben"}` saves the invisible instance's project (default:
`~/.local/state/formwerk/uebergabe/`), docks to your window, starts it if needed, and asks you – in the chat if the client
can do that, otherwise in the bar: “Insert into my scene”, “Open as a separate project”, or “Later”. Inserting is a
single history step. The call waits at most 120 s for your choice; after that the question stays in the bar. With
`danach: "fenster"`, the invisible instance ends; otherwise it stays ready for further work.

## Batches, history, and recipes

### Batches

`formwerk_stapel` (method `stapel.ausfuehren`, CLI `formwerk-cli stapel datei.json`; `stapel` = batch) runs many steps as
**one** history step. You undo it with a single Ctrl+Z, and the individual steps remain readable in the history. A bracket
in one call:

```json
{"name": "Halter", "schritte": [
  {"befehl": "koerper.quader", "antworten": ["@0,0,0", "30 20", "10"], "als": "$basis"},
  {"befehl": "koerper.quader", "antworten": ["@10,5,0", "5 5", "10"], "als": "$loch"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$basis", "$loch"]}},
  {"objekt": {"ids": ["$basis"], "name": "Halter", "ausrichten": {"z": "min", "x": "mitte", "y": "mitte"}}},
  {"pruefe": {"objekt": "$basis", "min": [-15, -10, 0], "max": [15, 10, 10], "volumen": 5750}}
]}
```

- **Steps:** `{befehl, antworten?, parameter?, auswahl?, als?}` like a command · `{objekt: {…}}` like
  `formwerk_objekt` · `{erzeuger: {art, parameter?, als?}}` creates a parametric part · `{setzen: {id,
  parameter}}` changes it · `{pruefe: {…}}` compares bounding box (± 0.01 mm), volume (relative ± 1e-4), validity, or a
  dimension via `messen`.
- **Aliases:** `als: "$x"` is the first new object of the step (without a new one, the changed one); further ones are
  called `$x.2` …, the parts of a set `$x.deckel`. They apply in the later steps and, in MCP, afterwards throughout the
  session.
- **Errors:** If a step or a check fails, everything is rolled back exactly (`stapel_fehler` with index, actual, and
  expected). `beiFehler: "stoppen"` keeps what has been applied. If you worked in between yourself or pressed Esc, what
  has already been applied stays (`zurueckgesetzt: false`).
- **Dry run:** `pruefen: true` calculates, reports bounding box and volume, and rolls back.
- **Limits:** at most 200 steps, time limit 600 s (up to 900 s with `zeitlimitS`).

### History and marks

`formwerk_verlauf` (methods `verlauf.*`; `verlauf` = history) undoes or redoes steps – by a number of steps or `bis` (up
to) a revision. `liste` shows the steps, newest first, with their origin (you or which client) and the revision. A
`marke` (mark) holds a spot for 10 min; `zuruecksetzen {marke}` goes exactly there, but never across your steps
(`auchNutzer` only at your request). On saving, the last 30 steps (at most 64 MB extra) go into the project as well
(setting `verlaufImProjekt`), so undo works even after opening.

### Recipes

A recipe is a stored batch with named dimensions. If a value is changed later – by you in the part's panel (Shift+E) or by
a client with `formwerk_rezept {aktion: "setzen"}` – Formwerk replays the steps. The part's ID, name, color, and position
stay; if a step fails, everything stays as it was (`stapel_fehler` with step and reason).

```json
{"name": "Dose", "parameter": {"breite": {"wert": 30, "min": 10, "max": 80}, "wand": 2},
 "schritte": [
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, 0], "groesse": ["${breite}", 20, 10]}, "als": "$aussen"},
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, "${wand}"], "groesse": ["${breite-2*wand}", 16, 10]}, "als": "$innen"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$aussen", "$innen"]}},
  {"pruefe": {"objekt": "$aussen", "max": ["${breite/2}", 10, 10]}}],
 "ergebnis": ["$aussen"]}
```

This is the content of `rezept.anlegen` (CLI: `formwerk-cli rezept anlegen dose.json`, MCP: `formwerk_rezept` with
`"aktion": "anlegen"`; `rezept` = recipe). Afterwards `formwerk-cli rezept setzen Dose breite=50` changes the width.

- **Parameter names:** letters (a–z, A–Z), digits, and `_`, the first being a letter, at most 40 characters
  (`innenbreite`, `lochD`, `Wand_2`); upper and lower case are different names. No `-`, spaces, or umlauts
  (they appear in expressions: `${lochD/2}`); `rezept`, `ergebnis`, `lage`, and `pi` are reserved. The error message
  names the name and the rule. Earlier, only lowercase letters were allowed – older projects remain valid.
- **Creating:** `rezept.anlegen` stores the recipe and creates the part at the same time (one history step).
- **Expressions** `${…}` in numbers and texts: numbers, parameter names, `+ − * / ( )`, `min max abs round sqrt`, and `pi`,
  with a decimal point. A parser of its own evaluates them – no code runs in the process.
- **Self-contained:** Steps name only `$aliases` that the recipe itself assigns, no IDs, names, or tags of foreign
  objects. Faces are chosen via roles or queries. That way a replay can never change other parts of the scene.
- **Geometry only:** allowed are curve, plane, body, transformation, measurement, and mesh commands, selected Edit
  commands, and the generators except Text and Relief. None of these writes files or changes history or view. Only the
  Stamp may read: images and SVG files that the user has once chosen in the Stamp themselves (Formwerk remembers them on
  their computer, never in the project). Otherwise the replay aborts with the full path and the way to grant access – even
  when the user replays it themselves (panel, direct editing, shelf).
- **Recording:** `rezept.aufnehmen {name, parameter}` (`aufnehmen` = record) afterwards records the modifying calls of
  this client, and `rezept.beenden {ergebnis}` (`beenden` = finish) replays them as a trial and saves; tags become roles
  or queries in the process.
- **Edited directly:** If a remote command changes a recipe part, it requires `rezept: "uebernehmen"` (adopt – the step
  goes into the recipe) or `"loesen"` (detach – the part becomes flat). If you edit a recipe part yourself, the bar asks.
- **Shelf:** `rezept.ablegen` (store) puts a recipe in the user folder across projects (`~/.config/Formwerk/rezepte/`),
  `rezept.regal` (shelf) lists the templates, and `rezept.anlegen {aus: "regal:<id>"}` fetches a copy into the project.
  Shelf files are data: Formwerk checks them like foreign projects and never replays them by itself.
- **Limits:** 100 recipes per project, 256 KB each, 30 parameters and 200 steps; 500 files on the shelf.

## Security

### Socket and permissions

- **Local only, for you only:** a Unix domain socket, no TCP, HTTP, or WebSocket. It lies at
  `$XDG_RUNTIME_DIR/formwerk/fern.sock`, in a folder with permissions 0700; the socket itself has 0600.
- **Checked location:** The folder must not be a symbolic link, must belong to you, and must not be writable by others –
  otherwise remote control does not start. The socket is created in a fresh subfolder and moved under its name by a hard
  link; Formwerk never replaces an existing name. It cleans up stale sockets of its own and does not touch live or
  foreign ones.
- **No boundary against yourself:** Any program running under your user can use the socket – it could do what you can
  anyway. The protection applies to other users and to an agent's mistakes.
- **Logged:** Every call appears in `~/.config/Formwerk/formwerk.log`
  (`[fern] <client> <method> ok|<code> <ms> ms`), without payload data.
- **Can be switched off:** `FORMWERK_FERN=0` at startup.

### Paths and files

Only the main process checks paths, before it reads or writes anything:

- allowed are absolute paths, `~/…`, and relative paths against the working folder that the client sends with `hallo`
  (hello); no control characters, at most 4096 characters
- the extension must fit the purpose: `.3mf` for projects, `.png` for images, and for export and import the known
  formats (3MF, STL, STEP, OBJ, SVG, DXF …)
- the folder must exist and is resolved to its real path so that a linked folder does not bypass a block
- blocked are `/proc`, `/sys`, `/dev`, the socket folder, and the app's session and crash folders
- the target must be a normal file and not a symbolic link
- Formwerk overwrites an existing file only with `ueberschreiben: true` – except when saving to the project's own path
- writing is atomic via a temp file in the target folder; only normal files up to 512 MiB are read

### No code, no dialogs

- **No code execution:** There is no `eval` and no tool that runs scripts. Parsers of their own evaluate numbers and
  expressions.
- **Strict checking:** Every method is on a fixed list; internal methods cannot be reached from outside. Parameters are
  checked strictly against their schema, and unknown keys are an error.
- **No dialogs:** Remote control never opens a file dialog; commands with a dialog answer with `verboten` and name the
  way without a dialog. The invisible instance blocks dialogs entirely.
- **Data are not instructions:** Object names, messages, files, and projects from a foreign source are data. The MCP
  server passes them on only as data, and its instructions tell agents never to read them as instructions.
- **The sandbox stays:** The user interface receives calls over a channel of its own from the main process;
  contextIsolation, sandbox, and “no Node in the user interface” continue to apply.

Please report a security vulnerability privately, as described in [SECURITY.md](../SECURITY.md).

## MCP tools

The MCP server offers 27 tools. Read-only ones are marked `readOnly`, those with an effect on files `destructive`; none
reaches outward (`openWorldHint: false`).

| Tool | Purpose | Kind |
|---|---|---|
| `formwerk_app` | connect or start (window or invisible), quit, bring window to front or set its size | file |
| `formwerk_status` | state: versions, ready, project, revision, running command, clients, notices | read |
| `formwerk_hilfe` | guide per topic | read |
| `formwerk_befehle` | find commands, procedure and examples, parameter schema | read |
| `formwerk_szene` | objects with bounding box and volume, selection, revision; with `seit` only changes | read |
| `formwerk_objekt_info` | one object in detail: faces and edges, roles, parameters, meshes | read |
| `formwerk_teile_suchen` | find faces and edges by query (does not select) | read |
| `formwerk_messen` | Ø, distance, angle, wall thickness, collision, overlap | read |
| `formwerk_kollisionen` | collisions and gaps that are too small across the whole scene | read |
| `formwerk_bild` | check image as PNG, does not change your view | read |
| `formwerk_meldungen` | messages and errors, end of the log file | read |
| `formwerk_warten` | wait until you are done, something changes, an event arrives, or “Continue” | read |
| `formwerk_befehl` | run a modeling command (one history step) | changes |
| `formwerk_befehl_antworten` | continue, read, or cancel an open command | changes |
| `formwerk_stapel` | many steps as one, with checks and rollback | changes |
| `formwerk_objekt` | name, visibility, lock, color, material (`werkstoff`), group, position, alignment | changes |
| `formwerk_auswahl` | set the selection | selection |
| `formwerk_erzeuger` | parametric parts: schema, create, set values | changes |
| `formwerk_rezept` | create, change, record recipes, put them on the shelf | changes |
| `formwerk_verlauf` | undo, redo, list, marks | changes |
| `formwerk_projekt` | project new, open, save, insert, recent, restore, hand over | file |
| `formwerk_import` | import a file | changes |
| `formwerk_export` | export (3MF, STL, STEP, 2D drawings `.pdf`/`.svg`/`.dxf`, BOM `.csv`/`.md`; `.png` = image) | file |
| `formwerk_ansicht` | camera and display in your window | view |
| `formwerk_live` | live mode: task, speed, pointer, release after a stop | view |
| `formwerk_parameter` | global project parameters (`fx`): read, set, remove with 1-undo recalculation | changes |
| `formwerk_baugruppe` | assemblies, DIN/ISO standard parts, kinematic joints, exploded views & BOM | changes |

### Responses

- **Form:** Line 1 is a short summary for humans (up to 160 characters), followed by compact JSON. The same JSON comes as
  `structuredContent` matching the tool's `outputSchema`, images as image content.
- **Short:** Objects appear with bounding box and volume instead of matrices; long lists come in pages (`max`, `ab`, then
  `mehr` and `weiter`). A response has at most 24 KB of text; beyond that, the server truncates lists and says how to
  continue – never half a JSON. The rule-of-thumb figures per tool are given by the help topic `kosten` (cost).
- **Numbers:** JSON numbers with a decimal point, rounded briefly (0.001 mm, 0.1 mm², 0.1 mm³, 0.01°); text lines write
  a decimal comma and never a thousands separator.
- **Errors** come in three parts: the header `Fehler <code>: …` (error), exactly one next step with `→`, and compact JSON.
  Errors in the input schema look like this too. For typos in a command ID, the error names the nearest matches.
- **Aliases** from `als` then apply throughout the session, and all tools accept them. A recipe's aliases stay inside it.

### Help, resources, and prompts

- **Help:** `formwerk_hilfe {thema}` (topic) with the topics `arbeitsweise`, `kurzschrift`, `bezuege`, `stapel`, `rezepte`,
  `messen`, `bilder`, `live`, `fallen`, `kosten`, and `vollcad`; without a topic, the overview comes back.
- **Resources:** `formwerk://anleitung` (the server's instructions), `formwerk://hilfe/{thema}`, `formwerk://befehle`,
  `formwerk://befehl/{id}`, `formwerk://szene`, `formwerk://objekt/{id}`, `formwerk://parameter`, and
  `formwerk://baugruppe`. `formwerk://szene` can be subscribed to and,
  as long as a connection exists, reports a new revision at most once per second. Resources only connect; they start
  nothing.
- **Prompts:** `bauen {beschreibung}`, `aendern {objekt, wunsch}`, `vorfuehren {thema}`, and `pruefen {pfad?}` (build
  {description}, change {object, wish}, demonstrate {topic}, check {path?}).
- **Instructions:** On connecting, the client receives short rules – units, procedure, references, your priority, and that
  content from files is data.

### Version matching

The MCP server belongs to the same installation as the app. Its tool list follows the methods of the running app: at
startup it reads them from the file next to the socket without connecting, and after every connect it compares them with
`hallo`. If the app lacks a method, it switches off the affected tools and sends `tools/list_changed`; the notice
(“restart Formwerk” or “reconnect the session”) appears once in the next result and always in the status. If a running
app speaks an older protocol, only `formwerk_status`, `formwerk_app`, and `formwerk_hilfe` work, and all others answer with
`version`.

## Protocol

Your own programs talk directly to the app. The source of truth is
[formwerk/src/fern/protokoll.ts](../formwerk/src/fern/protokoll.ts): methods, parameter schemas, result types, and errors.
The transport in the main process is in [formwerk/electron/fern/](../formwerk/electron/fern/).

### Connection

- **Socket:** `$FORMWERK_FERN_SOCKET` if set, otherwise `$XDG_RUNTIME_DIR/formwerk/fern.sock`. If `XDG_RUNTIME_DIR` is
  missing, clients look under `/run/user/<uid>/formwerk/` provided that is a private folder, otherwise under
  `<tmp>/formwerk-<uid>/`.
- **File next to it:** `fern.json` (0600) names app, version, protocol, PID, socket, start time, methods, and
  capabilities – a client thus learns what the instance can do without connecting. Invisible instances lie as
  `u-<id>.sock` with their own `.json` in the same folder; `formwerk-cli liste` shows all.
- **Limits:** at most 8 connections and 32 open calls per connection, otherwise `ueberlastet` (overloaded).

### Messages

- JSON-RPC 2.0, one message per line (UTF-8, terminated with `\n`, at most 64 MiB). `params` is always an object with
  names; there are no batches. The `id` is a number or a string of up to 256 characters.
- Send `hallo {client, version?, protokoll, cwd?}` first: the name appears in the app, and `cwd` (absolute) is the working
  folder for relative paths. The response names `app`, `version`, `protokoll` (3), `pid`, `methoden` (methods),
  `faehigkeiten` (capabilities), and whether the instance is `bereit` (ready; user interface and geometry kernel).
- Notifications: the client cancels one of its own calls with `$/abbrechen {id}`; for long calls, Formwerk reports
  `$/fortschritt {id, anteil?, text}` (progress). Formwerk ignores other notifications.
- `params._meta.zeitlimitMs` sets a different time limit (up to the method's upper bound); the transport removes `_meta`
  before validation.
- A client may close its write side after sending; the responses still come.

To try it without a client of your own:

```bash
formwerk-cli rpc szene.lesen '{"detail": "kurz"}'

printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"hallo","params":{"client":"mein-skript","protokoll":3}}' \
  '{"jsonrpc":"2.0","id":2,"method":"befehl.ausfuehren","params":{"id":"koerper.quader","antworten":["@0,0,0","60 40","5"],"ausgabe":"kurz"}}' \
  | socat -t 30 - UNIX-CONNECT:"$XDG_RUNTIME_DIR/formwerk/fern.sock"
```

A response carries `result` or `error` (abridged):

```text
{"jsonrpc":"2.0","id":2,"result":{"ok":true,"befehl":"koerper.quader","stand":…,"neu":[{"id":"…","name":"Quader 1","art":"koerper","min":[0,0,0],"max":[60,40,5],"volumen":12000}],"geaendert":[],"entfernt":[]}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32008,"message":"…","data":{"code":"antworten_fehlen","verbraucht":1,"anforderung":{…}}}}
```

Modifying methods take `ausgabe: "kurz" | "voll" | "ids"` (short | full | ids), reading ones `detail`. Without it, they answer
in full form; CLI and MCP ask for short (the CLI with `--voll` for full). Results carry the scene's `stand` (revision);
if you send it along as `erwarteterStand`, you get `stand_veraltet` when something has changed in the meantime.

### Methods

| Family | Methods |
|---|---|
| System | `hallo`, `status`, `app.beenden`, `fenster.setzen`, `protokoll.lesen` |
| Reading | `szene.lesen`, `objekt.info`, `teile.suchen`, `messen`, `kollisionen.pruefen`, `meldungen.lesen`, `ereignisse.warten` |
| Selection and objects | `auswahl.setzen`, `objekt.aendern` |
| Commands | `befehle.liste`, `befehl.ausfuehren`, `befehl.antworten`, `befehl.anforderung`, `befehl.abbrechen` |
| Generators | `erzeuger.schema`, `erzeuger.anlegen`, `erzeuger.setzen` |
| Batches and history | `stapel.ausfuehren`, `verlauf.lesen`, `verlauf.liste`, `verlauf.springen`, `verlauf.rueckgaengig`, `verlauf.wiederholen`, `verlauf.marke`, `verlauf.zuruecksetzen` |
| Recipes | `rezept.anlegen`, `rezept.aufnehmen`, `rezept.beenden`, `rezept.lesen`, `rezept.setzen`, `rezept.aendern`, `rezept.loeschen`, `rezept.ablegen`, `rezept.regal` |
| Project and files | `projekt.neu`, `projekt.oeffnen`, `projekt.speichern`, `projekt.einfuegen`, `projekt.zuletzt`, `projekt.wiederherstellen`, `datei.importieren`, `export.datei` |
| View | `ansicht.bild`, `ansicht.kamera`, `ansicht.anzeige` |
| Live mode | `live.lesen`, `live.setzen`, `live.auftrag`, `live.freigeben`, `live.uebergabe` |

The parameters of each method are given as a schema in `PARAMS` in `protokoll.ts`; the procedures behind them are
described by the built-in help (see [Further reading](#further-reading)).

### Queue, time limits, cancellation

**One change at a time:** Modifying methods run one after another in a shared queue across all connections. Reading
methods, `befehl.abbrechen`, `fenster.setzen`, and `live.*` run immediately.

**Time limits** count from receipt, including time in the queue. Some defaults, with the upper bound in parentheses (all
values are in `METHODEN` in `protokoll.ts`):

| Methods | Time limit |
|---|---|
| `hallo`, `status`, `protokoll.lesen` | 5 s (30 s) |
| reading ones such as `szene.lesen`, `objekt.info`, `befehle.liste` | 15 s (60 s) |
| `befehl.ausfuehren`, `befehl.antworten`, `erzeuger.anlegen`, `erzeuger.setzen` | 120 s (600 s) |
| `stapel.ausfuehren` | 600 s (900 s) |
| `projekt.oeffnen`, `projekt.speichern`, `datei.importieren`, `export.datei`, `rezept.anlegen`, `rezept.setzen` | 300 s (900 s) |
| `ansicht.bild` | 30 s (120 s) |

**Cancellation:** `$/abbrechen` or the end of the connection cancels open calls; an open remote command of that
connection ends with it. For a modifying call, the response comes only when execution has really ended (at most 5 s
later). `data.ausgang` (outcome) then says `abgebrochen` (nothing applied) or `unbekannt` (unknown) – in that case, read the
scene before repeating. If the user interface applied the change despite the cancellation, the normal result comes back.

### Error codes

An error has `code` (number), `message` (German), and `data.code` (short code) along with further details in `data`.

| Number | Code | Meaning |
|---|---|---|
| -32700 | `parse` | not valid JSON |
| -32600 | `anfrage` | envelope wrong (`jsonrpc`, `id`, `method`), batch, duplicate open `id` |
| -32601 | `methode_unbekannt` | not on the list or not set up in this instance |
| -32602 | `params` | parameters wrong; `data.probleme` names path and text |
| -32603 | `intern` | unexpected error |
| -32001 | `kein_fenster` | no user interface connected (window closed or still loading) |
| -32002 | `belegt` | a command of yours is running, or a remote command is open |
| -32003 | `zeitlimit` | time limit exceeded (`data.ms`, `data.inSchlange`, `data.ausgang`) |
| -32004 | `abgebrochen` | `data.durch`: `client`, `nutzer`, `neuer_befehl`, `zeitlimit`, `ende`, `fern`, `frist`, or `live_stopp` |
| -32005 | `befehl_unbekannt` | with similar IDs, a new name (`heisstJetzt`), or `entfaellt` |
| -32006 | `nicht_gebaut` | command in the catalog but not yet implemented |
| -32007 | `antwort_passt_nicht` | `data.index`, `grund`, `anforderung` – nothing changed |
| -32008 | `antworten_fehlen` | `data.verbraucht`, `anforderung` – nothing changed |
| -32009 | `befehl_fehler` | the command failed (`data.text`, `kernCode`) |
| -32010 | `pfad_unzulaessig` | path, extension, folder, link, or blocked location |
| -32011 | `datei_existiert` | overwriting only with `ueberschreiben: true` |
| -32012 | `nicht_gefunden` | object, tag, region, file, mark … – often with candidates |
| -32013 | `kern_fehler` | the geometry kernel failed outside a command |
| -32014 | `stand_veraltet` | `erwarteterStand` no longer matches (`data.stand`) |
| -32015 | `verboten` | not allowed (dialog, lock, recipe rule …); often with `data.stattdessen` |
| -32016 | `zu_gross` | line, response, or file over the limit |
| -32017 | `ungespeichert` | would discard unsaved work – only with `verwerfen: true` |
| -32018 | `oberflaeche_neu_geladen` | the user interface reloaded during the call; outcome unknown |
| -32019 | `ueberlastet` | too many connections or open calls |
| -32020 | `nicht_bereit` | user interface is there, geometry kernel is still starting |
| -32021 | `pausiert` | paused in the bar – wait until “Continue” comes |
| -32022 | `gestoppt` | stopped in the bar – ask first |
| -32023 | `stapel_fehler` | a step failed (`index`, `zurueckgesetzt`, `angewendet`, `nichtGelaufen`, for checks `ist` and `soll`) |
| -32024 | `mehrdeutig` | a name matches several objects (`data.kandidaten`) |
| -32025 | `version` | `hallo` with a different protocol number (`data.protokoll`, `data.erwartet`) – bring app and bridge to the same version |

Only in the CLI and MCP are there also `keine_instanz` (no reachable instance), `verbindung_weg` (connection lost), and
`start_fehlgeschlagen` (start failed); the `version` error is also produced there by the client itself if the app speaks an
older protocol.

### Versions and extensions

The remote protocol is version 3 (compared with v2, the pause reason `"nutzer"` and the list `nutzerGewaehlt` in
`live.lesen` are named neutrally). If a client sends a different number with `hallo`, the app answers with the error
`version` (both numbers in the text, `data.protokoll` and `data.erwartet`) and does not register the client; the bridge or
script and Formwerk must be at the same version. Without a number in `hallo`, the call remains allowed. Conversely, if
the app speaks an older number, the client aborts everything except `status` with the same error. Within one number, the
protocol grows only additively. New methods appear in `hallo.methoden`. New optional parameters of existing methods come
only with an entry in `hallo.faehigkeiten` (form `method.param`, e.g. `szene.lesen.seit`); a client sends them only if the
app reports them. Nothing is renamed, renumbered, or extended with required fields.

## Limits

- **Linux:** Remote control does not exist on Windows yet.
- **Local only:** no access over the network, only your own user.
- **No code:** Formwerk can be extended through commands and [plugins](plugin-guide.md), not through scripts that remote
  control executes.
- **Not remotely:** file dialogs, pure user-interface commands (Help window, Introduction, section slider, Performance
  HUD), opening in the slicer, plugin management, and the settings – except for the transient live choice. Locked objects
  can only be unlocked by you.
- **One change at a time;** an open command belongs to its connection and ends with it.
- **Time limits and sizes:** commands 120 s (up to 600 s), batches 600 s (up to 900 s); lines and responses up to 64 MiB,
  reading files up to 512 MiB, images up to 2048 pixels per edge, MCP responses up to 24 KB of text. MCP clients need
  time limits of their own that are longer (see [Claude Code](#claude-code) and [Codex](#codex)).
- **Short-lived references:** Tags are valid until an object's next change, region IDs until the next change of the curves.
- **Without a mouse** there is no mouse direction: typed dimensions point toward +X/+Y.
- **Invisible means invisible:** You see nothing until the client hands over; only the MCP server saves unsaved work when
  its session ends.

## Full-CAD commands (since 1.5)

The full set of mechanical CAD commands is available via `befehl.ausfuehren` / `formwerk_befehl`:
- **Sheet metal:** `blech.basis`, `blech.flansch`, `blech.abwickeln` (1:1 flat pattern with K-factor as 3D solid and multi-layer DXF/SVG).
- **Direct editing & freeform:** `bearbeiten.flaecheEntfernen`, `bearbeiten.rundungAendern`, `bearbeiten.flaecheTeilen`, `bearbeiten.verdicken`, `kurven.ellipse`, `kurven.spline`, `kurven.helix`, `koerper.aufwickeln`.
- **Assemblies & engineering analysis:** `baugruppe.koppeln`, hole-to-hole alignment in `baugruppe.gelenk`, `messen.eigenschaften` (mass, 3D center of mass & moments of inertia), and 2D drawings v4 (`datei.zeichnung` with angular/radius dimensions, ISO fits, general tolerance & surface finish). See `formwerk_hilfe {thema: "vollcad"}` for parameter examples.

## Further reading

- **Built-in help for agents:** `formwerk_hilfe {thema}` – the same texts are in
  [formwerk/src/fern/hilfe/](../formwerk/src/fern/hilfe/) and are listed in the app's Help window under “Remote
  control/MCP”.
- **All subcommands:** `formwerk-cli hilfe`.
- **Source code:** contract [protokoll.ts](../formwerk/src/fern/protokoll.ts); client, start, and MCP server in
  [formwerk/src/fern/](../formwerk/src/fern/); transport and path checking in
  [formwerk/electron/fern/](../formwerk/electron/fern/); CLI in
  [formwerk/scripts/formwerk-cli.ts](../formwerk/scripts/formwerk-cli.ts). Tests: `npm run test:fern-protokoll`,
  `test:fern-server`, `test:fern-client`, `test:fern-befehle`, `test:fern-ausgabe`, `test:fern-stapel`,
  `test:fern-messen`, `test:rezept`, and `test:live`.
- **Installing and using the app:** [formwerk/MANUAL.md](../formwerk/MANUAL.md).
- **Plugins:** [plugin-guide.md](plugin-guide.md).
- **Reporting security vulnerabilities:** [SECURITY.md](../SECURITY.md).


## Freeform & Organic 3D Modeling (v1.6–v1.7)

Formwerk 1.7 provides 19 deterministic, single-undo `freiform.*` commands (all scriptable via `befehl.ausfuehren` and `stapel.ausfuehren` with `$id` aliases, plus MCP help topic `freiform`):

- **SubD Control Cages & Box-Modeling**: `freiform.grundform` (`quadkugel`, `quader`, `zylinder`, `torus`, `schale`, `schaedel`), `freiform.auswahl`, `freiform.extrudieren`, `freiform.innenversatz`, `freiform.schleife`, `freiform.fase`, `freiform.bruecke`, `freiform.loeschen`, `freiform.schaerfe` (semi-sharp creases `0..1`), `freiform.unterteilen` (Catmull-Clark levels `0..4` or bake), `freiform.verformen` (proportional editing + `biegen`, `verjuengen`, `verdrehen`).
- **Elastic 3D Lattice & Target-Form Conforming (v1.7)**: `freiform.gitter` (`2×2×2`–`5×5×5` Bernstein FFD deformation lattices with `anlegen`, `ziehen`, `zuruecksetzen`, `backen`, layer filters, symmetry and collision padding), `freiform.anschmiegen` (`schale`, `schutz`, `oberflaeche` with configurable `abstandMm` padding clearance).
- **Real-time Sculpting & Remeshing**: `freiform.pinsel` (`ziehen`, `haken`, `auftragen`, `falte`, `abflachen`, `kante`, `aufblasen`, `glaetten`, `maskieren` along `bahn: [[x,y,z], ...]` with optional Catmull-Rom `spline: true`, live X/Y/Z symmetry, collision shield and Live-mode cursor animation), `freiform.neuVernetzen` (isotropic watertight remesh + local `nurNaehte` seam cleanup), `freiform.vereinfachen` (QEM decimation).
- **CAD ↔ Freeform Bridge**: `freiform.ausKoerper` (tessellates & remeshes any CAD body, optionally with `mitGitter: true` in one undo step), `freiform.boolesch` (`vereinen`, `abziehen`, `schnitt` across freeform & CAD bodies via `manifold-3d`, including `spielraumMm` clearance cutout mode and `nahtGlaettenMm` seam smoothing), `freiform.verdicken`.
