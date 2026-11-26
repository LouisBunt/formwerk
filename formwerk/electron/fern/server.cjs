// Fern-Transport im Hauptprozess: Unix-Socket (Ordner 0700, Socket 0600, kein Netzwerk-Port), NDJSON-Rahmung,
// JSON-RPC 2.0, Methoden-Allowlist, globale FIFO-Schlange für ändernde Aufrufe, Zeitlimits, $/abbrechen und das
// Sidecar fern.json, über das CLI und MCP die laufende Instanz finden. Reines Node ohne Electron: Oberfläche und
// App-Daten kommen als Funktionen herein (weiterleiten, mainMethoden, halloDaten, statusDaten).
// Für Clients: Schließt ein Client nur seine Schreibseite (FIN), werden offene Aufrufe noch beantwortet. Nach
// Zeitlimit oder $/abbrechen eines ändernden Aufrufs kommt die Antwort erst, wenn die Ausführung endet –
// höchstens GRENZEN.nachlaufMs nach der Frist – und meldet den echten Ausgang (data.ausgang).
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { ABBRUCH, FAEHIGKEITEN, FERN_PROTOKOLL, FernFehler, GRENZEN, METHODEN, fehlerObjekt, istFernFehler, methodeEintrag } = require("./methoden.cjs");
const { OHNE_LINKS, atomarSchreiben, pfadPruefen } = require("./pfade.cjs");

const SOCKET_NAME = "fern.sock";
const SOCKET_PFAD_MAX = 107; // sun_path fasst 108 Byte inklusive NUL
const PROBE_MS = 1000;
const HALBZU_PROBE_MS = 1000; // Abstand der 0-Byte-Probe bei halb geschlossenen Verbindungen mit offenen Aufrufen
const LEER = Buffer.alloc(0);

const unzulaessig = (text) => new FernFehler("pfad_unzulaessig", text);

// $XDG_RUNTIME_DIR ist schon 0700 und pro Sitzung; ohne ihn ein eigener Ordner im Temp-Verzeichnis
function standardOrdner(umgebung = process.env, tmp = os.tmpdir()) {
  const xdg = umgebung.XDG_RUNTIME_DIR;
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, "formwerk");
  return path.join(tmp, `formwerk-${process.getuid?.() ?? os.userInfo().username}`);
}

// Wohin der Socket soll – oder null: im Testmodus nur mit ausdrücklichem FORMWERK_FERN_SOCKET, damit echte
// Clients Testinstanzen nie finden und Tests keine echte Sitzung stören
function socketAusUmgebung(umgebung = process.env) {
  const fest = umgebung.FORMWERK_FERN_SOCKET;
  if (fest) {
    if (!path.isAbsolute(fest)) throw unzulaessig(`FORMWERK_FERN_SOCKET muss absolut sein: ${fest}`);
    return { socket: path.resolve(fest), eigenerOrdner: false };
  }
  if (umgebung.FORMWERK_TEST === "1") return null;
  return { socket: path.join(standardOrdner(umgebung), SOCKET_NAME), eigenerOrdner: true };
}

// fern.sock → fern.json daneben
function sidecarZu(socket) {
  const ext = path.extname(socket);
  return ext === ".sock" ? `${socket.slice(0, -ext.length)}.json` : `${socket}.json`;
}

// Ordner anlegen und prüfen. eigen = unser Ordner (Standard): genau 0700, notfalls nachziehen. Fremder Ordner
// (Testpfad): nur unser, kein Symlink, für andere nicht beschreibbar – die Rechte setzt dort der Besitzer.
function ordnerSichern(ordner, eigen) {
  let mkdirFehler = null;
  try {
    fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
  } catch (e) {
    mkdirFehler = e; // z. B. hängender Symlink (ENOENT/EEXIST) – die lstat-Prüfung unten meldet es klar
  }
  let st;
  try {
    st = fs.lstatSync(ordner);
  } catch {
    throw unzulaessig(`${ordner} lässt sich nicht anlegen (${mkdirFehler?.code ?? "unbekannt"})`);
  }
  if (st.isSymbolicLink()) throw unzulaessig(`${ordner} ist ein symbolischer Link – Fernsteuerung startet nicht`);
  if (!st.isDirectory()) throw unzulaessig(`${ordner} ist kein Ordner`);
  if (st.uid !== process.getuid()) throw unzulaessig(`${ordner} gehört einem anderen Nutzer (uid ${st.uid})`);
  // Für andere beschreibbar: dort könnte schon etwas untergeschoben sein – nicht reparieren, ablehnen
  if (st.mode & 0o022) throw unzulaessig(`${ordner} ist für andere beschreibbar (${(st.mode & 0o777).toString(8)})`);
  if (eigen && st.mode & 0o077) {
    fs.chmodSync(ordner, 0o700);
    if (fs.lstatSync(ordner).mode & 0o077) throw unzulaessig(`${ordner} lässt sich nicht auf 0700 setzen`);
  }
}

function verbindungMoeglich(socket, ms) {
  return new Promise((erfuellen) => {
    const s = net.connect(socket);
    const ende = (lebt) => {
      clearTimeout(t);
      s.destroy();
      erfuellen(lebt);
    };
    // Keine Antwort: lieber als lebendig werten – fremde, lebende Sockets werden nie gelöscht
    const t = setTimeout(() => ende(true), ms);
    s.once("connect", () => ende(true));
    s.once("error", (e) => ende(e.code !== "ECONNREFUSED" && e.code !== "ENOENT"));
  });
}

