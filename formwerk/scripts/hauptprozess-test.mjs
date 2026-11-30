// Hauptprozess-Härtung ohne echtes Electron: main.cjs und kernprozess.cjs laufen gegen ein nachgebautes
// „electron“-Modul. Geprüft: Einzelinstanz-Sperre nach setPath, Startseite 2.0/0.1, Hintergrund-Drosselung,
// zweiter Start holt das Fenster nach vorn (und meldet/protokolliert das), Sitzungsordner gehören genau einem
// Prozess – auch neben einer laufenden Version ohne Sperre (unter Linux an --user-data-dir erkannt).
// Dazu die Zelle (zelle.cjs): app://-Handler (Hosts, Header, Pfade) und die Wachen (Netz, Rechte, Rahmen, Fenster).
// Und die Dateien: Speichern atomar mit Sicherungskopien per hartem Link, Schreibfehler mit klarer
// Meldung und unversehrter Datei, Autosave und wartende Wiederherstellungen (sitzung.cjs) über Abstürze hinweg.
// Das echte Zusammenspiel (Chromium-Sperre, Kern-Journal) prüft e2e/einzelinstanz.spec.ts, den Absturz e2e/absturz.spec.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { zipSync } from "fflate";

const require = createRequire(import.meta.url);
const MAIN = require.resolve("../electron/main.cjs");
const KERN = require.resolve("../electron/kernprozess.cjs");

// require("electron") liefert in beiden Dateien die jeweils aktuelle Attrappe
let electron = null;
const laden = Module._load;
Module._load = function (anfrage, ...rest) {
  return anfrage === "electron" ? electron : laden.call(this, anfrage, ...rest);
};

let n = 0;
// --nur=<Teil des Testnamens>: nur diese Fälle (einen einzelnen Fall nachprüfen)
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name, f) => (nur && !name.includes(nur) ? undefined : (await f(), n++, console.log(`✓ ${name}`)));
// Bereitschaft abwarten statt fester Zeit (Restpunkt 0.8): früher galt hier 2 s. Keiner dieser Tests prüft eine Dauer –
// sie warten auf einen Zustand (Kern-Host beendet, Protokollzeile geschrieben, fremder Prozess gestartet bzw. bereit,
// Kern neu gestartet). Unter Last (Spiele, Speicherdruck: ein neuer Node-Prozess lädt sein Binary von der Platte,
// appendFile wartet auf I/O) dauert das Sekunden, ohne dass etwas falsch ist. Der Hängeschutz greift nur, wenn der
// Zustand nie eintritt – dann mit Grund statt endlosem Hängen; er ist keine Zeitanforderung.
const HAENGESCHUTZ = 120_000;
const warten = (bedingung, was = "Bedingung") => new Promise((ok, fehler) => {
  const ende = Date.now() + HAENGESCHUTZ;
  const pruefen = () => bedingung() ? ok() : Date.now() > ende ? fehler(new Error(`${was}: nach ${HAENGESCHUTZ / 1000} s nicht eingetreten (Hängeschutz)`)) : setTimeout(pruefen, 5);
  pruefen();
});
const ordner = [];
process.on("exit", () => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); }); // auch nach Fehlschlag
const neuerOrdner = (praefix = "formwerk-p5-") => { const o = mkdtempSync(join(tmpdir(), praefix)); ordner.push(o); return o; };
const lesen = (datei) => JSON.parse(readFileSync(datei, "utf8"));

// ── Attrappe ──────────────────────────────────────────────────────────────────────────────────────
// Ohne gebautes natives Addon (CI, test:ci) startet kernprozess.cjs keinen Kern-Host – die Sitzungs- und
// Neustart-Prüfungen fänden dann keinen Fork. Die Attrappe lädt das Addon nie; hier gilt es als vorhanden.
const fsModul = require("node:fs");
const gibtEs = fsModul.existsSync;
fsModul.existsSync = (p) => (typeof p === "string" && p.endsWith("formwerk_native.node")) || gibtEs(p);
// Die Kennung neben dem Addon (native/kern2/kennung.mjs) bestimmt der Test: null = keine Begleitdatei – sonst hinge
// das Fenster-Argument --formwerk-kern davon ab, ob auf diesem Rechner gerade ein gestempelter Bau liegt
let kennungInhalt = null;
const liesEcht = fsModul.readFileSync;
fsModul.readFileSync = (p, ...rest) => {
  if (typeof p === "string" && p.endsWith("formwerk_native.node.kennung.json")) {
    if (kennungInhalt === null) throw Object.assign(new Error("ENOENT (Attrappe)"), { code: "ENOENT" });
    return kennungInhalt;
  }
  return liesEcht(p, ...rest);
};

// lastMs: der nachgebaute Kern-Host braucht so lange zum Beenden (Last nachstellen) · schalter: Chromium-Schalter der
// Befehlszeile (app.commandLine), etwa „no-sandbox“
function attrappe({ nutzer, sperreFrei = true, lastMs = 0, gepackt = false, schalter = [] }) {
  const aufrufe = [];
  let beendet;
  const quit = new Promise((ok) => (beendet = ok));
  const ereignisse = new EventEmitter();
  let bereit;
  const fenster = [];
  const forks = [];
  class BrowserWindow {
    constructor(optionen) {
      this.optionen = optionen;
      this.minimiert = false;
      this.zerstoert = false;
      this.log = [];
      // Wie Electron: der webContents entsteht mit dem Fenster und wird gemeldet, bevor main.cjs ihn einrichtet
      const wc = {
        hoerer: {}, laedt: false, gesendet: [],
        on(name, f) { (wc.hoerer[name] ??= []).push(f); },
        removeListener(name, f) { wc.hoerer[name] = (wc.hoerer[name] ?? []).filter((x) => x !== f); },
        isLoading() { return wc.laedt; },
        isLoadingMainFrame() { return wc.laedt; },
        send(...a) { wc.gesendet.push(a); },
        setWindowOpenHandler(f) { wc.fensterOeffnen = f; },
        setWebRTCIPHandlingPolicy(p) { wc.webrtc = p; },
      };
      this.webContents = wc;
      ereignisse.emit("web-contents-created", {}, wc);
      fenster.push(this);
    }
    loadURL(url) { this.url = url; }
    isDestroyed() { return this.zerstoert; }
    isMinimized() { return this.minimiert; }
    restore() { this.minimiert = false; this.log.push("restore"); }
    show() { this.log.push("show"); }
    focus() { this.log.push("focus"); }
    close() { this.log.push("close"); }
    static getAllWindows() { return fenster.filter((f) => !f.zerstoert); }
  }
  const pfade = { userData: nutzer };
  const app = {
    isPackaged: gepackt,
    commandLine: { hasSwitch: (name) => schalter.includes(name) },
    setPath(name, wert) { aufrufe.push(`setPath:${name}`); pfade[name] = wert; },
    getPath(name) { return pfade[name] ?? nutzer; },
    requestSingleInstanceLock() { aufrufe.push("lock"); return sperreFrei; },
    quit() { aufrufe.push("quit"); beendet(); },
    relaunch(o) { aufrufe.push(`relaunch:${JSON.stringify(o?.args ?? [])}`); },
    whenReady() { aufrufe.push("whenReady"); return new Promise((ok) => (bereit = ok)); },
    on(name, f) { ereignisse.on(name, f); return app; },
    emit: (name, ...a) => ereignisse.emit(name, ...a),
  };
  const utilityProcess = {
    fork(modul, args) {
      const kind = new EventEmitter();
      kind.pid = 900000 + forks.length;
      kind.postMessage = () => {};
      kind.kill = () => (setTimeout(() => kind.emit("exit", 0), lastMs), true);
      forks.push({ modul, args, kind });
      return kind;
    },
  };
  // Sitzung, Protokoll und IPC merken sich, was main.cjs anmeldet – die Zellen-Tests rufen es auf
  const sitzung = { hoerer: {}, anfragen: [], webRequest: { onBeforeRequest(f) { sitzung.anfragen.push(f); } }, setPermissionRequestHandler(f) { sitzung.rechtAnfrage = f; }, setPermissionCheckHandler(f) { sitzung.rechtPruefung = f; }, setDevicePermissionHandler(f) { sitzung.geraet = f; }, on(name, f) { (sitzung.hoerer[name] ??= []).push(f); } };
  const angemeldet = { protokoll: {}, ipc: {}, ipcOn: {} };
  const extern = [];
  electron = {
    app, BrowserWindow, utilityProcess,
    dialog: {}, net: {}, shell: { openExternal(url) { extern.push(url); } },
    session: { defaultSession: sitzung },
    ipcMain: { on(name, f) { angemeldet.ipcOn[name] = f; }, handle(name, f) { angemeldet.ipc[name] = f; } },
    protocol: { registerSchemesAsPrivileged() {}, handle(schema, f) { angemeldet.protokoll[schema] = f; } },
    MessageChannelMain: class { constructor() { this.port1 = { seite: 1 }; this.port2 = { seite: 2 }; } },
  };
  return { app, aufrufe, fenster, forks, quit, sitzung, angemeldet, extern, bereitMachen: () => bereit?.() };
}

// main.cjs liest die Umgebung beim Laden – je Fall frisch laden
// optionen.argv: process.argv beim Laden (Projekt bzw. Plugin-Paket aus der Befehlszeile)
// Fenster-Argumente ohne die Sprache (1.3: immer dabei, eigener Test unten)
const fensterArgs = (a) => a.fenster[0].optionen.webPreferences.additionalArguments.filter((x) => !x.startsWith("--formwerk-sprache="));
async function mainStarten(env, { argv, ...optionen } = {}) {
  const alt = { ...process.env };
  const altArgv = process.argv;
  // FORMWERK_OHNE_NATIV (test:ci setzt es) schaltete hier den Kern-Host ab – die Attrappe braucht ihn
  for (const k of ["FORMWERK_TEST", "FORMWERK_NUTZERDATEN", "FORMWERK_UI", "FORMWERK_FERN", "VITE_DEV_SERVER_URL", "FORMWERK_OHNE_NATIV", "FORMWERK_PLUGINS", "ELECTRON_DISABLE_SANDBOX"]) delete process.env[k];
  Object.assign(process.env, env);
  delete require.cache[MAIN];
  delete require.cache[KERN];
  const a = attrappe({ nutzer: neuerOrdner(), ...optionen });
  try {
    if (argv) process.argv = argv;
    require(MAIN);
  } finally {
    process.argv = altArgv;
    for (const k of Object.keys(process.env)) if (!(k in alt)) delete process.env[k];
    Object.assign(process.env, alt);
  }
  a.bereitMachen();
  await new Promise((r) => setImmediate(r));
  return a;
}

// Sitzung beenden wie Electron: before-quit, Kern-Ende abwarten, dann quit – auf das Ereignis quit warten, keine Zeit
async function beenden(a) {
  a.app.emit("before-quit", { preventDefault() {} });
  let uhr;
  await Promise.race([a.quit, new Promise((_, nein) => (uhr = setTimeout(() => nein(new Error(`app.quit nach ${HAENGESCHUTZ / 1000} s nicht gerufen (Hängeschutz)`)), HAENGESCHUTZ)))]);
  clearTimeout(uhr);
}

// ── main.cjs ──────────────────────────────────────────────────────────────────────────────────────
await test("Testmodus: setPath vor der Einzelinstanz-Sperre, dann erst whenReady", async () => {
  const test = neuerOrdner();
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: test });
  assert.deepEqual(a.aufrufe.filter((x) => x !== "quit"), ["setPath:userData", "lock", "whenReady"]);
  assert.equal(a.app.getPath("userData"), test);
  assert.equal(a.forks[0].args[1], join(test, "sitzung"), "Kern-Sitzung im Test-Nutzerordner");
  assert.equal(a.fenster.length, 1);
  assert.equal(a.fenster[0].url, "app://bundle/formwerk2.html");
  assert.equal(a.fenster[0].optionen.webPreferences.backgroundThrottling, false);
  assert.deepEqual(fensterArgs(a), ["--formwerk-test"]);
  assert.ok(a.fenster[0].optionen.webPreferences.additionalArguments.includes("--formwerk-sprache=de"), "Testmodus: das Fenster bekommt Deutsch mit");
  await beenden(a);
});

await test("Kern-Kennung: das Fenster bekommt die ersten 12 Zeichen der Bau-Kennung – nur mit nativem Kern und lesbarer Begleitdatei", async () => {
  const kennung = "0123456789abcdef".repeat(4);
  try {
    kennungInhalt = JSON.stringify({ kennung });
    const a = await mainStarten({});
    assert.deepEqual(fensterArgs(a), ["--formwerk-kern=0123456789ab"]);
    await beenden(a);
    const ohne = await mainStarten({ FORMWERK_OHNE_NATIV: "1" });
    assert.deepEqual(fensterArgs(ohne), ["--formwerk-ohne-nativ"], "WASM-Kern: keine Kennung");
    await beenden(ohne);
    for (const murks of ["{", JSON.stringify({ kennung: "kurz" }), JSON.stringify({ kennung: 5 }), JSON.stringify({ kennung: `${kennung}"; x` })]) {
      kennungInhalt = murks;
      const m = await mainStarten({});
      assert.deepEqual(fensterArgs(m), [], `unlesbare Begleitdatei: ${murks.slice(0, 20)}`);
      await beenden(m);
    }
  } finally {
    kennungInhalt = null;
  }
});

await test("Ohne Chromium-Sandbox gestartet (--no-sandbox wie vom AppImage ohne Nutzer-Namensräume, oder ELECTRON_DISABLE_SANDBOX): ein Eintrag im Protokoll und das Fenster-Argument für Hilfe → Über – mit Sandbox nichts davon", async () => {
  const mit = await mainStarten({});
  assert.deepEqual(fensterArgs(mit), [], "mit Sandbox");
  await beenden(mit);
  for (const [env, schalter] of [[{}, ["no-sandbox"]], [{ ELECTRON_DISABLE_SANDBOX: "1" }, []]]) {
    const a = await mainStarten(env, { schalter });
    assert.deepEqual(fensterArgs(a), ["--formwerk-ohne-sandbox"], JSON.stringify(env));
    const log = join(a.app.getPath("userData"), "formwerk.log");
    await warten(() => existsSync(log) && readFileSync(log, "utf8").includes("[sandbox]"), "Eintrag im Protokoll");
    assert.match(readFileSync(log, "utf8"), /\[sandbox\] Formwerk läuft ohne Chromium-Sandbox/);
    await beenden(a);
  }
});

await test("Normalbetrieb: Startseite 2.0, Fernsteuerung an → keine Hintergrund-Drosselung", async () => {
  const a = await mainStarten({});
  assert.deepEqual(a.aufrufe, ["lock", "whenReady"]);
  assert.equal(a.fenster[0].url, "app://bundle/formwerk2.html");
  assert.equal(a.fenster[0].optionen.webPreferences.backgroundThrottling, false);
  assert.deepEqual(fensterArgs(a), []);
  await beenden(a);
});

