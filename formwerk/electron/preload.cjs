// Preload: genau die Fähigkeiten, die die Oberfläche braucht (siehe src/plattform.ts) – nichts sonst.

const { contextBridge, ipcRenderer, webFrame, webUtils } = require("electron");

contextBridge.exposeInMainWorld("formwerk", {
  oeffnen: (art) => ipcRenderer.invoke("oeffnen", art),
  speichern: (vorschlag, daten, pfad) => ipcRenderer.invoke("speichern", vorschlag, daten, pfad),
  speichernNeu: (pfad, daten) => ipcRenderer.invoke("speichern-neu", pfad, daten),
  autosaveSchreiben: (json) => ipcRenderer.invoke("autosave-schreiben", json),
  autosaveLesen: () => ipcRenderer.invoke("autosave-lesen"),
  slicerOeffnen: (name, daten, einstellung) => ipcRenderer.invoke("slicer-oeffnen", name, daten, einstellung),
  slicerFinden: (wahl) => ipcRenderer.invoke("slicer-finden", wahl),
  slicerEigenWaehlen: () => ipcRenderer.invoke("slicer-eigen-waehlen"),
  // 1.0 UI-Skalierung (Einstellungen → Aussehen): wie der Browser-Zoom, 90–150 %
  zoomSetzen: (faktor) => webFrame.setZoomFactor(Math.min(1.5, Math.max(0.9, Number(faktor) || 1))),
  fenster: (aktion) => ipcRenderer.send("fenster", aktion),
  // Datei mit Endungen wählen bzw. per Pfad lesen (Bild-Relief) – der Hauptprozess lässt nur Bild-Endungen zu
  dateiWaehlen: (endungen, titel) => ipcRenderer.invoke("datei-waehlen", endungen, titel),
  dateiLesen: (pfad, endungen) => ipcRenderer.invoke("datei-lesen", pfad, endungen),
  // App-Rahmen: Autosave-Sitzung, Zuletzt geöffnet, Sicherungskopien, Protokoll, Vollbild, Nachfrage beim Schließen
  // marke: aus sitzungLesen bzw. der letzten Entscheidung – eine veraltete weist der Hauptprozess ab (electron/sitzung.cjs)
  sitzungSchreiben: (daten, info, marke) => ipcRenderer.invoke("sitzung-schreiben", daten, info, marke),
  sitzungLesen: () => ipcRenderer.invoke("sitzung-lesen"),
  sitzungLoeschen: (marke) => ipcRenderer.invoke("sitzung-loeschen", marke),
  // Entscheidung über eine wartende Wiederherstellung („wiederherstellen“ | „verwerfen“, electron/sitzung.cjs)
  sitzungEntscheiden: (kennung, wahl) => ipcRenderer.invoke("sitzung-entscheiden", kennung, wahl),
  projektLesenPfad: (pfad) => ipcRenderer.invoke("projekt-lesen-pfad", pfad),
  // Projekt aus der Befehlszeile bzw. vom zweiten Start (electron/startdatei.cjs)
  startprojektHolen: () => ipcRenderer.invoke("startprojekt-holen"),
  beiProjektOeffnen: (f) => {
    ipcRenderer.removeAllListeners("projekt-oeffnen");
    ipcRenderer.on("projekt-oeffnen", (_e, r) => f(r));
  },
  speichernMitSicherung: (vorschlag, daten, pfad, sicherungen) => ipcRenderer.invoke("speichern", vorschlag, daten, pfad, sicherungen),
  protokollOeffnen: () => ipcRenderer.invoke("protokoll-oeffnen"),
  // Sprache (1.3): Stand { wahl, aktiv, system }, Wahl speichern (wirkt nach dem Neustart), App neu starten
  spracheStand: () => ipcRenderer.invoke("sprache-stand"),
  spracheWaehlen: (wahl) => ipcRenderer.invoke("sprache-waehlen", wahl),
  neuStarten: () => ipcRenderer.invoke("app-neustart"),
  vollbild: () => ipcRenderer.send("fenster", "vollbild"),
  ungespeichertMelden: (ja) => ipcRenderer.send("ungespeichert", !!ja),
  beiSchliessenAnfrage: (f) => {
    ipcRenderer.removeAllListeners("schliessen-anfrage");
    ipcRenderer.on("schliessen-anfrage", () => {
      ipcRenderer.send("schliessen-gesehen");
      f();
    });
  },
  schliessenBestaetigt: () => ipcRenderer.send("schliessen-bestaetigt"),
  // Nachfrage beim Schließen abgebrochen: ein geplanter Neustart (Sprache) entfällt
  schliessenAbgebrochen: () => ipcRenderer.send("schliessen-abgebrochen"),
  // Import aller Formate: Dateiwahl mit Filtern (mehrere Dateien), Pfad einer abgelegten Datei, OpenSCAD
  importWaehlen: (filter) => ipcRenderer.invoke("import-waehlen", filter),
  pfadVonDatei: (datei) => {
    try {
      return webUtils.getPathForFile(datei) || "";
    } catch {
      return "";
    }
  },
  openscadRendern: (id, auftrag) => ipcRenderer.invoke("openscad-rendern", id, auftrag),
  openscadAbbrechen: (id) => ipcRenderer.send("openscad-abbrechen", id),
  beiOpenscadFortschritt: (f) => {
    ipcRenderer.removeAllListeners("openscad-fortschritt");
    ipcRenderer.on("openscad-fortschritt", (_e, id, zeile) => f(id, zeile));
  },
  // Schriften (Text zu Objekt): Liste der Systemschriften (neu eingelesen), Bytes einer Schrift, eigene Datei wählen
  schriftenListe: () => ipcRenderer.invoke("schriften-liste"),
  schriftLesen: (pfad) => ipcRenderer.invoke("schrift-lesen", pfad),
  schriftWaehlen: () => ipcRenderer.invoke("schrift-waehlen"),
  // Rezept-Regal: { ok, wert } bzw. { ok: false, code, text }
  regalListe: () => ipcRenderer.invoke("regal-liste"),
  regalLesen: (id) => ipcRenderer.invoke("regal-lesen", id),
  regalSchreiben: (id, text, ueberschreiben) => ipcRenderer.invoke("regal-schreiben", id, text, ueberschreiben),
  // Plugin-Regal (electron/plugin-regal.cjs, docs/plugins.md#verteilen): { ok, wert } bzw. { ok: false, code, text }
  pluginsListe: () => ipcRenderer.invoke("plugins-liste"),
  pluginLesen: (id) => ipcRenderer.invoke("plugin-lesen", id),
  pluginInstallieren: (pfad) => ipcRenderer.invoke("plugin-installieren", pfad),
  pluginSchalten: (id, an) => ipcRenderer.invoke("plugin-schalten", id, an),
  pluginsAus: () => ipcRenderer.invoke("plugins-aus"),
  pluginsOrdner: () => ipcRenderer.invoke("plugins-ordner"),
  pluginEntfernen: (id) => ipcRenderer.invoke("plugin-entfernen", id),
  pluginOrdnerZeigen: (id) => ipcRenderer.invoke("plugin-ordner-zeigen", id),
  pluginPaketWaehlen: () => ipcRenderer.invoke("plugin-paket-waehlen"),
  // Autorenschleife: Neues Plugin aus der Vorlage, Kopie zum Ändern, Teilen … (Speichern-Dialog), Code zeigen
  pluginNeu: (name) => ipcRenderer.invoke("plugin-neu", name),
  pluginKopieren: (id) => ipcRenderer.invoke("plugin-kopieren", id),
  pluginTeilen: (id) => ipcRenderer.invoke("plugin-teilen", id),
  pluginCodeZeigen: (id) => ipcRenderer.invoke("plugin-code-zeigen", id),
  pluginErstwahl: () => ipcRenderer.invoke("plugins-erstwahl"),
  pluginErstwahlSetzen: (angeboten, an) => ipcRenderer.invoke("plugins-erstwahl-setzen", angeboten, an),
  beiPluginPaket: (f) => {
    ipcRenderer.removeAllListeners("plugin-paket");
    ipcRenderer.on("plugin-paket", (_e, r) => f(r));
  },
  // Autorenschleife: ein Plugin im Plugin-Ordner wurde gespeichert ({ id }), ist kaputt ({ id, fehler }) oder neu ({ id, neu })
  beiPluginGeaendert: (f) => {
    ipcRenderer.removeAllListeners("plugin-geaendert");
    ipcRenderer.on("plugin-geaendert", (_e, r) => f(r));
  },
  // Auto-Updater (0.96, electron/updater.cjs): { ok, … } bzw. { ok: false, code, text }
  // Den Quellordner kennt nur der Hauptprozess (ändern über seinen Ordner-Dialog)
  updateStand: () => ipcRenderer.invoke("update-stand"),
  updateOrdnerWaehlen: () => ipcRenderer.invoke("update-ordner-waehlen"),
  updateOrdnerStandard: () => ipcRenderer.invoke("update-ordner-standard"),
  updateSuchen: () => ipcRenderer.invoke("update-suchen"),
  updateInstallieren: (version, ordnerName) => ipcRenderer.invoke("update-installieren", version, ordnerName),
  updateOrdnerZeigen: (version, ordnerName) => ipcRenderer.invoke("update-ordner-zeigen", version, ordnerName),
  updateNeustart: () => ipcRenderer.invoke("update-neustart"),
  // Band „Berechnung“ (electron/kernprozess.cjs): ein hängender oder ausgefallener Kern bekommt
  // einen neuen Anlauf; den Zustand noch einmal schicken lassen (er kommt als Nachricht wie der Port, siehe unten); für
  // den Rest der Sitzung den eingebauten Rechner nehmen – der Hauptprozess beendet den Kern-Host und lädt neu
  kernNeustart: () => ipcRenderer.send("kern-neustart"),
  kernZustandAnfordern: () => ipcRenderer.send("kern-zustand-anfordern"),
  kernEingebaut: () => ipcRenderer.send("kern-eingebaut"),
  // Warum die Oberfläche neu geladen wurde (Absturz mit Grund, eingebauter Rechner) – einmal abholen
  oberflaecheNeuGeladen: () => ipcRenderer.invoke("oberflaeche-neu-geladen"),
});

