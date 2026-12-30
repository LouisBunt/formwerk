// Electron-Hauptprozess: rahmenloses Fenster (Titelleiste zeichnet die App selbst), eigenes app://-Protokoll
// für den Build, Datei-Dialoge, Autosave, Slicer-Start und ein Fehlerprotokoll. Eine Instanz je Nutzerordner.
// Sicherheit: contextIsolation + sandbox, kein Node im Renderer, IPC nur vom Hauptrahmen der eigenen Seite.
// Plugins laufen in Zellen (zelle.cjs): eigener Host je Plugin, kein Preload, kein IPC, kein Netz.
//
// Umgebung: FORMWERK_FERN=0 schaltet die Fernsteuerung ab · FORMWERK_TEST=1 + FORMWERK_NUTZERDATEN=<ordner> für die E2E-Tests (e2e/app.ts) ·
// FORMWERK_PLUGINS=<ordner> (nur mit FORMWERK_TEST) statt ~/Formwerk/Plugins ·
// FORMWERK_WILLKOMMEN=1 (nur mit FORMWERK_TEST): Willkommensschritt auch im Testmodus (e2e/willkommen.spec.ts) ·
// FORMWERK_DIST=<ordner> lädt einen anderen Build (Proben: vite build --outDir …) · FORMWERK_UNSICHTBAR=1 +
// FORMWERK_NUTZERDATEN + FORMWERK_FERN_SOCKET: eigene Fern-Instanz ohne Fenster (fernsteuerung.cjs).
const { tr } = require("./sprache.cjs");

const { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const atomar = require("./atomar.cjs");
const zelle = require("./zelle.cjs");
// Endungen, die „speichern-neu“ (weitere Dateien eines Exports) anlegen darf – wie src/export/formate.ts
const EXPORT_ENDUNGEN = new Set([".3mf", ".amf", ".brep", ".dxf", ".glb", ".gltf", ".iges", ".igs", ".obj", ".ply", ".step", ".stl", ".stp", ".svg"]);

// Eigener Build-Ordner statt dist/: parallele Testläufe überschreiben sich so nicht gegenseitig den Build
const DIST = process.env.FORMWERK_DIST ? path.resolve(process.env.FORMWERK_DIST) : path.join(__dirname, "..", "dist");
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
// E2E-Testmodus (e2e/): eigener Nutzerordner, damit Autosave und Einstellungen echter Sitzungen unberührt bleiben
const TEST = process.env.FORMWERK_TEST === "1";
// Unsichtbare Fern-Instanz (auf Wunsch von CLI/MCP gestartet): kein Fenster, keine Dialoge, eigener Nutzerordner
const UNSICHTBAR = process.env.FORMWERK_UNSICHTBAR === "1";
// Ohne nativen Kern: das Addon fehlt (Paket ohne Addon, CI) oder FORMWERK_OHNE_NATIV=1 (WASM-Weg lokal prüfen) – oder
// der Nutzer hat für diese Sitzung „Mit eingebautem Rechner weiterarbeiten“ gewählt (Band der Oberfläche, kern-eingebaut)
const OHNE_NATIV = process.env.FORMWERK_OHNE_NATIV === "1";
let eingebaut = false;
const ohneNativ = () => OHNE_NATIV || eingebaut || require("./kernprozess.cjs").addonFehlt();
// Ohne Chromium-Sandbox gestartet: --no-sandbox (das AppImage hängt es an, wo das System keine Nutzer-Namensräume
// erlaubt) oder ELECTRON_DISABLE_SANDBOX. Oberfläche und Plugin-Zellen haben dann keine Abschottung durch das
// Betriebssystem – nie still: ein Eintrag im Protokoll (hochfahren) und unter Hilfe → Über (preload.cjs)
const OHNE_SANDBOX = !!app.commandLine?.hasSwitch?.("no-sandbox") || process.env.ELECTRON_DISABLE_SANDBOX !== undefined;
// Kennung des nativen Kerns (12 Zeichen) für „Über Formwerk“ – nur, wenn der Bau eine dazugelegt hat
const kernArgument = () => {
  const k = require("./kernprozess.cjs").kernKennung();
  return k ? [`--formwerk-kern=${k.slice(0, 12)}`] : [];
};
if ((TEST || UNSICHTBAR) && process.env.FORMWERK_NUTZERDATEN) app.setPath("userData", process.env.FORMWERK_NUTZERDATEN);
// Sprache der Sitzung (1.3): steht fest, bevor ein Fenster oder Dialog Text braucht (electron/sprache.cjs)
const sprache = require("./sprache.cjs");
sprache.spracheBestimmen({ userData: app.getPath("userData"), test: TEST });
// Die unsichtbare Instanz braucht beides eigen (protokoll.ts, „Instanzen“): ohne eigenen Ordner hinge sie an der
// Sperre des sichtbaren Fensters (und holte es nach vorn), ohne eigenen Socket bände sie den Standard-Socket – andockende
// Clients landeten dann bei ihr statt im sichtbaren Fenster, und dessen nächster Start bekäme keine Fernsteuerung.
const OHNE_ORDNER = UNSICHTBAR && !process.env.FORMWERK_NUTZERDATEN;
const OHNE_SOCKET = UNSICHTBAR && !process.env.FORMWERK_FERN_SOCKET;
const nutzerDatei = (name) => path.join(app.getPath("userData"), name);
// Umgebung beim Start: die Fernsteuerung liest sie erst nach „ready“ – bis dahin darf sich process.env ändern
const UMGEBUNG = Object.freeze({ ...process.env });
// Startseite ist Oberfläche 2.0 – die alte 0.1 (FORMWERK_UI=1) ist seit 0.8.6 gelöscht
const START_SEITE = "formwerk2.html";
// Mit dem eingebauten Rechner trägt die Adresse „?rechner=eingebaut“: preload.cjs liest es beim Laden. Die Argumente des
// Fensters (additionalArguments) gelten nur, solange sein Renderer-Prozess lebt – ein Neuladen ändert sie nicht.
const startAdresse = () => `${DEV_URL ? new URL(START_SEITE, DEV_URL).href : `app://bundle/${START_SEITE}`}${eingebaut ? "?rechner=eingebaut" : ""}`;
// Fernsteuerung (Vorgabe an): Bildschirmfotos und Kamerafahrten per Fern brauchen requestAnimationFrame auch dann,
// wenn das Fenster verdeckt oder im Hintergrund ist – also keine Hintergrund-Drosselung.
// Fernsteuerung nutzt Unix-Sockets – unter Windows vorerst aus (Named Pipes kommen später)
const FERN = process.env.FORMWERK_FERN !== "0" && process.platform !== "win32";

// Eine Instanz je Nutzerordner. Zwei Hauptprozesse teilten sonst userData/sitzung (Kern-Journal) und autosave.json,
// und wer zuerst beendet, löschte der anderen die Absturz-Wiederherstellung. Chromium hängt die Sperre an den
// userData-Pfad – darum steht sie NACH setPath: E2E-Läufe mit eigenem Ordner bleiben so unabhängig von einer
// offenen App des Nutzers. Wer userData künftig umbiegt (z. B. eine headless Fern-Instanz), muss das ebenfalls davor tun.
const ERSTE_INSTANZ = !OHNE_ORDNER && !OHNE_SOCKET && app.requestSingleInstanceLock();
// Zweite Instanz: hat ihren Start schon an die erste gemeldet (dort „second-instance“) und geht, bevor sie
// Kernprozess, Fenster oder Dateien anfasst – whenReady wird unten gar nicht erst angemeldet. Exit 0 heißt
// „übergeben“; die Zeile auf stderr erklärt das (npm run dev beendet sonst kommentarlos auch Vite).
if (OHNE_ORDNER || OHNE_SOCKET) {
  const fehlt = [OHNE_ORDNER && tr("FORMWERK_NUTZERDATEN (eigener Nutzerordner)"), OHNE_SOCKET && tr("FORMWERK_FERN_SOCKET (eigener Socket, absolut)")].filter(Boolean);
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
// Plugin-Pakete aus der Befehlszeile (Doppelklick auf .fwplugin): nach dem ersten Laden der Oberfläche installieren
const START_PAKETE = UNSICHTBAR ? [] : startdatei.pluginsAusArgv(process.argv, { gepackt: app.isPackaged });
let pluginRegal = null;
// Plätze des Kern-Journals: sitzung, ist er belegt sitzung-2 … sitzung-16 – dieselbe Grenze wie sitzungBelegen() in
// kernprozess.cjs; ändert sie sich dort, hier mit (hauptprozess-test belegt alle Plätze und prüft beide Enden)
const SITZUNG_PLAETZE = 16;
const sitzungsPlaetze = () => Array.from({ length: SITZUNG_PLAETZE }, (_, i) => nutzerDatei(i === 0 ? "sitzung" : `sitzung-${i + 1}`));
// Wohin kein Lesen per Pfad greift (Befehlszeile, Zuletzt, Übergabe, Bilder, Schriften, OpenSCAD – manches davon auch
// von Fernbefehlen angestoßen) und kein Speichern: Kern-Journal (jeder seiner Plätze), Absturz-Repros und die
// Sitzungsablage (sitzung.cjs) – über eine wartende Wiederherstellung entscheidet nur der Nutzer im Startfenster
const gesperrtFuerProjekte = () => [...sitzungsPlaetze(), nutzerDatei("kern-repros"), nutzerDatei("autosave"), nutzerDatei("autosave-vorher")];

// file:// verträgt sich schlecht mit Modul-Workern und WASM-fetch – daher ein eigenes, sicheres Schema
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Nacheinander anhängen: Gleichzeitige appendFile-Aufrufe kämen unter Last in beliebiger Reihenfolge in die Datei
let protokollKette = Promise.resolve();
function protokoll(...teile) {
  const zeile = `${new Date().toISOString()} ${teile.join(" ")}\n`;
  protokollKette = protokollKette.then(() => fs.appendFile(nutzerDatei("formwerk.log"), zeile)).catch(() => {});
}

// Nur der Hauptrahmen: eine Zelle (Unterrahmen, zelle.cjs) spricht nie mit dem Hauptprozess – auch dann nicht,
// wenn es ihr gelänge, die eigene Seite in sich zu laden.
function vonUnsererSeite(frame) {
  try {
    if (!frame || frame.parent) return false;
    const u = new URL(frame.url ?? "");
    return (u.protocol === "app:" && u.host === "bundle") || (DEV_URL !== undefined && u.origin === new URL(DEV_URL).origin);
  } catch { return false; }
}

function pruefen(ereignis) {
  if (!vonUnsererSeite(ereignis.senderFrame)) throw new Error(tr("Anfrage von fremder Seite"));
}

// Dialog-Sperre im Fernbetrieb: Ein modaler Datei-Dialog, den ein Fernaufruf auslöst, hinge unsichtbar ewig bzw.
// blockierte den Aufrufer. Die unsichtbare Instanz sperrt immer (dort sieht niemand einen Dialog). Im sichtbaren
// Fenster nicht: keine Methode des Fern-MVP öffnet einen Dialog (Projekt/Export schreiben im Hauptprozess, datei.*
// sind per Fern gesperrt), eine Sperre während jedes Fernaufrufs träfe nur Strg+O/„Speichern unter“ des Nutzers,
// während ein Client z. B. Bilder macht – der Nutzer hat Vorrang. Die Fern-Befehle sperren gezielt nur Dialoge,
// die ein Fernbefehl auslöst.
const dialogGesperrt = () => UNSICHTBAR;
function dialogErlauben() {
  if (dialogGesperrt()) throw new Error(tr("Datei-Dialoge sind in der unsichtbaren Fern-Instanz gesperrt"));
}

let fenster = null;
// App-Rahmen: Stand für die Nachfrage beim Schließen
const rahmenStand = { ungespeichert: false, erlaubt: false, rendererWeg: false, notfall: undefined };
let kern = null; // Steuerung des Kern-Hosts (kernprozess.cjs): eingebautNehmen für „Mit eingebautem Rechner weiterarbeiten“
let beendet = false; // before-quit: nichts mehr neu laden

// ── Abgestürzte Oberfläche ────────────────────────────────────────────────────────────────
// Stirbt der Renderer (alles außer „clean-exit“), lädt das Fenster die Oberfläche neu – höchstens NEULADEN_MAX-mal in
// NEULADEN_FENSTER_MS. Stirbt sie öfter, kommt statt einer Schleife eine Fehlerseite mit Auswegen (Protokoll öffnen,
// noch einmal versuchen, beenden) – ebenso, wenn sich die Oberfläche endgültig nicht laden lässt (beim Start, nach einem
// Absturz, nach „Noch einmal versuchen“). Geht auch die Fehlerseite nicht (ihr Renderer stirbt, sie lädt nicht), fragt
// ein Hinweisfenster des Hauptprozesses: Protokoll öffnen oder Beenden. Nie ein Fenster ohne Ausweg, und Formwerk beendet
// dabei nie etwas von selbst. Der Autosave bleibt liegen (rendererWeg): die neue Oberfläche legt ihn beim Start beiseite
// und bietet ihn an (sitzung.cjs). Was passiert ist, holt sie einmal ab (oberflaeche-neu-geladen) und meldet es sichtbar.
const NEULADEN_MAX = 3;
const NEULADEN_FENSTER_MS = 60_000;
// zeiten: Neuladen im Fenster · bericht: was die neue Oberfläche abholt · letzter: Grund des letzten Ausfalls ·
// lage: „oberflaeche“ · „fehlerseite“ (steht bzw. lädt) · „versuch“ (Noch einmal versuchen: die Oberfläche lädt – bis sie
// sich meldet, gelten die Auswege der Fehlerseite weiter) · „hinweis“ (Hinweisfenster des Hauptprozesses) ·
// auftrag: Nummer des jüngsten Ladeauftrags (laden) – nur er zählt
const neuladen = { zeiten: [], lage: "oberflaeche", bericht: null, letzter: null, auftrag: 0 };
// Gründe von render-process-gone in Worten (Fehlerseite, Meldung nach dem Neuladen)
const ABSTURZ_GRUND = {
  crashed: tr("abgestürzt"),
  "abnormal-exit": tr("unerwartet beendet"),
  killed: tr("von außen beendet"),
  oom: tr("zu wenig Arbeitsspeicher"),
  "launch-failed": tr("ließ sich nicht starten"),
  "integrity-failure": tr("Programmdateien beschädigt"),
  "memory-eviction": tr("vom System aus dem Speicher genommen"),
};
// Auswege der Fehlerseite: Verweise, die will-navigate abfängt (.invalid gibt es nie im Netz, und zelle.cjs sperrt jede
// Anfrage dorthin ohnehin)
const FEHLERSEITE_AKTION = "https://formwerk.invalid/fehlerseite/";
const html = (t) => String(t).replace(/[&<>"']/g, (z) => `&#${z.charCodeAt(0)};`);
function fehlerseiteHtml(titel, satz) {
  return `<!doctype html><html lang="${sprache.sprache()}"><head><meta charset="utf-8"><title>Formwerk</title><style>
:root { color-scheme: dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0d10; color: #e6e7ea; font: 15px/1.55 system-ui, sans-serif; -webkit-app-region: drag; }
main { max-width: 580px; padding: 32px; }
h1 { font-size: 20px; font-weight: 600; margin: 0 0 14px; }
p { margin: 0 0 12px; color: #b9bcc4; }
nav { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; }
a { -webkit-app-region: no-drag; padding: 8px 16px; border-radius: 6px; border: 1px solid #3a3f4b; color: #e6e7ea; text-decoration: none; }
a.primaer { background: #6d4ad8; border-color: #6d4ad8; }
a:hover { border-color: #8b8fa0; }
a:focus-visible { outline: 2px solid #a78bfa; outline-offset: 2px; }
</style></head><body><main>
<h1>${html(titel)}</h1>
<p>${html(satz)}</p>
<p>${html(tr("Deine Arbeit bis zur letzten automatischen Sicherung bleibt erhalten: beim nächsten Start bietet Formwerk sie zum Wiederherstellen an."))}</p>
<nav><a class="primaer" href="${FEHLERSEITE_AKTION}neu">${html(tr("Noch einmal versuchen"))}</a><a href="${FEHLERSEITE_AKTION}protokoll">${html(tr("Protokoll öffnen"))}</a><a href="${FEHLERSEITE_AKTION}beenden">${html(tr("Beenden"))}</a></nav>
</main></body></html>`;
}
const absturzSeite = (text, mal) => fehlerseiteHtml(tr("Die Oberfläche von Formwerk stürzt immer wieder ab"), tr`Sie ist in kurzer Zeit ${mal}-mal ausgefallen, zuletzt: ${text}. Damit das nicht endlos so weitergeht, lädt Formwerk sie nicht mehr von selbst neu.`);
const ladeSeite = (code) => fehlerseiteHtml(tr("Die Oberfläche von Formwerk lässt sich nicht laden"), tr`Das Laden ist gescheitert (${code}). Formwerk versucht es nicht von selbst noch einmal.`);
// Kurzer Grund eines gescheiterten loadURL (Electron hängt errno und code an den Fehler, z. B. -6 und ERR_FILE_NOT_FOUND)
const ladeCode = (f) => (typeof f?.code === "string" && /^ERR_[A-Z0-9_]+$/.test(f.code) ? f.code : Number.isInteger(f?.errno) ? tr`Fehler ${f.errno}` : tr("Grund unbekannt"));
const lebt = () => !beendet && !!fenster && !fenster.isDestroyed();

// Lädt url ins Fenster (art: „oberflaeche“ | „fehlerseite“). Jeder Auftrag bekommt eine Nummer; es zählt nur der
// jüngste – ein neuerer Auftrag und jeder Absturz des Renderers (render-process-gone) erledigen die älteren. Nach einem
// Absturz erst im nächsten Durchlauf (`spaeter`), nicht mitten in render-process-gone: dort sind die übrigen Beobachter
// des toten Renderers (Fernsteuerung, Chromium selbst) noch nicht durch. Beendet sich die App inzwischen oder ist das
// Fenster zu, wird nichts mehr geladen.
// loadURL liefert ein Versprechen, das scheitern kann. ERR_ABORTED: eine neuere Navigation hat übernommen – nur
// protokollieren. Jeder andere Fehler des jüngsten Auftrags ist endgültig (ladenGescheitert), entschieden erst im
// nächsten Durchlauf: stirbt der Renderer beim Laden, endet das Laden vor render-process-gone – dann entscheidet der
// Absturz (er erledigt diesen Auftrag).
function laden(url, art, { spaeter = false } = {}) {
  const nr = ++neuladen.auftrag;
  const was = art === "fehlerseite" ? tr("Fehlerseite") : tr("Oberfläche");
  const los = () => {
    if (nr !== neuladen.auftrag || !lebt()) return;
    let versprechen;
    try {
      versprechen = Promise.resolve(fenster.loadURL(url));
    } catch (f) {
      versprechen = Promise.reject(f);
    }
    versprechen.catch((f) => {
      protokoll("[fenster]", `${was} nicht geladen:`, String(f?.message ?? f));
      if (f?.errno === -3 || f?.code === "ERR_ABORTED") return;
      setTimeout(() => {
        if (nr === neuladen.auftrag && lebt() && !fenster.webContents?.isCrashed?.()) ladenGescheitert(art, f);
      }, 0);
    });
  };
  if (spaeter) setTimeout(los, 0);
  else los();
}
// Endgültig nicht geladen: statt der Oberfläche die Fehlerseite (bedienbar), statt der Fehlerseite das Hinweisfenster
function ladenGescheitert(art, f) {
  const code = ladeCode(f);
  if (art === "fehlerseite") return void hinweisZeigen(tr`Laden gescheitert, ${code}`);
  protokoll("[fenster]", `Oberfläche lässt sich nicht laden (${code}) – Fehlerseite`);
  neuladen.letzter = { grund: "laden", text: tr("ließ sich nicht laden") };
  fehlerseiteZeigen(ladeSeite(code));
}
function fehlerseiteZeigen(seite, { spaeter = false } = {}) {
  neuladen.lage = "fehlerseite";
  neuladen.bericht = null;
  rahmenStand.rendererWeg = true; // Schließen fragt nicht, der Autosave bleibt
  laden(`data:text/html;charset=utf-8,${encodeURIComponent(seite)}`, "fehlerseite", { spaeter });
}
function oberflaecheWeg(grund) {
  if (grund === "clean-exit" || !lebt()) return;
  const text = ABSTURZ_GRUND[grund] ?? String(grund);
  // Die Fehlerseite selbst ist weg: nicht noch einmal laden – das wäre wieder eine Schleife
  if (neuladen.lage === "fehlerseite" || neuladen.lage === "hinweis") return void hinweisZeigen(text);
  const jetzt = Date.now();
  neuladen.zeiten = neuladen.zeiten.filter((t) => jetzt - t < NEULADEN_FENSTER_MS);
  neuladen.letzter = { grund: String(grund), text };
  if (neuladen.zeiten.length >= NEULADEN_MAX) {
    protokoll("[absturz]", `${neuladen.zeiten.length + 1}. Ausfall in ${NEULADEN_FENSTER_MS / 1000} s – Fehlerseite statt Neuladen`);
    fehlerseiteZeigen(absturzSeite(text, neuladen.zeiten.length + 1), { spaeter: true });
    return;
  }
  neuladen.zeiten.push(jetzt);
  neuladen.lage = "oberflaeche";
  neuladen.bericht = { art: "absturz", ...neuladen.letzter, mal: neuladen.zeiten.length };
  protokoll("[absturz]", `Oberfläche wird neu geladen (${neuladen.zeiten.length}. Mal in ${NEULADEN_FENSTER_MS / 1000} s)`);
  laden(startAdresse(), "oberflaeche", { spaeter: true });
}
function fehlerseiteAktion(aktion) {
  if (aktion === "neu") {
    // Wieder die Oberfläche. Bis sie sich meldet, steht womöglich noch die Fehlerseite da: ihre Auswege gelten so lange
    // weiter, ein zweiter Klick lädt noch einmal. Scheitert das Laden, steht sie wieder da; stirbt die Oberfläche gleich
    // wieder, ebenso (die Zeiten bleiben)
    neuladen.lage = "versuch";
    neuladen.bericht = { art: "absturz", ...neuladen.letzter, mal: neuladen.zeiten.length + 1 };
    laden(startAdresse(), "oberflaeche", { spaeter: true }); // nicht mitten in will-navigate
  } else if (aktion === "protokoll") void protokollZeigen().catch((f) => protokoll("[fehlerseite]", "Protokoll nicht geöffnet:", String(f?.message ?? f)));
  else if (aktion === "beenden") app.quit();
}
// Auch die Fehlerseite geht nicht (zuletzt: Grund in Worten): ein Hinweisfenster des Hauptprozesses. „Protokoll öffnen“
// lässt es danach wieder erscheinen (das Fenster dahinter zeigt nichts mehr), „Beenden“ und Esc beenden die App. Die
// unsichtbare Fern-Instanz zeigt keine Dialoge – dort steht es nur im Protokoll.
async function hinweisZeigen(zuletzt) {
  if (neuladen.lage === "hinweis") return;
  neuladen.lage = "hinweis";
  neuladen.auftrag++; // nichts lädt mehr
  neuladen.bericht = null;
  rahmenStand.rendererWeg = true;
  protokoll("[absturz]", `Auch die Fehlerseite geht nicht (${zuletzt}) – Hinweisfenster mit Protokoll öffnen und Beenden`);
  if (dialogGesperrt()) return;
  const optionen = {
    type: "error",
    title: "Formwerk",
    message: tr("Formwerk kann seine Oberfläche nicht mehr anzeigen"),
    detail: tr`Weder die Oberfläche noch die Fehlerseite lassen sich anzeigen (zuletzt: ${zuletzt}). Deine Arbeit bis zur letzten automatischen Sicherung bleibt erhalten: beim nächsten Start bietet Formwerk sie zum Wiederherstellen an.`,
    buttons: [tr("Protokoll öffnen"), tr("Beenden")],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  for (;;) {
    let wahl;
    try {
      wahl = (await (lebt() ? dialog.showMessageBox(fenster, optionen) : dialog.showMessageBox(optionen))).response;
    } catch (f) {
      protokoll("[absturz]", "Hinweisfenster nicht angezeigt:", String(f?.message ?? f));
      return;
    }
    if (beendet) return;
    if (wahl !== 0) return void app.quit();
    await protokollZeigen().catch((f) => protokoll("[absturz]", "Protokoll nicht geöffnet:", String(f?.message ?? f)));
  }
}
// Hilfe → Protokoll öffnen und die Auswege von Fehlerseite und Hinweisfenster. Im Testmodus (E2E) startet Formwerk kein
// fremdes Programm (wie beim Slicer) – es vermerkt das nur.
async function protokollZeigen() {
  const datei = nutzerDatei("formwerk.log");
  await fs.appendFile(datei, "");
  if (TEST) {
    protokoll("[protokoll]", "Testmodus, nicht geöffnet:", datei);
    return datei;
  }
  const fehler = await shell.openPath(datei);
  if (fehler) throw new Error(fehler);
  return datei;
}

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
      nodeIntegrationInSubFrames: false, // kein Preload in Zellen
      additionalArguments: [...(TEST ? ["--formwerk-test"] : []), ...(TEST && process.env.FORMWERK_WILLKOMMEN === "1" ? ["--formwerk-willkommen"] : []), ...(UNSICHTBAR ? ["--formwerk-unsichtbar"] : []), ...(ohneNativ() ? ["--formwerk-ohne-nativ"] : kernArgument()), ...(OHNE_SANDBOX ? ["--formwerk-ohne-sandbox"] : []), `--formwerk-sprache=${sprache.sprache()}`],
      // Test: Software-WebGL ohne sichtbares Fenster muss trotzdem zeichnen. Fern: siehe FERN oben.
      backgroundThrottling: !(TEST || FERN),
    },
  });
  laden(startAdresse(), "oberflaeche"); // lädt sie endgültig nicht, steht die Fehlerseite da

  // Fehler und Warnungen der Oberfläche landen im Protokoll (~/.config/Formwerk/formwerk.log)
  fenster.webContents.on("console-message", (e, level, message, zeile, quelle) => {
    const stufe = e.level ?? ["verbose", "info", "warning", "error"][level] ?? String(level);
    if (stufe === "warning" || stufe === "error") protokoll(`[${stufe}]`, e.message ?? message, `(${e.sourceId ?? quelle}:${e.lineNumber ?? zeile})`);
  });
  fenster.webContents.on("render-process-gone", (_e, d) => {
    protokoll("[absturz]", d?.reason, ...(d?.exitCode !== undefined ? [`Code ${d.exitCode}`] : []));
    rahmenStand.rendererWeg = true; // Autosave behalten: er ist jetzt die Wiederherstellung
    neuladen.auftrag++; // ein laufender Ladeauftrag ist damit erledigt – was jetzt geladen wird, entscheidet oberflaecheWeg
    oberflaecheWeg(d?.reason); // neu laden (gedrosselt), Fehlerseite oder Hinweisfenster
  });
  // Ungespeichert-Nachfrage (nicht im Test und nicht unsichtbar – dort fragt niemand)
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
    const ziel = String(e?.url ?? url ?? "");
    // Ein Ausweg der Fehlerseite – nur, solange sie steht (auch, während „Noch einmal versuchen“ lädt)
    if (ziel.startsWith(FEHLERSEITE_AKTION)) {
      e.preventDefault();
      if (neuladen.lage === "fehlerseite" || neuladen.lage === "versuch") fehlerseiteAktion(ziel.slice(FEHLERSEITE_AKTION.length));
      return;
    }
    if (!ziel.startsWith("app://bundle/") && !(DEV_URL && ziel.startsWith(DEV_URL))) e.preventDefault();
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
  for (const paket of startdatei.pluginsAusArgv(argv, { gepackt: app.isPackaged })) void pluginRegal?.paketOeffnen(paket, arbeitsordner || undefined);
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
  if (OHNE_SANDBOX) protokoll("[sandbox]", "Formwerk läuft ohne Chromium-Sandbox (--no-sandbox bzw. ELECTRON_DISABLE_SANDBOX, so startet das AppImage auf Systemen ohne Nutzer-Namensräume) – Oberfläche und Plugin-Zellen sind nur durch Electron abgeschottet, nicht durch das Betriebssystem. Abhilfe: Nutzer-Namensräume erlauben (unter Ubuntu ein AppArmor-Profil) oder das Systempaket installieren.");
  kern = require("./kernprozess.cjs")(vonUnsererSeite, protokoll, { ohneNativ: ohneNativ() });
  app.on("before-quit", () => void (beendet = true));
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
  protocol.handle("app", zelle.protokollHandler({ dist: DIST, devUrl: DEV_URL }));
  // Vor dem ersten Fenster: die Wachen gelten für jeden webContents ab seiner Entstehung
  zelle.wachenAufstellen({ app, session, devUrl: DEV_URL });

  ipcMain.on("fenster", (e, aktion) => {
    if (!vonUnsererSeite(e.senderFrame) || !fenster) return;
    if (aktion === "min") fenster.minimize();
    else if (aktion === "max") fenster.isMaximized() ? fenster.unmaximize() : fenster.maximize();
    else if (aktion === "zu") fenster.close();
    else if (aktion === "vollbild") fenster.setFullScreen(!fenster.isFullScreen()); // Ansicht → Vollbild
  });

  ipcMain.handle("oeffnen", async (e, art) => {
    pruefen(e);
    if (TEST) return null; // E2E öffnet Dateien über die Test-Schnittstelle, nie über einen Dialog
    dialogErlauben();
    const filter = art === "step" ? [{ name: "STEP", extensions: ["step", "stp"] }] : [{ name: tr("Formwerk-Projekt (3MF)"), extensions: ["3mf"] }];
    const r = await dialog.showOpenDialog(fenster, { properties: ["openFile"], filters: filter, defaultPath: app.getPath("documents") });
    if (r.canceled || !r.filePaths[0]) return null;
    const pfad = r.filePaths[0];
    return { name: path.basename(pfad), pfad, daten: new Uint8Array(await fs.readFile(pfad)) };
  });

  // Datei mit Endungen wählen bzw. per Pfad lesen (Bild-Relief). Nur Bild-Endungen, höchstens LESE_MAX Byte;
  // ein getippter oder ferngesteuerter Pfad geht durch dieselbe Prüfung wie die Fern-Methoden (fern/pfade.cjs: absolut
  // oder ~/, kein Symlink, keine Gerätedatei, nicht in Sitzung/Kern-Repros).
  const LESE_ENDUNGEN = [".png", ".jpg", ".jpeg", ".webp", ".svg"]; // .svg: Stempel-Kontur (0.95)
  const LESE_MAX = 64 * 1024 * 1024;
  const leseEndungen = (roh) => {
    const erlaubt = (Array.isArray(roh) ? roh : []).filter((x) => typeof x === "string").map((x) => x.toLowerCase()).filter((x) => LESE_ENDUNGEN.includes(x));
    if (!erlaubt.length) throw new Error(tr`Endungen nicht erlaubt – möglich: ${LESE_ENDUNGEN.join(", ")}`);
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
      filters: [{ name: tr("Bilder"), extensions: erlaubt.map((x) => x.slice(1)) }],
      defaultPath: app.getPath("pictures"),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const pfad = r.filePaths[0];
    if (!erlaubt.includes(path.extname(pfad).toLowerCase())) throw new Error(tr`${path.basename(pfad)}: erlaubt sind ${erlaubt.join(", ")}`);
    if ((await fs.stat(pfad)).size > LESE_MAX) throw new Error(tr`${path.basename(pfad)} ist größer als ${LESE_MAX / 1024 / 1024} MB`);
    return { name: path.basename(pfad), pfad, daten: new Uint8Array(await fs.readFile(pfad)) };
  });
  ipcMain.handle("datei-lesen", async (e, roh, endungen) => {
    pruefen(e);
    const { dateiLesen, pfadPruefen } = require("./fern/pfade.cjs");
    const gesperrt = gesperrtFuerProjekte();
    const g = pfadPruefen(roh, { endungen: leseEndungen(endungen), art: "lesen", maxBytes: LESE_MAX, gesperrt });
    const daten = await dateiLesen(g.pfad, { maxBytes: LESE_MAX });
    return { name: path.basename(g.pfad), pfad: g.pfad, daten: new Uint8Array(daten) };
  });

  // Weitere Dateien eines Exports: dieselben Prüfungen wie „speichern“ (speicherZiel unten) – absolut, ohne Steuerzeichen,
  // nur Exportformate (die Seite soll hierüber keine Skripte, Autostart-Einträge … anlegen können), nie in Formwerks
  // eigene Ordner oder unter /proc, /sys, /dev, und der geprüfte echte Ordner bleibt derselbe bis zum Einsetzen
  ipcMain.handle("speichern-neu", async (e, pfad, daten) => {
    pruefen(e);
    const ziel = speicherZiel(pfad, EXPORT_ENDUNGEN);
    await ordnerUnveraendert(ziel);
    return require("./export-speichern.cjs").speichernNeu(ziel, Buffer.from(daten), { vorEinsetzen: () => ordnerUnveraendert(ziel) });
  });

  // „speichern“ schreibt Projekte und Exporte, sonst nichts – auch wenn die Oberfläche einmal fallen sollte, legt sie
  // hierüber kein Skript, keinen Autostart-Eintrag und kein Shell-Profil an. Ein fester Pfad (das geöffnete Projekt, ein
  // Relief neben ihm) braucht eine Projekt- oder Exportendung. Nur über den Dialog gehen auch der Kollisionsbericht
  // (.txt) und die JSON-Stückliste.
  // Nie in Formwerks eigene Ordner (jeder Platz des Kern-Journals, Absturz-Berichte, Autosave – dort entscheidet nur der
  // Nutzer im Startfenster) und nie unter /proc, /sys, /dev. Verweise auf die Datei selbst ersetzt das Schreiben, statt
  // ihnen zu folgen (atomar.cjs); ein Verweis auf einen Ordner zählt mit seinem Ziel, und geschrieben wird in genau den
  // geprüften echten Ordner.
  const { ENDUNGEN: PFAD_ENDUNGEN, IMMER_GESPERRT } = require("./fern/pfade.cjs");
  const SPEICHER_ENDUNGEN = new Set(PFAD_ENDUNGEN.export);
  const DIALOG_ENDUNGEN = new Set([...SPEICHER_ENDUNGEN, ".txt"]);
  const fsSync = require("node:fs");
  const echt = (p) => {
    try {
      return fsSync.realpathSync.native(p);
    } catch {
      return path.resolve(p); // fehlt der Ordner, meldet es das Schreiben
    }
  };
  const darin = (p, ordner) => {
    const r = path.relative(ordner, p);
    return r === "" || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
  };
  // Abgewiesen wird mit Grund und Eintrag im Protokoll – ein Versuch, so etwas zu schreiben, soll sich nachlesen lassen
  const abgewiesen = (text) => (protokoll("[speichern]", "abgewiesen:", text), new Error(text));
  const gibtEsSchon = (ziel) => abgewiesen(tr`„${path.basename(ziel)}“ gibt es schon – im Dialog mit Endung wählen, um sie zu ersetzen. Nichts gespeichert.`);
  // → der echte Zielpfad: der Elternordner ohne Verweise, darin der Name (ein Verweis an dieser Stelle wird ersetzt)
  function speicherZiel(roh, endungen) {
    if (typeof roh !== "string") throw abgewiesen(tr("Absoluter Speicherpfad erforderlich"));
    // Ein Zeilenumbruch fälschte Protokollzeilen, NUL schneidet in Systemaufrufen ab (wie fern/pfade.cjs) – der Pfad
    // selbst kommt darum nicht in die Meldung
    if (/[\u0000-\u001f\u007f]/.test(roh)) throw abgewiesen(tr("Pfad enthält Steuerzeichen (etwa einen Zeilenumbruch) – nichts gespeichert"));
    if (!path.isAbsolute(roh)) throw abgewiesen(tr("Absoluter Speicherpfad erforderlich"));
    const ziel = path.resolve(roh);
    const name = path.basename(ziel);
    const nicht = (grund) => abgewiesen(tr`„${name}“ wurde nicht gespeichert: ${grund}.`);
    const endung = path.extname(name).toLowerCase();
    if (!endungen.has(endung)) throw nicht(tr`Formwerk speichert hier nur Projekte und Exporte (${[...endungen].join(", ")})${endung ? tr` – nicht ${endung}` : tr(" – der Name hat keine Endung")}`);
    const wirklich = path.join(echt(path.dirname(ziel)), name);
    const liegtIn = (orte) => orte.some((g) => darin(ziel, path.resolve(g)) || darin(wirklich, echt(g)));
    if (liegtIn(IMMER_GESPERRT)) throw nicht(tr("unter /proc, /sys und /dev speichert Formwerk nichts"));
    if (liegtIn(gesperrtFuerProjekte())) throw nicht(tr("der Ordner gehört Formwerk selbst (Kern-Sitzung, Absturz-Berichte, Autosave)"));
    return wirklich;
  }
  // Node kennt kein openat(): der geprüfte Ordner muss vor dem Schreiben und unmittelbar vor dem Einsetzen noch derselbe
  // echte Pfad sein – sonst hat ihn jemand dazwischen gegen einen Verweis getauscht (wie fern/pfade.cjs). Fehlt er, sagt
  // es der Fehler selbst („den Ordner gibt es nicht (mehr)“).
  async function ordnerUnveraendert(ziel) {
    const ordner = path.dirname(ziel);
    if ((await fs.realpath(ordner)) !== ordner) throw new Error(tr`der Ordner ${ordner} wurde während des Speicherns gegen einen Verweis getauscht`);
  }

  ipcMain.handle("speichern", async (e, vorschlag, daten, pfad, sicherungen) => {
    pruefen(e);
    let ziel = typeof pfad === "string" && pfad ? speicherZiel(pfad, SPEICHER_ENDUNGEN) : null;
    let neu = false; // Name im Dialog ergänzt: nur als neue Datei
    const name = path.basename(String(vorschlag));
    const dialogEndungen = name === "stueckliste.json" ? new Set([".json"]) : DIALOG_ENDUNGEN;
    // Testmodus: nie ein Dialog (E2E läuft ohne Bildschirm) – stattdessen in den Test-Nutzerordner
    if (!ziel && TEST) ziel = speicherZiel(nutzerDatei(name), dialogEndungen);
    if (!ziel) {
      // Der Dialog schlägt nur einen Namen vor, unter dem auch gespeichert würde
      speicherZiel(path.join(app.getPath("documents"), name), dialogEndungen);
      dialogErlauben(); // mit festem Pfad (projekt.speichern/export.datei per Fern) gibt es keinen Dialog
      const endung = path.extname(name).toLowerCase();
      const r = await dialog.showSaveDialog(fenster, {
        defaultPath: path.join(app.getPath("documents"), name),
        filters: [{ name: endung.slice(1).toUpperCase(), extensions: [endung.slice(1)] }],
      });
      if (r.canceled || !r.filePath) return null;
      // Keine erlaubte Endung getippt – keine, ein Punkt im Namen („Halter v1.2“, „0.4mm“), eine fremde: die vorgeschlagene
      // kommt dazu (ein Punkt am Ende fällt weg). Nach diesem Namen hat der Dialog nicht gefragt, also nie über eine
      // vorhandene Datei: nachsehen – und weil sie bis zum Einsetzen noch entstehen kann (zweites Speichern,
      // Sync-Dienst), exklusiv einsetzen
      neu = !dialogEndungen.has(path.extname(r.filePath).toLowerCase());
      ziel = speicherZiel(neu ? r.filePath.replace(/\.+$/, "") + endung : r.filePath, dialogEndungen);
      if (neu && fsSync.lstatSync(ziel, { throwIfNoEntry: false })) throw gibtEsSchon(ziel);
    }
    // Atomar und durchgeschrieben (atomar.cjs): ein Absturz oder Stromausfall lässt die Datei ganz alt oder ganz neu
    // zurück; scheitert das Schreiben (voller Datenträger, keine Rechte), bleibt die bisherige unversehrt.
    let sicherung = null;
    try {
      await ordnerUnveraendert(ziel);
      await atomar.atomarSchreiben(ziel, Buffer.from(daten), {
        exklusiv: neu,
        // Sicherungskopien nur für Projekte (plattform.ts projektDaten), Exporte nicht – erst, wenn die neue
        // Datei vollständig bereitliegt (sicherungen.cjs); eine neue Datei hat keine Vorgängerin
        vorEinsetzen: async () => {
          await ordnerUnveraendert(ziel);
          if (!neu) sicherung = await sicherungenAnlegen(ziel, sicherungen);
          await ordnerUnveraendert(ziel);
        },
      });
    } catch (f) {
      if (neu && f?.code === "EEXIST" && f?.atomar?.stufe === "einsetzen") throw gibtEsSchon(ziel);
      protokoll("[speichern]", ziel, String(f?.message ?? f));
      throw new Error(await atomar.schreibMeldung(ziel, f));
    }
    // Gespeichert, aber die Sicherungskopie ist nicht gelungen: die Oberfläche meldet es hinter „Gespeichert: …“
    return sicherung?.art === "fehler" ? { pfad: ziel, warnung: sicherung.text } : ziel;
  });

  // ── App-Rahmen: Sicherungskopien, Autosave-Sitzung, Zuletzt geöffnet, Protokoll ─────────────────────────
  // Sicherungskopien wie Blenders .blend1: vor dem Überschreiben bleibt die bisherige Datei als „name (Sicherung 1).3mf“,
  // ältere rücken eins weiter (höchstens 10). Erst nachdem die neue Datei vollständig geschrieben ist (oben).
  const sicherungenAnlegen = (ziel, roh) => require("./sicherungen.cjs").sicherungenAnlegen(ziel, roh, protokoll);

  // Autosave der Oberfläche 2.0 (sitzung.cjs): userData/autosave/{projekt.3mf, info.json}. Liegt er noch da, wenn sich
  // eine Oberfläche meldet, ist die letzte Sitzung abgestürzt: er wandert nach userData/autosave-vorher/<nr>/ und wird
  // im Startfenster angeboten. Dort ersetzt ihn kein neuer Autosave – weg räumt ihn erst die Entscheidung des Nutzers
  // (Wiederherstellen oder Verwerfen). Den Autosave der laufenden Sitzung räumt die Oberfläche selbst weg: sobald
  // alles gespeichert ist und beim bewussten Beenden.
  const sitzung = require("./sitzung.cjs").sitzungsAblage({ ordner: app.getPath("userData"), protokoll });
  // Reste früherer Abstürze (Temp-Dateien von atomar.cjs) in den eigenen Ordnern; anderswo räumt das nächste Schreiben
  for (const o of [app.getPath("userData"), nutzerDatei("autosave"), nutzerDatei("rezepte"), nutzerDatei("an-slicer")]) {
    void atomar.resteAufraeumen(o).then((weg) => weg.length && protokoll("[aufräumen]", `${weg.length} Temp-Datei(en) eines früheren Absturzes in ${o} entfernt`));
  }
  // Rezept-Regal: <userData>/rezepte/<id>.json – projektübergreifende Vorlagen (electron/rezepte-regal.cjs)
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
  // `marke` aus sitzung-lesen bzw. der letzten Entscheidung: mit einer veralteten (ein Autosave, der vor dem
  // Wiederherstellen begann; eine Oberfläche vor dem Neuladen) schreibt bzw. löscht die Ablage nichts und wirft
  ipcMain.handle("sitzung-schreiben", async (e, daten, info, marke) => {
    pruefen(e);
    try {
      await sitzung.schreiben(Buffer.from(daten), info, marke);
    } catch (f) {
      protokoll("[sitzung]", "Autosave nicht geschrieben:", String(f?.message ?? f));
      throw new Error(atomar.fehlerGrund(f)); // die Oberfläche meldet „Automatische Sicherung fehlgeschlagen: …“
    }
  });
  // { marke, angebot } – angebot: { daten, info | null, kennung, zeit, datei, weitere } der jüngsten wartenden
  // Wiederherstellung oder null. Die Ablage wirft hier nie (was sich nicht beiseitelegen lässt, bleibt liegen)
  ipcMain.handle("sitzung-lesen", async (e) => {
    pruefen(e);
    try {
      return await sitzung.lesen();
    } catch (f) {
      protokoll("[sitzung]", "Wiederherstellung nicht lesbar:", String(f?.message ?? f));
      return null;
    }
  });
  ipcMain.handle("sitzung-loeschen", async (e, marke) => {
    pruefen(e);
    try {
      await sitzung.loeschen(marke);
    } catch (f) {
      protokoll("[sitzung]", "Autosave nicht gelöscht:", String(f?.message ?? f));
      throw new Error(atomar.fehlerGrund(f));
    }
  });
  // Entscheidung über eine wartende Wiederherstellung („wiederherstellen“ | „verwerfen“) → { marke, angebot, warnung? }
  // mit der nächsten wartenden. Scheitert sie, wartet die Sicherung weiter – der Grund in Worten geht an die Oberfläche
  ipcMain.handle("sitzung-entscheiden", async (e, kennung, wahl) => {
    pruefen(e);
    try {
      return await sitzung.entscheiden(kennung, wahl);
    } catch (f) {
      protokoll("[sitzung]", "Entscheidung nicht ausgeführt:", String(f?.message ?? f));
      throw new Error(atomar.fehlerGrund(f));
    }
  });
  // Zuletzt geöffnet: ein Projekt per Pfad lesen – nur .3mf, gleiche Pfadprüfung wie die Fernsteuerung
  ipcMain.handle("projekt-lesen-pfad", async (e, roh) => {
    pruefen(e);
    const { dateiLesen, pfadPruefen } = require("./fern/pfade.cjs");
    const gesperrt = gesperrtFuerProjekte();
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
  // Sprache (Einstellungen → Allgemein): Stand lesen, Wahl speichern (gilt nach dem Neustart), neu starten. Der
  // Neustart schließt das Fenster auf dem üblichen Weg – mit der Nachfrage bei ungespeicherten Änderungen.
  ipcMain.handle("sprache-stand", (e) => {
    pruefen(e);
    return sprache.stand();
  });
  ipcMain.handle("sprache-waehlen", (e, wahl) => {
    pruefen(e);
    return sprache.wahlSetzen(String(wahl));
  });
  // Neu gestartet wird erst, wenn die App wirklich beendet (will-quit) – bricht der Nutzer die Nachfrage zu
  // Ungespeichertem ab, meldet die Oberfläche das (schliessen-abgebrochen), und der Neustart entfällt. Mehrfaches
  // Klicken plant ihn nur einmal.
  let neustartBeimBeenden = false;
  app.on("will-quit", () => {
    if (!neustartBeimBeenden) return;
    neustartBeimBeenden = false;
    const args = require("./updater.cjs").neustartArgs(process.argv);
    app.relaunch({ ...(process.env.APPIMAGE && { execPath: process.env.APPIMAGE }), args });
  });
  ipcMain.on("schliessen-abgebrochen", (e) => {
    if (vonUnsererSeite(e.senderFrame)) neustartBeimBeenden = false;
  });
  ipcMain.handle("app-neustart", (e) => {
    pruefen(e);
    if (TEST) return { ok: true };
    neustartBeimBeenden = true;
    if (fenster && !fenster.isDestroyed()) fenster.close();
    return { ok: true };
  });
  ipcMain.handle("protokoll-oeffnen", async (e) => {
    pruefen(e);
    return protokollZeigen();
  });
  // „Mit eingebautem Rechner weiterarbeiten“ – der Hauptprozess merkt sich das für diese Sitzung,
  // beendet den Kern-Host (kernprozess.cjs) und lädt die Oberfläche neu. Sie nimmt dann den WASM-Kern (Adresse mit
  // ?rechner=eingebaut, preload.cjs), ihr Start bietet den Autosave an (sitzung.cjs). Nur der Hauptrahmen der eigenen Seite.
  ipcMain.on("kern-eingebaut", (e) => {
    if (!vonUnsererSeite(e.senderFrame) || e.senderFrame !== e.sender?.mainFrame || !fenster || fenster.isDestroyed()) return;
    if (!eingebaut) {
      eingebaut = true;
      kern?.eingebautNehmen();
    }
    rahmenStand.rendererWeg = true; // bis die neue Oberfläche sich meldet: Schließen fragt nicht, der Autosave bleibt
    neuladen.bericht = { art: "eingebaut" };
    laden(startAdresse(), "oberflaeche");
  });
  // Warum die Oberfläche neu geladen wurde ({ art: "absturz", grund, text, mal } | { art: "eingebaut" } | null) –
  // einmal abholen. Wer fragt, ist die neue Oberfläche: ab jetzt beantwortet sie die Nachfrage beim Schließen wieder.
  ipcMain.handle("oberflaeche-neu-geladen", async (e) => {
    pruefen(e);
    rahmenStand.rendererWeg = false;
    rahmenStand.ungespeichert = false; // meldet die neue Oberfläche selbst
    if (neuladen.lage === "versuch") neuladen.lage = "oberflaeche"; // „Noch einmal versuchen“ ist gelungen: die Fehlerseite ist weg
    const b = neuladen.bericht;
    neuladen.bericht = null;
    return b;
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
    await atomar.atomarSchreiben(nutzerDatei("autosave.json"), String(json));
  });

  ipcMain.handle("autosave-lesen", async (e) => {
    pruefen(e);
    try {
      return await fs.readFile(nutzerDatei("autosave.json"), "utf8");
    } catch {
      return null;
    }
  });

  // Das eigene Programm („eigen“) wählt der Nutzer im Dateidialog des Hauptprozesses; der Pfad liegt nur hier (slicer.json) –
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
    await atomar.atomarSchreiben(datei, Buffer.from(daten)); // der Slicer sieht nie eine halbe Datei
    const wahl = { wahl: String(einstellung?.wahl ?? ""), pfad: await eigenerSlicer() };
    if (TEST) return tr`Testmodus, nicht gestartet: ${datei}`; // E2E: nie einen echten Slicer öffnen
    return slicer.slicerStarten(datei, wahl, { protokoll, oeffnen: (d) => shell.openPath(d) });
  });
  // Einstellungen: was „Im Slicer öffnen“ starten würde (Name und Ort) oder null
  ipcMain.handle("slicer-finden", async (e, wahl) => {
    pruefen(e);
    return slicer.slicerFinden(String(wahl ?? ""), await eigenerSlicer());
  });
  ipcMain.handle("slicer-eigen-waehlen", async (e) => {
    pruefen(e);
    const r = await dialog.showOpenDialog(fenster, { title: tr("Slicer-Programm wählen"), properties: ["openFile"], defaultPath: app.getPath("home") });
    const p = r.canceled ? "" : (r.filePaths[0] ?? "");
    if (!p) return null;
    if (!slicer.pfadGueltig(p)) throw new Error(tr`${p} ist keine ausführbare Datei`);
    await atomar.atomarSchreiben(nutzerDatei("slicer.json"), JSON.stringify({ pfad: p }));
    return slicer.slicerFinden("eigen", p);
  });

  // ── Import aller Formate: Dateiwahl mit Filtern, OpenSCAD im Hauptprozess ─────────────────────────────────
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
    filters.push({ name: tr("Alle Dateien"), extensions: ["*"] });
    const r = await dialog.showOpenDialog(fenster, { title: tr("Importieren"), properties: ["openFile", "multiSelections"], filters, defaultPath: app.getPath("documents") });
    if (r.canceled || !r.filePaths.length) return null;
    const aus = [];
    for (const pfad of r.filePaths.slice(0, 100)) {
      try {
        const st = await fs.stat(pfad);
        if (!st.isFile()) throw new Error(tr("keine normale Datei"));
        if (st.size > IMPORT_MAX) throw new Error(tr`größer als ${IMPORT_MAX / 1024 / 1024} MB`);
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
      pfad = pfadPruefen(a.pfad, { endungen: [".scad"], art: "lesen", maxBytes: 8 * 1024 * 1024, gesperrt: gesperrtFuerProjekte() }).pfad;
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
  require("./schriften.cjs").schriftenAnmelden({ ipcMain, dialog, app, fenster: () => fenster, pruefen, dialogErlauben, TEST, gesperrt: gesperrtFuerProjekte() });
  // Auto-Updater (0.96): Versionsordner absuchen, Paket gegen SHA256SUMS und pacman -Qip prüfen, pkexec pacman nur nach
  // nativem Bestätigungsdialog – electron/updater.cjs. Neustart danach über das normale Schließen (fragt bei Ungespeichertem).
  require("./updater.cjs").updaterAnmelden({ ipcMain, app, shell, dialog, fenster: () => fenster, pruefen, dialogErlauben, protokoll, TEST, nutzerDatei, umgebung: UMGEBUNG, neustarten: () => fenster && !fenster.isDestroyed() && fenster.close() });

  // Plugin-Regal (docs/plugins.md#verteilen): mitgelieferte (extraResources) und ~/Formwerk/Plugins, .fwplugin – electron/plugin-regal.cjs
  pluginRegal = require("./plugin-regal.cjs").regalAnmelden({
    ipcMain, dialog, app, shell, fenster: () => fenster, pruefen, dialogErlauben, protokoll, TEST, UNSICHTBAR, nutzerDatei, umgebung: UMGEBUNG, ohneSandbox: OHNE_SANDBOX,
    mitgeliefertOrdner: app.isPackaged ? path.join(process.resourcesPath, "plugins") : path.join(__dirname, "..", "plugins"),
  });

  fensterOeffnen();
  for (const paket of START_PAKETE) void pluginRegal.paketOeffnen(paket, START.cwd);
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && fensterOeffnen());
}

if (ERSTE_INSTANZ) {
  app.on("second-instance", nachVorn);
  app.whenReady().then(hochfahren);
}

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
