// Einziger Besitzer des Addons. OCCT läuft asynchron; der Nachrichtenthread nimmt Abbrüche weiter an.
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { isMainThread } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const addon = require(process.argv[2]);
const kern = new addon.Kernel();
const ordner = process.argv[3];
fs.mkdirSync(ordner, { recursive: true });
const datei = name => path.join(ordner, name);
// Repros überleben das normale Leeren der Sitzung; ihre Eingaben sind vollständig eingebettet.
const reproOrdner = path.join(path.dirname(ordner), 'kern-repros');
// Zwischendateien des Kerns (IGES lesen, STL schreiben): ein eigener Ordner im System-Temp – dort lagen sie schon immer
// (auch bei voller Platte), nur darf der abgeschottete Host sonst nirgends in /tmp schreiben. Den leeren Ordner eines
// beendeten Hosts räumt der nächste Start weg (löschen darf ihn der Host selbst nicht mehr).
function tempOrdnerAnlegen() {
  const basis = os.tmpdir();
  try {
    for (const name of fs.readdirSync(basis)) {
      const pid = Number(/^formwerk-kern-(\d+)-/.exec(name)?.[1]);
      if (!pid || pid === process.pid) continue;
      try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(basis, name), { recursive: true, force: true }); }
    }
  } catch { /* nicht lesbar: Reste bleiben liegen */ }
  try { return fs.mkdtempSync(path.join(basis, `formwerk-kern-${process.pid}-`)); } catch { return null; }
}
// Beide Ordner müssen vorher da sein (eine Regel braucht den Ordner); lässt sich einer nicht anlegen (dort liegt eine Datei
// …), startet der Host ohne ihn – Berichte bzw. Zwischendateien scheitern dann ehrlich, wie ohne Abschottung.
const schreibOrdner = [ordner];
try { fs.mkdirSync(reproOrdner, { recursive: true }); schreibOrdner.push(reproOrdner); } catch { /* ohne Berichte */ }
// Nur als eigener Prozess: Im Worker-Thread eines Tests gälte sie für den ganzen Testprozess
const abschotten = process.env.FW_KERN_OHNE_ABSCHOTTUNG !== '1' && typeof addon.abschotten === 'function' && isMainThread;
const tempOrdner = abschotten ? tempOrdnerAnlegen() : null;
if (tempOrdner) {
  schreibOrdner.push(tempOrdner);
  process.env.TMPDIR = tempOrdner;
}
// Abschottung (Linux, im Addon): Ab hier startet der Host keinen Prozess mehr, erreicht weder Netz noch lokale Dienste,
// schickt fremden Prozessen keine Signale, ändert keine Dateirechte, schreibt nur in die Sitzung, die Berichte und seinen
// Temp-Ordner und liest nur dort und bei System und Programm – ein Fehler beim Lesen einer fremden Datei lässt höchstens
// den Host abstürzen.
// Vor der ersten Anfrage, damit auch die Rechen-Threads, die erst danach entstehen, darunter fallen. Die Probe prüft es
// mit Aufrufen, die nichts anrichten. FW_KERN_OHNE_ABSCHOTTUNG=1 lässt beides weg (Fehlersuche mit einem Debugger).
// Lesen nur, wo System und Programm liegen (dazu die Schreib-Ordner): Sonst käme eine präparierte Datei an die Dokumente
// des Nutzers – und über die io_uring-Ringe, die libuv offen hält, bliebe UDP, um sie fortzuschicken. Ein Pfad in einem
// asar-Archiv ist kein echter Ordner; das Archiv liegt unter resourcesPath.
const hier = path.dirname(fileURLToPath(import.meta.url));
const leseOrdner = abschotten ? [...new Set([
  '/usr', '/lib', '/lib32', '/lib64', '/libx32', '/bin', '/sbin', '/opt', '/etc', '/sys', '/app', '/nix/store', '/snap',
  '/gnu/store', '/dev/zero', '/dev/urandom', '/dev/random',
  // Von /proc nur der eigene Prozess und, was über das System als Ganzes Auskunft gibt – nie die Befehlszeilen anderer
  '/proc/self', '/proc/stat', '/proc/meminfo', '/proc/cpuinfo', '/proc/loadavg', '/proc/uptime', '/proc/version',
  '/proc/filesystems', '/proc/sys', '/proc/pressure',
  path.dirname(process.execPath), process.resourcesPath, path.dirname(process.argv[2]), /\.asar([\\/]|$)/.test(hier) ? null : hier,
].filter(o => typeof o === 'string' && o && fs.existsSync(o)))] : [];
const abschottung = abschotten ? addon.abschotten(schreibOrdner, leseOrdner) : { aus: true };
if (!abschottung.aus) {
  abschottung.probe = addon.abschottungPruefen(path.join(path.dirname(ordner), `.abschottung-probe-${process.pid}`), os.homedir());
  // Offene io_uring-Ringe (libuv bündelt darüber seine epoll-Aufrufe): Ihre Aufträge sieht der Systemaufruf-Filter nicht,
  // Landlock schon (Schreiben, TCP, Unix-Sockets ab ABI 9). Einen Prozess starten kann kein Ring-Auftrag.
  // UV_USE_IO_URING=0 (kernprozess.cjs) erspart den zusätzlichen Ring für Dateizugriffe.
  let ringe = 0;
  try { for (const fd of fs.readdirSync('/proc/self/fd')) { try { if (fs.readlinkSync(`/proc/self/fd/${fd}`).includes('io_uring')) ringe++; } catch { /* schon zu */ } } } catch { /* ohne /proc */ }
  abschottung.ioUring = ringe;
}
if (abschottung.fehler?.length) console.error(`[kern-host] Abschottung unvollständig: ${abschottung.fehler.join('; ')}`);
// Scheitert das Schreiben (Platte voll …), bleibt das Ziel, wie es war, und kein halber Rest belegt weiter Platz.
function atomar(name, daten) {
  try {
    fs.writeFileSync(datei(`${name}.tmp`), daten, { flush: true });
    fs.renameSync(datei(`${name}.tmp`), datei(name));
  } catch (e) {
    weg(`${name}.tmp`);
    throw e;
  }
}
// Löschen, wo es nur aufräumt: scheitert es, bleibt die Datei liegen (der nächste Start räumt Temp-Reste weg)
function weg(name) {
  try { fs.rmSync(datei(name), { force: true }); } catch { /* bleibt liegen */ }
}