// Testmodus (E2E): nur ein Merker; die Test-Schnittstelle selbst baut die Oberfläche (src/diagnose/)
// Sprache der Sitzung (electron/sprache.cjs) – src/sprache/sprache.ts liest sie, bevor ein Text entsteht
const spracheArgument = process.argv.find((a) => a.startsWith("--formwerk-sprache="));
if (spracheArgument) contextBridge.exposeInMainWorld("formwerkSprache", spracheArgument.slice("--formwerk-sprache=".length));
if (process.argv.includes("--formwerk-test")) contextBridge.exposeInMainWorld("formwerkTest", true);
if (process.argv.includes("--formwerk-willkommen")) contextBridge.exposeInMainWorld("formwerkWillkommen", true); // E2E: Willkommensschritt trotz Testmodus (FORMWERK_WILLKOMMEN=1)
// Unsichtbare Fern-Instanz: niemand sieht den Zeiger – der Live-Modus bleibt aus
if (process.argv.includes("--formwerk-unsichtbar")) contextBridge.exposeInMainWorld("formwerkUnsichtbar", true);
// Kein natives Addon (Windows-Paket, Paket ohne Addon, CI, FORMWERK_OHNE_NATIV=1 – main.cjs meldet es als Argument)
// → der Renderer startet sofort den WASM-Kern, statt 8 s auf den Port zu warten und das als Fehler zu melden.
// Dasselbe nach „Mit eingebautem Rechner weiterarbeiten“: main.cjs lädt dann mit ?rechner=eingebaut (die Argumente des
// Fensters ändert ein Neuladen nicht)
const eingebaut = (() => {
  try {
    return new URLSearchParams(window.location.search).get("rechner") === "eingebaut";
  } catch {
    return false;
  }
})();
if (process.platform === "win32" || process.argv.includes("--formwerk-ohne-nativ") || eingebaut) contextBridge.exposeInMainWorld("formwerkOhneNativ", true);

