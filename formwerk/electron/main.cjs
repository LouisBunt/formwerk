// Electron-Hauptprozess: rahmenloses Fenster (Titelleiste zeichnet die App selbst), eigenes app://-Protokoll
// für den Build, Datei-Dialoge, Autosave, Slicer-Start und ein Fehlerprotokoll. Eine Instanz je Nutzerordner.
// Sicherheit: contextIsolation + sandbox, kein Node im Renderer, IPC nur von der eigenen Seite.
//
// Umgebung: FORMWERK_FERN=0 schaltet die Fernsteuerung ab · FORMWERK_TEST=1 + FORMWERK_NUTZERDATEN=<ordner> für die E2E-Tests (e2e/app.ts) ·
// FORMWERK_DIST=<ordner> lädt einen anderen Build (Proben: vite build --outDir …) · FORMWERK_UNSICHTBAR=1 +
// FORMWERK_NUTZERDATEN + FORMWERK_FERN_SOCKET: eigene Fern-Instanz ohne Fenster (fernsteuerung.cjs).

const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
// Endungen, die „speichern-neu“ (weitere Dateien eines Exports) anlegen darf – wie src/export/formate.ts
const EXPORT_ENDUNGEN = new Set([".3mf", ".amf", ".brep", ".dxf", ".glb", ".gltf", ".iges", ".igs", ".obj", ".ply", ".step", ".stl", ".stp", ".svg"]);

// Privater Build statt dist/: mehrere Agenten und Tests probieren parallel, ohne sich den Build zu überschreiben
const DIST = process.env.FORMWERK_DIST ? path.resolve(process.env.FORMWERK_DIST) : path.join(__dirname, "..", "dist");
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
// E2E-Testmodus (e2e/): eigener Nutzerordner, damit Autosave und Einstellungen echter Sitzungen unberührt bleiben
const TEST = process.env.FORMWERK_TEST === "1";
// Unsichtbare Fern-Instanz (auf Wunsch von CLI/MCP gestartet): kein Fenster, keine Dialoge, eigener Nutzerordner
const UNSICHTBAR = process.env.FORMWERK_UNSICHTBAR === "1";
// Ohne nativen Kern: das Addon fehlt (Paket ohne Addon, CI) oder FORMWERK_OHNE_NATIV=1 (WASM-Weg lokal prüfen)
const OHNE_NATIV = process.env.FORMWERK_OHNE_NATIV === "1";
const ohneNativ = () => OHNE_NATIV || require("./kernprozess.cjs").addonFehlt();
if ((TEST || UNSICHTBAR) && process.env.FORMWERK_NUTZERDATEN) app.setPath("userData", process.env.FORMWERK_NUTZERDATEN);
// Die unsichtbare Instanz braucht beides eigen (protokoll.ts, „Instanzen“): ohne eigenen Ordner hinge sie an der
// Sperre von Louis' Fenster (und holte es nach vorn), ohne eigenen Socket bände sie den Standard-Socket – andockende
// Clients landeten dann bei ihr statt in Louis' Fenster, und sein nächster Start bekäme keine Fernsteuerung.
const OHNE_ORDNER = UNSICHTBAR && !process.env.FORMWERK_NUTZERDATEN;
const OHNE_SOCKET = UNSICHTBAR && !process.env.FORMWERK_FERN_SOCKET;
const nutzerDatei = (name) => path.join(app.getPath("userData"), name);
// Umgebung beim Start: die Fernsteuerung liest sie erst nach „ready“ – bis dahin darf sich process.env ändern
const UMGEBUNG = Object.freeze({ ...process.env });
// Startseite ist Oberfläche 2.0 – die alte 0.1 (FORMWERK_UI=1) ist seit F13 D5 gelöscht
const START_SEITE = "formwerk2.html";
// Fernsteuerung (Vorgabe an): Bildschirmfotos und Kamerafahrten per Fern brauchen requestAnimationFrame auch dann,
// wenn das Fenster verdeckt oder im Hintergrund ist – also keine Hintergrund-Drosselung.
// Fernsteuerung nutzt Unix-Sockets – unter Windows vorerst aus (Named Pipes kommen später)
const FERN = process.env.FORMWERK_FERN !== "0" && process.platform !== "win32";

