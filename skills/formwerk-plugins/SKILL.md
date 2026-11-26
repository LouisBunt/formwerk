---
name: formwerk-plugins
description: Ein Zell-Plugin für Formwerk schreiben, ändern und beitragen – eine neue parametrische Vorlage (Erzeuger) als Ordner unter formwerk/plugins/ mit plugin.json und plugin.js oder eine Änderung an einem mitgelieferten Plugin (Vase, Gridfinity, Drehknopf, Stapelboxen, Lochwand, Deko) – Parameter, Plan, Bau über die Kern-API, Tests in beiden Kernen, Eintragen als mitgeliefertes Plugin, Regeln zu Herkunft und Druckbarkeit. Laden bei „Plugin“, „Zell-Plugin“, „neue Vorlage“, „neuer Parameter“, „plugin.js“, „fw.erzeuger“, „formwerk.d.ts“, „mitgeliefert“.
---

# Zell-Plugin beitragen

Neue Vorlagen (Erzeuger) kommen als **Zell-Plugin**: ein Ordner `formwerk/plugins/<id>/` mit `plugin.json` und
`plugin.js` – **eine** ESM-Datei ohne Importe. Sie läuft abgeschottet in einer Zelle (iframe + Worker: kein Netz, keine
Dateien, kein DOM) und baut Geometrie nur über die Kern-API. **Zuerst lesen:** `formwerk/plugins/formwerk.d.ts` – die
Typen sind maßgeblich. Das Handbuch dazu ist [`docs/plugins.md`](../../docs/plugins.md) (Zelle, Lebenslauf, Grenzen,
Verteilen). Vorbilder: `plugins/stapelboxen/` (Muster für Namen und Test: zwei Arten, `fragen`, Stufen, Teil-Cache),
`drehknopf/` (`normalisieren`, `auswahl`), `vase/` (kleinstes).
Vase, Gridfinity und Drehknopf waren früher eingebaut und behalten Art und Befehl von damals (`ALT_ARTEN` in
`src/erzeuger/alt-arten.ts`, z. B. Art `vase`, Befehl `erzeuger.vase`) – ihre Namen sind kein Muster für Neues.
Pfade unten gelten ab `formwerk/`. Ein vorhandenes Plugin ändern: [weiter unten](#ein-mitgeliefertes-plugin-ändern).

## Plugin oder Befehl?
- **Plugin:** Aus Parametern entstehen neue Teile, die bearbeitbar bleiben (Umschalt+E). Es braucht nichts aus der Szene.
- **Befehl** (`formwerk-befehle`): arbeitet an Auswahl oder vorhandenen Objekten, braucht Klicks auf Flächen und Kanten,
  Dateien, Schriften oder ein eigenes Panel – das gibt es in einer Zelle nicht. Erzeuger in `src/`: `formwerk-erzeuger`.
- Fehlt der Kern-API etwas (z. B. Loft): erst ein Issue – neue Kern-Operationen sind geschützter Bereich.
- **Mitgeliefert oder eigenes Plugin?** Ins Repo kommt ein neues Plugin nur, wenn ein Maintainer im Issue zugestimmt
  hat: Es steht dann bei allen im Regal, und seine Namen gelten für immer. Sonst baust du es als eigenes Plugin
  (Einstellungen → Plugins → „Neues Plugin …“; „Teilen“ ergibt ein `.fwplugin`) und zeigst es im Issue.

## Vom leeren Ordner zum Plugin
0. **Entwurf zuerst**, als Kommentar im Issue: Id, Arten, Parameter (Schlüssel, Startwert, Grenzen), Teile mit Rollen,
   Drucklage, zwei Sätze zur Form – diese Namen gelten nach dem Merge für immer. Lässt das Issue nur die Form offen,
   schlägst du vor und baust; fehlt, was ein Parameter meint, fragst du (Stopp-Regel 3 der Worker-Anweisung
   `skills/formwerk-mitmachen/WORKER.md`). Fang klein an: eine Art, wenige Parameter; weitere Arten in eigenen PRs.
1. **Id** = Ordnername = `id` in `plugin.json`: Kleinbuchstaben, Ziffern, `-`; beginnt mit einem Buchstaben, kein `-` am
   Ende, kein `--`, kein `-` vor einer Ziffer (gilt auch für jede `art`). Die Art nennt das Teil (wie `stapelbox`,
   `haken`). Der Befehl heißt `erzeuger.<id>.<art>` (bis 64 Zeichen; `box-hoch` → `boxHoch`), im Projekt steht
   `<id>--<art>`. Vergeben: Ordner in `plugins/`, `EINGEBAUT` in `electron/plugin-regal.cjs`.
2. **`plugin.json`:** `id`, `name`, `version` (neu `"1.0.0"`), `api` (immer `1`), `beschreibung`, wahlweise `autor`.
3. **`plugin.js`:** oben ein Kommentar (was entsteht, Bauweise, Quellen der Maße), dann die Rechnung als reine Funktionen
   mit `export` (der Test importiert sie; sie kennen `fw` nicht und melden eine Absage als `{ ok: false, fehler, feld }`),
   am Ende die Anmeldung:
   ```js
   /** @param {import("../formwerk").Formwerk} fw */
   export default function (fw) {
     fw.erzeuger({
       art: "kiste", version: 1, name: "Kiste",
       parameter: { breite: fw.mm(80, { name: "Breite", min: 10, max: 500 }), wand: fw.mm(1.6, { min: 0.8, max: 10 }) },
       plan(p) { // rein, ohne Kern, nur Daten
         const r = kistePlanen(p); // { ok: true, plan, info } oder { ok: false, fehler, feld }
         if (!r.ok) throw fw.fehler(r.fehler, r.feld);
         return { plan: r.plan, info: r.info };
       },
       async bauen(plan, kern, o) { // nur kern.*; o.signal (Abbruch), o.stufe, o.fortschritt
         const koerper = await kern.quader({ ecke: plan.ecke, groesse: plan.groesse });
         return { teile: [{ rolle: "kiste", name: "Kiste", handle: koerper, druckOben: [0, 0, 1] }] };
       },
     });
   }
   ```
4. **Parameter:** `fw.mm`, `fw.grad`, `fw.anzahl` (ganze Zahl), `fw.zahl` (ohne Einheit), `fw.schalter`, `fw.text`,
   `fw.wahl(start, werte)`. Zahlen nehmen `min`, `max`, `schritt`, `regler` und `auswahl` (feste Werte als Wahl neben dem
   Feld), alle nehmen `name`, `abschnitt`, `versteckt`. Der Startwert liegt in `min`/`max`. Feste Grenzen prüft Formwerk;
   was von anderen Werten abhängt, prüft `plan`. Texte deutsch, kurz, du-Form, Zahlen mit Dezimalkomma.
5. **Pflicht für ein mitgeliefertes Plugin:** `katalog` (Symbol, Suchbegriffe, Beschreibung bis 200 Zeichen) und je Art
   `beispiele` – Antworten wie `"breite=40"`, zuletzt `"fertig"`; mit `ergebnis` und `erwartet` (`neu`, `volumen`, `min`,
   `max`, aus der Formel gerechnet). Dein Test spielt sie ab (Tests, Punkt 3).
   **Wahlweise:** `normalisieren(p)` gleicht Werte vor jedem Plan an (eine Vorlage setzt ihre Maße); zweimal angewandt
   ändert es nichts mehr. `fragen(p)` passt den Dialog an die Werte an: verstecken, Grenzen, Optionen sperren – nie neue
   Felder. Mit `stufen: true` baut `bauen` bei `o.stufe === "umriss"` nur eine schnelle Hülle, und `plan` meldet
   `vorschau: "umriss"`, wenn der Körper für die Vorschau zu teuer ist. Dazu `hilfe` (Ablauf und Hinweise für die
   Fernsteuerung), `masse` und `kopplung`.
6. **Ergebnis:** `teile`, jedes mit eigener `rolle` (bleibt über Neuberechnungen gleich), `name`, `handle`, wahlweise
   `anordnung`, `druckOben`, `druckbar`; `info` (Zeilen `{ name?, wert }` unter den Feldern) und `hinweise` (kurze Sätze
   für die Meldungszeile). `kern.cache.teil(schluessel, bauen)` merkt Körper – der Schlüssel nennt **alle** Maße.
   Liefert `bauen` mehrere Teile (Serie, Deckel, Kacheln): `mehrteilVorschau: true`, sonst vereint die Vorschau sie bei
   jeder Änderung per Boolean.
   **Profil-Teile** (Clip, Haken, Winkel): Punkte als geschlossene Polylinie hochziehen – `kern.kurve({ art:
   "polylinie", punkte, geschlossen: true })`, dann `kern.hochziehen(kurve, breite, { richtung })` (`prismaBauen` in
   `plugins/drehknopf/`). Mit Bögen: Kurven einzeln, dann `kern.regionen(ebene, kurven)` – jeder geschlossene Bereich
   kommt einzeln zurück (Profil mit Loch: Ring und Loch), darum die Anzahl prüfen (so `plugins/vase/`). `richtung`
   immer angeben: Ohne sie wählen die beiden Kerne nicht immer dieselbe.
7. **Fehler mit Feld:** falsche Werte → `throw fw.fehler("Text", "parameter")` – in `plan`, aus dem Ergebnis der reinen
   Funktion (Beispiel oben). Programmfehler einfach werfen; sie stehen mit Zeilennummer unter Einstellungen → Plugins →
   Konsole.
8. **Ansehen** (ein Fenster, meist Sache des Menschen): `npm run dev` lädt `plugins/` beim Start. Schneller: Einstellungen
   → Plugins → „Neues Plugin …“ – im eigenen Plugin-Ordner lädt Speichern sofort neu; danach nach `plugins/<id>/` legen
   (für `version` gilt die Regel unten, auch wo ein Kommentar der Vorlage „erhöhen“ sagt).

## Ein mitgeliefertes Plugin ändern
Kein neuer Ordner, kein Entwurf im Issue, kein „Eintragen“. Für einen neuen Parameter:
1. In `parameter` ergänzen und in den Tabellen, die das Plugin selbst führt (Vase: `VASE_VORGABEN`, `FELDER`). Sein
   Startwert ergibt die bisherige Form (Regel „Gespeicherte Projekte“); was von anderen Werten abhängt, lehnt `plan`
   mit Feld ab.
2. `plan` rechnet Volumen und Hülle neu vor, `bauen` baut genau das. `hilfe.ablauf` nennt den Parameter, ein Eintrag in
   `beispiele` mit `erwartet` zeigt ihn.
3. Tests: neue Fälle in `scripts/<id>-test.ts` (rein, Kernbau, Befehl). Wo ein Test die Felder zählt oder aufzählt
   (Vase: `scripts/vase-ui-test.tsx`, `e2e/vase.spec.ts`), ziehst du ihn nach (Worker-Anweisung, Schritt 3 Punkt 4).
4. Die `version` in `plugin.json` bleibt stehen: Sie steht wörtlich in den Tests und in gespeicherten Objekten. Ob sie
   steigt, entscheidet der Maintainer.
5. Prüfen: `npm run typecheck`, `npm run test:ci -- --nur=<id>,grenze,migration`, vor dem PR `npm run test:ci` (Vase,
   Gridfinity und Drehknopf stecken auch in anderen Tests, z. B. `befehle-test`) und die Spec des Plugins:
   `npm run e2e -- e2e/<id>.spec.ts` (Deko, Lochwand, Stapelboxen: `e2e/plugins-mitgeliefert.spec.ts`).
6. `scripts/migration-test.ts` baut Vase, Gridfinity und Drehknopf aus alten Testprojekten neu und vergleicht danach
   ihre Parameter Schlüssel für Schlüssel („Parameter wie migriert“). Ein neuer Parameter gehört dort mit seinem
   Startwert ins Soll (Worker-Anweisung, Schritt 3 Punkt 4) – den Vergleich nicht lockern. Hast du den nativen Kern
   nicht gebaut, sag im PR, dass du nur mit WASM geprüft hast.

## Regeln
- **Keine Importe:** kein `import`, kein `require`, genau ein `export default function (fw)` (`npm run test:grenze`).
- **Kern nur über die API:** `kern.*` aus `formwerk.d.ts`. Handles (Nummern der Körper) gelten nur in diesem einen
  `bauen`; die Zelle verlassen nur Daten (keine Funktionen, Klassen, `Map`, `Date`).
- **Plan und Bau stimmen überein:** `plan` ist rein (ohne Kern) und rechnet vor, was entsteht – Maße, Teile, Info;
  `bauen` baut genau das. Was `beispiele[].erwartet` nennt (neue Objekte, Volumen, Hülle), muss der Bau treffen.
- **Beide Kerne:** WASM und nativer Kern ergeben dasselbe; jeder Test läuft auch mit `--kern=nativ`.
- **Gespeicherte Projekte:** Objekte stehen als `<id>--<art>` mit ihren Werten im Projekt. `id`, `art`,
  Parameter-Schlüssel und Rollen **nie** umbenennen oder entfernen, Grenzen nicht enger ziehen, Wahl-Werte nicht
  streichen. Ein neuer Parameter gilt bei alten Objekten mit seinem Startwert – der muss die bisherige Form ergeben
  (z. B. Option „aus“). `version` in `fw.erzeuger` (die ganze Zahl) nie erhöhen (neu: 1): `migrieren` und `kurz` stehen
  in den Typen, laufen aber noch nicht – alte Objekte wären dann nur lesbar. `normalisieren` läuft nicht beim Laden:
  alte Werte nie umdeuten.
- **Grenzen der Zelle** (`FRISTEN` in `src/plugins/leitung.ts`, `GRENZEN` in `vermittler.ts`, `BRUECKE_GRENZEN` in
  `bruecke.ts`): `plan` 5 s, `bauen` 60 s eigene Rechenzeit (Kernzeit zählt nicht); je Bau 256 Teile, 4096 lebende
  Körper, 20 000 Anfragen (64 gleichzeitig, je 16 MB); 100 Parameter. Mitgelieferte bekommen mehr (`MITGELIEFERT_RAHMEN`).

## Herkunft und Recht
- **Geometrie selbst konstruieren.** Keine fremden Modelle übernehmen, nachbauen oder nachzeichnen (STL, STEP, SCAD …).
- **Maße anderer Systeme sind Fakten** (Raster, Lochabstand, Norm): erlaubt, mit Quelle im Kommentar von `plugin.js`
  (Norm, Datenblatt, eigene Messung). Verbietet die Lizenz eines Systems abgeleitete Werke, bau es nicht nach.
- **Marken nur beschreibend:** „passt zu …“ in Beschreibung oder Hinweis, dazu „keine Verbindung zu …“ (so in
  `plugins/lochwand/`). Nie im Namen von Plugin, Art oder Befehl, kein Logo, kein „offiziell“ oder „Original“.
- **Code:** selbst geschrieben, oder aus einer Quelle mit freier Lizenz (MIT, Apache-2.0, BSD) samt Eintrag in
  `formwerk/NOTICE`; nichts aus GPL-, LGPL- oder AGPL-Projekten. Prüfe, was dein KI-Agent liefert – du reichst es ein.

## Druckbarkeit
- **Druckerfrei:** keine Namen von Druckern oder Slicer-Programmen, keine Profile oder Presets, keine Kalibrier-Begriffe
  in Namen, Hinweisen, Info und Beschreibung (Muster `VERBOTEN` in `scripts/druckerfrei-test.ts`). Allgemeine Wörter wie
  „Slicer“, „Stützen“ oder „Vasenmodus“ sind in Ordnung. `npm run test:druckerfrei` durchsucht `plugins/` nicht – die
  Regel gilt trotzdem.
- **Kein Bauraum:** Größen nicht wegen eines Druckbetts begrenzen; große Teile teilt ein Kachel-Parameter mit Vorgabe
  (`kachelBreite` in `plugins/lochwand/`). Spiel und Passung sind Parameter mit Startwert.
- **Der Plan sagt, was der Druck braucht:** Teile in Drucklage auf Z = 0, `druckOben` nennt die Richtung. Überhänge über
  45° oder zu dünne Wände: anpassen und im Hinweis nennen, Stützen ansagen oder mit `fw.fehler` am Feld ablehnen.

## Tests (`scripts/<id>-test.ts`; Vorbild `stapelboxen-test.ts`, kleiner `vase-test.ts` – dort mit den alten Namen)
Ohne Schalter rechnet der Test mit WASM, mit `--kern=nativ` mit dem nativen Kern (braucht `npm run build:kern`; die CI
baut ihn nicht – hast du ihn nicht gebaut, schreib das in den PR). Mindestens:
1. **Rein:** `plugin.js` importieren und die Plan-Funktionen prüfen: Sollwerte, Grenzwerte, jede Absage mit Feld. Der
   Import braucht den Umweg `(await import("../plugins/<id>/plugin.js" as string)) as { kistePlanen(p: unknown): … }` –
   die Typprüfung nimmt keine `.js`-Datei ohne Typen, du schreibst sie im Test hin.
   **Sollwerte unabhängig vom Plan** – Formeln im Test nur aus den Parametern, nie aus Plan oder Ergebnis abgeschrieben.
2. **Kernbau über die echte Zelle:** `await zellenPluginLaden("<id>")` (`scripts/zellen-plugin.ts`; eigener Probe-Code:
   `zellenPluginAusCode`), dann `erzeugerDef(zellenArt({ id: "<id>", mitgeliefert: true }, "<art>"))` – `erzeugerDef` aus
   `src/erzeuger/registry.ts`, `zellenArt`, `zellenBefehlFuer` und `ZellPlan` aus `src/plugins/bruecke.ts`. `def.plan(p)`
   liefert `{ ok, plan }`: `plan` ist der Umschlag `ZellPlan`, dein Plan steht in `plan.roh`; an
   `def.bauen(kern, plan, { signal, cache, belegen })` geht der Umschlag. Je Art: gültig, ein Körper je Teil, Volumen
   und Hülle gegen die Formel, Rollen, `druckOben`; Absagen kommen mit Feld an; Abbruch vor dem Bau belegt nichts; mit
   Stufen der Umriss; mit Teil-Cache: andere Maße, anderer Körper; keine Unterseite über 45° außer auf dem Bett
   (`druckPruefen` in `stapelboxen-test.ts` ist eine lokale Funktion: kopieren, ohne die Griffloch-Ausnahme).
3. **Der echte Befehl:** jedes Beispiel aus `beispiele` abspielen (Zahl der Objekte, Volumen, Hülle), dann Parameter
   ändern (`erzeuger.bearbeiten`), Speichern und Laden, Rückgängig – das Gerüst dafür (`bedienen`, `warte`) steht in
   `vase-test.ts`. Zeitgrenzen nur über `zeitGrenze(ms)` aus `./zeitbudget.ts`, auch wo ein Vorbild noch feste
   Millisekunden vergleicht (`formwerk-tests`).

`npm run typecheck` prüft `src`, `scripts` und `e2e`, aber nicht `plugins/*/plugin.js`: Tippfehler in `kern.*`-Aufrufen
findet erst der Test.

## Eintragen und einreichen
- `package.json`: `"test:<id>": "node scripts/<id>-test.ts && node scripts/<id>-test.ts --kern=nativ"` und
  `npm run test:<id>` in die Kette `test:alle` (bei den anderen Plugins) – `test:ci` liest sie von dort.
- E2E-Listen: `e2e/plugins-mitgeliefert.spec.ts` (`ERZEUGER`: je Erzeuger eine Zeile `{ plugin, suche, befehl, art, neu }`
  mit Befehl `erzeuger.<id>.<art>` und Art `<id>--<art>`), `e2e/plugin-regal.spec.ts` (`"mitgeliefert:<id>:an"` in der
  sortierten Liste), `e2e/erstwahl.spec.ts` (Liste `gesehen`).
- `LIESMICH.md` (die in `formwerk/`): ein Unterpunkt bei „Mitgeliefert“ im obersten „Neu in …“. `docs/plugins.md`
  (Repo-Wurzel), Abschnitt „Mitgelieferte Plugins“: eine Zeile in der Tabelle (Id, Inhalt, Arten, Befehle). Was offen
  bleibt, gehört ins Issue. Paket, Regal und Erstwahl lesen den Ordner `plugins/` selbst.
- Zwischendurch: `npm run test:ci -- --nur=<id>,grenze,plugin,regal,zelle,bruecke` (dein Test und die Wächter). Vor dem
  PR: `npm run typecheck`, `npm run test:ci` und
  `npm run e2e -- e2e/plugins-mitgeliefert.spec.ts e2e/plugin-regal.spec.ts e2e/erstwahl.spec.ts`.
- PR: ein Plugin je PR, `Ändert eine Vorgabe: nein` (rein zusätzlich). Im Text: Id, Arten, Parameter-Schlüssel und
  Rollen als Liste (sie gelten nach dem Merge für immer), Quellen der Maße, was du selbst geprüft hast
  (`formwerk-mitmachen`) und ein Bild von Dialog und Teil – nach Schritt 5 der Worker-Anweisung: vorübergehend zwei
  `screenshot`-Zeilen in `e2e/plugins-mitgeliefert.spec.ts`, bei offenem Dialog und vor `Control+z`.
