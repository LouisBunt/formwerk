// Abgestürzte Oberfläche und eingebauter Rechner im Hauptprozess ohne echtes Electron –
// main.cjs und kernprozess.cjs laufen wie in scripts/hauptprozess-test.mjs gegen ein nachgebautes „electron“-Modul mit
// Fenster-Ersatz. Geprüft:
//   render-process-gone   lädt die Oberfläche neu (höchstens 3-mal in 60 s), danach eine Fehlerseite mit Auswegen statt
//                         einer Schleife; clean-exit, Beenden und ein zerstörtes Fenster laden nicht neu; der Autosave
//                         bleibt (Schließen fragt nicht), bis die neue Oberfläche sich meldet; sie holt den Grund einmal ab
//   Fehlerseite           Protokoll öffnen, Noch einmal versuchen, Beenden – nur, solange sie steht (auch, während
//                         „Noch einmal versuchen“ lädt); im Testmodus öffnet „Protokoll öffnen“ kein fremdes Programm
//   Laden scheitert       endgültig (beim Start, nach einem Absturz, nach „Noch einmal versuchen“): die Fehlerseite, bedienbar;
//                         ERR_ABORTED (eine neuere Navigation) zählt nicht, und stirbt der Renderer beim Laden, entscheidet
//                         der Absturz
//   Hinweisfenster        geht auch die Fehlerseite nicht (ihr Renderer stirbt, sie lädt nicht): dialog.showMessageBox mit
//                         Protokoll öffnen (danach wieder) und Beenden – nie ein Fenster ohne Ausweg
//   kern-eingebaut        beendet den Kern-Host, startet keinen neuen, kein Port, lädt mit ?rechner=eingebaut (auch nach
//                         einem Absturz der Oberfläche)
//   preload.cjs           reicht kern-zustand als Nachricht an die Seite (in der Reihenfolge mit Port und Absturz), bietet
//                         kernNeustart, kernZustandAnfordern, kernEingebaut, oberflaecheNeuGeladen; ?rechner=eingebaut
//                         heißt formwerkOhneNativ
//   node scripts/renderer-absturz-test.mjs
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const MAIN = require.resolve("../electron/main.cjs");
const KERN = require.resolve("../electron/kernprozess.cjs");
const PRELOAD = require.resolve("../electron/preload.cjs");

// require("electron") liefert die jeweils aktuelle Attrappe
let electron = null;
const laden = Module._load;
Module._load = function (anfrage, ...rest) {
  return anfrage === "electron" ? electron : laden.call(this, anfrage, ...rest);
};
// Das native Addon gilt als vorhanden (sonst startet kernprozess.cjs keinen Kern-Host); keine Kennung daneben
const fsModul = require("node:fs");
const gibtEs = fsModul.existsSync;
fsModul.existsSync = (p) => (typeof p === "string" && p.endsWith("formwerk_native.node")) || gibtEs(p);
const liesEcht = fsModul.readFileSync;
fsModul.readFileSync = (p, ...rest) => {
  if (typeof p === "string" && p.endsWith("formwerk_native.node.kennung.json")) throw Object.assign(new Error("ENOENT (Attrappe)"), { code: "ENOENT" });
  return liesEcht(p, ...rest);
};