// Kennung des nativen Kerns (main.cjs: die ersten 12 Zeichen der Bau-Kennung) für „Über Formwerk“ – nicht, solange der
// eingebaute Rechner rechnet
const kernArgument = process.argv.find((a) => /^--formwerk-kern=[0-9a-f]{12}$/.test(a));
if (kernArgument && !eingebaut) contextBridge.exposeInMainWorld("formwerkKernKennung", kernArgument.slice("--formwerk-kern=".length));
// Ohne Chromium-Sandbox gestartet (main.cjs: --no-sandbox, z. B. AppImage ohne Nutzer-Namensräume) – „Über Formwerk“ sagt es
if (process.argv.includes("--formwerk-ohne-sandbox")) contextBridge.exposeInMainWorld("formwerkOhneSandbox", true);

// Ports lassen sich nicht durch contextBridge reichen. Nur die eigene Hauptseite darf sie anfordern.
// Zwei Ports: der Kern (Geometrie, direkt zum utilityProcess) und die Fernsteuerung (zum Hauptprozess,
// electron/fernsteuerung.cjs); der Hauptprozess prüft die Herkunft ein zweites Mal.
const eigeneHerkunft = () => window.location.origin;
window.addEventListener("message", e => {
  if (e.source !== window || e.origin !== eigeneHerkunft() || window.top !== window) return;
  if (e.data?.formwerkKern === "verbinden") ipcRenderer.send("kern-port-anfordern");
  if (e.data?.formwerkFern === "verbinden") ipcRenderer.send("fern-port-anfordern");
});
ipcRenderer.on("kern-port", (e, daten) => {
  window.postMessage({ formwerkKern: "port", ...daten }, eigeneHerkunft(), e.ports);
});
ipcRenderer.on("kern-abgestuerzt", () => {
  window.postMessage({ formwerkKern: "abgestuerzt" }, eigeneHerkunft());
});
// Zustand des Kern-Hosts ({ zustand: bereit | startet | ausgefallen, generation, fehlstarts }) – als Nachricht wie Port
// und Absturz, damit die Seite alle drei in der Reihenfolge sieht, in der sie kamen (ein Rückruf über die Brücke liefe
// vor der Port-Nachricht)
ipcRenderer.on("kern-zustand", (_e, daten) => {
  window.postMessage({ ...daten, formwerkKern: "zustand" }, eigeneHerkunft());
});
ipcRenderer.on("fern-port", (e) => {
  window.postMessage({ formwerkFern: "port" }, eigeneHerkunft(), e.ports);
});
