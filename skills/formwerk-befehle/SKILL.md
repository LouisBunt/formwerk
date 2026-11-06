---
name: formwerk-befehle
description: Einen Formwerk-Befehl anlegen oder ändern – Register und Katalog, Ausführung im Befehlsrahmen, Taste, Kontextleiste, Reiter, Skript-Hilfe für Terminal/MCP und die Tests dazu. Laden bei „neuer Befehl“, „Werkzeug“, „Taste belegen“, „Kontextleiste“, „befehle.liste“, „Skript-Hilfe“.
---

# Neuer Befehl

Jede Aktion in Formwerk ist ein **Befehl** mit Id (`bereich.name`, deutsch, z. B. `koerper.hochziehen`). Mausklick,
Taste, Befehlssuche, `formwerk-cli` und MCP laufen alle über denselben Befehl – nie eine zweite Ausführung bauen.

## 1. Beschreiben (Register und Katalog)
- Typ `Befehl` in `formwerk/src/befehle/register.ts`. Pflicht: `id`, `name`, `suchbegriffe` (deutsch **und** englisch,
  wie in anderen CAD-Programmen), `gruppe` (`Gruppe`), `typ` (`"baustein"` erzeugt Neues, `"werkzeug"` arbeitet an der
  Auswahl), `kategorie` (muss zum `typ` passen, siehe `KATEGORIEN`), `symbol`, `beschreibung`.
  Wahlweise: `kontext` (`{ rang, wenn: KontextLage[] }` → Kontextleiste, höchstens `KONTEXT_MAX` = 9), `alltag`
  (Alltagsname; sonst aus `ALLTAG` in `alltag.ts`), `braucht`, `skript`, `parameterSchema` (zod), `intern`.
- Eintrag in `katalogAnmelden()` in `src/befehle/katalog.ts`: `B({ id: …, typ: …, kategorie: …, … })` oder ein
  importiertes `X_KATALOG`. `befehlAnmelden` wirft bei doppelter Id und bei falschem `typ`/`kategorie`.

## 2. Ausführen (Befehlsrahmen)
- `type Ausfuehrung = (k: Kontext) => Promise<void>` aus `src/befehle/rahmen.ts`. `k.frage(anforderung)` fragt Punkte,
  Zahlen, Wahl (Felder `Feld` mit `art` zahl/text/schalter/regler/datei); `k.uebernehmen(name, neu)` schreibt **genau
  einen** Rückgängig-Schritt; `k.ablehnen(grund)` bricht mit Meldung ab; `k.kern` rechnet (Kern-Protokoll v2).
- Modul in `src/werkzeuge/` mit Anmelde-Funktion, z. B.:
  ```ts
  let angemeldet = false;
  export function fuellenAnmelden() { if (angemeldet) return; angemeldet = true; ausfuehrungSetzen("koerper.fuellen", fuellen); }
  ```
  Aufruf in `src/app/start.tsx` **nach** `katalogAnmelden()`. Ohne Ausführung zeigt die Suche „kommt bald“ und die
  Fernsteuerung meldet `nicht_gebaut`.
- Dezimalkomma: Zahlen über `zahlLesen` aus `rahmen.ts`. Texte deutsch, Nutzer duzen.

## 3. Taste, Leisten, Hilfe
- Taste: `b("taste", "id", ebene)` in `STANDARD` in `src/befehle/tasten.ts` (`"global" | "ansicht" | "befehl"`); keine
  Konflikte (`tasten-test`).
- Reiter oben/links: jedes Werkzeug landet in genau einem Abschnitt von `REITER` in `src/app/ui/leisten.ts`
  (über `kategorie` oder `ids`).
- Skript-Hilfe: Eintrag `"id": SkriptHilfe` in `BESTAND` in `src/befehle/skript.ts` – `ablauf` (die Fragen der Reihe
  nach), `beispiele` mit `erwartet` (`min`/`max` der Hülle; Kurven: `regionen`), oder `fern: false` mit `stattdessen`.
  Die Beispiele laufen im Test wirklich gegen den WASM-Kern.

## 4. Fernsteuerung
Nichts extra: `befehle.liste` (`src/fern/methoden-szene.ts`) liest das Register; `formwerk_befehle`/`formwerk_befehl`
(MCP) und `formwerk-cli befehl <id>` sehen den Befehl sofort. `intern: true` versteckt ihn.

## 5. Tests
- `npm run test:befehle` (tasten, vorschau, befehle, rahmen): `befehle-test` führt **genaue Listen** – Bausteine
  („genau Grundkörper und Vorlagen“) und Kontext-Werkzeuge je `KontextLage`; neuen Befehl dort eintragen. Am Ende laufen
  echte Befehle bis zur ersten Frage – neues Modul dort mit anmelden („Neue Werkzeug-Module hier mit anmelden“).
- `npm run test:fern-befehle`: jeder gebaute Befehl hat Skript-Hilfe, Beispiele ergeben die erwartete Hülle.
- `npm run test:hilfe`: Name und Kurzbeschreibung für den Tooltip. Eigener Unit-Test für die Geometrie in
  `scripts/<bereich>-test.ts` (siehe `formwerk-tests`), E2E nur für den Ablauf über die Oberfläche.
