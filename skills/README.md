# Skills für Agenten

Anleitungen für die Arbeit **am** Formwerk-Repo, je eine pro Arbeitsart. Jeder Ordner ist ein Skill im Format
[Agent Skills](https://agentskills.io): eine `SKILL.md` mit Name und Beschreibung, wann sie zu laden ist.
[`AGENTS.md`](../AGENTS.md) ist der Wegweiser dorthin; die harten Regeln stehen dort und gelten immer.

Für das **Modellieren mit Formwerk** über MCP (nicht am Code) gibt es eigene Hilfe in der App: das MCP-Werkzeug
`formwerk_hilfe` mit den Themen aus `formwerk/src/fern/hilfe/`.

| Skill | Laden, wenn der Agent … |
|---|---|
| [`formwerk-mitmachen`](formwerk-mitmachen/SKILL.md) | ein Issue sucht, beansprucht, einen PR öffnet, Review oder CI-Ergebnisse liest, Labels setzt |
| [`formwerk-befehle`](formwerk-befehle/SKILL.md) | einen Befehl anlegt oder ändert: Register, Katalog, Ausführung, Taste, Kontextleiste, Skript-Hilfe |
| [`formwerk-erzeuger`](formwerk-erzeuger/SKILL.md) | eine parametrische Vorlage (Erzeuger) baut oder ändert: Plan, Bau, Fragen, Panel, Rezept |
| [`formwerk-oberflaeche`](formwerk-oberflaeche/SKILL.md) | an Oberfläche, Panels, Farbwelten, Stil-Tokens oder Produkttext arbeitet |
| [`formwerk-tests`](formwerk-tests/SKILL.md) | Tests schreibt oder laufen lässt: Unit (WASM und nativ), SSR-UI, E2E, Zeitbudgets |
| [`formwerk-fern`](formwerk-fern/SKILL.md) | an Fernsteuerung, `formwerk-cli`, MCP-Werkzeugen oder Hilfe-Themen arbeitet |
| [`formwerk-release`](formwerk-release/SKILL.md) | eine Version, Pakete, den Installer, den Updater oder den nativen Kern baut |