// ── Volle Platte: nie daran sterben, ehrlich melden ──────────────────────────────────────────────────────────────
// Was nur der Absturz-Diagnose dient (operation.json, Berichte in kern-repros), wird bestmöglich geschrieben: scheitert
// es, läuft die Anfrage trotzdem. Was die Wiederherstellung braucht (Journal, Shape-Dateien), scheitert als Antwort der
// Anfrage mit dem Grund in Worten; das Bisherige bleibt, wie es war. Die Oberfläche erfährt beides über den Weg der
// Kern-Meldungen (kernprozess.cjs → Zustand → app/berechnung.ts) – nicht bei jeder Anfrage: „diagnose“ einmal je Host,
// „sicherung“ einmal je Störung (ein gelungenes Sichern beendet sie; der nächste Fehlschlag ist eine neue).
const GRUENDE = { // die Worte von electron/atomar.cjs (fehlerGrund) für die Fehler, die hier vorkommen
  ENOSPC: 'kein Platz mehr auf dem Datenträger',
  EDQUOT: 'das Speicherkontingent ist erschöpft',
  EROFS: 'der Datenträger ist schreibgeschützt',
  EIO: 'Schreibfehler des Datenträgers',
  EACCES: 'keine Schreibrechte für den Ordner oder die Datei',
  EPERM: 'das Schreiben ist hier nicht erlaubt',
  EISDIR: 'unter diesem Namen liegt ein Ordner',
  EEXIST: 'die Datei gibt es schon',
};
const grund = e => (Object.hasOwn(GRUENDE, e?.code) ? `${GRUENDE[e.code]} (${e.code})` : String(e?.message ?? e).slice(0, 300));
const dateiFehler = e => typeof e?.errno === 'number' && typeof e?.code === 'string';
// Ein Schreibfehler als Antwort für die Oberfläche: der Grund in Worten, der Code bleibt (z. B. ENOSPC)
const schreibFehler = (e, was = 'Die Absturz-Sicherung ließ sich nicht schreiben') =>
  (dateiFehler(e) ? Object.assign(new Error(`${was}: ${grund(e)}.`), { code: e.code }) : e);
const gemeldet = new Set();
function melden(art, e) {
  if (gemeldet.has(art)) return;
  gemeldet.add(art);
  console.error(`[kern-host] ${art === 'diagnose' ? 'Absturz-Bericht nicht geschrieben, es wird weitergerechnet' : 'Absturz-Sicherung nicht geschrieben'}: ${grund(e)}`);
  process.parentPort.postMessage({ meldung: { art, code: typeof e?.code === 'string' ? e.code : null, grund: grund(e) } });
}