let n = 0;
// --nur=<Teil des Testnamens>: nur diese Fälle (einen einzelnen Fall nachprüfen)
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name, f) => {
  if (nur && !name.includes(nur)) return;
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};
const HAENGESCHUTZ = 60_000;
const warten = (bedingung, was = "Bedingung") => new Promise((ok, fehler) => {
  const ende = Date.now() + HAENGESCHUTZ;
  const pruefen = () => bedingung() ? ok() : Date.now() > ende ? fehler(new Error(`${was}: nach ${HAENGESCHUTZ / 1000} s nicht eingetreten (Hängeschutz)`)) : setTimeout(pruefen, 5);
  pruefen();
});
const durchlauf = () => new Promise((r) => setTimeout(r, 5));
const ordner = [];
process.on("exit", () => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const neuerOrdner = () => { const o = mkdtempSync(join(tmpdir(), "formwerk-absturz-")); ordner.push(o); return o; };

// Wie Electron: loadURL scheitert mit errno und code des Netz-Fehlers (ERR_ABORTED = -3: eine neuere Navigation hat
// übernommen). danachWeg: der Renderer stirbt beim Laden – Chromium meldet erst das Ende des Ladens, dann im selben Zug
// render-process-gone (hier: setImmediate, also vor dem nächsten Zeitgeber-Durchlauf)
const ladefehler = (code, errno, mehr = {}) => Object.assign(new Error(`${code} (${errno}) loading '…' (Attrappe)`), { errno, code, ...mehr });

// ── Attrappe (wie hauptprozess-test.mjs, dazu Fenster-Ereignisse, Laden mit Ergebnis, shell.openPath, Hinweisfenster) ──
// ladeFehler(url, fenster) → Fehler für dieses Laden oder nichts
function attrappe({ nutzer, ladeFehler: ersterLadeFehler = null }) {
  const aufrufe = [];
  let beendet;
  const quit = new Promise((ok) => (beendet = ok));
  const ereignisse = new EventEmitter();
  let bereit;
  const fenster = [];
  const forks = [];
  const geoeffnet = [];
  // dialog.showMessageBox: { fenster, optionen, antwort(knopf) } – die Antwort gibt der Test
  const hinweise = [];
  let ladeFehler = ersterLadeFehler;
  class BrowserWindow {
    constructor(optionen) {
      this.optionen = optionen;
      this.zerstoert = false;
      this.urls = [];
      this.hoerer = {};
      const rahmen = { parent: null };
      Object.defineProperty(rahmen, "url", { get: () => this.urls.at(-1) ?? "" });
      const wc = {
        hoerer: {}, gesendet: [], ports: [], mainFrame: rahmen,
        on(name, f) { (wc.hoerer[name] ??= []).push(f); },
        isDestroyed: () => this.zerstoert,
        send(...a) { wc.gesendet.push(a); },
        postMessage(...a) { wc.ports.push(a); },
        setWindowOpenHandler(f) { wc.fensterOeffnen = f; },
        setWebRTCIPHandlingPolicy() {},
      };
      this.webContents = wc;
      ereignisse.emit("web-contents-created", {}, wc);
      fenster.push(this);
    }
    loadURL(url) {
      this.urls.push(url);
      const f = ladeFehler?.(url, this);
      if (!f) return Promise.resolve();
      if (f.danachWeg) setImmediate(() => { for (const h of this.webContents.hoerer["render-process-gone"] ?? []) h({}, { reason: f.danachWeg }); });
      return Promise.reject(f);
    }
    on(name, f) { (this.hoerer[name] ??= []).push(f); }
    isDestroyed() { return this.zerstoert; }
    close() { this.log = "close"; }
    static getAllWindows() { return fenster.filter((f) => !f.zerstoert); }
  }
  const pfade = { userData: nutzer };
  const app = {
    isPackaged: false,
    setPath(name, wert) { pfade[name] = wert; },
    getPath(name) { return pfade[name] ?? nutzer; },
    requestSingleInstanceLock() { return true; },
    quit() { aufrufe.push("quit"); beendet(); },
    whenReady() { return new Promise((ok) => (bereit = ok)); },
    on(name, f) { ereignisse.on(name, f); return app; },
    emit: (name, ...a) => ereignisse.emit(name, ...a),
  };
  const utilityProcess = {
    fork(modul, args) {
      const kind = new EventEmitter();
      kind.pid = 910000 + forks.length;
      kind.postMessage = () => {};
      kind.getoetet = false;
      kind.kill = () => (kind.getoetet = true, setTimeout(() => kind.emit("exit", 0), 0), true);
      forks.push({ modul, args, kind });
      return kind;
    },
  };
  const sitzung = { webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, on() {} };
  const angemeldet = { ipc: {}, ipcOn: {} };
  electron = {
    app, BrowserWindow, utilityProcess,
    dialog: {
      showMessageBox(...args) {
        return new Promise((ok) => hinweise.push({ fenster: args.length > 1 ? args[0] : null, optionen: args.at(-1), antwort: (knopf) => ok({ response: knopf, checkboxChecked: false }) }));
      },
    },
    net: {},
    shell: { openExternal() {}, async openPath(p) { geoeffnet.push(p); return ""; } },
    session: { defaultSession: sitzung },
    ipcMain: { on(name, f) { angemeldet.ipcOn[name] = f; }, handle(name, f) { angemeldet.ipc[name] = f; } },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    MessageChannelMain: class { constructor() { this.port1 = { seite: 1 }; this.port2 = { seite: 2 }; } },
  };
  return { app, aufrufe, fenster, forks, quit, angemeldet, geoeffnet, hinweise, scheitern: (f) => void (ladeFehler = f), bereitMachen: () => bereit?.() };
}

// optionen.ladeFehler: wie scheitern(), schon für das erste Laden · optionen.test: Testmodus (FORMWERK_TEST=1 mit eigenem Ordner)
async function mainStarten(env = {}, { ladeFehler = null, test = false } = {}) {
  const alt = { ...process.env };
  for (const k of ["FORMWERK_TEST", "FORMWERK_NUTZERDATEN", "FORMWERK_UI", "VITE_DEV_SERVER_URL", "FORMWERK_OHNE_NATIV", "FORMWERK_PLUGINS", "FORMWERK_DIST"]) delete process.env[k];
  const nutzer = neuerOrdner();
  Object.assign(process.env, { FORMWERK_FERN: "0" }, test && { FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nutzer }, env); // ohne Fernsteuerung: kein Socket
  delete require.cache[MAIN];
  delete require.cache[KERN];
  const a = attrappe({ nutzer, ladeFehler });
  try {
    require(MAIN);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in alt)) delete process.env[k];
    Object.assign(process.env, alt);
  }
  a.bereitMachen();
  await new Promise((r) => setImmediate(r));
  const f = a.fenster[0];
  const wc = f.webContents;
  // Die eigene Seite (Hauptrahmen auf app://bundle), wie sie IPC schickt
  const eigen = { senderFrame: wc.mainFrame, sender: wc };
  const log = () => (existsSync(join(nutzer, "formwerk.log")) ? readFileSync(join(nutzer, "formwerk.log"), "utf8") : "");
  return {
    ...a, nutzer, f, wc, eigen, log,
    // main.cjs lädt erst im nächsten Durchlauf neu (nicht mitten in render-process-gone) – den abwarten
    weg: async (reason, exitCode) => {
      for (const h of wc.hoerer["render-process-gone"]) h({}, { reason, ...(exitCode !== undefined && { exitCode }) });
      await durchlauf();
    },
    navigieren(url) {
      let verhindert = false;
      for (const h of wc.hoerer["will-navigate"]) h({ url, preventDefault: () => (verhindert = true) }, url);
      return verhindert;
    },
    schliessen() {
      let verhindert = false;
      for (const h of f.hoerer.close ?? []) h({ preventDefault: () => (verhindert = true) });
      return verhindert;
    },
    neuGeladen: () => a.angemeldet.ipc["oberflaeche-neu-geladen"](eigen),
  };
}
async function beenden(a) {
  a.app.emit("before-quit", { preventDefault() {} });
  await Promise.race([a.quit, new Promise((_, nein) => setTimeout(() => nein(new Error("app.quit nicht gerufen (Hängeschutz)")), HAENGESCHUTZ))]);
}
const START = "app://bundle/formwerk2.html";
const fehlerseite = (url) => (url.startsWith("data:text/html;charset=utf-8,") ? decodeURIComponent(url.slice("data:text/html;charset=utf-8,".length)) : null);
const AKTION = "https://formwerk.invalid/fehlerseite/";

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════
await test("Absturz der Oberfläche: das Fenster lädt sie neu, Protokoll mit Grund; Schließen fragt nicht (der Autosave bleibt), bis die neue Oberfläche sich meldet – sie holt den Grund genau einmal ab", async () => {
  const a = await mainStarten();
  assert.deepEqual(a.f.urls, [START]);
  // ungespeichert: Schließen fragt (die Oberfläche antwortet)
  a.angemeldet.ipcOn.ungespeichert(a.eigen, true);
  assert.equal(a.schliessen(), true, "vorher: Nachfrage");
  a.angemeldet.ipcOn["schliessen-gesehen"](a.eigen);
  // neu geladen wird im nächsten Durchlauf, nicht mitten im Ereignis
  for (const h of a.wc.hoerer["render-process-gone"]) h({}, { reason: "crashed", exitCode: 139 });
  assert.deepEqual(a.f.urls, [START], "nicht mitten in render-process-gone");
  await durchlauf();
  assert.deepEqual(a.f.urls, [START, START], "neu geladen");
  assert.equal(a.schliessen(), false, "Oberfläche weg: Schließen ohne Nachfrage, der Autosave bleibt liegen");
  await warten(() => /Oberfläche wird neu geladen \(1\. Mal in 60 s\)/.test(a.log()), "Protokoll");
  assert.match(a.log(), /\[absturz\] crashed Code 139/);
  // die neue Oberfläche meldet sich: Grund einmal, danach nichts mehr; Schließen fragt wieder, sobald sie „ungespeichert“ sagt
  assert.deepEqual(await a.neuGeladen(), { art: "absturz", grund: "crashed", text: "abgestürzt", mal: 1 });
  assert.equal(await a.neuGeladen(), null);
  assert.equal(a.schliessen(), false, "nichts ungespeichert");
  a.angemeldet.ipcOn.ungespeichert(a.eigen, true);
  assert.equal(a.schliessen(), true, "die neue Oberfläche antwortet wieder");
  a.angemeldet.ipcOn["schliessen-gesehen"](a.eigen);
  // Grund in Worten, unbekannter Grund wie gemeldet
  await a.weg("oom");
  assert.equal((await a.neuGeladen()).text, "zu wenig Arbeitsspeicher");
  // bricht eine neuere Navigation das Laden ab (ERR_ABORTED), steht es im Protokoll – kein unbehandelter Fehler, und
  // es ist kein endgültiger Fehler: keine Fehlerseite (die neuere Navigation zählt)
  a.scheitern(() => ladefehler("ERR_ABORTED", -3));
  await a.weg("neu-und-unbekannt");
  assert.deepEqual(await a.neuGeladen(), { art: "absturz", grund: "neu-und-unbekannt", text: "neu-und-unbekannt", mal: 3 });
  await warten(() => /\[fenster\] Oberfläche nicht geladen: ERR_ABORTED/.test(a.log()), "Ladefehler im Protokoll");
  await durchlauf();
  assert.deepEqual(a.f.urls, [START, START, START, START], "abgebrochen ist nicht endgültig: keine Fehlerseite");
  a.scheitern(null);
  // nur die eigene Seite fragt
  await assert.rejects(async () => a.angemeldet.ipc["oberflaeche-neu-geladen"]({ senderFrame: { url: "app://zelle-vase/zelle.html", parent: a.wc.mainFrame } }), /fremder Seite/);
  await beenden(a);
});

