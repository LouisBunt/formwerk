# Skills for agents

Guides for working **on** the Formwerk repo, one per kind of work. Each folder is a skill in the
[Agent Skills](https://agentskills.io) format: a `SKILL.md` with a name and a description of when to load it.
[`AGENTS.md`](../AGENTS.md) is the signpost to them; the hard rules are stated there and always apply.

For **modeling with Formwerk** via MCP (not working on the code) there is separate help in the app: the MCP tool
`formwerk_hilfe` with the topics from `formwerk/src/fern/hilfe/`. The handbooks are in [`docs/`](../docs/):
[Remote control](../docs/remote-control.md) and [Plugins](../docs/plugin-guide.md).

If you only have a task ("Work off issue #N" or "patrol round"), start with the **worker instructions**
[`formwerk-mitmachen/WORKER.md`](formwerk-mitmachen/WORKER.md): the whole procedure from issue to PR, with stop rules.

| Skill | Load when the agent … |
|---|---|
| [`formwerk-mitmachen`](formwerk-mitmachen/SKILL.md) | looks for or claims an issue, opens a PR, reads review or CI results, looks up labels; with [`WORKER.md`](formwerk-mitmachen/WORKER.md) for a single task and the patrol round |
| [`formwerk-befehle`](formwerk-befehle/SKILL.md) | creates or changes a command: registry, catalog, execution, key, context bar, script help |
| [`formwerk-plugins`](formwerk-plugins/SKILL.md) | builds a new template as a cell plugin or changes a bundled plugin (Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand, Deko): `formwerk/plugins/` with `plugin.json` and `plugin.js` |
| [`formwerk-erzeuger`](formwerk-erzeuger/SKILL.md) | changes a built-in generator (Gehäuse, Scharnier, Bajonett, Magnet, Inlay, Text, Stempel, Eurorack) or works on the generator framework: plan, build, questions, panel, recipe |
| [`formwerk-oberflaeche`](formwerk-oberflaeche/SKILL.md) | works on the UI, panels, color schemes, style tokens or product text |
| [`formwerk-tests`](formwerk-tests/SKILL.md) | writes or runs tests: unit (WASM and native), SSR UI, E2E, time budgets |
| [`formwerk-fern`](formwerk-fern/SKILL.md) | works on remote control, `formwerk-cli`, MCP tools or help topics |
| [`formwerk-release`](formwerk-release/SKILL.md) | builds a version, packages, the installer, the updater or the native kernel |