// ── Start: so viel wie möglich wiederherstellen und nie daran sterben ──────────────────────────────────────────
// Früher warf jeder Fehler hier (Journal unlesbar, eine Shape-Datei fehlt oder ist beschädigt, der Kern liest einen
// Shape nicht) – der Host endete, der Hauptprozess startete ihn neu, und derselbe Fehler kam wieder: eine endlose
// Neustart-Schleife. Jetzt geht Beschädigtes in den Ordner quarantaene/ (nichts wird gelöscht), der Rest wird
// wiederhergestellt, und der Host meldet, welche Handles fehlen (`verloren`).
let anfangs = [];
try { anfangs = fs.readdirSync(ordner); } catch { /* nicht lesbar: dann auch kein Journal, der Host startet leer */ }
// Reste abgebrochener Schreibvorgänge (kill -9 zwischen Schreiben und Umbenennen; ältere Hosts ließen sie auch nach einem
// Fehlschlag liegen) gehen zuerst weg – auf einer vollen Platte geben sie Platz frei. Nur die eigenen Namen; in diesen
// Ordner schreibt immer nur ein Host (kernprozess.cjs startet den nächsten erst nach dem Ende des vorigen).
for (const name of anfangs) if (/^(journal|operation)\.json\.tmp$|^[a-f0-9]{64}\.(brep|tags\.json)\.tmp$/.test(name)) weg(name);
const quarantaene = path.join(ordner, 'quarantaene');
function beiseite(name, grund) {
  console.error(`[kern-host] ${name} in Quarantäne: ${grund}`);
  try {
    fs.mkdirSync(quarantaene, { recursive: true });
    fs.renameSync(datei(name), path.join(quarantaene, `${Date.now()}-${name}`));
  } catch { /* fehlt schon oder nicht verschiebbar: bleibt liegen, wird aber nicht mehr gelesen */ }
}
// Handle-Nummern und Tags kommen nie zweimal vor, auch nicht nach einem Neustart (die Oberfläche hält womöglich noch
// alte). Das Journal auf der Platte nennt darum nicht den Zählerstand, sondern eine Grenze mit Vorrat darüber (VORRAT_*):
// bis dorthin vergibt der Host weiter, auch wenn das Journal gerade nicht geschrieben werden kann (Platte voll), und ein
// Neustart beginnt dahinter. Erst wenn der Vorrat aufgebraucht ist und das Journal noch immer nicht geschrieben werden
// kann, scheitern neue Körper. `aufPlatte`: die Grenze, die das Journal auf der Platte nennt.
// Wie groß: Jeder Neustart überspringt den ungenutzten Rest des Vorrats für immer – bei Tags über die ganze Lebensdauer
// eines Projekts, denn sie reisen im Projekt mit, und wer es öffnet, zählt hinter ihnen weiter. 2^20 Tags je Neustart
// reichen für 4096 Neustarts, bis der Zahlenbereich zu Ende ist (nach einem Journalverlust, dessen Notblock in der oberen
// Hälfte beginnt, noch für 2048), und decken auf voller Platte noch Zehntausende neuer Körper (ein Würfel braucht 18 Tags).
// Nummern beginnen mit jeder Sitzung neu (kernprozess.cjs löscht den Ordner beim Beenden): 2^16 je Neustart reichen für
// 65 536 Neustarts in einer Sitzung und für mehr neue Körper, als der Tag-Vorrat deckt.
// Am Ende des Zahlenbereichs sagt der Host ab, statt zu kappen: Nummern bis 2^32 − 2 (das Journal nennt als nächste höchstens
// 2^32 − 1), Tags bis 2^32 − 3. Bei den Tags sagt schon der native Kern selbst ab, sobald Zählerstand + Flächen + Kanten
// 2^32 − 2 übersteigen: 2^32 − 3 ist der letzte Tag, den er vergibt, und der höchste, den sein lesen wieder annimmt (es verlangt
// den Tag nach dem höchsten unter 2^32 − 1). Die Tag-Prüfung in ausgabe ist die Sicherung gegen einen Kern, der nicht zu den
// Quellen passt und weiter zählt (scripts/kernhost-test.ts prüft sie mit einem Ersatz-Kern): ein gesicherter Körper mit einem
// Tag, den lesen nicht annimmt, ginge nach einem Absturz verloren.
const HANDLE_GRENZE = 0xffffffff; // höchster Zählerstand (nächste Nummer)
const TAG_GRENZE = 0xfffffffe; // höchster Zählerstand (nächster Tag)
const VORRAT_HANDLES = 1 << 16;
const VORRAT_TAGS = 1 << 20;
const NUMMERN_AUFGEBRAUCHT = 'Die Nummern für neue Teile sind aufgebraucht – bitte das Projekt speichern und Formwerk neu starten.';
const TAGS_AUFGEBRAUCHT = 'Die Nummern für Flächen und Kanten sind aufgebraucht – dieses Teil lässt sich nicht weiter bearbeiten.'; // wie der native Kern
const ganz = n => Number.isInteger(n) && n >= 1 && n <= 0xffffffff;
// Ein Journal, das Zähler jenseits des Zahlenbereichs nennt, hat kein Host geschrieben: unlesbar wie jedes andere
const journalGut = j => !!j && typeof j === 'object' && ganz(j.next) && (j.tagNext === undefined || (ganz(j.tagNext) && j.tagNext <= TAG_GRENZE))
  && j.shapes !== null && typeof j.shapes === 'object' && !Array.isArray(j.shapes)
  && Object.entries(j.shapes).every(([h, hash]) => ganz(Number(h)) && Number(h) < HANDLE_GRENZE && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash));
