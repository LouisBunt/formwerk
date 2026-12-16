// Einstieg der Oberfläche 2.0 (formwerk2.html): Befehle anmelden, Oberfläche zeigen, Fernsteuerung verbinden,
// Kern starten (Desktop: fwkern im utilityProcess, Browser: WASM-Worker), Regionen-Rechnung anwerfen.

import { skizzenBefehleAnmelden } from "../skizze/befehle.ts";
import { skizzenStarten } from "../skizze/modus.ts";
import { freiformStarten } from "../freiform/modus.ts";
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
import "../stil/live.css"; // Zeiger und Schrittleiste (Tokens --agent*)
import { render } from "preact";
import { katalogAnmelden } from "../befehle/katalog.ts";
import { meldung } from "../befehle/rahmen.ts";
import { testAnmelden2 } from "../diagnose/anmelden2.ts";
import { kernStarten, wasmKernStarten } from "../kern2/start.ts";
import { erzeugerBearbeitenAnmelden } from "../erzeuger/ablauf.ts";
import { bearbeitenAnmelden } from "../erzeuger/bearbeiten.ts";
import { mitgelieferteAnmelden } from "../plugins/mitgeliefert.ts";
import { zellenTestAnmelden } from "../plugins/wirt.ts";
import { zellenPluginsAbwarten, zellenPluginsStarten } from "../plugins/regal.ts";
import { rezeptErzeugerAnmelden } from "../erzeuger/rezept/befehl.ts";
import { rezeptDirektEinrichten } from "../rezepte/direkt.ts";
import { bohrungAnmelden } from "../werkzeuge/bohrung.ts";
import { lochAnmelden } from "../werkzeuge/loch.ts";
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
import { formenAnmelden } from "../werkzeuge/formen.ts";
import { netzBefehleAnmelden } from "../netz/befehle.ts";
import { transformAnmelden } from "../werkzeuge/transform.ts";
import { ziehenAnmelden } from "./ansicht/ziehen.ts";
import { teilCacheLeeren } from "../werkzeuge/werkzeugbau.ts";
import { fernsteuerungStarten } from "./fernsteuerung.ts";
import { regionenStarten, regionenVergessen } from "./regionen.ts";
import { ebenenStarten } from "./ebenen.ts";
import { ebenenBefehleAnmelden } from "../werkzeuge/ebenen.ts";
import { App2 } from "./ui/App2.tsx";
import { Fehlergrenze } from "./ui/Fehlergrenze.tsx";
import { sitzungStarten } from "./projekt.ts";
import { berechnungAnmelden, berechnungStarten, neuGeladenMelden, neustartVonHand, startGescheitert } from "./berechnung.ts";
import type { PortKern } from "../kern2/client.ts";
import { groesseAnwenden, themaAnwenden } from "./ui/Einstellungen.tsx";
import { einstellungen, thema } from "../zustand/einstellungen.ts";
import { kernSetzen } from "./zustand.ts";
import { zerlegerAnmelden } from "../zerleger/befehl.ts";
import { kollisionAnmelden } from "../werkzeuge/kollision.ts";
import { updaterAnmelden } from "./update.ts";
import { hilfeAnmelden } from "./hilfe/zustand.ts";
import { einstellungenZeigen, parameterZeigen } from "./tastatur.ts";
import { parameterBefehleAnmelden } from "../parameter/nachrechnen.ts";
import { direktSetzen } from "../befehle/register.ts";
import { tr } from "../sprache/sprache.ts";

