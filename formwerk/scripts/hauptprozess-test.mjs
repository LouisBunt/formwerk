// Hauptprozess-Härtung (P5) ohne echtes Electron: main.cjs und kernprozess.cjs laufen gegen ein nachgebautes
// „electron“-Modul. Geprüft: Einzelinstanz-Sperre nach setPath, Startseite 2.0/0.1, Hintergrund-Drosselung,
// zweiter Start holt das Fenster nach vorn (und meldet/protokolliert das), Sitzungsordner gehören genau einem
// Prozess – auch neben einer laufenden Version ohne Sperre (unter Linux an --user-data-dir erkannt).
// Das echte Zusammenspiel (Chromium-Sperre, Kern-Journal) prüft e2e/einzelinstanz.spec.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
const test = async (name, f) => (await f(), n++, console.log(`✓ ${name}`));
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

// lastMs: der nachgebaute Kern-Host braucht so lange zum Beenden (Last nachstellen)
function attrappe({ nutzer, sperreFrei = true, lastMs = 0 }) {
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
      this.webContents = { on() {}, setWindowOpenHandler() {} };
      fenster.push(this);
    }
    loadURL(url) { this.url = url; }
    isDestroyed() { return this.zerstoert; }
    isMinimized() { return this.minimiert; }
    restore() { this.minimiert = false; this.log.push("restore"); }
    show() { this.log.push("show"); }
    focus() { this.log.push("focus"); }
    static getAllWindows() { return fenster.filter((f) => !f.zerstoert); }
  }
  const pfade = { userData: nutzer };
  const app = {
    isPackaged: false,
    setPath(name, wert) { aufrufe.push(`setPath:${name}`); pfade[name] = wert; },
    getPath(name) { return pfade[name] ?? nutzer; },
    requestSingleInstanceLock() { aufrufe.push("lock"); return sperreFrei; },
    quit() { aufrufe.push("quit"); beendet(); },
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
  electron = {
    app, BrowserWindow, utilityProcess,
    dialog: {}, net: {}, shell: {},
    ipcMain: { on() {}, handle() {} },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    MessageChannelMain: class {},
  };
  return { app, aufrufe, fenster, forks, quit, bereitMachen: () => bereit?.() };
}

// main.cjs liest die Umgebung beim Laden – je Fall frisch laden
async function mainStarten(env, optionen = {}) {
  const alt = { ...process.env };
  // FORMWERK_OHNE_NATIV (test:ci setzt es) schaltete hier den Kern-Host ab – die Attrappe braucht ihn
  for (const k of ["FORMWERK_TEST", "FORMWERK_NUTZERDATEN", "FORMWERK_UI", "FORMWERK_FERN", "VITE_DEV_SERVER_URL", "FORMWERK_OHNE_NATIV"]) delete process.env[k];
  Object.assign(process.env, env);
  delete require.cache[MAIN];
  delete require.cache[KERN];
  const a = attrappe({ nutzer: neuerOrdner(), ...optionen });
  try {
    require(MAIN);
  } finally {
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
  assert.deepEqual(a.fenster[0].optionen.webPreferences.additionalArguments, ["--formwerk-test"]);
  await beenden(a);
});

await test("Normalbetrieb: Startseite 2.0, Fernsteuerung an → keine Hintergrund-Drosselung", async () => {
  const a = await mainStarten({});
  assert.deepEqual(a.aufrufe, ["lock", "whenReady"]);
  assert.equal(a.fenster[0].url, "app://bundle/formwerk2.html");
  assert.equal(a.fenster[0].optionen.webPreferences.backgroundThrottling, false);
  assert.deepEqual(a.fenster[0].optionen.webPreferences.additionalArguments, []);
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

// ── kernprozess.cjs: Sitzungsordner ──────────────────────────────────────────────────────────────
function kernStarten(nutzer, lastMs = 0) {
  delete require.cache[KERN];
  const a = attrappe({ nutzer, lastMs });
  const meldungen = [];
  require(KERN)(() => true, (...t) => meldungen.push(t.join(" ")));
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

await test("Altbestand ohne Sperre (Version vor P5, beendet) und kaputte Sperre werden übernommen – mit Protokoll", async () => {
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

await test("Sperre inzwischen fremd oder weg: Beenden lässt den Ordner stehen", async () => {
  for (const ersatz of [{ pid: TOT, start: null }, null]) {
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

console.log(`\nAlle ${n} Hauptprozess-Tests bestanden.`);
