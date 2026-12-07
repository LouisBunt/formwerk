// Fern-Transport (electron/fern/*.cjs) in reinem Node, gegen eine Attrappe statt der Oberfläche: Rechte 0700/0600,
// veraltete Sockets, Symlink-Angriffe, JSON-RPC-Hülle, Allowlist, _meta, Zeitlimits, $/abbrechen, FIFO-Schlange,
// Grenzen (32 offene Aufrufe, Verbindungen, Zeile 64 MiB, Antwort), Verbindungsende, Sidecar und Pfadprüfung.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as warten } from "node:timers/promises";
import { ABBRUCH, FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, FernFehler, GRENZEN, METHODEN, fehlerAusAntwort, fehlerObjekt, methodeEintrag } from "../electron/fern/methoden.cjs";
import { atomarSchreiben, dateiLesen, dateiSchreiben, pfadPruefen } from "../electron/fern/pfade.cjs";
import fernsteuerung from "../electron/fernsteuerung.cjs";
import { fernServerStarten, sidecarZu, socketAusUmgebung, standardOrdner } from "../electron/fern/server.cjs";

let n = 0;
const test = async (name, f) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};

// Kurzer Basisordner: Unix-Socket-Pfade dürfen höchstens 107 Byte lang sein
// echt (ohne Symlinks), weil atomarSchreiben/dateiLesen symlinkfreie Ordner verlangen
const basis = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir().length <= 40 ? os.tmpdir() : "/tmp", "fw-fern-")));
process.on("exit", () => fs.rmSync(basis, { recursive: true, force: true }));
let ordnerNr = 0;
const neuerOrdner = () => {
  const p = path.join(basis, `t${++ordnerNr}`);
  fs.mkdirSync(p, { mode: 0o700 });
  return p;
};
const rechte = (p) => fs.lstatSync(p).mode & 0o777;
const UID = process.getuid();

async function bis(bedingung, ms = 3000) {
  const t0 = Date.now();
  while (!bedingung()) {
    if (Date.now() - t0 > ms) throw new Error("Bedingung nicht rechtzeitig erfüllt");
    await warten(5);
  }
}

// Fängt den Fehler einer synchronen Funktion (für Prüfungen an Kürzel und Daten)
function fang(f) {
  try {
    f();
  } catch (e) {
    return e;
  }
  assert.fail("Fehler erwartet");
}

async function wirft(f, kuerzel) {
  let fehler = null;
  try {
    await f();
  } catch (e) {
    fehler = e;
  }
  assert.ok(fehler, `erwartet: Fehler ${kuerzel}`);
  assert.equal(fehler.kuerzel, kuerzel, `erwartet ${kuerzel}, bekommen ${fehler.kuerzel}: ${fehler.message}`);
  return fehler;
}

