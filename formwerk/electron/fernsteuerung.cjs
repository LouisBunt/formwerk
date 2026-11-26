// Fernsteuerung im Hauptprozess: hängt den Fern-Transport (fern/server.cjs) an Formwerk.
// - Oberfläche: ein eigener MessagePort je geladener Seite, vermittelt wie der Kern-Port (das Preload reicht ihn
//   weiter, nur die Hauptseite unseres Fensters bekommt ihn). Lädt die Seite neu oder stürzt sie ab, enden offene
//   Aufrufe mit oberflaeche_neu_geladen, und die neue Seite fordert einen neuen Port an. Eine verhinderte Navigation
//   (will-navigate in main.cjs) lässt den Port stehen. Nachrichten: PortAnOberflaeche / PortAnKleber in
//   src/fern/protokoll.ts.
// - Hauptprozess-Methoden: projekt.oeffnen/einfuegen/speichern und export.datei lesen bzw. schreiben hier (den Pfad
//   hat der Transport geprüft), die Bytes liefert bzw. lädt die Oberfläche (_intern.*); export mit jeObjekt legt je
//   Teil eine Datei neben den Pfad. Fortschritt der Oberfläche ({art: "fortschritt"}) geht als $/fortschritt an die
//   Verbindung des Aufrufs. ansicht.bild schreibt das PNG der
//   Oberfläche (oder von capturePage), app.beenden hält Stopp/Pause der Live-Leiste ein (_intern.beendenFreigabe) und fragt
//   vorher nach Ungespeichertem, fenster.setzen holt das Fenster nach vorne bzw. setzt seine Größe. Die Params prüft
//   die Oberfläche mit denselben zod-Schemas wie bei ihren eigenen Methoden (app.beenden und fenster.setzen prüfen
//   selbst – sie gehen auch ohne Oberfläche).
// - hallo/status: der Kleber ergänzt Oberfläche, Kern, Projekt, Fenster und den laufenden Befehl.
// - Unsichtbare Instanz (FORMWERK_UNSICHTBAR=1): endet, wenn ihr letzter Client gegangen ist – oder nie einer kam.
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FernFehler, GRENZEN, methodeEintrag } = require("./fern/methoden.cjs");
const { dateiLesen, dateiSchreiben, pfadPruefen } = require("./fern/pfade.cjs");
const { fernServerStarten, socketAusUmgebung } = require("./fern/server.cjs");