await test("Drossel: höchstens 3-mal Neuladen in 60 s – der 4. Absturz bringt die Fehlerseite (keine Schleife), auch sie lädt nicht von selbst neu; nach 60 s wieder Neuladen", async () => {
  const echt = Date.now;
  let versatz = 0;
  Date.now = () => echt() + versatz;
  try {
    const a = await mainStarten();
    for (let i = 1; i <= 3; i++) {
      await a.weg("crashed");
      versatz += 5_000;
    }
    assert.deepEqual(a.f.urls, [START, START, START, START], "drei Mal neu geladen");
    await a.weg("crashed"); // der 4. in 60 s
    assert.equal(a.f.urls.length, 5);
    const seite = fehlerseite(a.f.urls.at(-1));
    assert.ok(seite, `Fehlerseite statt Oberfläche: ${a.f.urls.at(-1).slice(0, 60)}`);
    assert.match(seite, /<h1>Die Oberfläche von Formwerk stürzt immer wieder ab<\/h1>/);
    assert.match(seite, /in kurzer Zeit 4-mal ausgefallen, zuletzt: abgestürzt/);
    assert.match(seite, /beim nächsten Start bietet Formwerk sie zum Wiederherstellen an/);
    for (const [aktion, text] of [["neu", "Noch einmal versuchen"], ["protokoll", "Protokoll öffnen"], ["beenden", "Beenden"]]) assert.match(seite, new RegExp(`<a[^>]*href="${AKTION}${aktion}">${text}</a>`), aktion);
    assert.doesNotMatch(seite, /<script/i, "kein Skript auf der Fehlerseite");
    await assert.rejects(a.neuGeladen(), /fremder Seite/, "die Fehlerseite (data:) spricht nicht mit dem Hauptprozess");
    await warten(() => /5\. Ausfall|4\. Ausfall in 60 s – Fehlerseite statt Neuladen/.test(a.log()), "Protokoll");
    // (stirbt die Fehlerseite selbst: Hinweisfenster statt Neuladen – eigener Test unten)
    // Protokoll öffnen: abgefangen, öffnet formwerk.log
    assert.equal(a.navigieren(`${AKTION}protokoll`), true);
    await warten(() => a.geoeffnet.length === 1, "Protokoll geöffnet");
    assert.equal(a.geoeffnet[0], join(a.nutzer, "formwerk.log"));
    assert.equal(a.navigieren(`${AKTION}unbekannt`), true, "Unbekanntes: abgefangen, nichts getan");
    assert.equal(a.f.urls.length, 5);
    // fremde Ziele bleiben gesperrt, die eigene Seite erlaubt
    assert.equal(a.navigieren("https://example.com/"), true);
    assert.equal(a.navigieren(`${START}?x=1`), false);
    // Noch einmal versuchen: die Oberfläche lädt; stirbt sie gleich wieder, steht die Fehlerseite sofort da
    assert.equal(a.navigieren(`${AKTION}neu`), true);
    await durchlauf(); // geladen wird nach will-navigate, nicht mittendrin
    assert.equal(a.f.urls.at(-1), START);
    assert.deepEqual(await a.neuGeladen(), { art: "absturz", grund: "crashed", text: "abgestürzt", mal: 4 });
    assert.equal(a.navigieren(`${AKTION}protokoll`), true, "Oberfläche: der Verweis tut nichts");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(a.geoeffnet.length, 1);
    await a.weg("crashed");
    assert.ok(fehlerseite(a.f.urls.at(-1)), "gleich wieder die Fehlerseite");
    // nach 60 s ohne Ausfall: wieder Neuladen
    versatz += 61_000;
    assert.equal(a.navigieren(`${AKTION}neu`), true);
    await durchlauf();
    await a.weg("crashed");
    assert.equal(a.f.urls.at(-1), START, "nach einer Minute: neu geladen statt Fehlerseite");
    assert.equal((await a.neuGeladen()).mal, 1);
    await beenden(a);
  } finally {
    Date.now = echt;
  }
});