katalogAnmelden();
grundwerkzeugeAnmelden();
formenAnmelden();
netzBefehleAnmelden();
bohrungAnmelden();
lochAnmelden();
rezeptErzeugerAnmelden(); // Ergebnisse von Rezepten
rezeptDirektEinrichten(); // Direktbearbeitung eines Rezept-Teils fragt
erzeugerBearbeitenAnmelden(); // „Erzeuger bearbeiten“ (Umschalt+E)
bearbeitenAnmelden(); // Bearbeiten: Umschalt+E, Merkmal löschen (intern), E2E-Hilfen im Testmodus
ausschnittAnmelden();
armierungAnmelden(); // Armierung (wirft ohne den Katalog-Eintrag nicht – setzt nur die Ausführung)
eurorackAnmelden(); // Eurorack-Panel (wirft ohne den Katalog-Eintrag)
reliefAnmelden(); // Bild-Relief, nach katalogAnmelden()
textAnmelden(); // Text zu Objekt, nach katalogAnmelden()
stempelAnmelden(); // 0.95 Stempel-Maker, nach katalogAnmelden()
transformAnmelden();
ebenenBefehleAnmelden(); // Konstruktionsebenen
skizzenBefehleAnmelden(); // Bogen, Trimmen, In Skizze übernehmen, Skizzenmodus
ziehenAnmelden(); // Ziehen mit Vorschau, G folgt der Maus (nach transformAnmelden: überschreibt G und Duplizieren)
exportAnmelden();
dateiAnmelden();
sperreAnmelden(); // 1.0: Objekt-Sperre (Befehl „Sperren/Entsperren“)
huellkoerperAnmelden(); // 1.1: Hüllkörper zeigen (große Baugruppen)
kontextmenueEinrichten(); // 1.0: Rechtsklick in der Ansicht
zerlegerAnmelden(); // 0.95 STL-Zerleger (nach katalogAnmelden)
kollisionAnmelden(); // 1.1: Kollisionen prüfen (nach katalogAnmelden)
hilfeAnmelden(() => einstellungenZeigen("plugins")); // „Hilfe“, „Einführung“ (1.0) und „Plugins“ (1.2) in der Befehlssuche
parameterBefehleAnmelden(); // 1.4: globale Parameter & atomares 1-Undo-Nachrechnen
direktSetzen("app.parameter", parameterZeigen);
berechnungAnmelden(); // „Berechnung neu starten“ in der Befehlssuche
// Kern zuerst, Plugins danach: die Erzeuger-Plugins mit Katalog, Ausführung, Skript-Hilfe und Taste in einem Aufruf je Plugin
mitgelieferteAnmelden();
void zellenPluginsStarten(); // … und die Zell-Plugins aus dem Regal – im Hintergrund, je eine Zelle
testAnmelden2();
zellenTestAnmelden(zellenPluginsStarten); // Zellen für Plugins: Laden und Bauen für E2E im Testmodus, dazu das Ende des Starts
themaAnwenden(thema.peek()); // vor dem ersten Bild: kein Blitz in den Grundfarben
groesseAnwenden(einstellungen.peek()); // 1.0: UI-Skalierung und Schriftgröße vor dem ersten Bild
// Sitzung unabhängig von App2: Prüfung des liegengebliebenen Autosaves, „ungespeichert“ an den Hauptprozess, Aufräumen –
// scheitert App2 schon beim ersten Zeichnen, wartet die Notsicherung trotzdem auf die Prüfung (projekt.ts)
sitzungStarten();
// Wirft eine Komponente beim Zeichnen, zeigt die Fehlergrenze eine Ersatzansicht mit Notsicherung
render(
  <Fehlergrenze>
    <App2 />
  </Fehlergrenze>,
  document.getElementById("app")!,
);
fernsteuerungStarten(); // vor dem Kern: hallo meldet die Oberfläche schon, „bereit“ erst mit dem Kern
void neuGeladenMelden(); // Hat der Hauptprozess die Oberfläche neu geladen (Absturz, eingebauter Rechner), steht der Grund da

// Nativ, sonst WASM. Scheitert auch der WASM-Kern (Laden, Selbsttest), steht das Band „ausgefallen“ statt „startet …“ für
// immer – „Neu starten“ versucht den ganzen Start noch einmal (berechnung.ts startGescheitert)
const nativErwartet = !!window.formwerk && !window.formwerkOhneNativ;
async function kernHolen(): Promise<{ kern: PortKern; art: "nativ" | "wasm" }> {
  for (;;) {
    let art: "nativ" | "wasm" = nativErwartet ? "nativ" : "wasm";
    try {
      const kern = await kernStarten().catch(async (e) => {
        if (!nativErwartet) throw e;
        console.warn(`Die schnelle Berechnung startet nicht, die eingebaute übernimmt: ${e instanceof Error ? e.message : e}`); // ins Protokoll
        meldung.value = { text: tr("Die schnelle Berechnung startet nicht – Formwerk rechnet mit der eingebauten weiter, das ist langsamer."), art: "info" };
        art = "wasm";
        return wasmKernStarten();
      });
      return { kern, art };
    } catch (e) {
      await startGescheitert(e);
    }
  }
}
const { kern, art } = await kernHolen();
kern.onNeustart = () => {
  // nativ: der Host kam neu – was dabei nicht zurückkam, meldet berechnung.ts gleich danach (und leert die Caches);
  // nach „Neu starten“ von Hand war nichts abgestürzt, dann sagt berechnung.ts „wurde neu gestartet“
  if (!neustartVonHand()) meldung.value = { text: tr("Die Berechnung war abgestürzt und ist neu gestartet – deine Teile sind wiederhergestellt."), art: "info" };
};
kern.onSpeicherKnapp = (text) => {
  meldung.value = { text, art: "fehler" };
};
kern.vorNeustart = teilCacheLeeren; // Teil-Caches leeren, nicht retten
// Lage der Berechnung fürs Band – nach jedem Neustart Regionen und Teil-Caches leeren (deren Handles waren nie gesichert)
berechnungStarten(kern, {
  art,
  cachesLeeren: () => {
    regionenVergessen();
    teilCacheLeeren();
  },
});
// „bereit“ (Fernsteuerung, E2E) erst mit den Plugins der Sitzung – ein hängendes hält den Kern höchstens 15 s auf
await zellenPluginsAbwarten(15_000);
kernSetzen(kern);
regionenStarten();
ebenenStarten(); // Ebenen ableiten, anzeigen, nachführen
skizzenStarten(); // Löser laden (WASM), Skizzenmodus verlassen bei fremden Befehlen
freiformStarten(); // 1.6: Freiform-Modus mit der Szene synchronisieren
updaterAnmelden(); // 0.96: „Nach Updates suchen“ und die stille Suche beim Start (app/update.ts)
