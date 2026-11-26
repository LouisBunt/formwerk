// Lifecycle und Port-Vermittlung; die Geometrienachrichten laufen direkt Renderer ↔ utilityProcess.
const { app, ipcMain, MessageChannelMain, utilityProcess } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

// ── Sitzungsordner gehören genau einem Hauptprozess ──────────────────────────────────────────────
// Die Einzelinstanz-Sperre (main.cjs) verhindert zwei Instanzen je userData – aber nur unter Versionen, die sie
// haben. Ohne Besitzer löschte die zuerst beendete Instanz in before-quit das Journal der anderen, die noch läuft.
// Darum gehört jeder Ordner dem Prozess, der in seiner besitzer.json steht. Die Sperrdatei liegt im Ordner selbst –
// so verschwindet sie mit ihm, und kernhost.mjs lässt sie in Ruhe (räumt nur eigene Dateien weg: <sha256>.brep/.tags.json,
// Temp-Reste seiner Schreibvorgänge und seine Lese-Marken wiederherstellung-<sha256> bzw. wiederherstellung.json).
// Ältere Versionen (z. B. das installierte Paket 0.2.0) schreiben keine Sperre; ob so eine gerade läuft, klärt
// fremdeInstanz() (nur Linux).
const SPERRE = 'besitzer.json';

// Linux: Startzeit des Prozesses (Ticks seit Boot, Feld 22 von /proc/<pid>/stat). Sie unterscheidet den echten
// Besitzer von einem Fremdprozess, der nach Absturz oder Neustart dieselbe PID bekommen hat. Sonst null (nur PID).
function startzeit(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null; // comm in Klammern darf Leerzeichen enthalten
  } catch { return null; }
}
const ICH = { pid: process.pid, start: startzeit(process.pid) };

function sperreLesen(datei) {
  try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; }
}

function besitzerLebt(b) {
  if (!b || !Number.isInteger(b.pid) || b.pid <= 0 || b.pid === ICH.pid) return false; // eigene PID beim Start = Vorgänger
  try { process.kill(b.pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  return b.start == null || startzeit(b.pid) === b.start;
}

// Linux: Elternprozess laut /proc/<pid>/stat (Feld 4), 0 wenn nicht lesbar
function eltern(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) || 0;
  } catch { return 0; }
}

// Läuft eine andere Electron-Instanz auf demselben userData? Erkennbar an ihren Kindprozessen (GPU, Netzwerk,
// Renderer, Kern-Host): Electron gibt ihnen --user-data-dir=<userData> mit, auch Versionen ohne Sperre; der
// Hauptprozess selbst trägt es nicht. Chromium setzt dabei den Prozesstitel neu, cmdline ist dann EIN String mit
// Leerzeichen statt NUL-getrennter Argumente – daher Suche mit Leerzeichen als Grenze (Pfade dürfen Leerzeichen
// enthalten). Treffer, deren Elternkette bei uns endet, sind die eigenen. Kinder einer abgestürzten Instanz enden
// gemessen ~20 ms nach ihrem Hauptprozess; zählt eines davon doch, kostet das nur den Ausweichordner.
// Liefert die PID des ersten fremden Treffers oder null; ohne /proc (Windows, macOS) immer null.
function fremdeInstanz(nutzerDaten) {
  let eintraege;
  try { eintraege = fs.readdirSync('/proc'); } catch { return null; }
  const merkmal = ` --user-data-dir=${path.resolve(nutzerDaten)} `;
  for (const e of eintraege) {
    if (!/^\d+$/.test(e)) continue;
    const pid = Number(e);
    let zeile;
    try { zeile = ` ${fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')} `; } catch { continue; } // inzwischen beendet
    if (!zeile.includes(merkmal)) continue;
    let p = pid;
    for (let tiefe = 0; p > 1 && p !== process.pid && tiefe < 64; tiefe++) p = eltern(p);
    if (p !== process.pid) return pid;
  }
  return null;
}