// Eine Instanz je Nutzerordner. Zwei Hauptprozesse teilten sonst userData/sitzung (Kern-Journal) und autosave.json,
// und wer zuerst beendet, löschte der anderen die Absturz-Wiederherstellung. Chromium hängt die Sperre an den
// userData-Pfad – darum steht sie NACH setPath: E2E-Läufe mit eigenem Ordner bleiben so unabhängig von Louis'
// offener App. Wer userData künftig umbiegt (z. B. eine headless Fern-Instanz), muss das ebenfalls davor tun.
const ERSTE_INSTANZ = !OHNE_ORDNER && !OHNE_SOCKET && app.requestSingleInstanceLock();
// Zweite Instanz: hat ihren Start schon an die erste gemeldet (dort „second-instance“) und geht, bevor sie
// Kernprozess, Fenster oder Dateien anfasst – whenReady wird unten gar nicht erst angemeldet. Exit 0 heißt
// „übergeben“; die Zeile auf stderr erklärt das (npm run dev beendet sonst kommentarlos auch Vite).
if (OHNE_ORDNER || OHNE_SOCKET) {
  const fehlt = [OHNE_ORDNER && "FORMWERK_NUTZERDATEN (eigener Nutzerordner)", OHNE_SOCKET && "FORMWERK_FERN_SOCKET (eigener Socket, absolut)"].filter(Boolean);
  console.error(`FORMWERK_UNSICHTBAR=1 braucht ${fehlt.join(" und ")} – Start abgebrochen`);
  app.exit(2);
} else if (!ERSTE_INSTANZ) {
  // Ein Projekt in argv geht mit „second-instance“ an die laufende App (nachVorn öffnet es dort)
  console.error(`Formwerk läuft bereits für ${app.getPath("userData")} – vorhandenes Fenster wird nach vorn geholt`);
  app.quit();
}

// Projekt aus der Befehlszeile (`formwerk teil.3mf`, Doppelklick): roh gemerkt, geprüft erst beim Abholen durch die
// Oberfläche (startprojekt-holen) – kommt vorher ein zweiter Start mit Datei, gilt der neuere
const startdatei = require("./startdatei.cjs");
const START = { roh: UNSICHTBAR ? null : startdatei.projektAusArgv(process.argv, { gepackt: app.isPackaged }), cwd: process.cwd(), geholt: false };
const gesperrtFuerProjekte = () => [nutzerDatei("sitzung"), nutzerDatei("kern-repros")];

// file:// verträgt sich schlecht mit Modul-Workern und WASM-fetch – daher ein eigenes, sicheres Schema
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function protokoll(...teile) {
  fs.appendFile(nutzerDatei("formwerk.log"), `${new Date().toISOString()} ${teile.join(" ")}\n`).catch(() => {});
}

function vonUnsererSeite(frame) {
  const url = frame?.url ?? "";
  try {
    const u = new URL(url);
    return (u.protocol === "app:" && u.host === "bundle") || (DEV_URL !== undefined && u.origin === new URL(DEV_URL).origin);
  } catch { return false; }
}

function pruefen(ereignis) {
  if (!vonUnsererSeite(ereignis.senderFrame)) throw new Error("Anfrage von fremder Seite");
}

// Dialog-Sperre im Fernbetrieb: Ein modaler Datei-Dialog, den ein Fernaufruf auslöst, hinge unsichtbar ewig bzw.
// blockierte den Aufrufer. Die unsichtbare Instanz sperrt immer (dort sieht niemand einen Dialog). Im sichtbaren
// Fenster nicht: keine Methode des Fern-MVP öffnet einen Dialog (Projekt/Export schreiben im Hauptprozess, datei.*
// sind per Fern gesperrt), eine Sperre während jedes Fernaufrufs träfe nur Louis' eigenes Strg+O/„Speichern unter“,
// während Claude z. B. Bilder macht – der Nutzer hat Vorrang. Die Fern-Befehle (P11) sperren gezielt nur Dialoge,
// die ein Fernbefehl auslöst.
const dialogGesperrt = () => UNSICHTBAR;
function dialogErlauben() {
  if (dialogGesperrt()) throw new Error("Datei-Dialoge sind in der unsichtbaren Fern-Instanz gesperrt");
}

let fenster = null;
// App-Rahmen (F0-4): Stand für die Nachfrage beim Schließen
const rahmenStand = { ungespeichert: false, erlaubt: false, rendererWeg: false, notfall: undefined };