// Minimaler NDJSON-Client: Antworten nach id, alles mit id null (Hüllenfehler) in eine eigene Schlange
class Client {
  static verbinden(socket) {
    return new Promise((erfuellen, ablehnen) => {
      const s = net.connect(socket);
      s.once("connect", () => erfuellen(new Client(s)));
      s.once("error", ablehnen);
    });
  }
  constructor(s) {
    this.s = s;
    this.id = 1;
    this.offen = new Map();
    this.sonstige = [];
    this.wartende = [];
    this.rest = "";
    this.ende = new Promise((r) => s.once("end", r));
    this.zu = new Promise((r) => s.once("close", r));
    s.setEncoding("utf8");
    s.on("error", () => {});
    s.on("data", (d) => {
      this.rest += d;
      for (let i; (i = this.rest.indexOf("\n")) >= 0; ) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        const m = JSON.parse(zeile);
        if (m.id !== null && this.offen.has(m.id)) {
          const r = this.offen.get(m.id);
          this.offen.delete(m.id);
          r(m);
        } else if (this.wartende.length) this.wartende.shift()(m);
        else this.sonstige.push(m);
      }
    });
  }
  roh(text) {
    this.s.write(text);
  }
  senden(obj) {
    this.s.write(`${JSON.stringify(obj)}\n`);
  }
  anfrage(method, params, id = this.id++) {
    const p = new Promise((r) => this.offen.set(id, r));
    this.senden({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    return p;
  }
  async ok(method, params) {
    const m = await this.anfrage(method, params);
    assert.ok(!m.error, `${method}: ${JSON.stringify(m.error)}`);
    return m.result;
  }
  async fehler(method, params, nummer) {
    const m = await this.anfrage(method, params);
    assert.ok(m.error, `${method}: Fehler ${nummer} erwartet, bekommen ${JSON.stringify(m.result)}`);
    if (nummer !== undefined) assert.equal(m.error.code, nummer, `${method}: ${JSON.stringify(m.error)}`);
    return m.error;
  }
  naechste() {
    return this.sonstige.length ? Promise.resolve(this.sonstige.shift()) : new Promise((r) => this.wartende.push(r));
  }
  abbrechen(id) {
    this.senden({ jsonrpc: "2.0", method: "$/abbrechen", params: { id } });
  }
  schliessen() {
    this.s.destroy();
  }
}

// Attrappe der Oberfläche: zeichnet jeden weitergeleiteten Aufruf samt Signal auf, Verhalten je Test
function attrappe() {
  const aufrufe = [];
  let verhalten = async (methode, params) => ({ methode, params });
  return {
    aufrufe,
    set verhalten(f) {
      verhalten = f;
    },
    async weiterleiten(methode, params, signal, kontext) {
      const e = { methode, params, signal, kontext, grund: null, start: Date.now() };
      aufrufe.push(e);
      signal.addEventListener("abort", () => (e.grund = signal.reason), { once: true });
      return verhalten(methode, params, signal, kontext, e);
    },
  };
}
// Hängt, bis abgebrochen wird – wie ein Befehl, der auf Antworten wartet
const haengen = (signal) => new Promise((_, ab) => signal.addEventListener("abort", () => ab(new FernFehler("abgebrochen", "weg")), { once: true }));

const protokollZeilen = [];
async function starten(o = {}) {
  const ordner = neuerOrdner();
  const a = attrappe();
  const server = await fernServerStarten({
    ordner: path.join(ordner, "formwerk"),
    app: { name: "formwerk", version: "9.9.9" },
    weiterleiten: a.weiterleiten,
    protokoll: (...t) => protokollZeilen.push(t.join(" ")),
    ...o,
  });
  return { server, a, ordner };
}

// ── Vertrag ─────────────────────────────────────────────────────────────────────────────────────────────
await test("Fehlercodes eindeutig, JSON-RPC-Nummern, alle Kürzel vorhanden", () => {
  const nummern = Object.values(FEHLER);
  assert.equal(new Set(nummern).size, nummern.length);
  assert.deepEqual([FEHLER.parse, FEHLER.anfrage, FEHLER.methode_unbekannt, FEHLER.params, FEHLER.intern], [-32700, -32600, -32601, -32602, -32603]);
  for (const k of ["kein_fenster", "zeitlimit", "abgebrochen", "antwort_passt_nicht", "kern_fehler", "pfad_unzulaessig", "belegt", "ueberlastet", "zu_gross", "pausiert", "gestoppt", "stapel_fehler", "mehrdeutig"]) {
    assert.ok(FEHLER[k] <= -32000 && FEHLER[k] > -32100, k);
  }
  const f = fehlerObjekt(new FernFehler("antwort_passt_nicht", "Antwort 2 passt nicht", { index: 1, code: "fälschung" }));
  assert.deepEqual(f, { code: -32007, message: "Antwort 2 passt nicht", data: { index: 1, code: "antwort_passt_nicht" } });
  const zurueck = fehlerAusAntwort(f);
  assert.equal(zurueck.kuerzel, "antwort_passt_nicht");
  assert.equal(zurueck.daten.index, 1);
  assert.equal(fehlerAusAntwort({ code: -32003, message: "x" }).kuerzel, "zeitlimit");
  assert.equal(fehlerObjekt(new Error("kaputt")).code, FEHLER.intern);
  assert.equal(new FernFehler("gibtsnicht", "x").kuerzel, "intern");
  assert.equal(GRENZEN.zeileBytes, 64 * 1024 * 1024);
  assert.equal(GRENZEN.offenJeVerbindung, 32);
  // Protokoll 3: druckerfrei, neutrale Namen auf der Leitung; Codes für Live, Stapel, Namen und abgewiesene Version
  assert.equal(FERN_PROTOKOLL, 3);
  assert.equal(FEHLER.version, -32025);
  assert.deepEqual([FEHLER.pausiert, FEHLER.gestoppt, FEHLER.stapel_fehler, FEHLER.mehrdeutig], [-32021, -32022, -32023, -32024]);
  assert.ok(Array.isArray(FAEHIGKEITEN) && Object.isFrozen(FAEHIGKEITEN));
  assert.deepEqual(ABBRUCH, { client: "client", zeitlimit: "zeitlimit" });
});

await test("Allowlist: Protokoll 2 (druckerfrei, app.beenden, fenster.setzen; B additiv), Einträge stimmig, keine internen Namen", () => {
  const v2 = ["hallo", "status", "app.beenden", "fenster.setzen", "szene.lesen", "objekt.info", "teile.suchen", "auswahl.setzen", "befehle.liste", "befehl.ausfuehren", "befehl.antworten",
    "befehl.anforderung", "befehl.abbrechen", "verlauf.lesen", "verlauf.rueckgaengig", "verlauf.wiederholen", "projekt.neu", "projekt.oeffnen",
    "projekt.speichern", "export.datei", "datei.importieren", "ansicht.bild", "ansicht.kamera", "meldungen.lesen", "erzeuger.setzen"];
  // Stapel und Verlauf: Objekt, Verlauf-Liste und Marken, Stapel, Ereignisse, Projekt einfügen/zuletzt/wiederherstellen
  const b = ["objekt.aendern", "verlauf.liste", "verlauf.marke", "verlauf.zuruecksetzen", "stapel.ausfuehren", "ereignisse.warten", "projekt.einfuegen", "projekt.zuletzt", "projekt.wiederherstellen"];
  // Lesen und Messen: Messen (lesend, frei), Anzeige im sichtbaren Fenster (Schlange), Logdatei (Hauptprozess, lesend)
  const d = ["messen", "ansicht.anzeige", "protokoll.lesen"];
  // Live-Modus – alle frei (nicht in der Schlange): sie wirken auf die Anzeige und müssen auch nach einem Stopp
  // antworten
  const e = ["live.lesen", "live.setzen", "live.auftrag", "live.freigeben", "live.uebergabe"];
  // Rezepte (ändernd in der Schlange; lesen und regal frei)
  const f = ["rezept.anlegen", "rezept.aufnehmen", "rezept.beenden", "rezept.lesen", "rezept.setzen", "rezept.aendern", "rezept.loeschen", "rezept.ablegen", "rezept.regal"];
  // 1.1: Kollisionen ganzer Szenen (lesend, frei)
  const k11 = ["kollisionen.pruefen"];
  // 1.4: Voll-CAD Parameter & Baugruppe
  const v14 = ["parameter.lesen", "parameter.setzen", "parameter.entfernen", "baugruppe.lesen"];
  assert.deepEqual(Object.keys(METHODEN).sort(), [...v2, ...b, ...d, ...e, ...f, ...k11, ...v14, "verlauf.springen", "erzeuger.schema", "erzeuger.anlegen"].sort());
  assert.deepEqual([METHODEN["kollisionen.pruefen"].ziel, METHODEN["kollisionen.pruefen"].schlange], ["renderer", false]);
  for (const m of e) assert.deepEqual([METHODEN[m].ziel, METHODEN[m].schlange], ["renderer", false], m);
  assert.deepEqual(f.map((m) => METHODEN[m].schlange), [true, true, true, false, true, true, true, true, false]);
  assert.ok(f.every((m) => METHODEN[m].ziel === "renderer"));
  assert.ok(METHODEN["live.uebergabe"].zeitlimitMs > 120_000, "Frist über der Wartezeit auf die Wahl des Nutzers");
  assert.deepEqual([METHODEN.messen.ziel, METHODEN.messen.schlange], ["renderer", false]);
  assert.deepEqual([METHODEN["ansicht.anzeige"].ziel, METHODEN["ansicht.anzeige"].schlange], ["renderer", true]);
  assert.deepEqual([METHODEN["protokoll.lesen"].ziel, METHODEN["protokoll.lesen"].schlange], ["main", false]);
  assert.equal(METHODEN["ereignisse.warten"].schlange, false, "Long-Poll ist lesend und frei");
  assert.ok(METHODEN["ereignisse.warten"].zeitlimitMs > 60_000, "Frist über der längsten Wartezeit");
  assert.deepEqual([METHODEN["stapel.ausfuehren"].schlange, METHODEN["stapel.ausfuehren"].zeitlimitMs, METHODEN["stapel.ausfuehren"].maxZeitlimitMs], [true, 600_000, 900_000]);
  assert.deepEqual(METHODEN["projekt.einfuegen"].datei, { param: "pfad", zweck: "projekt", art: "lesen", pflicht: true });
  for (const weg of ["druck.check", "einmessen.lesen", "einmessen.setzen"]) assert.equal(methodeEintrag(weg), null, `${weg} entfällt`);
  assert.equal(METHODEN["teile.suchen"].schlange, false, "v2: teile.suchen ist lesend");
  for (const [name, e] of Object.entries(METHODEN)) {
    assert.ok(e.ziel === "main" || e.ziel === "renderer", name);
    assert.equal(typeof e.schlange, "boolean", name);
    assert.ok(e.zeitlimitMs > 0 && e.zeitlimitMs <= e.maxZeitlimitMs, name);
    if (e.datei) assert.ok(["projekt", "export", "bild", "import"].includes(e.datei.zweck) && ["lesen", "schreiben"].includes(e.datei.art), name);
    assert.ok(Object.isFrozen(e), name);
  }
  assert.equal(METHODEN["befehl.abbrechen"].schlange, false, "muss an einem wartenden Befehl vorbei");
  assert.equal(METHODEN["befehl.ausfuehren"].schlange, true);
  for (const x of ["toString", "__proto__", "constructor", "_intern.projektDaten", "$/abbrechen", "kern.anfrage", 5]) assert.equal(methodeEintrag(x), null, String(x));
});

// ── Socket, Rechte, Symlinks ────────────────────────────────────────────────────────────────────────────
await test("Ort: XDG_RUNTIME_DIR, sonst tmp/formwerk-<uid>; Testmodus nur mit FORMWERK_FERN_SOCKET", () => {
  assert.equal(standardOrdner({ XDG_RUNTIME_DIR: "/run/user/1000" }), "/run/user/1000/formwerk");
  assert.equal(standardOrdner({}, "/tmp"), `/tmp/formwerk-${UID}`);
  assert.equal(standardOrdner({ XDG_RUNTIME_DIR: "relativ" }, "/tmp"), `/tmp/formwerk-${UID}`);
  assert.deepEqual(socketAusUmgebung({ XDG_RUNTIME_DIR: "/run/user/1000" }), { socket: "/run/user/1000/formwerk/fern.sock", eigenerOrdner: true });
  assert.equal(socketAusUmgebung({ FORMWERK_TEST: "1", XDG_RUNTIME_DIR: "/run/user/1000" }), null);
  assert.deepEqual(socketAusUmgebung({ FORMWERK_TEST: "1", FORMWERK_FERN_SOCKET: "/x/y/fern.sock" }), { socket: "/x/y/fern.sock", eigenerOrdner: false });
  assert.throws(() => socketAusUmgebung({ FORMWERK_FERN_SOCKET: "rel.sock" }), (e) => e.kuerzel === "pfad_unzulaessig");
  assert.equal(sidecarZu("/a/fern.sock"), "/a/fern.json");
  assert.equal(sidecarZu("/a/x"), "/a/x.json");
});

await test("Rechte: Ordner 0700, Socket 0600, Sidecar 0600 – auch bei umask 0", async () => {
  const xdg = neuerOrdner();
  const alt = process.umask(0);
  let server;
  try {
    server = await fernServerStarten({ umgebung: { XDG_RUNTIME_DIR: xdg }, app: { name: "formwerk", version: "9.9.9" } });
  } finally {
    process.umask(alt);
  }
  assert.equal(server.socket, path.join(xdg, "formwerk", "fern.sock"));
  assert.equal(rechte(path.join(xdg, "formwerk")), 0o700);
  assert.ok(fs.lstatSync(server.socket).isSocket());
  assert.equal(rechte(server.socket), 0o600);
  assert.equal(server.sidecar, path.join(xdg, "formwerk", "fern.json"));
  assert.equal(rechte(server.sidecar), 0o600);
  const sc = JSON.parse(fs.readFileSync(server.sidecar, "utf8"));
  assert.equal(sc.socket, server.socket);
  assert.equal(sc.pid, process.pid);
  assert.equal(sc.protokoll, FERN_PROTOKOLL);
  // v2: der MCP stellt seine Werkzeugliste nach dem Sidecar zusammen, ohne zu verbinden
  assert.deepEqual(sc.methoden, Object.keys(METHODEN));
  assert.deepEqual(sc.faehigkeiten, [...FAEHIGKEITEN]);
  assert.equal(sc.app, "formwerk");
  assert.equal(sc.version, "9.9.9");
  assert.ok(!Number.isNaN(Date.parse(sc.gestartet)));
  assert.equal(process.umask(), alt, "umask wieder hergestellt");
  await server.schliessen();
  assert.ok(!fs.existsSync(server.socket), "Socket weg");
  assert.ok(!fs.existsSync(server.sidecar), "Sidecar weg");
  assert.ok(fs.existsSync(path.join(xdg, "formwerk")), "Ordner bleibt");
});

await test("Ordner 0755 wird auf 0700 nachgezogen; für andere beschreibbar → abgelehnt", async () => {
  const o1 = path.join(neuerOrdner(), "formwerk");
  fs.mkdirSync(o1);
  fs.chmodSync(o1, 0o755);
  const s1 = await fernServerStarten({ ordner: o1 });
  assert.equal(rechte(o1), 0o700);
  await s1.schliessen();

  const o2 = path.join(neuerOrdner(), "formwerk");
  fs.mkdirSync(o2);
  fs.chmodSync(o2, 0o777);
  await wirft(() => fernServerStarten({ ordner: o2 }), "pfad_unzulaessig");
  assert.equal(rechte(o2), 0o777, "nicht angefasst");
  assert.deepEqual(fs.readdirSync(o2), []);

  // ausdrücklicher Socket-Pfad (Tests/E2E): fremder Ordner wird nicht umgestellt, aber ein für alle
  // beschreibbarer (wie /tmp) wird abgelehnt
  const o3 = neuerOrdner();
  fs.chmodSync(o3, 0o1777);
  await wirft(() => fernServerStarten({ socket: path.join(o3, "fern.sock") }), "pfad_unzulaessig");
  const o4 = neuerOrdner();
  fs.chmodSync(o4, 0o750);
  const s4 = await fernServerStarten({ socket: path.join(o4, "e2e.sock") });
  assert.equal(rechte(o4), 0o750, "Rechte des fremden Ordners bleiben");
  assert.equal(s4.sidecar, path.join(o4, "e2e.json"));
  assert.equal(rechte(s4.socket), 0o600);
  await s4.schliessen();
  // zu langer Socket-Pfad: klare Meldung statt EINVAL aus dem Kern
  await wirft(() => fernServerStarten({ socket: path.join(neuerOrdner(), "x".repeat(110) + ".sock") }), "pfad_unzulaessig");
});

await test("Symlink-Angriffe: Ordner-Link, Socket-Link, Sidecar-Link, fremde Datei am Socket-Pfad", async () => {
  // Ordner ist ein Symlink auf einen anderen Ordner
  const t1 = neuerOrdner();
  const ziel = path.join(t1, "ziel");
  fs.mkdirSync(ziel, { mode: 0o700 });
  fs.symlinkSync(ziel, path.join(t1, "formwerk"));
  await wirft(() => fernServerStarten({ ordner: path.join(t1, "formwerk") }), "pfad_unzulaessig");
  assert.deepEqual(fs.readdirSync(ziel), [], "im Link-Ziel nichts angelegt");
  // hängender Symlink als Ordner
  const t1b = neuerOrdner();
  fs.symlinkSync(path.join(t1b, "gibtsnicht"), path.join(t1b, "formwerk"));
  await wirft(() => fernServerStarten({ ordner: path.join(t1b, "formwerk") }), "pfad_unzulaessig");

  // Socket-Pfad ist ein Symlink
  const t2 = neuerOrdner();
  const opfer = path.join(t2, "opfer.txt");
  fs.writeFileSync(opfer, "wichtig");
  fs.mkdirSync(path.join(t2, "formwerk"), { mode: 0o700 });
  fs.symlinkSync(opfer, path.join(t2, "formwerk", "fern.sock"));
  await wirft(() => fernServerStarten({ ordner: path.join(t2, "formwerk") }), "pfad_unzulaessig");
  assert.ok(fs.lstatSync(path.join(t2, "formwerk", "fern.sock")).isSymbolicLink(), "Link nicht gelöscht");
  assert.equal(fs.readFileSync(opfer, "utf8"), "wichtig");

  // reguläre Datei am Socket-Pfad: nie löschen
  const t3 = neuerOrdner();
  fs.mkdirSync(path.join(t3, "formwerk"), { mode: 0o700 });
  fs.writeFileSync(path.join(t3, "formwerk", "fern.sock"), "daten");
  await wirft(() => fernServerStarten({ ordner: path.join(t3, "formwerk") }), "pfad_unzulaessig");
  assert.equal(fs.readFileSync(path.join(t3, "formwerk", "fern.sock"), "utf8"), "daten");

  // Sidecar vorab als Symlink auf ein Opfer: wird ersetzt, ohne dem Link zu folgen
  const t4 = neuerOrdner();
  const opfer4 = path.join(t4, "opfer.json");
  fs.writeFileSync(opfer4, "unberührt");
  fs.mkdirSync(path.join(t4, "formwerk"), { mode: 0o700 });
  fs.symlinkSync(opfer4, path.join(t4, "formwerk", "fern.json"));
  const s4 = await fernServerStarten({ ordner: path.join(t4, "formwerk") });
  assert.equal(fs.readFileSync(opfer4, "utf8"), "unberührt");
  const st = fs.lstatSync(s4.sidecar);
  assert.ok(st.isFile() && !st.isSymbolicLink());
  assert.equal(JSON.parse(fs.readFileSync(s4.sidecar, "utf8")).pid, process.pid);
  assert.deepEqual(fs.readdirSync(path.join(t4, "formwerk")).sort(), ["fern.json", "fern.sock"], "keine Temp-Reste");
  await s4.schliessen();

  // Sidecar lässt sich nicht schreiben (Ordner an seiner Stelle): Start scheitert sauber, Socket wieder weg
  const t5 = neuerOrdner();
  fs.mkdirSync(path.join(t5, "formwerk", "fern.json"), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(t5, "formwerk"), 0o700);
  await assert.rejects(() => fernServerStarten({ ordner: path.join(t5, "formwerk") }));
  assert.deepEqual(fs.readdirSync(path.join(t5, "formwerk")), ["fern.json"], "kein Socket, keine Temp-Reste");
});

await test("Veralteter Socket (Absturz) wird ersetzt, lebender nie", async () => {
  const ordner = path.join(neuerOrdner(), "formwerk");
  fs.mkdirSync(ordner, { mode: 0o700 });
  const sock = path.join(ordner, "fern.sock");
  // Prozess, der lauscht und hart stirbt: der Socket bleibt als Leiche liegen
  const kind = spawnSync(process.execPath, ["-e", `require("net").createServer().listen(${JSON.stringify(sock)}, () => process.kill(process.pid, "SIGKILL"))`]);
  assert.equal(kind.signal, "SIGKILL");
  assert.ok(fs.lstatSync(sock).isSocket(), "Leiche liegt da");
  const vorher = protokollZeilen.length;
  const s = await fernServerStarten({ ordner, protokoll: (...t) => protokollZeilen.push(t.join(" ")) });
  assert.ok(protokollZeilen.slice(vorher).some((z) => z.includes("veralteten Socket ersetzt")));
  const c = await Client.verbinden(sock);
  assert.equal((await c.ok("hallo", { client: "test" })).pid, process.pid);

  // zweite Instanz auf denselben Ort: belegt, die erste läuft ungestört weiter
  const e = await wirft(() => fernServerStarten({ ordner }), "belegt");
  assert.match(e.message, /lauscht schon/);
  assert.ok(fs.lstatSync(sock).isSocket());
  assert.equal((await c.ok("hallo")).pid, process.pid);
  c.schliessen();
  await s.schliessen();
});

// process.umask gilt für den ganzen Prozess, auch für fremde Threads (libuv-Pool, Chromium): Ordner, die dort
// im selben Augenblick entstehen, bekämen 0600 ohne x-Bit. Der Start darf die umask daher nie umstellen.
await test("Start ohne umask-Umstellung: Socket trotzdem nie für andere offen, keine Temp-Reste", async () => {
  const original = process.umask;
  const gesetzt = [];
  process.umask = function (...args) {
    if (args.length) gesetzt.push(args[0]);
    return original.apply(process, args);
  };
  const alt = original.call(process, 0); // schlimmster Fall: umask 0
  let s1, s2;
  try {
    s1 = await fernServerStarten({ ordner: path.join(neuerOrdner(), "formwerk") });
    const fremd = neuerOrdner();
    fs.chmodSync(fremd, 0o750); // fremder Ordner, für die Gruppe betretbar
    s2 = await fernServerStarten({ socket: path.join(fremd, "e2e.sock") });
  } finally {
    original.call(process, alt);
    process.umask = original;
  }
  assert.deepEqual(gesetzt, [], "umask nie gesetzt");
  for (const s of [s1, s2]) {
    assert.equal(rechte(s.socket), 0o600);
    assert.deepEqual(fs.readdirSync(path.dirname(s.socket)).filter((x) => x.startsWith(".")), [], "kein Temp-Ordner übrig");
    const c = await Client.verbinden(s.socket);
    assert.equal((await c.ok("hallo")).pid, process.pid);
    c.schliessen();
    await s.schliessen();
    assert.ok(!fs.existsSync(s.socket));
  }
});

// libuv löscht beim close() den gebundenen Pfad ohne Prüfung – das darf nie der feste Name einer neueren Instanz sein
await test("Schließen löscht nie den Socket einer neueren Instanz (dateienRaeumen vor schliessen)", async () => {
  const ordner = path.join(neuerOrdner(), "formwerk");
  const A = await fernServerStarten({ ordner });
  A.dateienRaeumen(); // dokumentiert für will-quit/exit – A lauscht noch
  assert.ok(!fs.existsSync(A.socket));
  const B = await fernServerStarten({ ordner });
  const sidecarB = fs.readFileSync(B.sidecar, "utf8");
  await A.schliessen();
  assert.ok(fs.lstatSync(B.socket).isSocket(), "B-Socket nach A.schliessen() noch da");
  assert.equal(fs.readFileSync(B.sidecar, "utf8"), sidecarB, "B-Sidecar unberührt (auch bei gleicher pid)");
  const c = await Client.verbinden(B.socket);
  assert.equal((await c.ok("hallo")).pid, process.pid);
  c.schliessen();
  await B.schliessen();
  assert.deepEqual(fs.readdirSync(ordner), []);
});

await test("Wettlauf um den Socket-Namen: was nach der Prüfung dort entsteht, wird nicht ersetzt → belegt", async () => {
  const ordner = path.join(neuerOrdner(), "formwerk");
  fs.mkdirSync(ordner, { mode: 0o700 });
  const sock = path.join(ordner, "fern.sock");
  const linkOriginal = fs.linkSync;
  fs.linkSync = (von, nach) => {
    if (nach === sock) fs.writeFileSync(sock, "zuerst da"); // zwischen Prüfung und Verlinken
    return linkOriginal(von, nach);
  };
  try {
    await wirft(() => fernServerStarten({ ordner }), "belegt");
  } finally {
    fs.linkSync = linkOriginal;
  }
  assert.equal(fs.readFileSync(sock, "utf8"), "zuerst da");
  assert.deepEqual(fs.readdirSync(ordner), ["fern.sock"], "kein Sidecar, kein Temp-Ordner");

  // Dateisystem ohne harte Links: Prüfen + Umbenennen, ein vorhandener Name bleibt trotzdem unberührt
  fs.unlinkSync(sock);
  let dazwischen = true;
  fs.linkSync = (von, nach) => {
    if (nach === sock && dazwischen) fs.writeFileSync(sock, "zuerst da");
    throw Object.assign(new Error("Operation not permitted"), { code: "EPERM" });
  };
  try {
    await wirft(() => fernServerStarten({ ordner }), "belegt");
    assert.equal(fs.readFileSync(sock, "utf8"), "zuerst da");
    assert.deepEqual(fs.readdirSync(ordner), ["fern.sock"]);
    fs.unlinkSync(sock);
    dazwischen = false;
    const s = await fernServerStarten({ ordner });
    assert.equal(rechte(s.socket), 0o600);
    assert.deepEqual(fs.readdirSync(ordner).sort(), ["fern.json", "fern.sock"]);
    const c = await Client.verbinden(s.socket);
    assert.equal((await c.ok("hallo")).pid, process.pid);
    c.schliessen();
    await s.schliessen();
    assert.deepEqual(fs.readdirSync(ordner), []);
  } finally {
    fs.linkSync = linkOriginal;
  }
});

// ── JSON-RPC ────────────────────────────────────────────────────────────────────────────────────────────
await test("hallo und status: Protokoll, pid, Methoden, Clients, Ergänzungen ohne Überschreiben", async () => {
  const { server } = await starten({
    halloDaten: () => ({ oberflaeche: 2, bereit: true, pid: -1 }),
    statusDaten: async (k) => ({ projekt: { name: "Platte" }, gefragtVon: k.verbindung.client }),
  });
  const c = await Client.verbinden(server.socket);
  const h = await c.ok("hallo", { client: "claude-code", version: "1.0.0", protokoll: FERN_PROTOKOLL, cwd: "/home/nutzer" });
  assert.equal(h.app, "formwerk");
  assert.equal(h.version, "9.9.9");
  assert.equal(h.protokoll, FERN_PROTOKOLL);
  assert.equal(h.pid, process.pid, "Ergänzung darf pid nicht überschreiben");
  assert.equal(h.oberflaeche, 2);
  assert.ok(h.methoden.includes("befehl.ausfuehren") && !h.methoden.some((m) => m.startsWith("_")));
  assert.deepEqual(h.faehigkeiten, [...FAEHIGKEITEN], "v2: hallo nennt die Fähigkeiten");
  const s = await c.ok("status");
  assert.equal(s.oberflaeche, 2);
  assert.deepEqual(s.projekt, { name: "Platte" });
  assert.equal(s.gefragtVon, "claude-code");
  assert.deepEqual(s.clients, [{ id: 1, name: "claude-code" }]);
  assert.deepEqual(s.schlange, { wartend: 0, laeuft: null });
  await c.fehler("hallo", { client: "böse\nzeile" }, FEHLER.params);
  await c.fehler("hallo", { cwd: "relativ/ordner" }, FEHLER.params);
  await c.fehler("hallo", { protokoll: "eins" }, FEHLER.params);
  c.schliessen();
  await server.schliessen();
});

await test("hallo: Client mit anderer Protokollnummer wird klar abgewiesen (beide Nummern, derselbe Stand), ohne Nummer bleibt erlaubt", async () => {
  const { server } = await starten();
  const c = await Client.verbinden(server.socket);
  for (const fremd of [FERN_PROTOKOLL - 1, FERN_PROTOKOLL + 1]) {
    const e = await c.fehler("hallo", { client: "alte-bruecke", protokoll: fremd }, FEHLER.version);
    assert.equal(e.data.code, "version");
    assert.match(e.message, new RegExp(`Protokoll ${fremd}\\b`), "Nummer des Clients");
    assert.match(e.message, new RegExp(`Protokoll ${FERN_PROTOKOLL}\\b`), "Nummer der App");
    assert.match(e.message, /denselben Stand/);
    assert.deepEqual([e.data.protokoll, e.data.erwartet], [fremd, FERN_PROTOKOLL]);
  }
  const s0 = await c.ok("status");
  assert.deepEqual(s0.clients, [{ id: 1, name: "unbekannt" }], "abgewiesenes hallo setzt den Namen nicht");
  const h = await c.ok("hallo", { client: "ohne-nummer" });
  assert.equal(h.protokoll, FERN_PROTOKOLL);
  c.schliessen();
  await server.schliessen();
});

await test("Hülle: parse, Stapel, jsonrpc, id, params, unbekannte und interne Methoden", async () => {
  const { server, a } = await starten();
  const c = await Client.verbinden(server.socket);
  c.roh("{kaputt\n");
  assert.deepEqual(await c.naechste(), { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Kein gültiges JSON", data: { code: "parse" } } });
  c.roh("[]\n");
  assert.equal((await c.naechste()).error.code, FEHLER.anfrage);
  c.roh('"text"\n');
  assert.equal((await c.naechste()).error.code, FEHLER.anfrage);
  c.senden({ jsonrpc: "2.0", id: { x: 1 }, method: "hallo" });
  const m = await c.naechste();
  assert.equal(m.id, null);
  assert.equal(m.error.code, FEHLER.anfrage);
  // id null ist in JSON-RPC erlaubt (wenn auch unüblich): wird ausgeführt und mit id null beantwortet
  c.senden({ jsonrpc: "2.0", id: null, method: "hallo" });
  const mNull = await c.naechste();
  assert.equal(mNull.id, null);
  assert.equal(mNull.result.app, "formwerk");
  c.senden({ jsonrpc: "2.0", id: true, method: "hallo" });
  assert.equal((await c.naechste()).error.code, FEHLER.anfrage);
  c.senden({ jsonrpc: "1.0", id: 51, method: "hallo" });
  // id 51 kommt als Antwort mit Fehler zurück – ohne Eintrag in offen landet sie in sonstige
  const m51 = await c.naechste();
  assert.equal(m51.id, 51);
  assert.equal(m51.error.code, FEHLER.anfrage);
  await c.fehler("hallo", 5, FEHLER.anfrage);
  await c.fehler("hallo", [1, 2], FEHLER.params);
  for (const name of ["gibtsnicht", "_intern.projektDaten", "__proto__", "toString", "kern.anfrage", "$/abbrechen"]) {
    const f = await c.fehler(name, {}, FEHLER.methode_unbekannt);
    assert.equal(f.data.code, "methode_unbekannt");
  }
  const f = await c.fehler("gibts\u0007nicht", {}, FEHLER.methode_unbekannt);
  assert.ok(!/\u0007/.test(f.message), "Steuerzeichen aus fremdem Namen entfernt");
  // Benachrichtigung (ohne id) für eine normale Methode: wird nicht ausgeführt und nicht beantwortet
  c.senden({ jsonrpc: "2.0", method: "befehl.ausfuehren", params: { id: "koerper.quader" } });
  await c.ok("hallo");
  assert.equal(a.aufrufe.length, 0);
  assert.equal(c.sonstige.length, 0);
  c.schliessen();
  await server.schliessen();
});

await test("Rahmung: 1-Byte-Stücke, geteilte UTF-8-Zeichen, CRLF, mehrere Nachrichten je Stück, Leerzeilen", async () => {
  const { server } = await starten();
  const c = await Client.verbinden(server.socket);
  const p = new Promise((r) => c.offen.set(1, r));
  const bytes = Buffer.from(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "hallo", params: { client: "Ä-Prüfer ✓" } })}\r\n`);
  for (const b of bytes) {
    c.s.write(Buffer.from([b]));
    await warten(0);
  }
  assert.ok(!(await p).error);
  const p2 = new Promise((r) => c.offen.set(2, r));
  const p3 = new Promise((r) => c.offen.set(3, r));
  c.roh(`\n\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "status" })}\n   \n${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "hallo" })}\n`);
  const [r2, r3] = await Promise.all([p2, p3]);
  assert.equal(r2.result.clients[0].name, "Ä-Prüfer ✓");
  assert.equal(r3.result.app, "formwerk");
  assert.equal(c.sonstige.length, 0, "Leerzeilen erzeugen keine Antworten");
  c.schliessen();
  await server.schliessen();
});

await test("Weiterleitung: _meta wird entfernt und ausgewertet, Fehler kommen mit Kürzel zurück", async () => {
  const { server, a } = await starten();
  const c = await Client.verbinden(server.socket);
  await c.ok("hallo", { client: "cli" });
  const r = await c.ok("szene.lesen", { details: "kurz", _meta: { zeitlimitMs: 1234 } });
  assert.deepEqual(r, { methode: "szene.lesen", params: { details: "kurz" } }, "_meta nicht mehr in params");
  assert.equal(a.aufrufe[0].kontext.zeitlimitMs, 1234);
  assert.equal(a.aufrufe[0].kontext.verbindung.client, "cli");
  assert.equal(a.aufrufe[0].kontext.methode, "szene.lesen");
  await c.ok("befehl.ausfuehren", { id: "koerper.quader", _meta: { zeitlimitMs: 1e9 } });
  assert.equal(a.aufrufe[1].kontext.zeitlimitMs, METHODEN["befehl.ausfuehren"].maxZeitlimitMs, "auf die Obergrenze gekappt");
  await c.ok("befehl.ausfuehren", { id: "x", _meta: {} });
  assert.equal(a.aufrufe[2].kontext.zeitlimitMs, METHODEN["befehl.ausfuehren"].zeitlimitMs);
  for (const meta of [{ zeitlimitMs: -5 }, { zeitlimitMs: "5" }, { zeitlimitMs: Number.NaN }, "x", [1], null]) {
    await c.fehler("szene.lesen", { _meta: meta }, FEHLER.params);
  }
  assert.equal(a.aufrufe.length, 3, "ungültige _meta erreichen die Oberfläche nicht");

  a.verhalten = async (m) => {
    if (m === "befehl.ausfuehren") throw new FernFehler("antwort_passt_nicht", "Antwort 2: Punkt erwartet", { index: 1, anforderung: { hinweis: "Gegenecke" } });
    if (m === "befehl.antworten") throw Object.assign(new Error("Kern"), { kuerzel: "kern_fehler", daten: { kernCode: "boolean_fehlgeschlagen" } });
    if (m === "verlauf.lesen") throw new Error("geheimer Zustand");
    if (m === "meldungen.lesen") return undefined;
    return { ok: true };
  };
  const f1 = await c.fehler("befehl.ausfuehren", {}, FEHLER.antwort_passt_nicht);
  assert.deepEqual(f1.data, { index: 1, anforderung: { hinweis: "Gegenecke" }, code: "antwort_passt_nicht" });
  const f2 = await c.fehler("befehl.antworten", {}, FEHLER.kern_fehler);
  assert.equal(f2.data.kernCode, "boolean_fehlgeschlagen");
  const vorher = protokollZeilen.length;
  const f3 = await c.fehler("verlauf.lesen", {}, FEHLER.intern);
  assert.match(f3.message, /geheimer Zustand/);
  assert.ok(!JSON.stringify(f3).includes("fern-server-test"), "kein Stack an den Client");
  assert.ok(protokollZeilen.slice(vorher).some((z) => z.includes("fern-server-test")), "Stack im Protokoll");
  assert.equal(await c.ok("meldungen.lesen"), null, "undefined → null");
  c.schliessen();
  await server.schliessen();

  // ohne Oberfläche: kein_fenster; Hauptprozess-Methode ohne Kleber: methode_unbekannt
  const { server: s2 } = await starten({ weiterleiten: undefined });
  const c2 = await Client.verbinden(s2.socket);
  assert.equal((await c2.fehler("szene.lesen", {}, FEHLER.kein_fenster)).data.code, "kein_fenster");
  await c2.ok("hallo", { cwd: basis });
  await c2.fehler("export.datei", { pfad: "neu.stl" }, FEHLER.methode_unbekannt);
  c2.schliessen();
  await s2.schliessen();
});

await test("$/fortschritt: Fortschritt eines laufenden Aufrufs geht als Benachrichtigung an seine Verbindung (anteil 0…1), danach nicht mehr", async () => {
  const { server, a } = await starten();
  let spaeter = null;
  a.verhalten = async (_m, _p, _signal, kontext) => {
    kontext.fortschritt(0.25, "Schritt 1/4");
    kontext.fortschritt(undefined, "Import läuft");
    kontext.fortschritt(7, "x".repeat(400));
    spaeter = kontext.fortschritt;
    return { fertig: true };
  };
  const c = await Client.verbinden(server.socket);
  const andere = await Client.verbinden(server.socket);
  const id = 77;
  const antwort = c.anfrage("stapel.ausfuehren", { schritte: [] }, id);
  const n1 = await c.naechste();
  const n2 = await c.naechste();
  const n3 = await c.naechste();
  assert.deepEqual(n1, { jsonrpc: "2.0", method: "$/fortschritt", params: { id, anteil: 0.25, text: "Schritt 1/4" } });
  assert.deepEqual(n2.params, { id, text: "Import läuft" });
  assert.deepEqual([n3.params.anteil, n3.params.text.length], [1, 300], "auf 0…1 und 300 Zeichen gekappt");
  assert.deepEqual((await antwort).result, { fertig: true });
  spaeter(0.9, "nach der Antwort");
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([c.sonstige, andere.sonstige], [[], []], "nach der Antwort nichts mehr, andere Verbindungen nie");
  c.schliessen();
  andere.schliessen();
  await server.schliessen();
});

await test("Zeitlimit: laufender Aufruf wird per Signal abgebrochen, wartender nie gestartet", async () => {
  const { server, a } = await starten();
  a.verhalten = (m, p, signal) => haengen(signal);
  const c = await Client.verbinden(server.socket);
  const t0 = Date.now();
  const f = await c.fehler("befehl.ausfuehren", { id: "lang", _meta: { zeitlimitMs: 60 } }, FEHLER.zeitlimit);
  assert.ok(Date.now() - t0 >= 55);
  assert.deepEqual(f.data, { ms: 60, ausgang: "abgebrochen", code: "zeitlimit" });
  assert.equal(a.aufrufe[0].grund, "zeitlimit");
  assert.ok(a.aufrufe[0].signal.aborted);
  // freie Methode ebenso
  await c.fehler("szene.lesen", { _meta: { zeitlimitMs: 30 } }, FEHLER.zeitlimit);
  assert.equal(a.aufrufe[1].grund, "zeitlimit");

  // A hält die Schlange, B wartet dahinter und läuft vorher ab
  const pa = c.anfrage("befehl.ausfuehren", { id: "A", _meta: { zeitlimitMs: 400 } });
  await bis(() => a.aufrufe.length === 3);
  const fb = await c.fehler("auswahl.setzen", { b: 1, _meta: { zeitlimitMs: 50 } }, FEHLER.zeitlimit);
  assert.equal(fb.data.inSchlange, true);
  assert.equal((await pa).error.code, FEHLER.zeitlimit);
  await warten(20);
  assert.equal(a.aufrufe.length, 3, "B wurde nie weitergeleitet");
  c.schliessen();
  await server.schliessen();
});

await test("$/abbrechen: laufend → Signal und abgebrochen, wartend → nie gestartet, unbekannt → still", async () => {
  const { server, a } = await starten();
  a.verhalten = (m, p, signal) => haengen(signal);
  const c = await Client.verbinden(server.socket);
  const pa = c.anfrage("befehl.ausfuehren", { id: "A" }, "a-1");
  const pb = c.anfrage("verlauf.rueckgaengig", {}, 7);
  await bis(() => a.aufrufe.length === 1);
  assert.deepEqual(server.schlange, { wartend: 1, laeuft: "befehl.ausfuehren" });
  c.abbrechen(7);
  const rb = await pb;
  assert.equal(rb.error.code, FEHLER.abgebrochen);
  assert.equal(rb.error.data.durch, "client");
  c.abbrechen("gibtsnicht");
  c.abbrechen(1); // falscher Typ: "a-1" ist ein Text
  c.senden({ jsonrpc: "2.0", method: "$/abbrechen", params: ["a-1"] });
  await warten(20);
  assert.equal(a.aufrufe[0].signal.aborted, false);
  c.abbrechen("a-1");
  const ra = await pa;
  assert.equal(ra.error.code, FEHLER.abgebrochen);
  assert.equal(a.aufrufe[0].grund, ABBRUCH.client);
  await warten(20);
  assert.equal(a.aufrufe.length, 1, "der wartende Aufruf kam nie bei der Oberfläche an");
  assert.equal(c.sonstige.length, 0, "keine Antworten auf Benachrichtigungen");
  c.schliessen();
  await server.schliessen();
});

await test("Schlange: strikt FIFO über zwei Verbindungen, Lesendes und befehl.abbrechen laufen vorbei", async () => {
  const { server, a } = await starten();
  const reihenfolge = [];
  let laufend = 0;
  let maxLaufend = 0;
  let tor;
  const torOffen = new Promise((r) => (tor = r));
  a.verhalten = async (m, p) => {
    if (!METHODEN[m].schlange) return { frei: m };
    reihenfolge.push(p.n);
    laufend++;
    maxLaufend = Math.max(maxLaufend, laufend);
    if (p.n === 0) await torOffen;
    await warten(Math.random() * 8);
    laufend--;
    return { n: p.n };
  };
  const c1 = await Client.verbinden(server.socket);
  const c2 = await Client.verbinden(server.socket);
  const aendernd = ["befehl.ausfuehren", "auswahl.setzen", "verlauf.rueckgaengig", "erzeuger.setzen", "befehl.antworten", "ansicht.kamera", "projekt.neu"];
  const antworten = [];
  for (let i = 0; i < 12; i++) {
    antworten.push((i % 2 ? c2 : c1).anfrage(aendernd[i % aendernd.length], { n: i }));
    await warten(4); // Ankunftsreihenfolge über beide Verbindungen festlegen
  }
  await bis(() => reihenfolge.length === 1);
  // A hält die Schlange: lesende Methoden und befehl.abbrechen kommen trotzdem sofort durch
  assert.deepEqual(await c2.ok("szene.lesen"), { frei: "szene.lesen" });
  assert.deepEqual(await c1.ok("befehl.abbrechen"), { frei: "befehl.abbrechen" });
  assert.deepEqual(await c2.ok("befehl.anforderung"), { frei: "befehl.anforderung" });
  const st = await c1.ok("status");
  assert.deepEqual(st.schlange, { wartend: 11, laeuft: "befehl.ausfuehren" });
  assert.equal(st.clients.length, 2);
  tor();
  const r = await Promise.all(antworten);
  assert.deepEqual(r.map((x) => x.result.n), [...Array(12).keys()]);
  assert.deepEqual(reihenfolge, [...Array(12).keys()], "Startreihenfolge = Eingangsreihenfolge");
  assert.equal(maxLaufend, 1, "nie zwei ändernde Aufrufe gleichzeitig");
  c1.schliessen();
  c2.schliessen();
  await server.schliessen();
});

await test("Grenze: 32 offene Aufrufe je Verbindung → überlastet; andere Verbindung frei; danach wieder Platz", async () => {
  const { server, a } = await starten();
  a.verhalten = (m, p, signal) => haengen(signal);
  const c1 = await Client.verbinden(server.socket);
  const c2 = await Client.verbinden(server.socket);
  const offen = [];
  for (let i = 1; i <= 32; i++) offen.push(c1.anfrage(i % 2 ? "szene.lesen" : "befehl.ausfuehren", { i }, i));
  c1.id = 1000; // automatische ids nicht mit 1…32 kreuzen
  // 16 freie laufen, vom Schlangen-Teil läuft einer, 15 warten
  await bis(() => a.aufrufe.length === 17);
  assert.equal(server.verbindungen.find((v) => v.id === 1)?.offen, 32);
  assert.equal(server.schlange.wartend, 15);
  const f = await c1.fehler("szene.lesen", {}, FEHLER.ueberlastet);
  assert.equal(f.data.grenze, 32);
  assert.equal(f.data.code, "ueberlastet");
  assert.equal((await c2.ok("hallo")).app, "formwerk", "Grenze gilt je Verbindung");
  c1.abbrechen(1);
  assert.equal((await offen[0]).error.code, FEHLER.abgebrochen);
  const vorher = a.aufrufe.length;
  const neu = c1.anfrage("szene.lesen", { neu: true });
  await bis(() => a.aufrufe.length === vorher + 1);
  // Verbindungsende räumt alle 32 ab
  c1.schliessen();
  await bis(() => a.aufrufe.every((e) => e.signal.aborted));
  assert.ok(a.aufrufe.every((e) => e.grund === ABBRUCH.client));
  void neu;
  await bis(() => server.verbindungen.length === 1);
  c2.schliessen();
  await server.schliessen();
});

await test("Verbindungsende: laufender Aufruf abgebrochen, wartende verworfen, Schlange läuft für andere weiter", async () => {
  const { server, a } = await starten();
  let aFertig = 0;
  a.verhalten = async (m, p, signal) => {
    if (p.wer === "A") {
      await haengen(signal).catch(() => {});
      await warten(40); // Oberfläche räumt noch auf (Vorschau, Kern-Handles)
      aFertig = Date.now();
      throw new FernFehler("abgebrochen", "aufgeräumt");
    }
    return { wer: p.wer };
  };
  const c1 = await Client.verbinden(server.socket);
  const c2 = await Client.verbinden(server.socket);
  void c1.anfrage("befehl.ausfuehren", { wer: "A" });
  await bis(() => a.aufrufe.length === 1);
  void c1.anfrage("befehl.ausfuehren", { wer: "B" });
  await warten(5);
  const pc = c2.anfrage("auswahl.setzen", { wer: "C" });
  await warten(5);
  assert.equal(server.schlange.wartend, 2);
  c1.schliessen();
  const rc = await pc;
  assert.deepEqual(rc.result, { wer: "C" });
  assert.equal(a.aufrufe[0].grund, ABBRUCH.client);
  assert.deepEqual(a.aufrufe.map((e) => e.params.wer), ["A", "C"], "B wurde nie gestartet");
  assert.ok(a.aufrufe[1].start >= aFertig, "C erst, nachdem A in der Oberfläche fertig war");
  c2.schliessen();
  await server.schliessen();
});

// Der Kleber meldet der Oberfläche die Clients im Takt (1 s) – eine Verbindung, die dazwischen kam und ging, sähe
// er nie weggehen. beiTrennung kommt gleich mit dem Ende, die Liste kennt sie dann schon nicht mehr.
await test("beiTrennung: sofort nach dem Ende jeder Verbindung (auch kurzlebiger), Liste schon ohne sie; ein Fehler darin stört nicht", async () => {
  const getrennt = [];
  let server;
  ({ server } = await starten({
    beiTrennung: (id) => {
      getrennt.push({ id, liste: server.verbindungen.map((v) => v.id) });
      if (id === 2) throw new Error("Kleber kaputt");
    },
  }));
  const c1 = await Client.verbinden(server.socket);
  await c1.ok("hallo", { client: "claude-code" });
  const c2 = await Client.verbinden(server.socket);
  await c2.ok("hallo", { client: "kurz" });
  c2.schliessen();
  await bis(() => getrennt.length === 1);
  assert.deepEqual(getrennt, [{ id: 2, liste: [1] }]);
  assert.ok(protokollZeilen.some((z) => z.includes("beiTrennung: Kleber kaputt")), "Fehler im Haken gehört ins Protokoll");
  assert.equal((await c1.ok("status")).clients.length, 1, "Server läuft weiter");
  c1.schliessen();
  await bis(() => getrennt.length === 2);
  assert.deepEqual(getrennt[1], { id: 1, liste: [] });
  await server.schliessen();
});

await test("Nachlauf: hängende Oberfläche gibt den Schlangenplatz nach nachlaufMs frei, Ausgang unbekannt, späte Ergebnisse protokolliert", async () => {
  const { server, a } = await starten({ grenzen: { nachlaufMs: 120 } });
  a.verhalten = async (m, p) => {
    if (p.wer === "A") {
      await warten(400); // ignoriert das Signal völlig
      return { spaet: true };
    }
    return { wer: p.wer };
  };
  const c = await Client.verbinden(server.socket);
  const vorher = protokollZeilen.length;
  const pa = c.anfrage("befehl.ausfuehren", { wer: "A", _meta: { zeitlimitMs: 30 } });
  await bis(() => a.aufrufe.length === 1);
  const pb = c.anfrage("befehl.ausfuehren", { wer: "B" });
  const ra = await pa;
  assert.equal(ra.error.code, FEHLER.zeitlimit);
  // Kein Schein-Abbruch: der Client erfährt, dass er nachsehen muss, bevor er wiederholt
  assert.equal(ra.error.data.ausgang, "unbekannt");
  assert.match(ra.error.message, /Ausgang unbekannt/);
  assert.doesNotMatch(ra.error.message, /Aufruf abgebrochen/);
  const t0 = Date.now();
  assert.deepEqual((await pb).result, { wer: "B" });
  const abgebrochen = a.aufrufe[0].start + 30;
  assert.ok(a.aufrufe[1].start - abgebrochen >= 100, `B startete ${a.aufrufe[1].start - abgebrochen} ms nach dem Abbruch`);
  assert.ok(Date.now() - t0 < 400, "B wartete nicht auf das Ende von A");
  await warten(450);
  assert.equal(c.sonstige.length, 0, "keine zweite Antwort für A");
  assert.ok(protokollZeilen.slice(vorher).some((z) => z.includes("spätes Ergebnis nach Abbruch verworfen: ok")), "spätes Ergebnis steht im Protokoll");
  c.schliessen();
  await server.schliessen();
});

// Einmal-Aufrufe wie `printf … | nc -N`, socat oder shutdown(SHUT_WR): die Schreibseite ist nach der Anfrage zu
await test("Halb geschlossen: Client schließt seine Schreibseite – offene Aufrufe laufen zu Ende und werden beantwortet", async () => {
  const { server, a } = await starten();
  a.verhalten = async (m, p) => {
    await warten(40);
    return { m, n: p.n };
  };
  const roh = async (text) => {
    const s = net.connect(server.socket);
    await new Promise((r) => s.once("connect", r));
    let daten = "";
    s.setEncoding("utf8");
    s.on("data", (d) => (daten += d));
    const zu = new Promise((r) => s.once("close", r));
    s.end(text); // FIN direkt nach der Anfrage
    await new Promise((r) => s.once("end", r));
    await zu;
    return daten.split("\n").filter(Boolean).map((z) => JSON.parse(z));
  };
  const anf = (id, method, params) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const r = await roh(`${anf(1, "hallo", { client: "nc" })}\n${anf(2, "befehl.ausfuehren", { n: 2 })}\n${anf(3, "szene.lesen", { n: 3 })}\n`);
  assert.deepEqual(r.map((m) => m.id).sort(), [1, 2, 3]);
  assert.ok(r.every((m) => !m.error), JSON.stringify(r));
  assert.deepEqual(r.find((m) => m.id === 2).result, { m: "befehl.ausfuehren", n: 2 });
  assert.equal(a.aufrufe.length, 2);
  assert.ok(a.aufrufe.every((e) => !e.signal.aborted), "nichts abgebrochen");
  // letzte Zeile ohne Zeilenumbruch: mit dem FIN ist sie vollständig
  const r2 = await roh(anf(9, "befehl.ausfuehren", { n: 9 }));
  assert.deepEqual(r2, [{ jsonrpc: "2.0", id: 9, result: { m: "befehl.ausfuehren", n: 9 } }]);
  // nichts offen: sofort zu; kaputte letzte Zeile: Fehler, dann zu
  assert.deepEqual(await roh(""), []);
  assert.equal((await roh("{kaputt"))[0].error.code, FEHLER.parse);
  await bis(() => server.verbindungen.length === 0);

  // Ganz geschlossen (sendet ebenfalls nur FIN): die 0-Byte-Probe erkennt es, Aufrufe werden sofort abgebrochen
  a.verhalten = (m, p, signal) => haengen(signal);
  const weg = await Client.verbinden(server.socket);
  void weg.anfrage("befehl.ausfuehren", { n: 1 });
  void weg.anfrage("szene.lesen", { n: 2 });
  await bis(() => a.aufrufe.length === 5);
  const t0 = Date.now();
  weg.schliessen();
  await bis(() => a.aufrufe.slice(3).every((e) => e.signal.aborted));
  assert.ok(Date.now() - t0 < 300, `Abbruch nach ${Date.now() - t0} ms`);
  assert.ok(a.aufrufe.slice(3).every((e) => e.grund === ABBRUCH.client));

  // Erst halb, dann ganz zu (Strg-C an nc): die wiederholte Probe bemerkt es, ohne auf die Antwort zu warten
  const spaeter = net.connect(server.socket);
  spaeter.on("error", () => {});
  await new Promise((r) => spaeter.once("connect", r));
  spaeter.end(`${anf(1, "befehl.ausfuehren", { n: 3 })}\n`);
  await bis(() => a.aufrufe.length === 6);
  await warten(50);
  assert.equal(a.aufrufe[5].signal.aborted, false, "halb zu: läuft weiter");
  spaeter.destroy();
  await bis(() => a.aufrufe[5].signal.aborted, 2500);
  assert.equal(a.aufrufe[5].grund, ABBRUCH.client);
  await bis(() => server.verbindungen.length === 0);
  await server.schliessen();
});

// Späte Ergebnisse: ein ändernder Aufruf meldet nach Zeitlimit/Abbruch, was wirklich geschah – sonst wiederholt
// ein Client nach „zeitlimit“ einen Befehl, den die Oberfläche doch übernommen hat (zwei Quader)
await test("Abbruch ändernder Aufrufe: Antwort wartet auf die Oberfläche und meldet den echten Ausgang", async () => {
  const { server, a } = await starten({ grenzen: { nachlaufMs: 1000 } });
  let uebernommen = 0;
  a.verhalten = async (m, p, signal) => {
    if (p.art === "spaet") {
      await warten(80); // ignoriert das Signal und übernimmt trotzdem (rahmen.ts: Schritte schon im Verlauf)
      uebernommen++;
      return { uebernommen: true };
    }
    if (p.art === "brav") {
      await haengen(signal).catch(() => {});
      await warten(40); // räumt auf, übernimmt nichts
      throw new FernFehler("abgebrochen", "weg");
    }
    if (p.art === "fehler") {
      await haengen(signal).catch(() => {});
      throw new FernFehler("befehl_fehler", "Die Höhe darf nicht 0 sein", { text: "Höhe 0" });
    }
    return { art: p.art };
  };
  const c = await Client.verbinden(server.socket);

  // Zeitlimit, die Oberfläche übernimmt danach doch: der Client bekommt das Ergebnis, nicht „zeitlimit“
  const vorher = protokollZeilen.length;
  const t0 = Date.now();
  const r1 = await c.anfrage("befehl.ausfuehren", { art: "spaet", _meta: { zeitlimitMs: 30 } });
  assert.deepEqual(r1.result, { uebernommen: true }, JSON.stringify(r1));
  assert.ok(Date.now() - t0 >= 75);
  assert.equal(uebernommen, 1);
  assert.equal(a.aufrufe[0].grund, ABBRUCH.zeitlimit, "Signal kam trotzdem an");
  assert.ok(protokollZeilen.slice(vorher).some((z) => z.includes("befehl.ausfuehren") && z.includes("nach dem Abbruch doch abgeschlossen")));

  // Zeitlimit, die Oberfläche bricht ab: Antwort erst nach ihrem Aufräumen, mit ausgang "abgebrochen"
  const t1 = Date.now();
  const r2 = await c.anfrage("befehl.ausfuehren", { art: "brav", _meta: { zeitlimitMs: 30 } });
  assert.equal(r2.error.code, FEHLER.zeitlimit);
  assert.deepEqual(r2.error.data, { ms: 30, ausgang: "abgebrochen", code: "zeitlimit" });
  assert.match(r2.error.message, /Aufruf abgebrochen/);
  assert.ok(Date.now() - t1 >= 65, "erst nach dem Aufräumen der Oberfläche");

  // $/abbrechen, die Oberfläche übernimmt trotzdem: Ergebnis (wie LSP: abgebrochene Anfragen dürfen ein Ergebnis liefern)
  const p3 = c.anfrage("befehl.ausfuehren", { art: "spaet" }, "x-3");
  await bis(() => a.aufrufe.length === 3);
  c.abbrechen("x-3");
  await warten(10);
  // solange die Antwort aussteht, bleibt der Aufruf offen (id belegt) und hält die Schlange
  assert.equal(server.verbindungen[0].offen, 1);
  assert.deepEqual(server.schlange, { wartend: 0, laeuft: "befehl.ausfuehren" });
  assert.deepEqual((await p3).result, { uebernommen: true });
  assert.equal(uebernommen, 2);

  // Zeitlimit, danach $/abbrechen: die erste Ursache bleibt
  const p4 = c.anfrage("befehl.ausfuehren", { art: "brav", _meta: { zeitlimitMs: 20 } }, "x-4");
  await warten(30);
  c.abbrechen("x-4");
  const r4 = await p4;
  assert.equal(r4.error.code, FEHLER.zeitlimit);
  assert.equal(r4.error.data.ausgang, "abgebrochen");

  // Eigener Fehler nach dem Abbruch ist das echte Ergebnis
  const r5 = await c.anfrage("befehl.ausfuehren", { art: "fehler", _meta: { zeitlimitMs: 20 } });
  assert.equal(r5.error.code, FEHLER.befehl_fehler);

  // Wartender Aufruf (nie gestartet) und lesender Aufruf: sofort, ausgang "abgebrochen"
  const p6 = c.anfrage("befehl.ausfuehren", { art: "brav" }, "x-6");
  const p7 = c.anfrage("auswahl.setzen", { art: "warte" }, "x-7");
  await bis(() => server.schlange.wartend === 1);
  c.abbrechen("x-7");
  const r7 = await p7;
  assert.equal(r7.error.code, FEHLER.abgebrochen);
  assert.deepEqual(r7.error.data, { durch: "client", ausgang: "abgebrochen", code: "abgebrochen" });
  c.abbrechen("x-6");
  assert.equal((await p6).error.data.ausgang, "abgebrochen");
  a.verhalten = (m, p, signal) => haengen(signal);
  const t8 = Date.now();
  const r8 = await c.anfrage("szene.lesen", { _meta: { zeitlimitMs: 20 } });
  assert.equal(r8.error.data.ausgang, "abgebrochen");
  assert.ok(Date.now() - t8 < 200);
  assert.equal(c.sonstige.length, 0, "genau eine Antwort je Aufruf");
  c.schliessen();
  await server.schliessen();
});

await test("Überlange Zeile (64 MiB): Fehler zu_gross, Verbindung zu, andere Verbindungen unberührt", async () => {
  const { server } = await starten();
  const c = await Client.verbinden(server.socket);
  const c2 = await Client.verbinden(server.socket);
  c.s.write(Buffer.alloc(GRENZEN.zeileBytes + 64, 0x61));
  const m = await c.naechste();
  assert.equal(m.id, null);
  assert.equal(m.error.code, FEHLER.zu_gross);
  assert.equal(m.error.data.grenze, 64 * 1024 * 1024);
  await c.ende;
  c.schliessen();
  assert.equal((await c2.ok("hallo")).app, "formwerk");
  c2.schliessen();
  await server.schliessen();

  // Grenze genau: n Byte gehen, n + 1 nicht
  const { server: s2 } = await starten({ grenzen: { zeileBytes: 1000 } });
  const zeile = (laenge, id) => {
    const rumpf = { jsonrpc: "2.0", id, method: "hallo", params: { fuell: "" } };
    rumpf.params.fuell = "x".repeat(laenge - JSON.stringify(rumpf).length);
    const t = JSON.stringify(rumpf);
    assert.equal(Buffer.byteLength(t), laenge);
    return `${t}\n`;
  };
  const d = await Client.verbinden(s2.socket);
  const p = new Promise((r) => d.offen.set(1, r));
  d.roh(zeile(1000, 1));
  assert.ok(!(await p).error);
  d.roh(zeile(1001, 2));
  assert.equal((await d.naechste()).error.code, FEHLER.zu_gross);
  await d.ende;
  d.schliessen();
  await s2.schliessen();
});

await test("Antwort über der Grenze → zu_gross statt Riesenzeile; nicht darstellbare Antwort → intern", async () => {
  const { server, a } = await starten({ grenzen: { antwortBytes: 1000 } });
  a.verhalten = async (m) => (m === "szene.lesen" ? { x: "ä".repeat(600) } : { n: 10n });
  const c = await Client.verbinden(server.socket);
  const f = await c.fehler("szene.lesen", {}, FEHLER.zu_gross);
  assert.equal(f.data.grenze, 1000);
  await c.fehler("objekt.info", {}, FEHLER.intern);
  c.schliessen();
  await server.schliessen();
});

await test("Rückstau: Client liest seine Antworten nicht → ab der Grenze getrennt, Server läuft weiter", async () => {
  const { server, a } = await starten({ grenzen: { ausgabeBytes: 64 * 1024 } });
  a.verhalten = async () => ({ gross: "x".repeat(100 * 1024) });
  const c = await Client.verbinden(server.socket);
  await c.ok("hallo", { client: "faul" });
  c.s.pause(); // liest nichts mehr
  const vorher = protokollZeilen.length;
  for (let i = 0; i < 40; i++) c.senden({ jsonrpc: "2.0", id: 100 + i, method: "szene.lesen" });
  await bis(() => server.verbindungen.length === 0);
  assert.ok(protokollZeilen.slice(vorher).some((z) => z.includes("faul") && z.includes("Rückstau")));
  c.schliessen();
  const c2 = await Client.verbinden(server.socket);
  assert.equal((await c2.ok("hallo")).app, "formwerk");
  c2.schliessen();
  await server.schliessen();
});

await test("Verbindungsgrenze: überzählige Verbindung bekommt überlastet und wird geschlossen", async () => {
  const { server } = await starten({ grenzen: { verbindungen: 2 } });
  const c1 = await Client.verbinden(server.socket);
  const c2 = await Client.verbinden(server.socket);
  await c1.ok("hallo");
  await c2.ok("hallo");
  const c3 = await Client.verbinden(server.socket);
  const m = await c3.naechste();
  assert.equal(m.error.code, FEHLER.ueberlastet);
  await c3.ende;
  c3.schliessen();
  c1.schliessen();
  await bis(() => server.verbindungen.length === 1);
  const c4 = await Client.verbinden(server.socket);
  assert.equal((await c4.ok("hallo")).app, "formwerk", "nach dem Schließen ist wieder Platz");
  c2.schliessen();
  c4.schliessen();
  await server.schliessen();
});

await test("Schließen: offene Aufrufe bekommen abgebrochen{durch:ende}; fremdes Sidecar bleibt liegen", async () => {
  const { server, a } = await starten();
  a.verhalten = (m, p, signal) => haengen(signal);
  const c = await Client.verbinden(server.socket);
  const p1 = c.anfrage("befehl.ausfuehren", {});
  const p2 = c.anfrage("auswahl.setzen", {});
  await bis(() => a.aufrufe.length === 1);
  await server.schliessen();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.error.data.durch, "ende");
  assert.equal(r2.error.data.durch, "ende");
  // beim Beenden wird nicht auf die Oberfläche gewartet: laufend → Ausgang unbekannt, wartend → nie gestartet
  assert.equal(r1.error.data.ausgang, "unbekannt");
  assert.equal(r2.error.data.ausgang, "abgebrochen");
  assert.ok(a.aufrufe[0].signal.aborted);
  assert.equal(a.aufrufe.length, 1);
  assert.ok(!fs.existsSync(server.socket) && !fs.existsSync(server.sidecar));
  await c.zu;
  await server.schliessen(); // zweimal schadet nicht

  // Sidecar inzwischen von einer anderen Instanz: nicht löschen
  const { server: s2 } = await starten();
  fs.writeFileSync(s2.sidecar, JSON.stringify({ pid: 1, socket: "/anderswo.sock" }));
  await s2.schliessen();
  assert.ok(fs.existsSync(s2.sidecar));
});

// ── Pfade ───────────────────────────────────────────────────────────────────────────────────────────────
await test("pfade: absolut/relativ/~, Normalisieren, Endung, Steuerzeichen, Länge, fehlender Ordner", () => {
  const d = neuerOrdner();
  const echt = fs.realpathSync(d);
  const unz = (f) => assert.throws(f, (e) => e.kuerzel === "pfad_unzulaessig");
  unz(() => pfadPruefen("teil.stl", { zweck: "export" }));
  assert.equal(pfadPruefen("teil.stl", { zweck: "export", cwd: d }).pfad, path.join(echt, "teil.stl"));
  assert.equal(pfadPruefen("~/a.3mf", { zweck: "projekt", heim: d }).pfad, path.join(echt, "a.3mf"));
  unz(() => pfadPruefen("~root/a.3mf", { zweck: "projekt" }));
  assert.equal(pfadPruefen(`${d}/sub/../x.3mf`, { zweck: "projekt" }).pfad, path.join(echt, "x.3mf"));
  assert.equal(pfadPruefen(`${d}//./x.3mf`, { zweck: "projekt" }).pfad, path.join(echt, "x.3mf"));
  const e = fang(() => pfadPruefen(`${d}/a.txt`, { zweck: "projekt" }));
  assert.equal(e.kuerzel, "pfad_unzulaessig");
  assert.deepEqual(e.daten.erlaubt, [".3mf"]);
  unz(() => pfadPruefen(`${d}/a.stl`, { zweck: "projekt" }));
  unz(() => pfadPruefen(`${d}/a.3mf`, { zweck: "bild" }));
  unz(() => pfadPruefen(`${d}/.3mf`, { zweck: "projekt" }));
  const g = pfadPruefen(`${d}/TEIL.STEP`, { zweck: "export" });
  assert.equal(g.endung, ".step");
  assert.equal(g.existiert, false);
  assert.equal(pfadPruefen(`${d}/b.stp`, { zweck: "export" }).endung, ".stp");
  assert.equal(pfadPruefen(`${d}/b.png`, { zweck: "bild" }).endung, ".png");
  fs.writeFileSync(`${d}/Teil.STP`, "ISO-10303-21;");
  assert.equal(pfadPruefen(`${d}/Teil.STP`, { zweck: "import", art: "lesen" }).endung, ".stp");
  assert.throws(() => pfadPruefen(`${d}/fehlt.step`, { zweck: "import", art: "lesen" }), (e) => e.kuerzel === "nicht_gefunden");
  unz(() => pfadPruefen(`${d}/a.xyz`, { zweck: "import", art: "lesen" }));
  unz(() => pfadPruefen(`${d}/a\u0000.3mf`, { zweck: "projekt" }));
  unz(() => pfadPruefen(`${d}/a\n.3mf`, { zweck: "projekt" }));
  unz(() => pfadPruefen("", { zweck: "projekt" }));
  unz(() => pfadPruefen(5, { zweck: "projekt" }));
  unz(() => pfadPruefen(`${d}/${"a".repeat(4100)}.3mf`, { zweck: "projekt" }));
  unz(() => pfadPruefen(`${d}/${"a".repeat(300)}.3mf`, { zweck: "projekt" }));
  unz(() => pfadPruefen(`${d}/fehlt/a.3mf`, { zweck: "projekt" }));
  fs.writeFileSync(path.join(d, "datei"), "");
  unz(() => pfadPruefen(`${d}/datei/a.3mf`, { zweck: "projekt" }));
  assert.throws(() => pfadPruefen(`${d}/a.3mf`, { zweck: "gibtsnicht" }), /Zweck/);
});