// Erster freier Platz: userData/sitzung, nur wenn der belegt ist sitzung-2, sitzung-3 … Ein Platz mit totem Besitzer
// (Absturz) wird samt Inhalt übernommen – Journal und operation.json bleiben, kernhost.mjs stellt wie bisher wieder
// her bzw. legt das Repro ab. Gleichzeitige Starts serialisiert schon die Einzelinstanz-Sperre; hier reicht „wx“.
function sitzungBelegen(nutzerDaten, protokoll) {
  const basis = path.join(nutzerDaten, 'sitzung');
  for (let n = 1; n <= 16; n++) {
    const ordner = n === 1 ? basis : `${basis}-${n}`;
    const sperre = path.join(ordner, SPERRE);
    try {
      // Den Grundordner benutzen auch Versionen ohne Sperre. Läuft so eine auf demselben userData, ist er belegt –
      // gleich, ob besitzer.json fehlt, kaputt ist oder einen Toten nennt (dessen Rest sie dann gerade weiterführt).
      // sitzung-2 … kennen nur Versionen mit Sperre, dort entscheidet allein besitzer.json.
      if (n === 1 && !besitzerLebt(sperreLesen(sperre))) {
        const fremd = fremdeInstanz(nutzerDaten);
        if (fremd) {
          protokoll('[sitzung]', `${ordner} benutzt eine andere Formwerk-Instanz ohne Sperre (Prozess ${fremd}) – bleibt unangetastet`);
          continue;
        }
      }
      const vorhanden = fs.existsSync(ordner);
      fs.mkdirSync(ordner, { recursive: true });
      for (let versuch = 0; versuch < 2; versuch++) {
        try {
          fs.writeFileSync(sperre, JSON.stringify(ICH), { flag: 'wx' });
          if (vorhanden && versuch === 0) protokoll('[sitzung]', `übernehme ${ordner} ohne Sperre (Altbestand)`);
          if (n > 1) protokoll('[sitzung]', `${basis} ist belegt, nutze ${ordner}`);
          return { ordner, sperre };
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          const b = sperreLesen(sperre);
          if (besitzerLebt(b)) break;
          protokoll('[sitzung]', b ? `übernehme ${ordner} von beendetem Prozess ${b.pid}` : `übernehme ${ordner}, Sperre unlesbar`);
          fs.rmSync(sperre, { force: true }); // nur die Sperre – der Inhalt ist die Wiederherstellung
        }
      }
    } catch (e) {
      protokoll('[sitzung]', 'nicht belegbar:', ordner, e.message);
      break; // Schreibrechte o. Ä. betreffen jeden Platz gleich
    }
  }
  // Notlauf: arbeiten wie früher, aber beim Beenden nichts löschen – im Zweifel lieber ein Rest als fremde Daten weg
  return { ordner: basis, sperre: null };
}

// Pfad des nativen Addons – fehlt es (Paket ohne Addon, CI) oder ist es abgeschaltet (FORMWERK_OHNE_NATIV=1, so lässt
// sich der WASM-Weg auch auf einem Rechner mit gebautem Addon prüfen), startet kein Kern-Host, und der Renderer nimmt
// sofort den WASM-Kern (main.cjs reicht das als --formwerk-ohne-nativ an preload.cjs).
// Ungepackt (Entwicklung, E2E) gilt FW_ADDON_PATH wie in den Skript-Tests – so läuft auch die App gegen den Bau, der zu
// den Quellen passt (native/build kann als Symlink auf einen älteren Bau zeigen). Im Paket zählt nur das mitgelieferte.
const addonPfad = () => app.isPackaged
  ? path.join(process.resourcesPath, 'native', 'formwerk_native.node')
  : (process.env.FW_ADDON_PATH && path.resolve(process.env.FW_ADDON_PATH))
    || path.join(__dirname, '..', '..', 'native', 'build', 'Release', 'formwerk_native.node');