const STATUS_MS = 3000; // _intern.status für hallo/status: lieber unvollständig als hängend
const CLIENTS_TAKT_MS = 1000; // Verbindungen abfragen (Anzeige „ferngesteuert“, Ende der unsichtbaren Instanz)
const UNSICHTBAR_NACH_LETZTEM_MS = 10_000; // so lange darf ein Client neu verbinden (z. B. MCP-Neustart)
const UNSICHTBAR_OHNE_CLIENT_MS = 120_000; // der startende Client ist abgestürzt, bevor er verbunden hat
const BILD_MAX = 2048; // wie PARAM_GRENZEN.bildMax
const LOG_ZEILEN_MAX = 200; // wie PARAM_GRENZEN.logZeilen
const LOG_ZEILEN_STANDARD = 50; // wie VORGABEN.logZeilen
const LOG_ZEILE_MAX = 300; // Zeichen je Zeile (keine langen Nutzdaten)
const LOG_LESEN_BYTES = 512 * 1024; // vom Ende der Datei
const LOG_FILTER = Object.freeze({
  fehler: /\[(error|absturz|warning|fehler)\]|fehler|error|exception/i,
  fern: /\[fern\]/i,
  kern: /\[kern|kern-|geometriekern/i,
});

// Die letzten passenden Zeilen der Logdatei: nur das Ende der Datei (≤ 512 KB), Heimordner als „~“, je Zeile gekürzt
async function protokollLesen(datei, zeilen, filter) {
  const heim = os.homedir();
  const kurz = datei.startsWith(heim) ? `~${datei.slice(heim.length)}` : datei;
  let text = "";
  try {
    const h = await fs.promises.open(datei, "r");
    try {
      const { size } = await h.stat();
      const laenge = Math.min(size, LOG_LESEN_BYTES);
      const puffer = Buffer.alloc(laenge);
      await h.read(puffer, 0, laenge, size - laenge);
      text = puffer.toString("utf8");
      if (laenge < size) text = text.slice(text.indexOf("\n") + 1); // angeschnittene erste Zeile weg
    } finally {
      await h.close();
    }
  } catch (e) {
    if (e && e.code === "ENOENT") return { datei: kurz, zeilen: [] };
    throw e;
  }
  const muster = filter ? LOG_FILTER[filter] : null;
  const alle = text
    .split("\n")
    .filter((z) => z.trim() && (!muster || muster.test(z)))
    .map((z) => {
      const ohneHeim = z.split(heim).join("~");
      return ohneHeim.length > LOG_ZEILE_MAX ? `${ohneHeim.slice(0, LOG_ZEILE_MAX - 1)}…` : ohneHeim;
    });
  const aus = alle.slice(-zeilen);
  return { datei: kurz, zeilen: aus, ...(alle.length > aus.length ? { mehr: true } : {}) };
}

const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;

// projekt.speichern: Das geöffnete Projekt stammt aus einer neueren Formwerk-Version (`neuer` nennt, was beim Speichern
// verloren ginge – app/projekt.ts neuereVersion). Die eigene, vorhandene Datei ersetzt dann nur ein ausdrückliches
// ueberschreiben:true; ein anderer pfad lässt sie stehen. Liefert den Fehler oder null.
function neuereVersionSperre({ neuer, ueberschreiben, eigene, ziel }) {
  if (typeof neuer !== "string" || !neuer || ueberschreiben || !eigene) return null;
  return new FernFehler("datei_existiert", `${ziel} wird nicht ersetzt – ${neuer} Mit pfad unter einem anderen Namen speichern oder ueberschreiben:true.`, { pfad: ziel, grund: "neuere_version" });
}

/**
 * o.fenster() → BrowserWindow | null · o.vonUnsererSeite(frame) · o.protokoll(...teile) · o.TEST · o.UNSICHTBAR
 * o.umgebung  process.env beim Start (FORMWERK_FERN_SOCKET, FORMWERK_FERN_KENNUNG, XDG_RUNTIME_DIR …)
 * Liefert { aufrufLaeuft(), beenden() } – beenden räumt Socket und Sidecar synchron weg.
 */
module.exports = function fernsteuerung(o) {
  // Erst hier: Tests (hauptprozess-test.mjs) laden je Fall eine frische electron-Attrappe
  const { app, ipcMain, MessageChannelMain } = require("electron");
  const umgebung = o.umgebung ?? process.env;
  const protokoll = (...t) => {
    try {
      o.protokoll?.(...t);
    } catch {}
  };
  const roheKennung = umgebung.FORMWERK_FERN_KENNUNG;
  const kennung = typeof roheKennung === "string" && roheKennung && roheKennung.length <= 200 && !STEUERZEICHEN.test(roheKennung) ? roheKennung : null;
  const nutzerdaten = app.getPath("userData");
  // Fern darf weder ins Kern-Journal noch in die Absturz-Repros schreiben (sitzung-2 … neben einer zweiten Instanz) –
  // und weder lesen noch schreiben in der Sitzungsablage (sitzung.cjs): über eine wartende Wiederherstellung entscheidet
  // nur der Nutzer im Startfenster, den Autosave der laufenden Sitzung schreibt nur die Oberfläche. Die Liste gilt für
  // jeden Dateizugriff per Fern (projekt.*, export.datei, datei.importieren, ansicht.bild).
  const gesperrt = [
    path.join(nutzerdaten, "kern-repros"),
    path.join(nutzerdaten, "sitzung"),
    ...Array.from({ length: 15 }, (_, i) => path.join(nutzerdaten, `sitzung-${i + 2}`)),
    path.join(nutzerdaten, "autosave"),
    path.join(nutzerdaten, "autosave-vorher"),
  ];

  // ── Port zur Oberfläche ─────────────────────────────────────────────────────────────────────────────
  let port = null; // MessagePortMain der aktuellen Seite
  let portSeite = null; // webContents dazu
  let portNav = 0; // Navigationszähler von portSeite, als der Port entstand (siehe ueberwachen)
  let kernBereit = false; // meldet die Oberfläche ({art: "bereit"})
  let nr = 0;
  const offen = new Map(); // nr → { erfuellen, ablehnen }
  const ueberwacht = new WeakSet();
  const navigationen = new WeakMap(); // webContents → begonnene Hauptframe-Navigationen auf ein neues Dokument
  let aendernd = 0; // laufende ändernde Aufrufe (aufrufLaeuft – für eine gezielte Dialog-Sperre der Fern-Befehle)
  let beendet = false;

  function portWeg(warum) {
    const alt = port;
    port = null;
    portSeite = null;
    kernBereit = false;
    if (alt) {
      try {
        alt.close();
      } catch {}
    }
    for (const a of [...offen.values()]) a.ablehnen(new FernFehler("oberflaeche_neu_geladen", `Die Oberfläche ${warum} – Aufruf abgebrochen, Ausgang unbekannt: vor dem Wiederholen Szene lesen`));
  }

  // Den Port verwirft erst eine Navigation, die ein neues Dokument festschreibt (did-navigate). Beim Start
  // (did-start-navigation) wäre es zu früh: will-navigate in main.cjs verhindert fremde Ziele (Link, ins Fenster
  // gezogene Datei) erst danach – die Seite bliebe stehen, ohne Port und ohne Anlass, einen neuen anzufordern.
  // Gezählt wird beim Start: did-navigate trifft nur einen Port, der vor dieser Navigation entstand. Fordert die neue
  // Seite ihren Port schon vor dem Ereignis an, bleibt er. Navigationen ohne neues Dokument (verhindert, 204,
  // Download) lassen den Port stehen; Fehlerseiten, Absturz und Schließen fangen close/render-process-gone/destroyed.
  function ueberwachen(wc) {
    if (ueberwacht.has(wc) || typeof wc.on !== "function") return;
    ueberwacht.add(wc);
    // Electron ≥ 25 gibt die Angaben am Ereignis, ältere als Argumente
    wc.on("did-start-navigation", (e, _url, gleicheSeite, hauptFrame) => {
      const haupt = e?.isMainFrame ?? hauptFrame;
      const gleich = e?.isSameDocument ?? gleicheSeite;
      if (haupt && !gleich) navigationen.set(wc, (navigationen.get(wc) ?? 0) + 1);
    });
    // Nur Hauptframe, nie innerhalb des Dokuments (das meldet did-navigate-in-page)
    wc.on("did-navigate", () => {
      if (portSeite === wc && portNav < (navigationen.get(wc) ?? 0)) portWeg("lädt neu");
    });
    wc.on("render-process-gone", () => portSeite === wc && portWeg("ist abgestürzt"));
    wc.once("destroyed", () => portSeite === wc && portWeg("ist geschlossen"));
  }

  ipcMain.on("fern-port-anfordern", (e) => {
    if (beendet || !o.vonUnsererSeite(e.senderFrame) || e.senderFrame !== e.sender.mainFrame) return;
    const f = o.fenster();
    if (!f || f.isDestroyed() || e.sender !== f.webContents) return; // nur unser eines Fenster
    portWeg("wurde neu geladen");
    const { port1, port2 } = new MessageChannelMain();
    port = port1;
    portSeite = e.sender;
    portNav = navigationen.get(e.sender) ?? 0;
    port1.on("message", (m) => empfangen(port1, m.data));
    port1.on("close", () => port === port1 && portWeg("ist getrennt"));
    port1.start();
    e.sender.postMessage("fern-port", null, [port2]);
    ueberwachen(e.sender);
    clientsAlt = null; // der neuen Seite die Clients gleich sagen
    clientsPruefen();
  });

  function empfangen(quelle, m) {
    if (quelle !== port || !m || typeof m !== "object") return; // alter Port: die Aufrufe sind schon beendet
    if (m.art === "bereit") kernBereit = m.bereit === true;
    else if (m.art === "ergebnis" && offen.has(m.nr)) offen.get(m.nr).erfuellen(m.ergebnis);
    // Fortschritt des Aufrufs → $/fortschritt an seine Verbindung (der Transport schickt ihn)
    else if (m.art === "fortschritt" && offen.has(m.nr)) {
      try {
        offen.get(m.nr).fortschritt?.(typeof m.anteil === "number" ? m.anteil : undefined, String(m.text ?? ""));
      } catch {}
    }
    else if (m.art === "fehler" && offen.has(m.nr)) {
      const daten = m.daten && typeof m.daten === "object" && !Array.isArray(m.daten) ? m.daten : undefined;
      offen.get(m.nr).ablehnen(new FernFehler(String(m.kuerzel), String(m.text ?? m.kuerzel), daten));
    }
  }

  function keinFenster() {
    const f = o.fenster();
    let hinweis;
    if (!f || f.isDestroyed()) hinweis = "Kein Formwerk-Fenster offen";
    else {
      const url = typeof f.webContents?.getURL === "function" ? f.webContents.getURL() : "";
      hinweis = /\/index\.html([?#]|$)/.test(url) ? "Oberfläche 0.1 geladen – die Fernsteuerung braucht 2.0 (ohne FORMWERK_UI=1 starten)" : "Die Oberfläche lädt noch – gleich noch einmal versuchen";
    }
    return new FernFehler("kein_fenster", `Keine Oberfläche 2.0 verbunden: ${hinweis}`, { hinweis });
  }

  const clientVon = (k) => ({ id: k.verbindung?.id ?? 0, name: k.verbindung?.client ?? "unbekannt", cwd: k.verbindung?.cwd ?? null });

  // Ein Aufruf an die Oberfläche. Nach einem Abbruch wartet er auf ihre Antwort (sie meldet den echten Ausgang:
  // abgebrochen oder doch übernommen) – höchstens so lange wie der Nachlauf des Transports.
  // sofort: nicht warten, sondern gleich mit „abgebrochen“ enden – für Aufrufe, die nichts ändern (Lesen, Prüfen,
  // status). Dort ist der Abbruch der Ausgang, und eine hängende Oberfläche hält niemanden auf (status hat 3 s).
  function anOberflaeche(methode, params, kontext, { sofort = false } = {}) {
    if (!port) return Promise.reject(keinFenster());
    const signal = kontext.signal;
    if (signal?.aborted) return Promise.reject(new FernFehler("abgebrochen", "Aufruf abgebrochen", { durch: String(signal.reason ?? "client") }));
    const p = port;
    const n = ++nr;
    return new Promise((erfuellen, ablehnen) => {
      let nachlauf = null;
      const fertig = (f) => {
        if (!offen.has(n)) return;
        offen.delete(n);
        clearTimeout(nachlauf);
        signal?.removeEventListener("abort", ab);
        f();
      };
      const ab = () => {
        const grund = String(signal.reason ?? "client");
        try {
          p.postMessage({ art: "abbrechen", nr: n, grund }); // die Oberfläche hört auf; ihre späte Antwort zählt nicht mehr
        } catch {}
        const abgebrochen = () => ablehnen(new FernFehler("abgebrochen", sofort ? "Aufruf abgebrochen" : "Abgebrochen – die Oberfläche hat den Abbruch nicht bestätigt", { durch: grund }));
        if (sofort) return fertig(abgebrochen);
        nachlauf = setTimeout(() => fertig(abgebrochen), GRENZEN.nachlaufMs + 1000);
        nachlauf.unref?.();
      };
      offen.set(n, { erfuellen: (x) => fertig(() => erfuellen(x)), ablehnen: (e) => fertig(() => ablehnen(e)), fortschritt: kontext.fortschritt });
      signal?.addEventListener("abort", ab, { once: true });
      try {
        p.postMessage({ art: "anfrage", nr: n, methode, params, client: clientVon(kontext), zeitlimitMs: kontext.zeitlimitMs ?? 0 });
      } catch (e) {
        fertig(() => ablehnen(new FernFehler("intern", `Aufruf nicht an die Oberfläche zustellbar: ${e.message}`)));
      }
    });
  }
  // Nach getaner Arbeit melden, auch wenn der Aufruf inzwischen abgebrochen wurde (die Datei liegt schon da)
  const ohneAbbruch = (kontext) => ({ ...kontext, signal: undefined });

  async function zaehlen(f) {
    aendernd++;
    try {
      return await f();
    } finally {
      aendernd--;
    }
  }

  function abbruchPruefen(kontext) {
    if (kontext.signal?.aborted) throw new FernFehler("abgebrochen", "Aufruf abgebrochen", { durch: String(kontext.signal.reason ?? "client") });
  }

  const echt = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(p);
    }
  };
  const mitPng = (png) => Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  // Schreiben einer Datei für einen Fernaufruf (fern/pfade.cjs dateiSchreiben: atomar; ein Fehler des Datenträgers
  // kommt beim Client als befehl_fehler mit Klartext an) – ein Fehlschlag steht dazu im Protokoll
  async function schreiben(ziel, daten, o) {
    try {
      await dateiSchreiben(ziel, daten, o);
    } catch (e) {
      if (e?.kuerzel === "befehl_fehler") protokoll("[fern]", "Schreiben gescheitert:", ziel, e.message);
      throw e;
    }
  }

  // ── Hauptprozess-Methoden ──────────────────────────────────────────────────────────────────────────────
  const mainMethoden = {
    async "projekt.oeffnen"(params, kontext) {
      await anOberflaeche("_intern.pruefen", { methode: "projekt.oeffnen", params }, kontext, { sofort: true });
      const daten = await dateiLesen(params.pfad);
      abbruchPruefen(kontext);
      // Kopie in genau passender Größe: kleine Buffer liegen in Nodes Sammelpuffer, der sonst mitkopiert würde
      return anOberflaeche("_intern.projektLaden", { params, daten: new Uint8Array(daten) }, kontext);
    },

    // Objekte eines Projekts als EIN Schritt in die Szene (neue Ids bei Kollision) – lesen wie oeffnen
    async "projekt.einfuegen"(params, kontext) {
      await anOberflaeche("_intern.pruefen", { methode: "projekt.einfuegen", params }, kontext, { sofort: true });
      const daten = await dateiLesen(params.pfad);
      abbruchPruefen(kontext);
      return anOberflaeche("_intern.projektEinfuegen", { params, daten: new Uint8Array(daten) }, kontext);
    },

    async "datei.importieren"(params, kontext) {
      await anOberflaeche("_intern.pruefen", { methode: "datei.importieren", params }, kontext, { sofort: true });
      const daten = await dateiLesen(params.pfad);
      abbruchPruefen(kontext);
      return anOberflaeche("_intern.dateiImport", { params, daten: new Uint8Array(daten) }, kontext);
    },

    async "projekt.speichern"(params, kontext) {
      const d = await anOberflaeche("_intern.projektDaten", { params }, kontext);
      let ziel;
      let ueberschreiben;
      if (params.pfad !== undefined) {
        ziel = params.pfad; // geprüft und echt
        ueberschreiben = params.ueberschreiben === true;
        // Der Transport hat das Überschreiben vorläufig erlaubt (ueberschreibenErlaubt) – ohne Schalter aber nur
        // den eigenen Projektpfad, und den kennt erst die Oberfläche
        if (kontext.datei?.existiert && !ueberschreiben) {
          if (!d.pfad || echt(d.pfad) !== ziel) throw new FernFehler("datei_existiert", `${ziel} existiert schon – Überschreiben nur mit ueberschreiben:true`, { pfad: ziel });
          ueberschreiben = true;
        }
      } else {
        if (!d.pfad) throw new FernFehler("pfad_unzulaessig", "Das Projekt wurde noch nie gespeichert – pfad angeben (z. B. „~/teile/teil.3mf“)");
        ziel = pfadPruefen(d.pfad, { zweck: "projekt", art: "schreiben", ueberschreiben: true, gesperrt, heim: os.homedir() }).pfad;
        ueberschreiben = true;
      }
      abbruchPruefen(kontext);
      const sperre = neuereVersionSperre({ neuer: d.neuer, ueberschreiben: params.ueberschreiben === true, eigene: !!d.pfad && echt(d.pfad) === ziel && fs.existsSync(ziel), ziel });
      if (sperre) throw sperre;
      // Wie Speichern aus der Oberfläche: Sicherungskopien der bisherigen Datei (Einstellung Allgemein → Sicherungskopien)
      // – erst, wenn die neue Datei vollständig bereitliegt; scheitert das Schreiben, rückt keine Sicherung weiter
      let sicherung = null;
      await schreiben(ziel, d.daten, { ueberschreiben, vorEinsetzen: async () => void (sicherung = await require("./sicherungen.cjs").sicherungenAnlegen(ziel, d.sicherungen, protokoll)) });
      const warnung = sicherung?.art === "fehler" ? sicherung.text : null;
      try {
        await anOberflaeche("_intern.projektGespeichert", { pfad: ziel, marke: d.marke, ...(warnung && { warnung }) }, ohneAbbruch(kontext));
      } catch (e) {
        protokoll("[fern]", "gespeichert, aber die Oberfläche weiß es nicht:", ziel, e.message);
      }
      return { pfad: ziel, bytes: d.daten.byteLength, objekte: d.objekte, ...(warnung && { warnungen: [warnung] }) };
    },

    async "export.datei"(params, kontext) {
      const d = await anOberflaeche("_intern.exportDaten", { params }, kontext);
      abbruchPruefen(kontext);
      const ueberschreiben = params.ueberschreiben === true;
      const objekte = Array.isArray(d.objekte) && d.objekte.length ? { objekte: d.objekte } : {};
      const rest = { format: d.format, koerper: d.koerper, ...(d.flach ? { flach: true } : {}), ...(d.hinweise?.length ? { hinweise: d.hinweise } : {}), ...objekte };
      // jeObjekt: je Teil eine Datei neben pfad – <stamm>-<teil><endung>; erst alle prüfen, dann schreiben
      if (Array.isArray(d.dateien) && d.dateien.length > 1) {
        const endung = path.extname(params.pfad);
        const stamm = path.join(path.dirname(params.pfad), path.basename(params.pfad, endung));
        const ziele = [];
        const vergeben = new Set();
        for (const f of d.dateien) {
          const teil = path.basename(String(f.name), path.extname(String(f.name))).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "_").slice(0, 80) || "teil";
          let ziel = `${stamm}-${teil}${endung}`;
          for (let i = 2; vergeben.has(ziel); i++) ziel = `${stamm}-${teil}-${i}${endung}`;
          vergeben.add(ziel);
          ziele.push(pfadPruefen(ziel, { zweck: "export", art: "schreiben", ueberschreiben, gesperrt, heim: os.homedir() }).pfad);
        }
        let bytes = 0;
        for (let i = 0; i < ziele.length; i++) {
          abbruchPruefen(kontext);
          await schreiben(ziele[i], d.dateien[i].daten, { ueberschreiben });
          bytes += d.dateien[i].daten.byteLength;
        }
        return { pfad: ziele[0], dateien: ziele, bytes, ...rest };
      }
      await schreiben(params.pfad, d.daten, { ueberschreiben });
      // jeObjekt mit nur einem Teil: die eine Datei unter pfad – dateien nennt sie trotzdem (gleiche Form)
      return { pfad: params.pfad, bytes: d.daten.byteLength, ...(params.jeObjekt === true ? { dateien: [params.pfad] } : {}), ...rest };
    },

    async "ansicht.bild"(params, kontext) {
      let png, breite, hoehe, kamera;
      let zusatz = {}; // kacheln, stand, warnungen der Oberfläche
      if (params.quelle === "fenster") {
        await anOberflaeche("_intern.pruefen", { methode: "ansicht.bild", params }, kontext, { sofort: true });
        ({ png, breite, hoehe } = await fensterFoto(params));
        kamera = null;
      } else {
        const r = await anOberflaeche("_intern.bild", { params }, kontext);
        ({ png, breite, hoehe, kamera } = r);
        zusatz = { ...(Array.isArray(r.kacheln) ? { kacheln: r.kacheln } : {}), ...(typeof r.stand === "number" ? { stand: r.stand } : {}), ...(Array.isArray(r.warnungen) && r.warnungen.length ? { warnungen: r.warnungen } : {}) };
      }
      abbruchPruefen(kontext);
      const ergebnis = { mime: "image/png", breite, hoehe, bytes: png.byteLength, kamera, ...zusatz };
      if (params.pfad !== undefined) {
        await schreiben(params.pfad, png, { ueberschreiben: params.ueberschreiben === true });
        ergebnis.pfad = params.pfad;
      }
      if (params.pfad === undefined || params.daten === true) ergebnis.png = mitPng(png).toString("base64");
      return ergebnis;
    },

    // Die letzten Zeilen von formwerk.log – Heimordner als „~“, Zeilen gekürzt, nach Art gefiltert
    async "protokoll.lesen"(params) {
      const p = params ?? {};
      const fremd = Object.keys(p).filter((k) => k !== "zeilen" && k !== "filter");
      if (fremd.length || (p.zeilen !== undefined && !(Number.isInteger(p.zeilen) && p.zeilen >= 1 && p.zeilen <= LOG_ZEILEN_MAX)) || (p.filter !== undefined && !Object.hasOwn(LOG_FILTER, p.filter))) {
        throw new FernFehler("params", `protokoll.lesen nimmt zeilen (1–${LOG_ZEILEN_MAX}) und filter (fehler, fern, kern)`, { probleme: [{ pfad: fremd[0] ?? (p.filter !== undefined ? "filter" : "zeilen"), text: fremd.length ? "unbekannter Schlüssel" : "Wert passt nicht" }] });
      }
      return protokollLesen(path.join(nutzerdaten, "formwerk.log"), p.zeilen ?? LOG_ZEILEN_STANDARD, p.filter);
    },

    async "app.beenden"(params, kontext) {
      const p = params ?? {};
      const fremd = Object.keys(p).filter((k) => k !== "verwerfen");
      if (fremd.length || (p.verwerfen !== undefined && typeof p.verwerfen !== "boolean")) {
        throw new FernFehler("params", "app.beenden nimmt nur verwerfen (true/false)", { probleme: [{ pfad: fremd[0] ?? "verwerfen", text: fremd.length ? "unbekannter Schlüssel" : "muss true oder false sein" }] });
      }
      if (port) {
        // Stopp und Pause der Live-Leiste gelten auch hier (verwerfen hin oder her): erst die Oberfläche fragen
        await anOberflaeche("_intern.beendenFreigabe", {}, kontext);
        const s = await anOberflaeche("_intern.status", {}, kontext, { sofort: true });
        if (s.projekt?.ungespeichert && p.verwerfen !== true) {
          throw new FernFehler("ungespeichert", `„${s.projekt.name}“ hat ungespeicherte Änderungen – erst projekt.speichern oder verwerfen:true`, { projekt: s.projekt.name });
        }
      }
      // Die Antwort geht vorher noch hinaus
      setTimeout(() => app.quit(), 100);
      return { beendet: true };
    },

    async "fenster.setzen"(params) {
      const p = params ?? {};
      const erlaubt = ["vorne", "breite", "hoehe"];
      const fremd = Object.keys(p).filter((k) => !erlaubt.includes(k));
      const pixel = (k, min) => p[k] === undefined || (Number.isInteger(p[k]) && p[k] >= min && p[k] <= 8192);
      if (fremd.length || (p.vorne !== undefined && typeof p.vorne !== "boolean") || !pixel("breite", 400) || !pixel("hoehe", 300) || (p.vorne === undefined && p.breite === undefined && p.hoehe === undefined)) {
        throw new FernFehler("params", "fenster.setzen nimmt vorne (true/false), breite (400–8192) und hoehe (300–8192) – mindestens eins", { probleme: [{ pfad: fremd[0] ?? "", text: fremd.length ? "unbekannter Schlüssel" : "vorne, breite oder hoehe angeben" }] });
      }
      if (o.UNSICHTBAR) throw new FernFehler("verboten", "Die unsichtbare Instanz hat kein Fenster", { stattdessen: "formwerk_app ohne unsichtbar – das sichtbare Fenster" });
      const f = o.fenster();
      if (!f || f.isDestroyed()) throw keinFenster();
      if (p.breite !== undefined || p.hoehe !== undefined) {
        const [b, h] = typeof f.getContentSize === "function" ? f.getContentSize() : [0, 0];
        if (typeof f.isMaximized === "function" && f.isMaximized()) f.unmaximize?.();
        f.setContentSize?.(p.breite ?? b, p.hoehe ?? h);
      }
      if (p.vorne === true) {
        if (typeof f.isMinimized === "function" && f.isMinimized()) f.restore?.();
        f.show?.();
        f.focus?.();
      }
      return fensterBild();
    },
  };
  for (const [name, f] of Object.entries(mainMethoden)) mainMethoden[name] = (params, kontext) => zaehlen(() => f(params, kontext));

  // Bildschirmfoto des ganzen Fensters wie gezeichnet. Bei verborgenen Fenstern unzuverlässig – dann leer.
  async function fensterFoto(params) {
    const f = o.fenster();
    if (!f || f.isDestroyed()) throw keinFenster();
    let bild = await f.webContents.capturePage();
    if (bild.isEmpty()) throw new FernFehler("nicht_bereit", "Das Fenster liefert kein Bild (verborgen oder minimiert) – quelle „ansicht“ nehmen", { hinweis: "quelle ansicht rendert die 3D-Ansicht selbst" });
    const groesse = bild.getSize();
    let ziel = null;
    if (params.breite || params.hoehe) ziel = { ...(params.breite && { width: params.breite }), ...(params.hoehe && { height: params.hoehe }) };
    else if (groesse.width > BILD_MAX || groesse.height > BILD_MAX) {
      const s = BILD_MAX / Math.max(groesse.width, groesse.height);
      ziel = { width: Math.max(1, Math.floor(groesse.width * s)), height: Math.max(1, Math.floor(groesse.height * s)) };
    }
    if (ziel) bild = bild.resize({ ...ziel, quality: "best" });
    const { width, height } = bild.getSize();
    return { png: bild.toPNG(), breite: width, hoehe: height };
  }

  // ── hallo / status ─────────────────────────────────────────────────────────────────────────────────────
  const halloDaten = async () => ({ oberflaeche: port ? 2 : null, bereit: !!port && kernBereit, testmodus: !!o.TEST, unsichtbar: !!o.UNSICHTBAR, kennung });

  function fensterBild() {
    const f = o.fenster();
    if (!f || f.isDestroyed()) return null;
    const [breite, hoehe] = typeof f.getContentSize === "function" ? f.getContentSize() : [0, 0];
    return { sichtbar: !!f.isVisible?.(), fokus: !!f.isFocused?.(), breite, hoehe };
  }

  async function statusDaten(kontext) {
    let ob = null;
    if (port) {
      try {
        const signal = kontext.signal ? AbortSignal.any([kontext.signal, AbortSignal.timeout(STATUS_MS)]) : AbortSignal.timeout(STATUS_MS);
        ob = await anOberflaeche("_intern.status", {}, { ...kontext, signal }, { sofort: true });
      } catch (e) {
        protokoll("[fern]", "Oberflächen-Status fehlt:", e.message);
      }
    }
    return { fenster: fensterBild(), kern: ob?.kern ?? null, projekt: ob?.projekt ?? null, befehl: ob?.befehl ?? null, stand: ob?.stand ?? null, fernOffen: ob?.fernOffen ?? null, live: ob?.live ?? null };
  }

  // ── Server ─────────────────────────────────────────────────────────────────────────────────────────────
  let server = null;
  let takt = null;
  let clientsAlt = null; // zuletzt an die Oberfläche gemeldet
  let hatteClient = false;
  let leerSeit = Date.now();
  let ziel = null;
  try {
    ziel = socketAusUmgebung(umgebung); // null: Testmodus ohne FORMWERK_FERN_SOCKET – dann keine Fernsteuerung
  } catch (e) {
    protokoll("[fern]", "startet nicht:", e.message);
  }
  if (ziel) {
    fernServerStarten({
      umgebung,
      app: { name: "formwerk", version: typeof app.getVersion === "function" ? app.getVersion() : "0.0.0" },
      sidecarDaten: { unsichtbar: !!o.UNSICHTBAR, kennung, nutzerdaten },
      // Lesende antwortet der Transport beim Abbruch ohnehin sofort – hier also auch nicht nachwarten
      weiterleiten: (methode, params, _signal, kontext) => (methodeEintrag(methode)?.schlange ? zaehlen(() => anOberflaeche(methode, params, kontext)) : anOberflaeche(methode, params, kontext, { sofort: true })),
      mainMethoden,
      halloDaten,
      statusDaten,
      // projekt.speichern auf eine vorhandene Datei: die Entscheidung fällt in mainMethoden (eigener Projektpfad?)
      pfade: { gesperrt, heim: os.homedir(), ueberschreibenErlaubt: (_pfad, methode) => methode === "projekt.speichern" },
      // Verbindung weg: sofort melden, auch wenn die Liste danach wie beim letzten Takt aussieht (kam und ging
      // dazwischen) – die Oberfläche beendet dann den offenen Fernbefehl dieser Verbindung (fernClientsMelden)
      beiTrennung: () => {
        // Auch wer zwischen zwei Takten kam und ging, war ein Client: die unsichtbare Instanz endet dann 10 s nach
        // ihm (nicht erst nach der Frist „kein Client gekommen“), gezählt ab jetzt
        hatteClient = true;
        if (server && server.verbindungen.length === 0) leerSeit = Date.now();
        clientsPruefen(true);
      },
      protokoll,
    }).then(
      (s) => {
        if (beendet) return void s.schliessen();
        server = s;
        process.once("exit", raeumen);
        takt = setInterval(clientsPruefen, CLIENTS_TAKT_MS);
        takt.unref?.();
        clientsPruefen();
      },
      (e) => {
        protokoll("[fern]", "startet nicht:", e.message);
        if (o.UNSICHTBAR && !beendet) {
          console.error(`Fernsteuerung startet nicht (${e.message}) – die unsichtbare Instanz beendet sich`);
          app.quit();
        }
      },
    );
  } else if (o.UNSICHTBAR) {
    console.error("Unsichtbare Instanz ohne Socket (Testmodus ohne FORMWERK_FERN_SOCKET) – Formwerk beendet sich");
    app.quit();
  }

  // ── Clients: Anzeige in der Oberfläche, Ende der unsichtbaren Instanz ──────────────────────────────────
  // erzwingen: auch bei gleicher Liste senden (nach einer Trennung)
  function clientsPruefen(erzwingen = false) {
    if (!server || beendet) return;
    const clients = server.verbindungen.map((v) => ({ id: v.id, name: v.client }));
    const text = JSON.stringify(clients);
    if ((erzwingen || text !== clientsAlt) && port) {
      try {
        port.postMessage({ art: "clients", clients });
        clientsAlt = text;
      } catch {}
    }
    if (!o.UNSICHTBAR) return;
    if (clients.length) {
      hatteClient = true;
      leerSeit = null;
      return;
    }
    leerSeit ??= Date.now();
    const frist = hatteClient ? UNSICHTBAR_NACH_LETZTEM_MS : UNSICHTBAR_OHNE_CLIENT_MS;
    if (Date.now() - leerSeit > frist) {
      protokoll("[fern]", hatteClient ? "letzter Client weg" : "kein Client gekommen", "– die unsichtbare Instanz beendet sich");
      beenden();
      app.quit();
    }
  }

  // Synchron für „exit“: nur Socket und Sidecar, falls beenden() nie lief
  function raeumen() {
    server?.dateienRaeumen();
  }

  function beenden() {
    if (beendet) return;
    beendet = true;
    clearInterval(takt);
    process.off("exit", raeumen);
    portWeg("wird beendet");
    const s = server;
    server = null;
    if (s) void s.schliessen();
  }
  // before-quit kommt zuerst (und in den Hauptprozess-Tests als einziges), will-quit sicherheitshalber
  app.on("before-quit", beenden);
  app.on("will-quit", beenden);

  return {
    aufrufLaeuft: () => aendernd > 0,
    beenden,
  };
};
module.exports.neuereVersionSperre = neuereVersionSperre;