await test("FORMWERK_FERN=0 drosselt wieder; FORMWERK_UI=1 lädt trotzdem 2.0 (die 0.1 ist gelöscht)", async () => {
  const a = await mainStarten({ FORMWERK_FERN: "0", FORMWERK_UI: "1" });
  assert.equal(a.fenster[0].url, "app://bundle/formwerk2.html");
  assert.equal(a.fenster[0].optionen.webPreferences.backgroundThrottling, true);
  await beenden(a);
  const b = await mainStarten({ FORMWERK_FERN: "0", FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: neuerOrdner() });
  assert.equal(b.fenster[0].optionen.webPreferences.backgroundThrottling, false, "Test zeichnet immer");
  await beenden(b);
  const c = await mainStarten({ FORMWERK_UI: "2" });
  assert.equal(c.fenster[0].url, "app://bundle/formwerk2.html");
  await beenden(c);
});

await test("Entwicklung (Vite): Startseite relativ zum Dev-Server", async () => {
  const a = await mainStarten({ VITE_DEV_SERVER_URL: "http://localhost:5173/" });
  assert.equal(a.fenster[0].url, "http://localhost:5173/formwerk2.html");
  await beenden(a);
  const b = await mainStarten({ VITE_DEV_SERVER_URL: "http://localhost:5173/", FORMWERK_UI: "1" });
  assert.equal(b.fenster[0].url, "http://localhost:5173/formwerk2.html", "keine alte Seite mehr");
  await beenden(b);
});

await test("Zweite Instanz: beendet sich, ohne Kern, Fenster oder Sitzungsordner anzufassen – mit Hinweis auf stderr", async () => {
  const fehlerAusgabe = [];
  const vorher = console.error;
  console.error = (...t) => fehlerAusgabe.push(t.join(" "));
  let a;
  try {
    a = await mainStarten({}, { sperreFrei: false });
  } finally {
    console.error = vorher;
  }
  assert.deepEqual(a.aufrufe, ["lock", "quit"]);
  assert.equal(fehlerAusgabe.length, 1, "genau eine Zeile statt stillem Exit 0");
  assert.match(fehlerAusgabe[0], /läuft bereits/);
  assert.ok(fehlerAusgabe[0].includes(a.app.getPath("userData")), "nennt den Nutzerordner der Sperre");
  assert.equal(a.fenster.length, 0);
  assert.equal(a.forks.length, 0);
  assert.equal(a.app.emit("second-instance"), false, "kein second-instance-Empfänger");
  assert.equal(existsSync(join(a.app.getPath("userData"), "sitzung")), false);
});

await test("second-instance holt das vorhandene Fenster nach vorn", async () => {
  const a = await mainStarten({});
  const f = a.fenster[0];
  f.minimiert = true;
  a.app.emit("second-instance", {}, ["formwerk"], "/");
  assert.deepEqual(f.log, ["restore", "show", "focus"]);
  assert.equal(a.fenster.length, 1, "kein zweites Fenster");
  f.log = [];
  a.app.emit("second-instance", {}, ["formwerk"], "/");
  assert.deepEqual(f.log, ["show", "focus"]);
  f.zerstoert = true; // schon geschlossen, App beendet sich gerade
  a.app.emit("second-instance", {}, ["formwerk", "--x"], "/tmp");
  assert.equal(a.fenster.length, 1);
  // Jeder zweite Start steht im Protokoll der ersten Instanz – auch der ohne Fenster
  const log = join(a.app.getPath("userData"), "formwerk.log");
  const eintraege = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((z) => z.includes("[zweiter Start]")) : []);
  await warten(() => eintraege().length === 3, "drei Protokollzeilen „zweiter Start“");
  assert.ok(eintraege()[0].includes('["formwerk"] / → Fenster nach vorn'), eintraege()[0]);
  assert.ok(eintraege()[2].includes('["formwerk","--x"] /tmp → kein Fenster'), eintraege()[2]);
  await beenden(a);
});

// ── zelle.cjs: Handler und Wachen ────────────────────────────────────────────────────────────────
// Ein eigener Build-Ordner (FORMWERK_DIST): die Prüfungen hängen nicht daran, ob dist/ gebaut ist
function probeDist() {
  const dist = join(neuerOrdner("formwerk-dist-"), "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(dist, "formwerk2.html"), "<!doctype html><title>Probe</title>");
  writeFileSync(join(dist, "assets", "kern.wasm"), Buffer.from([0, 97, 115, 109]));
  writeFileSync(join(dist, "assets", "ding.xyz"), "x");
  writeFileSync(join(dist, "..", "geheim.txt"), "geheim");
  symlinkSync(join(dist, "..", "geheim.txt"), join(dist, "assets", "raus.txt")); // Symlink aus dem Build hinaus
  return dist;
}
const holen = async (a, url, method = "GET") => {
  const r = await a.angemeldet.protokoll.app({ url, method });
  return { status: r.status, kopf: Object.fromEntries(r.headers), text: await r.text() };
};

await test("app://-Handler: Bundle – Dateityp, Einrahm-Verbot, nur echte Dateien innerhalb des Builds", async () => {
  const a = await mainStarten({ FORMWERK_DIST: probeDist() });
  const seite = await holen(a, "app://bundle/formwerk2.html");
  assert.equal(seite.status, 200);
  assert.equal(seite.text, "<!doctype html><title>Probe</title>");
  assert.equal(seite.kopf["content-type"], "text/html; charset=utf-8");
  assert.equal(seite.kopf["content-security-policy"], "frame-ancestors 'none'");
  assert.equal(seite.kopf["x-frame-options"], "DENY");
  assert.equal(seite.kopf["x-content-type-options"], "nosniff");
  assert.equal((await holen(a, "app://bundle/formwerk2.html?x=1#y")).status, 200, "Abfrage und Anker zählen nicht zum Pfad");
  assert.equal((await holen(a, "app://bundle/assets/kern.wasm")).kopf["content-type"], "application/wasm", "sonst kein instantiateStreaming");
  assert.equal((await holen(a, "app://bundle/assets/ding.xyz")).kopf["content-type"], "application/octet-stream");
  const kopfNur = await holen(a, "app://bundle/formwerk2.html", "HEAD");
  assert.deepEqual([kopfNur.status, kopfNur.text], [200, ""]);
  for (const [url, status] of [
    ["app://bundle/fehlt.js", 404],
    ["app://bundle/assets", 404], // Ordner
    ["app://bundle/assets/", 404],
    ["app://bundle/", 403], // die Wurzel selbst
    // Ausbruchsversuche landen wieder im Build (URL-Parser und normalize kappen „..“) – dort gibt es die Datei nicht
    ["app://bundle/%2e%2e/geheim.txt", 404],
    ["app://bundle/..%2fgeheim.txt", 404],
    ["app://bundle/assets/..%2f..%2f..%2fgeheim.txt", 404],
    ["app://bundle/assets/raus.txt", 403], // Symlink nach draußen
    ["app://bundle/%E0%A4%A", 400], // kaputtes %
    ["app://bundle/a%00b", 400],
    ["app://fremd/formwerk2.html", 404],
    ["app://zelle-/zelle.html", 404],
    ["app://zelle-a-/zelle.html", 404],
    ["app://bundle.zelle-vase/zelle.html", 404],
  ]) {
    const r = await holen(a, url);
    assert.equal(r.status, status, url);
    assert.equal(r.kopf["x-content-type-options"], "nosniff", `Header auch im Fehlerfall: ${url}`);
    assert.ok(!r.text.includes("geheim"), url);
  }
  assert.equal((await holen(a, "app://bundle/fehlt.js")).kopf["x-frame-options"], "DENY", "Einrahm-Verbot auch auf 404");
  assert.equal((await holen(a, "app://bundle/formwerk2.html", "POST")).status, 405);
  await beenden(a);
});

await test("app://-Handler: Zellen-Hosts liefern nur die Zellen-Seite, mit der Zellen-CSP als Header", async () => {
  const a = await mainStarten({ FORMWERK_DIST: probeDist() });
  const zelle = await holen(a, "app://zelle-vase/zelle.html");
  assert.equal(zelle.status, 200);
  assert.match(zelle.text, /<script src="\/zelle\.js"><\/script>/);
  const csp = zelle.kopf["content-security-policy"];
  assert.equal(csp, "sandbox allow-scripts; default-src 'none'; script-src app://zelle-vase blob:; worker-src blob:; frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors app://bundle");
  assert.equal(zelle.kopf["x-frame-options"], undefined, "die Zelle wird eingerahmt – vom Bundle");
  assert.equal(zelle.kopf["content-type"], "text/html; charset=utf-8");
  assert.match((await holen(a, "app://zelle-mein-plugin-2/zelle.html")).kopf["content-security-policy"], /script-src app:\/\/zelle-mein-plugin-2 blob:/, "eigener Host je Plugin");
  // Die beiden Skripte der Zelle: als JavaScript, mit derselben CSP, und es sind die aus electron/zelle
  for (const [datei, marke] of [["laufzeit.js", "function zellenLaufzeit("], ["zelle.js", "zellenLaufzeit.toString()"]]) {
    const r = await holen(a, `app://zelle-vase/${datei}`);
    assert.equal(r.status, 200, datei);
    assert.match(r.kopf["content-type"], /^text\/javascript/, datei);
    assert.equal(r.kopf["content-security-policy"], csp, datei);
    assert.equal(r.kopf["x-content-type-options"], "nosniff", datei);
    assert.ok(r.text.includes(marke), datei);
  }
  // Kein Bundle über einen Zellen-Host, keine Zellen-Datei übers Bundle, nichts aus electron/ daneben
  for (const [url, status] of [["app://zelle-vase/formwerk2.html", 404], ["app://bundle/zelle.html", 404], ["app://zelle-vase/%2e%2e/main.cjs", 404], ["app://zelle-vase/..%2fzelle.cjs", 404]]) {
    const r = await holen(a, url);
    assert.equal(r.status, status, url);
    if (url.startsWith("app://zelle-")) assert.match(r.kopf["content-security-policy"], /^sandbox allow-scripts;/, `CSP auch im Fehlerfall: ${url}`);
  }
  await beenden(a);
  // Entwicklung: die Seite kommt vom Dev-Server – der darf die Zelle einrahmen
  const dev = await mainStarten({ VITE_DEV_SERVER_URL: "http://localhost:5173/" });
  assert.match((await holen(dev, "app://zelle-vase/zelle.html")).kopf["content-security-policy"], /frame-ancestors app:\/\/bundle http:\/\/localhost:5173$/);
  await beenden(dev);
});

await test("Wachen: Netz nur Eigenes, Rechte nur für den Hauptrahmen der eigenen Seite, keine Geräte, keine Downloads", async () => {
  const a = await mainStarten({});
  assert.equal(a.sitzung.anfragen.length, 1, "genau ein onBeforeRequest-Besitzer je Sitzung");
  const laedt = (s, url) => { let r; s.anfragen[0]({ url }, (x) => (r = x)); return !r.cancel; };
  for (const url of ["app://bundle/formwerk2.html", "app://zelle-vase/zelle.html", "blob:app://bundle/1234", "data:text/plain,x", "devtools://devtools/bundled/x.js"]) assert.equal(laedt(a.sitzung, url), true, url);
  for (const url of ["https://example.com/x", "http://localhost:5173/x", "ws://localhost:5173/", "wss://example.com/", "file:///etc/passwd", "ftp://x/y", "kaputt"]) assert.equal(laedt(a.sitzung, url), false, url);
  const fragt = (s, recht, d) => { let r; s.rechtAnfrage({}, recht, (x) => (r = x), d); return r; };
  const eigen = { requestingUrl: "app://bundle/formwerk2.html", isMainFrame: true };
  assert.equal(fragt(a.sitzung, "clipboard-sanitized-write", eigen), true, "Kollisionen kopieren");
  assert.equal(fragt(a.sitzung, "fullscreen", eigen), true);
  for (const recht of ["media", "geolocation", "notifications", "clipboard-read", "openExternal", "pointerLock", "fileSystem", "midi", "hid", "serial", "usb"]) assert.equal(fragt(a.sitzung, recht, eigen), false, recht);
  assert.equal(fragt(a.sitzung, "clipboard-sanitized-write", { requestingUrl: "app://zelle-vase/zelle.html", isMainFrame: false }), false, "Zelle");
  assert.equal(fragt(a.sitzung, "clipboard-sanitized-write", { requestingUrl: "app://bundle/formwerk2.html", isMainFrame: false }), false, "eigene Seite im Unterrahmen");
  assert.equal(fragt(a.sitzung, "clipboard-sanitized-write", { requestingUrl: "app://zelle-vase/zelle.html", isMainFrame: true }), false);
  assert.equal(fragt(a.sitzung, "fullscreen", undefined), false);
  assert.equal(a.sitzung.rechtPruefung(null, "clipboard-sanitized-write", "app://bundle/", { isMainFrame: true }), true);
  assert.equal(a.sitzung.rechtPruefung(null, "clipboard-sanitized-write", "app://bundle/", { isMainFrame: false }), false);
  assert.equal(a.sitzung.rechtPruefung(null, "media", "app://bundle/", { isMainFrame: true, requestingUrl: "app://bundle/formwerk2.html" }), false);
  assert.equal(a.sitzung.rechtPruefung(null, "fullscreen", "null", { isMainFrame: false, requestingUrl: "app://zelle-vase/zelle.html" }), false, "undurchsichtige Herkunft");
  assert.equal(a.sitzung.geraet({ deviceType: "usb", origin: "app://bundle" }), false);
  let verhindert = 0;
  for (const f of a.sitzung.hoerer["will-download"]) f({ preventDefault: () => verhindert++ });
  assert.equal(verhindert, 1, "Downloads verhindert");
  await beenden(a);
  // Entwicklung: Dev-Server samt HMR-Socket laden, dessen Seite bekommt die Rechte – sonst niemand
  const dev = await mainStarten({ VITE_DEV_SERVER_URL: "http://localhost:5173/" });
  for (const url of ["http://localhost:5173/src/app/start.tsx", "ws://localhost:5173/"]) assert.equal(laedt(dev.sitzung, url), true, url);
  for (const url of ["http://localhost:5174/x", "https://localhost:5173/x", "http://example.com/"]) assert.equal(laedt(dev.sitzung, url), false, url);
  assert.equal(fragt(dev.sitzung, "fullscreen", { requestingUrl: "http://localhost:5173/formwerk2.html", isMainFrame: true }), true);
  assert.equal(fragt(dev.sitzung, "fullscreen", { requestingUrl: "http://localhost:5174/formwerk2.html", isMainFrame: true }), false);
  await beenden(dev);
});

await test("Wachen: Unterrahmen nur als frische Zelle, kein Fenster, kein webview, kein Preload und kein IPC für Zellen", async () => {
  const a = await mainStarten({});
  const wc = a.fenster[0].webContents;
  assert.equal(a.fenster[0].optionen.webPreferences.nodeIntegrationInSubFrames, false);
  assert.equal(wc.webrtc, "disable_non_proxied_udp");
  const rahmen = (e) => { let nein = false; for (const f of wc.hoerer["will-frame-navigate"]) f({ ...e, preventDefault: () => (nein = true) }); return !nein; };
  const HAUPT = { parent: null };
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: HAUPT, url: "" } }), true, "frische Zelle");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: HAUPT, url: "about:blank" } }), true);
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: null }), false, "ohne Rahmen keine Zelle");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: { parent: HAUPT }, url: "" } }), false, "Zelle in der Zelle");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { get parent() { throw new Error("Rahmen abgebaut"); }, url: "" } }), false);
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: HAUPT, url: "app://zelle-vase/zelle.html" } }), false, "Zelle lädt sich neu");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-gridfinity/zelle.html", frame: { parent: HAUPT, url: "app://zelle-vase/zelle.html" } }), false, "Zelle wandert in eine andere");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: HAUPT, url: "chrome-error://chromewebdata/" } }), false, "tote Zelle: der Wirt nimmt einen frischen Rahmen");
  assert.equal(rahmen({ isMainFrame: false, url: "app://zelle-vase/zelle.html", frame: { parent: HAUPT, url: "app://bundle/formwerk2.html" } }), false);
  for (const url of ["app://bundle/formwerk2.html", "app://zelle-vase/zelle.js", "app://zelle-vase/zelle.html?x", "app://zelle-vase/zelle.html#x", "app://zelle-vase/anders.html", "https://example.com/", "file:///etc/passwd", "data:text/html,x", "blob:app://bundle/1", "about:blank", "app://zelle-vase.example.com/zelle.html"]) {
    assert.equal(rahmen({ isMainFrame: false, url, frame: { parent: HAUPT, url: "" } }), false, url);
  }
  assert.equal(rahmen({ isMainFrame: true, url: "https://example.com/" }), true, "Hauptrahmen: dafür ist will-navigate da");
  let nein = 0;
  for (const f of wc.hoerer["will-attach-webview"]) f({ preventDefault: () => nein++ });
  assert.equal(nein, 1, "kein webview");
  // Das Hauptfenster behält seinen eigenen Fenster-Handler: nie ein Fenster, https geht an den Browser
  assert.deepEqual(wc.fensterOeffnen({ url: "https://example.com/hilfe" }), { action: "deny" });
  assert.deepEqual(wc.fensterOeffnen({ url: "file:///etc/passwd" }), { action: "deny" });
  assert.deepEqual(a.extern, ["https://example.com/hilfe"]);
  // IPC: nur der Hauptrahmen der eigenen Seite
  const holt = a.angemeldet.ipc["startprojekt-holen"];
  assert.equal(await holt({ senderFrame: { url: "app://bundle/formwerk2.html", parent: null } }), null);
  await assert.rejects(() => holt({ senderFrame: { url: "app://zelle-vase/zelle.html", parent: {} } }), /fremder Seite/);
  await assert.rejects(() => holt({ senderFrame: { url: "app://bundle/formwerk2.html", parent: {} } }), /fremder Seite/, "eigene Seite im Unterrahmen");
  await assert.rejects(() => holt({ senderFrame: { url: "app://zelle-vase/zelle.html", parent: null } }), /fremder Seite/);
  await assert.rejects(() => holt({ senderFrame: null }), /fremder Seite/);
  await assert.rejects(() => holt({ senderFrame: { get url() { throw new Error("Rahmen abgebaut"); }, parent: null } }), /fremder Seite/);
  await beenden(a);
});