await test("pfade: Gerätedateien, gesperrte Orte (auch über Symlink-Ordner), Symlink-/Ordner-/FIFO-Ziele", () => {
  const d = neuerOrdner();
  const unz = (f) => assert.throws(f, (e) => e.kuerzel === "pfad_unzulaessig");
  unz(() => pfadPruefen("/dev/null.png", { zweck: "bild" }));
  unz(() => pfadPruefen("/dev/shm/x.png", { zweck: "bild" }));
  unz(() => pfadPruefen("/proc/self/x.png", { zweck: "bild" }));
  unz(() => pfadPruefen("/sys/x.3mf", { zweck: "projekt", art: "lesen" }));
  const sitzung = path.join(d, "sitzung");
  fs.mkdirSync(sitzung);
  unz(() => pfadPruefen(`${sitzung}/journal.3mf`, { zweck: "projekt", gesperrt: [sitzung] }));
  unz(() => pfadPruefen(`${sitzung}/tief/../x.3mf`, { zweck: "projekt", gesperrt: [sitzung] }));
  fs.symlinkSync(sitzung, path.join(d, "umweg"));
  unz(() => pfadPruefen(`${d}/umweg/x.3mf`, { zweck: "projekt", gesperrt: [sitzung] }));
  assert.ok(pfadPruefen(`${d}/sitzung-nicht.3mf`, { zweck: "projekt", gesperrt: [sitzung] }), "nur echte Unterpfade gesperrt");
  // Ziel ist ein Symlink: auch mit ueberschreiben nicht
  fs.writeFileSync(path.join(d, "opfer"), "x");
  fs.symlinkSync(path.join(d, "opfer"), path.join(d, "link.3mf"));
  unz(() => pfadPruefen(`${d}/link.3mf`, { zweck: "projekt", ueberschreiben: true }));
  unz(() => pfadPruefen(`${d}/link.3mf`, { zweck: "projekt", art: "lesen" }));
  fs.mkdirSync(path.join(d, "ordner.3mf"));
  unz(() => pfadPruefen(`${d}/ordner.3mf`, { zweck: "projekt", ueberschreiben: true }));
  assert.equal(spawnSync("mkfifo", [path.join(d, "rohr.3mf")]).status, 0);
  unz(() => pfadPruefen(`${d}/rohr.3mf`, { zweck: "projekt", art: "lesen" }));
  unz(() => pfadPruefen(`${d}/rohr.3mf`, { zweck: "projekt", ueberschreiben: true }));
});