await test("Fehlerseite „Beenden“ beendet die App; clean-exit, Beenden und ein zerstörtes Fenster laden nicht neu", async () => {
  const a = await mainStarten();
  await a.weg("clean-exit");
  assert.deepEqual(a.f.urls, [START], "clean-exit: nicht neu laden");
  await warten(() => /\[absturz\] clean-exit/.test(a.log()), "clean-exit im Protokoll");
  for (let i = 0; i < 4; i++) await a.weg("crashed");
  assert.ok(fehlerseite(a.f.urls.at(-1)));
  assert.equal(a.navigieren(`${AKTION}beenden`), true);
  await a.quit;
  assert.deepEqual(a.aufrufe, ["quit"]);
  await beenden(a);
  const b = await mainStarten();
  b.app.emit("before-quit", { preventDefault() {} });
  await b.weg("crashed");
  assert.deepEqual(b.f.urls, [START], "beim Beenden: nicht neu laden");
  await b.quit;
  const c = await mainStarten();
  c.f.zerstoert = true;
  await c.weg("crashed");
  assert.deepEqual(c.f.urls, [START], "Fenster zerstört: nichts zu laden");
  // zwischen Absturz und Neuladen: App beendet bzw. Fenster zu – dann nichts mehr laden
  const d = await mainStarten();
  for (const h of d.wc.hoerer["render-process-gone"]) h({}, { reason: "crashed" });
  d.app.emit("before-quit", { preventDefault() {} });
  await durchlauf();
  assert.deepEqual(d.f.urls, [START], "inzwischen beendet: nicht neu laden");
  await d.quit;
  const e = await mainStarten();
  for (const h of e.wc.hoerer["render-process-gone"]) h({}, { reason: "crashed" });
  e.f.zerstoert = true;
  await durchlauf();
  assert.deepEqual(e.f.urls, [START], "inzwischen zu: nicht neu laden");
  await beenden(c);
  await beenden(e);
});