await test("Plugin-Paket aus der Befehlszeile und vom zweiten Start: Rückfrage, installiert, Ergebnis an die Oberfläche", async () => {
  const nd = neuerOrdner();
  const plugins = neuerOrdner("formwerk-p5-plugins-");
  const paket = join(neuerOrdner("formwerk-p5-paket-"), "probe.fwplugin");
  const t = (x) => new TextEncoder().encode(x);
  writeFileSync(paket, zipSync({ "plugin.json": t(JSON.stringify({ id: "probe", name: "Probe", version: "1.0.0", api: 1 })), "plugin.js": t("export default function (fw) {}\n") }));
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nd, FORMWERK_PLUGINS: plugins }, { argv: [process.execPath, ".", paket] });
  const wc = a.fenster[0].webContents;
  await warten(() => wc.gesendet.length === 1, "plugin-paket nach dem Start");
  assert.deepEqual(wc.gesendet[0], ["plugin-paket", { ok: true, wert: { id: "probe", ersetzt: false, name: "Probe", version: "1.0.0" } }]);
  assert.deepEqual(a.app.formwerkPlugins.dialoge.map((x) => x.message), ["Plugin „Probe“ 1.0.0 installieren?"]);
  assert.ok(existsSync(join(plugins, "probe", "plugin.js")));
  // Zweiter Start (Entwicklung: electron . <datei> …) mit relativen Pfaden und eigenem Arbeitsordner: jedes Paket für
  // sich, nacheinander – das erste ersetzt, das zweite ist neu
  writeFileSync(join(dirname(paket), "zwei.fwplugin"), zipSync({ "plugin.json": t(JSON.stringify({ id: "zwei", name: "Zwei", version: "1.0.0", api: 1 })), "plugin.js": t("export default function (fw) {}\n") }));
  a.app.emit("second-instance", {}, ["electron", ".", "probe.fwplugin", "zwei.fwplugin"], dirname(paket));
  await warten(() => wc.gesendet.length === 3, "plugin-paket für beide Pakete des zweiten Starts");
  assert.equal(wc.gesendet[1][1].wert.ersetzt, true);
  assert.equal(wc.gesendet[1][1].wert.alterStand.papierkorb, false, "im Test kein Papierkorb");
  assert.match(a.app.formwerkPlugins.dialoge[1].message, /„Probe“ 1\.0\.0 ersetzen\?/);
  assert.deepEqual(wc.gesendet[2][1].wert, { id: "zwei", ersetzt: false, name: "Zwei", version: "1.0.0" });
  // Ein Projekt im selben Aufruf geht seinen eigenen Weg, ein Paket ohne Projekt öffnet keins
  assert.equal(await a.angemeldet.ipc["startprojekt-holen"]({ senderFrame: { url: "app://bundle/formwerk2.html", parent: null } }), null);
  await beenden(a);
});

// ── kernprozess.cjs: Sitzungsordner ──────────────────────────────────────────────────────────────
function kernStarten(nutzer, lastMs = 0, gepackt = false, vonUnserer = () => true) {
  delete require.cache[KERN];
  const a = attrappe({ nutzer, lastMs, gepackt });
  const meldungen = [];
  require(KERN)(vonUnserer, (...t) => meldungen.push(t.join(" ")));
  return { ...a, meldungen, sitzung: a.forks[0].args[1] };
}
const startzeit = (pid) => {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ")[19];
  } catch { return null; }
};
const TOT = 2 ** 22 + 7; // über pid_max: gibt es nie
function vorbelegen(nutzer, besitzer, inhalt = { "journal.json": '{"next":5,"tagNext":9,"shapes":{}}' }) {
  const s = join(nutzer, "sitzung");
  mkdirSync(s, { recursive: true });
  if (besitzer !== undefined) writeFileSync(join(s, "besitzer.json"), typeof besitzer === "string" ? besitzer : JSON.stringify(besitzer));
  for (const [name, daten] of Object.entries(inhalt)) writeFileSync(join(s, name), daten);
  return s;
}

await test("frischer Nutzerordner: sitzung mit eigener Sperre, Beenden löscht ihn", async () => {
  const nutzer = neuerOrdner();
  const k = kernStarten(nutzer);
  assert.equal(k.sitzung, join(nutzer, "sitzung"));
  assert.deepEqual(lesen(join(k.sitzung, "besitzer.json")), { pid: process.pid, start: startzeit(process.pid) });
  await beenden(k);
  assert.equal(existsSync(k.sitzung), false);
});

await test("Absturz-Wiederherstellung: Ordner eines toten Besitzers wird samt Journal übernommen", async () => {
  const nutzer = neuerOrdner();
  const s = vorbelegen(nutzer, { pid: TOT, start: "1" }, { "journal.json": '{"next":5}', "operation.json": "{}" });
  const k = kernStarten(nutzer);
  assert.equal(k.sitzung, s);
  assert.equal(lesen(join(s, "besitzer.json")).pid, process.pid);
  assert.equal(readFileSync(join(s, "journal.json"), "utf8"), '{"next":5}', "Journal unverändert");
  assert.ok(existsSync(join(s, "operation.json")), "Absturz-Marke bleibt für kernhost.mjs (→ kern-repros)");
  assert.ok(k.meldungen.some((m) => m.includes(`beendetem Prozess ${TOT}`)));
  await beenden(k);
});

await test("Altbestand ohne Sperre (ältere Version, beendet) und kaputte Sperre werden übernommen – mit Protokoll", async () => {
  for (const [besitzer, meldung] of [[undefined, "ohne Sperre (Altbestand)"], ["", "Sperre unlesbar"], ["{halb", "Sperre unlesbar"]]) {
    const nutzer = neuerOrdner();
    const s = vorbelegen(nutzer, besitzer);
    const k = kernStarten(nutzer);
    assert.equal(k.sitzung, s);
    assert.ok(existsSync(join(s, "journal.json")));
    assert.ok(k.meldungen.some((m) => m.includes(`übernehme ${s}`) && m.includes(meldung)), k.meldungen.join(" | "));
    await beenden(k);
  }
  // Frischer Ordner ist keine Übernahme
  const k = kernStarten(neuerOrdner());
  assert.deepEqual(k.meldungen, []);
  await beenden(k);
});

await test("eigene PID in der Sperre stammt vom Vorgänger (PID wiederverwendet)", async () => {
  const nutzer = neuerOrdner();
  const s = vorbelegen(nutzer, { pid: process.pid, start: "alt" });
  assert.equal(kernStarten(nutzer).sitzung, s);
});

await test("lebender fremder Besitzer: eigener Ordner sitzung-2, Beenden löscht nur den", async () => {
  const fremd = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    await warten(() => startzeit(fremd.pid) !== null || process.platform !== "linux", "fremder Prozess gestartet");
    const nutzer = neuerOrdner();
    const s = vorbelegen(nutzer, { pid: fremd.pid, start: startzeit(fremd.pid) });
    const k = kernStarten(nutzer);
    assert.equal(k.sitzung, join(nutzer, "sitzung-2"));
    assert.equal(lesen(join(s, "besitzer.json")).pid, fremd.pid, "fremde Sperre unangetastet");
    assert.ok(k.meldungen.some((m) => m.includes("sitzung-2")));
    // Ein weiterer Prozess fände sitzung-2 belegt (der Testprozess lebt) und nähme sitzung-3
    assert.equal(lesen(join(nutzer, "sitzung-2", "besitzer.json")).pid, process.pid);
    await beenden(k);
    assert.equal(existsSync(join(nutzer, "sitzung-2")), false);
    assert.ok(existsSync(join(s, "journal.json")), "Journal der laufenden Instanz bleibt");

    // Gleiche PID, andere Startzeit = Fremdprozess hat die PID geerbt → übernehmen (nur wo /proc sie liefert)
    if (startzeit(fremd.pid) !== null) {
      const nutzer2 = neuerOrdner();
      const s2 = vorbelegen(nutzer2, { pid: fremd.pid, start: "0" });
      assert.equal(kernStarten(nutzer2).sitzung, s2);
    }
  } finally {
    fremd.kill();
  }
});

// Prozess, der NICHT unter uns hängt (Doppel-fork: die Shell endet sofort, der Rest wandert zu init bzw. einem
// Subreaper) – wie ein Kindprozess einer fremden Electron-Instanz. titel=true setzt den Prozesstitel neu wie
// Chromium: /proc/<pid>/cmdline ist dann ein String mit Leerzeichen statt NUL-getrennter Argumente.
const LEERLAUF = "setInterval(() => {}, 1000)";
// Bereit ist der Prozess, wenn er seine Marke schreibt – nach dem Setzen des Titels (vorher stünde in cmdline noch die
// NUL-getrennte Form) und erst recht nach dem exec. Die Marke liegt im Testordner (am Ende aufgeräumt).
async function fremderProzess(args, { titel = false } = {}) {
  const marke = join(neuerOrdner("formwerk-p5-marke-"), "bereit");
  const code = `${titel ? 'process.title = process.argv.slice(1).join(" "); ' : ""}require("fs").writeFileSync(${JSON.stringify(marke)}, ""); ${LEERLAUF}`;
  const sh = spawn("/bin/sh", ["-c", 'p="$0"; c="$1"; shift; "$p" -e "$c" -- "$@" >/dev/null 2>&1 & echo $!', process.execPath, code, ...args],
    { detached: true, stdio: ["ignore", "pipe", "ignore"] }); // eigene Prozessgruppe → am Ende samt Waise beendbar
  let aus = "";
  sh.stdout.on("data", (d) => (aus += d));
  await new Promise((r) => sh.on("exit", r));
  const pid = Number(aus.trim());
  await warten(() => existsSync(marke), `fremder Prozess ${pid} bereit`);
  return { pid, beenden: () => { try { process.kill(-sh.pid, "SIGKILL"); } catch {} } };
}
const LINUX = existsSync("/proc/self/cmdline");

await test("laufende Version ohne Sperre auf demselben userData: Grundordner bleibt unangetastet, eigener Ordner sitzung-2", async () => {
  if (!LINUX) return;
  // Zustände des Grundordners, die ohne Erkennung als „übernehmbar“ gälten
  const faelle = [["keine Sperre", undefined], ["toter Besitzer", { pid: TOT, start: "1" }], ["kaputte Sperre", "{halb"]];
  for (const [fall, besitzer] of faelle) {
    for (const titel of [false, true]) {
      const nutzer = neuerOrdner(titel ? "formwerk p5 leer-" : "formwerk-p5-"); // Leerzeichen im Pfad: Titel-Form
      const brep = "a".repeat(64);
      const s = vorbelegen(nutzer, besitzer, { "journal.json": `{"next":3,"tagNext":9,"shapes":{"1":"${brep}"}}`, [`${brep}.brep`]: "x", [`${brep}.tags.json`]: "{}" });
      const sperreVorher = existsSync(join(s, "besitzer.json")) ? readFileSync(join(s, "besitzer.json"), "utf8") : null;
      const alt = await fremderProzess(["--type=utility", "--utility-sub-type=node.mojom.NodeService", `--user-data-dir=${nutzer}`], { titel });
      try {
        const k = kernStarten(nutzer);
        const wo = `${fall}${titel ? ", Prozesstitel" : ""}`;
        assert.equal(k.sitzung, join(nutzer, "sitzung-2"), wo);
        assert.ok(k.meldungen.some((m) => m.includes(`ohne Sperre (Prozess ${alt.pid})`)), `${wo}: ${k.meldungen.join(" | ")}`);
        const sperreJetzt = existsSync(join(s, "besitzer.json")) ? readFileSync(join(s, "besitzer.json"), "utf8") : null;
        assert.equal(sperreJetzt, sperreVorher, `${wo}: Sperre des Grundordners unverändert`);
        await beenden(k);
        assert.equal(existsSync(k.sitzung), false, `${wo}: eigener Ordner weg`);
        for (const d of ["journal.json", `${brep}.brep`, `${brep}.tags.json`]) assert.ok(existsSync(join(s, d)), `${wo}: ${d} der laufenden Version bleibt`);
      } finally {
        alt.beenden();
      }
    }
  }
});