await test("pfade: Überschreiben nur mit ueberschreiben:true; Lesen mit nicht_gefunden und Größengrenze", () => {
  const d = neuerOrdner();
  const datei = path.join(d, "teil.3mf");
  fs.writeFileSync(datei, "12345");
  const e = fang(() => pfadPruefen(datei, { zweck: "projekt" }));
  assert.equal(e.kuerzel, "datei_existiert");
  assert.equal(e.daten.pfad, fs.realpathSync(datei));
  assert.equal(pfadPruefen(datei, { zweck: "projekt", ueberschreiben: true }).existiert, true);
  assert.throws(() => pfadPruefen(datei, { zweck: "projekt", ueberschreiben: "ja" }), (x) => x.kuerzel === "datei_existiert");
  const l = pfadPruefen(datei, { zweck: "projekt", art: "lesen" });
  assert.equal(l.groesse, 5);
  assert.throws(() => pfadPruefen(datei, { zweck: "projekt", art: "lesen", maxBytes: 4 }), (x) => x.kuerzel === "zu_gross");
  assert.throws(() => pfadPruefen(`${d}/fehlt.3mf`, { zweck: "projekt", art: "lesen" }), (x) => x.kuerzel === "nicht_gefunden");
});

await test("pfade: atomarSchreiben ohne Überschreiben (harter Link), ersetzt Symlinks statt ihnen zu folgen; dateiLesen sicher", async () => {
  const d = neuerOrdner();
  const ziel = path.join(d, "a.stl");
  await atomarSchreiben(ziel, Buffer.from("eins"));
  assert.equal(fs.readFileSync(ziel, "utf8"), "eins");
  assert.equal(rechte(ziel), 0o644 & ~process.umask());
  await wirft(() => atomarSchreiben(ziel, "zwei"), "datei_existiert");
  assert.equal(fs.readFileSync(ziel, "utf8"), "eins");
  await atomarSchreiben(ziel, "drei", { ueberschreiben: true });
  assert.equal(fs.readFileSync(ziel, "utf8"), "drei");
  const opfer = path.join(d, "opfer");
  fs.writeFileSync(opfer, "unberührt");
  fs.symlinkSync(opfer, path.join(d, "b.stl"));
  await wirft(() => atomarSchreiben(path.join(d, "b.stl"), "x"), "datei_existiert");
  await atomarSchreiben(path.join(d, "b.stl"), "neu", { ueberschreiben: true });
  assert.equal(fs.readFileSync(opfer, "utf8"), "unberührt");
  assert.ok(!fs.lstatSync(path.join(d, "b.stl")).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(d).sort(), ["a.stl", "b.stl", "opfer"], "keine Temp-Reste");

  assert.equal((await dateiLesen(ziel)).toString(), "drei");
  fs.symlinkSync(ziel, path.join(d, "c.stl"));
  await wirft(() => dateiLesen(path.join(d, "c.stl")), "pfad_unzulaessig");
  await wirft(() => dateiLesen(path.join(d, "fehlt.stl")), "nicht_gefunden");
  await wirft(() => dateiLesen(ziel, { maxBytes: 2 }), "zu_gross");
  assert.equal(spawnSync("mkfifo", [path.join(d, "rohr")]).status, 0);
  await wirft(() => dateiLesen(path.join(d, "rohr")), "pfad_unzulaessig"); // hängt nicht
  // Umweg über einen Symlink-Ordner: weder schreiben noch lesen (Node hat kein openat – der Ordner muss echt sein)
  fs.symlinkSync(d, `${d}-umweg`);
  await wirft(() => atomarSchreiben(`${d}-umweg/neu.stl`, "x"), "pfad_unzulaessig");
  await wirft(() => dateiLesen(`${d}-umweg/a.stl`), "pfad_unzulaessig");
  assert.equal((await dateiLesen(path.join(d, "leer.stl")).catch((e) => e.kuerzel)), "nicht_gefunden");
  fs.writeFileSync(path.join(d, "leer.stl"), "");
  assert.equal((await dateiLesen(path.join(d, "leer.stl"))).length, 0);
  const genau = Buffer.alloc(1000, 7);
  fs.writeFileSync(path.join(d, "genau.stl"), genau);
  assert.deepEqual(await dateiLesen(path.join(d, "genau.stl"), { maxBytes: 1000 }), genau);
  await wirft(() => dateiLesen(path.join(d, "genau.stl"), { maxBytes: 999 }), "zu_gross");
});