await test("Laden scheitert endgültig (Start, nach Absturz, nach „Noch einmal versuchen“): die Fehlerseite steht bedienbar da; scheitert auch sie oder stirbt ihr Renderer, fragt das Hinweisfenster – Protokoll öffnen (und wieder), Beenden", async () => {
  const nichtGefunden = (url) => (url === START ? ladefehler("ERR_FILE_NOT_FOUND", -6) : null);
  // Beim Start: statt der leeren Ansicht die Fehlerseite, mit dem Grund
  const a = await mainStarten({}, { ladeFehler: nichtGefunden });
  await warten(() => a.f.urls.length === 2, "Fehlerseite statt Oberfläche");
  assert.equal(a.f.urls[0], START);
  assert.match(fehlerseite(a.f.urls[1]), /<h1>Die Oberfläche von Formwerk lässt sich nicht laden<\/h1>/);
  assert.match(fehlerseite(a.f.urls[1]), /Das Laden ist gescheitert \(ERR_FILE_NOT_FOUND\)/);
  await warten(() => /Oberfläche lässt sich nicht laden \(ERR_FILE_NOT_FOUND\) – Fehlerseite/.test(a.log()), "Protokoll");
  // „Noch einmal versuchen“, das Laden scheitert wieder: wieder die Fehlerseite, und ihre Auswege gelten weiter
  assert.equal(a.navigieren(`${AKTION}neu`), true);
  await warten(() => a.f.urls.length === 4, "wieder die Fehlerseite");
  assert.equal(a.f.urls[2], START);
  assert.ok(fehlerseite(a.f.urls[3]), "Fehlerseite statt leerer Ansicht");
  assert.equal(a.navigieren(`${AKTION}protokoll`), true);
  await warten(() => a.geoeffnet.length === 1, "Protokoll geöffnet");
  assert.equal(a.hinweise.length, 0, "die Fehlerseite lädt: kein Hinweisfenster");
  // das Laden gelingt: die Oberfläche steht, sie holt den Grund ab
  a.scheitern(null);
  assert.equal(a.navigieren(`${AKTION}neu`), true);
  await durchlauf();
  assert.equal(a.f.urls.at(-1), START);
  assert.deepEqual(await a.neuGeladen(), { art: "absturz", grund: "laden", text: "ließ sich nicht laden", mal: 1 });
  await beenden(a);

  // Nach einem Absturz: das Neuladen scheitert
  const b = await mainStarten();
  b.scheitern(nichtGefunden);
  await b.weg("crashed");
  await warten(() => b.f.urls.length === 3, "Fehlerseite nach dem Absturz");
  assert.equal(b.f.urls[1], START);
  assert.match(fehlerseite(b.f.urls[2]), /lässt sich nicht laden/);
  await beenden(b);

  // Stirbt der Renderer beim Laden, entscheidet der Absturz (kein „Ladefehler“): nach dem dritten Neuladen die Absturz-Seite
  const c = await mainStarten({}, { ladeFehler: (url) => (url === START ? ladefehler("ERR_FAILED", -2, { danachWeg: "crashed" }) : null) });
  await warten(() => c.f.urls.length === 5 && fehlerseite(c.f.urls.at(-1)), "Absturz-Seite");
  assert.deepEqual(c.f.urls.slice(0, 4), [START, START, START, START]);
  assert.match(fehlerseite(c.f.urls.at(-1)), /stürzt immer wieder ab/);
  assert.equal(c.hinweise.length, 0);
  await beenden(c);

  // Auch die Fehlerseite lädt nicht: ein Hinweisfenster des Hauptprozesses, nie ein Fenster ohne Ausweg
  const d = await mainStarten({}, { ladeFehler: () => ladefehler("ERR_FAILED", -2) });
  await warten(() => d.hinweise.length === 1, "Hinweisfenster");
  assert.equal(d.f.urls.length, 2, "Oberfläche und Fehlerseite, mehr nicht");
  assert.equal(d.hinweise[0].fenster, d.f);
  assert.deepEqual(d.hinweise[0].optionen.buttons, ["Protokoll öffnen", "Beenden"]);
  assert.match(d.hinweise[0].optionen.message, /kann seine Oberfläche nicht mehr anzeigen/);
  assert.match(d.hinweise[0].optionen.detail, /zuletzt: Laden gescheitert, ERR_FAILED/);
  assert.match(d.log(), /Auch die Fehlerseite geht nicht \(Laden gescheitert, ERR_FAILED\)/);
  assert.equal(d.navigieren(`${AKTION}neu`), true);
  await durchlauf();
  assert.equal(d.f.urls.length, 2, "im Hinweisfenster lädt nichts mehr");
  // „Protokoll öffnen“, danach fragt es wieder
  d.hinweise[0].antwort(0);
  await warten(() => d.geoeffnet.length === 1 && d.hinweise.length === 2, "Protokoll geöffnet, Hinweisfenster wieder da");
  assert.equal(d.geoeffnet[0], join(d.nutzer, "formwerk.log"));
  assert.deepEqual(d.aufrufe, []);
  // „Beenden“ beendet die App
  d.hinweise[1].antwort(1);
  await d.quit;
  assert.deepEqual(d.aufrufe, ["quit"]);
  await beenden(d);

  // Stirbt der Renderer der Fehlerseite selbst, ebenso (kein Neuladen in einer Schleife)
  const e = await mainStarten();
  for (let i = 0; i < 4; i++) await e.weg("crashed");
  assert.ok(fehlerseite(e.f.urls.at(-1)));
  const anzahl = e.f.urls.length;
  await e.weg("crashed");
  await warten(() => e.hinweise.length === 1, "Hinweisfenster nach dem Absturz der Fehlerseite");
  assert.equal(e.f.urls.length, anzahl, "nichts wird neu geladen");
  e.hinweise[0].antwort(1); // Esc / „Beenden“
  await e.quit;
  await beenden(e);
});

