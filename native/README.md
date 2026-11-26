# fwkern – nativer Formwerk-Kern

C++17 / OpenCascade **7.9.3**, N-API 8 mit `node-addon-api` und `cmake-js`.
Implementiert [Kern-Protokoll v2](../formwerk/src/kern2/protokoll.ts) einschließlich Regionen, Modellierung, Tags,
Netzen und Dateiaustausch. `sichern` beantwortet der Kern-Host der App
([kernhost.mjs](../formwerk/electron/kernhost.mjs), mit Journal), `zaehler` gibt es nur im WASM-Kern.

```sh
npm ci
npm run build
npm test
npm run test:asan
# Vertragstest gegen die App daneben (../formwerk, dort npm ci):
npm run test:vertrag
```

Voraussetzungen: Node mit N-API 8 und Worker-Threads, CMake ≥3.20, C++17-Compiler,
System-OCCT 7.9.3 (einschließlich STEP/STL, Header unter `/usr/include/opencascade`)
und `nlohmann_json` ≥3.2. Die Distributionskonfiguration von OCCT lädt zusätzlich
CMake-Ziele für Visualization und ApplicationFramework; fwkern verwendet keine GUI.

```js
import { erzeugeNativKern } from './kern2/index.mjs';
const kern = await erzeugeNativKern();
const { koerper } = await kern.anfrage('primitiv', {
  def: { art: 'quader', ecke: [0, 0, 0], groesse: [10, 20, 30] }
});
console.log((await kern.anfrage('info', { handle: koerper })).volumen); // 6000
await kern.anfrage('aufraeumen', { lebend: [] });
```

`anfrage(art, daten, { signal?, onFortschritt? }?)` liefert ein Promise. Jede Kerninstanz besitzt eine eigene
Handle-Tabelle auf einem dedizierten Node-Worker; Anfragen werden dort in
Eingangsreihenfolge verarbeitet. Fehler lehnen mit deutschem `message`/`text`
und dem vertraglichen `code` ab. TypedArrays werden entsprechend dem Vertrag
übertragen; Eingabepuffer bleiben nutzbar. Ein unbeschäftigter Worker hält den
Node-Prozess nicht offen. Handles und Tags werden innerhalb einer Sitzung nie
neu vergeben; abgeleitete Shapes übernehmen die Identität ihrer Unterelemente.
`einbacken` beginnt neue Abstammungslinien für alle Flächen und Kanten und meldet
die Abbildung alter auf frische Tags in der Historie.

**Mehrere Kerne in einem Prozess nicht gleichzeitig rechnen lassen.** Die Instanzen teilen sich OpenCascade. Rechnen
zwei zur selben Zeit, lieferte dieselbe Rundung auf demselben Körper mal ein Ergebnis, mal `geometrie_fehlgeschlagen`
(gemessen mit `formwerk/scripts/dauerlauf.ts`, das die nativen Kerne darum nacheinander rechnen lässt). Nacheinander
rechnen mehrere Instanzen verlässlich. Die App ist nicht betroffen: Sie startet für den Kern einen eigenen Prozess.

OCCT rechnet über N-API AsyncWorker außerhalb des Worker-Nachrichtenthreads.
`{id, abbrechen: true}` erreicht damit laufende Operationen. Ein
`Message_ProgressIndicator` liest das atomare Abbruchflag in `UserBreak()`;
Build/Perform, Vernetzung und unterstützte I/O-Aufrufe erhalten ProgressRanges.
Fortschritt wird aus dem Indicator übertragen. Bei Abbruch werden sämtliche
neuen Handles der Anfrage verworfen, auch Zwischenhandles und bereits berechnete
Ergebnisse. Andere wartende Anfragen behalten ihre Handles.

Aufbau:

- `src/fwkern/kernel.*`: C++-Bibliothek, Handles, Tags und Historien.
- `src/fwkern/geometry.cpp`: Primitive, Kurven, Splitter-Regionen, Modellierung.
- `src/fwkern/inspect.cpp`: Metadaten, Messungen, Vernetzung und Fangpunkte.
- `src/fwkern/io.cpp`: BinBRep/TextBRep, STEP und binäres STL; STEP-Zugriffe sind gesperrt.
- `src/binding.cpp`, `kern2/`: N-API und asynchroner Worker-Adapter.
- `tests/kernel.cpp`, `kern2/test.mjs`: CTest und Node-Vertragstests.