// Der Temp-Name darf nicht vom Zielnamen abhängen: sonst scheitern zulässige Namen ab ~221 Byte mit ENAMETOOLONG
await test("pfade: Dateinamen bis zur Grenze von 255 Byte lassen sich auch atomar schreiben", async () => {
  const d = neuerOrdner();
  for (const name of [`${"a".repeat(240)}.stl`, `${"b".repeat(251)}.stl`, `${"ä".repeat(125)}.3mf`]) {
    assert.ok(Buffer.byteLength(name) <= 255);
    const zweck = name.endsWith(".3mf") ? "projekt" : "export";
    const ziel = pfadPruefen(path.join(d, name), { zweck }).pfad;
    await atomarSchreiben(ziel, "eins");
    await wirft(() => atomarSchreiben(ziel, "zwei"), "datei_existiert");
    await atomarSchreiben(pfadPruefen(ziel, { zweck, ueberschreiben: true }).pfad, "drei", { ueberschreiben: true });
    assert.equal(fs.readFileSync(ziel, "utf8"), "drei");
  }
  assert.equal(fs.readdirSync(d).length, 3, "keine Temp-Reste");
});

// Dateien: der Schreibweg der Fern-Methoden (projekt.speichern, export.datei, ansicht.bild) über atomar.cjs
await test("pfade: dateiSchreiben – Schreibfehler als befehl_fehler mit Klartext, Ziel unversehrt, keine Temp-Reste; eine ersetzte Datei behält ihre Rechte; vorEinsetzen läuft erst nach vollständigem Schreiben", async () => {
  const d = neuerOrdner();
  const ziel = path.join(d, "teil.3mf");
  await dateiSchreiben(ziel, "eins");
  assert.equal(fs.readFileSync(ziel, "utf8"), "eins");
  // privat bleibt privat (vorher bekam die ersetzte Datei wieder 0644)
  fs.chmodSync(ziel, 0o600);
  await dateiSchreiben(ziel, "zwei", { ueberschreiben: true });
  assert.deepEqual([fs.readFileSync(ziel, "utf8"), rechte(ziel)], ["zwei", 0o600]);
  // FernFehler gehen unverändert durch
  await wirft(() => dateiSchreiben(ziel, "drei"), "datei_existiert");
  // Voller Datenträger: in die neue Datei passt nur die Hälfte. Der Client bekommt Klartext, die Datei bleibt, und was
  // vor dem Einsetzen laufen sollte (Sicherungskopien), läuft gar nicht erst
  const echt = fs.promises.open;
  let vorher = 0;
  fs.promises.open = async (...a) => {
    const h = await echt(...a);
    if (!/\.formwerk-\d+-(?:[0-9a-f]{8}-[0-9a-f]{8}-\d+-)?[0-9a-f]{12}\.tmp$/.test(String(a[0]))) return h;
    return { writeFile: async (x) => (await h.writeFile(Buffer.from(x).subarray(0, 2)), Promise.reject(Object.assign(new Error("ENOSPC: nachgestellt"), { code: "ENOSPC" }))), chmod: (m) => h.chmod(m), stat: () => h.stat(), sync: () => h.sync(), close: () => h.close() };
  };
  let voll;
  try {
    voll = await dateiSchreiben(ziel, "passt nicht mehr", { ueberschreiben: true, vorEinsetzen: async () => void vorher++ }).then(() => null, (e) => e);
  } finally {
    fs.promises.open = echt;
  }
  assert.ok(voll instanceof FernFehler);
  assert.equal(voll.kuerzel, "befehl_fehler");
  assert.equal(voll.message, "„teil.3mf“ wurde nicht gespeichert: kein Platz mehr auf dem Datenträger (ENOSPC). Die bisherige Datei ist unverändert.");
  assert.deepEqual(voll.daten, { text: voll.message, pfad: ziel, fsCode: "ENOSPC" });
  assert.deepEqual([fs.readFileSync(ziel, "utf8"), rechte(ziel), vorher], ["zwei", 0o600, 0]);
  assert.deepEqual(fs.readdirSync(d), ["teil.3mf"], "keine Temp-Reste");
  // vorEinsetzen: die neue Datei liegt vollständig bereit, das Ziel ist noch das alte
  let gesehen = null;
  await dateiSchreiben(ziel, "vier", { ueberschreiben: true, vorEinsetzen: async () => void (gesehen = fs.readFileSync(ziel, "utf8")) });
  assert.deepEqual([gesehen, fs.readFileSync(ziel, "utf8")], ["zwei", "vier"]);
  // Ordner ohne Schreibrecht
  if (UID !== 0) {
    fs.chmodSync(d, 0o500);
    try {
      const zu = await dateiSchreiben(ziel, "fünf", { ueberschreiben: true }).then(() => null, (e) => e);
      assert.deepEqual([zu.kuerzel, zu.daten.fsCode, fs.readFileSync(ziel, "utf8")], ["befehl_fehler", "EACCES", "vier"]);
      assert.match(zu.message, /keine Schreibrechte für den Ordner oder die Datei \(EACCES\)\. Die bisherige Datei ist unverändert\.$/);
    } finally {
      fs.chmodSync(d, 0o700);
    }
  }
});