const addonFehlt = () => !fs.existsSync(addonPfad());
// Kennung des Addons: der Bau legt sie als Begleitdatei daneben (native/kern2/kennung.mjs) – für „Über Formwerk“ und
// Fehlerberichte. null: kein Addon oder ein Bau ohne Kennung.
const kernKennung = () => {
  try {
    const k = JSON.parse(fs.readFileSync(`${addonPfad()}.kennung.json`, 'utf8')).kennung;
    return typeof k === 'string' && /^[0-9a-f]{64}$/.test(k) ? k : null;
  } catch { return null; }
};

// optionen.ohneNativ: main.cjs hat FORMWERK_OHNE_NATIV=1 beim Laden gelesen
module.exports = function kernprozess(vonUnsererSeite, protokoll, optionen = {}) {
  const belegung = sitzungBelegen(app.getPath('userData'), protokoll);
  const sitzung = belegung.ordner; // fest für die ganze Laufzeit: Kern-Neustarts lesen dasselbe Journal
  const gehoertMir = () => {
    const b = belegung.sperre && sperreLesen(belegung.sperre);
    return !!b && b.pid === ICH.pid && b.start === ICH.start;
  };
  const addon = addonPfad();
  let kind, bereit = false, ende = false, empfaenger, timer, fehlerfolge = 0, gestartet = 0, generation = 0;
  // Was der Host beim letzten Start nicht wiederherstellen konnte (kernhost.mjs) – geht mit dem Port an die Oberfläche
  let verloren = [], journalVerloren = false;
  // Startgrenze: nach so vielen Fehlstarts in Folge (Ende vor „bereit“ oder in den ersten 10 s) startet der Kern nicht
  // mehr von selbst – sonst liefe bei einem Fehler, der jeden Start trifft, eine endlose Neustart-Schleife. Die
  // Oberfläche bekommt „ausgefallen“ und bietet Auswege an; „Kern neu starten“ (kern-neustart) versucht es wieder.
  const FEHLSTARTS_MAX = 3;
  let ausgefallen = false, gewollt = false;
  // „Mit eingebautem Rechner weiterarbeiten“ (Band der Oberfläche, main.cjs kern-eingebaut): für den Rest dieser Sitzung
  // kein nativer Kern mehr – kein Start, kein Port, kein Neustart. Nur auf Wunsch des Nutzers, nie von selbst.
  let abgeschaltet = false;
  const zustand = () => (abgeschaltet ? 'aus' : ausgefallen ? 'ausgefallen' : bereit ? 'bereit' : 'startet');
  // Ungepackt: der Text der Prüfung, wenn das Addon nicht zu den Quellen passt – geht mit jedem Zustand an die Oberfläche
  let kernHinweis = null;
  const zustandMelden = (mehr = {}) => senden('kern-zustand', { zustand: zustand(), generation, fehlstarts: fehlerfolge, ...(kernHinweis && { hinweis: kernHinweis }), ...mehr });
  const senden = (kanal, daten) => {
    if (empfaenger && !empfaenger.isDestroyed() && vonUnsererSeite(empfaenger.mainFrame)) empfaenger.send(kanal, daten);
  };
  function portSenden() {
    if (abgeschaltet || !bereit || !empfaenger || empfaenger.isDestroyed() || !vonUnsererSeite(empfaenger.mainFrame)) return;
    const { port1, port2 } = new MessageChannelMain();
    kind.postMessage({ verbinden: true }, [port1]);
    empfaenger.postMessage('kern-port', { generation, verloren, journalVerloren }, [port2]);
  }
  function starten() {
    if (ende || abgeschaltet) return;
    // Windows-Paket (und jedes Paket ohne Addon): kein nativer Kern – der Renderer nimmt den WASM-Kern
    if (optionen.ohneNativ || addonFehlt()) { protokoll('[kern]', 'kein natives Addon – WASM-Kern im Renderer'); return; }
    bereit = false; ausgefallen = false; gestartet = Date.now();
    // Ohne io_uring für Dateizugriffe: Dessen Aufträge liefen am Systemaufruf-Filter der Abschottung vorbei (kernhost.mjs);
    // libuv nimmt dann seinen Thread-Vorrat
    kind = utilityProcess.fork(path.join(__dirname, 'kernhost.mjs'), [addon, sitzung], { serviceName: 'Formwerk-Kern', stdio: 'pipe', env: { ...process.env, UV_USE_IO_URING: '0' } });
    kind.stdout?.resume(); // OCCT-Ausgaben dürfen keine volle Pipe und damit einen Hänger erzeugen.
    kind.stderr?.on('data', d => protokoll('[kern]', String(d).trim()));
    kind.on('message', m => {
      // Der Host kann nicht schreiben (kernhost.mjs: Platte voll …, je Störung einmal) – mit dem Zustand an die Oberfläche
      // (app/berechnung.ts zeigt ihn als Meldung); nur diese Nachricht trägt ihn, der nächste Zustand nicht mehr
      if (m?.meldung) {
        const { art, code, grund } = m.meldung;
        zustandMelden({ meldung: { art: String(art), code: typeof code === 'string' ? code : null, grund: String(grund ?? '') } });
        return;
      }
      if (!m.bereit) return;
      bereit = true; generation++;
      verloren = Array.isArray(m.verloren) ? m.verloren.filter(Number.isInteger) : [];
      journalVerloren = m.journalVerloren === true;
      // Starb der Vorgänger mitten in einer Anfrage (eine fremde Datei, ein Hänger nach dem Abbruch), war das kein
      // Fehlstart: der Host kam ja hoch. Sonst setzten drei solche Dateien kurz nacheinander den Kern auf „ausgefallen“.
      if (m.absturzInAnfrage === true) fehlerfolge = 0;
      const ab = m.abschottung;
      if (ab && !ab.aus && (!ab.seccomp || ab.fehler?.length)) protokoll('[kern abschottung]', ab.seccomp ? 'teilweise' : 'fehlt', ...(ab.fehler || []).map(String));
      protokoll('[kern bereit]', `PID ${kind.pid}`, `Generation ${generation}`, ...(verloren.length || journalVerloren ? [`nicht wiederhergestellt: ${journalVerloren ? 'Journal' : `${verloren.length} Körper`}`] : []));
      portSenden();
      zustandMelden();
    });
    kind.on('exit', code => {
      kind = undefined;
      const lief = bereit && Date.now() - gestartet > 10_000;
      bereit = false;
      if (ende) return;
      if (abgeschaltet) { protokoll('[kern beendet]', code, '– eingebauter Rechner gewählt'); return; }
      senden('kern-abgestuerzt', { code });
      protokoll('[kern abgestuerzt]', code);
      if (gewollt) {
        // „Kern neu starten“ der Oberfläche: kein Fehlstart, sofort neu – die Oberfläche sieht „startet“
        gewollt = false; fehlerfolge = 0;
        zustandMelden({ code });
        timer = setTimeout(starten, 0);
        return;
      }
      // Kein Replay der „Operation läuft“-Marke. Boot-Fehler werden zunehmend gedrosselt.
      fehlerfolge = lief ? 1 : fehlerfolge + 1;
      if (!lief && fehlerfolge >= FEHLSTARTS_MAX) {
        ausgefallen = true;
        protokoll('[kern ausgefallen]', `${fehlerfolge} Fehlstarts in Folge – kein weiterer Versuch von selbst`);
        zustandMelden({ code });
        return;
      }
      zustandMelden({ code });
      timer = setTimeout(starten, Math.min(10_000, 100 * 2 ** Math.min(fehlerfolge - 1, 7)));
    });
  }
  // Ungepackt (Entwicklung): passt das Addon zu den Quellen dieses Baums? Ein Hinweis im Protokoll und in der Oberfläche
  // (Meldung beim Start, Hilfe → Über) – Skript-Tests, E2E und Release brechen selbst ab (native/kern2/kennung.mjs).
  // Im Paket gibt es keine Quellen.
  if (!app.isPackaged && !optionen.ohneNativ && !addonFehlt()) {
    const modul = path.join(__dirname, '..', '..', 'native', 'kern2', 'kennung.mjs');
    if (fs.existsSync(modul))
      import(pathToFileURL(modul).href).then(m => {
        const p = m.pruefen(addon);
        if (p.ok) return;
        protokoll('[kern]', `ACHTUNG: ${p.text}`);
        kernHinweis = String(p.text);
        zustandMelden();
      }, () => {});
  }
  ipcMain.on('kern-port-anfordern', e => {
    if (!vonUnsererSeite(e.senderFrame) || e.senderFrame !== e.sender.mainFrame) return;
    empfaenger = e.sender;
    portSenden();
  });
  // „Kern neu starten“ aus der Oberfläche: ein hängender oder ausgefallener Kern bekommt einen neuen Anlauf. Der laufende
  // Host wird beendet (derselbe Weg wie nach einem Absturz: Journal lesen, Port neu), der Fehlstart-Zähler beginnt neu.
  function neustart() {
    if (ende || abgeschaltet || optionen.ohneNativ || addonFehlt()) return false;
    clearTimeout(timer);
    fehlerfolge = 0;
    if (kind) {
      gewollt = true;
      if (!kind.kill()) { gewollt = false; return false; }
    } else {
      ausgefallen = false;
      starten();
      zustandMelden();
    }
    return true;
  }
  ipcMain.on('kern-neustart', e => {
    if (!vonUnsererSeite(e.senderFrame) || e.senderFrame !== e.sender.mainFrame) return;
    neustart();
  });
  ipcMain.on('kern-zustand-anfordern', e => {
    if (!vonUnsererSeite(e.senderFrame) || e.senderFrame !== e.sender.mainFrame) return;
    empfaenger = e.sender;
    zustandMelden();
  });
  // „Mit eingebautem Rechner weiterarbeiten“: der Host endet (hängt er, rechnet er nicht weiter), danach startet keiner
  // mehr. Die Oberfläche lädt main.cjs neu – sie nimmt dann den WASM-Kern, und ihr Start bietet den Autosave an.
  // false: war schon abgeschaltet.
  function eingebautNehmen() {
    if (abgeschaltet) return false;
    abgeschaltet = true;
    clearTimeout(timer);
    protokoll('[kern]', 'für diese Sitzung der eingebaute Rechner (WASM) – der native Kern startet nicht mehr');
    if (kind && !kind.kill()) protokoll('[kern]', `Kern-Host (PID ${kind.pid}) ließ sich nicht beenden`);
    return true;
  }
  // Nur im Hauptprozess sichtbar, u. a. für Playwright app.evaluate().
  app.formwerkKern = {
    get pid() { return kind?.pid; },
    get bereit() { return bereit; },
    get generation() { return generation; },
    get zustand() { return zustand(); },
    get fehlstarts() { return fehlerfolge; },
    get verloren() { return [...verloren]; },
    get eingebaut() { return abgeschaltet; },
    neustart,
    abbrechen() { kind?.kill(); }, // harter Abbruch mit derselben Wiederherstellung
  };
  let aufgeraeumt = false;
  app.on('before-quit', e => {
    if (aufgeraeumt) return;
    e.preventDefault();
    if (ende) return;
    ende = true; clearTimeout(timer);
    const fertig = () => {
      // Nur den eigenen Ordner: Sperre fehlt oder nennt einen anderen → stehen lassen
      if (gehoertMir()) fs.rmSync(sitzung, { recursive: true, force: true });
      else protokoll('[sitzung]', `${sitzung} nicht gelöscht: gehört nicht (mehr) diesem Prozess`);
      aufgeraeumt = true;
      app.quit();
    };
    // Erst nach Prozessende löschen: ein laufender Host könnte den Ordner sonst neu erzeugen.
    if (kind) {
      const prozess = kind;
      prozess.once('exit', fertig);
      if (!prozess.kill()) prozess.once('spawn', () => prozess.kill());
    } else fertig();
  });
  starten();
  // für main.cjs (kern-eingebaut)
  return { neustart, eingebautNehmen, get eingebaut() { return abgeschaltet; } };
};
module.exports.addonFehlt = addonFehlt;
module.exports.kernKennung = kernKennung;