Shapes werden beim Eintragen auf gültige OCCT-Topologie geprüft. Booleans verwenden
`SetNonDestructive`, Historien und `SimplifyResult`. Vernetzung arbeitet auf
Geometriekopien ohne bestehende Triangulation; gespeicherte Shapes bleiben
unverändert. Netzqualität verwendet `2^floor(log2(Diagonale))` als Maßstab,
Faktoren 0,002 / 0,0005 / 0,0002, begrenzt auf 1e-5…100 mm; Winkel 12° / 12° / 8°.
`einbacken` und Exportmatrizen unterstützen starre Transformationen, Spiegelung
und gleichmäßige Skalierung; Scherung und ungleichmäßige Skalierung werden
mit `ungueltige_eingabe` abgewiesen (Grenze von `gp_Trsf`).

`freigeben {handles}` löscht sofort und idempotent. `drehen` dreht eine
Kopie des Profils in Startlage – `MakeRevol` hängt sonst an jede gemeinsame
Profilkante neue PCurves, das Profil wüchse mit jedem Aufruf. Vorher prüft es wie
der WASM-Adapter: Achsschnitt über den Achsabstand jeder Kante (Strecken, Kreise,
Ellipsen exakt; B-Splines/Bézier über ihre Pole und nachgeschärfte Stützstellen;
bis 1e-7 = auf der Achse) und Selbstüberschneidung des Profils (Streckenzüge direkt,
sonst `BRepCheck` der Profilfläche). Die ebenen Ringe eines vollen Umlaufs, für die
OCCT keine Herkunft meldet, ordnet es geometrisch zu (Ebene + radialer Bereich).
Booleans rechnen mit
`SetFuzzyValue(1e-5)`, der Regionen-Splitter mit 1e-6, wie der WASM-Adapter.
Handles und Tags aus Anfragen müssen ganze Zahlen sein; 1,5 oder 2³² + h sind
`nicht_gefunden` statt auf h abgeschnitten.

`npm run test:asan` baut die C++-Suite separat mit `-DFW_ASAN=ON` nach
`build-asan/` und prüft einschließlich LeakSanitizer. System-OCCT ist dabei
nicht selbst instrumentiert. Die Option gilt auch beim normalen CMake-Build.
Für einen instrumentierten Node-Addon-Lauf muss `libasan` vor Node geladen
werden; `FW_ADDON_PATH` kann auf ein separat gebautes Addon zeigen:

```sh
cmake --build build-asan --target formwerk_native -j2
node kern2/kennung.mjs --schreiben build-asan/Release/formwerk_native.node   # von Hand gebaut: Kennung dazulegen
ASAN_OPTIONS=detect_leaks=0 LD_PRELOAD="$(c++ -print-file-name=libasan.so)" \
  FW_ADDON_PATH="$PWD/build-asan/Release/formwerk_native.node" node kern2/test.mjs
```

Die Node-Suite besteht auch unter ASan. LeakSanitizer bleibt dort ausgeschaltet:
Schon ein leerer Node-Prozess meldet 24 Byte aus
`CRYPTO_malloc`. Die eigenständige C++-Suite läuft mit LeakSanitizer ohne Befund.

`schreiben({handle, format?})` unterstützt `brep-bin` (bisheriger Standard) und
`brep-text`, jeweils ohne Triangulation. Das Ergebnis enthält `flaechenTags` und
`kantenTags` in der Reihenfolge von `TopExp::MapShapes`. `lesen` übernimmt diese
Arrays optional und setzt den Tag-Zähler über das gelesene Maximum. Fehlende
Arrays erhalten frische Tags; falsche Anzahlen oder ungültige Tags werden vor
der Handle-Vergabe abgewiesen. Tags sind derzeit positive 32-Bit-Werte
(der Maximalwert ist als Zählergrenze reserviert). Beim Laden des Addons werden
die Printer des OCCT-DefaultMessengers einmal entfernt, auch für STEP-Statistiken.