function fensterOeffnen() {
  fenster = new BrowserWindow({
    width: 1480,
    height: 900,
    minWidth: 1180,
    minHeight: 700,
    frame: false,
    show: !UNSICHTBAR,
    backgroundColor: "#0b0d10",
    title: "Formwerk",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [...(TEST ? ["--formwerk-test"] : []), ...(UNSICHTBAR ? ["--formwerk-unsichtbar"] : []), ...(ohneNativ() ? ["--formwerk-ohne-nativ"] : [])],
      // Test: Software-WebGL ohne sichtbares Fenster muss trotzdem zeichnen. Fern: siehe FERN oben.
      backgroundThrottling: !(TEST || FERN),
    },
  });
  fenster.loadURL(DEV_URL ? new URL(START_SEITE, DEV_URL).href : `app://bundle/${START_SEITE}`);

  // Fehler und Warnungen der Oberfläche landen im Protokoll (~/.config/Formwerk/formwerk.log)
  fenster.webContents.on("console-message", (e, level, message, zeile, quelle) => {
    const stufe = e.level ?? ["verbose", "info", "warning", "error"][level] ?? String(level);
    if (stufe === "warning" || stufe === "error") protokoll(`[${stufe}]`, e.message ?? message, `(${e.sourceId ?? quelle}:${e.lineNumber ?? zeile})`);
  });
  fenster.webContents.on("render-process-gone", (_e, d) => {
    protokoll("[absturz]", d.reason);
    rahmenStand.rendererWeg = true; // Autosave behalten: er ist jetzt die Wiederherstellung
  });
  // F0-4: Ungespeichert-Nachfrage (nicht im Test und nicht unsichtbar – dort fragt niemand)
  rahmenStand.erlaubt = false;
  // (?.: der Fenster-Ersatz in scripts/hauptprozess-test.mjs kennt keine Ereignisse)
  fenster.on?.("close", (e) => {
    if (rahmenStand.erlaubt || TEST || UNSICHTBAR || !rahmenStand.ungespeichert || rahmenStand.rendererWeg) return;
    e.preventDefault();
    fenster.webContents.send("schliessen-anfrage");
    clearTimeout(rahmenStand.notfall);
    rahmenStand.notfall = setTimeout(() => {
      protokoll("[schliessen]", "Oberfläche antwortet nicht – Fenster schließt, Autosave bleibt");
      rahmenStand.erlaubt = true;
      rahmenStand.rendererWeg = true;
      if (fenster && !fenster.isDestroyed()) fenster.close();
    }, 5000);
  });
  // Fremde Seiten nie im App-Fenster
  fenster.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  fenster.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://bundle/") && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault();
  });
}

// Zweiter Start (Startmenü, Doppelklick, später der CLI): die laufende Instanz kommt nach vorn.
// Kommt garantiert erst nach „ready“; ohne Fenster beendet sich die App gerade (window-all-closed).
// Protokolliert, damit ein „verschwundener“ Start (die zweite Instanz endet sofort) nachvollziehbar bleibt.
function nachVorn(_ereignis, argv = [], arbeitsordner = "") {
  const da = !!fenster && !fenster.isDestroyed();
  // Die unsichtbare Fern-Instanz bleibt unsichtbar – ihr Nutzerordner gehört dem Client, der sie gestartet hat
  protokoll("[zweiter Start]", JSON.stringify(argv), arbeitsordner, UNSICHTBAR ? "→ unsichtbare Instanz, bleibt verborgen" : da ? "→ Fenster nach vorn" : "→ kein Fenster, App endet gerade");
  if (!da || UNSICHTBAR) return;
  if (fenster.isMinimized()) fenster.restore();
  fenster.show();
  fenster.focus();
  // Mit Projekt (`formwerk teil.3mf` bzw. Doppelklick bei laufender App): hier prüfen, dort öffnen
  const roh = startdatei.projektAusArgv(argv, { gepackt: app.isPackaged });
  if (!roh) return;
  if (!START.geholt) {
    // Oberfläche hat noch nicht abgeholt – sie holt dann dieses
    Object.assign(START, { roh, cwd: arbeitsordner || START.cwd });
    return;
  }
  const r = startdatei.projektPruefen(roh, { cwd: arbeitsordner || undefined, gesperrt: gesperrtFuerProjekte() });
  protokoll("[zweiter Start]", r.ok ? `öffne ${r.pfad}` : `Projekt abgelehnt: ${r.text}`);
  fenster.webContents.send("projekt-oeffnen", r);
}