await test("eigene Kindprozesse und fremde Instanzen anderer Nutzerordner zählen nicht", async () => {
  if (!LINUX) return;
  const nutzer = neuerOrdner();
  const s = vorbelegen(nutzer, undefined);
  // Eigenes Kind mit demselben userData (wie GPU-/Netzwerkprozess der eigenen Instanz): Elternkette endet bei uns
  const kind = spawn(process.execPath, ["-e", LEERLAUF, "--", "--type=gpu-process", `--user-data-dir=${nutzer}`], { stdio: "ignore" });
  // Fremde Instanzen, deren userData nur ähnlich heißt (Präfix bzw. Verlängerung)
  const andere = [await fremderProzess(["--type=renderer", `--user-data-dir=${nutzer}-dev`]), await fremderProzess(["--type=renderer", `--user-data-dir=${nutzer.slice(0, -1)}`])];
  try {
    await warten(() => { try { return readFileSync(`/proc/${kind.pid}/cmdline`, "utf8").includes(nutzer); } catch { return false; } }, "eigenes Kind gestartet");
    const k = kernStarten(nutzer);
    assert.equal(k.sitzung, s, k.meldungen.join(" | "));
    assert.ok(!k.meldungen.some((m) => m.includes("ohne Sperre (Prozess")));
    await beenden(k);
  } finally {
    kind.kill("SIGKILL");
    for (const a of andere) a.beenden();
  }
});

await test("fremde Instanz, sitzung-2 mit totem Besitzer: dessen Absturz-Rest wird übernommen", async () => {
  if (!LINUX) return;
  const nutzer = neuerOrdner();
  vorbelegen(nutzer, undefined);
  const s2 = join(nutzer, "sitzung-2");
  mkdirSync(s2);
  writeFileSync(join(s2, "besitzer.json"), JSON.stringify({ pid: TOT, start: "1" }));
  writeFileSync(join(s2, "journal.json"), '{"next":7}');
  const alt = await fremderProzess(["--type=utility", `--user-data-dir=${nutzer}`]);
  try {
    const k = kernStarten(nutzer);
    assert.equal(k.sitzung, s2);
    assert.equal(readFileSync(join(s2, "journal.json"), "utf8"), '{"next":7}');
    assert.ok(k.meldungen.some((m) => m.includes(`beendetem Prozess ${TOT}`)));
    await beenden(k);
  } finally {
    alt.beenden();
  }
});

await test("Kern-Neustart in derselben Sitzung liest denselben Ordner", async () => {
  const nutzer = neuerOrdner();
  const k = kernStarten(nutzer);
  k.forks[0].kind.emit("exit", 1); // Absturz des Kern-Hosts
  await warten(() => k.forks.length === 2, "Kern-Host neu gestartet");
  assert.equal(k.forks[1].args[1], k.sitzung);
  assert.ok(existsSync(join(k.sitzung, "besitzer.json")));
  await beenden(k);
  assert.equal(existsSync(k.sitzung), false);
});

// ── Kern-Host: Startgrenze, „Kern neu starten“, Verlorenes an die Oberfläche ───────────────────────────────────
// Die Oberfläche, wie kernprozess.cjs sie sieht: fordert den Port an und sammelt, was ankommt
function oberflaeche(k) {
  const rahmen = {};
  const o = { gesendet: [], ports: [], sender: { mainFrame: rahmen, isDestroyed: () => false, send: (...a) => o.gesendet.push(a), postMessage: (...a) => o.ports.push(a) } };
  k.angemeldet.ipcOn["kern-port-anfordern"]({ senderFrame: rahmen, sender: o.sender });
  o.ereignis = { senderFrame: rahmen, sender: o.sender };
  o.zustaende = () => o.gesendet.filter((a) => a[0] === "kern-zustand").map((a) => a[1].zustand);
  return o;
}
const fork = (k) => k.forks.at(-1).kind;

await test("Startgrenze: nach drei Fehlstarts in Folge startet der Kern nicht mehr von selbst – „Kern neu starten“ versucht es wieder", async () => {
  const k = kernStarten(neuerOrdner());
  const o = oberflaeche(k);
  for (let i = 1; i <= 2; i++) {
    fork(k).emit("exit", 1); // stirbt vor „bereit“
    await warten(() => k.forks.length === i + 1, `Neustart ${i}`);
  }
  fork(k).emit("exit", 1); // dritter Fehlstart
  await new Promise((r) => setTimeout(r, 700)); // länger als jede Drossel bis hierher (100, 200, 400 ms)
  assert.equal(k.forks.length, 3, "kein vierter Versuch von selbst");
  assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts, k.app.formwerkKern.bereit], ["ausgefallen", 3, false]);
  assert.ok(k.meldungen.some((m) => /\[kern ausgefallen\] 3 Fehlstarts/.test(m)), k.meldungen.join(" | "));
  assert.equal(o.zustaende().at(-1), "ausgefallen");
  // ein Unterrahmen (eine Zelle) darf den Kern nicht neu starten
  k.angemeldet.ipcOn["kern-neustart"]({ senderFrame: {}, sender: o.sender });
  assert.equal(k.forks.length, 3);
  // die Oberfläche bittet um einen neuen Anlauf (IPC wie der Knopf „Kern neu starten“)
  k.angemeldet.ipcOn["kern-neustart"](o.ereignis);
  assert.equal(k.forks.length, 4);
  assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts], ["startet", 0]);
  fork(k).emit("message", { bereit: true, wiederhergestellt: 0, verloren: [], journalVerloren: false });
  assert.deepEqual([k.app.formwerkKern.zustand, o.zustaende().at(-1)], ["bereit", "bereit"]);
  await beenden(k);
});

await test("Startgrenze: ein Kern, der mitten in einer Anfrage stirbt (fremde Datei, Hänger nach dem Abbruch), zählt nicht als Fehlstart – auch dreimal kurz nach „bereit“ nicht", async () => {
  const k = kernStarten(neuerOrdner());
  oberflaeche(k);
  for (let i = 1; i <= 4; i++) {
    // der neue Host meldet, dass sein Vorgänger in einer Anfrage starb (ab dem zweiten: der vorige Abschuss)
    fork(k).emit("message", { bereit: true, wiederhergestellt: 0, verloren: [], journalVerloren: false, absturzInAnfrage: i > 1 });
    fork(k).emit("exit", null); // stirbt gleich nach „bereit“ an der nächsten fremden Datei
    await warten(() => k.forks.length === i + 1, `Neustart ${i}`);
  }
  assert.notEqual(k.app.formwerkKern.zustand, "ausgefallen");
  assert.ok(k.app.formwerkKern.fehlstarts <= 1, `Fehlstarts ${k.app.formwerkKern.fehlstarts}`);
  await beenden(k);
});

await test("Startgrenze zählt nur Fehlstarts: ein Kern, der länger als 10 s lief, darf beliebig oft neu starten", async () => {
  const echt = Date.now;
  let versatz = 0;
  Date.now = () => echt() + versatz;
  try {
    const k = kernStarten(neuerOrdner());
    for (let i = 1; i <= 5; i++) {
      fork(k).emit("message", { bereit: true });
      versatz += 11_000; // er lief 11 s
      fork(k).emit("exit", 1);
      await warten(() => k.forks.length === i + 1, `Neustart ${i}`);
      assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts], ["startet", 1]);
    }
    // „bereit“ allein genügt nicht: wer gleich danach stirbt, zählt als Fehlstart
    for (let i = 0; i < 2; i++) {
      fork(k).emit("message", { bereit: true });
      fork(k).emit("exit", 1);
      if (i === 0) await warten(() => k.forks.length === 7, "Neustart nach frühem Ende");
    }
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(k.app.formwerkKern.zustand, "ausgefallen", "1 (lief) + 2 frühe Enden = 3 in Folge");
    await beenden(k);
  } finally {
    Date.now = echt;
  }
});

// Zeitgeber von Hand: setTimeout/clearTimeout werden nur für die Dauer von f nachgestellt (f darf nicht warten) – die
// Zeitgeber, die der Kern-Prozess setzt, merkt sich die Attrappe samt Wartezeit, und der Test löst sie selbst aus.
function mitHandzeit(f) {
  const echtSetzen = globalThis.setTimeout, echtLoeschen = globalThis.clearTimeout;
  const offen = new Set();
  const z = {
    gesetzt: [], // Wartezeiten in der Reihenfolge, in der sie gesetzt wurden
    offen: () => offen.size,
    ausloesen() {
      for (const t of [...offen]) {
        offen.delete(t);
        t.fn();
      }
    },
  };
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const t = { fn: () => fn(...rest) };
    offen.add(t);
    z.gesetzt.push(ms);
    return t;
  };
  globalThis.clearTimeout = (t) => (offen.has(t) ? void offen.delete(t) : echtLoeschen(t));
  try {
    return f(z);
  } finally {
    globalThis.setTimeout = echtSetzen;
    globalThis.clearTimeout = echtLoeschen;
  }
}

await test("Drosselung: vor dem Neustart nach einem Fehlstart wartet der Kern 100 ms, nach dem zweiten 200 ms – nach einem Lauf über 10 s beginnt es wieder bei 100 ms; nach dem dritten Fehlstart wird kein Zeitgeber mehr gesetzt", async () => {
  const echt = Date.now;
  let versatz = 0;
  Date.now = () => echt() + versatz;
  try {
    const k = kernStarten(neuerOrdner());
    mitHandzeit((z) => {
      fork(k).emit("exit", 1); // 1. Fehlstart
      assert.deepEqual([z.gesetzt, k.forks.length], [[100], 1], "noch kein neuer Host: erst nach der Wartezeit");
      z.ausloesen();
      assert.equal(k.forks.length, 2);
      fork(k).emit("exit", 1); // 2. Fehlstart
      assert.deepEqual(z.gesetzt, [100, 200]);
      z.ausloesen();
      // ein Host, der bereit war und länger als 10 s lief, setzt den Zähler zurück: wieder 100 ms
      fork(k).emit("message", { bereit: true });
      versatz += 11_000;
      fork(k).emit("exit", 1);
      assert.deepEqual(z.gesetzt, [100, 200, 100]);
      z.ausloesen();
      assert.equal(k.forks.length, 4);
      // zwei Fehlstarts mehr: der zweite in Folge wartet 200 ms, der dritte setzt keinen Zeitgeber – der Kern startet
      // nicht mehr von selbst
      fork(k).emit("exit", 1);
      assert.deepEqual(z.gesetzt, [100, 200, 100, 200]);
      z.ausloesen();
      assert.equal(k.forks.length, 5);
      fork(k).emit("exit", 1);
      assert.equal(z.offen(), 0, "nach dem dritten Fehlstart wartet nichts mehr");
      z.ausloesen();
    });
    assert.equal(k.forks.length, 5, "nach dem dritten Fehlstart in Folge kein weiterer Host");
    assert.equal(k.app.formwerkKern.zustand, "ausgefallen");
    await beenden(k);
  } finally {
    Date.now = echt;
  }
});

await test("Startgrenze zählt auch einen Host, der erst nach über 10 s und vor „bereit“ endet (er kam nie hoch): dreimal in Folge → ausgefallen", async () => {
  const echt = Date.now;
  let versatz = 0;
  Date.now = () => echt() + versatz;
  try {
    const k = kernStarten(neuerOrdner());
    mitHandzeit((z) => {
      for (let i = 1; i <= 2; i++) {
        versatz += 11_000; // er hing 11 s im Start
        fork(k).emit("exit", 1);
        z.ausloesen();
        assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts, k.forks.length], ["startet", i, i + 1]);
      }
      versatz += 11_000;
      fork(k).emit("exit", 1);
      z.ausloesen();
    });
    assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts, k.forks.length], ["ausgefallen", 3, 3]);
    await beenden(k);
  } finally {
    Date.now = echt;
  }
});

await test("Absender: „Kern neu starten“, Port und Zustand gibt es nur für den Hauptrahmen der eigenen Seite – nicht für einen Unterrahmen derselben Seite, nicht für eine fremde Seite; Anfragen von dort nehmen der eigenen Seite den Port nicht weg, und wechselt die Seite, kommt nichts mehr an", async () => {
  const eigen = { eigen: true };
  const k = kernStarten(neuerOrdner(), 0, false, (rahmen) => rahmen?.eigen === true);
  const gesendet = [], ports = [], fremdGesendet = [], fremdPorts = [];
  const sender = { mainFrame: eigen, isDestroyed: () => false, send: (...a) => gesendet.push(a), postMessage: (...a) => ports.push(a) };
  const unterrahmen = { eigen: true }; // gleiche Seite, aber nicht der Hauptrahmen (etwa eine Zelle)
  const fremd = { eigen: false };
  const fremderSender = { mainFrame: fremd, isDestroyed: () => false, send: (...a) => fremdGesendet.push(a), postMessage: (...a) => fremdPorts.push(a) };
  const zustaende = () => gesendet.filter((a) => a[0] === "kern-zustand").length;
  const kanaele = ["kern-port-anfordern", "kern-zustand-anfordern", "kern-neustart"];
  // Von keiner dieser Absender darf etwas ausgehen: Unterrahmen der eigenen Seite, fremde Seite (fremder Sender oder ein
  // fremder Rahmen im eigenen Fenster). Ein Neustart beendet den Host und startet einen neuen – das braucht einen Augenblick
  const fremdeAnfragen = async () => {
    for (const kanal of kanaele) {
      k.angemeldet.ipcOn[kanal]({ senderFrame: unterrahmen, sender });
      k.angemeldet.ipcOn[kanal]({ senderFrame: fremd, sender });
      k.angemeldet.ipcOn[kanal]({ senderFrame: fremd, sender: fremderSender });
    }
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(k.forks.length, 1, "kein neuer Host");
  };
  await fremdeAnfragen();
  fork(k).emit("message", { bereit: true });
  assert.deepEqual([ports.length, zustaende(), fremdPorts.length, fremdGesendet.length], [0, 0, 0, 0], "ein Unterrahmen oder eine fremde Seite bekommt weder Port noch Zustand");
  // der Hauptrahmen der eigenen Seite bekommt beides
  k.angemeldet.ipcOn["kern-port-anfordern"]({ senderFrame: eigen, sender });
  assert.equal(ports.length, 1);
  k.angemeldet.ipcOn["kern-zustand-anfordern"]({ senderFrame: eigen, sender });
  assert.equal(zustaende(), 1);
  // fremde Anfragen danach nehmen ihr den Port nicht weg: der nächste Host verbindet sich wieder mit ihr
  for (const kanal of kanaele.slice(0, 2)) {
    k.angemeldet.ipcOn[kanal]({ senderFrame: unterrahmen, sender });
    k.angemeldet.ipcOn[kanal]({ senderFrame: fremd, sender: fremderSender });
  }
  k.angemeldet.ipcOn["kern-neustart"]({ senderFrame: fremd, sender: fremderSender });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(k.forks.length, 1, "kein neuer Host");
  assert.deepEqual([ports.length, zustaende()], [1, 1], "eine fremde Anfrage löst keinen weiteren Port und keinen Zustand aus");
  fork(k).emit("exit", 1);
  await warten(() => k.forks.length === 2, "Neustart nach dem Ende des Hosts");
  fork(k).emit("message", { bereit: true });
  assert.deepEqual([ports.length, fremdPorts.length, fremdGesendet.length], [2, 0, 0], "die eigene Seite bekommt den Port des neuen Hosts, die fremde nichts");
  // Die Seite wird gewechselt (der Empfänger gilt nicht mehr als eigene): ein neuer Host schickt ihr nichts
  const zustandVorher = zustaende();
  sender.mainFrame = fremd;
  fork(k).emit("exit", 1);
  await warten(() => k.forks.length === 3, "Neustart nach dem Ende des Hosts");
  fork(k).emit("message", { bereit: true });
  assert.deepEqual([ports.length, zustaende()], [2, zustandVorher], "an die fremde Seite geht nichts mehr");
  await beenden(k);
});