`npm run bench:vertrag` vergleicht beide KernV2-Implementierungen mit je drei
Aufwärmläufen und 20 Messungen: Quader mit Rundung, 20 sequenzielle Zylinderabzüge,
Tessellierung eines gerundeten Körpers (`anzeige`) und dessen STEP-Export.
Geometrieaufbau vor Tessellierung/Export, Prüfung und Aufräumen sind ungemessen;
jeder Lauf verwendet frische Körper. Der native Pfad umfasst den Worker-Transport,
WASM läuft wie im Vertragstest im Hauptthread. Node 26 und das benachbarte
`../formwerk` werden benötigt. Ausgabe: Mediane als Tabelle und Rohmessungen mit
Systemdaten in [bench-vertrag.json](bench-vertrag.json).

Die Boolean-Kette prüfte jedes Ergebnis dreimal mit `BRepCheck_Analyzer`
(nach Build, nach SimplifyResult, beim Eintragen). Nur die abschließende Prüfung
bleibt nötig. Der isolierte Vergleich reduzierte die Kette von 183,1 auf
116,6 ms. Mit dem vollständigen Abbruch-/Fortschrittsadapter misst der finale
Benchmark 119,6 ms nativ gegenüber 126,7 ms WASM; alle vier Szenarien sind nativ
schneller. Historien und abschließende Gültigkeitsprüfung bleiben aktiv.

Der ursprüngliche PoC bleibt über `index.cjs` (`boxFillet`, `tessellate`,
`tessellateAsync`, `version`) und `npm run bench` verfügbar. Vorhandene
Benchmarkwerte: [bench-results.json](bench-results.json).

## Kern-Kennung: nur ein Addon, das zu den Quellen passt

`npm run build` legt neben das Addon die Datei `formwerk_native.node.kennung.json`: die Kennung der Quellen
(SHA-256 über `src/**`, `tests/**` und `CMakeLists.txt`), die Prüfsumme des Addons und die gebündelten
OpenCascade-Bibliotheken (`Release/occt`, Namen und Größen). Wer das Addon lädt oder paketiert, vergleicht alles mit
dem Baum: `erzeugeNativKern()` (alle Skript-Tests mit `--kern=nativ`), `npm test` (vor CTest), `npm run bench`,
`npm run test:ci`, `npm run e2e`, jedes Linux-Paket (electron-builder-Haken) und `npm run release` brechen mit einer
klaren Meldung ab, wenn das Addon fehlt, keine Kennung trägt, seitdem neu gebaut wurde, andere Bibliotheken neben sich
hat oder aus anderen Quellen stammt. Anlass: Zeigt `build` auf den Bau eines anderen Standes (etwa über einen
Symlink), liefen Tests sonst unbemerkt gegen einen alten Kern.

```sh
node kern2/kennung.mjs                         # Kennung der Quellen und des Standard-Addons
node kern2/kennung.mjs --pruefen [<addon>]     # passt es? (Exit 1 mit Grund)
node kern2/kennung.mjs --schreiben <addon>     # nach einem Bau von Hand (cmake --build …) aus diesen Quellen
```

`--schreiben` verlangt zwei Belege und schreibt sonst nichts: Der Bau-Ordner des Addons wurde aus genau diesem
Quellordner eingerichtet (`CMakeCache.txt` – kein fremder Bau, kein hineinkopiertes Addon), und keine Quelle ist jünger
als das Addon. Ein Bau in einem anderen Ordner: `FW_ADDON_PATH=/pfad/formwerk_native.node` – Skript-Tests, `test:ci`,
E2E und die ungepackte App nehmen ihn. `FW_KERN_UNGEPRUEFT=1` schaltet die Prüfung ab (bewusst mit einem alten Bau
arbeiten, etwa beim Eingrenzen eines Fehlers); Paketieren und Release lassen das nicht zu. Die App zeigt die ersten
12 Zeichen der Kennung unter Hilfe → Über Formwerk („Bau …“).