await test("projekt.speichern: ein Projekt aus einer neueren Formwerk-Version ersetzt die eigene Datei nur mit ausdrücklichem ueberschreiben:true", () => {
  const neuer = "Dieses Projekt stammt aus Formwerk 9.9, neuer als Formwerk 1.2.";
  const sperre = fernsteuerung.neuereVersionSperre({ neuer, ueberschreiben: false, eigene: true, ziel: "/p/teil.3mf" });
  assert.ok(sperre instanceof FernFehler);
  assert.equal(sperre.kuerzel, "datei_existiert");
  assert.equal(sperre.message, `/p/teil.3mf wird nicht ersetzt – ${neuer} Mit pfad unter einem anderen Namen speichern oder ueberschreiben:true.`);
  assert.deepEqual(sperre.daten, { pfad: "/p/teil.3mf", grund: "neuere_version" });
  // ausdrücklich überschreiben, eine andere (oder noch keine) Datei, ein Projekt dieser Version: keine Sperre
  assert.equal(fernsteuerung.neuereVersionSperre({ neuer, ueberschreiben: true, eigene: true, ziel: "/p/teil.3mf" }), null);
  assert.equal(fernsteuerung.neuereVersionSperre({ neuer, ueberschreiben: false, eigene: false, ziel: "/p/kopie.3mf" }), null);
  for (const ohne of [null, undefined, "", 5]) assert.equal(fernsteuerung.neuereVersionSperre({ neuer: ohne, ueberschreiben: false, eigene: true, ziel: "/p/teil.3mf" }), null);
});