await test("„Kern neu starten“ bei laufendem (hängendem) Kern: beendet ihn, startet sofort neu, zählt nicht als Fehlstart", async () => {
  const k = kernStarten(neuerOrdner());
  for (let i = 1; i <= 4; i++) {
    fork(k).emit("message", { bereit: true });
    assert.equal(k.app.formwerkKern.neustart(), true);
    await warten(() => k.forks.length === i + 1, `gewollter Neustart ${i}`);
    assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.fehlstarts], ["startet", 0]);
  }
  await beenden(k);
});

await test("„Kern neu starten“ in der Wartezeit vor dem selbständigen Neustart: genau ein neuer Host – der Zeitgeber des Absturzes wird aufgehoben und startet keinen zweiten", async () => {
  const k = kernStarten(neuerOrdner());
  mitHandzeit((z) => {
    fork(k).emit("exit", 1); // der Host stirbt vor „bereit“, der Zeitgeber für den Neustart läuft
    assert.equal(z.offen(), 1);
    assert.equal(k.app.formwerkKern.neustart(), true); // der Nutzer drückt „Kern neu starten“
    assert.equal(k.forks.length, 2);
    assert.equal(z.offen(), 0, "der alte Zeitgeber ist noch da");
    z.ausloesen();
    assert.equal(k.forks.length, 2, "ein zweiter Host auf demselben Sitzungsordner");
  });
  await beenden(k);
});

await test("„Kern neu starten“ scheitert, wenn sich der laufende Host nicht beenden lässt: false, der Zustand bleibt – ein späteres Ende zählt als gewöhnlicher Fehlstart, nicht als gewollter Neustart", async () => {
  const k = kernStarten(neuerOrdner());
  const h = fork(k);
  h.emit("message", { bereit: true });
  h.kill = () => false;
  assert.equal(k.app.formwerkKern.neustart(), false);
  mitHandzeit((z) => {
    h.emit("exit", 1);
    assert.deepEqual([k.app.formwerkKern.fehlstarts, z.gesetzt], [1, [100]], "ein gewöhnlicher Absturz: gedrosselt neu, ein Fehlstart gezählt");
    assert.equal(k.forks.length, 1);
    z.ausloesen();
  });
  assert.equal(k.forks.length, 2);
  await beenden(k);
});

await test("Was der Host nicht wiederherstellen konnte, geht mit dem Port an die Oberfläche (verloren, journalVerloren)", async () => {
  const k = kernStarten(neuerOrdner());
  const o = oberflaeche(k);
  fork(k).emit("message", { bereit: true, wiederhergestellt: 2, verloren: [5, 9, "x", 1.5], journalVerloren: false });
  assert.deepEqual(o.ports.at(-1).slice(0, 2), ["kern-port", { generation: 1, verloren: [5, 9], journalVerloren: false }]);
  assert.ok(k.meldungen.some((m) => /nicht wiederhergestellt: 2 Körper/.test(m)));
  fork(k).emit("exit", 1);
  await warten(() => k.forks.length === 2, "Neustart");
  fork(k).emit("message", { bereit: true, wiederhergestellt: 0, verloren: [], journalVerloren: true });
  assert.deepEqual(o.ports.at(-1).slice(0, 2), ["kern-port", { generation: 2, verloren: [], journalVerloren: true }]);
  // ein alter Host ohne die Felder: leere Liste, nichts verloren
  fork(k).emit("exit", 1);
  await warten(() => k.forks.length === 3, "Neustart");
  fork(k).emit("message", { bereit: true });
  assert.deepEqual(o.ports.at(-1).slice(0, 2), ["kern-port", { generation: 3, verloren: [], journalVerloren: false }]);
  await beenden(k);
});

await test("Meldung des Kern-Hosts (er kann nicht schreiben, kernhost.mjs): geht genau mit einem Zustand an die Oberfläche – Art, Code und Grund geprüft, sonst nichts –, zählt nicht als „bereit“ und schickt keinen Port; der nächste Zustand trägt sie nicht mehr", async () => {
  const k = kernStarten(neuerOrdner());
  const o = oberflaeche(k);
  // Felder, die nicht von der Meldung abhängen (hinweis kommt, wenn das Addon nicht zu den Quellen passt), bleiben außen vor
  const zustaende = () => o.gesendet.filter((a) => a[0] === "kern-zustand").map(([, d]) => ({ zustand: d.zustand, generation: d.generation, ...("meldung" in d && { meldung: d.meldung }) }));
  const voll = "kein Platz mehr auf dem Datenträger (ENOSPC)";
  // Vor „bereit“: der Zustand bleibt „startet“, keine Generation, kein Port; Fremdes in der Meldung geht nicht mit
  fork(k).emit("message", { meldung: { art: "diagnose", code: "ENOSPC", grund: voll, fremd: "nicht weitergeben" } });
  assert.deepEqual(zustaende(), [{ zustand: "startet", generation: 0, meldung: { art: "diagnose", code: "ENOSPC", grund: voll } }]);
  assert.deepEqual([k.app.formwerkKern.zustand, k.app.formwerkKern.bereit, k.app.formwerkKern.generation, o.ports.length], ["startet", false, 0, 0]);
  fork(k).emit("message", { bereit: true, wiederhergestellt: 0, verloren: [], journalVerloren: false });
  assert.equal(o.ports.length, 1);
  assert.deepEqual(zustaende().at(-1), { zustand: "bereit", generation: 1 }, "der nächste Zustand trägt die Meldung noch");
  // Nach „bereit“: mit dem Zustand „bereit“; ein Code, der kein Text ist, wird null, ein fehlender Grund leer
  fork(k).emit("message", { meldung: { art: "sicherung", code: 28, grund: undefined } });
  assert.deepEqual(zustaende().at(-1), { zustand: "bereit", generation: 1, meldung: { art: "sicherung", code: null, grund: "" } });
  assert.deepEqual([k.app.formwerkKern.generation, o.ports.length], [1, 1], "eine Meldung ist kein neuer Start");
  k.angemeldet.ipcOn["kern-zustand-anfordern"](o.ereignis);
  assert.deepEqual(zustaende().at(-1), { zustand: "bereit", generation: 1 }, "ein angeforderter Zustand trägt die Meldung noch");
  assert.equal(zustaende().filter((z) => z.meldung).length, 2, "jede Meldung genau einmal");
  await beenden(k);
});

await test("FW_ADDON_PATH: ungepackt startet der Kern-Host mit dem Addon aus der Umgebung, im Paket nur mit dem mitgelieferten", async () => {
  const vorher = process.env.FW_ADDON_PATH;
  const ressourcen = Object.getOwnPropertyDescriptor(process, "resourcesPath");
  try {
    process.env.FW_ADDON_PATH = "/irgendwo/bau/Release/formwerk_native.node";
    const k = kernStarten(neuerOrdner());
    assert.equal(k.forks[0].args[0], "/irgendwo/bau/Release/formwerk_native.node");
    await beenden(k);
    delete process.env.FW_ADDON_PATH;
    const ohne = kernStarten(neuerOrdner());
    assert.match(ohne.forks[0].args[0], /native[\\/]build[\\/]Release[\\/]formwerk_native\.node$/, "ohne Angabe: der Bau im Repo");
    await beenden(ohne);
    // Im Paket zählt die Umgebung nicht
    process.env.FW_ADDON_PATH = "/irgendwo/bau/Release/formwerk_native.node";
    Object.defineProperty(process, "resourcesPath", { configurable: true, value: "/paket/resources" });
    const p = kernStarten(neuerOrdner(), 0, true);
    assert.equal(p.forks[0].args[0], join("/paket/resources", "native", "formwerk_native.node"));
    await beenden(p);
  } finally {
    if (vorher === undefined) delete process.env.FW_ADDON_PATH;
    else process.env.FW_ADDON_PATH = vorher;
    if (ressourcen) Object.defineProperty(process, "resourcesPath", ressourcen);
    else delete process.resourcesPath;
  }
});

await test("Kern passt nicht zu den Quellen: ungepackt geht der Hinweis mit dem Zustand an die Oberfläche (auch bei späterer Anfrage), mit passendem Kern und im Paket nicht", async () => {
  const vorher = { pfad: process.env.FW_ADDON_PATH, ungeprueft: process.env.FW_KERN_UNGEPRUEFT };
  const ressourcen = Object.getOwnPropertyDescriptor(process, "resourcesPath");
  const hinweise = (o) => o.gesendet.filter((a) => a[0] === "kern-zustand" && a[1].hinweis).map((a) => a[1].hinweis);
  const setzen = (name, wert) => (wert === undefined ? delete process.env[name] : (process.env[name] = wert));
  try {
    delete process.env.FW_KERN_UNGEPRUEFT;
    process.env.FW_ADDON_PATH = join(neuerOrdner(), "Release", "formwerk_native.node"); // gibt es nicht
    const k = kernStarten(neuerOrdner());
    const o = oberflaeche(k);
    await warten(() => hinweise(o).length > 0, "Hinweis an die Oberfläche");
    assert.match(hinweise(o)[0], /nicht gebaut/);
    assert.ok(k.meldungen.some((m) => m.includes("ACHTUNG") && m.includes("nicht gebaut")), "weiter auch im Protokoll");
    // Eine Oberfläche, die erst jetzt fragt, bekommt ihn mit dem Zustand
    const spaet = oberflaeche(k);
    k.angemeldet.ipcOn["kern-zustand-anfordern"](spaet.ereignis);
    assert.equal(hinweise(spaet).length, 1);
    await beenden(k);
    // Gegenprobe: passt der Kern (die Prüfung ist abgeschaltet wie bei einem passenden Bau), kommt keiner
    process.env.FW_KERN_UNGEPRUEFT = "1";
    const gut = kernStarten(neuerOrdner());
    const og = oberflaeche(gut);
    await new Promise((r) => setTimeout(r, 300));
    gut.angemeldet.ipcOn["kern-zustand-anfordern"](og.ereignis);
    assert.deepEqual([hinweise(og), og.zustaende().length > 0, gut.meldungen.some((m) => m.includes("ACHTUNG"))], [[], true, false]);
    await beenden(gut);
    // Im Paket gibt es keine Quellen: auch dann kein Hinweis, wenn die Prüfung etwas fände
    delete process.env.FW_KERN_UNGEPRUEFT;
    Object.defineProperty(process, "resourcesPath", { configurable: true, value: "/paket/resources" });
    const p = kernStarten(neuerOrdner(), 0, true);
    const op = oberflaeche(p);
    await new Promise((r) => setTimeout(r, 300));
    p.angemeldet.ipcOn["kern-zustand-anfordern"](op.ereignis);
    assert.deepEqual([hinweise(op), p.meldungen.some((m) => m.includes("ACHTUNG"))], [[], false]);
    await beenden(p);
  } finally {
    setzen("FW_ADDON_PATH", vorher.pfad);
    setzen("FW_KERN_UNGEPRUEFT", vorher.ungeprueft);
    if (ressourcen) Object.defineProperty(process, "resourcesPath", ressourcen);
    else delete process.resourcesPath;
  }
});

await test("Sperre inzwischen fremd oder weg: Beenden lässt den Ordner stehen – auch bei derselben Prozessnummer mit anderer Startzeit (Nummer wiederverwendet)", async () => {
  for (const ersatz of [{ pid: TOT, start: null }, { pid: process.pid, start: `${startzeit(process.pid)}x` }, null]) {
    const nutzer = neuerOrdner();
    const k = kernStarten(nutzer);
    const sperre = join(k.sitzung, "besitzer.json");
    if (ersatz) writeFileSync(sperre, JSON.stringify(ersatz));
    else rmSync(sperre);
    await beenden(k);
    assert.ok(existsSync(k.sitzung));
    assert.ok(k.meldungen.some((m) => m.includes("nicht gelöscht")));
  }
});

await test("nicht beschreibbarer Nutzerordner: Notlauf wie früher, aber nichts löschen", async () => {
  if (process.getuid?.() === 0) return; // root darf alles
  const nutzer = neuerOrdner();
  const s = vorbelegen(nutzer, undefined);
  const { chmodSync } = await import("node:fs");
  chmodSync(s, 0o500);
  try {
    const k = kernStarten(nutzer);
    assert.equal(k.sitzung, s);
    assert.ok(k.meldungen.some((m) => m.includes("nicht belegbar")));
    await beenden(k);
    assert.ok(existsSync(s));
  } finally {
    chmodSync(s, 0o700);
  }
});

await test("unter Last (nachgestellt): Kern-Host braucht 2,5 s zum Beenden – Beenden wartet auf ihn, nicht auf eine feste Zeit", async () => {
  // Früher scheiterte das nach 2 s mit „Zeitlimit“, obwohl alles richtig lief
  const k = kernStarten(neuerOrdner(), 2500);
  const t0 = Date.now();
  await beenden(k);
  assert.ok(Date.now() - t0 >= 2400, "quit kam vor dem Ende des Kern-Hosts");
  assert.equal(existsSync(k.sitzung), false, "Sitzung erst nach dem Host-Ende gelöscht");
});

// ── Dateien: Speichern, Sicherungskopien, Autosave, Wiederherstellung (main.cjs, atomar.cjs, sicherungen.cjs, sitzung.cjs) ──
const EIGEN = { senderFrame: { url: "app://bundle/formwerk2.html", parent: null } };
const ipc = (a, name, ...args) => a.angemeldet.ipc[name](EIGEN, ...args);
const bytes = (text) => new TextEncoder().encode(text);
const text = (datei) => readFileSync(datei, "utf8");
const tempReste = (o) => readdirSync(o).filter((x) => /^\.formwerk-.*\.tmp$/.test(x));
// Für die Dauer von f verhält sich fs/promises an einer Stelle anders – wie ein voller Datenträger oder ein Dateisystem
// ohne harte Links. atomar.cjs und sicherungen.cjs rufen fs/promises über dasselbe Modulobjekt.
const fsp = require("node:fs/promises");
async function mitFs(ersatz, f) {
  const echt = {};
  for (const [name, bau] of Object.entries(ersatz)) {
    echt[name] = fsp[name];
    fsp[name] = bau(echt[name]);
  }
  try {
    return await f();
  } finally {
    Object.assign(fsp, echt);
  }
}
const fsFehler = (code) => Object.assign(new Error(`${code}: nachgestellt`), { code });
// Voller Datenträger: in die neue (Temp-)Datei passt nur die Hälfte
const VOLL = {
  open: (echt) => async (...a) => {
    const h = await echt(...a);
    if (!/\.formwerk-\d+-(?:[0-9a-f]{8}-[0-9a-f]{8}-\d+-)?[0-9a-f]{12}\.tmp$/.test(String(a[0]))) return h;
    return {
      async writeFile(d) {
        await h.writeFile(Buffer.from(d).subarray(0, d.length >> 1));
        throw fsFehler("ENOSPC");
      },
      chmod: (m) => h.chmod(m),
      stat: () => h.stat(),
      sync: () => h.sync(),
      close: () => h.close(),
    };
  },
};

