---
name: formwerk-fern
description: Formwerks Fernsteuerung erweitern – JSON-RPC über Unix-Socket (Fern-Protokoll 3), Methoden in Renderer und Hauptprozess, FAEHIGKEITEN-Abgleich zwischen protokoll.ts und methoden.cjs, formwerk-cli, MCP-Werkzeuge und Hilfe-Themen. Laden bei „Fern“, „MCP“, „formwerk-cli“, „neue Methode“, „neues MCP-Werkzeug“, „Hilfe-Thema“.
---

# Fernsteuerung und MCP

Fluss: MCP-Werkzeug (`src/fern/mcp.ts`) bzw. `formwerk-cli` (`scripts/formwerk-cli.ts`, `src/fern/client.ts`) →
JSON-RPC über `$XDG_RUNTIME_DIR/formwerk/fern.sock` (`electron/fern/server.cjs`, nur 0600, kein Netzwerk) →
Methode im Hauptprozess (`mainMethoden` in `electron/fernsteuerung.cjs`) oder im Renderer (`methodeAnmelden` in
`src/fern/verteiler.ts`, umgesetzt in `src/fern/methoden-*.ts`, angemeldet in `src/app/fernsteuerung.ts`).
Wie sich die Fernsteuerung von außen verhält (Einrichten, Kurzschrift, Live-Modus, Protokoll, Fehlercodes), beschreibt
das Handbuch [`docs/fernsteuerung.md`](../../docs/fernsteuerung.md); diese Seite sagt, wie man den Code erweitert.

## Protokoll-Regeln (Fern-Protokoll v3, `FERN_PROTOKOLL = 3`)
- **Nur additiv:** neue Methoden und Fehlercodes ja; Methoden, Fehlernummern (`FEHLER`) und Pflichtfelder **nie**
  umbenennen, umnummerieren oder dazunehmen.
- Ein neuer **optionaler** Parameter an einer bestehenden Methode braucht einen Eintrag `"methode.param"` in
  `FAEHIGKEITEN` – in `src/fern/protokoll.ts` **und** `electron/fern/methoden.cjs`, gleiche Reihenfolge – plus
  `FAEHIGKEIT_PARAMS` in `src/fern/abgleich.ts`. Clients erkennen so über `hallo`, was die App kann.
- Wer einen Wert oder Feldnamen auf der Leitung ändert (auch nur umbenennt), hebt `FERN_PROTOKOLL` in beiden Dateien an;
  der Server weist Clients mit anderer Nummer bei `hallo` mit `version` ab.
- Die Tabellen in beiden Dateien sind Spiegel (`METHODEN`, `FEHLER`, Zeitlimits, `schlange` = `aendert`, `datei`).

## Neue Methode
1. `METHODEN`-Eintrag in `src/fern/protokoll.ts` (`ziel`, `aendert`, `zeitlimitMs`, `maxZeitlimitMs`, `wirkung`) und
   in `electron/fern/methoden.cjs` (`eintrag(…)`).
2. `PARAMS[m]` als `z.strictObject` und `FernErgebnisse[m]` (sonst scheitert `npm run typecheck`).
3. Umsetzen mit `methodeAnmelden` (Renderer) oder in `mainMethoden` (Hauptprozess). Ändernde Methoden laufen über
   Befehle und schreiben einen Verlaufsschritt; die Eingaben des Menschen am Fenster haben Vorrang (belegt → warten,
   nie erzwingen).
4. Die feste Methodenliste in `scripts/fern-server-test.mjs` ergänzen.
5. Wahlweise CLI-Unterbefehl in `scripts/formwerk-cli.ts` und Kurzausgabe in `src/fern/ausgabe.ts`.

## Neues MCP-Werkzeug
- `WerkzeugDef` in `werkzeugeBauen()` (`src/fern/mcp.ts`): `name: "formwerk_x"`, `titel`, `klasse`
  (`lesen | ansicht | auswahl | aendern | datei | einstellung`), `text`, `eingabe` (zod), `ausgabe` (Schema aus
  `src/fern/ergebnisse.ts`), `grenze` (Bytes), `fuehren(args, a)` → `a.rufen(methode, params)`.
- In `WERKZEUG_METHODEN` (`src/fern/abgleich.ts`) eintragen; `fern-ausgabe-test` zählt die Werkzeuge und führt eine
  feste `KLASSE`-Tabelle – beides anpassen.
- Werkzeuge bleiben wenige und grob: lieber ein Feld an einem vorhandenen Werkzeug als ein neues.

## Hilfe-Themen
`THEMEN` und `THEMA_ZWECK` in `src/fern/hilfe-themen.ts`, Text in `src/fern/hilfe/<thema>.md` (geladen über
`src/fern/hilfe.ts`, ausgeliefert über `formwerk_hilfe`). Themen dürfen nur vorhandene Werkzeuge nennen (Test).

## Tests
`npm run test:fern-protokoll` (Spiegel beider Tabellen, FAEHIGKEITEN, PARAMS), `test:fern-server` (Socket, Rechte,
Methodenliste), `test:fern-befehle`, `test:fern-client` (CLI und stdio-MCP), `test:fern-ausgabe` (Werkzeuge, Schemas
gegen echte Ergebnisse), `test:fern-stapel`, `test:fern-messen`, `test:live`. Ausprobieren: `npm run fern -- status`.