await test("kern-eingebaut: der Kern-Host endet und kommt nicht wieder, kein Port, kein Neustart; die Oberfläche lädt mit ?rechner=eingebaut (auch nach ihrem Absturz) und holt „eingebaut“ ab", async () => {
  const a = await mainStarten();
  const host = a.forks[0].kind;
  host.emit("message", { bereit: true, wiederhergestellt: 0, verloren: [], journalVerloren: false });
  a.angemeldet.ipcOn["kern-port-anfordern"](a.eigen);
  assert.equal(a.wc.ports.length, 1, "vorher: Port");
  // aus einem Unterrahmen (Zelle): nichts
  a.angemeldet.ipcOn["kern-eingebaut"]({ senderFrame: { url: START, parent: a.wc.mainFrame }, sender: a.wc });
  assert.equal(host.getoetet, false);
  a.angemeldet.ipcOn["kern-eingebaut"](a.eigen);
  assert.equal(host.getoetet, true, "der Host endet");
  assert.equal(a.f.urls.at(-1), `${START}?rechner=eingebaut`);
  await new Promise((r) => setTimeout(r, 400)); // länger als jede Neustart-Drossel bis hierher
  assert.equal(a.forks.length, 1, "kein neuer Host");
  assert.deepEqual([a.app.formwerkKern.eingebaut, a.app.formwerkKern.zustand, a.app.formwerkKern.neustart()], [true, "aus", false]);
  a.angemeldet.ipcOn["kern-neustart"](a.eigen);
  assert.equal(a.forks.length, 1, "„Neu starten“ startet keinen nativen Kern mehr");
  a.angemeldet.ipcOn["kern-port-anfordern"](a.eigen);
  assert.equal(a.wc.ports.length, 1, "kein Port mehr");
  assert.ok(!a.wc.gesendet.some(([k]) => k === "kern-abgestuerzt"), "das gewollte Ende ist kein Absturz für die Oberfläche");
  assert.deepEqual(await a.neuGeladen(), { art: "eingebaut" });
  await warten(() => /für diese Sitzung der eingebaute Rechner/.test(a.log()) && /\[kern beendet\] 0 – eingebauter Rechner gewählt/.test(a.log()), "Protokoll");
  // zweimal gewählt: nur neu laden; Absturz der Oberfläche: wieder mit eingebautem Rechner
  a.angemeldet.ipcOn["kern-eingebaut"](a.eigen);
  assert.equal(a.f.urls.filter((u) => u.endsWith("?rechner=eingebaut")).length, 2);
  await a.weg("crashed");
  assert.equal(a.f.urls.at(-1), `${START}?rechner=eingebaut`);
  await beenden(a);
});

