---
name: formwerk-erzeuger
description: Einen eingebauten Formwerk-Erzeuger (Gehäuse, Scharnier, Bajonett, Magnettaschen, Inlay, Text, Stempel, Eurorack, Grundkörper) ändern oder am Erzeuger-Rahmen arbeiten – ErzeugerDef, reiner Plan, Bau gegen den Kern, Fragen und Regler-Panel, Anmeldung, Migration, Tests. Neue Vorlagen kommen als Zell-Plugin – dafür formwerk-plugins laden. Laden bei „Erzeuger“, „Generator“, „parametrisch“, „Umschalt+E“, „ErzeugerDef“, „erzeuger.setzen“, „Gehäuse“.
---

# Erzeuger

Ein Erzeuger baut aus Parametern ein oder mehrere Teile und bleibt bearbeitbar (Umschalt+E, Fern `erzeuger.setzen`).

## Zuerst: Plugin oder eingebaut?
- **Neue Vorlage = Zell-Plugin.** Neue Erzeuger entstehen seit 1.2 als Ordner `formwerk/plugins/<id>/` (`plugin.json` und
  `plugin.js` ohne Importe, abgeschottet in einer Zelle). Anleitung: [`formwerk-plugins`](../formwerk-plugins/SKILL.md).
  Sie gilt auch für Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand und Deko – das sind schon Zell-Plugins.
- **Diese Anleitung** ist für die Erzeuger, die noch in `formwerk/src/` stecken, und für den Rahmen dahinter. Einen neuen
  eingebauten Erzeuger gibt es nur nach Absprache im Issue – wenn die Plugin-Schnittstelle etwas noch nicht kann
  (Listen, Bezüge auf Flächen, Auswahl, Dateien, Schriften).

## Was eingebaut ist (Pfade ab `formwerk/`)
- **Als Plugin vorbereitet**, ziehen später in Zellen um: `src/erzeuger/gehaeuse/` (`parameter.ts`, `plan.ts`,
  `bauen.ts`, `befehl.ts`), `bajonett/`, `magnet/`, `scharnier/`, `inlay/`. Jeder meldet sich mit **einem** Aufruf an:
  `registriere({ id, name, erzeuger: [DEF], befehle: [{ katalog, ausfuehrung: erzeugerAusfuehrung(DEF), skript }] })`
  aus `src/api/plugin.ts` (wahlweise mit `taste`), aufgezählt in `MITGELIEFERT` (`src/plugins/mitgeliefert.ts`). Katalog,
  Skript-Hilfe und Taste kommen aus dieser Anmeldung, nicht aus `katalog.ts`, `skript.ts` oder `tasten.ts`. Aus dem Kern
  importieren sie nur über `src/api/` (`npm run test:grenze`, Tabelle `PLUGINS` in `scripts/grenze-test.ts`).
- **Kern:** Grundkörper (`src/erzeuger/grundkoerper.ts`), Rezept (`src/erzeuger/rezept/`), Text (`src/text/`), Stempel
  (`src/stempel/`), Eurorack (`src/werkzeuge/eurorack.ts`). Sie melden sich mit `erzeugerAnmelden` in ihrer eigenen
  Anmelde-Funktion an (Aufrufe in `src/app/start.tsx`); ihre Befehle sind gewöhnliche Befehle (`formwerk-befehle`).
- **Rahmen** (`src/erzeuger/`): `typen.ts` (Vertrag), `registry.ts` (Register; wann ein Objekt nur lesbar ist),
  `ablauf.ts` (`erzeugerAusfuehrung`: Vorschau, ein Verlaufsschritt, Bearbeiten, „zuletzt“), `stufen.ts`
  (Vorschau-Stufen), `satz.ts` (Satz, Paar, Serie), `param.ts` (Listen-Parameter), `alt-arten.ts` (Arten, die in
  Plugins ausgezogen sind).