await test("Speichern: atomar (neuer Inode, keine Temp-Reste), im Testmodus ohne Pfad in den Nutzerordner; Schreibfehler → klare Meldung, Datei unversehrt, keine Sicherung gerückt", async () => {
  const nutzer = neuerOrdner();
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nutzer });
  const o = neuerOrdner("formwerk-p5-speichern-");
  const ziel = join(o, "teil.3mf");
  assert.equal(await ipc(a, "speichern", "teil.3mf", bytes("eins"), ziel), ziel);
  assert.equal(text(ziel), "eins");
  const inode = statSync(ziel).ino;
  assert.equal(await ipc(a, "speichern", "teil.3mf", bytes("zwei"), ziel), ziel);
  assert.equal(text(ziel), "zwei");
  assert.notEqual(statSync(ziel).ino, inode, "ersetzt per rename – nie in die vorhandene Datei geschrieben");
  assert.deepEqual(readdirSync(o), ["teil.3mf"], "keine Temp-Datei, ohne sicherungen keine Kopie");
  assert.equal(await ipc(a, "speichern", "Halter.3mf", bytes("im Nutzerordner"), null), join(nutzer, "Halter.3mf"));
  assert.equal(text(join(nutzer, "Halter.3mf")), "im Nutzerordner");
  // Voller Datenträger beim Überschreiben: klare Meldung, die Datei bleibt, und weil das Schreiben vor dem Einsetzen
  // scheitert, rückt auch keine Sicherungskopie
  const voll = await mitFs(VOLL, () => ipc(a, "speichern", "teil.3mf", bytes("drei – passt nicht mehr"), ziel, 2).then(() => null, (e) => e));
  assert.equal(voll?.message, "„teil.3mf“ wurde nicht gespeichert: kein Platz mehr auf dem Datenträger (ENOSPC). Die bisherige Datei ist unverändert.");
  assert.equal(text(ziel), "zwei");
  assert.deepEqual(readdirSync(o), ["teil.3mf"]);
  // … und bei einer neuen Datei entsteht nichts
  const neu = await mitFs(VOLL, () => ipc(a, "speichern", "neu.3mf", bytes("passt nicht"), join(o, "neu.3mf")).then(() => null, (e) => e));
  assert.equal(neu?.message, "„neu.3mf“ wurde nicht gespeichert: kein Platz mehr auf dem Datenträger (ENOSPC). Es wurde nichts angelegt.");
  assert.deepEqual(readdirSync(o), ["teil.3mf"]);
  // Ordner weg bzw. ohne Schreibrecht
  const weg = await ipc(a, "speichern", "x.3mf", bytes("x"), join(o, "fehlt", "x.3mf")).then(() => null, (e) => e);
  assert.equal(weg?.message, "„x.3mf“ wurde nicht gespeichert: den Ordner gibt es nicht (mehr) (ENOENT). Es wurde nichts angelegt.");
  if (process.getuid?.() !== 0) {
    chmodSync(o, 0o500);
    try {
      const zu = await ipc(a, "speichern", "teil.3mf", bytes("vier"), ziel).then(() => null, (e) => e);
      assert.equal(zu?.message, "„teil.3mf“ wurde nicht gespeichert: keine Schreibrechte für den Ordner oder die Datei (EACCES). Die bisherige Datei ist unverändert.");
      assert.equal(text(ziel), "zwei");
    } finally {
      chmodSync(o, 0o700);
    }
  }
  // Auch die Fehler stehen im Protokoll
  const log = join(nutzer, "formwerk.log");
  await warten(() => existsSync(log) && text(log).includes("[speichern]"), "Schreibfehler im Protokoll");
  await beenden(a);
});

await test("Speichern nur als Projekt oder Export: ein fester Pfad braucht eine Projekt- oder Exportendung, hat keine Steuerzeichen (eigener Grund) und liegt nicht in Formwerks Sitzungsordnern (alle Plätze des Kerns, Absturz-Berichte, Autosave) oder unter /proc, /sys, /dev – sonst entsteht nichts, und jede Abweisung steht mit Grund im Protokoll; der Dialog schlägt nur solche Namen vor, und was er liefert, gilt ebenso (ohne erlaubte Endung kommt die vorgeschlagene dazu, nie über eine vorhandene Datei)", async () => {
  // Ohne Testmodus: so fragt ein Speichern ohne Pfad den Dialog
  const a = await mainStarten({});
  const nutzer = a.app.getPath("userData");
  const o = neuerOrdner("formwerk-p5-speichern-");
  const geteilt = "/dev/shm/zz-formwerk-speichern.stl";
  let abweisungen = 0;
  const grund = (vorschlag, pfad) => ipc(a, "speichern", vorschlag, bytes("fremd"), pfad).then(() => null, (e) => (abweisungen++, String(e?.message ?? e)));
  try {
    // Keine Projekt- oder Exportendung: Shell-Profil, Autostart-Eintrag, Skript, Text, Doppelendung, ohne Endung
    for (const name of [".bashrc", "x.desktop", "lauf.sh", "notiz.txt", "teil.3mf.sh", "ohne"])
      assert.match(await grund(name, join(o, name)) ?? "angenommen", new RegExp(`„${name.replace(/\./g, "\\.")}“ wurde nicht gespeichert: Formwerk speichert hier nur Projekte und Exporte`), name);
    assert.match(await grund("teil.3mf", "teil.3mf") ?? "angenommen", /Absoluter Speicherpfad erforderlich/);
    // Steuerzeichen: ein Zeilenumbruch fälschte Protokollzeilen, NUL schneidet in Systemaufrufen ab – eigener Grund
    for (const p of [join(o, "a\nb.3mf"), join(o, "x.3mf\u0000.sh"), join(o, "mit\ttab", "x.3mf")])
      assert.match(await grund("teil.3mf", p) ?? "angenommen", /^Pfad enthält Steuerzeichen/, JSON.stringify(p));
    assert.deepEqual(readdirSync(o), [], "nichts angelegt");
    // Groß geschrieben gilt die Endung
    assert.equal(await ipc(a, "speichern", "TEIL.STL", bytes("stl"), join(o, "TEIL.STL")), join(o, "TEIL.STL"));
    // Formwerks eigene Ordner – alle Plätze des Kerns (sitzung, sitzung-2 … sitzung-16), auch über einen Verweis – und
    // die Pseudo-Dateisysteme
    for (const unter of ["sitzung", "sitzung-2", "sitzung-16", "kern-repros", "autosave", join("autosave-vorher", "1")]) mkdirSync(join(nutzer, unter), { recursive: true });
    symlinkSync(join(nutzer, "autosave"), join(o, "verweis"));
    symlinkSync(join(nutzer, "sitzung-2"), join(o, "zu-sitzung-2"));
    const eigene = [
      join(nutzer, "sitzung", "x.brep"), join(nutzer, "sitzung-2", `${"a".repeat(64)}.brep`), join(nutzer, "sitzung-16", "x.brep"), join(o, "zu-sitzung-2", "x.stl"),
      join(nutzer, "kern-repros", "a.3mf"), join(nutzer, "autosave", "projekt.3mf"), join(nutzer, "autosave-vorher", "1", "projekt.3mf"), join(o, "verweis", "projekt.3mf"),
    ];
    for (const p of eigene) assert.match(await grund("projekt.3mf", p) ?? "angenommen", /wurde nicht gespeichert: der Ordner gehört Formwerk selbst/, p);
    for (const p of [geteilt, "/proc/self/x.stl", "/sys/x.stl"]) assert.match(await grund("x.stl", p) ?? "angenommen", /wurde nicht gespeichert: unter \/proc, \/sys und \/dev speichert Formwerk nichts/, p);
    assert.deepEqual([...eigene, geteilt].filter((p) => existsSync(p)), [], "angelegt");
    // Der Dialog: kein Vorschlag ohne erlaubte Endung …
    const gezeigt = [];
    let antwort = { canceled: true };
    electron.dialog.showSaveDialog = async (_fenster, optionen) => (gezeigt.push(optionen), antwort);
    for (const v of [".bashrc", "x.desktop", "ohne"]) assert.match(await grund(v, null) ?? "angenommen", /wurde nicht gespeichert: Formwerk speichert hier nur/, v);
    assert.equal(gezeigt.length, 0, "Dialog für einen solchen Vorschlag gezeigt");
    // … was er liefert, gilt wie ein fester Pfad
    for (const p of [join(nutzer, "autosave", "projekt.3mf"), join(nutzer, "sitzung-2", "z.3mf")]) {
      antwort = { canceled: false, filePath: p };
      assert.match(await grund("teil.3mf", null) ?? "angenommen", /der Ordner gehört Formwerk selbst/, p);
    }
    antwort = { canceled: false, filePath: join(o, "zeile\nzwei.3mf") };
    assert.match(await grund("teil.3mf", null) ?? "angenommen", /^Pfad enthält Steuerzeichen/);
    // Der Kollisionsbericht (Text) geht nur über den Dialog
    antwort = { canceled: false, filePath: join(o, "Kollisionen.txt") };
    assert.equal(await ipc(a, "speichern", "Kollisionen.txt", bytes("Bericht"), null), join(o, "Kollisionen.txt"));
    assert.deepEqual(gezeigt.at(-1)?.filters, [{ name: "TXT", extensions: ["txt"] }]);
    // Ohne erlaubte Endung getippt – keine, ein Punkt im Namen („Halter v1.2“, „Gehäuse 0.4mm“), ein Punkt am Ende, eine
    // fremde Endung: die vorgeschlagene kommt dazu …
    for (const [getippt, vorschlag, wird] of [["neu", "teil.3mf", "neu.3mf"], ["Halter v1.2", "Halter.3mf", "Halter v1.2.3mf"], ["Gehäuse 0.4mm", "Gehäuse.stl", "Gehäuse 0.4mm.stl"], ["Teil.", "teil.3mf", "Teil.3mf"], ["lauf.sh", "teil.3mf", "lauf.sh.3mf"]]) {
      antwort = { canceled: false, filePath: join(o, getippt) };
      assert.equal(await ipc(a, "speichern", vorschlag, bytes(getippt), null), join(o, wird), getippt);
      assert.equal(text(join(o, wird)), getippt);
    }
    // … aber nie über eine Datei, nach der der Dialog nicht gefragt hat
    writeFileSync(join(o, "alt.3mf"), "alt");
    writeFileSync(join(o, "v1.2.3mf"), "alt");
    for (const getippt of ["alt", "v1.2"]) {
      antwort = { canceled: false, filePath: join(o, getippt) };
      assert.match(await grund("teil.3mf", null) ?? "angenommen", new RegExp(`„${getippt.replace(".", "\\.")}\\.3mf“ gibt es schon – im Dialog mit Endung wählen, um sie zu ersetzen`), getippt);
      assert.equal(text(join(o, `${getippt}.3mf`)), "alt");
    }
    antwort = { canceled: true };
    assert.equal(await ipc(a, "speichern", "teil.3mf", bytes("x"), null), null, "abgebrochen");
    assert.deepEqual(readdirSync(o).sort(), ["Gehäuse 0.4mm.stl", "Halter v1.2.3mf", "Kollisionen.txt", "TEIL.STL", "Teil.3mf", "alt.3mf", "lauf.sh.3mf", "neu.3mf", "v1.2.3mf", "verweis", "zu-sitzung-2"]);
    // Jede Abweisung steht mit Grund im Protokoll – genau eine Zeile je Abweisung, auch bei Steuerzeichen im Pfad
    const log = join(nutzer, "formwerk.log");
    const zeilen = () => (existsSync(log) ? text(log).split("\n").filter((z) => z.includes("[speichern] abgewiesen:")) : []);
    await warten(() => zeilen().length >= abweisungen, "Abweisungen im Protokoll");
    assert.equal(zeilen().length, abweisungen, zeilen().join("\n"));
    assert.equal(zeilen().filter((z) => z.includes("Pfad enthält Steuerzeichen")).length, 4);
    assert.ok(text(log).split("\n").filter(Boolean).every((z) => /^\d{4}-\d\d-\d\dT[\d:.]+Z /.test(z)) && !text(log).includes("\u0000"), "keine fremde Zeile im Protokoll");
  } finally {
    rmSync(geteilt, { force: true });
  }
  await beenden(a);
});

await test("Neustart für die Sprache: erst beim echten Beenden (will-quit), nur einmal, und nicht, wenn der Nutzer die Nachfrage zum Ungespeicherten abbricht", async () => {
  const a = await mainStarten({});
  const neustarts = () => a.aufrufe.filter((x) => x.startsWith("relaunch")).length;
  assert.deepEqual(await ipc(a, "app-neustart"), { ok: true });
  await ipc(a, "app-neustart"); // doppelt geklickt
  assert.equal(neustarts(), 0, "noch nicht beendet – kein Neustart geplant");
  a.app.emit("will-quit", { preventDefault() {} });
  assert.equal(neustarts(), 1, "beim Beenden genau einmal");
  // Abgebrochen: die Oberfläche meldet es, beim nächsten Beenden startet nichts neu
  await ipc(a, "app-neustart");
  a.angemeldet.ipcOn["schliessen-abgebrochen"](EIGEN);
  a.app.emit("will-quit", { preventDefault() {} });
  assert.equal(neustarts(), 1, "nach abgebrochener Nachfrage kein Neustart");
  // Fremde Seiten dürfen den Neustart weder planen noch abbrechen
  await assert.rejects(async () => a.angemeldet.ipc["app-neustart"]({ senderFrame: { url: "https://fremd.example/", parent: null } }), /fremder Seite/);
  await beenden(a);
});

await test("Weitere Exportdateien (speichern-neu) prüfen wie „speichern“: nur Exportendungen, absolut, ohne Steuerzeichen, nie in Formwerks eigenen Ordnern oder unter /proc, /sys, /dev – vorhandene Namen bekommen eine Nummer", async () => {
  const a = await mainStarten({});
  const nutzer = a.app.getPath("userData");
  const o = neuerOrdner("formwerk-speichern-neu-");
  const grund = (pfad) => ipc(a, "speichern-neu", pfad, bytes("fremd")).then(() => null, (e) => String(e?.message ?? e));
  for (const name of ["lauf.sh", "x.desktop", ".bashrc", "teil.stl.sh", "notiz.txt", "ohne"])
    assert.match(await grund(join(o, name)) ?? "angenommen", /wurde nicht gespeichert: Formwerk speichert hier nur/, name);
  assert.match(await grund("teil.stl") ?? "angenommen", /Absoluter Speicherpfad erforderlich/);
  assert.match(await grund(42) ?? "angenommen", /Absoluter Speicherpfad erforderlich/);
  for (const p of [join(o, "a\nb.stl"), join(o, "x.stl\u0000.sh")]) assert.match(await grund(p) ?? "angenommen", /^Pfad enthält Steuerzeichen/, JSON.stringify(p));
  for (const unter of ["autosave", "sitzung-2"]) mkdirSync(join(nutzer, unter), { recursive: true });
  symlinkSync(join(nutzer, "autosave"), join(o, "verweis"));
  for (const p of [join(nutzer, "autosave", "teil.stl"), join(nutzer, "sitzung-2", "teil.stl"), join(o, "verweis", "teil.stl")])
    assert.match(await grund(p) ?? "angenommen", /der Ordner gehört Formwerk selbst/, p);
  for (const p of ["/proc/self/x.stl", "/sys/x.stl"]) assert.match(await grund(p) ?? "angenommen", /unter \/proc, \/sys und \/dev speichert Formwerk nichts/, p);
  assert.deepEqual(readdirSync(o), ["verweis"], "nichts angelegt");
  assert.deepEqual(readdirSync(join(nutzer, "autosave")), [], "nichts in Formwerks Ordner");
  // Erlaubt: neue Datei, ein vorhandener Name bekommt eine Nummer (nie überschrieben)
  assert.equal(await ipc(a, "speichern-neu", join(o, "teil.stl"), bytes("eins")), join(o, "teil.stl"));
  assert.equal(await ipc(a, "speichern-neu", join(o, "teil.stl"), bytes("zwei")), join(o, "teil (2).stl"));
  assert.equal(text(join(o, "teil.stl")), "eins");
  await beenden(a);
});