await test("Kern neu starten (gewollt) meldet der Oberfläche „startet“ – der Fehlstart-Zähler beginnt neu", async () => {
  const a = await mainStarten();
  a.angemeldet.ipcOn["kern-zustand-anfordern"](a.eigen);
  a.forks[0].kind.emit("message", { bereit: true });
  a.angemeldet.ipcOn["kern-neustart"](a.eigen);
  await warten(() => a.forks.length === 2, "neuer Host");
  const zustaende = a.wc.gesendet.filter(([k]) => k === "kern-zustand").map(([, d]) => d.zustand);
  assert.deepEqual(zustaende, ["startet", "bereit", "startet"]);
  await beenden(a);
});

// ── preload.cjs ──────────────────────────────────────────────────────────────────────────────────────────────────
function preloadLaden({ suche = "", argv = [] } = {}) {
  const welt = {};
  const gesendet = [];
  const hoerer = {};
  const gepostet = [];
  electron = {
    contextBridge: { exposeInMainWorld: (name, wert) => void (welt[name] = wert) },
    ipcRenderer: {
      send: (...a) => void gesendet.push(a),
      invoke: (...a) => (gesendet.push(a), Promise.resolve({ art: "eingebaut" })),
      on: (kanal, f) => void (hoerer[kanal] = f),
      removeAllListeners() {},
    },
    webFrame: { setZoomFactor() {} },
    webUtils: { getPathForFile: () => "" },
  };
  const fenster = { location: { origin: "app://bundle", search: suche }, postMessage: (...a) => void gepostet.push(a), addEventListener() {} };
  fenster.top = fenster;
  const altArgv = process.argv;
  globalThis.window = fenster; // bleibt: die Hörer des Preloads posten später an dieses Fenster (die Preload-Tests kommen zuletzt)
  process.argv = [...altArgv, ...argv];
  try {
    delete require.cache[PRELOAD];
    require(PRELOAD);
  } finally {
    process.argv = altArgv;
  }
  return { welt, gesendet, hoerer, gepostet };
}