await test("Server prüft Pfade vor dem Ausführen: cwd aus hallo, Endung, Überschreiben, eigener Projektpfad, Sperren", async () => {
  const arbeit = neuerOrdner();
  const echt = fs.realpathSync(arbeit);
  const sitzung = path.join(arbeit, "sitzung");
  fs.mkdirSync(sitzung);
  const projekt = path.join(echt, "projekt.3mf");
  fs.writeFileSync(projekt, "alt");
  fs.writeFileSync(path.join(arbeit, "da.stl"), "x");
  const gesehen = [];
  const merken = (methode) => async (params, kontext) => {
    gesehen.push({ methode, params, datei: kontext.datei });
    return { ok: true };
  };
  const { server } = await starten({
    mainMethoden: { "export.datei": merken("export.datei"), "projekt.speichern": merken("projekt.speichern"), "projekt.oeffnen": merken("projekt.oeffnen"), "ansicht.bild": merken("ansicht.bild") },
    pfade: { gesperrt: [sitzung], ueberschreibenErlaubt: (p, m) => m === "projekt.speichern" && p === projekt },
  });
  const c = await Client.verbinden(server.socket);
  const f = await c.fehler("export.datei", { pfad: "teil.stl" }, FEHLER.pfad_unzulaessig);
  assert.match(f.message, /Arbeitsordner/);
  assert.equal(gesehen.length, 0);
  await c.ok("hallo", { client: "cli", cwd: arbeit });
  await c.ok("export.datei", { pfad: "teil.stl", format: "stl" });
  assert.equal(gesehen[0].params.pfad, path.join(echt, "teil.stl"));
  assert.equal(gesehen[0].params.format, "stl");
  assert.deepEqual(gesehen[0].datei, { pfad: path.join(echt, "teil.stl"), endung: ".stl", existiert: false });
  await c.fehler("export.datei", { pfad: "da.stl" }, FEHLER.datei_existiert);
  await c.ok("export.datei", { pfad: "da.stl", ueberschreiben: true });
  await c.fehler("export.datei", { pfad: "teil.xyz" }, FEHLER.pfad_unzulaessig);
  await c.fehler("export.datei", { pfad: "sitzung/x.stl" }, FEHLER.pfad_unzulaessig);
  await c.fehler("export.datei", { pfad: path.join(server.ordner, "x.stl") }, FEHLER.pfad_unzulaessig, "eigener Socket-Ordner gesperrt");
  await c.fehler("export.datei", {}, FEHLER.params);
  await c.fehler("export.datei", { pfad: 5 }, FEHLER.params);
  // projekt.speichern: ohne pfad → Kleber nimmt den Projektpfad; auf den eigenen Projektpfad ohne Schalter erlaubt
  const vorher = gesehen.length;
  await c.ok("projekt.speichern", {});
  assert.equal(gesehen[vorher].datei, null);
  await c.ok("projekt.speichern", { pfad: projekt });
  assert.equal(gesehen[vorher + 1].datei.existiert, true);
  await c.fehler("export.datei", { pfad: projekt }, FEHLER.datei_existiert, "Ausnahme gilt nur für projekt.speichern");
  await c.ok("projekt.oeffnen", { pfad: "projekt.3mf" });
  assert.equal(gesehen.at(-1).datei.groesse, 3);
  await c.fehler("projekt.oeffnen", { pfad: "fehlt.3mf" }, FEHLER.nicht_gefunden);
  await c.ok("ansicht.bild", { breite: 10 });
  await c.fehler("ansicht.bild", { pfad: "/dev/x.png" }, FEHLER.pfad_unzulaessig);
  c.schliessen();
  await server.schliessen();
});