- Ein neuer eingebauter Erzeuger (nach Absprache) folgt `gehaeuse/` und braucht Einträge in `MITGELIEFERT`, in `PLUGINS`
  (`scripts/grenze-test.ts`), in `EINGEBAUT` (`electron/plugin-regal.cjs`), in der Vorlagen-Liste von
  `scripts/befehle-test.ts` und, soll sein Befehl in Rezepten laufen, in `REZEPT_BEFEHLE` (`src/rezepte/auswerten.ts`).

## Vertrag (`src/erzeuger/typen.ts`)
`ErzeugerDef<P, Plan>`: `art` (Buchstaben, Ziffern, `-`; steht im Projekt), `version` (ganze Zahl ≥ 1), `befehl`
(Befehls-Id), `name`, `schema` (zod, der ganze Parametersatz), `vorgaben()`, `plan(p)` – **rein, ohne Kern**, liefert
`{ ok: true, plan, info?, hinweise? }` oder `{ ok: false, fehler, feld? }` –, `bauen(kern, plan, o)` → `{ teile, info,
hinweise }`. Jeder neue Kern-Handle, der nicht aus `o.cache` kommt, geht durch `o.belegen(h)`. Wahlweise `fragen(p)`
(Felder und Gruppen fürs Panel), `normalisieren`, `masse`, `kopplung`, `mehrteilVorschau`, `rollen`, `migrieren`.

## Ändern, ohne alte Projekte zu brechen
- `art`, Befehls-Id, Parameter-Schlüssel und Rollen der Teile nie umbenennen: Projekte, Tasten, Rezepte und Skripte
  finden sie darüber.
- Ändert sich, was Parameter bedeuten: `version` erhöhen **und** `migrieren(alt, von)` liefern – sonst ist ein Objekt
  der älteren Version nur lesbar (`registry.ts`). Kommt nur ein Parameter dazu, bekommt er im Schema eine Vorgabe
  (`.default(…)`), die die bisherige Form ergibt.
- Für ausgezogene Erzeuger (Vase, Gridfinity, Drehknopf) bleiben die Alt-Migrationen im Kern: `ALT_MIGRATIONEN` in
  `src/daten/migration.ts`, ihre Arten in `ALT_ARTEN` (`src/erzeuger/alt-arten.ts`).
- Gebaut wird nur über das Kern-Protokoll v2 (`src/kern2/protokoll.ts`). Neue Kern-Operationen nur nach Absprache
  (geschützter Bereich, beide Kerne).

## Panel
Kein eigenes Bauteil nötig: Felder aus `fragen()` mit `ort: "seite"` und `art: "regler"` zeigt das allgemeine
`src/app/ui/ReglerPanel.tsx`. Feld-Ids werden zu `data-testid="feld-<id>"`. Nur Stil-Tokens (`formwerk-oberflaeche`).

## Tests
- Je Erzeuger `scripts/<name>-test.ts` (`gehaeuse-test.ts`, `scharnier-test.ts` …): Plan-Sollwerte **analytisch**, Bau
  gegen den Kern (Volumen, Hülle, Körperzahl, gültig), die Beispiele der Skript-Hilfe über den echten Befehl; wo es ihn
  gibt, der zweite Lauf mit `--kern=nativ` (`formwerk-tests`). Neue Fälle in die vorhandene Datei.
- Panel: SSR-Test `scripts/<name>-ui-test.tsx` (`bajonett-ui-test.tsx`, `scharnier-ui-test.tsx`); Ablauf über die
  Oberfläche: `e2e/<name>.spec.ts`.
- Rahmen: `npm run test:erzeuger` (`scripts/erzeuger-test.ts`, Pilot `probequader`), `test:migration` (alte Projekte),
  `test:befehle` (genaue Liste der Vorlagen in `scripts/befehle-test.ts`), `test:grenze`, `test:plugins` (Anmeldung;
  `EINGEBAUT` in `electron/plugin-regal.cjs` nennt genau die eingebauten Plugins).