// Liegt am Socket-Pfad schon etwas? Veralteter eigener Socket (Absturz) → entfernen; lebender → belegt;
// alles andere (Symlink, Datei, fremder Socket) wird nicht angefasst
async function altenSocketRaeumen(socket) {
  let st;
  try {
    st = fs.lstatSync(socket);
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  if (st.isSymbolicLink()) throw unzulaessig(`${socket} ist ein symbolischer Link – wird nicht angefasst`);
  if (!st.isSocket()) throw unzulaessig(`${socket} existiert und ist kein Socket – wird nicht angefasst`);
  if (st.uid !== process.getuid()) throw unzulaessig(`${socket} gehört einem anderen Nutzer`);
  if (await verbindungMoeglich(socket, PROBE_MS)) throw new FernFehler("belegt", `Auf ${socket} lauscht schon eine laufende Formwerk-Instanz`);
  const jetzt = fs.lstatSync(socket);
  if (jetzt.ino === st.ino && jetzt.dev === st.dev) fs.unlinkSync(socket);
  return true;
}

function lauschen(server, pfad) {
  return new Promise((erfuellen, ablehnen) => {
    server.once("error", ablehnen);
    server.listen(pfad, () => {
      server.off("error", ablehnen);
      erfuellen();
    });
  });
}

const belegt = (socket) => new FernFehler("belegt", `${socket} ist schon in Benutzung`);

// Binden ohne process.umask(): die gilt für alle Threads des Prozesses (libuv-Pool, Chromium), dort im selben
// Augenblick angelegte Ordner bekämen 0600 ohne x-Bit. Stattdessen in einem frischen Unterordner binden – mkdir
// mit 0700 bleibt privat, die umask kann nur Rechte wegnehmen –, dort auf 0600 setzen und per hartem Link unter
// den festen Namen bringen. link() scheitert atomar mit EEXIST, ein vorhandener Name wird nie ersetzt. Zugleich
// löscht libuv beim close() bedingungslos nur den gebundenen Temp-Pfad, nie den festen Namen einer neueren Instanz;
// den räumt allein dateienRaeumen() nach dev/ino-Prüfung. Der Server lauscht weiter: der Socket hängt am Inode.
async function bindenUndVerlinken(server, socket) {
  const tmpOrdner = path.join(path.dirname(socket), `.fern-${crypto.randomBytes(4).toString("hex")}`);
  const tmp = path.join(tmpOrdner, "s");
  if (Buffer.byteLength(tmp) > SOCKET_PFAD_MAX) throw unzulaessig(`Socket-Ordner zu lang: ${tmp} hat mehr als ${SOCKET_PFAD_MAX} Byte`);
  fs.mkdirSync(tmpOrdner, { mode: 0o700 });
  try {
    await lauschen(server, tmp);
    fs.chmodSync(tmp, 0o600);
    const st = fs.lstatSync(tmp);
    if (!st.isSocket() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600) throw unzulaessig(`${socket} hat unerwartete Rechte`);
    try {
      fs.linkSync(tmp, socket);
    } catch (e) {
      if (e.code === "EEXIST") throw belegt(socket);
      if (!OHNE_LINKS.has(e.code)) throw e;
      // Dateisystem ohne harte Links: prüfen und umbenennen. Der Ordner ist nur für uns beschreibbar
      // (ordnerSichern), das Restfenster betrifft also nur eigene, gleichzeitig startende Instanzen.
      if (fs.lstatSync(socket, { throwIfNoEntry: false })) throw belegt(socket);
      fs.renameSync(tmp, socket);
    }
    return { dev: st.dev, ino: st.ino };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    try {
      fs.rmdirSync(tmpOrdner);
    } catch {}
  }
}

// JSON-RPC erlaubt null als id (unüblich); Objekte, Listen und Wahrheitswerte nicht
const gueltigeId = (id) => id === null || (typeof id === "string" && id.length <= 256) || (typeof id === "number" && Number.isFinite(id));
const idSchluessel = (id) => `${typeof id}:${id}`; // 1 und "1" sind verschiedene Aufrufe
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;
// Fremde Texte (Methodennamen) gekürzt und ohne Steuerzeichen – sie landen in Protokoll und Fehlermeldung
const sauber = (t) => String(t).slice(0, 80).replace(/[\u0000-\u001f\u007f]/g, "?");

/**
 * Startet den Fern-Server.
 * o.socket       fester Socket-Pfad (Tests/E2E); sonst o.ordner/fern.sock; sonst aus der Umgebung (FORMWERK_FERN_SOCKET
 *                oder $XDG_RUNTIME_DIR/formwerk/fern.sock); null aus der Umgebung (Testmodus) → Fehler, vorher prüfen
 * o.umgebung     statt process.env · o.app { name, version } · o.sidecar false = kein fern.json · o.sidecarDaten {…}
 * o.weiterleiten (methode, params, signal, kontext) → Promise   für ziel "renderer"; fehlt → kein_fenster
 * o.mainMethoden { name: (params, kontext) → Promise }          für ziel "main" außer hallo/status
 * o.halloDaten / o.statusDaten (kontext) → Objekt               ergänzen hallo bzw. status
 * o.pfade        { gesperrt: string[], heim, ueberschreibenErlaubt(pfad, methode) → bool } für Methoden mit `datei`
 * o.protokoll    (...teile) → void · o.grenzen Teil von GRENZEN (Tests) · o.methoden statt METHODEN (Tests)
 * o.beiTrennung  (id) → void   gleich nach dem Ende einer Verbindung (verbindungen enthält sie schon nicht mehr) –
 *                der Kleber meldet der Oberfläche die Clients sofort, nicht erst im Takt
 */
async function fernServerStarten(o = {}) {
  if (process.platform === "win32") throw new FernFehler("nicht_bereit", "Fernsteuerung gibt es unter Windows noch nicht (Named Pipe folgt)");
  const grenzen = { ...GRENZEN, ...o.grenzen };
  const methoden = o.methoden ?? METHODEN;
  const eintragZu = o.methoden ? (n) => (typeof n === "string" && Object.hasOwn(methoden, n) ? methoden[n] : null) : methodeEintrag;
  // Protokollfehler dürfen nie einen Aufruf oder den Server stören
  const protokoll = (...teile) => {
    try {
      o.protokoll?.(...teile);
    } catch {}
  };
  const appName = o.app?.name ?? "formwerk";
  const appVersion = o.app?.version ?? "0.0.0";

  let socket, eigen;
  if (o.socket) [socket, eigen] = [path.resolve(o.socket), false];
  else if (o.ordner) [socket, eigen] = [path.join(path.resolve(o.ordner), SOCKET_NAME), true];
  else {
    const ziel = socketAusUmgebung(o.umgebung ?? process.env);
    if (!ziel) throw new FernFehler("nicht_bereit", "Testmodus ohne FORMWERK_FERN_SOCKET – keine Fernsteuerung");
    [socket, eigen] = [ziel.socket, ziel.eigenerOrdner];
  }
  if (Buffer.byteLength(socket) > SOCKET_PFAD_MAX) throw unzulaessig(`Socket-Pfad länger als ${SOCKET_PFAD_MAX} Byte: ${socket}`);
  const ordner = path.dirname(socket);
  const sidecar = o.sidecar === false ? null : sidecarZu(socket);

  ordnerSichern(ordner, eigen);
  // Sidecar über den echten Ordnerpfad schreiben: atomarSchreiben verlangt einen symlinkfreien Elternordner
  const sidecarEcht = sidecar && path.join(fs.realpathSync.native(ordner), path.basename(sidecar));
  const veraltet = await altenSocketRaeumen(socket);
  if (veraltet) protokoll("[fern]", "veralteten Socket ersetzt:", socket);

  const verbindungen = new Map(); // id → Verbindung
  const schlange = []; // wartende Aufrufe mit schlange:true, FIFO über alle Verbindungen
  let slot = null; // der eine laufende Schlangen-Aufruf
  let zaehler = 0;
  let geschlossen = false;
  let socketKennung = null; // dev/ino unseres Sockets – nur genau den löschen wir beim Beenden
  let sidecarText = null; // was wir geschrieben haben – nur genau das löschen wir beim Beenden

  // allowHalfOpen: ein FIN des Clients (`nc -N`, socat, shutdown(SHUT_WR)) beendet nur seine Anfragen, nicht
  // unsere Antworten – sonst gingen Einmal-Aufrufe verloren und liefen abgebrochen weiter
  const server = net.createServer({ allowHalfOpen: true }, verbindungAnnehmen);
  try {
    socketKennung = await bindenUndVerlinken(server, socket);
    // Fehler beim Annehmen (z. B. EMFILE) dürfen den Hauptprozess nicht als unbehandeltes „error“ beenden
    server.on("error", (e) => protokoll("[fern]", "Serverfehler:", e?.message ?? String(e)));
    if (sidecar) {
      // methoden/faehigkeiten (v2): der MCP stellt danach seine Werkzeugliste zusammen, ohne zu verbinden
      const inhalt = { ...o.sidecarDaten, app: appName, version: appVersion, protokoll: FERN_PROTOKOLL, pid: process.pid, socket, gestartet: new Date().toISOString(), methoden: Object.keys(methoden), faehigkeiten: [...FAEHIGKEITEN] };
      const text = `${JSON.stringify(inhalt, null, 2)}\n`;
      await atomarSchreiben(sidecarEcht, text, { ueberschreiben: true, modus: 0o600 });
      sidecarText = text;
    }
  } catch (e) {
    // Während des Sidecar-Schreibens können schon Clients verbunden sein – schliessen() trennt sie sicher
    await schliessen();
    throw e;
  }
  protokoll("[fern]", "bereit:", socket);

  // ── Verbindung und Rahmung ──────────────────────────────────────────────────────────────────────────────
  function verbindungAnnehmen(s) {
    s.on("error", () => {}); // „close“ folgt; ein Client-Fehler darf den Hauptprozess nicht stören
    if (geschlossen || verbindungen.size >= grenzen.verbindungen) {
      const fehler = new FernFehler("ueberlastet", `Höchstens ${grenzen.verbindungen} Verbindungen gleichzeitig`, { grenze: grenzen.verbindungen });
      s.end(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: fehlerObjekt(fehler) })}\n`);
      setTimeout(() => s.destroy(), 1000).unref();
      return;
    }
    const v = { id: ++zaehler, socket: s, client: "unbekannt", cwd: null, offen: new Map(), puffer: [], pufferLaenge: 0, zu: false, gestaut: false, halbzu: false, probe: null };
    verbindungen.set(v.id, v);
    s.on("data", (stueck) => datenEmpfangen(v, stueck));
    // FIN: keine weiteren Anfragen, offene Aufrufe laufen zu Ende und werden beantwortet, dann schließen wir
    s.on("end", () => {
      v.halbzu = true;
      if (!v.zu && v.pufferLaenge) {
        // letzte Zeile ohne Zeilenumbruch (`printf '%s'`): mit dem FIN ist sie vollständig
        const zeile = Buffer.concat(v.puffer);
        v.puffer = [];
        v.pufferLaenge = 0;
        zeileVerarbeiten(v, zeile);
      }
      nachLetzterAntwort(v);
      lebtNoch(v);
    });
    s.on("close", () => {
      clearInterval(v.probe);
      verbindungen.delete(v.id);
      // Verbindung weg: niemand wartet mehr auf die Antworten – alles abbrechen, nichts senden
      for (const a of [...v.offen.values()]) abbrechen(a, ABBRUCH.client, null);
      // Auch eine Verbindung, die zwischen zwei Takten kam und ging, muss gemeldet werden: ihr offener Fernbefehl
      // sperrte die anderen sonst bis zur Frist
      try {
        o.beiTrennung?.(v.id);
      } catch (e) {
        protokoll("[fern]", "beiTrennung:", e?.message ?? String(e));
      }
    });
  }

  function datenEmpfangen(v, stueck) {
    let start = 0;
    while (!v.zu) {
      const nl = stueck.indexOf(0x0a, start);
      const ende = nl < 0 ? stueck.length : nl;
      if (v.pufferLaenge + (ende - start) > grenzen.zeileBytes) return zuLang(v);
      if (nl < 0) {
        if (ende > start) {
          v.puffer.push(stueck.subarray(start));
          v.pufferLaenge += ende - start;
        }
        return;
      }
      // Erst ganze Zeilen dekodieren: UTF-8-Zeichen dürfen über Stückgrenzen geteilt sein
      const zeile = v.puffer.length ? Buffer.concat([...v.puffer, stueck.subarray(start, nl)]) : stueck.subarray(start, nl);
      v.puffer = [];
      v.pufferLaenge = 0;
      start = nl + 1;
      zeileVerarbeiten(v, zeile);
    }
  }

  function zeileVerarbeiten(v, zeile) {
    let text = zeile.toString("utf8");
    if (text.endsWith("\r")) text = text.slice(0, -1);
    if (text.trim()) nachrichtVerarbeiten(v, text);
  }

  // Halb geschlossene Verbindung: nach der letzten Antwort auch unsere Seite schließen
  function nachLetzterAntwort(v) {
    if (v.halbzu && v.offen.size === 0 && !v.socket.writableEnded) v.socket.end();
  }

  // Ein FIN sagt nicht, ob der Client nur seine Schreibseite geschlossen hat (wartet auf Antworten) oder ganz weg
  // ist (Absturz, Strg-C). Beim Unix-Socket verrät es ein Schreiben von 0 Byte: EPIPE nur, wenn auch seine
  // Leseseite zu ist – dann folgen „error“ und „close“, und die offenen Aufrufe werden abgebrochen wie bei jedem
  // Verbindungsende. Solange Aufrufe offen sind, regelmäßig nachfragen: auch ein halb geschlossener Client kann
  // später sterben.
  function lebtNoch(v) {
    const pruefen = () => {
      if (v.socket.destroyed || v.socket.writableEnded || v.offen.size === 0) return clearInterval(v.probe);
      v.socket.write(LEER);
    };
    pruefen();
    if (!v.socket.destroyed && !v.socket.writableEnded && v.offen.size) {
      v.probe = setInterval(pruefen, HALBZU_PROBE_MS);
      v.probe.unref?.();
    }
  }

  // Nach einer überlangen Zeile ist die Rahmung nicht mehr sicher – Fehler senden und schließen
  function zuLang(v) {
    v.zu = true;
    v.puffer = [];
    v.pufferLaenge = 0;
    v.socket.pause();
    const fehler = new FernFehler("zu_gross", `Zeile länger als ${grenzen.zeileBytes} Byte – Verbindung wird geschlossen`, { grenze: grenzen.zeileBytes });
    senden(v, { jsonrpc: "2.0", id: null, error: fehlerObjekt(fehler) });
    v.socket.end();
    setTimeout(() => v.socket.destroy(), 1000).unref();
  }

  function senden(v, nachricht) {
    if (v.socket.destroyed || !v.socket.writable) return;
    let zeile;
    try {
      zeile = JSON.stringify(nachricht);
    } catch (e) {
      zeile = JSON.stringify({ jsonrpc: "2.0", id: nachricht.id ?? null, error: fehlerObjekt(new FernFehler("intern", `Antwort ist nicht als JSON darstellbar: ${e.message}`)) });
    }
    if (zeile.length > grenzen.antwortBytes / 3 && Buffer.byteLength(zeile) > grenzen.antwortBytes) {
      const fehler = new FernFehler("zu_gross", `Antwort größer als ${grenzen.antwortBytes} Byte – Auswahl verkleinern oder in eine Datei schreiben`, { grenze: grenzen.antwortBytes });
      zeile = JSON.stringify({ jsonrpc: "2.0", id: nachricht.id ?? null, error: fehlerObjekt(fehler) });
    }
    // Rückstau: liest der Client nicht, keine neuen Anfragen annehmen, bis der Puffer abgeflossen ist;
    // wächst er trotzdem weiter (laufende Aufrufe liefern nach), wird die Verbindung getrennt
    if (!v.socket.write(`${zeile}\n`) && !v.zu) {
      if (v.socket.writableLength > grenzen.ausgabeBytes) {
        protokoll("[fern]", v.client, "Rückstau über", grenzen.ausgabeBytes, "Byte – Verbindung getrennt");
        v.socket.destroy();
        return;
      }
      if (!v.gestaut) {
        v.gestaut = true;
        v.socket.pause();
        v.socket.once("drain", () => {
          v.gestaut = false;
          if (!v.zu) v.socket.resume();
        });
      }
    }
  }

  const fehlerAntwort = (id, fehler) => ({ jsonrpc: "2.0", id, error: fehlerObjekt(fehler) });

  // ── Nachrichten ─────────────────────────────────────────────────────────────────────────────────────────
  function nachrichtVerarbeiten(v, text) {
    let n;
    try {
      n = JSON.parse(text);
    } catch {
      return senden(v, fehlerAntwort(null, new FernFehler("parse", "Kein gültiges JSON")));
    }
    if (Array.isArray(n)) return senden(v, fehlerAntwort(null, new FernFehler("anfrage", "Stapel (Batch) wird nicht unterstützt – eine Nachricht je Zeile")));
    if (!n || typeof n !== "object") return senden(v, fehlerAntwort(null, new FernFehler("anfrage", "Nachricht muss ein JSON-Objekt sein")));
    const hatId = Object.hasOwn(n, "id");
    if (hatId && !gueltigeId(n.id)) return senden(v, fehlerAntwort(null, new FernFehler("anfrage", "id muss eine Zahl, ein Text oder null sein")));
    const id = hatId ? n.id : null;
    if (n.jsonrpc !== "2.0") return senden(v, fehlerAntwort(id, new FernFehler("anfrage", 'jsonrpc muss "2.0" sein')));
    if (typeof n.method !== "string") return senden(v, fehlerAntwort(id, new FernFehler("anfrage", "method fehlt")));
    if (n.params !== undefined && (n.params === null || typeof n.params !== "object")) {
      return senden(v, fehlerAntwort(id, new FernFehler("anfrage", "params muss ein Objekt sein")));
    }
    if (!hatId) return benachrichtigung(v, n.method, n.params);
    anfrageAnnehmen(v, id, n.method, n.params ?? {});
  }

  // Benachrichtigungen bekommen nie eine Antwort (JSON-RPC). Einzige bekannte: $/abbrechen {id}. Andere
  // Methoden ohne id werden nicht ausgeführt – ein ändernder Aufruf ohne Rückmeldung wäre ein blinder Fleck.
  function benachrichtigung(v, methode, params) {
    if (methode === "$/abbrechen" && params && !Array.isArray(params) && gueltigeId(params.id)) {
      const a = v.offen.get(idSchluessel(params.id));
      if (a) abbrechen(a, ABBRUCH.client, new FernFehler("abgebrochen", "Aufruf vom Client abgebrochen", { durch: "client" }));
      return;
    }
    protokoll("[fern]", v.client, "Benachrichtigung ignoriert:", sauber(methode));
  }

  function anfrageAnnehmen(v, id, methode, params) {
    const schluessel = idSchluessel(id);
    if (v.offen.has(schluessel)) return senden(v, fehlerAntwort(id, new FernFehler("anfrage", `id ${JSON.stringify(id)} ist schon offen`)));
    const eintrag = eintragZu(methode);
    if (!eintrag) return senden(v, fehlerAntwort(id, new FernFehler("methode_unbekannt", `Unbekannte Methode „${sauber(methode)}“`)));
    if (Array.isArray(params)) return senden(v, fehlerAntwort(id, new FernFehler("params", "params nur als Objekt mit Namen, nicht als Liste")));
    if (v.offen.size >= grenzen.offenJeVerbindung) {
      return senden(v, fehlerAntwort(id, new FernFehler("ueberlastet", `Zu viele offene Aufrufe (höchstens ${grenzen.offenJeVerbindung} je Verbindung)`, { grenze: grenzen.offenJeVerbindung })));
    }
    // _meta gehört dem Transport: auswerten und entfernen, bevor die Oberfläche strikt (z.strictObject) prüft
    let zeitlimit = eintrag.zeitlimitMs;
    let p = params;
    if (Object.hasOwn(p, "_meta")) {
      const { _meta: meta, ...rest } = p;
      p = rest;
      if (meta !== undefined) {
        if (!meta || typeof meta !== "object" || Array.isArray(meta)) return senden(v, fehlerAntwort(id, new FernFehler("params", "_meta muss ein Objekt sein")));
        if (meta.zeitlimitMs !== undefined) {
          if (typeof meta.zeitlimitMs !== "number" || !(meta.zeitlimitMs > 0) || !Number.isFinite(meta.zeitlimitMs)) {
            return senden(v, fehlerAntwort(id, new FernFehler("params", "_meta.zeitlimitMs muss eine positive Zahl sein")));
          }
          zeitlimit = Math.min(Math.ceil(meta.zeitlimitMs), eintrag.maxZeitlimitMs);
        }
      }
    }
    const a = { schluessel, id, methode, eintrag, params: p, v, zeitlimit, zustand: "wartet", start: Date.now(), controller: new AbortController(), timer: null, nachlauf: null, freigeben: null, abbruchFehler: null };
    v.offen.set(schluessel, a);
    // Die Frist zählt ab Eingang: der Client wartet insgesamt höchstens so lange, auch in der Schlange
    a.timer = setTimeout(() => zeitAbgelaufen(a), zeitlimit);
    if (eintrag.schlange) {
      schlange.push(a);
      pumpen();
    } else void ausfuehren(a);
  }

  // ── Schlange und Ausführung ─────────────────────────────────────────────────────────────────────────────
  function pumpen() {
    while (!slot && !geschlossen && schlange.length) {
      const a = schlange.shift();
      if (a.zustand !== "wartet") continue;
      slot = a;
      let frei = false;
      a.freigeben = () => {
        if (frei) return;
        frei = true;
        clearTimeout(a.nachlauf);
        if (slot === a) slot = null;
        pumpen();
      };
      void ausfuehren(a).finally(a.freigeben);
    }
  }

  async function ausfuehren(a) {
    a.zustand = "laeuft";
    const kontext = {
      signal: a.controller.signal,
      methode: a.methode,
      id: a.id,
      zeitlimitMs: a.zeitlimit,
      verbindung: { id: a.v.id, client: a.v.client, cwd: a.v.cwd },
      datei: null,
      // Fortschritt als Benachrichtigung $/fortschritt {id, anteil?, text} an die Verbindung – nur solange
      // der Aufruf läuft (nach Abbruch oder Antwort nicht mehr)
      fortschritt: (anteil, text) => {
        if (a.zustand !== "laeuft") return;
        const params = { id: a.id, ...(typeof anteil === "number" && Number.isFinite(anteil) ? { anteil: Math.min(1, Math.max(0, anteil)) } : {}), text: String(text ?? "").slice(0, 300) };
        senden(a.v, { jsonrpc: "2.0", method: "$/fortschritt", params });
      },
    };
    try {
      if (a.eintrag.datei) a.params = dateiPruefen(a, kontext);
      const ergebnis = await aufrufen(a, kontext);
      beantworten(a, { result: ergebnis === undefined ? null : ergebnis });
    } catch (e) {
      beantworten(a, { error: e });
    }
  }

  // Pfade erst beim Ausführen prüfen: nach der Wartezeit in der Schlange zählt der Stand der Platte jetzt
  function dateiPruefen(a, kontext) {
    const d = a.eintrag.datei;
    const roh = a.params[d.param];
    if (roh === undefined) {
      if (d.pflicht) throw new FernFehler("params", `„${d.param}“ fehlt`);
      return a.params;
    }
    if (typeof roh !== "string") throw new FernFehler("params", `„${d.param}“ muss ein Text sein`);
    const po = o.pfade ?? {};
    const probe = d.art === "schreiben" && a.params.ueberschreiben !== true && typeof po.ueberschreibenErlaubt === "function";
    // Der eigene Socket-Ordner ist immer gesperrt (dort liegen Socket und Sidecar); ein fremder Ordner bei
    // ausdrücklichem Socket-Pfad (z. B. der Test-Nutzerordner) bleibt beschreibbar
    const gesperrt = [...(po.gesperrt ?? []), ...(eigen ? [ordner] : [])];
    const pruefen = (ueberschreiben) => pfadPruefen(roh, { zweck: d.zweck, art: d.art, cwd: a.v.cwd ?? undefined, heim: po.heim, gesperrt, ueberschreiben });
    let geprueft;
    try {
      geprueft = pruefen(a.params.ueberschreiben === true);
    } catch (e) {
      // z. B. projekt.speichern auf den eigenen Projektpfad: Überschreiben ohne Extra-Schalter erlaubt
      if (!(probe && e.kuerzel === "datei_existiert" && po.ueberschreibenErlaubt(e.daten.pfad, a.methode))) throw e;
      geprueft = pruefen(true);
    }
    kontext.datei = geprueft;
    return { ...a.params, [d.param]: geprueft.pfad };
  }

  async function aufrufen(a, kontext) {
    if (a.methode === "hallo") return hallo(a, kontext);
    if (a.methode === "status") return status(kontext);
    if (a.eintrag.ziel === "main") {
      const h = o.mainMethoden && Object.hasOwn(o.mainMethoden, a.methode) ? o.mainMethoden[a.methode] : null;
      if (typeof h !== "function") throw new FernFehler("methode_unbekannt", `„${a.methode}“ ist in dieser Instanz nicht eingerichtet`);
      return h(a.params, kontext);
    }
    if (typeof o.weiterleiten !== "function") throw new FernFehler("kein_fenster", "Keine Oberfläche 2.0 verbunden");
    return o.weiterleiten(a.methode, a.params, kontext.signal, kontext);
  }

  function grunddaten() {
    return { app: appName, version: appVersion, protokoll: FERN_PROTOKOLL, pid: process.pid, methoden: Object.keys(methoden), faehigkeiten: [...FAEHIGKEITEN] };
  }

  async function hallo(a, kontext) {
    const p = a.params;
    if (p.client !== undefined && (typeof p.client !== "string" || !p.client || p.client.length > 100 || STEUERZEICHEN.test(p.client))) {
      throw new FernFehler("params", "client muss ein kurzer Name ohne Steuerzeichen sein");
    }
    if (p.cwd !== undefined && (typeof p.cwd !== "string" || !path.isAbsolute(p.cwd) || STEUERZEICHEN.test(p.cwd))) {
      throw new FernFehler("params", "cwd muss ein absoluter Pfad sein");
    }
    if (p.protokoll !== undefined && !Number.isInteger(p.protokoll)) throw new FernFehler("params", "protokoll muss eine ganze Zahl sein");
    // Andere Nummer = andere Namen und Bedeutungen auf der Leitung: klar abweisen, bevor der Client angemeldet wird
    if (p.protokoll !== undefined && p.protokoll !== FERN_PROTOKOLL) {
      throw new FernFehler(
        "version",
        `Der Client spricht Fern-Protokoll ${p.protokoll}, diese Formwerk-Version (${appVersion}) Protokoll ${FERN_PROTOKOLL} – bitte App und Brücke (MCP, Skripte) auf denselben Stand bringen`,
        { app: appVersion, protokoll: p.protokoll, erwartet: FERN_PROTOKOLL, hinweis: "Formwerk und den MCP bzw. das Skript auf dieselbe Version bringen (Formwerk neu starten, MCP-Sitzung neu verbinden)" },
      );
    }
    if (p.client) a.v.client = p.client;
    if (p.cwd) a.v.cwd = path.resolve(p.cwd);
    kontext.verbindung = { id: a.v.id, client: a.v.client, cwd: a.v.cwd };
    const extra = typeof o.halloDaten === "function" ? await o.halloDaten(kontext) : {};
    return { ...extra, ...grunddaten() };
  }

  async function status(kontext) {
    const basis = typeof o.halloDaten === "function" ? await o.halloDaten(kontext) : {};
    const extra = typeof o.statusDaten === "function" ? await o.statusDaten(kontext) : {};
    return {
      ...basis,
      ...extra,
      ...grunddaten(),
      clients: [...verbindungen.values()].map((v) => ({ id: v.id, name: v.client })),
      schlange: { wartend: schlange.filter((a) => a.zustand === "wartet").length, laeuft: slot ? slot.methode : null },
    };
  }

  // ── Ende eines Aufrufs ──────────────────────────────────────────────────────────────────────────────────
  // zustand: wartet → laeuft → (abbruch →) fertig. „abbruch“: ein ändernder Aufruf soll enden, seine Antwort
  // wartet aber auf das Ende der Ausführung, damit sie den echten Ausgang meldet.
  function erledigen(a) {
    a.zustand = "fertig";
    clearTimeout(a.timer);
    if (a.v.offen.get(a.schluessel) === a) a.v.offen.delete(a.schluessel);
  }

  function antworten(a, r) {
    erledigen(a);
    const ms = Date.now() - a.start;
    if ("error" in r) {
      if (!istFernFehler(r.error)) protokoll("[fern]", a.v.client, a.methode, "Ausnahme:", r.error?.stack ?? String(r.error));
      const fehler = fehlerObjekt(r.error);
      protokoll("[fern]", a.v.client, a.methode, fehler.data.code, `${ms} ms`);
      senden(a.v, { jsonrpc: "2.0", id: a.id, error: fehler });
    } else {
      protokoll("[fern]", a.v.client, a.methode, "ok", `${ms} ms`);
      senden(a.v, { jsonrpc: "2.0", id: a.id, result: r.result });
    }
    nachLetzterAntwort(a.v);
  }

  // Ergebnis der Ausführung
  function beantworten(a, r) {
    if (a.zustand === "fertig") {
      // schon beantwortet (lesend, Nachlauf abgelaufen) oder Verbindung weg: nicht mehr zustellbar, aber sichtbar
      protokoll("[fern]", a.v.client, a.methode, "spätes Ergebnis nach Abbruch verworfen:", "error" in r ? (istFernFehler(r.error) ? r.error.kuerzel : "intern") : "ok");
      return;
    }
    if (a.zustand === "abbruch") {
      // Das echte Ergebnis zählt: übernommen ist übernommen, auch nach Abbruch (wie LSP: abgebrochene Anfragen
      // dürfen ein Ergebnis liefern). Nur ein bestätigter Abbruch wird als Zeitlimit/Abbruch gemeldet.
      if (!("error" in r)) protokoll("[fern]", a.v.client, a.methode, "nach dem Abbruch doch abgeschlossen – Ergebnis wird gemeldet");
      else if (istAbbruch(a, r.error)) return antworten(a, { error: mitAusgang(a.abbruchFehler, "abgebrochen", true) });
    }
    antworten(a, r);
  }

  // Endete die Ausführung mit dem Abbruch selbst (Signal-Grund, AbortError, abgebrochen/zeitlimit)?
  function istAbbruch(a, e) {
    if (e === a.controller.signal.reason || e?.name === "AbortError") return true;
    return istFernFehler(e) && (e.kuerzel === "abgebrochen" || e.kuerzel === "zeitlimit");
  }

  // Abbrüche durch den Transport sagen, was mit dem Aufruf geschah. "abgebrochen": nichts übernommen (nie
  // gestartet, lesend oder Abbruch von der Ausführung bestätigt). "unbekannt": nicht bestätigt – vor dem
  // Wiederholen Szene/stand lesen, sonst droht derselbe Befehl doppelt.
  function mitAusgang(fehler, ausgang, lief) {
    let text = fehler.message;
    if (ausgang === "unbekannt") text += " – Abbruch nicht bestätigt, Ausgang unbekannt: Szene neu lesen, bevor wiederholt wird";
    else if (lief && fehler.kuerzel === "zeitlimit") text += " – Aufruf abgebrochen";
    return new FernFehler(fehler.kuerzel, text, { ...fehler.daten, ausgang });
  }

  // Bricht einen offenen Aufruf ab. fehler = null: die Verbindung ist weg, niemand wartet auf eine Antwort.
  // sofort: nicht auf die Ausführung warten (Formwerk wird beendet).
  // Wartend → nie gestartet, sofort beantwortet. Lesend → Signal und sofort beantwortet, er ändert nichts.
  // Ändernd (hält die Schlange) → Signal; die Antwort wartet auf das Ende der Ausführung, denn die Oberfläche kann
  // trotz Abbruch übernommen haben (rahmen.ts meldet „fertig“, wenn schon Schritte im Verlauf stehen, und eine
  // Kern-Rechnung ist nicht überall abbrechbar). Den Schlangenplatz hält er bis dahin, höchstens nachlaufMs.
  function abbrechen(a, grund, fehler, sofort = false) {
    if (a.zustand === "fertig") return;
    if (a.zustand === "wartet") {
      const i = schlange.indexOf(a);
      if (i >= 0) schlange.splice(i, 1);
      if (fehler) antworten(a, { error: mitAusgang(fehler, "abgebrochen", false) });
      else erledigen(a);
      return;
    }
    const lief = a.zustand === "laeuft";
    if (!lief && fehler && !sofort) return; // schon im Abbruch: die erste Ursache bleibt
    const haelt = slot === a;
    if (!fehler) erledigen(a);
    else if (!haelt) antworten(a, { error: mitAusgang(fehler, "abgebrochen", true) });
    else if (sofort) antworten(a, { error: mitAusgang(fehler, "unbekannt", true) });
    else {
      a.zustand = "abbruch";
      a.abbruchFehler = fehler;
      clearTimeout(a.timer);
    }
    if (!lief) return;
    if (haelt && !sofort) a.nachlauf = setTimeout(() => nachlaufAbgelaufen(a), grenzen.nachlaufMs);
    a.controller.abort(grund);
  }

  // Notventil: die Ausführung reagiert nicht auf den Abbruch. Danach schützt nur noch die Sperre der Oberfläche
  // (Verteiler-Mutex) vor Überschneidung – das gehört ins Protokoll.
  function nachlaufAbgelaufen(a) {
    protokoll("[fern]", a.v.client, a.methode, `reagiert ${grenzen.nachlaufMs} ms nach dem Abbruch nicht – Schlange läuft weiter, Ausgang unbekannt`);
    if (a.zustand === "abbruch") antworten(a, { error: mitAusgang(a.abbruchFehler, "unbekannt", true) });
    a.freigeben?.();
  }

  function zeitAbgelaufen(a) {
    if (a.zustand !== "wartet" && a.zustand !== "laeuft") return;
    const fehler =
      a.zustand === "wartet"
        ? new FernFehler("zeitlimit", `Zeitlimit ${a.zeitlimit} ms in der Warteschlange abgelaufen – nicht gestartet`, { ms: a.zeitlimit, inSchlange: true })
        : new FernFehler("zeitlimit", `Zeitlimit ${a.zeitlimit} ms überschritten`, { ms: a.zeitlimit });
    abbrechen(a, ABBRUCH.zeitlimit, fehler);
  }

  // ── Aufräumen ───────────────────────────────────────────────────────────────────────────────────────────
  // Synchron, damit es auch aus „will-quit“/„exit“ greift. Nur löschen, was nachweislich uns gehört, und nur
  // einmal: danach kann am selben Ort schon eine neuere Instanz liegen. Der Server darf dabei noch lauschen –
  // libuv löscht beim close() nur den Temp-Namen (bindenUndVerlinken), nie den festen.
  function dateienRaeumen() {
    if (sidecar && sidecarText !== null) {
      const unserer = sidecarText;
      sidecarText = null;
      try {
        const fd = fs.openSync(sidecar, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        let inhalt;
        try {
          inhalt = fs.fstatSync(fd).isFile() ? fs.readFileSync(fd, "utf8") : null;
        } finally {
          fs.closeSync(fd);
        }
        // genau unser Text (pid, Socket, Startzeit): auch eine neuere Instanz desselben Prozesses bleibt verschont
        if (inhalt === unserer) fs.unlinkSync(sidecar);
      } catch {}
    }
    if (socketKennung) {
      try {
        const st = fs.lstatSync(socket);
        if (st.dev === socketKennung.dev && st.ino === socketKennung.ino) fs.unlinkSync(socket);
      } catch {}
      socketKennung = null;
    }
  }

  async function schliessen() {
    if (geschlossen) return;
    geschlossen = true;
    dateienRaeumen();
    const ende = new FernFehler("abgebrochen", "Formwerk wird beendet", { durch: "ende" });
    for (const v of verbindungen.values()) {
      for (const a of [...v.offen.values()]) abbrechen(a, ABBRUCH.client, ende, true);
      v.socket.end();
    }
    schlange.length = 0;
    if (slot) clearTimeout(slot.nachlauf);
    slot = null;
    await new Promise((erfuellen) => {
      const t = setTimeout(() => {
        for (const v of verbindungen.values()) v.socket.destroy();
      }, 500);
      server.close(() => {
        clearTimeout(t);
        erfuellen();
      });
    });
  }

  return {
    socket,
    ordner,
    sidecar,
    get verbindungen() {
      return [...verbindungen.values()].map((v) => ({ id: v.id, client: v.client, offen: v.offen.size }));
    },
    get schlange() {
      return { wartend: schlange.filter((a) => a.zustand === "wartet").length, laeuft: slot ? slot.methode : null };
    },
    schliessen,
    dateienRaeumen,
  };
}

module.exports = { SOCKET_NAME, fernServerStarten, sidecarZu, socketAusUmgebung, standardOrdner };