// Im Speicher: next = nächste Nummer, tagNext = Zählerstand der Tags, die der Host herausgegeben (oder beim Start gelesen)
// hat – Tags abgewiesener oder abgebrochener Anfragen zählen nicht mit, sie hat niemand gesehen
let journal = { next: 1, tagNext: 1, shapes: {} };
let journalVerloren = false;
let aufPlatte = { next: 1, tag: 1 };
if (fs.existsSync(datei('journal.json'))) {
  try {
    const gelesen = JSON.parse(fs.readFileSync(datei('journal.json'), 'utf8'));
    if (!journalGut(gelesen)) throw new Error('unerwartete Form');
    journal = gelesen;
    aufPlatte = { next: gelesen.next, tag: gelesen.tagNext || 1 };
  } catch (e) {
    beiseite('journal.json', e.message);
    journalVerloren = true;
    // Ohne Journal ist unbekannt, welche Handle-Nummern schon vergeben waren – und keine darf je wiederkommen (der
    // Renderer hält womöglich noch alte). Weiter in einem eigenen, zufälligen Block der oberen Hälfte des Zahlenraums.
    // Dasselbe gilt für die Tags von Flächen und Kanten.
    journal.next = 0x40000000 + Math.floor(Math.random() * 0x3fffffff);
    journal.tagNext = 0x40000000 + Math.floor(Math.random() * 0x3fffffff);
    // Die Shape-Dateien des verlorenen Journals lassen sich keinem Handle mehr zuordnen: mit in die Quarantäne, statt
    // sie beim nächsten Aufräumen zu löschen
    for (const name of anfangs) if (/^[a-f0-9]{64}\.(brep|tags\.json)$/.test(name)) beiseite(name, 'Journal verloren');
  }
}
const fehler = (code, text) => Object.assign(new Error(text), { code });
// Die Grenze liegt nie unter dem Zählerstand und nie hinter dem Zahlenbereich. Beide Zähler bleiben darin (ausgabe weist
// neue Körper vorher ab, journalGut und der Start lassen nichts anderes zu) – stimmte das doch einmal nicht, wird nichts
// geschrieben statt gekappt.
const schreibenJournal = () => {
  if (journal.next > HANDLE_GRENZE || journal.tagNext > TAG_GRENZE)
    throw fehler('geometrie_fehlgeschlagen', `Zählerstand hinter dem Zahlenbereich (Nummer ${journal.next}, Tag ${journal.tagNext}) – das Journal wird nicht geschrieben.`);
  const grenze = { next: Math.min(journal.next + VORRAT_HANDLES, HANDLE_GRENZE), tag: Math.min(journal.tagNext + VORRAT_TAGS, TAG_GRENZE) };
  atomar('journal.json', JSON.stringify({ ...journal, next: grenze.next, tagNext: grenze.tag }));
  aufPlatte = grenze;
};
// Deckt die Grenze auf der Platte alles, was bisher vergeben ist?
const gedeckt = () => journal.next <= aufPlatte.next && journal.tagNext <= aufPlatte.tag;
const handles = new Map();
const intern = h => {
  if (!handles.has(h)) throw fehler('nicht_gefunden', `Handle ${h} ist unbekannt oder freigegeben.`);
  return handles.get(h);
};
// Marker ist zugleich Repro-Paket. Nie eine beim Absturz laufende Operation erneut ausführen. Der Vorgänger starb also
// mitten in einer Anfrage – kein Fehlstart (kernprozess.cjs zählt dann nicht weiter, siehe „bereit“).
const absturzInAnfrage = fs.existsSync(datei('operation.json'));
if (absturzInAnfrage) {
  try {
    fs.mkdirSync(reproOrdner, { recursive: true });
    fs.renameSync(datei('operation.json'), path.join(reproOrdner, `absturz-${Date.now()}.json`));
  } catch (e) {
    // Nur Diagnose: lässt sich der Bericht nicht ablegen (Platte voll …), geht er weg – im Sitzungsordner gälte er beim
    // nächsten Start als Bericht eines neuen Absturzes
    console.error(`[kern-host] Absturz-Bericht nicht abgelegt: ${grund(e)}`);
    weg('operation.json');
  }
}
// Starb der Host beim letzten Start mitten im Lesen eines Shapes (der Kern stürzt an genau diesen Daten ab), steht
// dessen Prüfsumme in der Marke: dieser Shape wird nicht noch einmal gelesen. So kommt jeder Start weiter als der letzte.
// Die Marke ist eine leere Datei mit der Prüfsumme im Namen: sie braucht keinen Datenblock, nur einen Eintrag im Ordner,
// und entsteht so meist auch auf einer vollen Platte (ältere Hosts schrieben die Prüfsumme in wiederherstellung.json).
// Lässt sich nicht einmal sie anlegen, wird trotzdem gelesen – das ist die vorsichtigere Wahl: Nicht zu lesen hieße
// sicher, dass alle gesicherten Körper fehlen; die Daten aber tragen eine Prüfsumme, die vor dem Lesen stimmen muss, und
// stammen von diesem Kern, ein Absturz daran ist unwahrscheinlich. Kommt er doch, endet das nicht in einer Schleife:
// kernprozess.cjs startet nach drei Fehlstarts in Folge nicht mehr von selbst, die Oberfläche bietet „Neu starten“ und den
// eingebauten Rechner an – und sobald wieder Platz ist, entsteht die Marke, und der nächste Start lässt diesen Shape aus.
// Die Marken vom letzten Start gehen erst weg, wenn das Journal die Shapes nicht mehr nennt (unten): scheitert das
// Schreiben, läse der nächste Start sie sonst wieder.
const MARKE_ALT = 'wiederherstellung.json';
const marke = hash => `wiederherstellung-${hash}`;
const kaputt = new Set(); // Prüfsummen, die nicht wiederherstellbar sind
const markenVorher = [];
try {
  const m = JSON.parse(fs.readFileSync(datei(MARKE_ALT), 'utf8'));
  if (typeof m?.hash === 'string') kaputt.add(m.hash);
} catch { /* keine (lesbare) alte Marke */ }
if (anfangs.includes(MARKE_ALT)) markenVorher.push(MARKE_ALT);
for (const name of anfangs) {
  const t = /^wiederherstellung-([a-f0-9]{64})$/.exec(name);
  if (t) { kaputt.add(t[1]); markenVorher.push(name); }
}
const verloren = [];
for (const [extern, hash] of Object.entries(journal.shapes)) {
  journal.next = Math.max(journal.next, Number(extern) + 1); // auch die Nummer eines verlorenen Shapes bleibt vergeben
  let markiert = false;
  try {
    if (kaputt.has(hash)) throw new Error('beim letzten Start an diesen Daten abgestürzt oder schon als beschädigt erkannt');
    // ohne Durchschreiben: die Marke muss nur das Ende dieses Prozesses überleben
    try { fs.writeFileSync(datei(marke(hash)), ''); markiert = true; } catch { /* ohne Marke lesen (siehe oben) */ }
    const tags = JSON.parse(fs.readFileSync(datei(`${hash}.tags.json`), 'utf8'));
    const daten = new Uint8Array(fs.readFileSync(datei(`${hash}.brep`)));
    const pruefsumme = createHash('sha256').update(daten).update(JSON.stringify(tags)).digest('hex');
    if (pruefsumme !== hash) throw new Error('Prüfsumme stimmt nicht');
    const { handle } = kern.anfrage('lesen', { daten, format: 'brep-bin', ...tags });
    handles.set(Number(extern), handle);
  } catch (e) {
    verloren.push(Number(extern));
    if (!kaputt.has(hash)) {
      kaputt.add(hash);
      for (const name of [`${hash}.brep`, `${hash}.tags.json`]) if (fs.existsSync(datei(name))) beiseite(name, `Shape ${extern}: ${e.message}`);
    }
  } finally {
    if (markiert) weg(marke(hash));
  }
}
if (verloren.length) journal.shapes = Object.fromEntries(Object.entries(journal.shapes).filter(([h]) => !verloren.includes(Number(h))));