// ── Slicer: „Im Slicer öffnen“ (1.0) – Suche und Start in slicer.cjs (Standard OrcaSlicer, Einstellung bleibt änderbar) ──
const slicer = require("./slicer.cjs");

function hochfahren() {
  require("./kernprozess.cjs")(vonUnsererSeite, protokoll, { ohneNativ: ohneNativ() });
  // Fernsteuerung (Terminal/MCP): nach dem Kernprozess und vor dem Fenster, denn die Seite fordert ihren Port gleich
  // beim Laden an. Socket und Sidecar räumt sie beim Beenden selbst weg.
  const fern = FERN ? require("./fernsteuerung.cjs")({ fenster: () => fenster, vonUnsererSeite, protokoll, TEST, UNSICHTBAR, umgebung: UMGEBUNG }) : null;
  // Nur im Hauptprozess sichtbar (wie app.formwerkKern), u. a. für Playwright app.evaluate()
  app.formwerkFern = {
    get an() { return !!fern; },
    get aufrufLaeuft() { return !!fern?.aufrufLaeuft(); },
    get dialogGesperrt() { return dialogGesperrt(); },
  };
  if (!fern && UNSICHTBAR) {
    // Ohne Fernsteuerung erreicht niemand eine unsichtbare Instanz
    console.error("FORMWERK_UNSICHTBAR=1 mit FORMWERK_FERN=0 ergibt keinen Sinn – Formwerk beendet sich");
    app.quit();
    return;
  }
  protocol.handle("app", (anfrage) => {
    const { pathname } = new URL(anfrage.url);
    const datei = path.join(DIST, path.normalize(decodeURIComponent(pathname)));
    if (!datei.startsWith(DIST + path.sep)) return new Response("verboten", { status: 403 });
    return net.fetch(pathToFileURL(datei).toString());
  });

  ipcMain.on("fenster", (e, aktion) => {
    if (!vonUnsererSeite(e.senderFrame) || !fenster) return;
    if (aktion === "min") fenster.minimize();
    else if (aktion === "max") fenster.isMaximized() ? fenster.unmaximize() : fenster.maximize();
    else if (aktion === "zu") fenster.close();
    else if (aktion === "vollbild") fenster.setFullScreen(!fenster.isFullScreen()); // F0-4: Ansicht → Vollbild
  });

  ipcMain.handle("oeffnen", async (e, art) => {
    pruefen(e);
    if (TEST) return null; // E2E öffnet Dateien über die Test-Schnittstelle, nie über einen Dialog
    dialogErlauben();
    const filter = art === "step" ? [{ name: "STEP", extensions: ["step", "stp"] }] : [{ name: "Formwerk-Projekt (3MF)", extensions: ["3mf"] }];
    const r = await dialog.showOpenDialog(fenster, { properties: ["openFile"], filters: filter, defaultPath: app.getPath("documents") });
    if (r.canceled || !r.filePaths[0]) return null;
    const pfad = r.filePaths[0];
    return { name: path.basename(pfad), pfad, daten: new Uint8Array(await fs.readFile(pfad)) };
  });

  // Datei mit Endungen wählen bzw. per Pfad lesen (Bild-Relief, W2-8). Nur Bild-Endungen, höchstens LESE_MAX Byte;
  // ein getippter oder ferngesteuerter Pfad geht durch dieselbe Prüfung wie die Fern-Methoden (fern/pfade.cjs: absolut
  // oder ~/, kein Symlink, keine Gerätedatei, nicht in Sitzung/Kern-Repros).
  const LESE_ENDUNGEN = [".png", ".jpg", ".jpeg", ".webp", ".svg"]; // .svg: Stempel-Kontur (0.95)
  const LESE_MAX = 64 * 1024 * 1024;
  const leseEndungen = (roh) => {
    const erlaubt = (Array.isArray(roh) ? roh : []).filter((x) => typeof x === "string").map((x) => x.toLowerCase()).filter((x) => LESE_ENDUNGEN.includes(x));
    if (!erlaubt.length) throw new Error(`Endungen nicht erlaubt – möglich: ${LESE_ENDUNGEN.join(", ")}`);
    return erlaubt;
  };
  ipcMain.handle("datei-waehlen", async (e, endungen, titel) => {
    pruefen(e);
    const erlaubt = leseEndungen(endungen);
    if (TEST) return null; // E2E gibt Dateien als Pfad vor, nie über einen Dialog
    dialogErlauben();
    const r = await dialog.showOpenDialog(fenster, {
      title: typeof titel === "string" ? titel.slice(0, 200) : undefined,
      properties: ["openFile"],
      filters: [{ name: "Bilder", extensions: erlaubt.map((x) => x.slice(1)) }],
      defaultPath: app.getPath("pictures"),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const pfad = r.filePaths[0];
    if (!erlaubt.includes(path.extname(pfad).toLowerCase())) throw new Error(`${path.basename(pfad)}: erlaubt sind ${erlaubt.join(", ")}`);
    if ((await fs.stat(pfad)).size > LESE_MAX) throw new Error(`${path.basename(pfad)} ist größer als ${LESE_MAX / 1024 / 1024} MB`);
    return { name: path.basename(pfad), pfad, daten: new Uint8Array(await fs.readFile(pfad)) };
  });
  ipcMain.handle("datei-lesen", async (e, roh, endungen) => {
    pruefen(e);
    const { dateiLesen, pfadPruefen } = require("./fern/pfade.cjs");
    const gesperrt = [nutzerDatei("sitzung"), nutzerDatei("kern-repros")];
    const g = pfadPruefen(roh, { endungen: leseEndungen(endungen), art: "lesen", maxBytes: LESE_MAX, gesperrt });
    const daten = await dateiLesen(g.pfad, { maxBytes: LESE_MAX });
    return { name: path.basename(g.pfad), pfad: g.pfad, daten: new Uint8Array(daten) };
  });

  ipcMain.handle("speichern-neu", async (e, pfad, daten) => {
    pruefen(e);
    if (typeof pfad !== "string" || !path.isAbsolute(pfad)) throw new Error("Absoluter Exportpfad erforderlich");
    // Nur Exportformate – die Seite soll hierüber keine beliebigen Dateien (Skripte, Autostart …) anlegen können
    if (!EXPORT_ENDUNGEN.has(path.extname(pfad).toLowerCase())) throw new Error(`Keine Exportendung: ${path.extname(pfad) || "(keine)"}`);
    return require("./export-speichern.cjs").speichernNeu(pfad, Buffer.from(daten));
  });

  ipcMain.handle("speichern", async (e, vorschlag, daten, pfad, sicherungen) => {
    pruefen(e);
    let ziel = typeof pfad === "string" && pfad ? pfad : null;
    // Testmodus: nie ein Dialog (E2E läuft ohne Bildschirm) – stattdessen in den Test-Nutzerordner
    if (!ziel && TEST) ziel = nutzerDatei(path.basename(String(vorschlag)));
    if (!ziel) {
      dialogErlauben(); // mit festem Pfad (projekt.speichern/export.datei per Fern) gibt es keinen Dialog
      const endung = path.extname(String(vorschlag)).slice(1) || "3mf";
      const r = await dialog.showSaveDialog(fenster, {
        defaultPath: path.join(app.getPath("documents"), path.basename(String(vorschlag))),
        filters: [{ name: endung.toUpperCase(), extensions: [endung] }],
      });
      if (r.canceled || !r.filePath) return null;
      ziel = r.filePath;
    }
    const tmp = `${ziel}.formwerk-tmp`;
    await fs.writeFile(tmp, Buffer.from(daten));
    await sicherungenAnlegen(ziel, sicherungen); // F0-4: nur Projekte (plattform.ts projektDaten), Exporte nicht
    await fs.rename(tmp, ziel); // atomar: nie eine halbe Datei
    return ziel;
  });

  // ── App-Rahmen (F0-4): Sicherungskopien, Autosave-Sitzung, Zuletzt geöffnet, Protokoll ─────────────────────────
  // Sicherungskopien wie Blenders .blend1: vor dem Überschreiben wandert die bisherige Datei nach „name (Sicherung 1).3mf“,
  // ältere rücken eins weiter (höchstens 10). Erst nachdem die neue Datei vollständig geschrieben ist (tmp oben).
  const sicherungenAnlegen = (ziel, roh) => require("./sicherungen.cjs").sicherungenAnlegen(ziel, roh, protokoll);

  // Autosave der Oberfläche 2.0: userData/autosave/{projekt.3mf, info.json}. Liegt er beim Start noch da, ist die
  // letzte Sitzung abgestürzt – die Oberfläche bietet ihn im Startfenster an. Weg räumt ihn die Oberfläche selbst:
  // sobald alles gespeichert ist, beim bewussten Verwerfen und wenn Louis die Wiederherstellung ablehnt.
  const SITZUNG = nutzerDatei("autosave");
  // Rezept-Regal (F12 F5): <userData>/rezepte/<id>.json – projektübergreifende Vorlagen (electron/rezepte-regal.cjs)
  const REGAL = nutzerDatei("rezepte");
  const regal = require("./rezepte-regal.cjs");
  const regalAntwort = async (f) => {
    try {
      return { ok: true, wert: await f() };
    } catch (f2) {
      return { ok: false, code: f2 instanceof regal.RegalFehler ? f2.code : "intern", text: String(f2?.message ?? f2).slice(0, 300) };
    }
  };
  ipcMain.handle("regal-liste", async (e) => (pruefen(e), regalAntwort(() => regal.liste(REGAL))));
  ipcMain.handle("regal-lesen", async (e, id) => (pruefen(e), regalAntwort(() => regal.lesen(REGAL, id))));
  ipcMain.handle("regal-schreiben", async (e, id, text, ueberschreiben) => (pruefen(e), regalAntwort(() => regal.schreiben(REGAL, id, String(text), ueberschreiben === true))));
  ipcMain.handle("sitzung-schreiben", async (e, daten, info) => {
    pruefen(e);
    await fs.mkdir(SITZUNG, { recursive: true });
    const ziel = path.join(SITZUNG, "projekt.3mf");
    await fs.writeFile(`${ziel}.tmp`, Buffer.from(daten));
    await fs.rename(`${ziel}.tmp`, ziel);
    await fs.writeFile(path.join(SITZUNG, "info.json"), String(info).slice(0, 64 * 1024));
  });
  ipcMain.handle("sitzung-lesen", async (e) => {
    pruefen(e);
    try {
      const [daten, info] = await Promise.all([fs.readFile(path.join(SITZUNG, "projekt.3mf")), fs.readFile(path.join(SITZUNG, "info.json"), "utf8")]);
      return { daten: new Uint8Array(daten), info };
    } catch {
      return null;
    }
  });
  ipcMain.handle("sitzung-loeschen", async (e) => {
    pruefen(e);
    await fs.rm(SITZUNG, { recursive: true, force: true });
  });
  // Zuletzt geöffnet: ein Projekt per Pfad lesen – nur .3mf, gleiche Pfadprüfung wie die Fernsteuerung
  ipcMain.handle("projekt-lesen-pfad", async (e, roh) => {
    pruefen(e);
    const { dateiLesen, pfadPruefen } = require("./fern/pfade.cjs");
    const gesperrt = [nutzerDatei("sitzung"), nutzerDatei("kern-repros")];
    const g = pfadPruefen(roh, { endungen: [".3mf"], art: "lesen", maxBytes: 1024 * 1024 * 1024, gesperrt });
    const daten = await dateiLesen(g.pfad, { maxBytes: 1024 * 1024 * 1024 });
    return { name: path.basename(g.pfad), pfad: g.pfad, daten: new Uint8Array(daten) };
  });
  // Projekt aus der Befehlszeile: einmal abholen (geprüft); danach kommen weitere als „projekt-oeffnen“
  ipcMain.handle("startprojekt-holen", async (e) => {
    pruefen(e);
    START.geholt = true;
    if (!START.roh) return null;
    const r = startdatei.projektPruefen(START.roh, { cwd: START.cwd, gesperrt: gesperrtFuerProjekte() });
    START.roh = null;
    protokoll("[start]", r.ok ? `öffne ${r.pfad}` : `Projekt abgelehnt: ${r.text}`);
    return r;
  });
  // Hilfe → Protokoll öffnen
  ipcMain.handle("protokoll-oeffnen", async (e) => {
    pruefen(e);
    const datei = nutzerDatei("formwerk.log");
    await fs.appendFile(datei, "");
    const fehler = await shell.openPath(datei);
    if (fehler) throw new Error(fehler);
    return datei;
  });
  // Nachfrage beim Schließen: die Oberfläche meldet „ungespeichert“; dann fragt sie selbst (Speichern/Verwerfen/
  // Abbrechen) und bestätigt. Antwortet sie nicht binnen 5 s (hängt), schließt das Fenster trotzdem – der Autosave
  // bleibt dann für die Wiederherstellung liegen.
  ipcMain.on("ungespeichert", (e, ja) => {
    if (vonUnsererSeite(e.senderFrame)) rahmenStand.ungespeichert = !!ja;
  });
  ipcMain.on("schliessen-gesehen", (e) => {
    if (vonUnsererSeite(e.senderFrame)) clearTimeout(rahmenStand.notfall);
  });
  ipcMain.on("schliessen-bestaetigt", (e) => {
    if (!vonUnsererSeite(e.senderFrame) || !fenster) return;
    rahmenStand.erlaubt = true;
    fenster.close();
  });

  ipcMain.handle("autosave-schreiben", async (e, json) => {
    pruefen(e);
    const ziel = nutzerDatei("autosave.json");
    await fs.writeFile(`${ziel}.tmp`, String(json));
    await fs.rename(`${ziel}.tmp`, ziel);
  });

  ipcMain.handle("autosave-lesen", async (e) => {
    pruefen(e);
    try {
      return await fs.readFile(nutzerDatei("autosave.json"), "utf8");
    } catch {
      return null;
    }
  });

  // Das eigene Programm („eigen“) wählt Louis im Dateidialog des Hauptprozesses; der Pfad liegt nur hier (slicer.json) –
  // der Renderer kann so kein beliebiges Programm starten lassen. Die Datei endet immer auf .3mf.
  const eigenerSlicer = async () => {
    try {
      const p = JSON.parse(await fs.readFile(nutzerDatei("slicer.json"), "utf8")).pfad;
      return slicer.pfadGueltig(p) ? p : "";
    } catch {
      return "";
    }
  };
  ipcMain.handle("slicer-oeffnen", async (e, name, daten, einstellung) => {
    pruefen(e);
    const ordner = nutzerDatei("an-slicer");
    await fs.mkdir(ordner, { recursive: true });
    const roh = path.basename(String(name)).replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^\.+/, "").replace(/\.3mf$/i, "") || "formwerk";
    const datei = path.join(ordner, `${roh}.3mf`);
    await fs.writeFile(datei, Buffer.from(daten));
    const wahl = { wahl: String(einstellung?.wahl ?? ""), pfad: await eigenerSlicer() };
    if (TEST) return `Testmodus, nicht gestartet: ${datei}`; // E2E: nie einen echten Slicer öffnen
    return slicer.slicerStarten(datei, wahl, { protokoll, oeffnen: (d) => shell.openPath(d) });
  });
  // Einstellungen: was „Im Slicer öffnen“ starten würde (Name und Ort) oder null
  ipcMain.handle("slicer-finden", async (e, wahl) => {
    pruefen(e);
    return slicer.slicerFinden(String(wahl ?? ""), await eigenerSlicer());
  });
  ipcMain.handle("slicer-eigen-waehlen", async (e) => {
    pruefen(e);
    const r = await dialog.showOpenDialog(fenster, { title: "Slicer-Programm wählen", properties: ["openFile"], defaultPath: app.getPath("home") });
    const p = r.canceled ? "" : (r.filePaths[0] ?? "");
    if (!p) return null;
    if (!slicer.pfadGueltig(p)) throw new Error(`${p} ist keine ausführbare Datei`);
    await fs.writeFile(nutzerDatei("slicer.json"), JSON.stringify({ pfad: p }));
    return slicer.slicerFinden("eigen", p);
  });

  // ── Import aller Formate (F0-2): Dateiwahl mit Filtern, OpenSCAD im Hauptprozess ──────────────────────────
  // Endungen wie IMPORT_ENDUNGEN in src/import/formate.ts (scripts/import2-test.ts vergleicht beide)
  const IMPORT_ENDUNGEN = [".step", ".stp", ".iges", ".igs", ".brep", ".brp", ".bbrep", ".stl", ".obj", ".3mf", ".ply", ".gltf", ".glb", ".amf", ".fbx", ".svg", ".dxf", ".png", ".jpg", ".jpeg", ".webp", ".scad"];
  const IMPORT_MAX = 1024 * 1024 * 1024;
  ipcMain.handle("import-waehlen", async (e, filter) => {
    pruefen(e);
    if (TEST) return null; // E2E gibt Dateien über die Test-Schnittstelle vor, nie über einen Dialog
    dialogErlauben();
    const filters = (Array.isArray(filter) ? filter : [])
      .filter((f) => f && typeof f.name === "string" && Array.isArray(f.endungen))
      .map((f) => ({ name: f.name.slice(0, 80), extensions: f.endungen.filter((x) => IMPORT_ENDUNGEN.includes(x)).map((x) => x.slice(1)) }))
      .filter((f) => f.extensions.length);
    filters.push({ name: "Alle Dateien", extensions: ["*"] });
    const r = await dialog.showOpenDialog(fenster, { title: "Importieren", properties: ["openFile", "multiSelections"], filters, defaultPath: app.getPath("documents") });
    if (r.canceled || !r.filePaths.length) return null;
    const aus = [];
    for (const pfad of r.filePaths.slice(0, 100)) {
      try {
        const st = await fs.stat(pfad);
        if (!st.isFile()) throw new Error("keine normale Datei");
        if (st.size > IMPORT_MAX) throw new Error(`größer als ${IMPORT_MAX / 1024 / 1024} MB`);
        aus.push({ name: path.basename(pfad), pfad, daten: new Uint8Array(await fs.readFile(pfad)) });
      } catch (x) {
        aus.push({ name: path.basename(pfad), pfad, fehler: x.message });
      }
    }
    return aus;
  });
  // OpenSCAD: je Auftrag (Nummer vom Renderer) ein Prozess; Fortschritt als Ereignis, Abbruch per Nummer
  const scadLaeufe = new Map();
  ipcMain.handle("openscad-rendern", async (e, id, auftrag) => {
    pruefen(e);
    const { openscadRendern } = require("./openscad.cjs");
    const a = auftrag && typeof auftrag === "object" ? auftrag : {};
    let pfad;
    if (typeof a.pfad === "string" && a.pfad) {
      const { pfadPruefen } = require("./fern/pfade.cjs");
      pfad = pfadPruefen(a.pfad, { endungen: [".scad"], art: "lesen", maxBytes: 8 * 1024 * 1024, gesperrt: [nutzerDatei("sitzung"), nutzerDatei("kern-repros")] }).pfad;
    }
    const steuerung = new AbortController();
    scadLaeufe.set(id, steuerung);
    try {
      const r = await openscadRendern({
        pfad,
        text: pfad ? undefined : String(a.text ?? ""),
        zeitlimitMs: Number.isFinite(a.zeitlimitMs) && a.zeitlimitMs > 0 ? Math.min(a.zeitlimitMs, 30 * 60_000) : undefined,
        signal: steuerung.signal,
        fortschritt: (zeile) => { if (!e.sender.isDestroyed()) e.sender.send("openscad-fortschritt", id, zeile); },
      });
      return { daten: new Uint8Array(r.daten), format: r.format, meldungen: r.meldungen };
    } catch (x) {
      // Code über die IPC-Grenze retten (Electron reicht nur die Nachricht weiter)
      throw new Error(`${x.code ? `[${x.code}] ` : ""}${x.message}`);
    } finally {
      scadLaeufe.delete(id);
    }
  });
  ipcMain.on("openscad-abbrechen", (e, id) => {
    if (!vonUnsererSeite(e.senderFrame)) return;
    scadLaeufe.get(id)?.abort();
  });
  // Schriften (Text zu Objekt): Liste, Bytes, eigene Datei – electron/schriften.cjs
  require("./schriften.cjs").schriftenAnmelden({ ipcMain, dialog, app, fenster: () => fenster, pruefen, dialogErlauben, TEST, gesperrt: [nutzerDatei("sitzung"), nutzerDatei("kern-repros")] });
  // Auto-Updater (0.96): Versionsordner absuchen, Paket gegen SHA256SUMS und pacman -Qip prüfen, pkexec pacman nur nach
  // nativem Bestätigungsdialog – electron/updater.cjs. Neustart danach über das normale Schließen (fragt bei Ungespeichertem).
  require("./updater.cjs").updaterAnmelden({ ipcMain, app, shell, dialog, fenster: () => fenster, pruefen, dialogErlauben, protokoll, TEST, nutzerDatei, umgebung: UMGEBUNG, neustarten: () => fenster && !fenster.isDestroyed() && fenster.close() });

  fensterOeffnen();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && fensterOeffnen());
}

if (ERSTE_INSTANZ) {
  app.on("second-instance", nachVorn);
  app.whenReady().then(hochfahren);
}

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
