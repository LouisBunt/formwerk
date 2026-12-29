# Fernsteuerung: Terminal und MCP

Formwerk lässt sich vom Terminal, aus eigenen Programmen und von KI-Agenten über MCP bedienen. Die Fernsteuerung nutzt
dieselben Befehle und Fragen wie Maus und Tastatur, nur ohne Klicks. Sie läuft lokal über einen Unix-Socket ohne
Netzwerk-Port und führt keinen Code aus. Arbeitet ein Agent in deinem offenen Fenster, siehst du jeden Schritt und hast
jederzeit Vorrang.

Diese Anleitung ist für alle, die Formwerk aus dem Terminal oder mit einem Agenten bedienen, und für alle, die eigene
Clients bauen. „Du“ bist dabei die Person am Fenster, „Client“ ist das Programm, das Formwerk fernsteuert. Die
Feinheiten für Agenten stehen zusätzlich in der eingebauten Hilfe (siehe [Weiterlesen](#weiterlesen)).

**Inhalt:** [Was die Fernsteuerung kann](#was-die-fernsteuerung-kann) · [Einrichten](#einrichten) ·
[Befehle per Fern](#befehle-per-fern) · [Sichtbar oder unsichtbar](#sichtbar-oder-unsichtbar) ·
[Stapel, Verlauf und Rezepte](#stapel-verlauf-und-rezepte) · [Sicherheit](#sicherheit) ·
[MCP-Werkzeuge](#mcp-werkzeuge) · [Protokoll](#protokoll) · [Grenzen](#grenzen) · [Weiterlesen](#weiterlesen)

## Was die Fernsteuerung kann

- **Befehle ausführen:** jeden Befehl der Befehlssuche, auch die aus Plugins – mit Antworten auf seine Fragen
  ([Kurzschrift](#kurzschrift)) oder mit Parametern in Millimetern. Jeder Befehl ist ein Schritt im Verlauf.
- **Lesen und prüfen:** Szene, Objekte, Flächen und Kanten; messen (Ø, Abstand, Winkel, Wandstärke), Kollisionen
  suchen, Prüfbilder machen.
- **Ändern:** Auswahl, Name, Sichtbarkeit, Farbe, Gruppe, Lage; parametrische Teile (Erzeuger) anlegen und ändern.
- **Viele Schritte als einer:** Stapel mit Prüf-Schritten und Rollback; Rezepte, also Teile mit benannten Maßen, die
  sich später neu abspielen lassen.
- **Verlauf:** Rückgängig, Wiederholen, Marken.
- **Dateien:** Projekte öffnen, speichern und einfügen, importieren und exportieren – ohne Dateidialog.
- **Ansicht:** Kamera und Anzeige im Fenster, dazu der Live-Modus mit Zeiger und Schrittleiste.

Zwei fertige Wege führen hinein, beide über dieselbe Client-Bibliothek: das Terminal-Programm `formwerk-cli` und der
MCP-Server `formwerk-cli mcp` für Agenten wie Claude Code oder Codex. Eigene Programme sprechen das
[Protokoll](#protokoll) direkt.

Einheiten sind Millimeter und Grad. Z zeigt nach oben, die Grundebene liegt bei Z = 0, der Ursprung in der Mitte,
„vorne“ ist −Y. Formwerk kennt keine Druckergrenzen.

Die Fernsteuerung ist an, sobald Formwerk unter Linux läuft. `FORMWERK_FERN=0` beim Start schaltet sie ab.

## Einrichten

### Terminal: formwerk-cli

`formwerk-cli` gehört zu jeder Installation. Aus dem Setup und dem pacman-Paket läuft es mit dem Node, das im
Formwerk-Programm steckt; ein Node im System ist dafür meist nicht nötig.

| Installation | Aufruf |
|---|---|
| Setup „Für mich“ | `~/.local/bin/formwerk-cli` |
| pacman-Paket (systemweit) | `/opt/Formwerk/resources/fern/formwerk-cli`, bei Bedarf in den `PATH` verlinken: `ln -s /opt/Formwerk/resources/fern/formwerk-cli ~/.local/bin/formwerk-cli` |
| Quellcode (Ordner `formwerk/`) | `node scripts/formwerk-cli.ts …` oder `npm run fern -- …` (Node ≥ 23.6); `npm run build:fern` baut das Bündel `dist-fern/formwerk-cli.mjs` |
| nur das AppImage | `./Formwerk-<version>.AppImage --appimage-extract 'resources/fern/*'`, dann `FORMWERK_APP=<Pfad zum AppImage> node squashfs-root/resources/fern/formwerk-cli.mjs …` (braucht Node im System) |

Erste Schritte:

```bash
formwerk-cli status                                  # läuft Formwerk? (startet nichts)
formwerk-cli starten                                 # an das offene Fenster andocken – oder Formwerk sichtbar starten
formwerk-cli befehle quader                          # Befehle finden
formwerk-cli befehle --ids koerper.quader --ablauf   # Fragen, Hinweise und Beispiele eines Befehls
formwerk-cli befehl koerper.quader @0,0,0 "60 40" 5  # Quader 60 × 40 × 5 mm auf der Grundebene
formwerk-cli szene                                   # Objekte mit Hülle und Volumen
formwerk-cli bild pruefen.png --ansicht raster       # Prüfbild: iso, vorne, oben, rechts in einem Bild
formwerk-cli export stl teil.stl                     # für den Slicer
formwerk-cli undo                                    # Rückgängig
formwerk-cli hilfe                                   # alle Unterbefehle und die Hilfethemen
formwerk-cli hilfe stapel                            # ein Hilfethema (dieselben Texte wie formwerk_hilfe)
```

- **Ausgabe:** lesbar und kurz (Objekte mit Hülle und Volumen); `--voll` liefert die volle Form, `--json` das rohe
  Ergebnis, etwa `formwerk-cli --json szene | jq '.objekte[].name'`.
- **Schalter für alle Unterbefehle:** `--socket PFAD`, `--start andocken|unsichtbar|nie`, `--zeitlimit S`.
  `status`, `warten`, `log` und `live` ohne Angaben starten nie etwas; die meisten anderen Unterbefehle starten
  Formwerk sichtbar, wenn es nicht läuft (`--start nie` verhindert das).
- **Exit-Codes:** 0 ok · 1 Fehler der App · 2 Aufruf falsch · 3 keine App erreichbar · 4 Zeitlimit · 130 mit Strg-C
  abgebrochen. Strg-C bricht den laufenden Aufruf ab, ein zweites Strg-C beendet sofort.
- **Hilfethemen:** `formwerk-cli hilfe <thema>` gibt das Thema des MCP aus (`arbeitsweise`, `kurzschrift`, `bezuege`,
  `stapel`, `rezepte`, `messen`, `bilder`, `live`, `fallen`, `kosten`; Groß/klein egal, ein eindeutiger Anfang genügt),
  `hilfe themen` listet sie mit Zweck, ein unbekanntes Thema antwortet mit der Liste (Exit 2). `hilfe` allein zeigt die
  Befehlsübersicht und darunter die Themen. Die Texte nennen die MCP-Werkzeuge; in der CLI heißen sie ohne
  `formwerk_` (`formwerk_stapel` = `stapel`, `formwerk_objekt_info` = `info`).
- **Dateipfade:** Eingabedateien (`stapel`, `rezept anlegen|aendern`) wie auch die Pfade von `bild`, `export`, `import`,
  `oeffnen`, `speichern` gelten relativ zum Arbeitsordner des Aufrufers (`~/` und absolute Pfade bleiben). Unter
  `npm run fern -- …` läuft die CLI im Paketordner; dort zählt der Ordner, aus dem npm gerufen wurde (`INIT_CWD`), und
  wird auch der App als Arbeitsordner genannt. Fehlt eine Datei, nennt die Meldung den vollen Pfad und den Arbeitsordner.
- `formwerk-cli liste` zeigt alle laufenden Instanzen mit ihrem Socket, `formwerk-cli rpc <methode> [json]` ruft jede
  Methode des [Protokolls](#methoden) direkt auf.

### MCP-Server

`formwerk-cli mcp` ist ein MCP-Server über stdio. Er wird einmal im MCP-Client eingetragen. `formwerk-cli einrichten`
zeigt die passenden Einträge für die Installation, aus der du es aufrufst, und ändert selbst nichts:

```bash
formwerk-cli einrichten                # Einträge für Claude Code und Codex
formwerk-cli einrichten --unsichtbar   # dieselben mit FORMWERK_START=unsichtbar
formwerk-cli einrichten --erlauben     # dazu Freigaben für lesende Werkzeuge in Claude Code
formwerk-cli einrichten --entwicklung  # nur im Quellcode: zweiter Eintrag „formwerk-dev“, unsichtbar
```

Eingetragen wird der absolute Pfad von `formwerk-cli`. Warnt `einrichten`, der Pfad liege in einem eingehängten
AppImage, trägst du bei der Installation „Für mich“ stattdessen den Starter `~/.local/bin/formwerk-cli` ein.

### Claude Code

```bash
claude mcp add formwerk --scope user -- /opt/Formwerk/resources/fern/formwerk-cli mcp      # pacman-Paket
claude mcp add formwerk --scope user -- "$HOME/.local/bin/formwerk-cli" mcp                # Setup „Für mich“
claude mcp add formwerk --scope user -- node <klon>/formwerk/scripts/formwerk-cli.ts mcp   # Quellcode
claude mcp list                                                                             # prüfen
```

- Befehle und Stapel dürfen bis 900 s rechnen: `MCP_TOOL_TIMEOUT=960000` in der Umgebung von Claude Code setzen.
- Statt andocken eine eigene unsichtbare Instanz: `-e FORMWERK_START=unsichtbar` vor `--` ergänzen.
- Die Prompts des Servers erscheinen als `/mcp__formwerk__bauen`, `…__aendern`, `…__vorfuehren` und `…__pruefen`.

### Codex

Am besten in `~/.codex/config.toml`:

```toml
[mcp_servers.formwerk]
command = "/opt/Formwerk/resources/fern/formwerk-cli"   # absoluter Pfad deiner Installation
args = ["mcp"]
env_vars = ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_STATE_HOME", "DBUS_SESSION_BUS_ADDRESS"]
startup_timeout_sec = 60   # erster Start samt Geometriekern
tool_timeout_sec = 960     # Befehle und Stapel dürfen bis 900 s laufen

[mcp_servers.formwerk.env]
FORMWERK_START = "andocken"   # oder "unsichtbar" bzw. "nie" (nur verbinden)
```

Codex gibt MCP-Servern nur wenige Umgebungsvariablen mit. `env_vars` reicht die Sitzung durch: Ohne `XDG_RUNTIME_DIR`
sucht der Server den Socket unter `/run/user/<uid>`, ohne `WAYLAND_DISPLAY` bzw. `DISPLAY` kann er Formwerk nicht
sichtbar starten. Kurzform per Befehl: `codex mcp add formwerk -- <pfad>/formwerk-cli mcp`, danach `env_vars` und die
Fristen in `config.toml` nachtragen. Prüfen: `codex mcp list`.

### Andere MCP-Clients

Jeder Client, der stdio-Server startet, kann `formwerk-cli mcp` nutzen. Viele nehmen eine Konfiguration dieser Form:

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

Worauf es ankommt:

- **Umgebung:** `XDG_RUNTIME_DIR` (dort liegt der Socket), zum sichtbaren Starten `WAYLAND_DISPLAY` oder `DISPLAY`.
- **Fristen:** Werkzeuge dürfen bis 900 s rechnen, die Frist des Clients sollte darüber liegen. Schickt der Client ein
  `progressToken`, kommen Fortschrittsmeldungen (`notifications/progress`).
- **Bilder:** `formwerk_bild` liefert ein PNG als Bild-Inhalt. Zeigt ein Client keine Bilder, schreibt
  `formwerk_export` mit der Endung `.png` das Bild als Datei.
- **Rückfragen:** Kann der Client Elicitation, fragt der Server vor heiklen Schritten dich selbst
  (siehe [Du hast Vorrang](#du-hast-vorrang)).
- Der Server schreibt nach stdout nur MCP-Nachrichten, seine Hinweise gehen nach stderr.

### Umgebungsvariablen

| Variable | Wirkung |
|---|---|
| `FORMWERK_START` | Client: `andocken` (Standard), `unsichtbar` oder `nie`, wie `--start`. Mit `nie` startet der MCP-Server nichts, auch nicht auf Wunsch des Agenten; er verbindet nur. |
| `FORMWERK_APP` | Client: Programm zum Starten – Pfad, AppImage, Ordner `formwerk/` des Quellcodes oder `entwicklung` |
| `FORMWERK_FERN_SOCKET` | Client und App: genau diesen Socket nutzen (CLI: `--socket`); die App bindet dort, wenn sie damit startet. Für eine unsichtbare Instanz muss er frei sein und darf nicht der Standard-Socket sein. |
| `FORMWERK_DIST` | anderer Build-Ordner beim Start aus dem Quellcode |
| `FORMWERK_FERN=0` | App: Fernsteuerung aus |
| `FORMWERK_MCP_PROTOKOLL` | MCP-Server: je Aufruf eine Messzeile (JSONL: Zeit, Werkzeug, Dauer, Bytes, Bildpixel, Fehler) in diese Datei |

## Befehle per Fern

### Befehle finden

Die Befehle sind dieselben wie in der Befehlssuche der App. `formwerk_befehle {suche: "fillet"}` bzw.
`formwerk-cli befehle rundung` findet sie, deutsch oder englisch, und nennt Id, Name und Zweck; ohne Suche kommen nur
die Ids je Gruppe. Mit `ids` und `detail: "hilfe"` (CLI: `--ids … --ablauf`) kommt die Skript-Hilfe eines Befehls: was
vorher gewählt sein muss, die Fragen der Reihe nach, Hinweise und Beispiele. Jedes Beispiel läuft zugleich als
automatischer Test – passt eine Hilfe nicht mehr zu ihrem Befehl, fällt das dort auf und nicht erst bei einem Agenten.

Die Suche kennt auch die deutschen Wörter, die man statt des Befehlsnamens sagt: `vereinigen`, `verbinden` und `union`
finden Vereinen, `subtrahieren` und `abzug` Abziehen, `bohren` und `Loch` Bohrung und Loch, `abrunden` die Rundung,
`anfasen` die Fase (Tabelle `ERSATZWOERTER` in `src/befehle/register.ts`; Treffer über ein Ersatzwort stehen hinter
denen, die das getippte Wort selbst trifft). Mehrere Befehls-Ids als Wörter
(`formwerk-cli befehle koerper.quader koerper.zylinder --voll`) gelten als `ids`, nicht als Suchtext.

**Parameter-Felder:** Viele Befehle nehmen statt Antworten ein `parameter`-Objekt (`formwerk_befehl {id, parameter}`,
CLI `befehl <id> --parameter '{…}'`). Die Felder als kurzer Text – je Feld Name, Typ mit Grenzen, Pflicht oder Vorgabe –
liefert `formwerk_befehle {ids, detail: "felder"}` bzw. `formwerk-cli befehle --ids koerper.zylinder --schema` (auch
`befehl koerper.zylinder --schema`); `detail: "hilfe"` (`--ablauf`) nennt sie unter dem Ablauf mit. Das JSON-Schema
bleibt: `detail: "schema"` (CLI mit `--json`). Befehle ohne `parameter` stehen mit Hinweis in `ohneSchema`. Die Felder
der Erzeuger (Quader, Gehäuse …) zeigt `formwerk-cli erzeuger [art] [--objekt id]` im selben Format.
`befehl <id> --name N --als $alias` benennt das neue Objekt und gibt ihm einen Alias.

Befehle, die einen Dateidialog öffnen oder nur die Oberfläche betreffen, laufen nicht per Fern. Sie antworten mit
`verboten` und nennen unter `stattdessen` den Weg, etwa `projekt.speichern` statt „Speichern unter …“ oder
`export.datei` statt des Export-Dialogs.

### Kurzschrift

Ein Befehl stellt Fragen; `antworten` beantwortet sie der Reihe nach, je Frage eine.

| Antwort | Bedeutung |
|---|---|
| `"@x,y,z"` | Punkt in Welt-mm mit Dezimalpunkt, z. B. `"@10,5.5,0"` |
| `"@x,y,z\|objekt\|tag"` | Punkt auf einer Körperfläche; `objekt` ist Id oder eindeutiger Name, statt des Tags geht eine Rolle |
| `"@mitte\|objekt\|rolle"` | die Mitte dieser Fläche |
| `"40 20"` | Zahlen für die Felder der Befehlsleiste; `"2,5"`, `"40/2"` und `"1cm"` gehen auch |
| `"_"` | Feld leer lassen: `"_ _ 9.95"` setzt nur das dritte Feld |
| `"x"`, `"y"`, `"z"` | Achse sperren |
| `"gruppe=wert"` oder Optionsname | Option wählen, z. B. `"typ=senkkopf"` oder `"abziehen"` |
| `"feld=wert"` | ein einzelnes Feld, z. B. `"hoehe=12"` |
| `"fertig"` | Enter: schließt ab |

Jede Antwort geht auch als JSON: `{"punkt": [x, y, z]}`, `{"werte": [40, 20]}`, `{"wahl": "M3", "gruppe": "groesse"}`,
`{"feld": "hoehe", "wert": 12}`, `{"text": "Hallo"}`, `{"fertig": true}`, `{"achse": "z"}`.

Beispiele für `formwerk_befehl` bzw. `befehl.ausfuehren`:

- Quader 60 × 40 × 5 ab dem Ursprung: `{"id": "koerper.quader", "antworten": ["@0,0,0", "60 40", "5"]}`
- Zylinder r = 5, Höhe 12 bei (10, 10): `{"id": "koerper.zylinder", "antworten": ["@10,10,0", "5", "12"]}`
- M3-Durchgangsloch mitten in die Oberseite eines Quaders 20 × 20 × 10 ab dem Ursprung (Oberseite Z = 10):
  `{"id": "koerper.bohrung", "antworten": ["groesse=M3", "typ=durchgang", "passung=normal", "@10,10,10", "fertig"]}`

Regeln:

- **Alles oder nichts.** Fehlt eine Antwort oder passt eine nicht, bricht der Befehl ab, und nichts ändert sich. Der
  Fehler nennt die offene Frage und eine passende Antwort, damit sich ein Agent selbst korrigieren kann. Überzählige
  Antworten ergeben nur eine Warnung.
- **Ohne Maus** zeigen getippte Maße nach +X/+Y der Ebene. Für eine andere Richtung die Gegenecke als Punkt angeben.
- **Feste Startwerte.** Fern-Läufe beginnen bei den festen Startwerten eines Befehls, nicht bei der zuletzt benutzten
  Wahl (`vorgaben: "zuletzt"` ändert das). Was zählt, trotzdem ausdrücklich angeben.

### Parameter statt Fragen

Häufige Befehle nehmen statt der Antworten `parameter` in Welt-mm und Grad. Derselbe Aufruf ergibt dann immer dasselbe
Teil:

```json
{"id": "koerper.quader", "parameter": {"ecke": [0, 0, 0], "groesse": [20, 20, 10]}}
```

Welche Parameter ein Befehl nimmt, zeigt `formwerk_befehle {ids: ["koerper.quader"], detail: "schema"}`. Dazu gilt an
jedem Befehl: `name` benennt das erste neue Objekt, `als: "$platte"` vergibt einen Alias für spätere Aufrufe,
`pruefen: true` ist ein Probelauf (rechnen, berichten, zurücksetzen – kein Verlaufsschritt), und `notiz` erscheint im
Live-Modus unter dem Schritt.

### Bezug auf Objekte und Teile

**Objekte** nennt man über ihre Id, ihren eindeutigen Namen (`"Quader 1"`) oder einen Alias (`"$platte"`). Passt ein
Name auf mehrere Objekte, kommt `mehrdeutig` mit den Kandidaten.

**Flächen und Kanten** (Teilbezüge):

- ein Tag: `{"objekt": "Quader 1", "art": "kante", "tag": 7}`, mehrere mit `"tags": [7, 9]`
- eine Abfrage: `{"objekt": "Quader 1", "art": "kante", "filter": {"z": 10}, "anzahl": 4}` – ohne `objekt` über alle
  sichtbaren Körper; `anzahl` prüft die Trefferzahl: Stimmt sie nicht, gibt es einen Fehler, und nichts ändert sich
- eine Rolle: `{"objekt": "Gehäuse", "rolle": "deckel-aussen"}` – stabile Flächennamen, die `formwerk_objekt_info`
  nennt

Tags gelten nur bis zur nächsten Änderung des Objekts; für Folgeschritte deshalb Abfragen oder Rollen nehmen. Ein
Filter verlangt alle Angaben zugleich (Welt-mm und Grad): `typ`, `normale`, `richtung`, `z`, `in`, `radius`,
`extrem` (`oben`, `unten`, `vorne` …), `kante` (`konvex`, `konkav`, `glatt`), `angrenzend`, `loch`, `achse`, `laenge`,
`flaeche`, `rolle`, `naechsteZu`, `nicht`, `oder` und `sortieren`.

Am sichersten wählt man direkt im Befehl – ein Aufruf, und zwischendurch kann sich die Auswahl nicht ändern. Alle
Außenkanten außer Kreisen 1 mm fasen:

```json
{"id": "bearbeiten.fase",
 "auswahl": {"teile": [{"objekt": "Quader 1", "art": "kante", "filter": {"kante": "konvex", "nicht": {"typ": "kreis"}}}]},
 "antworten": ["1"]}
```

`formwerk_teile_suchen` zeigt vorher, was eine Abfrage trifft, und liefert fertige Bezüge; es wählt nichts aus.
`formwerk_auswahl` setzt die Auswahl als eigenen Schritt. Regionen, also geschlossene Kurvenbereiche zum Hochziehen,
heißen `region:<Ebene>:<Nr>` und ändern sich, wenn sich Kurven ändern. Punkte und Elemente einer Skizze sind Teile mit
`"art": "element"`.

### Offen lassen

Mit `offenLassen: true` bleibt ein Befehl an der offenen Frage stehen (`status: "wartet"`), statt abzubrechen.
`befehl.anforderung` liest die Frage samt Feldern, Optionen und Infozeilen, `befehl.antworten` geht weiter,
`befehl.abbrechen` beendet ihn ohne Änderung; im MCP erledigt das alles `formwerk_befehl_antworten`.

Ein offener Befehl gehört der Verbindung, die ihn gestartet hat. Er endet mit ihr, nach seiner Frist (`fristMs`,
Standard 300 s, höchstens 900 s) oder wenn du Esc drückst. Solange er wartet, bekommen andere ändernde Aufrufe
`belegt`; lesende laufen weiter. Im Terminal hält `formwerk-cli befehl <id> … --offen` die Verbindung und liest weitere
Antworten zeilenweise von der Eingabe, auch aus einer Pipe; eine leere Zeile oder Strg-D bricht ab.

### Lesen, Messen, Bilder

Jedes Ergebnis nennt Hülle (`min`, `max`) und Volumen der neuen und geänderten Objekte. Das ist der schnellste Weg zu
prüfen, ob ein Schritt getan hat, was er sollte. Für mehr:

- `formwerk_szene` – Objekte mit Hülle, Volumen und Gruppe, dazu Auswahl und Stand, seitenweise; mit `seit: <stand>`
  nur die Änderungen seitdem und wer sie gemacht hat
- `formwerk_objekt_info` – ein Objekt im Detail: Flächen und Kanten seitenweise mit Nachbarn, Knick und Löchern,
  Rollen, Erzeuger-Parameter; bei Netzen die Dreiecke und ob sie dicht sind
- `formwerk_messen` – Ø, Länge, Fläche, Volumen, kürzester Abstand, Mitte–Mitte, Winkel, Wandstärke, Kollision und
  Überlappung, exakt am Geometriekern
- `formwerk_kollisionen` – alle Körper der Szene gegeneinander: Kollisionen und zu kleine Abstände
- `formwerk_bild` – ein Prüfbild mit eigener Kamera, standardmäßig ortho mit Angabe mm je Pixel: 640 × 480
  (≈ 400 Bild-Token), Raster und Kacheln 1024 × 768, höchstens 2048 Pixel je Kante. Es kann Objekte isolieren oder
  ausblenden, Teile hervorheben, schneiden, Maße, Lineal und Gitter einzeichnen und ein Scharnier fürs Bild aufklappen.
  Deine Kamera und deine Auswahl bleiben, wie sie sind.
- `formwerk_meldungen` – Meldungen und Fehler der App; mit `quelle: "log"` das Ende der Logdatei

Bilder kosten Platz im Kontext eines Agenten, die Zahlen in den Ergebnissen reichen meist. Als Datei:
`formwerk_export {pfad: "….png", bild: {…}}` bzw. `formwerk-cli bild`. `formwerk_ansicht` dagegen ändert, was du
siehst (Kamera, Ortho, Raster, eine kurze Hervorhebung) – das soll ein Agent nur auf deinen Wunsch tun.

## Sichtbar oder unsichtbar

### Andocken: im offenen Fenster

Standard ist **andocken**: CLI und MCP-Server verbinden sich mit dem Formwerk, das schon läuft, und arbeiten in deiner
Szene. Läuft keins, starten sie Formwerk sichtbar; es bleibt danach offen. Lesende MCP-Werkzeuge starten nie etwas, sie
verbinden nur.

Was du siehst:

- In der Statusleiste steht ⌁ mit den verbundenen Clients und dem, was einer gerade ändert.
- Bedient ein Client einen Befehl, steht in der Befehlsleiste „⌁ ferngesteuert von …“.
- Im Live-Modus fährt ein Zeiger durchs Fenster, und eine Leiste listet die Schritte (nächster Abschnitt).

Der MCP-Server trennt sich nach 60 s ohne Aufruf und verbindet beim nächsten Aufruf neu. So belegt eine ruhende
Sitzung keine der acht Verbindungen, die die App annimmt.

### Live-Modus: Zeiger und Leiste

Arbeitet ein Client in deinem Fenster, spielt Formwerk jeden ändernden Aufruf vor: Ein violetter Zeiger mit dem Namen
des Clients fährt zum Werkzeugknopf oder in die Befehlssuche und tippt dort den Namen, zeigt die betroffenen Flächen
und Kanten und tippt die Zahlen in die Felder; dann läuft der Befehl. Das Vorspiel ist eine Überlagerung – die echten
Knöpfe und Felder bleiben unberührt, und gestartet wird nur einmal.

Die Leiste über der 3D-Ansicht zeigt „… arbeitet: …“ mit dem Namen des Clients (z. B. „Claude“, „Codex“ oder
„Terminal“), dem Auftrag, dem Schritt und dem Fortschritt. Dazu:

- **Pause/Weiter** und **Stopp**, auch zwischen zwei Aufrufen,
- **Tempo:** Lernen (mit Erklärungen, bis 12 s Vorspiel je Aufruf), Normal (bis 2,5 s), Schnell (bis 1 s) und Sofort
  (kein Vorspiel); ein Stapel hat ein eigenes, gedeckeltes Budget. Ist im System „Bewegung reduzieren“ eingestellt,
  gilt Sofort, solange du nichts anderes wählst.
- **Zeiger** an oder aus,
- die Liste der Schritte, jeder mit ↶ „bis hier zurück“. Das legt einen neuen Verlaufsschritt mit dem damaligen Stand
  an; hast du danach selbst gearbeitet, fragt die Leiste erst. Nach einem fertigen Auftrag gibt es „Alles zurück“.

Ein Agent benennt seinen Auftrag mit `formwerk_live {auftrag: "Halter 30 mm"}` und meldet ihn mit `{fertig: true}` ab
(CLI: `formwerk-cli live --auftrag "…"` bzw. `--fertig`). Eine `notiz` (bis 120 Zeichen) an Befehl, Stapel, Objekt oder
Erzeuger steht unter dem Schritt. Tempo, Zeiger und „Kamera folgt“ darf ein Client nur für diese Sitzung setzen: Was du
in der Leiste selbst gewählt hast, gewinnt, und gespeichert wird nur deine Wahl (Einstellung `live`).

### Du hast Vorrang

- **Nie gesperrt.** Du kannst jederzeit die Ansicht drehen, wählen und eigene Befehle starten.
- **Esc bricht ab.** Bedient ein Client gerade einen Befehl, wirken Tasten nicht, nur Esc: Es beendet den Fernbefehl
  (`abgebrochen` mit `durch: "nutzer"`). Klicks in die Ansicht beantworten ihn nicht. Startest du selbst einen Befehl,
  endet der Fernbefehl ebenfalls (`durch: "neuer_befehl"`).
- **Dein Befehl läuft.** Dann antworten ändernde Fernaufrufe mit `belegt`. `warteBisFrei` (bis 60 s) lässt einen
  Aufruf erst warten; `laufendenAbbrechen: true` bräche deinen Befehl ab und ist nur für deinen ausdrücklichen Wunsch
  gedacht. Statt zu pollen, wartet `formwerk_warten {bis: "frei"}` bzw. `{bis: "aenderung"}`.
- **Zwischen zwei Aufrufen** darfst du alles. Ein Client erkennt deine Änderungen am Stand: Mit `erwarteterStand`
  endet ein Aufruf mit `stand_veraltet`, wenn sich seitdem etwas geändert hat, und `formwerk_szene {seit: <stand>}`
  zeigt, was sich geändert hat und von wem.
- **Pause:** Der nächste ändernde Aufruf wartet, bis du „Weiter“ drückst – höchstens 30 s, dann kommt `pausiert`.
- **Auto-Pause:** Ein Klick oder eine Taste von dir, während der Zeiger etwas vorspielt, hält den Client an
  („Pausiert – du bist dran“), bis du „Weiter“ drückst. Kamera drehen und zoomen zählt nicht; Esc bricht das Vorspiel
  ab.
- **Stopp:** Der laufende Aufruf endet, ein Stapel oder Rezept wird ganz zurückgesetzt. Danach lehnt Formwerk jeden
  ändernden Aufruf mit `gestoppt` ab, bis du den Client in der Leiste wieder zulässt. Bittet er mit
  `formwerk_live {freigeben: true}` darum, fragt dich die Leiste (bis zu 2 min); ohne dein Ja bleibt es beim Stopp.
  Lesen geht immer.
- **Nichts über deine Schritte hinweg.** Ein Stapel setzt nie über einen Schritt von dir zurück
  (`zurueckgesetzt: false` mit Grund), `verlauf.zuruecksetzen` nur mit `auchNutzer`, und ↶ in der Leiste fragt erst.
- **Gesperrte Objekte** (Schloss im Szenenbaum) ändert die Fernsteuerung nicht. Sperren darf sie, entsperren kannst
  nur du.
- **Rückfragen.** Bevor `verwerfen`, `ueberschreiben`, `laufendenAbbrechen`, `auchNutzer` oder das Schließen deines
  Fensters wirken, fragt der MCP-Server dich im Chat – sofern der Client Rückfragen (Elicitation) kann. Sonst gilt die
  Regel aus der Anleitung des Servers: nur auf deinen ausdrücklichen Wunsch.

### Unsichtbare Instanz

Auf Wunsch arbeitet ein Client in einer **eigenen Instanz ohne Fenster**: `formwerk_app {unsichtbar: true}`,
`FORMWERK_START=unsichtbar` oder `--start unsichtbar`. Sie hat einen eigenen Nutzerordner und einen eigenen Socket,
öffnet nie einen Dialog und hat keinen Live-Modus; jedes ändernde MCP-Ergebnis trägt den Hinweis „⧉ unsichtbar“. Sie
gehört dem Client, der sie gestartet hat:

- Der MCP-Server beendet sie mit seiner Sitzung. Ungespeichertes legt er vorher unter
  `$XDG_STATE_HOME/formwerk/unsichtbar-sicherung/` ab (Vorgabe `~/.local/state/…`); die letzten zehn bleiben.
- `formwerk-cli starten --unsichtbar` hält eine Instanz bis Strg-C und nennt ihren Socket; andere Terminals nutzen sie
  mit `FORMWERK_FERN_SOCKET=<socket> formwerk-cli …`. Ungespeichertes geht beim Beenden verloren. Ein einzelner Aufruf
  mit `--start unsichtbar` startet eine Instanz nur für diesen Aufruf.
- Sie beendet sich selbst, 10 s nachdem ihr letzter Client gegangen ist.

**Übergeben:** `formwerk_projekt {aktion: "uebergeben"}` speichert das Projekt der unsichtbaren Instanz (Vorgabe:
`~/.local/state/formwerk/uebergabe/`), dockt an dein Fenster an, startet es bei Bedarf und fragt dich – im Chat, wenn
der Client das kann, sonst in der Leiste: „In meine Szene einfügen“, „Als eigenes Projekt öffnen“ oder „Später“.
Einfügen ist ein einziger Verlaufsschritt. Der Aufruf wartet höchstens 120 s auf deine Wahl, danach bleibt die Frage in
der Leiste stehen. Mit `danach: "fenster"` endet die unsichtbare Instanz, sonst bleibt sie für weitere Arbeit bereit.

## Stapel, Verlauf und Rezepte

### Stapel

`formwerk_stapel` (Methode `stapel.ausfuehren`, CLI `formwerk-cli stapel datei.json`) führt viele Schritte als
**einen** Verlaufsschritt aus. Du nimmst ihn mit einem Strg+Z zurück, die Teilschritte bleiben im Verlauf lesbar. Ein
Halter in einem Aufruf:

```json
{"name": "Halter", "schritte": [
  {"befehl": "koerper.quader", "antworten": ["@0,0,0", "30 20", "10"], "als": "$basis"},
  {"befehl": "koerper.quader", "antworten": ["@10,5,0", "5 5", "10"], "als": "$loch"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$basis", "$loch"]}},
  {"objekt": {"ids": ["$basis"], "name": "Halter", "ausrichten": {"z": "min", "x": "mitte", "y": "mitte"}}},
  {"pruefe": {"objekt": "$basis", "min": [-15, -10, 0], "max": [15, 10, 10], "volumen": 5750}}
]}
```

- **Schritte:** `{befehl, antworten?, parameter?, auswahl?, als?}` wie ein Befehl · `{objekt: {…}}` wie
  `formwerk_objekt` · `{erzeuger: {art, parameter?, als?}}` legt ein parametrisches Teil an · `{setzen: {id,
  parameter}}` ändert es · `{pruefe: {…}}` vergleicht Hülle (± 0,01 mm), Volumen (relativ ± 1e-4), Gültigkeit oder ein
  Maß über `messen`.
- **Aliase:** `als: "$x"` ist das erste neue Objekt des Schritts (ohne neues das geänderte), weitere heißen `$x.2` …,
  die Teile eines Satzes `$x.deckel`. Sie gelten in den späteren Schritten und im MCP danach in der ganzen Sitzung.
- **Fehler:** Scheitert ein Schritt oder eine Prüfung, geht alles genau zurück (`stapel_fehler` mit Index, Ist und
  Soll). `beiFehler: "stoppen"` behält das Angewendete. Hast du zwischendurch selbst gearbeitet oder Esc gedrückt,
  bleibt stehen, was schon angewendet ist (`zurueckgesetzt: false`).
- **Probelauf:** `pruefen: true` rechnet, berichtet Hülle und Volumen und setzt zurück.
- **Grenzen:** höchstens 200 Schritte, Frist 600 s (mit `zeitlimitS` bis 900 s).

### Verlauf und Marken

`formwerk_verlauf` (Methoden `verlauf.*`) macht Schritte rückgängig oder wiederholt sie – um eine Zahl von Schritten
oder `bis` zu einem Stand. `liste` zeigt die Schritte, die neuesten zuerst, mit ihrer Herkunft (du oder welcher
Client) und dem Stand. Eine `marke` hält eine Stelle 10 min lang fest; `zuruecksetzen {marke}` geht genau dorthin,
aber nie über deine Schritte hinweg (`auchNutzer` nur auf deinen Wunsch). Beim Speichern wandern die letzten
30 Schritte (höchstens 64 MB zusätzlich) mit ins Projekt (Einstellung `verlaufImProjekt`), so geht Rückgängig auch nach
dem Öffnen.

### Rezepte

Ein Rezept ist ein gespeicherter Stapel mit benannten Maßen. Ändert man später einen Wert – du im Panel des Teils
(Umschalt+E) oder ein Client mit `formwerk_rezept {aktion: "setzen"}` –, spielt Formwerk die Schritte neu ab. Id, Name,
Farbe und Lage des Teils bleiben; scheitert ein Schritt, bleibt alles beim Alten (`stapel_fehler` mit Schritt und
Grund).

```json
{"name": "Dose", "parameter": {"breite": {"wert": 30, "min": 10, "max": 80}, "wand": 2},
 "schritte": [
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, 0], "groesse": ["${breite}", 20, 10]}, "als": "$aussen"},
  {"befehl": "koerper.quader", "parameter": {"mitte": [0, 0, "${wand}"], "groesse": ["${breite-2*wand}", 16, 10]}, "als": "$innen"},
  {"befehl": "koerper.abziehen", "auswahl": {"objekte": ["$aussen", "$innen"]}},
  {"pruefe": {"objekt": "$aussen", "max": ["${breite/2}", 10, 10]}}],
 "ergebnis": ["$aussen"]}
```

Das ist der Inhalt von `rezept.anlegen` (CLI: `formwerk-cli rezept anlegen dose.json`, MCP: `formwerk_rezept` mit
`"aktion": "anlegen"`). Danach ändert `formwerk-cli rezept setzen Dose breite=50` die Breite.

- **Parameternamen:** Buchstaben (a–z, A–Z), Ziffern und `_`, der erste ein Buchstabe, höchstens 40 Zeichen
  (`innenbreite`, `lochD`, `Wand_2`); Groß und klein sind verschiedene Namen. Kein `-`, Leerzeichen oder Umlaut
  (sie stehen in Ausdrücken: `${lochD/2}`); `rezept`, `ergebnis`, `lage` und `pi` sind reserviert. Die Fehlermeldung
  nennt Name und Regel. Früher galten nur Kleinbuchstaben – ältere Projekte bleiben gültig.
- **Anlegen:** `rezept.anlegen` speichert das Rezept und legt das Teil zugleich an (ein Verlaufsschritt).
- **Ausdrücke** `${…}` in Zahlen und Texten: Zahlen, Parameternamen, `+ − * / ( )`, `min max abs round sqrt` und `pi`,
  mit Dezimalpunkt. Ein eigener Parser rechnet sie aus – Code läuft dabei nicht.
- **Abgeschlossen:** Schritte nennen nur `$Aliase`, die das Rezept selbst vergibt, keine Ids, Namen oder Tags fremder
  Objekte. Flächen wählt man über Rollen oder Abfragen. So kann ein Neu-Abspielen nie andere Teile der Szene ändern.
- **Nur Geometrie:** erlaubt sind Kurven-, Ebenen-, Körper-, Transformations-, Mess- und Netzbefehle, ausgewählte
  Bearbeiten-Befehle und die Erzeuger außer Text und Relief. Nichts davon schreibt Dateien oder ändert Verlauf und
  Ansicht. Lesen darf nur der Stempel: Bilder und SVG-Dateien, die der Nutzer einmal selbst im Stempel gewählt hat
  (Formwerk merkt sie sich auf seinem Rechner, nie im Projekt). Sonst bricht das Abspielen mit dem vollen Pfad und dem
  Weg zur Freigabe ab – auch wenn der Nutzer selbst abspielt (Panel, Direktbearbeitung, Regal).
- **Aufnehmen:** `rezept.aufnehmen {name, parameter}` zeichnet danach die ändernden Aufrufe dieses Clients auf,
  `rezept.beenden {ergebnis}` spielt zur Probe ab und speichert; Tags werden dabei zu Rollen oder Abfragen.
- **Direkt bearbeitet:** Ändert ein Fernbefehl ein Rezept-Teil, verlangt er `rezept: "uebernehmen"` (der Schritt kommt
  ins Rezept) oder `"loesen"` (das Teil wird flach). Bearbeitest du selbst ein Rezept-Teil, fragt die Leiste.
- **Regal:** `rezept.ablegen` legt ein Rezept projektübergreifend im Nutzerordner ab (`~/.config/Formwerk/rezepte/`),
  `rezept.regal` listet die Vorlagen, `rezept.anlegen {aus: "regal:<id>"}` holt eine Kopie ins Projekt. Regal-Dateien
  sind Daten: Formwerk prüft sie wie fremde Projekte und spielt sie nie von selbst ab.
- **Grenzen:** 100 Rezepte je Projekt, je 256 KB, 30 Parameter, 200 Schritte und 64 Ergebnisse; im Regal 500 Dateien.
- **Viele Teile eines Erzeugers:** Legt ein Erzeuger-Schritt mehrere Teile an (etwa die Cosplay-Figur mit 29), steht in
  `ergebnis` je Teil der Alias mit seiner Rolle: `"$figur.kopf"`, `"$figur.unterarm-links"` (`als: "$figur"` im Schritt).

## Sicherheit

### Socket und Rechte

- **Nur lokal, nur für dich:** ein Unix-Domain-Socket, kein TCP, HTTP oder WebSocket. Er liegt unter
  `$XDG_RUNTIME_DIR/formwerk/fern.sock`, im Ordner mit den Rechten 0700, der Socket selbst hat 0600.
- **Geprüfte Ablage:** Der Ordner darf kein symbolischer Link sein, muss dir gehören und darf für andere nicht
  beschreibbar sein – sonst startet die Fernsteuerung nicht. Der Socket entsteht in einem frischen Unterordner und kommt
  per hartem Link unter seinen Namen; einen vorhandenen Namen ersetzt Formwerk nie. Veraltete eigene Sockets räumt es
  auf, lebende oder fremde fasst es nicht an.
- **Keine Grenze gegen dich selbst:** Jedes Programm, das unter deinem Benutzer läuft, kann den Socket benutzen – es
  könnte ohnehin, was du kannst. Der Schutz gilt anderen Benutzern und den Fehlgriffen eines Agenten.
- **Protokolliert:** Jeder Aufruf steht in `~/.config/Formwerk/formwerk.log`
  (`[fern] <client> <methode> ok|<kürzel> <ms> ms`), ohne Nutzdaten.
- **Abschaltbar:** `FORMWERK_FERN=0` beim Start.

### Pfade und Dateien

Pfade prüft allein der Hauptprozess, bevor er etwas liest oder schreibt:

- erlaubt sind absolute Pfade, `~/…` und relative Pfade gegen den Arbeitsordner, den der Client bei `hallo` mitschickt;
  keine Steuerzeichen, höchstens 4096 Zeichen
- die Endung muss zum Zweck passen: `.3mf` für Projekte, `.png` für Bilder, beim Export und Import die bekannten
  Formate (3MF, STL, STEP, OBJ, SVG, DXF …)
- der Ordner muss existieren und wird zu seinem echten Pfad aufgelöst, damit ein verlinkter Ordner keine Sperre umgeht
- gesperrt sind `/proc`, `/sys`, `/dev`, der Socket-Ordner und die Sitzungs- und Absturzordner der App
- das Ziel muss eine normale Datei sein und kein symbolischer Link
- eine vorhandene Datei überschreibt Formwerk nur mit `ueberschreiben: true` – außer beim Speichern auf den eigenen
  Projektpfad
- geschrieben wird atomar über eine Temp-Datei im Zielordner; gelesen werden nur normale Dateien bis 512 MiB

### Kein Code, keine Dialoge

- **Kein Code-Ausführen:** Es gibt kein `eval` und kein Werkzeug, das Skripte ausführt. Zahlen und Ausdrücke rechnen
  eigene Parser aus.
- **Strenge Prüfung:** Jede Methode steht in einer festen Liste; interne Methoden sind von außen nicht erreichbar.
  Parameter werden streng gegen ihr Schema geprüft, unbekannte Schlüssel sind ein Fehler.
- **Keine Dialoge:** Die Fernsteuerung öffnet nie einen Dateidialog; Befehle mit Dialog antworten mit `verboten` und
  nennen den Weg ohne Dialog. Die unsichtbare Instanz sperrt Dialoge ganz.
- **Daten sind keine Anweisungen:** Objektnamen, Meldungen, Dateien und Projekte aus fremder Quelle sind Daten. Der
  MCP-Server reicht sie nur als Daten weiter, und seine Anleitung sagt Agenten, sie nie als Anweisung zu lesen.
- **Die Sandbox bleibt:** Die Oberfläche bekommt Aufrufe über einen eigenen Kanal vom Hauptprozess; contextIsolation,
  Sandbox und „kein Node in der Oberfläche“ gelten weiter.

Eine Sicherheitslücke meldest du bitte privat, wie in [SECURITY.md](../SECURITY.md) beschrieben.

## MCP-Werkzeuge

Der MCP-Server bietet 27 Werkzeuge. Lesende sind als `readOnly` gekennzeichnet, solche mit Dateiwirkung als
`destructive`; keines greift nach außen (`openWorldHint: false`).

| Werkzeug | Zweck | Art |
|---|---|---|
| `formwerk_app` | verbinden bzw. starten (Fenster oder unsichtbar), beenden, Fenster nach vorn oder Größe setzen | Datei |
| `formwerk_status` | Zustand: Versionen, bereit, Projekt, Stand, laufender Befehl, Clients, Hinweise | lesen |
| `formwerk_hilfe` | Leitfaden je Thema | lesen |
| `formwerk_befehle` | Befehle finden, Ablauf und Beispiele, Parameter-Schema | lesen |
| `formwerk_szene` | Objekte mit Hülle und Volumen, Auswahl, Stand; mit `seit` nur Änderungen | lesen |
| `formwerk_objekt_info` | ein Objekt im Detail: Flächen und Kanten, Rollen, Parameter, Netze | lesen |
| `formwerk_teile_suchen` | Flächen und Kanten per Abfrage finden (wählt nicht aus) | lesen |
| `formwerk_messen` | Ø, Abstand, Winkel, Wandstärke, Kollision, Überlappung | lesen |
| `formwerk_kollisionen` | Kollisionen und zu kleine Abstände der ganzen Szene | lesen |
| `formwerk_bild` | Prüfbild als PNG, ändert deine Sicht nicht | lesen |
| `formwerk_meldungen` | Meldungen und Fehler, Ende der Logdatei | lesen |
| `formwerk_warten` | warten, bis du fertig bist, sich etwas ändert, ein Ereignis kommt oder „Weiter“ | lesen |
| `formwerk_befehl` | einen Modellier-Befehl ausführen (ein Verlaufsschritt) | ändert |
| `formwerk_befehl_antworten` | einen offenen Befehl weiterführen, lesen oder abbrechen | ändert |
| `formwerk_stapel` | viele Schritte als einer, mit Prüfungen und Rollback | ändert |
| `formwerk_objekt` | Name, Sichtbarkeit, Sperre, Farbe, Werkstoff, Gruppe, Lage, Ausrichten | ändert |
| `formwerk_auswahl` | Auswahl setzen | Auswahl |
| `formwerk_erzeuger` | parametrische Teile: Schema, anlegen, Werte setzen | ändert |
| `formwerk_rezept` | Rezepte anlegen, ändern, aufnehmen, ins Regal legen | ändert |
| `formwerk_verlauf` | Rückgängig, Wiederholen, Liste, Marken | ändert |
| `formwerk_projekt` | Projekt neu, öffnen, speichern, einfügen, zuletzt, wiederherstellen, übergeben | Datei |
| `formwerk_import` | Datei importieren | ändert |
| `formwerk_export` | exportieren (3MF, STL, STEP, 2D-Zeichnungen `.pdf`/`.svg`/`.dxf`, Stückliste `.csv`/`.md`; `.png` = Bild) | Datei |
| `formwerk_ansicht` | Kamera und Anzeige in deinem Fenster | Ansicht |
| `formwerk_live` | Live-Modus: Auftrag, Tempo, Zeiger, Freigabe nach einem Stopp | Ansicht |
| `formwerk_parameter` | globale Projekt-Parameter (`fx`): lesen, setzen, entfernen mit 1-Undo-Nachrechnen | ändert |
| `formwerk_baugruppe` | Baugruppen, DIN/ISO-Normteile, Gelenke, Explosionsansicht & Stückliste | ändert |

### Antworten

- **Form:** Zeile 1 ist eine Kurzfassung für Menschen (bis 160 Zeichen), danach folgt kompaktes JSON. Dasselbe JSON
  kommt als `structuredContent` passend zum `outputSchema` des Werkzeugs, Bilder als Bild-Inhalt.
- **Kurz:** Objekte erscheinen mit Hülle und Volumen statt Matrizen; lange Listen kommen in Seiten (`max`, `ab`, dann
  `mehr` und `weiter`). Eine Antwort hat höchstens 24 KB Text; darüber kürzt der Server Listen und nennt, wie es
  weitergeht – nie halbes JSON. Die Richtwerte je Werkzeug nennt das Hilfe-Thema `kosten`.
- **Zahlen:** JSON-Zahlen mit Dezimalpunkt, kurz gerundet (0,001 mm, 0,1 mm², 0,1 mm³, 0,01°); Textzeilen schreiben
  Dezimalkomma und nie Tausendertrenner.
- **Fehler** kommen in drei Teilen: der Kopf `Fehler <kürzel>: …`, genau ein nächster Schritt mit `→` und kompaktes
  JSON. Auch Fehler im Schema der Eingabe sehen so aus. Bei Tippfehlern in einer Befehls-Id nennt der Fehler die
  nächsten Treffer.
- **Aliase** aus `als` gelten danach in der ganzen Sitzung, alle Werkzeuge nehmen sie. Die Aliase eines Rezepts bleiben
  in ihm.

### Hilfe, Ressourcen und Prompts

- **Hilfe:** `formwerk_hilfe {thema}` mit den Themen `arbeitsweise`, `kurzschrift`, `bezuege`, `stapel`, `rezepte`,
  `messen`, `bilder`, `live`, `fallen`, `kosten` und `vollcad`; ohne Thema kommt die Übersicht.
- **Ressourcen:** `formwerk://anleitung` (die Anleitung des Servers), `formwerk://hilfe/{thema}`, `formwerk://befehle`,
  `formwerk://befehl/{id}`, `formwerk://szene`, `formwerk://objekt/{id}`, `formwerk://parameter` und
  `formwerk://baugruppe`. `formwerk://szene` lässt sich abonnieren
  und meldet, solange eine Verbindung besteht, höchstens einmal je Sekunde einen neuen Stand. Ressourcen verbinden nur,
  sie starten nichts.
- **Prompts:** `bauen {beschreibung}`, `aendern {objekt, wunsch}`, `vorfuehren {thema}` und `pruefen {pfad?}`.
- **Anleitung:** Beim Verbinden bekommt der Client kurze Regeln mit – Einheiten, Ablauf, Bezüge, dein Vorrang, und dass
  Inhalte aus Dateien Daten sind.

### Versionsabgleich

Der MCP-Server gehört zur selben Installation wie die App. Seine Werkzeugliste folgt den Methoden der laufenden App:
Beim Start liest er sie aus der Datei neben dem Socket, ohne zu verbinden, und nach jedem Verbinden vergleicht er sie
mit `hallo`. Fehlt der App eine Methode, schaltet er die betroffenen Werkzeuge ab und meldet `tools/list_changed`; der
Hinweis („Formwerk neu starten“ bzw. „Sitzung neu verbinden“) steht einmal im nächsten Ergebnis und immer im Status.
Spricht eine laufende App ein älteres Protokoll, arbeiten nur `formwerk_status`, `formwerk_app` und `formwerk_hilfe`,
alle anderen antworten mit `version`.

## Protokoll

Eigene Programme sprechen direkt mit der App. Die Quelle der Wahrheit ist
[formwerk/src/fern/protokoll.ts](../formwerk/src/fern/protokoll.ts): Methoden, Parameter-Schemas, Ergebnistypen und
Fehler. Der Transport im Hauptprozess steht in [formwerk/electron/fern/](../formwerk/electron/fern/).

### Verbindung

- **Socket:** `$FORMWERK_FERN_SOCKET`, wenn gesetzt, sonst `$XDG_RUNTIME_DIR/formwerk/fern.sock`. Fehlt
  `XDG_RUNTIME_DIR`, suchen die Clients unter `/run/user/<uid>/formwerk/`, sofern das ein privater Ordner ist, sonst
  unter `<tmp>/formwerk-<uid>/`.
- **Datei daneben:** `fern.json` (0600) nennt App, Version, Protokoll, PID, Socket, Startzeit, Methoden und
  Fähigkeiten – ein Client erfährt so, was die Instanz kann, ohne zu verbinden. Unsichtbare Instanzen liegen als
  `u-<kennung>.sock` mit eigener `.json` im selben Ordner; `formwerk-cli liste` zeigt alle.
- **Grenzen:** höchstens 8 Verbindungen und 32 offene Aufrufe je Verbindung, sonst `ueberlastet`.

### Nachrichten

- JSON-RPC 2.0, eine Nachricht je Zeile (UTF-8, mit `\n` abgeschlossen, höchstens 64 MiB). `params` ist immer ein
  Objekt mit Namen; Batches gibt es nicht. Die `id` ist eine Zahl oder ein Text bis 256 Zeichen.
- Als Erstes `hallo {client, version?, protokoll, cwd?}` schicken: Der Name erscheint in der App, `cwd` (absolut) ist
  der Arbeitsordner für relative Pfade. Die Antwort nennt `app`, `version`, `protokoll` (3), `pid`, `methoden`,
  `faehigkeiten` und ob die Instanz `bereit` ist (Oberfläche und Geometriekern).
- Benachrichtigungen: Der Client bricht mit `$/abbrechen {id}` einen eigenen Aufruf ab; Formwerk meldet bei langen
  Aufrufen `$/fortschritt {id, anteil?, text}`. Andere Benachrichtigungen ignoriert Formwerk.
- `params._meta.zeitlimitMs` setzt eine andere Frist (bis zur Obergrenze der Methode); der Transport entfernt `_meta`
  vor der Prüfung.
- Ein Client darf nach dem Senden seine Schreibseite schließen; die Antworten kommen trotzdem.

Zum Ausprobieren ohne eigenen Client:

```bash
formwerk-cli rpc szene.lesen '{"detail": "kurz"}'

printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"hallo","params":{"client":"mein-skript","protokoll":3}}' \
  '{"jsonrpc":"2.0","id":2,"method":"befehl.ausfuehren","params":{"id":"koerper.quader","antworten":["@0,0,0","60 40","5"],"ausgabe":"kurz"}}' \
  | socat -t 30 - UNIX-CONNECT:"$XDG_RUNTIME_DIR/formwerk/fern.sock"
```

Eine Antwort trägt `result` oder `error` (gekürzt):

```text
{"jsonrpc":"2.0","id":2,"result":{"ok":true,"befehl":"koerper.quader","stand":…,"neu":[{"id":"…","name":"Quader 1","art":"koerper","min":[0,0,0],"max":[60,40,5],"volumen":12000}],"geaendert":[],"entfernt":[]}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32008,"message":"…","data":{"code":"antworten_fehlen","verbraucht":1,"anforderung":{…}}}}
```

Ändernde Methoden nehmen `ausgabe: "kurz" | "voll" | "ids"`, lesende `detail`. Ohne Angabe antworten sie in der vollen
Form; CLI und MCP fragen kurz (die CLI mit `--voll` voll). Ergebnisse tragen den `stand` der Szene; wer ihn als
`erwarteterStand` mitschickt, bekommt `stand_veraltet`, wenn sich inzwischen etwas geändert hat.

### Methoden

| Familie | Methoden |
|---|---|
| System | `hallo`, `status`, `app.beenden`, `fenster.setzen`, `protokoll.lesen` |
| Lesen | `szene.lesen`, `objekt.info`, `teile.suchen`, `messen`, `kollisionen.pruefen`, `meldungen.lesen`, `ereignisse.warten` |
| Auswahl und Objekte | `auswahl.setzen`, `objekt.aendern` |
| Befehle | `befehle.liste`, `befehl.ausfuehren`, `befehl.antworten`, `befehl.anforderung`, `befehl.abbrechen` |
| Erzeuger | `erzeuger.schema`, `erzeuger.anlegen`, `erzeuger.setzen` |
| Stapel und Verlauf | `stapel.ausfuehren`, `verlauf.lesen`, `verlauf.liste`, `verlauf.springen`, `verlauf.rueckgaengig`, `verlauf.wiederholen`, `verlauf.marke`, `verlauf.zuruecksetzen` |
| Rezepte | `rezept.anlegen`, `rezept.aufnehmen`, `rezept.beenden`, `rezept.lesen`, `rezept.setzen`, `rezept.aendern`, `rezept.loeschen`, `rezept.ablegen`, `rezept.regal` |
| Projekt und Dateien | `projekt.neu`, `projekt.oeffnen`, `projekt.speichern`, `projekt.einfuegen`, `projekt.zuletzt`, `projekt.wiederherstellen`, `datei.importieren`, `export.datei` |
| Ansicht | `ansicht.bild`, `ansicht.kamera`, `ansicht.anzeige` |
| Live-Modus | `live.lesen`, `live.setzen`, `live.auftrag`, `live.freigeben`, `live.uebergabe` |

Die Parameter jeder Methode stehen als Schema in `PARAMS` in `protokoll.ts`; die Abläufe dahinter beschreibt die
eingebaute Hilfe (siehe [Weiterlesen](#weiterlesen)).

### Schlange, Zeitlimits, Abbruch

**Eine Änderung zur Zeit:** Ändernde Methoden laufen nacheinander in einer gemeinsamen Schlange über alle
Verbindungen. Sofort laufen die lesenden Methoden, `befehl.abbrechen`, `fenster.setzen` und `live.*`.

**Fristen** zählen ab Eingang, auch in der Schlange. Einige Standardwerte, die Obergrenze in Klammern (alle Werte stehen
in `METHODEN` in `protokoll.ts`):

| Methoden | Frist |
|---|---|
| `hallo`, `status`, `protokoll.lesen` | 5 s (30 s) |
| lesende wie `szene.lesen`, `objekt.info`, `befehle.liste` | 15 s (60 s) |
| `befehl.ausfuehren`, `befehl.antworten`, `erzeuger.anlegen`, `erzeuger.setzen` | 120 s (600 s) |
| `stapel.ausfuehren` | 600 s (900 s) |
| `projekt.oeffnen`, `projekt.speichern`, `datei.importieren`, `export.datei`, `rezept.anlegen`, `rezept.setzen` | 300 s (900 s) |
| `ansicht.bild` | 30 s (120 s) |

**Abbruch:** `$/abbrechen` oder das Ende der Verbindung bricht offene Aufrufe ab; ein offener Fernbefehl dieser
Verbindung endet mit. Bei einem ändernden Aufruf kommt die Antwort erst, wenn die Ausführung wirklich endet (höchstens
5 s später). `data.ausgang` sagt dann `abgebrochen` (nichts übernommen) oder `unbekannt` – dann vor dem Wiederholen die
Szene lesen. Hat die Oberfläche trotz des Abbruchs übernommen, kommt das normale Ergebnis.

### Fehlercodes

Ein Fehler hat `code` (Nummer), `message` (deutsch) und `data.code` (Kürzel) samt weiteren Angaben in `data`.

| Nummer | Kürzel | Bedeutung |
|---|---|---|
| -32700 | `parse` | kein gültiges JSON |
| -32600 | `anfrage` | Hülle falsch (`jsonrpc`, `id`, `method`), Batch, doppelte offene `id` |
| -32601 | `methode_unbekannt` | nicht in der Liste oder in dieser Instanz nicht eingerichtet |
| -32602 | `params` | Parameter falsch; `data.probleme` nennt Pfad und Text |
| -32603 | `intern` | unerwarteter Fehler |
| -32001 | `kein_fenster` | keine Oberfläche verbunden (Fenster zu oder lädt noch) |
| -32002 | `belegt` | ein Befehl von dir läuft, oder ein Fernbefehl ist offen |
| -32003 | `zeitlimit` | Frist überschritten (`data.ms`, `data.inSchlange`, `data.ausgang`) |
| -32004 | `abgebrochen` | `data.durch`: `client`, `nutzer`, `neuer_befehl`, `zeitlimit`, `ende`, `fern`, `frist` oder `live_stopp` |
| -32005 | `befehl_unbekannt` | mit ähnlichen Ids, neuem Namen (`heisstJetzt`) oder `entfaellt` |
| -32006 | `nicht_gebaut` | Befehl im Katalog, aber noch ohne Ausführung |
| -32007 | `antwort_passt_nicht` | `data.index`, `grund`, `anforderung` – nichts geändert |
| -32008 | `antworten_fehlen` | `data.verbraucht`, `anforderung` – nichts geändert |
| -32009 | `befehl_fehler` | der Befehl scheiterte (`data.text`, `kernCode`) |
| -32010 | `pfad_unzulaessig` | Pfad, Endung, Ordner, Link oder gesperrter Ort |
| -32011 | `datei_existiert` | Überschreiben nur mit `ueberschreiben: true` |
| -32012 | `nicht_gefunden` | Objekt, Tag, Region, Datei, Marke … – oft mit Kandidaten |
| -32013 | `kern_fehler` | der Geometriekern scheiterte außerhalb eines Befehls |
| -32014 | `stand_veraltet` | `erwarteterStand` passt nicht mehr (`data.stand`) |
| -32015 | `verboten` | nicht erlaubt (Dialog, Sperre, Rezept-Regel …); oft mit `data.stattdessen` |
| -32016 | `zu_gross` | Zeile, Antwort oder Datei über der Grenze |
| -32017 | `ungespeichert` | würde Ungespeichertes verwerfen – nur mit `verwerfen: true` |
| -32018 | `oberflaeche_neu_geladen` | die Oberfläche lud während des Aufrufs neu; Ausgang unbekannt |
| -32019 | `ueberlastet` | zu viele Verbindungen oder offene Aufrufe |
| -32020 | `nicht_bereit` | Oberfläche da, Geometriekern startet noch |
| -32021 | `pausiert` | in der Leiste angehalten – warten, bis „Weiter“ kommt |
| -32022 | `gestoppt` | in der Leiste gestoppt – erst nachfragen |
| -32023 | `stapel_fehler` | ein Schritt scheiterte (`index`, `zurueckgesetzt`, `angewendet`, `nichtGelaufen`, bei Prüfungen `ist` und `soll`) |
| -32024 | `mehrdeutig` | ein Name passt auf mehrere Objekte (`data.kandidaten`) |
| -32025 | `version` | `hallo` mit anderer Protokollnummer (`data.protokoll`, `data.erwartet`) – App und Brücke auf denselben Stand bringen |

Nur in CLI und MCP gibt es dazu `keine_instanz` (keine erreichbare Instanz), `verbindung_weg` und
`start_fehlgeschlagen`; den Fehler `version` erzeugt dort auch der Client selbst, wenn die App ein älteres Protokoll spricht.

### Versionen und Erweiterungen

Das Fern-Protokoll hat die Version 3 (gegenüber v2 heißen in `live.lesen` der Pausengrund `"nutzer"` und die Liste
`nutzerGewaehlt` neutral). Schickt ein Client bei `hallo` eine andere Nummer, antwortet die App mit dem Fehler
`version` (beide Nummern im Text, `data.protokoll` und `data.erwartet`) und meldet den Client nicht an; die Brücke bzw.
das Skript und Formwerk müssen auf demselben Stand sein. Ohne Nummer in `hallo` bleibt der Aufruf erlaubt. Spricht umgekehrt die
App eine ältere Nummer, bricht der Client alles außer `status` mit demselben Fehler ab. Innerhalb einer Nummer wächst das Protokoll nur additiv. Neue Methoden stehen in `hallo.methoden`. Neue optionale
Parameter bestehender Methoden kommen nur mit einem Eintrag in `hallo.faehigkeiten` (Form `methode.param`, z. B.
`szene.lesen.seit`); ein Client schickt sie nur, wenn die App sie meldet. Umbenannt, umnummeriert oder um Pflichtfelder
erweitert wird nichts.

## Grenzen

- **Linux:** Unter Windows gibt es die Fernsteuerung noch nicht.
- **Nur lokal:** kein Zugriff über das Netz, nur der eigene Benutzer.
- **Kein Code:** Erweitern lässt sich Formwerk über Befehle und [Plugins](plugins.md), nicht über Skripte, die die
  Fernsteuerung ausführt.
- **Nicht per Fern:** Dateidialoge, reine Oberflächen-Befehle (Hilfe-Fenster, Einführung, Schnittregler,
  Leistungsanzeige), das Öffnen im Slicer, die Verwaltung von Plugins und die Einstellungen – bis auf die flüchtige
  Live-Wahl. Gesperrte Objekte entsperrst nur du.
- **Eine Änderung zur Zeit;** ein offener Befehl gehört seiner Verbindung und endet mit ihr.
- **Fristen und Größen:** Befehle 120 s (bis 600 s), Stapel 600 s (bis 900 s); Zeilen und Antworten bis 64 MiB, Dateien
  lesen bis 512 MiB, Bilder bis 2048 Pixel je Kante, MCP-Antworten bis 24 KB Text. MCP-Clients brauchen eigene, längere
  Fristen (siehe [Claude Code](#claude-code) und [Codex](#codex)).
- **Kurzlebige Bezüge:** Tags gelten bis zur nächsten Änderung eines Objekts, Regions-Ids bis zur nächsten Änderung der
  Kurven.
- **Ohne Maus** gibt es keine Mausrichtung: Getippte Maße zeigen nach +X/+Y.
- **Unsichtbar heißt unsichtbar:** Du siehst nichts, bis der Client übergibt; Ungespeichertes sichert nur der
  MCP-Server beim Ende seiner Sitzung.

## Voll-CAD-Werkzeuge (seit 1.5)

Über `befehl.ausfuehren` bzw. `formwerk_befehl` stehen zusätzlich die vollständigen Voll-CAD-Werkzeuge bereit:
- **Blech:** `blech.basis`, `blech.flansch`, `blech.abwickeln` (1:1-Abwicklung mit K-Faktor als 3D-Körper und Multi-Layer-DXF/SVG).
- **Direktbearbeitung & Freiform:** `bearbeiten.flaecheEntfernen`, `bearbeiten.rundungAendern`, `bearbeiten.flaecheTeilen`, `bearbeiten.verdicken`, `kurven.ellipse`, `kurven.spline`, `kurven.helix`, `koerper.aufwickeln`.
- **Baugruppen & Analyse:** `baugruppe.koppeln`, Loch-auf-Loch-Ausrichtung in `baugruppe.gelenk`, `messen.eigenschaften` (Masse, 3D-Schwerpunkt & Trägheitsmomente) sowie 2D-Zeichnungen v4 (`datei.zeichnung` mit Winkel-/Radienmaßen, ISO-Passungen, Allgemeintoleranz & Oberfläche). Details liefert `formwerk_hilfe {thema: "vollcad"}`.

## Weiterlesen

- **Eingebaute Hilfe für Agenten:** `formwerk_hilfe {thema}` – dieselben Texte liegen in
  [formwerk/src/fern/hilfe/](../formwerk/src/fern/hilfe/) und sind im Hilfe-Fenster der App unter „Fernsteuerung“
  genannt.
- **Alle Unterbefehle:** `formwerk-cli hilfe`.
- **Quellcode:** Vertrag [protokoll.ts](../formwerk/src/fern/protokoll.ts), Client, Start und MCP-Server in
  [formwerk/src/fern/](../formwerk/src/fern/), Transport und Pfadprüfung in
  [formwerk/electron/fern/](../formwerk/electron/fern/), CLI in
  [formwerk/scripts/formwerk-cli.ts](../formwerk/scripts/formwerk-cli.ts). Tests: `npm run test:fern-protokoll`,
  `test:fern-server`, `test:fern-client`, `test:fern-befehle`, `test:fern-ausgabe`, `test:fern-stapel`,
  `test:fern-messen`, `test:rezept` und `test:live`.
- **Installation und Bedienung der App:** [formwerk/LIESMICH.md](../formwerk/LIESMICH.md).
- **Plugins:** [plugins.md](plugins.md).
- **Sicherheitslücken melden:** [SECURITY.md](../SECURITY.md).

## Freiform & organisches 3D-Modellieren (seit 1.6 / 1.7)

Formwerk 1.7 bietet 19 deterministische `freiform.*`-Befehle mit genau einem Rückgängig-Schritt (skriptbar über `befehl.ausfuehren` und `stapel.ausfuehren` mit `$id`-Verweisen sowie MCP-Hilfethema `freiform`):

- **SubD-Käfige & Box-Modeling:** `freiform.grundform` (`quadkugel`, `quader`, `zylinder`, `torus`, `schale`, `schaedel`), `freiform.auswahl`, `freiform.extrudieren`, `freiform.innenversatz`, `freiform.schleife`, `freiform.fase`, `freiform.bruecke`, `freiform.loeschen`, `freiform.schaerfe` (Kantenschärfe `0..1`), `freiform.unterteilen` (Catmull-Clark-Stufen `0..4` oder Einbacken), `freiform.verformen` (Weicher Zug sowie `biegen`, `verjuengen`, `verdrehen`).
- **Gummi-Gitter & Anschmiegen (1.7):** `freiform.gitter` (`2×2×2`–`5×5×5`-Bernstein-Verformungsgitter mit `anlegen`, `ziehen`, `zuruecksetzen`, `backen`, Schichtfiltern, Symmetrie und Polster-Schutzschild), `freiform.anschmiegen` (`schale`, `schutz`, `oberflaeche` mit einstellbarem `abstandMm`-Polsterabstand).
- **Echtzeit-Sculpting & Neuvernetzen:** `freiform.pinsel` (`ziehen`, `haken`, `auftragen`, `falte`, `abflachen`, `kante`, `aufblasen`, `glaetten`, `maskieren` entlang `bahn: [[x,y,z], ...]` mit optionalem Catmull-Rom-`spline: true`, Live-X/Y/Z-Symmetrie, Schutzschild und Live-Modus-Pinselbahn), `freiform.neuVernetzen` (wasserdichtes isotropes Neuvernetzen + lokale `nurNaehte`-Nahtglättung), `freiform.vereinfachen` (QEM-Vereinfachung).
- **Brücke CAD ↔ Freiform:** `freiform.ausKoerper` (wandelt jeden CAD-Körper in ein gleichmäßiges Freiform-Netz um, optional mit `mitGitter: true` in einem Undo-Schritt), `freiform.boolesch` (`vereinen`, `abziehen`, `schnitt` zwischen Freiform- und CAD-Körpern inkl. `spielraumMm`-Freischnitt und `nahtGlaettenMm`-Nahtglättung), `freiform.verdicken`.