// Weiter hinter der Grenze vom letzten Start und hinter allen gelesenen Tags
kern.tagZaehler(journal.tagNext || 1);
journal.tagNext = kern.tagZaehler();

function eingabe(art, d) {
  switch (art) {
    case 'regionen': return { ...d, kurven: d.kurven.map(intern) };
    case 'hochziehen': return { ...d, profil: intern(d.profil), ...(d.boolean ? { boolean: { ...d.boolean, ziel: intern(d.boolean.ziel) } } : {}) };
    case 'drehen': return { ...d, profil: intern(d.profil) };
    case 'sweep': return { ...d, profil: intern(d.profil), pfad: intern(d.pfad), ...(d.pfadKurven ? { pfadKurven: d.pfadKurven.map(intern) } : {}) };
    case 'boolean': return { ...d, ziel: intern(d.ziel), werkzeuge: d.werkzeuge.map(intern) };
    case 'rundung': case 'fase': case 'flaechenVersetzen': case 'schale': case 'teilen': case 'entformen': case 'flaecheEntfernen': case 'flaecheTeilen': case 'verdicken': case 'blechFlansch': case 'blechAbwickeln': return { ...d, koerper: intern(d.koerper) };
    case 'gewinde': case 'aufwickeln': return d.koerper !== undefined ? { ...d, koerper: intern(d.koerper) } : d;
    case 'einbacken': case 'tessellieren': case 'info': case 'huelle': case 'schreiben': return { ...d, handle: intern(d.handle) };
    case 'messen': return Object.fromEntries(['a', 'b'].map(k => [k, 'handle' in d[k] ? { ...d[k], handle: intern(d[k].handle) } : d[k]]));
    case 'exportieren': case 'projektion2d': return { ...d, handles: d.handles.map(intern) };
    case 'status': case 'primitiv': case 'kurve': case 'lesen': case 'importieren': case 'loft': return d; // ohne Handles
    // Testanfragen des nativen Kerns (ohne Handles): nur mit dem Testschalter in der Umgebung, sonst wie unbekannt
    case 'test_haengen': case 'test_abschottung': if (process.env.FORMWERK_KERN_TESTHAKEN === '1') return d; // sonst weiter zu „unbekannt“
    // Unbekannt: nie durchreichen – externe Nummern kämen sonst als interne beim Kern an (fremde Shapes)
    default: throw fehler('nicht_unterstuetzt', `Der Kern-Host kennt die Anfrage „${art}“ nicht.`);
  }
}
function ausgabe(art, r, neue) {
  const vorher = journal.next;
  const ablegen = h => { const e = journal.next++; handles.set(e, h); neue.push(e); return e; };
  switch (art) {
    case 'primitiv': case 'loft': case 'hochziehen': case 'drehen': case 'sweep': case 'boolean': case 'rundung': case 'fase': case 'flaechenVersetzen': case 'schale': case 'entformen': case 'gewinde': case 'flaecheEntfernen': case 'flaecheTeilen': case 'verdicken': case 'aufwickeln': case 'blechFlansch': r.koerper = ablegen(r.koerper); break;
    case 'blechAbwickeln': if (r.koerper !== undefined) r.koerper = ablegen(r.koerper); break;
    case 'kurve': r.kurve = ablegen(r.kurve); break;
    case 'einbacken': case 'lesen': r.handle = ablegen(r.handle); break;
    case 'regionen': r.regionen = r.regionen.map(ablegen); break;
    case 'importieren': case 'teilen': r.koerper = r.koerper.map(ablegen); break;
    case 'status': r.handles = handles.size; r.abschottung = abschottung; break;
  }
  // Neue Körper nur, solange ihre Nummern und Tags im Zahlenbereich liegen – und auch ungesicherte Nummern und Tags dürfen
  // nach einem Neustart nie wieder vergeben werden. Lässt sich das Journal nicht schreiben, genügt die Grenze auf der Platte,
  // solange sie die neuen Nummern und Tags deckt. Sonst scheitert die Anfrage: Ihre Nummern hat dann niemand gesehen, sie
  // dürfen wieder vergeben werden; die Tags des Kerns bleiben verbraucht, zählen aber nicht als herausgegeben.
  if (neue.length) {
    const absagen = e => {
      for (const h of neue) handles.delete(h);
      neue.length = 0; // auch `externe` der Anfrage: ihr catch verwirft die neuen Shapes im Kern
      journal.next = vorher;
      return e;
    };
    const tags = kern.tagZaehler();
    if (journal.next > HANDLE_GRENZE) throw absagen(fehler('geometrie_fehlgeschlagen', NUMMERN_AUFGEBRAUCHT));
    // mit dem passenden Kern unerreichbar (er sagt vorher selbst ab, siehe TAG_GRENZE) – die Sicherung gegen einen anderen
    if (tags > TAG_GRENZE) throw absagen(fehler('geometrie_fehlgeschlagen', TAGS_AUFGEBRAUCHT));
    const tagsVorher = journal.tagNext;
    journal.tagNext = tags;
    try {
      schreibenJournal();
    } catch (e) {
      if (!gedeckt()) {
        journal.tagNext = tagsVorher;
        throw absagen(schreibFehler(e, 'Kein neues Teil möglich – die Absturz-Sicherung lässt sich nicht schreiben'));
      }
    }
  }
  return r;
}
function dateienAufraeumen() {
  const behalten = new Set(Object.values(journal.shapes));
  for (const name of fs.readdirSync(ordner)) {
    if (/^[a-f0-9]{64}\.(brep|tags\.json)$/.test(name) && !behalten.has(name.slice(0, 64))) fs.rmSync(datei(name));
  }
}
// Ein Repro enthält auch ungesicherte Eingabe-Shapes; TypedArrays sind verlustfrei als Base64 kodiert.
function operationMarkieren(a) {
  const hs = new Set();
  function sammeln(d) {
    if (!d || typeof d !== 'object' || ArrayBuffer.isView(d)) return;
    for (const [k, v] of Object.entries(d)) {
      if (['handle', 'koerper', 'profil', 'ziel'].includes(k) && typeof v === 'number') hs.add(v);
      else if (['werkzeuge', 'kurven', 'handles'].includes(k) && Array.isArray(v)) v.forEach(h => hs.add(h));
      else if (!Array.isArray(v)) sammeln(v);
    }
  }
  sammeln(a.daten);
  const eingaben = [...hs].filter(h => handles.has(h)).map(h => ({
    handle: h, ...kern.anfrage('schreiben', { handle: intern(h), format: 'brep-bin' }),
  }));
  atomar('operation.json', JSON.stringify({ anfrage: a, eingaben }, (_k, v) =>
    v instanceof Uint8Array ? { typ: 'Uint8Array', base64: Buffer.from(v).toString('base64') } : v));
}
// Nur für die Absturz-Diagnose: scheitert der Bericht (Platte voll …), läuft die Anfrage trotzdem, und eine ältere Marke
// geht weg, damit sie nicht als Bericht dieser Anfrage gilt
function diagnoseMarkieren(a) {
  try {
    operationMarkieren(a);
  } catch (e) {
    weg('operation.json');
    melden('diagnose', e);
  }
}
// Der Bericht einer gescheiterten Anfrage nach kern-repros – bestmöglich wie der Bericht selbst: lässt er sich nicht
// ablegen, geht er weg (im Sitzungsordner gälte er beim nächsten Start als Absturz)
function berichtAblegen(e, id) {
  if (!fs.existsSync(datei('operation.json'))) return;
  if (e.code === 'abgebrochen') return weg('operation.json');
  try {
    fs.mkdirSync(reproOrdner, { recursive: true });
    fs.renameSync(datei('operation.json'), path.join(reproOrdner, `fehler-${Date.now()}-${id}.json`));
  } catch (f) {
    weg('operation.json');
    melden('diagnose', f);
  }
}
function sichern(liste) {
  if (!Array.isArray(liste)) throw fehler('ungueltige_eingabe', 'sichern erwartet handles.');
  const hs = [...new Set(liste)];
  hs.forEach(intern); // vor dem ersten Schreiben vollständig prüfen
  const vorher = journal.shapes;
  const shapes = { ...vorher };
  const geschrieben = []; // Prüfsummen, deren Dateien dieser Aufruf schreibt
  try {
    for (const h of hs) {
      if (shapes[h]) continue; // Shapes sind unveränderlich
      const { daten, flaechenTags, kantenTags } = kern.anfrage('schreiben', { handle: intern(h), format: 'brep-bin' });
      const tags = JSON.stringify({ flaechenTags, kantenTags });
      const hash = createHash('sha256').update(daten).update(tags).digest('hex');
      geschrieben.push(hash);
      atomar(`${hash}.brep`, daten);
      atomar(`${hash}.tags.json`, tags);
      shapes[h] = hash;
    }
    journal.shapes = shapes;
    schreibenJournal();
  } catch (e) {
    // Nichts halb: das Journal (Platte und Speicher) bleibt beim alten Stand, und Dateien, die nur dieser Aufruf brauchte,
    // gehen wieder weg – auf einer vollen Platte belegten sie den Platz, den der nächste Versuch braucht
    journal.shapes = vorher;
    const genannt = new Set(Object.values(vorher));
    for (const hash of geschrieben) if (!genannt.has(hash)) { weg(`${hash}.brep`); weg(`${hash}.tags.json`); }
    if (dateiFehler(e)) melden('sicherung', e);
    throw schreibFehler(e);
  }
  gemeldet.delete('sicherung'); // die Störung ist vorbei: ein neuer Fehlschlag wird wieder gemeldet
  return { gesichert: hs.length };
}