await test("Alle Sitzungsplätze des Kerns sind gesperrt: belegt eine andere Instanz sitzung bis sitzung-15, nimmt der Kern sitzung-16 – dorthin speichert, liest und öffnet Formwerk nichts; sind alle 16 belegt, bleibt der Kern im Grundordner und nimmt nie sitzung-17 (dieselbe Grenze wie kernprozess.cjs)", async () => {
  const fremd = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    await warten(() => startzeit(fremd.pid) !== null || process.platform !== "linux", "fremder Prozess gestartet");
    const besitzer = JSON.stringify({ pid: fremd.pid, start: startzeit(fremd.pid) });
    const belegen = (nutzer, plaetze) => {
      for (let n = 1; n <= plaetze; n++) {
        const s = join(nutzer, n === 1 ? "sitzung" : `sitzung-${n}`);
        mkdirSync(s, { recursive: true });
        writeFileSync(join(s, "besitzer.json"), besitzer);
      }
    };
    const nutzer = neuerOrdner();
    belegen(nutzer, 15);
    const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nutzer });
    const letzter = join(nutzer, "sitzung-16");
    assert.equal(a.forks[0].args[1], letzter, "der Kern nimmt den letzten Platz");
    const nein = (p) => p.then(() => "angenommen", (e) => String(e?.message ?? e));
    for (const p of [join(letzter, `${"b".repeat(64)}.brep`), join(nutzer, "sitzung-2", "x.3mf")])
      assert.match(await nein(ipc(a, "speichern", "x.3mf", bytes("x"), p)), /der Ordner gehört Formwerk selbst/, p);
    writeFileSync(join(letzter, "bild.png"), "png");
    writeFileSync(join(nutzer, "sitzung-2", "alt.3mf"), "3mf");
    assert.match(await nein(ipc(a, "datei-lesen", join(letzter, "bild.png"), [".png"])), /gesperrten Ort/);
    assert.match(await nein(ipc(a, "projekt-lesen-pfad", join(nutzer, "sitzung-2", "alt.3mf"))), /gesperrten Ort/);
    await beenden(a);
    // Alle 16 Plätze belegt: Notlauf im Grundordner, kein 17. Platz – sonst gäbe es einen Platz, den main.cjs nicht sperrt
    const voll = neuerOrdner();
    belegen(voll, 16);
    const k = kernStarten(voll);
    assert.equal(k.sitzung, join(voll, "sitzung"));
    assert.equal(existsSync(join(voll, "sitzung-17")), false);
    await beenden(k);
  } finally {
    fremd.kill();
  }
});

await test("Speichern im Rennen: geschrieben wird in den geprüften echten Ordner – ein danach umgebogener Verweis lenkt nichts um, ein unmittelbar vor dem Einsetzen getauschter Ordner fällt auf; ein im Dialog ergänzter Name wird exklusiv eingesetzt (entsteht die Datei inzwischen, ist das ein Konflikt und nichts wird ersetzt)", async () => {
  const a = await mainStarten({});
  const nutzer = a.app.getPath("userData");
  const autosave = join(nutzer, "autosave");
  mkdirSync(autosave, { recursive: true });
  const o = neuerOrdner("formwerk-p5-rennen-");
  const TEMP = /\.formwerk-.*\.tmp$/;
  const nein = (p) => p.then(() => "angenommen", (e) => String(e?.message ?? e));
  // f läuft einmal, bevor die Temp-Datei angelegt wird – nach der Prüfung, vor dem Schreiben
  const vorDemSchreiben = (f) => {
    let gelaufen = false;
    return { open: (echt) => async (...x) => (!gelaufen && TEMP.test(String(x[0])) && ((gelaufen = true), f()), echt(...x)) };
  };
  // f(temp) läuft, wenn die neue Datei geschrieben und durchgeschrieben ist – unmittelbar vor dem Einsetzen
  const vorDemEinsetzen = (f) => ({
    open: (echt) => async (...x) => {
      const h = await echt(...x);
      if (!TEMP.test(String(x[0]))) return h;
      return { writeFile: (d) => h.writeFile(d), chmod: (m) => h.chmod(m), stat: () => h.stat(), sync: async () => (await h.sync(), f(String(x[0]))), close: () => h.close() };
    },
  });

  // Verweis auf einen normalen Ordner: geschrieben wird in dessen Ziel – biegt ihn jemand nach der Prüfung auf den
  // Autosave um, landet dort nichts
  mkdirSync(join(o, "echt"));
  symlinkSync(join(o, "echt"), join(o, "verweis"));
  const umbiegen = () => (rmSync(join(o, "verweis")), symlinkSync(autosave, join(o, "verweis")));
  assert.equal(await mitFs(vorDemSchreiben(umbiegen), () => ipc(a, "speichern", "teil.3mf", bytes("eins"), join(o, "verweis", "teil.3mf"))), join(o, "echt", "teil.3mf"), "der geprüfte echte Pfad");
  assert.equal(text(join(o, "echt", "teil.3mf")), "eins");
  assert.deepEqual(readdirSync(autosave), [], "nichts im Autosave");

  // Der Ordner selbst wird vor dem Einsetzen gegen einen Verweis auf den Autosave getauscht, die fertige Temp-Datei wandert
  // mit: das fällt auf, nichts wird eingesetzt
  mkdirSync(join(o, "ordner"));
  const tauschen = (temp) => {
    renameSync(join(o, "ordner"), join(o, "ordner-weg"));
    symlinkSync(autosave, join(o, "ordner"));
    renameSync(join(o, "ordner-weg", basename(temp)), join(autosave, basename(temp)));
  };
  assert.match(await nein(mitFs(vorDemEinsetzen(tauschen), () => ipc(a, "speichern", "teil.3mf", bytes("zwei"), join(o, "ordner", "teil.3mf")))), /^„teil\.3mf“ wurde nicht gespeichert: der Ordner .*ordner wurde während des Speicherns gegen einen Verweis getauscht/);
  assert.deepEqual(readdirSync(autosave), [], "nichts im Autosave, auch keine Temp-Datei");

  // Im Dialog ohne Endung getippt („rennen“ → „rennen.3mf“): entsteht die Datei zwischen Nachsehen und Einsetzen (ein
  // zweites Speichern, ein Sync-Dienst), wird sie nicht ersetzt – der Dialog hat nach ihr nicht gefragt
  electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(o, "rennen") });
  const anderer = () => writeFileSync(join(o, "rennen.3mf"), "fremd");
  assert.match(await nein(mitFs(vorDemSchreiben(anderer), () => ipc(a, "speichern", "teil.3mf", bytes("drei"), null))), /^„rennen\.3mf“ gibt es schon – im Dialog mit Endung wählen, um sie zu ersetzen/);
  assert.equal(text(join(o, "rennen.3mf")), "fremd", "die andere Datei bleibt");
  assert.deepEqual(tempReste(o), []);
  const log = join(nutzer, "formwerk.log");
  await warten(() => existsSync(log) && text(log).includes("„rennen.3mf“ gibt es schon") && text(log).includes("gegen einen Verweis getauscht"), "Konflikt und Tausch im Protokoll");
  await beenden(a);
});

await test("Sicherungskopien: die bisherige Datei bleibt als harter Link (kein Kopieren), ältere rücken weiter, höchstens die gewählte Zahl; ohne harte Links und bei einem Verweis wird kopiert", async () => {
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: neuerOrdner() });
  const o = neuerOrdner("formwerk-p5-sicherung-");
  const ziel = join(o, "teil.3mf");
  const sicherung = (i) => join(o, `teil (Sicherung ${i}).3mf`);
  const speichern = (inhalt, n = 2) => ipc(a, "speichern", "teil.3mf", bytes(inhalt), ziel, n);
  assert.equal(await speichern("v1"), ziel);
  assert.deepEqual(readdirSync(o), ["teil.3mf"], "neue Datei: nichts zu sichern");
  const inode1 = statSync(ziel).ino;
  assert.equal(await speichern("v2"), ziel);
  assert.equal(text(sicherung(1)), "v1");
  assert.equal(statSync(sicherung(1)).ino, inode1, "Sicherung 1 ist die bisherige Datei selbst (harter Link), keine Kopie");
  assert.equal(statSync(sicherung(1)).nlink, 1, "nach dem Speichern der einzige Name des alten Inhalts");
  assert.notEqual(statSync(ziel).ino, inode1);
  await speichern("v3");
  assert.deepEqual([text(ziel), text(sicherung(1)), text(sicherung(2))], ["v3", "v2", "v1"]);
  await speichern("v4");
  assert.deepEqual([text(ziel), text(sicherung(1)), text(sicherung(2))], ["v4", "v3", "v2"]);
  assert.deepEqual(readdirSync(o).sort(), ["teil (Sicherung 1).3mf", "teil (Sicherung 2).3mf", "teil.3mf"], "v1 ist herausgefallen, keine Temp-Reste");
  // Anzahl 1: die vorhandene Sicherung 1 wird ersetzt, Sicherung 2 bleibt unberührt liegen
  await speichern("v5", 1);
  assert.deepEqual([text(ziel), text(sicherung(1)), text(sicherung(2))], ["v5", "v4", "v2"]);
  // Dateisystem ohne harte Links (FAT, exFAT): Kopie statt Link – gleicher Inhalt, eigener Inode
  const inode5 = statSync(ziel).ino;
  assert.equal(await mitFs({ link: () => async () => { throw fsFehler("EPERM"); } }, () => speichern("v6", 1)), ziel);
  assert.equal(text(sicherung(1)), "v5");
  assert.notEqual(statSync(sicherung(1)).ino, inode5, "kopiert");
  // Projektpfad ist ein Verweis: gesichert wird der Inhalt dahinter, nicht der Verweis
  const dahinter = join(o, "dahinter.3mf");
  writeFileSync(dahinter, "hinter dem Verweis");
  const verweis = join(o, "verweis.3mf");
  symlinkSync(dahinter, verweis);
  assert.equal(await ipc(a, "speichern", "verweis.3mf", bytes("neu"), verweis, 1), verweis);
  assert.equal(lstatSync(join(o, "verweis (Sicherung 1).3mf")).isFile(), true);
  assert.equal(text(join(o, "verweis (Sicherung 1).3mf")), "hinter dem Verweis");
  assert.equal(text(dahinter), "hinter dem Verweis");
  // Exporte (ohne sicherungen) bekommen keine Kopie
  writeFileSync(join(o, "export.stl"), "alt");
  assert.equal(await ipc(a, "speichern", "export.stl", bytes("neu"), join(o, "export.stl")), join(o, "export.stl"));
  assert.equal(existsSync(join(o, "export (Sicherung 1).stl")), false);
  assert.deepEqual(tempReste(o), []);
  await beenden(a);
});

await test("Sicherungskopie scheitert (weder Link noch Kopie): gespeichert wird trotzdem – die Antwort trägt die Warnung für die Oberfläche", async () => {
  const nutzer = neuerOrdner();
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nutzer });
  const o = neuerOrdner("formwerk-p5-sicherung-");
  const ziel = join(o, "teil.3mf");
  assert.equal(await ipc(a, "speichern", "teil.3mf", bytes("v1"), ziel, 1), ziel);
  const antwort = await mitFs({ link: () => async () => { throw fsFehler("EPERM"); }, copyFile: () => async () => { throw fsFehler("ENOSPC"); } }, () => ipc(a, "speichern", "teil.3mf", bytes("v2"), ziel, 1));
  assert.deepEqual(antwort, { pfad: ziel, warnung: "Sicherungskopie „teil (Sicherung 1).3mf“ ließ sich nicht anlegen: kein Platz mehr auf dem Datenträger (ENOSPC)" });
  assert.equal(text(ziel), "v2", "das Speichern hängt nicht an der Sicherungskopie");
  assert.deepEqual(readdirSync(o), ["teil.3mf"]);
  await warten(() => text(join(nutzer, "formwerk.log")).includes("[sicherung]"), "Fehlschlag im Protokoll");
  await beenden(a);
});

await test("Sicherungskopie einer schreibgeschützten Datei (0444) auf dem Kopierweg – hinter einem Verweis und ohne harte Links: die Kopie trägt deren Rechte und wird trotzdem durchgeschrieben (über einen Lese-Handle), keine Warnung", async () => {
  if (process.getuid?.() === 0) return; // root darf auch 0444 zum Schreiben öffnen – dort zeigte der Test nichts
  const a = await mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: neuerOrdner() });
  const o = neuerOrdner("formwerk-p5-sicherung-");
  // hinter einem Verweis: gesichert wird der Inhalt dahinter, per Kopie
  const dahinter = join(o, "dahinter.3mf");
  writeFileSync(dahinter, "schreibgeschützt");
  chmodSync(dahinter, 0o444);
  const verweis = join(o, "verweis.3mf");
  symlinkSync(dahinter, verweis);
  assert.equal(await ipc(a, "speichern", "verweis.3mf", bytes("neu"), verweis, 1), verweis, "gespeichert ohne Warnung");
  const kopie = join(o, "verweis (Sicherung 1).3mf");
  assert.deepEqual([lstatSync(kopie).isFile(), text(kopie), statSync(kopie).mode & 0o777], [true, "schreibgeschützt", 0o444]);
  // ohne harte Links (FAT, exFAT): die schreibgeschützte bisherige Datei wird kopiert
  const ziel = join(o, "teil.3mf");
  writeFileSync(ziel, "v1");
  chmodSync(ziel, 0o444);
  const antwort = await mitFs({ link: () => async () => { throw fsFehler("EPERM"); } }, () => ipc(a, "speichern", "teil.3mf", bytes("v2"), ziel, 1));
  assert.equal(antwort, ziel, "gespeichert ohne Warnung");
  assert.deepEqual([text(ziel), text(join(o, "teil (Sicherung 1).3mf"))], ["v2", "v1"]);
  assert.deepEqual(tempReste(o), []);
  await beenden(a);
});

// Eine Sitzung mit Autosave, die nicht sauber endet: der Hauptprozess wird nicht beendet, der nächste startet auf
// demselben Nutzerordner (wie nach kill -9)
const sitzungPfad = (nutzer, ...rest) => join(nutzer, "autosave", ...rest);
const wartendPfad = (nutzer, nr, datei = "projekt.3mf") => join(nutzer, "autosave-vorher", String(nr), datei);
const startenIn = (nutzer) => mainStarten({ FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: nutzer });
const info = (name) => JSON.stringify({ name, pfad: null, zeit: "2026-11-16T10:00:00.000Z", objekte: 1 });