await test("preload.cjs: kern-zustand kommt als Nachricht an die Seite – nach dem Port, in Empfangsreihenfolge; kernNeustart, kernZustandAnfordern, kernEingebaut, oberflaecheNeuGeladen gehen an den Hauptprozess", async () => {
  const p = preloadLaden();
  const f = p.welt.formwerk;
  f.kernNeustart();
  f.kernZustandAnfordern();
  f.kernEingebaut();
  assert.deepEqual(await f.oberflaecheNeuGeladen(), { art: "eingebaut" });
  assert.deepEqual(p.gesendet, [["kern-neustart"], ["kern-zustand-anfordern"], ["kern-eingebaut"], ["oberflaeche-neu-geladen"]]);
  const port = { name: "port" };
  p.hoerer["kern-port"]({ ports: [port] }, { generation: 2, verloren: [5], journalVerloren: false });
  p.hoerer["kern-zustand"]({}, { zustand: "bereit", generation: 2, fehlstarts: 0, formwerkKern: "fremd" });
  p.hoerer["kern-abgestuerzt"]({}, { code: 1 });
  assert.deepEqual(p.gepostet, [
    [{ formwerkKern: "port", generation: 2, verloren: [5], journalVerloren: false }, "app://bundle", [port]],
    [{ zustand: "bereit", generation: 2, fehlstarts: 0, formwerkKern: "zustand" }, "app://bundle"],
    [{ formwerkKern: "abgestuerzt" }, "app://bundle"],
  ]);
  assert.equal(p.welt.formwerkOhneNativ, process.platform === "win32" ? true : undefined, "mit nativem Kern");
});

await test("preload.cjs: ?rechner=eingebaut heißt formwerkOhneNativ (der Renderer nimmt gleich den WASM-Kern), ohne die Kennung des nativen Baus", async () => {
  const kennung = "--formwerk-kern=0123456789ab";
  const mit = preloadLaden({ argv: [kennung] });
  assert.equal(mit.welt.formwerkKernKennung, "0123456789ab");
  const eingebaut = preloadLaden({ suche: "?rechner=eingebaut", argv: [kennung] });
  assert.equal(eingebaut.welt.formwerkOhneNativ, true);
  assert.equal(eingebaut.welt.formwerkKernKennung, undefined);
  assert.equal(preloadLaden({ suche: "?rechner=nativ" }).welt.formwerkOhneNativ, process.platform === "win32" ? true : undefined);
  assert.equal(preloadLaden({ argv: ["--formwerk-ohne-nativ"] }).welt.formwerkOhneNativ, true, "wie bisher: Argument");
});

console.log(`renderer-absturz-test: ${n}/${n} grün`);
process.exit(0); // Hauptprozess-Attrappen halten sonst Zeitgeber offen