let port, kette = Promise.resolve();
const jobs = new Set();
// Ein Abbruch, den OpenCascade nicht befolgt (manche Leser fragen ihn bei kaputten Daten nie ab), ließe den Host für
// immer rechnen. Endet die laufende Anfrage nach dem Abbruch nicht binnen dieser Frist, endet der Host – wie nach einem
// Absturz bleibt die Anfrage als Bericht liegen, kernprozess.cjs startet ihn neu, die gesicherte Szene kommt zurück.
// Ohne Abbruch wird nie beendet: eine lange Rechnung darf dauern.
const ABBRUCH_FRIST_MS = 2000;
let laufend = null;
function verbinden(neu) {
  for (const j of jobs) Atomics.store(j.control, 0, 1);
  port?.close();
  port = neu;
  const anfragen = new Map();
  const fertig = new Map(); // spät eintreffender Abbruch: genau diese Allokationen verwerfen
  neu.on('close', () => { for (const j of anfragen.values()) Atomics.store(j.control, 0, 1); });
  neu.on('message', ({ data: a }) => {
    if (a.abbrechen) {
      const job = anfragen.get(a.id);
      if (job) {
        Atomics.store(job.control, 0, 1);
        if (job === laufend && !job.wache) job.wache = setTimeout(() => {
          if (laufend !== job) return;
          console.error(`[kern-host] Abbruch nach ${ABBRUCH_FRIST_MS} ms nicht befolgt (${job.art}) – der Host endet`);
          process.kill(process.pid, 'SIGKILL');
        }, ABBRUCH_FRIST_MS);
      }
      else if (fertig.has(a.id)) {
        const r = fertig.get(a.id); fertig.delete(a.id);
        kette = kette.then(() => {
          kern.verwerfen(...r.neu);
          for (const h of r.externe) handles.delete(h);
        });
      }
      return;
    }
    const job = { control: new Int32Array(new SharedArrayBuffer(8)), art: a.art };
    jobs.add(job); anfragen.set(a.id, job);
    kette = kette.then(async () => {
      const t = performance.now();
      laufend = job;
      let timer, result;
      const externe = [];
      try {
        if (Atomics.load(job.control, 0)) throw fehler('abgebrochen', 'Die Anfrage wurde abgebrochen.');
        if (a.art !== 'freigeben') diagnoseMarkieren(a); // Freigeben braucht kein Repro, und Schreiben kostet
        let ergebnis;
        if (a.art === 'sichern') ergebnis = sichern(a.daten.handles);
        else if (a.art === 'freigeben') {
          // K0: sofort, idempotent. Erst prüfen, dann Journal (nach kill -9 darf ein freigegebener Shape nicht
          // wiederkommen), dann Kern – mit eigenem Abbruchfeld, damit Host und Kern nie auseinanderlaufen.
          const liste = a.daten.handles;
          if (!Array.isArray(liste) || !liste.every(h => Number.isInteger(h) && h >= 1 && h <= 0xffffffff))
            throw fehler('ungueltige_eingabe', 'freigeben erwartet eine Liste von Handles (positive ganze Zahlen).');
          const frei = new Set(liste.filter(h => handles.has(h)));
          const interne = [...frei].map(intern);
          // Den Sitzungsordner nur durchsuchen, wenn sich das Journal geändert hat: verdrängte Vorschauen sind nie
          // gesichert, ein readdirSync je Vorschau im Nachrichtenfaden wäre reine Last.
          const journalGeaendert = [...frei].some(h => journal.shapes[h]);
          if (journalGeaendert) {
            const vorher = journal.shapes; // Schreiben gescheitert (Platte voll)? Dann gilt der alte Stand weiter.
            journal.shapes = Object.fromEntries(Object.entries(vorher).filter(([h]) => !frei.has(Number(h))));
            try { schreibenJournal(); } catch (e) { journal.shapes = vorher; throw schreibFehler(e); }
          }
          for (const h of frei) handles.delete(h);
          for (const [id, r] of fertig) if (r.externe.every(h => !handles.has(h))) fertig.delete(id);
          await kern.anfrageAsync('freigeben', { handles: interne }, new Int32Array(new SharedArrayBuffer(8)));
          if (journalGeaendert) dateienAufraeumen();
          ergebnis = { freigegeben: frei.size, verbleibend: handles.size };
        }
        else if (a.art === 'aufraeumen') {
          const lebend = new Set(a.daten.lebend);
          const interne = [...lebend].filter(h => handles.has(h)).map(intern);
          // Journal zuerst: nach kill -9 darf ein freigegebener Shape nicht wieder auftauchen. Geschrieben wird nur, wenn
          // ein gesicherter Shape wegfällt (auf einer vollen Platte geht Aufräumen sonst weiter); scheitert das Schreiben,
          // gilt der alte Stand weiter – wie bei freigeben.
          const vorher = journal.shapes;
          if (Object.keys(vorher).some(h => !lebend.has(Number(h)))) {
            journal.shapes = Object.fromEntries(Object.entries(vorher).filter(([h]) => lebend.has(Number(h))));
            try { schreibenJournal(); } catch (e) { journal.shapes = vorher; throw schreibFehler(e); }
          }
          for (const h of handles.keys()) if (!lebend.has(h)) handles.delete(h);
          for (const [id, r] of fertig) if (r.externe.every(h => !handles.has(h))) fertig.delete(id);
          ergebnis = await kern.anfrageAsync('aufraeumen', { lebend: interne }, job.control).then(r => r.ergebnis);
          dateienAufraeumen();
        } else {
          timer = setInterval(() => {
            const fortschritt = Atomics.load(job.control, 1) / 1e6;
            if (fortschritt > 0) neu.postMessage({ id: a.id, fortschritt });
          }, 20);
          result = await kern.anfrageAsync(a.art, eingabe(a.art, a.daten), job.control);
          // Lässt bereits wartende Abbruchnachrichten vor Veröffentlichung ans Ziel.
          await new Promise(r => setImmediate(r));
          if (Atomics.load(job.control, 0)) {
            kern.verwerfen(...result.neu); result = undefined;
            throw fehler('abgebrochen', 'Die Anfrage wurde abgebrochen.');
          }
          ergebnis = ausgabe(a.art, result.ergebnis, externe);
        }
        if (externe.length) fertig.set(a.id, { neu: result.neu, externe });
        neu.postMessage({ id: a.id, fortschritt: 1 });
        neu.postMessage({ id: a.id, ok: true, ergebnis, ms: performance.now() - t });
        weg('operation.json');
      } catch (e) {
        if (result && !externe.length) kern.verwerfen(...result.neu);
        berichtAblegen(e, a.id); // ungültige Eingaben und OCCT-Fehler bleiben als Repro erhalten
        neu.postMessage({ id: a.id, ok: false, fehler: { code: e.code || 'kern_abgestuerzt', text: e.message, ...(e.details && typeof e.details === 'object' && { details: e.details }) }, ms: performance.now() - t });
      } finally {
        clearInterval(timer); jobs.delete(job); anfragen.delete(a.id);
        laufend = null; clearTimeout(job.wache);
      }
    }).catch(e => { console.error(e); process.exit(1); });
  });
  neu.start();
}
process.parentPort.on('message', ({ ports }) => { if (ports[0]) verbinden(ports[0]); });
// Nach dem Wiederherstellen einmal festhalten: der Zählerstand (neuer Block nach einem verlorenen Journal) und die
// Liste ohne die verlorenen Shapes. Scheitert das Schreiben (Platte voll), läuft der Host trotzdem – und die Marken vom
// letzten Start bleiben, denn das Journal auf der Platte nennt die Shapes, an denen er abstürzte, dann noch.
let journalFest = true;
if (verloren.length || journalVerloren) {
  try { schreibenJournal(); } catch (e) { journalFest = false; console.error(`[kern-host] Journal nicht schreibbar: ${grund(e)}`); }
}
if (journalFest) for (const name of markenVorher) weg(name);
process.parentPort.postMessage({ bereit: true, wiederhergestellt: handles.size, verloren, journalVerloren, abschottung, absturzInAnfrage });