await test("Wiederherstellung wartet: ein neuer Autosave ersetzt sie nicht, ein zweiter Absturz vor der Entscheidung verliert sie nicht, Verwerfen und Wiederherstellen räumen genau sie weg", async () => {
  const nutzer = neuerOrdner();
  const erste = await startenIn(nutzer);
  assert.equal((await ipc(erste, "sitzung-lesen")).angebot, null, "frischer Nutzerordner: nichts wiederherzustellen");
  await ipc(erste, "sitzung-schreiben", bytes("Stand A"), info("A"));
  await ipc(erste, "sitzung-schreiben", bytes("Stand A2"), info("A2")); // der spätere Autosave derselben Sitzung ersetzt den früheren
  assert.equal(text(sitzungPfad(nutzer, "projekt.3mf")), "Stand A2");
  assert.equal(existsSync(join(nutzer, "autosave-vorher")), false);
  assert.deepEqual(tempReste(sitzungPfad(nutzer)), []);

  // Absturz. Die zweite Sitzung bekommt A2 angeboten …
  const zweite = await startenIn(nutzer);
  const { angebot } = await ipc(zweite, "sitzung-lesen");
  assert.equal(Buffer.from(angebot.daten).toString(), "Stand A2");
  assert.deepEqual([angebot.info, angebot.kennung, angebot.datei, angebot.weitere], [info("A2"), "1", "projekt.3mf", 0]);
  // … entscheidet nicht und arbeitet weiter: ihr Autosave liegt daneben, die wartende bleibt bitgleich
  await ipc(zweite, "sitzung-schreiben", bytes("Stand B"), info("B"));
  assert.equal(text(wartendPfad(nutzer, 1)), "Stand A2", "der neue Autosave hat die wartende Wiederherstellung nicht ersetzt");
  assert.equal(text(wartendPfad(nutzer, 1, "info.json")), info("A2"));
  assert.equal(text(sitzungPfad(nutzer, "projekt.3mf")), "Stand B");
  // „alles gespeichert“ räumt nur den Autosave der laufenden Sitzung weg
  await ipc(zweite, "sitzung-loeschen");
  assert.equal(existsSync(sitzungPfad(nutzer)), false);
  assert.equal(text(wartendPfad(nutzer, 1)), "Stand A2");
  await ipc(zweite, "sitzung-schreiben", bytes("Stand B2"), info("B2"));

  // Zweiter Absturz, bevor entschieden wurde: jetzt warten beide, die jüngere zuerst
  const dritte = await startenIn(nutzer);
  const b = (await ipc(dritte, "sitzung-lesen")).angebot;
  assert.deepEqual([Buffer.from(b.daten).toString(), b.kennung, b.weitere], ["Stand B2", "2", 1]);
  assert.equal(text(wartendPfad(nutzer, 1)), "Stand A2", "die ältere wartet weiter");
  assert.equal(existsSync(sitzungPfad(nutzer)), false, "der liegengebliebene Autosave ist beiseitegelegt");
  // Verwerfen nimmt genau die eine weg und liefert die nächste
  const a2 = (await ipc(dritte, "sitzung-entscheiden", "2", "verwerfen")).angebot;
  assert.deepEqual([Buffer.from(a2.daten).toString(), a2.kennung, a2.weitere], ["Stand A2", "1", 0]);
  assert.equal(existsSync(join(nutzer, "autosave-vorher", "2")), false);
  assert.equal(text(wartendPfad(nutzer, 1)), "Stand A2");
  // Wiederherstellen macht sie zum Autosave der laufenden Sitzung (der Stand ist noch ungespeichert); deren eigener
  // Autosave (C) wird dabei nicht gelöscht, sondern wartet jetzt selbst – verworfen wartet nichts mehr
  await ipc(dritte, "sitzung-schreiben", bytes("Stand C"), info("C"));
  const c = (await ipc(dritte, "sitzung-entscheiden", "1", "wiederherstellen")).angebot;
  assert.deepEqual([Buffer.from(c.daten).toString(), c.kennung, c.beiseite], ["Stand C", "2", true]);
  assert.equal(text(sitzungPfad(nutzer, "projekt.3mf")), "Stand A2");
  assert.equal(text(sitzungPfad(nutzer, "info.json")), info("A2"));
  assert.equal((await ipc(dritte, "sitzung-entscheiden", "2", "verwerfen")).angebot, null);
  assert.equal(existsSync(join(nutzer, "autosave-vorher")), false);
  // Absturz gleich nach dem Wiederherstellen: der Stand wird wieder angeboten
  const vierte = await startenIn(nutzer);
  const nochmal = (await ipc(vierte, "sitzung-lesen")).angebot;
  assert.deepEqual([Buffer.from(nochmal.daten).toString(), nochmal.kennung, nochmal.weitere], ["Stand A2", "1", 0]);
  // Unbekannte Kennungen und Pfadtricks entscheiden nichts
  for (const k of ["../autosave", "1/..", "0", "", "abc", 1, null]) await assert.rejects(() => ipc(vierte, "sitzung-entscheiden", k, "verwerfen"), /Unbekannte Wiederherstellung/, String(k));
  await assert.rejects(() => ipc(vierte, "sitzung-entscheiden", "1", "loeschen"), /Wahl muss/);
  // Eine Kennung, die es nicht (mehr) gibt: klarer Fehler statt stillem Erfolg – und nichts geändert
  for (const wahl of ["verwerfen", "wiederherstellen"]) await assert.rejects(() => ipc(vierte, "sitzung-entscheiden", "7", wahl), /nicht mehr vorhanden/, wahl);
  assert.equal(text(wartendPfad(nutzer, 1)), "Stand A2");
  // sauberes Ende, ohne entschieden zu haben: sie wartet auch beim fünften Start noch
  await ipc(vierte, "sitzung-loeschen");
  const fuenfte = await startenIn(nutzer);
  assert.equal((await ipc(fuenfte, "sitzung-lesen")).angebot.kennung, "1");
  assert.equal((await ipc(fuenfte, "sitzung-entscheiden", "1", "verwerfen")).angebot, null);
  assert.equal(existsSync(join(nutzer, "autosave-vorher")), false);
  assert.equal((await ipc(fuenfte, "sitzung-lesen")).angebot, null);
  for (const x of [erste, zweite, dritte, vierte, fuenfte]) await beenden(x);
});

await test("Sicherung ohne brauchbare info.json (fehlt, kaputt): sie bleibt und wird angeboten – mit dem, was die Datei hergibt; „alles gespeichert“ löscht sie nicht", async () => {
  for (const [fall, zerstoeren, erwartet] of [
    ["fehlt", (n) => rmSync(sitzungPfad(n, "info.json")), null],
    ["kaputt", (n) => writeFileSync(sitzungPfad(n, "info.json"), "{kap"), "{kap"],
    ["zu groß", (n) => writeFileSync(sitzungPfad(n, "info.json"), "x".repeat(64 * 1024 + 1)), null],
  ]) {
    const nutzer = neuerOrdner();
    const erste = await startenIn(nutzer);
    await ipc(erste, "sitzung-lesen");
    await ipc(erste, "sitzung-schreiben", bytes("Stand ohne Angaben"), info("Halter"));
    zerstoeren(nutzer);
    const stand = new Date("2026-11-15T08:30:00.000Z");
    utimesSync(sitzungPfad(nutzer, "projekt.3mf"), stand, stand);
    const zweite = await startenIn(nutzer);
    const { angebot } = await ipc(zweite, "sitzung-lesen");
    assert.ok(angebot, `${fall}: die Sicherung wird angeboten`);
    assert.equal(Buffer.from(angebot.daten).toString(), "Stand ohne Angaben", fall);
    // Name aus dem Dateinamen, Zeit aus der Datei – die Oberfläche kennzeichnet sie als unvollständig
    assert.deepEqual([angebot.info, angebot.datei, angebot.zeit, angebot.kennung], [erwartet, "projekt.3mf", "2026-11-15T08:30:00.000Z", "1"], fall);
    await ipc(zweite, "sitzung-loeschen");
    assert.equal(text(wartendPfad(nutzer, 1)), "Stand ohne Angaben", `${fall}: nicht still gelöscht`);
    const dritte = await startenIn(nutzer);
    assert.equal((await ipc(dritte, "sitzung-lesen")).angebot?.kennung, "1", `${fall}: auch beim nächsten Start noch da`);
    for (const x of [erste, zweite, dritte]) await beenden(x);
  }
});

await test("Autosave: voller Datenträger → klare Meldung, der vorige Autosave bleibt ganz; Angaben ohne Projekt sind keine Sicherung", async () => {
  const nutzer = neuerOrdner();
  const a = await startenIn(nutzer);
  await ipc(a, "sitzung-lesen");
  await ipc(a, "sitzung-schreiben", bytes("guter Stand"), info("gut"));
  const f = await mitFs(VOLL, () => ipc(a, "sitzung-schreiben", bytes("passt nicht mehr auf die Platte"), info("neu")).then(() => null, (e) => e));
  assert.equal(f?.message, "kein Platz mehr auf dem Datenträger (ENOSPC)");
  assert.equal(text(sitzungPfad(nutzer, "projekt.3mf")), "guter Stand");
  assert.equal(text(sitzungPfad(nutzer, "info.json")), info("gut"));
  assert.deepEqual(readdirSync(sitzungPfad(nutzer)).sort(), ["info.json", "projekt.3mf"]);
  await ipc(a, "sitzung-loeschen");
  // Absturz, bevor das erste Projekt geschrieben war: nur Angaben und eine Temp-Datei – nichts anzubieten
  mkdirSync(sitzungPfad(nutzer), { recursive: true });
  writeFileSync(sitzungPfad(nutzer, "info.json"), info("nur Angaben"));
  writeFileSync(sitzungPfad(nutzer, `.formwerk-${2 ** 22 + 7}-0123456789ab.tmp`), "halb");
  const b = await startenIn(nutzer);
  assert.equal((await ipc(b, "sitzung-lesen")).angebot, null);
  assert.equal(existsSync(sitzungPfad(nutzer)), false);
  assert.equal(existsSync(join(nutzer, "autosave-vorher")), false);
  for (const x of [a, b]) await beenden(x);
});

await test("Start räumt Temp-Dateien früherer Abstürze im Nutzerordner weg (nur das eigene Muster); Einstellungsdateien werden atomar geschrieben", async () => {
  const nutzer = neuerOrdner();
  const tot = 2 ** 22 + 7;
  mkdirSync(join(nutzer, "rezepte"));
  const reste = [join(nutzer, `.formwerk-${tot}-0123456789ab.tmp`), join(nutzer, "rezepte", `.formwerk-${tot}-ffffffffffff.tmp`)];
  for (const r of reste) writeFileSync(r, "rest");
  writeFileSync(join(nutzer, "eigene-notiz.tmp"), "bleibt");
  const a = await startenIn(nutzer);
  await warten(() => reste.every((r) => !existsSync(r)), "Reste weg");
  assert.equal(text(join(nutzer, "eigene-notiz.tmp")), "bleibt");
  await ipc(a, "autosave-schreiben", '{"alt":1}');
  await ipc(a, "autosave-schreiben", '{"alt":2}');
  assert.equal(await ipc(a, "autosave-lesen"), '{"alt":2}');
  assert.match(await ipc(a, "slicer-oeffnen", "Mein Teil.3mf", bytes("für den Slicer"), { wahl: "" }), /^Testmodus, nicht gestartet: /);
  assert.equal(text(join(nutzer, "an-slicer", "Mein Teil.3mf")), "für den Slicer");
  assert.deepEqual([...tempReste(nutzer), ...tempReste(join(nutzer, "an-slicer"))], []);
  assert.equal(readdirSync(nutzer).some((x) => x.endsWith(".tmp") && x !== "eigene-notiz.tmp"), false, "auch keine autosave.json.tmp mehr");
  await beenden(a);
});

await test("Autosave-Marke über die Brücke: Melden und Wiederherstellen geben eine neue; sitzung-schreiben und sitzung-loeschen mit veralteter Marke werden mit klarer Meldung abgewiesen und ändern nichts", async () => {
  const nutzer = neuerOrdner();
  const erste = await startenIn(nutzer);
  await ipc(erste, "sitzung-schreiben", bytes("Stand A"), info("A"), (await ipc(erste, "sitzung-lesen")).marke);
  // Absturz. Die zweite Sitzung schreibt B und stellt dann A wieder her
  const zweite = await startenIn(nutzer);
  const l = await ipc(zweite, "sitzung-lesen");
  await ipc(zweite, "sitzung-schreiben", bytes("Stand B"), info("B"), l.marke);
  const e = await ipc(zweite, "sitzung-entscheiden", l.angebot.kennung, "wiederherstellen");
  assert.equal(typeof e.marke, "number");
  assert.notEqual(e.marke, l.marke);
  // Ein Autosave von B, der vor dem Wiederherstellen begann, kommt zu spät an
  const spaet = await ipc(zweite, "sitzung-schreiben", bytes("Stand B, zu spät"), info("B"), l.marke).then(() => null, (f) => f);
  assert.match(spaet?.message ?? "kein Fehler", /^Abgewiesen: .*\(veraltete Marke\) – nichts geändert$/);
  await assert.rejects(() => ipc(zweite, "sitzung-loeschen", l.marke), /veraltete Marke/);
  assert.deepEqual([text(sitzungPfad(nutzer, "projekt.3mf")), text(sitzungPfad(nutzer, "info.json"))], ["Stand A", info("A")], "die wiederhergestellte Sicherung bleibt");
  await ipc(zweite, "sitzung-schreiben", bytes("Stand A2"), info("A2"), e.marke);
  assert.equal(text(sitzungPfad(nutzer, "projekt.3mf")), "Stand A2");
  await warten(() => text(join(nutzer, "formwerk.log")).includes("veraltete Marke"), "Abweisung im Protokoll");
  for (const x of [erste, zweite]) await beenden(x);
});

await test("Dateien per Pfad lesen (Zuletzt, Übergabe, Bilder für Relief/Stempel): autosave/ und autosave-vorher/ im Nutzerordner sind gesperrt – anderswo geht es", async () => {
  const nutzer = neuerOrdner();
  const a = await startenIn(nutzer);
  for (const p of [sitzungPfad(nutzer, "projekt.3mf"), wartendPfad(nutzer, 1), wartendPfad(nutzer, 1, "bild.png")]) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, "Sicherung");
  }
  for (const p of [sitzungPfad(nutzer, "projekt.3mf"), wartendPfad(nutzer, 1)]) await assert.rejects(() => ipc(a, "projekt-lesen-pfad", p), /gesperrten Ort/, p);
  await assert.rejects(() => ipc(a, "datei-lesen", wartendPfad(nutzer, 1, "bild.png"), [".png"]), /gesperrten Ort/);
  assert.deepEqual([text(sitzungPfad(nutzer, "projekt.3mf")), text(wartendPfad(nutzer, 1))], ["Sicherung", "Sicherung"]);
  const anders = join(neuerOrdner(), "teil.3mf");
  writeFileSync(anders, "Projekt");
  assert.equal(Buffer.from((await ipc(a, "projekt-lesen-pfad", anders)).daten).toString(), "Projekt");
  await beenden(a);
});

console.log(`\nAlle ${n} Hauptprozess-Tests bestanden.`);
