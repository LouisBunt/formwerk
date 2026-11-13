// Einstieg der Oberfläche 2.0 (formwerk2.html): Befehle anmelden, Oberfläche zeigen, Fernsteuerung verbinden,
// Kern starten (Desktop: fwkern im utilityProcess, Browser: WASM-Worker), Regionen-Rechnung anwerfen.

import { skizzenBefehleAnmelden } from "../skizze/befehle.ts";
import { skizzenStarten } from "../skizze/modus.ts";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/cinzel/600.css";
import "../stil/tokens.css";
import "../stil/app2.css";
import "../stil/anordnungen.css"; // nach app2.css: die Regeln der Anordnungen gewinnen bei gleicher Spezifität
import "../stil/panels.css"; // 1.0: frei anordnbare Panels (Panels.tsx)
import "../stil/live.css"; // F12 E: Zeiger und Schrittleiste (Tokens --agent*)
import { render } from "preact";
import { katalogAnmelden } from "../befehle/katalog.ts";
import { meldung } from "../befehle/rahmen.ts";
import { testAnmelden2 } from "../diagnose/anmelden2.ts";
import { kernStarten, wasmKernStarten } from "../kern2/start.ts";
import { erzeugerBearbeitenAnmelden } from "../erzeuger/ablauf.ts";
import { bearbeitenAnmelden } from "../erzeuger/bearbeiten.ts";
import { gehaeuseAnmelden } from "../erzeuger/gehaeuse/befehl.ts";
import { gridfinityAnmelden } from "../erzeuger/gridfinity/befehl.ts";
import { drehknopfAnmelden } from "../erzeuger/drehknopf/befehl.ts";
import { magnetAnmelden } from "../erzeuger/magnet/befehl.ts";
import { bajonettAnmelden } from "../erzeuger/bajonett/befehl.ts";
import { scharnierAnmelden } from "../erzeuger/scharnier/befehl.ts";
import { vaseAnmelden } from "../erzeuger/vase/befehl.ts";
import { inlayAnmelden } from "../erzeuger/inlay/befehl.ts";
import { rezeptErzeugerAnmelden } from "../erzeuger/rezept/befehl.ts";
import { rezeptDirektEinrichten } from "../rezepte/direkt.ts";
import { bohrungAnmelden } from "../werkzeuge/bohrung.ts";
import { ausschnittAnmelden } from "../werkzeuge/ausschnitt.ts";
import { armierungAnmelden } from "../werkzeuge/armierung.ts";
import { eurorackAnmelden } from "../werkzeuge/eurorack.ts";
import { reliefAnmelden } from "../relief/befehl.ts";
import { textAnmelden } from "../text/text.ts";
import { stempelAnmelden } from "../stempel/befehl.ts";
import { dateiAnmelden } from "../werkzeuge/datei.ts";
import { sperreAnmelden } from "../werkzeuge/sperre.ts";
import { huellkoerperAnmelden } from "../werkzeuge/huellkoerper.ts";
import { kontextmenueEinrichten } from "./ui/Kontextmenue.tsx";
import { exportAnmelden } from "../werkzeuge/export.ts";
import { grundwerkzeugeAnmelden } from "../werkzeuge/grundwerkzeuge.ts";
import { netzBefehleAnmelden } from "../netz/befehle.ts";
import { transformAnmelden } from "../werkzeuge/transform.ts";
import { ziehenAnmelden } from "./ansicht/ziehen.ts";
import { teilCacheLeeren } from "../werkzeuge/werkzeugbau.ts";
import { fernsteuerungStarten } from "./fernsteuerung.ts";
import { regionenStarten, regionenVergessen } from "./regionen.ts";
import { ebenenStarten } from "./ebenen.ts";
import { ebenenBefehleAnmelden } from "../werkzeuge/ebenen.ts";
import { App2 } from "./ui/App2.tsx";
import { groesseAnwenden, themaAnwenden } from "./ui/Einstellungen.tsx";
import { einstellungen, thema } from "../zustand/einstellungen.ts";
import { kernSetzen } from "./zustand.ts";
import { zerlegerAnmelden } from "../zerleger/befehl.ts";
import { kollisionAnmelden } from "../werkzeuge/kollision.ts";
import { updaterAnmelden } from "./update.ts";
import { hilfeAnmelden } from "./hilfe/zustand.ts";

