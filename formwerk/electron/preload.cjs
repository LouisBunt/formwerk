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
  // App-Rahmen (F0-4): Autosave-Sitzung, Zuletzt geöffnet, Sicherungskopien, Protokoll, Vollbild, Nachfrage beim Schließen
  sitzungSchreiben: (daten, info) => ipcRenderer.invoke("sitzung-schreiben", daten, info),
  sitzungLesen: () => ipcRenderer.invoke("sitzung-lesen"),
  sitzungLoeschen: () => ipcRenderer.invoke("sitzung-loeschen"),
  projektLesenPfad: (pfad) => ipcRenderer.invoke("projekt-lesen-pfad", pfad),
  // Projekt aus der Befehlszeile bzw. vom zweiten Start (electron/startdatei.cjs)
  startprojektHolen: () => ipcRenderer.invoke("startprojekt-holen"),
  beiProjektOeffnen: (f) => {
    ipcRenderer.removeAllListeners("projekt-oeffnen");
    ipcRenderer.on("projekt-oeffnen", (_e, r) => f(r));
  },
  speichernMitSicherung: (vorschlag, daten, pfad, sicherungen) => ipcRenderer.invoke("speichern", vorschlag, daten, pfad, sicherungen),
  protokollOeffnen: () => ipcRenderer.invoke("protokoll-oeffnen"),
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
  // Import aller Formate (F0-2): Dateiwahl mit Filtern (mehrere Dateien), Pfad einer abgelegten Datei, OpenSCAD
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
  // Rezept-Regal (F12 F5): { ok, wert } bzw. { ok: false, code, text }
  regalListe: () => ipcRenderer.invoke("regal-liste"),
  regalLesen: (id) => ipcRenderer.invoke("regal-lesen", id),
  regalSchreiben: (id, text, ueberschreiben) => ipcRenderer.invoke("regal-schreiben", id, text, ueberschreiben),
  // Auto-Updater (0.96, electron/updater.cjs): { ok, … } bzw. { ok: false, code, text }
  // Den Quellordner kennt nur der Hauptprozess (ändern über seinen Ordner-Dialog)
  updateStand: () => ipcRenderer.invoke("update-stand"),
  updateOrdnerWaehlen: () => ipcRenderer.invoke("update-ordner-waehlen"),
  updateOrdnerStandard: () => ipcRenderer.invoke("update-ordner-standard"),
  updateSuchen: () => ipcRenderer.invoke("update-suchen"),
  updateInstallieren: (version, ordnerName) => ipcRenderer.invoke("update-installieren", version, ordnerName),
  updateOrdnerZeigen: (version, ordnerName) => ipcRenderer.invoke("update-ordner-zeigen", version, ordnerName),
  updateNeustart: () => ipcRenderer.invoke("update-neustart"),
});

// Testmodus (E2E): nur ein Merker; die Test-Schnittstelle selbst baut die Oberfläche (src/diagnose/)
if (process.argv.includes("--formwerk-test")) contextBridge.exposeInMainWorld("formwerkTest", true);
// Unsichtbare Fern-Instanz (F12 E1): niemand sieht den Zeiger – der Live-Modus bleibt aus
if (process.argv.includes("--formwerk-unsichtbar")) contextBridge.exposeInMainWorld("formwerkUnsichtbar", true);
// Kein natives Addon (Windows-Paket, Paket ohne Addon, CI, FORMWERK_OHNE_NATIV=1 – main.cjs meldet es als Argument)
// → der Renderer startet sofort den WASM-Kern, statt 8 s auf den Port zu warten und das als Fehler zu melden
if (process.platform === "win32" || process.argv.includes("--formwerk-ohne-nativ")) contextBridge.exposeInMainWorld("formwerkOhneNativ", true);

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
ipcRenderer.on("fern-port", (e) => {
  window.postMessage({ formwerkFern: "port" }, eigeneHerkunft(), e.ports);
});
