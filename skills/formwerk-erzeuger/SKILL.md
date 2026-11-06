---
name: formwerk-erzeuger
description: Einen Formwerk-Erzeuger (parametrische Vorlage wie Vase, Drehknopf, Gridfinity, Gehäuse, Scharnier) bauen oder ändern – ErzeugerDef, reiner Plan, Bau gegen den Kern, Fragen und Regler-Panel, Registrierung, Rezepte und Tests. Laden bei „neue Vorlage“, „Erzeuger“, „Generator“, „parametrisch“, „Umschalt+E“.
---

# Neuer Erzeuger

Ein Erzeuger baut aus Parametern ein oder mehrere Teile und bleibt bearbeitbar (Umschalt+E, Fern `erzeuger.setzen`).
Vorbild zum Abschreiben: **Vase** (klein) – `src/vase/profil.ts`, `src/erzeuger/vase/{bauen,befehl,skript}.ts`;
größer aufgeteilt: `src/erzeuger/gridfinity/` und `gehaeuse/` (`parameter.ts`, `plan.ts`, `bauen.ts`, `befehl.ts`, `vorschau.ts`).

## Vertrag (`src/erzeuger/typen.ts`)
`ErzeugerDef<P, Plan>`: `art` (`^[a-z][a-z0-9-]*$`), `version` (ganzzahlig ≥ 1; bei Änderungen der Parameter erhöhen
und `migrieren` liefern), `befehl` (Befehls-Id), `name`, `schema` (zod), `vorgaben()`, `plan(p)` – **rein, ohne Kern**,
liefert Soll-Maße und Prüfungen –, `bauen(kern, plan, o)` → `{ teile, info, hinweise }`. Jeder neue Kern-Handle geht
durch `o.belegen(h)`. Wahlweise `fragen(p)` (Felder und Gruppen fürs Panel), `masse`, `mehrteilVorschau`, `kopplung`.

## Schritte
1. `src/<name>/` oder `src/erzeuger/<name>/parameter.ts`: zod-Schema, `VORGABEN`, `fragen`. Zahlen mit Einheit mm/Grad.
2. `plan.ts`: reine Rechnung (auch Hülle und Volumen analytisch, damit Tests Sollwerte haben).
3. `bauen.ts`: nur Kern-Protokoll v2 (`src/kern2/protokoll.ts`) – keine neuen Kern-Operationen ohne Absprache
   (geschützter Bereich, beide Kerne).
4. `befehl.ts`: `X_BEFEHL = "erzeuger.x"`, `X_KATALOG: Befehl` (`typ: "baustein"`, `kategorie: "vorlagen"`,
   `gruppe: "erzeuger"`), `X: ErzeugerDef` und
   ```ts
   export function xAnmelden() { if (!erzeugerDef("x")) erzeugerAnmelden(X); ausfuehrungSetzen(X_BEFEHL, erzeugerAusfuehrung(X)); }
   ```
   `erzeugerAusfuehrung` (`src/erzeuger/ablauf.ts`) erledigt Vorschau, einen Verlaufsschritt, Bearbeiten und „zuletzt“.
5. `skript.ts`: `X_SKRIPT` mit Beispielen und `erwartet` (Hülle).
6. Eintragen: `B(X_KATALOG)` in `src/befehle/katalog.ts`, `"erzeuger.x": X_SKRIPT` in `src/befehle/skript.ts`,
   `xAnmelden()` in `src/app/start.tsx`, die Id in die Vorlagen-Liste von `scripts/befehle-test.ts`; für Rezepte in
   `REZEPT_BEFEHLE` (`src/rezepte/auswerten.ts`). Taste wahlweise (`formwerk-befehle`).

## Panel
Kein eigenes Bauteil nötig: Felder aus `fragen()` mit `ort: "seite"` und `art: "regler"` zeigt das allgemeine
`src/app/ui/ReglerPanel.tsx`. Feld-Ids werden zu `data-testid="feld-<id>"`. Nur Stil-Tokens (`formwerk-oberflaeche`).

## Tests
- `scripts/x-test.ts`: Plan-Sollwerte **analytisch**, Bau gegen den Kern (Volumen, Hülle, 1 Körper, gültig), die
  `X_SKRIPT.beispiele` über den echten Befehl; `--kern=nativ` als zweiter Lauf (siehe `formwerk-tests`).
- `scripts/x-ui-test.tsx`: SSR-Test des Panels (Vorbild `vase-ui-test.tsx`).
- `package.json`: `"test:x": "node scripts/x-test.ts && node scripts/x-test.ts --kern=nativ && npm run test:x-ui"` und
  `"test:x-ui": "vite build --configLoader runner --ssr scripts/x-ui-test.tsx --outDir .ui-test/x --emptyOutDir && node .ui-test/x/x-ui-test.js"`,
  dann `npm run test:x` in `test:alle` einhängen – `test:ci` übernimmt das automatisch (ohne den nativen Teil).
- `e2e/x.spec.ts`: Befehlssuche (Leertaste, Name, Enter), Regler im `befehl-panel`, Enter, Volumen über `window.__fw…`.
- Rahmen des Erzeuger-Systems selbst: `scripts/erzeuger-test.ts` (Pilot `probequader`).