katalogAnmelden();
grundwerkzeugeAnmelden();
netzBefehleAnmelden();
bohrungAnmelden();
inlayAnmelden();
magnetAnmelden();
bajonettAnmelden();
scharnierAnmelden();
vaseAnmelden();
rezeptErzeugerAnmelden(); // F12 F: Ergebnisse von Rezepten
rezeptDirektEinrichten(); // F12 F4: Direktbearbeitung eines Rezept-Teils fragt
erzeugerBearbeitenAnmelden(); // G1: „Erzeuger bearbeiten“ (Umschalt+E)
gehaeuseAnmelden(); // F5 Gehäuse (Pilot G1); wirft ohne die Katalog-Einträge
gridfinityAnmelden(); // F4 Gridfinity (wirft ohne die Katalog-Einträge)
bearbeitenAnmelden(); // R2: Umschalt+E, Merkmal löschen (intern), E2E-Hilfen im Testmodus
ausschnittAnmelden();
armierungAnmelden(); // F9 Armierung (wirft ohne den Katalog-Eintrag nicht – setzt nur die Ausführung)
eurorackAnmelden(); // F2 Eurorack (wirft ohne den Katalog-Eintrag)
drehknopfAnmelden(); // F3 Drehknopf + Wellenprobe (wirft ohne die Katalog-Einträge)
reliefAnmelden(); // BR v1 (W2-8): Bild-Relief, nach katalogAnmelden()
textAnmelden(); // TX Text zu Objekt (W3-3), nach katalogAnmelden()
stempelAnmelden(); // 0.95 Stempel-Maker, nach katalogAnmelden()
transformAnmelden();
ebenenBefehleAnmelden(); // F11 A2: Konstruktionsebenen
skizzenBefehleAnmelden(); // F11 B1/B4/B5: Bogen, Trimmen, In Skizze übernehmen, Skizzenmodus
ziehenAnmelden(); // Gr3/Gr4: Ziehen mit Vorschau, G folgt der Maus (nach transformAnmelden: überschreibt G und Duplizieren)
exportAnmelden();
dateiAnmelden();
sperreAnmelden(); // 1.0: Objekt-Sperre (Befehl „Sperren/Entsperren“)
huellkoerperAnmelden(); // 1.1: Hüllkörper zeigen (große Baugruppen)
kontextmenueEinrichten(); // 1.0: Rechtsklick in der Ansicht
zerlegerAnmelden(); // 0.95 STL-Zerleger (nach katalogAnmelden)
kollisionAnmelden(); // 1.1: Kollisionen prüfen (nach katalogAnmelden)
hilfeAnmelden(); // 1.0: „Hilfe“ und „Einführung“ in der Befehlssuche (nach katalogAnmelden)
testAnmelden2();
themaAnwenden(thema.peek()); // vor dem ersten Bild: kein Blitz in den Farben von Runde 1
groesseAnwenden(einstellungen.peek()); // 1.0: UI-Skalierung und Schriftgröße vor dem ersten Bild
render(<App2 />, document.getElementById("app")!);
fernsteuerungStarten(); // vor dem Kern: hallo meldet die Oberfläche schon, „bereit“ erst mit dem Kern

const kern = await kernStarten().catch(async (e) => {
  meldung.value = { text: `Nativer Kern nicht verfügbar (${e instanceof Error ? e.message : e}) – WASM-Rückfall`, art: "info" };
  return wasmKernStarten();
});
kern.onNeustart = () => {
  meldung.value = { text: "Der Kern war abgestürzt und wurde neu gestartet – die Szene ist wiederhergestellt.", art: "info" };
  regionenVergessen();
};
kern.onSpeicherKnapp = (text) => {
  meldung.value = { text, art: "fehler" };
};
kern.vorNeustart = teilCacheLeeren; // K6: Teil-Caches leeren, nicht retten (G5)
kernSetzen(kern);
regionenStarten();
ebenenStarten(); // F11 A2: Ebenen ableiten, anzeigen, nachführen
skizzenStarten(); // F11 B1: Löser laden (WASM), Skizzenmodus verlassen bei fremden Befehlen
updaterAnmelden(); // 0.96: „Nach Updates suchen“ und die stille Suche beim Start (app/update.ts)
