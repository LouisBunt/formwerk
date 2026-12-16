<!-- Die Überschriften dieses Handbuchs sind Anker: Kommentare im Code verweisen auf docs/plugins.md#…
     Wer eine Überschrift umbenennt, zieht diese Verweise mit (git grep -n "docs/plugins.md"). -->

# Plugins

Parametrische Vorlagen kommen in Formwerk als Plugins, und jeder kann eigene schreiben. Dieses Handbuch erklärt, was
ein Plugin ist, wie Formwerk es abschottet, wie es aufgebaut ist und abläuft, welche Grenzen gelten und wie man es
testet, verteilt und beiträgt.

Maßgeblich ist der Code. Die Schnittstelle `api: 1` beschreiben die Typen in
[`formwerk/plugins/formwerk.d.ts`](../formwerk/plugins/formwerk.d.ts) Feld für Feld; die Arbeitsschritte für ein
mitgeliefertes Plugin stehen in [`skills/formwerk-plugins/SKILL.md`](../skills/formwerk-plugins/SKILL.md). Pfade
gelten ab der Wurzel des Repos.

**Inhalt:**
[Was ein Plugin ist](#was-ein-plugin-ist) ·
[Erste Schritte](#erste-schritte) ·
[Aufbau eines Plugins](#aufbau-eines-plugins) ·
[Die Zelle](#die-zelle) ·
[Lebenslauf](#lebenslauf) ·
[Namensraum](#namensraum) ·
[Grenzen](#grenzen) ·
[Tests](#tests) ·
[Verteilen](#verteilen) ·
[Mitgelieferte Plugins](#mitgelieferte-plugins) ·
[Alte Projekte und fehlende Plugins](#alte-projekte-und-fehlende-plugins) ·
[Was im Kern bleibt](#was-im-kern-bleibt) ·
[Herkunft und Recht](#herkunft-und-recht) ·
[Druckbarkeit](#druckbarkeit) ·
[Ein Plugin beitragen](#ein-plugin-beitragen)

## Was ein Plugin ist

Ein Plugin ist ein Ordner mit zwei Dateien:

- `plugin.json` – der Steckbrief: Id, Name, Version, Schnittstelle, Beschreibung.
- `plugin.js` – eine einzige ES-Modul-Datei ohne `import` und `require`. Ihr Standard-Export meldet beim Start einen
  oder mehrere **Erzeuger** an.

Ein Erzeuger ist eine parametrische Vorlage: Aus den Werten im Dialog baut er Teile, die bearbeitbar bleiben. Er steht
in Suche und Band, zeigt nach jeder Eingabe eine Vorschau, Enter übernimmt die Teile als einen Rückgängig-Schritt, und
Umschalt+E öffnet ihn später mit den Werten des Objekts wieder. Die Fernsteuerung (Terminal und MCP, siehe
[fernsteuerung.md](fernsteuerung.md)) kennt die Erzeuger eines Plugins wie eingebaute.

Zum Weitergeben ist derselbe Ordner als Zip ein **Paket** mit der Endung `.fwplugin`. Einen Store oder ein Konto gibt es
nicht: Ein Paket kommt von irgendwoher, wird ins Fenster gezogen oder doppelgeklickt und nach einer Rückfrage
installiert. Formwerk lädt nie selbst ein Plugin herunter.

Jedes Plugin – auch jedes mitgelieferte – läuft in einer eigenen, abgeschotteten **Zelle**. Es sieht von Formwerk nur
das Objekt `fw` und, solange es baut, den Kern. Netz, Dateien und Programme des Rechners erreicht es nicht.

### Plugin oder Befehl

- **Plugin:** Aus Parametern entstehen neue Teile, die bearbeitbar bleiben. Es braucht nichts aus der Szene.
- **Befehl:** Er arbeitet an der Auswahl oder an vorhandenen Objekten, braucht Klicks auf Flächen und Kanten, Dateien,
  Schriften oder ein eigenes Panel. Das alles gibt es in einer Zelle nicht; solche Werkzeuge entstehen als Befehl im
  Programm ([`skills/formwerk-befehle`](../skills/formwerk-befehle/SKILL.md)).
- Fehlt dem Kern eine Operation, die dein Plugin braucht, eröffne zuerst ein Issue. Neue Kern-Operationen sind ein
  geschützter Bereich ([CONTRIBUTING.md](../CONTRIBUTING.md#protected-areas)).

## Erste Schritte

1. **Einstellungen → Plugins → „Neues Plugin …“**, einen Namen eintippen, „Anlegen“.
2. Formwerk leitet aus dem Namen die Id ab („Meine Kiste“ → `meine-kiste`), legt `~/Formwerk/Plugins/<id>/` mit
   `plugin.json` und `plugin.js` aus der Vorlage an ([`formwerk/electron/vorlage/plugin.js`](../formwerk/electron/vorlage/plugin.js):
   ein Quader mit drei Maßen) und legt `formwerk.d.ts` neben die Plugin-Ordner. Das Plugin ist sofort geladen und
   steht im Katalog; der Dateimanager zeigt `plugin.js`.
3. `plugin.js` im eigenen Editor öffnen. Die Vorlage beginnt mit `// @ts-check` und bindet die Typen per JSDoc ein:
   Ein Editor mit TypeScript-Unterstützung zeigt Tippfehler schon beim Schreiben.
4. **Speichern lädt neu.** Ändert sich nur, was die Funktionen rechnen, tauscht Formwerk den Code in der laufenden
   Zelle: Ein offener Dialog bleibt offen und baut seine Vorschau mit dem neuen Code neu. Ändert sich die Beschreibung
   eines Erzeugers (Arten, Parameter, Texte, Beispiele) oder in `plugin.json` Name oder Version, lädt Formwerk das
   Plugin ganz neu – läuft gerade ein Befehl, erst nach dessen Ende.
5. Fehler stehen mit Zeilennummer unter Einstellungen → Plugins → **Konsole** ([Fehler und Konsole](#fehler-und-konsole)).
6. **„Teilen …“** speichert das Plugin als `.fwplugin` ([Pakete](#pakete)).

Ein mitgeliefertes Plugin im Repo ist derselbe Code an anderer Stelle. `npm run dev` lädt `formwerk/plugins/` beim
Start, beobachtet den Ordner aber nicht. Schneller entwickelt es sich im eigenen Plugin-Ordner; danach zieht es nach
`formwerk/plugins/<id>/` um.

## Aufbau eines Plugins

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

| Feld | Pflicht | Regel |
|---|---|---|
| `id` | ja | gleich dem Ordnernamen; Kleinbuchstaben, Ziffern und `-`; beginnt mit einem Buchstaben; höchstens 57 Zeichen; kein `-` am Ende, kein `--`, keine Ziffer direkt nach `-`; kein Gerätename wie `nul` oder `con` |
| `name` | ja | höchstens 80 Zeichen |
| `version` | – | Versionsnummer wie `1.2.0`, höchstens 40 Zeichen; fehlt sie, gilt `0.0.0` |
| `api` | ja | immer `1` |
| `beschreibung` | – | höchstens 300 Zeichen |
| `autor` | – | höchstens 80 Zeichen |

- Name, Beschreibung und Autor stehen im Installationsdialog. Darum lehnt Formwerk darin Zeilenumbrüche, Steuer-,
  Format- und Richtungszeichen ab, ebenso besondere oder doppelte Leerzeichen, unsichtbar gezeichnete Zeichen und
  Stapel aus mehr als zwei Kombinationszeichen. Unbekannte Felder fallen weg.
- Vergeben sind die Ids der mitgelieferten Plugins und der noch eingebauten (`bajonett`, `gehaeuse`, `inlay`,
  `magnet`, `scharnier`).
- Die Version steht an jedem gebauten Objekt. Ein neues mitgeliefertes Plugin beginnt mit `1.0.0` (Gridfinity steht auf `2.0.0`), „Neues Plugin“ mit `0.1.0`.

### plugin.js

- **Eine Datei ohne Importe:** kein `import`, kein `require`. Für `formwerk/plugins/` prüft das der Wächter
  `npm run test:grenze`.
- **Genau ein Standard-Export** `export default function (fw) { … }`. Formwerk ruft ihn beim Start der Zelle einmal
  auf; nur währenddessen nimmt `fw.erzeuger` Anmeldungen an.
- **Typen per JSDoc:** `/** @param {import("../formwerk").Formwerk} fw */` – der Pfad zeigt auf `formwerk.d.ts` neben
  den Plugin-Ordnern.
- **Reine Rechnung als eigene, exportierte Funktionen.** Sie kennen `fw` nicht, und der Test importiert sie direkt.
- **Nur schlichte Daten verlassen die Zelle** – Beschreibung, Plan, Ergebnis und Kern-Anfragen: Zahlen, Texte,
  Wahrheitswerte, `null`, Listen und schlichte Objekte. Keine Funktionen, Klassen, Symbole, `Map` oder `Date`.
- **Oben ein Kommentar:** was entsteht, wie es gebaut wird und woher die Maße stammen
  ([Herkunft und Recht](#herkunft-und-recht)).
- **Einheiten:** Längen in mm, Winkel in Grad, Z zeigt nach oben, die Grundebene ist Z = 0 (`fw.bett`).

Vorbilder unter `formwerk/plugins/`: `vase` ist das kleinste, `stapelboxen` das Muster für Namen und Tests (zwei
Arten, Dialog nach den Werten, Vorschau-Stufen, Teil-Cache), `drehknopf` zeigt `normalisieren` und Zahlen mit
`auswahl`. Vase, Gridfinity und Drehknopf tragen Namen aus der Zeit, als sie eingebaut waren ([Alte Arten](#alte-arten)) –
für Neues sind sie kein Muster.

### Beispiel: Kiste

```js
// @ts-check
// Kiste – offen, mit Wand und Boden, mittig um den Ursprung auf Z = 0. Alle Maße frei gewählt.
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {{ breite: number, tiefe: number, hoehe: number, wand: number }} KisteWerte */
/** @typedef {{ ok: true, plan: KisteWerte, innen: number[] } | { ok: false, fehler: string, feld: string }} KisteRechnung */

const zahl = (x) => x.toLocaleString("de-DE", { maximumFractionDigits: 2 });

/**
 * Rein, ohne Kern und ohne fw (der Test importiert sie): Werte prüfen und vorrechnen, was entsteht.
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
    art: "kiste", // nie umbenennen – gespeicherte Projekte finden ihre Objekte über die Art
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

- `kistePlanen` ist rein und exportiert; der Test prüft sie ohne Kern, mit Sollwerten aus eigenen Formeln.
- `plan` lehnt falsche Werte mit `fw.fehler(text, feld)` ab und rechnet vor, was `bauen` baut.
- `bauen` arbeitet nur über `kern`. Das Teil liegt in Drucklage auf Z = 0, `druckOben` nennt die Richtung.
- `beispiele` sind Antwortfolgen wie in der Fernsteuerung, mit Prüfwerten, die der Test des Plugins abspielt.

## Die Zelle

### Abschottung

Eine Zelle ist ein unsichtbarer `iframe` mit `sandbox="allow-scripts"`, darin ein Worker, in dem das Plugin läuft
(`formwerk/electron/zelle.cjs`, `formwerk/electron/zelle/`).

- **Eigener Host für jedes eigene Plugin:** `app://zelle-<id>/`. Die Zelle bekommt so einen eigenen Renderer-Prozess
  und durch die Sandbox eine undurchsichtige Herkunft – ohne Speicher im Browser und ohne Preload.
- **Ein gemeinsamer Host für die mitgelieferten Plugins:** `app://zelle--mitgeliefert/`. Sie teilen sich damit einen
  Prozess (das spart Arbeitsspeicher); jedes läuft weiter in seinem eigenen `iframe` mit eigenem Worker und
  undurchsichtiger Herkunft. Ein eigenes Plugin kommt nie in diesen Prozess – eine Plugin-Id beginnt nie mit „-“.
- **Sicherheitsrichtlinie als HTTP-Header,** die ein Plugin nicht abschütteln kann (anders als ein `<meta>`):

  ```text
  sandbox allow-scripts; default-src 'none'; script-src app://zelle-<id> blob:; worker-src blob:;
  frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors app://bundle
  ```

  Bei den mitgelieferten Plugins steht hinter `script-src` der gemeinsame Host.

- **Plugin-Code liegt nie auf einem Zellen-Host.** Die Zellen-Seite lädt nur ihre zwei festen Skripte und wertet nie
  Plugin-Code aus. Formwerk reicht den Code als Text in den Worker, der ihn per `import()` aus einer `blob:`-Adresse lädt.
- **Wachen im Hauptprozess,** für jedes Fenster und jeden Rahmen:
  - geladen wird nur von `app:`, `blob:` und `data:` (im Entwicklungsstart dazu vom Entwicklungsserver) – kein Netz;
  - Rechte gibt es nur für den Hauptrahmen der App (Zwischenablage schreiben, Vollbild), nie für eine Zelle, und keine
    Geräte;
  - keine Downloads, keine neuen Fenster, kein `<webview>`;
  - ein Rahmen lädt genau einmal eine Zellen-Seite – lädt er neu oder springt er weg, ist die Zelle tot, nicht entkommen;
  - WebRTC nur über einen Proxy, damit nichts am Netzfilter vorbei geht.
- **Die App lässt sich nicht einrahmen:** Ihre Seiten (`app://bundle`) senden `frame-ancestors 'none'` und
  `X-Frame-Options: DENY`.
- **Kein Weg zum Hauptprozess:** IPC-Anfragen beantwortet der Hauptprozess nur aus dem Hauptrahmen der App-Seite.

### Bausteine

| Baustein | Datei | Aufgabe |
|---|---|---|
| Zellen-Seite | `formwerk/electron/zelle/zelle.js` | startet den Worker, beendet ihn auf Anweisung und antwortet auf Lebenszeichen |
| Laufzeit | `formwerk/electron/zelle/laufzeit.js` | läuft im Worker, lädt das Plugin, reicht ihm `fw` und je Bau den Kern; sie gehört dem Plugin – Vertrauen entsteht erst auf der anderen Seite des Ports |
| Wirt | `formwerk/src/plugins/wirt.ts` | hält je Plugin eine Zelle am Leben, startet sie nach Störungen neu und ersetzt eine tote Seite durch einen frischen Rahmen |
| Leitung | `formwerk/src/plugins/leitung.ts` | das Ende des Ports auf Formwerks Seite: prüft jede Nachricht, ruft `plan`, `fragen`, `normalisieren` und `bauen` mit Frist und prüft die Ergebnisse |
| Vermittler | `formwerk/src/plugins/vermittler.ts` | einer je Bau: lässt nur erlaubte Kern-Anfragen mit eigenen Handles und schlichten Daten durch und gibt am Ende alles frei, was nicht im Ergebnis steht |
| Brücke | `formwerk/src/plugins/bruecke.ts` | macht aus der Beschreibung einen gewöhnlichen Erzeuger: Schema, Felder, Dialog, Katalogeintrag, Skript-Hilfe |
| Regal | `formwerk/electron/plugin-regal.cjs`, `formwerk/src/plugins/regal.ts` | liest, prüft, installiert und schaltet Plugins und startet die Zellen der Sitzung |

Der Port zum Kern verlässt den Wirt nie. Ein Plugin erreicht den Kern nur über den Vermittler des laufenden Baus, und
der Erzeuger-Rahmen (`formwerk/src/erzeuger/ablauf.ts`) sieht keinen Unterschied zu einem eingebauten Erzeuger.

### Was ein Plugin nicht kann

- Netz, Dateien, Programme, Geräte und Fenster erreichen;
- DOM, Speicher im Browser (localStorage, IndexedDB …), `eval`, `new Function` oder WebAssembly benutzen;
- die Szene sehen: Es kennt nur die Werte seiner Parameter und, während es baut, seine eigenen Körper;
- eine eigene Oberfläche zeigen: Die Felder entstehen aus `parameter`, Texte des Plugins zeigt Formwerk nur als Text;
- weitere Rechte verlangen: `plugin.json` kennt kein Feld dafür.

## Lebenslauf

1. **Laden.** Beim Start liest Formwerk die eingeschalteten Plugins und startet sie nacheinander im Hintergrund, jedes
   in seiner Zelle. Ein Plugin, das nicht startet, steht mit Grund in der Konsole und hält die anderen nicht auf; auf
   ein hängendes wartet der Start höchstens 15 s.
2. **Anmelden.** Der Standard-Export ruft `fw.erzeuger({…})` je Erzeuger. Die Laufzeit schickt die Beschreibungen als
   Daten; die Brücke prüft jeden Wert und baut daraus Schema, Felder, Katalogeintrag und Skript-Hilfe.
3. **Dialog.** Nach jeder Antwort ruft Formwerk `normalisieren(p)`, dann `plan(p)` und im selben Ruf `fragen(p)`, dann
   `bauen(plan, kern, o)` für die Vorschau.
4. **Übernehmen.** Enter übernimmt die Teile in die Szene, ein Rückgängig-Schritt; Esc verwirft die Vorschau. Jedes
   Objekt trägt Art, Version und Werte des Erzeugers und die Angabe `plugin { id, name, version }`.
5. **Bearbeiten.** Umschalt+E („Erzeuger bearbeiten“, in den Eigenschaften „Parameter ändern“) öffnet den Dialog mit
   den Werten des Objekts; „Maße am Objekt“ ändert über `masse` die Parameter.

### Laden und Anmelden

- `fw.erzeuger(d)` nimmt Anmeldungen nur an, während der Standard-Export läuft – jede Art einmal je Plugin.
- Formwerk wartet höchstens 10 s auf die Anmeldung. Scheitert sie – falsche Beschreibung, doppelte Art, zu langer
  Befehl –, ist danach nichts vom Plugin angemeldet, und seine Zelle ist beendet.
- Jeder Erzeuger wird ein Befehl `erzeuger.<pluginId>.<art>` ([Namensraum](#namensraum)) mit Eintrag in Suche und
  Band. Die Befehle der Plugins stehen hinter denen des Kerns.
- Bei Plugins, die nicht mitgeliefert sind, ist der Plugin-Name ein Suchbegriff. Heißt ein Erzeuger wie ein schon
  angemeldeter Befehl, steht der Plugin-Name dahinter („Vase · Vase (Kopie)“).
- Eine Standardtaste (`taste`) bekommt der Erzeuger nur, wenn sie frei ist; sonst bleibt er über Suche und Band
  erreichbar. Eigene Tasten aus den Einstellungen gehen immer vor.

### Erzeuger beschreiben

| Feld | Pflicht | Wozu |
|---|---|---|
| `art` | ja | Name der Art: beginnt mit einem Kleinbuchstaben, dann Kleinbuchstaben, Ziffern und `-` (nicht am Ende, nicht doppelt, keine Ziffer direkt nach `-`), höchstens 48 Zeichen – [Namensraum](#namensraum) |
| `version` | ja | ganze Zahl ab 1 – bleibt 1 ([Gespeicherte Werte](#gespeicherte-werte)) |
| `name` | ja | Name in Katalog und Dialog, höchstens 60 Zeichen |
| `parameter` | ja | die Felder ([Parameter](#parameter)) |
| `bauen(plan, kern, o)` | ja | baut die Teile ([Bauen](#bauen)) |
| `plan(p)` | – | prüft die Werte und rechnet vor, ohne Kern; fehlt es, bekommt `bauen` die Werte |
| `fragen(p)` | – | passt den Dialog an die Werte an ([Dialog nach den Werten](#dialog-nach-den-werten)) |
| `normalisieren(p)` | – | gleicht Werte an, bevor Formwerk plant ([Normalisieren](#normalisieren)) |
| `hinweis` | – | fester Text über den Feldern, höchstens 200 Zeichen |
| `info` | – | feste Zeilen `{ name?, wert }` unter den Feldern; was `plan` errechnet, kommt dazu |
| `katalog` | – | Eintrag in Suche und Band: `symbol` (bis 2 Zeichen), `kategorie` (`"vorlagen"` oder `"grundkoerper"`), `suchbegriffe`, `beschreibung` (bis 200 Zeichen) |
| `taste` | – | Wunsch-Tastenkürzel wie `"k"` oder `"Umschalt+g"` |
| `masse` | – | „Maße am Objekt“: je Achse der lokalen Hülle `{ param, faktor?, schritt? }` – der Parameter ändert sich um Δ · faktor |
| `kopplung` | – | eine Wahl setzt andere Parameter: `{ wahl: { wert: { parameter: wert } } }` |
| `mehrteilVorschau` | – | Vorschau als Liste einzelner Teile statt als ein Körper ([Vorschau und Stufen](#vorschau-und-stufen)) |
| `stufen` | – | Vorschau-Stufen ([Vorschau und Stufen](#vorschau-und-stufen)) |
| `hilfe` | – | `{ ablauf?, hinweise? }` für die Fernsteuerung; ohne `ablauf` schreibt Formwerk ihn aus den Parametern |
| `beispiele` | – | Antwortfolgen `{ antworten, ergebnis, erwartet? }` – Antworten wie `"breite=40"`, zuletzt `"fertig"`; `erwartet` nennt neue Objekte (`neu`), `volumen` in mm³ und die Hülle (`min`, `max`) |
| `kurz(p)`, `migrieren(alt, von)` | – | stehen in den Typen, Formwerk ruft sie aber noch nicht |

### Parameter

| Funktion | Wert | Feld |
|---|---|---|
| `fw.mm(start, o)` | Länge | Zahlenfeld mit „mm“ |
| `fw.grad(start, o)` | Winkel | Zahlenfeld mit „°“ |
| `fw.anzahl(start, o)` | ganze Zahl | Zahlenfeld mit „×“, Schritt 1 |
| `fw.zahl(start, o)` | Zahl ohne Einheit | Zahlenfeld |
| `fw.schalter(start, o)` | an oder aus | Schalter; mit `taste` eine Wahl an/aus in der Leiste |
| `fw.text(start, o)` | Text | Textfeld, `max` höchstens 1000 Zeichen |
| `fw.wahl(start, werte, o)` | einer der Werte | Wahlgruppe; `werte` sind Texte oder `{ wert, name?, hinweis? }` |

- **Für alle:** `name` (Anzeigename, bis 60 Zeichen), `abschnitt` (Überschrift in der rechten Spalte), `ort`
  (`"leiste"` = Befehlsleiste, `"seite"` = rechte Spalte), `versteckt` (nie im Dialog; der Wert kommt über die
  Fernsteuerung oder aus `normalisieren` – etwa ein Merker, welche Vorlage zuletzt galt).
- **Für Zahlen:** `min`, `max`, `schritt`, `regler` (Schieber statt Feld, braucht `min` und `max`), `platzhalter`,
  `einheit: false`, `startwert` (zeigt „◇ Startwert“ zum Zurücksetzen) und `auswahl`: 1 bis 20 feste Werte als Wahl
  gleichen Namens neben dem Feld, z. B. eine Passung „fester“, „Sitz“, „lockerer“.
- **Tasten:** `taste` ist ein Kleinbuchstabe und schaltet eine Wahl, einen Schalter oder eine Zahl mit `auswahl` zum
  nächsten Wert. Doppelte Tasten und solche, die Formwerk während eines Befehls braucht, lehnt es beim Anmelden ab.
- **Vorgaben für `ort`:** Zahlen stehen in der Leiste, Regler, Texte, Wahlen und Schalter rechts, Schalter mit Taste
  in der Leiste.
- **Schlüssel** beginnen mit einem Buchstaben und bestehen aus Buchstaben, Ziffern und `_`, höchstens 64 Zeichen.
- Der Startwert liegt zwischen `min` und `max`. Feste Grenzen prüft Formwerk; was von anderen Werten abhängt, prüft
  `plan`.
- Listen als Parameter gibt es für Plugins noch nicht.
- Texte sind deutsch, kurz und in der Du-Form, Zahlen mit Dezimalkomma.

### Normalisieren

`normalisieren(p)` gleicht Werte an, bevor Formwerk plant: Eine Vorlage setzt beim Wechsel ihre Maße, ein Maß folgt
einem anderen. Es bekommt alle Werte – die des Objekts samt der neuen Eingabe – und liefert die geänderten, alle oder
nichts; Formwerk prüft das Ergebnis mit den Parametern und lehnt Schlüssel ab, die kein Parameter sind.

- Es läuft im Dialog, über die Fernsteuerung und bei „Maße am Objekt“, **nicht** beim Laden gespeicherter Objekte.
- Es muss idempotent sein: Angeglichene Werte, noch einmal angeglichen, ändern sich nicht mehr.
- Für Vorlagen bewährt sich ein versteckter Parameter, der die zuletzt angewandte Vorlage nennt: Getippte Werte bleiben
  dann stehen, bis eine andere Vorlage gewählt wird.
- `fw.fehler(text, feld)` lehnt die Eingabe ab wie in `plan`.
- Lädt das Plugin neu, während ein Dialog offen ist, gleicht Formwerk die Werte mit dem neuen Code noch einmal an und
  plant neu; Enter übernimmt erst, was danach gezeigt wurde.

### Plan

`plan(p)` prüft die Werte und rechnet alles vor, was ohne Kern geht. Es ist rein: kein Kern, keine Seiteneffekte, nur
Daten hinein und heraus.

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

- `plan` ist, was `bauen` bekommt – nur Daten.
- `info` sind Zeilen unter den Feldern (errechnete Maße …), `hinweise` kurze Sätze, die nach dem Übernehmen in der
  Meldungszeile stehen.
- `vorschau: "umriss"` meldet, dass der volle Körper für eine automatische Vorschau zu teuer ist (nur mit `stufen`).
- Plan und Bau stimmen überein: Was `plan` an Maßen, Teilen und Volumen nennt und was `beispiele[].erwartet` sagt,
  baut `bauen` wirklich.
- Was sich aus anderen Werten ergibt, darf `plan` anpassen und im Hinweis nennen; abgelehnt wird, was nicht geht.

### Dialog nach den Werten

`fragen(p)` passt den Dialog an genau diese Werte an. Es liefert nie neue Felder, nur Änderungen an den beschriebenen:

```js
fragen(p) {
  return {
    hinweis: "Schiebedeckel ab 2 mm Wand",                     // statt des festen hinweis
    verstecken: p.magnete === "aus" ? ["magnetTiefe"] : [],    // Parameter, die gerade nicht gelten
    felder: { faecher: { max: 12, platzhalter: "max 12" } },   // nur Zahlen: name, einheit, min, max, schritt, platzhalter
    optionen: { deckel: { schiebe: { gesperrt: p.wand < 2, hinweis: "braucht 2 mm Wand" } } }, // name, hinweis, gesperrt, versteckt
    info: [{ name: "Fächer", wert: "3 × 2" }],
  };
}
```

- `optionen` gilt für Wahlen, für Schalter mit Taste (Werte `"true"` und `"false"`) und für Zahlen mit `auswahl`. Die
  gewählte Option bleibt immer sichtbar.
- Schema und feste Grenzen ändern sich nicht; was von den Werten abhängt, prüft weiter `plan`.
- `fragen` läuft nach `plan` im selben Ruf. Für Objekte der Szene (Eigenschaften, Werte-Chips) ruft Formwerk es auch
  allein.
- Es ist rein und schnell und liefert nur schlichte Daten: höchstens 32 Ebenen tief und höchstens 65 536 Zeichen als
  JSON. Unbekannte Schlüssel, Parameter oder Werte lehnt Formwerk ab und schreibt den Grund in die Konsole.

### Bauen

`bauen(plan, kern, o)` baut die Teile – nur über `kern`. Jede Methode ist eine asynchrone Anfrage an Formwerk; Handles
(Nummern von Körpern, Kurven und Bereichen) gelten nur während dieses einen Rufs.

| Methode | Wozu |
|---|---|
| `quader`, `zylinder`, `kugel`, `kegel` | Grundkörper |
| `kurve(def)` | Linie, Polylinie, Kreis, Bogen durch drei Punkte, Spline |
| `regionen(ebene, kurven)` | geschlossene Bereiche aus Kurven einer Ebene – jeder kommt einzeln zurück |
| `hochziehen(profil, hoehe, { richtung })`, `drehen(profil, achse, { winkel, start })` | Körper aus einem Bereich |
| `loft(querschnitte, { solid, ruled })` | Körper durch Ellipsen- oder Spline-Querschnitte (optional: fehlt in älteren Kernen) |
| `vereinen`, `abziehen`, `schneiden` | Boolesche Verknüpfung mit einem oder mehreren Werkzeugen |
| `einbacken(handle, matrix)` | neue Form mit eingebackener Lage (Kopien, Drehungen) |
| `fase`, `rundung` | Kanten als Tags oder `{ ebene, hoehe }`: alle Kanten, die ganz in dieser Ebene liegen |
| `schale(koerper, offen, dicke, richtung)` | Schale nach innen (Vorgabe) oder außen |
| `info(handle)` | Volumen, Fläche, Hülle, Gültigkeit, Flächen und Kanten |
| `messen(a, b)`, `netz(handle, qualitaet)` | Abstand messen, Dreiecksnetz |
| `freigeben(handles)` | Zwischenkörper früh freigeben |
| `werkzeug(w)` | Werkzeug als Daten: `quader`, `zylinder`, `kegel`, `prisma`, `rundquader`, `achteck` |
| `cache.teil`, `cache.werkzeug` | [Teil-Cache](#teil-cache) |
| `anfrage(art, daten)` | rohe Anfrage nach dem Kernprotokoll, wenn oben etwas fehlt |

- **Rohe Anfragen** gibt es nur für `primitiv`, `kurve`, `regionen`, `hochziehen`, `boolean`, `rundung`, `fase`,
  `einbacken`, `info`, `huelle`, `messen`, `tessellieren`, `drehen`, `flaechenVersetzen`, `schale`, `loft`, `freigeben` und
  `status`. Alles andere – Lesen und Schreiben, Import und Export, Aufräumen, Sichern – lehnt der Vermittler mit
  `nicht_unterstuetzt` ab.
- **Nur eigene Körper:** Eine Anfrage darf nur Handles nennen, die in diesem Bau entstanden sind oder aus dem
  Teil-Cache kommen.
- **`richtung` immer angeben,** wenn du hochziehst: Ohne sie wählen die beiden Kerne nicht immer dieselbe.
- **`regionen` liefert jeden geschlossenen Bereich einzeln** (ein Profil mit Loch: Ring und Loch). Prüfe die Anzahl.
- **Beide Kerne:** Der WASM-Kern und der native Kern müssen dasselbe ergeben.

`o` bringt drei Dinge mit:

- `o.signal` – bricht der Nutzer ab oder baut Formwerk neu, wird es ausgelöst; danach scheitert jede Kern-Anfrage mit
  `abgebrochen`.
- `o.stufe` – `"voll"` oder, nur mit `stufen`, `"umriss"`.
- `o.fortschritt(anteil, text?)` – Fortschritt von 0 bis 1, höchstens eine Meldung je 100 ms; ab 0,4 s Bauzeit steht
  er flüchtig in der Meldungszeile.

Das Ergebnis ist `{ teile, info?, hinweise? }` mit mindestens einem Teil:

| Feld eines Teils | Bedeutung |
|---|---|
| `rolle` | bleibt über Neuberechnungen gleich, im Ergebnis eindeutig (z. B. `"deckel"`) |
| `name` | Name des Objekts |
| `handle` | der Körper; mehrere Teile dürfen denselben nennen (gleiche Kacheln), auch einen aus dem Teil-Cache |
| `anordnung` | Lage in der Szene als 4×4-Matrix, spaltenweise, 16 Zahlen (Vorgabe: Einheitsmatrix); `fw.verschiebung([x, y, z])` hilft |
| `druckOben` | welche Richtung beim Druck oben liegt |
| `druckbar` | Vorgabe `true` |

Körper, die im Ergebnis nicht vorkommen, gibt Formwerk nach dem Ruf frei – auch wenn das Plugin abstürzt, hängt oder
abgebrochen wird.

### Vorschau und Stufen

- Ohne weitere Angabe zeigt die Vorschau den vollen Körper. Liefert `bauen` mehrere Teile (Serie, Deckel, Kacheln),
  gehört `mehrteilVorschau: true` dazu; dann zeigt die Vorschau die Teile einzeln.
- Mit `stufen: true` kann `bauen` bei `o.stufe === "umriss"` schnell eine Hülle liefern, etwa einen Quader. Meldet
  `plan` dazu `vorschau: "umriss"`, zeigt die Vorschau nur den Umriss, bis der Nutzer V drückt („Körper rechnen“).
  Im WASM-Kern zeigt sie auch ohne diese Meldung zuerst den Umriss.
- Enter und die Fernsteuerung bauen immer voll; ein Umriss kommt nie in die Szene.
- Stufen brauchen mindestens einen Parameter. Der Parametername `vorschau` und die Taste V sind dann vergeben.

### Teil-Cache

`kern.cache.teil(schluessel, bauen)` merkt sich Körper für die Dauer eines Befehls: gleicher Schlüssel, gleicher
Körper – auch über viele Vorschauen hinweg und ohne neuen Kernaufruf. Fehlt der Eintrag, ruft der Cache `bauen()` auf
und übernimmt den Körper. `kern.cache.werkzeug(w)` tut dasselbe für ein Werkzeug.

- **Der Schlüssel nennt jedes Maß,** das den Körper bestimmt. Fehlt eines, holt die nächste Vorschau einen alten
  Körper, und Enter übernähme falsche Geometrie.
- Körper aus dem Cache gehören dem Cache: als Eingabe und als Teil des Ergebnisses ja, freigeben nein. Unter einem
  zweiten Schlüssel ablegen lässt sich ein solcher Körper nicht; eine Kopie mit `einbacken` geht.
- Ein Schlüssel ist ein Text mit 1 bis 4096 Zeichen. Formwerk setzt Plugin, Codestand und Art davor: Plugins und Arten
  kommen sich nie in die Quere, und nach einem Neuladen baut der neue Code seine Teile neu.
- Große Werkzeuge (lange Punktlisten) baut `cache.werkzeug` ohne Cache; sie gehören dann dem Bau.

### Fehler und Konsole

| Was | Wie | Wo es steht |
|---|---|---|
| Falsche Werte | `throw fw.fehler(text, feld)` | als Absage im Dialog, mit `feld` am Parameter; ohne Stelle in `plugin.js`, nicht in der Konsole |
| Programmfehler | einfach werfen | in Info-Zeile und Fernsteuerung mit Stelle („… (plugin.js:42)“), in der Konsole mit bis zu 10 Stellen („plugin.js:42:7 in bauen“) |
| Absage des Kerns | kommt als `Error` mit `code`: `ungueltige_eingabe`, `nicht_gefunden`, `geometrie_fehlgeschlagen`, `nicht_unterstuetzt`, `kern_abgestuerzt` | wie ein Programmfehler, mit der Stelle, die die Anfrage gestellt hat; bei mitgelieferten Plugins in der Meldung ohne Stelle, in der Konsole mit |
| Abbruch | nach `o.signal` scheitert jede Kern-Anfrage mit `abgebrochen` | nirgends – ein Abbruch ist kein Fehler |
| Syntaxfehler | – | in der Konsole, meist ohne Zeilennummer – `// @ts-check` und der Editor finden sie früher |

Die **Konsole** steht unter Einstellungen → Plugins in der Zeile des Plugins („Konsole (n)“): je Plugin die letzten 50
Einträge – Start, Störung, Plan, Bauen, Worker –, die neuesten zuerst, mit „Leeren“. Abbrüche, Absagen an einem Feld
und `fw.fehler` zählen nicht.

### Fristen und Neustart

- **Rechenzeit je Ruf:** `plan`, `fragen` und `normalisieren` je 5 s, `bauen` 60 s. Die Zeit, in der der Kern für das
  Plugin rechnet, zählt nicht. Kein Ruf dauert insgesamt länger als 15 min (mitgeliefert: 60 min).
- **Abbruch:** Nach `o.signal` muss die Zelle den Ruf binnen 3 s beenden – mit Ergebnis oder Fehler.
- **Störung:** Reißt ein Plugin eine Frist, bestätigt es einen Abbruch nicht oder flutet es den Port
  ([Grenzen](#grenzen)), beendet Formwerk den Worker und nennt den Grund in der Konsole. Der nächste Ruf startet ihn
  neu – höchstens sechs Starts je Minute, den ersten eingeschlossen; danach gilt das Plugin als gestört.
- **Tote Zelle:** Vor einem Neustart prüft der Wirt, ob die Zellen-Seite binnen 1,5 s auf ein Lebenszeichen antwortet;
  sonst ersetzt er sie durch einen frischen Rahmen.

## Namensraum

Ein Plugin nennt seine Arten kurz, Formwerk führt sie im Namensraum des Plugins:

| | Form | Beispiel (`kisten-bau` + `box-hoch`) |
|---|---|---|
| Art im Projekt | `<plugin-id>--<art>` | `kisten-bau--box-hoch` |
| Befehl | `erzeuger.<pluginId>.<art>`, Bindestriche werden zu Großbuchstaben | `erzeuger.kistenBau.boxHoch` |

- `--` kommt in Ids und Arten nie vor, eine Ziffer direkt nach `-` auch nicht (sonst fielen „kiste-2“ und „kiste2“ im
  Befehl zusammen). Die Zuordnung ist darum eindeutig: Zwei Plugins kommen sich nie in die Quere, und keine Art eines
  Plugins trifft eine eingebaute – eine Art `kugel` in einem Plugin ist nicht der Grundkörper `kugel`.
- Die Befehls-Kennung hat höchstens 64 Zeichen; Id und Art müssen zusammen hineinpassen. „Neues Plugin“ leitet darum
  Ids mit höchstens 32 Zeichen ab.
- Eine „Kopie zum Ändern“ hat eine eigene Id und damit eigene Arten: Sie läuft neben dem Original, dessen Objekte beim
  Original bleiben.
- Nur die Arten früher eingebauter Erzeuger behalten in ihrem mitgelieferten Plugin den alten Namen ohne Namensraum
  ([Alte Arten](#alte-arten)).
- Id, Arten, Parameter-Schlüssel und Rollen nie umbenennen: Gespeicherte Projekte finden ihre Objekte darüber.

## Grenzen

Formwerk prüft jede Nachricht aus der Zelle, als käme sie von einem Fremden. Mitgelieferte Plugins kommen mit
Formwerk und bekommen größere Mengen und eine längere Kappe; die Fristen für die Rechenzeit gelten für alle gleich.

**Dateien und Pakete**

| Was | Grenze |
|---|---|
| `plugin.json` | 64 KiB |
| `plugin.js` | 8 MiB |
| Beilage (Lizenz, Liesmich) | 256 KiB je Datei |
| `.fwplugin` | 16 MiB, höchstens 64 Einträge |
| Plugins im Plugin-Ordner | 200 |

**Anmeldung**

| Was | Grenze |
|---|---|
| Erzeuger je Plugin | 64; die ganze Anmeldung höchstens 262 144 Zeichen als JSON |
| Art · Befehls-Kennung · Name | 48 · 64 · 60 Zeichen |
| Parameter je Erzeuger | 100, Schlüssel bis 64 Zeichen |
| Wahl | 1 bis 50 Werte, je bis 64 Zeichen |
| Auswahl einer Zahl | 1 bis 20 Werte |
| Text-Parameter | 1000 Zeichen |
| `hinweis` · feste `info` | 200 Zeichen · 20 Zeilen |
| `hilfe.ablauf`, `hilfe.hinweise` | je 10 Texte bis 1000 Zeichen |
| `beispiele` | 10, je bis 50 Antworten |
| `katalog` | Symbol 2 Zeichen, 20 Suchbegriffe, Beschreibung 200 Zeichen |

**Antworten aus der Zelle**

| Was | Grenze |
|---|---|
| `info` aus Plan und Bau | 64 Zeilen, Wert bis 500 Zeichen |
| `hinweise` | 32, je bis 500 Zeichen |
| `fragen(p)` | 65 536 Zeichen als JSON, 32 Ebenen |
| `normalisieren(p)` | 524 288 Zeichen als JSON |
| Teile eines Baus | 256 (mitgeliefert 4096); Rolle bis 80, Name bis 200 Zeichen |

**Je Bau**

| Was | Grenze |
|---|---|
| gleichzeitig gehaltene Handles, auch aus dem Teil-Cache | 4096 (mitgeliefert 65 536) |
| Kern-Anfragen | 20 000 (mitgeliefert 400 000) |
| offene Anfragen zugleich | 64 |
| eine Anfrage | 16 MiB (geschätzt), 200 000 Werte, 32 Ebenen |
| Cache-Schlüssel | 4096 Zeichen; alle Schlüssel eines Baus zusammen 8 388 608 Zeichen |
| Punkte eines Prismas | 3 bis 10 000 |

**Zeit**

| Was | Grenze |
|---|---|
| `plan`, `fragen`, `normalisieren` | 5 s eigene Rechenzeit |
| `bauen` | 60 s eigene Rechenzeit, Kernzeit zählt nicht |
| ein Ruf insgesamt | 15 min (mitgeliefert 60 min) |
| Abbruch bestätigen | 3 s |
| Start einer Zelle | Seite laden 10 s, Rückmeldung der Seite 5 s, Worker 3 s, Anmeldung 10 s |
| Lebenszeichen | 1,5 s |
| Starts | 6 je Minute |

**Flut**

| Was | Grenze |
|---|---|
| ungültige Nachrichten | 1000 in Folge |
| Nachrichten je Ruf | 100 000 |
| Fortschrittsmeldungen je Ruf | 5000 |

Für den Arbeitsspeicher einer Zelle setzt Formwerk keine eigene Grenze. Jedes eigene Plugin läuft in einem eigenen
Prozess, die mitgelieferten zusammen in einem; was die Zellen belegen, misst `formwerk/e2e/messung-plugins.spec.ts` (nur mit `FORMWERK_MESSUNG=1`). Ein ausgeschaltetes
Plugin startet keine Zelle.

## Tests

Jedes mitgelieferte Plugin hat einen Test `formwerk/scripts/<id>-test.ts`; die npm-Befehle laufen im Ordner
`formwerk/`. Ohne Schalter rechnet der Test mit dem WASM-Kern, mit `--kern=nativ` mit dem nativen Kern (braucht
`npm run build:kern`; die CI baut ihn nicht). Vorbild ist `formwerk/scripts/stapelboxen-test.ts`, kleiner
`vase-test.ts`. Ein Test prüft mindestens:

1. **Rein:** `plugin.js` importieren und die Plan-Funktionen prüfen – Sollwerte, Grenzwerte, jede Absage mit Feld. Die
   Sollwerte kommen aus Formeln im Test, nie aus Plan oder Ergebnis abgeschrieben. Die Typprüfung nimmt keine
   `.js`-Datei ohne Typen, darum der Umweg (`mein-plugin` steht für die Id deines Plugins):

   ```ts
   const K = (await import("../plugins/mein-plugin/plugin.js" as string)) as { kistePlanen(p: unknown): { ok: boolean } };
   ```

2. **Bau über die echte Zelle:** `zellenPluginLaden("<id>")` aus `formwerk/scripts/zellen-plugin.ts` lädt das Plugin
   auf demselben Weg wie die App – Laufzeit, Leitung, Vermittler und Brücke –, nur ohne `iframe` und Worker. Für
   eigenen Probe-Code gibt es `zellenPluginAusCode({ id, name, code })`.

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

   `erzeugerDef` kommt aus `formwerk/src/erzeuger/registry.ts`, `zellenArt` und `ZellPlan` aus
   `formwerk/src/plugins/bruecke.ts`, `Werkzeugbau` aus `formwerk/src/werkzeuge/werkzeugbau.ts`. `def.plan` liefert den Plan im Umschlag `ZellPlan`; der Plan des
   Plugins steht in `roh`, und an `def.bauen` geht der ganze Umschlag.

   Je Art: gültiger Körper je Teil, Volumen und Hülle gegen die Formel, Rollen, `druckOben`, keine Unterseite über 45°
   außer auf dem Bett; Absagen kommen mit Feld an; ein Abbruch vor dem Bau belegt nichts; mit Stufen der Umriss; mit
   Teil-Cache: andere Maße, anderer Körper.
3. **Der echte Befehl:** jedes Beispiel aus `beispiele` abspielen (Zahl der Objekte, Volumen, Hülle), dann Parameter
   ändern, speichern und laden, rückgängig machen. Das Gerüst dafür steht in `vase-test.ts`.

- Zeitgrenzen nur über `zeitGrenze(ms)` aus `formwerk/scripts/zeitbudget.ts`.
- `npm run typecheck` prüft `formwerk/src`, `formwerk/scripts` und `formwerk/e2e`, aber nicht
  `formwerk/plugins/*/plugin.js`: Tippfehler in `kern.*`-Aufrufen findet erst der Test.
- In `package.json` steht `"test:<id>": "node scripts/<id>-test.ts && node scripts/<id>-test.ts --kern=nativ"`, und
  `npm run test:<id>` hängt in `test:alle`; `npm run test:ci` liest die Kette von dort.
- Zwischendurch: `npm run test:ci -- --nur=<id>,grenze,plugin,regal,zelle,bruecke` – dein Test und die Wächter.
- Die Bausteine selbst prüfen `npm run test:zelle`, `test:bruecke`, `test:plugins` und `test:grenze`; die Zelle im
  echten Fenster prüfen die E2E-Specs `zelle`, `bruecke`, `plugin-regal`, `autoren` und `erstwahl`.
- E2E-Läufe bekommen über `FORMWERK_PLUGINS` einen eigenen Plugin-Ordner; die Variable gilt nur im Testmodus und in
  der unsichtbaren Instanz der Fernsteuerung.

## Verteilen

### Plugin-Ordner

- **Eigene Plugins** liegen in `~/Formwerk/Plugins/<id>/`. Formwerk legt den Ordner beim Start an; hineinlegen genügt.
  Formwerk beobachtet ihn: Ein neu hineingelegter Ordner lädt sofort, ein gespeichertes `plugin.js` oder `plugin.json`
  lädt neu. Lässt das System kein Beobachten zu, wirkt eine Änderung erst beim nächsten Start.
- **Mitgelieferte** liegen im Paket unter `<resources>/plugins/<id>/`, im Entwicklungsstart unter
  `formwerk/plugins/<id>/`. Hat ein eigenes Plugin dieselbe Id, gewinnt das mitgelieferte; das andere steht als
  ungültig im Regal.
- Der Ordnername ist die Id. Versteckte Ordner, Verweise und umbenannte alte Stände (`<id>.alt-…`) zählen nicht; ein
  Ordner, dessen Name nur an den Regeln für Ids scheitert, steht mit Grund als kaputt im Regal.
- Formwerk liest nur normale Dateien, nie durch einen Verweis hindurch.
- `formwerk.d.ts` legt Formwerk beim Anlegen und Kopieren neben die Plugin-Ordner, immer im Stand dieser Version.
- Eine [unsichtbare Instanz](fernsteuerung.md#unsichtbare-instanz) der Fernsteuerung nutzt denselben Plugin-Ordner
  und dieselben An/Aus-Stände, beobachtet aber nichts und zeigt keine Erstwahl.

### Pakete

Ein `.fwplugin` ist der Plugin-Ordner als Zip – die Dateien in der Wurzel oder in genau einem Ordner darüber.

- Gelesen werden `plugin.json` und `plugin.js` (beide Pflicht) und als Beilage `LIESMICH.md`, `README.md`, `LICENSE`,
  `LICENSE.md`, `LICENSE.txt`, `LIZENZ.md` oder `LIZENZ.txt`. Alles andere bleibt im Paket. Eine Lizenzdatei
  beizulegen lohnt sich: Sie reist mit.
- Nur gespeichert oder mit Deflate gepackt, kein Zip64, keine Verschlüsselung. Größe und CRC jedes Eintrags werden
  geprüft, das Entpacken ist gedeckelt; Namen mit `..`, `\`, führendem `/` oder Nullzeichen lehnt Formwerk ab.
- Geschrieben werden nur diese festen Dateinamen, nie ein Pfad aus dem Zip.
- **„Teilen …“** (Einstellungen → Plugins, bei eigenen Plugins) packt `plugin.json`, `plugin.js` und vorhandene
  Beilagen unter `<id>/`, mit Deflate, UTF-8-Namen und fester Zeit: Gleiche Dateien ergeben dasselbe Paket. Vor dem
  Speichern liest Formwerk das Paket einmal zurück.

### Installieren

- **Wege:** ein Paket ins Fenster ziehen; im Dateimanager doppelklicken (den Dateityp `application/x-formwerk-plugin`
  melden das Setup und das Systempaket an); `formwerk paket.fwplugin` aufrufen, auch bei laufender App; oder
  Einstellungen → Plugins → „Installieren …“.
- **Rückfrage:** Ein Dialog nennt Name, Version, Autor, Beschreibung, Zielordner und den Anfang der SHA-256-Prüfsumme
  und sagt, dass das Plugin abgeschottet läuft. Ersetzt das Paket ein installiertes Plugin, fragt Formwerk eigens und
  nennt eigene Dateien im alten Ordner.
- **Nichts geht verloren:** Der neue Stand entsteht in einem versteckten Zwischenordner und wird dann umbenannt. Der
  bisherige Ordner wandert als `<id>.alt-<Zeit>` in den Papierkorb – geht das nicht, bleibt er umbenannt neben den
  Plugins. Reste eines abgebrochenen Installierens räumt der nächste Start auf.
- **Sofort da:** Ein neues Plugin ist an und lädt ohne Neustart. Ersetzt es ein geladenes Plugin, während ein Befehl
  läuft, lädt es erst danach; während eines Befehls nimmt Formwerk keine abgelegten Dateien an.
- Ids mitgelieferter und noch eingebauter Plugins sind reserviert: Eine Kopie braucht eine eigene Id.
- Installieren und Schalten laufen nacheinander, nie zwei zugleich. Über die Fernsteuerung lassen sich Plugins weder
  installieren noch schalten noch entfernen.

### Regal

Einstellungen → Plugins (auch Datei → Plugins … und die Befehlssuche „Plugins“) zeigt den Plugin-Ordner mit „Zeigen“
und „Installieren …“, darunter je Plugin eine Zeile mit Version, Autor, Herkunft, der Zahl seiner Objekte in der
Szene und seinem Zustand: an, aus, kaputt oder startet nicht, jeweils mit Grund.

| Knopf | Für | Wirkung |
|---|---|---|
| Schalter an/aus | alle gültigen | wirkt sofort, ausgeschaltet wird nie unter einem laufenden Befehl; aus heißt: fehlt in Suche und Band, seine Objekte bleiben, sind aber nur lesbar |
| „Konsole (n)“ | Plugins mit Einträgen | [Fehler und Konsole](#fehler-und-konsole) |
| „Kopie zum Ändern“ | alle gültigen, auch mitgelieferte | eigene Kopie mit Id `<id>-kopie` und Namen „… (Kopie)“ im Plugin-Ordner, Code unverändert |
| „Code“ | eigene | markiert `plugin.js` im Dateimanager – Formwerk öffnet oder startet die Datei nie |
| „Ordner“ | eigene | zeigt den Ordner des Plugins |
| „Teilen …“ | eigene | speichert ein `.fwplugin` ([Pakete](#pakete)) |
| „Entfernen …“ | eigene | nach Rückfrage wandert der Ordner umbenannt in den Papierkorb (geht das nicht, bleibt er umbenannt im Plugin-Ordner); eigene Tasten seiner Befehle fallen weg; Objekte bleiben, nur lesbar |
| „Neues Plugin …“ | – | [Erste Schritte](#erste-schritte) |

Mitgelieferte Plugins lassen sich nur ausschalten. Die noch eingebauten Erzeuger stehen grau darunter; sie sind immer an.
Ob ein Plugin an ist, merkt sich Formwerk in `plugins.json` im Nutzerordner der App (`aus` und `gesehen`); fehlt die
Datei oder ist sie kaputt, sind alle an.

### Erstwahl

Bringt ein Update ein neues mitgeliefertes Plugin, zeigt Formwerk nach der Einführung und vor dem Startfenster eine
Häkchenliste der mitgelieferten Plugins, die noch nicht zur Wahl standen. Beim allerersten Start gibt es die Liste
nicht: der Willkommensschritt schaltet alle mitgelieferten an. Vorgabe ist,
was an ist; Enter und Esc übernehmen. Was aus ist, fehlt in Suche und Band; Teile, die es schon gebaut hat, bleiben,
sind aber nur lesbar. Ändern lässt sich das jederzeit im Regal. Im Testmodus erscheint die Liste nur mit
`FORMWERK_ERSTWAHL=1`.

## Mitgelieferte Plugins

Mitgeliefert heißt: Das Plugin liegt im Repo unter `formwerk/plugins/<id>/` und kommt im Paket mit (nur
`plugin.json` und `plugin.js`, dazu `formwerk.d.ts`). Es läuft wie jedes andere in einer eigenen Zelle (eigener `iframe` und Worker), nur der Prozess ist mit den übrigen mitgelieferten geteilt ([Abschottung](#abschottung)), mit größeren
Mengen und längerer Kappe ([Grenzen](#grenzen)); Absagen des Kerns stehen bei ihm ohne Stelle in `plugin.js` da, wie
bei einem eingebauten Befehl. Fehlt der Ordner im Paket oder ist er nicht lesbar, nimmt Formwerk die mitgelieferten
Plugins aus dem eigenen Bündel. Im reinen Browser (`npm run web`) gibt es keine Zellen und damit keine Zell-Plugins.

| Id | Inhalt | Arten im Projekt | Befehle |
|---|---|---|---|
| `vase` | Vase als glattes Drehprofil, ein Vollkörper für den Vasenmodus | `vase` | `erzeuger.vase` |
| `gridfinity` | Behälter und Grundplatten im 42-mm-Raster | `gridfinity-behaelter`, `gridfinity-grundplatte` | `gridfinity.behaelter` (Umschalt+G), `gridfinity.grundplatte` |
| `drehknopf` | Drehknöpfe für Potentiometer und Drehgeber, auch als Serie | `drehknopf` | `bauteile.drehknopf` (K) |
| `cosplay` | Gliederpuppe nach Körpermaßen und teilbare Rüstungsschalen | `cosplay--figur`, `cosplay--schale` | `erzeuger.cosplay.figur`, `erzeuger.cosplay.schale` |
| `stapelboxen` | Stapelbox und Regalkiste; Fach-Teiler aus dem Innenmaß eines Fachs | `stapelboxen--stapelbox`, `stapelboxen--einsatz` | `erzeuger.stapelboxen.stapelbox`, `erzeuger.stapelboxen.einsatz` |
| `lochwand` | Lochwand-Platten (Schlitzraster, 38-mm-Vierkant, 1-Zoll-Rund, Französische Leiste) und Halter | `lochwand--platte`, `lochwand--haken`, `lochwand--becher`, `lochwand--ablage` | `erzeuger.lochwand.platte`, `.haken`, `.becher`, `.ablage` |
| `deko` | Schneeflocke, Stern, Christbaumschmuck, Lampenschirm, Windlicht, Übertopf | `deko--schneeflocke`, `deko--stern`, `deko--christbaumschmuck`, `deko--lampenschirm`, `deko--windlicht`, `deko--uebertopf` | `erzeuger.deko.<art>` |
| `kabelclip` | offener Kabelclip zum Kleben oder Schrauben | `kabelclip--kabelclip` | `erzeuger.kabelclip.kabelclip` |

Ein neues mitgeliefertes Plugin bekommt hier eine Zeile. Paket, Regal und Erstwahl lesen den Ordner
`formwerk/plugins/` selbst; was sonst einzutragen ist (Testkette, E2E-Listen), steht im
[Skill](../skills/formwerk-plugins/SKILL.md).

## Alte Projekte und fehlende Plugins

### Fehlende Plugins

Ist ein Plugin aus, entfernt oder nie installiert, bleiben seine Objekte im Projekt:

- Der Körper bleibt sichtbar, messbar und exportierbar; nur das Bearbeiten über den Erzeuger ist gesperrt:
  „Plugin ‚Vase‘ fehlt – nur lesbar“. Beim Speichern bleiben die Daten des Erzeugers unverändert.
- Die Eigenschaften bieten den passenden Ausweg: „… einschalten“ (das Plugin ist nur aus), „… installieren …“ (es ist
  nicht da) oder „Plugins öffnen“ (es ist da, startet aber nicht – der Grund steht im Regal). Einen automatischen
  Download gibt es nicht.
- Ein Objekt mit Plugin-Angabe rechnet nur genau dieses Plugin nach – kein anderes und kein eingebauter Erzeuger
  unter derselben Art.
- Eine Art ohne Plugin-Angabe, die diese Formwerk-Version nicht kennt, gilt als „mit neuerer Formwerk-Version
  erstellt“ und ist ebenfalls nur lesbar.
- Eigene Tasten für Befehle eines fehlenden Plugins blockieren nichts.

### Gespeicherte Werte

Ein Objekt speichert Art, Version und die Werte seiner Parameter. Daraus folgt:

- `id`, `art`, Parameter-Schlüssel und Rollen nie umbenennen oder entfernen, Grenzen nicht enger ziehen, Werte einer
  Wahl nicht streichen, vorhandene Werte nicht umdeuten.
- Ein neuer Parameter braucht einen Startwert, der die bisherige Form ergibt (etwa eine neue Option „aus“). Fehlt einem
  gespeicherten Objekt der Schlüssel, bekommt es diesen Startwert.
- Die `version` eines Erzeugers bleibt stehen, bei neuen Erzeugern also 1. Ein Objekt mit höherer Version als der
  Erzeuger ist nur lesbar, und eines mit niedrigerer bräuchte `migrieren` – das ruft Formwerk für Plugins noch nicht.
- `normalisieren` läuft nicht beim Laden: Alte Werte kommen so zurück, wie sie gespeichert wurden.
- Neuer Code rechnet vorhandene Objekte nicht von selbst nach. Das geschieht erst, wenn jemand ein Objekt bearbeitet
  und dabei einen Wert ändert.

### Alte Arten

Vase, Gridfinity und Drehknopf waren früher fest eingebaut. Projekte aus dieser Zeit tragen ihre Arten ohne
Plugin-Angabe. Die Tabelle `ALT_ARTEN` (`formwerk/src/erzeuger/alt-arten.ts`) ordnet sie trotzdem ihrem Plugin zu:

- Die Arten `vase`, `gridfinity-behaelter`, `gridfinity-grundplatte` und `drehknopf` bleiben ohne Namensraum und sind
  reserviert – kein anderes Plugin bekommt sie.
- Die alten Befehls-Kennungen bleiben (`gridfinity.behaelter`, `gridfinity.grundplatte`, `bauteile.drehknopf`), damit
  Tasten, „zuletzt benutzt“, Rezepte und Skripte sie weiter finden.
- Fehlt das Plugin, sagt die Tabelle, welches fehlt, und wie der Erzeuger heißt.
- Gridfinity und Drehknopf haben Version 2. Ihre Umrechnung von Version 1 liegt im Kern (`ALT_MIGRATIONEN` in
  `formwerk/src/daten/migration.ts`) und läuft beim Öffnen eines Projekts – auch ohne das Plugin.

Für neue Plugins ist diese Tabelle kein Weg: Ihre Arten stehen immer im [Namensraum](#namensraum).

## Was im Kern bleibt

- **Modellieren und Prüfen:** Grundkörper, Bohrung, Ausschnitt, Skizze, Transformieren, Messen, Kollisionen, Import
  und Export, der STL-Zerleger.
- **Der Erzeuger-Rahmen:** Dialog, Vorschau, Vorschau-Stufen, Übernehmen, Rückgängig, Bearbeiten und „Maße am Objekt“
  (`formwerk/src/erzeuger/`) – für eingebaute Erzeuger und Plugins derselbe.
- **Fernsteuerung und Rezepte:** Terminal, MCP und die Auswertung von Rezepten.
- **Alte Umrechnungen** früherer Erzeuger-Versionen ([Alte Arten](#alte-arten)).
- **Die Plugin-Verwaltung:** Zelle, Wirt, Leitung, Vermittler, Brücke und Regal ([Bausteine](#bausteine)).
- **Noch eingebaute Erzeuger:** Bajonett, Gehäuse, Inlay, Magnet und Scharnier liegen als TypeScript in
  `formwerk/src/erzeuger/`, melden sich über `formwerk/src/plugins/mitgeliefert.ts` an und sind immer an. Neue
  Erzeuger entstehen als Zell-Plugin, nicht dort.

Die noch eingebauten Erzeuger holen sich aus dem Kern nur, was die Fassade `formwerk/src/api/` anbietet – reine
Re-Exporte. Der Wächter `formwerk/scripts/grenze-test.ts` (`npm run test:grenze`) hält die Grenze (Pfade ab
`formwerk/`):

1. Eine Datei eines eingebauten Erzeugers importiert nur Dateien desselben Erzeugers, `src/api/` und `zod`.
2. Der Kern importiert keine Datei eines Erzeugers. Einzige Ausnahme ist die Liste `src/plugins/mitgeliefert.ts`, und
   nur `src/app/start.tsx` importiert diese Liste.
3. `src/api/` enthält nur Re-Exporte; jeder Name steht einmal, und mindestens ein Erzeuger braucht ihn.
4. Jeder Ordner unter `src/erzeuger/` gehört zu genau einem Erzeuger oder zum Kern (`rezept`).
5. Jedes Zell-Plugin unter `plugins/` hat eine `plugin.json` mit der Id des Ordners, einem Namen und `api: 1` und
   eine `plugin.js` ohne Importe mit `export default function`.
6. Jedes Modul unter `src/` ist von einem Einstieg aus erreichbar – kein toter Code.

## Herkunft und Recht

Diese Regeln gelten für jedes mitgelieferte Plugin; für eigene sind sie eine gute Richtschnur.

- **Geometrie selbst konstruieren.** Keine fremden Modelle übernehmen, nachbauen oder nachzeichnen (STL, STEP, SCAD …).
- **Maße anderer Systeme sind Fakten** – Raster, Lochabstand, Norm. Sie sind erlaubt, mit Quelle im Kommentar von
  `plugin.js`: Norm, Datenblatt oder eigene Messung. Verbietet die Lizenz eines Systems abgeleitete Werke, wird es
  nicht nachgebaut.
- **Marken nur beschreibend:** Marken und Produktnamen eines Herstellers stehen als „passt zu …“ in Beschreibung oder
  Hinweis, dazu „keine Verbindung zu …“ – nie im Namen von Plugin, Art oder Befehl, kein Logo, kein „offiziell“ oder
  „Original“. Die Bezeichnung eines offenen Systems oder Formats (Gridfinity, Eurorack) darf im Namen stehen.
- **Code:** selbst geschrieben oder aus einer Quelle mit freier Lizenz (MIT, Apache-2.0, BSD) samt Eintrag in
  [`formwerk/NOTICE`](../formwerk/NOTICE); nichts aus GPL-, LGPL- oder AGPL-Projekten. Wer einreicht, steht für den
  Code ein, gleich wie er entstanden ist.

## Druckbarkeit

- **Druckerfrei:** keine Namen von Druckern oder Slicer-Programmen, keine Profile oder Presets und keine
  Kalibrier-Begriffe in Namen, Hinweisen, Info und Beschreibung. Allgemeine Wörter wie „Slicer“, „Stützen“ oder
  „Vasenmodus“ sind in Ordnung. `npm run test:druckerfrei` durchsucht `formwerk/plugins/` nicht – die Regel gilt
  trotzdem.
- **Kein Bauraum:** Größen nicht wegen eines Druckbetts begrenzen. Große Teile teilt ein Kachel-Parameter mit Vorgabe
  (wie `kachelBreite` in `lochwand`). Spiel und Passung sind Parameter mit Startwert.
- **Der Plan sagt, was der Druck braucht:** Teile liegen in Drucklage auf Z = 0, `druckOben` nennt die Richtung.
  Überhänge über 45° oder zu dünne Wände passt der Plan an und nennt es im Hinweis, er sagt Stützen an oder lehnt mit
  `fw.fehler` am Feld ab.

## Ein Plugin beitragen

- **Erst als eigenes Plugin:** Bau es in deinem Plugin-Ordner, teile es als `.fwplugin` und zeig es in einem Issue.
- **Mitgeliefert wird ein Plugin nur, wenn ein Maintainer im Issue zugestimmt hat.** Es steht dann bei allen im Regal,
  und seine Namen gelten für immer.
- **Entwurf zuerst,** als Kommentar im Issue: Id, Arten, Parameter (Schlüssel, Startwert, Grenzen), Teile mit Rollen,
  Drucklage und zwei Sätze zur Form. Fang klein an – eine Art, wenige Parameter; weitere Arten in eigenen PRs.
- **Ein Plugin je PR.** Im Text: Id, Arten, Parameter-Schlüssel und Rollen als Liste, die Quellen der Maße, was du selbst
  geprüft hast, und ein Bild von Dialog und Teil.
- **Ein mitgeliefertes Plugin ändern:** neue Parameter mit einem Startwert, der die bisherige Form ergibt
  ([Gespeicherte Werte](#gespeicherte-werte)); die `version` in `plugin.json` bleibt stehen – ob sie steigt, entscheidet
  ein Maintainer.

Die einzelnen Schritte stehen in [`skills/formwerk-plugins/SKILL.md`](../skills/formwerk-plugins/SKILL.md), die
allgemeinen Regeln für Beiträge in [CONTRIBUTING.md](../CONTRIBUTING.md).