// ── Regression aus 0.9.1: app.beenden hält den Stopp des Nutzers ein ───────────────────────────────────────────
// electron/fernsteuerung.cjs gegen eine electron-Attrappe (wie hauptprozess-test.mjs) mit einer Oberfläche am Port, die
// _intern.beendenFreigabe wie der Verteiler beantwortet (Stopp → gestoppt)
await test("app.beenden fragt vorher _intern.beendenFreigabe – nach dem Stopp des Nutzers `gestoppt` und kein app.quit, auch mit verwerfen:true", async () => {
  const require = createRequire(import.meta.url);
  const ordner = neuerOrdner();
  const socket = path.join(ordner, "f.sock");
  let quit = 0;
  let gestoppt = true;
  const gefragt = [];
  const ipcMain = new EventEmitter();
  const antworten = (p1, m) => {
    if (m?.art !== "anfrage") return;
    gefragt.push(m.methode);
    const daten = m.methode === "_intern.beendenFreigabe" && gestoppt ? { art: "fehler", nr: m.nr, kuerzel: "gestoppt", text: "Claude wurde gestoppt" } : { art: "ergebnis", nr: m.nr, ergebnis: m.methode === "_intern.status" ? { projekt: { name: "X", ungespeichert: true } } : {} };
    setImmediate(() => p1.emit("message", { data: daten }));
  };
  class MessageChannelMain {
    constructor() {
      const p1 = new EventEmitter();
      p1.start = () => {};
      p1.close = () => {};
      p1.postMessage = (m) => antworten(p1, m);
      this.port1 = p1;
      this.port2 = {};
    }
  }
  const electron = { app: { getPath: () => ordner, quit: () => void quit++, on() {}, getVersion: () => "0.0.0-test" }, ipcMain, MessageChannelMain };
  const laden = Module._load;
  Module._load = function (anfrage, ...rest) {
    return anfrage === "electron" ? electron : laden.call(this, anfrage, ...rest);
  };
  let f;
  try {
    const rahmen = {};
    const wc = { mainFrame: rahmen, postMessage() {} };
    const fenster = { webContents: wc, isDestroyed: () => false };
    f = require("../electron/fernsteuerung.cjs")({ fenster: () => fenster, vonUnsererSeite: () => true, umgebung: { FORMWERK_FERN_SOCKET: socket }, TEST: true });
    ipcMain.emit("fern-port-anfordern", { senderFrame: rahmen, sender: wc });
  } finally {
    Module._load = laden;
  }
  await bis(() => fs.existsSync(socket));
  const c = await Client.verbinden(socket);
  await c.ok("hallo", { client: "test" });
  for (const verwerfen of [undefined, true]) {
    const e = await c.fehler("app.beenden", verwerfen === undefined ? {} : { verwerfen });
    assert.equal(e.data.code, "gestoppt", JSON.stringify(e));
  }
  await warten(250);
  assert.equal(quit, 0, "nach dem Stopp beendet Formwerk nicht");
  assert.ok(!gefragt.includes("_intern.status"), "die Freigabe kommt vor allem anderen");
  // Der Nutzer gibt frei: Ungespeichertes ohne verwerfen bleibt geschützt, mit verwerfen beendet es
  gestoppt = false;
  assert.equal((await c.fehler("app.beenden", {})).data.code, "ungespeichert");
  assert.deepEqual(await c.ok("app.beenden", { verwerfen: true }), { beendet: true });
  await bis(() => quit === 1);
  c.schliessen();
  f.beenden();
});

// ── Dateien: Fernaufrufe durch die echte fernsteuerung.cjs ─────────────────────────────────────────────
// electron/fernsteuerung.cjs gegen eine electron-Attrappe (wie oben) mit Socket und einer Oberfläche am Port, die die
// _intern.*-Aufrufe mit `oberflaeche(methode, params)` beantwortet (Ergebnis zurück; wirft → Fehler mit kuerzel)
async function fernMitOberflaeche(nutzer, oberflaeche) {
  const require = createRequire(import.meta.url);
  const socket = path.join(neuerOrdner(), "f.sock");
  const gefragt = [];
  const ipcMain = new EventEmitter();
  class MessageChannelMain {
    constructor() {
      const p1 = new EventEmitter();
      p1.start = () => {};
      p1.close = () => {};
      p1.postMessage = (m) => {
        if (m?.art !== "anfrage") return;
        gefragt.push(m.methode);
        Promise.resolve()
          .then(() => oberflaeche(m.methode, m.params))
          .then(
            (ergebnis) => p1.emit("message", { data: { art: "ergebnis", nr: m.nr, ergebnis: ergebnis ?? {} } }),
            (e) => p1.emit("message", { data: { art: "fehler", nr: m.nr, kuerzel: e?.kuerzel ?? "intern", text: String(e?.message ?? e) } }),
          );
      };
      this.port1 = p1;
      this.port2 = {};
    }
  }
  const electron = { app: { getPath: () => nutzer, quit() {}, on() {}, getVersion: () => "0.0.0-test" }, ipcMain, MessageChannelMain };
  const laden = Module._load;
  Module._load = function (anfrage, ...rest) {
    return anfrage === "electron" ? electron : laden.call(this, anfrage, ...rest);
  };
  let f;
  try {
    const rahmen = {};
    const wc = { mainFrame: rahmen, postMessage() {} };
    const fenster = { webContents: wc, isDestroyed: () => false };
    f = require("../electron/fernsteuerung.cjs")({ fenster: () => fenster, vonUnsererSeite: () => true, umgebung: { FORMWERK_FERN_SOCKET: socket }, TEST: true });
    ipcMain.emit("fern-port-anfordern", { senderFrame: rahmen, sender: wc });
  } finally {
    Module._load = laden;
  }
  await bis(() => fs.existsSync(socket));
  const c = await Client.verbinden(socket);
  await c.ok("hallo", { client: "test" });
  return {
    c,
    gefragt,
    beenden() {
      c.schliessen();
      f.beenden();
    },
  };
}

await test("Fern (fernsteuerung.cjs): autosave/ und autosave-vorher/ im Nutzerordner sind für jeden Dateizugriff gesperrt – kein Export, kein Speichern, kein Bild und kein Öffnen ersetzt oder liest eine wartende Wiederherstellung am Entscheidungsweg vorbei", async () => {
  const nutzer = neuerOrdner();
  const wartend = path.join(nutzer, "autosave-vorher", "1", "projekt.3mf");
  const laufend = path.join(nutzer, "autosave", "projekt.3mf");
  for (const p of [wartend, laufend]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "Sicherung");
  }
  const fern = await fernMitOberflaeche(nutzer, (methode) => {
    if (methode === "_intern.exportDaten") return { daten: new Uint8Array([1, 2, 3]), format: "3mf", koerper: 1 };
    // der Projektpfad der Oberfläche läge (warum auch immer) in der Ablage
    if (methode === "_intern.projektDaten") return { daten: new Uint8Array([4, 5, 6]), name: "projekt", pfad: laufend, objekte: 1, marke: 1, sicherungen: 0, neuer: null };
    if (methode === "_intern.bild") return { png: new Uint8Array([7]), breite: 1, hoehe: 1, kamera: null };
    return {};
  });
  try {
    for (const ziel of [wartend, laufend]) {
      const daneben = path.join(path.dirname(ziel), "neu.png");
      await fern.c.fehler("export.datei", { pfad: ziel, format: "3mf", ueberschreiben: true }, FEHLER.pfad_unzulaessig);
      await fern.c.fehler("projekt.speichern", { pfad: ziel, ueberschreiben: true }, FEHLER.pfad_unzulaessig);
      await fern.c.fehler("projekt.oeffnen", { pfad: ziel }, FEHLER.pfad_unzulaessig);
      await fern.c.fehler("datei.importieren", { pfad: ziel }, FEHLER.pfad_unzulaessig);
      await fern.c.fehler("ansicht.bild", { pfad: daneben }, FEHLER.pfad_unzulaessig);
      assert.equal(fs.readFileSync(ziel, "utf8"), "Sicherung", ziel);
      assert.equal(fs.existsSync(daneben), false);
    }
    await fern.c.fehler("projekt.speichern", {}, FEHLER.pfad_unzulaessig);
    assert.equal(fs.readFileSync(laufend, "utf8"), "Sicherung");
    assert.deepEqual(fern.gefragt.filter((m) => ["_intern.exportDaten", "_intern.bild", "_intern.projektLaden", "_intern.dateiImport"].includes(m)), [], "die Oberfläche musste dafür nichts liefern");
  } finally {
    fern.beenden();
  }
});

await test("Fern projekt.speichern (fernsteuerung.cjs) gegen die vorhandene Projektdatei eines Projekts aus einer neueren Formwerk-Version: ohne ueberschreiben:true datei_existiert (grund neuere_version), die Datei bleibt; unter anderem Namen oder ausdrücklich ersetzt geht es – die Bestätigung an die Oberfläche kommt spät und trägt die Marke", async () => {
  const nutzer = neuerOrdner();
  const arbeit = neuerOrdner();
  const ziel = path.join(arbeit, "teil.3mf");
  fs.writeFileSync(ziel, "von Formwerk 9.9");
  const neuer = "Dieses Projekt stammt aus Formwerk 9.9, neuer als Formwerk 1.2. Beim Speichern über die Datei kann verloren gehen, was diese Version noch nicht kennt.";
  const bestaetigt = [];
  const fern = await fernMitOberflaeche(nutzer, async (methode, params) => {
    if (methode === "_intern.projektDaten") return { daten: new Uint8Array([1, 2, 3]), name: "teil", pfad: ziel, objekte: 1, marke: 41, sicherungen: 0, neuer };
    if (methode === "_intern.projektGespeichert") {
      await warten(150); // die Oberfläche bestätigt spät – der Aufruf wartet darauf
      bestaetigt.push(params);
      return { projekt: { name: "teil" } };
    }
    return {};
  });
  try {
    // auf den eigenen Projektpfad – ohne pfad und mit: beides nur mit ueberschreiben:true
    for (const params of [{}, { pfad: ziel }]) {
      const f = await fern.c.fehler("projekt.speichern", params, FEHLER.datei_existiert);
      assert.equal(f.data.grund, "neuere_version", JSON.stringify(f));
      assert.equal(f.message, `${ziel} wird nicht ersetzt – ${neuer} Mit pfad unter einem anderen Namen speichern oder ueberschreiben:true.`);
      assert.equal(fs.readFileSync(ziel, "utf8"), "von Formwerk 9.9");
    }
    assert.deepEqual(bestaetigt, [], "nichts gespeichert, nichts bestätigt");
    // unter anderem Namen: das Original bleibt
    const kopie = path.join(arbeit, "kopie.3mf");
    assert.equal((await fern.c.ok("projekt.speichern", { pfad: kopie })).pfad, kopie);
    assert.deepEqual([[...fs.readFileSync(kopie)], fs.readFileSync(ziel, "utf8")], [[1, 2, 3], "von Formwerk 9.9"]);
    assert.deepEqual(bestaetigt, [{ pfad: kopie, marke: 41 }]);
    // ausdrücklich ersetzen
    assert.equal((await fern.c.ok("projekt.speichern", { ueberschreiben: true })).pfad, ziel);
    assert.deepEqual([...fs.readFileSync(ziel)], [1, 2, 3]);
    assert.deepEqual(bestaetigt, [{ pfad: kopie, marke: 41 }, { pfad: ziel, marke: 41 }]);
  } finally {
    fern.beenden();
  }
});

console.log(`\nAlle ${n} Fern-Server-Tests bestanden.`);
